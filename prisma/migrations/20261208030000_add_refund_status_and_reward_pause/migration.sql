-- 1) 支付状态新增「待退款 / 已退款」。生产库为 PostgreSQL 10，
--    不支持在事务内 ALTER TYPE ... ADD VALUE，因此重建枚举类型。
ALTER TYPE "PayStatus" RENAME TO "PayStatus_old";

CREATE TYPE "PayStatus" AS ENUM (
    'UNPAID',
    'PENDING_CONFIRM',
    'SUCCESS',
    'PAID',
    'FAILED',
    'REFUNDING',
    'REFUNDED'
);

ALTER TABLE "Payment" ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "Payment"
    ALTER COLUMN "status" TYPE "PayStatus"
    USING ("status"::text::"PayStatus");

ALTER TABLE "Payment" ALTER COLUMN "status" SET DEFAULT 'UNPAID'::"PayStatus";

DROP TYPE "PayStatus_old";

-- 2) 退款处理信息
ALTER TABLE "Payment" ADD COLUMN "refundedAt" TIMESTAMP(3);
ALTER TABLE "Payment" ADD COLUMN "refundedBy" TEXT;

-- 3) 记录触发邀请奖励的拼单，用于拼单取消时暂停/作废奖励
ALTER TABLE "InviteRelation" ADD COLUMN "qualifiedMatchId" TEXT;
