import type { ReactNode } from "react";

export type PillTone = "neutral" | "good" | "warn" | "bad" | "accent" | "info";

const TONES: Record<PillTone, string> = {
  neutral: "border-line-strong bg-surface-2 text-muted",
  good: "border-ok/25 bg-ok/10 text-ok",
  warn: "border-warn/30 bg-warn/10 text-warn",
  bad: "border-bad/30 bg-bad/10 text-bad",
  accent: "border-brand/30 bg-brand/10 text-brand",
  info: "border-info/30 bg-info/10 text-info",
};

interface StatusBadgeProps {
  tone?: PillTone;
  children: ReactNode;
  /** Leading status dot. `pulse` animates it and should only be used for state that is really live. */
  dot?: boolean;
  pulse?: boolean;
  className?: string;
  title?: string;
}

export function StatusBadge({ tone = "neutral", children, dot = false, pulse = false, className = "", title }: StatusBadgeProps) {
  return (
    <span className={`chip ${TONES[tone]} ${className}`} title={title}>
      {dot && (
        <span className="relative flex h-1.5 w-1.5" aria-hidden>
          {pulse && <span className="absolute inline-flex h-full w-full animate-ping2 rounded-full bg-current opacity-60" />}
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-current" />
        </span>
      )}
      {children}
    </span>
  );
}

/** Congestion / occupancy level -> tone. Matches the backend's LOW/MEDIUM/HIGH. */
export function levelTone(level: string | null | undefined): PillTone {
  switch ((level ?? "").toUpperCase()) {
    case "HIGH":
    case "CRITICAL":
      return "bad";
    case "MEDIUM":
      return "warn";
    case "LOW":
      return "good";
    default:
      return "neutral";
  }
}

export function healthTone(health: string | null | undefined): PillTone {
  switch ((health ?? "").toUpperCase()) {
    case "READY":
      return "good";
    case "DEGRADED":
      return "warn";
    case "FAILED":
      return "bad";
    case "INITIALIZING":
      return "info";
    default:
      return "neutral";
  }
}

export function eventStatusTone(status: string | null | undefined): PillTone {
  switch ((status ?? "").toUpperCase()) {
    case "PROCESSED":
      return "good";
    case "REJECTED":
    case "FAILED":
      return "bad";
    case "PROCESSING":
      return "info";
    case "PENDING":
      return "warn";
    default:
      return "neutral";
  }
}

/**
 * Where a number comes from. Used so measured values, model outputs and recommendations are never mixed up.
 */
export type Provenance = "measured" | "predicted" | "derived" | "recommendation" | "unavailable";

const PROVENANCE: Record<Provenance, { label: string; tone: PillTone; hint: string }> = {
  measured: { label: "Measured", tone: "good", hint: "Read directly from the SUMO simulation" },
  predicted: { label: "Model prediction", tone: "info", hint: "Output of a forecasting model, not a measurement" },
  derived: { label: "Derived", tone: "neutral", hint: "Calculated from measured values" },
  recommendation: { label: "Recommendation", tone: "accent", hint: "Advice from an agent, not an executed action" },
  unavailable: { label: "Unavailable", tone: "neutral", hint: "The backend did not report this value" },
};

export function ProvenanceBadge({ kind, className = "" }: { kind: Provenance; className?: string }) {
  const meta = PROVENANCE[kind];
  return (
    <StatusBadge tone={meta.tone} title={meta.hint} className={className}>
      {meta.label}
    </StatusBadge>
  );
}