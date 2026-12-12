import { timingSafeEqual } from "node:crypto";
import { handle, ok, ApiError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { decryptCredential } from "@/lib/crypto";
import { parseForwarderPayload, verifyForwarderSignature } from "@/lib/tracking/adapter";
import { ingestTrackingEvents } from "@/lib/tracking/ingest";
import { recordSyncFailure, recordSyncSuccess } from "@/lib/tracking/sync";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() ?? "";
  return req.headers.get("x-real-ip") ?? "";
}

export const POST = handle(async (req, { params }: { params: { forwarderId: string } }) => {
  const config = await prisma.forwarderApiConfig.findUnique({ where: { forwarderId: params.forwarderId } });
  if (!config || !config.active) {
    throw new ApiError(403, "SYNC_DISABLED", "该货代未启用自动同步");
  }

  // 必须用原始 body 验签，禁止反序列化后重新序列化
  const rawBody = await req.text();
  const signFields = asRecord(config.signFields);
  const credential = config.credentialEnc ? decryptCredential(config.credentialEnc) : "";
  const now = new Date();

  if (config.authType === "HMAC_SHA256") {
    const timestampHeader = typeof signFields.timestampHeader === "string" ? signFields.timestampHeader : "x-timestamp";
    const signatureHeader = typeof signFields.signatureHeader === "string" ? signFields.signatureHeader : "x-signature";
    const timestamp = req.headers.get(timestampHeader);
    const signature = req.headers.get(signatureHeader);

    const verified = verifyForwarderSignature({ rawBody, timestamp, signature, secret: credential, now });
    if (!verified.ok) throw new ApiError(401, verified.code, "货代回调验签失败");

    await prisma.webhookSignature.deleteMany({ where: { expiresAt: { lt: now } } });
    try {
      await prisma.webhookSignature.create({
        data: {
          forwarderId: params.forwarderId,
          signature: signature as string,
          expiresAt: new Date(now.getTime() + 10 * 60_000),
        },
      });
    } catch {
      throw new ApiError(409, "REPLAY", "签名已在有效窗口内使用，判定为重放");
    }
  } else if (config.authType === "API_KEY") {
    const headerName = typeof signFields.apiKeyHeader === "string" ? signFields.apiKeyHeader : "x-api-key";
    const queryName = typeof signFields.apiKeyQuery === "string" ? signFields.apiKeyQuery : "apiKey";
    const provided = req.headers.get(headerName) ?? new URL(req.url).searchParams.get(queryName) ?? "";
    if (!credential || !safeEqual(provided, credential)) {
      throw new ApiError(401, "INVALID_SIGNATURE", "货代回调鉴权失败");
    }
  } else if (config.authType === "IP_ALLOWLIST") {
    const allowlist = Array.isArray(signFields.allowlist)
      ? signFields.allowlist.filter((item): item is string => typeof item === "string")
      : [];
    const ip = clientIp(req);
    if (!ip || !allowlist.some((prefix) => ip.startsWith(prefix))) {
      throw new ApiError(401, "IP_NOT_ALLOWED", "来源 IP 不在白名单内");
    }
  } else {
    throw new ApiError(422, "UNSUPPORTED_AUTH", "回调通道不支持该鉴权方式");
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    await prisma.trackingSyncLog.create({
      data: { forwarderId: params.forwarderId, mode: "WEBHOOK", httpStatus: 422, parsedCount: 0, errorMsg: "INVALID_JSON" },
    });
    await recordSyncFailure(params.forwarderId, "INVALID_JSON");
    throw new ApiError(422, "INVALID_JSON", "回调报文不是合法 JSON");
  }

  try {
    const parsed = parseForwarderPayload(payload, config.fieldMapping);
    const ingested = await ingestTrackingEvents({
      forwarderId: params.forwarderId,
      events: parsed.events,
      source: "FORWARDER_API",
      mode: "WEBHOOK",
      httpStatus: 200,
    });
    await recordSyncSuccess(params.forwarderId);

    const duplicated = ingested.acceptedCount === 0 && ingested.duplicatedCount > 0;
    return ok({
      forwarderId: params.forwarderId,
      parsedCount: parsed.parsedCount,
      skippedCount: parsed.skippedCount,
      acceptedCount: ingested.acceptedCount,
      duplicatedCount: ingested.duplicatedCount,
      unmappedCount: ingested.unmappedCount,
      unknownTrackingNos: ingested.unknownTrackingNos,
      duplicated,
    });
  } catch {
    await prisma.trackingSyncLog.create({
      data: { forwarderId: params.forwarderId, mode: "WEBHOOK", httpStatus: 422, parsedCount: 0, errorMsg: "INGEST_FAILED" },
    });
    await recordSyncFailure(params.forwarderId, "INGEST_FAILED");
    throw new ApiError(422, "INGEST_FAILED", "轨迹入库失败，请稍后重试");
  }
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
