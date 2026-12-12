"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { money } from "@/lib/utils";
import {
  PENALTY_STATUS_LABELS,
  PENALTY_TYPE_LABELS,
  APPEAL_WINDOW_DAYS,
  formatDateTime,
} from "@/lib/constants";
import { Alert, Empty, Spinner } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";

interface PenaltyItem {
  id: string;
  matchCode: string;
  type: string;
  basis: string;
  baseAmount: string;
  multiplier: string;
  amount: string;
  status: string;
  note: string | null;
  appealDeadline: string;
  canAppeal: boolean;
  createdAt: string;
}

function statusTone(status: string) {
  if (status === "PAID") return "success" as const;
  if (status === "WAIVED") return "muted" as const;
  if (status === "APPEALING") return "info" as const;
  return "warning" as const;
}

export default function SellerPenaltiesPage() {
  const [items, setItems] = useState<PenaltyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ items: PenaltyItem[] }>("/api/penalties");
      setItems(res.items);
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

  async function appeal(id: string) {
    setBusy(id);
    try {
      await apiFetch(`/api/penalties/${id}/appeal`, { method: "POST" });
      setNotice("申诉已提交，罚单执行已冻结，平台将在复核后处理");
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const totalPenalty = items
    .filter((item) => item.type === "PENALTY" && item.status !== "WAIVED")
    .reduce((sum, item) => sum + Number(item.amount), 0);
  const totalCompensation = items
    .filter((item) => item.type === "COMPENSATION")
    .reduce((sum, item) => sum + Number(item.amount), 0);

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">处罚与申诉</h1>
        <p className="hint mt-1">
          认定虚报后按「2 × 不当获利」计违约金，未虚报方按实际损失获赔；罚单申诉期为 {APPEAL_WINDOW_DAYS} 天，
          期内冻结执行但不影响认定
        </p>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="pt-5">
            <p className="hint">涉及记录</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{items.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="hint">应缴违约金</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-red-600">
              ¥{money(totalPenalty.toFixed(2))}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="hint">应得赔付</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-emerald-700">
              ¥{money(totalCompensation.toFixed(2))}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>我的罚单</CardTitle>
          <CardDescription>仅违约金可申诉，赔付单由平台执行，无需申诉</CardDescription>
        </CardHeader>
        <CardContent className="pt-0">
          {loading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Spinner /> 加载中…
            </div>
          ) : items.length === 0 ? (
            <Empty>暂无处罚记录，保持良好申报习惯</Empty>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>拼单号</TH>
                    <TH>类型</TH>
                    <TH>依据</TH>
                    <TH>基数 × 倍数</TH>
                    <TH>金额</TH>
                    <TH>状态</TH>
                    <TH>申诉截止</TH>
                    <TH />
                  </TR>
                </THead>
                <TBody>
                  {items.map((item) => (
                    <TR key={item.id}>
                      <TD className="font-mono text-xs">{item.matchCode}</TD>
                      <TD className="text-xs">{PENALTY_TYPE_LABELS[item.type] ?? item.type}</TD>
                      <TD className="max-w-[220px] text-xs">
                        {item.basis}
                        {item.note ? <p className="hint mt-0.5">{item.note}</p> : null}
                      </TD>
                      <TD className="tabular-nums text-xs">
                        ¥{money(item.baseAmount)} × {item.multiplier}
                      </TD>
                      <TD className="tabular-nums font-medium">¥{money(item.amount)}</TD>
                      <TD>
                        <Badge tone={statusTone(item.status)}>
                          {PENALTY_STATUS_LABELS[item.status] ?? item.status}
                        </Badge>
                      </TD>
                      <TD className="text-xs">{formatDateTime(item.appealDeadline)}</TD>
                      <TD>
                        {item.canAppeal ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === item.id}
                            onClick={() => void appeal(item.id)}
                          >
                            {busy === item.id ? "提交中…" : "申诉"}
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
    </div>
  );
}
