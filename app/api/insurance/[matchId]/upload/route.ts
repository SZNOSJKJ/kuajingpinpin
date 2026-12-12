import path from "node:path";
import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { uploadPolicyManually } from "@/lib/insurance";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = new Set([".pdf"]);

export const POST = handle(async (req, { params }: { params: { matchId: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const insurance = await prisma.insurance.findUnique({ where: { matchId: params.matchId } });
  if (!insurance) throw new ApiError(404, "INSURANCE_NOT_FOUND", "该拼单暂无保单");

  const hours = (Date.now() - insurance.createdAt.getTime()) / 3_600_000;
  if (!insurance.fileUrl && hours < 24) {
    throw new ApiError(409, "AUTO_FETCH_IN_PROGRESS", "自动取件未满 24 小时，暂不开放手工上传");
  }

  const form = await req.formData().catch(() => {
    throw new ApiError(400, "INVALID_FORM", "请使用 multipart/form-data 上传保单");
  });
  const file = form.get("file");
  if (!(file instanceof File)) throw new ApiError(400, "FILE_REQUIRED", "请选择 PDF 保单文件");
  if (file.size > MAX_BYTES) throw new ApiError(413, "FILE_TOO_LARGE", "保单文件不能超过 10MB");
  if (!ALLOWED_EXT.has(path.extname(file.name).toLowerCase())) {
    throw new ApiError(415, "UNSUPPORTED_FILE_TYPE", "保单原件仅支持 PDF");
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  await uploadPolicyManually({
    matchId: params.matchId,
    fileName: file.name,
    bytes,
    operatorId: admin.id,
  });

  return ok({ matchId: params.matchId, fileSource: "MANUAL" });
});

export const runtime = "nodejs";
