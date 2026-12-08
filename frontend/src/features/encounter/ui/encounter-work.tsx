import { useRef, useState } from "react";
import { isEtagged, isNamed } from "../../../entities";
import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { bounds, fmt, local, useAction, useDraft } from "../../../shared/lib";
import {
  Btn,
  Confirm,
  Field,
  Form,
  Notice,
  Table,
} from "../../../shared/ui";
// eslint-disable-next-line boundaries/dependencies -- helper of the features layer
import { useLiveList, useLiveRead } from "../../lib/live";
import { encounterCommands } from "../model";
import { EncounterDrawer, type EncounterTab } from "./encounter-drawer";
import { latestRecord, Protocol, type ProtocolHandle } from "./protocol";

type Encounter = MisApiTypes.components["schemas"]["v1Encounter"];
type Record = MisApiTypes.components["schemas"]["v1Record"];

export type EncounterWorkProps = {
  name: string;
  doctor: string;
  revision: number;
  onSaved: () => void;
  onReferral: (name: string) => void;
  onPatient: (patient: string) => void;
  onClose?: () => void;
};

export function EncounterWork({
  name,
  doctor,
  revision,
  onSaved,
  onReferral,
  onPatient,
  onClose,
}: EncounterWorkProps) {
  const enc = useLiveRead(name, (s) => api.encounter(name, s), revision);
  const records = useLiveList({
    load: api.records,
    query: { encounter: name },
    revision,
  });
  const rx = useLiveList({
    load: api.prescriptions,
    query: { encounter: name },
    revision,
  });
  const refs = useLiveList({
    load: api.referrals,
    query: { encounter: name },
    revision,
  });
  const openedDate = enc.data?.openedAt
    ? local(enc.data.openedAt).slice(0, 10)
    : "";
  const day = useLiveList({
    load: api.appointments,
    query: openedDate ? { doctor, ...bounds(openedDate) } : null,
    revision,
  });
  const [d, patch] = useDraft({ text: "", study: "", reason: "" });
  const a = useAction();
  const protocol = useRef<ProtocolHandle>(null);
  const [cancel, setCancel] = useState<{
    name: string;
    etag: string;
    kind: "rx" | "ref";
    label: string;
  }>();
  const [confirmComplete, setConfirmComplete] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    enc: Encounter;
    records: Record[];
  }>();

  if (
    enc.data &&
    records.items &&
    !records.loading &&
    (snapshot?.enc !== enc.data || snapshot.records !== records.items)
  )
    setSnapshot({ enc: enc.data, records: records.items });

  const current = enc.data ?? snapshot?.enc;
  const patient = current?.patient;
  const owner = current?.responsibleDoctor === doctor;
  const open = owner && !current?.closedAt;
  const saved = latestRecord(records.items ?? snapshot?.records ?? []);
  const diagnosisSaved = Boolean(saved?.diagnosis?.trim());
  const slot = day.items.find((a) => a.name === current?.appointment);
  const timeOf = (iso?: string) => (iso ? fmt(iso).slice(11, 16) : "");
  const title = slot?.startsAt
    ? `Приём ${timeOf(slot.startsAt)}–${timeOf(slot.endsAt)}`
    : `Приём ${timeOf(current?.openedAt)}`.trim();

  function reload() {
    enc.reload();
    records.reload();
    rx.reload();
    refs.reload();
    onSaved();
  }

  const tabs: EncounterTab[] = [
    {
      value: "protocol",
      label: "Протокол",
      content:
        current && owner && !records.error && snapshot ? (
          <Protocol
            ref={protocol}
            encounter={current}
            records={records.items ?? snapshot.records}
            reload={reload}
          />
        ) : null,
    },
    {
      value: "prescriptions",
      label: "Назначения",
      content: (
        <>
          {open && (
            <Form
              onSubmit={() =>
                a.run(async () => {
                  await encounterCommands.createPrescription({
                    resource: { encounter: name, text: d.text },
                  });
                  patch({ text: "" });
                  rx.reload();
                  a.setNote("Назначение сохранено.");
                })
              }
            >
              <Field
                label="Препарат, дозировка, способ и длительность"
                required
                area
                value={d.text}
                onChange={(text) => patch({ text })}
              />
              <Btn submit disabled={a.busy}>
                Оформить назначение
              </Btn>
            </Form>
          )}
          <Table
            cols={["Назначение", "Отмена", "Действие"]}
            rows={(rx.items ?? []).map((r) => [
              r.text,
              r.cancelledAt
                ? `${fmt(r.cancelledAt)} · ${r.cancelReason}`
                : "Действует",
              open && !r.cancelledAt && isEtagged(r) ? (
                <Btn
                  ariaLabel={`Выбрать для отмены назначения: ${r.text ?? ""}`}
                  onClick={() => {
                    if (isNamed(r) && isEtagged(r)) {
                      setCancel({
                        kind: "rx",
                        name: r.name,
                        etag: r.etag,
                        label: r.text ?? "",
                      });
                    }
                  }}
                >
                  Выбрать для отмены
                </Btn>
              ) : null,
            ])}
            loading={rx.loading}
            error={rx.error}
            empty="Назначений нет"
            emptyAction={{ label: "Обновить приём", onClick: reload }}
          />
        </>
      ),
    },
    {
      value: "referrals",
      label: "Направления",
      content: (
        <>
          {open && (
            <Form
              onSubmit={() =>
                a.run(async () => {
                  const r = await encounterCommands.createReferral({
                    resource: { encounter: name, study: d.study },
                  });

                  patch({ study: "" });
                  refs.reload();
                  onSaved();
                  if (isNamed(r)) onReferral(r.name);
                  a.setNote("Направление оформлено.");
                })
              }
            >
              <Field
                label="Наименование исследования"
                required
                value={d.study}
                onChange={(study) => patch({ study })}
              />
              <Btn submit disabled={a.busy}>
                Оформить направление
              </Btn>
            </Form>
          )}
          <Table
            cols={["Исследование", "Отмена", "Действие"]}
            rows={(refs.items ?? []).map((r) => [
              r.study,
              r.cancelledAt ? r.cancelReason : "Действует",
              <div className="bar">
                <Btn
                  ariaLabel={`К результатам исследования ${r.study ?? ""}`}
                  onClick={() => {
                    if (isNamed(r)) onReferral(r.name);
                  }}
                >
                  К результатам
                </Btn>
                {open && !r.cancelledAt && (
                  <Btn
                    ariaLabel={`Выбрать для отмены направления: ${r.study ?? ""}`}
                    onClick={() => {
                      if (isNamed(r) && isEtagged(r)) {
                        setCancel({
                          kind: "ref",
                          name: r.name,
                          etag: r.etag,
                          label: r.study ?? "",
                        });
                      }
                    }}
                  >
                    Выбрать для отмены
                  </Btn>
                )}
              </div>,
            ])}
            loading={refs.loading}
            error={refs.error}
            empty="Направлений нет"
            emptyAction={{ label: "Обновить приём", onClick: reload }}
          />
        </>
      ),
    },
    {
      value: "results",
      label: "Результаты",
      content: (
        <>
          <p>Результаты открываются по исследованию из направления.</p>
          <Table
            cols={["Исследование", "Действие"]}
            rows={(refs.items ?? []).map((r) => [
              r.study,
              <Btn
                ariaLabel={`Результаты по исследованию ${r.study ?? ""}`}
                onClick={() => {
                  if (isNamed(r)) onReferral(r.name);
                }}
              >
                Открыть результаты
              </Btn>,
            ])}
            loading={refs.loading}
            error={refs.error}
            empty="Направлений нет"
          />
        </>
      ),
    },
  ];

  return (
    <>
      <EncounterDrawer
        open
        onClose={() => onClose?.()}
        title={title}
        summary={current?.closedAt ? "Приём закрыт" : "Приём открыт"}
        tabs={tabs}
        footer={
          <>
            {open && !diagnosisSaved && (
              <span className="drawer-hint">
                Сначала сохраните протокол с диагнозом
              </span>
            )}
            <Btn
              disabled={!owner || a.busy}
              onClick={() => protocol.current?.save()}
            >
              Сохранить версию
            </Btn>
            {open && (
              <Btn
                primary
                disabled={!diagnosisSaved || a.busy}
                onClick={() => setConfirmComplete(true)}
              >
                Завершить приём
              </Btn>
            )}
          </>
        }
      >
        <Notice
          error={enc.error || records.error || rx.error || refs.error}
        />
        {current && (
          <div className="bar">
            <Btn onClick={reload}>Перечитать приём</Btn>
            {patient && (
              <Btn onClick={() => onPatient(patient)}>Открыть полную карту</Btn>
            )}
          </div>
        )}
        {!current && !enc.error && <Notice loading />}
      </EncounterDrawer>

      <Confirm
        open={confirmComplete}
        title="Завершить приём?"
        confirmLabel="Завершить приём"
        busy={a.busy}
        onClose={() => setConfirmComplete(false)}
        onConfirm={() =>
          a.run(async () => {
            if (!current) return;
            await api.complete(name, { etag: current.etag });
            setConfirmComplete(false);
            reload();
            a.setNote(
              "Приём завершён. Запись закрыта, протокол исправляется только новой версией с причиной.",
            );
          })
        }
      >
        <p>Приём будет закрыт, а протокол станет итоговым.</p>
        <p>
          Дальнейшие исправления возможны только как новая версия с причиной.
          Открыть запись повторно нельзя.
        </p>
        {a.error && <p role="alert">{a.error}</p>}
      </Confirm>
      {cancel && (
        <Confirm
          open
          title={
            cancel.kind === "rx" ? "Отменить назначение?" : "Отменить направление?"
          }
          confirmLabel={
            cancel.kind === "rx" ? "Отменить назначение" : "Отменить направление"
          }
          busy={a.busy}
          disabled={!d.reason.trim()}
          onClose={() => {
            setCancel(undefined);
            patch({ reason: "" });
          }}
          onConfirm={() =>
            a.run(async () => {
              await (
                cancel.kind === "rx"
                  ? api.cancelPrescription
                  : api.cancelReferral
              )(cancel.name, { etag: cancel.etag, reason: d.reason });
              setCancel(undefined);
              patch({ reason: "" });
              reload();
              a.setNote(
                cancel.kind === "rx"
                  ? "Назначение отменено."
                  : "Направление отменено.",
              );
            })
          }
        >
          <p>
            {cancel.kind === "rx" ? "Назначение" : "Направление"} «
            {cancel.label}» перестанет действовать.
          </p>
          <p>
            Отмена и причина останутся в истории приёма и техническом аудите.
          </p>
          <Field
            label="Причина отмены"
            required
            value={d.reason}
            onChange={(reason) => patch({ reason })}
          />
          {a.error && <p role="alert">{a.error}</p>}
        </Confirm>
      )}
      {!confirmComplete && !cancel && <Notice {...a} />}
    </>
  );
}
