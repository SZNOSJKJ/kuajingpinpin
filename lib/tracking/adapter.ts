import { createHmac, timingSafeEqual } from "node:crypto";
import type { RawTrackingEventInput } from "./ingest";

export const SIGNATURE_WINDOW_MS = 5 * 60 * 1000;

export const DEFAULT_FIELD_MAPPING = {
  listPath: "data.list",
  trackingNo: "trackingNo",
  rawNode: "status",
  occurredAt: "time",
  location: "location",
  externalEventId: "id",
} as const;

export interface FieldMapping {
  listPath: string;
  trackingNo: string;
  rawNode: string;
  occurredAt: string;
  location: string;
  externalEventId: string;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** 配置里的字段映射：缺省项回落平台默认路径，换货代只改配置 */
export function getFieldMapping(raw: unknown): FieldMapping {
  const record = asRecord(raw);
  const pick = (key: keyof FieldMapping) => asString(record?.[key]) ?? DEFAULT_FIELD_MAPPING[key];
  return {
    listPath: pick("listPath"),
    trackingNo: pick("trackingNo"),
    rawNode: pick("rawNode"),
    occurredAt: pick("occurredAt"),
    location: pick("location"),
    externalEventId: pick("externalEventId"),
  };
}

/** 支持 a.b.c 与 a.b[].c 两种写法 */
export function getByPath(value: unknown, path: string): unknown {
  const segments = path.replace(/\[\]/g, "").split(".").filter(Boolean);
  let current: unknown = value;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index)) return undefined;
      current = current[index];
      continue;
    }
    const record = asRecord(current);
    if (!record) return undefined;
    current = record[segment];
  }
  return current;
}

function parseOccurredAt(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number") {
    const ms = value < 1e12 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const text = asString(value);
  if (!text) return null;
  if (/^\d+$/.test(text)) return parseOccurredAt(Number(text));
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface ParsedPayload {
  events: RawTrackingEventInput[];
  parsedCount: number;
  skippedCount: number;
}

/**
 * 按 fieldMapping 把货代报文解析为统一事件；缺 trackingNo / rawNode / 合法时间的行跳过并计数。
 * 只返回解析结果，不落库、不记录报文。
 */
export function parseForwarderPayload(payload: unknown, mappingRaw: unknown): ParsedPayload {
  const mapping = getFieldMapping(mappingRaw);
  const listValue = getByPath(payload, mapping.listPath);
  const list = Array.isArray(listValue) ? listValue : listValue ? [listValue] : Array.isArray(payload) ? payload : [];

  const events: RawTrackingEventInput[] = [];
  let skippedCount = 0;

  for (const item of list) {
    const trackingNo = asString(getByPath(item, mapping.trackingNo));
    const rawNode = asString(getByPath(item, mapping.rawNode));
    const occurredAt = parseOccurredAt(getByPath(item, mapping.occurredAt));
    if (!trackingNo || !rawNode || !occurredAt) {
      skippedCount += 1;
      continue;
    }
    events.push({
      trackingNo,
      rawNode,
      occurredAt,
      location: asString(getByPath(item, mapping.location)),
      externalEventId: asString(getByPath(item, mapping.externalEventId)),
    });
  }

  return { events, parsedCount: events.length + skippedCount, skippedCount };
}

export interface SignatureVerifyInput {
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
  secret: string;
  now?: Date;
}

/** HMAC-SHA256(secret, timestamp + "." + rawBody)，时间窗 5 分钟 */
export function verifyForwarderSignature(
  input: SignatureVerifyInput,
): { ok: true } | { ok: false; code: "STALE_SIGNATURE" | "INVALID_SIGNATURE" } {
  const now = input.now ?? new Date();
  const ts = Number(input.timestamp);
  if (!input.timestamp || !Number.isFinite(ts)) return { ok: false, code: "STALE_SIGNATURE" };
  if (Math.abs(now.getTime() - ts * 1000) > SIGNATURE_WINDOW_MS) return { ok: false, code: "STALE_SIGNATURE" };
  if (!input.signature) return { ok: false, code: "INVALID_SIGNATURE" };

  const expected = createHmac("sha256", input.secret).update(`${input.timestamp}.${input.rawBody}`).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(input.signature, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, code: "INVALID_SIGNATURE" };
  return { ok: true };
}

export function signForwarderBody(secret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

/** 失败退避：第 1 次 30s、第 2 次 2min、第 3 次及以后 10min */
export function computeBackoffMs(failCount: number): number {
  if (failCount <= 1) return 30_000;
  if (failCount === 2) return 120_000;
  return 600_000;
}

export interface PullState {
  mode: string;
  active: boolean;
  failCount: number;
  lastSyncAt: Date | null;
  lastFailAt?: Date | null;
  pullIntervalMin: number;
}

/** 兜底触发：PULL 模式常开；WEBHOOK 连续失败 2 次或 6 小时无推送时启用 */
export function shouldPullFallback(state: PullState, now = new Date()): boolean {
  if (!state.active) return false;
  if (state.mode === "PULL") return true;
  if (state.mode !== "WEBHOOK") return false;
  if (state.failCount >= 2) return true;
  if (!state.lastSyncAt) return true;
  return now.getTime() - state.lastSyncAt.getTime() > 6 * 3_600_000;
}

/** 定时拉取是否到点：失败后按指数退避，正常按 pullIntervalMin */
export function isPullDue(state: PullState, now = new Date()): boolean {
  const interval = Math.max(state.pullIntervalMin, 1) * 60_000;
  if (state.failCount > 0 && state.lastFailAt) {
    return now.getTime() - state.lastFailAt.getTime() >= computeBackoffMs(state.failCount);
  }
  if (!state.lastSyncAt) return true;
  return now.getTime() - state.lastSyncAt.getTime() >= interval;
}

const TOKEN_CACHE = new Map<string, { token: string; expiresAt: number }>();

async function getOAuthToken(tokenUrl: string, clientId: string, clientSecret: string): Promise<string> {
  const cacheKey = `${tokenUrl}|${clientId}`;
  const cached = TOKEN_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 30_000) return cached.token;

  const res = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }).toString(),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error("OAUTH_TOKEN_FAILED");
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error("OAUTH_TOKEN_FAILED");
  TOKEN_CACHE.set(cacheKey, {
    token: data.access_token,
    expiresAt: Date.now() + Math.max(Number(data.expires_in ?? 300), 60) * 1000,
  });
  return data.access_token;
}

export interface PullRequestConfig {
  baseUrl: string;
  authType: string;
  credential: string;
  signFields: unknown;
  fieldMapping: unknown;
}

export interface PullResult {
  httpStatus: number | null;
  parsedCount: number;
  events: RawTrackingEventInput[];
  error: string | null;
}

/** 平台主动拉取：失败只返回错误码，不暴露 URL/凭据/报文 */
export async function pullForwarder(config: PullRequestConfig): Promise<PullResult> {
  const signFields = asRecord(config.signFields) ?? {};
  const queryPath = asString(signFields.queryPath) ?? "/tracking";
  const sinceParam = asString(signFields.sinceParam) ?? "since";
  const url = new URL(queryPath, config.baseUrl);
  url.searchParams.set(sinceParam, new Date(Date.now() - 7 * 86_400_000).toISOString());

  const headers: Record<string, string> = { Accept: "application/json" };

  try {
    if (config.authType === "API_KEY") {
      const headerName = asString(signFields.apiKeyHeader) ?? "x-api-key";
      if (signFields.apiKeyIn === "query") {
        url.searchParams.set(asString(signFields.apiKeyQuery) ?? "apiKey", config.credential);
      } else {
        headers[headerName] = config.credential;
      }
    } else if (config.authType === "HMAC_SHA256") {
      const timestamp = String(Math.floor(Date.now() / 1000));
      headers[asString(signFields.timestampHeader) ?? "x-timestamp"] = timestamp;
      headers[asString(signFields.signatureHeader) ?? "x-signature"] = signForwarderBody(
        config.credential,
        timestamp,
        "",
      );
    } else if (config.authType === "OAUTH2") {
      const tokenUrl = asString(signFields.tokenUrl);
      const clientId = asString(signFields.clientId);
      if (!tokenUrl || !clientId) return { httpStatus: null, parsedCount: 0, events: [], error: "OAUTH_CONFIG_INCOMPLETE" };
      const token = await getOAuthToken(tokenUrl, clientId, config.credential);
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(url.toString(), {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) return { httpStatus: res.status, parsedCount: 0, events: [], error: `HTTP_${res.status}` };

    const payload = await res.json().catch(() => null);
    if (payload === null) return { httpStatus: res.status, parsedCount: 0, events: [], error: "PARSE_ERROR" };

    const parsed = parseForwarderPayload(payload, config.fieldMapping);
    return { httpStatus: res.status, parsedCount: parsed.parsedCount, events: parsed.events, error: null };
  } catch {
    return { httpStatus: null, parsedCount: 0, events: [], error: "NETWORK_ERROR" };
  }
}
