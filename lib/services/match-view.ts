import { ApiError } from "@/lib/api";
import { prisma } from "@/lib/db";

export async function loadMatchForViewer(matchId: string, viewer: { id: string; role: string }) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      parties: {
        include: {
          shipment: {
            include: {
              channel: { include: { forwarder: true, country: true } },
              originCity: true,
            },
          },
          user: { select: { id: true, email: true, company: true } },
        },
      },
      fees: { orderBy: { createdAt: "desc" }, take: 1 },
      payments: { orderBy: { type: "asc" } },
      insurance: true,
    },
  });

  if (!match) throw new ApiError(404, "MATCH_NOT_FOUND", "拼单不存在");

  const isParty = match.parties.some((party) => party.userId === viewer.id);
  if (!isParty && viewer.role !== "ADMIN") {
    throw new ApiError(403, "FORBIDDEN", "无权查看该拼单");
  }

  return { match, isParty };
}
