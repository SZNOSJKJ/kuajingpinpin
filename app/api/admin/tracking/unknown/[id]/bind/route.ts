import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { ingestTrackingEvents } from "@/lib/tracking/ingest";

const bindSchema = z.object({ matchId: z.string().trim().min(1) });

/** 未知单号绑定拼单：建立单号映射并把队列内历史事件补入轨迹 */
export const POST = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = bindSchema.parse(await parseJson(req));

  const queued = await prisma.unknownTrackingEvent.findUnique({ where: { id: params.id } });
  if (!queued) throw new ApiError(404, "UNKNOWN_NOT_FOUND", "队列记录不存在");
  if (queued.resolvedAt) throw new ApiError(409, "ALREADY_RESOLVED", "该队列记录已处理");

  const match = await prisma.match.findUnique({ where: { id: body.matchId }, select: { id: true, forwarderId: true, code: true } });
  if (!match) throw new ApiError(404, "MATCH_NOT_FOUND", "拼单不存在");
  if (match.forwarderId !== queued.forwarderId) {
    throw new ApiError(422, "MATCH_FORWARDER_MISMATCH", "该拼单不属于此货代，无法绑定");
  }

  const existingRef = await prisma.matchTrackingRef.findUnique({
    where: { forwarderId_trackingNo: { forwarderId: queued.forwarderId, trackingNo: queued.trackingNo } },
  });
  if (existingRef && existingRef.matchId !== match.id) {
    throw new ApiError(409, "TRACKING_NO_TAKEN", "该单号已绑定到其它拼单");
  }

  await prisma.matchTrackingRef.upsert({
    where: { forwarderId_trackingNo: { forwarderId: queued.forwarderId, trackingNo: queued.trackingNo } },
    update: { matchId: match.id },
    create: { matchId: match.id, forwarderId: queued.forwarderId, trackingNo: queued.trackingNo },
  });

  const pending = await prisma.unknownTrackingEvent.findMany({
    where: { forwarderId: queued.forwarderId, trackingNo: queued.trackingNo, resolvedAt: null },
  });

  const ingested = await ingestTrackingEvents({
    forwarderId: queued.forwarderId,
    events: pending.map((row) => ({
      trackingNo: row.trackingNo,
      rawNode: row.rawNode,
      occurredAt: row.occurredAt,
      location: row.location,
      externalEventId: row.externalEventId,
      internalRemark: "未知单号绑定后补入",
    })),
    source: "FORWARDER_API",
    mode: "UNKNOWN_BIND",
  });

  await prisma.unknownTrackingEvent.updateMany({
    where: { forwarderId: queued.forwarderId, trackingNo: queued.trackingNo, resolvedAt: null },
    data: { resolvedAt: new Date(), resolvedMatchId: match.id },
  });

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "TRACKING_UNKNOWN_BOUND",
    targetType: "MatchTrackingRef",
    targetId: match.id,
    detail: {
      forwarderId: queued.forwarderId,
      trackingNo: queued.trackingNo,
      acceptedCount: ingested.acceptedCount,
      duplicatedCount: ingested.duplicatedCount,
    },
  });

  return ok({
    matchId: match.id,
    matchCode: match.code,
    trackingNo: queued.trackingNo,
    acceptedCount: ingested.acceptedCount,
    duplicatedCount: ingested.duplicatedCount,
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
