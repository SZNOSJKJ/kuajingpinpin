import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { publishChatEvent } from "@/lib/bus";

const schema = z.object({ csAgentId: z.string().nullable() });

export const POST = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = schema.parse(await parseJson(req));

  const conversation = await prisma.conversation.findUnique({ where: { id: params.id } });
  if (!conversation) throw new ApiError(404, "CONVERSATION_NOT_FOUND", "会话不存在");
  if (conversation.status === "CLOSED") throw new ApiError(409, "CONVERSATION_CLOSED", "会话已结束");

  const targetAgent = body.csAgentId
    ? await prisma.csAgent.findUnique({ where: { id: body.csAgentId } })
    : null;
  if (body.csAgentId && !targetAgent) throw new ApiError(404, "AGENT_NOT_FOUND", "客服不存在");
  if (body.csAgentId && targetAgent?.status !== "ONLINE") {
    throw new ApiError(409, "AGENT_NOT_ONLINE", "目标客服不在线");
  }

  const result = await prisma.$transaction(async (tx) => {
    if (conversation.assignedCsId && conversation.assignedCsId !== body.csAgentId) {
      await tx.csAgent.updateMany({
        where: { id: conversation.assignedCsId, servingCount: { gt: 0 } },
        data: { servingCount: { decrement: 1 } },
      });
    }

    if (targetAgent) {
      const updated = await tx.conversation.updateMany({
        where: { id: params.id, status: { in: ["OPEN", "SERVING"] } },
        data: {
          assignedCsId: targetAgent.id,
          assignedAt: new Date(),
          status: "SERVING",
        },
      });
      if (updated.count === 0) throw new ApiError(409, "CONVERSATION_CLOSED", "会话状态已变更");

      await tx.csAgent.update({
        where: { id: targetAgent.id },
        data: { servingCount: { increment: 1 }, todayAssigned: { increment: 1 }, lastAssignedAt: new Date() },
      });
      return { status: "SERVING", assignedCsId: targetAgent.id };
    }

    await tx.conversation.update({
      where: { id: params.id },
      data: { assignedCsId: null, assignedAt: null, status: "OPEN" },
    });
    return { status: "OPEN", assignedCsId: null };
  });

  publishChatEvent(params.id, {
    type: "status",
    conversationId: params.id,
    status: result.status,
    assignedCsId: result.assignedCsId,
  });

  return ok({ conversationId: params.id, ...result });
});

export const runtime = "nodejs";
