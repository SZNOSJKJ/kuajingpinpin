"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiFetch, errorMessage, ApiClientError } from "@/lib/client";
import { kg, money, cn } from "@/lib/utils";
import { formatDate, daysLeft } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Select, Alert, Empty, Spinner, Dialog } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { SupportChatWidget } from "@/components/chat/support-chat-widget";
import { buildAmazonMarketQuery, filterAmazonWarehouses } from "@/lib/market/amazon";

interface MarketItem {
  id: string;
  productName: string;
  pieces: number;
  chargeableKg: string;
  grossWeightKg: string;
  volumeWeightKg: string;
  departDate: string;
  deadline: string | null;
  channelName: string;
  channelTransitDays: string | null;
  forwarderId: string;
  forwarderName: string;
  countryName: string;
  originCityLabel: string;
  portName: string | null;
  cargoType: "BULKY" | "HEAVY";
  warehouseCode: string | null;
  laneMatched: boolean;
  estimateReason: string | null;
  lastMile: { city: string; unitPrice: string; fee: string } | null;
  estimate: { savingChargeKg: string; savingTotal: string; savingRate: string } | null;
}
interface SearchResult {
  total: number;
  page: number;
  pageSize: number;
  originCities: { id: string; nameCn: string; province: string }[];
  destinationCities: string[];
  items: MarketItem[];
}
interface Country {
  id: string;
  nameCn: string;
}
interface Channel {
  id: string;
  name: string;
  countryId: string;
  forwarderId: string;
  forwarderName: string;
  usLocalTruck?: boolean;
  expressFirstMile?: boolean;
}
interface Port {
  id: string;
  countryId: string;
  countryName: string;
  code: string;
  nameCn: string;
  city: string | null;
}
interface Warehouse {
  id: string;
  code: string;
  name: string;
  active: boolean;
  isAmazon: boolean;
}
interface MyShipment {
  id: string;
  productName: string;
  status: string;
  channel: { id: string; name: string };
  country: { nameCn: string };
  originCity: { nameCn: string };
}

/** 拼单广场各类目入口：页面内快捷导航据此渲染，并排除当前所在类目 */
const MARKET_CATEGORY_LINKS = [
  { href: "/market", label: "拼单广场（可选代理）" },
  { href: "/market/no-forwarder", label: "拼单广场（不可选代理）" },
  { href: "/market/express-first-mile", label: "快递派头程拼" },
  { href: "/market/us-local", label: "美国同城卡派拼单" },
  { href: "/market/amazon", label: "亚马逊快拼" },
] as const;

// 通用企业后缀：脱敏时保留，避免暴露货代品牌关键词
const FORWARDER_SUFFIXES = [
  "国际货运代理有限公司",
  "国际物流有限公司",
  "货运代理有限公司",
  "供应链有限公司",
  "物流有限公司",
  "国际货运代理",
  "国际物流",
  "货运代理",
  "供应链",
  "物流",
  "有限公司",
];

/** 可拼货件卡片脱敏货代名：保留首部与通用后缀，中间品牌关键词用 *** 代替 */
function maskForwarderName(name: string): string {
  const suffix = FORWARDER_SUFFIXES.find((item) => name.endsWith(item)) ?? "";
  const head = suffix ? name.slice(0, name.length - suffix.length) : name;
  const kept = head.slice(0, 2);
  return `${kept}***${suffix}`;
}

export function MarketBoard({
  allowForwarder,
  usLocalTruck = false,
  amazon = false,
  expressFirstMile = false,
}: {
  allowForwarder: boolean;
  usLocalTruck?: boolean;
  amazon?: boolean;
  expressFirstMile?: boolean;
}) {
  const currentMarketHref = amazon
    ? "/market/amazon"
    : expressFirstMile
      ? "/market/express-first-mile"
      : usLocalTruck
        ? "/market/us-local"
        : allowForwarder
          ? "/market"
          : "/market/no-forwarder";

  const [result, setResult] = useState<SearchResult | null>(null);
  const [countries, setCountries] = useState<Country[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [ports, setPorts] = useState<Port[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [myShipments, setMyShipments] = useState<MyShipment[]>([]);

  const [filters, setFilters] = useState({
    myShipmentId: "",
    countryId: "",
    originCityId: "",
    forwarderId: "",
    channelId: "",
    warehouseId: "",
    city: "",
    portId: "",
    deadlineWithinDays: "",
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [applying, setApplying] = useState<MarketItem | null>(null);
  const [applyNote, setApplyNote] = useState<string | null>(null);
  const [applyBusy, setApplyBusy] = useState(false);

  const categoryChannels = useMemo(
    () =>
      usLocalTruck
        ? channels.filter((channel) => channel.usLocalTruck)
        : expressFirstMile
          ? channels.filter((channel) => channel.expressFirstMile)
          : amazon
            ? channels.filter((channel) => !channel.usLocalTruck)
            : channels,
    [channels, usLocalTruck, amazon, expressFirstMile],
  );

  const amazonWarehouses = useMemo(() => filterAmazonWarehouses(warehouses), [warehouses]);

  const forwarders = useMemo(() => {
    const map = new Map<string, string>();
    categoryChannels.forEach((channel) => map.set(channel.forwarderId, channel.forwarderName));
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [categoryChannels]);

  const cityOptions = useMemo(() => {
    const set = new Set<string>();
    ports.forEach((port) => {
      if (filters.countryId && port.countryId !== filters.countryId) return;
      const city = port.city ?? port.nameCn;
      if (city) set.add(city);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [ports, filters.countryId]);

  const visiblePorts = useMemo(
    () =>
      ports.filter(
        (port) =>
          (!filters.countryId || port.countryId === filters.countryId) &&
          (!filters.city || (port.city ?? port.nameCn) === filters.city),
      ),
    [ports, filters.countryId, filters.city],
  );

  const search = useCallback(async () => {
    setLoading(true);
    try {
      const params = amazon
        ? buildAmazonMarketQuery(filters)
        : (() => {
            const next = new URLSearchParams();
            Object.entries(filters).forEach(([key, value]) => {
              if (value) next.set(key, value);
            });
            next.set("pageSize", "24");
            if (usLocalTruck) next.set("usLocalTruck", "1");
            if (expressFirstMile) next.set("expressFirstMile", "1");
            // 不可选代理：选择「我的货件」后，仅展示与其同线路、可拼单的货件
            if (!allowForwarder && filters.myShipmentId) next.set("laneMatchedOnly", "1");
            return next;
          })();
      setResult(await apiFetch<SearchResult>(`/api/market?${params.toString()}`));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [filters, allowForwarder, usLocalTruck, amazon, expressFirstMile]);

  useEffect(() => {
    void (async () => {
      try {
        const [countryData, channelData, shipmentData, portData, warehouseData] = await Promise.all([
          apiFetch<Country[]>("/api/countries"),
          apiFetch<Channel[]>("/api/channels?mine=1"),
          apiFetch<MyShipment[]>("/api/shipments?status=PENDING_REVIEW"),
          apiFetch<Port[]>("/api/ports"),
          apiFetch<Warehouse[]>("/api/warehouses"),
        ]);
        setCountries(countryData);
        setChannels(channelData);
        setMyShipments(shipmentData);
        setPorts(portData);
        setWarehouses(warehouseData);
      } catch (err) {
        setError(errorMessage(err));
      }
    })();
  }, []);

  useEffect(() => {
    void search();
  }, [search]);

  async function apply() {
    if (!applying || !filters.myShipmentId) return;
    setApplyBusy(true);
    setApplyNote(null);
    try {
      await apiFetch("/api/matches", {
        method: "POST",
        body: JSON.stringify({ myShipmentId: filters.myShipmentId, targetShipmentId: applying.id }),
      });
      setApplyNote("拼单已发起，等待双方确认。");
      void search();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "PARTY_LIMIT_EXCEEDED") {
        setApplyNote("该拼单已满两方，请选择其他货件。");
      } else {
        setApplyNote(errorMessage(err));
      }
    } finally {
      setApplyBusy(false);
    }
  }

  return (
    <div className="page-shell space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {expressFirstMile
              ? "快递派头程拼"
              : amazon
                ? "亚马逊快拼"
                : usLocalTruck
                  ? "美国同城卡派拼单"
                  : allowForwarder
                    ? "拼单广场（可选代理）"
                    : "拼单广场（不可选代理）"}
          </h1>
          <p className="hint mt-1">
            {expressFirstMile
              ? "由平台按渠道统一安排货代（不可选代理），可按国家、渠道、距离截单时间等筛选；仅同渠道、同目的国、同起运城市、同目的港的货件可拼单；品名统一为「普通货物」"
              : amazon
                ? "按国家、代理、渠道与亚马逊仓库代码筛选，仅同渠道、同目的国、同起运城市、同目的港、同亚马逊仓库的货件可拼单；品名统一为「普通货物」"
                : usLocalTruck
                ? "可指定货代与渠道，仅同渠道、同目的国、同起运城市、同目的地城市可拼单；尾程由平台统一派送，最终报价以平台为准，费用分为代理运费、平台服务费、尾程派送费三笔"
                : allowForwarder
                  ? "可自主选择货代与渠道，仅展示同渠道、同目的国、同起运城市、同目的港可拼的货件；品名统一为「普通货物」"
                  : "由平台按渠道统一安排货代，可按目的地、渠道、目的港、目的地城市筛选；品名统一为「普通货物」"}
          </p>
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          <button
            type="button"
            className="text-primary hover:underline sm:hidden"
            onClick={() => window.dispatchEvent(new Event("support-chat:open"))}
          >
            在线客服
          </button>
          {MARKET_CATEGORY_LINKS.filter((item) => item.href !== currentMarketHref).map((item) => (
            <Link key={item.href} href={item.href} className="text-primary hover:underline">
              {item.label}
            </Link>
          ))}
        </div>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">筛选条件</CardTitle>
        </CardHeader>
        <CardContent
          className={cn("grid gap-3 sm:grid-cols-2", allowForwarder ? "lg:grid-cols-6" : "lg:grid-cols-4")}
        >
          <Field
            label={allowForwarder ? "我的货件（用于估算节约）" : "我的货件（筛选同线路可拼货件）"}
            className="lg:col-span-2"
          >
            <Select
              value={filters.myShipmentId}
              onChange={(event) => setFilters((prev) => ({ ...prev, myShipmentId: event.target.value }))}
            >
              <option value="">不选择（仅浏览）</option>
              {myShipments.map((shipment) => (
                <option key={shipment.id} value={shipment.id}>
                  {shipment.productName} · {shipment.originCity.nameCn} → {shipment.country.nameCn} ·{" "}
                  {shipment.channel.name}
                </option>
              ))}
            </Select>
          </Field>
          {usLocalTruck ? null : (
            <Field label={allowForwarder ? "目的国" : "目的地"}>
              <Select
                value={filters.countryId}
                onChange={(event) =>
                  setFilters((prev) => ({
                    ...prev,
                    countryId: event.target.value,
                    originCityId: "",
                    city: "",
                    portId: "",
                    ...(allowForwarder ? {} : { channelId: "" }),
                  }))
                }
              >
                <option value="">全部</option>
                {countries.map((country) => (
                  <option key={country.id} value={country.id}>
                    {country.nameCn}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {allowForwarder && !amazon ? (
            <Field label="货代收货城市">
              <Select
                value={filters.originCityId}
                onChange={(event) => setFilters((prev) => ({ ...prev, originCityId: event.target.value }))}
              >
                <option value="">全部</option>
                {(result?.originCities ?? []).map((city) => (
                  <option key={city.id} value={city.id}>
                    {city.province} · {city.nameCn}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {allowForwarder ? (
            <Field label={amazon ? "代理（货代）" : "货代"} hint="仅显示你在「我的货代」中添加的货代">
              <Select
                value={filters.forwarderId}
                onChange={(event) =>
                  setFilters((prev) => ({ ...prev, forwarderId: event.target.value, channelId: "" }))
                }
              >
                <option value="">{forwarders.length === 0 ? "暂无自己添加的货代" : "全部"}</option>
                {forwarders.map((forwarder) => (
                  <option key={forwarder.id} value={forwarder.id}>
                    {forwarder.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label="渠道">
            <Select
              value={filters.channelId}
              onChange={(event) => setFilters((prev) => ({ ...prev, channelId: event.target.value }))}
            >
              <option value="">全部</option>
              {categoryChannels
                .filter((channel) => !filters.forwarderId || channel.forwarderId === filters.forwarderId)
                .filter((channel) => !filters.countryId || channel.countryId === filters.countryId)
                .map((channel) => (
                  <option key={channel.id} value={channel.id}>
                    {channel.name}
                  </option>
                ))}
            </Select>
          </Field>
          {!allowForwarder || usLocalTruck ? (
            <Field label="目的地城市">
              <Select
                value={filters.city}
                onChange={(event) =>
                  setFilters((prev) => ({ ...prev, city: event.target.value, portId: "" }))
                }
              >
                <option value="">全部</option>
                {(usLocalTruck ? result?.destinationCities ?? [] : cityOptions).map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {usLocalTruck || amazon ? null : (
            <Field label={allowForwarder ? "目的地港口" : "目的港"}>
              <Select
                value={filters.portId}
                onChange={(event) => setFilters((prev) => ({ ...prev, portId: event.target.value }))}
              >
                <option value="">全部</option>
                {visiblePorts.map((port) => (
                  <option key={port.id} value={port.id}>
                    {filters.countryId
                      ? `${port.nameCn}（${port.code}）`
                      : `${port.countryName} · ${port.nameCn}（${port.code}）`}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {allowForwarder && !usLocalTruck ? (
            <Field label={amazon ? "亚马逊仓库代码" : "目的地仓库代码"}>
              <Select
                value={filters.warehouseId}
                onChange={(event) => setFilters((prev) => ({ ...prev, warehouseId: event.target.value }))}
              >
                <option value="">全部</option>
                {(amazon ? amazonWarehouses : warehouses).map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>
                    {warehouse.code}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label="距离截单时间">
            <Select
              value={filters.deadlineWithinDays}
              onChange={(event) => setFilters((prev) => ({ ...prev, deadlineWithinDays: event.target.value }))}
            >
              <option value="">不限</option>
              <option value="3">3 天内截单</option>
              <option value="7">7 天内截单</option>
              <option value="14">14 天内截单</option>
            </Select>
          </Field>
          <div className="flex items-end">
            <Button className="w-full" onClick={() => void search()}>
              搜索
            </Button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
          <Spinner /> 正在匹配…
        </div>
      ) : !result || result.items.length === 0 ? (
        <Empty>没有符合条件的可拼货件，换个筛选条件试试</Empty>
      ) : (
        <>
          <p className="hint">共 {result.total} 票可拼货件</p>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {result.items.map((item) => {
              const left = daysLeft(item.deadline);
              return (
                <Card key={item.id} className="flex flex-col">
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between">
                      <Badge tone="muted">普通货物</Badge>
                      <Badge tone={item.cargoType === "BULKY" ? "info" : "warning"}>
                        {item.cargoType === "BULKY" ? "抛货" : "重货"}
                      </Badge>
                    </div>
                    <CardTitle className="mt-2 text-sm">
                      {item.originCityLabel} → {item.countryName}
                      {item.portName ? ` · ${item.portName}` : ""}
                    </CardTitle>
                    <p className="hint">
                      {allowForwarder ? `${maskForwarderName(item.forwarderName)} · ` : ""}
                      {item.channelName}
                      {item.channelTransitDays ? ` · ${item.channelTransitDays}` : ""}
                    </p>
                    {amazon && item.warehouseCode ? (
                      <p className="hint">亚马逊仓库 {item.warehouseCode}</p>
                    ) : null}
                    {item.lastMile ? (
                      <p className="hint">
                        尾程派送（{item.lastMile.city}）：{item.lastMile.unitPrice} 元/kg，本票约 ¥
                        {money(item.lastMile.fee)}
                      </p>
                    ) : null}
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col gap-3">
                    <div className="grid grid-cols-4 gap-2 text-sm">
                      <div>
                        <p className="hint">实重</p>
                        <p className="font-medium tabular-nums">{kg(item.grossWeightKg)}</p>
                      </div>
                      <div>
                        <p className="hint">体积重</p>
                        <p className="font-medium tabular-nums">{kg(item.volumeWeightKg)}</p>
                      </div>
                      <div>
                        <p className="hint">计费重</p>
                        <p className="font-medium tabular-nums text-primary">{kg(item.chargeableKg)}</p>
                      </div>
                      <div>
                        <p className="hint">件数</p>
                        <p className="font-medium tabular-nums">{item.pieces}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      <div>
                        <p className="hint">发运日期</p>
                        <p className="font-medium">{formatDate(item.departDate)}</p>
                      </div>
                      <div>
                        <p className="hint">截止</p>
                        <p className="font-medium">
                          {item.deadline
                            ? `${formatDate(item.deadline)}${left !== null && left >= 0 ? `（剩 ${left} 天）` : ""}`
                            : "不限"}
                        </p>
                      </div>
                    </div>

                    {item.estimate ? (
                      <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
                        <p>
                          预计节约 <span className="font-semibold">¥{money(item.estimate.savingTotal)}</span>
                          <span className="ml-2 text-xs">（{item.estimate.savingRate}%）</span>
                        </p>
                        <p className="mt-1 text-xs">合并计费重节约 {kg(item.estimate.savingChargeKg)}</p>
                      </div>
                    ) : (
                      <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
                        {filters.myShipmentId
                          ? item.estimateReason ?? "不可拼单"
                          : "选择「我的货件」后可查看预计节约"}
                      </p>
                    )}

                    <div className="mt-auto">
                      <Button
                        className="w-full"
                        disabled={!filters.myShipmentId || !item.laneMatched || !item.estimate}
                        onClick={() => {
                          setApplying(item);
                          setApplyNote(null);
                        }}
                      >
                        发起拼单
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}

      <Dialog
        open={Boolean(applying)}
        title="确认发起拼单"
        onClose={() => setApplying(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setApplying(null)}>
              取消
            </Button>
            <Button disabled={applyBusy || Boolean(applyNote)} onClick={apply}>
              {applyBusy ? "提交中…" : "确认发起"}
            </Button>
          </>
        }
      >
        {applying ? (
          <div className="space-y-3 text-sm">
            <p>
              {applying.originCityLabel} → {applying.countryName}
              {applying.portName ? ` · ${applying.portName}` : ""} · {applying.channelName}
            </p>
            <p className="hint">对方货件计费重 {kg(applying.chargeableKg)}</p>
            {applying.estimate ? (
              <Alert tone="success">
                预计节约 ¥{money(applying.estimate.savingTotal)}，平台服务费为节约额的 30%，剩余 70% 双方平分。
              </Alert>
            ) : null}
            <p className="text-muted-foreground">
              发起后需双方各自确认，双方确认完成即生成费用单并自动投保。若组合无节约，系统会拒绝成单。
            </p>
            {usLocalTruck ? (
              <p className="text-muted-foreground">
                本类目成单后共 3 笔费用：代理运费支付给货代，平台服务费与尾程派送费支付给平台；尾程报价以平台为准。
              </p>
            ) : null}
            {applyNote ? <Alert tone={applyNote.includes("已发起") ? "success" : "warning"}>{applyNote}</Alert> : null}
            {applyNote?.includes("已发起") ? (
              <Link href="/orders" className="text-primary hover:underline">
                前往「我的拼单」查看并确认
              </Link>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      <SupportChatWidget />
    </div>
  );
}
