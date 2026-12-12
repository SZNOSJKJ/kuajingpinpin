import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

const schema = z.object({ reason: z.string().trim().min(2).max(200) });

export const POST = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const body = schema.parse(await parseJson(req));

  const draft = await prisma.channelDraft.findUnique({ where: { id: params.id } });
  if (!draft) throw new ApiError(404, "DRAFT_NOT_FOUND", "渠道草案不存在");

  await prisma.channelDraft.update({
    where: { id: params.id },
    data: { status: "REJECTED", rejectReason: body.reason },
  });

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "CHANNEL_DRAFT_REJECTED",
    targetType: "ChannelDraft",
    targetId: draft.id,
    detail: { reason: body.reason },
  });

  return ok({ id: draft.id, status: "REJECTED" });
});

export const runtime = "nodejs";
