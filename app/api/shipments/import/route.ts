import path from "node:path";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { importShipmentsForSeller } from "@/lib/services/shipments-import";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = new Set([".xlsx", ".xls", ".csv"]);

export const POST = handle(async (req) => {
  const user = await requireRole(["SELLER"]);

  const form = await req.formData().catch(() => {
    throw new ApiError(400, "INVALID_FORM", "请使用 multipart/form-data 上传货件文件");
  });

  const file = form.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "FILE_REQUIRED", "请选择货件导入文件");
  if (file.size > MAX_BYTES) throw new ApiError(413, "FILE_TOO_LARGE", "文件不能超过 10MB");

  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    throw new ApiError(415, "UNSUPPORTED_FILE_TYPE", "仅支持 XLSX / XLS / CSV 货件导入文件");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const termsAccepted = String(form.get("termsAccepted") ?? "") === "true";
  const result = await importShipmentsForSeller({ userId: user.id, buffer, termsAccepted });

  return ok(result);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
