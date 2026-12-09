import type { Appointment } from "../../../entities/appointment";
import { api } from "../../../shared/api";
import { fmt, useAction } from "../../../shared/lib";
import { Confirm, Notice } from "../../../shared/ui";
import { patientName } from "./day";

export type StartEncounterDialogProps = {
  appointment: Appointment | null;
  onClose: () => void;
  onStarted: (name: string) => void;
};

export function StartEncounterDialog({
  appointment,
  onClose,
  onStarted,
}: StartEncounterDialogProps) {
  const a = useAction();

  return (
    <Confirm
      open={appointment !== null}
      title="Начать приём?"
      confirmLabel="Начать приём"
      danger={false}
      busy={a.busy}
      disabled={!appointment?.name}
      onClose={onClose}
      onConfirm={() =>
        a.run(async () => {
          if (!appointment?.name) return;
          const encounter = await api.start(appointment.name, {
            etag: appointment.etag,
          });

          if (encounter.name) onStarted(encounter.name);
          onClose();
        })
      }
    >
      {appointment && (
        <>
          <p>
            <b>Пациент:</b> {patientName(appointment)}
          </p>
          <p>
            <b>Время:</b> {fmt(appointment.startsAt)} – {fmt(appointment.endsAt)}
          </p>
        </>
      )}
      <p>
        Отменить начатый приём нельзя — только завершить и сохранить протокол.
      </p>
      <Notice error={a.error} />
    </Confirm>
  );
}
