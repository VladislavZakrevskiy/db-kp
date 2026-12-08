import { allSettled, createDomain, createEvent, createStore, fork, sample } from "effector";
import { expect, test, vi } from "vitest";

import {
  BOOKED,
  CANCELLED,
} from "../../../entities/appointment/ui/appointment-status";
import { appointmentChanged, type AppointmentChangedPayload } from "../../../shared/contracts";
import type { BookingCommands } from "./commands";
import { createBookingModel } from "./factory";

const reload = createEvent();
const $reloads = createStore(0);
const $changed = createStore<AppointmentChangedPayload | null>(null);

sample({ clock: appointmentChanged, target: reload });
sample({ clock: appointmentChanged, target: $changed });
sample({ clock: reload, source: $reloads, fn: (count) => count + 1, target: $reloads });

function commands(overrides: Partial<BookingCommands> = {}): BookingCommands {
  return {
    create: vi.fn(async () => ({ name: "appointments/a1", status: BOOKED })),
    reschedule: vi.fn(async () => ({ name: "appointments/a1", status: BOOKED })),
    cancel: vi.fn(async () => ({ name: "appointments/a1", status: CANCELLED })),
    ...overrides,
  };
}

test("успешная команда публикует appointmentChanged и reload", async () => {
  const model = createBookingModel(createDomain(), { commands: commands() });
  const scope = fork();

  await allSettled(model.createFx, {
    scope,
    params: { resource: { patient: "patients/p1" } },
  });
  await allSettled(model.rescheduleFx, {
    scope,
    params: { name: "appointments/a1", body: { etag: "1" } },
  });
  await allSettled(model.cancelFx, {
    scope,
    params: { name: "appointments/a1", body: { etag: "2" } },
  });

  expect(scope.getState($reloads)).toBe(3);
  expect(scope.getState($changed)).toEqual({
    name: "appointments/a1",
    status: CANCELLED,
  });
});

test("ошибка не публикует appointmentChanged и попадает в failed-карту", async () => {
  const boom = new Error("boom");
  const model = createBookingModel(createDomain(), {
    commands: commands({
      create: vi.fn(async () => {
        throw boom;
      }),
    }),
  });
  const scope = fork();

  await allSettled(model.createFx, {
    scope,
    params: { resource: { patient: "patients/p1" } },
  });

  expect(scope.getState($reloads)).toBe(0);
  expect(scope.getState(model.$errors).create.create).toBe(boom);
  expect(scope.getState(model.$error)).toBe(boom);
});
