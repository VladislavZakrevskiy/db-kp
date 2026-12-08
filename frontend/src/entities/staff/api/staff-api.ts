import { api } from "../../../shared/api";
import type { StaffListQuery, StaffPage } from "../types";

export type StaffApi = {
  list: (query: StaffListQuery, signal?: AbortSignal) => Promise<StaffPage>;
};

export const staffApi: StaffApi = {
  list: (query, signal) => api.staff(query, signal),
};
