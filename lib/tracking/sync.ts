import { prisma } from "../db";
import { writeAudit } from "../audit";
import { decryptCredential } from "../crypto";
import { isPullDue, pullForwarder, shouldPullFallback, type PullState } from "./adapter";
import { ingestTrackingEvents } from "./ingest";

export async function recordSyncSuccess(forwarderId: string): Promise<void> {
  await prisma.forwarderApiConfig.updateMany({
    where: { forwarderId },
    data: { lastSyncAt: new Date(), failCount: 0 },
  });
}

/**
 * 失败计数：连续 2 次触发 PULL 兜底（由 shouldPullFallback 派生），
 * 连续 5 次熔断并生成工单；只记录错误码，不记录报文与凭据。
 */
export async function recordSyncFailure(forwarderId: string, reason: string): Promise<void> {
  const config = await prisma.forwarderApiConfig.findUnique({ where: { forwarderId } });
  if (!config) return;

  const failCount = config.failCount + 1;
  const tripped = failCount >= 5;

  await prisma.forwarderApiConfig.update({
    where: { forwarderId },
    data: {
      failCount,
      lastFailAt: new Date(),
      ...(tripped ? { active: false } : {}),
    },
  });

  if (tripped && config.active) {
    const summary = reason.slice(0, 200);
    await prisma.trackingWorkOrder.create({
      data: { forwarderId, type: "CIRCUIT_BREAKER", reason: summary },
    });
    await writeAudit({
      actorId: "system",
      actorRole: "SYSTEM",
      action: "TRACKING_CIRCUIT_BREAKER",
      targetType: "ForwarderApiConfig",
      targetId: config.id,
      detail: { forwarderId, failCount, reason: summary },
    });
  }
}

export function toPullState(config: {
  mode: string;
  active: boolean;
  failCount: number;
  lastSyncAt: Date | null;
  lastFailAt: Date | null;
  pullIntervalMin: number;
}): PullState {
  return {
    mode: config.mode,
    active: config.active,
    failCount: config.failCount,
    lastSyncAt: config.lastSyncAt,
    lastFailAt: config.lastFailAt,
    pullIntervalMin: config.pullIntervalMin,
  };
}

export interface PullRunResult {
  forwarderId: string;
  skipped: boolean;
  reason?: string;
  httpStatus: number | null;
  parsedCount: number;
  acceptedCount: number;
  duplicatedCount: number;
  error: string | null;
}

const SKIPPED = (forwarderId: string, reason: string): PullRunResult => ({
  forwarderId,
  skipped: true,
  reason,
  httpStatus: null,
  parsedCount: 0,
  acceptedCount: 0,
  duplicatedCount: 0,
  error: null,
});

/**
 * 定时/手动拉取：与 webhook 共用 ingestTrackingEvents。
 * force=true 时跳过兜底与退避判断（后台「手动拉取」用）。
 */
export async function runPullForForwarder(
  forwarderId: string,
  options: { force?: boolean; now?: Date } = {},
): Promise<PullRunResult> {
  const now = options.now ?? new Date();
  const config = await prisma.forwarderApiConfig.findUnique({ where: { forwarderId } });
  if (!config) return SKIPPED(forwarderId, "CONFIG_NOT_FOUND");
  if (!config.active) return SKIPPED(forwarderId, "INACTIVE");
  if (!config.baseUrl) return SKIPPED(forwarderId, "NO_BASE_URL");

  const state = toPullState(config);
  if (!options.force && !shouldPullFallback(state, now)) return SKIPPED(forwarderId, "NO_FALLBACK");
  if (!options.force && !isPullDue(state, now)) return SKIPPED(forwarderId, "NOT_DUE");

  const credential = config.credentialEnc ? decryptCredential(config.credentialEnc) : "";
  const pull = await pullForwarder({
    baseUrl: config.baseUrl,
    authType: config.authType,
    credential,
    signFields: config.signFields,
    fieldMapping: config.fieldMapping,
  });

  if (pull.error) {
    await prisma.trackingSyncLog.create({
      data: {
        forwarderId,
        mode: "PULL",
        httpStatus: pull.httpStatus,
        parsedCount: 0,
        acceptedCount: 0,
        errorMsg: pull.error,
      },
    });
    await recordSyncFailure(forwarderId, pull.error);
    return {
      forwarderId,
      skipped: false,
      httpStatus: pull.httpStatus,
      parsedCount: 0,
      acceptedCount: 0,
      duplicatedCount: 0,
      error: pull.error,
    };
  }

  const ingested = await ingestTrackingEvents({
    forwarderId,
    events: pull.events,
    source: "FORWARDER_API",
    mode: "PULL",
    httpStatus: pull.httpStatus ?? 200,
  });
  await recordSyncSuccess(forwarderId);

  return {
    forwarderId,
    skipped: false,
    httpStatus: pull.httpStatus,
    parsedCount: pull.parsedCount,
    acceptedCount: ingested.acceptedCount,
    duplicatedCount: ingested.duplicatedCount,
    error: null,
  };
}
