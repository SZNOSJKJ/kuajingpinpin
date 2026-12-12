import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdir, stat, unlink } from "node:fs/promises";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { CHAT_ATTACHMENT_RETENTION_DAYS, runChatFilesCleanup } from "@/lib/chat/cleanup";

vi.mock("@/lib/db", () => ({
  prisma: {
    appSetting: { findUnique: vi.fn(), upsert: vi.fn() },
    message: { findMany: vi.fn(), update: vi.fn() },
  },
}));

vi.mock("@/lib/chat/service", () => ({
  CHAT_UPLOAD_DIR: "/virtual/chat-uploads",
  CHAT_UPLOAD_URL_PREFIX: "/api/chat/files/",
}));

vi.mock("node:fs/promises", () => ({
  readdir: vi.fn(),
  stat: vi.fn(),
  unlink: vi.fn(),
}));

const NOW = new Date("2026-12-12T08:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

const appSetting = vi.mocked(prisma.appSetting);
const message = vi.mocked(prisma.message);
const fsReaddir = vi.mocked(readdir);
const fsStat = vi.mocked(stat);
const fsUnlink = vi.mocked(unlink);

function fileInfo(mtimeMs: number) {
  return { isFile: () => true, mtimeMs } as never;
}

/** 按文件名返回不同 mtime，便于断言哪些文件被判定过期 */
function mockFiles(files: Record<string, number>) {
  fsReaddir.mockResolvedValue(Object.keys(files) as never);
  fsStat.mockImplementation((async (target: string) => {
    const name = String(target).split(/[\\/]/).pop() as string;
    if (!(name in files)) throw new Error(`unexpected stat: ${name}`);
    return fileInfo(files[name]);
  }) as never);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);

  appSetting.findUnique.mockResolvedValue(null);
  appSetting.upsert.mockResolvedValue({} as never);
  message.findMany.mockResolvedValue([]);
  message.update.mockResolvedValue({} as never);

  fsReaddir.mockResolvedValue([] as never);
  fsStat.mockResolvedValue(fileInfo(NOW.getTime()) as never);
  fsUnlink.mockResolvedValue(undefined as never);
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("runChatFilesCleanup 节流", () => {
  it("从未执行过时执行清理，并写入执行时间", async () => {
    appSetting.findUnique.mockResolvedValue(null);
    mockFiles({ "a.png": NOW.getTime() });

    const result = await runChatFilesCleanup();

    expect(result.skipped).toBe(false);
    expect(result.scanned).toBe(1);
    expect(result.removed).toBe(0);
    expect(result.retentionDays).toBe(CHAT_ATTACHMENT_RETENTION_DAYS);
    expect(appSetting.upsert).toHaveBeenCalledTimes(1);
    expect(appSetting.upsert.mock.calls[0][0]).toMatchObject({
      where: { key: "chat_cleanup:lastRunAt" },
      create: { key: "chat_cleanup:lastRunAt", value: String(NOW.getTime()) },
    });
    expect(result.lastRunAt).toBe(NOW.toISOString());
    expect(result.nextDueAt).toBe(new Date(NOW.getTime() + CHAT_ATTACHMENT_RETENTION_DAYS * DAY).toISOString());
  });

  it("距上次未满保留期时跳过，不扫描也不写库", async () => {
    const lastRunAt = NOW.getTime() - 1 * DAY;
    appSetting.findUnique.mockResolvedValue({ key: "chat_cleanup:lastRunAt", value: String(lastRunAt) } as never);

    const result = await runChatFilesCleanup();

    expect(result.skipped).toBe(true);
    expect(result.scanned).toBe(0);
    expect(result.removed).toBe(0);
    expect(result.lastRunAt).toBe(new Date(lastRunAt).toISOString());
    expect(fsReaddir).not.toHaveBeenCalled();
    expect(fsUnlink).not.toHaveBeenCalled();
    expect(appSetting.upsert).not.toHaveBeenCalled();
  });

  it("满保留期后再次执行", async () => {
    const lastRunAt = NOW.getTime() - CHAT_ATTACHMENT_RETENTION_DAYS * DAY;
    appSetting.findUnique.mockResolvedValue({ key: "chat_cleanup:lastRunAt", value: String(lastRunAt) } as never);
    mockFiles({ "a.png": NOW.getTime() });

    const result = await runChatFilesCleanup();

    expect(result.skipped).toBe(false);
    expect(fsReaddir).toHaveBeenCalledTimes(1);
  });

  it("force 可跳过节流立即执行", async () => {
    appSetting.findUnique.mockResolvedValue({
      key: "chat_cleanup:lastRunAt",
      value: String(NOW.getTime() - 1 * DAY),
    } as never);
    mockFiles({ "a.png": NOW.getTime() });

    const result = await runChatFilesCleanup({ force: true });

    expect(result.skipped).toBe(false);
    expect(fsReaddir).toHaveBeenCalledTimes(1);
    expect(appSetting.upsert).toHaveBeenCalledTimes(1);
  });

  it("读取上次执行时间异常时按未执行处理，不影响清理", async () => {
    appSetting.findUnique.mockRejectedValue(new Error("db down") as never);
    mockFiles({ "a.png": NOW.getTime() });

    const result = await runChatFilesCleanup();

    expect(result.skipped).toBe(false);
    expect(fsReaddir).toHaveBeenCalledTimes(1);
  });

  it("lastRunAt 值非法时按未执行处理", async () => {
    appSetting.findUnique.mockResolvedValue({ key: "chat_cleanup:lastRunAt", value: "not-a-number" } as never);
    mockFiles({ "a.png": NOW.getTime() });

    const result = await runChatFilesCleanup();

    expect(result.skipped).toBe(false);
  });
});

describe("runChatFilesCleanup 文件清理", () => {
  it("只删除超过保留期的文件", async () => {
    mockFiles({
      "old.png": NOW.getTime() - (CHAT_ATTACHMENT_RETENTION_DAYS + 1) * DAY,
      "new.png": NOW.getTime() - 1 * DAY,
    });

    const result = await runChatFilesCleanup();

    expect(result.removed).toBe(1);
    expect(fsUnlink).toHaveBeenCalledTimes(1);
    expect(String(fsUnlink.mock.calls[0][0])).toContain("old.png");
  });

  it("忽略目录项与 stat 异常，不影响其余文件", async () => {
    fsReaddir.mockResolvedValue(["a.png", "broken.png"] as never);
    fsStat.mockImplementation((async (target: string) => {
      const name = String(target).split(/[\\/]/).pop();
      if (name === "a.png") return fileInfo(NOW.getTime());
      throw new Error("stat failed");
    }) as never);

    const result = await runChatFilesCleanup();

    expect(result.scanned).toBe(2);
    expect(result.removed).toBe(0);
  });

  it("上传目录不存在时安全返回并记录执行时间", async () => {
    fsReaddir.mockRejectedValue(new Error("ENOENT") as never);

    const result = await runChatFilesCleanup();

    expect(result.skipped).toBe(false);
    expect(result.scanned).toBe(0);
    expect(result.removed).toBe(0);
    expect(appSetting.upsert).toHaveBeenCalledTimes(1);
  });

  it("retentionDays 可覆盖默认保留天数", async () => {
    mockFiles({ "a.png": NOW.getTime() - 2 * DAY });

    const result = await runChatFilesCleanup({ retentionDays: 1 });

    expect(result.retentionDays).toBe(1);
    expect(result.removed).toBe(1);
    expect(result.nextDueAt).toBe(new Date(NOW.getTime() + 1 * DAY).toISOString());
  });

  it("忽略目录项（isFile 为 false），不删除也不报错", async () => {
    fsReaddir.mockResolvedValue(["subdir", "old.png"] as never);
    fsStat.mockImplementation((async (target: string) => {
      const name = String(target).split(/[\\/]/).pop();
      if (name === "subdir") {
        return { isFile: () => false, mtimeMs: NOW.getTime() - 10 * DAY } as never;
      }
      return fileInfo(NOW.getTime() - 10 * DAY);
    }) as never);

    const result = await runChatFilesCleanup();

    expect(result.scanned).toBe(2);
    expect(result.removed).toBe(1);
    expect(fsUnlink).toHaveBeenCalledTimes(1);
    expect(String(fsUnlink.mock.calls[0][0])).toContain("old.png");
  });

  it("单个文件 unlink 失败不影响其余文件清理", async () => {
    mockFiles({
      "fail.png": NOW.getTime() - 10 * DAY,
      "old.png": NOW.getTime() - 10 * DAY,
    });
    fsUnlink.mockImplementation((async (target: string) => {
      if (String(target).includes("fail.png")) throw new Error("EPERM");
    }) as never);

    const result = await runChatFilesCleanup();

    // fail.png 抛错被吞掉不计入 removed，old.png 正常删除
    expect(result.removed).toBe(1);
    expect(fsUnlink).toHaveBeenCalledTimes(2);
  });

  it("mtime 恰好等于 cutoff 时保留（>= 边界），仅删除更旧的文件", async () => {
    const cutoff = NOW.getTime() - CHAT_ATTACHMENT_RETENTION_DAYS * DAY;
    mockFiles({ "boundary.png": cutoff, "older.png": cutoff - 1 });

    const result = await runChatFilesCleanup();

    expect(result.removed).toBe(1);
    expect(String(fsUnlink.mock.calls[0][0])).toContain("older.png");
  });

  it("没有文件被删除时不扫描消息表", async () => {
    mockFiles({ "new.png": NOW.getTime() });

    const result = await runChatFilesCleanup();

    expect(result.removed).toBe(0);
    expect(message.findMany).not.toHaveBeenCalled();
  });
});

describe("runChatFilesCleanup 消息引用同步", () => {
  it("移除消息中指向已删文件的附件，保留其余附件", async () => {
    mockFiles({ "old.png": NOW.getTime() - 8 * DAY });
    message.findMany.mockResolvedValue([
      {
        id: "m1",
        attachments: [
          { url: "/api/chat/files/old.png", name: "old.png", size: 1, mime: "image/png" },
          { url: "/api/chat/files/keep.png", name: "keep.png", size: 1, mime: "image/png" },
        ],
      },
    ] as never);

    const result = await runChatFilesCleanup();

    expect(result.messagesUpdated).toBe(1);
    expect(message.update).toHaveBeenCalledTimes(1);
    const payload = message.update.mock.calls[0][0] as {
      where: { id: string };
      data: { attachments: unknown };
    };
    expect(payload.where.id).toBe("m1");
    expect(payload.data.attachments).toEqual([
      { url: "/api/chat/files/keep.png", name: "keep.png", size: 1, mime: "image/png" },
    ]);
  });

  it("附件全部失效时把字段置为 DbNull", async () => {
    mockFiles({ "old.png": NOW.getTime() - 8 * DAY });
    message.findMany.mockResolvedValue([
      { id: "m2", attachments: [{ url: "/api/chat/files/old.png", name: "old.png", size: 1, mime: "image/png" }] },
    ] as never);

    await runChatFilesCleanup();

    const payload = message.update.mock.calls[0][0] as { data: { attachments: unknown } };
    expect(payload.data.attachments).toBe(Prisma.DbNull);
  });

  it("没有引用已删文件的消息时不更新", async () => {
    mockFiles({ "old.png": NOW.getTime() - 8 * DAY });
    message.findMany.mockResolvedValue([
      { id: "m3", attachments: [{ url: "/api/chat/files/other.png", name: "other.png", size: 1, mime: "image/png" }] },
      { id: "m4", attachments: null },
    ] as never);

    const result = await runChatFilesCleanup();

    expect(result.messagesUpdated).toBe(0);
    expect(message.update).not.toHaveBeenCalled();
  });

  it("attachments 非数组时跳过该消息，不触发更新", async () => {
    mockFiles({ "old.png": NOW.getTime() - 8 * DAY });
    message.findMany.mockResolvedValue([
      { id: "m5", attachments: { url: "/api/chat/files/old.png" } },
      { id: "m6", attachments: "not-an-array" },
    ] as never);

    const result = await runChatFilesCleanup();

    expect(result.messagesUpdated).toBe(0);
    expect(message.update).not.toHaveBeenCalled();
  });

  it("附件项缺失 url 时保留不误删，只移除真正失效的引用", async () => {
    mockFiles({ "old.png": NOW.getTime() - 8 * DAY });
    message.findMany.mockResolvedValue([
      {
        id: "m7",
        attachments: [
          { name: "no-url.png" },
          { url: "/api/chat/files/old.png", name: "old.png", size: 1, mime: "image/png" },
        ],
      },
    ] as never);

    const result = await runChatFilesCleanup();

    expect(result.messagesUpdated).toBe(1);
    const payload = message.update.mock.calls[0][0] as { data: { attachments: unknown } };
    expect(payload.data.attachments).toEqual([{ name: "no-url.png" }]);
  });
});
