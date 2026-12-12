import { z } from "zod";
import { handle, ok, parseJson } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { createPriceAudit, listPriceAudits } from "@/lib/services/price-audits";

const createSchema = z.object({
  shipmentId: z.string().min(1),
  trigger: z.enum(["SPOT_CHECK", "SIGNAL", "COMPLAINT"]),
  evidenceUrls: z.array(z.string().url()).max(5).optional(),
});

export const GET = handle(async () => {
  await requireRole(["ADMIN"]);
  return ok({ items: await listPriceAudits() });
});

export const POST = handle(async (req) => {
  const admin = await requireRole(["ADMIN"]);
  const body = createSchema.parse(await parseJson(req));
  return ok(await createPriceAudit(admin, body), { status: 201 });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
