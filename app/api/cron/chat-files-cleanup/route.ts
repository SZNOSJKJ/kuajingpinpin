import { handle, ok, searchParam, ApiError } from "@/lib/api";
import { runChatFilesCleanup } from "@/lib/chat/cleanup";

/**
 * 聊天附件清理入口，支持两种触发方式：
 * 1) 内置定时器（instrumentation 注册，每 6 小时调用一次，由接口自身按保留期节流）
 * 2) 外部 cron 调用本接口，需携带 x-cron-secret
 *
 * 带 ?force=1 可跳过节流立即执行（维护场景使用）。
 */
export const POST = handle(async (req) => {
  const expected = process.env.CHAT_CLEANUP_CRON_SECRET ?? "chat-cleanup-demo-secret";
  if (req.headers.get("x-cron-secret") !== expected) {
    throw new ApiError(401, "CRON_UNAUTHORIZED", "定时任务凭据无效");
  }

  const force = searchParam(req, "force") === "1";
  return ok(await runChatFilesCleanup({ force }));
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
