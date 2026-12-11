import type { ReactNode } from "react";
import { Table as GravityTable } from "@gravity-ui/uikit";
import { Empty, TableSkeleton } from "./empty";
import styles from "./table.module.css";

type Row = { id: string; cells: ReactNode[] };

function contentRowKey(cells: ReactNode[], index: number): string {
  const parts = cells
    .map((cell) =>
      typeof cell === "string" || typeof cell === "number" ? String(cell) : "",
    )
    .filter(Boolean);

  return parts.length ? parts.join("|") : `row-${index}`;
}

export function Table({
  cols,
  rows,
  rowKey,
  empty = "Нет данных",
  emptyAction,
  loading = false,
  error,
}: {
  cols: string[];
  rows: ReactNode[][];
  rowKey?: (cells: ReactNode[], index: number) => string;
  empty?: string;
  emptyAction?: { label: string; onClick: () => void };
  loading?: boolean;
  error?: string;
}) {
  if (loading && rows.length === 0) return <TableSkeleton cols={cols.length} />;

  if (!loading && rows.length === 0)
    return <Empty title={error ?? empty} action={emptyAction} />;

  const data: Row[] = rows.map((cells, index) => ({
    id: rowKey?.(cells, index) ?? contentRowKey(cells, index),
    cells,
  }));
  const columns = cols.map((name, i) => ({
    id: `c${i}`,
    name,
    template: (row: Row) => row.cells[i],
  }));

  return (
    <div className={styles.scroll}>
      <GravityTable
        width="max"
        data={data}
        columns={columns}
        getRowDescriptor={(row) => ({ id: row.id })}
        emptyMessage={empty}
        wordWrap
      />
    </div>
  );
}
