import { useNavigate, useSearch } from "@tanstack/react-router";
import type { Domain } from "effector";
import { useUnit } from "effector-react";
import { useEffect, useRef, useState } from "react";

import { appointmentApi } from "../../../entities/appointment";
import { patientApi } from "../../../entities/patient";
import { scheduleApi } from "../../../entities/schedule";
import { staffApi } from "../../../entities/staff";
import { bookingCommands, useLiveList } from "../../../features";
import { api, ApiError } from "../../../shared/api";
import { useFactoryInstance } from "../../../shared/effector/factories";
import { bounds, fmt, local, stamp, today, useAction } from "../../../shared/lib";
import { createRegistrarPageModel, type RegistrarPageDeps } from "../model";
import { DayBoard } from "./day-board";
import { DayRegister } from "./day-register";
// eslint-disable-next-line boundaries/dependencies -- pages-local helper, shared не расширяем (FE-14)
import { fullResourceName, shortResourceId } from "../../lib/ids";
import { Intervals } from "./intervals";
import { BookingInspector } from "./inspector";
import { Patients } from "./patients";
import type { SlotPick } from "./slot-grid";
import type { Appointment } from "./types";
import "../registrar.css";

const REGISTRAR_DEPS: RegistrarPageDeps = {
  patients: patientApi,
  staff: staffApi,
  schedules: scheduleApi,
  appointments: appointmentApi,
  booking: bookingCommands,
};

const createRegistrarModel = (domain: Domain) =>
  createRegistrarPageModel(domain, REGISTRAR_DEPS);

export function Registrar() {
  const search = useSearch({ from: "/registrar" });
  const nav = useNavigate();
  const model = useFactoryInstance(createRegistrarModel);
  const [patient, selectPatient, target, selectAppointment, doctors, schedules] =
    useUnit([
      model.$selectedPatient, model.selectPatient,
      model.$selectedAppointment, model.selectAppointment,
      model.$doctors, model.$schedules,
    ]);
  const [schedulesPending, schedulesError, draft, patchDraft] = useUnit([
    model.schedule.$isPending, model.schedule.$error,
    model.draft.$values, model.draft.patch,
  ]);
  const [gateSchedule, gateDoctors, reloadSchedule, revision, touch] = useUnit([
    model.schedule.gate, model.doctors.gate,
    model.schedule.reload, model.$revision, model.touch,
  ]);

  const filter = {
    doctor: fullResourceName("staff", search.doctor) ?? "",
    date: search.date ?? today(),
  };
  const appts = useLiveList({
    load: api.appointments,
    query: { doctor: filter.doctor, ...bounds(filter.date) },
    revision,
  });
  const a = useAction();
  const retry = useRef<{ requestId: string; resource: Appointment }>();
  const slotFocus = useRef<HTMLElement | null>(null);
  const [isUncertain, setIsUncertain] = useState(false);
  const idempotency = useRef<{ key: string; requestId: string }>();

  useEffect(() => {
    gateDoctors({ role: "doctor" });
  }, [gateDoctors]);

  useEffect(() => {
    gateSchedule({ doctor: filter.doctor, ...bounds(filter.date) });
  }, [gateSchedule, filter.doctor, filter.date]);

  function commandId(key: string) {
    if (idempotency.current?.key !== key)
      idempotency.current = { key, requestId: crypto.randomUUID() };

    return idempotency.current.requestId;
  }

  const handleReload = () => {
    touch();
    reloadSchedule();
  };

  const handleFilter = (patch: Partial<{ doctor: string; date: string }>) => {
    void nav({
      to: "/registrar",
      search: (prev: { date?: string; doctor?: string }) => ({
        ...prev,
        ...(patch.doctor === undefined
          ? {}
          : { doctor: shortResourceId("staff", patch.doctor) || undefined }),
        ...(patch.date === undefined ? {} : { date: patch.date || undefined }),
      }),
      replace: true,
    });
  };

  const handleSelectRow = (r?: Appointment) => {
    selectAppointment(r ?? null);
    patchDraft({
      schedule: r?.schedule ?? "",
      start: local(r?.startsAt),
      end: local(r?.endsAt),
      reason: "",
    });
  };

  const handlePickSlot = (slot: SlotPick) => {
    slotFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    patchDraft({ schedule: slot.schedule, start: slot.start, end: slot.end });
  };

  function handleReserve() {
    void a.run(async () => {
      const slot = schedules.find((s) => s.name === draft.schedule);
      const doctor = slot?.doctor;

      if (!retry.current) {
        if (!doctor) throw new Error("Выберите рабочий интервал.");
        if (!patient?.name) throw new Error("Сначала выберите пациента.");
        retry.current = {
          requestId: crypto.randomUUID(),
          resource: { patient: patient.name, doctor, schedule: draft.schedule,
            startsAt: stamp(draft.start), endsAt: stamp(draft.end) },
        };
      }

      try {
        const r = await bookingCommands.create(retry.current);
        retry.current = undefined;
        setIsUncertain(false);
        handleSelectRow(r);
        a.setNote(`Запись подтверждена на ${fmt(draft.start)}.`);
      } catch (e) {
        if (e instanceof ApiError && e.code < 13) {
          retry.current = undefined;
          setIsUncertain(false);
        } else setIsUncertain(true);

        throw e;
      }

      handleReload();
    });
  }

  function handleReschedule() {
    void a.run(async () => {
      if (!target?.name) return;
      const slot = schedules.find((s) => s.name === draft.schedule);
      const doctor = slot?.doctor ?? target.doctor;
      if (!doctor) throw new Error("Выберите рабочий интервал.");
      const r = await api.reschedule(target.name, {
        doctor,
        schedule: draft.schedule,
        startsAt: stamp(draft.start),
        endsAt: stamp(draft.end),
        etag: target.etag,
        requestId: commandId(
          ["reschedule", target.name, target.etag, doctor, draft.schedule,
            stamp(draft.start), stamp(draft.end)].join("|"),
        ),
      });

      handleSelectRow(r);
      a.setNote(`Запись перенесена на ${fmt(draft.start)}.`);
      handleReload();
    });
  }

  function handleCancel() {
    void a.run(async () => {
      if (!target?.name) return;
      const name = target.name;
      const r = await api.cancelAppointment(name, {
        etag: target.etag,
        reason: draft.reason,
        requestId: commandId(["cancel", name, target.etag, draft.reason].join("|")),
      });

      handleSelectRow(r);
      handleReload();
      a.setNote("Интервал освобождён для новой записи.");
    });
  }

  const handleChooseSlot = () => {
    handleSelectRow();
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(".slot_free")?.focus();
    });
  };

  const readError = appts.error || schedulesError?.message;

  return (
    <>
      <div className="workplace-grid registrar">
        <div className="workplace-rail">
          <Patients
            selected={patient ?? undefined}
            onPick={(p) => selectPatient(p ?? null)}
            revision={revision}
            isLocked={isUncertain}
          />
        </div>
        <div className="workplace-board">
          <DayBoard
            filter={filter} onFilter={handleFilter} doctors={doctors}
            appts={appts} schedules={schedules}
            schedulesLoading={schedulesPending} schedulesError={schedulesError?.message}
            pickedStart={draft.start} onPick={handlePickSlot} onReload={handleReload}
          />
          <DayRegister
            doctors={doctors} appts={appts} patient={patient ?? undefined}
            isUncertain={isUncertain} onSelect={handleSelectRow} onReload={handleReload}
          />
        </div>

        <div
          className="workplace-inspector"
          ref={(node) => node && (node.inert = Boolean(readError))}
        >
          <BookingInspector
            patient={patient ?? undefined} target={target ?? undefined}
            appointments={appts.items} draft={draft} patch={patchDraft}
            schedules={schedules} doctors={doctors}
            isUncertain={isUncertain} retryPatient={retry.current?.resource.patient}
            isBusy={a.busy} error={a.error} note={a.note}
            onReserve={handleReserve} onReschedule={handleReschedule}
            onCancel={handleCancel}
            onCancelRetry={() => {
              retry.current = undefined;
              setIsUncertain(false);
              handleReload();
              a.setNote("Повтор отменён. Можно выбрать другого пациента.");
            }}
            onChooseSlot={handleChooseSlot}
            restoreSlotFocus={() => slotFocus.current?.focus()}
          />
        </div>
      </div>

      <Intervals
        key={filter.doctor}
        doctor={filter.doctor}
        schedules={schedules}
        loading={schedulesPending}
        error={schedulesError?.message}
        reload={handleReload}
      />
    </>
  );
}
