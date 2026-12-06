import type { Patient } from "../types";

export function PatientFacts({ patient }: { patient: Patient }) {
  return (
    <dl>
      <dt>ФИО</dt>
      <dd>{patient.fullName ?? "—"}</dd>
      <dt>Дата рождения</dt>
      <dd>{patient.birthDate ?? "—"}</dd>
      <dt>Телефон</dt>
      <dd>{patient.phone ?? "—"}</dd>
    </dl>
  );
}
