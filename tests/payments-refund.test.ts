import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const mocks = vi.hoisted(() => {
  const tx = {
    payment: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    coupon: {
      updateMany: vi.fn(),
    },
  };
  return {
    tx,
    prisma: { $transaction: vi.fn() },
    writeAudit: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/audit", () => ({ writeAudit: mocks.writeAudit }));
vi.mock("@/lib/services/invites", () => ({ tryAwardInviteReward: vi.fn() }));
vi.mock("@/lib/services/payment-timeout", () => ({ failOverdueMatchPayments: vi.fn() }));

import { refundPayment } from "@/lib/services/payments";

function makePayment(overrides: Record<string, unknown> = {}) {
  return {
    id: "pay_1",
    matchId: "match_1",
    userId: "user_1",
    type: "PLATFORM_FEE",
    amount: new Prisma.Decimal("100.00"),
    status: "REFUNDING",
    channelRef: null,
    paidAt: null,
    proofUrl: null,
    bankRef: "BANK-001",
    rejectReason: null,
    submittedAt: null,
    confirmedBy: null,
    confirmedAt: null,
    refundedAt: null,
    refundedBy: null,
    ...overrides,
  };
}

const adminParams = { paymentId: "pay_1", adminId: "admin_1", actorRole: "ADMIN" };
const refundedAt = new Date("2026-12-08T10:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.$transaction.mockImplementation(async (callback: (tx: typeof mocks.tx) => unknown) =>
    callback(mocks.tx),
  );
});

describe("退款完成", () => {
  it("待退款 -> 已退款，并返还该支付单占用的抵用券", async () => {
    mocks.tx.payment.findUnique.mockResolvedValue(makePayment());
    mocks.tx.payment.updateMany.mockResolvedValue({ count: 1 });
    mocks.tx.coupon.updateMany.mockResolvedValue({ count: 1 });
    mocks.tx.payment.findUniqueOrThrow.mockResolvedValue(
      makePayment({ status: "REFUNDED", refundedAt, refundedBy: "admin_1" }),
    );

    const result = await refundPayment(adminParams);

    expect(result.status).toBe("REFUNDED");
    expect(result.restoredCoupons).toBe(1);
    expect(result.idempotent).toBe(false);
    expect(result.refundedAt).toBe(refundedAt.toISOString());
    expect(result.refundedBy).toBe("admin_1");
    expect(mocks.tx.payment.updateMany).toHaveBeenCalledWith({
      where: { id: "pay_1", status: "REFUNDING" },
      data: expect.objectContaining({
        status: "REFUNDED",
        refundedBy: "admin_1",
        refundedAt: expect.any(Date),
      }),
    });
    expect(mocks.tx.coupon.updateMany).toHaveBeenCalledWith({
      where: { usedPaymentId: "pay_1", status: "USED" },
      data: { status: "UNUSED", usedAt: null, usedPaymentId: null },
    });
    expect(mocks.writeAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: "admin_1",
        action: "PAYMENT_REFUNDED",
        targetType: "Payment",
        targetId: "pay_1",
        detail: expect.objectContaining({
          matchId: "match_1",
          type: "PLATFORM_FEE",
          amount: "100.00",
          restoredCoupons: 1,
        }),
      }),
    );
  });

  it("无抵用券占用时仍完成退款，审计记录返还 0 张", async () => {
    mocks.tx.payment.findUnique.mockResolvedValue(makePayment());
    mocks.tx.payment.updateMany.mockResolvedValue({ count: 1 });
    mocks.tx.coupon.updateMany.mockResolvedValue({ count: 0 });
    mocks.tx.payment.findUniqueOrThrow.mockResolvedValue(
      makePayment({ status: "REFUNDED", refundedAt, refundedBy: "admin_1" }),
    );

    const result = await refundPayment(adminParams);

    expect(result.status).toBe("REFUNDED");
    expect(result.restoredCoupons).toBe(0);
    expect(result.idempotent).toBe(false);
    expect(mocks.writeAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "PAYMENT_REFUNDED",
        detail: expect.objectContaining({ restoredCoupons: 0 }),
      }),
    );
  });

  it("已退款的支付单重复操作保持幂等，不重复返券", async () => {
    mocks.tx.payment.findUnique.mockResolvedValue(
      makePayment({ status: "REFUNDED", refundedAt, refundedBy: "admin_1" }),
    );

    const result = await refundPayment(adminParams);

    expect(result.status).toBe("REFUNDED");
    expect(result.idempotent).toBe(true);
    expect(result.restoredCoupons).toBe(0);
    expect(mocks.tx.payment.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.coupon.updateMany).not.toHaveBeenCalled();
    expect(mocks.writeAudit).not.toHaveBeenCalled();
  });

  it("并发下状态已被其他请求改为已退款时按幂等返回", async () => {
    mocks.tx.payment.findUnique.mockResolvedValue(makePayment());
    mocks.tx.payment.updateMany.mockResolvedValue({ count: 0 });
    mocks.tx.payment.findUniqueOrThrow.mockResolvedValue(
      makePayment({ status: "REFUNDED", refundedAt, refundedBy: "admin_2" }),
    );

    const result = await refundPayment(adminParams);

    expect(result.idempotent).toBe(true);
    expect(result.restoredCoupons).toBe(0);
    expect(result.refundedBy).toBe("admin_2");
    expect(mocks.tx.coupon.updateMany).not.toHaveBeenCalled();
    expect(mocks.writeAudit).not.toHaveBeenCalled();
  });
});

describe("退款校验", () => {
  it("支付单不存在时返回 404", async () => {
    mocks.tx.payment.findUnique.mockResolvedValue(null);

    await expect(refundPayment(adminParams)).rejects.toMatchObject({
      status: 404,
      code: "PAYMENT_NOT_FOUND",
    });
    expect(mocks.tx.payment.updateMany).not.toHaveBeenCalled();
  });

  it("非待退款状态不允许标记已退款", async () => {
    mocks.tx.payment.findUnique.mockResolvedValue(makePayment({ status: "SUCCESS" }));

    await expect(refundPayment(adminParams)).rejects.toMatchObject({
      status: 409,
      code: "PAYMENT_NOT_REFUNDING",
    });
    expect(mocks.tx.payment.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.coupon.updateMany).not.toHaveBeenCalled();
  });
});
