import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";

const schema = z.object({ status: z.literal("CLOSED") });

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  const user = await requireRole(["SELLER"]);
  schema.parse(await parseJson(req));

  const shipment = await prisma.shipment.findUnique({
    where: { id: params.id },
    include: { matchParty: true },
  });
  if (!shipment) throw new ApiError(404, "SHIPMENT_NOT_FOUND", "货件不存在");
  if (shipment.userId !== user.id) throw new ApiError(403, "FORBIDDEN", "无权操作该货件");
  if (shipment.matchParty) throw new ApiError(409, "SHIPMENT_IN_MATCH", "货件已进入拼单，不能关闭");
  if (shipment.status === "MATCHED" || shipment.status === "LOCKED") {
    throw new ApiError(409, "SHIPMENT_LOCKED", "货件已锁定，不能关闭");
  }

  const updated = await prisma.shipment.update({
    where: { id: shipment.id },
    data: { status: "CLOSED" },
    select: { id: true, status: true },
  });

  return ok(updated);
});

export const runtime = "nodejs";
