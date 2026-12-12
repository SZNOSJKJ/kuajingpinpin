import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

const createSchema = z.object({
  name: z.string().trim().min(2, "货代名称至少 2 个字").max(80),
  contact: z.string().trim().max(80).optional(),
  source: z.enum(["PLATFORM", "SELLER_SUBMITTED"]).default("PLATFORM"),
  remark: z.string().trim().max(300).optional(),
});

export const GET = handle(async () => {
  const user = await requireRole(["ADMIN", "SELLER"]);
  const forwarders = await prisma.forwarder.findMany({
    // 卖家只能看到自己提交的货代，管理员可查看全部
    where: user.role === "SELLER" ? { submittedBy: user.id } : {},
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { channels: true } } },
  });
  return ok(
    forwarders.map((forwarder) => ({
      id: forwarder.id,
      name: forwarder.name,
      contact: forwarder.contact,
      source: forwarder.source,
      status: forwarder.status,
      remark: forwarder.remark,
      submittedBy: forwarder.submittedBy,
      channels: forwarder._count.channels,
      createdAt: forwarder.createdAt.toISOString(),
    })),
  );
});

export const POST = handle(async (req) => {
  const user = await requireRole(["ADMIN", "SELLER"]);
  const body = createSchema.parse(await parseJson(req));

  // 卖家提交缺失货代：进入待审核队列，由管理员在「基础数据-货代」审核后加入平台货代库
  if (user.role === "SELLER") {
    const duplicated = await prisma.forwarder.findFirst({
      where: { name: { equals: body.name, mode: "insensitive" } },
    });
    if (duplicated) {
      throw new ApiError(409, "FORWARDER_EXISTS", "该货代已在平台或审核中，请勿重复提交");
    }

    const forwarder = await prisma.forwarder.create({
      data: {
        name: body.name,
        contact: body.contact ?? null,
        source: "SELLER_SUBMITTED",
        status: "PENDING",
        submittedBy: user.id,
        remark: body.remark ?? null,
      },
    });

    await writeAudit({
      actorId: user.id,
      actorRole: user.role,
      action: "FORWARDER_SUBMITTED",
      targetType: "Forwarder",
      targetId: forwarder.id,
      detail: { name: forwarder.name },
    });

    return ok(forwarder, { status: 201 });
  }

  const forwarder = await prisma.forwarder.create({
    data: {
      name: body.name,
      contact: body.contact ?? null,
      source: body.source,
      status: "APPROVED",
      submittedBy: user.id,
      remark: body.remark ?? null,
    },
  });

  await writeAudit({
    actorId: user.id,
    actorRole: user.role,
    action: "FORWARDER_CREATED",
    targetType: "Forwarder",
    targetId: forwarder.id,
  });

  return ok(forwarder, { status: 201 });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
