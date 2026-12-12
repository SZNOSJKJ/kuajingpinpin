import { FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ChatAttachment } from "@/lib/chat/service";

// 只对浏览器能直接渲染的格式内联预览；heic/heif/tif 等浏览器无法解码，改为下载链接
const PREVIEWABLE_MIME = /^image\/(png|jpe?g|gif|webp|bmp|avif)$/i;
const PREVIEWABLE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;

function canPreview(mime: string, name: string): boolean {
  return PREVIEWABLE_MIME.test(mime ?? "") || PREVIEWABLE_EXT.test(name ?? "");
}

/** 兼容历史消息里旧的 /uploads/chat/* 地址，统一走鉴权下载路由 */
function fileUrl(url: string): string {
  const legacyPrefix = "/uploads/chat/";
  return url.startsWith(legacyPrefix) ? `/api/chat/files/${url.slice(legacyPrefix.length)}` : url;
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 消息气泡内的附件渲染：图片内联预览，其他文件展示为可下载链接。卖家端与客服端共用。 */
export function AttachmentList({
  attachments,
  mine,
}: {
  attachments: ChatAttachment[] | null | undefined;
  mine: boolean;
}) {
  if (!attachments || attachments.length === 0) return null;
  return (
    <div className={cn("mb-1 flex flex-wrap gap-1.5", mine ? "justify-end" : "justify-start")}>
      {attachments.map((att, index) =>
        canPreview(att.mime, att.name) ? (
          <a
            key={`${att.url}-${index}`}
            href={fileUrl(att.url)}
            target="_blank"
            rel="noopener noreferrer"
            className="block overflow-hidden rounded-lg border border-black/10"
          >
            <img src={fileUrl(att.url)} alt={att.name} className="max-h-40 max-w-[200px] object-cover" />
          </a>
        ) : (
          <a
            key={`${att.url}-${index}`}
            href={fileUrl(att.url)}
            target="_blank"
            rel="noopener noreferrer"
            download={att.name}
            className={cn(
              "flex max-w-[200px] items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs transition-colors",
              mine
                ? "border-primary-foreground/30 text-primary-foreground hover:bg-primary-foreground/10"
                : "border-black/10 text-foreground hover:bg-muted",
            )}
          >
            <FileText className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{att.name}</span>
            {att.size ? <span className="shrink-0 opacity-60">{formatSize(att.size)}</span> : null}
          </a>
        ),
      )}
    </div>
  );
}
