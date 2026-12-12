import type { Appointment } from "../../../entities/appointment";
import { api } from "../../../shared/api";
import { bounds, collect, useRead } from "../../../shared/lib";
import type { RegistrarFilter } from "./factory";

// Занятость не должна зависеть от открытой страницы реестра.
export function useDayVisits(filter: RegistrarFilter, revision: number) {
  const day = useRead(JSON.stringify([filter, revision]), (signal) =>
    collect<Appointment>(
      (pageToken, s) =>
        api.appointments(
          {
            doctor: filter.doctor,
            ...bounds(filter.date),
            pageToken,
            pageSize: 100,
          },
          s,
        ),
      signal,
    ),
  );
  return { items: day.data ?? [], loading: day.loading, error: day.error };
}
