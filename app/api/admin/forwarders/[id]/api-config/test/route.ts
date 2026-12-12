import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { decryptCredential } from "@/lib/crypto";
import { pullForwarder } from "@/lib/tracking/adapter";

/** 测试连接：真实请求一次，只返回状态与解析条数，不落库、不记录报文与凭据 */
export const POST = handle(async (_req, { params }: { params: { id: string } }) => {
  await requireRole(["ADMIN"]);

  const forwarder = await prisma.forwarder.findUnique({ where: { id: params.id }, select: { id: true, name: true } });
  if (!forwarder) throw new ApiError(404, "FORWARDER_NOT_FOUND", "货代不存在");

  const config = await prisma.forwarderApiConfig.findUnique({ where: { forwarderId: params.id } });
  if (!config) throw new ApiError(404, "CONFIG_NOT_FOUND", "请先保存接口配置");
  if (!config.baseUrl) throw new ApiError(422, "BASE_URL_REQUIRED", "请先填写接口地址");

  const credential = config.credentialEnc ? decryptCredential(config.credentialEnc) : "";
  const result = await pullForwarder({
    baseUrl: config.baseUrl,
    authType: config.authType,
    credential,
    signFields: config.signFields,
    fieldMapping: config.fieldMapping,
  });

  return ok({
    forwarderId: forwarder.id,
    httpStatus: result.httpStatus,
    parsedCount: result.parsedCount,
    eventCount: result.events.length,
    error: result.error,
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
