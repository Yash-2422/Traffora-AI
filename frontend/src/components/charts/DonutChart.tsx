import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { useThemeColors } from "../../theme/useThemeColors";
import { EmptyState } from "../AsyncState";
import { chartStyles } from "./chartTheme";

export interface Slice {
  name: string;
  value: number;
  color?: string;
}

/** Donut with a legend list. Draws only the slices it is given (real counts). */
export function DonutChart({ data, height = 190, centerLabel, emptyTitle = "No data", emptyDescription }: {
  data: Slice[];
  height?: number;
  centerLabel?: string;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  const c = useThemeColors();
  const s = chartStyles(c);
  const slices = data.filter((d) => d.value > 0);
  const total = slices.reduce((sum, d) => sum + d.value, 0);

  if (total === 0) return <EmptyState compact title={emptyTitle} description={emptyDescription} />;

  const colorOf = (d: Slice, i: number) => d.color ?? c.series[i % c.series.length];

  return (
    <div className="flex flex-col items-center gap-3 sm:flex-row">
      <div className="relative shrink-0" style={{ height, width: height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip {...s.tooltip} formatter={(value, name) => [`${value} (${Math.round((Number(value) / total) * 100)}%)`, name]} />
            <Pie data={slices} dataKey="value" nameKey="name" innerRadius="66%" outerRadius="94%" paddingAngle={2} stroke="none" isAnimationActive={false}>
              {slices.map((d, i) => (
                <Cell key={d.name} fill={colorOf(d, i)} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="font-mono text-2xl font-semibold tabular-nums text-ink">{total}</p>
            {centerLabel && <p className="text-[10px] uppercase tracking-wider text-muted">{centerLabel}</p>}
          </div>
        </div>
      </div>
      <ul className="w-full min-w-0 space-y-1.5 text-xs">
        {slices.map((d, i) => (
          <li key={d.name} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: colorOf(d, i) }} aria-hidden />
            <span className="min-w-0 flex-1 truncate text-muted">{d.name}</span>
            <span className="font-mono font-medium tabular-nums text-ink">{d.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}