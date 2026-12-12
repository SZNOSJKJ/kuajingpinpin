import { prisma } from "../db";
import { handleArrival } from "../services/arrival";
import {
  buildExternalEventId,
  isOutOfOrder,
  isStandardNode,
  normalizeNode,
  UNMAPPED_NODE,
  type StandardNode,
} from "./normalize";

export interface RawTrackingEventInput {
  trackingNo?: string | null;
  rawNode: string;
  occurredAt: Date;
  location?: string | null;
  externalEventId?: string | null;
  internalRemark?: string | null;
}

export interface IngestResult {
  parsedCount: number;
  acceptedCount: number;
  duplicatedCount: number;
  unmappedCount: number;
  unknownTrackingNos: string[];
}

interface IngestOptions {
  forwarderId: string;
  events: RawTrackingEventInput[];
  source: "FORWARDER_API" | "MANUAL";
  /** 同步日志里的触发方式，默认 WEBHOOK */
  mode?: string;
  httpStatus?: number;
}

async function triggerNodeSideEffects(matchId: string, node: StandardNode, occurredAt: Date) {
  if (node === "ARRIVED") {
    await handleArrival(matchId, occurredAt);
  }
  // 费用结清（FEE_PAID）后才允许进入在途，未付清保持待付费用
  if (node === "EXPORT_CLEARED") {
    await prisma.match.updateMany({
      where: { id: matchId, status: "FEE_PAID" },
      data: { status: "IN_TRANSIT" },
    });
  }
  if (node === "DELIVERED") {
    await prisma.match.updateMany({
      where: { id: matchId, status: { in: ["FEE_PAID", "IN_TRANSIT", "ARRIVED"] } },
      data: { status: "DELIVERED" },
    });
  }
}

/**
 * 轨迹入库唯一函数：webhook 与定时拉取、人工补录共用，
 * 负责 externalEventId 幂等、节点归一、乱序标记与 ARRIVED 联动。
 */
export async function ingestTrackingEvents(options: IngestOptions): Promise<IngestResult> {
  const { forwarderId, events, source } = options;
  const result: IngestResult = {
    parsedCount: events.length,
    acceptedCount: 0,
    duplicatedCount: 0,
    unmappedCount: 0,
    unknownTrackingNos: [],
  };

  const mappings = await prisma.nodeMapping.findMany({ where: { forwarderId } });
  for (const event of events) {
    const trackingNo = event.trackingNo?.trim();
    if (!trackingNo) continue;

    const ref = await prisma.matchTrackingRef.findUnique({
      where: { forwarderId_trackingNo: { forwarderId, trackingNo } },
    });
    if (!ref) {
      if (!result.unknownTrackingNos.includes(trackingNo)) result.unknownTrackingNos.push(trackingNo);
      // 未命中单号映射：不落轨迹，进未知单号队列等待运营绑定
      await prisma.unknownTrackingEvent
        .upsert({
          where: {
            forwarderId_trackingNo_rawNode_occurredAt: {
              forwarderId,
              trackingNo,
              rawNode: event.rawNode,
              occurredAt: event.occurredAt,
            },
          },
          update: {},
          create: {
            forwarderId,
            trackingNo,
            rawNode: event.rawNode,
            occurredAt: event.occurredAt,
            location: event.location ?? null,
            externalEventId: event.externalEventId ?? null,
          },
        })
        .catch(() => undefined);
      continue;
    }

    const mapped = normalizeNode(event.rawNode, mappings);
    const node = mapped ?? UNMAPPED_NODE;
    if (!mapped) result.unmappedCount += 1;

    const externalEventId = buildExternalEventId({
      externalEventId: event.externalEventId,
      trackingNo,
      node: mapped ?? event.rawNode,
      occurredAt: event.occurredAt,
    });

    const exists = await prisma.trackingEvent.findUnique({ where: { externalEventId } });
    if (exists) {
      result.duplicatedCount += 1;
      continue;
    }

    const latest = await prisma.trackingEvent.findFirst({
      where: { matchId: ref.matchId },
      orderBy: { occurredAt: "desc" },
      select: { occurredAt: true },
    });

    const outOfOrder = isOutOfOrder(event.occurredAt, latest?.occurredAt ?? null);

    try {
      await prisma.trackingEvent.create({
        data: {
          matchId: ref.matchId,
          node,
          rawNode: event.rawNode,
          occurredAt: event.occurredAt,
          location: event.location ?? null,
          source,
          externalEventId,
          trackingNo,
          outOfOrder,
          internalRemark: event.internalRemark ?? null,
        },
      });
      result.acceptedCount += 1;
      if (mapped && !outOfOrder) {
        await triggerNodeSideEffects(ref.matchId, mapped, event.occurredAt);
      }
    } catch {
      // 并发下唯一索引冲突 → 视为重复，不报错
      result.duplicatedCount += 1;
    }
  }

  await prisma.trackingSyncLog.create({
    data: {
      forwarderId,
      mode: options.mode ?? (source === "MANUAL" ? "MANUAL_TRIGGER" : "WEBHOOK"),
      httpStatus: options.httpStatus ?? 200,
      parsedCount: result.parsedCount,
      acceptedCount: result.acceptedCount,
      errorMsg: null,
    },
  });

  return result;
}

/** 人工补录（兜底）：节点必须是标准节点，必须记录操作人；同单同节点同时间幂等 */
export async function ingestManualEvent(params: {
  matchId: string;
  forwarderId: string;
  node: string;
  occurredAt: Date;
  location?: string | null;
  remark?: string | null;
  operatorId: string;
}): Promise<{ duplicated: boolean }> {
  if (!isStandardNode(params.node)) {
    throw new Error("INVALID_NODE");
  }

  const trackingRef = await prisma.matchTrackingRef.findFirst({ where: { matchId: params.matchId } });
  const trackingNo = trackingRef?.trackingNo ?? `MANUAL-${params.matchId}`;

  if (!trackingRef) {
    await prisma.matchTrackingRef.create({
      data: { matchId: params.matchId, forwarderId: params.forwarderId, trackingNo },
    });
  }

  const externalEventId = buildExternalEventId({
    trackingNo,
    node: params.node,
    occurredAt: params.occurredAt,
  });

  const exists = await prisma.trackingEvent.findUnique({ where: { externalEventId } });
  if (exists) return { duplicated: true };

  const latest = await prisma.trackingEvent.findFirst({
    where: { matchId: params.matchId },
    orderBy: { occurredAt: "desc" },
    select: { occurredAt: true },
  });

  await prisma.trackingEvent.create({
    data: {
      matchId: params.matchId,
      node: params.node,
      rawNode: `人工补录：${params.node}`,
      occurredAt: params.occurredAt,
      location: params.location ?? null,
      source: "MANUAL",
      externalEventId,
      trackingNo,
      outOfOrder: isOutOfOrder(params.occurredAt, latest?.occurredAt ?? null),
      internalRemark: `${params.remark ?? ""}（操作人 ${params.operatorId}）`,
    },
  });

  if (isStandardNode(params.node)) {
    await triggerNodeSideEffects(params.matchId, params.node, params.occurredAt);
  }
  return { duplicated: false };
}
