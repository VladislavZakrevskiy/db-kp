import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Panel } from "../panel";

describe("Panel", () => {
  it("exposes a named region instead of an anonymous section", () => {
    render(
      <Panel title="Пациенты">
        <p>Список</p>
      </Panel>,
    );

    expect(screen.getByRole("region", { name: "Пациенты" })).toBeInTheDocument();
  });

  it("uses an external title id when the screen provides one", () => {
    render(
      <Panel title="Записи" id="appointments-title">
        <p>Список</p>
      </Panel>,
    );

    expect(screen.getByRole("heading", { name: "Записи" })).toHaveAttribute(
      "id",
      "appointments-title",
    );
    expect(screen.getByRole("region", { name: "Записи" })).toBeInTheDocument();
  });
});
