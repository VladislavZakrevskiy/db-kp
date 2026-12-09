import { allSettled, createDomain, fork } from "effector";
import { expect, test, vi } from "vitest";

import type { AppointmentApi } from "../../../entities/appointment";
import { BOOKED } from "../../../entities/appointment/ui/appointment-status";
import type { PatientApi } from "../../../entities/patient";
import type { ScheduleApi } from "../../../entities/schedule";
import type { StaffApi } from "../../../entities/staff";
import type { BookingCommands } from "../../../features/booking";
import {
  appointmentChanged,
  recordSaved,
  sessionChanged,
} from "../../../shared/contracts";
import {
  createRegistrarPageModel,
  EMPTY_BOOKING_DRAFT,
  EMPTY_REGISTRAR_FILTER,
  type RegistrarPageDeps,
} from "./factory";

const unusedCommand = async (): Promise<never> => {
  throw new Error("команда в тесте не вызывается");
};

function deps(): RegistrarPageDeps {
  const patients: PatientApi = {
    list: vi.fn(async () => ({
      items: [{ name: "patients/p1", fullName: "Иванов Иван" }],
    })),
  };
  const staff: StaffApi = {
    list: vi.fn(async () => ({
      items: [{ name: "staff/d1", role: "doctor", fullName: "Врач" }],
    })),
  };
  const schedules: ScheduleApi = {
    list: vi.fn(async () => ({
      items: [{ name: "schedules/s1", doctor: "staff/d1" }],
    })),
  };
  const appointments: AppointmentApi = {
    list: vi.fn(async () => ({
      items: [{ name: "appointments/a1", status: BOOKED }],
    })),
  };
  const booking: BookingCommands = {
    create: unusedCommand,
    reschedule: unusedCommand,
    cancel: unusedCommand,
  };

  return { patients, staff, schedules, appointments, booking };
}

test("две page-модели не делят фильтр, выбор и загруженные данные", async () => {
  const a = createRegistrarPageModel(createDomain(), deps());
  const b = createRegistrarPageModel(createDomain(), deps());
  const scopeA = fork();
  const scopeB = fork();

  await allSettled(a.gate, {
    scope: scopeA,
    params: { doctor: "staff/d1", date: "2026-01-05" },
  });
  await allSettled(a.selectPatient, {
    scope: scopeA,
    params: { name: "patients/p1", fullName: "Иванов Иван" },
  });
  await allSettled(a.selectAppointment, {
    scope: scopeA,
    params: { name: "appointments/a1", status: BOOKED },
  });

  expect(scopeA.getState(a.$filter)).toEqual({
    doctor: "staff/d1",
    date: "2026-01-05",
  });
  expect(scopeA.getState(a.$selectedPatient)).toMatchObject({
    name: "patients/p1",
  });
  expect(scopeA.getState(a.$selectedAppointment)).toMatchObject({
    name: "appointments/a1",
  });
  expect(scopeA.getState(a.appointments.$items)).toHaveLength(1);

  expect(scopeB.getState(b.$filter)).toEqual(EMPTY_REGISTRAR_FILTER);
  expect(scopeB.getState(b.$selectedPatientName)).toBeNull();
  expect(scopeB.getState(b.$selectedAppointmentName)).toBeNull();
  expect(scopeB.getState(b.appointments.$items)).toBeNull();
});

test("reset чистит фильтр, выбор и загрузки экрана", async () => {
  const page = createRegistrarPageModel(createDomain(), deps());
  const scope = fork();

  await allSettled(page.gate, {
    scope,
    params: { doctor: "staff/d1", date: "2026-01-05" },
  });
  await allSettled(page.selectPatient, {
    scope,
    params: { name: "patients/p1", fullName: "Иванов Иван" },
  });
  await allSettled(page.reset, { scope });

  expect(scope.getState(page.$filter)).toEqual(EMPTY_REGISTRAR_FILTER);
  expect(scope.getState(page.$selectedPatientName)).toBeNull();
  expect(scope.getState(page.$selectedAppointmentName)).toBeNull();
  expect(scope.getState(page.appointments.$params)).toBeNull();
  expect(scope.getState(page.$isPending)).toBe(false);
});

test("форма записи сбрасывается по resetOn", async () => {
  const page = createRegistrarPageModel(createDomain(), deps());
  const scope = fork();

  await allSettled(page.draft.patch, { scope, params: { reason: "конфликт" } });
  expect(scope.getState(page.draft.$values).reason).toBe("конфликт");

  await allSettled(page.reset, { scope });
  expect(scope.getState(page.draft.$values)).toEqual(EMPTY_BOOKING_DRAFT);

  await allSettled(page.draft.patch, { scope, params: { reason: "конфликт" } });
  await allSettled(page.selectAppointment, {
    scope,
    params: { name: "appointments/a1" },
  });
  expect(scope.getState(page.draft.$values)).toEqual(EMPTY_BOOKING_DRAFT);
});

test("sessionChanged сбрасывает экранную модель", async () => {
  const page = createRegistrarPageModel(createDomain(), deps());
  const scope = fork();

  await allSettled(page.gate, {
    scope,
    params: { doctor: "staff/d1", date: "2026-01-05" },
  });
  await allSettled(page.selectAppointment, {
    scope,
    params: { name: "appointments/a1" },
  });
  await allSettled(sessionChanged, { scope });

  expect(scope.getState(page.$filter)).toEqual(EMPTY_REGISTRAR_FILTER);
  expect(scope.getState(page.$selectedAppointmentName)).toBeNull();
});

test("события FE-09 и завершённая команда увеличивают ревизию экрана", async () => {
  const page = createRegistrarPageModel(createDomain(), deps());
  const scope = fork();
  const start = scope.getState(page.$revision);

  await allSettled(appointmentChanged, { scope, params: {} });
  await allSettled(recordSaved, { scope, params: {} });
  expect(scope.getState(page.$revision)).toBe(start + 2);

  await allSettled(page.touch, { scope });
  expect(scope.getState(page.$revision)).toBe(start + 3);
});
