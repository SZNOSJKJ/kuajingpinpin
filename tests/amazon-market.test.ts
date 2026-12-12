import { describe, expect, it } from "vitest";
import { buildAmazonMarketQuery, filterAmazonWarehouses } from "@/lib/market/amazon";
import { toPublicShipmentCard, type ShipmentLike } from "@/lib/serializers/shipment";

describe("buildAmazonMarketQuery", () => {
  it("固定带上亚马逊仓库与分页参数，并透传四个筛选条件", () => {
    const params = buildAmazonMarketQuery({
      countryId: "country_us",
      forwarderId: "fw_1",
      channelId: "channel_1",
      warehouseId: "wh_ont8",
    });

    expect(params.get("amazonWarehouseOnly")).toBe("1");
    expect(params.get("pageSize")).toBe("24");
    expect(params.get("countryId")).toBe("country_us");
    expect(params.get("forwarderId")).toBe("fw_1");
    expect(params.get("channelId")).toBe("channel_1");
    expect(params.get("warehouseId")).toBe("wh_ont8");
  });

  it("选择我的货件后才追加 laneMatchedOnly", () => {
    const withoutMine = buildAmazonMarketQuery({ countryId: "country_us" });
    expect(withoutMine.has("laneMatchedOnly")).toBe(false);

    const withMine = buildAmazonMarketQuery({ countryId: "country_us", myShipmentId: "shp_mine" });
    expect(withMine.get("myShipmentId")).toBe("shp_mine");
    expect(withMine.get("laneMatchedOnly")).toBe("1");
  });

  it("忽略空值与页面隐藏字段，避免带入失效筛选", () => {
    const filters = {
      countryId: "  ",
      forwarderId: "",
      channelId: "channel_1",
      originCityId: "city_sz",
      portId: "port_lax",
      city: "洛杉矶",
      deadlineWithinDays: "7",
    };
    const params = buildAmazonMarketQuery(filters);

    expect(params.has("countryId")).toBe(false);
    expect(params.has("forwarderId")).toBe(false);
    expect(params.get("channelId")).toBe("channel_1");
    expect(params.has("originCityId")).toBe(false);
    expect(params.has("portId")).toBe(false);
    expect(params.has("city")).toBe(false);
    expect(params.has("deadlineWithinDays")).toBe(false);
  });
});

describe("filterAmazonWarehouses", () => {
  it("仅保留亚马逊仓库，保持原有顺序", () => {
    const warehouses = [
      { id: "1", code: "SZ-WH01", isAmazon: false },
      { id: "2", code: "ONT8", isAmazon: true },
      { id: "3", code: "GZ-WH03" },
      { id: "4", code: "LGB8", isAmazon: true },
    ];

    expect(filterAmazonWarehouses(warehouses).map((item) => item.code)).toEqual(["ONT8", "LGB8"]);
  });

  it("没有亚马逊仓库时返回空数组", () => {
    expect(filterAmazonWarehouses([{ id: "1", code: "SZ-WH01", isAmazon: false }])).toEqual([]);
  });
});

const shipment: ShipmentLike = {
  id: "shp_amz",
  pieces: 2,
  lengthCm: "100.00",
  widthCm: "80.00",
  heightCm: "100.00",
  grossWeightKg: "500.00",
  volumeWeightKg: "266.67",
  chargeableKg: "500.00",
  departDate: new Date("2026-12-18T00:00:00.000Z"),
  deadline: null,
  status: "PENDING_REVIEW",
  originCityId: "city_sz",
  countryId: "country_us",
  channelId: "channel_us",
  port: { code: "USLAX", nameCn: "洛杉矶" },
  createdAt: new Date("2026-12-11T00:00:00.000Z"),
};

function cardMeta(warehouseCode?: string | null) {
  return {
    channelName: "美森快船-美国",
    channelTransitDays: "18-22天",
    forwarderId: "fw_1",
    forwarderName: "深圳市速航国际物流有限公司",
    countryName: "美国",
    originCityLabel: "广东省 · 深圳市",
    cargoType: "HEAVY" as const,
    warehouseCode,
    estimate: { savingChargeKg: "233.33", savingTotal: "4666.60", savingRate: "25.93" },
  };
}

describe("亚马逊快拼卡片序列化", () => {
  it("输出亚马逊仓库代码，品名仍为「普通货物」", () => {
    const card = toPublicShipmentCard(shipment, cardMeta("ONT8"));

    expect(card.warehouseCode).toBe("ONT8");
    expect(card.productName).toBe("普通货物");
    expect(card.estimate?.savingTotal).toBe("4666.60");
    expect(JSON.stringify(card)).not.toContain("shp_amz_real_name");
  });

  it("未提供仓库代码时输出 null", () => {
    const card = toPublicShipmentCard(shipment, cardMeta());
    expect(card.warehouseCode).toBeNull();
  });
});

describe("亚马逊快拼边界场景", () => {
  it("全部筛选为空或空白时只保留固定参数", () => {
    const params = buildAmazonMarketQuery({
      myShipmentId: "   ",
      countryId: "",
      forwarderId: " ",
      channelId: "",
      warehouseId: "  ",
    });

    expect(params.toString()).toBe("amazonWarehouseOnly=1&pageSize=24");
    expect(params.has("myShipmentId")).toBe(false);
    expect(params.has("laneMatchedOnly")).toBe(false);
  });

  it("外部注入分页、亚马逊标记或 laneMatchedOnly 时以固定规则为准", () => {
    const injected = {
      countryId: "country_us",
      pageSize: "999",
      amazonWarehouseOnly: "0",
      laneMatchedOnly: "1",
    };

    const params = buildAmazonMarketQuery(injected);
    expect(params.get("pageSize")).toBe("24");
    expect(params.get("amazonWarehouseOnly")).toBe("1");
    expect(params.has("laneMatchedOnly")).toBe(false);
  });

  it("含空格、&、= 与中文的货件 ID 可安全往返", () => {
    const raw = "shp 1&x=中文";
    const params = buildAmazonMarketQuery({ myShipmentId: raw });

    expect(params.get("myShipmentId")).toBe(raw);
    expect(params.has("laneMatchedOnly")).toBe(true);
    expect(params.toString()).not.toContain("&x=");
  });

  it("空列表与全非亚马逊仓库返回空数组", () => {
    expect(filterAmazonWarehouses([])).toEqual([]);
    expect(
      filterAmazonWarehouses([
        { id: "1", code: "SZ-WH01", isAmazon: false },
        { id: "2", code: "GZ-WH03", isAmazon: null },
        { id: "3", code: "HGH-WH02" },
      ]),
    ).toEqual([]);
  });

  it("仓库过滤不修改入参，且返回原对象引用", () => {
    const input = [
      { id: "1", code: "SZ-WH01", isAmazon: false },
      { id: "2", code: "ONT8", isAmazon: true },
    ];

    const result = filterAmazonWarehouses(input);
    expect(input).toHaveLength(2);
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(input[1]);
  });

  it("卡片无预估时可拼信息保持 null，长仓库代码原样输出", () => {
    const code = "AMZN-ONT8-LGB8-LAX9-EWR4";
    const card = toPublicShipmentCard(shipment, { ...cardMeta(code), estimate: null });

    expect(card.warehouseCode).toBe(code);
    expect(card.estimate).toBeNull();
    expect(card.productName).toBe("普通货物");
  });

  it("卡片缺少仓库代码字段时与显式 null 行为一致", () => {
    const omitted = toPublicShipmentCard(shipment, {
      channelName: "美森快船-美国",
      channelTransitDays: null,
      forwarderId: "fw_1",
      forwarderName: "深圳市速航国际物流有限公司",
      countryName: "美国",
      originCityLabel: "广东省 · 深圳市",
      cargoType: "BULKY",
    });

    expect(omitted.warehouseCode).toBeNull();
    expect(omitted.estimate).toBeNull();
  });
});

describe("亚马逊快拼边界场景（补充）", () => {
  it("五个筛选与 myShipmentId 同时存在时，参数顺序与取值稳定", () => {
    const params = buildAmazonMarketQuery({
      myShipmentId: "shp_mine",
      countryId: "country_us",
      forwarderId: "fw_1",
      channelId: "channel_1",
      warehouseId: "wh_ont8",
    });

    expect(params.toString()).toBe(
      "myShipmentId=shp_mine&countryId=country_us&forwarderId=fw_1&channelId=channel_1&warehouseId=wh_ont8&amazonWarehouseOnly=1&pageSize=24&laneMatchedOnly=1",
    );
  });

  it("显式传入 null 视为未选择，不产生空参数", () => {
    const params = buildAmazonMarketQuery({
      myShipmentId: null,
      countryId: null,
      forwarderId: null,
      channelId: null,
      warehouseId: null,
    });

    expect(params.toString()).toBe("amazonWarehouseOnly=1&pageSize=24");
    expect(params.has("laneMatchedOnly")).toBe(false);
  });

  it("每次调用互不影响，修改返回值不会污染下一次查询", () => {
    const first = buildAmazonMarketQuery({ myShipmentId: "shp_a" });
    const second = buildAmazonMarketQuery({});

    first.set("countryId", "country_gb");
    first.delete("amazonWarehouseOnly");

    expect(second.get("countryId")).toBeNull();
    expect(second.get("amazonWarehouseOnly")).toBe("1");
    expect(second.has("laneMatchedOnly")).toBe(false);
  });

  it("冻结的仓库列表只读过滤，不抛错也不修改原数组", () => {
    const frozen = Object.freeze([
      Object.freeze({ id: "1", code: "SZ-WH01", isAmazon: false }),
      Object.freeze({ id: "2", code: "ONT8", isAmazon: true }),
    ]);

    const result = filterAmazonWarehouses(frozen);
    expect(result.map((item) => item.code)).toEqual(["ONT8"]);
    expect(frozen).toHaveLength(2);
  });

  it("重复仓库代码不去重，按原顺序全部保留", () => {
    const result = filterAmazonWarehouses([
      { id: "1", code: "ONT8", isAmazon: true },
      { id: "2", code: "ONT8", isAmazon: true },
    ]);

    expect(result.map((item) => item.id)).toEqual(["1", "2"]);
  });

  it("全部为亚马逊仓库时返回完整列表且顺序不变", () => {
    const input = [
      { id: "1", code: "LGB8", isAmazon: true },
      { id: "2", code: "ONT8", isAmazon: true },
      { id: "3", code: "EWR4", isAmazon: true },
    ];

    const result = filterAmazonWarehouses(input);
    expect(result.map((item) => item.code)).toEqual(["LGB8", "ONT8", "EWR4"]);
    expect(result).toHaveLength(input.length);
  });

  it("超长货件 ID 与仓库 ID 原样透传，不被截断", () => {
    const longShipment = "shp_".padEnd(180, "a");
    const longWarehouse = "wh_".padEnd(120, "b");
    const params = buildAmazonMarketQuery({
      myShipmentId: longShipment,
      warehouseId: longWarehouse,
    });

    expect(params.get("myShipmentId")).toBe(longShipment);
    expect(params.get("warehouseId")).toBe(longWarehouse);
    expect(params.get("laneMatchedOnly")).toBe("1");
  });
});
