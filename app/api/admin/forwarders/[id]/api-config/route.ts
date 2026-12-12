import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { decryptCredential, encryptCredential, maskCredential } from "@/lib/crypto";
import { shouldPullFallback } from "@/lib/tracking/adapter";
import { toPullState } from "@/lib/tracking/sync";

const configSchema = z.object({
  mode: z.enum(["WEBHOOK", "PULL", "FILE", "MANUAL"]),
  baseUrl: z.string().trim().max(500).optional(),
  authType: z.enum(["API_KEY", "HMAC_SHA256", "OAUTH2", "IP_ALLOWLIST"]),
  credential: z.string().trim().max(500).optional(),
  signFields: z.record(z.unknown()).optional(),
  fieldMapping: z.record(z.unknown()).optional(),
  pullIntervalMin: z.number().int().min(1).max(1440),
  active: z.boolean(),
});

async function loadForwarder(id: string) {
  const forwarder = await prisma.forwarder.findUnique({ where: { id }, select: { id: true, name: true, status: true } });
  if (!forwarder) throw new ApiError(404, "FORWARDER_NOT_FOUND", "货代不存在");
  return forwarder;
}

export const GET = handle(async (_req, { params }: { params: { id: string } }) => {
  await requireRole(["ADMIN"]);
  const forwarder = await loadForwarder(params.id);
  const config = await prisma.forwarderApiConfig.findUnique({ where: { forwarderId: params.id } });
  if (!config) {
    return ok({
      forwarder: { id: forwarder.id, name: forwarder.name },
      exists: false,
      mode: "WEBHOOK",
      baseUrl: "",
      authType: "HMAC_SHA256",
      credentialMasked: "",
      signFields: {},
      fieldMapping: {},
      pullIntervalMin: 30,
      active: false,
      lastSyncAt: null,
      lastFailAt: null,
      failCount: 0,
      pullFallback: false,
    });
  }

  let credentialMasked = "";
  if (config.credentialEnc) {
    try {
      credentialMasked = maskCredential(decryptCredential(config.credentialEnc));
    } catch {
      credentialMasked = "****";
    }
  }

  return ok({
    forwarder: { id: forwarder.id, name: forwarder.name },
    exists: true,
    mode: config.mode,
    baseUrl: config.baseUrl ?? "",
    authType: config.authType,
    credentialMasked,
    signFields: config.signFields ?? {},
    fieldMapping: config.fieldMapping ?? {},
    pullIntervalMin: config.pullIntervalMin,
    active: config.active,
    lastSyncAt: config.lastSyncAt?.toISOString() ?? null,
    lastFailAt: config.lastFailAt?.toISOString() ?? null,
    failCount: config.failCount,
    pullFallback: shouldPullFallback(toPullState(config)),
  });
});

export const PUT = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  const forwarder = await loadForwarder(params.id);
  const body = configSchema.parse(await parseJson(req));

  const existing = await prisma.forwarderApiConfig.findUnique({ where: { forwarderId: params.id } });
  const baseUrl = body.baseUrl?.trim() ?? "";
  if (body.mode === "PULL" && !baseUrl) {
    throw new ApiError(422, "BASE_URL_REQUIRED", "拉取模式必须填写货代接口地址");
  }
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
    throw new ApiError(422, "BASE_URL_INVALID", "接口地址必须以 http:// 或 https:// 开头");
  }

  const needsCredential = ["API_KEY", "HMAC_SHA256", "OAUTH2"].includes(body.authType);
  const hasNewCredential = Boolean(body.credential && body.credential.length > 0);
  if (body.active && needsCredential && !hasNewCredential && !existing?.credentialEnc) {
    throw new ApiError(422, "CREDENTIAL_REQUIRED", "启用自动同步前必须填写凭据");
  }
  if (body.active && body.mode === "PULL" && !baseUrl) {
    throw new ApiError(422, "BASE_URL_REQUIRED", "启用拉取前必须填写接口地址");
  }

  const credentialEnc = hasNewCredential
    ? encryptCredential(body.credential as string)
    : existing?.credentialEnc ?? null;

  const saved = await prisma.forwarderApiConfig.upsert({
    where: { forwarderId: params.id },
    update: {
      mode: body.mode,
      baseUrl: baseUrl || null,
      authType: body.authType,
      credentialEnc,
      signFields: (body.signFields ?? {}) as Prisma.InputJsonValue,
      fieldMapping: (body.fieldMapping ?? {}) as Prisma.InputJsonValue,
      pullIntervalMin: body.pullIntervalMin,
      active: body.active,
      ...(body.active ? { failCount: 0, lastFailAt: null } : {}),
    },
    create: {
      forwarderId: params.id,
      mode: body.mode,
      baseUrl: baseUrl || null,
      authType: body.authType,
      credentialEnc,
      signFields: (body.signFields ?? {}) as Prisma.InputJsonValue,
      fieldMapping: (body.fieldMapping ?? {}) as Prisma.InputJsonValue,
      pullIntervalMin: body.pullIntervalMin,
      active: body.active,
    },
  });

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "FORWARDER_API_CONFIG_SAVED",
    targetType: "ForwarderApiConfig",
    targetId: saved.id,
    detail: {
      forwarderId: forwarder.id,
      mode: body.mode,
      authType: body.authType,
      active: body.active,
      credentialRotated: hasNewCredential,
    },
  });

  return ok({
    forwarderId: saved.forwarderId,
    mode: saved.mode,
    active: saved.active,
    credentialMasked: hasNewCredential ? maskCredential(body.credential as string) : existing?.credentialEnc ? "****" : "",
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
