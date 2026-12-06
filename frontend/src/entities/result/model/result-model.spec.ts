import {allSettled, createDomain, fork} from "effector";
import {describe, expect, test, vi} from "vitest";

import {createPromiseWithResolvers} from "../../../shared/effector/lib/promise-with-resolvers";
import type {ResultApi} from "../api/result-api";
import type {ClinicalResult, ResultPage, Review, ReviewPage} from "../types";
import {createResultModel} from "./factory";

function result(version: number): ClinicalResult {
  return {
    name: `result/${version}`,
    referral: "referral/1",
    version,
    author: "staff/1",
    enteredAt: "2026-12-11T10:00:00Z",
    performedAt: null,
    source: "Лаборатория",
    resultText: null,
    correctionReason: null,
  };
}

const REVIEW: Review = {
  name: "review/1",
  result: "result/1",
  version: 1,
  doctor: "staff/2",
  reviewedAt: "2026-12-11T11:00:00Z",
  conclusion: "Согласен",
  correctionReason: null,
};

const EMPTY_REVIEWS: ReviewPage = {items: [], nextPageToken: null};

function makeApi(overrides: Partial<ResultApi> = {}): ResultApi {
  return {
    versions: async () => ({items: [result(1)], nextPageToken: null}),
    reviews: async () => EMPTY_REVIEWS,
    ...overrides,
  };
}

function setup(api: ResultApi) {
  const model = createResultModel(createDomain(), api);
  return {model, scope: fork()};
}

describe("result model", () => {
  test("версии собираются по страницам и выбираются по номеру", async () => {
    const versions = vi.fn(async (params: {pageToken: string | null}) =>
      params.pageToken === null
        ? {items: [result(1)], nextPageToken: "page-2"}
        : {items: [result(3)], nextPageToken: null},
    );
    const {model, scope} = setup(makeApi({versions}));

    await allSettled(model.gate, {
      scope,
      params: {referral: "referral/1", version: null},
    });
    expect(scope.getState(model.$versions)?.map((item) => item.version)).toEqual([1]);
    expect(scope.getState(model.$current)?.version).toBe(1);

    await allSettled(model.results.refresh, {
      scope,
      params: {referral: "referral/1", pageToken: "page-2"},
    });
    expect(scope.getState(model.$versions)?.map((item) => item.version)).toEqual([3, 1]);
    expect(scope.getState(model.$current)?.version).toBe(3);

    await allSettled(model.gate, {
      scope,
      params: {referral: "referral/1", version: 1},
    });
    expect(scope.getState(model.$current)?.version).toBe(1);

    await allSettled(model.gate, {
      scope,
      params: {referral: "referral/1", version: 9},
    });
    expect(scope.getState(model.$current)).toBeNull();
  });

  test("пустая страница версий не оставляет current", async () => {
    const {model, scope} = setup(
      makeApi({versions: async () => ({items: [], nextPageToken: null})}),
    );

    await allSettled(model.gate, {
      scope,
      params: {referral: "referral/1", version: null},
    });

    expect(scope.getState(model.$versions)).toEqual([]);
    expect(scope.getState(model.$current)).toBeNull();
  });

  test("невалидная версия не меняет ключ и не читает список", async () => {
    const versions = vi.fn(async () => ({items: [result(1)], nextPageToken: null}));
    const {model, scope} = setup(makeApi({versions}));

    await allSettled(model.gate, {
      scope,
      params: {referral: "referral/1", version: 0},
    });

    expect(versions).not.toHaveBeenCalled();
    expect(scope.getState(model.$key)).toBeNull();
  });

  test("повторный gate по pending-ключу не дублирует чтение версий", async () => {
    const deferred = createPromiseWithResolvers<ResultPage>();
    const versions = vi.fn(async () => deferred.promise);
    const {model, scope} = setup(makeApi({versions}));

    const first = allSettled(model.gate, {
      scope,
      params: {referral: "referral/1", version: null},
    });

    await vi.waitFor(() => {
      expect(versions).toHaveBeenCalledTimes(1);
    });

    const second = allSettled(model.gate, {
      scope,
      params: {referral: "referral/1", version: null},
    });

    deferred.resolve({items: [result(1)], nextPageToken: null});
    await Promise.all([first, second]);

    expect(versions).toHaveBeenCalledTimes(1);
    expect(scope.getState(model.$current)?.version).toBe(1);
  });

  test("ошибка версий приходит по ключу направления", async () => {
    const versions = vi.fn(async () => {
      throw new Error("boom");
    });
    const {model, scope} = setup(makeApi({versions}));

    await allSettled(model.gate, {
      scope,
      params: {referral: "referral/1", version: null},
    });

    expect(scope.getState(model.results.$errors)["referral/1|"]).toBeInstanceOf(Error);
    expect(scope.getState(model.results.$cache)).toEqual({});
    expect(scope.getState(model.$versions)).toBeNull();
  });

  test("reset отменяет полёт версий без ошибки", async () => {
    let signal: AbortSignal | undefined;
    const versions = vi.fn((_params: unknown, requestSignal: AbortSignal) => {
      signal = requestSignal;
      const deferred = createPromiseWithResolvers<ResultPage>();
      requestSignal.addEventListener("abort", () => {
        deferred.reject(new DOMException("Запрос отменён", "AbortError"));
      });

      return deferred.promise;
    });
    const {model, scope} = setup(makeApi({versions}));

    const flight = allSettled(model.gate, {
      scope,
      params: {referral: "referral/1", version: null},
    });

    await vi.waitFor(() => {
      expect(signal).toBeDefined();
    });

    await allSettled(model.reset, {scope});
    await flight;

    expect(signal?.aborted).toBe(true);
    expect(scope.getState(model.results.$pending)).toEqual({});
    expect(scope.getState(model.results.$errors)).toEqual({});
  });

  test("заключения читаются по результату и сортируются по версии", async () => {
    const reviews = vi.fn(async () => ({items: [REVIEW], nextPageToken: null}));
    const {model, scope} = setup(makeApi({reviews}));

    await allSettled(model.reviewGate, {scope, params: "result/1"});

    expect(reviews).toHaveBeenCalledWith(
      {result: "result/1", pageToken: null},
      expect.any(AbortSignal),
    );
    expect(scope.getState(model.$reviews)).toEqual([REVIEW]);
  });
});
