import {
  Btn,
  Pages,
  Panel,
  Table,
} from "../../../shared/ui";
import { fmt, statusLabel } from "../../../shared/lib";
import { isBooked } from "../../../entities/appointment";
import {
  appointmentPatientName,
  type Appointment,
  type Patient,
  type Staff,
} from "./types";

type AppointmentsPage = {
  items: Appointment[];
  page: number;
  totalPages?: number;
  hasNext: boolean;
  next: () => void;
  prev: () => void;
  error?: string;
  loading: boolean;
};

export function DayRegister({
  appts,
  patient,
  isUncertain,
  onSelect,
  onReload,
}: {
  doctors: Staff[];
  appts: AppointmentsPage;
  patient?: Patient;
  isUncertain: boolean;
  onSelect: (r?: Appointment) => void;
  onReload: () => void;
}) {
  return (
    <Panel kicker="02 · Реестр" title="Дневной реестр">
      {!patient && (
        <p className="hint">
          Выберите пациента в поиске выше, чтобы переносить и отменять его
          записи.
        </p>
      )}
      <Table
        cols={[
          "Пациент",
          "Врач",
          "Начало (МСК)",
          "Конец (МСК)",
          "Статус",
          "Действие",
        ]}
        rows={appts.items.map((r) => [
          appointmentPatientName(r) ?? "Пациент не указан",
          r.doctorFullName?.trim() || "Врач не указан",
          fmt(r.startsAt),
          fmt(r.endsAt),
          <>
            {statusLabel(r.status)}
            <br />
            {r.cancelReason}
          </>,
          <Btn
            disabled={
              !isBooked(r.status) || isUncertain || r.patient !== patient?.name
            }
            ariaLabel={`Выбрать запись на ${fmt(r.startsAt)}`}
            onClick={() => onSelect(r)}
          >
            Выбрать запись
          </Btn>,
        ])}
        loading={appts.loading}
        error={appts.error}
        empty="На этот день записей нет"
        emptyAction={{ label: "Перечитать", onClick: onReload }}
      />
      <Pages p={appts} />
    </Panel>
  );
}
