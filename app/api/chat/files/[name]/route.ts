import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { prisma } from "@/lib/db";
import { handle, ApiError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  assertConversationAccess,
  CHAT_UPLOAD_DIR,
  CHAT_UPLOAD_URL_PREFIX,
} from "@/lib/chat/service";

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".jfif": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".zip": "application/zip",
  ".rar": "application/vnd.rar",
};

/** 浏览器可直接渲染的图片走 inline，其余强制下载 */
const INLINE_EXT = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".jfif",
  ".gif",
  ".webp",
  ".bmp",
  ".avif",
  ".heic",
  ".heif",
  ".tif",
  ".tiff",
]);

/** 聊天附件下载：登录 + 会话归属校验，避免同组织任意成员凭 URL 读取他人附件 */
export const GET = handle(async (_req, { params }: { params: { name: string } }) => {
  const user = await requireUser();

  const name = params.name;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.includes("..")) {
    throw new ApiError(400, "INVALID_FILE_NAME", "非法文件名");
  }

  // 由附件地址反查引用它的消息，据此判定附件所属会话
  const url = `${CHAT_UPLOAD_URL_PREFIX}${name}`;
  const owners = await prisma.$queryRaw<{ conversationId: string }[]>`
    SELECT "conversationId" FROM "Message"
    WHERE "attachments" @> ${JSON.stringify([{ url }])}::jsonb
    LIMIT 1
  `;
  if (owners.length === 0) {
    throw new ApiError(404, "FILE_NOT_FOUND", "附件不存在或已失效");
  }
  await assertConversationAccess(user, owners[0].conversationId);

  const fullPath = path.join(CHAT_UPLOAD_DIR, name);
  try {
    await stat(fullPath);
  } catch {
    throw new ApiError(404, "FILE_NOT_FOUND", "附件不存在或已失效");
  }

  const buffer = await readFile(fullPath);
  const ext = path.extname(name).toLowerCase();

  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream",
      "Content-Length": String(buffer.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=86400",
      "Content-Disposition": `${INLINE_EXT.has(ext) ? "inline" : "attachment"}; filename="${name}"`,
    },
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
