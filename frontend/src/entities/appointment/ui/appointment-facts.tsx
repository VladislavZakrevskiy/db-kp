import type { Appointment } from "../types";
import { appointmentStatusLabel } from "./appointment-status";

export function AppointmentFacts({ appointment }: { appointment: Appointment }) {
  return (
    <dl>
      <dt>Пациент</dt>
      <dd>{appointment.patientFullName ?? "Пациент не указан"}</dd>
      <dt>Врач</dt>
      <dd>{appointment.doctorFullName ?? "Врач не указан"}</dd>
      <dt>Начало</dt>
      <dd>{appointment.startsAt ?? "—"}</dd>
      <dt>Окончание</dt>
      <dd>{appointment.endsAt ?? "—"}</dd>
      <dt>Статус</dt>
      <dd>{appointmentStatusLabel(appointment.status)}</dd>
    </dl>
  );
}
