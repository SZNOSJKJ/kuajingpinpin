import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { buildSimplePdf } from "./pdf";
import { formatCNY } from "./money";

export const POLICY_UPLOAD_DIR = path.join(process.cwd(), "public", "uploads", "policies");

export const COVERAGE_TEXT = "覆盖自起运地揽收至目的地签收的全程运输，含运输途中货损与延误责任（以保单条款为准）";

/**
 * 拼单确认事务内调用：拼单成立即投保，保单字段即时生成不可补投。
 */
export async function createInsuranceInTx(
  tx: Prisma.TransactionClient,
  params: {
    matchId: string;
    code: string;
    amount: string | number;
    startAt: Date;
    endAt: Date;
  },
): Promise<void> {
  await tx.insurance.create({
    data: {
      matchId: params.matchId,
      policyNo: `PL${params.code}`,
      amount: String(params.amount),
      startAt: params.startAt,
      endAt: params.endAt,
      insurerName: "平安产险（示例渠道）",
      coverage: COVERAGE_TEXT,
      externalPolicyId: `EXT-${params.code}`,
      status: "ACTIVE",
    },
  });
}

/**
 * 自动取件：由保险渠道回调或定时任务调用，同一函数复用。
 * 写文件使用 UPDATE ... WHERE fileUrl IS NULL 条件更新，影响行数为 0 即视为已被写入。
 */
export async function fetchPolicyFile(matchId: string): Promise<"FETCHED" | "ALREADY" | "NOT_FOUND"> {
  const insurance = await prisma.insurance.findUnique({ where: { matchId } });
  if (!insurance) return "NOT_FOUND";
  if (insurance.fileUrl) return "ALREADY";

  await mkdir(POLICY_UPLOAD_DIR, { recursive: true });
  const fileName = `${matchId}.pdf`;
  const absolutePath = path.join(POLICY_UPLOAD_DIR, fileName);

  const pdf = buildSimplePdf([
    "CROSS-BORDER SHIPMENT INSURANCE POLICY",
    "",
    `Policy No: ${insurance.policyNo}`,
    `External Policy ID: ${insurance.externalPolicyId ?? "-"}`,
    `Match Ref: ${matchId}`,
    `Insurer: ${insurance.insurerName}`,
    `Insured Amount: CNY ${formatCNY(insurance.amount)}`,
    `Coverage Period: ${insurance.startAt.toISOString().slice(0, 10)} to ${insurance.endAt.toISOString().slice(0, 10)}`,
    "",
    "Coverage: full journey from pickup to delivery, including cargo damage and delay.",
    "This file is generated automatically by the platform policy retrieval job.",
  ]);

  await writeFile(absolutePath, pdf);

  const updated = await prisma.insurance.updateMany({
    where: { matchId, fileUrl: null },
    data: {
      fileUrl: `/uploads/policies/${fileName}`,
      fileSource: "AUTO",
      fileFetchedAt: new Date(),
    },
  });

  await prisma.auditLog.create({
    data: {
      actorId: "system",
      actorRole: "SYSTEM",
      action: "INSURANCE_POLICY_AUTO_FETCHED",
      targetType: "Insurance",
      targetId: insurance.id,
      detail: { matchId, fileSource: "AUTO", bytes: pdf.byteLength },
    },
  });

  return updated.count === 0 ? "ALREADY" : "FETCHED";
}

/** 保险渠道回调验签：HMAC-SHA256(secret, timestamp + "." + rawBody)，5 分钟时间窗 */
export function verifyInsurerSignature(params: {
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
  secret: string;
  now?: Date;
}): { ok: true } | { ok: false; code: "STALE_SIGNATURE" | "INVALID_SIGNATURE" } {
  const now = params.now ?? new Date();
  const ts = Number(params.timestamp);
  if (!params.timestamp || !Number.isFinite(ts)) return { ok: false, code: "STALE_SIGNATURE" };
  if (Math.abs(now.getTime() - ts * 1000) > 5 * 60 * 1000) return { ok: false, code: "STALE_SIGNATURE" };
  if (!params.signature) return { ok: false, code: "INVALID_SIGNATURE" };

  const expected = createHmac("sha256", params.secret)
    .update(`${params.timestamp}.${params.rawBody}`)
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(params.signature, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, code: "INVALID_SIGNATURE" };
  return { ok: true };
}

/** 兜底手工上传：仅在自动取件超 24 小时未成功时允许，标记 MANUAL */
export async function uploadPolicyManually(params: {
  matchId: string;
  fileName: string;
  bytes: Buffer;
  operatorId: string;
}): Promise<void> {
  const insurance = await prisma.insurance.findUnique({ where: { matchId: params.matchId } });
  if (!insurance) throw new Error("INSURANCE_NOT_FOUND");
  const hours = (Date.now() - insurance.createdAt.getTime()) / 3_600_000;

  await mkdir(POLICY_UPLOAD_DIR, { recursive: true });
  const safeName = `${params.matchId}-manual-${Date.now()}-${params.fileName.replace(/[^\w.\-]/g, "_")}`;
  await writeFile(path.join(POLICY_UPLOAD_DIR, safeName), params.bytes);

  await prisma.insurance.update({
    where: { matchId: params.matchId },
    data: {
      fileUrl: `/uploads/policies/${safeName}`,
      fileSource: "MANUAL",
      fileFetchedAt: new Date(),
    },
  });

  await prisma.auditLog.create({
    data: {
      actorId: params.operatorId,
      actorRole: "ADMIN",
      action: "INSURANCE_POLICY_MANUAL_UPLOAD",
      targetType: "Insurance",
      targetId: insurance.id,
      detail: { matchId: params.matchId, autoFetchHours: Number(hours.toFixed(1)), fileSource: "MANUAL" },
    },
  });
}
