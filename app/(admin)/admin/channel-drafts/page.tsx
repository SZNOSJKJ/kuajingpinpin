"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { formatDateTime, DRAFT_STATUS_LABELS } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, Alert, Empty, Spinner, Dialog } from "@/components/ui/misc";
import { Badge, StatusBadge } from "@/components/ui/badge";

interface Draft {
  id: string;
  priceListId: string;
  forwarderName: unknown;
  name: string | null;
  countryName: unknown;
  divisor: string | null;
  transitDays: string | null;
  priceTiers: unknown;
  validFrom: string | null;
  validTo: string | null;
  fieldConfidence: unknown;
  sourceRefs: unknown;
  fingerprint: string;
  sensitiveAllowed: unknown;
  riskFlag: string | null;
  status: string;
  rejectReason: string | null;
  confirmedAt: string | null;
  priceList: { id: string; filePath: string; status: string; source: string; createdAt: string };
}
interface Option {
  id: string;
  name: string;
}
interface CountryOption {
  id: string;
  nameCn: string;
}

function matchedName(value: unknown): string | null {
  if (value && typeof value === "object" && "raw" in value) {
    const raw = (value as { raw?: unknown }).raw;
    return typeof raw === "string" ? raw : null;
  }
  return typeof value === "string" ? value : null;
}
function matchedId(value: unknown): string | null {
  if (value && typeof value === "object" && "matchedId" in value) {
    const id = (value as { matchedId?: unknown }).matchedId;
    return typeof id === "string" ? id : null;
  }
  return null;
}

export default function ChannelDraftsPage() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [forwarders, setForwarders] = useState<Option[]>([]);
  const [countries, setCountries] = useState<CountryOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Draft | null>(null);
  const [rejecting, setRejecting] = useState<Draft | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ forwarderId: "", countryId: "", name: "", divisor: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [draftData, forwarderData, countryData] = await Promise.all([
        apiFetch<Draft[]>("/api/channel-drafts"),
        apiFetch<{ id: string; name: string; status: string }[]>("/api/forwarders"),
        apiFetch<CountryOption[]>("/api/countries"),
      ]);
      setDrafts(draftData);
      setForwarders(forwarderData.filter((item) => item.status === "APPROVED").map((item) => ({ id: item.id, name: item.name })));
      setCountries(countryData);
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

  function openConfirm(draft: Draft) {
    setConfirming(draft);
    setForm({
      forwarderId: matchedId(draft.forwarderName) ?? "",
      countryId: matchedId(draft.countryName) ?? "",
      name: draft.name ?? "",
      divisor: draft.divisor ? String(Number(draft.divisor)) : "",
    });
  }

  async function confirmDraft() {
    if (!confirming) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/channel-drafts/${confirming.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({
          forwarderId: form.forwarderId || undefined,
          countryId: form.countryId || undefined,
          name: form.name || undefined,
          divisor: form.divisor ? Number(form.divisor) : undefined,
        }),
      });
      setNotice("渠道草案已确认，正式渠道已创建/更新并启用");
      setConfirming(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function rejectDraft() {
    if (!rejecting) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/channel-drafts/${rejecting.id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason }),
      });
      setNotice("渠道草案已驳回");
      setRejecting(null);
      setRejectReason("");
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">渠道草案</h1>
        <p className="hint mt-1">草案绝不自动激活，必须人工确认后才会创建或更新正式渠道</p>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> 加载中…
        </div>
      ) : drafts.length === 0 ? (
        <Empty>暂无渠道草案</Empty>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {drafts.map((draft) => (
            <Card key={draft.id}>
              <CardHeader className="flex-row items-start justify-between space-y-0">
                <div>
                  <CardTitle className="text-sm">{draft.name ?? matchedName(draft.forwarderName) ?? "未命名渠道"}</CardTitle>
                  <CardDescription>
                    货代 {matchedName(draft.forwarderName) ?? "未识别"} · 目的国 {matchedName(draft.countryName) ?? "未识别"}
                  </CardDescription>
                </div>
                <StatusBadge status={draft.status} label={DRAFT_STATUS_LABELS[draft.status] ?? draft.status} />
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <p>
                    <span className="hint">计抛系数：</span>
                    {draft.divisor ?? "缺失"}
                  </p>
                  <p>
                    <span className="hint">参考时效：</span>
                    {draft.transitDays ?? "-"}
                  </p>
                  <p>
                    <span className="hint">有效期：</span>
                    {draft.validFrom ? formatDateTime(draft.validFrom) : "-"} ~{" "}
                    {draft.validTo ? formatDateTime(draft.validTo) : "-"}
                  </p>
                  <p className="font-mono text-[10px] text-muted-foreground">指纹 {draft.fingerprint.slice(0, 12)}…</p>
                </div>

                {draft.priceTiers ? (
                  <pre className="max-h-32 overflow-auto rounded-lg bg-muted/60 p-3 text-xs">
                    {JSON.stringify(draft.priceTiers, null, 2)}
                  </pre>
                ) : (
                  <Alert tone="warning">价格档位缺失，确认前需人工补全（可在通过价格表后创建渠道）</Alert>
                )}

                {draft.riskFlag ? (
                  <Alert tone="warning">
                    <span className="flex items-center gap-2">
                      <Badge tone="warning">风险</Badge>
                      {draft.riskFlag}
                    </span>
                  </Alert>
                ) : null}

                {draft.rejectReason ? <p className="hint">驳回原因：{draft.rejectReason}</p> : null}
                {draft.confirmedAt ? <p className="hint">确认时间：{formatDateTime(draft.confirmedAt)}</p> : null}

                {draft.status === "DRAFT" || draft.status === "NEEDS_REVIEW" ? (
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="outline"
                      onClick={() => {
                        setRejecting(draft);
                        setRejectReason("");
                      }}
                    >
                      驳回
                    </Button>
                    <Button onClick={() => openConfirm(draft)}>确认并启用渠道</Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={Boolean(confirming)}
        title="确认渠道草案"
        onClose={() => setConfirming(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirming(null)}>
              取消
            </Button>
            <Button disabled={busy || !form.forwarderId || !form.countryId || !form.name} onClick={confirmDraft}>
              {busy ? "提交中…" : "确认"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="货代">
            <Select
              value={form.forwarderId}
              onChange={(event) => setForm((prev) => ({ ...prev, forwarderId: event.target.value }))}
            >
              <option value="">请选择</option>
              {forwarders.map((forwarder) => (
                <option key={forwarder.id} value={forwarder.id}>
                  {forwarder.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="目的国">
            <Select
              value={form.countryId}
              onChange={(event) => setForm((prev) => ({ ...prev, countryId: event.target.value }))}
            >
              <option value="">请选择</option>
              {countries.map((country) => (
                <option key={country.id} value={country.id}>
                  {country.nameCn}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="渠道名称">
              <Input value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} />
            </Field>
            <Field label="计抛系数">
              <Input
                type="number"
                value={form.divisor}
                onChange={(event) => setForm((prev) => ({ ...prev, divisor: event.target.value }))}
              />
            </Field>
          </div>
          {confirming?.riskFlag ? (
            <Alert tone="danger">
              该渠道声明可接敏感货（{confirming.riskFlag}）。平台一期不承接敏感货，此类草案不允许激活，请驳回。
            </Alert>
          ) : null}
          <Alert tone="info">确认后将按名称+货代+国家 upsert 渠道并启用，同时把价格表关联到该渠道。</Alert>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(rejecting)}
        title="驳回渠道草案"
        onClose={() => setRejecting(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setRejecting(null)}>
              取消
            </Button>
            <Button variant="destructive" disabled={busy || rejectReason.trim().length < 2} onClick={rejectDraft}>
              {busy ? "提交中…" : "确认驳回"}
            </Button>
          </>
        }
      >
        <Field label="驳回原因">
          <Input value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} placeholder="至少 2 个字" />
        </Field>
      </Dialog>
    </div>
  );
}
