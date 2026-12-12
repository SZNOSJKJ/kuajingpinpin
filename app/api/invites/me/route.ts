import { prisma } from "@/lib/db";
import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import {
  INVITE_COUPON_AMOUNT,
  INVITE_COUPON_VALID_DAYS,
  ensureInviteCode,
  inviteLink,
} from "@/lib/services/invites";

function maskEmail(email: string): string {
  const [name, domain] = email.split("@");
  if (!domain) return "***";
  const head = name.slice(0, 2);
  return `${head}${"*".repeat(Math.max(1, name.length - 2))}@${domain}`;
}

export const GET = handle(async (req) => {
  const user = await requireRole(["SELLER"], { allowUnverified: true });
  const record = await ensureInviteCode(user.id);

  const [relations, coupons] = await Promise.all([
    prisma.inviteRelation.findMany({
      where: { inviterId: user.id },
      orderBy: { createdAt: "desc" },
      include: { invitee: { select: { email: true, company: true } } },
    }),
    prisma.coupon.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const usedPaymentIds = coupons.map((item) => item.usedPaymentId).filter((id): id is string => Boolean(id));
  const payments = usedPaymentIds.length
    ? await prisma.payment.findMany({
        where: { id: { in: usedPaymentIds } },
        select: { id: true, match: { select: { code: true } } },
      })
    : [];
  const matchCodeByPayment = new Map(payments.map((item) => [item.id, item.match.code]));

  return ok({
    code: record.code,
    link: inviteLink(new URL(req.url).origin, record.code),
    couponAmount: INVITE_COUPON_AMOUNT,
    couponValidDays: INVITE_COUPON_VALID_DAYS,
    invitedCount: relations.length,
    qualifiedCount: relations.filter((item) => item.qualifiedAt).length,
    invitees: relations.map((item) => ({
      company: item.invitee.company,
      email: maskEmail(item.invitee.email),
      createdAt: item.createdAt.toISOString(),
      qualifiedAt: item.qualifiedAt?.toISOString() ?? null,
    })),
    coupons: coupons.map((item) => ({
      id: item.id,
      amount: item.amount.toFixed(2),
      scope: item.scope,
      status: item.status,
      source: item.source,
      usedAt: item.usedAt?.toISOString() ?? null,
      usedMatchCode: item.usedPaymentId ? matchCodeByPayment.get(item.usedPaymentId) ?? null : null,
      expiresAt: item.expiresAt?.toISOString() ?? null,
      createdAt: item.createdAt.toISOString(),
    })),
  });
});

export const runtime = "nodejs";
