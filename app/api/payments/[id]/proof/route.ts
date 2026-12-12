import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { submitPaymentProof } from "@/lib/services/payments";

const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads", "receipts");
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".pdf"]);

/**
 * 卖家提交线下转账回单：multipart/form-data，字段 file（回单图片/PDF，可选）、bankRef（银行流水号，可选）。
 * 两者至少提供一项；提交后支付单进入待人工核销。
 */
export const POST = handle(async (req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["SELLER", "ADMIN"]);

  const payment = await prisma.payment.findUnique({
    where: { id: params.id },
    select: { id: true, userId: true, status: true },
  });
  if (!payment) throw new ApiError(404, "PAYMENT_NOT_FOUND", "支付单不存在");
  if (payment.userId !== user.id) throw new ApiError(403, "FORBIDDEN", "只能提交自己的付款回单");
  if (payment.status === "PAID") throw new ApiError(409, "PAYMENT_ALREADY_PAID", "该支付单已核销，无需重复提交");

  const form = await req.formData().catch(() => {
    throw new ApiError(400, "INVALID_FORM", "请使用 multipart/form-data 提交回单");
  });

  const rawBankRef = form.get("bankRef");
  const bankRef = typeof rawBankRef === "string" ? rawBankRef.trim().slice(0, 120) : "";

  let proofUrl: string | null = null;
  const file = form.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_BYTES) throw new ApiError(413, "FILE_TOO_LARGE", "回单文件不能超过 10MB");
    const ext = path.extname(file.name).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      throw new ApiError(415, "UNSUPPORTED_FILE_TYPE", "回单仅支持 JPG / PNG / WEBP / PDF");
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    await mkdir(UPLOAD_DIR, { recursive: true });
    const safeName = `${payment.id}-${Date.now()}${ext}`;
    await writeFile(path.join(UPLOAD_DIR, safeName), bytes);
    proofUrl = `/uploads/receipts/${safeName}`;
  }

  if (!proofUrl && !bankRef) {
    throw new ApiError(422, "PROOF_REQUIRED", "请上传付款回单或填写银行流水号");
  }

  const result = await submitPaymentProof({
    paymentId: payment.id,
    userId: user.id,
    actorRole: user.role,
    proofUrl,
    bankRef: bankRef || null,
  });

  return ok(result);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
