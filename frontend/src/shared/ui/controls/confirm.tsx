import type { ReactNode } from "react";
import { Dialog } from "@gravity-ui/uikit";
import styles from "./confirm.module.css";

export function Confirm({
  open,
  title,
  children,
  confirmLabel,
  onConfirm,
  onClose,
  busy = false,
  disabled = false,
  danger = true,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      maxWidth="s"
      initialFocus="cancel"
      hasCloseButton={!busy}
      disableEscapeKeyDown={busy}
      disableOutsideClick={busy}
      aria-label={title}
    >
      <Dialog.Header caption={title} as="h2" />
      <Dialog.Body>
        <div className={styles.body}>{children}</div>
      </Dialog.Body>

      <Dialog.Footer
        preset={danger ? "danger" : "default"}
        textButtonApply={confirmLabel}
        textButtonCancel="Отмена"
        onClickButtonApply={onConfirm}
        onClickButtonCancel={() => {
          if (!busy) onClose();
        }}
        loading={busy}
        propsButtonApply={{ disabled: busy || disabled }}
        propsButtonCancel={{ disabled: busy }}
      />
    </Dialog>
  );
}
