import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "../../../../test/render";
import { Table } from "../table";

describe("Table", () => {
  it("uses rowKey as the row identity", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <Table
        cols={["Пациент"]}
        rows={[["Иванов"], ["Иванов"]]}
        rowKey={(_, index) => `patient-${index}`}
      />,
    );

    const logged = error.mock.calls.flat().map(String).join(" ");
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(logged).not.toContain("same key");
  });

  it("keeps duplicate rowKey visible as a duplicate-key warning", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    render(<Table cols={["Пациент"]} rows={[["Иванов"], ["Петров"]]} rowKey={() => "same"} />);

    const logged = error.mock.calls.flat().map(String).join(" ");
    expect(logged).toContain("same key");
  });

  it("keeps loaded rows when an error is passed", () => {
    render(
      <Table
        cols={["Пациент"]}
        rows={[["Иванов"]]}
        error="Связь с сервером прервана"
        empty="Пациенты не найдены"
      />,
    );

    expect(screen.getByText("Иванов")).toBeInTheDocument();
  });

  it("explains an empty table with the error text", () => {
    render(
      <Table
        cols={["Пациент"]}
        rows={[]}
        error="Связь с сервером прервана"
        empty="Пациенты не найдены"
      />,
    );

    expect(screen.getByText("Связь с сервером прервана")).toBeInTheDocument();
  });
});
