import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Sparkline } from "./Sparkline";

export type MetricTone = "default" | "good" | "warn" | "bad" | "accent";

interface MetricCardProps {
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: MetricTone;
  /** Shows a muted placeholder when the backend returned null, so "not measured" never looks like zero. */
  unavailable?: boolean;
  /** Real samples only. A sparkline is drawn when there are at least three; otherwise nothing is drawn. */
  trend?: (number | null)[];
  onClick?: () => void;
}

const VALUE_TONE: Record<MetricTone, string> = {
  default: "text-ink",
  good: "text-ok",
  warn: "text-warn",
  bad: "text-bad",
  accent: "text-brand",
};
const ICON_TONE: Record<MetricTone, string> = {
  default: "bg-surface-3 text-muted",
  good: "bg-ok/10 text-ok",
  warn: "bg-warn/10 text-warn",
  bad: "bg-bad/10 text-bad",
  accent: "bg-brand/10 text-brand",
};
const SPARK_TONE: Record<MetricTone, string> = {
  default: "rgb(var(--muted))",
  good: "rgb(var(--ok))",
  warn: "rgb(var(--warn))",
  bad: "rgb(var(--bad))",
  accent: "rgb(var(--brand))",
};

export function MetricCard({ label, value, unit, hint, icon: Icon, tone = "default", unavailable = false, trend, onClick }: MetricCardProps) {
  const Wrapper = onClick ? "button" : "div";
  return (
    <Wrapper
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={`panel group relative min-w-0 p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-pop ${
        onClick ? "cursor-pointer" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="stat-label leading-tight">{label}</span>
        {Icon && (
          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${unavailable ? ICON_TONE.default : ICON_TONE[tone]}`}>
            <Icon className="h-4 w-4" aria-hidden />
          </span>
        )}
      </div>
      <div className="mt-3 flex items-end justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span
            className={`stat-value truncate ${unavailable ? "!text-faint" : VALUE_TONE[tone]}`}
            aria-label={unavailable ? "not available" : undefined}
          >
            {value}
          </span>
          {unit && !unavailable && <span className="text-xs font-medium text-muted">{unit}</span>}
        </div>
        {trend && !unavailable && <Sparkline values={trend} color={SPARK_TONE[tone]} />}
      </div>
      {hint && <p className="mt-1.5 text-[11px] leading-snug text-muted">{hint}</p>}
    </Wrapper>
  );
}