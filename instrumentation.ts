/**
 * Next.js 启动钩子：仅在 Node 运行时注册聊天附件的内置清理定时器。
 * 通过环境变量 CHAT_CLEANUP_SCHEDULER=off 可关闭（例如由外部 cron 统一调度时）。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.CHAT_CLEANUP_SCHEDULER === "off") return;

  const { startChatCleanupScheduler } = await import("./lib/chat/cleanup-scheduler");
  startChatCleanupScheduler();
}
