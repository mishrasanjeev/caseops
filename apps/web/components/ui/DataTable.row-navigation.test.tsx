import type { ColumnDef } from "@tanstack/react-table";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Next's Link prevents the browser navigation and routes on the client; this
// stand-in records each activation the same way so the test can count them.
const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children, onClick, ...rest }: {
    href: string;
    children: ReactNode;
    onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  }) => (
    <a
      href={href}
      {...rest}
      onClick={(event) => {
        onClick?.(event);
        event.preventDefault();
        navigate(href, { ctrlKey: event.ctrlKey, metaKey: event.metaKey });
      }}
    >
      {children}
    </a>
  ),
}));

import { DataTable } from "@/components/ui/DataTable";

type Row = { id: string; code: string; title: string };

const rows: Row[] = [
  { id: "m1", code: "ALPHA-1", title: "Alpha v State" },
  { id: "m2", code: "BRAVO-2", title: "Bravo v Union" },
  { id: "m3", code: "CHARLIE-3", title: "Charlie v Board" },
];

const innerLinkClick = vi.fn();
const innerButtonClick = vi.fn();
const statusChange = vi.fn();

function DialogCell({ row }: { row: Row }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Dispose {row.code}
      </button>
      {open
        ? createPortal(
            <div role="dialog" aria-label={`Dispose ${row.code}`}>
              <p>Reason text for {row.code}</p>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

// The shape of the Matters list: a plain first column, then cells holding a
// link (Next hearing, Court website), a select and a lifecycle button.
const columns: ColumnDef<Row, unknown>[] = [
  { accessorKey: "code", header: "Code" },
  { accessorKey: "title", header: "Matter" },
  {
    id: "hearing",
    header: "Next hearing",
    cell: (ctx) => (
      <a href={`/court/${ctx.row.original.id}`} onClick={(event) => { event.preventDefault(); innerLinkClick(ctx.row.original.id); }}>
        Court website for {ctx.row.original.code}
      </a>
    ),
  },
  {
    id: "status",
    header: "Status",
    cell: (ctx) => (
      <div>
        <select aria-label={`Status for ${ctx.row.original.code}`} defaultValue="active" onChange={() => statusChange(ctx.row.original.id)}>
          <option value="active">Active</option>
          <option value="on_hold">On hold</option>
        </select>
        <button type="button" onClick={() => innerButtonClick(ctx.row.original.id)}>
          Note {ctx.row.original.code}
        </button>
        <DialogCell row={ctx.row.original} />
      </div>
    ),
  },
];

function renderTable() {
  return render(
    <DataTable
      completeData
      columns={columns}
      data={rows}
      getRowId={(row) => row.id}
      rowHref={(row) => `/app/matters/${row.id}`}
    />,
  );
}

function bodyRow(code: string): HTMLElement {
  const row = screen.getByText(code).closest("tr");
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

describe("DataTable row navigation (A22, axe nested-interactive)", () => {
  beforeEach(() => {
    navigate.mockClear();
    innerLinkClick.mockClear();
    innerButtonClick.mockClear();
    statusChange.mockClear();
  });

  it("keeps rows as table rows and opens each through a real link in its first cell", () => {
    renderTable();
    for (const row of rows) {
      const tr = bodyRow(row.code);
      // No button role or tab stop on the row: its controls stay reachable.
      expect(tr).not.toHaveAttribute("role");
      expect(tr).not.toHaveAttribute("tabindex");
      expect(tr.closest("[role='button']")).toBeNull();
      const cells = within(tr).getAllByRole("cell");
      const primary = within(cells[0]).getByRole("link", { name: row.code });
      expect(primary).toHaveAttribute("href", `/app/matters/${row.id}`);
      // The row's other links are separate, reachable controls, not nested in a button.
      expect(within(tr).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
        `/app/matters/${row.id}`,
        `/court/${row.id}`,
      ]);
    }
    // Every data row is still announced as a row of the table.
    expect(screen.getAllByRole("row")).toHaveLength(rows.length + 1);
    expect(document.querySelectorAll("[role='button']")).toHaveLength(0);
  });

  it("opens the row from a click anywhere that is not another control", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(screen.getByText("Bravo v Union"));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenLastCalledWith("/app/matters/m2", { ctrlKey: false, metaKey: false });

    await user.click(within(bodyRow("CHARLIE-3")).getAllByRole("cell")[3]);
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenLastCalledWith("/app/matters/m3", { ctrlKey: false, metaKey: false });

    // A click on the primary link itself opens the row once, not twice.
    await user.click(screen.getByRole("link", { name: "ALPHA-1" }));
    expect(navigate).toHaveBeenCalledTimes(3);
    expect(navigate).toHaveBeenLastCalledWith("/app/matters/m1", { ctrlKey: false, metaKey: false });
  });

  it("keeps modifier keys so Ctrl or Cmd click on a row behaves like the link", () => {
    renderTable();
    fireEvent.click(screen.getByText("Alpha v State"), { ctrlKey: true });
    expect(navigate).toHaveBeenLastCalledWith("/app/matters/m1", { ctrlKey: true, metaKey: false });
    fireEvent.click(screen.getByText("Alpha v State"), { metaKey: true });
    expect(navigate).toHaveBeenLastCalledWith("/app/matters/m1", { ctrlKey: false, metaKey: true });
  });

  it("does not open the row from its inner link, select, button or portalled dialog", async () => {
    const user = userEvent.setup();
    renderTable();

    await user.click(screen.getByRole("link", { name: "Court website for BRAVO-2" }));
    expect(innerLinkClick).toHaveBeenCalledWith("m2");

    await user.selectOptions(screen.getByLabelText("Status for BRAVO-2"), "on_hold");
    expect(statusChange).toHaveBeenCalledWith("m2");

    await user.click(screen.getByRole("button", { name: "Note BRAVO-2" }));
    expect(innerButtonClick).toHaveBeenCalledWith("m2");

    await user.click(screen.getByRole("button", { name: "Dispose BRAVO-2" }));
    const dialog = screen.getByRole("dialog", { name: "Dispose BRAVO-2" });
    // React bubbles a portal's click through the cell; it must not open the row.
    await user.click(within(dialog).getByText("Reason text for BRAVO-2"));

    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not open the row when a click ends a text selection inside it", () => {
    renderTable();
    const title = screen.getByText("Bravo v Union");
    const selection = window.getSelection();
    expect(selection).not.toBeNull();
    const range = document.createRange();
    range.selectNodeContents(title);
    selection!.removeAllRanges();
    selection!.addRange(range);
    fireEvent.click(title);
    expect(navigate).not.toHaveBeenCalled();
    selection!.removeAllRanges();
    fireEvent.click(title);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("puts keyboard focus on the row's link, which Enter opens, and keeps inner controls in the tab order", async () => {
    const user = userEvent.setup();
    renderTable();
    const filter = screen.getByRole("textbox", { name: "Filter rows" });
    filter.focus();
    // Filter, then the two sortable headers, then each row's controls in order.
    const stops: string[] = [];
    for (let index = 0; index < 8; index += 1) {
      await user.tab();
      const active = document.activeElement as HTMLElement;
      stops.push(active.getAttribute("aria-label") ?? active.textContent?.trim() ?? active.tagName);
    }
    expect(stops).toEqual([
      "Code", "Matter",
      "ALPHA-1", "Court website for ALPHA-1", "Status for ALPHA-1", "Note ALPHA-1", "Dispose ALPHA-1",
      "BRAVO-2",
    ]);
    const primary = screen.getByRole("link", { name: "BRAVO-2" });
    expect(primary).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenLastCalledWith("/app/matters/m2", { ctrlKey: false, metaKey: false });
  });

  it("renders no link or row handler when rows do not open", async () => {
    const user = userEvent.setup();
    render(<DataTable completeData columns={columns.slice(0, 2)} data={rows} />);
    const tr = bodyRow("ALPHA-1");
    expect(within(tr).queryByRole("link")).toBeNull();
    expect(tr.className).not.toMatch(/cursor-pointer/);
    await user.click(screen.getByText("Alpha v State"));
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("DataTable row navigation contract", () => {
  it("no longer accepts a click handler that turns the row into a button", () => {
    const element = (
      // @ts-expect-error onRowClick made each row a button around its links (A22); pass rowHref.
      <DataTable completeData columns={columns} data={rows} onRowClick={() => undefined} />
    );
    expect(element).toBeTruthy();
  });
});
