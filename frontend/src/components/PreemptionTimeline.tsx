import { CheckCircle2, Circle, CircleDashed, HelpCircle, XCircle } from "lucide-react";
import type { Stage } from "../lib/derive";

/** Twelve-stage preemption flow. Each stage is marked from returned data; the evidence line says which. */
export function PreemptionTimeline({ stages }: { stages: Stage[] }) {
  return (
    <ol className="space-y-0" aria-label="Safe intersection preemption stages">
      {stages.map((s, i) => (
        <li key={s.id} className="flex gap-3">
          <div className="flex flex-col items-center">
            {s.state === "done" && <CheckCircle2 className="h-5 w-5 shrink-0 text-ok" aria-label="completed" />}
            {s.state === "current" && <CircleDashed className="h-5 w-5 shrink-0 animate-pulse text-brand" aria-label="current stage" />}
            {s.state === "pending" && <Circle className="h-5 w-5 shrink-0 text-neutral" aria-label="pending" />}
            {s.state === "unavailable" && <HelpCircle className="h-5 w-5 shrink-0 text-neutral" aria-label="not observable" />}
            {s.state === "rejected" && <XCircle className="h-5 w-5 shrink-0 text-bad" aria-label="rejected by safety validator" />}
            {i < stages.length - 1 && <span className={`my-0.5 w-px flex-1 ${s.state === "done" ? "bg-ok/50" : "bg-line"}`} />}
          </div>
          <div className="pb-3">
            <p className={`text-sm ${s.state === "current" ? "font-semibold text-brand" : s.state === "done" ? "font-medium text-ink" : "text-muted"}`}>
              {s.id}. {s.title}
            </p>
            <p className="text-[11px] text-muted">{s.state === "unavailable" ? "Not available from the backend right now. " : ""}{s.evidence}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}