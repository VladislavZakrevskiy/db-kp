import { api } from "../../../shared/api";
import type { PatientListQuery, PatientPage } from "../types";

export type PatientApi = {
  list: (query: PatientListQuery, signal?: AbortSignal) => Promise<PatientPage>;
};

export const patientApi: PatientApi = {
  list: (query, signal) => api.patients(query, signal),
};
