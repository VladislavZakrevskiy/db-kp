import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { SlotGrid, slotsFor } from "./slot-grid";

const day = "2030-01-21";
const schedules = ["a", "b"].map((id) => ({
  doctor: `staff/${id}`,
  name: `schedules/${id}`,
  startsAt: `${day}T06:00:00Z`,
  endsAt: `${day}T07:15:00Z`,
}));

it("учитывает весь приём поверх отмены и не выходит за конец смены", () => {
  const visit = {
    doctor: "staff/a",
    startsAt: `${day}T06:15:00Z`,
    endsAt: `${day}T07:00:00Z`,
  };
  const slots = slotsFor(day, schedules, [
    { ...visit, status: "CANCELLED" },
    { ...visit, status: "BOOKED" },
  ]);
  expect(slots.filter((s) => s.doctor === visit.doctor).map((s) => s.status)).toEqual([
    "busy",
    "busy",
    "free",
  ]);
  expect(slots.at(-1)?.end).toBe(`${day}T10:15`);
});

it("открывает занятую онлайн-бронь без карты, даже если выбрана другая карта", () => {
  const visit = {
    name: "appointments/online",
    patient: "",
    doctor: "staff/a",
    status: "BOOKED",
    startsAt: `${day}T06:00:00Z`,
    endsAt: `${day}T06:30:00Z`,
  };
  const onSelect = vi.fn();
  const onPick = vi.fn();
  render(
    <SlotGrid
      slots={slotsFor(day, schedules, [visit])}
      doctors={[]}
      pickedSchedule=""
      patient="patients/other"
      locked={false}
      onPick={onPick}
      onSelect={onSelect}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /09:00 занято · Нужна сверка карты/ }));
  expect(onSelect).toHaveBeenCalledWith(visit);
  expect(onPick).not.toHaveBeenCalled();
});
it("различает одинаковое время разных врачей и перемещает фокус по двум осям", () => {
  const onPick = vi.fn();
  render(
    <SlotGrid
      slots={slotsFor(day, schedules, [])}
      doctors={[
        { name: "staff/a", fullName: "Орлов" },
        { name: "staff/b", fullName: "Зорин" },
      ]}
      pickedStart={`${day}T09:00`}
      pickedSchedule="schedules/a"
      locked={false}
      onPick={onPick}
      onSelect={vi.fn()}
    />,
  );
  const first = screen.getByRole("button", { name: /09:00 свободно · Орлов/ });
  const other = screen.getByRole("button", { name: /09:00 свободно · Зорин/ });
  expect(first).toHaveAttribute("aria-pressed", "true");
  expect(other).toHaveAttribute("aria-pressed", "false");
  fireEvent.keyDown(first, { key: "ArrowRight" });
  expect(other).toHaveFocus();
  fireEvent.keyDown(other, { key: "ArrowDown" });
  const next = screen.getByRole("button", { name: /09:30 свободно · Зорин/ });
  expect(next).toHaveFocus();
  fireEvent.click(next);
  expect(onPick).toHaveBeenCalledWith(
    expect.objectContaining({ schedule: "schedules/b", start: `${day}T09:30` }),
  );
});
