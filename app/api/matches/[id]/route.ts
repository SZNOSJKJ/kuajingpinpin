import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { loadMatchForViewer } from "@/lib/services/match-view";
import { serializeCombined } from "@/lib/services/matching";
import { failOverdueMatchPayments } from "@/lib/services/payment-timeout";
import { toPublicShipment } from "@/lib/serializers/shipment";
import { prisma } from "@/lib/db";

export const GET = handle(async (_req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  // 访问详情时先收敛超时未支付的拼单
  await failOverdueMatchPayments({ matchId: params.id });
  const { match } = await loadMatchForViewer(params.id, user);
  const myParty = match.parties.find((party) => party.userId === user.id);

  const [trackingCount, conflicts] = await Promise.all([
    prisma.trackingEvent.count({ where: { matchId: match.id } }),
    prisma.trackingEvent.count({ where: { matchId: match.id, outOfOrder: true } }),
  ]);

  return ok({
    id: match.id,
    code: match.code,
    status: match.status,
    createdAt: match.createdAt.toISOString(),
    paymentDeadline: match.paymentDeadline?.toISOString() ?? null,
    arrivedAt: match.arrivedAt?.toISOString() ?? null,
    savingChargeKg: match.savingChargeKg?.toFixed(2) ?? null,
    savingTotal: match.savingTotal.toFixed(2),
    platformFee: match.platformFee.toFixed(2),
    freightTotal: match.freightTotal.toFixed(2),
    unitPrice: match.unitPrice?.toFixed(2) ?? null,
    parties: match.parties.map((party) => ({
      userId: party.userId,
      company: party.userId === user.id || user.role === "ADMIN" ? party.user.company : null,
      isMe: party.userId === user.id,
      shipmentId: party.shipmentId,
      shipment: toPublicShipment(party.shipment),
      productName: party.userId === user.id ? party.shipment.productName : undefined,
      confirmedAt: party.confirmedAt?.toISOString() ?? null,
      originalFreight: party.originalFreight.toFixed(2),
      netSaving: party.netSaving.toFixed(2),
      payFreight: party.payFreight.toFixed(2),
      payPlatform: party.payPlatform.toFixed(2),
      payments: match.payments
        .filter((payment) => payment.userId === party.userId)
        .map((payment) => ({
          id: payment.id,
          type: payment.type,
          amount: payment.amount.toFixed(2),
          status: payment.status,
          paidAt: payment.paidAt?.toISOString() ?? null,
        })),
    })),
    feeSnapshot:
      user.role === "ADMIN" && match.fees[0]
        ? { payload: match.fees[0].payload, formula: match.fees[0].formula, createdAt: match.fees[0].createdAt.toISOString() }
        : null,
    insurance: match.insurance
      ? {
          id: match.insurance.id,
          policyNo: match.insurance.policyNo,
          amount: match.insurance.amount.toFixed(2),
          startAt: match.insurance.startAt.toISOString(),
          endAt: match.insurance.endAt.toISOString(),
          insurerName: match.insurance.insurerName,
          coverage: match.insurance.coverage,
          status: match.insurance.status,
          hasFile: Boolean(match.insurance.fileUrl),
          fileSource: match.insurance.fileSource,
        }
      : null,
    tracking: { count: trackingCount, outOfOrder: conflicts },
    canConfirm: match.status === "APPLYING" && Boolean(myParty) && !myParty?.confirmedAt,
    myConfirmed: Boolean(myParty?.confirmedAt),
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
