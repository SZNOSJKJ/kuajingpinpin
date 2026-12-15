import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { createInviteRelation, resolveInviteCodeOrThrow } from "@/lib/services/invites";

const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads", "licenses");
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".pdf"]);

const schema = z.object({
  email: z.string().trim().email("邮箱格式不正确"),
  // 中国大陆手机号，用于手机号登录
  phone: z.string().trim().regex(/^1[3-9]\d{9}$/, "手机号格式不正确"),
  password: z
    .string()
    .min(8, "密码至少 8 位")
    .max(64)
    .regex(/[A-Za-z]/, "密码需包含字母")
    .regex(/\d/, "密码需包含数字"),
  company: z.string().trim().min(2, "请填写企业名称").max(80),
  companyType: z.enum(["SELLER", "FORWARDER"], {
    errorMap: () => ({ message: "请选择企业类型" }),
  }),
  inviteCode: z.string().trim().max(16).optional(),
});

function readText(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export const POST = handle(async (req) => {
  const form = await req.formData().catch(() => {
    throw new ApiError(400, "INVALID_FORM", "请使用表单提交注册信息");
  });

  const body = schema.parse({
    email: readText(form, "email"),
    phone: readText(form, "phone"),
    password: readText(form, "password"),
    company: readText(form, "company"),
    companyType: readText(form, "companyType"),
    ...(readText(form, "inviteCode") ? { inviteCode: readText(form, "inviteCode") } : {}),
  });

  // 平台注册用户只能是卖家；货代公司走线下合作渠道，不开放注册
  if (body.companyType === "FORWARDER") {
    throw new ApiError(422, "FORWARDER_NOT_ALLOWED", "货代/物流公司不能注册为平台卖家，请联系平台商务合作");
  }

  const file = form.get("license");
  if (!(file instanceof File) || file.size === 0) {
    throw new ApiError(422, "LICENSE_REQUIRED", "请上传企业营业执照");
  }
  if (file.size > MAX_BYTES) throw new ApiError(413, "FILE_TOO_LARGE", "营业执照文件不能超过 10MB");
  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    throw new ApiError(415, "UNSUPPORTED_FILE_TYPE", "营业执照仅支持 JPG / PNG / WEBP / PDF");
  }

  const email = body.email.toLowerCase();
  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) throw new ApiError(409, "EMAIL_EXISTS", "该邮箱已注册");

  const phoneExists = await prisma.user.findUnique({ where: { phone: body.phone } });
  if (phoneExists) throw new ApiError(409, "PHONE_EXISTS", "该手机号已被注册");

  // 先校验邀请码，避免账号已创建却绑定失败
  const inviteCode = await resolveInviteCodeOrThrow(body.inviteCode);

  await mkdir(UPLOAD_DIR, { recursive: true });
  const safeName = `${randomUUID()}${ext}`;
  const licensePath = path.join(UPLOAD_DIR, safeName);
  await writeFile(licensePath, Buffer.from(await file.arrayBuffer()));
  const businessLicenseUrl = `/uploads/licenses/${safeName}`;

  let user: {
    id: string;
    email: string;
    company: string | null;
    role: string;
    verified: boolean;
    verifyStatus: string;
  };
  try {
    user = await prisma.user.create({
      data: {
        email,
        phone: body.phone,
        password: await bcrypt.hash(body.password, 10),
        company: body.company,
        role: "SELLER",
        verified: false,
        verifyStatus: "PENDING",
        businessLicenseUrl,
      },
      select: {
        id: true,
        email: true,
        company: true,
        role: true,
        verified: true,
        verifyStatus: true,
      },
    });
  } catch (error) {
    await unlink(licensePath).catch(() => undefined);
    throw error;
  }

  if (inviteCode) {
    await createInviteRelation({
      inviteeId: user.id,
      inviterId: inviteCode.userId,
      code: inviteCode.code,
    });
  }

  return ok(
    { user, invited: Boolean(inviteCode), nextStep: "注册成功，营业执照审核通过后即可发布货件与发起拼单" },
    { status: 201 },
  );
});

export const runtime = "nodejs";
