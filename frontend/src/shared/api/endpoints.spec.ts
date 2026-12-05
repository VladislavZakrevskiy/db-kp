import { expect, type Mock, test, vi } from "vitest";

import { createApi, resourceName } from "./endpoints";
import type { Transport } from "./transport";

function apiWith(request: Mock) {
  return createApi(request as unknown as Transport);
}

test("list passes query and signal", async () => {
  const request = vi.fn(async () => ({ items: [] }));
  const api = apiWith(request);
  const controller = new AbortController();

  await api.patients({ query: "Иван" }, controller.signal);

  expect(request).toHaveBeenCalledWith(
    "patients",
    { method: "GET", query: { query: "Иван" } },
    controller.signal,
  );
});

test("create passes body and signal", async () => {
  const request = vi.fn(async () => ({ name: "patients/p1" }));
  const api = apiWith(request);
  const controller = new AbortController();
  const body = { resource: { fullName: "Тест" } };

  await api.createPatient(body, controller.signal);

  expect(request).toHaveBeenCalledWith("patients", { method: "POST", body }, controller.signal);
});

test("command appends verb and encodes resource name", async () => {
  const request = vi.fn(async () => ({ name: "encounters/e1" }));
  const api = apiWith(request);
  const controller = new AbortController();

  await api.complete("encounters/e1", { etag: "1" }, controller.signal);

  expect(request).toHaveBeenCalledWith(
    "encounters/e1:complete",
    { method: "POST", body: { etag: "1" } },
    controller.signal,
  );
});

test("get appends suffix and keeps segments", async () => {
  const request = vi.fn(async () => ({ patient: "patients/p1" }));
  const api = apiWith(request);

  await api.chart("patients/p1");

  expect(request).toHaveBeenCalledWith("patients/p1/chart", { method: "GET" }, undefined);
});

test("delete passes query and signal", async () => {
  const request = vi.fn(async () => ({}));
  const api = apiWith(request);
  const controller = new AbortController();

  await api.deleteSchedule("schedules/s1", { etag: "2" }, controller.signal);

  expect(request).toHaveBeenCalledWith(
    "schedules/s1",
    { method: "DELETE", query: { etag: "2" } },
    controller.signal,
  );
});

test("resource name encodes each segment and rejects malformed names", () => {
  expect(resourceName("patients/p1")).toBe("patients/p1");
  expect(resourceName("results/uuid~2")).toBe("results/uuid~2");
  expect(() => resourceName("patients/a b")).toThrow("Некорректное имя объекта.");
  expect(() => resourceName("patients/a/b")).toThrow("Некорректное имя объекта.");
});
