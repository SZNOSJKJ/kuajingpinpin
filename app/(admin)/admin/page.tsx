"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, errorMessage } from "@/lib/client";
import { Alert, Spinner } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Stat } from "@/components/ui/card";

interface Counts {
  priceLists: number;
  drafts: number;
  draftsRisk: number;
  forwarders: number;
  sensitive: number;
  queue: number;
  onlineAgents: number;
  shipments: number;
}

export default function AdminHomePage() {
  const [counts, setCounts] = useState<Counts | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [priceLists, drafts, forwarders, sensitive, queue, shipments] = await Promise.all([
          apiFetch<unknown[]>("/api/price-lists?scope=review"),
          apiFetch<{ status: string; riskFlag: string | null }[]>("/api/channel-drafts"),
          apiFetch<unknown[]>("/api/forwarders"),
          apiFetch<unknown[]>("/api/sensitive-goods"),
          apiFetch<{ onlineAgents: number; queue: unknown[] }>("/api/admin/chat/queue"),
          apiFetch<unknown[]>("/api/shipments"),
        ]);
        setCounts({
          priceLists: priceLists.length,
          drafts: drafts.filter((draft) => draft.status === "DRAFT" || draft.status === "NEEDS_REVIEW").length,
          draftsRisk: drafts.filter((draft) => Boolean(draft.riskFlag)).length,
          forwarders: forwarders.length,
          sensitive: sensitive.length,
          queue: queue.queue.length,
          onlineAgents: queue.onlineAgents,
          shipments: shipments.length,
        });
      } catch (err) {
        setError(errorMessage(err));
      }
    })();
  }, []);

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">后台首页</h1>
        <p className="hint mt-1">基础数据维护、价格表审核、渠道草案确认与客服工作台</p>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {!counts ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> 加载概览…
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="待审核价格表" value={counts.priceLists} hint="卖家上传后进入审核队列" />
          <Stat label="待处理渠道草案" value={counts.drafts} hint={`其中 ${counts.draftsRisk} 条含风险标记`} />
          <Stat label="排队会话" value={counts.queue} hint={`在线客服 ${counts.onlineAgents} 人`} />
          <Stat label="货件总数" value={counts.shipments} hint={`货代 ${counts.forwarders} 家 · 敏感货 ${counts.sensitive} 条`} />
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {[
          {
            title: "基础数据",
            description: "维护货代、渠道与查看国家 / 城市预置数据；城市与敏感货清单由平台统一管理",
            href: "/admin/base-data",
          },
          {
            title: "价格表审核",
            description: "审核卖家上传的价格表；PDF 暂不支持文本层解析，需人工录入",
            href: "/admin/price-lists",
          },
          {
            title: "渠道草案",
            description: "确认解析出的渠道草案后才会创建/更新正式渠道，草案绝不自动激活",
            href: "/admin/channel-drafts",
          },
          {
            title: "客服工作台",
            description: "查看排队会话、客服负载与在线状态，可调整技能与并发上限",
            href: "/admin/chat",
          },
        ].map((item) => (
          <Card key={item.href}>
            <CardHeader>
              <CardTitle>{item.title}</CardTitle>
              <CardDescription>{item.description}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" asChild>
                <Link href={item.href}>进入</Link>
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
