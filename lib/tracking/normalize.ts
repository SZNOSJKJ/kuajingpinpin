import { createHash } from "node:crypto";

export const STANDARD_NODES = [
  "PICKED",
  "EXPORT_CLEARED",
  "IN_TRANSIT",
  "ARRIVED",
  "IMPORT_CLEARED",
  "DELIVERED",
  "EXCEPTION",
] as const;

export type StandardNode = (typeof STANDARD_NODES)[number];

/** 未命中 NodeMapping 的原文节点占位，前台不展示 */
export const UNMAPPED_NODE = "UNMAPPED";

export const NODE_LABELS: Record<string, string> = {
  PICKED: "已揽收",
  EXPORT_CLEARED: "出口放行",
  IN_TRANSIT: "干线在途",
  ARRIVED: "到港到站",
  IMPORT_CLEARED: "进口放行",
  DELIVERED: "已签收",
  EXCEPTION: "异常",
  UNMAPPED: "待映射",
};

export function isStandardNode(node: string): node is StandardNode {
  return (STANDARD_NODES as readonly string[]).includes(node);
}

export interface NodeMappingLike {
  rawNode: string;
  stdNode: string;
}

/** 命中映射才归一，未命中返回 null（只写 rawNode，进待映射队列） */
export function normalizeNode(rawNode: string, mappings: NodeMappingLike[]): StandardNode | null {
  const hit = mappings.find((m) => m.rawNode === rawNode);
  if (!hit || !isStandardNode(hit.stdNode)) return null;
  return hit.stdNode;
}

/** 有 externalEventId 用原值，缺失时 sha256(trackingNo + node + occurredAt) */
export function buildExternalEventId(input: {
  externalEventId?: string | null;
  trackingNo?: string | null;
  node: string;
  occurredAt: Date;
}): string {
  if (input.externalEventId && input.externalEventId.trim() !== "") {
    return input.externalEventId.trim();
  }
  const base = `${input.trackingNo ?? ""}|${input.node}|${input.occurredAt.toISOString()}`;
  return `sha256:${createHash("sha256").update(base).digest("hex")}`;
}

/** 乱序判定：已入库存在更晚发生时间，则早到的事件只标 outOfOrder，不覆盖 */
export function isOutOfOrder(occurredAt: Date, latestOccurredAt: Date | null): boolean {
  if (!latestOccurredAt) return false;
  return occurredAt.getTime() < latestOccurredAt.getTime();
}
