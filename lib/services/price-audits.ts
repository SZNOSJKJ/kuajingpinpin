import { Prisma } from "@prisma/client";
import type { Penalty } from "@prisma/client";
import { prisma } from "../db";
import { ApiError } from "../api";
import { Decimal, round2, round4, sumDecimal } from "../money";
import { writeAudit } from "../audit";
import { APPEAL_WINDOW_DAYS } from "../constants";
import { CONFIRMED_MATCH_STATUSES } from "./dashboard";

const CONFIRMED = [...CONFIRMED_MATCH_STATUSES];

type Actor = { id: string; role: string };
export type AuditTriggerInput = "SPOT_CHECK" | "SIGNAL" | "COMPLAINT";
export type AuditResultInput = "PASS" | "SUSPECT" | "FALSE";

function dec(value: Prisma.Decimal | null | undefined): Decimal {
  return new Decimal(value ?? 0);
}

/** 参考值 = 单票计费重 × 渠道单价（只读渠道价格口径） */
function referenceOf(chargeableKg: Prisma.Decimal, unitPrice: Prisma.Decimal | null): Decimal {
  const unit = dec(unitPrice);
  return unit.gt(0) ? round2(dec(chargeableKg).times(unit)) : new Decimal(0);
}

/** 偏差率 = |填报 − 参考| ÷ 参考，仅用于排序与提示，不参与结算 */
function deviationOf(declared: Decimal, reference: Decimal): Decimal {
  if (reference.lte(0)) return new Decimal(0);
  // 字段精度 Decimal(6,4)，上限 99.9999
  return Decimal.min(round4(declared.minus(reference).abs().div(reference)), new Decimal("99.9999"));
}

function directionOf(declared: Decimal, reference: Decimal): "LOW" | "HIGH" | "MATCH" {
  if (declared.lt(reference)) return "LOW";
  if (declared.gt(reference)) return "HIGH";
  return "MATCH";
}

export interface SettlementSplit {
  S: Decimal;
  P: Decimal;
  R: Decimal;
  netSaving: Decimal;
  payPlatform: Decimal;
}

/** 按 R1 口径：S = Σ原运费 − 合并应付 C；P = 30%S，R = 70%S，净节约与平台费各对半 */
function splitFees(saving: Decimal): SettlementSplit {
  const P = round2(saving.times("0.30"));
  const R = round2(saving.times("0.70"));
  return {
    S: round2(saving),
    P,
    R,
    netSaving: round2(R.div(2)),
    payPlatform: round2(P.div(2)),
  };
}

export async function getPriceAuditPool() {
  const parties = await prisma.matchParty.findMany({
    where: { match: { status: { in: CONFIRMED } } },
    include: {
      match: { select: { id: true, code: true, status: true, unitPrice: true } },
      shipment: {
        select: {
          id: true,
          chargeableKg: true,
          priceListId: true,
          channel: { select: { name: true } },
        },
      },
      user: { select: { company: true, email: true } },
    },
    orderBy: { match: { createdAt: "desc" } },
    take: 300,
  });
  if (parties.length === 0) return [];

  const audited = await prisma.priceAudit.findMany({
    where: { shipmentId: { in: parties.map((party) => party.shipmentId) } },
    select: { shipmentId: true },
  });
  const auditedSet = new Set(audited.map((item) => item.shipmentId));

  return parties
    .filter((party) => !auditedSet.has(party.shipmentId))
    .map((party) => {
      const declared = round2(party.originalFreight);
      const reference = referenceOf(party.shipment.chargeableKg, party.match.unitPrice);
      const devRate = deviationOf(declared, reference);
      return {
        shipmentId: party.shipmentId,
        matchId: party.match.id,
        matchCode: party.match.code,
        matchStatus: party.match.status,
        seller: party.user.company ?? party.user.email,
        channelName: party.shipment.channel.name,
        declared: declared.toFixed(2),
        reference: reference.toFixed(2),
        delta: declared.minus(reference).toFixed(2),
        devRate: devRate.toFixed(4),
        direction: directionOf(declared, reference),
        priceListId: party.shipment.priceListId,
      };
    })
    .sort((a, b) => Number(b.devRate) - Number(a.devRate));
}

export async function createPriceAudit(
  actor: Actor,
  input: { shipmentId: string; trigger: AuditTriggerInput; evidenceUrls?: string[] },
) {
  const party = await prisma.matchParty.findUnique({
    where: { shipmentId: input.shipmentId },
    include: { match: true, shipment: true },
  });
  if (!party) throw new ApiError(404, "SHIPMENT_NOT_IN_MATCH", "该货件未参与拼单，无法抽查");
  if (!(CONFIRMED as string[]).includes(party.match.status)) {
    throw new ApiError(409, "MATCH_NOT_SETTLED", "仅已成立拼单可进入抽查");
  }
  const exists = await prisma.priceAudit.findFirst({
    where: { shipmentId: input.shipmentId },
    select: { id: true },
  });
  if (exists) throw new ApiError(409, "AUDIT_EXISTS", "该货件已存在抽查记录，不可重复创建");

  const declared = round2(party.originalFreight);
  const reference = referenceOf(party.shipment.chargeableKg, party.match.unitPrice);
  const devRate = deviationOf(declared, reference);

  const audit = await prisma.priceAudit.create({
    data: {
      shipmentId: input.shipmentId,
      trigger: input.trigger,
      declared,
      reference,
      devRate,
      priceListId: party.shipment.priceListId,
      evidenceUrls: input.evidenceUrls?.length ? input.evidenceUrls : undefined,
    },
  });

  await writeAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: "PRICE_AUDIT_CREATED",
    targetType: "PriceAudit",
    targetId: audit.id,
    detail: { matchId: party.matchId, trigger: input.trigger, devRate: devRate.toFixed(4) },
  });

  return { id: audit.id, shipmentId: audit.shipmentId, devRate: devRate.toFixed(4) };
}

export async function listPriceAudits() {
  const audits = await prisma.priceAudit.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  if (audits.length === 0) return [];

  const shipmentIds = audits.map((audit) => audit.shipmentId);
  const [parties, reviewers] = await Promise.all([
    prisma.matchParty.findMany({
      where: { shipmentId: { in: shipmentIds } },
      include: {
        match: { select: { id: true, code: true, status: true } },
        shipment: { select: { channel: { select: { name: true } } } },
        user: { select: { company: true, email: true } },
      },
    }),
    prisma.user.findMany({
      where: { id: { in: audits.map((audit) => audit.reviewedBy).filter((id): id is string => !!id) } },
      select: { id: true, email: true, company: true },
    }),
  ]);

  const partyByShipment = new Map(parties.map((party) => [party.shipmentId, party]));
  const reviewerById = new Map(reviewers.map((user) => [user.id, user.company ?? user.email]));

  return audits.map((audit) => {
    const party = partyByShipment.get(audit.shipmentId);
    const declared = dec(audit.declared);
    const reference = dec(audit.reference);
    return {
      id: audit.id,
      shipmentId: audit.shipmentId,
      matchId: party?.match.id ?? null,
      matchCode: party?.match.code ?? null,
      matchStatus: party?.match.status ?? null,
      seller: party ? (party.user.company ?? party.user.email) : "-",
      channelName: party?.shipment.channel.name ?? "-",
      declared: declared.toFixed(2),
      reference: reference.toFixed(2),
      delta: declared.minus(reference).toFixed(2),
      devRate: dec(audit.devRate).toFixed(4),
      direction: directionOf(declared, reference),
      trigger: audit.trigger,
      result: audit.reviewedAt ? audit.result : "PENDING",
      reason: audit.reason,
      evidenceUrls: Array.isArray(audit.evidenceUrls) ? (audit.evidenceUrls as string[]) : [],
      priceListId: audit.priceListId,
      reviewedBy: audit.reviewedBy ? (reviewerById.get(audit.reviewedBy) ?? audit.reviewedBy) : null,
      reviewedAt: audit.reviewedAt?.toISOString() ?? null,
      createdAt: audit.createdAt.toISOString(),
    };
  });
}

interface JudgeSummary {
  declaredSplit: { S: string; P: string; R: string; netSaving: string };
  realSplit: { S: string; P: string; R: string; netSaving: string };
  platformShortfall: string;
  parties: {
    partyId: string;
    declaredOriginal: string;
    realOriginal: string;
    declaredTotal: string;
    realTotal: string;
    improperGain: string;
    loss: string;
    isFalse: boolean;
  }[];
  penaltyTotal: string;
  compensationTotal: string;
  note: string;
}

function serializeSplit(split: SettlementSplit) {
  return {
    S: split.S.toFixed(2),
    P: split.P.toFixed(2),
    R: split.R.toFixed(2),
    netSaving: split.netSaving.toFixed(2),
  };
}

export interface AuditPenaltyRow {
  index: number;
  type: "PENALTY" | "COMPENSATION";
  basis: string;
  baseAmount: Decimal;
  multiplier: Decimal;
  amount: Decimal;
  note: string | null;
}

export interface AuditSettlement {
  declaredSplit: SettlementSplit;
  realSplit: SettlementSplit;
  declaredTotal: Decimal[];
  realTotal: Decimal[];
  improperGain: Decimal[];
  losses: Decimal[];
  penalties: AuditPenaltyRow[];
  penaltyTotal: Decimal;
  compensationTotal: Decimal;
}

/**
 * R1 口径虚报追缴算例（纯函数，便于单测）：
 * S = Σ原运费 − 合并应付 C；U_i = MAX(0, 应缴_real − 实缴_declared)；
 * 违约金 = 2×U；赔付 = min(L_j, 已收罚金)。
 */
export function computeAuditSettlement(input: {
  freightTotal: Decimal.Value;
  declared: Decimal.Value[];
  real: Decimal.Value[];
  falseIndexes: number[];
}): AuditSettlement {
  const C = round2(input.freightTotal);
  const declared = input.declared.map((value) => round2(value));
  const real = input.real.map((value) => round2(value));
  const falseSet = new Set(input.falseIndexes);

  const declaredSplit = splitFees(Decimal.max(0, sumDecimal(declared).minus(C)));
  const realSplit = splitFees(Decimal.max(0, sumDecimal(real).minus(C)));
  const declaredTotal = declared.map((value) => round2(value.minus(declaredSplit.netSaving)));
  const realTotal = real.map((value) => round2(value.minus(realSplit.netSaving)));

  const improperGain = declared.map((_, index) =>
    falseSet.has(index) ? Decimal.max(0, realTotal[index].minus(declaredTotal[index])) : new Decimal(0),
  );
  const losses = declared.map((_, index) =>
    falseSet.has(index) ? new Decimal(0) : Decimal.max(0, declaredTotal[index].minus(realTotal[index])),
  );

  const penalties: AuditPenaltyRow[] = [];
  declared.forEach((_, index) => {
    if (!improperGain[index].gt(0)) return;
    penalties.push({
      index,
      type: "PENALTY",
      basis: `虚报差额 ${declared[index].minus(real[index]).toFixed(2)}，不当获利 ${improperGain[index].toFixed(2)}`,
      baseAmount: improperGain[index],
      multiplier: new Decimal(2),
      amount: round2(improperGain[index].times(2)),
      note: null,
    });
  });

  let remaining = penalties.reduce<Decimal>((sum, row) => sum.plus(row.amount), new Decimal(0));
  const penaltyTotal = remaining;
  let compensationTotal = new Decimal(0);

  losses.forEach((loss, index) => {
    if (!loss.gt(0) || !remaining.gt(0)) return;
    const amount = Decimal.min(loss, remaining);
    remaining = remaining.minus(amount);
    compensationTotal = compensationTotal.plus(amount);
    penalties.push({
      index,
      type: "COMPENSATION",
      basis: `未虚报方损失 ${loss.toFixed(2)}`,
      baseAmount: loss,
      multiplier: new Decimal(1),
      amount: round2(amount),
      note: loss.gt(amount) ? `超出已收罚金部分挂账 ${loss.minus(amount).toFixed(2)} 元` : null,
    });
  });

  return {
    declaredSplit,
    realSplit,
    declaredTotal,
    realTotal,
    improperGain,
    losses,
    penalties,
    penaltyTotal,
    compensationTotal,
  };
}

export async function judgePriceAudit(
  actor: Actor,
  auditId: string,
  input: { result: AuditResultInput; reason: string; evidenceUrls?: string[] },
) {
  const reason = input.reason.trim();
  if (!reason) throw new ApiError(422, "REASON_REQUIRED", "判定必须填写依据或理由");

  const audit = await prisma.priceAudit.findUnique({ where: { id: auditId } });
  if (!audit) throw new ApiError(404, "AUDIT_NOT_FOUND", "抽查记录不存在");
  if (audit.reviewedAt) throw new ApiError(409, "AUDIT_ALREADY_REVIEWED", "该抽查已判定，不可重复判定");

  const party = await prisma.matchParty.findUnique({
    where: { shipmentId: audit.shipmentId },
    include: { match: { include: { parties: { include: { shipment: { select: { id: true } } } } } } },
  });
  if (!party) throw new ApiError(404, "SHIPMENT_NOT_IN_MATCH", "货件未参与拼单");
  const match = party.match;
  if (!(CONFIRMED as string[]).includes(match.status)) {
    throw new ApiError(409, "MATCH_NOT_SETTLED", "拼单未成立，不能执行价格追缴");
  }
  if (match.parties.length !== 2) {
    throw new ApiError(409, "PARTY_LIMIT_EXCEEDED", "拼单固定为两方，无法执行追缴");
  }

  const falseAudits = await prisma.priceAudit.findMany({
    where: {
      shipmentId: { in: match.parties.map((item) => item.shipmentId) },
      result: "FALSE",
      reviewedAt: { not: null },
    },
  });

  const penalties: Prisma.PenaltyCreateManyInput[] = [];
  let summary: JudgeSummary | null = null;

  if (input.result === "FALSE") {
    const falseReferenceByShipment = new Map(falseAudits.map((item) => [item.shipmentId, item.reference]));
    falseReferenceByShipment.set(audit.shipmentId, audit.reference);
    const falseShipments = new Set(falseReferenceByShipment.keys());

    const declared = match.parties.map((item) => round2(item.originalFreight));
    const real = match.parties.map((item, index) =>
      falseReferenceByShipment.has(item.shipmentId)
        ? round2(dec(falseReferenceByShipment.get(item.shipmentId)))
        : declared[index],
    );
    const falseIndexes = match.parties
      .map((item, index) => (falseShipments.has(item.shipmentId) ? index : -1))
      .filter((index) => index >= 0);

    const settlement = computeAuditSettlement({
      freightTotal: match.freightTotal,
      declared,
      real,
      falseIndexes,
    });

    for (const row of settlement.penalties) {
      penalties.push({
        matchId: match.id,
        partyId: match.parties[row.index].id,
        type: row.type,
        basis: row.basis,
        baseAmount: row.baseAmount,
        multiplier: row.multiplier,
        amount: row.amount,
        note: row.note,
      });
    }

    summary = {
      declaredSplit: serializeSplit(settlement.declaredSplit),
      realSplit: serializeSplit(settlement.realSplit),
      platformShortfall: settlement.realSplit.P.minus(settlement.declaredSplit.P).toFixed(2),
      parties: match.parties.map((item, index) => ({
        partyId: item.id,
        declaredOriginal: declared[index].toFixed(2),
        realOriginal: real[index].toFixed(2),
        declaredTotal: settlement.declaredTotal[index].toFixed(2),
        realTotal: settlement.realTotal[index].toFixed(2),
        improperGain: settlement.improperGain[index].toFixed(2),
        loss: settlement.losses[index].toFixed(2),
        isFalse: falseShipments.has(item.shipmentId),
      })),
      penaltyTotal: settlement.penaltyTotal.toFixed(2),
      compensationTotal: settlement.compensationTotal.toFixed(2),
      note:
        penalties.length === 0
          ? "申报方无不当获利（虚报高情形），按现行口径不产生罚金"
          : "未认定虚报方按申报值作为真实值参与重算",
    };
  }

  const reviewedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.priceAudit.update({
      where: { id: auditId },
      data: {
        result: input.result,
        reason,
        evidenceUrls: input.evidenceUrls?.length ? input.evidenceUrls : undefined,
        reviewedBy: actor.id,
        reviewedAt,
      },
    });
    if (summary) {
      await tx.penalty.deleteMany({ where: { matchId: match.id, status: "PENDING" } });
      if (penalties.length > 0) {
        await tx.penalty.createMany({ data: penalties });
      }
    }
  });

  await writeAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: "PRICE_AUDIT_JUDGED",
    targetType: "PriceAudit",
    targetId: auditId,
    detail: {
      matchId: match.id,
      result: input.result,
      ...(summary
        ? { penaltyCount: penalties.length, penaltyTotal: summary.penaltyTotal }
        : {}),
    },
  });

  return { id: auditId, result: input.result, summary };
}

async function decoratePenalties(rows: Penalty[]) {
  if (rows.length === 0) return [];
  const [matches, parties] = await Promise.all([
    prisma.match.findMany({
      where: { id: { in: rows.map((row) => row.matchId) } },
      select: { id: true, code: true, status: true },
    }),
    prisma.matchParty.findMany({
      where: { id: { in: rows.map((row) => row.partyId) } },
      select: { id: true, userId: true },
    }),
  ]);
  const users = await prisma.user.findMany({
    where: { id: { in: parties.map((item) => item.userId) } },
    select: { id: true, company: true, email: true },
  });

  const matchById = new Map(matches.map((item) => [item.id, item]));
  const partyById = new Map(parties.map((item) => [item.id, item]));
  const userById = new Map(users.map((item) => [item.id, item]));
  const deadlineMs = APPEAL_WINDOW_DAYS * 86_400_000;

  return rows.map((row) => {
    const party = partyById.get(row.partyId);
    const user = party ? userById.get(party.userId) : undefined;
    const deadline = new Date(row.createdAt.getTime() + deadlineMs);
    return {
      id: row.id,
      matchId: row.matchId,
      matchCode: matchById.get(row.matchId)?.code ?? "-",
      seller: user ? (user.company ?? user.email) : "-",
      type: row.type,
      basis: row.basis,
      baseAmount: dec(row.baseAmount).toFixed(2),
      multiplier: dec(row.multiplier).toFixed(2),
      amount: dec(row.amount).toFixed(2),
      status: row.status,
      note: row.note,
      appealDeadline: deadline.toISOString(),
      canAppeal: row.status === "PENDING" && row.type === "PENALTY" && Date.now() < deadline.getTime(),
      createdAt: row.createdAt.toISOString(),
    };
  });
}

export async function listAllPenalties() {
  const rows = await prisma.penalty.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  return decoratePenalties(rows);
}

export async function listSellerPenalties(userId: string) {
  const parties = await prisma.matchParty.findMany({
    where: { userId },
    select: { id: true },
  });
  if (parties.length === 0) return [];
  const rows = await prisma.penalty.findMany({
    where: { partyId: { in: parties.map((item) => item.id) } },
    orderBy: { createdAt: "desc" },
  });
  return decoratePenalties(rows);
}

export async function appealPenalty(userId: string, penaltyId: string) {
  const penalty = await prisma.penalty.findUnique({ where: { id: penaltyId } });
  if (!penalty) throw new ApiError(404, "PENALTY_NOT_FOUND", "罚单不存在");

  const party = await prisma.matchParty.findUnique({ where: { id: penalty.partyId } });
  if (!party || party.userId !== userId) {
    throw new ApiError(403, "FORBIDDEN", "无权操作该罚单");
  }
  if (penalty.type !== "PENALTY") {
    throw new ApiError(422, "NOT_APPEALABLE", "赔付单不可申诉");
  }
  if (penalty.status === "APPEALING") {
    throw new ApiError(409, "ALREADY_APPEALING", "该罚单已在申诉中");
  }
  if (penalty.status !== "PENDING") {
    throw new ApiError(409, "PENALTY_NOT_APPEALABLE", "该罚单当前状态不可申诉");
  }
  const deadline = penalty.createdAt.getTime() + APPEAL_WINDOW_DAYS * 86_400_000;
  if (Date.now() >= deadline) {
    throw new ApiError(409, "APPEAL_WINDOW_CLOSED", `申诉期（${APPEAL_WINDOW_DAYS} 天）已过`);
  }

  const updated = await prisma.penalty.update({
    where: { id: penaltyId },
    data: { status: "APPEALING" },
  });

  await writeAudit({
    actorId: userId,
    actorRole: "SELLER",
    action: "PENALTY_APPEALED",
    targetType: "Penalty",
    targetId: penaltyId,
    detail: { matchId: penalty.matchId, amount: dec(penalty.amount).toFixed(2) },
  });

  return { id: updated.id, status: updated.status };
}
