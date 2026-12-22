import { isNotFound, isRedirect } from "@tanstack/react-router";
import { expect, test } from "vitest";

import { requireAccess, resolveAccess } from "../auth";
import { openDoctorEntity } from "./doctor-entity";

import type { Session } from "../../shared/lib";

const registrar: Session = {
  token: "token-registrar",
  staff: { name: "staff/r1", fullName: "Регистратор", role: "registrar" },
};

const doctor: Session = {
  token: "token-doctor",
  staff: { name: "staff/d1", fullName: "Врач", role: "doctor" },
};

function catchRedirect(fn: () => void) {
  try {
    fn();
  } catch (error) {
    if (isRedirect(error)) return error;
    throw error;
  }

  throw new Error("Ожидался redirect");
}

test("гость получает /login с внутренним next", () => {
  expect(resolveAccess(null, "doctor", "/doctor?date=2026-12-20")).toEqual({
    allowed: false,
    to: "/login",
    next: "/doctor?date=2026-12-20",
  });
});

test("внешний next отбрасывается", () => {
  expect(resolveAccess(null, "doctor", "//evil.example/doctor")).toEqual({
    allowed: false,
    to: "/login",
  });
});

test("чужая роль получает /forbidden, своя — доступ", () => {
  expect(resolveAccess(registrar, "doctor", "/doctor")).toEqual({
    allowed: false,
    to: "/forbidden",
  });
  expect(resolveAccess(doctor, "doctor", "/doctor")).toEqual({ allowed: true });
});

test("маршрут без роли требует только сессию", () => {
  expect(resolveAccess(registrar, undefined, "/cabinet")).toEqual({
    allowed: true,
  });
  expect(resolveAccess(null, undefined, "/cabinet")).toEqual({
    allowed: false,
    to: "/login",
    next: "/cabinet",
  });
});

test("beforeLoad бросает redirect на /login и /forbidden, без событий сессии", () => {
  const guest = requireAccess("doctor", () => null);
  const loginRedirect = catchRedirect(() =>
    guest({ location: { href: "/doctor?date=2026-12-20" } }),
  );

  expect(loginRedirect.options.to).toBe("/login");
  expect(loginRedirect.options.search).toEqual({
    next: "/doctor?date=2026-12-20",
  });

  const stranger = requireAccess("doctor", () => registrar);
  const forbiddenRedirect = catchRedirect(() =>
    stranger({ location: { href: "/doctor" } }),
  );

  expect(forbiddenRedirect.options.to).toBe("/forbidden");

  const allowed = requireAccess("doctor", () => doctor);
  expect(() => allowed({ location: { href: "/doctor" } })).not.toThrow();
});

test("$id-маршрут канонизируется в search рабочего места врача", () => {
  const open = openDoctorEntity("encounter", () => doctor);
  const redirect = catchRedirect(() =>
    open({
      location: { href: "/doctor/encounters/encounters-e1" },
      params: { id: "encounters-e1" },
      search: { date: "2026-12-20" },
    }),
  );

  expect(redirect.options.to).toBe("/doctor");
  expect(redirect.options.search).toEqual({
    date: "2026-12-20",
    encounter: "encounters-e1",
  });
  expect(redirect.options.replace).toBe(true);
});

test("$id-маршрут гостя уводит на /login, мусорный id — в 404", () => {
  const guest = openDoctorEntity("referral", () => null);
  const loginRedirect = catchRedirect(() =>
    guest({
      location: { href: "/doctor/referrals/r1" },
      params: { id: "r1" },
      search: {},
    }),
  );

  expect(loginRedirect.options.to).toBe("/login");

  const broken = openDoctorEntity("patient", () => doctor);

  try {
    broken({
      location: { href: "/doctor/patients/bad" },
      params: { id: "bad id" },
      search: {},
    });
  } catch (error) {
    expect(isNotFound(error)).toBe(true);
    return;
  }

  throw new Error("Ожидался notFound");
});
