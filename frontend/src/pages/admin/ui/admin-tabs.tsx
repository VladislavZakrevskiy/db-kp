import { Link } from "@tanstack/react-router";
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

export function AdminNav({ section }: { section: AdminSection }) {
  return (
    <nav className={styles.nav} aria-label="Разделы администратора">
      {ADMIN_SECTIONS.map((item) => (
        <Link
          key={item.id}
          to="/admin/$section"
          params={{ section: item.id }}
          className={styles.navLink}
          aria-current={item.id === section ? "page" : undefined}
        >
          {item.label}
        </Link>
      ))}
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
