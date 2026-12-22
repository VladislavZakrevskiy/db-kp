import { api } from "../../../shared/api";
import { bounds, collect, useRead } from "../../../shared/lib";

export function useSchedule(filter: { doctor: string; date: string }, revision: number) {
  const key = JSON.stringify([filter, revision]);
  const query = { doctor: filter.doctor, ...bounds(filter.date), pageSize: 100 };
  const directory = useRead("doctors", (signal) =>
    collect((pageToken, s) => api.staff({ role: "doctor", pageToken, pageSize: 100 }, s), signal),
  );
  const shifts = useRead(key, (signal) =>
    collect((pageToken, s) => api.schedules({ ...query, pageToken }, s), signal),
  );
  // Занятость не должна зависеть от открытой страницы реестра.
  const visits = useRead(key, (signal) =>
    collect((pageToken, s) => api.appointments({ ...query, pageToken }, s), signal),
  );

  return {
    directory,
    doctors: directory.data ?? [],
    schedules: shifts.data ?? [],
    scheduleLoading: shifts.loading || directory.loading,
    scheduleError: shifts.error || directory.error,
    appts: { items: visits.data ?? [], loading: visits.loading, error: visits.error },
  };
}
