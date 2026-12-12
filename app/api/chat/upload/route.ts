import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { CHAT_UPLOAD_DIR, CHAT_UPLOAD_URL_PREFIX, type ChatAttachment } from "@/lib/chat/service";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = new Set([
  ".jpg",
  ".jpeg",
  ".jfif",
  ".png",
  ".gif",
  ".webp",
  ".bmp",
  ".avif",
  ".heic",
  ".heif",
  ".tif",
  ".tiff",
  ".pdf",
  ".txt",
  ".csv",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".zip",
  ".rar",
]);

/** 附件展示名上限，需小于消息接口对 name 的 255 字符校验，避免“能上传但发不出去” */
const NAME_MAX = 200;

function safeDisplayName(raw: string): string {
  // 去掉路径部分与控制字符，防止把 ../../etc/passwd 之类的名字存进消息
  const base = (raw.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  const name = base || "file";
  if (name.length <= NAME_MAX) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot, dot + 20) : "";
  return name.slice(0, Math.max(1, NAME_MAX - ext.length)) + ext;
}

/** 聊天附件存放在项目私有目录，通过 /api/chat/files/[name] 鉴权下载，避免 public 运行时 404 */
const UPLOAD_DIR = CHAT_UPLOAD_DIR;

export const POST = handle(async (req) => {
  await requireRole(["SELLER", "CS", "ADMIN"]);

  const form = await req.formData().catch(() => {
    throw new ApiError(400, "INVALID_FORM", "请使用 multipart/form-data 上传文件");
  });
  const file = form.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "FILE_REQUIRED", "请选择要上传的文件");
  if (file.size === 0) throw new ApiError(400, "EMPTY_FILE", "文件内容为空");
  if (file.size > MAX_BYTES) throw new ApiError(413, "FILE_TOO_LARGE", "单个文件不能超过 10MB");

  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    throw new ApiError(415, "UNSUPPORTED_FILE_TYPE", "不支持的文件类型");
  }

  const safeName = `${Date.now()}-${randomUUID().replace(/-/g, "")}${ext}`;
  await mkdir(UPLOAD_DIR, { recursive: true });
  await writeFile(path.join(UPLOAD_DIR, safeName), Buffer.from(await file.arrayBuffer()));

  const attachment: ChatAttachment = {
    url: `${CHAT_UPLOAD_URL_PREFIX}${safeName}`,
    name: safeDisplayName(file.name),
    size: file.size,
    mime: file.type || "application/octet-stream",
  };
  return ok(attachment);
});

export const runtime = "nodejs";
