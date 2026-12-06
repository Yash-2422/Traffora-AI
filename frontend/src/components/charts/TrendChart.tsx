import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MetricSample } from "../../hooks/useMetricHistory";
import { useThemeColors } from "../../theme/useThemeColors";
import { EmptyState } from "../AsyncState";
import { chartStyles } from "./chartTheme";

export interface SeriesConfig {
  key: keyof MetricSample;
  label: string;
  /** A theme token name or a literal colour. Defaults to the categorical series order. */
  color?: string;
  unit?: string;
}

interface TrendChartProps {
  data: MetricSample[];
  series: SeriesConfig[];
  height?: number;
  yUnit?: string;
  compact?: boolean;
}

/** Line/area chart of REAL samples. Needs two or more samples; otherwise shows an empty state, never filler data. */
export function TrendChart({ data, series, height = 240, yUnit, compact = false }: TrendChartProps) {
  const colors = useThemeColors();
  const s = chartStyles(colors);
  const usable = data.filter((sample) => series.some((x) => sample[x.key] != null));

  if (usable.length < 2) {
    return (
      <EmptyState
        compact
        title="Not enough samples yet"
        description="This chart fills as the orchestrator reports measured values. Start the simulation to collect data."
      />
    );
  }

  const palette = colors.series;
  const tokens = colors as unknown as Record<string, string>;
  const colorOf = (cfg: SeriesConfig, i: number) => (cfg.color ? tokens[cfg.color] ?? cfg.color : palette[i % palette.length]);

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={usable} margin={{ top: 8, right: 8, bottom: 0, left: compact ? -22 : -14 }}>
          <defs>
            {series.map((cfg, i) => (
              <linearGradient key={String(cfg.key)} id={`grad-${String(cfg.key)}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={colorOf(cfg, i)} stopOpacity={0.28} />
                <stop offset="100%" stopColor={colorOf(cfg, i)} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke={s.grid} strokeDasharray="3 4" vertical={false} />
          <XAxis
            dataKey="t"
            tick={s.axisTick}
            axisLine={s.axisLine}
            tickLine={false}
            tickFormatter={(value: number) => `${Math.round(value)}s`}
            minTickGap={28}
          />
          <YAxis
            tick={s.axisTick}
            axisLine={false}
            tickLine={false}
            width={46}
            tickFormatter={(value: number) => (yUnit ? `${value}${yUnit}` : String(value))}
          />
          <Tooltip
            {...s.tooltip}
            cursor={s.cursor}
            labelFormatter={(value) => `Simulation t = ${Math.round(Number(value))} s`}
            formatter={(value, name) => {
              const cfg = series.find((x) => x.label === name);
              const numeric = typeof value === "number" ? value.toFixed(2) : String(value);
              return [`${numeric}${cfg?.unit ?? ""}`, name];
            }}
          />
          {series.length > 1 && <Legend wrapperStyle={s.legend} iconType="circle" iconSize={8} />}
          {series.map((cfg, i) => (
            <Area
              key={String(cfg.key)}
              type="monotone"
              dataKey={cfg.key}
              name={cfg.label}
              stroke={colorOf(cfg, i)}
              strokeWidth={2}
              fill={`url(#grad-${String(cfg.key)})`}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 0 }}
              connectNulls={false}
              isAnimationActive={false}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}