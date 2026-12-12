"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { formatDate } from "@/lib/constants";
import { Alert, Empty, Spinner } from "@/components/ui/misc";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input, Textarea } from "@/components/ui/input";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";

interface ForwarderRow {
  id: string;
  name: string;
  contact: string | null;
  source: string;
  status: string;
  remark: string | null;
  channels: number;
  createdAt: string;
}

const STATUS_LABELS: Record<string, string> = {
  PENDING: "待审核",
  APPROVED: "已通过",
  REJECTED: "已驳回",
};

export default function MyForwardersPage() {
  const [rows, setRows] = useState<ForwarderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", contact: "", remark: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await apiFetch<ForwarderRow[]>("/api/forwarders"));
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

  async function submit() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch("/api/forwarders", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          contact: form.contact || undefined,
          remark: form.remark || undefined,
        }),
      });
      setForm({ name: "", contact: "", remark: "" });
      setNotice("已提交，平台审核通过后该货代将加入平台货代库");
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
        <h1 className="text-2xl font-semibold tracking-tight">我的货代</h1>
        <p className="hint mt-1">
          平台货代库中没有的货代，可在此提交；平台审核通过后统一加入公共货代库，由平台配置渠道。
        </p>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">提交缺失货代</CardTitle>
          <CardDescription>请填写货代公司名称与联系方式，便于平台核实与配置渠道</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <Field label="货代名称">
            <Input
              required
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              placeholder="深圳市某某国际物流有限公司"
            />
          </Field>
          <Field label="联系人 / 电话">
            <Input
              value={form.contact}
              onChange={(event) => setForm((prev) => ({ ...prev, contact: event.target.value }))}
              placeholder="张三 13800000000"
            />
          </Field>
          <Field label="补充说明" className="sm:col-span-2">
            <Textarea
              rows={3}
              value={form.remark}
              onChange={(event) => setForm((prev) => ({ ...prev, remark: event.target.value }))}
              placeholder="如：常用渠道、合作情况、价格表获取方式等"
            />
          </Field>
          <div className="sm:col-span-2">
            <Button disabled={busy || form.name.trim().length < 2} onClick={submit}>
              {busy ? "提交中…" : "提交审核"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">我提交的货代</CardTitle>
          <CardDescription>审核通过后即可在平台渠道中看到该货代</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
              <Spinner /> 加载中…
            </div>
          ) : rows.length === 0 ? (
            <Empty>还没有提交记录</Empty>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>货代名称</TH>
                    <TH>联系人</TH>
                    <TH>状态</TH>
                    <TH>说明 / 驳回原因</TH>
                    <TH>提交时间</TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((row) => (
                    <TR key={row.id}>
                      <TD className="font-medium">{row.name}</TD>
                      <TD className="text-xs">{row.contact ?? "-"}</TD>
                      <TD>
                        <StatusBadge status={row.status} label={STATUS_LABELS[row.status] ?? row.status} />
                      </TD>
                      <TD className="max-w-[260px] text-xs text-muted-foreground">{row.remark ?? "-"}</TD>
                      <TD className="text-xs">{formatDate(row.createdAt)}</TD>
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
