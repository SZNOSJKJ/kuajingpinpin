import { subscribeChatEvents } from "@/lib/bus";
import { requireRole } from "@/lib/auth";
import { assertConversationAccess } from "@/lib/chat/service";
import { toErrorResponse } from "@/lib/api";

export const GET = async (req: Request, { params }: { params: { id: string } }) => {
  try {
    const user = await requireRole(["SELLER", "CS", "ADMIN"]);
    await assertConversationAccess(user, params.id);
  } catch (error) {
    return toErrorResponse(error);
  }

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };

      controller.enqueue(encoder.encode(`retry: 3000\n\n`));
      send({ type: "ready", conversationId: params.id, at: Date.now() });

      unsubscribe = subscribeChatEvents(params.id, send);
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
        } catch {
          // 连接已关闭，交由 cancel 清理
        }
      }, 25_000);

      req.signal.addEventListener("abort", () => {
        unsubscribe?.();
        if (heartbeat) clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          // 已关闭
        }
      });
    },
    cancel() {
      unsubscribe?.();
      if (heartbeat) clearInterval(heartbeat);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
};

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
