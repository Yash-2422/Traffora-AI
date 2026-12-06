import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useThemeColors } from "../../theme/useThemeColors";
import { EmptyState } from "../AsyncState";
import { chartStyles } from "./chartTheme";

export interface BarDatum {
  name: string;
  value: number;
  color?: string;
}

/** Simple vertical bar chart of real values with a unit in the tooltip. */
export function BarsChart({ data, height = 190, unit = "", emptyTitle = "No data", emptyDescription }: {
  data: BarDatum[];
  height?: number;
  unit?: string;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  const c = useThemeColors();
  const s = chartStyles(c);
  if (data.length === 0 || data.every((d) => !Number.isFinite(d.value))) {
    return <EmptyState compact title={emptyTitle} description={emptyDescription} />;
  }
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid stroke={s.grid} strokeDasharray="3 4" vertical={false} />
          <XAxis dataKey="name" tick={s.axisTick} axisLine={s.axisLine} tickLine={false} interval={0} />
          <YAxis tick={s.axisTick} axisLine={false} tickLine={false} width={44} allowDecimals={false} />
          <Tooltip {...s.tooltip} cursor={s.cursor} formatter={(value) => [`${value}${unit}`, ""]} />
          <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={40} isAnimationActive={false}>
            {data.map((d, i) => (
              <Cell key={d.name} fill={d.color ?? c.series[i % c.series.length]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}