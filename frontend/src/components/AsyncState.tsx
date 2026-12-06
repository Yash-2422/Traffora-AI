import { AlertTriangle, Inbox, Loader2, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import type { ApiError } from "../lib/api";
import { MetricRowSkeleton, Skeleton } from "./ui/Skeleton";

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="space-y-4" role="status" aria-label={label}>
      <MetricRowSkeleton />
      <div className="grid gap-4 xl:grid-cols-3">
        <Skeleton className="h-64 xl:col-span-2" />
        <Skeleton className="h-64" />
      </div>
      <span className="flex items-center justify-center gap-2 text-xs text-muted">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        {label}
      </span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
  compact = false,
}: {
  title: string;
  description?: string;
  icon?: typeof Inbox;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`flex flex-col items-center justify-center gap-2 px-4 text-center ${compact ? "py-6" : "py-10"}`}>
      <span className="grid h-10 w-10 place-items-center rounded-full bg-surface-3 text-faint">
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <p className="text-sm font-medium text-ink">{title}</p>
      {description && <p className="max-w-md text-xs leading-relaxed text-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, compact = false }: { error: ApiError; onRetry?: () => void; compact?: boolean }) {
  return (
    <div role="alert" className={`flex flex-col gap-2 rounded-xl border border-bad/30 bg-bad/[0.07] ${compact ? "p-3" : "p-4"}`}>
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-bad" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-medium text-bad">{error.message}</p>
          <p className="mt-0.5 text-[11px] text-bad/70">
            {error.code ? `code: ${error.code}` : "request failed"}
            {error.status ? ` · HTTP ${error.status}` : ""}
          </p>
        </div>
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-ghost w-fit px-2.5 py-1 text-xs">
          <RefreshCw className="h-3 w-3" aria-hidden />
          Retry
        </button>
      )}
    </div>
  );
}

/** Standard wrapper: loading -> error -> empty -> content. */
export function AsyncSection({
  loading,
  error,
  isEmpty,
  emptyTitle,
  emptyDescription,
  onRetry,
  children,
}: {
  loading: boolean;
  error: ApiError | null;
  isEmpty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  onRetry?: () => void;
  children: ReactNode;
}) {
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (loading) return <LoadingState />;
  if (isEmpty) return <EmptyState title={emptyTitle ?? "Nothing to show"} description={emptyDescription} />;
  return <>{children}</>;
}

// Old names, kept so existing imports keep working.
export const LoadingBlock = LoadingState;
export const EmptyBlock = EmptyState;
export const ErrorBlock = ErrorState;