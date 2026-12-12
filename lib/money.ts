import Decimal from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };

export type MoneyInput = Decimal.Value;

/** 统一保留 2 位小数（金额与重量口径） */
export function round2(value: MoneyInput): Decimal {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** 统一保留 4 位小数（渠道单价） */
export function round4(value: MoneyInput): Decimal {
  return new Decimal(value).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

export function toNum(value: MoneyInput): number {
  return new Decimal(value).toNumber();
}

/** 仅用于展示格式化，禁止参与计算 */
export function formatCNY(value: MoneyInput): string {
  return new Decimal(value).toFixed(2);
}

export function formatKg(value: MoneyInput): string {
  return new Decimal(value).toFixed(2);
}

export function sumDecimal(values: MoneyInput[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(new Decimal(v)), new Decimal(0));
}
