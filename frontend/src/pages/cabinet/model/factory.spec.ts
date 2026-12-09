import { allSettled, createDomain, fork } from "effector";
import { expect, test, vi } from "vitest";

import type { AppointmentApi } from "../../../entities/appointment";
import { BOOKED } from "../../../entities/appointment/ui/appointment-status";
import { resultCreated, sessionChanged } from "../../../shared/contracts";
import {
  type CabinetPageDeps,
  createCabinetPageModel,
  EMPTY_CABINET_FILTER,
} from "./factory";

function deps(): CabinetPageDeps {
  const appointments: AppointmentApi = {
    list: vi.fn(async () => ({
      items: [{ name: "appointments/a1", status: BOOKED }],
    })),
  };

  return { appointments };
}

test("без врача кабинет не грузит записи", async () => {
  const calls = deps();
  const page = createCabinetPageModel(createDomain(), calls);
  const scope = fork();

  await allSettled(page.gate, { scope, params: { doctor: "", date: "2026-01-05" } });

  expect(calls.appointments.list).not.toHaveBeenCalled();
  expect(scope.getState(page.appointments.$items)).toBeNull();
});

test("врач грузит записи, sessionChanged чистит выбор и фильтр", async () => {
  const calls = deps();
  const page = createCabinetPageModel(createDomain(), calls);
  const scope = fork();

  await allSettled(page.gate, {
    scope,
    params: { doctor: "staff/d1", date: "2026-01-05" },
  });
  await allSettled(page.selectAppointment, {
    scope,
    params: "appointments/a1",
  });

  expect(scope.getState(page.appointments.$items)).toHaveLength(1);
  expect(scope.getState(page.$selectedAppointment)).toMatchObject({
    name: "appointments/a1",
  });

  await allSettled(sessionChanged, { scope });

  expect(scope.getState(page.$filter)).toEqual(EMPTY_CABINET_FILTER);
  expect(scope.getState(page.$selectedAppointmentName)).toBeNull();
});

test("события FE-09 увеличивают ревизию кабинета", async () => {
  const page = createCabinetPageModel(createDomain(), deps());
  const scope = fork();
  const start = scope.getState(page.$revision);

  await allSettled(resultCreated, { scope, params: { name: "results/r1" } });
  expect(scope.getState(page.$revision)).toBe(start + 1);

  await allSettled(page.touch, { scope });
  expect(scope.getState(page.$revision)).toBe(start + 2);
});
