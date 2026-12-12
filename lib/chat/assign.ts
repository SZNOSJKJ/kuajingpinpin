import { prisma } from "../db";
import { ApiError } from "../api";
import { publishChatEvent } from "../bus";
import { writeAudit } from "../audit";

export interface AgentLike {
  id: string;
  userId: string;
  status: "ONLINE" | "AWAY" | "OFFLINE";
  skillTags: string[];
  maxConcurrent: number;
  servingCount: number;
  maxTodayAssigned: number;
  todayAssigned: number;
  lastAssignedAt: Date | null;
  lastServedSellerIds: string[] | null;
  shiftStart: string | null;
  shiftEnd: string | null;
}

export interface ConversationLike {
  id: string;
  userId: string;
  skillTag: string;
  priority: number;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((v) => Number(v));
  return h * 60 + (m || 0);
}

export function isWithinShift(agent: Pick<AgentLike, "shiftStart" | "shiftEnd">, now = new Date()): boolean {
  if (!agent.shiftStart || !agent.shiftEnd) return true;
  const minutes = now.getHours() * 60 + now.getMinutes();
  const start = toMinutes(agent.shiftStart);
  const end = toMinutes(agent.shiftEnd);
  if (start <= end) return minutes >= start && minutes <= end;
  return minutes >= start || minutes <= end;
}

export function hasSkill(agent: Pick<AgentLike, "skillTags">, skillTag: string): boolean {
  if (skillTag === "GENERAL") return true;
  return agent.skillTags.includes("GENERAL") || agent.skillTags.includes(skillTag);
}

export function isAgentEligible(
  agent: AgentLike,
  conversation: Pick<ConversationLike, "skillTag">,
  now = new Date(),
): boolean {
  return (
    agent.status === "ONLINE" &&
    agent.servingCount < agent.maxConcurrent &&
    hasSkill(agent, conversation.skillTag) &&
    isWithinShift(agent, now)
  );
}

export function scoreAgent(
  agent: AgentLike,
  conversation: Pick<ConversationLike, "userId">,
  now = new Date(),
): number {
  const load = 1 - agent.servingCount / Math.max(agent.maxConcurrent, 1);
  const familiar = (agent.lastServedSellerIds ?? []).includes(conversation.userId) ? 1 : 0;
  const fairness = 1 - agent.todayAssigned / Math.max(agent.maxTodayAssigned, 1);
  return 0.5 * load + 0.3 * familiar + 0.2 * fairness;
}

export function pickBestAgent(
  agents: AgentLike[],
  conversation: Pick<ConversationLike, "skillTag" | "userId">,
  now = new Date(),
): AgentLike | null {
  const candidates = agents.filter((a) => isAgentEligible(a, conversation, now));
  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => {
    const diff = scoreAgent(b, conversation, now) - scoreAgent(a, conversation, now);
    if (Math.abs(diff) > 1e-9) return diff;
    const aTime = a.lastAssignedAt ? a.lastAssignedAt.getTime() : 0;
    const bTime = b.lastAssignedAt ? b.lastAssignedAt.getTime() : 0;
    return aTime - bTime;
  })[0];
}

/** 条件更新原子占用：影响行数为 0 即视为抢占失败，禁止先查后写 */
export async function claimConversation(conversationId: string, csAgentId: string): Promise<boolean> {
  const agent = await prisma.csAgent.findUnique({ where: { id: csAgentId } });
  if (!agent) throw new ApiError(404, "AGENT_NOT_FOUND", "坐席不存在");
  if (agent.status !== "ONLINE") throw new ApiError(409, "AGENT_NOT_ONLINE", "坐席不在线");

  const claimed = await prisma.$transaction(async (tx) => {
    const fresh = await tx.csAgent.findUnique({ where: { id: csAgentId } });
    if (!fresh || fresh.status !== "ONLINE" || fresh.servingCount >= fresh.maxConcurrent) {
      return false;
    }
    const updated = await tx.conversation.updateMany({
      where: { id: conversationId, assignedCsId: null, status: "OPEN" },
      data: { assignedCsId: csAgentId, status: "SERVING", assignedAt: new Date() },
    });
    if (updated.count === 0) return false;

    await tx.csAgent.update({
      where: { id: csAgentId },
      data: {
        servingCount: { increment: 1 },
        todayAssigned: { increment: 1 },
        lastAssignedAt: new Date(),
      },
    });
    return true;
  });

  if (claimed) {
    const conv = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { assignedCsId: true, status: true },
    });
    publishChatEvent(conversationId, {
      type: "status",
      conversationId,
      status: conv?.status ?? "SERVING",
      assignedCsId: conv?.assignedCsId ?? csAgentId,
    });
  }
  return claimed;
}

/** 自动分配：过滤 → 打分 → 原子占用；失败则换下一个候选 */
export async function autoAssignConversation(conversationId: string): Promise<string | null> {
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId } });
  if (!conversation || conversation.status !== "OPEN" || conversation.assignedCsId) return null;

  const agents: AgentLike[] = (await prisma.csAgent.findMany()).map((agent) => ({
    ...agent,
    status: agent.status as AgentLike["status"],
    lastServedSellerIds: Array.isArray(agent.lastServedSellerIds)
      ? (agent.lastServedSellerIds as string[])
      : null,
  }));
  const now = new Date();
  const ranked = agents
    .filter((a) => isAgentEligible(a, conversation, now))
    .sort((a, b) => {
      const diff = scoreAgent(b, conversation, now) - scoreAgent(a, conversation, now);
      if (Math.abs(diff) > 1e-9) return diff;
      const aTime = a.lastAssignedAt ? a.lastAssignedAt.getTime() : 0;
      const bTime = b.lastAssignedAt ? b.lastAssignedAt.getTime() : 0;
      return aTime - bTime;
    });

  for (const agent of ranked) {
    const success = await claimConversation(conversationId, agent.id);
    if (success) return agent.id;
  }
  return null;
}

export async function closeConversation(conversationId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const conv = await tx.conversation.findUnique({ where: { id: conversationId } });
    if (!conv) throw new ApiError(404, "CONVERSATION_NOT_FOUND", "会话不存在");
    if (conv.status === "CLOSED") return;

    const updated = await tx.conversation.updateMany({
      where: { id: conversationId, status: { in: ["OPEN", "SERVING"] } },
      data: { status: "CLOSED", csOffline: false },
    });
    if (updated.count === 0) return;

    if (conv.assignedCsId) {
      await tx.csAgent.updateMany({
        where: { id: conv.assignedCsId, servingCount: { gt: 0 } },
        data: { servingCount: { decrement: 1 } },
      });
    }
  });
}

const ALERTED = new Set<string>();

/**
 * 排队超时巡检（在队列查询时惰性触发，不引入后台守护进程）：
 * 90 秒无人接入 → 广播提醒；180 秒仍未接入 → 强制派给负载最低的在线坐席。
 */
export async function enforceQueueTimeouts(now = new Date()): Promise<void> {
  const openConversations = await prisma.conversation.findMany({
    where: { status: "OPEN", assignedCsId: null },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
    take: 50,
  });

  for (const conv of openConversations) {
    const waitSeconds = Math.floor((now.getTime() - conv.createdAt.getTime()) / 1000);
    if (waitSeconds >= 180) {
      const agents = await prisma.csAgent.findMany({ where: { status: "ONLINE" } });
      const ranked = agents
        .filter((a) => a.servingCount < a.maxConcurrent)
        .sort((a, b) => a.servingCount - b.servingCount);
      for (const agent of ranked) {
        if (await claimConversation(conv.id, agent.id)) {
          await writeAudit({
            actorId: agent.userId,
            actorRole: "CS",
            action: "CS_FORCE_ASSIGNED",
            targetType: "Conversation",
            targetId: conv.id,
            detail: { waitSeconds },
          });
          break;
        }
      }
      continue;
    }
    if (waitSeconds >= 90 && !ALERTED.has(conv.id)) {
      ALERTED.add(conv.id);
      publishChatEvent(conv.id, {
        type: "queue_alert",
        conversationId: conv.id,
        waitSeconds,
        priority: conv.priority,
      });
    }
  }
}
