/** Данные fast-лейна: один прогон = один `runId`, имена не пересекаются. */
export type Role = "registrar" | "doctor" | "admin";

export const SESSION_KEY = "mis.session.v1";
export const DAY = "2026-12-20";
export const RUN_ID =
  process.env.E2E_RUN_ID ?? `e2e-${Date.now().toString(36)}`;

export type SessionPayload = {
  token: string;
  staff: { name: string; fullName: string; role: Role; login: string };
};

export function sessionFor(role: Role, fullName: string): SessionPayload {
  return {
    token: `token-${role}-${RUN_ID}`,
    staff: { name: "staff/u1", fullName, role, login: `login-${role}` },
  };
}

export type DemoData = {
  runId: string;
  patient: { name: string; fullName: string; birthDate: string; identityRef: string; etag: string };
  doctor: { name: string; fullName: string; role: string; specialty: string; active: boolean };
  schedule: { name: string; doctor: string; startsAt: string; endsAt: string; etag: string };
  appointment: {
    name: string;
    patient: string;
    doctor: string;
    schedule: string;
    startsAt: string;
    endsAt: string;
    status: string;
    etag: string;
  };
};

export function demoData(): DemoData {
  return {
    runId: RUN_ID,
    patient: {
      name: "patients/p1",
      fullName: `Пациент Проверочный ${RUN_ID}`,
      birthDate: "1990-01-01",
      identityRef: RUN_ID,
      etag: "1",
    },
    doctor: {
      name: "staff/d1",
      fullName: "Врач Проверочный",
      role: "doctor",
      specialty: "Терапия",
      active: true,
    },
    schedule: {
      name: "schedules/s1",
      doctor: "staff/d1",
      startsAt: `${DAY}T08:00:00+03:00`,
      endsAt: `${DAY}T18:00:00+03:00`,
      etag: "1",
    },
    appointment: {
      name: "appointments/a1",
      patient: "patients/p1",
      doctor: "staff/d1",
      schedule: "schedules/s1",
      startsAt: `${DAY}T10:00:00+03:00`,
      endsAt: `${DAY}T10:30:00+03:00`,
      status: "BOOKED",
      etag: "1",
    },
  };
}

export function isRequestId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}
