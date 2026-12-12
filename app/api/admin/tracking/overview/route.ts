import { prisma } from "@/lib/db";
import { handle, ok } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { decryptCredential, maskCredential } from "@/lib/crypto";
import { shouldPullFallback } from "@/lib/tracking/adapter";
import { toPullState } from "@/lib/tracking/sync";

/** 后台轨迹对接总览：配置摘要、待映射/未知单号计数、OPEN 熔断工单 */
export const GET = handle(async () => {
  await requireRole(["ADMIN"]);

  const [forwarders, configs, unknownCounts, unmappedRows, workOrders] = await Promise.all([
    prisma.forwarder.findMany({
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, status: true },
    }),
    prisma.forwarderApiConfig.findMany(),
    prisma.unknownTrackingEvent.groupBy({
      by: ["forwarderId"],
      where: { resolvedAt: null },
      _count: { _all: true },
    }),
    prisma.trackingEvent.findMany({
      where: { node: "UNMAPPED" },
      select: { rawNode: true, match: { select: { forwarderId: true } } },
    }),
    prisma.trackingWorkOrder.findMany({
      where: { status: "OPEN" },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  const unknownByForwarder = new Map(unknownCounts.map((row) => [row.forwarderId, row._count._all]));
  const unmappedByForwarder = new Map<string, Set<string>>();
  for (const row of unmappedRows) {
    const forwarderId = row.match.forwarderId;
    const set = unmappedByForwarder.get(forwarderId) ?? new Set<string>();
    if (row.rawNode) set.add(row.rawNode);
    unmappedByForwarder.set(forwarderId, set);
  }

  const configByForwarder = new Map(configs.map((config) => [config.forwarderId, config]));
  const nameByForwarder = new Map(forwarders.map((forwarder) => [forwarder.id, forwarder.name]));

  return ok({
    forwarders: forwarders.map((forwarder) => {
      const config = configByForwarder.get(forwarder.id);
      if (!config) {
        return {
          forwarderId: forwarder.id,
          forwarderName: forwarder.name,
          configured: false,
          mode: null,
          authType: null,
          active: false,
          baseUrl: "",
          credentialMasked: "",
          pullIntervalMin: 30,
          failCount: 0,
          lastSyncAt: null,
          lastFailAt: null,
          pullFallback: false,
          unknownCount: unknownByForwarder.get(forwarder.id) ?? 0,
          unmappedCount: unmappedByForwarder.get(forwarder.id)?.size ?? 0,
        };
      }

      let credentialMasked = "";
      if (config.credentialEnc) {
        try {
          credentialMasked = maskCredential(decryptCredential(config.credentialEnc));
        } catch {
          credentialMasked = "****";
        }
      }

      return {
        forwarderId: forwarder.id,
        forwarderName: forwarder.name,
        configured: true,
        mode: config.mode,
        authType: config.authType,
        active: config.active,
        baseUrl: config.baseUrl ?? "",
        credentialMasked,
        pullIntervalMin: config.pullIntervalMin,
        failCount: config.failCount,
        lastSyncAt: config.lastSyncAt?.toISOString() ?? null,
        lastFailAt: config.lastFailAt?.toISOString() ?? null,
        pullFallback: shouldPullFallback(toPullState(config)),
        unknownCount: unknownByForwarder.get(forwarder.id) ?? 0,
        unmappedCount: unmappedByForwarder.get(forwarder.id)?.size ?? 0,
      };
    }),
    workOrders: workOrders.map((order) => ({
      id: order.id,
      forwarderId: order.forwarderId,
      forwarderName: nameByForwarder.get(order.forwarderId) ?? order.forwarderId,
      type: order.type,
      status: order.status,
      reason: order.reason,
      createdAt: order.createdAt.toISOString(),
    })),
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
