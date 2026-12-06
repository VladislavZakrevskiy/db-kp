import {allSettled, createDomain, fork} from "effector";
import {describe, expect, test, vi} from "vitest";

import {createPromiseWithResolvers} from "../../../shared/effector/lib/promise-with-resolvers";
import type {EncounterApi} from "../api/encounter-api";
import type {ClinicalRecord, Encounter, EncounterRecordPage} from "../types";
import {createEncounterModel} from "./factory";

const ENCOUNTER: Encounter = {
  name: "encounter/1",
  appointment: "appointment/1",
  responsibleDoctor: "staff/1",
  patient: "patient/1",
  openedAt: "2026-12-11T08:00:00Z",
  closedAt: null,
  etag: "1",
};

const RECORD: ClinicalRecord = {
  name: "record/1",
  encounter: "encounter/1",
  version: 1,
  author: "staff/1",
  createdAt: "2026-12-11T08:05:00Z",
  complaints: "Боль",
  history: null,
  examination: null,
  diagnosis: "ОРВИ",
  recommendations: null,
  correctionReason: null,
};

const EMPTY_RECORDS: EncounterRecordPage = {items: [], nextPageToken: null};

function makeApi(overrides: Partial<EncounterApi> = {}): EncounterApi {
  return {
    load: async () => ENCOUNTER,
    records: async () => EMPTY_RECORDS,
    prescriptions: async () => ({items: [], nextPageToken: null}),
    referrals: async () => ({items: [], nextPageToken: null}),
    ...overrides,
  };
}

function setup(api: EncounterApi) {
  const model = createEncounterModel(createDomain(), api);
  return {model, scope: fork()};
}

describe("encounter model", () => {
  test("повторный gate по pending-ключу не дублирует detail", async () => {
    const deferred = createPromiseWithResolvers<Encounter>();
    const load = vi.fn(async () => deferred.promise);
    const {model, scope} = setup(makeApi({load}));

    const first = allSettled(model.gate, {scope, params: "encounter/1"});
    await vi.waitFor(() => {
      expect(load).toHaveBeenCalledTimes(1);
    });

    const second = allSettled(model.gate, {scope, params: "encounter/1"});

    deferred.resolve(ENCOUNTER);
    await Promise.all([first, second]);

    expect(load).toHaveBeenCalledTimes(1);
    expect(scope.getState(model.detail.$cache)).toEqual({"encounter/1": ENCOUNTER});
    expect(scope.getState(model.detail.$pending)).toEqual({});
  });

  test("ошибка detail попадает в $errors по ключу и не стирает кэш", async () => {
    let call = 0;
    const load = vi.fn(async () => {
      call += 1;

      if (call === 1) {
        return ENCOUNTER;
      }

      throw new Error("boom");
    });
    const {model, scope} = setup(makeApi({load}));

    await allSettled(model.gate, {scope, params: "encounter/1"});
    await allSettled(model.detail.refresh, {scope, params: {name: "encounter/1"}});

    expect(scope.getState(model.detail.$cache)).toEqual({"encounter/1": ENCOUNTER});
    expect(scope.getState(model.detail.$errors)["encounter/1"]).toBeInstanceOf(Error);
    expect(scope.getState(model.detail.$pending)).toEqual({});
  });

  test("невалидное имя приёма не запускает чтения", async () => {
    const load = vi.fn(async () => ENCOUNTER);
    const records = vi.fn(async () => EMPTY_RECORDS);
    const {model, scope} = setup(makeApi({load, records}));

    await allSettled(model.gate, {scope, params: "not a resource"});

    expect(load).not.toHaveBeenCalled();
    expect(records).not.toHaveBeenCalled();
    expect(scope.getState(model.$name)).toBeNull();
  });

  test("списки читаются первым pageToken и заменяются следующим", async () => {
    const records = vi.fn(async (params: {pageToken: string | null}) =>
      params.pageToken === null
        ? {items: [RECORD], nextPageToken: "next"}
        : {items: [RECORD], nextPageToken: null},
    );
    const {model, scope} = setup(makeApi({records}));

    await allSettled(model.gate, {scope, params: "encounter/1"});
    expect(records).toHaveBeenCalledWith(
      {encounter: "encounter/1", pageToken: null},
      expect.any(AbortSignal),
    );

    await allSettled(model.records.refresh, {
      scope,
      params: {encounter: "encounter/1", pageToken: "next"},
    });

    expect(records).toHaveBeenLastCalledWith(
      {encounter: "encounter/1", pageToken: "next"},
      expect.any(AbortSignal),
    );
    expect(scope.getState(model.records.$cache)).toEqual({
      "encounter/1|": {items: [RECORD], nextPageToken: "next"},
      "encounter/1|next": {items: [RECORD], nextPageToken: null},
    });
  });
});
