import { prisma } from "../db";
import { calcChargeable, calcCombined, PricingValidationError, resolveUnitPrice } from "../pricing";
import { round2 } from "../money";
import { toPublicShipmentCard } from "../serializers/shipment";

export interface MarketSearchParams {
  userId: string;
  myShipmentId?: string | null;
  countryId?: string | null;
  originCityId?: string | null;
  forwarderId?: string | null;
  channelId?: string | null;
  warehouseId?: string | null;
  portId?: string | null;
  city?: string | null;
  deadlineWithinDays?: number | null;
  departFrom?: Date | null;
  departTo?: Date | null;
  q?: string | null;
  /** 仅返回与 myShipmentId 同线路、可拼单的货件（拼单广场-不可选代理使用） */
  laneMatchedOnly?: boolean | null;
  /** 仅返回美国同城卡派渠道的货件（拼单广场-美国同城卡派使用） */
  usLocalTruckOnly?: boolean | null;
  /** 仅返回亚马逊仓库的货件（亚马逊快拼使用） */
  amazonWarehouseOnly?: boolean | null;
  /** 仅返回快递派头程渠道的货件（拼单广场-快递派头程拼使用） */
  expressFirstMileOnly?: boolean | null;
  page?: number;
  pageSize?: number;
}

const shipmentInclude = {
  channel: { include: { forwarder: true, country: true } },
  originCity: true,
  port: true,
  warehouse: { select: { code: true } },
} as const;

export async function searchMarket(params: MarketSearchParams) {
  const page = Math.max(params.page ?? 1, 1);
  const pageSize = Math.min(Math.max(params.pageSize ?? 12, 1), 50);

  const myShipment = params.myShipmentId
    ? await prisma.shipment.findUnique({
        where: { id: params.myShipmentId },
        include: { channel: true, port: true },
      })
    : null;

  const keyword = params.q?.trim() ?? "";
  const now = new Date();

  const baseWhere = {
    status: "PENDING_REVIEW" as const,
    userId: { not: params.userId },
    priceList: { status: "APPROVED" as const },
    channel: {
      active: true,
      ...(params.forwarderId ? { forwarderId: params.forwarderId } : {}),
      ...(params.usLocalTruckOnly ? { usLocalTruck: true } : {}),
      ...(params.expressFirstMileOnly ? { expressFirstMile: true } : {}),
    },
    ...(params.countryId ? { countryId: params.countryId } : {}),
    ...(params.channelId ? { channelId: params.channelId } : {}),
    ...(params.warehouseId ? { warehouseId: params.warehouseId } : {}),
    ...(params.amazonWarehouseOnly ? { warehouse: { isAmazon: true } } : {}),
    ...(params.portId ? { portId: params.portId } : {}),
    ...(params.city ? { port: { city: params.city } } : {}),
    ...(params.departFrom ? { departDate: { gte: params.departFrom } } : {}),
    ...(params.departTo ? { departDate: { lte: params.departTo } } : {}),
    ...(params.deadlineWithinDays
      ? {
          deadline: {
            gte: now,
            lte: new Date(now.getTime() + params.deadlineWithinDays * 86_400_000),
          },
        }
      : {}),
    ...(keyword
      ? {
          OR: [
            { channel: { name: { contains: keyword } } },
            { channel: { forwarder: { name: { contains: keyword } } } },
            { originCity: { nameCn: { contains: keyword } } },
            { channel: { country: { nameCn: { contains: keyword } } } },
          ],
        }
      : {}),
  };

  const candidates = await prisma.shipment.findMany({
    where: {
      ...baseWhere,
      ...(params.originCityId ? { originCityId: params.originCityId } : {}),
    },
    include: shipmentInclude,
    orderBy: { departDate: "asc" },
    take: 300,
  });

  // 货代收货城市选项基于其他筛选条件统计，不受自身筛选影响，避免选中后选项被收窄
  const originCityRows = await prisma.shipment.findMany({
    where: baseWhere,
    select: { originCity: { select: { id: true, nameCn: true, province: true } } },
    take: 300,
  });
  const originCityMap = new Map<string, { id: string; nameCn: string; province: string }>();
  for (const row of originCityRows) {
    if (!originCityMap.has(row.originCity.id)) originCityMap.set(row.originCity.id, row.originCity);
  }
  const originCities = Array.from(originCityMap.values()).sort(
    (a, b) => a.province.localeCompare(b.province, "zh-CN") || a.nameCn.localeCompare(b.nameCn, "zh-CN"),
  );

  // 目的地城市选项同样基于其他筛选条件统计，不受自身筛选影响
  const destCityRows = await prisma.shipment.findMany({
    where: baseWhere,
    select: { port: { select: { city: true } } },
    take: 300,
  });
  const destinationCities = Array.from(
    new Set(
      destCityRows
        .map((row) => row.port?.city)
        .filter((city): city is string => Boolean(city)),
    ),
  ).sort((a, b) => a.localeCompare(b, "zh-CN"));

  const items = candidates.map((target) => {
    const lastMile =
      target.channel.usLocalTruck && target.port.lastMileUnitPrice
        ? {
            city: target.port.city ?? "",
            unitPrice: target.port.lastMileUnitPrice.toFixed(2),
            fee: round2(target.chargeableKg.times(target.port.lastMileUnitPrice)).toFixed(2),
          }
        : null;
    const meta = {
      channelName: target.channel.name,
      channelTransitDays: target.channel.transitDays,
      forwarderId: target.channel.forwarderId,
      forwarderName: target.channel.forwarder.name,
      countryName: target.channel.country.nameCn,
      originCityLabel: `${target.originCity.province} · ${target.originCity.nameCn}`,
      warehouseCode: target.warehouse.code,
      cargoType:
        (Number(target.volumeWeightKg) > Number(target.grossWeightKg) ? "BULKY" : "HEAVY") as
          | "BULKY"
          | "HEAVY",
      estimate: null as null | { savingChargeKg: string; savingTotal: string; savingRate: string },
      laneMatched: false,
      estimateReason: null as string | null,
      lastMile,
    };

    if (!myShipment) return { ...meta, shipment: target };

    const sameDestination = myShipment.channel.usLocalTruck
      ? (myShipment.port?.city ?? myShipment.portId) === (target.port.city ?? target.portId)
      : myShipment.portId === target.portId;
    const sameLane =
      myShipment.channelId === target.channelId &&
      myShipment.countryId === target.countryId &&
      myShipment.originCityId === target.originCityId &&
      sameDestination;

    if (!sameLane) {
      meta.estimateReason = myShipment.channel.usLocalTruck
        ? "仅同渠道、同目的国、同起运城市、同目的地城市可拼单"
        : "仅同渠道、同目的国、同起运城市、同目的港可拼单";
      return { ...meta, shipment: target };
    }

    meta.laneMatched = true;

    try {
      const divisor = myShipment.channel.divisor;
      const mine = calcChargeable({
        pieces: myShipment.pieces,
        lengthCm: myShipment.lengthCm,
        widthCm: myShipment.widthCm,
        heightCm: myShipment.heightCm,
        grossWeightKg: myShipment.grossWeightKg,
        divisor,
      });
      const theirs = calcChargeable({
        pieces: target.pieces,
        lengthCm: target.lengthCm,
        widthCm: target.widthCm,
        heightCm: target.heightCm,
        grossWeightKg: target.grossWeightKg,
        divisor,
      });
      const combined = Math.max(
        mine.grossWeightKg.plus(theirs.grossWeightKg).toNumber(),
        mine.volumeWeightKg.plus(theirs.volumeWeightKg).toNumber(),
      );
      const unitPrice = resolveUnitPrice(myShipment.channel.priceTiers, combined);
      if (!unitPrice) {
        meta.estimateReason = "该渠道缺少当前合并重量档位单价";
        return { ...meta, shipment: target };
      }
      const result = calcCombined(
        [
          {
            pieces: myShipment.pieces,
            lengthCm: myShipment.lengthCm,
            widthCm: myShipment.widthCm,
            heightCm: myShipment.heightCm,
            grossWeightKg: myShipment.grossWeightKg,
            originalFreight: myShipment.originalFreight,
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
      const base = Number(myShipment.originalFreight) + Number(target.originalFreight);
      meta.estimate = {
        savingChargeKg: result.savingChargeKg.toFixed(2),
        savingTotal: result.savingTotal.toFixed(2),
        savingRate: base > 0 ? ((Number(result.savingTotal) / base) * 100).toFixed(2) : "0.00",
      };
    } catch (error) {
      if (error instanceof PricingValidationError) {
        meta.estimateReason =
          error.code === "NO_SAVING_COMBINATION" ? "此组合无运费节约" : error.message;
        meta.laneMatched = error.code !== "NO_SAVING_COMBINATION";
      } else {
        throw error;
      }
    }

    return { ...meta, shipment: target };
  });

  items.sort((a, b) => {
    const aSaving = a.estimate ? Number(a.estimate.savingTotal) : -1;
    const bSaving = b.estimate ? Number(b.estimate.savingTotal) : -1;
    if (aSaving !== bSaving) return bSaving - aSaving;
    return a.shipment.departDate.getTime() - b.shipment.departDate.getTime();
  });

  const visibleItems = params.laneMatchedOnly && myShipment ? items.filter((item) => item.laneMatched) : items;

  const total = visibleItems.length;
  const paged = visibleItems.slice((page - 1) * pageSize, page * pageSize);

  return {
    total,
    page,
    pageSize,
    originCities,
    destinationCities,
    items: paged.map((item) => ({
      ...toPublicShipmentCard(item.shipment, {
        channelName: item.channelName,
        channelTransitDays: item.channelTransitDays,
        forwarderId: item.forwarderId,
        forwarderName: item.forwarderName,
        countryName: item.countryName,
        originCityLabel: item.originCityLabel,
        cargoType: item.cargoType,
        warehouseCode: item.warehouseCode,
        estimate: item.estimate,
      }),
      laneMatched: item.laneMatched,
      estimateReason: item.estimateReason,
      lastMile: item.lastMile,
    })),
  };
}
