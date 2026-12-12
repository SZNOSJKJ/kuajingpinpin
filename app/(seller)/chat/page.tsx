import { ChatWorkspace } from "@/components/chat/chat-workspace";

export default function ChatPage() {
  return (
    <div className="page-shell space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">在线客服</h1>
        <p className="hint mt-1">实时消息通过 SSE 推送；会话结束后可重新发起咨询</p>
      </div>
      <ChatWorkspace variant="seller" />
    </div>
  );
}
