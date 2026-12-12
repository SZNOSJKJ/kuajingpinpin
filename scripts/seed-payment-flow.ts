import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { prisma } from "../lib/db";
import {
  cleanupPaymentFlowFixture,
  createPaymentFlowFixture,
  type PaymentFlowFixture,
} from "../tests/fixtures/payment-flow";

const STATE_FILE = path.join(os.tmpdir(), "pinyunbao-mock-payment-flow.json");

async function cleanup() {
  let raw: string;
  try {
    raw = readFileSync(STATE_FILE, "utf8");
  } catch {
    console.log("没有找到上次生成的 Mock 数据记录，无需清理。");
    return;
  }
  const fixture = JSON.parse(raw) as PaymentFlowFixture;
  fixture.createdAt = new Date(fixture.createdAt);
  await cleanupPaymentFlowFixture(fixture);
  unlinkSync(STATE_FILE);
  console.log(`已清理 Mock 数据：拼单号 ${fixture.matchCode}`);
}

async function seed() {
  const fixture = await createPaymentFlowFixture({ prefix: "MOCK" });
  const password = await bcrypt.hash("Passw0rd!", 10);
  await prisma.user.updateMany({
    where: {
      id: { in: [fixture.sellerA.id, fixture.sellerB.id, fixture.admin.id] },
    },
    data: { password },
  });
  // 便于人工验证，将支付截止延长到 24 小时后
  await prisma.match.update({
    where: { id: fixture.matchId },
    data: { paymentDeadline: new Date(Date.now() + 24 * 60 * 60 * 1000) },
  });
  writeFileSync(STATE_FILE, JSON.stringify(fixture, null, 2), "utf8");

  console.log("支付流转 Mock 数据已生成");
  console.log(`拼单号: ${fixture.matchCode}`);
  console.log(`拼单详情: http://localhost:3000/orders/${fixture.matchId}`);
  console.log(`卖家A: ${fixture.sellerA.email} / Passw0rd!`);
  console.log(`卖家B: ${fixture.sellerB.email} / Passw0rd!`);
  console.log(`管理员: ${fixture.admin.email} / Passw0rd!`);
  console.log(`支付单: ${fixture.paymentIds.join(", ")}`);
  console.log("支付截止已设为 24 小时后，可登录后走回单提交、后台核销、超时退款流程。");
  console.log("清理本次 Mock 数据: npm run seed:payment-flow -- --cleanup");
}

async function main() {
  if (process.argv.includes("--cleanup")) {
    await cleanup();
  } else {
    await seed();
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
