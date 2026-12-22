import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { render } from "../../../test/render";
import { Table } from "./table";

describe("Table", () => {
  it("при сортировке фокус остаётся на выбранном пациенте", () => {
    const table = (ids: string[]) => (
      <Table
        cols={["Пациент"]}
        rows={ids.map((id) => [<button aria-label={id}>Иванов</button>])}
        rowKey={(_, index) => ids[index]!}
      />
    );

    const { rerender } = render(table(["Иванов А.", "Иванов Б."]));
    const selected = screen.getByRole("button", { name: "Иванов Б." });
    selected.focus();
    rerender(table(["Иванов Б.", "Иванов А."]));
    expect(screen.getAllByRole("button")[0]).toBe(selected);
    expect(selected).toHaveFocus();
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
