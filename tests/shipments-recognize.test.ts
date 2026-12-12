import { describe, expect, it } from "vitest";
import { parseShipmentFileText, type ShipmentParseContext } from "@/lib/shipments/parse";

const ctx: ShipmentParseContext = {
  cities: [{ id: "city-sz", nameCn: "深圳", shortName: "深圳", province: "广东省", pinyin: "shenzhen" }],
  channels: [
    { id: "ch-us", name: "美国空派", countryId: "us", countryName: "美国", forwarderName: "飞瑞" },
  ],
  ports: [{ id: "port-lax", countryId: "us", code: "LAX", nameCn: "洛杉矶", nameEn: "Los Angeles" }],
  warehouses: [{ id: "wh-sz01", code: "SZ01", name: "深圳仓" }],
};

describe("parseShipmentFileText（货件文件自动识别）", () => {
  it("识别竖排「标签：值」文本并匹配平台预置数据", () => {
    const text = [
      "货件信息表",
      "品名：棉质家居服",
      "件数：10",
      "外箱尺寸：60*40*30",
      "毛重：120kg",
      "原运费：3600",
      "申报货值：8000",
      "起运城市：深圳",
      "货代渠道：美国空派",
      "仓库代码：SZ01",
      "目的港：洛杉矶",
      "计划发运日期：2026-01-10",
      "最晚派送日期：2026/01/20",
    ].join("\n");

    const result = parseShipmentFileText(text, ctx);

    expect(result.fields).toEqual({
      productName: "棉质家居服",
      pieces: 10,
      lengthCm: 60,
      widthCm: 40,
      heightCm: 30,
      grossWeightKg: 120,
      originalFreight: 3600,
      declaredValue: 8000,
      departDate: "2026-01-10",
      deadline: "2026-01-20",
    });
    expect(result.matches.originCity).toEqual({ id: "city-sz", nameCn: "深圳", province: "广东省" });
    expect(result.matches.channel).toEqual({ id: "ch-us", name: "美国空派", countryId: "us" });
    expect(result.matches.warehouse).toEqual({ id: "wh-sz01", code: "SZ01" });
    expect(result.matches.port).toEqual({
      id: "port-lax",
      code: "LAX",
      nameCn: "洛杉矶",
      countryId: "us",
    });
    expect(result.missingFields).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("识别表头 + 数据行的表格文件（CSV / Excel 转文本）", () => {
    const text = [
      "品名,件数,尺寸,毛重,运费,起运城市,渠道,仓库代码,目的港,发运日期",
      "棉质家居服,12,60x40x30,150kg,4200,深圳,美国空派,SZ01,洛杉矶,2026-02-01",
    ].join("\n");

    const result = parseShipmentFileText(text, ctx);

    expect(result.fields.productName).toBe("棉质家居服");
    expect(result.fields.pieces).toBe(12);
    expect([result.fields.lengthCm, result.fields.widthCm, result.fields.heightCm]).toEqual([60, 40, 30]);
    expect(result.fields.grossWeightKg).toBe(150);
    expect(result.fields.originalFreight).toBe(4200);
    expect(result.fields.departDate).toBe("2026-02-01");
    expect(result.matches.originCity?.id).toBe("city-sz");
    expect(result.matches.port?.id).toBe("port-lax");
  });

  it("识别同一行内多个「标签:值」（OCR 常见输出）", () => {
    const text =
      "品名:棉质家居服 件数:12 毛重:150kg 尺寸:60*40*30 起运城市:深圳 目的港:洛杉矶";

    const result = parseShipmentFileText(text, ctx);

    expect(result.fields.productName).toBe("棉质家居服");
    expect(result.fields.pieces).toBe(12);
    expect(result.fields.grossWeightKg).toBe(150);
    expect([result.fields.lengthCm, result.fields.widthCm, result.fields.heightCm]).toEqual([60, 40, 30]);
    expect(result.matches.originCity?.id).toBe("city-sz");
    expect(result.matches.port?.id).toBe("port-lax");
  });

  it("下拉项无法匹配时置空并给出提示，不阻断其他字段识别", () => {
    const text = ["品名：棉质家居服", "起运城市：广州市", "渠道：未知渠道", "仓库代码：WH99"].join("\n");

    const result = parseShipmentFileText(text, ctx);

    expect(result.fields.productName).toBe("棉质家居服");
    expect(result.matches.originCity).toBeNull();
    expect(result.matches.channel).toBeNull();
    expect(result.matches.warehouse).toBeNull();
    expect(result.warnings.some((warning) => warning.includes("起运城市"))).toBe(true);
    expect(result.warnings.some((warning) => warning.includes("货代渠道"))).toBe(true);
    expect(result.warnings.some((warning) => warning.includes("仓库代码"))).toBe(true);
    expect(result.missingFields).toContain("件数");
  });

  it("只有表头没有数据行时不把表头文字当成品名", () => {
    const result = parseShipmentFileText("品名,件数,毛重,尺寸,运费", ctx);

    expect(result.fields.productName).toBeNull();
    expect(result.fields.pieces).toBeNull();
    expect(result.recognizedFields).toEqual([]);
    expect(result.warnings.some((warning) => warning.includes("未识别到"))).toBe(true);
  });
});
