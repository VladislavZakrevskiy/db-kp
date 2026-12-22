import { Button } from "@gravity-ui/uikit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useReducer, useRef, useState } from "react";

import { bookingCommands } from "../../../features";
import { api, ApiError } from "../../../shared/api";
import { fmt, local, stamp, today, useAction, useDraft } from "../../../shared/lib";
import { useSchedule } from "../model/use-schedule";
import { portalApi } from "../portal-api";
import type { ApiBody } from "../../../shared/api/mis";
import { useService } from "../model/use-service";
import { ServicePicker } from "./service-picker";
import { DayBoard } from "./day-board";
import { DayRegister } from "./day-register";
import { fullResourceName, shortResourceId } from "../../../shared/lib/ids";
import { Intervals } from "./intervals";
import { BookingInspector } from "./inspector";
import { Patients } from "./patients";
import type { SlotPick } from "./slot-grid";
import type { Appointment, Patient } from "./types";

export function Registrar() {
  const search = useSearch({ from: "/registrar" });
  const nav = useNavigate();
  const [patient, selectPatient] = useState<Patient>();
  const [target, selectAppointment] = useState<Appointment>();
  const [draft, patchDraft] = useDraft({ schedule: "", start: "", end: "", reason: "" });
  const [revision, touch] = useReducer((n: number) => n + 1, 0);
  const filter = {
    doctor: fullResourceName("staff", search.doctor) ?? "",
    date: search.date ?? today(),
  };
  const { doctors, schedules, appts, scheduleLoading, scheduleError, directory } =
    useSchedule(filter, revision);
  const inspector = useRef<HTMLDivElement>(null);
  const a = useAction();
  const retry = useRef<ApiBody<"MIS_CreateAppointment">>();
  const service = useService({
    date: filter.date, revision, patient, target, doctors, schedules, visits: appts.items,
  });
  const slotFocus = useRef<HTMLElement | null>(null);
  const [manual, setManual] = useState(false);
  const [isUncertain, setIsUncertain] = useState(false);
  const idempotency = useRef<{ key: string; requestId: string }>();

  function commandId(key: string) {
    if (idempotency.current?.key !== key)
      idempotency.current = { key, requestId: crypto.randomUUID() };

    return idempotency.current.requestId;
  }

  const handleReload = () => {
    touch();
    if (directory.error) directory.refresh();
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
    selectAppointment(r);
    service.select({ code: "" });
    setManual(false);
    patchDraft({
      schedule: r?.schedule ?? "",
      start: local(r?.startsAt),
      end: local(r?.endsAt),
      reason: "",
    });
  };

  const openAppointment = (row: Appointment) => {
    handleSelectRow(row);
    inspector.current?.focus();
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
        if (!service.valid(draft)) throw new Error("Выберите доступное время услуги.");
        retry.current = {
          requestId: crypto.randomUUID(),
          ...(service.option && { option: service.option }),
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
          if (service.code && (e.code === 9 || e.code === 10)) {
            service.select({ ...service.selection, accepted: service.terms });
            handleReload();
          }
        } else setIsUncertain(true);

        throw e;
      }

      handleReload();
    });
  }

  function handleAssign() {
    if (!target?.name || target.patient || !patient?.name) return;
    const name = target.name;
    const card = patient.name;
    void a.run(async () => {
      try {
        const updated = await portalApi.assign(name, { patient: card, etag: target.etag });
        handleSelectRow(updated);
        a.setNote("Карта назначена этой записи. Доступ к кабинету не изменён.");
      } catch (error) {
        if (error instanceof ApiError && error.code === 9) {
          throw new Error(
            `${error.message} Бронь сохранена. При пересечении согласуйте перенос или отмену с пациентом.`,
          );
        }
        throw error;
      } finally {
        handleReload();
      }
    });
  }

  function handleReschedule() {
    void a.run(async () => {
      if (!target?.name) return;
      const slot = schedules.find((s) => s.name === draft.schedule);
      const doctor = slot?.doctor ?? target.doctor;
      if (!doctor) throw new Error("Выберите рабочий интервал.");
      if (!service.valid(draft)) throw new Error("Выберите доступное время услуги.");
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
      }).catch((error: unknown) => {
        if (error instanceof ApiError && (error.code === 9 || error.code === 10)) handleReload();
        throw error;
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

  const readError = appts.error || scheduleError;
  const current = target && appts.items.find((row) => row.name === target.name);
  const stale = current && current.etag !== target?.etag;

  return (
    <div className="registrar">
      <div className="reg-layout">
        <Patients
          selected={patient}
          onPick={(p) => {
            if (target?.patient && target.patient !== p?.name) handleSelectRow();
            if (service.stepName && !service.snapshot && p?.name !== patient?.name) {
              service.select({ code: "" });
              patchDraft({ schedule: "", start: "", end: "" });
            }
            selectPatient(p);
          }}
          revision={revision}
          isLocked={isUncertain || a.busy}
        />
        <DayBoard
          serviceSlots={service.slots}
          serviceLoading={service.loading}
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
          onSelect={openAppointment}
          pickedStart={draft.start}
          onPick={handlePickSlot}
          onReload={handleReload}
        >
          {(!target || service.snapshot || target.status !== "BOOKED") && (
            <ServicePicker state={service} locked={a.busy || isUncertain} reload={handleReload}
              resetTime={() => patchDraft({ schedule: "", start: "", end: "" })} />
          )}
        </DayBoard>
        <div className="reg-inspector" ref={inspector} tabIndex={-1}>
          {stale ? (
            <div role="alert">
              <p>Запись изменилась. Выберите её заново в реестре.</p>
              <Button onClick={handleChooseSlot}>Снять выбор записи</Button>
            </div>
          ) : (
            <BookingInspector
              service={service}
              validSlot={service.valid(draft)}
              patient={patient}
              target={target}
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
              retryPatient={retry.current?.resource?.patient}
              isBusy={a.busy || Boolean(readError) || appts.loading || scheduleLoading}
              error={a.error}
              note={a.note}
              onAssign={handleAssign}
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
          )}
        </div>
        <DayRegister
          key={`${filter.date}:${filter.doctor}`}
          appts={appts}
          patient={patient}
          isUncertain={isUncertain || a.busy}
          onSelect={openAppointment}
          onReload={handleReload}
        />
        <Intervals
          doctors={doctors}
          key={filter.doctor}
          doctor={filter.doctor}
          schedules={scheduleLoading ? [] : schedules}
          loading={scheduleLoading}
          error={scheduleError}
          reload={handleReload}
        />
      </div>
    </div>
  );
}
