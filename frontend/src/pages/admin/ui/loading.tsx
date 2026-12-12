import { Skeleton } from "@gravity-ui/uikit";
import { useParams } from "@tanstack/react-router";
import { TableSkeleton } from "../../../shared/ui";
import styles from "../admin.module.css";
import { useReadOnly } from "./use-read-only";

export function AdminRows({
  rows,
  cols,
  compact,
  facts,
}: {
  rows: number;
  cols: number;
  compact: boolean;
  facts?: boolean;
}) {
  if (!compact) {
    return (
      <div className={styles.gridLoading}>
        <TableSkeleton rows={rows + 1} cols={cols} />
      </div>
    );
  }
  return (
    <div role="status" aria-label="Загрузка списка">
      {Array.from({ length: rows }, (_, index) => (
        <div className={styles.entryLoading} key={index}>
          {facts ? (
            <div aria-hidden="true">
              <TableSkeleton rows={cols} cols={2} />
            </div>
          ) : (
            <>
              <Skeleton variant="text" width={index % 2 ? "48%" : "62%"} />
              <Skeleton variant="text" width="78%" />
            </>
          )}
        </div>
      ))}
    </div>
  );
}

export function AdminPending() {
  const compact = useReadOnly();
  const { section } = useParams({ strict: false });
  const snapshot = section === "snapshots";
  return (
    <div className={styles.admin}>
      <div className={styles.section}>
        <div className={styles.heading}>
          <Skeleton size="l" width="38%" />
          <div className={styles.actions}><Skeleton size="l" width={144} /></div>
        </div>
        {!snapshot && (
          <div className={styles.toolbar}><Skeleton size="l" width="72%" /></div>
        )}
        <AdminRows
          rows={snapshot ? 1 : 8}
          cols={snapshot ? 3 : 6}
          compact={compact}
          facts={compact && snapshot}
        />
      </div>
    </div>
  );
}
