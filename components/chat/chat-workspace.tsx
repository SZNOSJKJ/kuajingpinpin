"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Paperclip, X } from "lucide-react";
import { apiFetch, errorMessage } from "@/lib/client";
import { formatDateTime, CONVERSATION_STATUS_LABELS, SKILL_LABELS } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, Dialog, Empty, Spinner } from "@/components/ui/misc";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { AttachmentList } from "@/components/chat/message-attachments";
import type { ChatAttachment } from "@/lib/chat/service";

interface Conversation {
  id: string;
  subject: string;
  matchId: string | null;
  status: string;
  skillTag: string;
  priority: number;
  assignedCsId: string | null;
  lastMessageAt: string;
  createdAt: string;
  lastMessage: { content: string; senderRole: string; createdAt: string } | null;
  seller?: { company: string | null; email: string } | null;
  waitSeconds: number;
}
interface Message {
  id: string;
  senderId: string;
  senderRole: string;
  content: string;
  attachments: ChatAttachment[] | null;
  createdAt: string;
  isMine: boolean;
}

interface PendingFile {
  id: string;
  file: File;
  preview: string | null;
  /** 已上传成功后的元数据，发送失败重试时直接复用，避免重复上传 */
  uploaded: ChatAttachment | null;
}

const MAX_ATTACHMENTS = 10;
const ACCEPT = "image/*,.jpg,.jpeg,.jfif,.png,.gif,.webp,.bmp,.avif,.heic,.heif,.tif,.tiff,.pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.zip,.rar";

/** 非 HTTPS / 内嵌预览环境下 crypto.randomUUID 可能不可用，这里做兜底 */
function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export function ChatWorkspace({ variant }: { variant: "seller" | "cs" }) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [polling, setPolling] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newSubject, setNewSubject] = useState("");
  const [newSkill, setNewSkill] = useState("GENERAL");
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFilesRef = useRef<PendingFile[]>([]);

  useEffect(() => {
    pendingFilesRef.current = pendingFiles;
  }, [pendingFiles]);

  useEffect(() => {
    return () => {
      pendingFilesRef.current.forEach((item) => {
        if (item.preview) URL.revokeObjectURL(item.preview);
      });
    };
  }, []);

  const loadConversations = useCallback(async () => {
    try {
      const list = await apiFetch<Conversation[]>("/api/conversations");
      setConversations(list);
      setSelectedId((current) => {
        if (current && list.some((item) => item.id === current)) return current;
        const fromUrl =
          typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("c") : null;
        if (fromUrl && list.some((item) => item.id === fromUrl)) return fromUrl;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      return;
    }
    setLoadingMessages(true);
    void apiFetch<Message[]>(`/api/conversations/${selectedId}/messages?limit=50`)
      .then((list) => {
        setMessages(list);
        void apiFetch(`/api/conversations/${selectedId}/read`, { method: "POST" }).catch(() => undefined);
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoadingMessages(false));
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    const source = new EventSource(`/api/conversations/${selectedId}/stream`);
    source.onopen = () => {
      setConnected(true);
      setPolling(false);
    };
    source.onerror = () => {
      setConnected(false);
      // SSE 断开后降级为 3 秒轮询，EventSource 自身仍会尝试重连
      setPolling(true);
    };
    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as {
          type: string;
          message?: {
            id: string;
            senderId: string;
            senderRole: string;
            content: string;
            attachments?: ChatAttachment[] | null;
            createdAt: string;
          };
          status?: string;
        };
        if (payload.type === "message" && payload.message) {
          const incoming = payload.message;
          setMessages((prev) => {
            if (prev.some((item) => item.id === incoming.id)) return prev;
            return [
              ...prev,
              {
                id: incoming.id,
                senderId: incoming.senderId,
                senderRole: incoming.senderRole,
                content: incoming.content,
                attachments: incoming.attachments ?? null,
                createdAt: incoming.createdAt,
                isMine: false,
              },
            ];
          });
          void loadConversations();
        }
        if (payload.type === "status") {
          void loadConversations();
        }
      } catch {
        // 忽略心跳等非 JSON 消息
      }
    };
    return () => source.close();
  }, [selectedId, loadConversations]);

  useEffect(() => {
    if (!polling || !selectedId) return;
    const timer = setInterval(() => {
      void apiFetch<Message[]>(`/api/conversations/${selectedId}/messages?limit=50`)
        .then((list) => {
          setMessages((prev) => {
            const merged = [...prev];
            list.forEach((item) => {
              if (!merged.some((existing) => existing.id === item.id)) merged.push(item);
            });
            return merged;
          });
          void loadConversations();
        })
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [polling, selectedId, loadConversations]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function uploadAttachment(file: File): Promise<ChatAttachment> {
    const form = new FormData();
    form.append("file", file);
    return apiFetch<ChatAttachment>("/api/chat/upload", { method: "POST", body: form });
  }

  function onPickFiles(event: ChangeEvent<HTMLInputElement>) {
    const list = event.target.files;
    if (!list || list.length === 0) return;
    // 必须先同步拷贝：清空 input.value 会让 FileList 失效，而 setState 回调是延迟执行的
    const picked = Array.from(list);
    event.target.value = "";
    setPendingFiles((prev) => {
      const next = [...prev];
      for (const file of picked) {
        if (next.length >= MAX_ATTACHMENTS) break;
        const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
        next.push({ id: newId(), file, preview, uploaded: null });
      }
      return next;
    });
  }

  function removePending(id: string) {
    setPendingFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.preview) URL.revokeObjectURL(target.preview);
      return prev.filter((item) => item.id !== id);
    });
  }

  async function send() {
    const content = draft.trim();
    if (!selectedId || (!content && pendingFiles.length === 0)) return;
    if (pendingFiles.length > MAX_ATTACHMENTS) {
      setError(`最多上传 ${MAX_ATTACHMENTS} 个附件`);
      return;
    }
    setError(null);
    const uploadedNow = new Map<string, ChatAttachment>();
    try {
      const attachments: ChatAttachment[] = [];
      for (const item of pendingFiles) {
        // 已经上传过的附件直接复用，重试时不重复上传
        const cached = item.uploaded ?? uploadedNow.get(item.id);
        if (cached) {
          attachments.push(cached);
          continue;
        }
        const uploaded = await uploadAttachment(item.file);
        uploadedNow.set(item.id, uploaded);
        attachments.push(uploaded);
      }
      const clientMsgId = newId();
      const created = await apiFetch<{
        id: string;
        createdAt: string;
        content: string;
        attachments: ChatAttachment[] | null;
      }>(`/api/conversations/${selectedId}/messages`, {
        method: "POST",
        body: JSON.stringify({ content, clientMsgId, attachments }),
      });
      pendingFiles.forEach((item) => {
        if (item.preview) URL.revokeObjectURL(item.preview);
      });
      setMessages((prev) =>
        prev.some((item) => item.id === created.id)
          ? prev
          : [
              ...prev,
              {
                id: created.id,
                senderId: "me",
                senderRole: variant === "seller" ? "SELLER" : "CS",
                content: created.content,
                attachments: created.attachments,
                createdAt: created.createdAt,
                isMine: true,
              },
            ],
      );
      setDraft("");
      setPendingFiles([]);
      void loadConversations();
    } catch (err) {
      // 把本次已上传成功的附件写回待发送队列，重试时不再重复上传
      if (uploadedNow.size > 0) {
        setPendingFiles((prev) =>
          prev.map((item) => {
            const uploaded = uploadedNow.get(item.id);
            return uploaded ? { ...item, uploaded } : item;
          }),
        );
      }
      setError(errorMessage(err));
    }
  }

  async function claim() {
    if (!selectedId) return;
    setBusy("claim");
    setError(null);
    try {
      await apiFetch(`/api/conversations/${selectedId}/claim`, { method: "POST" });
      await loadConversations();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function close() {
    if (!selectedId) return;
    setBusy("close");
    setError(null);
    try {
      await apiFetch(`/api/conversations/${selectedId}/close`, { method: "POST" });
      await loadConversations();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function createConversation() {
    setBusy("create");
    setError(null);
    try {
      const result = await apiFetch<{ conversation: Conversation; message: string }>("/api/conversations", {
        method: "POST",
        body: JSON.stringify({ subject: newSubject || "咨询", skillTag: newSkill }),
      });
      setCreateOpen(false);
      setNewSubject("");
      setSelectedId(result.conversation.id);
      await loadConversations();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const selected = conversations.find((item) => item.id === selectedId) ?? null;

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <div className="flex max-h-[calc(100vh-9rem)] flex-col rounded-xl border bg-card">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div>
            <p className="text-sm font-semibold">会话列表</p>
            <p className="hint">{conversations.length} 个会话</p>
          </div>
          {variant === "seller" ? (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              新建咨询
            </Button>
          ) : null}
        </div>
        <div className="flex-1 overflow-y-auto">
          {loadingList ? (
            <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
              <Spinner /> 加载中…
            </div>
          ) : conversations.length === 0 ? (
            <div className="p-4">
              <Empty>{variant === "seller" ? "暂无咨询，点击「新建咨询」" : "暂无待接入会话"}</Empty>
            </div>
          ) : (
            conversations.map((conversation) => (
              <button
                key={conversation.id}
                type="button"
                onClick={() => setSelectedId(conversation.id)}
                className={cn(
                  "w-full border-b px-4 py-3 text-left transition-colors hover:bg-muted/60",
                  conversation.id === selectedId ? "bg-muted" : "",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-medium">{conversation.subject}</p>
                  <StatusBadge
                    status={conversation.status}
                    label={CONVERSATION_STATUS_LABELS[conversation.status]}
                  />
                </div>
                <p className="hint mt-1 truncate">
                  {variant === "cs" && conversation.seller
                    ? `${conversation.seller.company ?? conversation.seller.email} · `
                    : ""}
                  {conversation.lastMessage?.content ?? "暂无消息"}
                </p>
                <p className="hint">
                  {SKILL_LABELS[conversation.skillTag] ?? conversation.skillTag} ·{" "}
                  {formatDateTime(conversation.lastMessageAt)}
                </p>
              </button>
            ))
          )}
        </div>
      </div>

      <div className="flex max-h-[calc(100vh-9rem)] flex-col rounded-xl border bg-card">
        {!selected ? (
          <div className="flex flex-1 items-center justify-center">
            <Empty>选择左侧会话开始沟通</Empty>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <p className="text-sm font-semibold">{selected.subject}</p>
                <p className="hint">
                  {CONVERSATION_STATUS_LABELS[selected.status]} · {SKILL_LABELS[selected.skillTag]} ·{" "}
                  {selected.matchId ? `关联拼单` : "一般咨询"}
                  {connected ? " · 实时连接中" : polling ? " · 已切换为轮询（3 秒）" : " · 重连中"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {variant === "cs" && selected.status === "OPEN" ? (
                  <Button size="sm" disabled={busy === "claim"} onClick={claim}>
                    {busy === "claim" ? "接入中…" : "接入会话"}
                  </Button>
                ) : null}
                {selected.status !== "CLOSED" ? (
                  <Button size="sm" variant="outline" disabled={busy === "close"} onClick={close}>
                    结束会话
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
              {loadingMessages ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner /> 加载消息…
                </div>
              ) : messages.length === 0 ? (
                <Empty>还没有消息，先打个招呼吧</Empty>
              ) : (
                messages.map((message) => (
                  <div key={message.id} className={cn("flex", message.isMine ? "justify-end" : "justify-start")}>
                    <div
                      className={cn(
                        "max-w-[75%] rounded-xl px-3 py-2 text-sm",
                        message.isMine ? "bg-primary text-primary-foreground" : "bg-muted",
                      )}
                    >
                      <AttachmentList attachments={message.attachments} mine={message.isMine} />
                      {message.content ? (
                        <p className="whitespace-pre-wrap break-words">{message.content}</p>
                      ) : null}
                      <p className={cn("mt-1 text-[10px]", message.isMine ? "text-primary-foreground/70" : "hint")}>
                        {message.senderRole === "SELLER" ? "卖家" : "客服"} · {formatDateTime(message.createdAt)}
                      </p>
                    </div>
                  </div>
                ))
              )}
              <div ref={bottomRef} />
            </div>

            {error ? (
              <div className="px-4 pb-2">
                <Alert tone="danger">{error}</Alert>
              </div>
            ) : null}

            <div className="border-t p-3">
              {selected.status === "CLOSED" ? (
                <p className="hint text-center">会话已结束，如有新问题请新建咨询</p>
              ) : (
                <form
                  className="flex flex-col gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void send();
                  }}
                >
                  {pendingFiles.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {pendingFiles.map((item) => (
                        <div key={item.id} className="relative">
                          {item.preview ? (
                            <img
                              src={item.preview}
                              alt={item.file.name}
                              className="h-12 w-12 rounded-md border object-cover"
                            />
                          ) : (
                            <div className="flex h-12 w-12 items-center justify-center rounded-md border bg-muted text-[10px] font-medium text-muted-foreground">
                              {item.file.name.split(".").pop()?.toUpperCase().slice(0, 4) ?? "FILE"}
                            </div>
                          )}
                          <button
                            type="button"
                            aria-label="移除附件"
                            onClick={() => removePending(item.id)}
                            className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-foreground text-background shadow"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div className="flex items-center gap-2">
                    <input
                      id="chat-workspace-file-input"
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept={ACCEPT}
                      className="sr-only"
                      onChange={onPickFiles}
                    />
                    <label
                      htmlFor="chat-workspace-file-input"
                      aria-label="上传附件"
                      aria-disabled={pendingFiles.length >= MAX_ATTACHMENTS}
                      className={cn(
                        "flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                        pendingFiles.length >= MAX_ATTACHMENTS && "pointer-events-none opacity-50",
                      )}
                    >
                      <Paperclip className="h-4 w-4" />
                    </label>
                    <Input
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      placeholder="输入消息，Enter 发送"
                      maxLength={2000}
                    />
                    <Button type="submit" disabled={!draft.trim() && pendingFiles.length === 0}>
                      发送
                    </Button>
                  </div>
                </form>
              )}
            </div>
          </>
        )}
      </div>

      <Dialog
        open={createOpen}
        title="新建咨询"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button disabled={busy === "create" || !newSubject.trim()} onClick={createConversation}>
              {busy === "create" ? "创建中…" : "创建"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <p className="hint mb-1">主题</p>
            <Input
              value={newSubject}
              onChange={(event) => setNewSubject(event.target.value)}
              placeholder="例如：美国渠道运费问题"
            />
          </div>
          <div>
            <p className="hint mb-1">问题类型</p>
            <select
              className="h-10 w-full rounded-md border px-3 text-sm"
              value={newSkill}
              onChange={(event) => setNewSkill(event.target.value)}
            >
              <option value="GENERAL">综合</option>
              <option value="FEES">费用</option>
              <option value="LOGISTICS">物流</option>
              <option value="INSURANCE">保险</option>
            </select>
          </div>
          <p className="hint">
            系统按客服负载、是否服务过你、今日派单公平度自动分配；90 秒未接入会提醒，180 秒强制派单。
          </p>
          <Badge tone="info">SSE 实时推送，不使用轮询</Badge>
        </div>
      </Dialog>
    </div>
  );
}
