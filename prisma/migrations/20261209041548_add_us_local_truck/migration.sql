-- AlterEnum
ALTER TYPE "PayType" ADD VALUE 'LAST_MILE';

-- AlterTable
ALTER TABLE "Channel" ADD COLUMN     "usLocalTruck" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Port" ADD COLUMN     "lastMileUnitPrice" DECIMAL(14,4);
