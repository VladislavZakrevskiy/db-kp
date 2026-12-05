import type { ReactNode } from "react";

export function Inspector({
  label,
  header,
  children,
  footer,
}: {
  label: string;
  header?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <aside role="region" aria-label={label} className="inspector">
      {header ? <div className="inspector-head">{header}</div> : null}
      <div className="inspector-body">{children}</div>
      {footer ? <div className="inspector-foot">{footer}</div> : null}
    </aside>
  );
}
