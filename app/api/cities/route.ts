import { prisma } from "@/lib/db";
import { handle, ok } from "@/lib/api";

export const GET = handle(async (req) => {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const province = (url.searchParams.get("province") ?? "").trim();
  const limit = Math.min(Number(url.searchParams.get("limit") ?? 50) || 50, 200);
  const keyword = q.toLowerCase();

  const cities = await prisma.originCity.findMany({
    where: {
      active: true,
      ...(province ? { province } : {}),
      ...(keyword
        ? {
            OR: [
              { nameCn: { contains: q } },
              { shortName: { contains: q } },
              { pinyin: { contains: keyword } },
              { province: { contains: q } },
            ],
          }
        : {}),
    },
    orderBy: [{ province: "asc" }, { nameCn: "asc" }],
    take: limit,
    select: { id: true, code: true, nameCn: true, shortName: true, province: true, pinyin: true },
  });

  return ok(cities);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
