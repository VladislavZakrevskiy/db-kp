import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

import { CircleInfo, Xmark } from "@gravity-ui/icons";
import {
  Alert,
  Button,
  Icon,
  Dialog,
  Pagination,
  PlaceholderContainer,
  Table,
  Text,
  type TableColumnConfig,
  type TableDataItem,
} from "@gravity-ui/uikit";

import styles from "../admin.module.css";
import { AdminRows } from "./loading";
import { useReadOnly } from "./use-read-only";

// Страницы админки передают pageToken по цепочке, поэтому «прыжок» на
// произвольную страницу недоступен: Pagination показывает только шаги.
const PAGE_SIZE = 25;

export function Section({
  title,
  count,
  children,
  actions,
  editable,
}: {
  title: string;
  count?: number;
  children: ReactNode;
  actions?: ReactNode;
  editable?: boolean;
}) {
  const readOnly = useReadOnly();
  return (
    <section className={styles.section} aria-label={title}>
      <header className={styles.heading}>
        <h1>{title}</h1>
        {count !== undefined && (
          <span className={styles.count} role="status">
            {count}
          </span>
        )}
        {actions && <div className={styles.actions}>{actions}</div>}
      </header>
      {editable && readOnly && (
        <Text color="secondary">
          Изменения доступны на десктопе; на телефоне раздел только для чтения.
        </Text>
      )}
      {children}
    </section>
  );
}

export function Editor({
  title,
  onClose,
  busy,
  children,
}: {
  title: string;
  onClose: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [title]);
  return (
    <aside
      className={styles.editor}
      aria-label={title}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          event.currentTarget.contains(event.target as Node) &&
          !event.defaultPrevented &&
          !busy
        )
          onClose();
      }}
    >
      <div className={styles.heading}>
        <h2 tabIndex={-1} ref={heading}>
          {title}
        </h2>
        <Button
          className={styles.close}
          view="flat"
          aria-label="Закрыть"
          onClick={onClose}
          disabled={busy}
        >
          <Icon data={Xmark} />
        </Button>
      </div>
      {children}
    </aside>
  );
}

export function AdminNotice({
  error,
  note,
}: {
  error?: string;
  note?: string;
}) {
  if (!error && !note) return null;
  return (
    <div className={styles.notice}>
      {error ? <Alert theme="danger" view="outlined" message={error} /> : null}
      {note ? <Alert theme="success" view="outlined" message={note} /> : null}
    </div>
  );
}

export function AdminTable<I extends TableDataItem>({
  data,
  columns,
  getRowId,
  loading = false,
  initialRows,
  error,
  emptyMessage,
  emptyAction,
  compact,
}: {
  data: I[];
  columns: (Omit<TableColumnConfig<I>, "name" | "template"> & {
    name: string;
    template: (item: I) => ReactNode;
  })[];
  compact?: (item: I) => ReactNode;
  getRowId: (item: I) => string;
  loading?: boolean;
  initialRows?: number;
  error?: string;
  emptyMessage: string;
  emptyAction?: { label: string; onClick: () => void };
}) {
  const readOnly = useReadOnly();
  const table = useRef<HTMLDivElement>(null);
  const lastRows = useRef(initialRows ?? (readOnly && !compact ? 3 : 8));
  useLayoutEffect(() => {
    const node = table.current;
    if (!node || loading || error) return;
    lastRows.current = Math.max(1, data.length);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) node.style.setProperty("--loaded-height", `${entry.contentRect.height}px`);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [loading, error, data.length]);
  return (
    <div className={styles.table} ref={table} aria-busy={loading}>
      {error ? <Alert theme="danger" view="outlined" message={error} /> : null}
      {loading ? (
        <AdminRows
          rows={lastRows.current}
          cols={columns.length}
          compact={!!compact || readOnly}
          facts={readOnly && !compact}
        />
      ) : data.length === 0 ? (
        <PlaceholderContainer
          size="s"
          direction="column"
          align="center"
          title={emptyMessage}
          image={<CircleInfo width={36} height={36} aria-hidden="true" />}
          actions={
            emptyAction
              ? [
                  {
                    text: emptyAction.label,
                    view: "outlined",
                    size: "m",
                    onClick: emptyAction.onClick,
                  },
                ]
              : undefined
          }
        />
      ) : compact || readOnly ? (
        <ul className={styles.list}>
          {data.map((item) => (
            <li key={getRowId(item)}>
              {compact ? (
                compact(item)
              ) : (
                <dl className={styles.facts}>
                  {columns.map((column) => (
                    <div key={column.id}>
                      <dt>{column.name}</dt>
                      <dd>{column.template(item)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Table
          width="max"
          verticalAlign="middle"
          data={data}
          columns={columns}
          getRowDescriptor={(item) => ({ id: getRowId(item) })}
          emptyMessage={emptyMessage}
          wordWrap
        />
      )}
    </div>
  );
}

type Pager = {
  page: number;
  total?: number;
  totalPages?: number;
  hasNext: boolean;
  next: () => void;
  prev: () => void;
  reload?: () => void;
  first?: () => void;
};

export function AdminPagination({ p }: { p: Pager }) {
  if (p.page === 1 && !p.hasNext) return null;
  const total = p.total ?? p.page * PAGE_SIZE + (p.hasNext ? 1 : 0);
  const first = p.reload ?? p.first;
  return (
    <div className={styles.pager}>
      <Pagination
        size="m"
        page={p.page}
        pageSize={PAGE_SIZE}
        total={total}
        showPages={false}
        showInput={false}
        onUpdate={(page) => {
          if (page === p.page + 1) p.next();
          else if (page === p.page - 1) p.prev();
          else if (page === 1) first?.();
        }}
      />
      <Text variant="body-1" color="secondary">
        Страница {p.page}
        {p.totalPages === undefined ? "" : ` из ${p.totalPages}`}
      </Text>
    </div>
  );
}

export function AdminConfirm({
  open,
  title,
  confirmLabel,
  busy = false,
  disabled = false,
  danger = true,
  onClose,
  onConfirm,
  children,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  busy?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      maxWidth="s"
      initialFocus="cancel"
      hasCloseButton={!busy}
      disableEscapeKeyDown={busy}
      disableOutsideClick={busy}
      aria-label={title}
    >
      <Dialog.Header caption={title} as="h2" />
      <Dialog.Body>{children}</Dialog.Body>
      <Dialog.Footer
        preset={danger ? "danger" : "default"}
        textButtonApply={confirmLabel}
        textButtonCancel="Отмена"
        onClickButtonApply={onConfirm}
        onClickButtonCancel={() => {
          if (!busy) onClose();
        }}
        loading={busy}
        propsButtonApply={{ disabled: busy || disabled }}
        propsButtonCancel={{ disabled: busy }}
      />
    </Dialog>
  );
}
