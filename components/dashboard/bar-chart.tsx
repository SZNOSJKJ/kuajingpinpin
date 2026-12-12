interface BarChartPoint {
  label: string;
  value: number;
}

export function BarChart({
  data,
  height = 160,
  formatValue = (value: number) => String(value),
  emptyText = "暂无数据",
}: {
  data: BarChartPoint[];
  height?: number;
  formatValue?: (value: number) => string;
  emptyText?: string;
}) {
  const max = Math.max(...data.map((point) => point.value), 0);
  const labelStep = Math.max(1, Math.ceil(data.length / 7));

  if (data.length === 0 || max <= 0) {
    return (
      <div
        className="flex items-center justify-center text-sm text-muted-foreground"
        style={{ height }}
      >
        {emptyText}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="relative flex items-end gap-1.5" style={{ height }}>
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
          {[0, 1, 2].map((line) => (
            <div key={line} className="border-t border-dashed border-border/60" />
          ))}
        </div>
        {data.map((point, index) => {
          const ratio = point.value > 0 ? Math.max(point.value / max, 0.04) : 0;
          return (
            <div
              key={`${point.label}-${index}`}
              className="group relative z-10 flex h-full flex-1 items-end"
            >
              <div
                className="w-full rounded-t-sm bg-primary/70 transition-colors group-hover:bg-primary"
                style={{ height: `${ratio * 100}%` }}
                title={`${point.label}：${formatValue(point.value)}`}
              />
            </div>
          );
        })}
      </div>
      <div className="flex gap-1.5">
        {data.map((point, index) => (
          <span
            key={`${point.label}-${index}`}
            className="flex-1 truncate text-center text-[10px] text-muted-foreground"
          >
            {index % labelStep === 0 ? point.label : ""}
          </span>
        ))}
      </div>
    </div>
  );
}
