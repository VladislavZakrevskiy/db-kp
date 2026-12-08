import { allSettled, createDomain, createEvent, createStore, fork, sample } from "effector";
import { expect, test, vi } from "vitest";

import { transferChanged } from "../../../shared/contracts";
import type { TransferCommands } from "./commands";
import { createTransferModel } from "./factory";

const reload = createEvent();
const $reloads = createStore(0);

sample({ clock: transferChanged, target: reload });
sample({ clock: reload, source: $reloads, fn: (count) => count + 1, target: $reloads });

function commands(overrides: Partial<TransferCommands> = {}): TransferCommands {
  return {
    encounter: vi.fn(async () => ({
      name: "encounters/e1",
      responsibleDoctor: "staff/s2",
    })),
    referral: vi.fn(async () => ({
      name: "referrals/ref1",
      responsibleDoctor: "staff/s2",
    })),
    ...overrides,
  };
}

test("передача приёма и направления публикует transferChanged", async () => {
  const model = createTransferModel(createDomain(), { commands: commands() });
  const scope = fork();

  await allSettled(model.transferEncounterFx, {
    scope,
    params: { name: "encounters/e1", body: { etag: "1" } },
  });
  await allSettled(model.transferReferralFx, {
    scope,
    params: { name: "referrals/ref1", body: { etag: "2" } },
  });

  expect(scope.getState($reloads)).toBe(2);
});

test("ошибка передачи не публикует transferChanged", async () => {
  const boom = new Error("boom");
  const model = createTransferModel(createDomain(), {
    commands: commands({
      referral: vi.fn(async () => {
        throw boom;
      }),
    }),
  });
  const scope = fork();

  await allSettled(model.transferReferralFx, {
    scope,
    params: { name: "referrals/ref1", body: { etag: "2" } },
  });

  expect(scope.getState($reloads)).toBe(0);
  expect(scope.getState(model.$errors).referral["referrals/ref1"]).toBe(boom);
  expect(scope.getState(model.$error)).toBe(boom);
});
