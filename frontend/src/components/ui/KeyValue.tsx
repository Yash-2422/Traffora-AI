import type { ReactNode } from "react";

/** Label / value rows for detail panels. */
export function KeyValueList({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <dl className={`space-y-2.5 text-xs ${className}`}>{children}</dl>;
}

export function KeyValue({ label, children, mono = false }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className={`min-w-0 truncate text-right font-medium text-ink ${mono ? "font-mono tabular-nums" : ""}`}>{children}</dd>
    </div>
  );
}

/** Stacked label / value cell for grids. */
export function Fact({ label, value, mono = true }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={`mt-0.5 truncate text-[13px] font-medium text-ink ${mono ? "font-mono tabular-nums" : ""}`}>{value}</dd>
    </div>
  );
}