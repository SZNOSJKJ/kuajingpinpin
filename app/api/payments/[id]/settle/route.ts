import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { settlePayment } from "@/lib/services/payments";

/**
 * 演示环境模拟支付网关回调（真实环境请使用 /api/payments/[id]/callback 的验签回调）。
 * 仅允许支付单归属人本人触发，且仅开发/演示环境开放。
 */
export const POST = handle(async (_req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  const payment = await prisma.payment.findUnique({ where: { id: params.id } });
  if (!payment) throw new ApiError(404, "PAYMENT_NOT_FOUND", "支付单不存在");
  if (payment.userId !== user.id && user.role !== "ADMIN") {
    throw new ApiError(403, "FORBIDDEN", "只能支付自己的账单");
  }
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_MOCK_PAYMENT !== "true") {
    throw new ApiError(403, "MOCK_PAYMENT_DISABLED", "生产环境已关闭模拟支付，请走支付渠道回调");
  }

  const result = await settlePayment({
    paymentId: payment.id,
    channelRef: `MOCK-${Date.now()}`,
    actorId: user.id,
    actorRole: user.role,
    action: "PAYMENT_SETTLED_MOCK",
  });

  return ok(result);
});

export const runtime = "nodejs";
