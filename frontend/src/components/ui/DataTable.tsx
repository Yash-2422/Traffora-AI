import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { EmptyState } from "../AsyncState";

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  align?: "left" | "right" | "center";
  /** Provide to make the column sortable. */
  sortValue?: (row: T) => number | string | null;
  className?: string;
  hideBelow?: "sm" | "md" | "lg";
}

const HIDE: Record<string, string> = { sm: "hidden sm:table-cell", md: "hidden md:table-cell", lg: "hidden lg:table-cell" };

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  selectedKey,
  maxHeight = "24rem",
  emptyTitle = "Nothing to show",
  emptyDescription,
  dense = false,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  selectedKey?: string | null;
  maxHeight?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  dense?: boolean;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const column = columns.find((c) => c.key === sort.key);
    if (!column?.sortValue) return rows;
    const get = column.sortValue;
    return [...rows].sort((a, b) => {
      const av = get(a);
      const bv = get(b);
      if (av === bv) return 0;
      if (av === null) return 1; // unmeasured values always last
      if (bv === null) return -1;
      return (av < bv ? -1 : 1) * sort.dir;
    });
  }, [rows, columns, sort]);

  if (rows.length === 0) return <EmptyState title={emptyTitle} description={emptyDescription} compact />;

  const pad = dense ? "px-3 py-1.5" : "px-3 py-2.5";

  return (
    <div className="overflow-auto" style={{ maxHeight }}>
      <table className="w-full min-w-max border-collapse text-left sm:min-w-0">
        <thead className="sticky top-0 z-10">
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              const align = c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : "text-left";
              return (
                <th
                  key={c.key}
                  scope="col"
                  className={`table-head ${pad} ${align} ${c.hideBelow ? HIDE[c.hideBelow] : ""}`}
                  aria-sort={active ? (sort!.dir === 1 ? "ascending" : "descending") : undefined}
                >
                  {c.sortValue ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink"
                      onClick={() => setSort(active ? (sort!.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 })}
                    >
                      {c.header}
                      {active ? (
                        sort!.dir === 1 ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />
                      ) : (
                        <ChevronsUpDown className="h-3 w-3 opacity-40" aria-hidden />
                      )}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => {
            const key = rowKey(row);
            const selected = selectedKey === key;
            return (
              <tr
                key={key}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={`transition-colors ${onRowClick ? "cursor-pointer hover:bg-surface-3" : "hover:bg-surface-2"} ${selected ? "bg-brand/[0.07]" : ""}`}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={`table-cell ${pad} ${c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : ""} ${c.hideBelow ? HIDE[c.hideBelow] : ""} ${c.className ?? ""}`}
                  >
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}