import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";

export const GET = handle(async () => {
  const channels = await prisma.channel.findMany({
    where: { active: true },
    orderBy: [{ country: { nameCn: "asc" } }, { name: "asc" }],
    include: {
      country: { select: { id: true, nameCn: true, code: true } },
      forwarder: { select: { id: true, name: true } },
    },
  });

  return ok(
    channels.map((channel) => ({
      id: channel.id,
      name: channel.name,
      forwarderId: channel.forwarderId,
      forwarderName: channel.forwarder.name,
      countryId: channel.countryId,
      countryName: channel.country.nameCn,
      countryCode: channel.country.code,
      divisor: channel.divisor.toFixed(2),
      transitDays: channel.transitDays,
      usLocalTruck: channel.usLocalTruck,
      expressFirstMile: channel.expressFirstMile,
      weightBands: Array.isArray(channel.priceTiers)
        ? (channel.priceTiers as { minKg?: number; maxKg?: number | null }[]).map((tier) => ({
            minKg: tier.minKg ?? 0,
            maxKg: tier.maxKg ?? null,
          }))
        : [],
    })),
  );
});

const createSchema = z.object({
  forwarderId: z.string().min(1),
  countryId: z.string().min(1),
  name: z.string().trim().min(2).max(60),
  divisor: z.coerce.number().min(1000).max(20000),
  transitDays: z.string().trim().max(30).optional(),
  priceTiers: z
    .array(
      z.object({
        minKg: z.coerce.number().min(0),
        maxKg: z.coerce.number().positive().nullable().optional(),
        unitPrice: z.coerce.number().positive(),
      }),
    )
    .min(1),
});

export const POST = handle(async (req) => {
  const admin = await requireRole(["ADMIN"]);
  const body = createSchema.parse(await parseJson(req));

  const [forwarder, country] = await Promise.all([
    prisma.forwarder.findUnique({ where: { id: body.forwarderId } }),
    prisma.country.findUnique({ where: { id: body.countryId } }),
  ]);
  if (!forwarder) throw new ApiError(404, "FORWARDER_NOT_FOUND", "货代不存在");
  if (!forwarder.status || forwarder.status !== "APPROVED") {
    throw new ApiError(422, "FORWARDER_NOT_APPROVED", "货代未过审，不能创建渠道");
  }
  if (!country) throw new ApiError(404, "COUNTRY_NOT_FOUND", "目的国不存在");

  const channel = await prisma.channel.create({
    data: {
      forwarderId: body.forwarderId,
      countryId: body.countryId,
      name: body.name,
      divisor: body.divisor.toFixed(2),
      transitDays: body.transitDays ?? null,
      source: "MANUAL",
      priceTiers: body.priceTiers as unknown as Prisma.InputJsonValue,
      active: false,
    },
  });

  return ok(channel, { status: 201 });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
