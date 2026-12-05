import type { ReactNode } from "react";
import { useId } from "react";
import { Modal } from "@gravity-ui/uikit";

export function Drawer({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const titleId = useId();
  const bodyId = useId();

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      contentOverflow="auto"
      contentClassName="drawer"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
    >
      <header className="drawer-head">
        <h2 id={titleId}>{title}</h2>
      </header>

      <div id={bodyId} className="drawer-body">
        {children}
      </div>
      {footer ? <div className="drawer-footer">{footer}</div> : null}
    </Modal>
  );
}
