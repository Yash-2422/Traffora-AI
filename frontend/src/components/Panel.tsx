import type { ReactNode } from "react";

interface PanelProps {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Remove body padding (for tables and maps that go edge to edge). */
  flush?: boolean;
}

/** The standard card. Title row on top, content below; both themes come from tokens. */
export function Panel({ title, subtitle, actions, children, className = "", bodyClassName = "", flush = false }: PanelProps) {
  const hasHeader = Boolean(title || actions);
  return (
    <section className={`panel flex min-w-0 flex-col overflow-hidden ${className}`}>
      {hasHeader && (
        <header className={`panel-header ${flush ? "pb-3" : ""}`}>
          <div className="min-w-0">
            {title && <h2 className="panel-title truncate">{title}</h2>}
            {subtitle && <p className="panel-subtitle mt-0.5 line-clamp-2">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div>}
        </header>
      )}
      <div className={`${flush ? "" : hasHeader ? "p-4 pt-3" : "p-4"} min-w-0 flex-1 ${bodyClassName}`}>{children}</div>
    </section>
  );
}