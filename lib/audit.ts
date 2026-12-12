import type { Prisma } from "@prisma/client";
import { prisma } from "./db";

interface AuditInput {
  actorId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  detail?: Record<string, unknown>;
}

/** 审计日志：禁止写入品名原文，只写 shipmentId 等标识 */
export async function writeAudit(input: AuditInput): Promise<void> {
  await prisma.auditLog.create({
    data: {
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      detail: (input.detail ?? {}) as Prisma.InputJsonValue,
    },
  });
}
