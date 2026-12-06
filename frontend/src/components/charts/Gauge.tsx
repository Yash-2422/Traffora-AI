import { EMPTY, isNumber } from "../../lib/format";
import { useThemeColors } from "../../theme/useThemeColors";

/** Radial gauge. Renders an em dash when the value is not measured, so an unmeasured metric never looks like zero. */
export function Gauge({
  value,
  label,
  unit = "%",
  size = 160,
  invert = false,
}: {
  value: number | null | undefined;
  label: string;
  unit?: string;
  size?: number;
  /** When true, a high value is bad (occupancy); otherwise high is good. */
  invert?: boolean;
}) {
  const c = useThemeColors();
  const measured = isNumber(value);
  const clamped = measured ? Math.max(0, Math.min(100, value)) : 0;
  const radius = size / 2 - 12;
  const circumference = Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  const tone = !measured
    ? c.line
    : invert
      ? clamped >= 90 ? c.bad : clamped >= 70 ? c.warn : c.ok
      : clamped >= 66 ? c.ok : clamped >= 33 ? c.warn : c.bad;

  const arc = `M 12 ${size / 2} A ${radius} ${radius} 0 0 1 ${size - 12} ${size / 2}`;

  return (
    <div className="flex flex-col items-center gap-1">
      <svg width={size} height={size / 2 + 18} viewBox={`0 0 ${size} ${size / 2 + 18}`} role="img" aria-label={`${label}: ${measured ? `${clamped}${unit}` : "not measured"}`}>
        <path d={arc} fill="none" stroke={c.line} strokeWidth={11} strokeLinecap="round" />
        {measured && (
          <path d={arc} fill="none" stroke={tone} strokeWidth={11} strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={offset} style={{ transition: "stroke-dashoffset 600ms ease, stroke 300ms" }} />
        )}
        <text x={size / 2} y={size / 2 - 6} textAnchor="middle" fill={c.ink} className="font-mono" style={{ fontSize: 24, fontWeight: 600 }}>
          {measured ? `${clamped.toFixed(1)}${unit}` : EMPTY}
        </text>
      </svg>
      <span className="eyebrow">{label}</span>
    </div>
  );
}