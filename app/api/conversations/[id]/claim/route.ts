import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { claimConversation } from "@/lib/chat/assign";

export const POST = handle(async (_req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["CS"]);
  const agent = await prisma.csAgent.findUnique({ where: { userId: user.id } });
  if (!agent) throw new ApiError(403, "AGENT_NOT_FOUND", "当前账号未开通客服工作台");

  const conversation = await prisma.conversation.findUnique({ where: { id: params.id } });
  if (!conversation) throw new ApiError(404, "CONVERSATION_NOT_FOUND", "会话不存在");
  if (conversation.assignedCsId === agent.id) {
    return ok({ conversationId: params.id, claimed: true, idempotent: true });
  }

  const claimed = await claimConversation(params.id, agent.id);
  if (!claimed) {
    throw new ApiError(409, "CLAIM_CONFLICT", "会话已被其他客服接入或你已满载");
  }

  const history = Array.isArray(agent.lastServedSellerIds)
    ? (agent.lastServedSellerIds as string[])
    : [];
  await prisma.csAgent.update({
    where: { id: agent.id },
    data: {
      lastServedSellerIds: [conversation.userId, ...history.filter((id) => id !== conversation.userId)].slice(0, 20),
    },
  });

  return ok({ conversationId: params.id, claimed: true });
});

export const runtime = "nodejs";
