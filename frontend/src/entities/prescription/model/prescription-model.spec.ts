import {allSettled, createDomain, fork} from "effector";
import {describe, expect, test, vi} from "vitest";

import {createPromiseWithResolvers} from "../../../shared/effector/lib/promise-with-resolvers";
import type {PrescriptionApi} from "../api/prescription-api";
import type {Prescription, PrescriptionPage} from "../types";
import {createPrescriptionModel} from "./factory";

const PRESCRIPTION: Prescription = {
  name: "prescription/1",
  encounter: "encounter/1",
  author: "staff/1",
  createdAt: "2026-12-11T09:00:00Z",
  text: "Покой",
  cancelledAt: null,
  cancelReason: null,
  etag: "3",
};

const PAGE: PrescriptionPage = {items: [PRESCRIPTION], nextPageToken: null};

function makeApi(overrides: Partial<PrescriptionApi> = {}): PrescriptionApi {
  return {
    list: async () => PAGE,
    ...overrides,
  };
}

function setup(api: PrescriptionApi) {
  const model = createPrescriptionModel(createDomain(), api);
  return {model, scope: fork()};
}

describe("prescription model", () => {
  test("reset отменяет полёт и не пишет abort в ошибки", async () => {
    let signal: AbortSignal | undefined;
    const list = vi.fn((_params: unknown, requestSignal: AbortSignal) => {
      signal = requestSignal;
      const deferred = createPromiseWithResolvers<PrescriptionPage>();
      requestSignal.addEventListener("abort", () => {
        deferred.reject(new DOMException("Запрос отменён", "AbortError"));
      });

      return deferred.promise;
    });
    const {model, scope} = setup(makeApi({list}));

    const flight = allSettled(model.gate, {scope, params: "encounter/1"});
    await vi.waitFor(() => {
      expect(signal).toBeDefined();
    });

    await allSettled(model.reset, {scope});
    await flight;

    expect(signal?.aborted).toBe(true);
    expect(scope.getState(model.list.$pending)).toEqual({});
    expect(scope.getState(model.list.$errors)).toEqual({});
    expect(scope.getState(model.list.$cache)).toEqual({});
  });

  test("деталь выбирается из загруженной страницы", async () => {
    const {model, scope} = setup(makeApi());

    await allSettled(model.gate, {scope, params: "encounter/1"});
    await allSettled(model.select, {scope, params: "prescription/1"});

    expect(scope.getState(model.$byName)).toEqual({"prescription/1": PRESCRIPTION});
    expect(scope.getState(model.$selected)).toEqual(PRESCRIPTION);

    await allSettled(model.select, {scope, params: "prescription/2"});
    expect(scope.getState(model.$selected)).toBeNull();
  });

  test("невалидное имя не меняет выбранное назначение", async () => {
    const {model, scope} = setup(makeApi());

    await allSettled(model.gate, {scope, params: "encounter/1"});
    await allSettled(model.select, {scope, params: "prescription/1"});
    await allSettled(model.select, {scope, params: "not a resource"});

    expect(scope.getState(model.$selectedName)).toBe("prescription/1");
    expect(scope.getState(model.$selected)).toEqual(PRESCRIPTION);
  });

  test("ошибка списка приходит по ключу приёма", async () => {
    const list = vi.fn(async () => {
      throw new Error("boom");
    });
    const {model, scope} = setup(makeApi({list}));

    await allSettled(model.gate, {scope, params: "encounter/1"});

    expect(scope.getState(model.list.$errors)["encounter/1|"]).toBeInstanceOf(Error);
    expect(scope.getState(model.list.$cache)).toEqual({});
    expect(scope.getState(model.$byName)).toBeNull();
  });
});
