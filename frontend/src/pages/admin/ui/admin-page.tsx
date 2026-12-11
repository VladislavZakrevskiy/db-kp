import { Card, Text } from "@gravity-ui/uikit";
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
  ADMIN_SECTIONS,
  AdminMenuBar,
  AdminSectionView,
  isAdminSection,
  type AdminSection,
} from "./admin-tabs";
import { AnalyticsTab } from "./analytics-tab";
import { ManagementTab } from "./management-tab";

const ADMIN_DEPS: AdminPageDeps = {
  staff: staffApi,
  staffCommands,
  transferCommands,
  analyticsCommands,
};

const createAdminModel = (domain: Domain) =>
  createAdminPageModel(domain, ADMIN_DEPS);

function SummaryCard({
  title,
  value,
  note,
}: {
  title: string;
  value: string | number;
  note: string;
}) {
  return (
    <Card view="outlined" className={styles.summaryCard}>
      <Text variant="caption-2" color="secondary">
        {title}
      </Text>
      <Text variant="header-1">{value}</Text>
      <Text variant="body-1" color="secondary">
        {note}
      </Text>
    </Card>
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
  const activeWorkers = workers.filter((s) => s.active);
  const doctors = activeWorkers.filter((s) => s.role === "doctor");
  const publishedAt = snapshot.data?.refreshedAt;
  const legacy = location.pathname === "/admin";
  const rawSection = "section" in params ? params.section : undefined;
  const section: AdminSection =
    typeof rawSection === "string" && isAdminSection(rawSection)
      ? rawSection
      : "staff";
  const legacyTab =
    "tab" in search && search.tab === "analytics" ? "analytics" : "management";
  const activeSection: AdminSection =
    legacy && legacyTab === "analytics" ? "analytics" : section;
  const sectionLabel =
    ADMIN_SECTIONS.find((item) => item.id === activeSection)?.label ??
    "Администрирование";

  return (
    <div className={styles.admin}>
      <div className={styles.adminLayout}>
        <aside className={styles.sidebar}>
          <AdminMenuBar section={activeSection} />
        </aside>

        <div className={styles.content}>
          <header className={styles.pageHead}>
            <Text variant="caption-2" color="secondary">
              Администрирование · {sectionLabel}
            </Text>
            <Text as="h1" variant="header-2">
              Администрирование
            </Text>
            <Text as="p" variant="body-2" color="secondary">
              Доступ, ответственность и публикация витрин. Технический аудит
              показывает события, а не медицинский текст.
            </Text>
          </header>

          <div className={styles.summary}>
            <SummaryCard
              title="Сотрудники"
              value={workers.length || "—"}
              note={`${activeWorkers.length} активных`}
            />
            <SummaryCard
              title="Врачи"
              value={doctors.length || "—"}
              note="с ролью «врач»"
            />
            <SummaryCard
              title="Снимок витрин"
              value={publishedAt ? fmt(publishedAt).slice(11) : "—"}
              note={
                publishedAt
                  ? `последняя публикация ${fmt(publishedAt).slice(0, 10)}`
                  : "публикации ещё не было"
              }
            />
          </div>

          <Text as="p" variant="body-1" color="secondary" className={styles.readingNote}>
            Изменения доступны на десктопе; на телефоне раздел только для чтения.
          </Text>

          <div className={styles.stack}>
            {legacy ? (
              legacyTab === "analytics" ? (
                <AnalyticsTab revision={revision} />
              ) : (
                <ManagementTab
                  revision={revision}
                  onSaved={touch}
                  selectedStaff={selectedStaff ?? undefined}
                  onSelectStaff={selectStaff}
                />
              )
            ) : (
              <AdminSectionView
                section={section}
                revision={revision}
                onSaved={touch}
                selectedStaff={selectedStaff ?? undefined}
                onSelectStaff={selectStaff}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
