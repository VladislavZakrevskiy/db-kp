import { Facts } from "./facts";
import styles from "./history.module.css";

export function History({ items, title }: { items: object[]; title: string }) {
  return (
    <section>
      <h3>{title}</h3>
      {items.length ? (
        items.map((v) => (
          <article className={styles.entry} key={JSON.stringify(v)}>
            <Facts value={v} />
          </article>
        ))
      ) : (
        <p className={styles.empty}>Записей пока нет.</p>
      )}
    </section>
  );
}
