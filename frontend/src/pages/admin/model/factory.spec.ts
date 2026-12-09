import { allSettled, createDomain, fork } from "effector";
import { expect, test, vi } from "vitest";

import type { StaffApi } from "../../../entities/staff";
import type { AnalyticsCommands } from "../../../features/analytics";
import type { StaffCommands } from "../../../features/staff";
import type { TransferCommands } from "../../../features/transfer";
import {
  analyticsRefreshed,
  sessionChanged,
  staffChanged,
} from "../../../shared/contracts";
import { type AdminPageDeps,createAdminPageModel } from "./factory";

const unusedCommand = async (): Promise<never> => {
  throw new Error("команда в тесте не вызывается");
};

function deps(): AdminPageDeps {
  const staff: StaffApi = {
    list: vi.fn(async () => ({
      items: [{ name: "staff/d1", fullName: "Врач", role: "doctor" }],
    })),
  };
  const staffCommands: StaffCommands = {
    create: unusedCommand,
    update: unusedCommand,
    disable: unusedCommand,
  };
  const transferCommands: TransferCommands = {
    encounter: unusedCommand,
    referral: unusedCommand,
  };
  const analyticsCommands: AnalyticsCommands = { publish: unusedCommand };
  return { staff, staffCommands, transferCommands, analyticsCommands };
}

test("gate задаёт фильтр реестра, staffChanged перечитывает сотрудников", async () => {
  const calls = deps();
  const page = createAdminPageModel(createDomain(), calls);
  const scope = fork();

  await allSettled(page.gate, { scope, params: { role: "doctor" } });
  expect(scope.getState(page.$filter)).toEqual({ role: "doctor" });
  expect(scope.getState(page.staff.$cache)).not.toEqual({});

  await allSettled(staffChanged, { scope, params: { name: "staff/d2" } });
  expect(calls.staff.list).toHaveBeenCalledTimes(2);
});

test("выбранный сотрудник живёт в модели и сбрасывается по sessionChanged", async () => {
  const page = createAdminPageModel(createDomain(), deps());
  const scope = fork();

  await allSettled(page.gate, { scope, params: {} });
  await allSettled(page.selectStaff, {
    scope,
    params: { name: "staff/d1", fullName: "Врач", role: "doctor" },
  });

  expect(scope.getState(page.$selectedStaff)).toMatchObject({
    fullName: "Врач",
  });

  await allSettled(sessionChanged, { scope });

  expect(scope.getState(page.$filter)).toBeNull();
  expect(scope.getState(page.$selectedStaffName)).toBeNull();
});

test("события FE-09 увеличивают ревизию администратора", async () => {
  const page = createAdminPageModel(createDomain(), deps());
  const scope = fork();
  const start = scope.getState(page.$revision);

  await allSettled(analyticsRefreshed, { scope, params: {} });
  expect(scope.getState(page.$revision)).toBe(start + 1);

  await allSettled(page.touch, { scope });
  expect(scope.getState(page.$revision)).toBe(start + 2);
});
