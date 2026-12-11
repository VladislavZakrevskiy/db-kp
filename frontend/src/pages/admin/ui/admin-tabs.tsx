import { Menu, MenuItem } from "@gravity-ui/uikit";
import { useNavigate } from "@tanstack/react-router";

import type { Staff as StaffDto } from "../../../entities/staff";
import styles from "../admin.module.css";
import { Analytics, Snapshot } from "./analytics";
import { Audit } from "./audit";
import { Staff } from "./staff";
import { Transfers } from "./transfers";

export const ADMIN_SECTIONS = [
  { id: "staff", label: "Сотрудники" },
  { id: "transfers", label: "Передача" },
  { id: "audit", label: "Аудит" },
  { id: "snapshots", label: "Витрины" },
  { id: "analytics", label: "Аналитика" },
] as const;

export type AdminSection = (typeof ADMIN_SECTIONS)[number]["id"];

export function isAdminSection(value: string): value is AdminSection {
  return ADMIN_SECTIONS.some((section) => section.id === value);
}

/**
 * Вертикальное меню разделов на публичном Gravity `Menu`: в 7.51.1 нет MenuBar,
 * поэтому обёртка над `Menu`/`MenuItem` — единственный поддерживаемый путь.
 * Ссылка остаётся настоящей (`href`), а SPA-переход перехватывает только
 * обычный клик или активацию с клавиатуры — Ctrl/Cmd-клик открывает новую вкладку.
 */
export function AdminMenuBar({ section }: { section: AdminSection }) {
  const navigate = useNavigate();
  return (
    <nav className={styles.menu} aria-label="Разделы администратора">
      <Menu size="l">
        {ADMIN_SECTIONS.map((item) => (
          <MenuItem
            key={item.id}
            href={`/admin/${item.id}`}
            active={item.id === section}
            extraProps={{
              "aria-current": item.id === section ? "page" : undefined,
            }}
            onClick={(event) => {
              if (
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                (event.type === "click" && event.button !== 0)
              ) {
                return;
              }
              event.preventDefault();
              void navigate({
                to: "/admin/$section",
                params: { section: item.id },
              });
            }}
          >
            {item.label}
          </MenuItem>
        ))}
      </Menu>
    </nav>
  );
}

export type AdminSectionViewProps = {
  section: AdminSection;
  revision: number;
  onSaved: () => void;
  selectedStaff?: StaffDto;
  onSelectStaff: (staff: StaffDto | null) => void;
};

export function AdminSectionView({
  section,
  revision,
  onSaved,
  selectedStaff,
  onSelectStaff,
}: AdminSectionViewProps) {
  switch (section) {
    case "staff":
      return (
        <Staff
          revision={revision}
          onSaved={onSaved}
          selectedStaff={selectedStaff}
          onSelectStaff={onSelectStaff}
        />
      );
    case "transfers":
      return <Transfers revision={revision} onSaved={onSaved} />;
    case "audit":
      return <Audit revision={revision} />;
    case "snapshots":
      return <Snapshot revision={revision} onSaved={onSaved} />;
    case "analytics":
      return <Analytics revision={revision} />;
  }
}
