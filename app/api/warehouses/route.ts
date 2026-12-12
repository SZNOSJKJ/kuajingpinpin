import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, searchParam, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";

export const GET = handle(async (req) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  const includeInactive = user.role === "ADMIN" && searchParam(req, "all") === "1";

  const warehouses = await prisma.warehouse.findMany({
    where: includeInactive ? {} : { active: true },
    orderBy: [{ active: "desc" }, { code: "asc" }],
    select: { id: true, code: true, name: true, active: true, isAmazon: true, createdAt: true },
  });

  return ok(warehouses);
});

const createSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, "仓库代码至少 2 个字符")
    .max(40)
    .regex(/^[A-Za-z0-9-]+$/, "仓库代码仅支持字母、数字和短横线"),
  name: z.string().trim().min(2, "仓库名称至少 2 个字符").max(60),
});

export const POST = handle(async (req) => {
  await requireRole(["ADMIN"]);
  const body = createSchema.parse(await parseJson(req));
  const code = body.code.toUpperCase();

  const exists = await prisma.warehouse.findUnique({ where: { code } });
  if (exists) throw new ApiError(409, "WAREHOUSE_EXISTS", "该仓库代码已存在");

  const warehouse = await prisma.warehouse.create({
    data: { code, name: body.name },
    select: { id: true, code: true, name: true, active: true, isAmazon: true, createdAt: true },
  });

  return ok(warehouse, { status: 201 });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
