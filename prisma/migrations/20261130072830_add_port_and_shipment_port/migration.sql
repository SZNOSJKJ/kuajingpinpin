-- CreateTable
CREATE TABLE "Port" (
    "id" TEXT NOT NULL,
    "countryId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameCn" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Port_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Port_countryId_idx" ON "Port"("countryId");

-- CreateIndex
CREATE UNIQUE INDEX "Port_countryId_code_key" ON "Port"("countryId", "code");

-- AddForeignKey
ALTER TABLE "Port" ADD CONSTRAINT "Port_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 历史数据兼容：为已有货件的目的国各写入一个占位港，随后由 seed 替换为真实港口
INSERT INTO "Port" ("id", "countryId", "code", "nameCn", "nameEn", "active")
SELECT 'port_legacy_' || c."id", c."id", 'LEGACY', '历史默认港', 'Legacy Default Port', true
FROM "Country" c
WHERE EXISTS (SELECT 1 FROM "Shipment" s WHERE s."countryId" = c."id");

-- AlterTable：先加可空列，回填后再收紧为 NOT NULL
ALTER TABLE "Shipment" ADD COLUMN "portId" TEXT,
ADD COLUMN "warehouseCode" TEXT;

UPDATE "Shipment"
SET "warehouseCode" = 'WH-LEGACY',
    "portId" = 'port_legacy_' || "countryId";

ALTER TABLE "Shipment"
ALTER COLUMN "portId" SET NOT NULL,
ALTER COLUMN "warehouseCode" SET NOT NULL;

-- CreateIndex
CREATE INDEX "Shipment_portId_idx" ON "Shipment"("portId");

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_portId_fkey" FOREIGN KEY ("portId") REFERENCES "Port"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
