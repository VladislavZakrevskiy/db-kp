import type { ReactNode } from "react";
import styles from "./panel.module.css";
import { useId } from "react";

export function Panel({
  title,
  kicker,
  children,
  id,
}: {
  title: string;
  kicker?: string;
  children: ReactNode;
  id?: string;
}) {
  const generatedId = useId();
  const titleId = id ?? generatedId;

  return (
    <section className={`${styles.panel} panel`} role="region" aria-labelledby={titleId}>
      {kicker && <small className={styles.kicker}>{kicker}</small>}
      <h2 id={titleId} className={styles.title}>{title}</h2>
      {children}
    </section>
  );
}
