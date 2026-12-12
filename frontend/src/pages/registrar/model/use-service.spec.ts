import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useService } from "./use-service";

afterEach(() => vi.unstubAllGlobals());

it("запрашивает курс по карте, связывает врача по ключу, не применяет изменённую цену без согласия", async () => {
  const patient = { name: "patients/24d0ed08-255e-41bc-916a-393f2503363b" };
  const date = "2030-01-21";
  const startsAt = `${date}T06:10:00Z`;
  const endsAt = `${date}T07:10:00Z`;
  const staff = { name: "staff/1", fullName: "Орлов", specialty: "ЛОР" };
  const step = {
    name: "steps/1",
    ordinal: 1,
    status: "AVAILABLE",
    etag: "5",
    window: { startsAt, endsAt },
  };
  const terms = {
    service: { code: "TEST", requiresReferral: true },
    price: { durationMinutes: 45, priceKopecks: "10000" },
    version: "v1",
  };
  const updated = { ...terms, price: { ...terms.price, priceKopecks: "15000" }, version: "v2" };
  const fetch = vi.fn(async (path: string) => {
    const url = new URL(path, "https://clinic.test");
    switch (url.pathname) {
      case "/v1/courses":
        return Response.json({
          items:
            url.searchParams.get("patient") === patient.name
              ? [{ code: "TEST", status: "ACTIVE", steps: [step] }]
              : [],
        });
      case "/v1/services":
        return Response.json({ items: [terms] });
      case "/v1/public/availability":
        return Response.json({ items: [{ ...staff, publicKey: "key", startsAt: [] }] });
      case "/v1/services/TEST/availability":
        return Response.json({
          terms: updated,
          items: [{ publicKey: "key", specialty: staff.specialty, startsAt: [startsAt] }],
        });
      default:
        throw new Error(path);
    }
  });
  vi.stubGlobal("fetch", fetch);
  const { result, rerender } = renderHook(
    (name: string) =>
      useService({
        date,
        patient: { name },
        revision: 0,
        doctors: [staff],
        schedules: [{ name: "schedules/1", doctor: staff.name, startsAt, endsAt }],
        visits: [],
      }),
    { initialProps: patient.name },
  );
  expect(result.current.option).toBeUndefined();
  expect(result.current.valid({ schedule: "schedules/1", start: "09:12", end: "09:34" })).toBe(
    true,
  );
  act(() => result.current.select({ code: "TEST", step: step.name, accepted: terms }));
  await waitFor(() => expect(result.current.previous).toEqual(terms));
  expect(result.current.option).toBeUndefined();
  act(() => result.current.select({ code: "TEST", step: step.name, accepted: updated }));
  await waitFor(() =>
    expect(result.current.option).toEqual({
      code: "TEST",
      version: "v2",
      step: step.name,
      stepEtag: "5",
    }),
  );
  expect(result.current.slots?.[0]?.time).toBe("09:10");
  rerender("patients/another");
  expect(result.current.option).toBeUndefined();
  await waitFor(() => expect(result.current.error).toContain("Шаг недоступен"));
  expect(result.current.slots).toEqual([]);
});

it("перенос использует только старые условия и старты выбранной записи, обычная бронь остаётся ручной", async () => {
  const date = "2030-01-21";
  const doctor = { name: "staff/1", fullName: "Орлов", specialty: "ЛОР" };
  const startsAt = `${date}T06:10:00Z`;
  const price = { durationMinutes: 45, priceKopecks: "10000", currency: "RUB" };
  const service = { code: "TEST", version: "v1", ...price };
  const original = {
    name: "appointments/1",
    status: "BOOKED",
    doctor: doctor.name,
    startsAt,
    endsAt: `${date}T06:55:00Z`,
    service,
  };
  const schedule = {
    name: "schedules/1",
    doctor: doctor.name,
    startsAt,
    endsAt: `${date}T08:10:00Z`,
  };
  const draft = { schedule: schedule.name, start: `${date}T09:25`, end: `${date}T10:10` };
  const fetch = vi.fn(async (path: string) => {
    const changed = path === `/v1/appointments/2/availability?date=${date}`;
    return Response.json({
      terms: {
        service: { code: service.code },
        version: service.version,
        price: changed ? { ...price, priceKopecks: "20000" } : price,
      },
      items: [{ ...doctor, startsAt: [startsAt, `${date}T06:25:00Z`] }],
    });
  });
  vi.stubGlobal("fetch", fetch);
  const { result, rerender } = renderHook(
    (name: string) => {
      const target = {
        ...original,
        name,
        service: name === "appointments/legacy" ? undefined : service,
      };
      return useService({
        date,
        revision: 0,
        target,
        doctors: [doctor],
        schedules: [schedule],
        visits: [target],
      });
    },
    { initialProps: original.name },
  );
  await waitFor(() => expect(result.current.valid(draft)).toBe(true));
  expect(fetch).toHaveBeenCalledWith(
    `/v1/appointments/1/availability?date=${date}`,
    expect.objectContaining({ method: "GET" }),
  );
  expect(result.current.slots?.map((s) => s.time)).toEqual(["09:25"]);
  expect(result.current.valid({ ...draft, end: `${date}T09:55` })).toBe(false);
  expect(result.current.valid({ ...draft, start: `${date}T09:40`, end: `${date}T10:25` })).toBe(
    false,
  );
  expect(result.current.option).toBeUndefined();

  rerender("appointments/2");
  expect(result.current.valid(draft)).toBe(false);
  await waitFor(() => expect(result.current.error).toContain("не совпадают"));
  expect(result.current.snapshot?.priceKopecks).toBe("10000");
  expect(result.current.slots).toEqual([]);

  rerender("appointments/legacy");
  expect(result.current.slots).toBeUndefined();
  expect(result.current.valid({ ...draft, start: `${date}T09:12` })).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});
