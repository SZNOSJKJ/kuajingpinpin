import { prisma } from "@/lib/db";
import { handle, ok, searchParam } from "@/lib/api";
import { requireRole } from "@/lib/auth";

/** 未知单号队列：未命中 MatchTrackingRef 的事件暂存于此，等待绑定拼单 */
export const GET = handle(async (req) => {
  await requireRole(["ADMIN"]);
  const forwarderId = searchParam(req, "forwarderId");

  const [rows, forwarders, matches] = await Promise.all([
    prisma.unknownTrackingEvent.findMany({
      where: { resolvedAt: null, ...(forwarderId ? { forwarderId } : {}) },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.forwarder.findMany({ select: { id: true, name: true }, orderBy: { createdAt: "asc" } }),
    prisma.match.findMany({
      where: forwarderId ? { forwarderId } : {},
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, code: true, forwarderId: true, status: true },
    }),
  ]);

  const nameByForwarder = new Map(forwarders.map((forwarder) => [forwarder.id, forwarder.name]));

  return ok({
    unknown: rows.map((row) => ({
      id: row.id,
      forwarderId: row.forwarderId,
      forwarderName: nameByForwarder.get(row.forwarderId) ?? row.forwarderId,
      trackingNo: row.trackingNo,
      rawNode: row.rawNode,
      occurredAt: row.occurredAt.toISOString(),
      location: row.location,
      createdAt: row.createdAt.toISOString(),
    })),
    forwarders,
    matches: matches.map((match) => ({
      id: match.id,
      code: match.code,
      forwarderId: match.forwarderId,
      forwarderName: nameByForwarder.get(match.forwarderId) ?? match.forwarderId,
      status: match.status,
    })),
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
