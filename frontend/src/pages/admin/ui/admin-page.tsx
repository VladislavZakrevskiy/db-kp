import { useLocation, useParams, useSearch } from "@tanstack/react-router";
import type { Domain } from "effector";
import { useUnit } from "effector-react";

import { staffApi } from "../../../entities/staff";
import {
  analyticsCommands,
  staffCommands,
  transferCommands,
  useLiveList,
  useLiveRead,
} from "../../../features";
import { api } from "../../../shared/api";
import { useFactoryInstance } from "../../../shared/effector/factories";
import { fmt } from "../../../shared/lib";
import { createAdminPageModel, type AdminPageDeps } from "../model";
import styles from "../admin.module.css";
import {
  AdminNav,
  AdminSectionView,
  isAdminSection,
  type AdminSection,
} from "./admin-tabs";

const ADMIN_DEPS: AdminPageDeps = {
  staff: staffApi,
  staffCommands,
  transferCommands,
  analyticsCommands,
};

const createAdminModel = (domain: Domain) =>
  createAdminPageModel(domain, ADMIN_DEPS);

function Stat({
  cap,
  value,
  note,
}: {
  cap: string;
  value: string | number;
  note: string;
}) {
  return (
    <div className={styles.stat}>
      <span className={styles.cap}>{cap}</span>
      <b>{value}</b>
      <span>{note}</span>
    </div>
  );
}

export function AdminPage() {
  const model = useFactoryInstance(createAdminModel);
  const [selectedStaff, selectStaff, revision, touch] = useUnit([
    model.$selectedStaff,
    model.selectStaff,
    model.$revision,
    model.touch,
  ]);
  const staff = useLiveList({ load: api.staff, query: {}, revision });
  const snapshot = useLiveRead("admin-snapshot", api.analyticsStatus, revision);
  const location = useLocation();
  const params = useParams({ strict: false });
  const search = useSearch({ strict: false });
  const workers = staff.items;
  const active = workers.filter((s) => s.active);
  const doctors = active.filter((s) => s.role === "doctor");
  const publishedAt = snapshot.data?.refreshedAt;
  const legacy = location.pathname === "/admin";
  const rawSection = "section" in params ? params.section : undefined;
  const section: AdminSection =
    typeof rawSection === "string" && isAdminSection(rawSection)
      ? rawSection
      : "staff";
  const legacyTab =
    "tab" in search && search.tab === "analytics" ? "analytics" : "management";

  return (
    <div className={styles.admin}>
      <div className={styles.adminTop}>
        <div>
          <h1>Администрирование</h1>
          <p>
            Доступ, ответственность и публикация витрин. Технический аудит
            показывает события, а не медицинский текст.
          </p>
        </div>
        <Stat
          cap="Сотрудники"
          value={workers.length || "—"}
          note={`${active.length} активных`}
        />
        <Stat cap="Врачи" value={doctors.length || "—"} note="с ролью «врач»" />
        <Stat
          cap="Снимок витрин"
          value={publishedAt ? fmt(publishedAt).slice(11) : "—"}
          note={
            publishedAt
              ? `последняя публикация ${fmt(publishedAt).slice(0, 10)}`
              : "публикации ещё не было"
          }
        />
      </div>
      <AdminNav section={legacy && legacyTab === "analytics" ? "analytics" : section} />
      <p className={styles.readingNote}>
        Изменения доступны на десктопе; на телефоне раздел только для чтения.
      </p>

      <AdminSectionView
        section={legacy && legacyTab === "analytics" ? "analytics" : section}
        revision={revision}
        onSaved={touch}
        selectedStaff={selectedStaff ?? undefined}
        onSelectStaff={selectStaff}
      />
    </div>
  );
}
