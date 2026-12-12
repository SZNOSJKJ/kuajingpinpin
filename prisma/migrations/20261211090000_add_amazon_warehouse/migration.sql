-- 亚马逊快拼：仓库增加亚马逊仓库标记
ALTER TABLE "Warehouse" ADD COLUMN "isAmazon" BOOLEAN NOT NULL DEFAULT false;
