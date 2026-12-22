import { Button, Table } from "@gravity-ui/uikit";
import { useState } from "react";
import { Empty, Pages, TableSkeleton } from "../../../shared/ui";
import { fmt, statusLabel } from "../../../shared/lib";
import { isBooked } from "../../../entities/appointment";
import { appointmentPatientName, type Appointment, type Patient } from "./types";

type AppointmentsPage = {
  items: Appointment[];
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
  appts: AppointmentsPage;
  patient?: Patient;
  isUncertain: boolean;
  onSelect: (r: Appointment) => void;
  onReload: () => void;
}) {
  const [position, setPosition] = useState(1);
  const totalPages = Math.max(1, Math.ceil(appts.items.length / 25));
  const page = Math.min(position, totalPages);
  const items = appts.items.slice((page - 1) * 25, page * 25);
  return (
    <section className="reg-register panel" aria-labelledby="reg-title">
      <h2 id="reg-title">Дневной реестр</h2>
      {!patient && (
        <p>Запись без карты можно выбрать сразу. Для остальных сначала найдите пациента.</p>
      )}
      {appts.loading ? (
        <TableSkeleton rows={6} cols={5} />
      ) : items.length ? (
        <div className="reg-scroll" tabIndex={0} role="group" aria-labelledby="reg-title">
          <Table
            data={items}
            width="max"
            verticalAlign="middle"
            wordWrap
            getRowDescriptor={(r) => ({ id: r.name ?? "" })}
            columns={[
              {
                id: "time",
                name: "Время (МСК)",
                template: (r) => `${fmt(r.startsAt).slice(11)} — ${fmt(r.endsAt).slice(11)}`,
              },
              {
                id: "patient",
                name: "Пациент",
                template: (r) => appointmentPatientName(r) ?? "Пациент не указан",
              },
              {
                id: "doctor",
                name: "Врач",
                template: (r) => r.doctorFullName?.trim() || "Врач не указан",
              },
              {
                id: "status",
                name: "Статус",
                template: (r) =>
                  [
                    statusLabel(r.status),
                    !r.patient && isBooked(r.status) && "Нужна сверка карты",
                    r.cancelReason,
                  ]
                    .filter(Boolean)
                    .join(" · "),
              },
              {
                id: "action",
                name: "Действие",
                template: (r) => (
                  <Button
                    disabled={
                      !isBooked(r.status) ||
                      isUncertain ||
                      (!!r.patient && r.patient !== patient?.name)
                    }
                    aria-label={`Выбрать запись на ${fmt(r.startsAt)}`}
                    onClick={() => onSelect(r)}
                  >
                    Выбрать запись
                  </Button>
                ),
              },
            ]}
          />
        </div>
      ) : (
        <Empty
          title={appts.error || "На этот день записей нет"}
          action={{ label: "Перечитать", onClick: onReload }}
        />
      )}
      <Pages
        p={{
          page,
          totalPages,
          hasNext: page < totalPages,
          next: () => setPosition(page + 1),
          prev: () => setPosition(page - 1),
        }}
      />
    </section>
  );
}
