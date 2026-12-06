import {allSettled, createDomain, fork} from "effector";
import {describe, expect, test, vi} from "vitest";

import type {ResultPage} from "../../result";
import type {ReferralApi} from "../api/referral-api";
import type {Referral} from "../types";
import {createReferralModel} from "./factory";

const REFERRAL: Referral = {
  name: "referral/1",
  encounter: "encounter/1",
  responsibleDoctor: "staff/1",
  author: "staff/1",
  createdAt: "2026-12-11T09:10:00Z",
  study: "МРТ",
  cancelledAt: null,
  cancelReason: null,
  etag: "1",
};

const RESULTS: ResultPage = {
  items: [
    {
      name: "result/1",
      referral: "referral/1",
      version: 1,
      author: "staff/1",
      enteredAt: "2026-12-11T10:00:00Z",
      performedAt: null,
      source: "Лаборатория",
      resultText: null,
      correctionReason: null,
    },
  ],
  nextPageToken: null,
};

function makeApi(overrides: Partial<ReferralApi> = {}): ReferralApi {
  return {
    load: async () => REFERRAL,
    results: async () => RESULTS,
    ...overrides,
  };
}

function setup(api: ReferralApi) {
  const model = createReferralModel(createDomain(), api);
  return {model, scope: fork()};
}

describe("referral model", () => {
  test("gate читает detail и результаты направления", async () => {
    const load = vi.fn(async () => REFERRAL);
    const results = vi.fn(async () => RESULTS);
    const {model, scope} = setup(makeApi({load, results}));

    await allSettled(model.gate, {scope, params: "referral/1"});

    expect(load).toHaveBeenCalledWith("referral/1", expect.any(AbortSignal));
    expect(results).toHaveBeenCalledWith(
      {referral: "referral/1", pageToken: null},
      expect.any(AbortSignal),
    );
    expect(scope.getState(model.$referral)).toEqual(REFERRAL);
    expect(scope.getState(model.$results)).toEqual(RESULTS.items);
  });

  test("следующая страница результатов приходит по pageToken", async () => {
    const results = vi.fn(async (params: {pageToken: string | null}) =>
      params.pageToken === null ? {...RESULTS, nextPageToken: "next"} : RESULTS,
    );
    const {model, scope} = setup(makeApi({results}));

    await allSettled(model.gate, {scope, params: "referral/1"});
    await allSettled(model.results.refresh, {
      scope,
      params: {referral: "referral/1", pageToken: "next"},
    });

    expect(results).toHaveBeenLastCalledWith(
      {referral: "referral/1", pageToken: "next"},
      expect.any(AbortSignal),
    );
    expect(scope.getState(model.$results)).toEqual(RESULTS.items);
  });

  test("ошибка списка результатов не стирает detail", async () => {
    const results = vi.fn(async () => {
      throw new Error("boom");
    });
    const {model, scope} = setup(makeApi({results}));

    await allSettled(model.gate, {scope, params: "referral/1"});

    expect(scope.getState(model.$referral)).toEqual(REFERRAL);
    expect(scope.getState(model.results.$errors)["referral/1|"]).toBeInstanceOf(Error);
    expect(scope.getState(model.$results)).toBeNull();
  });

  test("невалидный id не запускает чтения", async () => {
    const load = vi.fn(async () => REFERRAL);
    const {model, scope} = setup(makeApi({load}));

    await allSettled(model.gate, {scope, params: ""});

    expect(load).not.toHaveBeenCalled();
    expect(scope.getState(model.$name)).toBeNull();
  });
});
