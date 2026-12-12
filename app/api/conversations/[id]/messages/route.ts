import path from "node:path";
import { access } from "node:fs/promises";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, searchParam, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import {
  appendMessage,
  assertConversationAccess,
  CHAT_ATTACHMENT_URL_PATTERN,
  CHAT_UPLOAD_DIR,
  CHAT_UPLOAD_URL_PREFIX,
} from "@/lib/chat/service";
import type { ChatAttachment } from "@/lib/chat/service";

const attachmentSchema = z.object({
  url: z
    .string()
    .min(1)
    // 只接受本服务上传接口生成的路径，且显式排除路径穿越
    .refine((value) => CHAT_ATTACHMENT_URL_PATTERN.test(value) && !value.includes(".."), "非法附件地址"),
  name: z.string().min(1).max(255),
  size: z.number().int().min(0).max(50 * 1024 * 1024),
  mime: z.string().max(100),
});

/** 附件必须真实存在于上传目录，避免消息里挂着打不开的“幽灵附件” */
async function assertAttachmentsExist(attachments?: z.infer<typeof attachmentSchema>[]) {
  if (!attachments || attachments.length === 0) return;
  for (const att of attachments) {
    const fileName = att.url.slice(CHAT_UPLOAD_URL_PREFIX.length);
    try {
      await access(path.join(CHAT_UPLOAD_DIR, fileName));
    } catch {
      throw new ApiError(400, "ATTACHMENT_NOT_FOUND", "附件不存在或已失效，请重新上传");
    }
  }
}

const schema = z.object({
  content: z.string().max(2000).default(""),
  clientMsgId: z.string().trim().max(64).optional(),
  attachments: z.array(attachmentSchema).max(10).optional(),
});

export const GET = handle(async (req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["SELLER", "CS", "ADMIN"]);
  await assertConversationAccess(user, params.id);

  const before = searchParam(req, "before");
  const limit = Math.min(Math.max(Math.trunc(Number(searchParam(req, "limit") ?? 30)) || 30, 1), 100);

  const messages = await prisma.message.findMany({
    where: {
      conversationId: params.id,
      ...(before ? { createdAt: { lt: new Date(before) } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  return ok(
    messages
      .reverse()
      .map((message) => ({
        id: message.id,
        senderId: message.senderId,
        senderRole: message.senderRole,
        content: message.content,
        attachments: (message.attachments as ChatAttachment[] | null) ?? null,
        clientMsgId: message.clientMsgId,
        readAt: message.readAt?.toISOString() ?? null,
        createdAt: message.createdAt.toISOString(),
        isMine: message.senderId === user.id,
      })),
  );
});

export const POST = handle(async (req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["SELLER", "CS", "ADMIN"]);
  const body = schema.parse(await parseJson(req));

  await assertConversationAccess(user, params.id, { write: user.role !== "ADMIN" ? true : false });
  await assertAttachmentsExist(body.attachments);

  const conversation = await prisma.conversation.findUnique({ where: { id: params.id } });
  if (!conversation) throw new ApiError(404, "CONVERSATION_NOT_FOUND", "会话不存在");
  if (conversation.status === "CLOSED") {
    throw new ApiError(409, "CONVERSATION_CLOSED", "会话已结束，请重新发起咨询");
  }

  const senderRole = user.role === "SELLER" ? "SELLER" : "CS";
  const result = await appendMessage({
    conversationId: params.id,
    senderId: user.id,
    senderRole,
    content: body.content,
    clientMsgId: body.clientMsgId,
    attachments: body.attachments,
  });

  return ok(
    {
      id: result.message.id,
      content: result.message.content,
      attachments: (result.message.attachments as ChatAttachment[] | null) ?? null,
      senderRole: result.message.senderRole,
      senderId: result.message.senderId,
      createdAt: result.message.createdAt.toISOString(),
      clientMsgId: result.message.clientMsgId,
      idempotent: result.idempotent,
    },
    { status: result.idempotent ? 200 : 201 },
  );
});

export const runtime = "nodejs";
