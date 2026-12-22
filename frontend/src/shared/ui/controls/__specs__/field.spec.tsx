import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "../../../../test/render";
import { Field } from "../field";

describe("Field", () => {
  it("associates the label and the error with a native date input", () => {
    render(
      <Field
        label="Дата приёма"
        type="date"
        value=""
        onChange={vi.fn()}
        error="Дата в прошлом"
      />,
    );

    const input = screen.getByLabelText("Дата приёма");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Дата в прошлом");
  });

  it("keeps aria-invalid on a native input without an error text", () => {
    render(<Field label="Дата приёма" type="date" value="" onChange={vi.fn()} isInvalid />);

    const input = screen.getByLabelText("Дата приёма");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).not.toHaveAttribute("aria-describedby");
  });

  it.each([false, true])("shows the validation error for a text field (area=%s)", (area) => {
    render(<Field label="Жалобы" area={area} value="" onChange={vi.fn()} error="Заполните жалобы" />);
    expect(screen.getByRole("textbox", { name: "Жалобы" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Заполните жалобы")).toBeVisible();
  });
});
