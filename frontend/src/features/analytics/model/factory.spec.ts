import { allSettled, createDomain, createEvent, createStore, fork, sample } from "effector";
import { expect, test, vi } from "vitest";

import { analyticsRefreshed } from "../../../shared/contracts";
import type { AnalyticsCommands } from "./commands";
import { createAnalyticsModel } from "./factory";

const reload = createEvent();
const $reloads = createStore(0);

sample({ clock: analyticsRefreshed, target: reload });
sample({ clock: reload, source: $reloads, fn: (count) => count + 1, target: $reloads });

function commands(overrides: Partial<AnalyticsCommands> = {}): AnalyticsCommands {
  return {
    publish: vi.fn(async () => ({ refreshedAt: "2026-12-11T00:00:00Z" })),
    ...overrides,
  };
}

test("успешная публикация витрин шлёт analyticsRefreshed и reload", async () => {
  const model = createAnalyticsModel(createDomain(), { commands: commands() });
  const scope = fork();

  await allSettled(model.publishFx, { scope });

  expect(scope.getState($reloads)).toBe(1);
});

test("ошибка публикации не шлёт analyticsRefreshed", async () => {
  const boom = new Error("boom");
  const model = createAnalyticsModel(createDomain(), {
    commands: commands({
      publish: vi.fn(async () => {
        throw boom;
      }),
    }),
  });
  const scope = fork();

  await allSettled(model.publishFx, { scope });

  expect(scope.getState($reloads)).toBe(0);
  expect(scope.getState(model.$errors).publish).toBe(boom);
  expect(scope.getState(model.$error)).toBe(boom);
});
