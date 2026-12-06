import { allSettled, createDomain, fork } from "effector";
import { expect, test, vi } from "vitest";

import { createPromiseWithResolvers } from "../../../shared/effector/lib/promise-with-resolvers";
import type { AppointmentApi } from "../api/appointment-api";
import type { AppointmentPage } from "../types";
import { createAppointmentModel } from "./factory";

function page(...names: string[]): AppointmentPage {
  return {
    items: names.map((name) => ({ name: `appointments/${name}`, status: "booked" })),
  };
}

const api = (list: AppointmentApi["list"]): AppointmentApi => ({ list });

test("soft reset держит старые items до ответа и заменяет их", async () => {
  const response = createPromiseWithResolvers<AppointmentPage>();
  let call = 0;
  const list = vi.fn(() => {
    call += 1;
    return call === 1 ? Promise.resolve(page("a1")) : response.promise;
  });
  const model = createAppointmentModel(createDomain(), { api: api(list) });
  const scope = fork();

  await allSettled(model.gate, { scope, params: { doctor: "d1" } });
  const pending = allSettled(model.gate, { scope, params: { doctor: "d2" } });
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));

  expect(scope.getState(model.$items)).toEqual(page("a1").items);
  expect(scope.getState(model.$isPending)).toBe(true);

  response.resolve(page("a2"));
  await pending;

  expect(scope.getState(model.$items)).toEqual(page("a2").items);
});

test("update и remove правят строки по ключу", async () => {
  const list = vi.fn(() => Promise.resolve(page("a1", "a2")));
  const model = createAppointmentModel(createDomain(), { api: api(list) });
  const scope = fork();

  await allSettled(model.gate, { scope, params: { doctor: "d1" } });
  await allSettled(model.update, {
    scope,
    params: { key: "appointments/a1", item: { status: "completed" } },
  });
  await allSettled(model.remove, { scope, params: "appointments/a2" });

  expect(scope.getState(model.$items)).toEqual([
    { name: "appointments/a1", status: "completed" },
  ]);
});

test("next во время загрузки не дублирует запрос", async () => {
  const response = createPromiseWithResolvers<AppointmentPage>();
  let call = 0;
  const list = vi.fn(() => {
    call += 1;

    if (call === 1) {
      return Promise.resolve({ items: [{ name: "appointments/a1" }], nextPageToken: "next" });
    }

    return response.promise;
  });
  const model = createAppointmentModel(createDomain(), { api: api(list) });
  const scope = fork();

  await allSettled(model.gate, { scope, params: { doctor: "d1" } });
  const firstNext = allSettled(model.next, { scope });
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  const secondNext = allSettled(model.next, { scope });

  expect(list).toHaveBeenCalledTimes(2);

  response.resolve(page("a2"));
  await Promise.all([firstNext, secondNext]);

  expect(scope.getState(model.$items)).toEqual([
    { name: "appointments/a1" },
    { name: "appointments/a2", status: "booked" },
  ]);
});

test("ошибка next не стирает загруженные items", async () => {
  let call = 0;
  const list = vi.fn(() => {
    call += 1;

    if (call === 1) {
      return Promise.resolve({ items: [{ name: "appointments/a1" }], nextPageToken: "next" });
    }

    return Promise.reject<AppointmentPage>(new Error("boom"));
  });
  const model = createAppointmentModel(createDomain(), { api: api(list) });
  const scope = fork();

  await allSettled(model.gate, { scope, params: { doctor: "d1" } });
  await allSettled(model.next, { scope });

  expect(scope.getState(model.$items)).toEqual([{ name: "appointments/a1" }]);
  expect(scope.getState(model.$error)).toBeInstanceOf(Error);
  expect(scope.getState(model.$pendings)).toEqual({});
});
