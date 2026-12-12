import { Suspense, type ReactNode } from "react";
import { ErrorBoundary } from "./error-boundary";

export function Page({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  return (
    <ErrorBoundary>
      <Suspense fallback={fallback ?? <div className="wrap page-loading">Загрузка…</div>}>
        {children}
      </Suspense>
    </ErrorBoundary>
  );
}
