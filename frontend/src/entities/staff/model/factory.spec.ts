import { allSettled, createDomain, fork } from "effector";
import { expect, test, vi } from "vitest";

import { createPromiseWithResolvers } from "../../../shared/effector/lib/promise-with-resolvers";
import type { StaffApi } from "../api/staff-api";
import type { StaffPage } from "../types";
import { createStaffModel } from "./factory";

function page(fullName: string): StaffPage {
  return { items: [{ name: `staff/${fullName}`, fullName, role: "doctor", active: true }] };
}

const api = (list: StaffApi["list"]): StaffApi => ({ list });

test("gate одного ключа при pending дедуплицируется", async () => {
  const response = createPromiseWithResolvers<StaffPage>();
  const list = vi.fn(() => response.promise);
  const model = createStaffModel(createDomain(), { api: api(list) });
  const scope = fork();

  const first = allSettled(model.gate, { scope, params: { role: "doctor" } });
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  const second = allSettled(model.gate, { scope, params: { role: "doctor" } });

  expect(list).toHaveBeenCalledTimes(1);

  response.resolve(page("Петров"));
  await Promise.all([first, second]);

  expect(scope.getState(model.$cache)).toEqual({ "doctor|": page("Петров") });
  expect(scope.getState(model.$pendings)).toEqual({});
});

test("ошибка не стирает кэш и попадает в errors", async () => {
  const responses = [
    Promise.resolve(page("Петров")),
    Promise.reject<StaffPage>(new Error("boom")),
  ];
  const list = vi.fn(
    () => responses.shift() ?? Promise.reject<StaffPage>(new Error("нет")),
  );
  const model = createStaffModel(createDomain(), { api: api(list) });
  const scope = fork();

  await allSettled(model.gate, { scope, params: { role: "doctor" } });
  await allSettled(model.gate, { scope, params: { role: "doctor" } });

  expect(scope.getState(model.$cache)).toEqual({ "doctor|": page("Петров") });
  expect(scope.getState(model.$errors)["doctor|"]).toBeInstanceOf(Error);
  expect(scope.getState(model.$pendings)).toEqual({});
});
