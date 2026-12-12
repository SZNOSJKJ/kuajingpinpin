import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson } from "@/lib/api";
import { getSessionUser, requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

export const GET = handle(async (req) => {
  const url = new URL(req.url);
  const includeInactive = url.searchParams.get("includeInactive") === "1";
  let activeOnly = true;
  if (includeInactive) {
    const user = await getSessionUser();
    activeOnly = user?.role !== "ADMIN";
  }
  const goods = await prisma.sensitiveGoods.findMany({
    where: activeOnly ? { active: true } : {},
    orderBy: { category: "asc" },
    select: { id: true, name: true, category: true, aliases: true, remark: true, active: true },
  });
  return ok(goods);
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(40),
  category: z.string().trim().min(1).max(20),
  aliases: z.array(z.string().trim().min(1)).max(20).optional(),
  remark: z.string().trim().max(200).optional(),
});

export const POST = handle(async (req) => {
  const admin = await requireRole(["ADMIN"]);
  const body = createSchema.parse(await parseJson(req));

  const created = await prisma.sensitiveGoods.create({
    data: {
      name: body.name,
      category: body.category,
      aliases: body.aliases ?? [],
      remark: body.remark ?? null,
      createdBy: admin.id,
    },
  });

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "SENSITIVE_GOODS_CREATED",
    targetType: "SensitiveGoods",
    targetId: created.id,
    detail: { category: created.category },
  });

  return ok(created, { status: 201 });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
