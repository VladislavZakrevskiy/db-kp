import { useEffect, useState } from "react";
import { Button, Dialog, Select as GravitySelect } from "@gravity-ui/uikit";

import { isBooked, isCancelled } from "../../../entities/appointment";
import { fmt, local } from "../../../shared/lib";
import type { ServiceState } from "../model/use-service";
import { ServiceSummary } from "./service-picker";
import { Btn, Confirm, Field, InlineError, Inspector, Notice } from "../../../shared/ui";
import {
  appointmentPatientName,
  type Appointment,
  type Patient,
  type Schedule,
  type Staff,
} from "./types";

export type BookingDraft = {
  schedule: string;
  start: string;
  end: string;
  reason: string;
};

const time = (value?: string) => (value ? value.slice(11, 16) : "");

export function BookingInspector({
  service,
  validSlot,
  patient,
  target,
  appointments,
  draft,
  patch,
  manual,
  schedules,
  doctors,
  isUncertain,
  retryPatient,
  isBusy,
  error,
  note,
  onAssign,
  onReserve,
  onReschedule,
  onCancel,
  onCancelRetry,
  onChooseSlot,
  restoreSlotFocus,
}: {
  service: ServiceState;
  validSlot: boolean;
  patient?: Patient;
  target?: Appointment;
  appointments: Appointment[];
  draft: BookingDraft;
  patch: (value: Partial<BookingDraft>) => void;
  manual: boolean;
  schedules: Schedule[];
  doctors: Staff[];
  isUncertain: boolean;
  retryPatient?: string;
  isBusy: boolean;
  error?: string;
  note?: string;
  onAssign: () => void;
  onReserve: () => void;
  onReschedule: () => void;
  onCancel: () => void;
  onCancelRetry: () => void;
  onChooseSlot: () => void;
  restoreSlotFocus: () => void;
}) {
  const [assignOpen, setAssignOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  useEffect(() => {
    if (cancelOpen && target && !isBooked(target.status)) setCancelOpen(false);
  }, [cancelOpen, target]);

  const schedule = schedules.find((s) => s.name === draft.schedule);
  const doctorName = schedule?.doctor ?? target?.doctor ?? "";
  const doctor = doctors.find((s) => s.name === doctorName);
  const inactive = doctor?.active === false;
  const busy = appointments.some(
    (a) =>
      a.doctor === doctorName &&
      !isCancelled(a.status) &&
      local(a.startsAt) < draft.end &&
      local(a.endsAt) > draft.start &&
      (!target || a.name !== target.name),
  );
  const booked = !!target && isBooked(target.status);
  const cancelled = !!target && isCancelled(target.status);
  const invalidRange = !!draft.start && !!draft.end && draft.start >= draft.end;
  const ready =
    validSlot &&
    !!schedule &&
    !!draft.start &&
    !!draft.end &&
    !invalidRange &&
    !inactive &&
    !busy &&
    !isBusy &&
    !isUncertain;
  const canCreate = ready && !!patient?.name && !booked;
  const canTransfer =
    ready &&
    booked &&
    (!target.patient || patient?.name === target.patient) &&
    (draft.schedule !== target.schedule ||
      draft.start !== local(target.startsAt) ||
      draft.end !== local(target.endsAt));
  const reasonReady = draft.reason.trim().length > 0;
  const unverified = booked && !target.patient;
  const patientName = unverified
    ? appointmentPatientName(target) || "Онлайн-запись"
    : patient?.fullName || appointmentPatientName(target) || "пациент не выбран";
  const slotTitle =
    draft.start && draft.end ? `Слот ${time(draft.start)} — ${time(draft.end)}` : "Слот не выбран";

  return (
    <Inspector
      label="Инспектор записи"
      header={
        <>
          <h2>{booked ? "Перенос или отмена" : "Запись на приём"}</h2>
          {booked && (
            <div className="reg-source">
              <strong>Исходная запись · {fmt(target.startsAt)}</strong>
              <p>
                {target.doctorFullName || doctors.find((d) => d.name === target.doctor)?.fullName}
              </p>
              <Button view="flat" disabled={isBusy} onClick={onChooseSlot}>
                Снять выбор записи
              </Button>
            </div>
          )}
          <div className="reg-time" role="status">
            {slotTitle}
          </div>
        </>
      }
    >
      <p className="inspector-doctor">
        {doctor
          ? `${doctor.fullName} · ${doctor.specialty}${inactive ? " (отключён)" : ""}`
          : "Врач не выбран"}
        {draft.start && ` · ${draft.start.slice(0, 10)}`}
      </p>

      <div className="inspector-patient">
        <h3>Пациент</h3>
        <p>
          <strong>{patientName}</strong>
        </p>
        {unverified ? (
          <>
            <strong>Нужна сверка карты</strong>
            <p>
              Со слов пациента: {target.contactBirthDate || "дата рождения не указана"} ·{" "}
              {target.contactPhone || "нет телефона"}
            </p>
            <p>
              Сверьте документ лично. Найдите существующую карту или создайте новую в разделе
              пациента.
            </p>
            {patient?.name && (
              <>
                <p>
                  Выбрана карта: {patient.fullName} · {patient.birthDate} ·{" "}
                  {patient.identityRef || "без документа"}
                </p>
                <Button
                  size="l"
                  disabled={isBusy || !target.etag}
                  onClick={() => setAssignOpen(true)}
                >
                  Назначить карту…
                </Button>
                <Confirm
                  open={assignOpen}
                  title="Назначить карту этой записи?"
                  confirmLabel="Личность проверена, назначить"
                  danger={false}
                  busy={isBusy}
                  onClose={() => setAssignOpen(false)}
                  onConfirm={() => {
                    setAssignOpen(false);
                    onAssign();
                  }}
                >
                  <p>
                    Бронь {fmt(target.startsAt)} · {patientName} · {target.contactBirthDate} ·{" "}
                    {target.contactPhone}
                  </p>
                  <p>
                    Карта {patient.name} · {patient.fullName} · {patient.birthDate} ·{" "}
                    {patient.identityRef || "без документа"}
                  </p>
                  <p>При сомнении отмените действие. Подключение кабинета оформляется отдельно.</p>
                </Confirm>
              </>
            )}
          </>
        ) : (
          <p className="hint">
            {patient
              ? `${patient.birthDate} · ${patient.identityRef || "документ не указан"}`
              : "Выберите пациента в поиске."}
          </p>
        )}
      </div>

      {service.code && <ServiceSummary state={service} />}
      {!service.code && <div className="reg-interval">
        Рабочий интервал для записи
        <GravitySelect
          size="l"
          width="max"
          disabled={isUncertain || isBusy}
          aria-label="Рабочий интервал для записи"
          placeholder="Выберите интервал"
          value={draft.schedule ? [draft.schedule] : []}
          options={schedules.map((s) => {
            const owner = doctors.find((x) => x.name === s.doctor);

            return {
              value: s.name ?? "",
              content: `${time(local(s.startsAt))}–${time(local(s.endsAt))} · ${owner?.fullName ?? "Врач"} · ${owner?.specialty ?? ""}${
                owner?.active === false ? " (отключён)" : ""
              }`,
              disabled: owner?.active === false,
            };
          })}
          onUpdate={(value) => patch({ schedule: value[0] ?? "" })}
        />
      </div>}
      {inactive && (
        <InlineError>Врач отключён. Выберите активного врача, чтобы записать пациента.</InlineError>
      )}

      {service.code ? (
        !validSlot && <p role="status">Выберите доступное время на доске дня.</p>
      ) : <div className="reg-times">
        <Field
          required
          type="datetime-local"
          label="Начало записи (МСК)"
          disabled={isUncertain || isBusy}
          value={draft.start}
          onChange={(start) => patch({ start })}
        />
        <Field
          required
          type="datetime-local"
          label="Конец записи (МСК)"
          disabled={isUncertain || isBusy}
          error={invalidRange ? "Конец должен быть позже начала." : undefined}
          value={draft.end}
          onChange={(end) => patch({ end })}
        />
      </div>}

      {busy && <InlineError>Время занято. Выберите другой интервал.</InlineError>}
      <div className="inspector-actions">
        {!booked ? (
          <Btn primary disabled={isUncertain ? isBusy : !canCreate} onClick={onReserve}>
            {isUncertain ? "Повторить исходную команду" : "Записать"}
          </Btn>
        ) : (
          <Btn
            primary
            disabled={!canTransfer}
            onClick={manual ? onReschedule : () => setTransferOpen(true)}
          >
            {manual ? "Перенести запись" : "Перенести сюда"}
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
            {fmt(target.startsAt)} · {target.cancelReason || draft.reason || "причина не указана"}
          </p>
          <Btn onClick={onChooseSlot}>Выбрать другой слот</Btn>
        </div>
      )}
      {!transferOpen && !cancelOpen && <Notice error={error} note={note} />}
      {isUncertain && (
        <>
          <p role="alert">
            Исход не подтверждён. Повтор будет отправлен с исходными данными и защитой от дубля.
            Пациент зафиксирован: {patient?.fullName ?? retryPatient}.
          </p>
          <Btn onClick={onCancelRetry}>Отменить повтор и выбрать другого пациента</Btn>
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
          {patientName}. Время {fmt(target?.startsAt)} — {fmt(target?.endsAt)} освободится для
          других пациентов.
        </p>
        <p>
          Отмена и причина останутся в истории записи и техническом аудите. Отменить отмену нельзя —
          при необходимости создайте новую запись.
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
            было {time(local(target?.startsAt))}–{time(local(target?.endsAt))} → станет {time(draft.start)}–{time(draft.end)}
          </p>
          <p className="hint">
            {fmt(target?.startsAt).slice(0, 10)} → {draft.start.slice(0, 10)} · МСК
          </p>
          {service.snapshot && <ServiceSummary state={service} />}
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
          propsButtonApply={{ disabled: !canTransfer }}
        />
      </Dialog>
    </Inspector>
  );
}
