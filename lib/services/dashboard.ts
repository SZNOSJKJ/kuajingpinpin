import { Prisma } from "@prisma/client";
import { prisma } from "../db";

/** 视为「拼单已成立」的状态（APPLYING / CANCELLED 不计入成交） */
export const CONFIRMED_MATCH_STATUSES = [
  "CONFIRMED",
  "FEE_PENDING",
  "FEE_PAID",
  "IN_TRANSIT",
  "ARRIVED",
  "DELIVERED",
] as const;

const MATCHED_SHIPMENT_STATUSES = ["MATCHED", "LOCKED", "CLOSED"] as const;

const DAY_MS = 86_400_000;

const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

interface DayBucket {
  key: string;
  label: string;
  matches: number;
  saving: number;
  platformFee: number;
  gmv: number;
  netSaving: number;
}

function buildRange(daysInput: number) {
  const days = Math.min(Math.max(Math.trunc(daysInput), 1), 90);
  const now = Date.now();
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    keys.push(dayFormatter.format(new Date(now - i * DAY_MS)));
  }
  // 首个桶的上海时区零点，与 Intl 分桶口径保持一致
  const since = new Date(`${keys[0]}T00:00:00+08:00`);
  return { days, keys, since };
}

function daySeries(keys: string[]): DayBucket[] {
  return keys.map((key) => ({
    key,
    label: key.slice(5),
    matches: 0,
    saving: 0,
    platformFee: 0,
    gmv: 0,
    netSaving: 0,
  }));
}

function money(value: Prisma.Decimal | null | undefined): string {
  return value ? value.toFixed(2) : "0.00";
}

function bucketOf(series: Map<string, DayBucket>, at: Date): DayBucket | undefined {
  return series.get(dayFormatter.format(at));
}

/** 平台运营看板：成交、分成、保险、拦截与客服时效 */
export async function getPlatformDashboard(daysInput = 14) {
  const { days, keys, since } = buildRange(daysInput);

  const [
    shipmentTotal,
    shipmentMatched,
    matchTotal,
    matchConfirmed,
    savingAgg,
    partyFreightAgg,
    forwarderGroups,
    forwarders,
    insuranceCount,
    insuranceAgg,
    insuranceRecent,
    sensitiveBlocked,
    conversationTotal,
    forcedAssign,
    recentMatches,
    rangeMatches,
    responseSamples,
  ] = await Promise.all([
    prisma.shipment.count(),
    prisma.shipment.count({ where: { status: { in: [...MATCHED_SHIPMENT_STATUSES] } } }),
    prisma.match.count(),
    prisma.match.count({ where: { status: { in: [...CONFIRMED_MATCH_STATUSES] } } }),
    prisma.match.aggregate({
      where: { status: { in: [...CONFIRMED_MATCH_STATUSES] } },
      _sum: { savingTotal: true, platformFee: true, freightTotal: true },
    }),
    prisma.matchParty.aggregate({
      where: { match: { status: { in: [...CONFIRMED_MATCH_STATUSES] } } },
      _sum: { originalFreight: true },
    }),
    prisma.match.groupBy({
      by: ["forwarderId"],
      where: { status: { in: [...CONFIRMED_MATCH_STATUSES] } },
      _count: { _all: true },
      _sum: { savingTotal: true, platformFee: true },
    }),
    prisma.forwarder.findMany({ select: { id: true, name: true } }),
    prisma.insurance.count(),
    prisma.insurance.aggregate({ _sum: { amount: true } }),
    prisma.insurance.count({ where: { createdAt: { gte: since } } }),
    prisma.auditLog.count({ where: { action: "SENSITIVE_GOODS_BLOCKED", createdAt: { gte: since } } }),
    prisma.conversation.count({ where: { createdAt: { gte: since } } }),
    prisma.auditLog.count({ where: { action: "CS_FORCE_ASSIGNED", createdAt: { gte: since } } }),
    prisma.match.findMany({
      orderBy: { createdAt: "desc" },
      take: 6,
      include: {
        parties: { include: { user: { select: { company: true, email: true } } } },
        insurance: { select: { policyNo: true } },
      },
    }),
    prisma.match.findMany({
      where: { createdAt: { gte: since } },
      select: { status: true, savingTotal: true, platformFee: true, freightTotal: true, createdAt: true },
    }),
    prisma.conversation.findMany({
      where: { createdAt: { gte: since }, assignedCsId: { not: null } },
      select: {
        createdAt: true,
        messages: {
          where: { senderRole: "CS" },
          orderBy: { createdAt: "asc" },
          take: 1,
          select: { createdAt: true },
        },
      },
      take: 500,
    }),
  ]);

  const savingTotal = savingAgg._sum.savingTotal ?? new Prisma.Decimal(0);
  const platformFee = savingAgg._sum.platformFee ?? new Prisma.Decimal(0);
  const gmv = savingAgg._sum.freightTotal ?? new Prisma.Decimal(0);
  const forwarderShare = savingTotal.minus(platformFee);
  const originalFreightTotal = partyFreightAgg._sum.originalFreight ?? new Prisma.Decimal(0);
  const savingRate = originalFreightTotal.isZero()
    ? 0
    : savingTotal.div(originalFreightTotal).times(1000).toDecimalPlaces(0).toNumber() / 10;

  const forwarderNameById = new Map(forwarders.map((item) => [item.id, item.name]));
  const forwarderActivity = forwarderGroups
    .map((group) => ({
      id: group.forwarderId,
      name: forwarderNameById.get(group.forwarderId) ?? "未知货代",
      matches: group._count._all,
      saving: money(group._sum.savingTotal),
      platformFee: money(group._sum.platformFee),
    }))
    .sort((a, b) => b.matches - a.matches)
    .slice(0, 5);

  const series = daySeries(keys);
  const byKey = new Map(series.map((item) => [item.key, item]));
  for (const match of rangeMatches) {
    const bucket = bucketOf(byKey, match.createdAt);
    if (!bucket) continue;
    bucket.matches += 1;
    if ((CONFIRMED_MATCH_STATUSES as readonly string[]).includes(match.status)) {
      bucket.saving += Number(match.savingTotal);
      bucket.platformFee += Number(match.platformFee);
      bucket.gmv += Number(match.freightTotal);
    }
  }

  const responseDeltas = responseSamples
    .map((conversation) => {
      const first = conversation.messages[0];
      if (!first) return null;
      const seconds = (first.createdAt.getTime() - conversation.createdAt.getTime()) / 1000;
      return seconds >= 0 ? seconds : null;
    })
    .filter((value): value is number => value !== null);
  const avgFirstResponseSeconds = responseDeltas.length
    ? Math.round(responseDeltas.reduce((sum, value) => sum + value, 0) / responseDeltas.length)
    : null;

  return {
    rangeDays: days,
    totals: {
      shipments: shipmentTotal,
      matchedShipments: shipmentMatched,
      matches: matchTotal,
      confirmedMatches: matchConfirmed,
      successRate: matchTotal ? Math.round((matchConfirmed / matchTotal) * 1000) / 10 : 0,
      savingTotal: money(savingTotal),
      savingRate,
      originalFreightTotal: money(originalFreightTotal),
      platformFee: money(platformFee),
      forwarderShare: money(forwarderShare),
      gmv: money(gmv),
      activeForwarders: forwarderGroups.length,
      insuranceCount,
      insuranceAmount: money(insuranceAgg._sum.amount),
      insuranceRecent,
      sensitiveBlocked,
      conversations: conversationTotal,
      forcedAssign,
      avgFirstResponseSeconds,
    },
    trend: series.map((item) => ({
      label: item.label,
      matches: item.matches,
      saving: item.saving.toFixed(2),
      platformFee: item.platformFee.toFixed(2),
      gmv: item.gmv.toFixed(2),
    })),
    forwarderActivity,
    recentMatches: recentMatches.map((match) => ({
      id: match.id,
      code: match.code,
      status: match.status,
      savingTotal: match.savingTotal.toFixed(2),
      platformFee: match.platformFee.toFixed(2),
      forwarderShare: match.savingTotal.minus(match.platformFee).toFixed(2),
      createdAt: match.createdAt.toISOString(),
      participants: match.parties.map((party) => party.user.company ?? party.user.email),
      insurancePolicyNo: match.insurance?.policyNo ?? null,
    })),
  };
}

/** 卖家看板：我的货件、拼单成果与待支付 */
export async function getSellerDashboard(userId: string, daysInput = 14) {
  const { days, keys, since } = buildRange(daysInput);
  const confirmedWhere = { match: { status: { in: [...CONFIRMED_MATCH_STATUSES] } } };

  const [shipmentTotal, shipmentMatched, matchCount, partyAgg, unpaidGrouped, recent, rangeParties] =
    await Promise.all([
      prisma.shipment.count({ where: { userId } }),
      prisma.shipment.count({ where: { userId, status: { in: [...MATCHED_SHIPMENT_STATUSES] } } }),
      prisma.matchParty.count({ where: { userId, ...confirmedWhere } }),
      prisma.matchParty.aggregate({
        where: { userId, ...confirmedWhere },
        _sum: { netSaving: true, payFreight: true, payPlatform: true },
      }),
      prisma.payment.groupBy({
        by: ["type", "status"],
        where: { userId },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      prisma.matchParty.findMany({
        where: { userId },
        orderBy: { match: { createdAt: "desc" } },
        take: 6,
        include: {
          match: {
            select: { id: true, code: true, status: true, savingTotal: true, createdAt: true },
          },
          shipment: { select: { productName: true } },
        },
      }),
      prisma.matchParty.findMany({
        where: { userId, match: { createdAt: { gte: since } } },
        select: { netSaving: true, match: { select: { createdAt: true } } },
      }),
    ]);

  const series = daySeries(keys);
  const byKey = new Map(series.map((item) => [item.key, item]));
  for (const party of rangeParties) {
    const bucket = bucketOf(byKey, party.match.createdAt);
    if (!bucket) continue;
    bucket.matches += 1;
    bucket.netSaving += Number(party.netSaving);
  }

  const unpaid = unpaidGrouped.filter((row) => row.status === "UNPAID");
  const unpaidCount = unpaid.reduce((sum, row) => sum + row._count._all, 0);
  const unpaidAmount = unpaid.reduce((sum, row) => sum + Number(row._sum.amount ?? 0), 0);

  return {
    rangeDays: days,
    totals: {
      shipments: shipmentTotal,
      matchedShipments: shipmentMatched,
      matches: matchCount,
      netSaving: money(partyAgg._sum.netSaving),
      payFreight: money(partyAgg._sum.payFreight),
      payPlatform: money(partyAgg._sum.payPlatform),
      unpaidCount,
      unpaidAmount: unpaidAmount.toFixed(2),
    },
    unpaidByType: unpaid.map((row) => ({
      type: row.type,
      count: row._count._all,
      amount: money(row._sum.amount),
    })),
    trend: series.map((item) => ({
      label: item.label,
      matches: item.matches,
      saving: item.netSaving.toFixed(2),
    })),
    recent: recent.map((party) => ({
      matchId: party.match.id,
      code: party.match.code,
      status: party.match.status,
      savingTotal: party.match.savingTotal.toFixed(2),
      myNetSaving: party.netSaving.toFixed(2),
      payFreight: party.payFreight.toFixed(2),
      payPlatform: party.payPlatform.toFixed(2),
      productName: party.shipment.productName,
      createdAt: party.match.createdAt.toISOString(),
    })),
  };
}
