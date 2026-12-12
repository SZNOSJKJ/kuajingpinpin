import { prisma } from "@/lib/db";
import { handle, ok } from "@/lib/api";

export const GET = handle(async () => {
  const countries = await prisma.country.findMany({
    where: { active: true },
    orderBy: { nameCn: "asc" },
    select: { id: true, code: true, nameCn: true, nameEn: true },
  });
  return ok(countries);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
