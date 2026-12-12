import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { appealPenalty } from "@/lib/services/price-audits";

export const POST = handle(async (_req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["SELLER"]);
  return ok(await appealPenalty(user.id, params.id));
});

export const runtime = "nodejs";
