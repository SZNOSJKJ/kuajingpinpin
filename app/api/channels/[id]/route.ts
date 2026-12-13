import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";

const patchSchema = z.object({
  expressFirstMile: z.boolean().optional(),
});

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  await requireRole(["ADMIN"]);
  const body = patchSchema.parse(await parseJson(req));

  const channel = await prisma.channel.findUnique({ where: { id: params.id } });
  if (!channel) throw new ApiError(404, "CHANNEL_NOT_FOUND", "渠道不存在");

  const data: { expressFirstMile?: boolean } = {};
  if (body.expressFirstMile !== undefined) data.expressFirstMile = body.expressFirstMile;

  const updated = await prisma.channel.update({ where: { id: params.id }, data });
  return ok(updated);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
