import { useEffect, useRef } from "react";
import { Select as SelectControl } from "@gravity-ui/uikit";
import styles from "./select.module.css";

export function Select({
  label,
  value,
  onChange,
  options,
  placeholder = "Выберите…",
  required = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  required?: boolean;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const known = options.some((o) => o.value === value);
  const isFilterable = options.length > 20;

  useEffect(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    if (required) {
      trigger.setAttribute("aria-required", "true");
    } else {
      trigger.removeAttribute("aria-required");
    }
  }, [required]);

  return (
    <div className={styles.field}>
      <SelectControl
        ref={triggerRef}
        size="l"
        label={label}
        aria-label={label}
        placeholder={placeholder}
        value={known ? [value] : []}
        onUpdate={(v) => onChange(v[0] ?? "")}
        options={options.map((o) => ({ value: o.value, content: o.label }))}
        width="max"
        filterable={isFilterable}
        hasClear={!required}
      />
    </div>
  );
}
