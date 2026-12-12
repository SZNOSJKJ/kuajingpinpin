import { describe, expect, it } from "vitest";
import { matchSensitiveGoods, normalizeText, type SensitiveGoodsLike } from "@/lib/sensitive";

const goods: SensitiveGoodsLike[] = [
  {
    id: "g1",
    name: "充电宝",
    category: "带电",
    aliases: ["power bank", "行動電源"],
    active: true,
  },
  {
    id: "g2",
    name: "液体",
    category: "液体",
    aliases: ["液态", "喷雾"],
    active: true,
  },
  {
    id: "g3",
    name: "已停用类目",
    category: "其他",
    aliases: [],
    active: false,
  },
];

describe("matchSensitiveGoods", () => {
  it("命中 name", () => {
    expect(matchSensitiveGoods({ productName: "白色充电宝 20000mAh" }, goods)?.id).toBe("g1");
  });

  it("命中 aliases", () => {
    expect(matchSensitiveGoods({ productName: "Power Bank 20000" }, goods)?.id).toBe("g1");
  });

  it("全角/半角、简繁、大小写、空格变体都能命中", () => {
    expect(matchSensitiveGoods({ productName: "充 電 寶" }, goods)?.id).toBe("g1");
    expect(matchSensitiveGoods({ productName: "ＰＯＷＥＲ　ＢＡＮＫ" }, goods)?.id).toBe("g1");
    expect(matchSensitiveGoods({ productName: "行動電源" }, goods)?.id).toBe("g1");
    expect(matchSensitiveGoods({ productName: "液态物品" }, goods)?.id).toBe("g2");
  });

  it("未命中返回 null", () => {
    expect(matchSensitiveGoods({ productName: "纯棉 T 恤" }, goods)).toBeNull();
    expect(matchSensitiveGoods({ productName: "" }, goods)).toBeNull();
  });

  it("停用条目不参与匹配", () => {
    expect(matchSensitiveGoods({ productName: "已停用类目" }, goods)).toBeNull();
  });

  it("归一化函数去除空格并统一简繁", () => {
    expect(normalizeText(" 充 電 寶 ")).toBe("充电宝");
  });
});
