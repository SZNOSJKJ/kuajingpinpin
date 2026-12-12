import { describe, expect, it } from "vitest";
import {
  TERMS_AUDIT_ACTION,
  TERMS_ERROR_CODE,
  TERMS_VERSION,
  resolveTermsAcceptance,
} from "@/lib/services/shipments";

describe("resolveTermsAcceptance（首次发布免责声明纯决策）", () => {
  it("首次发布未勾选 → 需抛错，不写入 termsVersion / termsAcceptedAt", () => {
    expect(resolveTermsAcceptance(0, false)).toEqual({
      firstPublish: true,
      shouldRequireCheck: true,
      shouldPersist: false,
    });
  });

  it("首次发布已勾选 → 通过，持久化 terms 并写审计", () => {
    expect(resolveTermsAcceptance(0, true)).toEqual({
      firstPublish: true,
      shouldRequireCheck: false,
      shouldPersist: true,
    });
  });

  it("首次发布 termsAccepted=undefined（前端未传）→ 按未勾选处理，需抛错", () => {
    expect(resolveTermsAcceptance(0, undefined)).toEqual({
      firstPublish: true,
      shouldRequireCheck: true,
      shouldPersist: false,
    });
  });

  it("非首次发布：priorShipmentCount ≥ 1 时无论勾选与否都跳过 terms 校验", () => {
    expect(resolveTermsAcceptance(1, false)).toEqual({
      firstPublish: false,
      shouldRequireCheck: false,
      shouldPersist: false,
    });
    expect(resolveTermsAcceptance(1, true)).toEqual({
      firstPublish: false,
      shouldRequireCheck: false,
      shouldPersist: false,
    });
    expect(resolveTermsAcceptance(42, undefined)).toEqual({
      firstPublish: false,
      shouldRequireCheck: false,
      shouldPersist: false,
    });
  });

  it("导出常量值守卫：错误码、审计 action、版本号必须匹配既有调用方", () => {
    expect(TERMS_VERSION).toBe("v1.0");
    expect(TERMS_ERROR_CODE).toBe("TERMS_NOT_ACCEPTED");
    expect(TERMS_AUDIT_ACTION).toBe("SHIPMENT_TERMS_ACCEPTED");
  });
});
