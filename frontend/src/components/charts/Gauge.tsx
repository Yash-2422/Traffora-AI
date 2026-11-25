import { EMPTY, isNumber } from "../../lib/format";

/**
 * Simple SVG radial gauge. Renders an em dash when the value is not measured,
 * so an unmeasured metric never looks like zero.
 */
export function Gauge({
  value,
  label,
  unit = "%",
  size = 132,
  invert = false,
}: {
  value: number | null | undefined;
  label: string;
  unit?: string;
  size?: number;
  /** When true, a high value is bad (occupancy); otherwise high is good. */
  invert?: boolean;
}) {
  const measured = isNumber(value);
  const clamped = measured ? Math.max(0, Math.min(100, value)) : 0;
  const radius = size / 2 - 10;
  const circumference = Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  const tone = !measured
    ? "#E2E8F0"
    : invert
      ? clamped >= 90
        ? "#DC2626"
        : clamped >= 70
          ? "#D97706"
          : "#16A34A"
      : clamped >= 66
        ? "#16A34A"
        : clamped >= 33
          ? "#D97706"
          : "#DC2626";

  return (
    <div className="flex flex-col items-center gap-1">
      <svg width={size} height={size / 2 + 16} viewBox={`0 0 ${size} ${size / 2 + 16}`} role="img" aria-label={`${label}: ${measured ? `${clamped}${unit}` : "not measured"}`}>
        <path
          d={`M 10 ${size / 2} A ${radius} ${radius} 0 0 1 ${size - 10} ${size / 2}`}
          fill="none"
          stroke="#E2E8F0"
          strokeWidth={9}
          strokeLinecap="round"
        />
        {measured && (
          <path
            d={`M 10 ${size / 2} A ${radius} ${radius} 0 0 1 ${size - 10} ${size / 2}`}
            fill="none"
            stroke={tone}
            strokeWidth={9}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
          />
        )}
        <text
          x={size / 2}
          y={size / 2 - 4}
          textAnchor="middle"
          className="fill-slate-700 font-mono"
          style={{ fontSize: 20, fontWeight: 600 }}
        >
          {measured ? `${clamped.toFixed(1)}${unit}` : EMPTY}
        </text>
      </svg>
      <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-slate-500">{label}</span>
    </div>
  );
}