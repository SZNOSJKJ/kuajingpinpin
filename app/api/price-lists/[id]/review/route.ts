import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

const schema = z.object({
  action: z.enum(["APPROVE", "REJECT"]),
  channelId: z.string().min(1).optional(),
  reason: z.string().trim().max(200).optional(),
});

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = schema.parse(await parseJson(req));

  const priceList = await prisma.priceList.findUnique({ where: { id: params.id } });
  if (!priceList) throw new ApiError(404, "PRICE_LIST_NOT_FOUND", "价格表不存在");
  if (priceList.status !== "PENDING") {
    throw new ApiError(409, "PRICE_LIST_REVIEWED", "该价格表已完成审核");
  }

  if (body.action === "REJECT") {
    if (!body.reason) throw new ApiError(422, "REASON_REQUIRED", "驳回必须填写原因");
    const updated = await prisma.priceList.update({
      where: { id: params.id },
      data: {
        status: "REJECTED",
        reviewedBy: admin.id,
        parsedJson: {
          ...(typeof priceList.parsedJson === "object" && priceList.parsedJson !== null
            ? (priceList.parsedJson as Record<string, unknown>)
            : {}),
          rejectReason: body.reason,
        },
      },
    });
    await writeAudit({
      actorId: admin.id,
      actorRole: admin.role,
      action: "PRICE_LIST_REJECTED",
      targetType: "PriceList",
      targetId: updated.id,
      detail: { reason: body.reason },
    });
    return ok({ id: updated.id, status: updated.status });
  }

  const channelId = body.channelId ?? priceList.channelId;
  if (!channelId) throw new ApiError(422, "CHANNEL_REQUIRED", "请先关联渠道后再通过审核");
  const channel = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!channel) throw new ApiError(404, "CHANNEL_NOT_FOUND", "渠道不存在");

  const updated = await prisma.priceList.update({
    where: { id: params.id },
    data: { status: "APPROVED", channelId, reviewedBy: admin.id },
  });

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "PRICE_LIST_APPROVED",
    targetType: "PriceList",
    targetId: updated.id,
    detail: { channelId },
  });

  return ok({ id: updated.id, status: updated.status, channelId: updated.channelId });
});

export const runtime = "nodejs";
