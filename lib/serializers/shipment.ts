/**
 * 品名脱敏唯一出口。
 * 面向其他卖家的所有视图必须经过 toPublicShipment()，禁止直接序列化 Prisma 对象。
 */
export const PUBLIC_PRODUCT_NAME = "普通货物";

type DecimalLike = { toString(): string } | string | number;

export interface ShipmentLike {
  id: string;
  pieces: number;
  lengthCm: DecimalLike;
  widthCm: DecimalLike;
  heightCm: DecimalLike;
  grossWeightKg: DecimalLike;
  volumeWeightKg: DecimalLike;
  chargeableKg: DecimalLike;
  departDate: Date;
  deadline: Date | null;
  status: string;
  originCityId: string;
  countryId: string;
  channelId: string;
  port?: { code: string; nameCn: string } | null;
  createdAt: Date;
}

export interface PublicShipment {
  id: string;
  productName: string;
  pieces: number;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  grossWeightKg: string;
  volumeWeightKg: string;
  chargeableKg: string;
  departDate: string;
  deadline: string | null;
  status: string;
  originCityId: string;
  countryId: string;
  channelId: string;
  portCode: string | null;
  portName: string | null;
  createdAt: string;
}

function dec(value: DecimalLike): string {
  return typeof value === "object" ? value.toString() : String(value);
}

/**
 * 白名单显式 pick：不 spread、不带 userId / productName / priceListId，
 * productName 恒为「普通货物」，不做首字保留或星号打码。
 */
export function toPublicShipment(shipment: ShipmentLike): PublicShipment {
  return {
    id: shipment.id,
    productName: PUBLIC_PRODUCT_NAME,
    pieces: shipment.pieces,
    lengthCm: dec(shipment.lengthCm),
    widthCm: dec(shipment.widthCm),
    heightCm: dec(shipment.heightCm),
    grossWeightKg: dec(shipment.grossWeightKg),
    volumeWeightKg: dec(shipment.volumeWeightKg),
    chargeableKg: dec(shipment.chargeableKg),
    departDate: shipment.departDate.toISOString(),
    deadline: shipment.deadline ? shipment.deadline.toISOString() : null,
    status: shipment.status,
    originCityId: shipment.originCityId,
    countryId: shipment.countryId,
    channelId: shipment.channelId,
    portCode: shipment.port?.code ?? null,
    portName: shipment.port?.nameCn ?? null,
    createdAt: shipment.createdAt.toISOString(),
  };
}

export interface PublicShipmentCard extends PublicShipment {
  channelName: string;
  channelTransitDays: string | null;
  forwarderId: string;
  forwarderName: string;
  countryName: string;
  originCityLabel: string;
  cargoType: "BULKY" | "HEAVY";
  warehouseCode?: string | null;
  estimate?: {
    savingChargeKg: string;
    savingTotal: string;
    savingRate: string;
  } | null;
}

interface ShipmentCardMeta {
  channelName: string;
  channelTransitDays: string | null;
  forwarderId: string;
  forwarderName: string;
  countryName: string;
  originCityLabel: string;
  cargoType: "BULKY" | "HEAVY";
  warehouseCode?: string | null;
  estimate?: { savingChargeKg: string; savingTotal: string; savingRate: string } | null;
}

export function toPublicShipmentCard(
  shipment: ShipmentLike,
  meta: ShipmentCardMeta,
): PublicShipmentCard {
  return {
    ...toPublicShipment(shipment),
    channelName: meta.channelName,
    channelTransitDays: meta.channelTransitDays,
    forwarderId: meta.forwarderId,
    forwarderName: meta.forwarderName,
    countryName: meta.countryName,
    originCityLabel: meta.originCityLabel,
    cargoType: meta.cargoType,
    warehouseCode: meta.warehouseCode ?? null,
    estimate: meta.estimate ?? null,
  };
}
