import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ParkingZone } from "../../lib/types";
import { useThemeColors } from "../../theme/useThemeColors";
import { EmptyState } from "../AsyncState";
import { chartStyles } from "./chartTheme";

/** Measured occupancy per parking zone. Colour follows the same 70% / 90% thresholds as the rest of the UI. */
export function OccupancyChart({ zones, height = 240 }: { zones: ParkingZone[]; height?: number }) {
  const colors = useThemeColors();
  const s = chartStyles(colors);

  if (!zones.length) {
    return (
      <EmptyState
        compact
        title="No parking zones reported"
        description="Zones appear after the simulation has started and ParkSense has sampled occupancy."
      />
    );
  }

  const color = (pct: number) => (pct >= 90 ? colors.bad : pct >= 70 ? colors.warn : colors.brand);
  const data = zones.map((zone) => ({
    name: zone.zone_id,
    label: zone.name || zone.zone_id,
    occupancy: Number(zone.occupancy_pct.toFixed(1)),
    available: zone.available,
    capacity: zone.capacity,
  }));

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -14 }}>
          <CartesianGrid stroke={s.grid} strokeDasharray="3 4" vertical={false} />
          <XAxis dataKey="name" tick={s.axisTick} axisLine={s.axisLine} tickLine={false} />
          <YAxis domain={[0, 100]} tick={s.axisTick} axisLine={false} tickLine={false} width={44} tickFormatter={(value: number) => `${value}%`} />
          <Tooltip
            {...s.tooltip}
            cursor={s.cursor}
            formatter={(value, _name, item) => {
              const payload = item?.payload as { available?: number; capacity?: number; label?: string };
              return [`${Number(value).toFixed(1)}% · ${payload?.available ?? "—"}/${payload?.capacity ?? "—"} free`, payload?.label ?? "Occupancy"];
            }}
          />
          <Bar dataKey="occupancy" radius={[6, 6, 0, 0]} maxBarSize={44} isAnimationActive={false}>
            {data.map((entry) => (
              <Cell key={entry.name} fill={color(entry.occupancy)} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}