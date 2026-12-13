/** 亚马逊快拼：查询参数与仓库选项的纯函数，便于单测 */

export interface AmazonMarketFilterInput {
  myShipmentId?: string | null;
  countryId?: string | null;
  forwarderId?: string | null;
  channelId?: string | null;
  warehouseId?: string | null;
  deadlineWithinDays?: string | null;
}

/** 亚马逊快拼只允许这些筛选条件，页面隐藏字段（起运城市/目的港）不得带入 */
const AMAZON_FILTER_KEYS = [
  "myShipmentId",
  "countryId",
  "forwarderId",
  "channelId",
  "warehouseId",
  "deadlineWithinDays",
] as const;

export function buildAmazonMarketQuery(filters: AmazonMarketFilterInput): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of AMAZON_FILTER_KEYS) {
    const value = filters[key]?.trim();
    if (value) params.set(key, value);
  }
  params.set("amazonWarehouseOnly", "1");
  params.set("pageSize", "24");
  // 选中「我的货件」后仅返回与其同线路、可直接发起拼单的货件
  if (params.has("myShipmentId")) params.set("laneMatchedOnly", "1");
  return params;
}

export function filterAmazonWarehouses<T extends { isAmazon?: boolean | null }>(
  warehouses: readonly T[],
): T[] {
  return warehouses.filter((warehouse) => warehouse.isAmazon === true);
}
