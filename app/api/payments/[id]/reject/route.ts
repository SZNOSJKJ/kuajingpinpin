import { z } from "zod";
import { handle, ok, parseJson } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { rejectPayment } from "@/lib/services/payments";

const schema = z.object({
  reason: z.string().trim().min(1, "请填写驳回原因").max(200),
});

/** 管理员驳回回单，支付单退回待支付并记录原因 */
export const POST = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = schema.parse(await parseJson(req));
  const result = await rejectPayment({
    paymentId: params.id,
    adminId: admin.id,
    actorRole: admin.role,
    reason: body.reason,
  });
  return ok(result);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
