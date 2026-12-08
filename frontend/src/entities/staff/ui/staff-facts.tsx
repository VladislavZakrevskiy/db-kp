import type { Staff } from "../types";

export function StaffFacts({ staff }: { staff: Staff }) {
  return (
    <dl>
      <dt>ФИО</dt>
      <dd>{staff.fullName ?? "—"}</dd>
      <dt>Специальность</dt>
      <dd>{staff.specialty ?? "—"}</dd>
      <dt>Роль</dt>
      <dd>{staff.role ?? "—"}</dd>
      <dt>Активен</dt>
      <dd>{staff.active === undefined ? "—" : staff.active ? "Да" : "Нет"}</dd>
    </dl>
  );
}
