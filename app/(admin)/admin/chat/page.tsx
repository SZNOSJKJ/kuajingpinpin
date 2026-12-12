"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client";
import { formatDateTime } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Stat } from "@/components/ui/card";
import { Alert, Empty, Spinner } from "@/components/ui/misc";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Select } from "@/components/ui/misc";
import { Table, TableWrap, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChatWorkspace } from "@/components/chat/chat-workspace";

interface QueueItem {
  id: string;
  subject: string;
  skillTag: string;
  priority: number;
  waitSeconds: number;
  level: string;
  seller: { company: string | null; email: string };
  createdAt: string;
}
interface Agent {
  id: string;
  email: string;
  status: string;
  skillTags: string[];
  servingCount: number;
  maxConcurrent: number;
  todayAssigned: number;
  maxTodayAssigned: number;
  shift: string;
}

const SKILL_OPTIONS = ["GENERAL", "FEES", "LOGISTICS", "INSURANCE"];

export default function AdminChatPage() {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [onlineAgents, setOnlineAgents] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ queue: QueueItem[]; agents: Agent[]; onlineAgents: number }>(
        "/api/admin/chat/queue",
      );
      setQueue(data.queue);
      setAgents(data.agents);
      setOnlineAgents(data.onlineAgents);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 20_000);
    return () => clearInterval(timer);
  }, [load]);

  async function updateAgent(agent: Agent, patch: { status?: string; maxConcurrent?: number; skillTags?: string[] }) {
    setBusy(agent.id);
    setError(null);
    try {
      await apiFetch(`/api/admin/chat/agents?agentId=${agent.id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setNotice(`已更新客服 ${agent.email}`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page-shell space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">客服工作台</h1>
        <p className="hint mt-1">排队会话 90 秒提醒、180 秒强制派单；分配权重：负载 50% / 熟客 30% / 今日公平 20%</p>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="排队会话" value={queue.length} hint="每 20 秒刷新" />
        <Stat label="在线客服" value={onlineAgents} />
        <Stat
          label="服务中会话"
          value={agents.reduce((total, agent) => total + agent.servingCount, 0)}
          hint="按客服并发上限分配"
        />
      </div>

      <Tabs defaultValue="queue">
        <TabsList>
          <TabsTrigger value="queue">排队会话</TabsTrigger>
          <TabsTrigger value="agents">客服与负载</TabsTrigger>
          <TabsTrigger value="workspace">会话处理</TabsTrigger>
        </TabsList>

        <TabsContent value="queue" className="mt-4">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner /> 加载中…
            </div>
          ) : queue.length === 0 ? (
            <Empty>当前没有排队会话</Empty>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>主题</TH>
                    <TH>卖家</TH>
                    <TH>类型</TH>
                    <TH>优先级</TH>
                    <TH>等待</TH>
                    <TH>提醒级别</TH>
                  </TR>
                </THead>
                <TBody>
                  {queue.map((item) => (
                    <TR key={item.id}>
                      <TD className="font-medium">{item.subject}</TD>
                      <TD className="text-xs">
                        {item.seller.company ?? "未命名"}
                        <span className="ml-1 text-muted-foreground">{item.seller.email}</span>
                      </TD>
                      <TD className="text-xs">{item.skillTag}</TD>
                      <TD className="text-xs">{item.priority}</TD>
                      <TD className="tabular-nums text-xs">{Math.floor(item.waitSeconds / 60)} 分 {item.waitSeconds % 60} 秒</TD>
                      <TD>
                        <Badge tone={item.level === "FORCED" ? "danger" : item.level === "ALERT" ? "warning" : "muted"}>
                          {item.level === "FORCED" ? "强制派单" : item.level === "ALERT" ? "超时提醒" : "正常"}
                        </Badge>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </TabsContent>

        <TabsContent value="agents" className="mt-4">
          {agents.length === 0 ? (
            <Empty>暂无客服坐席</Empty>
          ) : (
            <div className="space-y-3">
              {agents.map((agent) => (
                <Card key={agent.id}>
                  <CardHeader className="flex-row items-start justify-between space-y-0">
                    <div>
                      <CardTitle className="text-sm">{agent.email}</CardTitle>
                      <CardDescription>
                        班次 {agent.shift} · 今日已分配 {agent.todayAssigned}/{agent.maxTodayAssigned} · 并发{" "}
                        {agent.servingCount}/{agent.maxConcurrent}
                      </CardDescription>
                    </div>
                    <StatusBadge status={agent.status} label={agent.status === "ONLINE" ? "在线" : agent.status === "AWAY" ? "离开" : "离线"} />
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="hint">状态</span>
                      <Select
                        className="h-8 w-28"
                        value={agent.status}
                        disabled={busy === agent.id}
                        onChange={(event) => updateAgent(agent, { status: event.target.value })}
                      >
                        <option value="ONLINE">在线</option>
                        <option value="AWAY">离开</option>
                        <option value="OFFLINE">离线</option>
                      </Select>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="hint">并发上限</span>
                      <Select
                        className="h-8 w-20"
                        value={String(agent.maxConcurrent)}
                        disabled={busy === agent.id}
                        onChange={(event) => updateAgent(agent, { maxConcurrent: Number(event.target.value) })}
                      >
                        {[2, 3, 4, 5, 6, 8, 10, 15, 20].map((value) => (
                          <option key={value} value={value}>
                            {value}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="hint mr-1">技能</span>
                      {SKILL_OPTIONS.map((skill) => {
                        const active = agent.skillTags.includes(skill);
                        return (
                          <Button
                            key={skill}
                            size="sm"
                            variant={active ? "default" : "outline"}
                            disabled={busy === agent.id}
                            onClick={() =>
                              updateAgent(agent, {
                                skillTags: active
                                  ? agent.skillTags.filter((tag) => tag !== skill)
                                  : [...agent.skillTags, skill],
                              })
                            }
                          >
                            {skill}
                          </Button>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="workspace" className="mt-4">
          <ChatWorkspace variant="cs" />
        </TabsContent>
      </Tabs>
    </div>
  );
}
