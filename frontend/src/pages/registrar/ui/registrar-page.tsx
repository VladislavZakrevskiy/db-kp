import { useNavigate, useSearch } from "@tanstack/react-router";
import type { Domain } from "effector";
import { useUnit } from "effector-react";
import { useEffect, useRef, useState } from "react";

import { appointmentApi } from "../../../entities/appointment";
import { patientApi } from "../../../entities/patient";
import { scheduleApi } from "../../../entities/schedule";
import { staffApi } from "../../../entities/staff";
import { bookingCommands } from "../../../features";
import { api, ApiError } from "../../../shared/api";
import { useFactoryInstance } from "../../../shared/effector/factories";
import { bounds, collect, fmt, local, stamp, today, useAction, useRead } from "../../../shared/lib";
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

const REGISTRAR_DEPS: RegistrarPageDeps = {
  patients: patientApi,
  staff: staffApi,
  schedules: scheduleApi,
  appointments: appointmentApi,
  booking: bookingCommands,
};

const createRegistrarModel = (domain: Domain) => createRegistrarPageModel(domain, REGISTRAR_DEPS);

export function Registrar() {
  const search = useSearch({ from: "/registrar" });
  const nav = useNavigate();
  const model = useFactoryInstance(createRegistrarModel);
  const [patient, selectPatient, target, selectAppointment, doctors, schedules] = useUnit([
    model.$selectedPatient,
    model.selectPatient,
    model.$selectedAppointment,
    model.selectAppointment,
    model.$doctors,
    model.$schedules,
  ]);
  const [doctorRequests, doctorErrors] = useUnit([model.doctors.$pendings, model.doctors.$errors]);
  const doctorError = Object.values(doctorErrors)[0]?.message;
  const [schedulesPending, schedulesError, draft, patchDraft] = useUnit([
    model.schedule.$isPending,
    model.schedule.$error,
    model.draft.$values,
    model.draft.patch,
  ]);
  const [gateSchedule, gateDoctors, reloadSchedule, revision, touch] = useUnit([
    model.schedule.gate,
    model.doctors.gate,
    model.schedule.reload,
    model.$revision,
    model.touch,
  ]);

  const filter = {
    doctor: fullResourceName("staff", search.doctor) ?? "",
    date: search.date ?? today(),
  };
  const [hasMore, nextSchedule] = useUnit([model.schedule.$hasNext, model.schedule.next]);
  useEffect(() => {
    if (hasMore && !schedulesPending && !schedulesError) nextSchedule();
  }, [hasMore, schedulesPending, schedulesError, nextSchedule]);

  // Занятость не должна зависеть от открытой страницы реестра.
  const day = useRead(JSON.stringify([filter, revision]), (signal) =>
    collect<Appointment>(
      (pageToken, s) =>
        api.appointments(
          {
            doctor: filter.doctor,
            ...bounds(filter.date),
            pageToken,
            pageSize: 100,
          },
          s,
        ),
      signal,
    ),
  );
  const appts = { items: day.data ?? [], loading: day.loading, error: day.error };
  const inspector = useRef<HTMLDivElement>(null);
  const a = useAction();
  const retry = useRef<{ requestId: string; resource: Appointment }>();
  const slotFocus = useRef<HTMLElement | null>(null);
  const [manual, setManual] = useState(false);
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
    if (doctorError) gateDoctors({ role: "doctor" });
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
    setManual(false);
    patchDraft({
      schedule: r?.schedule ?? "",
      start: local(r?.startsAt),
      end: local(r?.endsAt),
      reason: "",
    });
  };

  const handlePickSlot = (slot: SlotPick) => {
    setManual(false);
    slotFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    patchDraft({ schedule: slot.schedule, start: slot.start, end: slot.end });
    requestAnimationFrame(() => {
      const node = inspector.current;
      if (node && node.getBoundingClientRect().top > window.innerHeight * 0.6) node.focus();
    });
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
          resource: {
            patient: patient.name,
            doctor,
            schedule: draft.schedule,
            startsAt: stamp(draft.start),
            endsAt: stamp(draft.end),
          },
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
          [
            "reschedule",
            target.name,
            target.etag,
            doctor,
            draft.schedule,
            stamp(draft.start),
            stamp(draft.end),
          ].join("|"),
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
      document.querySelector<HTMLElement>(".registrar .slot_free")?.focus();
    });
  };

  const scheduleLoading = schedulesPending || hasMore || Object.keys(doctorRequests).length > 0;
  const scheduleError = schedulesError?.message || doctorError;
  const readError = appts.error || scheduleError;

  return (
    <div className="registrar">
      <div className="reg-layout">
        <Patients
          selected={patient ?? undefined}
          onPick={(p) => {
            if (target && target.patient !== p?.name) handleSelectRow();
            selectPatient(p ?? null);
          }}
          revision={revision}
          isLocked={isUncertain || a.busy}
        />
        <DayBoard
          filter={filter}
          onFilter={handleFilter}
          doctors={doctors}
          appts={appts}
          schedules={schedules}
          schedulesLoading={scheduleLoading}
          schedulesError={scheduleError}
          pickedSchedule={draft.schedule}
          patient={patient?.name}
          locked={a.busy || isUncertain}
          onSelect={handleSelectRow}
          pickedStart={draft.start}
          onPick={handlePickSlot}
          onReload={handleReload}
        />
        <div className="reg-inspector" ref={inspector} tabIndex={-1}>
          <BookingInspector
            patient={patient ?? undefined}
            target={target ?? undefined}
            appointments={appts.items}
            draft={draft}
            manual={manual}
            patch={(change) => {
              if (change.reason === undefined) setManual(true);
              patchDraft(change);
            }}
            schedules={schedules}
            doctors={doctors}
            isUncertain={isUncertain}
            retryPatient={retry.current?.resource.patient}
            isBusy={a.busy || Boolean(readError) || day.loading || scheduleLoading}
            error={a.error}
            note={a.note}
            onReserve={handleReserve}
            onReschedule={handleReschedule}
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
        <DayRegister
          key={`${filter.date}:${filter.doctor}`}
          doctors={doctors}
          appts={appts}
          patient={patient ?? undefined}
          isUncertain={isUncertain || a.busy}
          onSelect={(row) => {
            handleSelectRow(row);
            inspector.current?.focus();
          }}
          onReload={handleReload}
        />
        <Intervals
          doctors={doctors}
          key={filter.doctor}
          doctor={filter.doctor}
          schedules={scheduleLoading ? [] : schedules}
          loading={scheduleLoading}
          error={schedulesError?.message}
          reload={handleReload}
        />
      </div>
    </div>
  );
}
