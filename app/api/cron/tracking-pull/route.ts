import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { isPullDue, shouldPullFallback } from "@/lib/tracking/adapter";
import { runPullForForwarder, toPullState } from "@/lib/tracking/sync";

/**
 * 定时拉取兜底入口：由系统 cron 调用（x-cron-secret）。
 * WEBHOOK 连续失败 2 次或 6 小时无推送、PULL 模式到点时才真正发起请求。
 */
export const POST = handle(async (req) => {
  const expected = process.env.TRACKING_CRON_SECRET ?? "tracking-demo-secret";
  if (req.headers.get("x-cron-secret") !== expected) {
    throw new ApiError(401, "CRON_UNAUTHORIZED", "定时任务凭据无效");
  }

  const now = new Date();
  const configs = await prisma.forwarderApiConfig.findMany({
    where: { active: true, mode: { in: ["WEBHOOK", "PULL"] } },
  });

  const results = [];
  for (const config of configs) {
    const state = toPullState(config);
    if (!shouldPullFallback(state, now) || !isPullDue(state, now)) {
      results.push({ forwarderId: config.forwarderId, skipped: true, reason: "NOT_DUE" });
      continue;
    }
    const result = await runPullForForwarder(config.forwarderId);
    results.push({
      forwarderId: result.forwarderId,
      skipped: result.skipped,
      reason: result.reason,
      httpStatus: result.httpStatus,
      acceptedCount: result.acceptedCount,
      error: result.error,
    });
  }

  return ok({ checked: configs.length, results });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
