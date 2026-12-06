import { allSettled, createDomain, fork } from "effector";
import { expect, test, vi } from "vitest";

import { createPromiseWithResolvers } from "../../../shared/effector/lib/promise-with-resolvers";
import type { PatientApi } from "../api/patient-api";
import type { PatientPage, PatientQuery } from "../types";
import { createPatientModel } from "./factory";

function page(fullName: string): PatientPage {
  return { items: [{ name: `patients/${fullName}`, fullName }] };
}

const api = (list: PatientApi["list"]): PatientApi => ({ list });

test("gate одного ключа при pending дедуплицируется", async () => {
  const response = createPromiseWithResolvers<PatientPage>();
  const list = vi.fn(() => response.promise);
  const model = createPatientModel(createDomain(), { api: api(list) });
  const scope = fork();

  const first = allSettled(model.gate, { scope, params: { query: "иванов" } });
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  const second = allSettled(model.gate, { scope, params: { query: "иванов" } });

  expect(list).toHaveBeenCalledTimes(1);

  response.resolve(page("Иванов"));
  await Promise.all([first, second]);

  expect(scope.getState(model.$cache)).toEqual({ "иванов||": page("Иванов") });
  expect(scope.getState(model.$pendings)).toEqual({});
});

test("новый gate отменяет предыдущий запрос", async () => {
  const signals: AbortSignal[] = [];
  const list = vi.fn((query: PatientQuery, signal?: AbortSignal) => {
    if (signal) {signals.push(signal);}

    if (query.query === "старый") {
      const pending = createPromiseWithResolvers<PatientPage>();
      signal?.addEventListener("abort", () =>
        pending.reject(new DOMException("aborted", "AbortError")),
      );

      return pending.promise;
    }

    return Promise.resolve(page("Новый"));
  });
  const model = createPatientModel(createDomain(), { api: api(list) });
  const scope = fork();

  const first = allSettled(model.gate, { scope, params: { query: "старый" } });
  await vi.waitFor(() => expect(signals).toHaveLength(1));
  const second = allSettled(model.gate, { scope, params: { query: "новый" } });
  await Promise.all([first, second]);

  expect(signals[0]?.aborted).toBe(true);
  expect(scope.getState(model.$cache)).toEqual({ "новый||": page("Новый") });
  expect(scope.getState(model.$errors)).toEqual({});
});

test("ошибка не стирает кэш и попадает в errors", async () => {
  const responses = [
    Promise.resolve(page("Иванов")),
    Promise.reject<PatientPage>(new Error("boom")),
  ];
  const list = vi.fn(
    () => responses.shift() ?? Promise.reject<PatientPage>(new Error("нет")),
  );
  const model = createPatientModel(createDomain(), { api: api(list) });
  const scope = fork();

  await allSettled(model.gate, { scope, params: { query: "иванов" } });
  await allSettled(model.gate, { scope, params: { query: "иванов" } });

  expect(scope.getState(model.$cache)).toEqual({ "иванов||": page("Иванов") });
  expect(scope.getState(model.$errors)["иванов||"]).toBeInstanceOf(Error);
  expect(scope.getState(model.$pendings)).toEqual({});
});
