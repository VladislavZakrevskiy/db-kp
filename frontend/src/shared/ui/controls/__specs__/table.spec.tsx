import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Table } from "../table";

interface MockColumn {
  id: string;
  name?: ReactNode;
  template?: (row: { cells: ReactNode[] }) => ReactNode;
}

interface MockTableProps {
  data: { id: string; cells: ReactNode[] }[];
  columns: MockColumn[];
  getRowDescriptor?: (
    row: { id: string; cells: ReactNode[] },
    index: number,
  ) => { id?: string } | undefined;
  emptyMessage?: string;
}

vi.mock("@gravity-ui/uikit", () => ({
  Table: ({ data, columns, getRowDescriptor, emptyMessage }: MockTableProps) => (
    <table>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column.id}>{column.name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.map((row, index) => (
          <tr key={getRowDescriptor?.(row, index)?.id ?? index}>
            {columns.map((column) => (
              <td key={column.id}>{column.template?.(row)}</td>
            ))}
          </tr>
        ))}
        {data.length === 0 && (
          <tr>
            <td>{emptyMessage}</td>
          </tr>
        )}
      </tbody>
    </table>
  ),
  PlaceholderContainer: ({ title }: { title: string }) => <div>{title}</div>,
  Skeleton: () => <div />,
}));

describe("Table", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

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
