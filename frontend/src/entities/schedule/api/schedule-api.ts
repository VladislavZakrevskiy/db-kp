import { api } from "../../../shared/api";
import type { ScheduleListQuery, SchedulePage } from "../types";

export type ScheduleApi = {
  list: (query: ScheduleListQuery, signal?: AbortSignal) => Promise<SchedulePage>;
};

export const scheduleApi: ScheduleApi = {
  list: (query, signal) => api.schedules(query, signal),
};
