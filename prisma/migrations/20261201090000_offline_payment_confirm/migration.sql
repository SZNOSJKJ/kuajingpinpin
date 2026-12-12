-- 生产数据库为 PostgreSQL 10，不支持在多语句中 ALTER TYPE ... ADD VALUE，
-- 因此通过重建枚举类型加入 PENDING_CONFIRM。

-- AlterEnum：线下转账待人工核销
ALTER TYPE "PayStatus" RENAME TO "PayStatus_old";

CREATE TYPE "PayStatus" AS ENUM ('UNPAID', 'PENDING_CONFIRM', 'PAID', 'FAILED');

ALTER TABLE "Payment" ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "Payment"
    ALTER COLUMN "status" TYPE "PayStatus"
    USING ("status"::text::"PayStatus");

ALTER TABLE "Payment" ALTER COLUMN "status" SET DEFAULT 'UNPAID'::"PayStatus";

DROP TYPE "PayStatus_old";

-- AlterTable：回单与核销字段
ALTER TABLE "Payment"
    ADD COLUMN "proofUrl" TEXT,
    ADD COLUMN "bankRef" TEXT,
    ADD COLUMN "rejectReason" TEXT,
    ADD COLUMN "submittedAt" TIMESTAMP(3),
    ADD COLUMN "confirmedBy" TEXT,
    ADD COLUMN "confirmedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Payment_status_idx" ON "Payment"("status");
