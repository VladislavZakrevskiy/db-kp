import { PlaceholderContainer, Skeleton } from "@gravity-ui/uikit";
import { CircleInfo } from "@gravity-ui/icons";
import styles from "./empty.module.css";

export function Empty({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <PlaceholderContainer
      size="s"
      direction="column"
      align="center"
      title={title}
      description={description}
      image={
        <CircleInfo
          width={36}
          height={36}
          style={{ color: "var(--ink-2)" }}
          aria-hidden="true"
        />
      }
      actions={
        action
          ? [
              {
                text: action.label,
                view: "outlined",
                size: "m",
                onClick: action.onClick,
              },
            ]
          : undefined
      }
    />
  );
}

const widths = ["72%", "48%", "64%", "38%", "56%"];

export function TableSkeleton({
  rows = 4,
  cols = 4,
}: {
  rows?: number;
  cols?: number;
}) {
  return (
    <div
      className={styles.skeleton}
      role="status"
      aria-live="polite"
      aria-label="Загрузка списка"
    >
      {Array.from({ length: rows }, (_, r) => (
        <div className={styles.skeletonRow} key={r}>
          {Array.from({ length: cols }, (_, c) => (
            <Skeleton
              key={c}
              variant="text"
              size="m"
              width={widths[(r + c) % widths.length]}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
