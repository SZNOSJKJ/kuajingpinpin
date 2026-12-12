import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

const patchSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  category: z.string().trim().min(1).max(20).optional(),
  aliases: z.array(z.string().trim().min(1)).max(20).optional(),
  remark: z.string().trim().max(200).nullable().optional(),
  active: z.boolean().optional(),
});

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = patchSchema.parse(await parseJson(req));

  const target = await prisma.sensitiveGoods.findUnique({ where: { id: params.id } });
  if (!target) throw new ApiError(404, "SENSITIVE_GOODS_NOT_FOUND", "敏感货条目不存在");

  const updated = await prisma.sensitiveGoods.update({
    where: { id: params.id },
    data: body,
  });

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "SENSITIVE_GOODS_UPDATED",
    targetType: "SensitiveGoods",
    targetId: updated.id,
    detail: { active: updated.active },
  });

  return ok(updated);
});

export const DELETE = handle(async (_req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const target = await prisma.sensitiveGoods.findUnique({ where: { id: params.id } });
  if (!target) throw new ApiError(404, "SENSITIVE_GOODS_NOT_FOUND", "敏感货条目不存在");

  await prisma.sensitiveGoods.update({ where: { id: params.id }, data: { active: false } });
  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "SENSITIVE_GOODS_DISABLED",
    targetType: "SensitiveGoods",
    targetId: params.id,
  });
  return ok({ disabled: true });
});

export const runtime = "nodejs";
