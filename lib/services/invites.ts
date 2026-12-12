import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { ApiError } from "../api";
import { writeAudit } from "../audit";

/** 邀请奖励：每成功邀请一名买家（首笔拼单成立并完成平台服务费支付），邀请人获 500 元抵用券 */
export const INVITE_COUPON_AMOUNT = "500";
export const INVITE_COUPON_SCOPE = "PLATFORM_FEE";
export const INVITE_COUPON_SOURCE = "INVITE_REWARD";
export const INVITE_COUPON_VALID_DAYS = 365;

export const INVITE_CODE_LENGTH = 8;
/** 去掉 0/1/I/O 等易混淆字符，便于口头与手写传播 */
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function normalizeInviteCode(raw: string | null | undefined): string {
  return (raw ?? "").trim().toUpperCase();
}

export function generateInviteCodeCandidate(random: () => number = Math.random): string {
  let out = "";
  for (let index = 0; index < INVITE_CODE_LENGTH; index += 1) {
    out += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  }
  return out;
}

/** 每个卖家一个固定邀请码，首次访问邀请页时生成 */
export async function ensureInviteCode(userId: string) {
  const existing = await prisma.inviteCode.findUnique({ where: { userId } });
  if (existing) return existing;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await prisma.inviteCode.create({
        data: { userId, code: generateInviteCodeCandidate() },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const retry = await prisma.inviteCode.findUnique({ where: { userId } });
        if (retry) return retry;
        continue;
      }
      throw error;
    }
  }
  throw new ApiError(500, "INVITE_CODE_FAILED", "邀请码生成失败，请重试");
}

export async function resolveInviteCodeOrThrow(raw: string | null | undefined, inviteeId?: string) {
  const code = normalizeInviteCode(raw);
  if (!code) return null;

  const record = await prisma.inviteCode.findUnique({ where: { code } });
  if (!record) throw new ApiError(400, "INVITE_CODE_INVALID", "邀请码无效");
  if (inviteeId && record.userId === inviteeId) {
    throw new ApiError(400, "INVITE_CODE_SELF", "不能使用自己的邀请码");
  }
  return record;
}

/** 注册成功后绑定邀请关系；被邀请人全局只保留一条 */
export async function createInviteRelation(params: {
  inviteeId: string;
  inviterId: string;
  code: string;
}) {
  const existing = await prisma.inviteRelation.findUnique({ where: { inviteeId: params.inviteeId } });
  if (existing) return existing;

  const relation = await prisma.inviteRelation.create({
    data: { inviterId: params.inviterId, inviteeId: params.inviteeId, code: params.code },
  });
  await writeAudit({
    actorId: params.inviteeId,
    actorRole: "SELLER",
    action: "INVITE_BOUND",
    targetType: "InviteRelation",
    targetId: relation.id,
    detail: { code: params.code, inviterId: params.inviterId },
  });
  return relation;
}

/**
 * 被邀请人首笔拼单的平台服务费支付成功后调用：
 * 给邀请人发 500 元抵用券，按 inviteRelationId 唯一约束保证只发一次。
 */
export async function tryAwardInviteReward(inviteeId: string, matchId: string) {
  // 奖励暂停：拼单已取消时不再发放；已发放未使用的券由取消流程作废
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { status: true },
  });
  if (!match || match.status === "CANCELLED") return { rewarded: false as const };

  const relation = await prisma.inviteRelation.findUnique({ where: { inviteeId } });
  if (!relation || relation.qualifiedAt) return { rewarded: false as const };

  const now = new Date();
  const claimed = await prisma.inviteRelation.updateMany({
    where: { id: relation.id, qualifiedAt: null },
    data: { qualifiedAt: now, qualifiedMatchId: matchId },
  });
  if (claimed.count === 0) return { rewarded: false as const };

  const expiresAt = new Date(now.getTime() + INVITE_COUPON_VALID_DAYS * 24 * 60 * 60 * 1000);
  const coupon = await prisma.coupon.upsert({
    where: { inviteRelationId: relation.id },
    update: {},
    create: {
      userId: relation.inviterId,
      amount: new Prisma.Decimal(INVITE_COUPON_AMOUNT),
      scope: INVITE_COUPON_SCOPE,
      status: "UNUSED",
      source: INVITE_COUPON_SOURCE,
      inviteRelationId: relation.id,
      expiresAt,
    },
  });

  await writeAudit({
    actorId: inviteeId,
    actorRole: "SYSTEM",
    action: "INVITE_COUPON_ISSUED",
    targetType: "Coupon",
    targetId: coupon.id,
    detail: { inviterId: relation.inviterId, amount: INVITE_COUPON_AMOUNT },
  });

  return { rewarded: true as const, couponId: coupon.id, inviterId: relation.inviterId };
}

/** 取最早到期的一张可用平台服务费券 */
export async function pickUsableCoupon(tx: Prisma.TransactionClient, userId: string, now = new Date()) {
  return tx.coupon.findFirst({
    where: {
      userId,
      status: "UNUSED",
      scope: INVITE_COUPON_SCOPE,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    orderBy: { createdAt: "asc" },
  });
}

/** 抵扣金额取券面额与应付金额的较小值，禁止超额抵扣 */
export function computeCouponDeduction(
  couponAmount: Prisma.Decimal | string,
  payable: Prisma.Decimal | string,
): Prisma.Decimal {
  const amount = new Prisma.Decimal(couponAmount);
  const due = new Prisma.Decimal(payable);
  if (due.lessThanOrEqualTo(0)) return new Prisma.Decimal(0);
  return amount.lessThan(due) ? amount : due;
}

export function inviteLink(baseUrl: string, code: string): string {
  return `${baseUrl.replace(/\/$/, "")}/register?ref=${encodeURIComponent(code)}`;
}
