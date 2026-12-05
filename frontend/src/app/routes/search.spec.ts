import { describe, expect, test } from "vitest";

import {
  adminSearch,
  calendarDay,
  doctorSearch,
  loginSearch,
  registrarSearch,
  resourceName,
} from "./search";

describe("calendarDay", () => {
  test("принимает реальные даты и отвергает выдуманные", () => {
    expect(calendarDay("2026-12-20")).toBe("2026-12-20");
    expect(calendarDay("2024-02-29")).toBe("2024-02-29");
    expect(calendarDay("2026-02-29")).toBeUndefined();
    expect(calendarDay("2026-13-01")).toBeUndefined();
    expect(calendarDay("20.12.2026")).toBeUndefined();
    expect(calendarDay(20261220)).toBeUndefined();
  });
});

describe("registrarSearch", () => {
  test("F5: дата из URL сохраняется, неизвестные параметры не размножаются", () => {
    expect(
      registrarSearch({ date: "2026-12-20", utm_source: "mail", junk: "1" }),
    ).toEqual({ date: "2026-12-20" });
  });

  test("невалидная дата отбрасывается, а не уходит в запрос", () => {
    expect(registrarSearch({ date: "2026-02-31" })).toEqual({});
  });

  test("фильтр врача принимает имя ресурса API", () => {
    expect(registrarSearch({ doctor: "staff/d1" })).toEqual({
      doctor: "staff/d1",
    });
    expect(registrarSearch({ doctor: "bad name" })).toEqual({});
  });
});

describe("doctorSearch", () => {
  test("F5: клинический контекст живёт в search и канонизируется", () => {
    expect(
      doctorSearch({
        date: "2026-12-20",
        encounter: "encounters/e1",
        patient: "patients/p1",
        referral: "referrals/r1",
        tab: "analytics",
      }),
    ).toEqual({
      date: "2026-12-20",
      encounter: "encounters/e1",
      patient: "patients/p1",
      referral: "referrals/r1",
    });
  });

  test("мусор в контексте не попадает в typed search", () => {
    expect(
      doctorSearch({
        date: "2026-99-99",
        encounter: "",
        patient: "p 1",
        referral: "..",
      }),
    ).toEqual({});
  });
});

describe("loginSearch", () => {
  test("next — только внутренний путь", () => {
    expect(loginSearch({ next: "/doctor?date=2026-12-20" })).toEqual({
      next: "/doctor?date=2026-12-20",
    });
    expect(loginSearch({ next: "//evil.example/login" })).toEqual({});
    expect(loginSearch({ next: "https://evil.example/" })).toEqual({});
    expect(loginSearch({ next: "/login?next=/doctor" })).toEqual({});
    expect(loginSearch({ other: "1" })).toEqual({});
  });
});

describe("adminSearch", () => {
  test("таб канонизируется без неизвестных ключей", () => {
    expect(adminSearch({ tab: "analytics", junk: "1" })).toEqual({
      tab: "analytics",
    });
    expect(adminSearch({ tab: "unknown" })).toEqual({ tab: "management" });
    expect(adminSearch({})).toEqual({ tab: "management" });
  });
});

describe("resourceName", () => {
  test("пустые и опасные значения не проходят", () => {
    expect(resourceName("staff/d1")).toBe("staff/d1");
    expect(resourceName("")).toBeUndefined();
    expect(resourceName(" leading")).toBeUndefined();
    expect(resourceName("../etc")).toBeUndefined();
    expect(resourceName("a".repeat(129))).toBeUndefined();
  });
});
