import { allSettled, createDomain, createEvent, createStore, fork, sample } from "effector";
import { expect, test, vi } from "vitest";

import {
  encounterChanged,
  orderChanged,
  recordSaved,
} from "../../../shared/contracts";
import type { EncounterCommands } from "./commands";
import { createEncounterCommandModel } from "./factory";

const encounterReload = createEvent();
const recordReload = createEvent();
const orderReload = createEvent();
const $encounterReloads = createStore(0);
const $recordReloads = createStore(0);
const $orderReloads = createStore(0);

sample({ clock: encounterChanged, target: encounterReload });
sample({ clock: recordSaved, target: recordReload });
sample({ clock: orderChanged, target: orderReload });

sample({
  clock: encounterReload,
  source: $encounterReloads,
  fn: (count) => count + 1,
  target: $encounterReloads,
});

sample({
  clock: recordReload,
  source: $recordReloads,
  fn: (count) => count + 1,
  target: $recordReloads,
});

sample({
  clock: orderReload,
  source: $orderReloads,
  fn: (count) => count + 1,
  target: $orderReloads,
});

function commands(overrides: Partial<EncounterCommands> = {}): EncounterCommands {
  return {
    start: vi.fn(async () => ({ name: "encounters/e1" })),
    saveRecord: vi.fn(async () => ({ name: "records/r1" })),
    complete: vi.fn(async () => ({ name: "encounters/e1" })),
    createPrescription: vi.fn(async () => ({ name: "prescriptions/p1" })),
    cancelPrescription: vi.fn(async () => ({ name: "prescriptions/p1" })),
    createReferral: vi.fn(async () => ({ name: "referrals/ref1" })),
    cancelReferral: vi.fn(async () => ({ name: "referrals/ref1" })),
    ...overrides,
  };
}

test("клинические команды публикуют свои события и reload", async () => {
  const model = createEncounterCommandModel(createDomain(), { commands: commands() });
  const scope = fork();

  await allSettled(model.startFx, {
    scope,
    params: { name: "appointments/a1", body: { etag: "1" } },
  });
  await allSettled(model.completeFx, {
    scope,
    params: { name: "encounters/e1", body: { etag: "2" } },
  });
  await allSettled(model.saveRecordFx, {
    scope,
    params: { resource: { encounter: "encounters/e1" }, etag: "2" },
  });
  await allSettled(model.createPrescriptionFx, {
    scope,
    params: { resource: { encounter: "encounters/e1" } },
  });
  await allSettled(model.cancelReferralFx, {
    scope,
    params: { name: "referrals/ref1", body: { etag: "1" } },
  });

  expect(scope.getState($encounterReloads)).toBe(2);
  expect(scope.getState($recordReloads)).toBe(1);
  expect(scope.getState($orderReloads)).toBe(2);
});

test("ошибка не публикует событие и попадает в failed-карту", async () => {
  const boom = new Error("boom");
  const model = createEncounterCommandModel(createDomain(), {
    commands: commands({
      saveRecord: vi.fn(async () => {
        throw boom;
      }),
    }),
  });
  const scope = fork();

  await allSettled(model.saveRecordFx, {
    scope,
    params: { resource: { encounter: "encounters/e1" } },
  });

  expect(scope.getState($encounterReloads)).toBe(0);
  expect(scope.getState($recordReloads)).toBe(0);
  expect(scope.getState($orderReloads)).toBe(0);
  expect(scope.getState(model.$errors).saveRecord["encounters/e1"]).toBe(boom);
  expect(scope.getState(model.$error)).toBe(boom);
});
