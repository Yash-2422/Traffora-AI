export function Skeleton({ className = "" }: { className?: string }) {
    return <div className={`skeleton ${className}`} aria-hidden />;
  }
  
  /** Placeholder shaped like a MetricCard row while the first snapshot loads. */
  export function MetricRowSkeleton({ count = 6 }: { count?: number }) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" aria-busy="true" aria-label="Loading metrics">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="panel p-4">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="mt-4 h-7 w-20" />
            <Skeleton className="mt-3 h-3 w-32" />
          </div>
        ))}
      </div>
    );
  }