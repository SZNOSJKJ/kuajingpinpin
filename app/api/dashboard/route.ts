import { handle, ok, searchParam } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { getSellerDashboard } from "@/lib/services/dashboard";

export const GET = handle(async (req) => {
  const user = await requireRole(["SELLER"]);
  const days = Number(searchParam(req, "days") ?? 14);
  return ok(await getSellerDashboard(user.id, Number.isFinite(days) ? days : 14));
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
