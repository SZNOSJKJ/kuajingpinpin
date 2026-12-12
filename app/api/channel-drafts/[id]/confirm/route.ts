import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

const tierSchema = z.object({
  minKg: z.coerce.number().min(0),
  maxKg: z.coerce.number().positive().nullable().optional(),
  unitPrice: z.coerce.number().positive(),
});

const schema = z.object({
  forwarderId: z.string().min(1).optional(),
  countryId: z.string().min(1).optional(),
  name: z.string().trim().min(2).max(60).optional(),
  divisor: z.coerce.number().min(1000).max(20000).optional(),
  transitDays: z.string().trim().max(30).nullable().optional(),
  priceTiers: z.array(tierSchema).min(1).optional(),
});

export const POST = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = schema.parse(await parseJson(req));

  const draft = await prisma.channelDraft.findUnique({
    where: { id: params.id },
    include: { priceList: true },
  });
  if (!draft) throw new ApiError(404, "DRAFT_NOT_FOUND", "渠道草案不存在");
  if (draft.status === "CONFIRMED") {
    return ok({ id: draft.id, status: "CONFIRMED", idempotent: true });
  }
  if (draft.status === "REJECTED") {
    throw new ApiError(409, "DRAFT_REJECTED", "已驳回的草案不能确认");
  }

  if (draft.riskFlag) {
    throw new ApiError(409, "CHANNEL_RISK_FLAGGED", "该渠道声明可接敏感货，平台一期不承接，禁止激活", {
      riskFlag: draft.riskFlag,
    });
  }

  const forwarderJson = draft.forwarderName as { matchedId?: string | null } | null;
  const countryJson = draft.countryName as { matchedId?: string | null } | null;

  const forwarderId = body.forwarderId ?? forwarderJson?.matchedId ?? null;
  const countryId = body.countryId ?? countryJson?.matchedId ?? null;
  if (!forwarderId || !countryId) {
    throw new ApiError(422, "RESOLUTION_REQUIRED", "货代或目的国未识别，请人工选择后确认");
  }

  const [forwarder, country] = await Promise.all([
    prisma.forwarder.findUnique({ where: { id: forwarderId } }),
    prisma.country.findUnique({ where: { id: countryId } }),
  ]);
  if (!forwarder || forwarder.status !== "APPROVED") {
    throw new ApiError(422, "FORWARDER_NOT_APPROVED", "货代未过审，不能创建渠道");
  }
  if (!country) throw new ApiError(404, "COUNTRY_NOT_FOUND", "目的国不存在");

  const name = body.name ?? draft.name;
  if (!name) throw new ApiError(422, "NAME_REQUIRED", "渠道名称缺失，请人工补充");

  const divisor = body.divisor ?? (draft.divisor ? Number(draft.divisor) : null);
  if (!divisor) throw new ApiError(422, "DIVISOR_REQUIRED", "计抛系数缺失，请人工补充");

  const priceTiers = body.priceTiers ?? (draft.priceTiers as { minKg: number }[] | null);
  if (!Array.isArray(priceTiers) || priceTiers.length === 0) {
    throw new ApiError(422, "PRICE_TIERS_REQUIRED", "价格档位缺失，请人工补充");
  }

  const channel = await prisma.$transaction(async (tx) => {
    const upserted = await tx.channel.upsert({
      where: { forwarderId_name_countryId: { forwarderId, name, countryId } },
      update: {
        divisor: divisor.toFixed(2),
        transitDays: body.transitDays ?? draft.transitDays,
        priceTiers: priceTiers as unknown as Prisma.InputJsonValue,
        active: true,
        source: "PARSED",
      },
      create: {
        forwarderId,
        countryId,
        name,
        divisor: divisor.toFixed(2),
        transitDays: body.transitDays ?? draft.transitDays,
        priceTiers: priceTiers as unknown as Prisma.InputJsonValue,
        active: true,
        source: "PARSED",
      },
    });

    await tx.priceList.update({
      where: { id: draft.priceListId },
      data: { channelId: upserted.id },
    });

    await tx.channelDraft.update({
      where: { id: draft.id },
      data: { status: "CONFIRMED", confirmedBy: admin.id, confirmedAt: new Date() },
    });

    await tx.auditLog.create({
      data: {
        actorId: admin.id,
        actorRole: admin.role,
        action: "CHANNEL_DRAFT_CONFIRMED",
        targetType: "ChannelDraft",
        targetId: draft.id,
        detail: {
          channelId: upserted.id,
          priceListId: draft.priceListId,
        },
      },
    });

    return upserted;
  });

  return ok({ draftId: draft.id, channelId: channel.id, status: "CONFIRMED" });
});

export const runtime = "nodejs";
