import path from "node:path";
import { readdir, stat, unlink } from "node:fs/promises";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { CHAT_UPLOAD_DIR, CHAT_UPLOAD_URL_PREFIX } from "./service";

/** 附件保留天数：超过该天数的聊天附件会被清理 */
export const CHAT_ATTACHMENT_RETENTION_DAYS = 7;
const RETENTION_MS = CHAT_ATTACHMENT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

/** 上次执行时间落在 AppSetting，进程重启后依然有效，避免重复清理 */
const LAST_RUN_KEY = "chat_cleanup:lastRunAt";

export interface ChatCleanupResult {
  skipped: boolean;
  scanned: number;
  removed: number;
  messagesUpdated: number;
  retentionDays: number;
  lastRunAt: string | null;
  nextDueAt: string | null;
}

async function readLastRunAt(): Promise<number | null> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: LAST_RUN_KEY } });
    const value = row ? Number(row.value) : Number.NaN;
    return Number.isFinite(value) ? value : null;
  } catch {
    // 读取失败按“从未执行”处理，清理本身是幂等的
    return null;
  }
}

async function writeLastRunAt(at: number): Promise<void> {
  const value = String(at);
  await prisma.appSetting.upsert({
    where: { key: LAST_RUN_KEY },
    create: { key: LAST_RUN_KEY, value },
    update: { value },
  });
}

/**
 * 清理超过保留期的聊天附件，并同步移除消息里对已删文件的引用，避免前端出现裂图。
 * 默认按「距上次执行满 retentionDays 才执行一次」节流；传 force 可强制立即执行。
 */
export async function runChatFilesCleanup(
  options: { force?: boolean; retentionDays?: number } = {},
): Promise<ChatCleanupResult> {
  const retentionDays = options.retentionDays ?? CHAT_ATTACHMENT_RETENTION_DAYS;
  const retentionMs = retentionDays * 24 * 60 * 60 * 1000;

  const lastRunAt = await readLastRunAt();
  const now = Date.now();
  const due = options.force === true || lastRunAt === null || now - lastRunAt >= RETENTION_MS;

  if (!due && lastRunAt !== null) {
    return {
      skipped: true,
      scanned: 0,
      removed: 0,
      messagesUpdated: 0,
      retentionDays,
      lastRunAt: new Date(lastRunAt).toISOString(),
      nextDueAt: new Date(lastRunAt + retentionMs).toISOString(),
    };
  }

  const cutoff = now - retentionMs;

  let entries: string[] = [];
  try {
    entries = await readdir(CHAT_UPLOAD_DIR);
  } catch {
    await writeLastRunAt(now);
    return {
      skipped: false,
      scanned: 0,
      removed: 0,
      messagesUpdated: 0,
      retentionDays,
      lastRunAt: new Date(now).toISOString(),
      nextDueAt: new Date(now + retentionMs).toISOString(),
    };
  }

  const removed: string[] = [];
  for (const name of entries) {
    const fullPath = path.join(CHAT_UPLOAD_DIR, name);
    try {
      const info = await stat(fullPath);
      if (!info.isFile() || info.mtimeMs >= cutoff) continue;
      await unlink(fullPath);
      removed.push(name);
    } catch {
      // 单个文件异常不影响整体清理
    }
  }

  let messagesUpdated = 0;
  if (removed.length > 0) {
    const staleUrls = new Set(removed.map((name) => `${CHAT_UPLOAD_URL_PREFIX}${name}`));
    const messages = await prisma.message.findMany({ select: { id: true, attachments: true } });
    for (const message of messages) {
      if (!Array.isArray(message.attachments)) continue;
      const list = message.attachments as unknown[];
      const kept = list.filter((item) => {
        const url = (item as { url?: string } | null)?.url;
        return !url || !staleUrls.has(url);
      });
      if (kept.length === list.length) continue;
      await prisma.message.update({
        where: { id: message.id },
        data: { attachments: kept.length > 0 ? (kept as Prisma.InputJsonValue) : Prisma.DbNull },
      });
      messagesUpdated += 1;
    }
  }

  await writeLastRunAt(now);

  return {
    skipped: false,
    scanned: entries.length,
    removed: removed.length,
    messagesUpdated,
    retentionDays,
    lastRunAt: new Date(now).toISOString(),
    nextDueAt: new Date(now + retentionMs).toISOString(),
  };
}
