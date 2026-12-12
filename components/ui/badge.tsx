import * as React from "react";
import { cn } from "@/lib/utils";

type Tone = "default" | "success" | "warning" | "danger" | "info" | "muted";

const tones: Record<Tone, string> = {
  default: "bg-primary/10 text-primary border-primary/20",
  success: "bg-emerald-50 text-emerald-700 border-emerald-200",
  warning: "bg-amber-50 text-amber-700 border-amber-200",
  danger: "bg-red-50 text-red-700 border-red-200",
  info: "bg-sky-50 text-sky-700 border-sky-200",
  muted: "bg-muted text-muted-foreground border-border",
};

export function Badge({
  className,
  tone = "default",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium",
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}

const statusTone: Record<string, Tone> = {
  DRAFT: "muted",
  PENDING_REVIEW: "warning",
  MATCHED: "info",
  LOCKED: "info",
  CLOSED: "muted",
  APPLYING: "warning",
  CONFIRMED: "success",
  FEE_PENDING: "warning",
  FEE_PAID: "success",
  IN_TRANSIT: "info",
  ARRIVED: "info",
  DELIVERED: "success",
  CANCELLED: "danger",
  UNPAID: "warning",
  PENDING_CONFIRM: "info",
  SUCCESS: "success",
  PAID: "success",
  REFUNDING: "warning",
  REFUNDED: "muted",
  OPEN: "warning",
  SERVING: "success",
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  ACTIVE: "success",
  EXPIRED: "muted",
  ONLINE: "success",
  AWAY: "warning",
  OFFLINE: "muted",
  NEEDS_REVIEW: "warning",
  FAILED: "danger",
  PARSE_FAILED: "danger",
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={statusTone[status] ?? "default"}>{label ?? status}</Badge>;
}
