import { allSettled, createDomain, fork } from "effector";
import { expect, test, vi } from "vitest";

import { createPromiseWithResolvers } from "../../../shared/effector/lib/promise-with-resolvers";
import type { ScheduleApi } from "../api/schedule-api";
import type { SchedulePage } from "../types";
import { createScheduleModel } from "./factory";

function page(...names: string[]): SchedulePage {
  return { items: names.map((name) => ({ name: `schedules/${name}`, doctor: "d1" })) };
}

const api = (list: ScheduleApi["list"]): ScheduleApi => ({ list });

test("soft reset держит старые items до ответа и заменяет их", async () => {
  const response = createPromiseWithResolvers<SchedulePage>();
  let call = 0;
  const list = vi.fn(() => {
    call += 1;
    return call === 1 ? Promise.resolve(page("s1")) : response.promise;
  });
  const model = createScheduleModel(createDomain(), { api: api(list) });
  const scope = fork();

  await allSettled(model.gate, { scope, params: { doctor: "d1" } });
  const pending = allSettled(model.gate, { scope, params: { doctor: "d2" } });
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));

  expect(scope.getState(model.$items)).toEqual(page("s1").items);
  expect(scope.getState(model.$isPending)).toBe(true);

  response.resolve(page("s2"));
  await pending;

  expect(scope.getState(model.$items)).toEqual(page("s2").items);
});

test("update и remove правят строки по ключу", async () => {
  const list = vi.fn(() => Promise.resolve(page("s1", "s2")));
  const model = createScheduleModel(createDomain(), { api: api(list) });
  const scope = fork();

  await allSettled(model.gate, { scope, params: { doctor: "d1" } });
  await allSettled(model.update, {
    scope,
    params: { key: "schedules/s1", item: { endsAt: "2026-12-11T12:00:00Z" } },
  });
  await allSettled(model.remove, { scope, params: "schedules/s2" });

  expect(scope.getState(model.$items)).toEqual([
    { name: "schedules/s1", doctor: "d1", endsAt: "2026-12-11T12:00:00Z" },
  ]);
});

test("ошибка next не стирает загруженные items", async () => {
  let call = 0;
  const list = vi.fn(() => {
    call += 1;

    if (call === 1) {
      return Promise.resolve({ items: [{ name: "schedules/s1" }], nextPageToken: "next" });
    }

    return Promise.reject<SchedulePage>(new Error("boom"));
  });
  const model = createScheduleModel(createDomain(), { api: api(list) });
  const scope = fork();

  await allSettled(model.gate, { scope, params: { doctor: "d1" } });
  await allSettled(model.next, { scope });

  expect(scope.getState(model.$items)).toEqual([{ name: "schedules/s1" }]);
  expect(scope.getState(model.$error)).toBeInstanceOf(Error);
  expect(scope.getState(model.$pendings)).toEqual({});
});
