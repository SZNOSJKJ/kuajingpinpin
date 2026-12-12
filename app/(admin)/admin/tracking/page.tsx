"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Alert, Empty, Spinner, Select } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const NODE_LABELS: Record<string, string> = {
  PICKED: "已揽收",
  EXPORT_CLEARED: "出口放行",
  IN_TRANSIT: "干线在途",
  ARRIVED: "到港到站",
  IMPORT_CLEARED: "进口放行",
  DELIVERED: "已签收",
  EXCEPTION: "异常",
};

const JSON_CLASS =
  "w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface OverviewItem {
  forwarderId: string;
  forwarderName: string;
  configured: boolean;
  mode: string | null;
  authType: string | null;
  active: boolean;
  baseUrl: string;
  credentialMasked: string;
  pullIntervalMin: number;
  failCount: number;
  lastSyncAt: string | null;
  lastFailAt: string | null;
  pullFallback: boolean;
  unknownCount: number;
  unmappedCount: number;
}

interface WorkOrder {
  id: string;
  forwarderId: string;
  forwarderName: string;
  type: string;
  status: string;
  reason: string;
  createdAt: string;
}

interface ApiConfig {
  forwarder: { id: string; name: string };
  exists: boolean;
  mode: string;
  baseUrl: string;
  authType: string;
  credentialMasked: string;
  signFields: Record<string, unknown>;
  fieldMapping: Record<string, unknown>;
  pullIntervalMin: number;
  active: boolean;
  lastSyncAt: string | null;
  lastFailAt: string | null;
  failCount: number;
  pullFallback: boolean;
}

interface NodeMappingRow {
  id: string;
  rawNode: string;
  stdNode: string;
  remark: string | null;
}

interface UnknownRow {
  id: string;
  forwarderId: string;
  forwarderName: string;
  trackingNo: string;
  rawNode: string;
  occurredAt: string;
  location: string | null;
  createdAt: string;
}

interface MatchOption {
  id: string;
  code: string;
  forwarderId: string;
  status: string;
}

interface SyncLogRow {
  id: string;
  forwarderId: string;
  forwarderName: string;
  mode: string;
  requestAt: string;
  httpStatus: number | null;
  parsedCount: number;
  acceptedCount: number;
  errorMsg: string | null;
}

function formatTime(value: string | null): string {
  if (!value) return "-";
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

function parseJsonObject(text: string, label: string): Record<string, unknown> {
  const trimmed = text.trim();
  if (!trimmed) return {};
  const parsed: unknown = JSON.parse(trimmed);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label}必须是 JSON 对象`);
  }
  return parsed as Record<string, unknown>;
}

export default function TrackingAdminPage() {
  const [tab, setTab] = useState("config");
  const [overview, setOverview] = useState<{ forwarders: OverviewItem[]; workOrders: WorkOrder[] } | null>(null);
  const [forwarderId, setForwarderId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiFetch<{ forwarders: OverviewItem[]; workOrders: WorkOrder[] }>(
        "/api/admin/tracking/overview",
      );
      setOverview(data);
      setForwarderId((prev) => prev || data.forwarders[0]?.forwarderId || "");
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  return (
    <div className="page-shell space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">货代轨迹对接</h1>
          <p className="hint mt-1">
            webhook 推送为主、定时拉取兜底；凭据加密存储只显示末 4 位，节点未映射先进待映射队列
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">当前货代</span>
          <Select
            className="w-56"
            value={forwarderId}
            onChange={(event) => setForwarderId(event.target.value)}
          >
            {(overview?.forwarders ?? []).map((item) => (
              <option key={item.forwarderId} value={item.forwarderId}>
                {item.forwarderName}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> 加载中…
        </div>
      ) : (
        <>
          {overview && overview.workOrders.length > 0 ? (
            <Alert tone="warning">
              待处理工单 {overview.workOrders.length} 条：
              {overview.workOrders
                .map(
                  (order) =>
                    `${order.forwarderName}（${order.type === "ARRIVAL_OVERDUE" ? "到港超时" : "同步熔断"}：${order.reason}）`,
                )
                .join("；")}
            </Alert>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(overview?.forwarders ?? []).slice(0, 4).map((item) => (
              <div key={item.forwarderId} className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium">{item.forwarderName}</p>
                <p className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  <Badge tone={item.active ? "success" : "muted"}>{item.active ? "自动同步" : "停用"}</Badge>
                  {item.mode ? <Badge tone="info">{item.mode}</Badge> : <Badge tone="muted">未配置</Badge>}
                  {item.pullFallback ? <Badge tone="warning">拉取兜底</Badge> : null}
                </p>
                <p className="mt-2 text-xs text-muted-foreground">
                  待映射 {item.unmappedCount} · 未知单号 {item.unknownCount} · 连续失败 {item.failCount}
                </p>
              </div>
            ))}
          </div>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="config">接入配置</TabsTrigger>
              <TabsTrigger value="mapping">节点映射</TabsTrigger>
              <TabsTrigger value="unknown">未知单号</TabsTrigger>
              <TabsTrigger value="logs">同步日志</TabsTrigger>
            </TabsList>

            <TabsContent value="config" className="mt-4">
              {forwarderId ? (
                <ConfigPanel key={forwarderId} forwarderId={forwarderId} onChanged={loadOverview} />
              ) : (
                <Empty>请选择货代</Empty>
              )}
            </TabsContent>

            <TabsContent value="mapping" className="mt-4">
              {forwarderId ? (
                <MappingPanel key={forwarderId} forwarderId={forwarderId} onChanged={loadOverview} />
              ) : (
                <Empty>请选择货代</Empty>
              )}
            </TabsContent>

            <TabsContent value="unknown" className="mt-4">
              <UnknownPanel onChanged={loadOverview} />
            </TabsContent>

            <TabsContent value="logs" className="mt-4">
              <LogsPanel forwarders={overview?.forwarders ?? []} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

function ConfigPanel({ forwarderId, onChanged }: { forwarderId: string; onChanged: () => Promise<void> }) {
  const [config, setConfig] = useState<ApiConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [mode, setMode] = useState("WEBHOOK");
  const [baseUrl, setBaseUrl] = useState("");
  const [authType, setAuthType] = useState("HMAC_SHA256");
  const [credential, setCredential] = useState("");
  const [pullIntervalMin, setPullIntervalMin] = useState("30");
  const [active, setActive] = useState(false);
  const [signFieldsText, setSignFieldsText] = useState("{}");
  const [fieldMappingText, setFieldMappingText] = useState("{}");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<ApiConfig>(`/api/admin/forwarders/${forwarderId}/api-config`);
      setConfig(data);
      setMode(data.mode);
      setBaseUrl(data.baseUrl);
      setAuthType(data.authType);
      setCredential("");
      setPullIntervalMin(String(data.pullIntervalMin));
      setActive(data.active);
      setSignFieldsText(JSON.stringify(data.signFields ?? {}, null, 2));
      setFieldMappingText(JSON.stringify(data.fieldMapping ?? {}, null, 2));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [forwarderId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    setBusy("save");
    setError(null);
    setNotice(null);
    try {
      const signFields = parseJsonObject(signFieldsText, "签名配置");
      const fieldMapping = parseJsonObject(fieldMappingText, "字段映射");
      await apiFetch(`/api/admin/forwarders/${forwarderId}/api-config`, {
        method: "PUT",
        body: JSON.stringify({
          mode,
          baseUrl,
          authType,
          credential: credential.trim() || undefined,
          signFields,
          fieldMapping,
          pullIntervalMin: Number(pullIntervalMin),
          active,
        }),
      });
      setNotice("配置已保存（凭据仅展示末 4 位）");
      await load();
      await onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function testConnection() {
    setBusy("test");
    setError(null);
    setNotice(null);
    try {
      const result = await apiFetch<{ httpStatus: number | null; parsedCount: number; eventCount: number; error: string | null }>(
        `/api/admin/forwarders/${forwarderId}/api-config/test`,
        { method: "POST" },
      );
      setNotice(
        result.error
          ? `测试失败：HTTP ${result.httpStatus ?? "-"}，${result.error}`
          : `测试通过：HTTP ${result.httpStatus ?? "-"}，解析 ${result.parsedCount} 条（有效 ${result.eventCount} 条）`,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function pullNow() {
    setBusy("pull");
    setError(null);
    setNotice(null);
    try {
      const result = await apiFetch<{
        httpStatus: number | null;
        parsedCount: number;
        acceptedCount: number;
        duplicatedCount: number;
        error: string | null;
      }>(`/api/admin/forwarders/${forwarderId}/pull`, { method: "POST" });
      setNotice(
        result.error
          ? `拉取失败：HTTP ${result.httpStatus ?? "-"}，${result.error}`
          : `拉取完成：解析 ${result.parsedCount} 条，入库 ${result.acceptedCount} 条，重复 ${result.duplicatedCount} 条`,
      );
      await load();
      await onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner /> 加载配置…
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>接口配置</CardTitle>
        <CardDescription>
          {config?.forwarder.name ?? "货代"} · 凭据加密保存，前端与日志不会出现明文
          {config?.lastSyncAt ? ` · 最近同步 ${formatTime(config.lastSyncAt)}` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {notice ? <Alert tone="success">{notice}</Alert> : null}

        <div className="grid gap-3 md:grid-cols-2">
          <Field label="接入方式 mode">
            <Select value={mode} onChange={(event) => setMode(event.target.value)}>
              <option value="WEBHOOK">WEBHOOK 货代推送</option>
              <option value="PULL">PULL 平台定时拉取</option>
              <option value="FILE">FILE 文件交换</option>
              <option value="MANUAL">MANUAL 仅人工</option>
            </Select>
          </Field>
          <Field label="鉴权 authType">
            <Select value={authType} onChange={(event) => setAuthType(event.target.value)}>
              <option value="HMAC_SHA256">HMAC_SHA256</option>
              <option value="API_KEY">API_KEY</option>
              <option value="OAUTH2">OAUTH2（client_credentials）</option>
              <option value="IP_ALLOWLIST">IP_ALLOWLIST</option>
            </Select>
          </Field>
          <Field label="接口地址 baseUrl" hint="拉取模式必填，例如 https://forwarder.example.com">
            <Input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://" />
          </Field>
          <Field
            label="凭据"
            hint={config?.credentialMasked ? `已保存：${config.credentialMasked}，留空则不修改` : "启用自动同步前必填"}
          >
            <Input
              type="password"
              value={credential}
              onChange={(event) => setCredential(event.target.value)}
              placeholder="留空保持不变"
              autoComplete="new-password"
            />
          </Field>
          <Field label="拉取间隔（分钟）">
            <Input
              type="number"
              min={1}
              max={1440}
              value={pullIntervalMin}
              onChange={(event) => setPullIntervalMin(event.target.value)}
            />
          </Field>
          <Field label="启用自动同步">
            <Select value={active ? "1" : "0"} onChange={(event) => setActive(event.target.value === "1")}>
              <option value="0">停用</option>
              <option value="1">启用</option>
            </Select>
          </Field>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <Field label="签名配置 signFields" hint="JSON：header 名、queryPath、tokenUrl、allowlist 等">
            <textarea
              className={JSON_CLASS}
              rows={8}
              value={signFieldsText}
              onChange={(event) => setSignFieldsText(event.target.value)}
            />
          </Field>
          <Field label="字段映射 fieldMapping" hint="留空使用平台默认路径，可按货代覆盖">
            <textarea
              className={JSON_CLASS}
              rows={8}
              value={fieldMappingText}
              onChange={(event) => setFieldMappingText(event.target.value)}
            />
          </Field>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button disabled={busy !== null} onClick={save}>
            {busy === "save" ? "保存中…" : "保存配置"}
          </Button>
          <Button variant="outline" disabled={busy !== null || !config?.exists} onClick={testConnection}>
            {busy === "test" ? "测试中…" : "测试连接"}
          </Button>
          <Button variant="outline" disabled={busy !== null || !config?.exists} onClick={pullNow}>
            {busy === "pull" ? "拉取中…" : "手动拉取"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function MappingPanel({ forwarderId, onChanged }: { forwarderId: string; onChanged: () => Promise<void> }) {
  const [mappings, setMappings] = useState<NodeMappingRow[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({ rawNode: "", stdNode: "PICKED", remark: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ mappings: NodeMappingRow[]; pendingRawNodes: string[] }>(
        `/api/admin/tracking/node-mappings?forwarderId=${encodeURIComponent(forwarderId)}`,
      );
      setMappings(data.mappings);
      setPending(data.pendingRawNodes);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [forwarderId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiFetch<{ backfilled: number }>("/api/admin/tracking/node-mappings", {
        method: "POST",
        body: JSON.stringify({
          forwarderId,
          rawNode: form.rawNode,
          stdNode: form.stdNode,
          remark: form.remark || undefined,
        }),
      });
      setNotice(`映射已保存，回填历史事件 ${result.backfilled} 条`);
      setForm({ rawNode: "", stdNode: "PICKED", remark: "" });
      await load();
      await onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle>新增映射</CardTitle>
          <CardDescription>命中映射才写标准节点；保存后自动回填该货代历史未映射事件</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-4">
            <Field label="货代原文 rawNode">
              <Input
                value={form.rawNode}
                onChange={(event) => setForm((prev) => ({ ...prev, rawNode: event.target.value }))}
                placeholder="例如：已交仓"
              />
            </Field>
            <Field label="标准节点">
              <Select
                value={form.stdNode}
                onChange={(event) => setForm((prev) => ({ ...prev, stdNode: event.target.value }))}
              >
                {Object.entries(NODE_LABELS).map(([node, label]) => (
                  <option key={node} value={node}>
                    {label}（{node}）
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="备注">
              <Input
                value={form.remark}
                onChange={(event) => setForm((prev) => ({ ...prev, remark: event.target.value }))}
              />
            </Field>
            <div className="flex items-end">
              <Button className="w-full" disabled={busy || !form.rawNode.trim()} onClick={save}>
                {busy ? "保存中…" : "保存映射"}
              </Button>
            </div>
          </div>
          {pending.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              待映射：
              {pending.map((rawNode) => (
                <button
                  key={rawNode}
                  type="button"
                  className="rounded-full border px-2 py-0.5 hover:bg-secondary"
                  onClick={() => setForm((prev) => ({ ...prev, rawNode }))}
                >
                  {rawNode}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">当前没有待映射节点</p>
          )}
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> 加载映射…
        </div>
      ) : mappings.length === 0 ? (
        <Empty>该货代暂无节点映射，未映射事件只保留原文并进入待映射队列</Empty>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>货代原文</TH>
                <TH>标准节点</TH>
                <TH>备注</TH>
              </TR>
            </THead>
            <TBody>
              {mappings.map((mapping) => (
                <TR key={mapping.id}>
                  <TD className="font-medium">{mapping.rawNode}</TD>
                  <TD>
                    <Badge tone="info">
                      {NODE_LABELS[mapping.stdNode] ?? mapping.stdNode}（{mapping.stdNode}）
                    </Badge>
                  </TD>
                  <TD className="text-xs text-muted-foreground">{mapping.remark ?? "-"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}
    </div>
  );
}

function UnknownPanel({ onChanged }: { onChanged: () => Promise<void> }) {
  const [rows, setRows] = useState<UnknownRow[]>([]);
  const [matches, setMatches] = useState<MatchOption[]>([]);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ unknown: UnknownRow[]; matches: MatchOption[] }>("/api/admin/tracking/unknown");
      setRows(data.unknown);
      setMatches(data.matches);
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

  async function bind(row: UnknownRow) {
    const matchId = choices[row.id];
    if (!matchId) {
      setError("请先选择要绑定的拼单");
      return;
    }
    setBusyId(row.id);
    setError(null);
    setNotice(null);
    try {
      const result = await apiFetch<{ matchCode: string; acceptedCount: number; duplicatedCount: number }>(
        `/api/admin/tracking/unknown/${row.id}/bind`,
        { method: "POST", body: JSON.stringify({ matchId }) },
      );
      setNotice(
        `单号 ${row.trackingNo} 已绑定拼单 ${result.matchCode}，补入 ${result.acceptedCount} 条，重复 ${result.duplicatedCount} 条`,
      );
      await load();
      await onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-3">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> 加载未知单号…
        </div>
      ) : rows.length === 0 ? (
        <Empty>未知单号队列为空</Empty>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>货代</TH>
                <TH>单号</TH>
                <TH>原文节点</TH>
                <TH>发生时间</TH>
                <TH>绑定拼单</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {rows.map((row) => (
                <TR key={row.id}>
                  <TD className="text-xs">{row.forwarderName}</TD>
                  <TD className="font-medium">{row.trackingNo}</TD>
                  <TD>{row.rawNode}</TD>
                  <TD className="text-xs text-muted-foreground">{formatTime(row.occurredAt)}</TD>
                  <TD>
                    <Select
                      className="w-48"
                      value={choices[row.id] ?? ""}
                      onChange={(event) => setChoices((prev) => ({ ...prev, [row.id]: event.target.value }))}
                    >
                      <option value="">选择拼单</option>
                      {matches
                        .filter((match) => match.forwarderId === row.forwarderId)
                        .map((match) => (
                          <option key={match.id} value={match.id}>
                            {match.code}（{match.status}）
                          </option>
                        ))}
                    </Select>
                  </TD>
                  <TD>
                    <Button size="sm" disabled={busyId === row.id} onClick={() => bind(row)}>
                      {busyId === row.id ? "绑定中…" : "绑定入轨"}
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}
    </div>
  );
}

function LogsPanel({ forwarders }: { forwarders: OverviewItem[] }) {
  const [logs, setLogs] = useState<SyncLogRow[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = filter ? `?forwarderId=${encodeURIComponent(filter)}` : "";
      setLogs(await apiFetch<SyncLogRow[]>(`/api/admin/tracking/sync-logs${query}`));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-3">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex items-center gap-2">
        <span className="text-sm text-muted-foreground">货代筛选</span>
        <Select className="w-56" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="">全部货代</option>
          {forwarders.map((item) => (
            <option key={item.forwarderId} value={item.forwarderId}>
              {item.forwarderName}
            </option>
          ))}
        </Select>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> 加载日志…
        </div>
      ) : logs.length === 0 ? (
        <Empty>暂无同步日志</Empty>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>请求时间</TH>
                <TH>货代</TH>
                <TH>模式</TH>
                <TH>HTTP</TH>
                <TH>解析</TH>
                <TH>入库</TH>
                <TH>错误摘要</TH>
              </TR>
            </THead>
            <TBody>
              {logs.map((log) => (
                <TR key={log.id}>
                  <TD className="whitespace-nowrap text-xs">{formatTime(log.requestAt)}</TD>
                  <TD className="text-xs">{log.forwarderName}</TD>
                  <TD>
                    <Badge tone={log.mode === "WEBHOOK" ? "info" : "muted"}>{log.mode}</Badge>
                  </TD>
                  <TD className="tabular-nums">{log.httpStatus ?? "-"}</TD>
                  <TD className="tabular-nums">{log.parsedCount}</TD>
                  <TD className="tabular-nums">{log.acceptedCount}</TD>
                  <TD className="max-w-[240px] truncate text-xs text-muted-foreground">{log.errorMsg ?? "-"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}
    </div>
  );
}
