-- 目的港所属城市：用于拼单广场（不可选代理）按目的地城市筛选
ALTER TABLE "Port" ADD COLUMN "city" TEXT;

-- 现有港口名称本身即城市，先回填，后台可再修改
UPDATE "Port" SET "city" = "nameCn" WHERE "city" IS NULL;
