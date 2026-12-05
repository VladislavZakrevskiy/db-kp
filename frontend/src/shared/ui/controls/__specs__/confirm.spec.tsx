import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Confirm } from "../confirm";

interface DialogBottomProps {
  children?: ReactNode;
  open?: boolean;
  onClose?: () => void;
  initialFocus?: string;
  hasCloseButton?: boolean;
  disableEscapeKeyDown?: boolean;
  disableOutsideClick?: boolean;
  "aria-label"?: string;
}

const dialog = vi.hoisted(() => ({ props: null as DialogBottomProps | null }));

vi.mock("@gravity-ui/uikit", () => {
  const Dialog = (props: DialogBottomProps) => {
    dialog.props = props;

    return props.open ? (
      <div role="dialog" aria-label={props["aria-label"]}>
        {props.children}
      </div>
    ) : null;
  };

  Dialog.Header = () => null;
  Dialog.Body = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  Dialog.Footer = ({
    textButtonApply,
    textButtonCancel,
    onClickButtonApply,
    onClickButtonCancel,
    propsButtonApply,
    propsButtonCancel,
  }: {
    textButtonApply: string;
    textButtonCancel: string;
    onClickButtonApply: () => void;
    onClickButtonCancel: () => void;
    propsButtonApply: { disabled?: boolean };
    propsButtonCancel: { disabled?: boolean };
  }) => (
    <div>
      <button type="button" onClick={onClickButtonCancel} disabled={propsButtonCancel.disabled}>
        {textButtonCancel}
      </button>
      <button type="button" onClick={onClickButtonApply} disabled={propsButtonApply.disabled}>
        {textButtonApply}
      </button>
    </div>
  );

  return { Dialog };
});

function renderConfirm(props: { busy?: boolean } = {}) {
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  render(
    <Confirm
      open
      title="Удалить интервал?"
      confirmLabel="Удалить"
      onConfirm={onConfirm}
      onClose={onClose}
      {...props}
    >
      <p>Рабочий интервал будет удалён.</p>
    </Confirm>,
  );

  return { onClose, onConfirm };
}

describe("Confirm", () => {
  beforeEach(() => {
    dialog.props = null;
  });

  it("asks the dialog to focus the cancel button on open", () => {
    renderConfirm();

    expect(dialog.props).toMatchObject({
      initialFocus: "cancel",
      hasCloseButton: true,
      disableEscapeKeyDown: false,
      disableOutsideClick: false,
    });
  });

  it("does not close while busy", () => {
    const { onClose } = renderConfirm({ busy: true });

    expect(screen.getByRole("button", { name: "Отмена" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Удалить" })).toBeDisabled();
    expect(dialog.props).toMatchObject({
      hasCloseButton: false,
      disableEscapeKeyDown: true,
      disableOutsideClick: true,
    });

    dialog.props?.onClose?.();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes through the cancel button when idle", () => {
    const { onClose } = renderConfirm();

    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
