import { prisma } from "../db";
import { ApiError } from "../api";
import { writeAudit } from "../audit";
import { tryAwardInviteReward } from "./invites";
import { failOverdueMatchPayments } from "./payment-timeout";
import { round2 } from "../money";
import type { PayStatus, Prisma } from "@prisma/client";

export type PaymentType = "PLATFORM_FEE" | "FREIGHT" | "LAST_MILE";

/** 平台线下收款账户：由环境变量配置，未配置时页面提示联系客服 */
export function getPlatformPayee() {
  const name = process.env.PLATFORM_PAYEE_NAME?.trim() || null;
  const account = process.env.PLATFORM_PAYEE_ACCOUNT?.trim() || null;
  const bank = process.env.PLATFORM_PAYEE_BANK?.trim() || null;
  const note = process.env.PLATFORM_PAYEE_NOTE?.trim() || null;
  return {
    name,
    account,
    bank,
    note,
    configured: Boolean(name && account && bank),
  };
}

export async function ensurePayment(params: {
  userId: string;
  matchId: string;
  type: PaymentType;
  actorRole: string;
}) {
  await failOverdueMatchPayments({ matchId: params.matchId });

  const match = await prisma.match.findUnique({
    where: { id: params.matchId },
    include: {
      parties: {
        include: {
          shipment: {
            select: { chargeableKg: true, port: { select: { lastMileUnitPrice: true } } },
          },
        },
      },
    },
  });
  if (!match) throw new ApiError(404, "MATCH_NOT_FOUND", "拼单不存在");

  const party = match.parties.find((item) => item.userId === params.userId);
  if (!party) throw new ApiError(403, "NOT_PARTY", "你不是该拼单参与方");
  if (match.status === "CANCELLED") {
    throw new ApiError(409, "MATCH_CANCELLED", "支付超时，拼单已失败，无法继续支付");
  }
  if (match.status === "APPLYING") {
    throw new ApiError(409, "MATCH_NOT_CONFIRMED", "双方尚未确认拼单，暂不可支付");
  }

  let amount: Prisma.Decimal;
  if (params.type === "PLATFORM_FEE") {
    amount = party.payPlatform;
  } else if (params.type === "LAST_MILE") {
    const unitPrice = party.shipment.port?.lastMileUnitPrice;
    if (!unitPrice) throw new ApiError(422, "LAST_MILE_RATE_MISSING", "该目的地港口未配置尾程单价");
    amount = round2(party.shipment.chargeableKg.times(unitPrice));
  } else {
    amount = party.payFreight;
  }

  const payment = await prisma.payment.upsert({
    where: {
      matchId_userId_type: {
        matchId: params.matchId,
        userId: params.userId,
        type: params.type,
      },
    },
    update: {},
    create: {
      matchId: params.matchId,
      userId: params.userId,
      type: params.type,
      amount,
      status: "UNPAID",
    },
  });

  const toPlatform = params.type !== "FREIGHT";

  return {
    payment: {
      id: payment.id,
      type: payment.type,
      amount: payment.amount.toFixed(2),
      status: payment.status,
      channelRef: payment.channelRef,
      paidAt: payment.paidAt?.toISOString() ?? null,
    },
    payee: toPlatform ? "平台" : "货代",
    payInstruction: toPlatform
      ? params.type === "LAST_MILE"
        ? "尾程派送费支付到平台监管账户，由平台安排美国同城派送"
        : "平台服务费支付到平台监管账户，支付成功后进入费用核销"
      : "货代运费直接支付给承运货代，请保留支付凭证",
    matchStatus: match.status,
  };
}

export async function settlePayment(params: {
  paymentId: string;
  channelRef: string;
  actorId: string;
  actorRole: string;
  action: string;
}) {
  const payment = await prisma.payment.findUnique({
    where: { id: params.paymentId },
    select: { id: true, matchId: true, userId: true, type: true, amount: true, status: true },
  });
  if (!payment) throw new ApiError(404, "PAYMENT_NOT_FOUND", "支付单不存在");

  if (payment.status === "PAID") {
    return { paymentId: payment.id, status: "PAID" as const, idempotent: true };
  }
  if (payment.status === "REFUNDING" || payment.status === "REFUNDED") {
    return { paymentId: payment.id, status: payment.status, idempotent: true };
  }

  // 拼单已取消后到账（迟到的网关回调或人工核销）：转入待退款，不标记为已到账
  const match = await prisma.match.findUnique({
    where: { id: payment.matchId },
    select: { status: true },
  });
  if (match?.status === "CANCELLED") {
    await prisma.payment.updateMany({
      where: { id: payment.id, status: { notIn: ["REFUNDING", "REFUNDED"] } },
      data: { status: "REFUNDING" },
    });
    const current = await prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
      select: { status: true },
    });
    return { paymentId: payment.id, status: current.status, idempotent: true };
  }

  const marked = await prisma.payment.updateMany({
    where: { id: payment.id, status: { not: "PAID" } },
    data: { status: "PAID", paidAt: new Date(), channelRef: params.channelRef },
  });

  if (marked.count === 0) {
    return { paymentId: payment.id, status: "PAID" as const, idempotent: true };
  }

  const remaining = await prisma.payment.count({
    where: { matchId: payment.matchId, status: { not: "PAID" } },
  });

  let matchStatus = "FEE_PENDING";
  if (remaining === 0) {
    const updated = await prisma.match.updateMany({
      where: { id: payment.matchId, status: { in: ["CONFIRMED", "FEE_PENDING"] } },
      data: { status: "FEE_PAID" },
    });
    if (updated.count > 0) matchStatus = "FEE_PAID";
    else {
      const current = await prisma.match.findUnique({
        where: { id: payment.matchId },
        select: { status: true },
      });
      matchStatus = current?.status ?? matchStatus;
    }
  } else {
    await prisma.match.updateMany({
      where: { id: payment.matchId, status: "CONFIRMED" },
      data: { status: "FEE_PENDING" },
    });
  }

  await writeAudit({
    actorId: params.actorId,
    actorRole: params.actorRole,
    action: params.action,
    targetType: "Payment",
    targetId: payment.id,
    detail: {
      matchId: payment.matchId,
      type: payment.type,
      amount: payment.amount.toFixed(2),
      channelRef: params.channelRef,
      matchStatus,
    },
  });

  // 邀请奖励：被邀请人首笔拼单的平台服务费支付成功后，给邀请人发抵用券（失败不影响支付结果）
  // 奖励暂停：拼单已取消或退款中不发放
  if (payment.type === "PLATFORM_FEE") {
    const match = await prisma.match.findUnique({
      where: { id: payment.matchId },
      select: { status: true },
    });
    if (match?.status !== "CANCELLED") {
      try {
        await tryAwardInviteReward(payment.userId, payment.matchId);
      } catch {
        console.error("[invite] 邀请奖励发放失败", { paymentId: payment.id });
      }
    }
  }

  return { paymentId: payment.id, status: "PAID" as const, idempotent: false, matchStatus };
}

interface PaymentViewSource {
  id: string;
  matchId: string;
  userId: string;
  type: PaymentType;
  amount: { toFixed: (digits: number) => string };
  status: string;
  channelRef: string | null;
  paidAt: Date | null;
  proofUrl: string | null;
  bankRef: string | null;
  rejectReason: string | null;
  submittedAt: Date | null;
  confirmedAt: Date | null;
  refundedAt: Date | null;
  refundedBy: string | null;
}

export function toPaymentView(payment: PaymentViewSource) {
  return {
    id: payment.id,
    matchId: payment.matchId,
    userId: payment.userId,
    type: payment.type,
    amount: payment.amount.toFixed(2),
    status: payment.status,
    channelRef: payment.channelRef,
    paidAt: payment.paidAt?.toISOString() ?? null,
    proofUrl: payment.proofUrl,
    bankRef: payment.bankRef,
    rejectReason: payment.rejectReason,
    submittedAt: payment.submittedAt?.toISOString() ?? null,
    confirmedAt: payment.confirmedAt?.toISOString() ?? null,
    refundedAt: payment.refundedAt?.toISOString() ?? null,
    refundedBy: payment.refundedBy,
  };
}

/** 卖家提交线下转账回单/流水号，进入待人工核销 */
export async function submitPaymentProof(params: {
  paymentId: string;
  userId: string;
  actorRole: string;
  proofUrl?: string | null;
  bankRef?: string | null;
}) {
  let payment = await prisma.payment.findUnique({ where: { id: params.paymentId } });
  if (!payment) throw new ApiError(404, "PAYMENT_NOT_FOUND", "支付单不存在");
  if (payment.userId !== params.userId) {
    throw new ApiError(403, "FORBIDDEN", "只能提交自己的支付凭证");
  }

  // 先收敛超时状态，避免拼单失败后仍可提交回单
  await failOverdueMatchPayments({ matchId: payment.matchId });
  payment = await prisma.payment.findUnique({ where: { id: params.paymentId } });
  if (!payment) throw new ApiError(404, "PAYMENT_NOT_FOUND", "支付单不存在");
  if (payment.status === "FAILED") {
    throw new ApiError(409, "MATCH_CANCELLED", "支付超时，拼单已失败，无法提交付款回单");
  }
  const match = await prisma.match.findUnique({
    where: { id: payment.matchId },
    select: { status: true },
  });
  if (match?.status === "CANCELLED") {
    throw new ApiError(409, "MATCH_CANCELLED", "拼单已失败，无法提交付款回单");
  }
  if (payment.status === "PAID") {
    throw new ApiError(409, "PAYMENT_ALREADY_PAID", "该支付单已核销，无需重复提交");
  }

  const proofUrl = params.proofUrl?.trim() || null;
  const bankRef = params.bankRef?.trim() || null;
  if (!proofUrl && !bankRef) {
    throw new ApiError(422, "PROOF_REQUIRED", "请上传付款回单或填写银行流水号");
  }

  // 事务内二次校验拼单与支付单状态，避免截止时刻与超时取消并发导致已失败支付单被改回支付成功
  const updated = await prisma.$transaction(async (tx) => {
    const currentMatch = await tx.match.findUnique({
      where: { id: payment.matchId },
      select: { status: true },
    });
    if (currentMatch?.status === "CANCELLED") {
      throw new ApiError(409, "MATCH_CANCELLED", "拼单已失败，无法提交付款回单");
    }

    const result = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: ["UNPAID", "SUCCESS", "PENDING_CONFIRM"] } },
      data: {
        status: "SUCCESS",
        proofUrl: proofUrl ?? payment.proofUrl,
        bankRef: bankRef ?? payment.bankRef,
        submittedAt: new Date(),
        rejectReason: null,
      },
    });
    if (result.count === 0) {
      throw new ApiError(409, "PAYMENT_STATUS_CHANGED", "支付单状态已变更，请刷新后重试");
    }

    return tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
  });

  await writeAudit({
    actorId: params.userId,
    actorRole: params.actorRole,
    action: "PAYMENT_PROOF_SUBMITTED",
    targetType: "Payment",
    targetId: payment.id,
    detail: {
      matchId: payment.matchId,
      type: payment.type,
      amount: payment.amount.toFixed(2),
      hasProofFile: Boolean(updated.proofUrl),
      bankRef: updated.bankRef,
    },
  });

  return toPaymentView(updated);
}

/** 管理员核销：通过后按已到账处理，触发费用状态流转 */
export async function confirmPayment(params: {
  paymentId: string;
  adminId: string;
  actorRole: string;
  channelRef?: string | null;
}) {
  const payment = await prisma.payment.findUnique({ where: { id: params.paymentId } });
  if (!payment) throw new ApiError(404, "PAYMENT_NOT_FOUND", "支付单不存在");

  if (payment.status === "PAID") {
    return { ...toPaymentView(payment), idempotent: true };
  }
  const match = await prisma.match.findUnique({
    where: { id: payment.matchId },
    select: { status: true },
  });
  if (match?.status === "CANCELLED") {
    throw new ApiError(409, "MATCH_CANCELLED", "拼单已取消，已支付款项请走退款流程");
  }
  if (payment.status !== "SUCCESS" && payment.status !== "PENDING_CONFIRM") {
    throw new ApiError(409, "PROOF_NOT_SUBMITTED", "该支付单尚未提交付款回单");
  }

  const channelRef = params.channelRef?.trim() || `OFFLINE-${payment.bankRef || payment.id}`;
  const settled = await settlePayment({
    paymentId: payment.id,
    channelRef,
    actorId: params.adminId,
    actorRole: params.actorRole,
    action: "PAYMENT_OFFLINE_CONFIRMED",
  });

  const updated = await prisma.payment.update({
    where: { id: payment.id },
    data: { confirmedBy: params.adminId, confirmedAt: new Date(), rejectReason: null },
  });

  return {
    ...toPaymentView(updated),
    idempotent: settled.idempotent,
    matchStatus: "matchStatus" in settled ? settled.matchStatus : undefined,
  };
}

/** 管理员驳回回单，退回待支付并记录原因 */
export async function rejectPayment(params: {
  paymentId: string;
  adminId: string;
  actorRole: string;
  reason: string;
}) {
  const payment = await prisma.payment.findUnique({ where: { id: params.paymentId } });
  if (!payment) throw new ApiError(404, "PAYMENT_NOT_FOUND", "支付单不存在");
  if (payment.status === "PAID") {
    throw new ApiError(409, "PAYMENT_ALREADY_PAID", "该支付单已核销，无法驳回");
  }
  const match = await prisma.match.findUnique({
    where: { id: payment.matchId },
    select: { status: true },
  });
  if (match?.status === "CANCELLED") {
    throw new ApiError(409, "MATCH_CANCELLED", "拼单已取消，已支付款项请走退款流程");
  }
  if (payment.status !== "SUCCESS" && payment.status !== "PENDING_CONFIRM") {
    throw new ApiError(409, "PROOF_NOT_SUBMITTED", "该支付单尚未提交付款回单");
  }

  const reason = params.reason.trim();
  if (!reason) throw new ApiError(422, "REASON_REQUIRED", "请填写驳回原因");

  const updated = await prisma.payment.update({
    where: { id: payment.id },
    data: {
      status: "UNPAID",
      rejectReason: reason,
      confirmedBy: params.adminId,
      confirmedAt: new Date(),
    },
  });

  await writeAudit({
    actorId: params.adminId,
    actorRole: params.actorRole,
    action: "PAYMENT_PROOF_REJECTED",
    targetType: "Payment",
    targetId: payment.id,
    detail: {
      matchId: payment.matchId,
      type: payment.type,
      amount: payment.amount.toFixed(2),
      reason,
    },
  });

  return toPaymentView(updated);
}

/** 管理员完成线下退款：待退款 -> 已退款；同时返还该支付单占用的买家抵用券 */
export async function refundPayment(params: {
  paymentId: string;
  adminId: string;
  actorRole: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: params.paymentId } });
    if (!payment) throw new ApiError(404, "PAYMENT_NOT_FOUND", "支付单不存在");

    if (payment.status === "REFUNDED") {
      return { payment, restoredCoupons: 0, idempotent: true as const };
    }
    if (payment.status !== "REFUNDING") {
      throw new ApiError(409, "PAYMENT_NOT_REFUNDING", "该支付单不在待退款状态");
    }

    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, status: "REFUNDING" },
      data: { status: "REFUNDED", refundedAt: new Date(), refundedBy: params.adminId },
    });
    if (claimed.count === 0) {
      const current = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
      return { payment: current, restoredCoupons: 0, idempotent: true as const };
    }

    const restored = await tx.coupon.updateMany({
      where: { usedPaymentId: payment.id, status: "USED" },
      data: { status: "UNUSED", usedAt: null, usedPaymentId: null },
    });

    const updated = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    return { payment: updated, restoredCoupons: restored.count, idempotent: false as const };
  });

  if (!result.idempotent) {
    await writeAudit({
      actorId: params.adminId,
      actorRole: params.actorRole,
      action: "PAYMENT_REFUNDED",
      targetType: "Payment",
      targetId: result.payment.id,
      detail: {
        matchId: result.payment.matchId,
        type: result.payment.type,
        amount: result.payment.amount.toFixed(2),
        bankRef: result.payment.bankRef,
        restoredCoupons: result.restoredCoupons,
      },
    });
  }

  return {
    ...toPaymentView(result.payment),
    restoredCoupons: result.restoredCoupons,
    idempotent: result.idempotent,
  };
}

const PAY_STATUSES: PayStatus[] = [
  "UNPAID",
  "PENDING_CONFIRM",
  "SUCCESS",
  "PAID",
  "FAILED",
  "REFUNDING",
  "REFUNDED",
];

/** 管理端支付核销列表 */
export async function listPaymentsForAdmin(params: { status?: string | null; keyword?: string | null }) {
  const status = params.status && PAY_STATUSES.includes(params.status as PayStatus)
    ? (params.status as PayStatus)
    : undefined;
  const keyword = params.keyword?.trim() || null;

  const rows = await prisma.payment.findMany({
    where: {
      ...(status ? { status } : {}),
      ...(keyword
        ? {
            OR: [
              { id: { contains: keyword, mode: "insensitive" as const } },
              { bankRef: { contains: keyword, mode: "insensitive" as const } },
              { match: { code: { contains: keyword, mode: "insensitive" as const } } },
              { user: { email: { contains: keyword, mode: "insensitive" as const } } },
            ],
          }
        : {}),
    },
    orderBy: { submittedAt: { sort: "desc", nulls: "last" } },
    take: 200,
    include: {
      match: { select: { id: true, code: true, status: true } },
      user: { select: { id: true, email: true, company: true } },
    },
  });

  return rows.map((row) => ({
    ...toPaymentView(row),
    matchCode: row.match.code,
    matchStatus: row.match.status,
    sellerEmail: row.user.email,
    sellerCompany: row.user.company,
  }));
}
