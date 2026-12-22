import { ThemeProvider } from "@gravity-ui/uikit";
import { render as renderComponent } from "@testing-library/react";
import type * as NodeModule from "node:module";
import type { ReactElement } from "react";
import { afterEach, beforeEach, vi } from "vitest";

// Node не загружает CSS внешнего ESM-пакета Gravity. Пропускаем только стили
// на время синхронной загрузки тех же компонентов из CJS-сборки.
vi.mock("@gravity-ui/uikit", async () => {
  // Vitest поднимает фабрику до инициализации статических импортов.
  const { createRequire } = await vi.importActual<typeof NodeModule>("node:module");
  const load = createRequire(import.meta.url);
  const previous = load.extensions[".css"];
  load.extensions[".css"] = () => {};
  try {
    return load("@gravity-ui/uikit");
  } finally {
    if (previous) {
      load.extensions[".css"] = previous;
    } else {
      delete load.extensions[".css"];
    }
  }
});

beforeEach(() => {
  vi.stubGlobal("matchMedia", (media: string) =>
    Object.assign(new EventTarget(), {
      media,
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

export function render(element: ReactElement, theme: "light" | "dark" = "light") {
  return renderComponent(element, {
    wrapper: ({ children }) => <ThemeProvider theme={theme}>{children}</ThemeProvider>,
  });
}
