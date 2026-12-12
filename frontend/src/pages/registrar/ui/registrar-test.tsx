import { ThemeProvider } from "@gravity-ui/uikit";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, vi } from "vitest";

// Node не загружает CSS внешнего ESM. Берём реальные компоненты из CJS, как в catalog.spec.
vi.mock("@gravity-ui/uikit", async () => {
  // Vitest поднимает фабрику до статических импортов.
  const { createRequire } = await import("node:module");
  const load = createRequire(import.meta.url);
  const previous = load.extensions[".css"];
  load.extensions[".css"] = () => {};
  try {
    return load("@gravity-ui/uikit");
  } finally {
    if (previous) load.extensions[".css"] = previous;
    else delete load.extensions[".css"];
  }
});

afterEach(() => vi.unstubAllGlobals());

export function renderRegistrar(content: ReactElement, theme: "light" | "dark" = "light") {
  vi.stubGlobal("matchMedia", (media: string) =>
    Object.assign(new EventTarget(), { media, matches: false, addListener: vi.fn(), removeListener: vi.fn() }),
  );
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  return render(<ThemeProvider theme={theme}>{content}</ThemeProvider>);
}
