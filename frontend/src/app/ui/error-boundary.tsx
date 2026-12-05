import { Component, type ErrorInfo, type ReactNode } from "react";
import { Alert, Button } from "@gravity-ui/uikit";

export function FatalError() {
  return (
    <div className="wrap page-loading" role="alert">
      <Alert
        theme="danger"
        view="outlined"
        title="Не удалось показать страницу"
        message="Произошла ошибка при отображении. Вернитесь на главную и повторите действие."
        actions={
          <Button view="outlined" size="s" onClick={() => window.location.assign("/")}>
            На главную
          </Button>
        }
      />
    </div>
  );
}

type BoundaryState = { failed: boolean };

export class ErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {

  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };

  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Ошибка рендера страницы", error, info.componentStack);

  }

  render() {
    if (this.state.failed) return <FatalError />;
    return this.props.children;
  }
}
