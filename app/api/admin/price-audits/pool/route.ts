import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { getPriceAuditPool } from "@/lib/services/price-audits";

export const GET = handle(async () => {
  await requireRole(["ADMIN"]);
  return ok({ items: await getPriceAuditPool() });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
