"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { money } from "@/lib/utils";
import {
  AUDIT_RESULT_LABELS,
  AUDIT_TRIGGER_LABELS,
  PENALTY_STATUS_LABELS,
  PENALTY_TYPE_LABELS,
  formatDateTime,
} from "@/lib/constants";
import { Alert, Empty, Spinner } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface PoolItem {
  shipmentId: string;
  matchId: string;
  matchCode: string;
  matchStatus: string;
  seller: string;
  channelName: string;
  declared: string;
  reference: string;
  delta: string;
  devRate: string;
  direction: "LOW" | "HIGH" | "MATCH";
}

interface AuditItem {
  id: string;
  shipmentId: string;
  matchCode: string | null;
  seller: string;
  channelName: string;
  declared: string;
  reference: string;
  delta: string;
  devRate: string;
  direction: "LOW" | "HIGH" | "MATCH";
  trigger: string;
  result: string;
  reason: string | null;
  evidenceUrls: string[];
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

interface PenaltyItem {
  id: string;
  matchCode: string;
  seller: string;
  type: string;
  basis: string;
  baseAmount: string;
  multiplier: string;
  amount: string;
  status: string;
  note: string | null;
  appealDeadline: string;
  canAppeal: boolean;
}

interface JudgeSummary {
  declaredSplit: { S: string; P: string; R: string };
  realSplit: { S: string; P: string; R: string };
  platformShortfall: string;
  penaltyTotal: string;
  compensationTotal: string;
  note: string;
}

function directionText(direction: string, delta: string) {
  if (direction === "LOW") return <span className="text-red-600">虚报低 ¥{money(delta)}</span>;
  if (direction === "HIGH") return <span className="text-amber-600">虚报高 ¥{money(delta)}</span>;
  return <span className="text-muted-foreground">与参考一致</span>;
}

function resultTone(result: string) {
  if (result === "FALSE") return "danger" as const;
  if (result === "SUSPECT") return "warning" as const;
  if (result === "PASS") return "success" as const;
  return "muted" as const;
}

function penaltyTone(status: string) {
  if (status === "PAID") return "success" as const;
  if (status === "WAIVED") return "muted" as const;
  if (status === "APPEALING") return "info" as const;
  return "warning" as const;
}

export default function AdminPriceAuditsPage() {
  const [pool, setPool] = useState<PoolItem[]>([]);
  const [audits, setAudits] = useState<AuditItem[]>([]);
  const [penalties, setPenalties] = useState<PenaltyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [judging, setJudging] = useState<AuditItem | null>(null);
  const [judgeResult, setJudgeResult] = useState<"PASS" | "SUSPECT" | "FALSE">("PASS");
  const [judgeReason, setJudgeReason] = useState("");
  const [judgeEvidence, setJudgeEvidence] = useState("");
  const [summary, setSummary] = useState<JudgeSummary | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [poolRes, auditRes, penaltyRes] = await Promise.all([
        apiFetch<{ items: PoolItem[] }>("/api/admin/price-audits/pool"),
        apiFetch<{ items: AuditItem[] }>("/api/admin/price-audits"),
        apiFetch<{ items: PenaltyItem[] }>("/api/admin/penalties"),
      ]);
      setPool(poolRes.items);
      setAudits(auditRes.items);
      setPenalties(penaltyRes.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createAudit(item: PoolItem) {
    setBusy(item.shipmentId);
    try {
      await apiFetch("/api/admin/price-audits", {
        method: "POST",
        body: JSON.stringify({ shipmentId: item.shipmentId, trigger: "SPOT_CHECK" }),
      });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function openJudge(audit: AuditItem) {
    setJudging(audit);
    setJudgeResult("PASS");
    setJudgeReason("");
    setJudgeEvidence("");
    setSummary(null);
  }

  async function submitJudge() {
    if (!judging) return;
    setBusy(judging.id);
    try {
      const evidenceUrls = judgeEvidence
        .split(/\s+/)
        .map((item) => item.trim())
        .filter(Boolean);
      const res = await apiFetch<{ summary: JudgeSummary | null }>(
        `/api/admin/price-audits/${judging.id}/judge`,
        {
          method: "PATCH",
          body: JSON.stringify({
            result: judgeResult,
            reason: judgeReason,
            ...(evidenceUrls.length > 0 ? { evidenceUrls } : {}),
          }),
        },
      );
      setSummary(res.summary);
      setJudging(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">价格审核与虚报处罚</h1>
        <p className="hint mt-1">
          参考值 = 计费重 × 渠道单价；偏差率仅用于排序提示，判定必须填写依据，认定虚报后按 R1 口径追缴与赔付
        </p>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {summary ? (
        <Alert tone="warning">
          <p className="font-medium">已按真实原运费重算</p>
          <p className="mt-1 text-xs">
            填报 S ¥{money(summary.declaredSplit.S)} / P ¥{money(summary.declaredSplit.P)} → 真实 S ¥
            {money(summary.realSplit.S)} / P ¥{money(summary.realSplit.P)}；平台少收 ¥
            {money(summary.platformShortfall)}；罚金合计 ¥{money(summary.penaltyTotal)}，赔付合计 ¥
            {money(summary.compensationTotal)}。{summary.note}
          </p>
        </Alert>
      ) : null}

      {loading ? (
        <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
          <Spinner /> 加载中…
        </div>
      ) : (
        <Tabs defaultValue="pool">
          <TabsList>
            <TabsTrigger value="pool">待抽查池（{pool.length}）</TabsTrigger>
            <TabsTrigger value="audits">抽查记录（{audits.length}）</TabsTrigger>
            <TabsTrigger value="penalties">罚单（{penalties.length}）</TabsTrigger>
          </TabsList>

          <TabsContent value="pool" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle>待抽查池</CardTitle>
                <CardDescription>已成立拼单中尚未建立抽查记录的货件，按偏差率倒序</CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                {pool.length === 0 ? (
                  <Empty>暂无待抽查货件</Empty>
                ) : (
                  <TableWrap>
                    <Table>
                      <THead>
                        <TR>
                          <TH>拼单号</TH>
                          <TH>卖家</TH>
                          <TH>渠道</TH>
                          <TH>申报原运费</TH>
                          <TH>参考值</TH>
                          <TH>偏差</TH>
                          <TH>偏差率</TH>
                          <TH />
                        </TR>
                      </THead>
                      <TBody>
                        {pool.map((item) => (
                          <TR key={item.shipmentId}>
                            <TD className="font-mono text-xs">{item.matchCode}</TD>
                            <TD className="max-w-[180px] truncate text-xs">{item.seller}</TD>
                            <TD className="text-xs">{item.channelName}</TD>
                            <TD className="tabular-nums">¥{money(item.declared)}</TD>
                            <TD className="tabular-nums">¥{money(item.reference)}</TD>
                            <TD className="text-xs">{directionText(item.direction, item.delta)}</TD>
                            <TD className="tabular-nums text-xs">
                              {(Number(item.devRate) * 100).toFixed(1)}%
                            </TD>
                            <TD>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy === item.shipmentId}
                                onClick={() => void createAudit(item)}
                              >
                                {busy === item.shipmentId ? "创建中…" : "抽查"}
                              </Button>
                            </TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableWrap>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="audits" className="mt-4 space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>抽查记录</CardTitle>
                <CardDescription>判定结论、依据与价格表版本均留痕，已判定不可重复判定</CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                {audits.length === 0 ? (
                  <Empty>暂无抽查记录</Empty>
                ) : (
                  <TableWrap>
                    <Table>
                      <THead>
                        <TR>
                          <TH>拼单号 / 卖家</TH>
                          <TH>申报 / 参考</TH>
                          <TH>偏差率</TH>
                          <TH>触发</TH>
                          <TH>结论</TH>
                          <TH>审核人 / 时间</TH>
                          <TH />
                        </TR>
                      </THead>
                      <TBody>
                        {audits.map((audit) => (
                          <TR key={audit.id}>
                            <TD>
                              <p className="font-mono text-xs">{audit.matchCode ?? "-"}</p>
                              <p className="hint mt-0.5 max-w-[180px] truncate">{audit.seller}</p>
                            </TD>
                            <TD className="text-xs tabular-nums">
                              <p>¥{money(audit.declared)}</p>
                              <p className="hint">¥{money(audit.reference)}</p>
                            </TD>
                            <TD className="text-xs tabular-nums">
                              {(Number(audit.devRate) * 100).toFixed(1)}%
                              <p className="hint">{directionText(audit.direction, audit.delta)}</p>
                            </TD>
                            <TD className="text-xs">{AUDIT_TRIGGER_LABELS[audit.trigger] ?? audit.trigger}</TD>
                            <TD>
                              <Badge tone={resultTone(audit.result)}>
                                {AUDIT_RESULT_LABELS[audit.result] ?? audit.result}
                              </Badge>
                              {audit.reason ? (
                                <p className="hint mt-1 max-w-[160px] truncate">{audit.reason}</p>
                              ) : null}
                            </TD>
                            <TD className="text-xs">
                              {audit.reviewedAt ? (
                                <>
                                  <p>{audit.reviewedBy}</p>
                                  <p className="hint">{formatDateTime(audit.reviewedAt)}</p>
                                </>
                              ) : (
                                <span className="hint">待判定</span>
                              )}
                            </TD>
                            <TD>
                              {!audit.reviewedAt ? (
                                <Button size="sm" variant="outline" onClick={() => openJudge(audit)}>
                                  判定
                                </Button>
                              ) : null}
                            </TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableWrap>
                )}
              </CardContent>
            </Card>

            {judging ? (
              <Card>
                <CardHeader>
                  <CardTitle>判定：{judging.matchCode ?? judging.shipmentId}</CardTitle>
                  <CardDescription>
                    申报 ¥{money(judging.declared)} / 参考 ¥{money(judging.reference)}，偏差率{" "}
                    {(Number(judging.devRate) * 100).toFixed(1)}%
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm">
                      <span className="hint">判定结论</span>
                      <select
                        className="h-10 w-full rounded-md border px-3 text-sm"
                        value={judgeResult}
                        onChange={(event) =>
                          setJudgeResult(event.target.value as "PASS" | "SUSPECT" | "FALSE")
                        }
                      >
                        <option value="PASS">通过</option>
                        <option value="SUSPECT">存疑</option>
                        <option value="FALSE">认定虚报（生成罚单）</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span className="hint">依据材料链接（可选，多个用空格分隔）</span>
                      <input
                        className="h-10 w-full rounded-md border px-3 text-sm"
                        value={judgeEvidence}
                        onChange={(event) => setJudgeEvidence(event.target.value)}
                        placeholder="https://…"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1 text-sm">
                    <span className="hint">判定依据 / 理由（必填）</span>
                    <textarea
                      className="min-h-20 w-full rounded-md border p-3 text-sm"
                      value={judgeReason}
                      onChange={(event) => setJudgeReason(event.target.value)}
                      placeholder="例如：核对货代原始报价单与聊天记录，确认申报值低于真实报价 5000 元"
                    />
                  </label>
                  <div className="flex gap-2">
                    <Button disabled={busy === judging.id} onClick={() => void submitJudge()}>
                      {busy === judging.id ? "提交中…" : "提交判定"}
                    </Button>
                    <Button variant="outline" onClick={() => setJudging(null)}>
                      取消
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ) : null}
          </TabsContent>

          <TabsContent value="penalties" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle>罚单与赔付</CardTitle>
                <CardDescription>
                  违约金 = 2 × 不当获利；赔付 = min(未虚报方损失, 已收罚金)，申诉期 7 天内冻结执行
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                {penalties.length === 0 ? (
                  <Empty>暂无罚单</Empty>
                ) : (
                  <TableWrap>
                    <Table>
                      <THead>
                        <TR>
                          <TH>拼单号 / 卖家</TH>
                          <TH>类型</TH>
                          <TH>依据</TH>
                          <TH>基数</TH>
                          <TH>倍数</TH>
                          <TH>金额</TH>
                          <TH>状态</TH>
                          <TH>申诉截止</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {penalties.map((penalty) => (
                          <TR key={penalty.id}>
                            <TD>
                              <p className="font-mono text-xs">{penalty.matchCode}</p>
                              <p className="hint mt-0.5 max-w-[160px] truncate">{penalty.seller}</p>
                            </TD>
                            <TD className="text-xs">{PENALTY_TYPE_LABELS[penalty.type] ?? penalty.type}</TD>
                            <TD className="max-w-[220px] text-xs">
                              {penalty.basis}
                              {penalty.note ? <p className="hint mt-0.5">{penalty.note}</p> : null}
                            </TD>
                            <TD className="tabular-nums text-xs">¥{money(penalty.baseAmount)}</TD>
                            <TD className="tabular-nums text-xs">×{penalty.multiplier}</TD>
                            <TD className="tabular-nums font-medium">¥{money(penalty.amount)}</TD>
                            <TD>
                              <Badge tone={penaltyTone(penalty.status)}>
                                {PENALTY_STATUS_LABELS[penalty.status] ?? penalty.status}
                              </Badge>
                            </TD>
                            <TD className="text-xs">{formatDateTime(penalty.appealDeadline)}</TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableWrap>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
