export const SHIPMENT_STATUS_LABELS: Record<string, string> = {
  DRAFT: "草稿",
  PENDING_REVIEW: "待拼单",
  MATCHED: "已拼单",
  LOCKED: "已锁定",
  CLOSED: "已关闭",
};

export const MATCH_STATUS_LABELS: Record<string, string> = {
  APPLYING: "待双方确认",
  CONFIRMED: "拼单成立",
  FEE_PENDING: "待付费用",
  FEE_PAID: "费用已结清",
  IN_TRANSIT: "运输中",
  ARRIVED: "已到港",
  DELIVERED: "已签收",
  CANCELLED: "拼单失败",
};

export const PAYMENT_TYPE_LABELS: Record<string, string> = {
  PLATFORM_FEE: "平台服务费",
  FREIGHT: "货代运费",
  LAST_MILE: "尾程派送费",
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  UNPAID: "待支付",
  PENDING_CONFIRM: "待核销",
  SUCCESS: "支付成功（待核销）",
  PAID: "已到账",
  FAILED: "支付失败",
  REFUNDING: "待退款",
  REFUNDED: "已退款",
};

export const CONVERSATION_STATUS_LABELS: Record<string, string> = {
  OPEN: "排队中",
  SERVING: "服务中",
  CLOSED: "已结束",
};

export const ROLE_LABELS: Record<string, string> = {
  SELLER: "卖家",
  ADMIN: "管理员",
  CS: "客服",
};

export const SKILL_LABELS: Record<string, string> = {
  GENERAL: "综合",
  FEES: "费用",
  LOGISTICS: "物流",
  INSURANCE: "保险",
};

export const DRAFT_STATUS_LABELS: Record<string, string> = {
  DRAFT: "草案",
  NEEDS_REVIEW: "待补全",
  CONFIRMED: "已确认",
  REJECTED: "已驳回",
};

export const AUDIT_TRIGGER_LABELS: Record<string, string> = {
  SPOT_CHECK: "抽查",
  SIGNAL: "异常信号",
  COMPLAINT: "投诉",
};

export const AUDIT_RESULT_LABELS: Record<string, string> = {
  PENDING: "待判定",
  PASS: "通过",
  SUSPECT: "存疑",
  FALSE: "认定虚报",
};

export const PENALTY_TYPE_LABELS: Record<string, string> = {
  PENALTY: "违约金",
  COMPENSATION: "赔付",
};

export const PENALTY_STATUS_LABELS: Record<string, string> = {
  PENDING: "待执行",
  PAID: "已执行",
  WAIVED: "已豁免",
  APPEALING: "申诉中",
};

/** 罚单申诉期（天），期内冻结执行但不冻结认定 */
export const APPEAL_WINDOW_DAYS = 7;

/** 拼单费用支付预留时长（分钟）：成立后超时未支付，拼单失败并释放货件；演示环境放宽至 24 小时 */
export const PAYMENT_WINDOW_MINUTES = 1440;

export const CURRENCY = "CNY";

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "-";
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Shanghai",
  }).format(date);
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "-";
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Shanghai",
  }).format(date);
}

export function daysLeft(deadline: string | Date | null | undefined): number | null {
  if (!deadline) return null;
  const date = typeof deadline === "string" ? new Date(deadline) : deadline;
  return Math.ceil((date.getTime() - Date.now()) / 86_400_000);
}
