import { X } from "lucide-react";
import type { ReactNode } from "react";

/** Side panel for the current selection (vehicle, junction, parking zone). Closable. */
export function DetailPanel({
  title,
  subtitle,
  icon,
  badge,
  onClose,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  badge?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel overflow-hidden ${className}`} aria-label={title}>
      <header className="flex items-start gap-3 border-b border-line bg-surface-2 px-4 py-3">
        {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-mono text-sm font-semibold text-ink">{title}</h3>
          {subtitle && <p className="mt-0.5 truncate text-[11px] text-muted">{subtitle}</p>}
        </div>
        {badge}
        {onClose && (
          <button type="button" onClick={onClose} className="btn-quiet -mr-1 p-1" aria-label="Close details">
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}