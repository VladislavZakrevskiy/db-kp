import { useState } from "react";

import { Button, Text, TextInput } from "@gravity-ui/uikit";

import { useLiveList } from "../../../features";
import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { fmt } from "../../../shared/lib";
import styles from "../admin.module.css";
import { AdminCard, AdminPagination, AdminTable } from "./admin-kit";

type AuditRow = MisApiTypes.components["schemas"]["v1Audit"] & {
  actorName?: string;
  entityLabel?: string;
};

type AuditQuery = NonNullable<
  MisApiTypes.operations["MIS_ListAuditEntries"]["parameters"]["query"]
>;

type AuditFilter = AuditQuery;

const loadAudit = (query: AuditFilter, signal?: AbortSignal) =>
  api.audit(query, signal);

const ENTITY_TYPES: Record<string, string> = {
  Appointment: "Запись",
  Encounter: "Приём",
  Referral: "Направление",
  Staff: "Сотрудник",
  Patient: "Пациент",
  audit_entry: "Событие аудита",
};

const BLANK = { entityId: "" };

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
  { value: "DENIED", label: "Отказано" },
];

export function Audit({ revision }: { revision: number }) {
  const staff = useLiveList({ load: api.staff, query: {}, revision });
  const [draft, setDraft] = useState(BLANK);
  const [filter, setFilter] = useState<AuditFilter>({});
  const audit = useLiveList({ load: loadAudit, query: filter, revision });
  const rows = audit.items as AuditRow[];

  const staffName = (name?: string) =>
    staff.items.find((s) => s.name === name)?.fullName;

  const resetFilter = () => {
    setDraft(BLANK);
    setFilter({});
    audit.reload();
  };

  return (
    <AdminCard kicker="Контроль" title="Технический аудит">
      <form
        className={styles.filters}
        onSubmit={(event) => {
          event.preventDefault();
          setFilter({ ...draft });
          audit.reload();
        }}
      >
        <TextInput
          label="Идентификатор объекта"
          value={draft.entityId}
          onUpdate={(entityId) => setDraft({ entityId })}
        />
        <div>
          <Button type="submit" view="action">
            Показать события
          </Button>
        </div>
      </form>
      <Text as="p" variant="body-1" color="secondary" className={styles.filterNote}>
        Фильтры по сотруднику, действию и периоду появятся после BE-C. Сейчас
        доступен только идентификатор объекта; подписи людей берутся из
        справочника сотрудников.
      </Text>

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
              const name = r.actorName ?? staffName(r.actor);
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
                  {action?.label ?? "Действие без подписи"}
                  {r.action ? (
                    <>
                      <br />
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
            template: (r) =>
              r.entityLabel ??
              ENTITY_TYPES[r.entityType ?? ""] ??
              (r.entityType ? `Тип: ${r.entityType}` : "Объект без подписи"),
          },
          {
            id: "outcome",
            name: "Исход",
            template: (r) => (
              <>
                {OUTCOMES.find((o) => o.value === r.outcome)?.label ?? "—"}{" "}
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
                    staffName(r.oldDoctor) ?? "Не указан",
                    staffName(r.newDoctor) ?? "Не указан",
                  ].join(" → ")
                : "";
              return [moves, r.reason].filter(Boolean).join(" · ") || "—";
            },
          },
        ]}
        getRowId={(r) => [r.eventAt, r.action, r.entityId].filter(Boolean).join("|")}
        loading={audit.loading}
        error={audit.error}
        emptyMessage="Событий нет"
        emptyAction={{
          label: "Показать все события",
          onClick: resetFilter,
        }}
      />
      <AdminPagination p={audit} />
    </AdminCard>
  );
}
