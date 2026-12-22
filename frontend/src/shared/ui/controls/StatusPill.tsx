import { CircleCheck, CircleInfo, CircleMinus } from "@gravity-ui/icons";

import "./StatusPill.css";

type Status = { tone: string; label: string; icon: typeof CircleInfo };

const statuses: Record<string, Status> = {
  BOOKED: { tone: "info", label: "Записан", icon: CircleInfo },
  IN_PROGRESS: { tone: "info", label: "Идёт приём", icon: CircleInfo },
  COMPLETED: { tone: "success", label: "Завершён", icon: CircleCheck },
  CANCELLED: { tone: "muted", label: "Отменён", icon: CircleMinus },
  ACTIVE: { tone: "success", label: "Активен", icon: CircleCheck },
  DISABLED: { tone: "muted", label: "Отключён", icon: CircleMinus },
};

export function StatusPill({ value }: { value: string | boolean }) {
  const key = typeof value === "boolean" ? (value ? "ACTIVE" : "DISABLED") : value.toUpperCase();
  const { tone, label, icon: Icon } = statuses[key] ?? {
    tone: "muted", label: value || "—", icon: CircleMinus,
  };

  return (
    <span className={`pill pill_${tone}`}>
      <Icon width={12} height={12} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
