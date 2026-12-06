import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import type { Appointment } from "../types";
import { AppointmentFacts } from "./appointment-facts";

const appointment: Appointment = {
  name: "appointments/a1",
  patientFullName: "Иванов Иван Иванович",
  doctorFullName: "Петрова Мария Сергеевна",
  startsAt: "2026-12-20T09:00:00Z",
  status: "BOOKED",
};

describe("AppointmentFacts", () => {
  test("показывает ФИО пациента и врача из ресурса", () => {
    render(<AppointmentFacts appointment={appointment} />);

    expect(screen.getByText("Иванов Иван Иванович")).toBeInTheDocument();
    expect(screen.getByText("Петрова Мария Сергеевна")).toBeInTheDocument();
  });

  test("без имён остаётся только честный fallback, а не идентификатор", () => {
    render(<AppointmentFacts appointment={{ name: "appointments/a2" }} />);

    expect(screen.getByText("Пациент не указан")).toBeInTheDocument();
    expect(screen.getByText("Врач не указан")).toBeInTheDocument();
  });
});
