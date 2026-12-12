import { describe, expect, it } from "vitest";
import {
  buildExternalEventId,
  isOutOfOrder,
  normalizeNode,
  UNMAPPED_NODE,
} from "@/lib/tracking/normalize";
import {
  computeBackoffMs,
  isPullDue,
  parseForwarderPayload,
  shouldPullFallback,
  signForwarderBody,
  verifyForwarderSignature,
} from "@/lib/tracking/adapter";
import { decryptCredential, encryptCredential, maskCredential } from "@/lib/crypto";
import { hasSkill, isAgentEligible, pickBestAgent, scoreAgent, type AgentLike } from "@/lib/chat/assign";

describe("轨迹节点归一", () => {
  const mappings = [
    { rawNode: "已交仓", stdNode: "PICKED" },
    { rawNode: "Arrived", stdNode: "ARRIVED" },
  ];

  it("命中映射返回标准节点", () => {
    expect(normalizeNode("已交仓", mappings)).toBe("PICKED");
    expect(normalizeNode("Arrived", mappings)).toBe("ARRIVED");
  });

  it("未映射返回 null，调用方只写 rawNode 并入待映射队列", () => {
    expect(normalizeNode("已提货", mappings)).toBeNull();
    expect(UNMAPPED_NODE).toBe("UNMAPPED");
  });
});

describe("轨迹幂等与乱序", () => {
  it("缺少 externalEventId 时用 sha256(trackingNo+node+occurredAt) 生成稳定 ID", () => {
    const occurredAt = new Date("2026-11-24T08:00:00.000Z");
    const a = buildExternalEventId({ trackingNo: "SF123", node: "PICKED", occurredAt });
    const b = buildExternalEventId({ trackingNo: "SF123", node: "PICKED", occurredAt });
    const c = buildExternalEventId({ trackingNo: "SF123", node: "ARRIVED", occurredAt });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a.startsWith("sha256:")).toBe(true);
  });

  it("已入库更晚节点时，早到事件标记 outOfOrder 且不覆盖", () => {
    const latest = new Date("2026-11-24T10:00:00.000Z");
    expect(isOutOfOrder(new Date("2026-11-24T09:00:00.000Z"), latest)).toBe(true);
    expect(isOutOfOrder(new Date("2026-11-24T11:00:00.000Z"), latest)).toBe(false);
    expect(isOutOfOrder(new Date("2026-11-24T09:00:00.000Z"), null)).toBe(false);
  });
});

describe("客服分配候选过滤", () => {
  const base: AgentLike = {
    id: "a1",
    userId: "u1",
    status: "ONLINE",
    skillTags: ["FEE"],
    maxConcurrent: 8,
    servingCount: 1,
    maxTodayAssigned: 40,
    todayAssigned: 5,
    lastAssignedAt: null,
    lastServedSellerIds: [],
    shiftStart: null,
    shiftEnd: null,
  };

  it("GENERAL 坐席可接任意技能，技能不匹配不进入候选", () => {
    expect(hasSkill({ skillTags: ["GENERAL"] }, "LOGISTICS")).toBe(true);
    expect(hasSkill({ skillTags: ["FEE"] }, "LOGISTICS")).toBe(false);
  });

  it("离线、满载、技能不匹配都会被排除", () => {
    expect(isAgentEligible(base, { skillTag: "FEE" })).toBe(true);
    expect(isAgentEligible({ ...base, status: "AWAY" }, { skillTag: "FEE" })).toBe(false);
    expect(isAgentEligible({ ...base, servingCount: 8 }, { skillTag: "FEE" })).toBe(false);
    expect(isAgentEligible(base, { skillTag: "LOGISTICS" })).toBe(false);
    expect(isAgentEligible({ ...base, shiftStart: "00:00", shiftEnd: "00:01" }, { skillTag: "FEE" }, new Date(2026, 0, 1, 12, 0, 0))).toBe(false);
  });

  it("负载越低分越高，熟客优先", () => {
    const idle = { ...base, id: "idle", servingCount: 0 };
    const busy = { ...base, id: "busy", servingCount: 6 };
    expect(scoreAgent(idle, { userId: "u9" })).toBeGreaterThan(scoreAgent(busy, { userId: "u9" }));
    expect(scoreAgent({ ...base, lastServedSellerIds: ["u9"] }, { userId: "u9" })).toBeGreaterThan(
      scoreAgent(base, { userId: "u9" }),
    );
    expect(pickBestAgent([busy, idle], { skillTag: "FEE", userId: "u9" })?.id).toBe("idle");
  });
});

describe("货代回调验签", () => {
  const secret = "forwarder-secret";
  const rawBody = JSON.stringify({ data: { list: [] } });
  const timestamp = "1764000000";
  const now = new Date(Number(timestamp) * 1000);

  it("按 timestamp.rawBody 计算 HMAC 可通过", () => {
    const signature = signForwarderBody(secret, timestamp, rawBody);
    expect(verifyForwarderSignature({ rawBody, timestamp, signature, secret, now })).toEqual({ ok: true });
  });

  it("时间戳超过 5 分钟返回 STALE_SIGNATURE", () => {
    const signature = signForwarderBody(secret, timestamp, rawBody);
    const late = new Date(now.getTime() + 6 * 60_000);
    expect(verifyForwarderSignature({ rawBody, timestamp, signature, secret, now: late })).toEqual({
      ok: false,
      code: "STALE_SIGNATURE",
    });
    expect(verifyForwarderSignature({ rawBody, timestamp: null, signature, secret, now })).toEqual({
      ok: false,
      code: "STALE_SIGNATURE",
    });
  });

  it("签名不匹配或缺失返回 INVALID_SIGNATURE", () => {
    const signature = signForwarderBody("other-secret", timestamp, rawBody);
    expect(verifyForwarderSignature({ rawBody, timestamp, signature, secret, now })).toEqual({
      ok: false,
      code: "INVALID_SIGNATURE",
    });
    expect(verifyForwarderSignature({ rawBody, timestamp, signature: null, secret, now })).toEqual({
      ok: false,
      code: "INVALID_SIGNATURE",
    });
  });
});

describe("拉取退避与兜底", () => {
  const now = new Date("2026-11-24T12:00:00.000Z");

  it("退避三档：30s / 2m / 10m", () => {
    expect(computeBackoffMs(1)).toBe(30_000);
    expect(computeBackoffMs(2)).toBe(120_000);
    expect(computeBackoffMs(3)).toBe(600_000);
    expect(computeBackoffMs(9)).toBe(600_000);
  });

  it("WEBHOOK 连续失败 2 次或 6 小时无推送启用拉取兜底", () => {
    const base = {
      mode: "WEBHOOK",
      active: true,
      failCount: 0,
      lastSyncAt: new Date(now.getTime() - 60_000),
      lastFailAt: null,
      pullIntervalMin: 30,
    };
    expect(shouldPullFallback(base, now)).toBe(false);
    expect(shouldPullFallback({ ...base, failCount: 2 }, now)).toBe(true);
    expect(shouldPullFallback({ ...base, lastSyncAt: new Date(now.getTime() - 7 * 3_600_000) }, now)).toBe(true);
    expect(shouldPullFallback({ ...base, active: false }, now)).toBe(false);
    expect(shouldPullFallback({ ...base, mode: "PULL" }, now)).toBe(true);
    expect(shouldPullFallback({ ...base, mode: "FILE" }, now)).toBe(false);
  });

  it("失败后按退避判断是否到点", () => {
    const state = {
      mode: "PULL",
      active: true,
      failCount: 1,
      lastSyncAt: new Date(now.getTime() - 10 * 60_000),
      lastFailAt: new Date(now.getTime() - 31_000),
      pullIntervalMin: 30,
    };
    expect(isPullDue(state, now)).toBe(true);
    expect(isPullDue({ ...state, lastFailAt: new Date(now.getTime() - 29_000) }, now)).toBe(false);
    expect(isPullDue({ ...state, failCount: 0, lastSyncAt: new Date(now.getTime() - 31 * 60_000) }, now)).toBe(true);
    expect(isPullDue({ ...state, failCount: 0, lastSyncAt: new Date(now.getTime() - 10 * 60_000) }, now)).toBe(false);
  });
});

describe("货代字段映射解析", () => {
  it("按配置路径解析并跳过缺字段行", () => {
    const payload = {
      data: {
        list: [
          { trackingNo: "SF001", status: "已交仓", time: "2026-11-24T08:00:00.000Z", location: "深圳市" },
          { trackingNo: "SF002", status: "Arrived", time: "2026-11-24 09:00:00" },
          { trackingNo: "", status: "Arrived", time: "2026-11-24T10:00:00.000Z" },
          { trackingNo: "SF003", status: "Arrived", time: "not-a-date" },
        ],
      },
    };
    const parsed = parseForwarderPayload(payload, {
      listPath: "data.list",
      trackingNo: "trackingNo",
      rawNode: "status",
      occurredAt: "time",
      location: "location",
      externalEventId: "id",
    });
    expect(parsed.events).toHaveLength(2);
    expect(parsed.parsedCount).toBe(4);
    expect(parsed.skippedCount).toBe(2);
    expect(parsed.events[0]).toMatchObject({ trackingNo: "SF001", rawNode: "已交仓", location: "深圳市" });
    expect(parsed.events[0].occurredAt.toISOString()).toBe("2026-11-24T08:00:00.000Z");
  });

  it("默认映射读取 data.list，缺失时回退数组根", () => {
    const parsed = parseForwarderPayload(
      [{ trackingNo: "SF009", status: "已提货", time: 1764000000 }],
      {},
    );
    expect(parsed.events).toHaveLength(1);
    expect(parsed.events[0].occurredAt.toISOString()).toBe(new Date(1764000000 * 1000).toISOString());
  });
});

describe("凭据加密与掩码", () => {
  process.env.CREDENTIAL_ENC_KEY = Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");

  it("AES-GCM 加解密可逆，密文不含明文", () => {
    const secret = "sk-live-12345678";
    const encrypted = encryptCredential(secret);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain(secret);
    expect(decryptCredential(encrypted)).toBe(secret);
    expect(maskCredential(secret)).toBe("****5678");
  });

  it("密文被篡改时解密失败", () => {
    const encrypted = encryptCredential("secret-value");
    const tampered = `${encrypted.slice(0, -2)}00`;
    expect(() => decryptCredential(tampered)).toThrow();
  });
});
