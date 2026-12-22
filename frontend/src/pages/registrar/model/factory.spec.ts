import { allSettled, createDomain, fork } from "effector";
import { expect, test } from "vitest";

import { sessionChanged } from "../../../shared/contracts";
import { createRegistrarPageModel, EMPTY_BOOKING_DRAFT } from "./factory";

function setup() {
  const page = createRegistrarPageModel(createDomain(), {
    staff: { list: async () => ({ items: [{ name: "staff/d1", role: "doctor" }] }) },
    schedules: { list: async () => ({ items: [{ name: "schedules/s1", doctor: "staff/d1" }] }) },
  });
  return { page, scope: fork() };
}

test("смена записи сбрасывает черновик только на текущем экране", async () => {
  const { page, scope } = setup();
  const other = setup();
  await allSettled(page.patchDraft, { scope, params: { reason: "перенос" } });
  await allSettled(page.patchDraft, { scope, params: { start: "10:00" } });
  expect(scope.getState(page.$draft)).toMatchObject({ reason: "перенос", start: "10:00" });
  expect(other.scope.getState(other.page.$draft)).toEqual(EMPTY_BOOKING_DRAFT);

  await allSettled(page.selectAppointment, { scope, params: { name: "appointments/a1" } });
  expect(scope.getState(page.$draft)).toEqual(EMPTY_BOOKING_DRAFT);
});

test("при смене сеанса сбрасываются пациент, запись, черновик и расписание", async () => {
  const { page, scope } = setup();
  await allSettled(page.doctors.gate, { scope, params: { role: "doctor" } });
  await allSettled(page.schedule.gate, { scope, params: { doctor: "staff/d1" } });
  expect(scope.getState(page.$doctors)).toHaveLength(1);
  expect(scope.getState(page.$schedules)).toHaveLength(1);
  await allSettled(page.selectPatient, { scope, params: { name: "patients/p1" } });
  await allSettled(page.selectAppointment, { scope, params: { name: "appointments/a1" } });
  await allSettled(page.patchDraft, { scope, params: { reason: "перенос" } });

  await allSettled(sessionChanged, { scope });
  expect(scope.getState(page.$selectedPatient)).toBeNull();
  expect(scope.getState(page.$selectedAppointment)).toBeNull();
  expect(scope.getState(page.$draft)).toEqual(EMPTY_BOOKING_DRAFT);
  expect(scope.getState(page.$schedules)).toEqual([]);
});
