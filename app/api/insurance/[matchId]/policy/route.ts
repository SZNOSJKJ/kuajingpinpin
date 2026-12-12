import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { loadMatchForViewer } from "@/lib/services/match-view";
import { fetchPolicyFile } from "@/lib/insurance";

export const GET = handle(async (req, { params }: { params: { matchId: string } }) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  const { match } = await loadMatchForViewer(params.matchId, user);

  const insurance = await prisma.insurance.findUnique({ where: { matchId: match.id } });
  if (!insurance) throw new ApiError(404, "INSURANCE_NOT_FOUND", "该拼单暂无保单");

  if (insurance.fileUrl) {
    return NextResponse.redirect(new URL(insurance.fileUrl, req.url), 307);
  }

  const status = await fetchPolicyFile(match.id);
  if (status === "NOT_FOUND") throw new ApiError(404, "INSURANCE_NOT_FOUND", "该拼单暂无保单");

  const latest = await prisma.insurance.findUnique({ where: { matchId: match.id } });
  if (latest?.fileUrl) {
    return NextResponse.redirect(new URL(latest.fileUrl, req.url), 307);
  }

  return ok({ status: "SYNCING", message: "保单原件同步中，请稍后刷新" }, { status: 202 });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
