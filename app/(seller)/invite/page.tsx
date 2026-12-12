"use client";

import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { money } from "@/lib/utils";
import { formatDate, formatDateTime } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Stat } from "@/components/ui/card";
import { Alert, Empty, Spinner } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";

interface InviteView {
  code: string;
  link: string;
  couponAmount: string;
  couponValidDays: number;
  invitedCount: number;
  qualifiedCount: number;
  invitees: { company: string | null; email: string; createdAt: string; qualifiedAt: string | null }[];
  coupons: {
    id: string;
    amount: string;
    scope: string;
    status: string;
    usedAt: string | null;
    usedMatchCode: string | null;
    expiresAt: string | null;
    createdAt: string;
  }[];
}

const COUPON_STATUS_LABELS: Record<string, string> = {
  UNUSED: "可用",
  USED: "已使用",
  EXPIRED: "已过期",
  VOID: "已作废",
};

export default function InvitePage() {
  const [data, setData] = useState<InviteView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setData(await apiFetch<InviteView>("/api/invites/me"));
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied("复制失败，请手动选择复制");
    }
  }

  if (loading) {
    return (
      <div className="page-shell flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner /> 加载邀请信息…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="page-shell">
        <Alert tone="danger">{error ?? "邀请信息加载失败"}</Alert>
      </div>
    );
  }

  const usableCoupons = data.coupons.filter((item) => item.status === "UNUSED").length;

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">邀请有礼</h1>
        <p className="hint mt-1">
          好友通过你的邀请码注册，并在其首笔拼单成立且完成平台服务费支付后，你可得
          {` ${money(data.couponAmount)} 元抵用券（仅抵扣平台服务费，有效期 ${data.couponValidDays} 天）`}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="border-primary/50 bg-accent/40">
          <CardHeader>
            <CardDescription>我的邀请码</CardDescription>
            <CardTitle className="font-mono text-3xl tracking-widest text-primary">{data.code}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => copy(data.code, "邀请码已复制")}>
              复制邀请码
            </Button>
            <Button size="sm" variant="outline" onClick={() => copy(data.link, "邀请链接已复制")}>
              复制邀请链接
            </Button>
          </CardContent>
          <p className="px-6 pb-4 font-mono text-xs text-muted-foreground break-all">{data.link}</p>
        </Card>

        <Stat label="已邀请" value={`${data.invitedCount} 人`} hint="通过你的邀请码注册" />
        <Stat
          label="已达标"
          value={`${data.qualifiedCount} 人`}
          hint="首笔拼单已支付，奖励已发放"
        />
      </div>

      {copied ? <Alert tone="info">{copied}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle>我的抵用券</CardTitle>
          <CardDescription>共 {data.coupons.length} 张，可用 {usableCoupons} 张；下一笔拼单成立时自动抵扣平台服务费</CardDescription>
        </CardHeader>
        <CardContent>
          {data.coupons.length === 0 ? (
            <Empty>还没有抵用券，邀请好友下单即可获得</Empty>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>面额</TH>
                    <TH>状态</TH>
                    <TH>抵扣范围</TH>
                    <TH>获得时间</TH>
                    <TH>有效期至</TH>
                    <TH>使用于</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.coupons.map((item) => (
                    <TR key={item.id}>
                      <TD className="tabular-nums font-medium">¥{money(item.amount)}</TD>
                      <TD>
                        <Badge tone={item.status === "UNUSED" ? "success" : item.status === "USED" ? "info" : "warning"}>
                          {COUPON_STATUS_LABELS[item.status] ?? item.status}
                        </Badge>
                      </TD>
                      <TD className="text-xs">
                        {item.scope === "PLATFORM_FEE" ? "平台服务费" : item.scope}
                      </TD>
                      <TD className="text-xs">{formatDateTime(item.createdAt)}</TD>
                      <TD className="text-xs">{item.expiresAt ? formatDate(item.expiresAt) : "长期有效"}</TD>
                      <TD className="text-xs">{item.usedMatchCode ?? (item.usedAt ? "已使用" : "-")}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>邀请记录</CardTitle>
          <CardDescription>被邀请人信息做脱敏展示</CardDescription>
        </CardHeader>
        <CardContent>
          {data.invitees.length === 0 ? (
            <Empty>还没有邀请记录，把邀请链接发给同行试试</Empty>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>企业</TH>
                    <TH>邮箱</TH>
                    <TH>注册时间</TH>
                    <TH>达标情况</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.invitees.map((item, index) => (
                    <TR key={`${item.email}-${index}`}>
                      <TD>{item.company ?? "未命名企业"}</TD>
                      <TD className="text-xs">{item.email}</TD>
                      <TD className="text-xs">{formatDateTime(item.createdAt)}</TD>
                      <TD>
                        {item.qualifiedAt ? (
                          <Badge tone="success">已达标 {formatDate(item.qualifiedAt)}</Badge>
                        ) : (
                          <Badge tone="warning">待首笔支付</Badge>
                        )}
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
