import { api } from "../../../shared/api";
import type { AppointmentListQuery, AppointmentPage } from "../types";

export type AppointmentApi = {
  list: (query: AppointmentListQuery, signal?: AbortSignal) => Promise<AppointmentPage>;
};

export const appointmentApi: AppointmentApi = {
  list: (query, signal) => api.appointments(query, signal),
};
