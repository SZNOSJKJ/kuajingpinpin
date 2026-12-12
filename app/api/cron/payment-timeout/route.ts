import { handle, ok, ApiError } from "@/lib/api";
import { failOverdueMatchPayments } from "@/lib/services/payment-timeout";

/**
 * 支付超时定时任务：拼单成立后 1 小时内未支付 → 拼单失败并释放货件。
 * 由系统 cron 调用（x-cron-secret）。
 */
export const POST = handle(async (req) => {
  const expected = process.env.TRACKING_CRON_SECRET ?? "tracking-demo-secret";
  if (req.headers.get("x-cron-secret") !== expected) {
    throw new ApiError(401, "CRON_UNAUTHORIZED", "定时任务凭据无效");
  }

  const result = await failOverdueMatchPayments();
  return ok(result);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
