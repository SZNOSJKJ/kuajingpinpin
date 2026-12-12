import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";

const patchSchema = z.object({
  status: z.enum(["ONLINE", "AWAY", "OFFLINE"]).optional(),
  skillTags: z.array(z.enum(["GENERAL", "FEES", "LOGISTICS", "INSURANCE"])).max(4).optional(),
  maxConcurrent: z.coerce.number().int().min(1).max(50).optional(),
});

export const GET = handle(async () => {
  await requireRole(["ADMIN"]);
  const agents = await prisma.csAgent.findMany({
    include: { user: { select: { email: true, company: true } } },
    orderBy: { servingCount: "desc" },
  });

  return ok(
    agents.map((agent) => ({
      id: agent.id,
      email: agent.user.email,
      status: agent.status,
      skillTags: agent.skillTags,
      servingCount: agent.servingCount,
      maxConcurrent: agent.maxConcurrent,
      todayAssigned: agent.todayAssigned,
      maxTodayAssigned: agent.maxTodayAssigned,
      shift: agent.shiftStart && agent.shiftEnd ? `${agent.shiftStart}-${agent.shiftEnd}` : "不限",
      lastAssignedAt: agent.lastAssignedAt?.toISOString() ?? null,
    })),
  );
});

export const PATCH = handle(async (req) => {
  const user = await requireRole(["CS", "ADMIN"]);
  const body = patchSchema.parse(await parseJson(req));

  let agent = await prisma.csAgent.findUnique({ where: { userId: user.id } });
  if (!agent) {
    if (user.role !== "ADMIN") throw new ApiError(403, "AGENT_NOT_FOUND", "当前账号未开通客服工作台");
    const targetId = new URL(req.url).searchParams.get("agentId");
    if (!targetId) throw new ApiError(422, "AGENT_ID_REQUIRED", "请指定客服 ID");
    agent = await prisma.csAgent.findUnique({ where: { id: targetId } });
    if (!agent) throw new ApiError(404, "AGENT_NOT_FOUND", "客服不存在");
  }

  const updated = await prisma.csAgent.update({
    where: { id: agent.id },
    data: body,
  });

  return ok({
    id: updated.id,
    status: updated.status,
    skillTags: updated.skillTags,
    maxConcurrent: updated.maxConcurrent,
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
