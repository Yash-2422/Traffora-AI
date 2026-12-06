import type { LucideIcon } from "lucide-react";
import { Circle } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState } from "../AsyncState";
import type { PillTone } from "./StatusBadge";

export interface TimelineItem {
  id: string;
  /** Already formatted, e.g. "t = 1:25". */
  time: string;
  title: string;
  description?: ReactNode;
  tone?: PillTone;
  icon?: LucideIcon;
  badge?: ReactNode;
}

const DOT: Record<PillTone, string> = {
  neutral: "bg-surface-3 text-muted ring-line-strong",
  good: "bg-ok/15 text-ok ring-ok/30",
  warn: "bg-warn/15 text-warn ring-warn/30",
  bad: "bg-bad/15 text-bad ring-bad/30",
  accent: "bg-brand/15 text-brand ring-brand/30",
  info: "bg-info/15 text-info ring-info/30",
};

/** Vertical event feed. Items are rendered in the order given; nothing is generated to fill space. */
export function EventTimeline({
  items,
  emptyTitle = "No events yet",
  emptyDescription,
  maxHeight,
}: {
  items: TimelineItem[];
  emptyTitle?: string;
  emptyDescription?: string;
  maxHeight?: string;
}) {
  if (items.length === 0) return <EmptyState title={emptyTitle} description={emptyDescription} compact />;
  return (
    <ol className="relative overflow-y-auto pr-1" style={maxHeight ? { maxHeight } : undefined}>
      {items.map((item, index) => {
        const Icon = item.icon ?? Circle;
        const tone = item.tone ?? "neutral";
        return (
          <li key={item.id} className="relative flex gap-3 pb-4 last:pb-0">
            {index < items.length - 1 && <span className="absolute left-[13px] top-7 h-[calc(100%-1.5rem)] w-px bg-line" aria-hidden />}
            <span className={`relative z-[1] grid h-7 w-7 shrink-0 place-items-center rounded-full ring-1 ${DOT[tone]}`}>
              <Icon className="h-3.5 w-3.5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="text-[13px] font-medium leading-snug text-ink">{item.title}</p>
                {item.badge}
                <time className="ml-auto shrink-0 font-mono text-[10px] text-faint">{item.time}</time>
              </div>
              {item.description && <div className="mt-0.5 text-xs leading-relaxed text-muted">{item.description}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}