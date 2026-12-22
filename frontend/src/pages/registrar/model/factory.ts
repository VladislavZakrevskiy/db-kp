import { createEvent, createStore, type Domain, sample, withRegion } from "effector";

import type { Appointment } from "../../../entities/appointment";
import { createScheduleModel, type ScheduleApi } from "../../../entities/schedule";
import { createStaffModel, type StaffApi } from "../../../entities/staff";
import type { Model } from "../../../shared/api";
import { sessionChanged } from "../../../shared/contracts";

export type RegistrarFilter = { doctor: string; date: string };
export type RegistrarPageDeps = { staff: StaffApi; schedules: ScheduleApi };

export const EMPTY_BOOKING_DRAFT = { schedule: "", start: "", end: "", reason: "" };

export function createRegistrarPageModel(domain: Domain, deps: RegistrarPageDeps) {
  return withRegion(domain, () => {
    const doctors = createStaffModel(domain, { api: deps.staff });
    const schedule = createScheduleModel(domain, { api: deps.schedules });

    const selectPatient = createEvent<Model<"Patient"> | null>();
    const selectAppointment = createEvent<Appointment | null>();
    const $selectedPatient = createStore<Model<"Patient"> | null>(null).reset(sessionChanged);
    const $selectedAppointment = createStore<Appointment | null>(null).reset(sessionChanged);
    sample({ clock: selectPatient, target: $selectedPatient });
    sample({ clock: selectAppointment, target: $selectedAppointment });

    const patchDraft = createEvent<Partial<typeof EMPTY_BOOKING_DRAFT>>();
    const $draft = createStore(EMPTY_BOOKING_DRAFT).reset(sessionChanged, selectAppointment);
    sample({
      clock: patchDraft,
      source: $draft,
      fn: (draft, patch) => ({ ...draft, ...patch }),
      target: $draft,
    });

    const touch = createEvent();
    const $revision = createStore(0);
    sample({ clock: [touch, sessionChanged], source: $revision, fn: (n) => n + 1, target: $revision });
    sample({ clock: sessionChanged, target: [schedule.reset, doctors.reset] });

    return {
      touch, $revision, selectPatient, $selectedPatient, selectAppointment, $selectedAppointment,
      $draft, patchDraft, doctors, schedule,
      $doctors: doctors.$cache.map((cache) => Object.values(cache).flatMap((page) => page.items ?? [])),
      $schedules: schedule.$items.map((items) => items ?? []),
    };
  });
}
