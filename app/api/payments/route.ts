import { z } from "zod";
import { handle, ok, parseJson } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { ensurePayment } from "@/lib/services/payments";

const schema = z.object({
  matchId: z.string().min(1),
  type: z.enum(["PLATFORM_FEE", "FREIGHT", "LAST_MILE"]),
});

export const POST = handle(async (req) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  const body = schema.parse(await parseJson(req));
  const result = await ensurePayment({
    userId: user.id,
    matchId: body.matchId,
    type: body.type,
    actorRole: user.role,
  });
  return ok(result);
});

export const runtime = "nodejs";
