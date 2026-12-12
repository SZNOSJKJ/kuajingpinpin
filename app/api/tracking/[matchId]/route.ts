import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { loadMatchForViewer } from "@/lib/services/match-view";
import { ingestManualEvent } from "@/lib/tracking/ingest";
import { NODE_LABELS, STANDARD_NODES, UNMAPPED_NODE } from "@/lib/tracking/normalize";
import { ARRIVAL_LOCK_HOURS } from "@/lib/services/arrival";

export const GET = handle(async (_req, { params }: { params: { matchId: string } }) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  const { match } = await loadMatchForViewer(params.matchId, user);

  const events = await prisma.trackingEvent.findMany({
    where: {
      matchId: match.id,
      ...(user.role === "ADMIN" ? {} : { node: { not: UNMAPPED_NODE } }),
    },
    orderBy: { occurredAt: "asc" },
  });

  return ok({
    matchId: match.id,
    matchStatus: match.status,
    arrivedAt: match.arrivedAt?.toISOString() ?? null,
    pickupDeadline: match.arrivedAt
      ? new Date(match.arrivedAt.getTime() + ARRIVAL_LOCK_HOURS * 3_600_000).toISOString()
      : null,
    lockedForPickup: match.lockedForPickup,
    nodes: STANDARD_NODES.map((node) => ({ node, label: NODE_LABELS[node] })),
    events: events.map((event) => ({
      id: event.id,
      node: event.node,
      label: NODE_LABELS[event.node] ?? event.node,
      occurredAt: event.occurredAt.toISOString(),
      location: event.location,
      source: event.source,
      outOfOrder: event.outOfOrder,
      rawNode: user.role === "ADMIN" ? event.rawNode : undefined,
      internalRemark: user.role === "ADMIN" ? event.internalRemark : undefined,
    })),
  });
});

const manualSchema = z.object({
  node: z.enum(STANDARD_NODES),
  occurredAt: z.coerce.date(),
  location: z.string().trim().max(80).optional(),
  remark: z.string().trim().max(200).optional(),
});

export const POST = handle(async (req, { params }: { params: { matchId: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = manualSchema.parse(await parseJson(req));

  const match = await prisma.match.findUnique({ where: { id: params.matchId } });
  if (!match) throw new ApiError(404, "MATCH_NOT_FOUND", "拼单不存在");

  const result = await ingestManualEvent({
    matchId: match.id,
    forwarderId: match.forwarderId,
    node: body.node,
    occurredAt: body.occurredAt,
    location: body.location,
    remark: body.remark,
    operatorId: admin.id,
  });

  return ok({ matchId: match.id, duplicated: result.duplicated }, { status: result.duplicated ? 200 : 201 });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
