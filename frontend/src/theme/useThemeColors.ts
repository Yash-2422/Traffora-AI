import { useMemo } from "react";
import { useTheme, type ResolvedTheme } from "./ThemeProvider";

/**
 * Theme colours as concrete strings for places CSS classes cannot reach: recharts, inline SVG and Leaflet.
 * They are read from the CSS variables in styles/tokens.css, so there is no second copy of the palette.
 */
export interface ThemeColors {
  mode: ResolvedTheme;
  ink: string;
  muted: string;
  faint: string;
  line: string;
  lineStrong: string;
  surface: string;
  surface2: string;
  brand: string;
  ok: string;
  warn: string;
  bad: string;
  info: string;
  violet: string;
  mapBg: string;
  mapRoad: string;
  mapRoadEdge: string;
  mapConnector: string;
  mapMarking: string;
  mapJunction: string;
  mapVehicle: string;
  mapVehicleEdge: string;
  /** Categorical chart series, in a fixed order, readable on both surfaces. */
  series: string[];
}

const NAMES: Record<string, string> = {
  ink: "ink", muted: "muted", faint: "faint", line: "line", lineStrong: "line-strong", surface: "surface",
  surface2: "surface-2", brand: "brand", ok: "ok", warn: "warn", bad: "bad", info: "info", violet: "violet",
  mapBg: "map-bg", mapRoad: "map-road", mapRoadEdge: "map-road-edge", mapConnector: "map-connector",
  mapMarking: "map-marking", mapJunction: "map-junction", mapVehicle: "map-vehicle", mapVehicleEdge: "map-vehicle-edge",
};

function readVar(style: CSSStyleDeclaration, name: string): string {
  const raw = style.getPropertyValue(`--${name}`).trim();
  return raw ? `rgb(${raw.split(/\s+/).join(", ")})` : "rgb(128, 128, 128)";
}

function read(mode: ResolvedTheme): ThemeColors {
  const style = getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  for (const [key, name] of Object.entries(NAMES)) out[key] = readVar(style, name);
  return {
    ...(out as unknown as Omit<ThemeColors, "mode" | "series">),
    mode,
    series: [out.brand, out.violet, out.warn, out.ok, out.info, out.bad],
  };
}

export function useThemeColors(): ThemeColors {
  const { resolved } = useTheme();
  // ThemeProvider writes <html data-theme> before state changes, so this read is never stale.
  return useMemo(() => read(resolved), [resolved]);
}

/** `rgb(1, 2, 3)` -> `rgba(1,2,3,a)` for fills that need transparency. */
export function withAlpha(color: string, alpha: number): string {
  const match = color.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  return match ? `rgba(${match[1]},${match[2]},${match[3]},${alpha})` : color;
}