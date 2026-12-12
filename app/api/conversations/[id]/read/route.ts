import { prisma } from "@/lib/db";
import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { assertConversationAccess } from "@/lib/chat/service";

export const POST = handle(async (_req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["SELLER", "CS", "ADMIN"]);
  await assertConversationAccess(user, params.id);

  const marked = await prisma.message.updateMany({
    where: {
      conversationId: params.id,
      senderRole: user.role === "SELLER" ? { not: "SELLER" } : { not: "CS" },
      readAt: null,
    },
    data: { readAt: new Date() },
  });

  return ok({ conversationId: params.id, read: marked.count });
});

export const runtime = "nodejs";
