"use client";

import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { money } from "@/lib/utils";
import { formatDateTime, MATCH_STATUS_LABELS } from "@/lib/constants";
import { Alert, Empty, Spinner } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Stat } from "@/components/ui/card";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { BarChart } from "@/components/dashboard/bar-chart";

interface PlatformDashboard {
  rangeDays: number;
  totals: {
    shipments: number;
    matchedShipments: number;
    matches: number;
    confirmedMatches: number;
    successRate: number;
    savingTotal: string;
    savingRate: number;
    originalFreightTotal: string;
    platformFee: string;
    forwarderShare: string;
    gmv: string;
    activeForwarders: number;
    insuranceCount: number;
    insuranceAmount: string;
    insuranceRecent: number;
    sensitiveBlocked: number;
    conversations: number;
    forcedAssign: number;
    avgFirstResponseSeconds: number | null;
  };
  trend: { label: string; matches: number; saving: string; platformFee: string; gmv: string }[];
  forwarderActivity: { id: string; name: string; matches: number; saving: string; platformFee: string }[];
  recentMatches: {
    id: string;
    code: string;
    status: string;
    savingTotal: string;
    platformFee: string;
    forwarderShare: string;
    createdAt: string;
    participants: string[];
    insurancePolicyNo: string | null;
  }[];
}

const RANGES = [7, 14, 30];

export default function AdminDashboardPage() {
  const [days, setDays] = useState(14);
  const [data, setData] = useState<PlatformDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const next = await apiFetch<PlatformDashboard>(`/api/admin/dashboard?days=${days}`);
        if (!cancelled) {
          setData(next);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [days]);

  const totals = data?.totals;

  return (
    <div className="page-shell space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">经营看板</h1>
          <p className="hint mt-1">
            拼单总数、成功率、平均节约率与服务费收入；金额取自结算字段（S / P / R），与费用单口径一致
          </p>
        </div>
        <div className="flex gap-1">
          {RANGES.map((range) => (
            <Button
              key={range}
              size="sm"
              variant={days === range ? "default" : "outline"}
              onClick={() => setDays(range)}
            >
              近 {range} 天
            </Button>
          ))}
        </div>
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
              label="拼单总数"
              value={totals.matches}
              hint={`已成立 ${totals.confirmedMatches} 单`}
            />
            <Stat
              label="拼单成功率"
              value={`${totals.successRate}%`}
              hint="已成立拼单 ÷ 全部拼单"
            />
            <Stat
              label="平均节约率"
              value={`${totals.savingRate}%`}
              hint={`S ÷ 原运费合计 ¥${money(totals.originalFreightTotal)}`}
            />
            <Stat
              label="服务费收入 P"
              value={`¥${money(totals.platformFee)}`}
              hint={`货代分成 R ¥${money(totals.forwarderShare)}`}
            />
            <Stat
              label="GMV（合并运费）"
              value={`¥${money(totals.gmv)}`}
              hint={`活跃货代 ${totals.activeForwarders} 家`}
            />
            <Stat
              label="累计节约 S"
              value={`¥${money(totals.savingTotal)}`}
              hint="平台 P 与货代 R 合计即 S（30% / 70%）"
            />
            <Stat
              label="保单"
              value={`${totals.insuranceCount} 笔`}
              hint={`保额 ¥${money(totals.insuranceAmount)} · 近 ${data.rangeDays} 天新增 ${totals.insuranceRecent}`}
            />
            <Stat
              label={`敏感货拦截（近 ${data.rangeDays} 天）`}
              value={totals.sensitiveBlocked}
              hint={`客服会话 ${totals.conversations} 个`}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>拼单数</CardTitle>
                <CardDescription>按创建日期聚合，含未成交</CardDescription>
              </CardHeader>
              <CardContent>
                <BarChart
                  data={data.trend.map((point) => ({ label: point.label, value: point.matches }))}
                  formatValue={(value) => `${value} 单`}
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>节约额 S</CardTitle>
                <CardDescription>已成立拼单的节约金额</CardDescription>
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
                <CardTitle>服务费收入 P</CardTitle>
                <CardDescription>已成立拼单的平台服务费</CardDescription>
              </CardHeader>
              <CardContent>
                <BarChart
                  data={data.trend.map((point) => ({ label: point.label, value: Number(point.platformFee) }))}
                  formatValue={(value) => `¥${money(value)}`}
                />
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>货代活跃度</CardTitle>
                <CardDescription>按已成立拼单数排序，展示前 5 家</CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                {data.forwarderActivity.length === 0 ? (
                  <Empty>暂无成交拼单</Empty>
                ) : (
                  <TableWrap>
                    <Table>
                      <THead>
                        <TR>
                          <TH>货代</TH>
                          <TH>成交拼单</TH>
                          <TH>节约 S</TH>
                          <TH>服务费 P</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {data.forwarderActivity.map((item) => (
                          <TR key={item.id}>
                            <TD className="text-xs">{item.name}</TD>
                            <TD className="tabular-nums">{item.matches}</TD>
                            <TD className="tabular-nums">¥{money(item.saving)}</TD>
                            <TD className="tabular-nums">¥{money(item.platformFee)}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableWrap>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>客服时效（近 {data.rangeDays} 天）</CardTitle>
                <CardDescription>排队超 90 秒提醒、超 180 秒自动指派</CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="grid grid-cols-3 gap-3">
                  <Stat label="会话量" value={totals.conversations} />
                  <Stat
                    label="平均首次响应"
                    value={
                      totals.avgFirstResponseSeconds === null
                        ? "-"
                        : `${totals.avgFirstResponseSeconds}s`
                    }
                  />
                  <Stat label="超时强制派单" value={totals.forcedAssign} />
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>最近拼单</CardTitle>
              <CardDescription>按创建时间倒序，展示最新 6 单</CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              {data.recentMatches.length === 0 ? (
                <Empty>暂无拼单记录</Empty>
              ) : (
                <TableWrap>
                  <Table>
                    <THead>
                      <TR>
                        <TH>拼单号</TH>
                        <TH>参与方</TH>
                        <TH>状态</TH>
                        <TH>节约 S</TH>
                        <TH>平台 P</TH>
                        <TH>货代 R</TH>
                        <TH>保单号</TH>
                        <TH>创建时间</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {data.recentMatches.map((match) => (
                        <TR key={match.id}>
                          <TD className="font-mono text-xs">{match.code}</TD>
                          <TD className="max-w-[220px] text-xs">
                            {match.participants.length > 0 ? match.participants.join(" / ") : "-"}
                          </TD>
                          <TD>
                            <StatusBadge
                              status={match.status}
                              label={MATCH_STATUS_LABELS[match.status] ?? match.status}
                            />
                          </TD>
                          <TD className="tabular-nums">¥{money(match.savingTotal)}</TD>
                          <TD className="tabular-nums">¥{money(match.platformFee)}</TD>
                          <TD className="tabular-nums">¥{money(match.forwarderShare)}</TD>
                          <TD className="text-xs">
                            {match.insurancePolicyNo ? (
                              <>
                                <p className="font-mono">{match.insurancePolicyNo}</p>
                                <a
                                  href={`/api/insurance/${match.id}/policy`}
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
                          <TD className="text-xs">{formatDateTime(match.createdAt)}</TD>
                        </TR>
                      ))}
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
