import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Field } from "../field";

interface VendorFieldProps {
  label?: string;
  validationState?: "invalid";
  errorMessage?: unknown;
  controlProps?: Record<string, unknown>;
}

const vendor = vi.hoisted(() => ({
  textInput: [] as VendorFieldProps[],
  textArea: [] as VendorFieldProps[],
}));

vi.mock("@gravity-ui/uikit", () => ({
  TextInput: (props: VendorFieldProps) => {
    vendor.textInput.push(props);
    return null;
  },
  TextArea: (props: VendorFieldProps) => {
    vendor.textArea.push(props);
    return null;
  },
}));

describe("Field", () => {
  beforeEach(() => {
    vendor.textInput.length = 0;
    vendor.textArea.length = 0;
  });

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

  it("forwards label and error to TextInput instead of a screen-wide Alert", () => {
    render(<Field label="Телефон" value="" onChange={vi.fn()} error="Укажите телефон" />);

    expect(vendor.textInput.at(-1)).toMatchObject({
      label: "Телефон",
      validationState: "invalid",
      errorMessage: "Укажите телефон",
    });
  });

  it("forwards errorMessage to TextArea", () => {
    render(
      <Field
        label="Жалобы"
        area
        value=""
        onChange={vi.fn()}
        errorMessage="Заполните жалобы"
      />,
    );

    expect(vendor.textArea.at(-1)).toMatchObject({
      validationState: "invalid",
      errorMessage: "Заполните жалобы",
    });
  });
});
