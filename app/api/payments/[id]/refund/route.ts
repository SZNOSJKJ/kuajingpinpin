import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { refundPayment } from "@/lib/services/payments";

/** 管理员完成线下退款：待退款 -> 已退款 */
export const POST = handle(async (_req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const result = await refundPayment({
    paymentId: params.id,
    adminId: admin.id,
    actorRole: admin.role,
  });
  return ok(result);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
