import { prisma } from "@/lib/db";
import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { enforceQueueTimeouts } from "@/lib/chat/assign";

export const GET = handle(async () => {
  await requireRole(["CS", "ADMIN"]);
  await enforceQueueTimeouts();

  const [queue, agents, onlineCount] = await Promise.all([
    prisma.conversation.findMany({
      where: { status: "OPEN", assignedCsId: null },
      orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
      include: { user: { select: { company: true, email: true } } },
      take: 100,
    }),
    prisma.csAgent.findMany({
      include: { user: { select: { email: true, company: true } } },
      orderBy: { servingCount: "asc" },
    }),
    prisma.csAgent.count({ where: { status: "ONLINE" } }),
  ]);

  const now = Date.now();
  return ok({
    onlineAgents: onlineCount,
    queue: queue.map((conversation) => {
      const waitSeconds = Math.max(0, Math.floor((now - conversation.createdAt.getTime()) / 1000));
      return {
        id: conversation.id,
        subject: conversation.subject,
        skillTag: conversation.skillTag,
        priority: conversation.priority,
        waitSeconds,
        level: waitSeconds >= 180 ? "FORCED" : waitSeconds >= 90 ? "ALERT" : "NORMAL",
        seller: {
          company: conversation.user.company,
          email: conversation.user.email,
        },
        createdAt: conversation.createdAt.toISOString(),
      };
    }),
    agents: agents.map((agent) => ({
      id: agent.id,
      email: agent.user.email,
      status: agent.status,
      skillTags: agent.skillTags,
      servingCount: agent.servingCount,
      maxConcurrent: agent.maxConcurrent,
      todayAssigned: agent.todayAssigned,
      maxTodayAssigned: agent.maxTodayAssigned,
      shift: agent.shiftStart && agent.shiftEnd ? `${agent.shiftStart}-${agent.shiftEnd}` : "不限",
    })),
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
