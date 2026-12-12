import Decimal from "decimal.js";
import { round2, round4, sumDecimal } from "./money";

export const PARTY_COUNT = 2;
export const PLATFORM_FEE_RATE = new Decimal("0.30");
export const REMAINING_RATE = new Decimal("0.70");

export type PricingErrorCode =
  | "PARTY_LIMIT_EXCEEDED"
  | "NO_SAVING_COMBINATION"
  | "INVALID_INPUT"
  | "NEGATIVE_PAY_FREIGHT"
  | "PAYMENT_SPLIT_MISMATCH";

export class PricingValidationError extends Error {
  readonly code: PricingErrorCode;
  readonly detail?: unknown;

  constructor(code: PricingErrorCode, message: string, detail?: unknown) {
    super(message);
    this.name = "PricingValidationError";
    this.code = code;
    this.detail = detail;
  }
}

export interface ChargeableInput {
  pieces: number;
  lengthCm: Decimal.Value;
  widthCm: Decimal.Value;
  heightCm: Decimal.Value;
  grossWeightKg: Decimal.Value;
  /** 只允许来自 Channel.divisor，禁止前端传参与默认值 */
  divisor: Decimal.Value;
}

export interface ChargeableResult {
  volumeCbm: Decimal;
  volumeWeightKg: Decimal;
  grossWeightKg: Decimal;
  chargeableKg: Decimal;
  densityKgPerCbm: Decimal;
  cargoType: "BULKY" | "HEAVY";
}

export interface PartyInput extends ChargeableInput {
  originalFreight: Decimal.Value;
}

export interface PartyPricing {
  chargeableKg: Decimal;
  volumeWeightKg: Decimal;
  grossWeightKg: Decimal;
  originalFreight: Decimal;
  referenceFreight: Decimal;
  deviationRate: Decimal;
  netSaving: Decimal;
  payFreight: Decimal;
  payPlatform: Decimal;
  paidTotal: Decimal;
}

export interface CombinedResult {
  parties: [PartyPricing, PartyPricing];
  divisor: Decimal;
  unitPrice: Decimal;
  chargeableCombined: Decimal;
  totalChargeableKg: Decimal;
  savingChargeKg: Decimal;
  savingTotal: Decimal;
  platformFee: Decimal;
  remainingSaving: Decimal;
  freightTotal: Decimal;
  referenceFreightTotal: Decimal;
  /** 计算底稿：可直接展示的推导链 */
  formula: Record<string, unknown>;
}

function assertPositive(value: Decimal, field: string) {
  if (!value.isFinite() || value.lte(0)) {
    throw new PricingValidationError("INVALID_INPUT", `${field} 必须为正数`, { field, value: value.toString() });
  }
}

/**
 * 单票体积重与计费重。
 * volumeWeight = pieces × L × W × H ÷ divisor（多件按整票体积合计）
 * chargeable   = MAX(实重, 体积重)
 */
export function calcChargeable(input: ChargeableInput): ChargeableResult {
  const pieces = new Decimal(input.pieces);
  const length = new Decimal(input.lengthCm);
  const width = new Decimal(input.widthCm);
  const height = new Decimal(input.heightCm);
  const gross = new Decimal(input.grossWeightKg);
  const divisor = new Decimal(input.divisor);

  assertPositive(pieces, "pieces");
  assertPositive(length, "lengthCm");
  assertPositive(width, "widthCm");
  assertPositive(height, "heightCm");
  assertPositive(gross, "grossWeightKg");
  assertPositive(divisor, "divisor");

  const volumeCbm = pieces.times(length).times(width).times(height).div(1_000_000);
  const volumeWeightKg = round2(volumeCbm.times(1_000_000).div(divisor));
  const chargeableKg = round2(Decimal.max(gross, volumeWeightKg));

  return {
    volumeCbm: round4(volumeCbm),
    volumeWeightKg,
    grossWeightKg: round2(gross),
    chargeableKg,
    densityKgPerCbm: volumeCbm.gt(0) ? round2(gross.div(volumeCbm)) : new Decimal(0),
    cargoType: volumeWeightKg.gt(gross) ? "BULKY" : "HEAVY",
  };
}

/**
 * 合并计费重 = MAX(Σ实重, Σ体积重)，严禁写成 Σ chargeable。
 * 分账固定两方：P = S×30%，R = S×70%，netSaving = R/2，payPlatform = P/2。
 */
export function calcCombined(
  parties: PartyInput[],
  opts: { divisor: Decimal.Value; unitPrice: Decimal.Value },
): CombinedResult {
  if (parties.length !== PARTY_COUNT) {
    throw new PricingValidationError(
      "PARTY_LIMIT_EXCEEDED",
      `拼单固定两方，当前提交 ${parties.length} 方`,
      { partyCount: parties.length, expected: PARTY_COUNT },
    );
  }

  const divisor = new Decimal(opts.divisor);
  const unitPrice = round4(opts.unitPrice);
  assertPositive(divisor, "divisor");
  assertPositive(unitPrice, "unitPrice");

  const computed = parties.map((p) => calcChargeable({ ...p, divisor }));
  const totalGross = sumDecimal(computed.map((c) => c.grossWeightKg));
  const totalVolumeWeight = sumDecimal(computed.map((c) => c.volumeWeightKg));
  const totalChargeable = round2(sumDecimal(computed.map((c) => c.chargeableKg)));

  const chargeableCombined = round2(Decimal.max(totalGross, totalVolumeWeight));
  const savingChargeKg = round2(totalChargeable.minus(chargeableCombined));

  if (savingChargeKg.lte(0)) {
    throw new PricingValidationError("NO_SAVING_COMBINATION", "此组合无运费节约，不建议拼单", {
      savingChargeKg: savingChargeKg.toString(),
      totalChargeableKg: totalChargeable.toString(),
      chargeableCombined: chargeableCombined.toString(),
    });
  }

  const savingTotal = round2(savingChargeKg.times(unitPrice));
  if (savingTotal.lte(0)) {
    throw new PricingValidationError("NO_SAVING_COMBINATION", "此组合无运费节约，不建议拼单", {
      savingTotal: savingTotal.toString(),
    });
  }

  const platformFee = round2(savingTotal.times(PLATFORM_FEE_RATE));
  const remainingSaving = round2(savingTotal.times(REMAINING_RATE));
  const netSaving = round2(remainingSaving.div(PARTY_COUNT));
  const payPlatform = round2(platformFee.div(PARTY_COUNT));
  const referenceFreightTotal = round2(chargeableCombined.times(unitPrice));

  const partyPricing = parties.map((p, index) => {
    const originalFreight = round2(p.originalFreight);
    assertPositive(originalFreight, `parties[${index}].originalFreight`);

    const referenceFreight = round2(computed[index].chargeableKg.times(unitPrice));
    const deviationRate = referenceFreight.gt(0)
      ? round4(originalFreight.minus(referenceFreight).abs().div(referenceFreight))
      : new Decimal(0);
    const payFreight = round2(originalFreight.minus(netSaving).minus(payPlatform));
    const paidTotal = round2(payFreight.plus(payPlatform));

    if (payFreight.lt(0)) {
      throw new PricingValidationError("NEGATIVE_PAY_FREIGHT", "原运费过低，分摊后应付货代金额为负", {
        index,
        payFreight: payFreight.toString(),
      });
    }

    const expectedPaidTotal = round2(originalFreight.minus(netSaving));
    if (!paidTotal.eq(expectedPaidTotal)) {
      throw new PricingValidationError("PAYMENT_SPLIT_MISMATCH", "实付合计与「原运费 − 净节约」不一致", {
        index,
        paidTotal: paidTotal.toString(),
        expectedPaidTotal: expectedPaidTotal.toString(),
      });
    }

    return {
      chargeableKg: computed[index].chargeableKg,
      volumeWeightKg: computed[index].volumeWeightKg,
      grossWeightKg: round2(p.grossWeightKg),
      originalFreight,
      referenceFreight,
      deviationRate,
      netSaving,
      payFreight,
      payPlatform,
      paidTotal,
    } satisfies PartyPricing;
  }) as [PartyPricing, PartyPricing];

  const freightTotal = round2(sumDecimal(partyPricing.map((p) => p.payFreight)));
  const platformFeeSum = round2(sumDecimal(partyPricing.map((p) => p.payPlatform)));

  if (!platformFeeSum.eq(platformFee)) {
    throw new PricingValidationError("PAYMENT_SPLIT_MISMATCH", "Σ付平台 ≠ 平台服务费 P", {
      platformFeeSum: platformFeeSum.toString(),
      platformFee: platformFee.toString(),
    });
  }

  return {
    parties: partyPricing,
    divisor,
    unitPrice,
    chargeableCombined,
    totalChargeableKg: totalChargeable,
    savingChargeKg,
    savingTotal,
    platformFee,
    remainingSaving,
    freightTotal,
    referenceFreightTotal,
    formula: {
      chargeableCombined: `MAX(Σ实重 ${totalGross.toFixed(2)}, Σ体积重 ${totalVolumeWeight.toFixed(2)}) = ${chargeableCombined.toFixed(2)} kg`,
      savingCharge: `Σ单票计费重 ${totalChargeable.toFixed(2)} − 合并计费重 ${chargeableCombined.toFixed(2)} = ${savingChargeKg.toFixed(2)} kg`,
      savingTotal: `计费重节约 ${savingChargeKg.toFixed(2)} kg × 单价 ${unitPrice.toFixed(2)} 元/kg = ${savingTotal.toFixed(2)} 元`,
      platformFee: `S ${savingTotal.toFixed(2)} × 30% = ${platformFee.toFixed(2)} 元`,
      remainingSaving: `S ${savingTotal.toFixed(2)} × 70% = ${remainingSaving.toFixed(2)} 元`,
      netSaving: `R ${remainingSaving.toFixed(2)} ÷ 2 = ${netSaving.toFixed(2)} 元`,
      payPlatform: `P ${platformFee.toFixed(2)} ÷ 2 = ${payPlatform.toFixed(2)} 元`,
      payFreight: partyPricing.map(
        (p, i) => `第${i + 1}方：原运费 ${p.originalFreight.toFixed(2)} − 净节约 ${p.netSaving.toFixed(2)} − 付平台 ${p.payPlatform.toFixed(2)} = ${p.payFreight.toFixed(2)} 元`,
      ),
      checks: [
        `Σ付货代 ${freightTotal.toFixed(2)} = 合并后应付 ${freightTotal.toFixed(2)} ✓`,
        `Σ付平台 ${platformFeeSum.toFixed(2)} = P ${platformFee.toFixed(2)} ✓`,
      ],
      note: "拼单方数固定为两方，禁止按通用方数循环分账。",
    },
  };
}

/** 按重量档位价选择渠道单价，只读 Channel.priceTiers */
export function resolveUnitPrice(
  priceTiers: unknown,
  chargeableKg: Decimal.Value,
): Decimal | null {
  if (!Array.isArray(priceTiers)) return null;
  const weight = new Decimal(chargeableKg);
  const tiers = priceTiers
    .map((raw) => {
      if (!raw || typeof raw !== "object") return null;
      const tier = raw as { minKg?: unknown; maxKg?: unknown; unitPrice?: unknown };
      if (tier.unitPrice === undefined || tier.unitPrice === null) return null;
      try {
        return {
          minKg: tier.minKg === undefined || tier.minKg === null ? new Decimal(0) : new Decimal(String(tier.minKg)),
          maxKg:
            tier.maxKg === undefined || tier.maxKg === null
              ? null
              : new Decimal(String(tier.maxKg)),
          unitPrice: new Decimal(String(tier.unitPrice)),
        };
      } catch {
        return null;
      }
    })
    .filter((t): t is { minKg: Decimal; maxKg: Decimal | null; unitPrice: Decimal } => t !== null)
    .filter((t) => !t.unitPrice.lte(0));

  if (tiers.length === 0) return null;
  const matched = tiers.find(
    (t) => weight.gte(t.minKg) && (t.maxKg === null || weight.lt(t.maxKg)),
  );
  return matched ? round4(matched.unitPrice) : null;
}
