import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { autoAssignConversation } from "@/lib/chat/assign";
import { conversationInclude, serializeConversation } from "@/lib/chat/service";

const createSchema = z.object({
  subject: z.string().trim().min(2).max(80),
  matchId: z.string().min(1).optional().nullable(),
  skillTag: z.enum(["GENERAL", "FEES", "LOGISTICS", "INSURANCE"]).default("GENERAL"),
});

export const GET = handle(async (req) => {
  const user = await requireRole(["SELLER", "CS", "ADMIN"]);
  const url = new URL(req.url);
  const status = url.searchParams.get("status") as "OPEN" | "SERVING" | "CLOSED" | null;

  const conversations = await prisma.conversation.findMany({
    where: {
      ...(user.role === "SELLER" ? { userId: user.id } : {}),
      ...(status ? { status } : {}),
    },
    orderBy: [{ lastMessageAt: "desc" }],
    take: 100,
    include: conversationInclude,
  });

  if (user.role === "CS") {
    const agent = await prisma.csAgent.findUnique({ where: { userId: user.id } });
    return ok(
      conversations
        .filter(
          (conversation) =>
            conversation.status === "OPEN" || (agent && conversation.assignedCsId === agent.id),
        )
        .map((conversation) => serializeConversation(conversation, user.role)),
    );
  }

  return ok(conversations.map((conversation) => serializeConversation(conversation, user.role)));
});

export const POST = handle(async (req) => {
  const user = await requireRole(["SELLER"]);
  const body = createSchema.parse(await parseJson(req));

  if (body.matchId) {
    const party = await prisma.matchParty.findFirst({
      where: { matchId: body.matchId, userId: user.id },
      select: { id: true },
    });
    if (!party) {
      const match = await prisma.match.findUnique({ where: { id: body.matchId } });
      if (!match) throw new ApiError(404, "MATCH_NOT_FOUND", "关联的拼单不存在");
    }
  }

  const conversation = await prisma.conversation.create({
    data: {
      userId: user.id,
      matchId: body.matchId ?? null,
      subject: body.subject,
      skillTag: body.skillTag,
      priority: body.matchId ? 2 : 3,
      status: "OPEN",
    },
    include: conversationInclude,
  });

  const assignedCsId = await autoAssignConversation(conversation.id);
  const latest = await prisma.conversation.findUnique({
    where: { id: conversation.id },
    include: conversationInclude,
  });

  return ok(
    {
      conversation: serializeConversation(latest ?? conversation, user.role),
      assigned: Boolean(assignedCsId),
      message: assignedCsId ? "已为您接入客服" : "已进入排队，客服将尽快接入",
    },
    { status: 201 },
  );
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
