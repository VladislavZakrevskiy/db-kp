import { expect, it } from "vitest";

import { describeTerms, serviceSlots } from "./service-slots";

const date = "2030-01-21";
const at = (time: string) => `${date}T${time}:00+03:00`;
const doctor = "staff/1";
const staff = { name: doctor, fullName: "Орлов", specialty: "ЛОР" };
const shift = { name: "schedules/1", doctor, startsAt: at("09:10"), endsAt: at("11:10") };
const data = {
  date,
  doctors: [staff],
  schedules: [shift],
  visits: [],
  availability: {
    terms: { price: { durationMinutes: 45 } },
    items: [{ ...staff, startsAt: ["09:10", "09:15", "09:25", "10:25", "10:40"].map(at) }],
  },
};

it("оставляет только серверные старты от 09:10, включая ровно 45, но не 30 минут до конца", () => {
  expect(serviceSlots(data).map((s) => s.time)).toEqual(["09:10", "09:25", "10:25"]);
  expect(serviceSlots({ ...data, doctors: [staff, { ...staff, name: "staff/2" }] })).toEqual([]);
  expect(serviceSlots({ ...data, doctors: [{ ...staff, active: false }] })).toEqual([]);
  expect(serviceSlots({ ...data, availability: { ...data.availability, items: [] } })).toEqual([]);
});

it("сохраняет старые условия и исключает саму запись, но не перекрытие в конце и не старый старт", () => {
  const moving = {
    name: "appointments/1",
    doctor,
    startsAt: at("09:10"),
    endsAt: at("10:10"),
    service: { durationMinutes: 60, priceKopecks: "12345", version: "v1" },
  };
  const adjacent = { doctor, startsAt: at("10:25"), endsAt: at("10:40") };
  const conflict = { ...adjacent, startsAt: at("10:24") };
  const options = {
    ...data,
    moving,
    visits: [moving, adjacent, { ...conflict, status: "CANCELLED" }],
  };
  expect(serviceSlots(options).map((s) => [s.time, s.end])).toEqual([["09:25", `${date}T10:25`]]);
  expect(serviceSlots({ ...options, visits: [moving, conflict] })).toEqual([]);
  expect(describeTerms(moving.service, moving.service.version)).toBe(
    "60 мин · 123,45 ₽ · версия v1",
  );
});

it("проверяет окно целиком и интервал от соседних шагов в обе стороны", () => {
  const step = {
    name: "steps/2",
    ordinal: 2,
    window: { startsAt: at("09:10"), endsAt: at("10:10") },
  };
  const course = {
    minIntervalMinutes: 30,
    maxIntervalMinutes: 60,
    steps: [{ ordinal: 1, startsAt: at("08:55") }, step, { ordinal: 3, startsAt: at("10:25") }],
  };
  expect(serviceSlots({ ...data, step, course }).map((s) => s.time)).toEqual(["09:25"]);
  expect(serviceSlots({ ...data, step, course: { ...course, maxIntervalMinutes: 59 } })).toEqual(
    [],
  );
  expect(
    serviceSlots({
      ...data,
      step: { ...step, window: { ...step.window, endsAt: at("10:09") } },
      course,
    }),
  ).toEqual([]);
});

it("не сдвигает сетку ночной смены к полуночи и не выходит за сутки", () => {
  const overnight = {
    ...shift,
    startsAt: "2030-01-20T23:55:00+03:00",
    endsAt: "2030-01-22T01:00:00+03:00",
  };
  expect(
    serviceSlots({
      ...data,
      schedules: [overnight],
      availability: {
        ...data.availability,
        items: [{ ...staff, startsAt: ["00:00", "00:10", "23:10", "23:25"].map(at) }],
      },
    }).map((s) => s.time),
  ).toEqual(["00:10", "23:10"]);
});
