import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";

const schema = z.object({
  codes: z.array(z.string().trim().min(1)).min(1, "请至少填写一个仓库代码").max(200, "单次最多 200 个"),
});

const CODE_PATTERN = /^[A-Z0-9-]+$/;

export const POST = handle(async (req) => {
  await requireRole(["ADMIN"]);
  const body = schema.parse(await parseJson(req));

  const codes = Array.from(new Set(body.codes.map((code) => code.trim().toUpperCase()).filter(Boolean)));
  const invalid = codes.filter((code) => code.length < 2 || code.length > 40 || !CODE_PATTERN.test(code));
  if (invalid.length > 0) {
    throw new ApiError(422, "WAREHOUSE_CODE_INVALID", "仓库代码仅支持 2-40 位字母、数字和短横线", {
      invalid,
    });
  }

  const existing = await prisma.warehouse.findMany({
    where: { code: { in: codes } },
    select: { code: true },
  });
  const existingCodes = new Set(existing.map((item) => item.code));
  const toCreate = codes.filter((code) => !existingCodes.has(code));

  if (toCreate.length > 0) {
    await prisma.warehouse.createMany({
      data: toCreate.map((code) => ({ code, name: code })),
    });
  }

  return ok(
    { created: toCreate.length, skipped: Array.from(existingCodes), invalid: [] },
    { status: 201 },
  );
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
