import { allSettled, createDomain, createEvent, createStore, fork, sample } from "effector";
import { expect, test, vi } from "vitest";

import { resultCreated, reviewCreated } from "../../../shared/contracts";
import type { ResultsCommands } from "./commands";
import { createResultsCommandModel } from "./factory";

const resultReload = createEvent();
const reviewReload = createEvent();
const $resultReloads = createStore(0);
const $reviewReloads = createStore(0);

sample({ clock: resultCreated, target: resultReload });
sample({ clock: reviewCreated, target: reviewReload });

sample({
  clock: resultReload,
  source: $resultReloads,
  fn: (count) => count + 1,
  target: $resultReloads,
});

sample({
  clock: reviewReload,
  source: $reviewReloads,
  fn: (count) => count + 1,
  target: $reviewReloads,
});

function commands(overrides: Partial<ResultsCommands> = {}): ResultsCommands {
  return {
    createResult: vi.fn(async () => ({ name: "results/res1" })),
    createReview: vi.fn(async () => ({ name: "reviews/rev1" })),
    ...overrides,
  };
}

test("результат и заключение публикуют свои события и reload", async () => {
  const model = createResultsCommandModel(createDomain(), { commands: commands() });
  const scope = fork();

  await allSettled(model.createResultFx, {
    scope,
    params: { resource: { referral: "referrals/ref1" } },
  });
  await allSettled(model.createReviewFx, {
    scope,
    params: { resource: { result: "results/res1" }, etag: "1" },
  });

  expect(scope.getState($resultReloads)).toBe(1);
  expect(scope.getState($reviewReloads)).toBe(1);
});

test("ошибка заключения не публикует reviewCreated", async () => {
  const boom = new Error("boom");
  const model = createResultsCommandModel(createDomain(), {
    commands: commands({
      createReview: vi.fn(async () => {
        throw boom;
      }),
    }),
  });
  const scope = fork();

  await allSettled(model.createReviewFx, {
    scope,
    params: { resource: { result: "results/res1" } },
  });

  expect(scope.getState($resultReloads)).toBe(0);
  expect(scope.getState($reviewReloads)).toBe(0);
  expect(scope.getState(model.$errors).createReview["results/res1"]).toBe(boom);
  expect(scope.getState(model.$error)).toBe(boom);
});
