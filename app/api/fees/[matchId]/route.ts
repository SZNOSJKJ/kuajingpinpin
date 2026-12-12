import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { loadMatchForViewer } from "@/lib/services/match-view";
import { toPublicShipment } from "@/lib/serializers/shipment";
import { getPlatformPayee, toPaymentView } from "@/lib/services/payments";
import { failOverdueMatchPayments } from "@/lib/services/payment-timeout";

export const GET = handle(async (_req, { params }: { params: { matchId: string } }) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  // 读取费用前先收敛超时未支付的拼单
  await failOverdueMatchPayments({ matchId: params.matchId });
  const { match } = await loadMatchForViewer(params.matchId, user);
  const lastMileByUser = new Map(
    match.payments.filter((payment) => payment.type === "LAST_MILE").map((payment) => [payment.userId, payment.amount]),
  );

  return ok({
    matchId: match.id,
    code: match.code,
    status: match.status,
    paymentDeadline: match.paymentDeadline?.toISOString() ?? null,
    feeSnapshot:
      user.role === "ADMIN" && match.fees[0]
        ? {
            payload: match.fees[0].payload,
            formula: match.fees[0].formula,
            createdAt: match.fees[0].createdAt.toISOString(),
          }
        : null,
    parties: match.parties.map((party) => ({
      userId: party.userId,
      company: party.userId === user.id || user.role === "ADMIN" ? party.user.company : null,
      isMe: party.userId === user.id,
      shipment: toPublicShipment(party.shipment),
      productName: party.userId === user.id ? party.shipment.productName : undefined,
      chargeableKg: party.shipment.chargeableKg.toFixed(2),
      originalFreight: party.originalFreight.toFixed(2),
      netSaving: party.netSaving.toFixed(2),
      payFreight: party.payFreight.toFixed(2),
      payPlatform: party.payPlatform.toFixed(2),
      lastMileFee: lastMileByUser.get(party.userId)?.toFixed(2) ?? null,
      paidTotal: party.payFreight
        .plus(party.payPlatform)
        .plus(lastMileByUser.get(party.userId) ?? 0)
        .toFixed(2),
      confirmedAt: party.confirmedAt?.toISOString() ?? null,
    })),
    payments: match.payments.map((payment) => ({
      ...toPaymentView(payment),
      isMe: payment.userId === user.id,
    })),
    payee: getPlatformPayee(),
    totals: {
      freightTotal: match.freightTotal.toFixed(2),
      platformFee: match.platformFee.toFixed(2),
      savingTotal: match.savingTotal.toFixed(2),
      payFreightSum: match.parties.reduce((acc, party) => acc + Number(party.payFreight), 0).toFixed(2),
      payPlatformSum: match.parties.reduce((acc, party) => acc + Number(party.payPlatform), 0).toFixed(2),
      lastMileTotal: match.payments
        .filter((payment) => payment.type === "LAST_MILE")
        .reduce((acc, payment) => acc + Number(payment.amount), 0)
        .toFixed(2),
    },
    insurance: match.insurance
      ? {
          policyNo: match.insurance.policyNo,
          amount: match.insurance.amount.toFixed(2),
          insurerName: match.insurance.insurerName,
          coverage: match.insurance.coverage,
          startAt: match.insurance.startAt.toISOString(),
          endAt: match.insurance.endAt.toISOString(),
        }
      : null,
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
