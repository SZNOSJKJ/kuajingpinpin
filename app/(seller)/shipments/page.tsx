"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiFetch, errorMessage } from "@/lib/client";
import { money, kg } from "@/lib/utils";
import { formatDate, SHIPMENT_STATUS_LABELS, MATCH_STATUS_LABELS } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Stat } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input, Textarea } from "@/components/ui/input";
import { Select, Alert, Dialog, Empty, Spinner } from "@/components/ui/misc";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { StatusBadge, Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface City {
  id: string;
  nameCn: string;
  shortName: string;
  province: string;
  pinyin: string;
}
interface Channel {
  id: string;
  name: string;
  forwarderId: string;
  forwarderName: string;
  countryId: string;
  countryName: string;
  divisor: string;
  transitDays: string | null;
  weightBands: { minKg: number; maxKg: number | null }[];
}
interface PriceList {
  id: string;
  status: string;
  version: number;
  parseStatus: string;
  channel: { id: string; name: string; active: boolean } | null;
}
interface Port {
  id: string;
  countryId: string;
  code: string;
  nameCn: string;
  nameEn: string;
}
interface Warehouse {
  id: string;
  code: string;
  name: string;
  active: boolean;
}
interface ShipmentRecognitionResult {
  fields: {
    productName: string | null;
    pieces: number | null;
    lengthCm: number | null;
    widthCm: number | null;
    heightCm: number | null;
    grossWeightKg: number | null;
    originalFreight: number | null;
    declaredValue: number | null;
    departDate: string | null;
    deadline: string | null;
  };
  matches: {
    originCity: { id: string; nameCn: string; province: string } | null;
    channel: { id: string; name: string; countryId: string } | null;
    warehouse: { id: string; code: string } | null;
    port: { id: string; code: string; nameCn: string; countryId: string } | null;
  };
  recognizedFields: string[];
  missingFields: string[];
  warnings: string[];
  ocrUsed?: boolean;
  pageCount?: number;
}
interface ShipmentImportResult {
  total: number;
  imported: number;
  failed: { row: number; reason: string }[];
}
interface ShipmentRow {
  id: string;
  productName: string;
  grossWeightKg: string;
  volumeWeightKg: string;
  chargeableKg: string;
  originalFreight: string;
  status: string;
  departDate: string;
  deadline: string | null;
  createdAt: string;
  originCity: { nameCn: string; province: string };
  warehouse: { id: string; code: string; name: string };
  port: { id: string; code: string; nameCn: string };
  country: { nameCn: string };
  channel: { id: string; name: string; transitDays: string | null };
  forwarder: { name: string };
  priceList: { id: string; status: string; parseStatus: string; version: number } | null;
  match: { id: string; code: string; status: string; savingTotal: string } | null;
}

const initialForm = {
  originCityId: "",
  channelId: "",
  warehouseId: "",
  portId: "",
  productName: "",
  pieces: "1",
  lengthCm: "",
  widthCm: "",
  heightCm: "",
  grossWeightKg: "",
  originalFreight: "",
  declaredValue: "",
  departDate: "",
  deadline: "",
  priceListId: "",
};

export default function ShipmentsPage() {
  const [rows, setRows] = useState<ShipmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("list");
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importAgreed, setImportAgreed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<ShipmentImportResult | null>(null);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await apiFetch<ShipmentRow[]>("/api/shipments"));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const firstPublish = rows.length === 0;

  function closeImport() {
    setImportOpen(false);
    setImportFile(null);
    setImportResult(null);
    setImportError(null);
    setImportAgreed(false);
  }

  async function submitImport() {
    if (!importFile) return;
    setImportError(null);
    setImporting(true);
    try {
      const data = new FormData();
      data.append("file", importFile);
      data.append("termsAccepted", String(importAgreed));
      const result = await apiFetch<ShipmentImportResult>("/api/shipments/import", {
        method: "POST",
        body: data,
      });
      setImportResult(result);
      setImportFile(null);
      if (result.imported > 0) await loadRows();
    } catch (err) {
      setImportError(errorMessage(err));
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="page-shell space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">我的货件</h1>
          <p className="hint mt-1">发布货件后即刻进入拼单广场，等待同线路卖家匹配，无需人工审核</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setImportOpen(true)}>
            批量导入
          </Button>
          <Button onClick={() => setTab(tab === "create" ? "list" : "create")} variant={tab === "create" ? "outline" : "default"}>
            {tab === "create" ? "返回列表" : "发布新货件"}
          </Button>
        </div>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="list">货件列表</TabsTrigger>
          <TabsTrigger value="create">发布新货件</TabsTrigger>
        </TabsList>

        <TabsContent value="list" className="mt-4">
          {loading ? (
            <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
              <Spinner /> 加载中…
            </div>
          ) : rows.length === 0 ? (
            <Empty>还没有货件，点击右上角「发布新货件」开始</Empty>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>品名 / 线路</TH>
                    <TH>重量</TH>
                    <TH>原运费</TH>
                    <TH>发运 / 截止</TH>
                    <TH>状态</TH>
                    <TH>拼单</TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((row) => (
                    <TR key={row.id}>
                      <TD>
                        <p className="font-medium">{row.productName}</p>
                        <p className="hint mt-0.5">
                          {row.originCity.province} · {row.originCity.nameCn} → {row.country.nameCn} · {row.channel.name}
                        </p>
                        <p className="hint">{row.forwarder.name}</p>
                        <p className="hint">
                          仓库 {row.warehouse.code} · 目的港 {row.port.nameCn}（{row.port.code}）
                        </p>
                      </TD>
                      <TD className="tabular-nums text-xs">
                        <p>实重 {kg(row.grossWeightKg)}</p>
                        <p>体积重 {kg(row.volumeWeightKg)}</p>
                        <p className="font-medium text-primary">计费重 {kg(row.chargeableKg)}</p>
                      </TD>
                      <TD className="tabular-nums">¥{money(row.originalFreight)}</TD>
                      <TD className="text-xs">
                        <p>{formatDate(row.departDate)}</p>
                        <p className="hint">{row.deadline ? `截止 ${formatDate(row.deadline)}` : "无截止"}</p>
                      </TD>
                      <TD>
                        <StatusBadge status={row.status} label={SHIPMENT_STATUS_LABELS[row.status]} />
                        {row.priceList ? (
                          <p className="hint mt-1">
                            价格表 v{row.priceList.version} ·{" "}
                            {row.priceList.status === "APPROVED" ? "已过审" : row.priceList.status === "PENDING" ? "待审核" : "已驳回"}
                          </p>
                        ) : null}
                      </TD>
                      <TD>
                        {row.match ? (
                          <Link href={`/orders/${row.match.id}`} className="text-sm text-primary hover:underline">
                            {row.match.code}（{MATCH_STATUS_LABELS[row.match.status] ?? row.match.status}）
                          </Link>
                        ) : (
                          <span className="hint">-</span>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </TabsContent>

        <TabsContent value="create" className="mt-4">
          <CreateShipmentForm
            firstPublish={rows.length === 0}
            onCreated={() => {
              setTab("list");
              void loadRows();
            }}
          />
        </TabsContent>
      </Tabs>

      <Dialog
        open={importOpen}
        title="批量货件导入"
        onClose={closeImport}
        footer={
          <>
            <Button variant="outline" onClick={closeImport}>
              {importResult ? "完成" : "取消"}
            </Button>
            {importResult ? null : (
              <Button
                disabled={!importFile || importing || (firstPublish && !importAgreed)}
                onClick={submitImport}
              >
                {importing ? "导入中…" : "开始导入"}
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            按模板逐行导入，单文件最多 200 行。系统逐行校验并独立发布，失败行不影响其他行；运费由平台按渠道价格表与计费重自动计算。
          </p>
          <p className="hint">
            下载模板：
            <a
              href="/templates/shipment-import-template.xlsx"
              download
              className="text-primary hover:underline"
            >
              Excel 模板
            </a>
            {" / "}
            <a
              href="/templates/shipment-import-template.csv"
              download
              className="text-primary hover:underline"
            >
              CSV 模板
            </a>
          </p>

          {importResult ? (
            <div className="space-y-2">
              <Alert tone={importResult.failed.length > 0 ? "warning" : "success"}>
                共 {importResult.total} 行，成功导入 {importResult.imported} 票
                {importResult.failed.length > 0 ? `，失败 ${importResult.failed.length} 行` : ""}。
              </Alert>
              {importResult.failed.length > 0 ? (
                <TableWrap>
                  <Table>
                    <THead>
                      <TR>
                        <TH>行号</TH>
                        <TH>失败原因</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {importResult.failed.map((item) => (
                        <TR key={`${item.row}-${item.reason}`}>
                          <TD className="tabular-nums">第 {item.row} 行</TD>
                          <TD className="text-xs">{item.reason}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </TableWrap>
              ) : null}
            </div>
          ) : (
            <>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(event) => setImportFile(event.target.files?.[0] ?? null)}
                className="block w-full text-sm"
              />
              {firstPublish ? (
                <label className="flex items-start gap-2 rounded-lg border bg-amber-50/50 p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={importAgreed}
                    onChange={(event) => setImportAgreed(event.target.checked)}
                  />
                  <span>
                    我已阅读并同意《跨境拼PIN发布免责声明》：渠道名称、时效、报价及轨迹信息由货代提供，平台不核验；发布人对申报信息的真实性负责。
                  </span>
                </label>
              ) : null}
            </>
          )}

          {importError ? <Alert tone="danger">{importError}</Alert> : null}
        </div>
      </Dialog>
    </div>
  );
}

function CreateShipmentForm({ firstPublish, onCreated }: { firstPublish: boolean; onCreated: () => void }) {
  const [step, setStep] = useState(1);
  const [agreed, setAgreed] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [ports, setPorts] = useState<Port[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [priceLists, setPriceLists] = useState<PriceList[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [cityQuery, setCityQuery] = useState("");
  const [selectedCity, setSelectedCity] = useState<City | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    id: string;
    chargeableKg: string;
    originalFreight: string;
    referenceFreight: string;
    unitPrice: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [recognizeFile, setRecognizeFile] = useState<File | null>(null);
  const [recognizing, setRecognizing] = useState(false);
  const [recognizeError, setRecognizeError] = useState<string | null>(null);
  const [recognizeInfo, setRecognizeInfo] = useState<{
    recognized: string[];
    missing: string[];
    warnings: string[];
    ocrUsed: boolean;
  } | null>(null);

  const loadPriceLists = useCallback(async () => {
    setPriceLists(await apiFetch<PriceList[]>("/api/price-lists?scope=mine"));
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [channelData, priceData, warehouseData] = await Promise.all([
          apiFetch<Channel[]>("/api/channels"),
          apiFetch<PriceList[]>("/api/price-lists?scope=mine"),
          apiFetch<Warehouse[]>("/api/warehouses"),
        ]);
        setChannels(channelData);
        setPriceLists(priceData);
        setWarehouses(warehouseData);
      } catch (err) {
        setError(errorMessage(err));
      }
    })();
  }, []);

  useEffect(() => {
    if (cityQuery.trim().length === 0) {
      setCities([]);
      return;
    }
    const timer = setTimeout(() => {
      void apiFetch<City[]>(`/api/cities?q=${encodeURIComponent(cityQuery.trim())}&limit=20`)
        .then(setCities)
        .catch(() => setCities([]));
    }, 220);
    return () => clearTimeout(timer);
  }, [cityQuery]);

  useEffect(() => {
    const current = channels.find((item) => item.id === form.channelId);
    if (!current) {
      setPorts([]);
      return;
    }
    void apiFetch<Port[]>(`/api/ports?countryId=${encodeURIComponent(current.countryId)}`)
      .then(setPorts)
      .catch(() => setPorts([]));
  }, [channels, form.channelId]);

  const channel = useMemo(() => channels.find((item) => item.id === form.channelId) ?? null, [channels, form.channelId]);
  const availablePriceLists = useMemo(
    () => priceLists.filter((list) => list.channel?.id === form.channelId && list.status !== "REJECTED"),
    [priceLists, form.channelId],
  );

  function patch(key: keyof typeof initialForm, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function toIso(value: string) {
    return value ? new Date(`${value}T00:00:00+08:00`).toISOString() : "";
  }

  async function submit() {
    setError(null);
    setSubmitting(true);
    try {
      const created = await apiFetch<{
        id: string;
        chargeableKg: string;
        originalFreight: string;
        referenceFreight: string;
        unitPrice: string;
      }>("/api/shipments", {
        method: "POST",
        body: JSON.stringify({
          originCityId: form.originCityId,
          channelId: form.channelId,
          warehouseId: form.warehouseId,
          portId: form.portId,
          productName: form.productName,
          pieces: Number(form.pieces),
          lengthCm: Number(form.lengthCm),
          widthCm: Number(form.widthCm),
          heightCm: Number(form.heightCm),
          grossWeightKg: Number(form.grossWeightKg),
          originalFreight: Number(form.originalFreight),
          declaredValue: form.declaredValue ? Number(form.declaredValue) : undefined,
          departDate: toIso(form.departDate),
          deadline: form.deadline ? toIso(form.deadline) : undefined,
          priceListId: form.priceListId,
          termsAccepted: firstPublish ? agreed : undefined,
        }),
      });
      setResult(created);
      setForm(initialForm);
      setAgreed(false);
      setSelectedCity(null);
      setCityQuery("");
      setStep(1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function uploadPriceList() {
    if (!uploadFile || !form.channelId) return;
    setUploadMessage(null);
    setUploading(true);
    try {
      const data = new FormData();
      data.append("file", uploadFile);
      data.append("channelId", form.channelId);
      await apiFetch("/api/price-lists", { method: "POST", body: data });
      setUploadMessage("上传成功，价格表已进入审核队列，审核通过后即可用于发布");
      setUploadFile(null);
      await loadPriceLists();
    } catch (err) {
      setUploadMessage(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  async function recognizeShipmentFile() {
    if (!recognizeFile) return;
    setRecognizeError(null);
    setRecognizeInfo(null);
    setRecognizing(true);
    try {
      const data = new FormData();
      data.append("file", recognizeFile);
      const parsed = await apiFetch<ShipmentRecognitionResult>("/api/shipments/recognize", {
        method: "POST",
        body: data,
      });
      const fields = parsed.fields;
      setForm((prev) => ({
        ...prev,
        productName: fields.productName ?? prev.productName,
        pieces: fields.pieces != null ? String(fields.pieces) : prev.pieces,
        lengthCm: fields.lengthCm != null ? String(fields.lengthCm) : prev.lengthCm,
        widthCm: fields.widthCm != null ? String(fields.widthCm) : prev.widthCm,
        heightCm: fields.heightCm != null ? String(fields.heightCm) : prev.heightCm,
        grossWeightKg: fields.grossWeightKg != null ? String(fields.grossWeightKg) : prev.grossWeightKg,
        originalFreight: fields.originalFreight != null ? String(fields.originalFreight) : prev.originalFreight,
        declaredValue: fields.declaredValue != null ? String(fields.declaredValue) : prev.declaredValue,
        departDate: fields.departDate ?? prev.departDate,
        deadline: fields.deadline ?? prev.deadline,
        originCityId: parsed.matches.originCity?.id ?? prev.originCityId,
        channelId: parsed.matches.channel?.id ?? prev.channelId,
        warehouseId: parsed.matches.warehouse?.id ?? prev.warehouseId,
        portId: parsed.matches.port?.id ?? prev.portId,
      }));
      if (parsed.matches.originCity) {
        setSelectedCity({
          id: parsed.matches.originCity.id,
          nameCn: parsed.matches.originCity.nameCn,
          shortName: "",
          province: parsed.matches.originCity.province,
          pinyin: "",
        });
        setCityQuery("");
        setCities([]);
      }
      setRecognizeInfo({
        recognized: parsed.recognizedFields,
        missing: parsed.missingFields,
        warnings: parsed.warnings,
        ocrUsed: parsed.ocrUsed === true,
      });
    } catch (err) {
      setRecognizeError(errorMessage(err));
    } finally {
      setRecognizing(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>发布货件（{step}/3）</CardTitle>
        <CardDescription>系统按渠道 divisor 自动计算体积重、计费重与原运费，前端填写值不作为计费依据</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {result ? (
          <Alert tone="success">
            货件已提交并上架拼单广场（计费重 {kg(result.chargeableKg)}，系统参考运费 ¥{money(result.referenceFreight)}，单价 ¥
            {money(result.unitPrice)}/kg）。实付以你填报的 ¥{money(result.originalFreight)} 为结算依据，无需人工审核。
            <button className="ml-2 underline" onClick={() => setResult(null)}>
              继续发布
            </button>
          </Alert>
        ) : null}

        <div className="rounded-lg border border-dashed p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-medium">上传文件自动填写</p>
              <p className="hint mt-0.5">
                支持 TXT / CSV / XLSX / XLS / PDF / 图片（PNG、JPG、WEBP、BMP）；扫描件与无文本层 PDF 会自动 OCR，识别后回填第 1、2
                步表单，提交前请人工核对
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                accept=".txt,.csv,.xlsx,.xls,.pdf,.png,.jpg,.jpeg,.webp,.bmp"
                onChange={(event) => {
                  setRecognizeFile(event.target.files?.[0] ?? null);
                  setRecognizeError(null);
                  setRecognizeInfo(null);
                }}
                className="block text-sm"
              />
              <Button variant="outline" size="sm" disabled={!recognizeFile || recognizing} onClick={recognizeShipmentFile}>
                {recognizing ? "识别中…" : "识别并填写"}
              </Button>
            </div>
          </div>
          {recognizeError ? (
            <Alert tone="danger" className="mt-3">
              {recognizeError}
            </Alert>
          ) : null}
          {recognizeInfo ? (
            <Alert tone={recognizeInfo.missing.length > 0 ? "warning" : "success"} className="mt-3">
              {recognizeInfo.ocrUsed ? (
                <p className="mb-1 font-medium">扫描件已通过 OCR 识别，请重点核对识别结果</p>
              ) : null}
              <p>
                {recognizeInfo.recognized.length > 0
                  ? `已识别并填写：${recognizeInfo.recognized.join("、")}`
                  : "未识别到可填写字段"}
                {recognizeInfo.missing.length > 0
                  ? `；仍缺少：${recognizeInfo.missing.join("、")}，请手动补充`
                  : "；必填项已全部识别"}
              </p>
              {recognizeInfo.warnings.length > 0 ? (
                <ul className="mt-1 list-inside list-disc">
                  {recognizeInfo.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}
            </Alert>
          ) : null}
        </div>

        <div className="flex items-center gap-2 text-xs">
          {["选择线路", "货件信息", "价格表与提交"].map((label, index) => (
            <div key={label} className="flex items-center gap-2">
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full border text-xs ${
                  step === index + 1 ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground"
                }`}
              >
                {index + 1}
              </span>
              <span className={step === index + 1 ? "font-medium" : "text-muted-foreground"}>{label}</span>
              {index < 2 ? <span className="mx-1 text-muted-foreground">→</span> : null}
            </div>
          ))}
        </div>

        {step === 1 ? (
          <div className="space-y-4">
            <Field label="起运城市" hint="平台统一预置城市，卖家不可新增；支持中文、简称或拼音搜索">
              {selectedCity ? (
                <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                  <span>
                    {selectedCity.province} · {selectedCity.nameCn}
                  </span>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setSelectedCity(null);
                      patch("originCityId", "");
                    }}
                  >
                    重新选择
                  </button>
                </div>
              ) : (
                <>
                  <Input
                    placeholder="例如：深圳 / sz / 广东"
                    value={cityQuery}
                    onChange={(event) => setCityQuery(event.target.value)}
                  />
                  {cities.length > 0 ? (
                    <div className="mt-1 max-h-48 overflow-y-auto rounded-md border">
                      {cities.map((city) => (
                        <button
                          key={city.id}
                          type="button"
                          className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-muted"
                          onClick={() => {
                            setSelectedCity(city);
                            patch("originCityId", city.id);
                            setCities([]);
                          }}
                        >
                          <span>{city.nameCn}</span>
                          <span className="hint">{city.province}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </>
              )}
            </Field>

            <Field label="货代渠道" hint="拼单仅限同渠道、同目的国、同起运城市、同目的港">
              <Select value={form.channelId} onChange={(event) => {
                patch("channelId", event.target.value);
                patch("priceListId", "");
                patch("portId", "");
              }}>
                <option value="">请选择渠道</option>
                {channels.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.countryName} · {item.name}（{item.forwarderName}）
                  </option>
                ))}
              </Select>
            </Field>

            {channel ? (
              <div className="grid gap-3 rounded-lg bg-muted/50 p-4 text-sm sm:grid-cols-3">
                <div>
                  <p className="hint">目的国</p>
                  <p className="font-medium">{channel.countryName}</p>
                </div>
                <div>
                  <p className="hint">体积重系数</p>
                  <p className="font-medium">÷ {channel.divisor}</p>
                </div>
                <div>
                  <p className="hint">参考时效</p>
                  <p className="font-medium">{channel.transitDays ?? "以货代为准"}（货代自报）</p>
                </div>
                <p className="hint sm:col-span-3">
                  渠道名称、时效、价格均由货代自报，平台不核验，最终以货代实际执行为准。
                </p>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="目的港港口" hint={channel ? "平台按目的国预置，选定后不可与其他港口拼单" : "请先选择货代渠道"}>
                <Select
                  value={form.portId}
                  disabled={!form.channelId}
                  onChange={(event) => patch("portId", event.target.value)}
                >
                  <option value="">{form.channelId ? "请选择目的港" : "请先选择渠道"}</option>
                  {ports.map((port) => (
                    <option key={port.id} value={port.id}>
                      {port.nameCn}（{port.code}）
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="目的地仓库代码" hint="平台统一录入，若无可选代码请联系在线客服添加">
                <Select
                  value={form.warehouseId}
                  onChange={(event) => patch("warehouseId", event.target.value)}
                  disabled={warehouses.length === 0}
                >
                  <option value="">{warehouses.length === 0 ? "暂无可选仓库" : "请选择目的地仓库代码"}</option>
                  {warehouses.map((warehouse) => (
                    <option key={warehouse.id} value={warehouse.id}>
                      {warehouse.code}
                    </option>
                  ))}
                </Select>
              </Field>
              {warehouses.length === 0 ? (
                <p className="hint sm:col-span-2">
                  暂无可选目的地仓库代码，请
                  <Link href="/chat" className="text-primary hover:underline">
                    联系在线客服
                  </Link>
                  添加后再发布。
                </p>
              ) : null}
              {form.channelId && ports.length === 0 ? (
                <p className="hint sm:col-span-2">该目的国暂无可用港口，请联系平台补充后再发布。</p>
              ) : null}
            </div>

            <div className="flex justify-end">
              <Button
                disabled={!form.originCityId || !form.channelId || !form.warehouseId || !form.portId}
                onClick={() => setStep(2)}
              >
                下一步
              </Button>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-4">
            <Field label="品名" hint="平台仅向其他卖家展示「普通货物」；禁运/敏感品名将被拦截">
              <Input
                value={form.productName}
                onChange={(event) => patch("productName", event.target.value)}
                placeholder="例如：棉质家居服"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-4">
              <Field label="件数">
                <Input type="number" min={1} value={form.pieces} onChange={(event) => patch("pieces", event.target.value)} />
              </Field>
              <Field label="长 (cm)">
                <Input type="number" min={1} value={form.lengthCm} onChange={(event) => patch("lengthCm", event.target.value)} />
              </Field>
              <Field label="宽 (cm)">
                <Input type="number" min={1} value={form.widthCm} onChange={(event) => patch("widthCm", event.target.value)} />
              </Field>
              <Field label="高 (cm)">
                <Input type="number" min={1} value={form.heightCm} onChange={(event) => patch("heightCm", event.target.value)} />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="整票实重 (kg)">
                <Input
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={form.grossWeightKg}
                  onChange={(event) => patch("grossWeightKg", event.target.value)}
                />
              </Field>
              <Field label="本次原运费 (CNY)" hint="以你填报的金额结算，系统参考值仅作提示">
                <Input
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={form.originalFreight}
                  onChange={(event) => patch("originalFreight", event.target.value)}
                />
              </Field>
              <Field label="申报货值 (CNY)" hint="选填，用于保险金额参考">
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.declaredValue}
                  onChange={(event) => patch("declaredValue", event.target.value)}
                />
              </Field>
              <Field label="计划发运日期">
                <Input type="date" value={form.departDate} onChange={(event) => patch("departDate", event.target.value)} />
              </Field>
            </div>
            <Field label="最晚派送日期" hint="必须晚于计划发运日期；满 2 小时未拼单的货件将标记为临期">
              <Input type="date" value={form.deadline} onChange={(event) => patch("deadline", event.target.value)} />
            </Field>

            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(1)}>
                上一步
              </Button>
              <Button
                disabled={
                  !form.productName.trim() ||
                  !form.lengthCm ||
                  !form.widthCm ||
                  !form.heightCm ||
                  !form.grossWeightKg ||
                  !form.originalFreight ||
                  !form.departDate
                }
                onClick={() => setStep(3)}
              >
                下一步
              </Button>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">选择价格表</p>
              <Button variant="outline" size="sm" onClick={() => setUploadOpen(true)}>
                上传新价格表
              </Button>
            </div>
            {availablePriceLists.length === 0 ? (
              <Empty>该渠道还没有可用价格表，请先上传（审核通过后才能用于发布）</Empty>
            ) : (
              <div className="space-y-2">
                {availablePriceLists.map((list) => (
                  <label
                    key={list.id}
                    className={`flex cursor-pointer items-center justify-between rounded-md border p-3 text-sm ${
                      form.priceListId === list.id ? "border-primary bg-primary/5" : ""
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="priceList"
                        checked={form.priceListId === list.id}
                        onChange={() => patch("priceListId", list.id)}
                      />
                      价格表 v{list.version}
                      <span className="hint">{list.channel?.name}</span>
                    </span>
                    <StatusBadge status={list.status} label={list.status === "APPROVED" ? "已过审" : "待审核"} />
                  </label>
                ))}
              </div>
            )}

            <div className="rounded-lg border bg-muted/40 p-4 text-sm">
              <p className="font-medium">发布后说明</p>
              <ul className="mt-2 list-inside list-disc space-y-1 text-muted-foreground">
                <li>货件提交后状态为「待拼单」，即刻进入拼单广场等待同线路卖家匹配，无需人工审核</li>
                <li>品名对其他卖家恒为「普通货物」，不会泄露任何字符</li>
                <li>原运费由服务端按渠道档位单价 × 计费重计算，不可前端修改</li>
              </ul>
            </div>

            {firstPublish ? (
              <label className="flex items-start gap-2 rounded-lg border bg-amber-50/50 p-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={agreed}
                  onChange={(event) => setAgreed(event.target.checked)}
                />
                <span>
                  我已阅读并同意《跨境拼PIN发布免责声明》：渠道名称、时效、报价及轨迹信息由货代提供，平台不核验；发布人对申报信息的真实性负责。
                </span>
              </label>
            ) : null}

            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(2)}>
                上一步
              </Button>
              <Button disabled={!form.priceListId || submitting || (firstPublish && !agreed)} onClick={submit}>
                {submitting ? "提交中…" : "提交货件"}
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>

      <Dialog
        open={uploadOpen}
        title="上传价格表"
        onClose={() => setUploadOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setUploadOpen(false)}>
              关闭
            </Button>
            <Button disabled={!uploadFile || uploading} onClick={uploadPriceList}>
              {uploading ? "上传中…" : "上传"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            支持 TXT / CSV / XLSX，最大 20MB。PDF 暂不支持文本层解析，请转成表格后上传。
          </p>
          <p className="hint">
            没有现成表格？下载上传模板：
            <a
              href="/templates/price-list-template.xlsx"
              download
              className="text-primary hover:underline"
            >
              Excel 模板
            </a>
            {" / "}
            <a
              href="/templates/price-list-template.csv"
              download
              className="text-primary hover:underline"
            >
              CSV 模板
            </a>
          </p>
          <input
            type="file"
            accept=".txt,.csv,.xlsx,.xls,.pdf"
            onChange={(event) => setUploadFile(event.target.files?.[0] ?? null)}
            className="block w-full text-sm"
          />
          {form.channelId ? <p className="hint">上传至渠道：{channel?.name}</p> : <Alert tone="warning">请先在第 1 步选择渠道</Alert>}
          {uploadMessage ? <Alert tone={uploadMessage.includes("成功") ? "success" : "danger"}>{uploadMessage}</Alert> : null}
        </div>
      </Dialog>
    </Card>
  );
}
