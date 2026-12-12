import { EventEmitter } from "node:events";

export type ChatEvent =
  | { type: "message"; conversationId: string; message: unknown }
  | { type: "typing"; conversationId: string; userId: string; role: string; expiresAt: number }
  | { type: "status"; conversationId: string; status: string; assignedCsId: string | null }
  | { type: "queue_alert"; conversationId: string; waitSeconds: number; priority: number };

type Bus = EventEmitter & { setMaxListeners(n: number): Bus };

const globalForBus = globalThis as unknown as { chatBus?: Bus };

function createBus(): Bus {
  const bus = new EventEmitter() as Bus;
  bus.setMaxListeners(0);
  return bus;
}

/** 进程内事件总线（一期不引入 Redis） */
export const chatBus: Bus = globalForBus.chatBus ?? createBus();
if (process.env.NODE_ENV !== "production") globalForBus.chatBus = chatBus;

export function channelOf(conversationId: string): string {
  return `conversation:${conversationId}`;
}

export function publishChatEvent(conversationId: string, event: ChatEvent): void {
  chatBus.emit(channelOf(conversationId), event);
}

export function subscribeChatEvents(
  conversationId: string,
  listener: (event: ChatEvent) => void,
): () => void {
  const channel = channelOf(conversationId);
  chatBus.on(channel, listener);
  return () => {
    chatBus.off(channel, listener);
  };
}
