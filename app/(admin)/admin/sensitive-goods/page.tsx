"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Alert, Empty, Spinner, Dialog } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";

interface SensitiveItem {
  id: string;
  name: string;
  category: string;
  aliases: string[];
  remark: string | null;
  active: boolean;
}

export default function SensitiveGoodsAdminPage() {
  const [items, setItems] = useState<SensitiveItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SensitiveItem | null>(null);
  const [form, setForm] = useState({ name: "", category: "", aliases: "", remark: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await apiFetch<SensitiveItem[]>("/api/sensitive-goods?includeInactive=1"));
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

  function openCreate() {
    setEditing(null);
    setForm({ name: "", category: "", aliases: "", remark: "" });
    setDialogOpen(true);
  }

  function openEdit(item: SensitiveItem) {
    setEditing(item);
    setForm({
      name: item.name,
      category: item.category,
      aliases: item.aliases.join("、"),
      remark: item.remark ?? "",
    });
    setDialogOpen(true);
  }

  async function save() {
    setBusy(true);
    setError(null);
    const payload = {
      name: form.name,
      category: form.category,
      aliases: form.aliases
        .split(/[、,，\s]+/)
        .map((alias) => alias.trim())
        .filter(Boolean),
      remark: form.remark || undefined,
    };
    try {
      if (editing) {
        await apiFetch(`/api/sensitive-goods/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
        setNotice("条目已更新");
      } else {
        await apiFetch("/api/sensitive-goods", { method: "POST", body: JSON.stringify(payload) });
        setNotice("条目已新增");
      }
      setDialogOpen(false);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(item: SensitiveItem) {
    try {
      if (item.active) {
        await apiFetch(`/api/sensitive-goods/${item.id}`, { method: "DELETE" });
        setNotice(`已停用「${item.name}」`);
      } else {
        await apiFetch(`/api/sensitive-goods/${item.id}`, { method: "PATCH", body: JSON.stringify({ active: true }) });
        setNotice(`已启用「${item.name}」`);
      }
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="page-shell space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">敏感货清单</h1>
          <p className="hint mt-1">清单全部保存在数据库，发布货件时按名称与别名匹配拦截；请勿在前端硬编码类目</p>
        </div>
        <Button onClick={openCreate}>新增条目</Button>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> 加载中…
        </div>
      ) : items.length === 0 ? (
        <Empty>暂无敏感货条目</Empty>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>名称</TH>
                <TH>类目</TH>
                <TH>别名</TH>
                <TH>备注</TH>
                <TH>状态</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {items.map((item) => (
                <TR key={item.id} className={item.active ? "" : "opacity-60"}>
                  <TD className="font-medium">{item.name}</TD>
                  <TD>
                    <Badge tone="muted">{item.category}</Badge>
                  </TD>
                  <TD className="text-xs text-muted-foreground">{item.aliases.join("、") || "-"}</TD>
                  <TD className="max-w-[220px] truncate text-xs text-muted-foreground">{item.remark ?? "-"}</TD>
                  <TD>
                    <Badge tone={item.active ? "success" : "muted"}>{item.active ? "启用" : "停用"}</Badge>
                  </TD>
                  <TD className="space-x-2 whitespace-nowrap">
                    <Button size="sm" variant="outline" onClick={() => openEdit(item)}>
                      编辑
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => toggle(item)}>
                      {item.active ? "停用" : "启用"}
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}

      <Dialog
        open={dialogOpen}
        title={editing ? "编辑敏感货条目" : "新增敏感货条目"}
        onClose={() => setDialogOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button disabled={busy || !form.name.trim() || !form.category.trim()} onClick={save}>
              {busy ? "保存中…" : "保存"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="名称">
            <Input value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} />
          </Field>
          <Field label="类目">
            <Input
              value={form.category}
              onChange={(event) => setForm((prev) => ({ ...prev, category: event.target.value }))}
              placeholder="例如：电池类"
            />
          </Field>
          <Field label="别名" hint="用于匹配的其它叫法，用顿号或逗号分隔">
            <Input
              value={form.aliases}
              onChange={(event) => setForm((prev) => ({ ...prev, aliases: event.target.value }))}
              placeholder="充电宝、移动电源"
            />
          </Field>
          <Field label="备注">
            <Input value={form.remark} onChange={(event) => setForm((prev) => ({ ...prev, remark: event.target.value }))} />
          </Field>
          <Alert tone="info">匹配时会做全角转半角、大小写、空格与简繁归一，无需重复录入变体。</Alert>
        </div>
      </Dialog>
    </div>
  );
}
