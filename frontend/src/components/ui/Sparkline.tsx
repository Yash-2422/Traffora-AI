import { isNumber } from "../../lib/format";

/** Tiny trend line from real samples. Draws nothing unless there are at least three of them. */
export function Sparkline({ values, color, width = 72, height = 28 }: { values: (number | null)[]; color: string; width?: number; height?: number }) {
  const points = values.filter(isNumber);
  if (points.length < 3) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = width / (points.length - 1);
  const coords = points.map((v, i) => [i * step, height - 3 - ((v - min) / span) * (height - 6)] as const);
  const line = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const [lx, ly] = coords[coords.length - 1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="shrink-0 overflow-visible" role="img" aria-label="trend of measured samples">
      <path d={line} fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" opacity={0.9} />
      <circle cx={lx} cy={ly} r={2.5} fill={color} />
    </svg>
  );
}