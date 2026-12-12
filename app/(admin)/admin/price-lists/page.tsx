"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, errorMessage } from "@/lib/client";
import { formatDateTime } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, Alert, Empty, Spinner, Dialog } from "@/components/ui/misc";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";

interface PriceListRow {
  id: string;
  filePath: string;
  source: string;
  parseStatus: string;
  status: string;
  version: number;
  effectiveAt: string;
  createdAt: string;
  channel: { id: string; name: string; active: boolean } | null;
  drafts: { id: string; name: string | null; status: string; riskFlag: string | null; fingerprint: string }[];
  parsedJson: unknown;
}
interface Channel {
  id: string;
  name: string;
  forwarderName: string;
  countryName: string;
}

export default function PriceListReviewPage() {
  const [rows, setRows] = useState<PriceListRow[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [review, setReview] = useState<{ row: PriceListRow; action: "APPROVE" | "REJECT" } | null>(null);
  const [channelId, setChannelId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, channelData] = await Promise.all([
        apiFetch<PriceListRow[]>("/api/price-lists?scope=review"),
        apiFetch<Channel[]>("/api/channels"),
      ]);
      setRows(list);
      setChannels(channelData);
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

  async function submitReview() {
    if (!review) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/price-lists/${review.row.id}/review`, {
        method: "PATCH",
        body: JSON.stringify(
          review.action === "APPROVE"
            ? { action: "APPROVE", channelId: channelId || review.row.channel?.id || undefined }
            : { action: "REJECT", reason },
        ),
      });
      setNotice(review.action === "APPROVE" ? "价格表已通过审核" : "价格表已驳回");
      setReview(null);
      setReason("");
      setChannelId("");
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-shell space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">价格表审核</h1>
          <p className="hint mt-1">审核通过后卖家方可使用该价格表发布货件；解析草案请前往「渠道草案」确认</p>
        </div>
        <Button variant="outline" asChild>
          <Link href="/admin/channel-drafts">前往渠道草案</Link>
        </Button>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> 加载中…
        </div>
      ) : rows.length === 0 ? (
        <Empty>没有待审核的价格表</Empty>
      ) : (
        <div className="space-y-4">
          {rows.map((row) => (
            <Card key={row.id}>
              <CardHeader className="flex-row items-start justify-between space-y-0">
                <div>
                  <CardTitle className="text-sm">
                    {row.channel?.name ?? "未关联渠道"} · v{row.version}
                  </CardTitle>
                  <CardDescription>
                    上传于 {formatDateTime(row.createdAt)} · 解析状态 {row.parseStatus}
                    {row.channel ? ` · 渠道${row.channel.active ? "启用中" : "未启用"}` : ""}
                  </CardDescription>
                </div>
                <StatusBadge status={row.status} label={row.status === "PENDING" ? "待审核" : row.status} />
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="hint break-all">文件：{row.filePath}</p>
                {row.drafts.length > 0 ? (
                  <div className="rounded-lg border">
                    <Table>
                      <THead>
                        <TR>
                          <TH>解析草案</TH>
                          <TH>状态</TH>
                          <TH>风险</TH>
                          <TH>指纹</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {row.drafts.map((draft) => (
                          <TR key={draft.id}>
                            <TD>{draft.name ?? "（未识别名称）"}</TD>
                            <TD>
                              <StatusBadge status={draft.status} />
                            </TD>
                            <TD className="text-xs">{draft.riskFlag ?? "-"}</TD>
                            <TD className="font-mono text-[10px] text-muted-foreground">
                              {draft.fingerprint.slice(0, 16)}…
                            </TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </div>
                ) : (
                  <Alert tone="warning">
                    {row.parseStatus === "FAILED"
                      ? "解析失败（PDF 可能无文本层），请人工录入渠道与价格档位后创建草案。"
                      : "未解析出渠道草案。"}
                  </Alert>
                )}
                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setReview({ row, action: "REJECT" });
                      setReason("");
                    }}
                  >
                    驳回
                  </Button>
                  <Button
                    onClick={() => {
                      setReview({ row, action: "APPROVE" });
                      setChannelId(row.channel?.id ?? "");
                    }}
                  >
                    通过审核
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={Boolean(review)}
        title={review?.action === "APPROVE" ? "通过价格表审核" : "驳回价格表"}
        onClose={() => setReview(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setReview(null)}>
              取消
            </Button>
            <Button
              disabled={busy || (review?.action === "REJECT" && reason.trim().length < 2)}
              onClick={submitReview}
            >
              {busy ? "提交中…" : "确认"}
            </Button>
          </>
        }
      >
        {review?.action === "APPROVE" ? (
          <div className="space-y-3">
            <Field label="关联渠道" hint="价格表必须挂到渠道后才能用于发布货件">
              <Select value={channelId} onChange={(event) => setChannelId(event.target.value)}>
                <option value="">请选择渠道</option>
                {channels.map((channel) => (
                  <option key={channel.id} value={channel.id}>
                    {channel.countryName} · {channel.name}（{channel.forwarderName}）
                  </option>
                ))}
              </Select>
            </Field>
            <Alert tone="info">通过后卖家即可在发布货件时选用该价格表。</Alert>
          </div>
        ) : (
          <div className="space-y-3">
            <Field label="驳回原因">
              <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="至少 2 个字" />
            </Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}
