import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runChatFilesCleanup: vi.fn(),
}));

vi.mock("@/lib/chat/cleanup", () => ({
  runChatFilesCleanup: mocks.runChatFilesCleanup,
}));

// 避免依赖 Next 运行时：用原生 Response 模拟 NextResponse.json
vi.mock("next/server", () => ({
  NextResponse: {
    json: (data: unknown, init?: ResponseInit) =>
      new Response(JSON.stringify(data), {
        ...init,
        headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      }),
  },
}));

import { POST } from "@/app/api/cron/chat-files-cleanup/route";

const DEFAULT_SECRET = "chat-cleanup-demo-secret";

function makeReq(opts: { secret?: string; force?: boolean } = {}): Request {
  const url = opts.force
    ? "http://localhost/api/cron/chat-files-cleanup?force=1"
    : "http://localhost/api/cron/chat-files-cleanup";
  const headers: Record<string, string> = {};
  if (opts.secret !== undefined) headers["x-cron-secret"] = opts.secret;
  return new Request(url, { method: "POST", headers });
}

const cleanupResult = {
  skipped: false,
  scanned: 3,
  removed: 1,
  messagesUpdated: 1,
  retentionDays: 7,
  lastRunAt: "2026-12-12T08:00:00.000Z",
  nextDueAt: "2026-12-19T08:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  mocks.runChatFilesCleanup.mockResolvedValue(cleanupResult);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/cron/chat-files-cleanup 鉴权", () => {
  it("缺少 x-cron-secret 时返回 401，不执行清理", async () => {
    const res = await POST(makeReq(), {} as never);

    expect(res.status).toBe(401);
    const body = (await res.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("CRON_UNAUTHORIZED");
    expect(mocks.runChatFilesCleanup).not.toHaveBeenCalled();
  });

  it("secret 错误时返回 401", async () => {
    const res = await POST(makeReq({ secret: "wrong" }), {} as never);

    expect(res.status).toBe(401);
    expect(mocks.runChatFilesCleanup).not.toHaveBeenCalled();
  });

  it("CHAT_CLEANUP_CRON_SECRET 覆盖默认凭据", async () => {
    vi.stubEnv("CHAT_CLEANUP_CRON_SECRET", "custom-secret");

    // 默认凭据不再生效
    const denied = await POST(makeReq({ secret: DEFAULT_SECRET }), {} as never);
    expect(denied.status).toBe(401);

    // 自定义凭据生效
    const allowed = await POST(makeReq({ secret: "custom-secret" }), {} as never);
    expect(allowed.status).toBe(200);
    expect(mocks.runChatFilesCleanup).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/cron/chat-files-cleanup force 透传", () => {
  it("secret 正确时执行清理并返回结果，force 默认为 false", async () => {
    const res = await POST(makeReq({ secret: DEFAULT_SECRET }), {} as never);

    expect(res.status).toBe(200);
    expect(mocks.runChatFilesCleanup).toHaveBeenCalledTimes(1);
    expect(mocks.runChatFilesCleanup).toHaveBeenCalledWith({ force: false });
    const body = (await res.json()) as { ok: boolean; data: typeof cleanupResult };
    expect(body.ok).toBe(true);
    expect(body.data).toEqual(cleanupResult);
  });

  it("携带 ?force=1 时以 force:true 调用清理", async () => {
    const res = await POST(makeReq({ secret: DEFAULT_SECRET, force: true }), {} as never);

    expect(res.status).toBe(200);
    expect(mocks.runChatFilesCleanup).toHaveBeenCalledWith({ force: true });
  });

  it("force 非 1 时仍按 false 处理", async () => {
    const req = new Request("http://localhost/api/cron/chat-files-cleanup?force=true", {
      method: "POST",
      headers: { "x-cron-secret": DEFAULT_SECRET },
    });
    await POST(req, {} as never);

    expect(mocks.runChatFilesCleanup).toHaveBeenCalledWith({ force: false });
  });
});
