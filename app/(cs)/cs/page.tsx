import { ChatWorkspace } from "@/components/chat/chat-workspace";

export default function CsPage() {
  return (
    <div className="page-shell space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">客服工作台</h1>
        <p className="hint mt-1">排队会话需主动接入；接入后即可回复卖家</p>
      </div>
      <ChatWorkspace variant="cs" />
    </div>
  );
}
