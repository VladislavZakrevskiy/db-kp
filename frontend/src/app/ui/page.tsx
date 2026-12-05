import { Suspense, type ReactNode } from "react";
import { ErrorBoundary } from "./error-boundary";

export function Page({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary>
      <Suspense fallback={<div className="wrap page-loading">Загрузка…</div>}>{children}</Suspense>
    </ErrorBoundary>
  );
}
