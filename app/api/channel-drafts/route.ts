import { prisma } from "@/lib/db";
import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";

export const GET = handle(async (req) => {
  await requireRole(["ADMIN"]);
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const risk = url.searchParams.get("risk");

  const drafts = await prisma.channelDraft.findMany({
    where: {
      ...(status ? { status: status as "DRAFT" | "NEEDS_REVIEW" | "CONFIRMED" | "REJECTED" } : {}),
      ...(risk === "1" ? { riskFlag: { not: null } } : {}),
    },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 100,
    include: {
      priceList: {
        select: {
          id: true,
          filePath: true,
          status: true,
          source: true,
          uploadedBy: true,
          createdAt: true,
        },
      },
    },
  });

  return ok(
    drafts.map((draft) => ({
      id: draft.id,
      priceListId: draft.priceListId,
      forwarderName: draft.forwarderName,
      name: draft.name,
      countryName: draft.countryName,
      divisor: draft.divisor?.toFixed(2) ?? null,
      transitDays: draft.transitDays,
      priceTiers: draft.priceTiers,
      validFrom: draft.validFrom?.toISOString() ?? null,
      validTo: draft.validTo?.toISOString() ?? null,
      fieldConfidence: draft.fieldConfidence,
      sourceRefs: draft.sourceRefs,
      fingerprint: draft.fingerprint,
      sensitiveAllowed: draft.sensitiveAllowed,
      riskFlag: draft.riskFlag,
      status: draft.status,
      rejectReason: draft.rejectReason,
      confirmedAt: draft.confirmedAt?.toISOString() ?? null,
      priceList: {
        id: draft.priceList.id,
        filePath: draft.priceList.filePath,
        status: draft.priceList.status,
        source: draft.priceList.source,
        createdAt: draft.priceList.createdAt.toISOString(),
      },
    })),
  );
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
