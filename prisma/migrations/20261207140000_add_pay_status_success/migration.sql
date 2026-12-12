-- 生产数据库为 PostgreSQL 10，不支持在事务中 ALTER TYPE ... ADD VALUE，
-- 因此通过重建枚举类型加入 SUCCESS（支付成功，待平台核销）。

ALTER TYPE "PayStatus" RENAME TO "PayStatus_old";

CREATE TYPE "PayStatus" AS ENUM ('UNPAID', 'PENDING_CONFIRM', 'SUCCESS', 'PAID', 'FAILED');

ALTER TABLE "Payment" ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "Payment"
    ALTER COLUMN "status" TYPE "PayStatus"
    USING ("status"::text::"PayStatus");

ALTER TABLE "Payment" ALTER COLUMN "status" SET DEFAULT 'UNPAID'::"PayStatus";

DROP TYPE "PayStatus_old";
