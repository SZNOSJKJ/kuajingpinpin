import { z } from "zod";
import { handle, ok, parseJson } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { judgePriceAudit } from "@/lib/services/price-audits";

const judgeSchema = z.object({
  result: z.enum(["PASS", "SUSPECT", "FALSE"]),
  reason: z.string().trim().min(1).max(500),
  evidenceUrls: z.array(z.string().url()).max(5).optional(),
});

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = judgeSchema.parse(await parseJson(req));
  return ok(await judgePriceAudit(admin, params.id, body));
});

export const runtime = "nodejs";
