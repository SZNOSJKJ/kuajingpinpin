import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { applyMatch, estimateMatch } from "@/lib/services/matching";
import { failOverdueMatchPayments } from "@/lib/services/payment-timeout";

const applySchema = z.object({
  myShipmentId: z.string().min(1),
  targetShipmentId: z.string().min(1),
});

export const POST = handle(async (req) => {
  const user = await requireRole(["SELLER"]);
  const body = applySchema.parse(await parseJson(req));
  const result = await applyMatch({
    userId: user.id,
    myShipmentId: body.myShipmentId,
    targetShipmentId: body.targetShipmentId,
  });
  return ok(result, { status: result.idempotent ? 200 : 201 });
});

export const GET = handle(async (req) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  const url = new URL(req.url);

  if (url.searchParams.get("myShipmentId") && url.searchParams.get("targetShipmentId")) {
    const userForEstimate = await requireRole(["SELLER"]);
    const estimate = await estimateMatch({
      userId: userForEstimate.id,
      myShipmentId: url.searchParams.get("myShipmentId")!,
      targetShipmentId: url.searchParams.get("targetShipmentId")!,
    });
    return ok(estimate);
  }

  // 访问列表时顺带收敛超时未支付的拼单
  await failOverdueMatchPayments(user.role === "ADMIN" ? {} : { userId: user.id });

  const matches = await prisma.match.findMany({
    where: user.role === "ADMIN" ? {} : { parties: { some: { userId: user.id } } },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      parties: {
        include: {
          shipment: {
            include: {
              channel: { include: { forwarder: true, country: true } },
              originCity: true,
            },
          },
        },
      },
      insurance: { select: { policyNo: true, status: true } },
    },
  });

  return ok(
    matches.map((match) => {
      const myParty = match.parties.find((party) => party.userId === user.id);
      return {
        id: match.id,
        code: match.code,
        status: match.status,
        savingTotal: match.savingTotal.toFixed(2),
        platformFee: match.platformFee.toFixed(2),
        freightTotal: match.freightTotal.toFixed(2),
        paymentDeadline: match.paymentDeadline?.toISOString() ?? null,
        createdAt: match.createdAt.toISOString(),
        myConfirmed: myParty?.confirmedAt
          ? true
          : match.status !== "APPLYING",
        myNetSaving: myParty?.netSaving.toFixed(2) ?? null,
        myPayFreight: myParty?.payFreight.toFixed(2) ?? null,
        myPayPlatform: myParty?.payPlatform.toFixed(2) ?? null,
        channelName: match.parties[0]?.shipment.channel.name ?? null,
        forwarderName: match.parties[0]?.shipment.channel.forwarder.name ?? null,
        countryName: match.parties[0]?.shipment.channel.country.nameCn ?? null,
        originCityLabel: match.parties[0]
          ? `${match.parties[0].shipment.originCity.province} · ${match.parties[0].shipment.originCity.nameCn}`
          : null,
        insurance: match.insurance,
      };
    }),
  );
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
