import { useState } from "react";

import { Button, Label, Text, TextInput } from "@gravity-ui/uikit";
import type { Staff } from "../../../entities/staff";

import { useLiveList } from "../../../shared/lib/live";
import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { fmt } from "../../../shared/lib";
import styles from "../admin.module.css";
import { Section, AdminPagination, AdminTable } from "./admin-kit";

type AuditRow = MisApiTypes.components["schemas"]["v1Audit"] & {
  actorName?: string;
  entityLabel?: string;
};

const ENTITY_TYPES: Record<string, string> = {
  Appointment: "Запись",
  Encounter: "Приём",
  Referral: "Направление",
  Staff: "Сотрудник",
  Patient: "Пациент",
  audit_entry: "Событие аудита",
};

const ACTIONS = [
  { value: "appointment.reschedule", label: "Перенос записи" },
  { value: "appointment.cancel", label: "Отмена записи" },
  { value: "TransferEncounter", label: "Передача приёма" },
  { value: "TransferReferral", label: "Передача направления" },
  { value: "StaffDisable", label: "Отключение сотрудника" },
  { value: "analytics.refresh", label: "Публикация витрин" },
];

const OUTCOMES = [
  { value: "SUCCESS", label: "Успешно" },
  { value: "OK", label: "Успешно" },
  { value: "DENIED", label: "Отказано" },
];

export function Audit({
  revision,
  staff,
  error,
  directoryLoading,
}: {
  revision: number;
  staff: Staff[];
  error?: string;
  directoryLoading: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [filter, setFilter] = useState("");
  const [refresh, reload] = useState(0);
  const audit = useLiveList({
    load: api.audit,
    query: filter ? { entityId: filter } : {},
    revision: revision + refresh,
  });
  const rows: AuditRow[] = audit.items;
  const names = new Map(staff.map((s) => [s.name, s.fullName]));
  const resetFilter = () => {
    setDraft("");
    setFilter("");
    reload((n) => n + 1);
  };

  return (
    <Section title="Технический аудит" count={audit.total}>
      <form
        className={styles.toolbar}
        onSubmit={(event) => {
          event.preventDefault();
          setFilter(draft.trim());
          reload((n) => n + 1);
        }}
      >
        <TextInput
          className={styles.search}
          size="l"
          hasClear
          placeholder="Идентификатор объекта"
          controlProps={{ "aria-label": "Идентификатор объекта" }}
          value={draft}
          onUpdate={setDraft}
        />
        <Button size="l" type="submit" view="action">
          Показать события
        </Button>
        {(filter || draft) && (
          <Button size="l" view="flat" onClick={resetFilter}>
            Сбросить
          </Button>
        )}
      </form>
      <AdminTable
        data={rows}
        columns={[
          {
            id: "eventAt",
            name: "Время (МСК)",
            template: (r) => fmt(r.eventAt),
          },
          {
            id: "actor",
            name: "Автор",
            template: (r) => {
              const name = r.actorName ?? names.get(r.actor);
              if (name) return name;
              return r.actor ? "Сотрудник без подписи" : "Не установлен";
            },
          },
          {
            id: "action",
            name: "Действие",
            template: (r) => {
              const action = ACTIONS.find((a) => a.value === r.action);
              return (
                <>
                  {action?.label ?? (r.action ? null : "Действие без подписи")}
                  {r.action ? (
                    <>
                      {action && <br />}
                      <Text variant="code-1" color="secondary">
                        {r.action}
                      </Text>
                    </>
                  ) : null}
                </>
              );
            },
          },
          {
            id: "object",
            name: "Объект",
            template: (r) => (
              <>
                {r.entityLabel ??
                  ENTITY_TYPES[r.entityType ?? ""] ??
                  r.entityType ??
                  "Объект без подписи"}
                {r.entityId && (
                  <>
                    <br />
                    <Text variant="code-1" color="secondary">
                      {r.entityId}
                    </Text>
                  </>
                )}
              </>
            ),
          },
          {
            id: "outcome",
            name: "Исход",
            template: (r) => (
              <>
                <Label
                  size="s"
                  theme={
                    r.outcome === "DENIED"
                      ? "danger"
                      : r.outcome === "SUCCESS" || r.outcome === "OK"
                        ? "success"
                        : "normal"
                  }
                >
                  {OUTCOMES.find((o) => o.value === r.outcome)?.label ?? "Неизвестно"}
                </Label>{" "}
                <Text variant="code-1" color="secondary">
                  {r.outcome ?? "—"}
                </Text>
              </>
            ),
          },
          {
            id: "transfer",
            name: "Передача / причина",
            template: (r) => {
              const moves = [r.oldDoctor, r.newDoctor].some(Boolean)
                ? [
                    names.get(r.oldDoctor) ?? "Не указан",
                    names.get(r.newDoctor) ?? "Не указан",
                  ].join(" → ")
                : "";
              return [moves, r.reason].filter(Boolean).join(" · ") || "—";
            },
          },
        ]}
        getRowId={(r) => r.name ?? [r.eventAt, r.action, r.entityId].filter(Boolean).join("|")}
        loading={audit.loading || directoryLoading}
        error={audit.error || error}
        emptyMessage="Событий нет"
        emptyAction={{
          label: "Показать все события",
          onClick: resetFilter,
        }}
      />
      <AdminPagination p={audit} />
    </Section>
  );
}
