import type { ThemeColors } from "../../theme/useThemeColors";

/** Shared recharts styling so every chart follows the active theme. */
export function chartStyles(c: ThemeColors) {
  return {
    axisTick: { fontSize: 11, fill: c.muted },
    axisLine: { stroke: c.line },
    grid: c.line,
    cursor: { fill: c.surface2, stroke: c.lineStrong },
    tooltip: {
      contentStyle: {
        backgroundColor: c.surface,
        border: `1px solid ${c.lineStrong}`,
        borderRadius: 10,
        fontSize: 12,
        color: c.ink,
        boxShadow: "0 10px 30px -8px rgba(0,0,0,0.25)",
        padding: "8px 10px",
      },
      labelStyle: { color: c.muted, marginBottom: 2 },
      itemStyle: { color: c.ink, padding: 0 },
    },
    legend: { fontSize: 11, color: c.muted, paddingTop: 8 },
  } as const;
}