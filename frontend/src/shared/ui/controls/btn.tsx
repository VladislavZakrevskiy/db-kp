import { Button } from "@gravity-ui/uikit";
import type { ReactNode } from "react";

export function Btn({
  children,
  onClick,
  primary = false,
  submit = false,
  disabled = false,
  ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  primary?: boolean;
  submit?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <Button
      size="l"
      type={submit ? "submit" : "button"}
      view={primary ? "action" : "outlined"}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
    >
      {children}
    </Button>
  );
}
