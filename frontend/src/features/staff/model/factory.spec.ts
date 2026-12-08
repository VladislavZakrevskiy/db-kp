import { allSettled, createDomain, createEvent, createStore, fork, sample } from "effector";
import { expect, test, vi } from "vitest";

import { staffChanged } from "../../../shared/contracts";
import type { StaffCommands } from "./commands";
import { createStaffCommandModel } from "./factory";

const reload = createEvent();
const $reloads = createStore(0);

sample({ clock: staffChanged, target: reload });
sample({ clock: reload, source: $reloads, fn: (count) => count + 1, target: $reloads });

function commands(overrides: Partial<StaffCommands> = {}): StaffCommands {
  return {
    create: vi.fn(async () => ({ name: "staff/s1", role: "doctor" })),
    update: vi.fn(async () => ({ name: "staff/s1", role: "doctor" })),
    disable: vi.fn(async () => ({ name: "staff/s1", active: false })),
    ...overrides,
  };
}

test("создание, изменение и отключение публикуют staffChanged", async () => {
  const model = createStaffCommandModel(createDomain(), { commands: commands() });
  const scope = fork();

  await allSettled(model.createFx, {
    scope,
    params: { resource: { login: "doctor" }, password: "secret" },
  });
  await allSettled(model.updateFx, {
    scope,
    params: { name: "staff/s1", body: { resource: { etag: "1" } } },
  });
  await allSettled(model.disableFx, {
    scope,
    params: { name: "staff/s1", body: { etag: "2" } },
  });

  expect(scope.getState($reloads)).toBe(3);
});

test("ошибка отключения не публикует staffChanged", async () => {
  const boom = new Error("boom");
  const model = createStaffCommandModel(createDomain(), {
    commands: commands({
      disable: vi.fn(async () => {
        throw boom;
      }),
    }),
  });
  const scope = fork();

  await allSettled(model.disableFx, {
    scope,
    params: { name: "staff/s1", body: { etag: "2" } },
  });

  expect(scope.getState($reloads)).toBe(0);
  expect(scope.getState(model.$errors).disable["staff/s1"]).toBe(boom);
  expect(scope.getState(model.$error)).toBe(boom);
});
