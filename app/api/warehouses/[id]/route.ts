import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";

const patchSchema = z.object({
  active: z.boolean().optional(),
  name: z.string().trim().min(2).max(60).optional(),
});

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  await requireRole(["ADMIN"]);
  const body = patchSchema.parse(await parseJson(req));

  const exists = await prisma.warehouse.findUnique({ where: { id: params.id } });
  if (!exists) throw new ApiError(404, "WAREHOUSE_NOT_FOUND", "仓库代码不存在");

  const warehouse = await prisma.warehouse.update({
    where: { id: params.id },
    data: {
      ...(body.active === undefined ? {} : { active: body.active }),
      ...(body.name === undefined ? {} : { name: body.name }),
    },
    select: { id: true, code: true, name: true, active: true, createdAt: true },
  });

  return ok(warehouse);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
