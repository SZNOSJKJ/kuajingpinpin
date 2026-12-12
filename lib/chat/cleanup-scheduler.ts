const DEFAULT_SECRET = "chat-cleanup-demo-secret";
/** 唤醒周期：每 6 小时召唤一次清理接口，是否真正执行由接口按保留期（7 天）判定 */
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** 启动阶段服务可能尚未就绪，失败后短间隔重试 */
const RETRY_DELAY_MS = 5 * 1000;
const RETRY_TIMES = 6;

interface SchedulerGlobal {
  __chatCleanupSchedulerStarted?: boolean;
}

const globalState = globalThis as unknown as SchedulerGlobal;

function resolveBaseUrl(): string {
  const explicit = process.env.CHAT_CLEANUP_BASE_URL;
  if (explicit) return explicit.replace(/\/+$/, "");
  return `http://127.0.0.1:${process.env.PORT ?? "3000"}`;
}

async function invokeCleanup(): Promise<boolean> {
  const secret = process.env.CHAT_CLEANUP_CRON_SECRET ?? DEFAULT_SECRET;
  try {
    const res = await fetch(`${resolveBaseUrl()}/api/cron/chat-files-cleanup`, {
      method: "POST",
      headers: { "x-cron-secret": secret },
    });
    if (!res.ok) {
      console.error(`[chat-cleanup] 清理接口返回异常 status=${res.status}`);
      return false;
    }
    const body = (await res.json().catch(() => null)) as { data?: { skipped?: boolean } } | null;
    if (body?.data?.skipped) {
      console.log(`[chat-cleanup] 未到清理周期，跳过 ${JSON.stringify(body.data)}`);
    } else {
      console.log(`[chat-cleanup] 定期清理完成 ${JSON.stringify(body?.data ?? null)}`);
    }
    return true;
  } catch (error) {
    console.error("[chat-cleanup] 调用清理接口失败", error);
    return false;
  }
}

async function tick(): Promise<void> {
  for (let attempt = 0; attempt < RETRY_TIMES; attempt += 1) {
    if (await invokeCleanup()) return;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
}

/**
 * 启动内置的附件清理调度器：启动即召唤一次，之后每 6 小时复查。
 * 是否真正执行由清理接口依据数据库中记录的 lastRunAt 判定，因此进程重启不会重复清理。
 * 注意：这里通过内部 HTTP 调用清理接口，而不是直接引用 fs/prisma，
 * 避免 instrumentation 在 edge 打包阶段报 node: 模块无法解析。
 */
export function startChatCleanupScheduler(): void {
  if (globalState.__chatCleanupSchedulerStarted) return;
  globalState.__chatCleanupSchedulerStarted = true;

  void tick();

  const timer = setInterval(() => {
    void tick();
  }, CHECK_INTERVAL_MS);
  timer.unref?.();
}
