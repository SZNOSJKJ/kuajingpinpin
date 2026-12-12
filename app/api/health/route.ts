import { prisma } from "@/lib/db";
import { handle, ok } from "@/lib/api";

export const GET = handle(async () => {
  let database = "up";
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    database = "down";
  }

  return ok({
    status: database === "up" ? "ok" : "degraded",
    database,
    time: new Date().toISOString(),
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
