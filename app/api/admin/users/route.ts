import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

const createSchema = z.object({
  email: z.string().trim().email("邮箱格式不正确"),
  password: z
    .string()
    .min(8, "密码至少 8 位")
    .max(64)
    .regex(/[A-Za-z]/, "密码需包含字母")
    .regex(/\d/, "密码需包含数字"),
  role: z.enum(["ADMIN", "CS", "SELLER"]),
  company: z.string().trim().max(80).optional(),
});

export const GET = handle(async () => {
  const admin = await requireRole(["ADMIN"]);
  void admin;
  const users = await prisma.user.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      role: true,
      company: true,
      verified: true,
      verifyStatus: true,
      verifyRemark: true,
      businessLicenseUrl: true,
      disabled: true,
      createdAt: true,
      _count: { select: { shipments: true, payments: true } },
    },
  });
  return ok(users);
});

export const POST = handle(async (req) => {
  const admin = await requireRole(["ADMIN"]);
  const body = createSchema.parse(await parseJson(req));
  const email = body.email.toLowerCase();

  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) throw new ApiError(409, "EMAIL_EXISTS", "该邮箱已注册");

  const user = await prisma.user.create({
    data: {
      email,
      password: await bcrypt.hash(body.password, 10),
      role: body.role,
      company: body.company ?? null,
      verified: body.role === "SELLER" ? false : true,
      verifyStatus: body.role === "SELLER" ? "PENDING" : "APPROVED",
    },
    select: {
      id: true,
      email: true,
      role: true,
      company: true,
      verified: true,
      verifyStatus: true,
      disabled: true,
    },
  });

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "USER_CREATED",
    targetType: "User",
    targetId: user.id,
    detail: { role: user.role, email: user.email },
  });

  return ok(user, { status: 201 });
});

export const runtime = "nodejs";
