import { describe, expect, it } from "vitest";
import { computeAuditSettlement } from "../lib/services/price-audits";

describe("虚报追缴 R1 口径", () => {
  it("A 虚报低 5000：U=3250、L=1750、罚金 6500、赔付 1750", () => {
    const result = computeAuditSettlement({
      freightTotal: 40000,
      declared: [25000, 30000],
      real: [30000, 30000],
      falseIndexes: [0],
    });

    expect(result.declaredSplit.S.toFixed(2)).toBe("15000.00");
    expect(result.declaredSplit.P.toFixed(2)).toBe("4500.00");
    expect(result.realSplit.S.toFixed(2)).toBe("20000.00");
    expect(result.realSplit.P.toFixed(2)).toBe("6000.00");
    expect(result.declaredTotal[0].toFixed(2)).toBe("19750.00");
    expect(result.realTotal[0].toFixed(2)).toBe("23000.00");
    expect(result.declaredTotal[1].toFixed(2)).toBe("24750.00");
    expect(result.improperGain[0].toFixed(2)).toBe("3250.00");
    expect(result.losses[1].toFixed(2)).toBe("1750.00");

    const penalty = result.penalties.find((row) => row.type === "PENALTY");
    const compensation = result.penalties.find((row) => row.type === "COMPENSATION");
    expect(penalty?.amount.toFixed(2)).toBe("6500.00");
    expect(compensation?.amount.toFixed(2)).toBe("1750.00");
    expect(result.penaltyTotal.toFixed(2)).toBe("6500.00");
    expect(result.compensationTotal.toFixed(2)).toBe("1750.00");
  });

  it("两方都虚报低：各 U=1500，无赔付", () => {
    const result = computeAuditSettlement({
      freightTotal: 40000,
      declared: [25000, 25000],
      real: [30000, 30000],
      falseIndexes: [0, 1],
    });

    expect(result.improperGain.map((value) => value.toFixed(2))).toEqual(["1500.00", "1500.00"]);
    expect(result.penalties.filter((row) => row.type === "PENALTY")).toHaveLength(2);
    expect(result.penalties.filter((row) => row.type === "COMPENSATION")).toHaveLength(0);
    expect(result.penaltyTotal.toFixed(2)).toBe("6000.00");
    expect(result.compensationTotal.toFixed(2)).toBe("0.00");
  });

  it("虚报高不产生罚金", () => {
    const result = computeAuditSettlement({
      freightTotal: 40000,
      declared: [35000, 30000],
      real: [30000, 30000],
      falseIndexes: [0],
    });

    expect(result.improperGain[0].toFixed(2)).toBe("0.00");
    expect(result.penalties).toHaveLength(0);
  });
});
