import { handle, ok, searchParam } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { listPaymentsForAdmin } from "@/lib/services/payments";

/** 管理端支付核销列表：支持按状态与关键字（拼单号/支付单号/流水号/卖家邮箱）筛选 */
export const GET = handle(async (req) => {
  await requireRole(["ADMIN"]);
  const rows = await listPaymentsForAdmin({
    status: searchParam(req, "status"),
    keyword: searchParam(req, "keyword"),
  });
  return ok(rows);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
