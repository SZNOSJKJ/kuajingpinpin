import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { failOverdueMatchPayments } from "@/lib/services/payment-timeout";
import {
  confirmPayment,
  refundPayment,
  rejectPayment,
  settlePayment,
  submitPaymentProof,
} from "@/lib/services/payments";
import { tryAwardInviteReward } from "@/lib/services/invites";
import {
  createPaymentFlowFixture,
  resetPaymentFlowFixture,
  type PaymentFlowFixtureHandle,
} from "../fixtures/payment-flow";

let fixture: PaymentFlowFixtureHandle;

beforeAll(async () => {
  fixture = await createPaymentFlowFixture({ prefix: "IT" });
});

beforeEach(async () => {
  await resetPaymentFlowFixture(fixture);
});

afterAll(async () => {
  await fixture.cleanup();
  await prisma.$disconnect();
});

describe("支付状态流转（集成）", () => {
  it("提交回单 → 管理员核销 → 四笔到账后拼单费用结清", async () => {
    for (const paymentId of fixture.paymentIds) {
      const target = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
      await submitPaymentProof({
        paymentId,
        userId: target.userId,
        actorRole: "SELLER",
        bankRef: `BANK-${paymentId}`,
      });
    }

    const submitted = await prisma.payment.findMany({ where: { matchId: fixture.matchId } });
    expect(submitted).toHaveLength(4);
    expect(submitted.every((payment) => payment.status === "SUCCESS")).toBe(true);

    let lastMatchStatus: string | undefined;
    for (const paymentId of fixture.paymentIds) {
      const result = await confirmPayment({
        paymentId,
        adminId: fixture.admin.id,
        actorRole: "ADMIN",
      });
      expect(result.status).toBe("PAID");
      lastMatchStatus = ("matchStatus" in result ? result.matchStatus : undefined) ?? lastMatchStatus;
    }

    expect(lastMatchStatus).toBe("FEE_PAID");
    const match = await prisma.match.findUniqueOrThrow({ where: { id: fixture.matchId } });
    expect(match.status).toBe("FEE_PAID");
    const paid = await prisma.payment.findMany({ where: { matchId: fixture.matchId } });
    expect(paid.every((payment) => payment.status === "PAID")).toBe(true);
  });

  it("驳回后支付单退回待支付，重新提交后可正常核销", async () => {
    await submitPaymentProof({
      paymentId: fixture.platformAId,
      userId: fixture.sellerA.id,
      actorRole: "SELLER",
      bankRef: "BANK-REJECT-1",
    });

    await rejectPayment({
      paymentId: fixture.platformAId,
      adminId: fixture.admin.id,
      actorRole: "ADMIN",
      reason: "流水号不清晰",
    });

    const rejected = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.platformAId } });
    expect(rejected.status).toBe("UNPAID");
    expect(rejected.rejectReason).toBe("流水号不清晰");

    await expect(
      confirmPayment({ paymentId: fixture.platformAId, adminId: fixture.admin.id, actorRole: "ADMIN" }),
    ).rejects.toMatchObject({ code: "PROOF_NOT_SUBMITTED" });

    await submitPaymentProof({
      paymentId: fixture.platformAId,
      userId: fixture.sellerA.id,
      actorRole: "SELLER",
      bankRef: "BANK-REJECT-2",
    });
    const confirmed = await confirmPayment({
      paymentId: fixture.platformAId,
      adminId: fixture.admin.id,
      actorRole: "ADMIN",
    });
    expect(confirmed.status).toBe("PAID");
  });

  it("超时取消：已支付转待退款、未支付失败、奖励作废，退款后返券", async () => {
    const buyerCoupon = await prisma.coupon.create({
      data: {
        userId: fixture.sellerA.id,
        amount: new Prisma.Decimal("10.00"),
        status: "USED",
        usedAt: new Date(),
        usedPaymentId: fixture.platformAId,
        source: "TEST_BUYER_COUPON",
      },
    });
    const rewardCoupon = await prisma.coupon.create({
      data: {
        userId: fixture.sellerB.id,
        amount: new Prisma.Decimal("500.00"),
        status: "UNUSED",
        inviteRelationId: fixture.relationId,
      },
    });
    await prisma.inviteRelation.update({
      where: { id: fixture.relationId },
      data: { qualifiedAt: new Date(), qualifiedMatchId: fixture.matchId },
    });
    await prisma.match.update({
      where: { id: fixture.matchId },
      data: { paymentDeadline: new Date(Date.now() - 60 * 1000) },
    });
    await prisma.payment.update({ where: { id: fixture.platformAId }, data: { status: "SUCCESS" } });
    await prisma.payment.update({ where: { id: fixture.platformBId }, data: { status: "PAID" } });

    const result = await failOverdueMatchPayments({ matchId: fixture.matchId });
    expect(result.failed).toBe(1);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: fixture.matchId } });
    expect(match.status).toBe("CANCELLED");

    const payments = await prisma.payment.findMany({ where: { matchId: fixture.matchId } });
    expect(payments.find((payment) => payment.id === fixture.platformAId)?.status).toBe("REFUNDING");
    expect(payments.find((payment) => payment.id === fixture.platformBId)?.status).toBe("REFUNDING");
    expect(
      payments
        .filter((payment) => ![fixture.platformAId, fixture.platformBId].includes(payment.id))
        .every((payment) => payment.status === "FAILED"),
    ).toBe(true);

    const buyerAfterCancel = await prisma.coupon.findUniqueOrThrow({ where: { id: buyerCoupon.id } });
    expect(buyerAfterCancel.status).toBe("USED");
    const rewardAfterCancel = await prisma.coupon.findUniqueOrThrow({ where: { id: rewardCoupon.id } });
    expect(rewardAfterCancel.status).toBe("VOID");

    const shipments = await prisma.shipment.findMany({
      where: { id: { in: [fixture.shipmentAId, fixture.shipmentBId] } },
    });
    expect(shipments.every((shipment) => shipment.status === "PENDING_REVIEW")).toBe(true);

    await expect(
      confirmPayment({ paymentId: fixture.platformAId, adminId: fixture.admin.id, actorRole: "ADMIN" }),
    ).rejects.toMatchObject({ code: "MATCH_CANCELLED" });

    const lateFailed = payments.find((payment) => payment.status === "FAILED")!;
    const settled = await settlePayment({
      paymentId: lateFailed.id,
      channelRef: "LATE-CALLBACK",
      actorId: fixture.admin.id,
      actorRole: "ADMIN",
      action: "PAYMENT_SETTLED",
    });
    expect(settled.status).toBe("REFUNDING");

    const refunded = await refundPayment({
      paymentId: fixture.platformAId,
      adminId: fixture.admin.id,
      actorRole: "ADMIN",
    });
    expect(refunded.status).toBe("REFUNDED");
    expect(refunded.restoredCoupons).toBe(1);

    const buyerAfterRefund = await prisma.coupon.findUniqueOrThrow({ where: { id: buyerCoupon.id } });
    expect(buyerAfterRefund.status).toBe("UNUSED");
    expect(buyerAfterRefund.usedPaymentId).toBeNull();
    expect(buyerAfterRefund.usedAt).toBeNull();

    await prisma.inviteRelation.update({
      where: { id: fixture.relationId },
      data: { qualifiedAt: null, qualifiedMatchId: null },
    });
    const noReward = await tryAwardInviteReward(fixture.sellerA.id, fixture.matchId);
    expect(noReward.rewarded).toBe(false);
  });

  it("全部为历史待核销状态时不判定超时", async () => {
    await prisma.match.update({
      where: { id: fixture.matchId },
      data: { paymentDeadline: new Date(Date.now() - 60 * 1000) },
    });
    await prisma.payment.updateMany({
      where: { matchId: fixture.matchId },
      data: { status: "PENDING_CONFIRM" },
    });

    const result = await failOverdueMatchPayments({ matchId: fixture.matchId });
    expect(result.failed).toBe(0);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: fixture.matchId } });
    expect(match.status).toBe("FEE_PENDING");
  });
});

describe("支付流转边界值（集成）", () => {
  const deadline = new Date("2026-12-08T00:00:00.000Z");

  it("支付截止时间恰好到达时判定超时", async () => {
    await prisma.match.update({
      where: { id: fixture.matchId },
      data: { paymentDeadline: deadline },
    });

    const result = await failOverdueMatchPayments({ matchId: fixture.matchId, now: deadline });
    expect(result.failed).toBe(1);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: fixture.matchId } });
    expect(match.status).toBe("CANCELLED");
  });

  it("支付截止时间前 1 毫秒不判定超时", async () => {
    await prisma.match.update({
      where: { id: fixture.matchId },
      data: { paymentDeadline: deadline },
    });

    const result = await failOverdueMatchPayments({
      matchId: fixture.matchId,
      now: new Date(deadline.getTime() - 1),
    });
    expect(result.failed).toBe(0);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: fixture.matchId } });
    expect(match.status).toBe("FEE_PENDING");
  });

  it("未设置支付截止时间时不判定超时", async () => {
    await prisma.match.update({
      where: { id: fixture.matchId },
      data: { paymentDeadline: null },
    });

    const result = await failOverdueMatchPayments({ matchId: fixture.matchId });
    expect(result.failed).toBe(0);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: fixture.matchId } });
    expect(match.status).toBe("FEE_PENDING");
  });

  it("4 笔均为已提交状态（成功/到账/待核销）时不判定超时", async () => {
    const submitted: Array<"SUCCESS" | "PAID" | "PENDING_CONFIRM"> = [
      "SUCCESS",
      "PAID",
      "PENDING_CONFIRM",
      "SUCCESS",
    ];
    for (let index = 0; index < fixture.paymentIds.length; index += 1) {
      await prisma.payment.update({
        where: { id: fixture.paymentIds[index] },
        data: { status: submitted[index] },
      });
    }
    await prisma.match.update({
      where: { id: fixture.matchId },
      data: { paymentDeadline: new Date(Date.now() - 60 * 1000) },
    });

    const result = await failOverdueMatchPayments({ matchId: fixture.matchId });
    expect(result.failed).toBe(0);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: fixture.matchId } });
    expect(match.status).toBe("FEE_PENDING");
  });

  it("3/4 已提交、1 笔未支付时判定超时并区分退款与失败", async () => {
    for (const paymentId of fixture.paymentIds.slice(0, 3)) {
      await prisma.payment.update({ where: { id: paymentId }, data: { status: "SUCCESS" } });
    }
    await prisma.match.update({
      where: { id: fixture.matchId },
      data: { paymentDeadline: new Date(Date.now() - 60 * 1000) },
    });

    const result = await failOverdueMatchPayments({ matchId: fixture.matchId });
    expect(result.failed).toBe(1);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: fixture.matchId } });
    expect(match.status).toBe("CANCELLED");

    const payments = await prisma.payment.findMany({ where: { matchId: fixture.matchId } });
    expect(payments.filter((payment) => payment.status === "REFUNDING")).toHaveLength(3);
    expect(payments.filter((payment) => payment.status === "FAILED")).toHaveLength(1);
  });

  it("支付单不足 4 笔时，现有支付单全部成功仍判定超时", async () => {
    const removed = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.platformAId } });
    try {
      await prisma.payment.delete({ where: { id: removed.id } });
      await prisma.payment.updateMany({
        where: { matchId: fixture.matchId },
        data: { status: "SUCCESS" },
      });
      await prisma.match.update({
        where: { id: fixture.matchId },
        data: { paymentDeadline: new Date(Date.now() - 60 * 1000) },
      });

      const result = await failOverdueMatchPayments({ matchId: fixture.matchId });
      expect(result.failed).toBe(1);

      const match = await prisma.match.findUniqueOrThrow({ where: { id: fixture.matchId } });
      expect(match.status).toBe("CANCELLED");
    } finally {
      await prisma.payment.create({ data: removed });
    }
  });
});
