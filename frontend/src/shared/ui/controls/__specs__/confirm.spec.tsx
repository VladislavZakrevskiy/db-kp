import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "../../../../test/render";
import { Confirm } from "../confirm";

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
  it("focuses cancel on open", async () => {
    renderConfirm();
    await waitFor(() => expect(screen.getByRole("button", { name: "Отмена" })).toHaveFocus());
  });

  it("does not close while busy", () => {
    const { onClose } = renderConfirm({ busy: true });

    expect(screen.getByRole("button", { name: "Отмена" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Удалить" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape", code: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes through the cancel button when idle", () => {
    const { onClose } = renderConfirm();

    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
