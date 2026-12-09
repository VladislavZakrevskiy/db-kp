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
  createPatientModel,
  type Patient,
  type PatientApi,
  type PatientModel,
} from "../../../entities/patient";
import {
  createScheduleModel,
  type Schedule,
  type ScheduleApi,
  type ScheduleModel,
} from "../../../entities/schedule";
import {
  createStaffModel,
  type Staff,
  type StaffApi,
  type StaffModel,
} from "../../../entities/staff";
import {
  type BookingCommands,
  type BookingModel,
  createBookingModel,
} from "../../../features/booking";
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
import { createForm, type FormModel } from "../../../shared/effector/forms";
import { bounds } from "../../../shared/lib";

export type RegistrarFilter = {
  doctor: string;
  date: string;
};

export const EMPTY_REGISTRAR_FILTER: RegistrarFilter = { doctor: "", date: "" };

export type RegistrarBookingDraft = {
  schedule: string;
  start: string;
  end: string;
  reason: string;
};

export const EMPTY_BOOKING_DRAFT: RegistrarBookingDraft = {
  schedule: "",
  start: "",
  end: "",
  reason: "",
};

export type RegistrarPageDeps = {
  patients: PatientApi;
  staff: StaffApi;
  schedules: ScheduleApi;
  appointments: AppointmentApi;
  booking: BookingCommands;
};

export type RegistrarPageModel = {
  gate: EventCallable<RegistrarFilter>;
  reload: EventCallable<void>;
  reset: EventCallable<void>;
  touch: EventCallable<void>;
  $revision: Store<number>;
  $filter: Store<RegistrarFilter>;
  $isPending: Store<boolean>;
  selectPatient: EventCallable<Patient | null>;
  $selectedPatientName: Store<string | null>;
  $selectedPatient: Store<Patient | null>;
  selectAppointment: EventCallable<Appointment | null>;
  $selectedAppointmentName: Store<string | null>;
  $selectedAppointment: Store<Appointment | null>;
  $doctors: Store<Staff[]>;
  $schedules: Store<Schedule[]>;
  draft: FormModel<RegistrarBookingDraft>;
  patient: PatientModel;
  doctors: StaffModel;
  schedule: ScheduleModel;
  appointments: AppointmentModel;
  booking: BookingModel;
};

export function createRegistrarPageModel(
  domain: Domain,
  deps: RegistrarPageDeps,
): RegistrarPageModel {
  return withRegion(domain, () => {
    const gate = createEvent<RegistrarFilter>();
    const reload = createEvent<void>();
    const reset = createEvent<void>();
    const selectPatient = createEvent<Patient | null>();
    const selectAppointment = createEvent<Appointment | null>();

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

    const $filter = createStore<RegistrarFilter>({
      ...EMPTY_REGISTRAR_FILTER,
    }).reset(reset);

    sample({ clock: gate, fn: (filter) => ({ ...filter }), target: $filter });

    const patient = createPatientModel(domain, { api: deps.patients });
    const doctors = createStaffModel(domain, {
      api: deps.staff,
      invalidate: staffChanged,
    });
    const schedule = createScheduleModel(domain, { api: deps.schedules });
    const appointments = createAppointmentModel(domain, {
      api: deps.appointments,
    });
    const booking = createBookingModel(domain, { commands: deps.booking });

    const draft = createForm<RegistrarBookingDraft>({
      initialValues: () => ({ ...EMPTY_BOOKING_DRAFT }),
      resetOn: [reset, selectAppointment],
    });

    sample({
      clock: gate,
      fn: () => ({ role: "doctor" }),
      target: doctors.gate,
    });
    sample({
      clock: gate,
      fn: ({ doctor, date }) => ({ doctor, ...bounds(date) }),
      target: schedule.gate,
    });
    sample({
      clock: gate,
      fn: ({ doctor, date }) => ({ doctor, ...bounds(date) }),
      target: appointments.gate,
    });

    const $selectedPatient = createStore<Patient | null>(null).reset(reset);
    sample({ clock: selectPatient, target: $selectedPatient });
    const $selectedPatientName = $selectedPatient.map(
      (selected) => selected?.name ?? null,
    );

    const $selectedAppointment = createStore<Appointment | null>(null).reset(
      reset,
    );

    sample({ clock: selectAppointment, target: $selectedAppointment });
    const $selectedAppointmentName = $selectedAppointment.map(
      (selected) => selected?.name ?? null,
    );

    const $doctors = doctors.$cache.map((cache) =>
      Object.values(cache).flatMap((page) => page.items ?? []),
    );
    const $schedules = schedule.$items.map((items) => items ?? []);

    const $isPending = combine(
      [
        appointments.$isPending,
        schedule.$isPending,
        patient.$pending,
        doctors.$pendings,
        booking.$isPending,
      ],
      ([
        appointmentsPending,
        schedulePending,
        patientPending,
        doctorsPending,
        bookingPending,
      ]) =>
        appointmentsPending ||
        schedulePending ||
        bookingPending ||
        Object.keys(patientPending).length > 0 ||
        Object.keys(doctorsPending).length > 0,
    );

    sample({
      clock: appointmentChanged,
      fn: () => undefined,
      target: schedule.reload,
    });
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
    sample({
      clock: reload,
      fn: () => undefined,
      target: [schedule.reload, appointments.reload],
    });

    sample({ clock: reset, target: appointments.reset });
    sample({ clock: reset, target: schedule.reset });
    sample({ clock: reset, target: patient.reset });
    sample({ clock: reset, target: doctors.reset });
    sample({ clock: reset, target: booking.reset });

    sample({ clock: sessionChanged, target: reset });

    return {
      gate,
      reload,
      reset,
      touch,
      $revision,
      $filter,
      $isPending,
      selectPatient,
      $selectedPatientName,
      $selectedPatient,
      selectAppointment,
      $selectedAppointmentName,
      $selectedAppointment,
      $doctors,
      $schedules,
      draft,
      patient,
      doctors,
      schedule,
      appointments,
      booking,
    };
  });
}
