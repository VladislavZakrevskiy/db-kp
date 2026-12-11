import { createContext, useContext, useState, type ReactNode, type SVGProps } from "react";

import { Display, Moon, Sun } from "@gravity-ui/icons";
import { DropdownMenu, Icon, ThemeProvider } from "@gravity-ui/uikit";

const choices = [
  { id: "system", title: "Как в системе", icon: Display },
  { id: "light", title: "Светлая", icon: Sun },
  { id: "dark", title: "Тёмная", icon: Moon },
] as const;

type Mode = (typeof choices)[number]["id"];
const AppearanceContext = createContext<{ mode: Mode; change: (mode: Mode) => void } | null>(null);

export function Appearance({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>(() => {
    const scheme = document.documentElement.style.colorScheme;
    return scheme === "light" || scheme === "dark" ? scheme : "system";
  });

  function change(mode: Mode) {
    setMode(mode);
    document.documentElement.style.colorScheme = mode === "system" ? "" : mode;
    try {
      localStorage.setItem("ritm.theme", mode);
    } catch {
      // В приватном окне выбор действует до перезагрузки.
    }
  }

  return (
    <AppearanceContext.Provider value={{ mode, change }}>
      <ThemeProvider theme={mode} lang="ru">{children}</ThemeProvider>
    </AppearanceContext.Provider>
  );
}

export function ThemeSwitcher() {
  const appearance = useContext(AppearanceContext);
  if (!appearance) return null;
  const { mode, change } = appearance;
  const current = choices.find((item) => item.id === mode) ?? choices[0];
  const label = `Тема: ${current.title}`;

  return (
    <DropdownMenu
      size="l"
      icon={<Icon data={current.icon} size={18} />}
      defaultSwitcherProps={{ view: "flat", "aria-label": label, title: label }}
      items={choices.map(({ id, title, icon }) => ({
        text: title,
        iconStart: <Icon data={icon} size={16} />,
        selected: mode === id,
        action: () => change(id),
      }))}
    />
  );
}

export function RitmMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} aria-hidden="true" viewBox="0 0 32 32" fill="var(--brand)">
      <path d="M3 26V9a4 4 0 0 1 4-4h3v17a4 4 0 0 1-4 4zm10 0V9a4 4 0 0 1 4-4h3v17a4 4 0 0 1-4 4zm10 0V9a4 4 0 0 1 4-4h3v17a4 4 0 0 1-4 4z" />
    </svg>
  );
}

export function RitmBrand() {
  return <span className="ritm-brand"><RitmMark width="1.2em" height="1.2em" />Ритм</span>;
}
