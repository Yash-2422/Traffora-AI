import type { ReactNode } from "react";
import { Panel } from "../Panel";
import { ProvenanceBadge, type Provenance } from "./StatusBadge";

/** A Panel for charts: title, optional provenance badge, and a footnote that says where the data came from. */
export function ChartCard({
  title,
  subtitle,
  provenance,
  actions,
  footnote,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  provenance?: Provenance;
  actions?: ReactNode;
  footnote?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Panel
      title={title}
      subtitle={subtitle}
      className={className}
      actions={
        <>
          {provenance && <ProvenanceBadge kind={provenance} />}
          {actions}
        </>
      }
    >
      {children}
      {footnote && <p className="mt-3 text-[11px] leading-relaxed text-muted">{footnote}</p>}
    </Panel>
  );
}