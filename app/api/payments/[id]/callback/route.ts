import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { settlePayment } from "@/lib/services/payments";

const schema = z.object({
  paymentId: z.string().min(1),
  channelRef: z.string().min(1).max(120),
});

function verify(rawBody: string, timestamp: string | null, signature: string | null, secret: string) {
  if (!timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts * 1000) > 5 * 60 * 1000) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const POST = handle(async (req) => {
  const rawBody = await req.text();
  const secret = process.env.PAYMENT_WEBHOOK_SECRET ?? "payment-demo-secret";

  if (!verify(rawBody, req.headers.get("x-payment-timestamp"), req.headers.get("x-payment-signature"), secret)) {
    throw new ApiError(401, "INVALID_SIGNATURE", "支付回调验签失败");
  }

  const body = schema.parse(JSON.parse(rawBody));
  const payment = await prisma.payment.findUnique({
    where: { id: body.paymentId },
    select: { id: true, matchId: true, status: true, amount: true },
  });
  if (!payment) throw new ApiError(404, "PAYMENT_NOT_FOUND", "支付单不存在");

  const result = await settlePayment({
    paymentId: payment.id,
    channelRef: body.channelRef,
    actorId: "payment-gateway",
    actorRole: "SYSTEM",
    action: "PAYMENT_CALLBACK_SETTLED",
  });

  return ok({ ...result, amount: payment.amount.toFixed(2), matchId: payment.matchId });
});

export const runtime = "nodejs";
