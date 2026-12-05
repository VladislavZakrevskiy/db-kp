import type { ReactNode } from "react";

export function InlineError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="field-error">
      {children}
    </p>
  );
}
