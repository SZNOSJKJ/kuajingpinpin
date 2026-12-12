import { prisma } from "../db";
import { writeAudit } from "../audit";

/** 到港后提货锁仓时限：48 小时 */
export const ARRIVAL_LOCK_HOURS = 48;

/**
 * 到港联动（webhook / 拉取 / 人工补录共用）：
 * 幂等写入 ARRIVED 与 arrivedAt。费用未结清（未到 FEE_PAID / IN_TRANSIT）时不推进到港状态。
 * 运费与平台服务费均在拼单成立时生成应付，付清后才允许进入发运 / 在途 / 到港环节。
 */
export async function handleArrival(matchId: string, occurredAt = new Date()): Promise<void> {
  await prisma.match.updateMany({
    where: { id: matchId, arrivedAt: null, status: { in: ["FEE_PAID", "IN_TRANSIT"] } },
    data: { status: "ARRIVED", arrivedAt: occurredAt },
  });
}

export interface ArrivalLockResult {
  checkedAt: string;
  locked: number;
  matchIds: string[];
}

/**
 * 到港超 48 小时未提货：置 lockedForPickup=true 并生成客服工单。
 * 由定时任务调用；条件更新保证并发/重复执行只锁一次、只建一张工单。
 */
export async function lockOverdueArrivals(now = new Date()): Promise<ArrivalLockResult> {
  const cutoff = new Date(now.getTime() - ARRIVAL_LOCK_HOURS * 3_600_000);
  const overdue = await prisma.match.findMany({
    where: { status: "ARRIVED", lockedForPickup: false, arrivedAt: { not: null, lte: cutoff } },
    select: { id: true, code: true, forwarderId: true, arrivedAt: true },
  });

  const matchIds: string[] = [];
  for (const match of overdue) {
    const updated = await prisma.match.updateMany({
      where: { id: match.id, lockedForPickup: false },
      data: { lockedForPickup: true },
    });
    if (updated.count === 0) continue;

    await prisma.trackingWorkOrder.create({
      data: {
        forwarderId: match.forwarderId,
        type: "ARRIVAL_OVERDUE",
        reason: `到港超 ${ARRIVAL_LOCK_HOURS} 小时未提货（拼单 ${match.code}）`,
      },
    });
    await writeAudit({
      actorId: "system",
      actorRole: "SYSTEM",
      action: "ARRIVAL_LOCK_OVERDUE",
      targetType: "Match",
      targetId: match.id,
      detail: { matchId: match.id, arrivedAt: match.arrivedAt?.toISOString() ?? null },
    });
    matchIds.push(match.id);
  }

  return { checkedAt: now.toISOString(), locked: matchIds.length, matchIds };
}
