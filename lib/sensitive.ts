/**
 * 敏感货归一化匹配。
 * 清单来自 SensitiveGoods 表（后台维护），本文件不包含任何类目名单，
 * 只提供归一化算法（小写 + 去空格 + 全半角统一 + 简繁统一 + 包含匹配）。
 */

const TRAD_TO_SIMP: Record<string, string> = {
  電: "电",
  帶: "带",
  體: "体",
  藥: "药",
  險: "险",
  貨: "货",
  寶: "宝",
  車: "车",
  機: "机",
  髮: "发",
  膠: "胶",
  鐵: "铁",
  鋼: "钢",
  銅: "铜",
  鋁: "铝",
  噴: "喷",
  霧: "雾",
  劑: "剂",
  塗: "涂",
  氣: "气",
  壓: "压",
  槍: "枪",
  彈: "弹",
  醫: "医",
  療: "疗",
  煙: "烟",
  種: "种",
  動: "动",
  檢: "检",
  窩: "窝",
  參: "参",
  顆: "颗",
  飲: "饮",
  燒: "烧",
  鎳: "镍",
  鎘: "镉",
  鉛: "铅",
  汞: "汞",
  鋰: "锂",
  電池: "电池",
  行動: "行动",
  電動: "电动",
  手機: "手机",
  電腦: "电脑",
  玩具: "玩具",
  化妝: "化妆",
  護膚: "护肤",
  食品: "食品",
  藥品: "药品",
  保健: "保健",
};

export function normalizeText(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "")
    .split("")
    .map((char) => TRAD_TO_SIMP[char] ?? char)
    .join("");
}

export interface SensitiveGoodsLike {
  id: string;
  name: string;
  category: string;
  aliases?: unknown;
  remark?: string | null;
  active: boolean;
}

function aliasList(aliases: unknown): string[] {
  if (!Array.isArray(aliases)) return [];
  return aliases.filter((a): a is string => typeof a === "string" && a.trim() !== "");
}

/**
 * 品名或货类命中清单的 name / aliases 即返回命中条目；未命中返回 null。
 */
export function matchSensitiveGoods(
  query: { productName?: string | null; category?: string | null },
  goods: SensitiveGoodsLike[],
): SensitiveGoodsLike | null {
  const haystack = normalizeText(`${query.productName ?? ""} ${query.category ?? ""}`);
  if (!haystack) return null;

  for (const item of goods) {
    if (!item.active) continue;
    const candidates = [item.name, ...aliasList(item.aliases)];
    for (const candidate of candidates) {
      const needle = normalizeText(candidate);
      if (needle && haystack.includes(needle)) {
        return item;
      }
    }
  }
  return null;
}

export const SENSITIVE_DENIED_MESSAGE = "本平台暂不承接敏感货，清单以平台公示为准";
