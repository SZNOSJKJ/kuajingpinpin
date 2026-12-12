"use client";

import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { formatDateTime, PAYMENT_STATUS_LABELS, PAYMENT_TYPE_LABELS } from "@/lib/constants";
import { Alert, Empty, Select, Spinner } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Input } from "@/components/ui/input";

interface PaymentRow {
  id: string;
  matchId: string;
  matchCode: string;
  matchStatus: string;
  sellerEmail: string;
  sellerCompany: string | null;
  type: string;
  amount: string;
  status: string;
  bankRef: string | null;
  proofUrl: string | null;
  rejectReason: string | null;
  submittedAt: string | null;
  paidAt: string | null;
  channelRef: string | null;
  refundedAt: string | null;
}

function shortId(id: string) {
  return id.slice(-8);
}

export default function AdminPaymentsPage() {
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [status, setStatus] = useState("SUCCESS");
  const [keyword, setKeyword] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function load(nextStatus = status, nextKeyword = keyword) {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (nextStatus) qs.set("status", nextStatus);
      if (nextKeyword.trim()) qs.set("keyword", nextKeyword.trim());
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      setRows(await apiFetch<PaymentRow[]>(`/api/admin/payments${suffix}`));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // 仅首次加载，筛选条件变化走查询按钮
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function confirmPayment(row: PaymentRow) {
    if (!window.confirm(`确认支付单 ${shortId(row.id)}（¥${row.amount}）已到账？`)) return;
    setBusy(row.id);
    setError(null);
    try {
      await apiFetch(`/api/payments/${row.id}/confirm`, { method: "POST", body: JSON.stringify({}) });
      setNotice(`支付单 ${shortId(row.id)} 已确认为到账`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function rejectPayment(row: PaymentRow) {
    const reason = window.prompt("请填写驳回原因（如回单金额不符、流水号无效）：");
    if (!reason || !reason.trim()) return;
    setBusy(row.id);
    setError(null);
    try {
      await apiFetch(`/api/payments/${row.id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim() }),
      });
      setNotice(`支付单 ${shortId(row.id)} 已驳回，卖家可重新提交`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function refundPayment(row: PaymentRow) {
    if (!window.confirm(`确认支付单 ${shortId(row.id)}（¥${row.amount}）已完成退款？`)) return;
    setBusy(row.id);
    setError(null);
    try {
      const result = await apiFetch<{ restoredCoupons: number }>(`/api/payments/${row.id}/refund`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setNotice(
        result.restoredCoupons > 0
          ? `支付单 ${shortId(row.id)} 已标记为退款完成，已返还 ${result.restoredCoupons} 张抵用券`
          : `支付单 ${shortId(row.id)} 已标记为退款完成`,
      );
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page-shell space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">支付核销</h1>
          <p className="hint mt-1">
            卖家线下对公转账后提交回单，状态变为「支付成功（待核销）」；管理员核对银行流水后确认到账或驳回
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              void load(event.target.value, keyword);
            }}
          >
            <option value="SUCCESS">支付成功（待核销）</option>
            <option value="REFUNDING">待退款</option>
            <option value="REFUNDED">已退款</option>
            <option value="PENDING_CONFIRM">待核销（历史）</option>
            <option value="UNPAID">待支付</option>
            <option value="PAID">已到账</option>
            <option value="FAILED">支付失败</option>
            <option value="">全部状态</option>
          </Select>
          <Input
            className="w-64"
            placeholder="拼单号 / 支付单号 / 流水号 / 卖家邮箱"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void load();
            }}
          />
          <Button variant="outline" onClick={() => void load()}>
            查询
          </Button>
        </div>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      {loading ? (
        <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
          <Spinner /> 加载中…
        </div>
      ) : rows.length === 0 ? (
        <Empty>暂无符合条件的支付单</Empty>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>共 {rows.length} 笔</CardTitle>
            <CardDescription>核销通过后系统按已到账处理，拼单费用状态自动流转</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>支付单</TH>
                    <TH>拼单</TH>
                    <TH>卖家</TH>
                    <TH>类型</TH>
                    <TH>金额</TH>
                    <TH>状态</TH>
                    <TH>回单 / 流水号</TH>
                    <TH>提交 / 到账</TH>
                    <TH>操作</TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((row) => (
                    <TR key={row.id}>
                      <TD className="font-mono text-xs" title={row.id}>
                        {shortId(row.id)}
                      </TD>
                      <TD className="font-mono text-xs">{row.matchCode}</TD>
                      <TD className="text-xs">
                        <p>{row.sellerEmail}</p>
                        <p className="hint">{row.sellerCompany ?? "-"}</p>
                      </TD>
                      <TD className="text-xs">{PAYMENT_TYPE_LABELS[row.type] ?? row.type}</TD>
                      <TD className="tabular-nums">¥{row.amount}</TD>
                      <TD>
                        <StatusBadge status={row.status} label={PAYMENT_STATUS_LABELS[row.status] ?? row.status} />
                        {row.rejectReason ? (
                          <p className="mt-1 text-xs text-red-600">驳回：{row.rejectReason}</p>
                        ) : null}
                      </TD>
                      <TD className="text-xs">
                        {row.proofUrl ? (
                          <a className="underline" href={row.proofUrl} target="_blank" rel="noreferrer">
                            查看回单
                          </a>
                        ) : (
                          <span className="text-muted-foreground">无回单</span>
                        )}
                        {row.bankRef ? <p className="hint mt-1">流水号 {row.bankRef}</p> : null}
                      </TD>
                      <TD className="text-xs">
                        <p>提交 {formatDateTime(row.submittedAt)}</p>
                        <p className="hint">到账 {formatDateTime(row.paidAt)}</p>
                        {row.refundedAt ? (
                          <p className="hint">退款 {formatDateTime(row.refundedAt)}</p>
                        ) : null}
                      </TD>
                      <TD>
                        {row.status === "SUCCESS" || row.status === "PENDING_CONFIRM" ? (
                          <div className="flex flex-wrap gap-1.5">
                            <Button size="sm" disabled={busy === row.id} onClick={() => confirmPayment(row)}>
                              确认到账
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy === row.id}
                              onClick={() => rejectPayment(row)}
                            >
                              驳回
                            </Button>
                          </div>
                        ) : row.status === "REFUNDING" ? (
                          <Button size="sm" disabled={busy === row.id} onClick={() => refundPayment(row)}>
                            标记已退款
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
