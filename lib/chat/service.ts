import path from "node:path";
import { prisma } from "../db";
import { ApiError } from "../api";
import type { SessionUser } from "../auth";
import { publishChatEvent } from "../bus";

/**
 * 聊天附件的访问前缀与磁盘目录。
 * 注意：不能放在 public/ 下 —— Next.js 只服务构建时已存在的 public 文件，
 * 运行时上传的文件在生产模式会 404，因此改为私有目录 + 鉴权下载路由。
 */
export const CHAT_UPLOAD_URL_PREFIX = "/api/chat/files/";
export const CHAT_UPLOAD_DIR = path.join(process.cwd(), "var", "chat-uploads");

/** 合法的附件地址：必须是本服务上传接口生成的路径，且不允许路径穿越 */
export const CHAT_ATTACHMENT_URL_PATTERN = /^\/api\/chat\/files\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** 聊天消息附件：上传后返回的元数据，随消息持久化并经 SSE 广播 */
export interface ChatAttachment {
  url: string;
  name: string;
  size: number;
  mime: string;
}

function normalizeAttachments(value: unknown): ChatAttachment[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const list: ChatAttachment[] = [];
  for (const item of value) {
    if (
      item &&
      typeof item === "object" &&
      typeof (item as ChatAttachment).url === "string" &&
      typeof (item as ChatAttachment).name === "string" &&
      typeof (item as ChatAttachment).size === "number" &&
      typeof (item as ChatAttachment).mime === "string"
    ) {
      list.push(item as ChatAttachment);
    }
  }
  return list.length > 0 ? list : null;
}

export const conversationInclude = {
  user: { select: { id: true, email: true, company: true } },
  messages: { orderBy: { createdAt: "desc" as const }, take: 1 },
} as const;

export function serializeConversation(
  conversation: {
    id: string;
    userId: string;
    matchId: string | null;
    subject: string;
    status: string;
    skillTag: string;
    priority: number;
    assignedCsId: string | null;
    assignedAt: Date | null;
    csOffline: boolean;
    lastMessageAt: Date;
    createdAt: Date;
    messages: { content: string; senderRole: string; createdAt: Date }[];
    user?: { company: string | null; email: string } | null;
  },
  viewerRole: string,
) {
  const last = conversation.messages[0];
  return {
    id: conversation.id,
    subject: conversation.subject,
    matchId: conversation.matchId,
    status: conversation.status,
    skillTag: conversation.skillTag,
    priority: conversation.priority,
    assignedCsId: conversation.assignedCsId,
    assignedAt: conversation.assignedAt?.toISOString() ?? null,
    csOffline: conversation.csOffline,
    lastMessageAt: conversation.lastMessageAt.toISOString(),
    createdAt: conversation.createdAt.toISOString(),
    lastMessage: last
      ? {
          content: last.content.length > 60 ? `${last.content.slice(0, 60)}…` : last.content,
          senderRole: last.senderRole,
          createdAt: last.createdAt.toISOString(),
        }
      : null,
    seller: viewerRole === "SELLER" ? undefined : conversation.user
      ? { company: conversation.user.company, email: conversation.user.email }
      : null,
    waitSeconds: Math.max(0, Math.floor((Date.now() - conversation.createdAt.getTime()) / 1000)),
  };
}

export async function assertConversationAccess(
  user: SessionUser,
  conversationId: string,
  opts?: { write?: boolean },
) {
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId } });
  if (!conversation) throw new ApiError(404, "CONVERSATION_NOT_FOUND", "会话不存在");

  if (user.role === "ADMIN") return conversation;
  if (user.role === "SELLER") {
    if (conversation.userId !== user.id) throw new ApiError(403, "FORBIDDEN", "无权访问该会话");
    return conversation;
  }

  const agent = await prisma.csAgent.findUnique({ where: { userId: user.id } });
  const isAssigned = Boolean(agent) && conversation.assignedCsId === agent?.id;
  if (opts?.write) {
    if (!isAssigned) throw new ApiError(409, "NOT_ASSIGNED", "请先接入会话后再回复");
    return conversation;
  }
  if (!isAssigned && conversation.status !== "OPEN") {
    throw new ApiError(403, "FORBIDDEN", "无权访问该会话");
  }
  return conversation;
}

export async function appendMessage(params: {
  conversationId: string;
  senderId: string;
  senderRole: "SELLER" | "CS";
  content: string;
  clientMsgId?: string | null;
  attachments?: ChatAttachment[] | null;
}) {
  const content = (params.content ?? "").trim();
  const attachments = normalizeAttachments(params.attachments);
  if (!content && !attachments) throw new ApiError(422, "EMPTY_MESSAGE", "消息内容不能为空");
  if (content.length > 2000) throw new ApiError(422, "MESSAGE_TOO_LONG", "消息不能超过 2000 字");

  if (params.clientMsgId) {
    const existing = await prisma.message.findUnique({
      where: {
        conversationId_clientMsgId: {
          conversationId: params.conversationId,
          clientMsgId: params.clientMsgId,
        },
      },
    });
    if (existing) return { message: existing, idempotent: true };
  }

  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: {
        conversationId: params.conversationId,
        senderId: params.senderId,
        senderRole: params.senderRole,
        content,
        clientMsgId: params.clientMsgId ?? null,
        attachments: attachments ? (attachments as object) : undefined,
      },
    });
    await tx.conversation.update({
      where: { id: params.conversationId },
      data: { lastMessageAt: new Date() },
    });
    return created;
  });

  publishChatEvent(params.conversationId, {
    type: "message",
    conversationId: params.conversationId,
    message: {
      id: message.id,
      senderId: message.senderId,
      senderRole: message.senderRole,
      content: message.content,
      attachments,
      clientMsgId: message.clientMsgId,
      createdAt: message.createdAt.toISOString(),
    },
  });

  return { message, idempotent: false };
}
