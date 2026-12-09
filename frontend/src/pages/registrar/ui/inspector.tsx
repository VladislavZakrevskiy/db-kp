import { useEffect, useState } from "react";
import { Button, Dialog, Select as GravitySelect } from "@gravity-ui/uikit";

import {
  isBooked,
  isCancelled,
  isInProgress,
} from "../../../entities/appointment";
import { fmt, local } from "../../../shared/lib";
import {
  Btn,
  Confirm,
  Field,
  InlineError,
  Inspector,
  Notice,
} from "../../../shared/ui";
import type { Appointment, Patient, Schedule, Staff } from "./types";

export type BookingDraft = {
  schedule: string;
  start: string;
  end: string;
  reason: string;
};

const time = (value?: string) => (value ? value.slice(11, 16) : "");

export function BookingInspector({
  patient,
  target,
  appointments,
  draft,
  patch,
  schedules,
  doctors,
  isUncertain,
  retryPatient,
  isBusy,
  error,
  note,
  onReserve,
  onReschedule,
  onCancel,
  onCancelRetry,
  onChooseSlot,
  restoreSlotFocus,
}: {
  patient?: Patient;
  target?: Appointment;
  appointments: Appointment[];
  draft: BookingDraft;
  patch: (value: Partial<BookingDraft>) => void;
  schedules: Schedule[];
  doctors: Staff[];
  isUncertain: boolean;
  retryPatient?: string;
  isBusy: boolean;
  error?: string;
  note?: string;
  onReserve: () => void;
  onReschedule: () => void;
  onCancel: () => void;
  onCancelRetry: () => void;
  onChooseSlot: () => void;
  restoreSlotFocus: () => void;
}) {
  const [transferOpen, setTransferOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  useEffect(() => {
    if (cancelOpen && target && !isBooked(target.status)) setCancelOpen(false);
  }, [cancelOpen, target]);

  const schedule = schedules.find((s) => s.name === draft.schedule);
  const doctorName = schedule?.doctor ?? target?.doctor ?? "";
  const doctor = doctors.find((s) => s.name === doctorName);
  const inactive = doctor?.active === false;
  const at = appointments.find(
    (a) => a.schedule === draft.schedule && local(a.startsAt) === draft.start,
  );
  const busy = !!at && (isBooked(at.status) || isInProgress(at.status));
  const booked = !!target && isBooked(target.status);
  const cancelled = !!target && isCancelled(target.status);
  const canCreate =
    !!patient?.name &&
    !busy &&
    !booked &&
    !isUncertain &&
    !!draft.schedule &&
    !inactive;
  const canTransfer =
    !!target &&
    isBooked(target.status) &&
    !busy &&
    !!draft.schedule &&
    !inactive &&
    draft.start !== local(target.startsAt);
  const canDirect =
    !!target &&
    isBooked(target.status) &&
    !!draft.start &&
    !!draft.end &&
    (draft.start !== local(target.startsAt) || draft.end !== local(target.endsAt));
  const reasonReady = draft.reason.trim().length > 0;
  const patientName =
    patient?.fullName ?? target?.patientName ?? "пациент не выбран";
  const slotTitle =
    draft.start && draft.end
      ? `Слот ${time(draft.start)} — ${time(draft.end)}`
      : "Слот не выбран";

  return (
    <Inspector
      label="Инспектор записи"
      header={
        <>
          <span className="eyebrow">Инспектор записи</span>
          <h2 className="inspector-title">{slotTitle}</h2>
        </>
      }
    >
      <p className="inspector-doctor">
        {doctor
          ? `${doctor.fullName} · ${doctor.specialty}${
              inactive ? " (отключён)" : ""
            }`
          : "Врач не выбран"}
        {draft.start && ` · ${busy ? "занят" : "свободен"}`}
      </p>

      <div className="inspector-patient">
        <h3>Пациент</h3>
        <p>
          <strong>{patientName}</strong>
        </p>
        <p className="hint">
          {patient
            ? `${patient.birthDate} · ${patient.identityRef || "документ не указан"}`
            : "Выберите карточку в поиске слева."}
        </p>
      </div>

      <GravitySelect
        size="l"
        width="max"
        label="Рабочий интервал для записи"
        aria-label="Рабочий интервал для записи"
        placeholder="Выберите интервал"
        value={draft.schedule ? [draft.schedule] : []}
        options={schedules.map((s) => {
          const owner = doctors.find((x) => x.name === s.doctor);

          return {
            value: s.name ?? "",
            content: `${owner?.fullName ?? "Врач"} · ${owner?.specialty ?? ""}${
              owner?.active === false ? " (отключён)" : ""
            }`,
            disabled: owner?.active === false,
          };
        })}
        onUpdate={(value) => patch({ schedule: value[0] ?? "" })}
      />
      {inactive && (
        <InlineError>
          Врач отключён. Выберите активного врача, чтобы записать пациента.
        </InlineError>
      )}

      <div className="grid">
        <Field
          required
          type="datetime-local"
          label="Начало записи (МСК)"
          value={draft.start}
          onChange={(start) => patch({ start })}
        />
        <Field
          required
          type="datetime-local"
          label="Конец записи (МСК)"
          value={draft.end}
          onChange={(end) => patch({ end })}
        />
      </div>

      <div className="inspector-actions">
        <Btn primary disabled={!canCreate || isBusy} onClick={onReserve}>
          {isUncertain ? "Повторить исходную команду" : "Записать"}
        </Btn>
        <Btn disabled={!canTransfer || isBusy} onClick={() => setTransferOpen(true)}>
          Перенести сюда
        </Btn>
        {booked && (
          <Btn
            disabled={!canDirect || isBusy || isUncertain}
            onClick={onReschedule}
          >
            Перенести запись
          </Btn>
        )}
        {booked && (
          <Button
            view="outlined-danger"
            size="l"
            disabled={isBusy || isUncertain}
            onClick={() => setCancelOpen(true)}
          >
            Отменить запись…
          </Button>
        )}
      </div>
      {cancelled && target && (
        <div className="inspector-outcome" role="status">
          <strong>Запись отменена</strong>
          <p className="hint">
            {fmt(target.startsAt)} ·{" "}
            {target.cancelReason || draft.reason || "причина не указана"}
          </p>
          <Btn onClick={onChooseSlot}>Выбрать другой слот</Btn>
        </div>
      )}
      {!transferOpen && !cancelOpen && <Notice error={error} note={note} />}
      {isUncertain && (
        <>
          <p role="alert">
            Исход не подтверждён. Повтор будет отправлен с исходными данными и
            защитой от дубля. Пациент зафиксирован: {patient?.fullName ?? retryPatient}.
          </p>
          <Btn onClick={onCancelRetry}>
            Отменить повтор и выбрать другого пациента
          </Btn>
        </>
      )}

      <Confirm
        open={cancelOpen}
        title="Отменить запись?"
        confirmLabel="Отменить запись"
        busy={isBusy}
        disabled={!reasonReady}
        onClose={() => {
          setCancelOpen(false);
          patch({ reason: "" });
        }}
        onConfirm={onCancel}
      >
        <p>
          Время {fmt(target?.startsAt)} — {fmt(target?.endsAt)} освободится для
          других пациентов.
        </p>
        <p>
          Отмена и причина останутся в истории записи и техническом аудите.
          Отменить отмену нельзя — при необходимости создайте новую запись.
        </p>
        <Field
          label="Причина отмены"
          required
          value={draft.reason}
          onChange={(reason) => patch({ reason })}
        />
        {!reasonReady && (
          <p className="hint" role="status">
            Укажите причину, чтобы подтвердить отмену.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </Confirm>

      <Dialog
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        onTransitionOutComplete={restoreSlotFocus}
        returnFocus={false}
        initialFocus="cancel"
        maxWidth="s"
        aria-label="Перенос записи"
      >
        <Dialog.Header caption="Перенести запись?" />
        <Dialog.Body>
          <p>
            {patientName} · {doctor?.fullName ?? "Врач"}
            {doctor ? ` · ${doctor.specialty}` : ""}
          </p>
          <p>
            было {time(local(target?.startsAt))} → станет {time(draft.start)}
          </p>
          <p className="hint">{fmt(target?.startsAt).slice(0, 10)}</p>
        </Dialog.Body>

        <Dialog.Footer
          textButtonCancel="Отмена"
          textButtonApply={`Перенести на ${time(draft.start)}`}
          onClickButtonCancel={() => setTransferOpen(false)}
          onClickButtonApply={() => {
            setTransferOpen(false);
            onReschedule();
          }}
          loading={isBusy}
          propsButtonApply={{ disabled: isBusy }}
        />
      </Dialog>
    </Inspector>
  );
}
