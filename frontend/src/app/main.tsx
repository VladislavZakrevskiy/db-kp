import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { ThemeProvider } from "@gravity-ui/uikit";
import "@gravity-ui/uikit/styles/styles.css";
import "./theme.css";
import { router } from "./router";
import { ErrorBoundary } from "./ui";

const container = document.getElementById("root");

if (!container) throw new Error("Не найден корневой элемент приложения.");

createRoot(container).render(
  <ThemeProvider theme="system">
    <ErrorBoundary>
      <RouterProvider router={router} />
    </ErrorBoundary>
  </ThemeProvider>,
);
