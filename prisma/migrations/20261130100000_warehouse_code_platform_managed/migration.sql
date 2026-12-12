-- CreateTable
CREATE TABLE "Warehouse" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Warehouse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Warehouse_code_key" ON "Warehouse"("code");

-- 历史数据占位仓库：停用，不出现在卖家下拉
INSERT INTO "Warehouse" ("id", "code", "name", "active") VALUES ('warehouse_tbd', 'TBD', '待补充', false);

-- AlterTable：仓库代码改为平台维护的外键引用
ALTER TABLE "Shipment" ADD COLUMN "warehouseId" TEXT;
UPDATE "Shipment" SET "warehouseId" = 'warehouse_tbd';
ALTER TABLE "Shipment" ALTER COLUMN "warehouseId" SET NOT NULL;
ALTER TABLE "Shipment" DROP COLUMN "warehouseCode";

-- CreateIndex
CREATE INDEX "Shipment_warehouseId_idx" ON "Shipment"("warehouseId");

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
