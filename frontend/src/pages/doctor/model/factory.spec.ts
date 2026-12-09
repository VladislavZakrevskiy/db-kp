import { allSettled, createDomain, fork } from "effector";
import { expect, test, vi } from "vitest";

import type { AppointmentApi } from "../../../entities/appointment";
import { BOOKED } from "../../../entities/appointment/ui/appointment-status";
import type { EncounterApi } from "../../../entities/encounter";
import type { ReferralApi } from "../../../entities/referral";
import type { ResultApi } from "../../../entities/result";
import type { EncounterCommands } from "../../../features/encounter/model";
import type { ResultsCommands } from "../../../features/results/model";
import {
  analyticsRefreshed,
  resultCreated,
  sessionChanged,
} from "../../../shared/contracts";
import { createDoctorPageModel, type DoctorPageDeps } from "./factory";

const unusedCommand = async (): Promise<never> => {
  throw new Error("команда в тесте не вызывается");
};

function deps(): DoctorPageDeps {
  const appointments: AppointmentApi = {
    list: vi.fn(async () => ({
      items: [{ name: "appointments/a1", status: BOOKED }],
    })),
  };
  const encounter: EncounterApi = {
    load: vi.fn(async (name) => ({
      name,
      appointment: null,
      responsibleDoctor: "staff/d1",
      patient: null,
      openedAt: null,
      closedAt: null,
      etag: null,
    })),
    records: vi.fn(async () => ({ items: [], nextPageToken: null })),
    prescriptions: vi.fn(async () => ({ items: [], nextPageToken: null })),
    referrals: vi.fn(async () => ({ items: [], nextPageToken: null })),
  };
  const referral: ReferralApi = {
    load: vi.fn(async (name) => ({
      name,
      encounter: null,
      responsibleDoctor: "staff/d1",
      author: null,
      createdAt: null,
      study: null,
      cancelledAt: null,
      cancelReason: null,
      etag: null,
    })),
    results: vi.fn(async () => ({ items: [], nextPageToken: null })),
  };
  const result: ResultApi = {
    versions: vi.fn(async () => ({ items: [], nextPageToken: null })),
    reviews: vi.fn(async () => ({ items: [], nextPageToken: null })),
  };
  const encounterCommands: EncounterCommands = {
    start: unusedCommand,
    saveRecord: unusedCommand,
    complete: unusedCommand,
    createPrescription: unusedCommand,
    cancelPrescription: unusedCommand,
    createReferral: unusedCommand,
    cancelReferral: unusedCommand,
  };
  const resultsCommands: ResultsCommands = {
    createResult: unusedCommand,
    createReview: unusedCommand,
  };

  return {
    appointments,
    encounter,
    referral,
    result,
    encounterCommands,
    resultsCommands,
  };
}

test("gate грузит записи, выбор направления читает направление и версии результата", async () => {
  const calls = deps();
  const page = createDoctorPageModel(createDomain(), calls);
  const scope = fork();

  await allSettled(page.gate, {
    scope,
    params: { doctor: "staff/d1", date: "2026-01-05" },
  });
  expect(scope.getState(page.appointments.$items)).toHaveLength(1);

  await allSettled(page.openReferral, {
    scope,
    params: { name: "referrals/r1", version: null },
  });

  expect(calls.referral.load).toHaveBeenCalledWith(
    "referrals/r1",
    expect.any(AbortSignal),
  );
  expect(calls.result.versions).toHaveBeenCalledWith(
    { referral: "referrals/r1", pageToken: null },
    expect.any(AbortSignal),
  );
  expect(scope.getState(page.$selectedReferralName)).toBe("referrals/r1");
});

test("resultCreated перечитывает направление и версии результата", async () => {
  const calls = deps();
  const page = createDoctorPageModel(createDomain(), calls);
  const scope = fork();

  await allSettled(page.openReferral, {
    scope,
    params: { name: "referrals/r1", version: null },
  });
  await allSettled(resultCreated, { scope, params: { name: "results/r1" } });

  expect(calls.referral.load).toHaveBeenCalledTimes(2);
  expect(calls.result.versions).toHaveBeenCalledTimes(2);
});

test("sessionChanged сбрасывает выбор и записи врача", async () => {
  const page = createDoctorPageModel(createDomain(), deps());
  const scope = fork();

  await allSettled(page.gate, {
    scope,
    params: { doctor: "staff/d1", date: "2026-01-05" },
  });
  await allSettled(page.selectEncounter, {
    scope,
    params: "encounters/e1",
  });
  await allSettled(sessionChanged, { scope });

  expect(scope.getState(page.$filter).doctor).toBe("");
  expect(scope.getState(page.$selectedEncounterName)).toBeNull();
  expect(scope.getState(page.appointments.$items)).toBeNull();
});

test("события FE-09 увеличивают ревизию рабочего места врача", async () => {
  const page = createDoctorPageModel(createDomain(), deps());
  const scope = fork();
  const start = scope.getState(page.$revision);

  await allSettled(analyticsRefreshed, { scope, params: {} });
  await allSettled(resultCreated, { scope, params: { name: "results/r1" } });
  expect(scope.getState(page.$revision)).toBe(start + 2);

  await allSettled(page.touch, { scope });
  expect(scope.getState(page.$revision)).toBe(start + 3);
});
