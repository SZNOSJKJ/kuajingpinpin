-- 企业实名认证：注册时上传营业执照，后台审核
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "businessLicenseUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "verifyStatus" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "verifyRemark" TEXT,
  ADD COLUMN IF NOT EXISTS "verifyReviewedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "verifyReviewedBy" TEXT;

-- 存量数据回填：已认证用户视为已通过，其余待审核
UPDATE "User"
SET "verifyStatus" = CASE WHEN "verified" THEN 'APPROVED' ELSE 'PENDING' END
WHERE "verifyStatus" = 'PENDING';
