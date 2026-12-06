import type { Schedule } from "../types";

export function ScheduleFacts({ schedule }: { schedule: Schedule }) {
  return (
    <dl>
      <dt>Врач</dt>
      <dd>{schedule.doctor ?? "—"}</dd>
      <dt>Начало</dt>
      <dd>{schedule.startsAt ?? "—"}</dd>
      <dt>Окончание</dt>
      <dd>{schedule.endsAt ?? "—"}</dd>
    </dl>
  );
}
