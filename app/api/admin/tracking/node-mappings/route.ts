import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, searchParam, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { STANDARD_NODES, UNMAPPED_NODE } from "@/lib/tracking/normalize";

export const GET = handle(async (req) => {
  await requireRole(["ADMIN"]);
  const forwarderId = searchParam(req, "forwarderId");
  if (!forwarderId) throw new ApiError(400, "FORWARDER_REQUIRED", "请选择货代");

  const [forwarder, mappings, pendingRows] = await Promise.all([
    prisma.forwarder.findUnique({ where: { id: forwarderId }, select: { id: true, name: true } }),
    prisma.nodeMapping.findMany({ where: { forwarderId }, orderBy: { rawNode: "asc" } }),
    prisma.trackingEvent.findMany({
      where: { node: UNMAPPED_NODE, rawNode: { not: null }, match: { forwarderId } },
      select: { rawNode: true },
      distinct: ["rawNode"],
    }),
  ]);
  if (!forwarder) throw new ApiError(404, "FORWARDER_NOT_FOUND", "货代不存在");

  const mappedRawNodes = new Set(mappings.map((mapping) => mapping.rawNode));
  const pendingRawNodes = pendingRows
    .map((row) => row.rawNode as string)
    .filter((rawNode) => !mappedRawNodes.has(rawNode));

  return ok({
    forwarder: { id: forwarder.id, name: forwarder.name },
    nodes: STANDARD_NODES,
    mappings: mappings.map((mapping) => ({
      id: mapping.id,
      rawNode: mapping.rawNode,
      stdNode: mapping.stdNode,
      remark: mapping.remark,
    })),
    pendingRawNodes,
  });
});

const mappingSchema = z.object({
  forwarderId: z.string().trim().min(1),
  rawNode: z.string().trim().min(1).max(120),
  stdNode: z.enum(STANDARD_NODES),
  remark: z.string().trim().max(200).optional(),
});

export const POST = handle(async (req) => {
  const admin = await requireRole(["ADMIN"]);
  const body = mappingSchema.parse(await parseJson(req));

  const forwarder = await prisma.forwarder.findUnique({ where: { id: body.forwarderId }, select: { id: true } });
  if (!forwarder) throw new ApiError(404, "FORWARDER_NOT_FOUND", "货代不存在");

  const mapping = await prisma.nodeMapping.upsert({
    where: { forwarderId_rawNode: { forwarderId: body.forwarderId, rawNode: body.rawNode } },
    update: { stdNode: body.stdNode, remark: body.remark ?? null },
    create: {
      forwarderId: body.forwarderId,
      rawNode: body.rawNode,
      stdNode: body.stdNode,
      remark: body.remark ?? null,
    },
  });

  // 映射写入后回填该货代历史未映射事件
  const backfilled = await prisma.trackingEvent.updateMany({
    where: { node: UNMAPPED_NODE, rawNode: body.rawNode, match: { forwarderId: body.forwarderId } },
    data: { node: body.stdNode },
  });

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "TRACKING_NODE_MAPPING_SAVED",
    targetType: "NodeMapping",
    targetId: mapping.id,
    detail: {
      forwarderId: body.forwarderId,
      rawNode: body.rawNode,
      stdNode: body.stdNode,
      backfilled: backfilled.count,
    },
  });

  return ok({
    mapping: { id: mapping.id, rawNode: mapping.rawNode, stdNode: mapping.stdNode, remark: mapping.remark },
    backfilled: backfilled.count,
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
