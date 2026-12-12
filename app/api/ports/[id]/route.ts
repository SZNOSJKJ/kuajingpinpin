import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";

const patchSchema = z.object({
  city: z.string().trim().max(40).nullable().optional(),
  lastMileUnitPrice: z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((value) => {
      if (value === undefined) return undefined;
      if (value === null || value === "") return null;
      return String(value).trim();
    }),
});

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  await requireRole(["ADMIN"]);
  const body = patchSchema.parse(await parseJson(req));

  const exists = await prisma.port.findUnique({ where: { id: params.id } });
  if (!exists) throw new ApiError(404, "PORT_NOT_FOUND", "目的港不存在");

  let lastMileUnitPrice: Prisma.Decimal | null | undefined;
  if (body.lastMileUnitPrice === null) {
    lastMileUnitPrice = null;
  } else if (typeof body.lastMileUnitPrice === "string") {
    const value = Number(body.lastMileUnitPrice);
    if (!Number.isFinite(value) || value < 0) {
      throw new ApiError(400, "INVALID_LAST_MILE_PRICE", "尾程单价必须是不小于 0 的数字");
    }
    lastMileUnitPrice = new Prisma.Decimal(body.lastMileUnitPrice);
  }

  const port = await prisma.port.update({
    where: { id: params.id },
    data: {
      ...(body.city !== undefined ? { city: body.city?.trim() || null } : {}),
      ...(lastMileUnitPrice !== undefined ? { lastMileUnitPrice } : {}),
    },
    select: { id: true, city: true, lastMileUnitPrice: true },
  });

  return ok({
    id: port.id,
    city: port.city,
    lastMileUnitPrice: port.lastMileUnitPrice?.toFixed(2) ?? null,
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
