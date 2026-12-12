import { z } from "zod";
import { handle, ok, parseJson } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { confirmPayment } from "@/lib/services/payments";

const schema = z.object({
  channelRef: z.string().trim().max(120).optional(),
});

/** 管理员核销线下转账回单，核销通过后按已到账处理 */
export const POST = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = schema.parse(await parseJson(req));
  const result = await confirmPayment({
    paymentId: params.id,
    adminId: admin.id,
    actorRole: admin.role,
    channelRef: body.channelRef,
  });
  return ok(result);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
