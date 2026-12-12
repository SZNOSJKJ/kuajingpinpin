import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fetchPolicyFile } from "@/lib/insurance";

export const POST = handle(async (_req, { params }: { params: { matchId: string } }) => {
  await requireRole(["ADMIN"]);
  const match = await prisma.match.findUnique({ where: { id: params.matchId }, select: { id: true } });
  if (!match) return ok({ status: "NOT_FOUND" }, { status: 404 });

  const status = await fetchPolicyFile(match.id);
  return ok({ status });
});

export const runtime = "nodejs";
