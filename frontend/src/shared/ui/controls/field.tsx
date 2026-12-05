import type { ReactNode } from "react";
import { useId } from "react";
import { TextArea, TextInput } from "@gravity-ui/uikit";
import styles from "./field.module.css";

type TextInputType =
  "email" | "number" | "password" | "search" | "tel" | "text" | "url";

type FieldType = TextInputType | "date" | "datetime-local" | "month" | "time";

export function Field({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  area = false,
  disabled = false,
  autoComplete,
  error,
  errorMessage,
  isInvalid = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: FieldType;
  required?: boolean;
  area?: boolean;
  disabled?: boolean;
  autoComplete?: string;
  error?: string;
  errorMessage?: ReactNode;
  isInvalid?: boolean;
}) {
  const nativeErrorId = useId();
  const message = errorMessage ?? error;
  const invalid = isInvalid || Boolean(message);

  if (area) {
    return (
      <label className={`${styles.field} ${styles.wide}`}>
        <span>{label}</span>
        <TextArea
          rows={3}
          value={value}
          onUpdate={onChange}
          disabled={disabled}
          autoComplete={autoComplete ?? "off"}
          validationState={invalid ? "invalid" : undefined}
          errorMessage={message}
          controlProps={{ required, "aria-label": label }}
        />
      </label>
    );
  }

  const native =
    type === "date" ||
    type === "datetime-local" ||
    type === "month" ||
    type === "time";

  if (native) {
    return (
      <label className={styles.field}>
        <span>{label}</span>
        <input
          type={type}
          aria-label={label}
          aria-invalid={invalid || undefined}
          aria-describedby={message ? nativeErrorId : undefined}
          value={value}
          required={required}
          disabled={disabled}
          autoComplete={autoComplete ?? "off"}
          onChange={(e) => onChange(e.target.value)}
        />
        {message ? (
          <span id={nativeErrorId} className={styles.fieldError}>
            {message}
          </span>
        ) : null}
      </label>
    );
  }

  return (
    <div className={styles.field}>
      <TextInput
        size="l"
        label={label}
        value={value}
        onUpdate={onChange}
        type={type}
        disabled={disabled}
        autoComplete={autoComplete ?? "off"}
        validationState={invalid ? "invalid" : undefined}
        errorMessage={message}
        errorPlacement="outside"
        controlProps={{ required }}
      />
    </div>
  );
}
