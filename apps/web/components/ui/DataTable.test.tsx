import type { ColumnDef } from "@tanstack/react-table";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { DataTable } from "@/components/ui/DataTable";

type Row = { id: string; name: string; due: string };

const rows: Row[] = [
  { id: "1", name: "Alpha", due: "2026-05-10" },
  { id: "2", name: "Bravo", due: "2026-04-15" },
  { id: "3", name: "Charlie", due: "2026-06-01" },
];

const columns: ColumnDef<Row, unknown>[] = [
  { accessorKey: "name", header: "Name" },
  { accessorKey: "due", header: "Due" },
];

describe("DataTable", () => {
  it("filters rows via the accessible text input", async () => {
    const user = userEvent.setup();
    render(<DataTable completeData columns={columns} data={rows} />);
    const filter = screen.getByRole("textbox", { name: "Filter rows" });
    await user.type(filter, "brav");
    expect(screen.getByText("Bravo")).toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    expect(screen.queryByText("Charlie")).not.toBeInTheDocument();
    expect(screen.getByText(/1-1 of 1/)).toBeInTheDocument();
  });

  // Rows that open a record are covered in DataTable.row-navigation.test.tsx:
  // a link in the first cell, never a button-role row around the row's links.

  it("pins only the last column when the caller asks, so row actions stay on screen", () => {
    const { unmount } = render(<DataTable completeData columns={columns} data={rows} pinLastColumn />);
    const pinnedRow = screen.getByText("Bravo").closest("tr") as HTMLElement;
    const cells = Array.from(pinnedRow.querySelectorAll("td"));
    // Pinned from 40rem up; below that the table stacks into labelled rows so nothing is covered.
    expect(cells.at(-1)?.className).toMatch(/@min-\[40rem\]:sticky @min-\[40rem\]:right-0/);
    expect(cells[0].className).not.toMatch(/sticky/);
    expect(screen.getByRole("columnheader", { name: "Due" }).className).toMatch(/@min-\[40rem\]:sticky/);
    expect(pinnedRow.closest("table")?.className).toMatch(/@max-\[40rem\]:stacked-table/);
    expect(cells.map((cell) => cell.dataset.label)).toEqual(["Name", "Due"]);
    unmount();
    render(<DataTable completeData columns={columns} data={rows} />);
    const plainRow = screen.getByText("Bravo").closest("tr") as HTMLElement;
    const plainTable = plainRow.closest("table") as HTMLElement;
    const plainCells = Array.from(plainRow.querySelectorAll("td"));
    expect(plainRow.innerHTML).not.toMatch(/sticky/);
    expect(plainTable.parentElement?.className).toMatch(/@container/);
    expect(plainTable.className).toMatch(/@max-\[40rem\]:stacked-table/);
    expect(plainCells.map((cell) => cell.dataset.label)).toEqual(["Name", "Due"]);
  });

  it("labels Previous and Next pagination buttons for screen readers", () => {
    render(<DataTable completeData columns={columns} data={rows} />);
    expect(screen.getByRole("button", { name: /Previous page/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Next page/i })).toBeInTheDocument();
  });

  it("applies custom search input id/label and per-row testid, aria-current, and className", () => {
    render(
      <DataTable
        completeData
        columns={columns}
        data={rows}
        searchInputId="custom-table-search"
        searchAriaLabel="Search custom records"
        rowTestId={(row) => `custom-row-${row.id}`}
        rowAriaCurrent={(row) => (row.id === "2" ? "true" : undefined)}
        rowClassName={(row) => (row.id === "2" ? "bg-[var(--color-brand-50)]" : undefined)}
      />,
    );
    const searchInput = screen.getByLabelText("Search custom records");
    expect(searchInput).toHaveAttribute("id", "custom-table-search");

    const row1 = screen.getByTestId("custom-row-1");
    expect(row1).not.toHaveAttribute("aria-current");
    expect(row1.className).not.toContain("bg-[var(--color-brand-50)]");

    const row2 = screen.getByTestId("custom-row-2");
    expect(row2).toHaveAttribute("aria-current", "true");
    expect(row2.className).toContain("bg-[var(--color-brand-50)]");
  });
});

describe("DataTable data contract", () => {
  it("does not compile without saying whether rows are complete or a server page", () => {
    const columns: ColumnDef<{ id: string }>[] = [{ accessorKey: "id", header: "Id" }];
    // @ts-expect-error A caller must pass completeData or server (B4-ADJ-03, Nov 24 rows 4-5).
    const element = <DataTable columns={columns} data={[{ id: "a" }]} />;
    expect(element).toBeTruthy();
  });
});
