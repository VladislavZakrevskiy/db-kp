import type { Appointment } from "../../../entities/appointment";
import { isBooked, isInProgress } from "../../../entities/appointment";
import { useLiveList } from "../../../features";
import { api } from "../../../shared/api";
import { fmt } from "../../../shared/lib";
import { Btn, Panel } from "../../../shared/ui";
import { StatusPill } from "../../../shared/ui/controls/StatusPill";
import { patientName } from "./day";

function pick(items: Appointment[]): Appointment | undefined {
  const current = items.find((a) => isInProgress(a.status));
  if (current) return current;

  return [...items]
    .filter((a) => isBooked(a.status))
    .sort(
      (a, b) => (Date.parse(a.startsAt ?? "") || 0) - (Date.parse(b.startsAt ?? "") || 0),
    )[0];
}

export type NowCardProps = {
  doctor: string;
  items: Appointment[];
  revision: number;
  onStart: (appointment: Appointment) => void;
  onOpenEncounter: (name: string) => void;
};

export function NowCard({
  doctor,
  items,
  revision,
  onStart,
  onOpenEncounter,
}: NowCardProps) {
  const shown = pick(items);
  const current = shown && isInProgress(shown.status) ? shown : undefined;
  const encounters = useLiveList({
    load: api.encounters,
    query: current ? { doctor } : null,
    revision,
  });
  const encounter = current
    ? encounters.items.find(
        (e) => e.appointment === current.name && !e.closedAt && e.name,
      )
    : undefined;

  return (
    <Panel kicker="00 · Сейчас" title="Сейчас">
      {shown ? (
        <div className="now-card">
          <div className="now-card-head">
            <span className="now-card-time">{fmt(shown.startsAt)}</span>
            <StatusPill entity="appointment" value={shown.status ?? ""} size="m" />
          </div>
          {shown.patientFullName?.trim() && (
            <p className="now-card-patient">{patientName(shown)}</p>
          )}
          {current ? (
            <>
              <p className="now-card-hint">
                Приём идёт. Новый приём на это время начать нельзя.
              </p>
              <Btn
                primary
                disabled={!encounter}
                onClick={() => {
                  if (encounter?.name) onOpenEncounter(encounter.name);
                }}
              >
                Продолжить приём
              </Btn>
              {!encounter && !encounters.loading && (
                <p className="now-card-hint">
                  Приём ещё не открыт: найдите его в «Моих приёмах» ниже.
                </p>
              )}
            </>
          ) : (
            <Btn primary onClick={() => onStart(shown)}>
              Начать приём
            </Btn>
          )}
        </div>
      ) : (
        <p className="now-card-hint">На сегодня текущих и предстоящих приёмов нет.</p>
      )}
    </Panel>
  );
}
