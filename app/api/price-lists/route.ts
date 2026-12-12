import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { extractTextFromFile, parseChannelsFromText, PriceListParseError } from "@/lib/pricing-table/parse";
import { writeAudit } from "@/lib/audit";

const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads", "pricelists");
const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_EXT = new Set([".txt", ".csv", ".xlsx", ".xls", ".pdf"]);

export const GET = handle(async (req) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  const url = new URL(req.url);
  const scope = url.searchParams.get("scope") ?? "mine";
  const isAdmin = user.role === "ADMIN";

  const priceLists = await prisma.priceList.findMany({
    where: scope === "review" && isAdmin ? { status: "PENDING" } : { uploadedBy: user.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      channel: { select: { id: true, name: true, active: true } },
      drafts: { select: { id: true, name: true, status: true, riskFlag: true, fingerprint: true } },
    },
  });

  return ok(
    priceLists.map((list) => ({
      id: list.id,
      filePath: list.filePath,
      source: list.source,
      parseStatus: list.parseStatus,
      status: list.status,
      version: list.version,
      effectiveAt: list.effectiveAt.toISOString(),
      createdAt: list.createdAt.toISOString(),
      channel: list.channel,
      drafts: list.drafts,
      parsedJson: list.parsedJson,
    })),
  );
});

export const POST = handle(async (req) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  const form = await req.formData().catch(() => {
    throw new ApiError(400, "INVALID_FORM", "请使用 multipart/form-data 上传价格表");
  });

  const file = form.get("file");
  const channelId = String(form.get("channelId") ?? "");
  if (!(file instanceof File)) throw new ApiError(400, "FILE_REQUIRED", "请选择价格表文件");
  if (!channelId) throw new ApiError(422, "CHANNEL_REQUIRED", "请选择价格表对应渠道");
  if (file.size > MAX_BYTES) throw new ApiError(413, "FILE_TOO_LARGE", "文件不能超过 20MB");

  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    throw new ApiError(415, "UNSUPPORTED_FILE_TYPE", "仅支持 TXT / CSV / XLSX / XLS / PDF");
  }

  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    include: { country: true, forwarder: true },
  });
  if (!channel || !channel.active) throw new ApiError(422, "CHANNEL_INACTIVE", "渠道不存在或已下线");

  const bytes = Buffer.from(await file.arrayBuffer());
  const fileHash = createHash("sha256").update(bytes).digest("hex");
  const duplicated = await prisma.priceList.findUnique({ where: { fileHash } });
  if (duplicated) {
    throw new ApiError(409, "DUPLICATE_PRICE_LIST", "同一份价格表已上传，请勿重复提交", {
      priceListId: duplicated.id,
    });
  }

  await mkdir(UPLOAD_DIR, { recursive: true });
  const safeName = `${fileHash.slice(0, 12)}-${file.name.replace(/[^\w.\-]/g, "_")}`;
  await writeFile(path.join(UPLOAD_DIR, safeName), bytes);

  const [countries, forwarders, sensitiveGoods] = await Promise.all([
    prisma.country.findMany({ where: { active: true } }),
    prisma.forwarder.findMany({ where: { status: "APPROVED" } }),
    prisma.sensitiveGoods.findMany({ where: { active: true } }),
  ]);

  const sensitiveTerms = sensitiveGoods.flatMap((goods) => [
    goods.name,
    ...(Array.isArray(goods.aliases) ? (goods.aliases as string[]) : []),
  ]);

  const priceList = await prisma.priceList.create({
    data: {
      channelId: channel.id,
      filePath: `/uploads/pricelists/${safeName}`,
      fileHash,
      source: user.role === "ADMIN" ? "PLATFORM" : "SELLER",
      parseStatus: "PENDING",
      version: 1,
      effectiveAt: new Date(),
      status: "PENDING",
      uploadedBy: user.id,
    },
  });

  let drafts: { id: string; name: string | null; needsReview: boolean }[] = [];
  let parseError: string | null = null;

  try {
    const text = await extractTextFromFile(path.join(UPLOAD_DIR, safeName), file.name);
    const parsed = parseChannelsFromText(text, { countries, forwarders, sensitiveTerms });

    for (const draft of parsed) {
      const created = await prisma.channelDraft.create({
        data: {
          priceListId: priceList.id,
          forwarderName: draft.forwarderName,
          name: draft.name ?? `${channel.name}（待确认）`,
          countryName: draft.countryName,
          divisor: draft.divisor,
          transitDays: draft.transitDays,
          priceTiers: (draft.priceTiers ?? undefined) as Prisma.InputJsonValue | undefined,
          validFrom: draft.validFrom,
          validTo: draft.validTo,
          fieldConfidence: draft.fieldConfidence,
          sourceRefs: draft.sourceRefs,
          fingerprint: draft.fingerprint,
          sensitiveAllowed: draft.sensitiveAllowed,
          riskFlag: draft.riskFlag,
          status: draft.needsReview ? "NEEDS_REVIEW" : "DRAFT",
        },
      });
      drafts.push({ id: created.id, name: created.name, needsReview: draft.needsReview });
    }

    await prisma.priceList.update({
      where: { id: priceList.id },
      data: {
        parseStatus: "PARSED",
        parsedJson: {
          draftCount: parsed.length,
          riskCount: parsed.filter((d) => d.riskFlag).length,
          needsReviewCount: parsed.filter((d) => d.needsReview).length,
        },
      },
    });
  } catch (error) {
    parseError = error instanceof PriceListParseError ? error.message : "价格表解析失败";
    await prisma.priceList.update({
      where: { id: priceList.id },
      data: {
        parseStatus: "FAILED",
        parsedJson: { error: parseError, manualReviewRequired: true },
      },
    });
  }

  await writeAudit({
    actorId: user.id,
    actorRole: user.role,
    action: "PRICE_LIST_UPLOADED",
    targetType: "PriceList",
    targetId: priceList.id,
    detail: {
      channelId: channel.id,
      fileHash,
      draftCount: drafts.length,
      parseError,
      source: priceList.source,
    },
  });

  return ok(
    {
      priceListId: priceList.id,
      status: priceList.status,
      parseStatus: parseError ? "FAILED" : "PARSED",
      parseError,
      drafts,
      message: parseError
        ? "文件已存档，需运营手工录入渠道信息"
        : "解析完成，渠道草案待运营确认后生效",
    },
    { status: 201 },
  );
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
