import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { loadMatchForViewer } from "@/lib/services/match-view";

export const GET = handle(async (_req, { params }: { params: { matchId: string } }) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  const { match } = await loadMatchForViewer(params.matchId, user);
  const insurance = await prisma.insurance.findUnique({ where: { matchId: match.id } });
  if (!insurance) throw new ApiError(404, "INSURANCE_NOT_FOUND", "该拼单暂无保单");

  return ok({
    id: insurance.id,
    policyNo: insurance.policyNo,
    amount: insurance.amount.toFixed(2),
    startAt: insurance.startAt.toISOString(),
    endAt: insurance.endAt.toISOString(),
    insurerName: insurance.insurerName,
    coverage: insurance.coverage,
    status: insurance.status,
    hasFile: Boolean(insurance.fileUrl),
    fileSource: insurance.fileSource,
    fileFetchedAt: insurance.fileFetchedAt?.toISOString() ?? null,
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
