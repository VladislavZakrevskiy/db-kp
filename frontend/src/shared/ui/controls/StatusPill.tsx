import {
  CircleCheck,
  CircleExclamation,
  CircleInfo,
  CircleMinus,
  CircleXmark,
} from "@gravity-ui/icons";

import { statusOf, type StatusEntity, type StatusTone } from "./status";

import "./StatusPill.css";

const ICONS: Record<StatusTone, typeof CircleInfo> = {
  info: CircleInfo,
  success: CircleCheck,
  warning: CircleExclamation,
  danger: CircleXmark,
  muted: CircleMinus,
};

export function StatusPill({
  entity,
  value,
  size = "s",
}: {
  entity: StatusEntity;
  value: string | boolean;
  size?: "s" | "m";
}) {
  const status = statusOf(entity, value);
  const Icon = ICONS[status.tone];

  return (
    <span className={`pill pill_${status.tone} pill_size_${size}`}>
      <Icon width={size === "s" ? 12 : 14} height={size === "s" ? 12 : 14} aria-hidden="true" />
      <span>{status.label}</span>
    </span>
  );
}
