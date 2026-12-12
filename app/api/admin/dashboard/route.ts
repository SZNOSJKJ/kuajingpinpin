import { handle, ok, searchParam } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { getPlatformDashboard } from "@/lib/services/dashboard";

export const GET = handle(async (req) => {
  await requireRole(["ADMIN"]);
  const days = Number(searchParam(req, "days") ?? 14);
  return ok(await getPlatformDashboard(Number.isFinite(days) ? days : 14));
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
