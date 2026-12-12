import { prisma } from "@/lib/db";
import { handle, ok, searchParam } from "@/lib/api";
import { requireRole } from "@/lib/auth";

/** 同步日志：只展示状态与条数，不含请求体、Authorization 与凭据 */
export const GET = handle(async (req) => {
  await requireRole(["ADMIN"]);
  const forwarderId = searchParam(req, "forwarderId");

  const [logs, forwarders] = await Promise.all([
    prisma.trackingSyncLog.findMany({
      where: forwarderId ? { forwarderId } : {},
      orderBy: { requestAt: "desc" },
      take: 100,
    }),
    prisma.forwarder.findMany({ select: { id: true, name: true } }),
  ]);

  const nameByForwarder = new Map(forwarders.map((forwarder) => [forwarder.id, forwarder.name]));

  return ok(
    logs.map((log) => ({
      id: log.id,
      forwarderId: log.forwarderId,
      forwarderName: nameByForwarder.get(log.forwarderId) ?? log.forwarderId,
      matchId: log.matchId,
      mode: log.mode,
      requestAt: log.requestAt.toISOString(),
      httpStatus: log.httpStatus,
      parsedCount: log.parsedCount,
      acceptedCount: log.acceptedCount,
      errorMsg: log.errorMsg,
    })),
  );
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
