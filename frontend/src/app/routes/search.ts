import { internalPath } from "../auth";

export type LoginSearch = { next?: string };
export type RegistrarSearch = { date?: string; doctor?: string };

export type DoctorSearch = {
  date?: string;
  encounter?: string;
  patient?: string;
  referral?: string;
};

export type AdminTab = "management" | "analytics";
export type AdminSearch = { tab: AdminTab };

const RESOURCE_NAME = /^[A-Za-z0-9][A-Za-z0-9._~/-]{0,127}$/;

export function resourceName(value: unknown): string | undefined {
  return typeof value === "string" && RESOURCE_NAME.test(value)
    ? value
    : undefined;
}

export function calendarDay(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/.exec(value);
  const groups = match?.groups;
  if (!groups) return undefined;
  const year = groups.year;
  const month = groups.month;
  const day = groups.day;

  if (year === undefined || month === undefined || day === undefined) {
    return undefined;
  }

  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));

  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    return undefined;
  }

  return value;
}

export function loginSearch(search: Record<string, unknown>): LoginSearch {
  const next = internalPath(search.next);
  return next === undefined ? {} : { next };
}

export function registrarSearch(
  search: Record<string, unknown>,
): RegistrarSearch {
  const result: RegistrarSearch = {};
  const date = calendarDay(search.date);
  if (date !== undefined) result.date = date;
  const doctor = resourceName(search.doctor);
  if (doctor !== undefined) result.doctor = doctor;
  return result;
}

export function doctorSearch(search: Record<string, unknown>): DoctorSearch {
  const result: DoctorSearch = {};
  const date = calendarDay(search.date);
  if (date !== undefined) result.date = date;
  const encounter = resourceName(search.encounter);
  if (encounter !== undefined) result.encounter = encounter;
  const patient = resourceName(search.patient);
  if (patient !== undefined) result.patient = patient;
  const referral = resourceName(search.referral);
  if (referral !== undefined) result.referral = referral;
  return result;
}

export function adminSearch(search: Record<string, unknown>): AdminSearch {
  return { tab: search.tab === "analytics" ? "analytics" : "management" };
}
