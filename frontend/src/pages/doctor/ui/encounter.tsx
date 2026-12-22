import { Button, Checkbox, Label, Tab, TabList, TabProvider } from "@gravity-ui/uikit";
import { useState } from "react";

import type { Appointment } from "../../../entities/appointment";
import { encounterCommands } from "../../../features";
import { useLiveRead } from "../../../shared/lib/live";
import { api, ApiError } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { bounds, collect, fmt, local, useAction } from "../../../shared/lib";
import { Confirm, History, Notice } from "../../../shared/ui";
import { courseApi } from "../course-api";
import { CourseCard } from "./course-card";
import { Courses } from "./courses";
import { patientName } from "./day";
import { VisitHeaderSkeleton, VisitSkeleton } from "./loading";
import { Orders } from "./orders";
import { Protocol, ProtocolPreview, useVisitDraft, type VisitDraft } from "./protocol";

type EncounterProps = {
  doctor: string;
  name: string;
  encounter: MisApiTypes.components["schemas"]["v1Encounter"];
  slot?: Appointment;
  revision: number;
  drafts: Map<string, VisitDraft>;
  tab: string;
  onTab: (tab: string) => void;
  onSaved: () => void;
  onReferral: (name: string) => void;
  onPatient: (patient: string) => void;
};

type Preview = { publishRecordEtag: string; publishOrders: string[]; publishCourses: string[] };

export function EncounterPanel(props: EncounterProps) {
  const { doctor, slot, revision, name, onPatient } = props;
  const [conflict, setConflict] = useState<Preview>();
  const refreshed = useLiveRead(
    conflict ? name : null,
    (signal) => api.encounter(name, signal),
    revision,
  );
  const encounter = refreshed.data ?? props.encounter;
  const date = local(encounter.openedAt).slice(0, 10);
  const appointments = useLiveRead(
    !slot && date && encounter.appointment ? encounter.appointment : null,
    (signal) =>
      collect(
        (pageToken, s) =>
          api.appointments({ doctor, ...bounds(date), pageToken, pageSize: 100 }, s),
        signal,
      ),
    revision,
  );
  const appointment = slot ?? appointments.data?.find((a) => a.name === encounter.appointment);
  const patient = encounter.patient ?? appointment?.patient;
  const records = useLiveRead(
    name,
    (signal) =>
      collect(
        (pageToken, s) => api.records({ encounter: name, pageToken, pageSize: 100 }, s),
        signal,
      ),
    revision,
  );
  const time = appointment?.startsAt
    ? `${fmt(appointment.startsAt)}–${fmt(appointment.endsAt).slice(11)}`
    : fmt(encounter.openedAt);

  return (
    <section aria-label="Ведение приёма">
      {appointments.loading ? (
        <VisitHeaderSkeleton />
      ) : (
        <div className="dr-header">
          <div className="dr-row">
            <h2>{appointment ? patientName(appointment) : "Приём"}</h2>
            {patient && <Button onClick={() => onPatient(patient)}>Открыть полную карту</Button>}
          </div>
          <div className="dr-actions">
            <span>{time} МСК</span>
            {appointment?.service && (
              <span>
                {appointment.service.displayName || appointment.service.code}
                {appointment.service.durationMinutes
                  ? ` · ${appointment.service.durationMinutes} мин`
                  : ""}
                {appointment.service.ordinal ? ` · шаг ${appointment.service.ordinal}` : ""}
                {appointment.service.needsAttention && " · нужна сверка"}
              </span>
            )}
            <Label theme={encounter.closedAt ? "normal" : "success"}>
              {encounter.closedAt ? "Приём закрыт" : "Приём открыт"}
            </Label>
          </div>
        </div>
      )}
      <Notice error={refreshed.error || records.error || appointments.error} />
      {(records.loading || refreshed.loading) && <VisitSkeleton stage="protocol" />}
      {records.data && !refreshed.loading && !refreshed.error && (
        <Visit
          {...props}
          encounter={encounter}
          slot={appointment}
          records={records.data}
          reload={records.reload}
          previous={conflict}
          onConflict={(preview) => {
            setConflict(preview);
            records.reload();
            refreshed.reload();
          }}
          onSaved={() => {
            setConflict(undefined);
            props.onSaved();
          }}
        />
      )}
    </section>
  );
}

const tabs = [
  ["protocol", "Протокол"],
  ["rx", "Назначения"],
  ["refs", "Направления"],
  ["results", "Результаты"],
  ["courses", "Услуга и курсы"],
] as const;

function Visit({
  doctor,
  slot,
  encounter,
  drafts,
  name,
  revision,
  onSaved,
  onReferral,
  previous,
  onConflict,
  records,
  reload,
  tab,
  onTab,
}: EncounterProps & {
  records: MisApiTypes.components["schemas"]["v1Record"][];
  previous?: Preview;
  onConflict: (preview: Preview) => void;
  reload: () => void;
}) {
  const [confirm, setConfirm] = useState(Boolean(previous));
  const form = useVisitDraft(name, drafts, records);
  const owner = doctor === encounter.responsibleDoctor;
  const closed = Boolean(encounter.closedAt);
  const reason = !form.saved.diagnosis.trim()
    ? "Сначала сохраните протокол с диагнозом"
    : form.dirty || form.version !== form.draft.base
      ? "Сохраните изменения протокола"
      : form.draft.prescription || form.draft.study
        ? "Оформите или очистите черновики назначений и направлений"
        : "";

  return (
    <>
      {!owner && <p>Приём передан другому врачу. Доступен только просмотр.</p>}
      <div className="dr-tabs">
        <TabProvider value={tab} onUpdate={onTab}>
          <TabList size="l" contentOverflow="wrap" aria-label="Разделы приёма">
            {tabs.map(([value, label]) =>
              value === "courses" && !owner ? null : (
                <Tab key={value} value={value}>
                  {label}
                </Tab>
              ),
            )}
          </TabList>
        </TabProvider>
      </div>
      <div hidden={tab !== "protocol"} role="tabpanel" aria-label="Протокол">
        {owner ? (
          <Protocol name={name} closed={closed} records={records} reload={reload} {...form} />
        ) : (
          <History title="История протокола" items={records} />
        )}
      </div>
      {tab === "courses" && owner && (
        <Courses encounter={name} appointment={slot} closed={closed} />
      )}
      <Orders
        name={name}
        tab={tab}
        revision={revision}
        editable={owner && !closed}
        draft={form.draft}
        update={form.update}
        onReferral={onReferral}
        onSaved={onSaved}
      />
      {owner && !closed && (
        <div className="dr-row dr-finish">
          <span>{reason || "Протокол сохранён"}</span>
          <Button
            size="l"
            view="outlined-action"
            disabled={Boolean(reason)}
            onClick={() => setConfirm(true)}
          >
            Завершить приём
          </Button>
        </div>
      )}
      {confirm && owner && !closed && !reason && (
        <FinishVisit
          key={form.version}
          name={name}
          etag={encounter.etag}
          version={form.version}
          saved={form.saved}
          previous={previous}
          onConflict={onConflict}
          onClose={(refresh) => {
            setConfirm(false);
            if (refresh || previous) onSaved();
          }}
        />
      )}
    </>
  );
}

function FinishVisit({
  name,
  etag,
  version,
  saved,
  previous,
  onConflict,
  onClose,
}: {
  name: string;
  etag?: string;
  version: number;
  saved: VisitDraft["protocol"];
  previous?: Preview;
  onConflict: (preview: Preview) => void;
  onClose: (refresh: boolean) => void;
}) {
  const action = useAction();
  const [publish, setPublish] = useState(false);
  const orders = useLiveRead(
    name,
    async (signal) => {
      const [prescriptions, referrals, courses] = await Promise.all([
        collect(
          (pageToken, s) => api.prescriptions({ encounter: name, pageToken, pageSize: 100 }, s),
          signal,
        ),
        collect(
          (pageToken, s) => api.referrals({ encounter: name, pageToken, pageSize: 100 }, s),
          signal,
        ),
        courseApi.list(name, signal),
      ]);
      const drafts = courses.filter((course) => course.status === "DRAFT");
      const publishCourses = drafts.map((course) => {
        if (!course.name || !course.etag) throw new Error("Не удалось проверить версию курса.");
        return `${course.name}@${course.etag}`;
      });
      const publishOrders = new Set<string>();
      const oldKeys = previous && new Set(previous.publishOrders);
      function order(item: { name?: string; etag?: string; cancelledAt?: string }, label?: string) {
        if (!item.name || !item.etag) {
          throw new Error("Не удалось проверить версию назначения или направления.");
        }
        const key = `${item.name}@${item.etag}`;
        publishOrders.add(key);
        return {
          name: item.name,
          label,
          cancelledAt: item.cancelledAt,
          changed: oldKeys && !oldKeys.has(key),
        };
      }
      return {
        prescriptions: prescriptions.map((item) => order(item, item.text)),
        referrals: referrals.map((item) => order(item, item.study)),
        courses: drafts,
        preview: {
          publishRecordEtag: String(version),
          publishOrders: Array.from(publishOrders),
          publishCourses,
        },
      };
    },
    version,
  );

  return (
    <Confirm
      open
      title="Завершить приём?"
      confirmLabel="Завершить приём"
      busy={action.busy}
      disabled={Boolean(previous && !publish)}
      onClose={() => onClose(false)}
      onConfirm={() =>
        action.run(async () => {
          const preview = publish ? orders.data?.preview : undefined;
          if (previous && !preview) return;
          try {
            await encounterCommands.complete(name, { etag, ...preview });
          } catch (error) {
            if (!(error instanceof ApiError && error.code === 10)) throw error;
            if (preview) onConflict(preview);
            else onClose(true);
            return;
          }
          onClose(true);
        })
      }
    >
      <p>
        Приём будет закрыт. Дальнейшие исправления возможны только как новая версия с причиной.
        Открыть запись повторно нельзя.
      </p>
      {previous && (
        <p role="alert">
          Данные изменились. Проверьте обновлённую сводку и подтвердите выдачу заново.
          {previous.publishRecordEtag !== String(version) &&
            ` Версия протокола: ${previous.publishRecordEtag} → ${version}.`}
        </p>
      )}
      <ProtocolPreview protocol={saved} version={version} />
      {orders.loading && <p role="status">Загружаем назначения, направления и курсы…</p>}
      {orders.error && (
        <>
          <Notice error={orders.error} />
          <Button onClick={orders.reload}>Повторить загрузку для выдачи</Button>
        </>
      )}
      {orders.data && (
        <>
          <div className="dr-preview">
            <strong>Назначения</strong>
            {!orders.data.prescriptions.length && <p>Нет назначений</p>}
            {orders.data.prescriptions.map((item) => (
              <p key={item.name}>
                {item.label}
                {item.cancelledAt && " · Отменено"}
                {item.changed && " · Новое или изменено"}
              </p>
            ))}
            <strong>Направления</strong>
            {!orders.data.referrals.length && <p>Нет направлений</p>}
            {orders.data.referrals.map((item) => (
              <p key={item.name}>
                {item.label}
                {item.cancelledAt && " · Отменено"}
                {item.changed && " · Новое или изменено"}
              </p>
            ))}
          </div>
          {orders.data.courses.map((course) => (
            <div key={course.name}>
              {previous && !previous.publishCourses.includes(`${course.name}@${course.etag}`) && (
                <p>Новый или изменённый курс</p>
              )}
              <CourseCard course={course} preview />
            </div>
          ))}
          <Checkbox
            checked={publish}
            disabled={action.busy}
            onUpdate={setPublish}
            content={`Выдать пациенту сводку по протоколу версии ${version}${orders.data.courses.length ? " и указанные курсы" : ""}`}
          />
        </>
      )}
      {!publish && !previous && <p>Без подтверждения приём закроется без выдачи сводки.</p>}
      <Notice error={action.error} />
    </Confirm>
  );
}
