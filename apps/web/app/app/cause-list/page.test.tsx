import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { downloadCauseListPdfMock, previewCauseListMock } = vi.hoisted(() => ({
  downloadCauseListPdfMock: vi.fn(),
  previewCauseListMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  downloadCauseListPdf: downloadCauseListPdfMock,
  previewCauseList: previewCauseListMock,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import CauseListPage from "./page";

function withClient(node: ReactNode): ReactNode {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

describe("CauseListPage", () => {
  beforeEach(() => {
    downloadCauseListPdfMock.mockReset();
    previewCauseListMock.mockReset();
    previewCauseListMock.mockResolvedValue({
      rows: [
        {
          serial_number: 1,
          file_number: "GBA-2026-001",
          court_name: "Delhi High Court",
          case_number: "CS(COMM) 1/2026",
          case_title: "GBA Client v Respondent",
          judge_name: "Not available",
          court_number: "12",
          item_number: "4",
          court_item: "12/4",
          lawyers_appearing: "Lead Lawyer",
          hearing_date: "2026-06-10",
          source: "hearings",
          source_ref: "hearing-1",
          matter_id: "matter-1",
          missing_field_warnings: ["Judge name not available"],
        },
      ],
      row_count: 1,
      generated_at: "2026-06-06T10:00:00Z",
    });
    downloadCauseListPdfMock.mockResolvedValue(undefined);
  });

  /** Renders the page and lets the list it opens with arrive, so a test counts only its own requests. */
  async function renderArrived() {
    const view = render(withClient(<CauseListPage />));
    await waitFor(() => expect(previewCauseListMock).toHaveBeenCalledTimes(1));
    await screen.findByText("1 row");
    previewCauseListMock.mockClear();
    return view;
  }

  // UX rework Phase 4 (5 Dec 2026): the page opens on tomorrow's list.
  it("opens with tomorrow's list already shown, before anything is clicked", async () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const iso = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(
      tomorrow.getDate(),
    ).padStart(2, "0")}`;

    // Hold the answer back so the state before it arrives can be read.
    const answer = previewCauseListMock.getMockImplementation()!;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    previewCauseListMock.mockImplementationOnce(async (...args: unknown[]) => {
      await held;
      return answer(...args);
    });

    render(withClient(<CauseListPage />));

    expect(await screen.findByRole("status")).toHaveTextContent("Loading the list…");
    expect(screen.queryByText("No preview yet")).toBeNull();
    release();
    expect(await screen.findByText("GBA-2026-001")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(previewCauseListMock).toHaveBeenCalledExactlyOnceWith({
      date_from: iso,
      date_to: iso,
      court: null,
      practice_area: null,
      matter_status: null,
      include_disposed: false,
      source: "both",
      sort: "court",
      overrides: [],
    });
    expect(screen.getByLabelText("From")).toHaveValue(iso);
    expect(screen.getByLabelText("To")).toHaveValue(iso);
  });

  it("shows Disposed as the disposed status filter label", () => {
    render(withClient(<CauseListPage />));

    const statusSelect = screen.getByLabelText("Status");
    expect(within(statusSelect).getByRole("option", { name: "Disposed" })).toHaveValue(
      "disposed",
    );
    expect(within(statusSelect).queryByRole("option", { name: "Closed" })).not.toBeInTheDocument();
    expect(within(statusSelect).queryByRole("option", { name: "Close" })).not.toBeInTheDocument();
  });

  it("previews cause-list rows with explicit missing-field warnings", async () => {
    const user = userEvent.setup();
    await renderArrived();

    await user.clear(screen.getByLabelText("Court"));
    await user.type(screen.getByLabelText("Court"), "Delhi High Court");
    await user.click(screen.getByRole("button", { name: /Preview/i }));

    await waitFor(() => expect(previewCauseListMock).toHaveBeenCalledTimes(1));
    expect(previewCauseListMock).toHaveBeenCalledWith(
      expect.objectContaining({
        court: "Delhi High Court",
        matter_status: null,
        include_disposed: false,
        source: "both",
        sort: "court",
      }),
    );
    expect(await screen.findByText("GBA-2026-001")).toBeInTheDocument();
    expect(screen.getByText("Not available")).toBeInTheDocument();
    expect(screen.getByText("1 row")).toBeInTheDocument();
    expect(screen.getByText("pending")).toBeInTheDocument();
  });

  it("downloads the PDF with the current filters", async () => {
    const user = userEvent.setup();
    await renderArrived();

    await user.click(screen.getByLabelText("Include disposed"));
    await user.selectOptions(screen.getByLabelText("Status"), "disposed");
    await user.click(screen.getByRole("button", { name: /^PDF$/i }));

    await waitFor(() => expect(downloadCauseListPdfMock).toHaveBeenCalledTimes(1));
    expect(downloadCauseListPdfMock).toHaveBeenCalledWith(
      expect.objectContaining({
        include_disposed: true,
        matter_status: "disposed",
      }),
    );
  });
  it("shows the server's Court/Item and Lawyer for a hearing row (BUG-004)", async () => {
    const user = userEvent.setup();
    previewCauseListMock.mockResolvedValue({
      rows: [
        {
          serial_number: 1,
          file_number: "9587",
          court_name: "Delhi High Court",
          case_number: "CRL.M.C. 1/2026",
          case_title: "Sh. Satish Kumar Mehani v State",
          judge_name: "Not available",
          court_number: "04",
          item_number: "Not available",
          court_item: "04",
          lawyers_appearing: "Arjun Mehta",
          hearing_date: "2026-12-01",
          source: "hearings",
          source_ref: "hearing-9587",
          missing_field_warnings: ["item number not available"],
        },
      ],
      generated_at: "2026-12-01T10:00:00Z",
      filters: {},
    });
    await renderArrived();
    await user.click(screen.getByRole("button", { name: /Preview/i }));
    const row = await screen.findByTestId("cause-list-row-1");
    // Never the old client-side "court/item" join ("04/Not available").
    expect(within(row).getByTestId("cause-list-court-item")).toHaveTextContent(/^04$/);
    expect(within(row).getByTestId("cause-list-lawyer")).toHaveTextContent(/^Arjun Mehta$/);
    expect(row).not.toHaveTextContent("04/Not available");
  });

  it("edits a row for this list only and sends the edit to the preview and the PDF", async () => {
    const user = userEvent.setup();
    await renderArrived();
    await user.click(screen.getByRole("button", { name: /Preview/i }));
    await screen.findByTestId("cause-list-row-1");
    await user.click(screen.getByRole("button", { name: "Edit row 1 for this list" }));
    const form = screen.getByRole("form", { name: "Edit row 1 for this list" });
    expect(within(form).getByText(/matter record is not changed/i)).toBeInTheDocument();
    const courtNumber = within(form).getByLabelText("Court number");
    expect(courtNumber).toHaveValue("12");
    await user.clear(courtNumber);
    await user.type(courtNumber, "05");
    await user.type(within(form).getByLabelText("Lawyer appearing"), " with Priya Rao");
    await user.click(within(form).getByRole("button", { name: "Apply to this list" }));

    const expected = [
      {
        source: "hearings",
        source_ref: "hearing-1",
        court_number: "05",
        lawyers_appearing: "Lead Lawyer with Priya Rao",
      },
    ];
    await waitFor(() =>
      expect(previewCauseListMock).toHaveBeenLastCalledWith(expect.objectContaining({ overrides: expected })),
    );
    expect(await screen.findByTestId("cause-list-edit-banner")).toHaveTextContent(/1 row edited for this list only/);

    await user.click(screen.getByRole("button", { name: /^PDF$/i }));
    await waitFor(() =>
      expect(downloadCauseListPdfMock).toHaveBeenCalledWith(expect.objectContaining({ overrides: expected })),
    );

    // A different filter set is a different list: the edit no longer applies.
    await user.type(screen.getByLabelText("Court"), "Bombay");
    expect(screen.queryByTestId("cause-list-edit-banner")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^PDF$/i }));
    await waitFor(() => expect(downloadCauseListPdfMock).toHaveBeenCalledTimes(2));
    expect(downloadCauseListPdfMock).toHaveBeenLastCalledWith(expect.objectContaining({ overrides: [] }));
  });

  it("a second edit of the same row keeps the first edit's fields (review finding)", async () => {
    const user = userEvent.setup();
    const edited = {
      serial_number: 1, file_number: "GBA-2026-001", court_name: "Delhi High Court",
      case_number: "CS(COMM) 1/2026", case_title: "GBA Client v Respondent", judge_name: "Not available",
      court_number: "05", item_number: "4", court_item: "05/4", lawyers_appearing: "Lead Lawyer",
      hearing_date: "2026-06-10", source: "hearings", source_ref: "hearing-1",
      overridden_fields: ["court_number"], missing_field_warnings: [],
    };
    await renderArrived();
    await user.click(screen.getByRole("button", { name: /Preview/i }));
    await screen.findByTestId("cause-list-row-1");
    // First edit: court number only.
    await user.click(screen.getByRole("button", { name: "Edit row 1 for this list" }));
    let form = screen.getByRole("form", { name: "Edit row 1 for this list" });
    await user.clear(within(form).getByLabelText("Court number"));
    await user.type(within(form).getByLabelText("Court number"), "05");
    previewCauseListMock.mockResolvedValueOnce({ rows: [edited], generated_at: "2026-06-06T10:00:00Z", filters: {} });
    await user.click(within(form).getByRole("button", { name: "Apply to this list" }));
    await waitFor(() => expect(previewCauseListMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId("cause-list-court-item")).toHaveTextContent("05/4"));
    // Second edit: only the lawyer. The court edit must survive.
    await user.click(screen.getByRole("button", { name: "Edit row 1 for this list" }));
    form = screen.getByRole("form", { name: "Edit row 1 for this list" });
    expect(within(form).getByLabelText("Court number")).toHaveValue("05");
    await user.clear(within(form).getByLabelText("Lawyer appearing"));
    await user.type(within(form).getByLabelText("Lawyer appearing"), "Priya Rao");
    await user.click(within(form).getByRole("button", { name: "Apply to this list" }));
    await waitFor(() => expect(previewCauseListMock).toHaveBeenLastCalledWith(expect.objectContaining({
      overrides: [{ source: "hearings", source_ref: "hearing-1", court_number: "05", lawyers_appearing: "Priya Rao" }],
    })));
  });

  it("sorting keeps edits; a filter change clears the preview and its edits together", async () => {
    const user = userEvent.setup();
    await renderArrived();
    await user.click(screen.getByRole("button", { name: /Preview/i }));
    await screen.findByTestId("cause-list-row-1");
    await user.click(screen.getByRole("button", { name: "Edit row 1 for this list" }));
    const form = screen.getByRole("form", { name: "Edit row 1 for this list" });
    await user.type(within(form).getByLabelText("Item number"), "9");
    await user.click(within(form).getByRole("button", { name: "Apply to this list" }));
    expect(await screen.findByTestId("cause-list-edit-banner")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Sort"), "lawyer");
    expect(screen.getByTestId("cause-list-edit-banner")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^PDF$/i }));
    await waitFor(() => expect(downloadCauseListPdfMock).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: "lawyer",
      overrides: [expect.objectContaining({ source_ref: "hearing-1" })],
    })));

    await user.type(screen.getByLabelText("Court"), "Bombay");
    expect(screen.queryByTestId("cause-list-edit-banner")).not.toBeInTheDocument();
    // No stale rows or "Edited" markers remain on screen.
    expect(screen.queryByTestId("cause-list-row-1")).not.toBeInTheDocument();
    expect(screen.getByText("No preview yet")).toBeInTheDocument();
  });
});

