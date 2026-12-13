"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { formatDate } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input, Textarea } from "@/components/ui/input";
import { Select, Alert, Empty, Spinner, Dialog } from "@/components/ui/misc";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface Channel {
  id: string;
  name: string;
  forwarderName: string;
  countryName: string;
  divisor: string;
  transitDays: string | null;
  weightBands: { minKg: number; maxKg: number | null }[];
  expressFirstMile?: boolean;
}
interface Forwarder {
  id: string;
  name: string;
  contact: string | null;
  source: string;
  status: string;
  remark: string | null;
  channels: number;
  createdAt: string;
}
interface Country {
  id: string;
  code: string;
  nameCn: string;
}
interface Warehouse {
  id: string;
  code: string;
  name: string;
  active: boolean;
  createdAt: string;
}
interface Port {
  id: string;
  countryId: string;
  countryName: string;
  code: string;
  nameCn: string;
  nameEn: string;
  city: string | null;
  lastMileUnitPrice: string | null;
}

export default function BaseDataPage() {
  const [tab, setTab] = useState("channels");
  const [channels, setChannels] = useState<Channel[]>([]);
  const [forwarders, setForwarders] = useState<Forwarder[]>([]);
  const [countries, setCountries] = useState<Country[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [ports, setPorts] = useState<Port[]>([]);
  const [portCityEdits, setPortCityEdits] = useState<Record<string, string>>({});
  const [portRateEdits, setPortRateEdits] = useState<Record<string, string>>({});
  const [cityCount, setCityCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"channel" | "forwarder" | "warehouse" | null>(null);
  const [busy, setBusy] = useState(false);

  const [channelForm, setChannelForm] = useState({
    forwarderId: "",
    countryId: "",
    name: "",
    divisor: "6000",
    transitDays: "",
    tiers: [
      { minKg: "0", maxKg: "50", unitPrice: "26" },
      { minKg: "50", maxKg: "200", unitPrice: "22" },
      { minKg: "200", maxKg: "", unitPrice: "20" },
    ],
  });
  const [forwarderForm, setForwarderForm] = useState({ name: "", contact: "", remark: "" });
  const [warehouseForm, setWarehouseForm] = useState({ codes: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [channelData, forwarderData, countryData, cities, warehouseData, portData] = await Promise.all([
        apiFetch<Channel[]>("/api/channels"),
        apiFetch<Forwarder[]>("/api/forwarders"),
        apiFetch<Country[]>("/api/countries"),
        apiFetch<unknown[]>("/api/cities?limit=200"),
        apiFetch<Warehouse[]>("/api/warehouses?all=1"),
        apiFetch<Port[]>("/api/ports"),
      ]);
      setChannels(channelData);
      setForwarders(forwarderData);
      setCountries(countryData);
      setCityCount(cities.length);
      setWarehouses(warehouseData);
      setPorts(portData);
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

  async function toggleExpressFirstMile(id: string, expressFirstMile: boolean) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/channels/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ expressFirstMile }),
      });
      setChannels((prev) => prev.map((channel) => (channel.id === id ? { ...channel, expressFirstMile } : channel)));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function createChannel() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/channels", {
        method: "POST",
        body: JSON.stringify({
          forwarderId: channelForm.forwarderId,
          countryId: channelForm.countryId,
          name: channelForm.name,
          divisor: Number(channelForm.divisor),
          transitDays: channelForm.transitDays || undefined,
          priceTiers: channelForm.tiers
            .filter((tier) => tier.unitPrice)
            .map((tier) => ({
              minKg: Number(tier.minKg),
              maxKg: tier.maxKg ? Number(tier.maxKg) : null,
              unitPrice: Number(tier.unitPrice),
            })),
        }),
      });
      setDialog(null);
      setNotice("渠道已创建，状态为下线；需在价格表审核通过后方可启用");
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function createForwarder() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/forwarders", {
        method: "POST",
        body: JSON.stringify({
          name: forwarderForm.name,
          contact: forwarderForm.contact || undefined,
          remark: forwarderForm.remark || undefined,
          source: "PLATFORM",
        }),
      });
      setDialog(null);
      setNotice("货代已创建并自动过审");
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reviewForwarder(id: string, action: "APPROVE" | "REJECT") {
    const reason = action === "REJECT" ? window.prompt("请输入驳回原因") ?? "" : undefined;
    if (action === "REJECT" && !reason) return;
    try {
      await apiFetch(`/api/forwarders/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ action, reason }),
      });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function createWarehouse() {
    setBusy(true);
    setError(null);
    try {
      const codes = warehouseForm.codes
        .split(/[\s,，、;；]+/)
        .map((code) => code.trim())
        .filter(Boolean);
      const result = await apiFetch<{ created: number; skipped: string[] }>("/api/warehouses/bulk", {
        method: "POST",
        body: JSON.stringify({ codes }),
      });
      setDialog(null);
      setWarehouseForm({ codes: "" });
      const skipped = result.skipped.length > 0 ? `，${result.skipped.length} 个已存在已跳过` : "";
      setNotice(`已新增 ${result.created} 个仓库代码${skipped}`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function savePortCity(port: Port) {
    const city = (portCityEdits[port.id] ?? port.city ?? "").trim();
    const rate = (portRateEdits[port.id] ?? port.lastMileUnitPrice ?? "").trim();
    setError(null);
    try {
      await apiFetch(`/api/ports/${port.id}`, {
        method: "PATCH",
        body: JSON.stringify({ city: city || null, lastMileUnitPrice: rate || null }),
      });
      setPortCityEdits((prev) => {
        const next = { ...prev };
        delete next[port.id];
        return next;
      });
      setPortRateEdits((prev) => {
        const next = { ...prev };
        delete next[port.id];
        return next;
      });
      setNotice(`已更新 ${port.code} 的目的地城市与尾程单价`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function toggleWarehouse(warehouse: Warehouse) {
    setError(null);
    try {
      await apiFetch(`/api/warehouses/${warehouse.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !warehouse.active }),
      });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="page-shell space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">基础数据</h1>
          <p className="hint mt-1">国家与城市由平台一次性预置，卖家不可新增；渠道 divisor 只读自渠道配置</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setDialog("forwarder")}>
            新增货代
          </Button>
          <Button variant="outline" onClick={() => setDialog("warehouse")}>
            新增仓库代码
          </Button>
          <Button onClick={() => setDialog("channel")}>新增渠道</Button>
        </div>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="channels">渠道</TabsTrigger>
          <TabsTrigger value="forwarders">货代</TabsTrigger>
          <TabsTrigger value="warehouses">仓库代码</TabsTrigger>
          <TabsTrigger value="ports">目的港</TabsTrigger>
          <TabsTrigger value="geo">国家 / 城市</TabsTrigger>
        </TabsList>

        <TabsContent value="channels" className="mt-4">
          {loading ? (
            <Spinner />
          ) : channels.length === 0 ? (
            <Empty>暂无启用渠道</Empty>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>渠道</TH>
                    <TH>货代</TH>
                    <TH>目的国</TH>
                    <TH>计抛系数</TH>
                    <TH>时效</TH>
                    <TH>重量档位</TH>
                    <TH>快递派头程</TH>
                  </TR>
                </THead>
                <TBody>
                  {channels.map((channel) => (
                    <TR key={channel.id}>
                      <TD className="font-medium">{channel.name}</TD>
                      <TD>{channel.forwarderName}</TD>
                      <TD>{channel.countryName}</TD>
                      <TD className="tabular-nums">÷ {channel.divisor}</TD>
                      <TD>{channel.transitDays ?? "-"}</TD>
                      <TD className="text-xs">
                        {channel.weightBands
                          .map((band) => `${band.minKg}-${band.maxKg ?? "∞"}kg`)
                          .join(" / ")}
                      </TD>
                      <TD>
                        <input
                          type="checkbox"
                          checked={Boolean(channel.expressFirstMile)}
                          onChange={(e) => void toggleExpressFirstMile(channel.id, e.target.checked)}
                          className="h-4 w-4 cursor-pointer rounded border-input accent-primary"
                        />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </TabsContent>

        <TabsContent value="forwarders" className="mt-4">
          {forwarders.length === 0 ? (
            <Empty>暂无货代</Empty>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>名称</TH>
                    <TH>来源</TH>
                    <TH>渠道数</TH>
                    <TH>状态</TH>
                    <TH>备注</TH>
                    <TH>创建时间</TH>
                    <TH />
                  </TR>
                </THead>
                <TBody>
                  {forwarders.map((forwarder) => (
                    <TR key={forwarder.id}>
                      <TD className="font-medium">{forwarder.name}</TD>
                      <TD className="text-xs">{forwarder.source === "PLATFORM" ? "平台" : "卖家提交"}</TD>
                      <TD className="tabular-nums">{forwarder.channels}</TD>
                      <TD>
                        <StatusBadge
                          status={forwarder.status}
                          label={forwarder.status === "APPROVED" ? "已过审" : forwarder.status === "REJECTED" ? "已驳回" : "待审核"}
                        />
                      </TD>
                      <TD className="max-w-[200px] truncate text-xs text-muted-foreground">{forwarder.remark ?? "-"}</TD>
                      <TD className="text-xs">{formatDate(forwarder.createdAt)}</TD>
                      <TD className="space-x-2 whitespace-nowrap">
                        {forwarder.status !== "APPROVED" ? (
                          <Button size="sm" variant="outline" onClick={() => reviewForwarder(forwarder.id, "APPROVE")}>
                            通过
                          </Button>
                        ) : null}
                        {forwarder.status !== "REJECTED" ? (
                          <Button size="sm" variant="ghost" onClick={() => reviewForwarder(forwarder.id, "REJECT")}>
                            驳回
                          </Button>
                        ) : null}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </TabsContent>

        <TabsContent value="warehouses" className="mt-4">
          <p className="hint mb-3">仓库代码由平台统一录入，卖家发布货件时只能从启用列表中选择；如卖家反馈缺代码，在此新增。</p>
          {warehouses.length === 0 ? (
            <Empty>暂无仓库代码</Empty>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>仓库代码</TH>
                    <TH>状态</TH>
                    <TH>创建时间</TH>
                    <TH />
                  </TR>
                </THead>
                <TBody>
                  {warehouses.map((warehouse) => (
                    <TR key={warehouse.id}>
                      <TD className="font-mono font-medium">{warehouse.code}</TD>
                      <TD>
                        <StatusBadge
                          status={warehouse.active ? "ACTIVE" : "DISABLED"}
                          label={warehouse.active ? "启用中" : "已停用"}
                        />
                      </TD>
                      <TD className="text-xs">{formatDate(warehouse.createdAt)}</TD>
                      <TD>
                        <Button size="sm" variant="outline" onClick={() => void toggleWarehouse(warehouse)}>
                          {warehouse.active ? "停用" : "启用"}
                        </Button>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </TabsContent>

        <TabsContent value="ports" className="mt-4">
          <p className="hint mb-3">
            港口由平台预置；「目的地城市」用于拼单广场筛选；「尾程单价」用于美国同城卡派拼单的尾程派送费（元/kg），留空表示该港口暂不支持卡派尾程。
          </p>
          {ports.length === 0 ? (
            <Empty>暂无目的港</Empty>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>目的国</TH>
                    <TH>港口代码</TH>
                    <TH>港口名称</TH>
                    <TH>英文名</TH>
                    <TH>目的地城市</TH>
                    <TH>尾程单价（元/kg）</TH>
                    <TH />
                  </TR>
                </THead>
                <TBody>
                  {ports.map((port) => (
                    <TR key={port.id}>
                      <TD>{port.countryName}</TD>
                      <TD className="font-mono text-xs">{port.code}</TD>
                      <TD className="font-medium">{port.nameCn}</TD>
                      <TD className="text-xs text-muted-foreground">{port.nameEn}</TD>
                      <TD>
                        <Input
                          value={portCityEdits[port.id] ?? port.city ?? ""}
                          onChange={(event) =>
                            setPortCityEdits((prev) => ({ ...prev, [port.id]: event.target.value }))
                          }
                          placeholder="如：洛杉矶"
                        />
                      </TD>
                      <TD>
                        <Input
                          value={portRateEdits[port.id] ?? port.lastMileUnitPrice ?? ""}
                          onChange={(event) =>
                            setPortRateEdits((prev) => ({ ...prev, [port.id]: event.target.value }))
                          }
                          inputMode="decimal"
                          placeholder="如：6.50"
                        />
                      </TD>
                      <TD>
                        <Button size="sm" variant="outline" onClick={() => void savePortCity(port)}>
                          保存
                        </Button>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </TabsContent>

        <TabsContent value="geo" className="mt-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>目的国（{countries.length}）</CardTitle>
                <CardDescription>平台预置，卖家只能选择</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {countries.map((country) => (
                  <span key={country.id} className="rounded-full border px-2.5 py-1 text-xs">
                    {country.nameCn}（{country.code}）
                  </span>
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>起运城市</CardTitle>
                <CardDescription>
                  按官方行政区划码全量预置，共 {cityCount !== null ? `${cityCount}+` : "…"} 个（单页最多显示 200）
                </CardDescription>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">
                城市搜索接口 <code className="rounded bg-muted px-1">GET /api/cities</code> 支持中文 / 简称 / 拼音；
                该接口仅开放 GET，卖家不可新增城市。
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      <Dialog
        open={dialog === "channel"}
        title="新增渠道"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)}>
              取消
            </Button>
            <Button
              disabled={busy || !channelForm.forwarderId || !channelForm.countryId || !channelForm.name}
              onClick={createChannel}
            >
              {busy ? "提交中…" : "创建"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="货代">
            <Select
              value={channelForm.forwarderId}
              onChange={(event) => setChannelForm((prev) => ({ ...prev, forwarderId: event.target.value }))}
            >
              <option value="">请选择</option>
              {forwarders
                .filter((forwarder) => forwarder.status === "APPROVED")
                .map((forwarder) => (
                  <option key={forwarder.id} value={forwarder.id}>
                    {forwarder.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="目的国">
            <Select
              value={channelForm.countryId}
              onChange={(event) => setChannelForm((prev) => ({ ...prev, countryId: event.target.value }))}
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
              <Input
                value={channelForm.name}
                onChange={(event) => setChannelForm((prev) => ({ ...prev, name: event.target.value }))}
                placeholder="美森快船-美国"
              />
            </Field>
            <Field label="计抛系数">
              <Input
                type="number"
                value={channelForm.divisor}
                onChange={(event) => setChannelForm((prev) => ({ ...prev, divisor: event.target.value }))}
              />
            </Field>
          </div>
          <Field label="参考时效">
            <Input
              value={channelForm.transitDays}
              onChange={(event) => setChannelForm((prev) => ({ ...prev, transitDays: event.target.value }))}
              placeholder="12-15 天"
            />
          </Field>
          <div className="space-y-2">
            <p className="text-sm font-medium">价格档位</p>
            {channelForm.tiers.map((tier, index) => (
              <div key={index} className="grid grid-cols-3 gap-2">
                <Input
                  type="number"
                  placeholder="最低 kg"
                  value={tier.minKg}
                  onChange={(event) =>
                    setChannelForm((prev) => ({
                      ...prev,
                      tiers: prev.tiers.map((item, i) => (i === index ? { ...item, minKg: event.target.value } : item)),
                    }))
                  }
                />
                <Input
                  type="number"
                  placeholder="最高 kg（空为不限）"
                  value={tier.maxKg}
                  onChange={(event) =>
                    setChannelForm((prev) => ({
                      ...prev,
                      tiers: prev.tiers.map((item, i) => (i === index ? { ...item, maxKg: event.target.value } : item)),
                    }))
                  }
                />
                <Input
                  type="number"
                  placeholder="单价 元/kg"
                  value={tier.unitPrice}
                  onChange={(event) =>
                    setChannelForm((prev) => ({
                      ...prev,
                      tiers: prev.tiers.map((item, i) =>
                        i === index ? { ...item, unitPrice: event.target.value } : item,
                      ),
                    }))
                  }
                />
              </div>
            ))}
          </div>
          <Alert tone="info">新建渠道默认下线，需价格表审核通过并启用后才可在拼单中使用。</Alert>
        </div>
      </Dialog>

      <Dialog
        open={dialog === "warehouse"}
        title="批量新增仓库代码"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)}>
              取消
            </Button>
            <Button disabled={busy || warehouseForm.codes.trim().length === 0} onClick={createWarehouse}>
              {busy ? "提交中…" : "批量创建"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field
            label="仓库代码"
            hint="每行一个，也支持从表格直接粘贴（逗号、空格、分号分隔）；重复代码会自动跳过"
          >
            <Textarea
              rows={8}
              value={warehouseForm.codes}
              onChange={(event) => setWarehouseForm({ codes: event.target.value })}
              placeholder={"SZ-WH01\nSZ-WH02\nHGH-WH01\nGZ-WH01"}
            />
          </Field>
          <Alert tone="info">
            仓库代码仅支持字母、数字和短横线（2-40 位），创建后自动转为大写；创建后卖家发布货件时即可选择。
          </Alert>
        </div>
      </Dialog>

      <Dialog
        open={dialog === "forwarder"}
        title="新增货代"
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)}>
              取消
            </Button>
            <Button disabled={busy || forwarderForm.name.trim().length < 2} onClick={createForwarder}>
              {busy ? "提交中…" : "创建"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="货代名称">
            <Input
              value={forwarderForm.name}
              onChange={(event) => setForwarderForm((prev) => ({ ...prev, name: event.target.value }))}
            />
          </Field>
          <Field label="联系人">
            <Input
              value={forwarderForm.contact}
              onChange={(event) => setForwarderForm((prev) => ({ ...prev, contact: event.target.value }))}
            />
          </Field>
          <Field label="备注">
            <Input
              value={forwarderForm.remark}
              onChange={(event) => setForwarderForm((prev) => ({ ...prev, remark: event.target.value }))}
            />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
