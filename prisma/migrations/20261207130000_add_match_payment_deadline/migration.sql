-- 拼单费用支付截止：成立后 1 小时内未支付则拼单失败
ALTER TABLE "Match"
  ADD COLUMN IF NOT EXISTS "paymentDeadline" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Match_status_paymentDeadline_idx"
  ON "Match"("status", "paymentDeadline");
