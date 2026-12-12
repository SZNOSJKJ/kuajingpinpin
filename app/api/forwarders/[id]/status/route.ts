import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

const schema = z.object({
  action: z.enum(["APPROVE", "REJECT"]),
  reason: z.string().trim().max(200).optional(),
});

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = schema.parse(await parseJson(req));

  const forwarder = await prisma.forwarder.findUnique({ where: { id: params.id } });
  if (!forwarder) throw new ApiError(404, "FORWARDER_NOT_FOUND", "货代不存在");

  if (body.action === "REJECT" && !body.reason) {
    throw new ApiError(422, "REASON_REQUIRED", "驳回必须填写原因");
  }

  const updated = await prisma.forwarder.update({
    where: { id: params.id },
    data: {
      status: body.action === "APPROVE" ? "APPROVED" : "REJECTED",
      remark: body.action === "REJECT" ? body.reason : forwarder.remark,
    },
  });

  if (body.action === "REJECT") {
    await prisma.channel.updateMany({ where: { forwarderId: forwarder.id }, data: { active: false } });
  }

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: body.action === "APPROVE" ? "FORWARDER_APPROVED" : "FORWARDER_REJECTED",
    targetType: "Forwarder",
    targetId: updated.id,
    detail: body.reason ? { reason: body.reason } : undefined,
  });

  return ok({ id: updated.id, status: updated.status });
});

export const runtime = "nodejs";
