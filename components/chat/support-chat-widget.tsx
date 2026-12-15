"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { MessageCircle, Paperclip, X } from "lucide-react";
import { apiFetch, errorMessage } from "@/lib/client";
import { CONVERSATION_STATUS_LABELS, formatDateTime } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, Spinner } from "@/components/ui/misc";
import { AttachmentList } from "@/components/chat/message-attachments";
import type { ChatAttachment } from "@/lib/chat/service";

interface Conversation {
  id: string;
  subject: string;
  status: string;
  lastMessageAt: string;
  lastMessage: { content: string; senderRole: string; createdAt: string } | null;
}

interface ChatMessage {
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

const QUICK_QUESTIONS = ["运费是怎么计算的？", "价格表多久能审核通过？", "尾程派送费如何收取？"];
const MAX_ATTACHMENTS = 10;
const ACCEPT = "image/*,.jpg,.jpeg,.jfif,.png,.gif,.webp,.bmp,.avif,.heic,.heif,.tif,.tiff,.pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.zip,.rar";

/** 非 HTTPS / 内嵌预览环境下 crypto.randomUUID 可能不可用，这里做兜底 */
function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

/** 拼单广场内的客服即时聊天浮窗：复用平台客服会话与 SSE 推送 */
export function SupportChatWidget() {
  const [open, setOpen] = useState(false);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFilesRef = useRef<PendingFile[]>([]);

  useEffect(() => {
    pendingFilesRef.current = pendingFiles;
  }, [pendingFiles]);

  // 卸载时释放预览图对象 URL，避免内存泄漏
  useEffect(() => {
    return () => {
      pendingFilesRef.current.forEach((item) => {
        if (item.preview) URL.revokeObjectURL(item.preview);
      });
    };
  }, []);

  const loadLatest = useCallback(async () => {
    const list = await apiFetch<Conversation[]>("/api/conversations");
    return list.find((item) => item.status !== "CLOSED") ?? null;
  }, []);

  const loadMessages = useCallback(async (conversationId: string) => {
    const list = await apiFetch<ChatMessage[]>(`/api/conversations/${conversationId}/messages?limit=50`);
    setMessages(list);
    void apiFetch(`/api/conversations/${conversationId}/read`, { method: "POST" }).catch(() => undefined);
  }, []);

  // 首次打开面板时加载最近一个未结束的会话及其消息
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void loadLatest()
      .then(async (latest) => {
        if (cancelled) return;
        setConversation(latest);
        if (latest) {
          await loadMessages(latest.id);
        } else {
          setMessages([]);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, loadLatest, loadMessages]);

  // SSE 实时推送；断开后降级为 4 秒轮询
  useEffect(() => {
    if (!open || !conversation) {
      setConnected(false);
      setPolling(false);
      return;
    }
    const source = new EventSource(`/api/conversations/${conversation.id}/stream`);
    source.onopen = () => {
      setConnected(true);
      setPolling(false);
    };
    source.onerror = () => {
      setConnected(false);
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
          void apiFetch(`/api/conversations/${conversation.id}/read`, { method: "POST" }).catch(() => undefined);
        }
        if (payload.type === "status" && payload.status) {
          setConversation((prev) => (prev ? { ...prev, status: payload.status as string } : prev));
        }
      } catch {
        // 忽略心跳等非 JSON 消息
      }
    };
    return () => source.close();
  }, [open, conversation?.id]);

  useEffect(() => {
    if (!open || !polling || !conversation) return;
    const timer = setInterval(() => {
      void apiFetch<ChatMessage[]>(`/api/conversations/${conversation.id}/messages?limit=50`)
        .then((list) => {
          setMessages((prev) => {
            const merged = [...prev];
            list.forEach((item) => {
              if (!merged.some((existing) => existing.id === item.id)) merged.push(item);
            });
            return merged;
          });
        })
        .catch(() => undefined);
    }, 4000);
    return () => clearInterval(timer);
  }, [open, polling, conversation?.id]);

  // 手机端由页面内的「在线客服」入口触发，避免悬浮按钮遮挡主按钮
  useEffect(() => {
    const handler = () => setOpen(true);
    window.addEventListener("support-chat:open", handler);
    return () => window.removeEventListener("support-chat:open", handler);
  }, []);

  useEffect(() => {
    if (!open) return;
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [open, messages]);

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

  async function send(content: string) {
    const text = content.trim();
    if ((!text && pendingFiles.length === 0) || sending) return;
    if (pendingFiles.length > MAX_ATTACHMENTS) {
      setError(`最多上传 ${MAX_ATTACHMENTS} 个附件`);
      return;
    }
    setSending(true);
    setError(null);
    const uploadedNow = new Map<string, ChatAttachment>();
    try {
      let current = conversation;
      if (!current || current.status === "CLOSED") {
        const created = await apiFetch<{ conversation: Conversation }>("/api/conversations", {
          method: "POST",
          body: JSON.stringify({ subject: text.slice(0, 30) || "附件咨询", skillTag: "GENERAL" }),
        });
        current = created.conversation;
        setConversation(current);
        setMessages([]);
      }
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
      const sent = await apiFetch<{
        id: string;
        content: string;
        attachments: ChatAttachment[] | null;
        createdAt: string;
      }>(`/api/conversations/${current.id}/messages`, {
        method: "POST",
        body: JSON.stringify({ content: text, clientMsgId, attachments }),
      });
      pendingFiles.forEach((item) => {
        if (item.preview) URL.revokeObjectURL(item.preview);
      });
      setMessages((prev) =>
        prev.some((item) => item.id === sent.id)
          ? prev
          : [
              ...prev,
              {
                id: sent.id,
                senderId: "me",
                senderRole: "SELLER",
                content: sent.content,
                attachments: sent.attachments,
                createdAt: sent.createdAt,
                isMine: true,
              },
            ],
      );
      setDraft("");
      setPendingFiles([]);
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
    } finally {
      setSending(false);
    }
  }

  const statusLabel = conversation ? CONVERSATION_STATUS_LABELS[conversation.status] ?? conversation.status : null;

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col items-end gap-3">
      {open ? (
        <div className="flex h-[min(520px,calc(100vh-7rem))] w-[360px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-xl border bg-card shadow-2xl">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div>
              <p className="text-sm font-semibold">在线客服</p>
              <p className="hint flex items-center gap-1.5">
                <span
                  className={cn(
                    "inline-block h-1.5 w-1.5 rounded-full",
                    conversation?.status === "SERVING"
                      ? "bg-emerald-500"
                      : conversation?.status === "OPEN"
                        ? "animate-pulse bg-amber-500"
                        : "bg-muted-foreground/40",
                  )}
                />
                {statusLabel
                  ? `${statusLabel}${connected ? " · 实时连接中" : polling ? " · 轮询中" : ""}`
                  : "欢迎咨询"}
              </p>
            </div>
            <button
              type="button"
              aria-label="关闭在线客服"
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={() => setOpen(false)}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto px-3 py-3">
            {loading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner /> 加载中…
              </div>
            ) : messages.length === 0 ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  您好，这里是平台在线客服。请描述您的问题，我们会尽快为您解答。
                </p>
                <div className="flex flex-wrap gap-2">
                  {QUICK_QUESTIONS.map((question) => (
                    <button
                      key={question}
                      type="button"
                      className="rounded-full border px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      onClick={() => setDraft(question)}
                    >
                      {question}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((message) => (
                <div key={message.id} className={cn("flex", message.isMine ? "justify-end" : "justify-start")}>
                  <div
                    className={cn(
                      "max-w-[80%] rounded-xl px-3 py-2 text-sm",
                      message.isMine ? "bg-primary text-primary-foreground" : "bg-muted",
                    )}
                  >
                    <AttachmentList attachments={message.attachments} mine={message.isMine} />
                    {message.content ? (
                      <p className="whitespace-pre-wrap break-words">{message.content}</p>
                    ) : null}
                    <p className={cn("mt-1 text-[10px]", message.isMine ? "text-primary-foreground/70" : "hint")}>
                      {message.senderRole === "SELLER" ? "我" : "客服"} · {formatDateTime(message.createdAt)}
                    </p>
                  </div>
                </div>
              ))
            )}
            <div ref={bottomRef} />
          </div>

          {error ? (
            <div className="px-3 pb-2">
              <Alert tone="danger">{error}</Alert>
            </div>
          ) : null}

          <div className="border-t p-3">
            {pendingFiles.length > 0 ? (
              <div className="mb-2 flex flex-wrap gap-2">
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
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void send(draft);
              }}
            >
              <input
                id="support-chat-file-input"
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPT}
                className="sr-only"
                onChange={onPickFiles}
              />
              <label
                htmlFor="support-chat-file-input"
                aria-label="上传附件"
                aria-disabled={sending || pendingFiles.length >= MAX_ATTACHMENTS}
                className={cn(
                  "flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                  (sending || pendingFiles.length >= MAX_ATTACHMENTS) && "pointer-events-none opacity-50",
                )}
              >
                <Paperclip className="h-4 w-4" />
              </label>
              <Input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="输入问题，Enter 发送"
                maxLength={2000}
              />
              <Button type="submit" disabled={sending || (!draft.trim() && pendingFiles.length === 0)}>
                {sending ? "发送中…" : "发送"}
              </Button>
            </form>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        aria-label={open ? "收起在线客服" : "打开在线客服"}
        onClick={() => setOpen((value) => !value)}
        className="hidden h-14 w-14 items-center justify-center rounded-full bg-primary/65 text-primary-foreground shadow-md transition-all hover:scale-105 hover:bg-primary/85 hover:shadow-lg sm:flex"
      >
        {open ? <X className="h-6 w-6" /> : <MessageCircle className="h-6 w-6" />}
      </button>
    </div>
  );
}
