import { Btn } from "./btn";
import styles from "./pagination.module.css";

export function Pages({
  p,
}: {
  p: {
    page: number;
    totalPages?: number;
    hasNext: boolean;
    prev: () => void;
    next: () => void;
  };
}) {
  return p.page > 1 || p.hasNext ? (
    <div className={styles.bar}>
      <Btn disabled={p.page === 1} onClick={p.prev}>
        Назад
      </Btn>
      <span>
        Страница {p.page}
        {p.totalPages === undefined ? "" : ` из ${p.totalPages}`}
      </span>
      <Btn disabled={!p.hasNext} onClick={p.next}>
        Далее
      </Btn>
    </div>
  ) : null;
}
