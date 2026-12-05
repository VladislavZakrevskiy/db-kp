import { expect, test, vi } from "vitest";

import { ApiError } from "./errors";
import {
  createTransport,
  type FetchLike,
  type Transport,
  type TransportDeps,
} from "./transport";

function transportWith(overrides: Partial<TransportDeps>): Transport {
  return createTransport({
    getToken: () => null,
    onUnauthorized: () => undefined,
    fetchImpl: vi.fn(),
    ...overrides,
  });
}

test("network failure → ApiError(kind=network)", async () => {
  const request = transportWith({
    fetchImpl: vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }),
  });

  await expect(request("patients", { method: "GET" })).rejects.toMatchObject({
    kind: "network",
    code: 14,
  });
});

test("timeout → ApiError(kind=timeout)", async () => {
  const hangingFetch: FetchLike = (_input, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  const request = transportWith({ fetchImpl: hangingFetch, timeoutMs: 10 });

  await expect(request("patients", { method: "GET" })).rejects.toMatchObject({
    kind: "timeout",
    code: 14,
  });
});

test("caller abort → ApiError(kind=aborted)", async () => {
  const hangingFetch: FetchLike = (_input, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  const request = transportWith({ fetchImpl: hangingFetch, timeoutMs: 1_000 });
  const controller = new AbortController();

  const pending = request("patients", { method: "GET" }, controller.signal);
  controller.abort();

  await expect(pending).rejects.toMatchObject({ kind: "aborted" });
});

test("401 calls onUnauthorized once and keeps rpc code", async () => {
  const onUnauthorized = vi.fn();
  const request = transportWith({
    getToken: () => "token-1",
    onUnauthorized,
    fetchImpl: vi.fn(
      async () =>
        new Response(JSON.stringify({ code: 16, message: "expired" }), {
          status: 401,
          headers: { "content-type": "application/json", "x-request-id": "req-1" },
        }),
    ),
  });

  await expect(request("patients", { method: "GET" })).rejects.toMatchObject({
    kind: "http",
    code: 16,
    requestId: "req-1",
  });
  expect(onUnauthorized).toHaveBeenCalledTimes(1);
});

test("401 after token change does not log out the new session", async () => {
  const onUnauthorized = vi.fn();
  const getToken = vi.fn().mockReturnValueOnce("token-1").mockReturnValue("token-2");
  const request = transportWith({
    getToken,
    onUnauthorized,
    fetchImpl: vi.fn(
      async () =>
        new Response(JSON.stringify({ code: 16 }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
    ),
  });

  await expect(request("patients", { method: "GET" })).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(onUnauthorized).not.toHaveBeenCalled();
});

test("204 resolves undefined", async () => {
  const request = transportWith({
    fetchImpl: vi.fn(async () => new Response(null, { status: 204 })),
  });

  await expect(request("patients", { method: "DELETE" })).resolves.toBeUndefined();
});

test("query is encoded and empty values are skipped", async () => {
  const fetchImpl = vi.fn(
    async () => new Response(JSON.stringify({ items: [] }), { status: 200 }),
  );
  const request = transportWith({ fetchImpl });

  await request("patients", {
    method: "GET",
    query: { query: "Иван", skip: undefined, empty: "" },
  });

  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(fetchImpl).toHaveBeenCalledWith(
    "/v1/patients?query=%D0%98%D0%B2%D0%B0%D0%BD",
    expect.objectContaining({ method: "GET" }),
  );
});

test("api error carries kind and code", () => {
  const error = new ApiError("http", 7, "Нет прав", "req-2");

  expect(error).toBeInstanceOf(Error);
  expect(error.kind).toBe("http");
  expect(error.code).toBe(7);
  expect(error.requestId).toBe("req-2");
});
