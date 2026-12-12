import { prisma } from "@/lib/db";
import { handle, ok, searchParam } from "@/lib/api";
import { requireRole } from "@/lib/auth";

export const GET = handle(async (req) => {
  await requireRole(["SELLER", "ADMIN"]);
  const countryId = searchParam(req, "countryId");

  const ports = await prisma.port.findMany({
    where: { active: true, ...(countryId ? { countryId } : {}) },
    orderBy: [{ country: { nameCn: "asc" } }, { code: "asc" }],
    select: {
      id: true,
      countryId: true,
      code: true,
      nameCn: true,
      nameEn: true,
      city: true,
      lastMileUnitPrice: true,
      country: { select: { nameCn: true } },
    },
  });

  return ok(
    ports.map((port) => ({
      id: port.id,
      countryId: port.countryId,
      countryName: port.country.nameCn,
      code: port.code,
      nameCn: port.nameCn,
      nameEn: port.nameEn,
      city: port.city ?? port.nameCn,
      lastMileUnitPrice: port.lastMileUnitPrice?.toFixed(2) ?? null,
    })),
  );
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
