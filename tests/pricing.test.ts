import { describe, expect, it } from "vitest";
import { calcChargeable, calcCombined, PricingValidationError, type PartyInput } from "@/lib/pricing";

const party = (over: Partial<PartyInput>): PartyInput => ({
  pieces: 1,
  lengthCm: 300,
  widthCm: 300,
  heightCm: 100,
  grossWeightKg: 500,
  divisor: 6000,
  originalFreight: 30000,
  ...over,
});

describe("lib/pricing calcChargeable", () => {
  it("体积重按 件数 × 长宽高 ÷ divisor，计费重取大者", () => {
    const result = calcChargeable({
      pieces: 1,
      lengthCm: 300,
      widthCm: 300,
      heightCm: 100,
      grossWeightKg: 500,
      divisor: 6000,
    });
    expect(result.volumeWeightKg.toFixed(2)).toBe("1500.00");
    expect(result.chargeableKg.toFixed(2)).toBe("1500.00");
    expect(result.cargoType).toBe("BULKY");
  });
});

describe("lib/pricing calcCombined", () => {
  it("用例①：一抛一重 → 节约 1000kg，S=20000，P=6000，单方净节约 7000", () => {
    const result = calcCombined(
      [
        party({ pieces: 1, lengthCm: 300, widthCm: 300, heightCm: 100, grossWeightKg: 500 }),
        party({ pieces: 1, lengthCm: 300, widthCm: 100, heightCm: 100, grossWeightKg: 1500 }),
      ],
      { divisor: 6000, unitPrice: 20 },
    );

    expect(result.chargeableCombined.toFixed(2)).toBe("2000.00");
    expect(result.savingChargeKg.toFixed(2)).toBe("1000.00");
    expect(result.savingTotal.toFixed(2)).toBe("20000.00");
    expect(result.platformFee.toFixed(2)).toBe("6000.00");
    expect(result.parties[0].netSaving.toFixed(2)).toBe("7000.00");
    expect(result.parties[0].payFreight.toFixed(2)).toBe("20000.00");
    expect(result.parties[0].payPlatform.toFixed(2)).toBe("3000.00");
    expect(result.freightTotal.toFixed(2)).toBe("40000.00");
  });

  it("用例②：两票都是抛货 → savingChargeKg=0 并抛 NO_SAVING_COMBINATION", () => {
    expect(() =>
      calcCombined(
        [
          party({ pieces: 1, lengthCm: 300, widthCm: 300, heightCm: 100, grossWeightKg: 500 }),
          party({ pieces: 1, lengthCm: 300, widthCm: 300, heightCm: 200, grossWeightKg: 1000 }),
        ],
        { divisor: 6000, unitPrice: 20 },
      ),
    ).toThrowError(PricingValidationError);

    try {
      calcCombined(
        [
          party({ grossWeightKg: 500 }),
          party({ lengthCm: 300, widthCm: 300, heightCm: 200, grossWeightKg: 1000 }),
        ],
        { divisor: 6000, unitPrice: 20 },
      );
    } catch (error) {
      expect((error as PricingValidationError).code).toBe("NO_SAVING_COMBINATION");
    }
  });

  it("用例③：两票都是重货 → 同样无节约", () => {
    expect(() =>
      calcCombined(
        [
          party({ lengthCm: 300, widthCm: 100, heightCm: 100, grossWeightKg: 1500 }),
          party({ lengthCm: 300, widthCm: 200, heightCm: 100, grossWeightKg: 3000 }),
        ],
        { divisor: 6000, unitPrice: 20 },
      ),
    ).toThrowError(PricingValidationError);
  });

  it("用例④：两方各 10 万原运费、合并 19 万 → 分账闭合", () => {
    const result = calcCombined(
      [
        party({
          pieces: 1,
          lengthCm: 200,
          widthCm: 300,
          heightCm: 300,
          grossWeightKg: 1000,
          originalFreight: 100000,
        }),
        party({
          pieces: 13,
          lengthCm: 100,
          widthCm: 100,
          heightCm: 300,
          grossWeightKg: 7000,
          originalFreight: 100000,
        }),
      ],
      { divisor: 6000, unitPrice: 20 },
    );

    expect(result.savingTotal.toFixed(2)).toBe("10000.00");
    expect(result.platformFee.toFixed(2)).toBe("3000.00");
    expect(result.freightTotal.toFixed(2)).toBe("190000.00");
    for (const p of result.parties) {
      expect(p.netSaving.toFixed(2)).toBe("3500.00");
      expect(p.payPlatform.toFixed(2)).toBe("1500.00");
      expect(p.payFreight.toFixed(2)).toBe("95000.00");
      expect(p.paidTotal.toFixed(2)).toBe("96500.00");
    }
  });

  it("用例⑤：第三方加入必须抛 PARTY_LIMIT_EXCEEDED，不得按 3 方算金额", () => {
    try {
      calcCombined(
        [
          party({}),
          party({ lengthCm: 300, widthCm: 100, heightCm: 100, grossWeightKg: 1500 }),
          party({ grossWeightKg: 2000 }),
        ],
        { divisor: 6000, unitPrice: 20 },
      );
      throw new Error("should not reach");
    } catch (error) {
      expect((error as PricingValidationError).code).toBe("PARTY_LIMIT_EXCEEDED");
    }
  });
});
