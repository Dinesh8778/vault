import type { ReactNode } from "react";

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: "left" | "right";
  render: (row: T) => ReactNode;
}

export interface DataTableProps<T> {
  columns: ReadonlyArray<DataTableColumn<T>>;
  rows: ReadonlyArray<T>;
  getRowKey: (row: T) => string;
  emptyState?: ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  emptyState,
}: DataTableProps<T>) {
  if (rows.length === 0 && emptyState) {
    return (
      <div className="bg-surface border border-border rounded-lg p-xl">
        {emptyState}
      </div>
    );
  }

  return (
    <div className="w-full overflow-x-auto">
      <div className="bg-surface border border-border rounded-lg overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-border bg-surface-raised">
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={`py-md px-lg text-label-xs uppercase text-text-secondary font-label ${
                    col.align === "right" ? "text-right" : ""
                  }`.trim()}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr
                key={getRowKey(row)}
                className="hover:bg-surface-hover transition-colors duration-state-change"
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`py-md px-lg ${
                      col.align === "right" ? "text-right" : ""
                    }`.trim()}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
