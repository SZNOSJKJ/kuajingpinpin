"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, errorMessage } from "@/lib/client";
import { money } from "@/lib/utils";
import { formatDateTime, MATCH_STATUS_LABELS, PAYMENT_TYPE_LABELS } from "@/lib/constants";
import { Alert, Empty, Spinner } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Stat } from "@/components/ui/card";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { BarChart } from "@/components/dashboard/bar-chart";

interface SellerDashboard {
  rangeDays: number;
  totals: {
    shipments: number;
    matchedShipments: number;
    matches: number;
    netSaving: string;
    payFreight: string;
    payPlatform: string;
    unpaidCount: number;
    unpaidAmount: string;
  };
  unpaidByType: { type: string; count: number; amount: string }[];
  trend: { label: string; matches: number; saving: string }[];
  recent: {
    matchId: string;
    code: string;
    status: string;
    savingTotal: string;
    myNetSaving: string;
    payFreight: string;
    payPlatform: string;
    productName: string;
    createdAt: string;
  }[];
}

export default function SellerDashboardPage() {
  const [data, setData] = useState<SellerDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setData(await apiFetch<SellerDashboard>("/api/dashboard?days=14"));
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const totals = data?.totals;

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">我的数据看板</h1>
        <p className="hint mt-1">拼单成果与待支付汇总，节约按拼单双方平分的净节约统计</p>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {loading || !data || !totals ? (
        <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
          <Spinner /> 统计中…
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label="我的货件"
              value={totals.shipments}
              hint={`已拼单 ${totals.matchedShipments} 件`}
            />
            <Stat label="拼单成功" value={totals.matches} hint="已成立的拼单数量" />
            <Stat
              label="累计净节约"
              value={`¥${money(totals.netSaving)}`}
              hint="拼单节约中归我的部分"
            />
            <Stat
              label="待支付"
              value={`¥${money(totals.unpaidAmount)}`}
              hint={`${totals.unpaidCount} 笔未结清费用`}
            />
          </div>

          {totals.unpaidCount > 0 ? (
            <Alert tone="warning">
              待支付明细：
              {data.unpaidByType
                .map(
                  (item) =>
                    `${PAYMENT_TYPE_LABELS[item.type] ?? item.type} ¥${money(item.amount)}（${item.count} 笔）`,
                )
                .join(" · ")}
              ，请在「我的拼单」中完成支付。
            </Alert>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>近 {data.rangeDays} 天净节约</CardTitle>
              <CardDescription>按拼单创建日期统计，悬停查看每日金额</CardDescription>
            </CardHeader>
            <CardContent>
              <BarChart
                data={data.trend.map((point) => ({ label: point.label, value: Number(point.saving) }))}
                formatValue={(value) => `¥${money(value)}`}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>最近拼单</CardTitle>
              <CardDescription>最新 6 单的节约与应付</CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              {data.recent.length === 0 ? (
                <Empty>
                  还没有拼单，去{" "}
                  <Link href="/market" className="text-primary underline">
                    拼单广场
                  </Link>{" "}
                  找同线路货件
                </Empty>
              ) : (
                <TableWrap>
                  <Table>
                    <THead>
                      <TR>
                        <TH>拼单号 / 品名</TH>
                        <TH>状态</TH>
                        <TH>我的净节约</TH>
                        <TH>我应付</TH>
                        <TH>创建时间</TH>
                        <TH />
                      </TR>
                    </THead>
                    <TBody>
                      {data.recent.map((row) => {
                        const payable = Number(row.payFreight) + Number(row.payPlatform);
                        return (
                          <TR key={row.matchId}>
                            <TD>
                              <p className="font-mono text-xs">{row.code}</p>
                              <p className="hint mt-0.5">{row.productName}</p>
                            </TD>
                            <TD>
                              <StatusBadge
                                status={row.status}
                                label={MATCH_STATUS_LABELS[row.status] ?? row.status}
                              />
                            </TD>
                            <TD className="tabular-nums text-emerald-700">¥{money(row.myNetSaving)}</TD>
                            <TD className="tabular-nums">
                              <p>¥{money(payable.toFixed(2))}</p>
                              <p className="hint">
                                运费 ¥{money(row.payFreight)} + 服务费 ¥{money(row.payPlatform)}
                              </p>
                            </TD>
                            <TD className="text-xs">{formatDateTime(row.createdAt)}</TD>
                            <TD>
                              <Button size="sm" variant="outline" asChild>
                                <Link href={`/orders/${row.matchId}`}>查看</Link>
                              </Button>
                            </TD>
                          </TR>
                        );
                      })}
                    </TBody>
                  </Table>
                </TableWrap>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
