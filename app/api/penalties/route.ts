import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { listSellerPenalties } from "@/lib/services/price-audits";

export const GET = handle(async () => {
  const user = await requireRole(["SELLER"]);
  return ok({ items: await listSellerPenalties(user.id) });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
