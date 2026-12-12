import { describe, expect, it } from "vitest";
import { toPublicShipment, PUBLIC_PRODUCT_NAME, type ShipmentLike } from "@/lib/serializers/shipment";

const shipment: ShipmentLike = {
  id: "shp_1",
  pieces: 3,
  lengthCm: "60.00",
  widthCm: "40.00",
  heightCm: "30.00",
  grossWeightKg: "120.00",
  volumeWeightKg: "36.00",
  chargeableKg: "120.00",
  departDate: new Date("2026-12-01T00:00:00.000Z"),
  deadline: null,
  status: "PENDING_REVIEW",
  originCityId: "city_sz",
  countryId: "country_us",
  channelId: "channel_1",
  port: { code: "USLAX", nameCn: "洛杉矶" },
  createdAt: new Date("2026-11-24T00:00:00.000Z"),
};

describe("toPublicShipment", () => {
  it("真实品名一律输出「普通货物」，且不含任何可反推原品名的字段", () => {
    const realName = "iPhone 15 钛金属手机壳";
    const input = { ...shipment, productName: realName, userId: "user_b", priceListId: "pl_1" } as ShipmentLike & {
      productName: string;
      userId: string;
      priceListId: string;
    };
    const output = toPublicShipment(input);

    expect(output.productName).toBe(PUBLIC_PRODUCT_NAME);
    const serialized = JSON.stringify(output);
    expect(serialized).not.toContain(realName);
    expect(serialized).not.toContain("iPhone");
    expect(serialized).not.toContain("手机");
    expect(Object.keys(output)).not.toContain("userId");
    expect(Object.keys(output)).not.toContain("priceListId");
  });

  it("输出字段为固定白名单，不含打码/长度/首字等可推断信息", () => {
    const output = toPublicShipment(shipment);
    const allowed = new Set([
      "id",
      "productName",
      "pieces",
      "lengthCm",
      "widthCm",
      "heightCm",
      "grossWeightKg",
      "volumeWeightKg",
      "chargeableKg",
      "departDate",
      "deadline",
      "status",
      "originCityId",
      "countryId",
      "channelId",
      "portCode",
      "portName",
      "createdAt",
    ]);
    for (const key of Object.keys(output)) {
      expect(allowed.has(key)).toBe(true);
    }
    expect(output.productName).toBe("普通货物");
    expect(output.portCode).toBe("USLAX");
    expect(output.portName).toBe("洛杉矶");
  });

  it("缺少港口信息时输出 null，不影响其他字段", () => {
    const output = toPublicShipment({ ...shipment, port: null });
    expect(output.portCode).toBeNull();
    expect(output.portName).toBeNull();
  });
});
