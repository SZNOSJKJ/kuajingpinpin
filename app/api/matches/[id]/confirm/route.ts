import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { confirmMatch } from "@/lib/services/matching";

export const POST = handle(async (_req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["SELLER"]);
  const result = await confirmMatch({ userId: user.id, matchId: params.id });
  return ok(result);
});

export const runtime = "nodejs";
