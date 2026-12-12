"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, errorMessage, ApiClientError } from "@/lib/client";
import { kg, money } from "@/lib/utils";
import { formatDateTime, MATCH_STATUS_LABELS, PAYMENT_STATUS_LABELS, PAYMENT_TYPE_LABELS } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Stat } from "@/components/ui/card";
import { Alert, Empty, Spinner, Dialog } from "@/components/ui/misc";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";

interface MatchView {
  id: string;
  code: string;
  status: string;
  createdAt: string;
  arrivedAt: string | null;
  savingChargeKg: string | null;
  savingTotal: string;
  platformFee: string;
  freightTotal: string;
  paymentDeadline: string | null;
  unitPrice: string | null;
  parties: {
    userId: string;
    company: string | null;
    isMe: boolean;
    shipmentId: string;
    productName?: string;
    shipment: { chargeableKg: string; grossWeightKg: string; volumeWeightKg: string; pieces: number };
    confirmedAt: string | null;
    originalFreight: string;
    netSaving: string;
    payFreight: string;
    payPlatform: string;
    payments: { id: string; type: string; amount: string; status: string; paidAt: string | null }[];
  }[];
  feeSnapshot: { payload: unknown; formula: Record<string, unknown>; createdAt: string } | null;
  insurance: {
    id: string;
    policyNo: string;
    amount: string;
    startAt: string;
    endAt: string;
    insurerName: string;
    coverage: string;
    status: string;
    hasFile: boolean;
    fileSource: string | null;
  } | null;
  tracking: { count: number; outOfOrder: number };
  canConfirm: boolean;
  myConfirmed: boolean;
}
interface FeeView {
  totals: { freightTotal: string; platformFee: string; savingTotal: string; lastMileTotal: string };
  parties: { userId: string; company: string | null; isMe: boolean; originalFreight: string; netSaving: string; payFreight: string; payPlatform: string; lastMileFee: string | null }[];
  payments: {
    id: string;
    userId: string;
    type: string;
    amount: string;
    status: string;
    isMe: boolean;
    paidAt: string | null;
    proofUrl: string | null;
    bankRef: string | null;
    rejectReason: string | null;
    submittedAt: string | null;
  }[];
  payee: { name: string | null; account: string | null; bank: string | null; note: string | null; configured: boolean };
}
interface TrackingView {
  arrivedAt: string | null;
  pickupDeadline: string | null;
  lockedForPickup: boolean;
  nodes: { node: string; label: string }[];
  events: {
    id: string;
    node: string;
    label: string;
    occurredAt: string;
    location: string | null;
    source: string;
    outOfOrder?: boolean;
  }[];
}

export function MatchDetail({ matchId }: { matchId: string }) {
  const router = useRouter();
  const [match, setMatch] = useState<MatchView | null>(null);
  const [fees, setFees] = useState<FeeView | null>(null);
  const [tracking, setTracking] = useState<TrackingView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatSubject, setChatSubject] = useState("拼单问题咨询");
  const [chatSkill, setChatSkill] = useState("GENERAL");
  const [proofTarget, setProofTarget] = useState<FeeView["payments"][number] | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofBankRef, setProofBankRef] = useState("");
  const [proofError, setProofError] = useState<string | null>(null);
  const [proofBusy, setProofBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [matchData, feeData, trackingData] = await Promise.all([
        apiFetch<MatchView>(`/api/matches/${matchId}`),
        apiFetch<FeeView>(`/api/fees/${matchId}`),
        apiFetch<TrackingView>(`/api/tracking/${matchId}`),
      ]);
      setMatch(matchData);
      setFees(feeData);
      setTracking(trackingData);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function confirm() {
    setBusy("confirm");
    setActionError(null);
    try {
      await apiFetch(`/api/matches/${matchId}/confirm`, { method: "POST" });
      await load();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function openProof(payment: FeeView["payments"][number]) {
    setProofTarget(payment);
    setProofFile(null);
    setProofBankRef(payment.bankRef ?? "");
    setProofError(null);
  }

  async function submitProof() {
    if (!proofTarget) return;
    if (!proofFile && !proofBankRef.trim()) {
      setProofError("请上传付款回单图片，或填写银行流水号");
      return;
    }
    setProofBusy(true);
    setProofError(null);
    try {
      const form = new FormData();
      if (proofFile) form.append("file", proofFile);
      if (proofBankRef.trim()) form.append("bankRef", proofBankRef.trim());
      await apiFetch(`/api/payments/${proofTarget.id}/proof`, { method: "POST", body: form });
      setProofTarget(null);
      setProofFile(null);
      setProofBankRef("");
      await load();
    } catch (err) {
      setProofError(errorMessage(err));
    } finally {
      setProofBusy(false);
    }
  }

  async function contactSupport() {
    setBusy("chat");
    setActionError(null);
    try {
      const result = await apiFetch<{ conversation: { id: string } }>("/api/conversations", {
        method: "POST",
        body: JSON.stringify({ subject: chatSubject, matchId, skillTag: chatSkill }),
      });
      router.push(`/chat?c=${result.conversation.id}`);
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err.message);
      else setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <div className="page-shell flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner /> 加载拼单…
      </div>
    );
  }
  if (error || !match) {
    return (
      <div className="page-shell">
        <Alert tone="danger">{error ?? "拼单不存在"}</Alert>
      </div>
    );
  }

  const myParty = match.parties.find((party) => party.isMe);
  const lastMileByUser = new Map(
    (fees?.parties ?? []).map((party) => [party.userId, party.lastMileFee] as const),
  );
  const myUnpaidPlatform = fees?.payments.find(
    (payment) => payment.isMe && payment.type === "PLATFORM_FEE" && payment.status === "UNPAID",
  );

  return (
    <div className="page-shell space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-xs text-muted-foreground">{match.code}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">拼单详情</h1>
          <p className="hint mt-1">创建于 {formatDateTime(match.createdAt)}</p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={match.status} label={MATCH_STATUS_LABELS[match.status] ?? match.status} />
          <Button variant="outline" size="sm" onClick={() => setChatOpen(true)}>
            联系客服
          </Button>
        </div>
      </div>

      {actionError ? <Alert tone="danger">{actionError}</Alert> : null}

      {match.status === "APPLYING" ? (
        <Alert tone={match.canConfirm ? "warning" : "info"}>
          {match.canConfirm ? (
            <span className="flex flex-wrap items-center justify-between gap-2">
              双方确认后即成立拼单并自动生成费用单与保单，请确认计费结果无误。
              <Button size="sm" disabled={busy === "confirm"} onClick={confirm}>
                {busy === "confirm" ? "确认中…" : "确认拼单"}
              </Button>
            </span>
          ) : (
            "等待双方确认，双方各确认一次后拼单成立。"
          )}
        </Alert>
      ) : null}

      {match.status === "FEE_PENDING" ? (
        <Alert tone="warning">
          {match.paymentDeadline
            ? `拼单已成立，请在 ${formatDateTime(match.paymentDeadline)} 前完成运费与平台服务费支付（提交回单或到账）；超时未支付拼单将自动失败，货件退回待拼单。`
            : "拼单已成立：货代运费与平台服务费已同时生成应付，请尽快完成支付。"}
        </Alert>
      ) : null}
      {match.status === "CANCELLED" ? (
        <Alert tone="danger">该拼单因支付超时已失败，货件已退回待拼单，可重新发起拼单；已支付款项按支付单状态退款。</Alert>
      ) : null}
      {match.status === "FEE_PAID" ? (
        <Alert tone="success">费用已结清，拼单可进入发运 / 运输环节。</Alert>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="节约总额 S" value={`¥${money(match.savingTotal)}`} hint={`计费重节约 ${kg(match.savingChargeKg)}`} />
        <Stat label="平台服务费 P" value={`¥${money(match.platformFee)}`} hint="节约额 × 30%" />
        <Stat
          label="我的净节约"
          value={myParty ? `¥${money(myParty.netSaving)}` : "-"}
          hint="节约额 × 70% ÷ 2"
        />
        <Stat
          label="我应付合计"
          value={myParty ? `¥${money(myParty.payFreight)}` : "-"}
          hint={myParty ? `含平台服务费 ¥${money(myParty.payPlatform)}` : undefined}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>拼单双方</CardTitle>
          <CardDescription>对方企业名称与品名均不展示，品名固定为「普通货物」</CardDescription>
        </CardHeader>
        <CardContent>
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>卖家</TH>
                  <TH>货件</TH>
                  <TH>计费重</TH>
                  <TH>原运费</TH>
                  <TH>净节约</TH>
                  <TH>付货代</TH>
                  <TH>付平台</TH>
                  <TH>尾程派送费</TH>
                  <TH>确认</TH>
                </TR>
              </THead>
              <TBody>
                {match.parties.map((party) => (
                  <TR key={party.userId}>
                    <TD>
                      {party.isMe ? (
                        party.company ?? "未命名企业"
                      ) : (
                        <span className="text-muted-foreground">拼单对方</span>
                      )}
                      {party.isMe ? <Badge className="ml-2" tone="info">我</Badge> : null}
                    </TD>
                    <TD className="text-xs">
                      <p>{party.isMe && party.productName ? party.productName : "普通货物"}</p>
                      <p className="hint">
                        {party.shipment.pieces} 件 · 实重 {kg(party.shipment.grossWeightKg)} · 体积重 {kg(party.shipment.volumeWeightKg)}
                      </p>
                    </TD>
                    <TD className="tabular-nums">{kg(party.shipment.chargeableKg)}</TD>
                    <TD className="tabular-nums">¥{money(party.originalFreight)}</TD>
                    <TD className="tabular-nums text-emerald-700">¥{money(party.netSaving)}</TD>
                    <TD className="tabular-nums">¥{money(party.payFreight)}</TD>
                    <TD className="tabular-nums">¥{money(party.payPlatform)}</TD>
                    <TD className="tabular-nums">
                      {lastMileByUser.get(party.userId)
                        ? `¥${money(lastMileByUser.get(party.userId)!)}`
                        : "-"}
                    </TD>
                    <TD className="text-xs">
                      {party.confirmedAt ? <Badge tone="success">已确认</Badge> : <Badge tone="warning">待确认</Badge>}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>费用与支付</CardTitle>
          <CardDescription>
            应付货代合计 ¥{money(match.freightTotal)}，平台服务费合计 ¥{money(match.platformFee)}
            {fees && Number(fees.totals.lastMileTotal) > 0
              ? `，尾程派送费合计 ¥${money(fees.totals.lastMileTotal)}`
              : ""}
            ；费用均在拼单成立时生成应付，尾程由平台统一派送
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {fees && fees.payments.length > 0 ? (
            <>
              <TableWrap>
                <Table>
                  <THead>
                    <TR>
                      <TH>类型</TH>
                      <TH>金额</TH>
                      <TH>状态</TH>
                      <TH>提交 / 到账</TH>
                      <TH />
                    </TR>
                  </THead>
                  <TBody>
                    {fees.payments.map((payment) => (
                      <TR key={payment.id}>
                        <TD>
                          {PAYMENT_TYPE_LABELS[payment.type] ?? payment.type}
                          {payment.isMe ? <Badge className="ml-2" tone="muted">我</Badge> : null}
                        </TD>
                        <TD className="tabular-nums">¥{money(payment.amount)}</TD>
                        <TD>
                          <StatusBadge
                            status={payment.status}
                            label={PAYMENT_STATUS_LABELS[payment.status] ?? payment.status}
                          />
                          {payment.bankRef ? <p className="hint mt-1">流水号 {payment.bankRef}</p> : null}
                          {payment.status === "REFUNDING" ? (
                            <p className="mt-1 text-xs text-amber-700">拼单已取消，等待平台退款</p>
                          ) : null}
                          {payment.status === "REFUNDED" ? (
                            <p className="mt-1 text-xs text-muted-foreground">退款已完成，如使用抵用券已返还</p>
                          ) : null}
                          {payment.rejectReason ? (
                            <p className="mt-1 text-xs text-red-600">驳回原因：{payment.rejectReason}</p>
                          ) : null}
                        </TD>
                        <TD className="text-xs">
                          {payment.paidAt
                            ? `到账 ${formatDateTime(payment.paidAt)}`
                            : payment.submittedAt
                              ? `提交 ${formatDateTime(payment.submittedAt)}`
                              : "-"}
                          {payment.proofUrl ? (
                            <a
                              className="ml-2 underline"
                              href={payment.proofUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              查看回单
                            </a>
                          ) : null}
                        </TD>
                        <TD>
                          {payment.isMe && payment.status === "UNPAID" ? (
                            <Button size="sm" onClick={() => openProof(payment)}>
                              {payment.type === "FREIGHT" ? "上传付款凭证" : "上传转账回单"}
                            </Button>
                          ) : payment.isMe && (payment.status === "SUCCESS" || payment.status === "PENDING_CONFIRM") ? (
                            <span className="text-xs text-muted-foreground">已提交，待平台核销</span>
                          ) : null}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TableWrap>

              {myUnpaidPlatform ? (
                <div className="rounded-lg border bg-muted/40 p-4 text-sm">
                  <p className="font-medium">平台服务费转账指引</p>
                  {fees.payee.configured ? (
                    <div className="mt-2 grid gap-1 sm:grid-cols-3">
                      <p>户名：{fees.payee.name}</p>
                      <p>账号：{fees.payee.account}</p>
                      <p>开户行：{fees.payee.bank}</p>
                    </div>
                  ) : (
                    <p className="mt-2 text-amber-700">平台收款账户尚未配置，请联系客服获取对公账户信息。</p>
                  )}
                  {fees.payee.note ? <p className="hint mt-1">{fees.payee.note}</p> : null}
                  <p className="hint mt-2">
                    转账备注请填写：拼单号 {match.code} + 支付单号后 6 位 {myUnpaidPlatform.id.slice(-6)}。
                    转账后上传回单，平台核销后状态更新为已到账。
                  </p>
                </div>
              ) : null}

              <p className="hint">
                货代运费与平台服务费均在拼单成立时生成应付；两笔付清核销前不可发运。运费请直接支付给承运货代并上传凭证，平台服务费转入平台监管账户。
              </p>
            </>
          ) : (
            <Empty>双方确认后生成费用单</Empty>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>物流轨迹</CardTitle>
            <CardDescription>
              共 {tracking?.events.length ?? 0} 条节点
              {match.arrivedAt ? ` · 到港 ${formatDateTime(match.arrivedAt)}` : ""}
              {tracking?.lockedForPickup
                ? " · 已超 48 小时锁仓"
                : tracking?.pickupDeadline
                  ? ` · 提货截止 ${formatDateTime(tracking.pickupDeadline)}`
                  : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!tracking || tracking.events.length === 0 ? (
              <Empty>暂无轨迹</Empty>
            ) : (
              <ol className="space-y-3">
                {tracking.events.map((event) => (
                  <li key={event.id} className="flex gap-3">
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                        event.outOfOrder ? "bg-red-500" : "bg-primary"
                      }`}
                    />
                    <div>
                      <p className={`flex items-center gap-2 text-sm font-medium ${event.outOfOrder ? "text-red-600" : ""}`}>
                        {event.label}
                        {event.source === "MANUAL" ? <Badge tone="warning">人工</Badge> : null}
                        {event.outOfOrder ? <Badge tone="danger">乱序</Badge> : null}
                      </p>
                      <p className="hint">
                        {formatDateTime(event.occurredAt)}
                        {event.location ? ` · ${event.location}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>保单</CardTitle>
            <CardDescription>拼单成立即投保，支持在线查看与下载原件</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {match.insurance ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="hint">保单号</p>
                    <p className="font-mono text-xs">{match.insurance.policyNo}</p>
                  </div>
                  <div>
                    <p className="hint">保额</p>
                    <p className="font-medium tabular-nums">¥{money(match.insurance.amount)}</p>
                  </div>
                  <div>
                    <p className="hint">承保期间</p>
                    <p className="text-xs">
                      {formatDateTime(match.insurance.startAt)} 起
                    </p>
                  </div>
                  <div>
                    <p className="hint">状态</p>
                    <StatusBadge status={match.insurance.status} />
                  </div>
                </div>
                <div className="rounded-lg bg-muted/60 p-3 text-xs leading-relaxed text-muted-foreground">
                  {match.insurance.coverage}
                </div>
                <Button
                  variant="outline"
                  onClick={() => window.open(`/api/insurance/${matchId}/policy`, "_blank")}
                >
                  {match.insurance.hasFile ? "下载保单原件" : "获取保单原件"}
                </Button>
                <p className="hint">原件由平台自动取件；如超 24 小时未取到，客服可人工上传。</p>
              </>
            ) : (
              <Empty>拼单成立后自动生成保单</Empty>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog
        open={chatOpen}
        title="联系客服"
        onClose={() => setChatOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setChatOpen(false)}>
              取消
            </Button>
            <Button disabled={busy === "chat"} onClick={contactSupport}>
              {busy === "chat" ? "创建中…" : "发起会话"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <p className="hint mb-1">咨询主题</p>
            <input
              className="h-10 w-full rounded-md border px-3 text-sm"
              value={chatSubject}
              onChange={(event) => setChatSubject(event.target.value)}
            />
          </div>
          <div>
            <p className="hint mb-1">问题类型</p>
            <select
              className="h-10 w-full rounded-md border px-3 text-sm"
              value={chatSkill}
              onChange={(event) => setChatSkill(event.target.value)}
            >
              <option value="GENERAL">综合</option>
              <option value="FEES">费用</option>
              <option value="LOGISTICS">物流</option>
              <option value="INSURANCE">保险</option>
            </select>
          </div>
          <p className="hint">系统将按客服负载、是否服务过你、今日派单公平度自动分配。</p>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(proofTarget)}
        title="上传付款回单"
        onClose={() => {
          if (!proofBusy) setProofTarget(null);
        }}
        footer={
          <>
            <Button variant="outline" disabled={proofBusy} onClick={() => setProofTarget(null)}>
              取消
            </Button>
            <Button disabled={proofBusy} onClick={submitProof}>
              {proofBusy ? "提交中…" : "提交核销"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {proofTarget ? (
            <p className="hint">
              {PAYMENT_TYPE_LABELS[proofTarget.type] ?? proofTarget.type} · ¥{money(proofTarget.amount)}
            </p>
          ) : null}
          <p className="hint">
            {proofTarget?.type === "FREIGHT"
              ? "货代运费请直接支付给承运货代，上传付款凭证供平台留档与核验。"
              : "请按上方平台收款账户完成对公转账，备注拼单号与支付单号，上传回单后由平台核销。"}
          </p>
          <div>
            <p className="hint mb-1">银行流水号（可选）</p>
            <input
              className="h-10 w-full rounded-md border px-3 text-sm"
              value={proofBankRef}
              onChange={(event) => setProofBankRef(event.target.value)}
              placeholder="如：2026120100012345"
            />
          </div>
          <div>
            <p className="hint mb-1">回单 / 凭证（JPG、PNG、WEBP、PDF，≤10MB）</p>
            <input
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.pdf"
              className="block w-full text-sm"
              onChange={(event) => setProofFile(event.target.files?.[0] ?? null)}
            />
            {proofFile ? <p className="hint mt-1">已选择：{proofFile.name}</p> : null}
          </div>
          {proofError ? <Alert tone="danger">{proofError}</Alert> : null}
        </div>
      </Dialog>
    </div>
  );
}
