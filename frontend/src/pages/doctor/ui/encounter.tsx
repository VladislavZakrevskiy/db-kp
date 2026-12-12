import { Button, Label, Tab, TabList, TabProvider } from "@gravity-ui/uikit";
import { useState } from "react";

import type { Appointment } from "../../../entities/appointment";
import { encounterCommands, useLiveRead } from "../../../features";
import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { bounds, collect, fmt, local, useAction } from "../../../shared/lib";
import { Confirm, History, Notice } from "../../../shared/ui";
import { patientName } from "./day";
import { VisitHeaderSkeleton, VisitSkeleton } from "./loading";
import { Orders } from "./orders";
import { Protocol, useVisitDraft, type VisitDraft } from "./protocol";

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

export function EncounterPanel(props: EncounterProps) {
  const { doctor, encounter, slot, revision, name, onPatient } = props;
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
            <Label theme={encounter.closedAt ? "normal" : "success"}>
              {encounter.closedAt ? "Приём закрыт" : "Приём открыт"}
            </Label>
          </div>
        </div>
      )}
      <Notice error={records.error || appointments.error} />
      {records.loading && <VisitSkeleton stage="protocol" />}
      {records.data && <Visit {...props} records={records.data} reload={records.reload} />}
    </section>
  );
}

const tabs = [
  ["protocol", "Протокол"],
  ["rx", "Назначения"],
  ["refs", "Направления"],
  ["results", "Результаты"],
] as const;

function Visit({
  doctor,
  encounter,
  drafts,
  name,
  revision,
  onSaved,
  onReferral,
  records,
  reload,
  tab,
  onTab,
}: EncounterProps & {
  records: MisApiTypes.components["schemas"]["v1Record"][];
  reload: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const action = useAction();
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
            {tabs.map(([value, label]) => (
              <Tab key={value} value={value}>
                {label}
              </Tab>
            ))}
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
      <Confirm
        open={confirm}
        title="Завершить приём?"
        confirmLabel="Завершить приём"
        busy={action.busy}
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          action.run(async () => {
            await encounterCommands.complete(name, { etag: encounter.etag });
            setConfirm(false);
            onSaved();
          })
        }
      >
        <p>
          Приём будет закрыт. Дальнейшие исправления возможны только как новая версия с причиной.
          Открыть запись повторно нельзя.
        </p>
        <Notice error={action.error} />
      </Confirm>
    </>
  );
}
