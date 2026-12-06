const STATUS_LABELS: Record<string, string> = {
  booked: "Запланирован",
  in_progress: "Идёт приём",
  completed: "Завершён",
  cancelled: "Отменён",
  no_show: "Неявка",
};

export const BOOKED = "BOOKED";
export const IN_PROGRESS = "IN_PROGRESS";
export const COMPLETED = "COMPLETED";
export const CANCELLED = "CANCELLED";

export function isBooked(status?: string | null): boolean {
  return status === BOOKED;
}

export function isInProgress(status?: string | null): boolean {
  return status === IN_PROGRESS;
}

export function isCompleted(status?: string | null): boolean {
  return status === COMPLETED;
}

export function isCancelled(status?: string | null): boolean {
  return status === CANCELLED;
}

export type AppointmentStatusTheme = "success" | "danger" | "info" | "normal";

export function appointmentStatusTheme(
  status?: string | null,
): AppointmentStatusTheme {
  if (isCompleted(status)) {return "success";}
  if (isCancelled(status)) {return "danger";}
  if (isInProgress(status)) {return "info";}
  return "normal";
}

export function appointmentStatusLabel(status: string | undefined): string {
  return status ? (STATUS_LABELS[status] ?? status) : "—";
}
