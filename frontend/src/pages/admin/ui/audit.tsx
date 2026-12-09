import { useState } from "react";

import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { useLiveList } from "../../../features";
import { fmt } from "../../../shared/lib";
import {
  Btn,
  Field,
  Form,
  Notice,
  Pages,
  Panel,
  Table,
} from "../../../shared/ui";
import styles from "../admin.module.css";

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

  const staffName = (name?: string) =>
    staff.items.find((s) => s.name === name)?.fullName;

  return (
    <Panel kicker="Контроль" title="Технический аудит">
      <Form
        onSubmit={() => {
          setFilter({ ...draft });
          audit.reload();
        }}
      >
        <div className={styles.filters}>
          <Field
            label="Идентификатор объекта"
            value={draft.entityId}
            onChange={(entityId) => setDraft({ entityId })}
          />
        </div>
        <p className={styles.filterNote}>
          Фильтры по сотруднику, действию и периоду появятся после BE-C. Сейчас
          доступен только идентификатор объекта; подписи людей берутся из
          справочника сотрудников.
        </p>
        <Btn submit>Показать события</Btn>
      </Form>

      <Notice
        error={audit.error}
        loading={audit.loading && audit.items.length > 0}
      />

      <Table
        cols={[
          "Время (МСК)",
          "Автор",
          "Действие",
          "Объект",
          "Исход",
          "Передача / причина",
        ]}
        rows={audit.items.map((item) => {
          const r = item as AuditRow;
          const action = ACTIONS.find((a) => a.value === r.action);
          const outcome = OUTCOMES.find((o) => o.value === r.outcome);

          return [
            fmt(r.eventAt),
            r.actorName ??
              staffName(r.actor) ??
              (r.actor
                ? `Сотрудник · технический идентификатор ${r.actor}`
                : "Не установлен"),
            <>
              {action?.label ?? r.action ?? "—"}
              {action ? (
                <>
                  <br />
                  <code>{r.action}</code>
                </>
              ) : null}
            </>,
            <>
              {r.entityLabel ?? ENTITY_TYPES[r.entityType ?? ""] ?? r.entityType}
              <br />
              {r.entityLabel ? (
                <code>{r.entityId}</code>
              ) : (
                <>
                  технический идентификатор{" "}
                  <code>{r.entityId ?? "—"}</code>
                </>
              )}
            </>,
            <>
              {outcome?.label ?? "—"} <code>{r.outcome ?? "—"}</code>
            </>,
            [r.oldDoctor, r.newDoctor, r.reason].filter(Boolean).join(" → ") ||
              "—",
          ];
        })}
        rowKey={(cells) => String(cells[0] ?? "")}
        loading={audit.loading}
        error={audit.error}
        empty="Событий нет"
        emptyAction={{
          label: "Показать все события",
          onClick: () => {
            setDraft(BLANK);
            setFilter({});
            audit.reload();
          },
        }}
      />
      <Pages p={audit} />
    </Panel>
  );
}
