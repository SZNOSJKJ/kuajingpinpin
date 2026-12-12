import { describe, expect, it } from "vitest";
import {
  INVITE_CODE_LENGTH,
  INVITE_COUPON_AMOUNT,
  INVITE_COUPON_SCOPE,
  INVITE_COUPON_VALID_DAYS,
  computeCouponDeduction,
  generateInviteCodeCandidate,
  normalizeInviteCode,
} from "@/lib/services/invites";

describe("邀请码生成", () => {
  it("长度为 8 且只含去混淆字符集", () => {
    const code = generateInviteCodeCandidate();
    expect(code).toHaveLength(INVITE_CODE_LENGTH);
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);
  });

  it("排除 0/1/I/O 等易混淆字符", () => {
    const code = generateInviteCodeCandidate(() => 0);
    expect(code).toBe("22222222");
    expect(code).not.toMatch(/[01IO]/);
  });

  it("注入随机源时可复现", () => {
    const seq = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8];
    let index = 0;
    const a = generateInviteCodeCandidate(() => seq[index++ % seq.length]);
    index = 0;
    const b = generateInviteCodeCandidate(() => seq[index++ % seq.length]);
    expect(a).toBe(b);
  });
});

describe("邀请码归一化", () => {
  it("去空格并转大写", () => {
    expect(normalizeInviteCode("  abcd2345 ")).toBe("ABCD2345");
  });

  it("空值返回空串", () => {
    expect(normalizeInviteCode(null)).toBe("");
    expect(normalizeInviteCode(undefined)).toBe("");
    expect(normalizeInviteCode("   ")).toBe("");
  });
});

describe("抵用券抵扣计算", () => {
  it("券面额大于应付时只抵扣应付金额", () => {
    expect(computeCouponDeduction("500", "300").toFixed(2)).toBe("300.00");
  });

  it("券面额小于应付时抵扣券面额", () => {
    expect(computeCouponDeduction("500", "800").toFixed(2)).toBe("500.00");
  });

  it("应付为 0 时不抵扣", () => {
    expect(computeCouponDeduction("500", "0").toFixed(2)).toBe("0.00");
    expect(computeCouponDeduction("500", "-10").toFixed(2)).toBe("0.00");
  });

  it("金额精确到分，不做浮点近似", () => {
    expect(computeCouponDeduction("500", "499.99").toFixed(2)).toBe("499.99");
  });
});

describe("邀请奖励常量", () => {
  it("奖励面额为 500", () => {
    expect(INVITE_COUPON_AMOUNT).toBe("500");
  });

  it("抵扣范围限定平台服务费", () => {
    expect(INVITE_COUPON_SCOPE).toBe("PLATFORM_FEE");
  });

  it("有效期为一年", () => {
    expect(INVITE_COUPON_VALID_DAYS).toBe(365);
  });
});
