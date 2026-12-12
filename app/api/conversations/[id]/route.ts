import { prisma } from "@/lib/db";
import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { assertConversationAccess, serializeConversation } from "@/lib/chat/service";

export const GET = handle(async (_req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["SELLER", "CS", "ADMIN"]);
  await assertConversationAccess(user, params.id);

  const conversation = await prisma.conversation.findUnique({
    where: { id: params.id },
    include: {
      user: { select: { id: true, email: true, company: true } },
    },
  });
  if (!conversation) return ok(null, { status: 404 });

  const unread = await prisma.message.count({
    where: {
      conversationId: params.id,
      senderRole: user.role === "SELLER" ? { not: "SELLER" } : { not: "CS" },
      readAt: null,
    },
  });

  return ok({
    conversation: serializeConversation({ ...conversation, messages: [] }, user.role),
    unread,
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
