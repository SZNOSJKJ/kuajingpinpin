import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { runPullForForwarder } from "@/lib/tracking/sync";

/** 手动触发拉取：跳过兜底与退避判断，立即执行一次 */
export const POST = handle(async (_req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);

  const forwarder = await prisma.forwarder.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!forwarder) throw new ApiError(404, "FORWARDER_NOT_FOUND", "货代不存在");

  const result = await runPullForForwarder(params.id, { force: true });
  if (result.skipped) {
    if (result.reason === "CONFIG_NOT_FOUND") throw new ApiError(404, "CONFIG_NOT_FOUND", "请先保存接口配置");
    throw new ApiError(422, result.reason ?? "PULL_SKIPPED", "当前配置无法拉取，请先补全接口地址与凭据");
  }

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "FORWARDER_TRACKING_PULL_TRIGGERED",
    targetType: "ForwarderApiConfig",
    targetId: params.id,
    detail: {
      forwarderId: params.id,
      httpStatus: result.httpStatus,
      acceptedCount: result.acceptedCount,
      error: result.error,
    },
  });

  return ok(result);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
