import { handle, ok, ApiError } from "@/lib/api";
import { lockOverdueArrivals } from "@/lib/services/arrival";

/**
 * 到港锁仓定时任务：到港超 48 小时未提货 → lockedForPickup=true + 客服工单。
 * 由系统 cron 调用（x-cron-secret）。
 */
export const POST = handle(async (req) => {
  const expected = process.env.TRACKING_CRON_SECRET ?? "tracking-demo-secret";
  if (req.headers.get("x-cron-secret") !== expected) {
    throw new ApiError(401, "CRON_UNAUTHORIZED", "定时任务凭据无效");
  }

  const result = await lockOverdueArrivals();
  return ok(result);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
