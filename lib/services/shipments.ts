import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { ApiError } from "../api";
import { calcChargeable, resolveUnitPrice } from "../pricing";
import { matchSensitiveGoods, SENSITIVE_DENIED_MESSAGE } from "../sensitive";
import { writeAudit } from "../audit";
import { toPublicShipment } from "../serializers/shipment";

export const createShipmentSchema = z.object({
  originCityId: z.string().min(1),
  channelId: z.string().min(1),
  warehouseId: z.string().min(1, "请选择仓库代码"),
  portId: z.string().min(1, "请选择目的港"),
  productName: z.string().trim().min(2, "品名至少 2 个字符").max(120),
  pieces: z.coerce.number().int().min(1).max(999),
  lengthCm: z.coerce.number().positive().max(2000),
  widthCm: z.coerce.number().positive().max(2000),
  heightCm: z.coerce.number().positive().max(2000),
  grossWeightKg: z.coerce.number().positive().max(100000),
  originalFreight: z.coerce.number().positive().max(10_000_000),
  declaredValue: z.coerce.number().positive().max(100_000_000).optional(),
  departDate: z.coerce.date(),
  deadline: z.coerce.date().optional(),
  priceListId: z.string().min(1),
  termsAccepted: z.boolean().optional(),
});

export const TERMS_VERSION = "v1.0";
export const TERMS_ERROR_CODE = "TERMS_NOT_ACCEPTED";
export const TERMS_AUDIT_ACTION = "SHIPMENT_TERMS_ACCEPTED";

export type CreateShipmentInput = z.infer<typeof createShipmentSchema>;

/**
 * 首次发布免责声明的纯决策函数（零依赖，便于单测）。
 * @param priorShipmentCount 卖家历史货件数
 * @param termsAccepted      前端是否勾选（首次发布必填；非首次忽略）
 */
export function resolveTermsAcceptance(
  priorShipmentCount: number,
  termsAccepted: boolean | undefined,
): {
  firstPublish: boolean;
  shouldRequireCheck: boolean;
  shouldPersist: boolean;
} {
  const firstPublish = priorShipmentCount === 0;
  if (!firstPublish) {
    return { firstPublish: false, shouldRequireCheck: false, shouldPersist: false };
  }
  const accepted = termsAccepted === true;
  return {
    firstPublish: true,
    shouldRequireCheck: !accepted,
    shouldPersist: accepted,
  };
}

export async function createShipment(userId: string, input: CreateShipmentInput) {
  const [originCity, channel, priceList, sensitiveGoods, port, warehouse] = await Promise.all([
    prisma.originCity.findUnique({ where: { id: input.originCityId } }),
    prisma.channel.findUnique({ where: { id: input.channelId } }),
    prisma.priceList.findUnique({ where: { id: input.priceListId } }),
    prisma.sensitiveGoods.findMany({ where: { active: true } }),
    prisma.port.findUnique({ where: { id: input.portId } }),
    prisma.warehouse.findUnique({ where: { id: input.warehouseId } }),
  ]);

  if (!originCity || !originCity.active) {
    throw new ApiError(422, "CITY_INACTIVE", "起运城市不存在或已停用");
  }
  if (!channel || !channel.active) {
    throw new ApiError(422, "CHANNEL_INACTIVE", "渠道不存在或已下线");
  }
  if (!port || !port.active) {
    throw new ApiError(422, "PORT_INACTIVE", "目的港不存在或已停用");
  }
  if (port.countryId !== channel.countryId) {
    throw new ApiError(422, "PORT_COUNTRY_MISMATCH", "目的港与渠道目的国不一致");
  }
  if (!warehouse || !warehouse.active) {
    throw new ApiError(422, "WAREHOUSE_INACTIVE", "仓库代码不存在或已停用，请联系客服");
  }
  if (!priceList || priceList.channelId !== channel.id) {
    throw new ApiError(422, "PRICE_LIST_MISMATCH", "价格表与所选渠道不匹配");
  }
  if (priceList.status === "REJECTED") {
    throw new ApiError(422, "PRICE_LIST_REJECTED", "该价格表已被驳回，无法用于发布");
  }
  if (input.pieces > 1 && input.grossWeightKg / input.pieces > 1000) {
    throw new ApiError(422, "INVALID_PIECES", "件重超过 1000kg，请核对件数");
  }

  const hit = matchSensitiveGoods({ productName: input.productName }, sensitiveGoods);
  if (hit) {
    // 仅记录命中类目与清单条目，审计日志禁止写品名原文
    await writeAudit({
      actorId: userId,
      actorRole: "SELLER",
      action: "SENSITIVE_GOODS_BLOCKED",
      targetType: "SensitiveGoods",
      targetId: hit.id,
      detail: { category: hit.category },
    });
    throw new ApiError(422, "SENSITIVE_GOODS_DENIED", SENSITIVE_DENIED_MESSAGE, {
      matchedCategory: hit.category,
    });
  }

  if (input.deadline && input.deadline.getTime() <= input.departDate.getTime()) {
    throw new ApiError(422, "INVALID_DEADLINE", "最晚派送日期必须晚于计划发运日期");
  }

  // 首次发布必须确认免责声明，并留存确认人与时间
  const priorShipments = await prisma.shipment.count({ where: { userId } });
  const { firstPublish, shouldRequireCheck, shouldPersist } = resolveTermsAcceptance(
    priorShipments,
    input.termsAccepted,
  );
  if (shouldRequireCheck) {
    throw new ApiError(422, TERMS_ERROR_CODE, "首次发布需确认发布免责声明");
  }

  const chargeable = calcChargeable({
    pieces: input.pieces,
    lengthCm: input.lengthCm,
    widthCm: input.widthCm,
    heightCm: input.heightCm,
    grossWeightKg: input.grossWeightKg,
    divisor: channel.divisor,
  });

  const unitPrice = resolveUnitPrice(channel.priceTiers, chargeable.chargeableKg);
  if (!unitPrice) {
    throw new ApiError(422, "PRICE_TIER_MISSING", "该渠道价格表缺少对应重量档位，暂不可发布");
  }

  // 原运费以卖家填报为准；系统参考值仅用于页面提示，不覆盖填报值
  const referenceFreight = chargeable.chargeableKg.times(unitPrice).toDecimalPlaces(2);
  const originalFreight = new Prisma.Decimal(input.originalFreight.toFixed(2));

  const shipment = await prisma.shipment.create({
    data: {
      userId,
      channelId: channel.id,
      countryId: channel.countryId,
      originCityId: originCity.id,
      warehouseId: warehouse.id,
      portId: port.id,
      productName: input.productName,
      pieces: input.pieces,
      lengthCm: input.lengthCm.toFixed(2),
      widthCm: input.widthCm.toFixed(2),
      heightCm: input.heightCm.toFixed(2),
      grossWeightKg: input.grossWeightKg.toFixed(2),
      volumeWeightKg: chargeable.volumeWeightKg.toFixed(2),
      chargeableKg: chargeable.chargeableKg.toFixed(2),
      originalFreight: originalFreight.toFixed(2),
      declaredValue: input.declaredValue ? input.declaredValue.toFixed(2) : null,
      priceListId: priceList.id,
      departDate: input.departDate,
      deadline: input.deadline ?? null,
      status: "PENDING_REVIEW",
      termsVersion: shouldPersist ? TERMS_VERSION : null,
      termsAcceptedAt: shouldPersist ? new Date() : null,
    },
  });

  await writeAudit({
    actorId: userId,
    actorRole: "SELLER",
    action: "SHIPMENT_CREATED",
    targetType: "Shipment",
    targetId: shipment.id,
    detail: {
      channelId: channel.id,
      warehouseCode: warehouse.code,
      chargeableKg: shipment.chargeableKg.toString(),
      originalFreight: shipment.originalFreight.toString(),
      sensitiveCheck: "PASSED",
    },
  });

  if (shouldPersist) {
    await writeAudit({
      actorId: userId,
      actorRole: "SELLER",
      action: TERMS_AUDIT_ACTION,
      targetType: "Shipment",
      targetId: shipment.id,
      detail: { version: TERMS_VERSION, acceptedAt: shipment.termsAcceptedAt?.toISOString() ?? null },
    });
  }

  return {
    shipment,
    publicView: toPublicShipment(shipment),
    unitPrice,
    referenceFreight,
    cargoType: chargeable.cargoType,
  };
}
