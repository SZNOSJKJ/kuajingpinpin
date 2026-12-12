"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { formatDateTime } from "@/lib/constants";
import { Alert, Dialog, Empty, Spinner } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/label";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/misc";

interface UserRow {
  id: string;
  email: string;
  role: "ADMIN" | "CS" | "SELLER";
  company: string | null;
  verified: boolean;
  verifyStatus: "PENDING" | "APPROVED" | "REJECTED";
  verifyRemark: string | null;
  businessLicenseUrl: string | null;
  disabled: boolean;
  createdAt: string;
  _count: { shipments: number; payments: number };
}

const VERIFY_LABELS: Record<string, string> = {
  PENDING: "待审核",
  APPROVED: "已通过",
  REJECTED: "已驳回",
};
const VERIFY_TONE: Record<string, "success" | "warning" | "danger"> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
};

const ROLE_LABELS = { ADMIN: "管理员", CS: "客服", SELLER: "卖家" } as const;
const ROLE_TONE: Record<string, "default" | "info" | "muted"> = {
  ADMIN: "default",
  CS: "info",
  SELLER: "muted",
};

export default function AdminUsersPage() {
  const [rows, setRows] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await apiFetch<UserRow[]>("/api/admin/users"));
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

  async function patchUser(id: string, body: Record<string, unknown>) {
    try {
      await apiFetch<UserRow>(`/api/admin/users/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      await load();
    } catch (err) {
      alert(errorMessage(err));
    }
  }

  async function reviewUser(id: string, action: "APPROVE" | "REJECT") {
    const remark = action === "REJECT" ? window.prompt("请输入驳回原因") ?? "" : undefined;
    if (action === "REJECT" && !remark) return;
    await patchUser(id, { review: action, ...(remark ? { reviewRemark: remark } : {}) });
  }

  return (
    <div className="page-shell space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">用户管理</h1>
          <p className="hint mt-1">管理员、客服、卖家统一管理，可创建审核员账号</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>新增用户</Button>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {loading ? (
        <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
          <Spinner /> 加载中…
        </div>
      ) : rows.length === 0 ? (
        <Empty>暂无用户</Empty>
      ) : (
        <Card>
          <CardContent className="p-0">
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>邮箱</TH>
                    <TH>角色</TH>
                    <TH>企业</TH>
                    <TH>营业执照</TH>
                    <TH>认证</TH>
                    <TH>状态</TH>
                    <TH>活动</TH>
                    <TH>创建时间</TH>
                    <TH />
                  </TR>
                </THead>
                <TBody>
                  {rows.map((row) => (
                    <TR key={row.id}>
                      <TD className="font-mono text-xs">{row.email}</TD>
                      <TD>
                        <Badge tone={ROLE_TONE[row.role]}>{ROLE_LABELS[row.role]}</Badge>
                      </TD>
                      <TD className="text-xs">{row.company ?? "-"}</TD>
                      <TD className="text-xs">
                        {row.businessLicenseUrl ? (
                          <a
                            className="text-primary hover:underline"
                            href={row.businessLicenseUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            查看执照
                          </a>
                        ) : (
                          "-"
                        )}
                      </TD>
                      <TD>
                        <Badge tone={VERIFY_TONE[row.verifyStatus] ?? "muted"}>
                          {VERIFY_LABELS[row.verifyStatus] ?? row.verifyStatus}
                        </Badge>
                        {row.verifyRemark ? (
                          <p className="mt-1 max-w-[160px] text-xs text-red-600">{row.verifyRemark}</p>
                        ) : null}
                      </TD>
                      <TD>
                        {row.disabled ? <Badge tone="danger">已禁用</Badge> : <Badge tone="success">正常</Badge>}
                      </TD>
                      <TD className="text-xs">
                        <p>货件 {row._count.shipments}</p>
                        <p>支付 {row._count.payments}</p>
                      </TD>
                      <TD className="text-xs">{formatDateTime(row.createdAt)}</TD>
                      <TD>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {row.role === "SELLER" && row.verifyStatus !== "APPROVED" ? (
                            <Button size="sm" variant="outline" onClick={() => reviewUser(row.id, "APPROVE")}>
                              通过执照
                            </Button>
                          ) : null}
                          {row.role === "SELLER" && row.verifyStatus !== "REJECTED" ? (
                            <Button size="sm" variant="ghost" onClick={() => reviewUser(row.id, "REJECT")}>
                              驳回执照
                            </Button>
                          ) : null}
                          {row.role !== "ADMIN" ? (
                            <Button size="sm" variant="outline" onClick={() => patchUser(row.id, { role: "ADMIN" })}>
                              升为管理员
                            </Button>
                          ) : null}
                          {row.role === "ADMIN" ? (
                            <Button size="sm" variant="outline" onClick={() => patchUser(row.id, { role: "CS" })}>
                              降为客服
                            </Button>
                          ) : null}
                          {!row.disabled ? (
                            <Button size="sm" variant="outline" onClick={() => patchUser(row.id, { disabled: true })}>
                              禁用
                            </Button>
                          ) : (
                            <Button size="sm" variant="outline" onClick={() => patchUser(row.id, { disabled: false })}>
                              启用
                            </Button>
                          )}
                          <ResetPasswordButton userId={row.id} onDone={load} />
                        </div>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          </CardContent>
        </Card>
      )}

      {createOpen ? <CreateDialog onClose={() => setCreateOpen(false)} onCreated={() => { setCreateOpen(false); void load(); }} /> : null}
    </div>
  );
}

function ResetPasswordButton({ userId, onDone }: { userId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function handle() {
    const pwd = prompt("重置密码（至少 8 位，含字母和数字）:");
    if (!pwd) return;
    setBusy(true);
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: "PATCH",
        body: JSON.stringify({ password: pwd }),
      });
      alert("密码已重置");
      onDone();
    } catch (err) {
      alert(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={handle}>
      重置密码
    </Button>
  );
}

function CreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"ADMIN" | "CS" | "SELLER">("CS");
  const [company, setCompany] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    setErr(null);
    setBusy(true);
    try {
      await apiFetch("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ email, password, role, company: company || undefined }),
      });
      onCreated();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title="新增用户">
      <CardHeader>
        <CardTitle>新增 {ROLE_LABELS[role]}</CardTitle>
        <CardDescription>邮箱需唯一，密码至少 8 位含字母和数字</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {err ? <Alert tone="danger">{err}</Alert> : null}
        <Field label="邮箱">
          <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="xxx@pinyunbao.com" />
        </Field>
        <Field label="密码">
          <Input value={password} onChange={(e) => setPassword(e.target.value)} type="text" placeholder="至少 8 位" />
        </Field>
        <Field label="角色">
          <Select value={role} onChange={(e) => setRole(e.target.value as "ADMIN" | "CS" | "SELLER")}>
            <option value="CS">客服（推荐新增审核员用这个）</option>
            <option value="ADMIN">管理员（拥有全部后台权限）</option>
            <option value="SELLER">卖家</option>
          </Select>
        </Field>
        {role !== "SELLER" ? null : (
          <Field label="企业名称">
            <Input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="深圳市 XX 科技有限公司" />
          </Field>
        )}
      </CardContent>
      <div className="flex justify-end gap-2 p-4 pt-0">
        <Button variant="outline" onClick={onClose}>取消</Button>
        <Button onClick={submit} disabled={busy || !email || !password}>
          {busy ? "创建中…" : "创建"}
        </Button>
      </div>
    </Dialog>
  );
}
