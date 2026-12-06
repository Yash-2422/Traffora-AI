import type { ReactNode } from "react";
import { SimulationControls } from "./SimulationControls";

/** Title block at the top of every page. Simulation controls are included unless `controls={false}`. */
export function PageHeader({
  title,
  subtitle,
  meta,
  actions,
  controls = true,
}: {
  title: string;
  subtitle?: string;
  /** Chips under the subtitle, e.g. last updated. Must reflect real state. */
  meta?: ReactNode;
  actions?: ReactNode;
  controls?: boolean;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-[28px] sm:leading-9">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-sm text-muted">{subtitle}</p>}
        {meta && <div className="mt-3 flex flex-wrap items-center gap-2">{meta}</div>}
      </div>
      {(controls || actions) && (
        <div className="flex shrink-0 flex-col items-stretch gap-2 sm:items-end">
          {actions}
          {controls && <SimulationControls />}
        </div>
      )}
    </div>
  );
}