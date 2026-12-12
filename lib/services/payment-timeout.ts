import { prisma } from "../db";
import { writeAudit } from "../audit";

export interface PaymentTimeoutResult {
  checkedAt: string;
  failed: number;
  matchIds: string[];
}

/**
 * 支付超时处理：拼单成立后 1 小时内未完成支付，拼单失败。
 * 全部应付均已「支付成功（待核销）」或「已到账」时不判定超时。
 * - 拼单置为 CANCELLED，并释放双方货件回待拼单
 * - 未支付的支付单置为 FAILED；已支付成功/已到账/已提交回单的转入待退款
 * - 作废由本拼单触发的、尚未使用的邀请奖励券
 * - 取消保单、删除单号映射，写入审计
 *
 * 定时任务与读取拼单/支付接口共用，保证无 cron 时也能在访问时尽早收敛。
 */
export async function failOverdueMatchPayments(params?: {
  matchId?: string;
  userId?: string;
  now?: Date;
}): Promise<PaymentTimeoutResult> {
  const now = params?.now ?? new Date();

  const candidates = await prisma.match.findMany({
    where: {
      status: { in: ["FEE_PENDING", "CONFIRMED"] },
      paymentDeadline: { not: null, lte: now },
      ...(params?.matchId ? { id: params.matchId } : {}),
      ...(params?.userId ? { parties: { some: { userId: params.userId } } } : {}),
    },
    select: { id: true, code: true, paymentDeadline: true },
  });

  const matchIds: string[] = [];
  for (const candidate of candidates) {
    const failed = await failMatch(candidate.id, candidate.code, candidate.paymentDeadline, now);
    if (failed) matchIds.push(candidate.id);
  }

  return { checkedAt: now.toISOString(), failed: matchIds.length, matchIds };
}

async function failMatch(
  matchId: string,
  code: string,
  paymentDeadline: Date | null,
  now: Date,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const partyCount = await tx.matchParty.count({ where: { matchId } });
    const [paymentTotal, pendingPayment] = await Promise.all([
      tx.payment.count({ where: { matchId } }),
      tx.payment.count({
        where: { matchId, status: { notIn: ["SUCCESS", "PENDING_CONFIRM", "PAID"] } },
      }),
    ]);
    // 双方应付均已生成且全部支付成功/到账，仅等待后台核销，不判定超时
    const expectedPayments = partyCount * 2;
    if (expectedPayments > 0 && paymentTotal >= expectedPayments && pendingPayment === 0) {
      return false;
    }

    // 条件更新保证并发/重复执行只失败一次
    const gate = await tx.match.updateMany({
      where: {
        id: matchId,
        status: { in: ["FEE_PENDING", "CONFIRMED"] },
        paymentDeadline: { not: null, lte: now },
      },
      data: { status: "CANCELLED" },
    });
    if (gate.count === 0) return false;

    const parties = await tx.matchParty.findMany({
      where: { matchId },
      select: { shipmentId: true, userId: true },
    });
    if (parties.length > 0) {
      await tx.shipment.updateMany({
        where: { id: { in: parties.map((party) => party.shipmentId) }, status: "MATCHED" },
        data: { status: "PENDING_REVIEW" },
      });
    }

    await tx.payment.updateMany({
      where: { matchId, status: "UNPAID" },
      data: { status: "FAILED", rejectReason: "支付超时，拼单已失败" },
    });

    // 已支付成功/已到账/已提交回单的支付单转入待退款，由管理员线下退款后标记已退款
    const refunding = await tx.payment.updateMany({
      where: { matchId, status: { in: ["SUCCESS", "PENDING_CONFIRM", "PAID"] } },
      data: { status: "REFUNDING" },
    });

    // 仅返还「未支付」支付单占用的抵用券；已支付成功/已到账的支付单不回退，避免重复受益
    const failedPayments = await tx.payment.findMany({
      where: { matchId, status: "FAILED" },
      select: { id: true },
    });
    const restoredCoupons = await tx.coupon.updateMany({
      where: { usedPaymentId: { in: failedPayments.map((payment) => payment.id) }, status: "USED" },
      data: { status: "UNUSED", usedAt: null, usedPaymentId: null },
    });

    // 奖励暂停：若邀请奖励正是由本拼单触发，作废尚可用的奖励券；已使用的保留不追回
    const relations = await tx.inviteRelation.findMany({
      where: {
        inviteeId: { in: parties.map((party) => party.userId) },
        qualifiedMatchId: matchId,
      },
      select: { id: true },
    });
    const voidedRewards = await tx.coupon.updateMany({
      where: {
        inviteRelationId: { in: relations.map((relation) => relation.id) },
        status: "UNUSED",
      },
      data: { status: "VOID" },
    });

    await tx.insurance.updateMany({
      where: { matchId },
      data: { status: "CANCELLED" },
    });

    await tx.matchTrackingRef.deleteMany({ where: { matchId } });

    await tx.auditLog.create({
      data: {
        actorId: "system",
        actorRole: "SYSTEM",
        action: "MATCH_PAYMENT_TIMEOUT",
        targetType: "Match",
        targetId: matchId,
        detail: {
          code,
          paymentDeadline: paymentDeadline?.toISOString() ?? null,
          failedAt: now.toISOString(),
          parties: parties.length,
          restoredCoupons: restoredCoupons.count,
          refundingPayments: refunding.count,
          voidedRewards: voidedRewards.count,
        },
      },
    });

    return true;
  });
}
