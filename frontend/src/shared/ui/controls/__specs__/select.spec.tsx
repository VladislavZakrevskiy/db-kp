import { forwardRef } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Select } from "../select";

interface MockSelectProps {
  label?: string;
  "aria-label"?: string;
  value?: string[];
  filterable?: boolean;
}

vi.mock("@gravity-ui/uikit", () => ({
  Select: forwardRef<HTMLButtonElement, MockSelectProps>(function MockSelect(
    { label, "aria-label": ariaLabel, value },
    ref,
  ) {
    return (
      <button ref={ref} type="button" role="combobox" aria-label={ariaLabel ?? label}>
        {value?.[0] ?? ""}
      </button>
    );
  }),
}));

const options = [
  { value: "ivanov", label: "Иванов И. И." },
  { value: "petrov", label: "Петров П. П." },
];

describe("Select", () => {
  it("marks the combobox as required without a hidden native select", async () => {
    const { container } = render(
      <Select label="Врач" value="" onChange={vi.fn()} options={options} required />,
    );

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Врач" })).toHaveAttribute(
        "aria-required",
        "true",
      ),
    );
    expect(container.querySelector("select")).toBeNull();
  });

  it("does not mark an optional combobox as required", () => {
    render(<Select label="Врач" value="" onChange={vi.fn()} options={options} />);

    expect(screen.getByRole("combobox", { name: "Врач" })).not.toHaveAttribute(
      "aria-required",
    );
  });
});
