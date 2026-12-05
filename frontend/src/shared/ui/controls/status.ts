export type StatusTone = "info" | "success" | "warning" | "danger" | "muted";

export type StatusEntity = "appointment" | "result" | "staff";

export type Status = {
  tone: StatusTone;
  label: string;
};

export type StatusToneStyle = {
  text: string;
  background: string;
  border: string;
};

export const tones: Record<StatusTone, StatusToneStyle> = {
  info: {
    text: "var(--info)",
    background: "var(--brand-soft)",
    border: "var(--info)",
  },
  success: {
    text: "var(--success)",
    background: "var(--success-soft)",
    border: "var(--success)",
  },
  warning: {
    text: "var(--warning)",
    background: "var(--warning-soft)",
    border: "var(--warning)",
  },
  danger: {
    text: "var(--danger)",
    background: "var(--danger-soft)",
    border: "var(--danger)",
  },
  muted: {
    text: "var(--ink-2)",
    background: "var(--surface)",
    border: "var(--line)",
  },
};

const matrix: Record<StatusEntity, Record<string, Status>> = {
  appointment: {
    BOOKED: { tone: "info", label: "Записан" },
    IN_PROGRESS: { tone: "info", label: "Идёт приём" },
    COMPLETED: { tone: "success", label: "Завершён" },
    CANCELLED: { tone: "muted", label: "Отменён" },
  },
  result: {
    PENDING: { tone: "warning", label: "Ожидает" },
    ABORTED: { tone: "warning", label: "Версия устарела" },
  },
  staff: {
    ACTIVE: { tone: "success", label: "Активен" },
    DISABLED: { tone: "muted", label: "Отключён" },
  },
};

export function statusOf(entity: StatusEntity, value: string | boolean): Status {
  const key =
    entity === "staff" ? (value ? "ACTIVE" : "DISABLED") : String(value ?? "").toUpperCase();

  return (
    matrix[entity][key] ?? {
      tone: "muted",
      label: typeof value === "string" && value ? value : "—",
    }
  );
}
