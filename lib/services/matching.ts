import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { ApiError } from "../api";
import {
  calcChargeable,
  calcCombined,
  PricingValidationError,
  resolveUnitPrice,
  type CombinedResult,
} from "../pricing";
import { matchSensitiveGoods } from "../sensitive";
import { toPublicShipment } from "../serializers/shipment";
import { createInsuranceInTx } from "../insurance";
import { writeAudit } from "../audit";
import { computeCouponDeduction, pickUsableCoupon } from "./invites";
import { PAYMENT_WINDOW_MINUTES } from "../constants";
import { round2 } from "../money";

const shipmentInclude = {
  channel: { include: { forwarder: true, country: true } },
  originCity: true,
  port: true,
  priceList: true,
} satisfies Prisma.ShipmentInclude;

type ShipmentWithLane = Prisma.ShipmentGetPayload<{ include: typeof shipmentInclude }>;

function toApiError(error: unknown): never {
  if (error instanceof PricingValidationError) {
    const status = error.code === "PARTY_LIMIT_EXCEEDED" ? 409 : 422;
    throw new ApiError(status, error.code, error.message, error.detail);
  }
  throw error;
}

function assertSameLane(a: ShipmentWithLane, b: ShipmentWithLane) {
  const mismatch: string[] = [];
  const usLocalTruck = a.channel.usLocalTruck;
  if (a.channel.forwarderId !== b.channel.forwarderId) mismatch.push("forwarderId");
  if (a.channelId !== b.channelId) mismatch.push("channelId");
  if (a.countryId !== b.countryId) mismatch.push("countryId");
  if (a.originCityId !== b.originCityId) mismatch.push("originCityId");
  if (usLocalTruck) {
    // 美国同城卡派：以目的地城市为同城约束，同城不同目的港也可拼单
    const cityA = a.port?.city ?? a.portId;
    const cityB = b.port?.city ?? b.portId;
    if (cityA !== cityB) mismatch.push("destinationCity");
  } else if (a.portId !== b.portId) {
    mismatch.push("portId");
  }
  if (mismatch.length > 0) {
    throw new ApiError(
      400,
      "MATCH_CONSTRAINT_VIOLATION",
      usLocalTruck
        ? "仅支持同货代同渠道同目的国同起运城市同目的地城市拼单"
        : "仅支持同货代同渠道同目的国同起运城市同目的港拼单",
      { mismatch },
    );
  }
}

function resolveTierPrice(channel: ShipmentWithLane["channel"], chargeableCombined: Prisma.Decimal.Value) {
  const unitPrice = resolveUnitPrice(channel.priceTiers, chargeableCombined);
  if (!unitPrice) {
    throw new ApiError(422, "PRICE_TIER_MISSING", "该渠道缺少对应合并重量档位单价，暂不可拼单");
  }
  return unitPrice;
}

export async function loadShipmentOrThrow(shipmentId: string): Promise<ShipmentWithLane> {
  const shipment = await prisma.shipment.findUnique({
    where: { id: shipmentId },
    include: shipmentInclude,
  });
  if (!shipment) throw new ApiError(404, "SHIPMENT_NOT_FOUND", "货件不存在");
  return shipment;
}

export interface MatchComputation {
  mine: ShipmentWithLane;
  target: ShipmentWithLane;
  result: CombinedResult;
}

export async function computeMatch(params: {
  myShipmentId: string;
  targetShipmentId: string;
}): Promise<MatchComputation> {
  const [mine, target] = await Promise.all([
    loadShipmentOrThrow(params.myShipmentId),
    loadShipmentOrThrow(params.targetShipmentId),
  ]);

  if (mine.id === target.id) {
    throw new ApiError(422, "SAME_SHIPMENT", "不能与自己拼单");
  }
  assertSameLane(mine, target);

  if (!mine.priceList || mine.priceList.status !== "APPROVED") {
    throw new ApiError(422, "PRICE_LIST_NOT_APPROVED", "我的货件价格表未过审，暂不可拼单");
  }
  if (!target.priceList || target.priceList.status !== "APPROVED") {
    throw new ApiError(422, "PRICE_LIST_NOT_APPROVED", "对方货件价格表未过审，暂不可拼单");
  }

  const divisor = mine.channel.divisor;
  const preMine = calcChargeable({
    pieces: mine.pieces,
    lengthCm: mine.lengthCm,
    widthCm: mine.widthCm,
    heightCm: mine.heightCm,
    grossWeightKg: mine.grossWeightKg,
    divisor,
  });
  const preTarget = calcChargeable({
    pieces: target.pieces,
    lengthCm: target.lengthCm,
    widthCm: target.widthCm,
    heightCm: target.heightCm,
    grossWeightKg: target.grossWeightKg,
    divisor,
  });
  const preCombined = Prisma.Decimal.max(
    preMine.grossWeightKg.plus(preTarget.grossWeightKg),
    preMine.volumeWeightKg.plus(preTarget.volumeWeightKg),
  );

  const unitPrice = resolveTierPrice(mine.channel, preCombined);

  const result = (() => {
    try {
      return calcCombined(
        [
          {
            pieces: mine.pieces,
            lengthCm: mine.lengthCm,
            widthCm: mine.widthCm,
            heightCm: mine.heightCm,
            grossWeightKg: mine.grossWeightKg,
            originalFreight: mine.originalFreight,
            divisor,
          },
          {
            pieces: target.pieces,
            lengthCm: target.lengthCm,
            widthCm: target.widthCm,
            heightCm: target.heightCm,
            grossWeightKg: target.grossWeightKg,
            originalFreight: target.originalFreight,
            divisor,
          },
        ],
        { divisor, unitPrice },
      );
    } catch (error) {
      return toApiError(error);
    }
  })();

  return { mine, target, result };
}

export async function estimateMatch(params: { userId: string; myShipmentId: string; targetShipmentId: string }) {
  const mine = await loadShipmentOrThrow(params.myShipmentId);
  if (mine.userId !== params.userId) {
    throw new ApiError(403, "NOT_OWNER", "只能选择自己的货件参与拼单");
  }
  if (mine.status !== "PENDING_REVIEW") {
    throw new ApiError(409, "SHIPMENT_LOCKED", "我的货件当前状态不可拼单");
  }

  const { target, result } = await computeMatch(params);

  return {
    channel: {
      id: mine.channel.id,
      name: mine.channel.name,
      forwarderId: mine.channel.forwarderId,
      forwarderName: mine.channel.forwarder.name,
      transitDays: mine.channel.transitDays,
      divisor: mine.channel.divisor.toFixed(2),
    },
    lane: {
      originCityId: mine.originCityId,
      originCityLabel: `${mine.originCity.province} · ${mine.originCity.nameCn}`,
      countryName: mine.channel.country.nameCn,
      portName: mine.port.nameCn,
      portCode: mine.port.code,
    },
    target: {
      publicView: toPublicShipment(target),
      departDate: target.departDate.toISOString(),
      deadline: target.deadline?.toISOString() ?? null,
    },
    mine: {
      publicView: toPublicShipment(mine),
      originalFreight: mine.originalFreight.toFixed(2),
    },
    pricing: serializeCombined(result),
    eligible: true,
  };
}

export function serializeCombined(result: CombinedResult) {
  return {
    unitPrice: result.unitPrice.toFixed(2),
    chargeableCombined: result.chargeableCombined.toFixed(2),
    totalChargeableKg: result.totalChargeableKg.toFixed(2),
    savingChargeKg: result.savingChargeKg.toFixed(2),
    savingTotal: result.savingTotal.toFixed(2),
    platformFee: result.platformFee.toFixed(2),
    remainingSaving: result.remainingSaving.toFixed(2),
    freightTotal: result.freightTotal.toFixed(2),
    referenceFreightTotal: result.referenceFreightTotal.toFixed(2),
    parties: result.parties.map((p) => ({
      chargeableKg: p.chargeableKg.toFixed(2),
      volumeWeightKg: p.volumeWeightKg.toFixed(2),
      grossWeightKg: p.grossWeightKg.toFixed(2),
      originalFreight: p.originalFreight.toFixed(2),
      referenceFreight: p.referenceFreight.toFixed(2),
      deviationRate: p.deviationRate.toFixed(4),
      netSaving: p.netSaving.toFixed(2),
      payFreight: p.payFreight.toFixed(2),
      payPlatform: p.payPlatform.toFixed(2),
      paidTotal: p.paidTotal.toFixed(2),
    })),
    formula: result.formula,
  };
}

function buildMatchCode(): string {
  const now = new Date();
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const seq = String(Math.floor(Math.random() * 90000) + 10000);
  return `PY${date}${seq}`;
}

export async function applyMatch(params: {
  userId: string;
  myShipmentId: string;
  targetShipmentId: string;
}) {
  const mine = await loadShipmentOrThrow(params.myShipmentId);
  if (mine.userId !== params.userId) {
    throw new ApiError(403, "NOT_OWNER", "只能使用自己的货件发起拼单");
  }
  if (mine.status !== "PENDING_REVIEW") {
    throw new ApiError(409, "SHIPMENT_LOCKED", "我的货件已锁定，无法发起拼单");
  }

  const target = await loadShipmentOrThrow(params.targetShipmentId);
  if (target.userId === params.userId) {
    throw new ApiError(422, "SAME_SHIPMENT", "不能与自己拼单");
  }
  if (target.status !== "PENDING_REVIEW") {
    throw new ApiError(409, "SHIPMENT_LOCKED", "对方货件已锁定，无法拼单");
  }

  // 支付超时失败的拼单已释放货件：清除旧占用关系后允许重新拼单
  await prisma.matchParty.deleteMany({
    where: {
      shipmentId: { in: [mine.id, target.id] },
      match: { status: "CANCELLED" },
    },
  });

  const [mineParty, targetParty] = await Promise.all([
    prisma.matchParty.findUnique({ where: { shipmentId: mine.id }, include: { match: true } }),
    prisma.matchParty.findUnique({ where: { shipmentId: target.id }, include: { match: true } }),
  ]);

  const existingParties = [mineParty, targetParty].filter((p) => p !== null);
  if (existingParties.length > 0) {
    const sameMatch =
      mineParty && targetParty && mineParty.matchId === targetParty.matchId ? mineParty.match : null;
    if (sameMatch) {
      return { matchId: sameMatch.id, status: sameMatch.status, idempotent: true };
    }
    if (existingParties.some((p) => p!.match.status === "APPLYING")) {
      throw new ApiError(409, "PARTY_LIMIT_EXCEEDED", "该货件已有进行中的拼单申请，拼单固定两方");
    }
    throw new ApiError(409, "MATCH_ALREADY_MATCHED", "已有货件进入其他拼单，无法重复参与");
  }

  const sensitiveGoods = await prisma.sensitiveGoods.findMany({ where: { active: true } });
  const sensitiveHit = matchSensitiveGoods({ productName: mine.productName }, sensitiveGoods)
    ?? matchSensitiveGoods({ productName: target.productName }, sensitiveGoods);
  if (sensitiveHit) {
    throw new ApiError(422, "SENSITIVE_GOODS_DENIED", "拼单货件包含平台禁运的敏感货品，已终止申请", {
      matchedCategory: sensitiveHit.category,
    });
  }

  const { result } = await computeMatch({ myShipmentId: mine.id, targetShipmentId: target.id });

  let matchId = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const created = await prisma.$transaction(async (tx) => {
        const match = await tx.match.create({
          data: {
            code: buildMatchCode(),
            status: "APPLYING",
            forwarderId: mine.channel.forwarderId,
            channelId: mine.channelId,
            countryId: mine.countryId,
            originCityId: mine.originCityId,
            freightTotal: result.freightTotal,
            unitPrice: result.unitPrice,
            savingChargeKg: result.savingChargeKg,
            savingTotal: result.savingTotal,
            platformFee: result.platformFee,
            parties: {
              create: [
                {
                  shipmentId: mine.id,
                  userId: mine.userId,
                  originalFreight: result.parties[0].originalFreight,
                  netSaving: result.parties[0].netSaving,
                  payFreight: result.parties[0].payFreight,
                  payPlatform: result.parties[0].payPlatform,
                },
                {
                  shipmentId: target.id,
                  userId: target.userId,
                  originalFreight: result.parties[1].originalFreight,
                  netSaving: result.parties[1].netSaving,
                  payFreight: result.parties[1].payFreight,
                  payPlatform: result.parties[1].payPlatform,
                },
              ],
            },
          },
        });
        return match;
      });
      matchId = created.id;
      break;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const target = String(error.meta?.target ?? "");
        if (target.includes("shipmentId")) {
          throw new ApiError(409, "PARTY_LIMIT_EXCEEDED", "该货件已被其他拼单占用，拼单固定两方");
        }
        if (attempt < 2) continue;
      }
      throw error;
    }
  }

  if (!matchId) throw new ApiError(500, "MATCH_CREATE_FAILED", "拼单创建失败，请重试");

  await writeAudit({
    actorId: params.userId,
    actorRole: "SELLER",
    action: "MATCH_APPLIED",
    targetType: "Match",
    targetId: matchId,
    detail: {
      myShipmentId: mine.id,
      targetShipmentId: target.id,
      savingTotal: result.savingTotal.toFixed(2),
      parties: 2,
    },
  });

  return { matchId, status: "APPLYING", idempotent: false, pricing: serializeCombined(result) };
}

export async function confirmMatch(params: { userId: string; matchId: string }) {
  const match = await prisma.match.findUnique({
    where: { id: params.matchId },
    include: {
      parties: { include: { shipment: { include: shipmentInclude } } },
      insurance: true,
    },
  });
  if (!match) throw new ApiError(404, "MATCH_NOT_FOUND", "拼单不存在");

  const myParty = match.parties.find((p) => p.userId === params.userId);
  if (!myParty) throw new ApiError(403, "NOT_PARTY", "你不是该拼单参与方");

  if (match.status !== "APPLYING") {
    return {
      matchId: match.id,
      status: match.status,
      confirmedAt: myParty.confirmedAt,
      idempotent: true,
    };
  }

  if (!myParty.confirmedAt) {
    await prisma.matchParty.update({
      where: { id: myParty.id },
      data: { confirmedAt: new Date() },
    });
  }

  const confirmedCount = await prisma.matchParty.count({
    where: { matchId: match.id, confirmedAt: { not: null } },
  });

  if (confirmedCount < 2) {
    return { matchId: match.id, status: "APPLYING", waitingForOtherParty: true, idempotent: false };
  }

  const mine = match.parties[0].shipment;
  const target = match.parties[1].shipment;
  assertSameLane(mine, target);

  const { result } = await computeMatch({ myShipmentId: mine.id, targetShipmentId: target.id });
  const pricingByShipment = new Map([
    [mine.id, result.parties[0]],
    [target.id, result.parties[1]],
  ]);

  // 美国同城卡派：尾程由平台派送，按各货件计费重 × 目的港尾程单价计费
  const lastMileByShipment = new Map<string, Prisma.Decimal>();
  if (mine.channel.usLocalTruck) {
    for (const party of match.parties) {
      const unitPrice = party.shipment.port?.lastMileUnitPrice;
      if (!unitPrice) {
        throw new ApiError(422, "LAST_MILE_RATE_MISSING", "该目的地港口未配置尾程单价，暂不可拼单");
      }
      lastMileByShipment.set(
        party.shipmentId,
        round2(party.shipment.chargeableKg.times(unitPrice)),
      );
    }
  }

  const insuranceAmount = match.parties
    .reduce((acc, party) => {
      const value = party.shipment.declaredValue ?? party.shipment.originalFreight;
      return acc.plus(value);
    }, new Prisma.Decimal(0))
    .toFixed(2);

  const settled = await prisma.$transaction(async (tx) => {
    const paymentDeadline = new Date(Date.now() + PAYMENT_WINDOW_MINUTES * 60_000);
    const gate = await tx.match.updateMany({
      where: { id: match.id, status: "APPLYING" },
      data: {
        status: "FEE_PENDING",
        freightTotal: result.freightTotal,
        unitPrice: result.unitPrice,
        savingChargeKg: result.savingChargeKg,
        savingTotal: result.savingTotal,
        platformFee: result.platformFee,
        paymentDeadline,
      },
    });

    if (gate.count === 0) {
      const current = await tx.match.findUnique({ where: { id: match.id } });
      return { status: current?.status ?? "APPLYING", alreadySettled: true };
    }

    for (const party of match.parties) {
      const pricing = pricingByShipment.get(party.shipmentId);
      if (!pricing) throw new ApiError(500, "PRICING_MISSING", "拼单分账数据缺失");
      await tx.matchParty.update({
        where: { id: party.id },
        data: {
          originalFreight: pricing.originalFreight,
          netSaving: pricing.netSaving,
          payFreight: pricing.payFreight,
          payPlatform: pricing.payPlatform,
          confirmedAt: party.confirmedAt ?? new Date(),
        },
      });
      await tx.shipment.update({
        where: { id: party.shipmentId },
        data: { status: "MATCHED" },
      });
    }

    await tx.feeSnapshot.create({
      data: {
        matchId: match.id,
        payload: {
          parties: result.parties.map((p, index) => ({
            chargeableKg: p.chargeableKg.toFixed(2),
            originalFreight: p.originalFreight.toFixed(2),
            netSaving: p.netSaving.toFixed(2),
            payFreight: p.payFreight.toFixed(2),
            payPlatform: p.payPlatform.toFixed(2),
            lastMileFee: lastMileByShipment.get(index === 0 ? mine.id : target.id)?.toFixed(2) ?? null,
          })),
          usLocalTruck: mine.channel.usLocalTruck,
          savingChargeKg: result.savingChargeKg.toFixed(2),
          savingTotal: result.savingTotal.toFixed(2),
          freightTotal: result.freightTotal.toFixed(2),
        },
        formula: result.formula as Prisma.InputJsonValue,
      },
    });

    for (const party of match.parties) {
      const pricing = pricingByShipment.get(party.shipmentId);
      if (!pricing) throw new ApiError(500, "PRICING_MISSING", "拼单分账数据缺失");

      // 抵用券仅抵扣平台服务费，按券面额与应付金额取小，单张一次性用掉
      const coupon = await pickUsableCoupon(tx, party.userId);
      let payPlatform = pricing.payPlatform;
      let deduction: Prisma.Decimal | null = null;
      if (coupon) {
        const candidate = computeCouponDeduction(coupon.amount, payPlatform);
        if (candidate.greaterThan(0)) {
          payPlatform = payPlatform.minus(candidate);
          deduction = candidate;
        }
      }

      const platformPayment = await tx.payment.create({
        data: {
          matchId: match.id,
          userId: party.userId,
          type: "PLATFORM_FEE",
          amount: payPlatform,
          status: "UNPAID",
        },
      });

      await tx.payment.create({
        data: {
          matchId: match.id,
          userId: party.userId,
          type: "FREIGHT",
          amount: pricing.payFreight,
          status: "UNPAID",
        },
      });

      const lastMileFee = lastMileByShipment.get(party.shipmentId);
      if (lastMileFee) {
        await tx.payment.create({
          data: {
            matchId: match.id,
            userId: party.userId,
            type: "LAST_MILE",
            amount: lastMileFee,
            status: "UNPAID",
          },
        });
      }

      if (coupon && deduction) {
        await tx.coupon.update({
          where: { id: coupon.id },
          data: { status: "USED", usedAt: new Date(), usedPaymentId: platformPayment.id },
        });
        await tx.auditLog.create({
          data: {
            actorId: party.userId,
            actorRole: "SELLER",
            action: "COUPON_REDEEMED",
            targetType: "Coupon",
            targetId: coupon.id,
            detail: {
              matchId: match.id,
              paymentId: platformPayment.id,
              deduction: deduction.toFixed(2),
            },
          },
        });
      }
    }

    if (!match.insurance) {
      await createInsuranceInTx(tx, {
        matchId: match.id,
        code: match.code,
        amount: insuranceAmount,
        startAt: new Date(),
        endAt: new Date(Date.now() + 60 * 86_400_000),
      });
    }

    await tx.matchTrackingRef.upsert({
      where: {
        forwarderId_trackingNo: {
          forwarderId: match.forwarderId,
          trackingNo: `PY${match.code}`,
        },
      },
      update: { matchId: match.id },
      create: {
        matchId: match.id,
        forwarderId: match.forwarderId,
        trackingNo: `PY${match.code}`,
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: params.userId,
        actorRole: "SELLER",
        action: "MATCH_CONFIRMED",
        targetType: "Match",
        targetId: match.id,
        detail: {
          freightTotal: result.freightTotal.toFixed(2),
          platformFee: result.platformFee.toFixed(2),
          parties: 2,
          insuranceCreated: !match.insurance,
        },
      },
    });

    return { status: "FEE_PENDING", alreadySettled: false };
  });

  return { matchId: match.id, status: settled.status, idempotent: settled.alreadySettled };
}
