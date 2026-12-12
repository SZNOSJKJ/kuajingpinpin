"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiFetch, errorMessage } from "@/lib/client";
import { Alert, Empty, Spinner } from "@/components/ui/misc";
import { Input as TextInput } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface SensitiveItem {
  id: string;
  name: string;
  category: string;
  aliases: string[];
  remark: string | null;
}

export default function SensitiveHelpPage() {
  const [items, setItems] = useState<SensitiveItem[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<SensitiveItem[]>("/api/sensitive-goods")
      .then(setItems)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  const grouped = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const filtered = keyword
      ? items.filter(
          (item) =>
            item.name.toLowerCase().includes(keyword) ||
            item.category.toLowerCase().includes(keyword) ||
            item.aliases.some((alias) => alias.toLowerCase().includes(keyword)),
        )
      : items;
    const map = new Map<string, SensitiveItem[]>();
    filtered.forEach((item) => {
      const list = map.get(item.category) ?? [];
      list.push(item);
      map.set(item.category, list);
    });
    return Array.from(map.entries());
  }, [items, query]);

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">禁运 / 敏感货清单</h1>
        <p className="hint mt-1">
          清单维护在平台数据库中，发布货件时系统会按品名与别名做全角、简繁、空格归一后的匹配拦截
        </p>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      <div className="max-w-md">
        <TextInput
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索品名、类目或别名"
        />
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> 加载中…
        </div>
      ) : grouped.length === 0 ? (
        <Empty>没有匹配的敏感货条目</Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {grouped.map(([category, list]) => (
            <Card key={category}>
              <CardHeader>
                <CardTitle className="text-sm">{category}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {list.map((item) => (
                  <span key={item.id} className="rounded-full border bg-muted/60 px-2.5 py-1 text-xs">
                    {item.name}
                    {item.aliases.length > 0 ? (
                      <span className="ml-1 text-muted-foreground">（{item.aliases.join("、")}）</span>
                    ) : null}
                  </span>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <p className="hint">
        不确定是否可运？
        <Link href="/chat" className="ml-1 text-primary hover:underline">
          联系客服确认
        </Link>
      </p>
    </div>
  );
}
