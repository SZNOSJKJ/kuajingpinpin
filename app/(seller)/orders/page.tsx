"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, errorMessage } from "@/lib/client";
import { money } from "@/lib/utils";
import { formatDateTime, MATCH_STATUS_LABELS } from "@/lib/constants";
import { Alert, Empty, Spinner } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";

interface MatchRow {
  id: string;
  code: string;
  status: string;
  savingTotal: string;
  platformFee: string;
  freightTotal: string;
  paymentDeadline: string | null;
  createdAt: string;
  myConfirmed: boolean;
  myNetSaving: string | null;
  myPayFreight: string | null;
  myPayPlatform: string | null;
  channelName: string | null;
  forwarderName: string | null;
  countryName: string | null;
  originCityLabel: string | null;
  insurance: { policyNo: string; status: string } | null;
}

export default function OrdersPage() {
  const [rows, setRows] = useState<MatchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setRows(await apiFetch<MatchRow[]>("/api/matches"));
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">我的拼单</h1>
        <p className="hint mt-1">
          双方确认即拼单成立，同时生成运费与平台服务费两笔应付；成立后 1 小时内未支付则拼单失败，付清核销后方可发运
        </p>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {loading ? (
        <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
          <Spinner /> 加载中…
        </div>
      ) : rows.length === 0 ? (
        <Empty>还没有拼单，去「拼单广场」找同线路货件</Empty>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>拼单号 / 线路</TH>
                <TH>状态</TH>
                <TH>我的净节约</TH>
                <TH>我应付</TH>
                <TH>保单</TH>
                <TH>创建时间</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((row) => {
                const payable = Number(row.myPayFreight ?? 0) + Number(row.myPayPlatform ?? 0);
                return (
                  <TR key={row.id}>
                    <TD>
                      <p className="font-mono text-xs">{row.code}</p>
                      <p className="hint mt-0.5">
                        {row.originCityLabel} → {row.countryName} · {row.channelName}
                      </p>
                      <p className="hint">{row.forwarderName}</p>
                    </TD>
                    <TD>
                      <StatusBadge status={row.status} label={MATCH_STATUS_LABELS[row.status] ?? row.status} />
                      {row.status === "APPLYING" ? (
                        <p className="hint mt-1">{row.myConfirmed ? "我已确认，待对方确认" : "待我确认"}</p>
                      ) : null}
                      {row.status === "FEE_PENDING" && row.paymentDeadline ? (
                        <p className="mt-1 text-xs text-amber-700">
                          支付截止 {formatDateTime(row.paymentDeadline)}
                        </p>
                      ) : null}
                      {row.status === "CANCELLED" ? (
                        <p className="mt-1 text-xs text-red-600">支付超时，拼单已失败</p>
                      ) : null}
                    </TD>
                    <TD className="tabular-nums text-emerald-700">
                      {row.myNetSaving ? `¥${money(row.myNetSaving)}` : "-"}
                    </TD>
                    <TD className="tabular-nums">
                      {row.myPayFreight ? (
                        <>
                          <p>¥{money(payable.toFixed(2))}</p>
                          <p className="hint">
                            运费 ¥{money(row.myPayFreight)} + 服务费 ¥{money(row.myPayPlatform)}
                          </p>
                        </>
                      ) : (
                        "-"
                      )}
                    </TD>
                    <TD className="text-xs">
                      {row.insurance ? (
                        <>
                          <p className="font-mono">{row.insurance.policyNo}</p>
                          <a
                            href={`/api/insurance/${row.id}/policy`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-primary hover:underline"
                          >
                            查看保单
                          </a>
                        </>
                      ) : (
                        "-"
                      )}
                    </TD>
                    <TD className="text-xs">{formatDateTime(row.createdAt)}</TD>
                    <TD>
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/orders/${row.id}`}>查看</Link>
                      </Button>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </TableWrap>
      )}
    </div>
  );
}
