import {
  combine,
  createEvent,
  createStore,
  type Domain,
  type EventCallable,
  sample,
  type Store,
  withRegion,
} from "effector";

import {
  type Appointment,
  type AppointmentApi,
  type AppointmentModel,
  createAppointmentModel,
} from "../../../entities/appointment";
import {
  analyticsRefreshed,
  appointmentChanged,
  encounterChanged,
  orderChanged,
  recordSaved,
  resultCreated,
  reviewCreated,
  sessionChanged,
  staffChanged,
  transferChanged,
} from "../../../shared/contracts";
import { bounds } from "../../../shared/lib";

export type CabinetFilter = {
  doctor: string;
  date: string;
};

export const EMPTY_CABINET_FILTER: CabinetFilter = { doctor: "", date: "" };

export type CabinetPageDeps = {
  appointments: AppointmentApi;
};

export type CabinetPageModel = {
  gate: EventCallable<CabinetFilter>;
  reload: EventCallable<void>;
  reset: EventCallable<void>;
  touch: EventCallable<void>;
  $revision: Store<number>;
  $filter: Store<CabinetFilter>;
  $isPending: Store<boolean>;
  selectAppointment: EventCallable<string | null>;
  $selectedAppointmentName: Store<string | null>;
  $selectedAppointment: Store<Appointment | null>;
  appointments: AppointmentModel;
};

export function createCabinetPageModel(
  domain: Domain,
  deps: CabinetPageDeps,
): CabinetPageModel {
  return withRegion(domain, () => {
    const gate = createEvent<CabinetFilter>();
    const reload = createEvent<void>();
    const reset = createEvent<void>();
    const selectAppointment = createEvent<string | null>();

    const touch = createEvent<void>();
    const $revision = createStore(0);
    sample({
      clock: touch,
      source: $revision,
      fn: (value) => value + 1,
      target: $revision,
    });
    sample({
      clock: [
        appointmentChanged,
        encounterChanged,
        recordSaved,
        resultCreated,
        reviewCreated,
        orderChanged,
        transferChanged,
        staffChanged,
        analyticsRefreshed,
      ],
      source: $revision,
      fn: (value) => value + 1,
      target: $revision,
    });
    sample({
      clock: reset,
      source: $revision,
      fn: (value) => value + 1,
      target: $revision,
    });

    const $filter = createStore<CabinetFilter>({ ...EMPTY_CABINET_FILTER }).reset(reset);
    sample({ clock: gate, fn: (filter) => ({ ...filter }), target: $filter });

    const appointments = createAppointmentModel(domain, { api: deps.appointments });

    sample({
      clock: gate,
      filter: ({ doctor }) => doctor.length > 0,
      fn: ({ doctor, date }) => ({ doctor, ...bounds(date) }),
      target: appointments.gate,
    });
    sample({
      clock: gate,
      filter: ({ doctor }) => doctor.length === 0,
      fn: () => undefined,
      target: appointments.reset,
    });

    const $selectedAppointmentName = createStore<string | null>(null).reset(reset);
    sample({ clock: selectAppointment, target: $selectedAppointmentName });

    const $selectedAppointment = combine(
      $selectedAppointmentName,
      appointments.$items,
      (name, items): Appointment | null =>
        name ? (items ?? []).find((item) => item.name === name) ?? null : null,
    );

    sample({
      clock: appointmentChanged,
      fn: () => undefined,
      target: appointments.reload,
    });
    sample({
      clock: encounterChanged,
      fn: () => undefined,
      target: appointments.reload,
    });
    sample({ clock: reload, target: appointments.reload });

    sample({ clock: reset, target: appointments.reset });
    sample({ clock: sessionChanged, target: reset });

    return {
      gate,
      reload,
      reset,
      touch,
      $revision,
      $filter,
      $isPending: appointments.$isPending,
      selectAppointment,
      $selectedAppointmentName,
      $selectedAppointment,
      appointments,
    };
  });
}
