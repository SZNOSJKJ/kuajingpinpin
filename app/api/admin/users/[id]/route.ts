import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

const updateSchema = z
  .object({
    role: z.enum(["ADMIN", "CS", "SELLER"]).optional(),
    company: z.string().trim().max(80).nullable().optional(),
    verified: z.boolean().optional(),
    disabled: z.boolean().optional(),
    // 营业执照审核：通过 / 驳回
    review: z.enum(["APPROVE", "REJECT"]).optional(),
    reviewRemark: z.string().trim().max(200).optional(),
    password: z
      .string()
      .min(8)
      .max(64)
      .regex(/[A-Za-z]/)
      .regex(/\d/)
      .optional(),
  })
  .refine((d) => Object.keys(d).length > 0, "至少传一个字段");

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  const admin = await requireRole(["ADMIN"]);
  if (admin.id === params.id) {
    throw new ApiError(400, "CANNOT_SELF_MODIFY", "不能在此修改自己的账号");
  }

  const target = await prisma.user.findUnique({ where: { id: params.id } });
  if (!target) throw new ApiError(404, "USER_NOT_FOUND", "用户不存在");

  const body = updateSchema.parse(await parseJson(req));
  const data: Record<string, unknown> = {};
  const changes: string[] = [];

  if (body.role !== undefined && body.role !== target.role) {
    data.role = body.role;
    changes.push(`role:${target.role}→${body.role}`);
  }
  if (body.company !== undefined && body.company !== target.company) {
    data.company = body.company;
    changes.push(`company`);
  }
  if (body.verified !== undefined && body.verified !== target.verified) {
    data.verified = body.verified;
    data.verifyStatus = body.verified ? "APPROVED" : "PENDING";
    changes.push(`verified:${target.verified}→${body.verified}`);
  }
  if (body.review) {
    if (body.review === "REJECT" && !body.reviewRemark) {
      throw new ApiError(422, "REASON_REQUIRED", "驳回营业执照必须填写原因");
    }
    const approved = body.review === "APPROVE";
    data.verified = approved;
    data.verifyStatus = approved ? "APPROVED" : "REJECTED";
    data.verifyRemark = approved ? null : body.reviewRemark;
    data.verifyReviewedAt = new Date();
    data.verifyReviewedBy = admin.id;
    changes.push(`review:${approved ? "APPROVED" : "REJECTED"}`);
  }
  if (body.disabled !== undefined && body.disabled !== target.disabled) {
    data.disabled = body.disabled;
    changes.push(`disabled:${target.disabled}→${body.disabled}`);
  }
  if (body.password) {
    data.password = await bcrypt.hash(body.password, 10);
    changes.push(`password_reset`);
  }

  if (changes.length === 0) {
    throw new ApiError(400, "NO_CHANGE", "没有实际变更");
  }

  const updated = await prisma.user.update({
    where: { id: params.id },
    data,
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
    },
  });

  await writeAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: "USER_UPDATED",
    targetType: "User",
    targetId: updated.id,
    detail: { fields: changes },
  });

  return ok(updated);
});

export const runtime = "nodejs";
