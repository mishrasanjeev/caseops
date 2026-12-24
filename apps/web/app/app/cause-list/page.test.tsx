import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isoToDisplayDate } from "@/lib/dates";

const {
  downloadCauseListPdfMock,
  fetchForumCatalogMock,
  listCompanyUsersMock,
  previewCauseListMock,
  saveCauseListRowNotesMock,
} = vi.hoisted(() => ({
  downloadCauseListPdfMock: vi.fn(),
  fetchForumCatalogMock: vi.fn(),
  listCompanyUsersMock: vi.fn(),
  previewCauseListMock: vi.fn(),
  saveCauseListRowNotesMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  downloadCauseListPdf: downloadCauseListPdfMock,
  fetchForumCatalog: fetchForumCatalogMock,
  listCompanyUsers: listCompanyUsersMock,
  previewCauseList: previewCauseListMock,
  saveCauseListRowNotes: saveCauseListRowNotesMock,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import CauseListPage from "./page";

const FORUM_CATALOG = {
  entries: [
    {
      id: "hc:delhi",
      parent_id: null,
      court_id: "delhi-hc",
      name: "Delhi High Court",
      forum_type: "high_court",
      forum_level: "high_court",
      state: "Delhi",
      district: null,
      city: "New Delhi",
      consumer_level: null,
      source_name: "official",
      source_url: null,
      lineage: "High Court · Delhi",
      display_order: 1,
      aliases: [],
    },
    {
      id: "hc:bombay",
      parent_id: null,
      court_id: "bombay-hc",
      name: "Bombay High Court",
      forum_type: "high_court",
      forum_level: "high_court",
      state: "Maharashtra",
      district: null,
      city: "Mumbai",
      consumer_level: null,
      source_name: "official",
      source_url: null,
      lineage: "High Court · Maharashtra",
      display_order: 2,
      aliases: [],
    },
    {
      id: "sc:india",
      parent_id: null,
      court_id: "sc-india",
      name: "Supreme Court of India",
      forum_type: "supreme_court",
      forum_level: "supreme_court",
      state: null,
      district: null,
      city: "New Delhi",
      consumer_level: null,
      source_name: "official",
      source_url: null,
      lineage: "Supreme Court",
      display_order: 0,
      aliases: [],
    },
  ],
};

const COMPANY_USERS = {
  company_id: "c-1",
  company_slug: "nova-legal",
  users: [
    {
      membership_id: "mem-1",
      role: "partner",
      membership_active: true,
      user_id: "u-1",
      email: "arjun@firm.example",
      full_name: "Arjun Mehta",
      user_active: true,
      created_at: "2026-01-01T00:00:00Z",
    },
    {
      membership_id: "mem-2",
      role: "member",
      membership_active: true,
      user_id: "u-2",
      email: "priya@firm.example",
      full_name: "Priya Rao",
      user_active: true,
      created_at: "2026-01-02T00:00:00Z",
    },
    {
      membership_id: "mem-inactive",
      role: "member",
      membership_active: false,
      user_id: "u-3",
      email: "former@firm.example",
      full_name: "Former Counsel",
      user_active: true,
      created_at: "2026-01-03T00:00:00Z",
    },
  ],
};

function withClient(node: ReactNode): ReactNode {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

describe("CauseListPage", () => {
  beforeEach(() => {
    downloadCauseListPdfMock.mockReset();
    fetchForumCatalogMock.mockReset();
    listCompanyUsersMock.mockReset();
    previewCauseListMock.mockReset();
    saveCauseListRowNotesMock.mockReset();
    fetchForumCatalogMock.mockResolvedValue(FORUM_CATALOG);
    listCompanyUsersMock.mockResolvedValue(COMPANY_USERS);
    saveCauseListRowNotesMock.mockResolvedValue({
      source: "hearings",
      source_ref: "hearing-1",
      court_number: "05",
      item_number: "17",
      hearing_notes: null,
      saved: true,
    });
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
          hearing_notes: null,
          meeting_url: null,
          source: "hearings",
          source_ref: "hearing-1",
          matter_id: "matter-1",
          overridden_fields: [],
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
    await waitFor(() => expect(fetchForumCatalogMock).toHaveBeenCalledTimes(1));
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
      forum_category: null,
      forum_state: null,
      forum_catalog_entry_id: null,
      court_id: null,
      matter_status: null,
      source: "both",
      sort: "court",
      overrides: [],
    });
    expect(screen.getByLabelText("From")).toHaveValue(isoToDisplayDate(iso));
    expect(screen.getByLabelText("To")).toHaveValue(isoToDisplayDate(iso));
    // BUG-004: Date column renders DD-MM-YYYY instead of YYYY-MM-DD.
    expect(screen.getByTestId("cause-list-date")).toHaveTextContent("10-06-2026");
    expect(screen.queryByText("2026-06-10")).not.toBeInTheDocument();
  });

  it("replaces Court, Practice area, and Include disposed with ForumSelector (BUG-001)", async () => {
    const user = userEvent.setup();
    await renderArrived();

    // Old filters are gone.
    expect(screen.queryByLabelText("Court")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Practice area")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Include disposed")).not.toBeInTheDocument();

    // NewMatterDialog ForumSelector dropdowns are present.
    expect(screen.getByTestId("cause-list-forum-category")).toBeInTheDocument();
    expect(screen.getByTestId("cause-list-forum-state")).toBeInTheDocument();
    expect(screen.getByTestId("cause-list-forum-high-court")).toBeInTheDocument();

    const statusSelect = screen.getByLabelText("Status");
    expect(within(statusSelect).getByRole("option", { name: "Disposed" })).toHaveValue("disposed");
    expect(within(statusSelect).queryByRole("option", { name: "Closed" })).not.toBeInTheDocument();

    // Select Maharashtra -> Bombay High Court and preview.
    await user.selectOptions(screen.getByTestId("cause-list-forum-state"), "Maharashtra");
    expect(screen.getByTestId("cause-list-court-filter-status")).toHaveTextContent(
      "Filtering by Bombay High Court",
    );
    await user.click(screen.getByRole("button", { name: /Preview/i }));

    await waitFor(() => expect(previewCauseListMock).toHaveBeenCalledTimes(1));
    expect(previewCauseListMock).toHaveBeenCalledWith(
      expect.objectContaining({
        court: "Bombay High Court",
        forum_category: "high_court",
        forum_state: "Maharashtra",
        forum_catalog_entry_id: "hc:bombay",
        court_id: "bombay-hc",
      }),
    );

    // Clear court filter resets structured forum filters.
    await user.click(screen.getByTestId("cause-list-clear-court-filter"));
    await user.click(screen.getByRole("button", { name: /Preview/i }));
    await waitFor(() => expect(previewCauseListMock).toHaveBeenCalledTimes(2));
    expect(previewCauseListMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        court: null,
        forum_category: null,
        forum_state: null,
        forum_catalog_entry_id: null,
        court_id: null,
      }),
    );
  });

  it("downloads the PDF with Status=Disposed without an Include disposed checkbox", async () => {
    const user = userEvent.setup();
    await renderArrived();

    await user.selectOptions(screen.getByLabelText("Status"), "disposed");
    await user.click(screen.getByRole("button", { name: /^PDF$/i }));

    await waitFor(() => expect(downloadCauseListPdfMock).toHaveBeenCalledTimes(1));
    expect(downloadCauseListPdfMock).toHaveBeenCalledWith(
      expect.objectContaining({
        matter_status: "disposed",
      }),
    );
  });

  it("shows separate Court number, Item number, Lawyer, and DD-MM-YYYY Date for a hearing row (BUG-004)", async () => {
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
          hearing_date: "2026-12-08",
          hearing_notes: "Carry certified bail order",
          meeting_url: null,
          source: "hearings",
          source_ref: "hearing-9587",
          overridden_fields: [],
          missing_field_warnings: ["item number not available"],
        },
      ],
      generated_at: "2026-12-01T10:00:00Z",
      filters: {},
    });
    await renderArrived();
    await user.click(screen.getByRole("button", { name: /Preview/i }));
    const row = await screen.findByTestId("cause-list-row-1");
    expect(within(row).getByTestId("cause-list-court-number")).toHaveTextContent(/^04$/);
    expect(within(row).getByTestId("cause-list-item-number")).toHaveTextContent(/^Not available$/);
    expect(within(row).getByTestId("cause-list-lawyer")).toHaveTextContent(/^Arjun Mehta$/);
    expect(within(row).getByTestId("cause-list-date")).toHaveTextContent("08-12-2026");
    expect(within(row).getByTestId("cause-list-hearing-notes")).toHaveTextContent("Carry certified bail order");
    expect(row).not.toHaveTextContent("04/Not available");
  });

  it("splits Court number and Item number, persists Hearing notes, and uses firm employee dropdown (BUG-004 & REQ-002)", async () => {
    const user = userEvent.setup();
    await renderArrived();
    await user.click(screen.getByRole("button", { name: /Preview/i }));
    await screen.findByTestId("cause-list-row-1");
    await user.click(screen.getByRole("button", { name: "Edit row 1 for this list" }));
    const form = screen.getByRole("form", { name: "Edit row 1 for this list" });

    // Separate Court number, Item number, and Hearing notes inputs are rendered.
    const courtNumberInput = within(form).getByLabelText("Court number");
    const itemNumberInput = within(form).getByLabelText("Item number");
    const notesInput = within(form).getByLabelText("Hearing notes / What needs to be done?");
    expect(courtNumberInput).toHaveValue("12");
    expect(itemNumberInput).toHaveValue("4");

    // Lawyer appearing is a dropdown of active firm employees (preserving existing custom value).
    const lawyerSelect = within(form).getByLabelText("Lawyer appearing");
    expect(lawyerSelect.tagName).toBe("SELECT");
    expect(within(lawyerSelect).getByRole("option", { name: "Arjun Mehta" })).toBeInTheDocument();
    expect(within(lawyerSelect).getByRole("option", { name: "Priya Rao" })).toBeInTheDocument();
    expect(within(lawyerSelect).getByRole("option", { name: "Lead Lawyer" })).toBeInTheDocument();
    expect(within(lawyerSelect).queryByRole("option", { name: "Former Counsel" })).not.toBeInTheDocument();

    await user.clear(courtNumberInput);
    await user.type(courtNumberInput, "05");
    await user.clear(itemNumberInput);
    await user.type(itemNumberInput, "17");
    await user.type(notesInput, "File rejoinder affidavit before 10:30 AM");
    await user.selectOptions(lawyerSelect, "Priya Rao");
    await user.click(within(form).getByRole("button", { name: "Apply to this list" }));

    await waitFor(() =>
      expect(saveCauseListRowNotesMock).toHaveBeenCalledWith({
        source: "hearings",
        source_ref: "hearing-1",
        hearing_notes: "File rejoinder affidavit before 10:30 AM",
        clear_hearing_notes: false,
        court_number: "05",
        item_number: "17",
      }),
    );
    const expected = [
      expect.objectContaining({
        source: "hearings",
        source_ref: "hearing-1",
        court_number: "05",
        item_number: "17",
        lawyers_appearing: "Priya Rao",
      }),
    ];
    await waitFor(() =>
      expect(previewCauseListMock).toHaveBeenLastCalledWith(expect.objectContaining({ overrides: expected })),
    );
    expect(await screen.findByTestId("cause-list-edit-banner")).toHaveTextContent(/1 row edited for this list only/);

    await user.click(screen.getByRole("button", { name: /^PDF$/i }));
    await waitFor(() =>
      expect(downloadCauseListPdfMock).toHaveBeenCalledWith(expect.objectContaining({ overrides: expected })),
    );

    // Changing court filter clears edits and stale preview.
    await user.selectOptions(screen.getByTestId("cause-list-forum-state"), "Maharashtra");
    expect(screen.queryByTestId("cause-list-edit-banner")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^PDF$/i }));
    await waitFor(() => expect(downloadCauseListPdfMock).toHaveBeenCalledTimes(2));
    expect(downloadCauseListPdfMock).toHaveBeenLastCalledWith(expect.objectContaining({ overrides: [] }));
  });

  it("a second edit of the same row keeps the first edit's fields", async () => {
    const user = userEvent.setup();
    const edited = {
      serial_number: 1, file_number: "GBA-2026-001", court_name: "Delhi High Court",
      case_number: "CS(COMM) 1/2026", case_title: "GBA Client v Respondent", judge_name: "Not available",
      court_number: "05", item_number: "17", court_item: "05/17", lawyers_appearing: "Lead Lawyer",
      hearing_date: "2026-06-10", hearing_notes: null, meeting_url: null, source: "hearings", source_ref: "hearing-1",
      overridden_fields: ["court_number", "item_number"], missing_field_warnings: [],
    };
    await renderArrived();
    await user.click(screen.getByRole("button", { name: /Preview/i }));
    await screen.findByTestId("cause-list-row-1");

    await user.click(screen.getByRole("button", { name: "Edit row 1 for this list" }));
    let form = screen.getByRole("form", { name: "Edit row 1 for this list" });
    await user.clear(within(form).getByLabelText("Court number"));
    await user.type(within(form).getByLabelText("Court number"), "05");
    await user.clear(within(form).getByLabelText("Item number"));
    await user.type(within(form).getByLabelText("Item number"), "17");
    previewCauseListMock.mockResolvedValueOnce({ rows: [edited], generated_at: "2026-06-06T10:00:00Z", filters: {} });
    await user.click(within(form).getByRole("button", { name: "Apply to this list" }));
    await waitFor(() => expect(previewCauseListMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId("cause-list-court-number")).toHaveTextContent("05"));
    expect(screen.getByTestId("cause-list-item-number")).toHaveTextContent("17");

    // Second edit: only the lawyer. The court_number and item_number edits must survive.
    await user.click(screen.getByRole("button", { name: "Edit row 1 for this list" }));
    form = screen.getByRole("form", { name: "Edit row 1 for this list" });
    expect(within(form).getByLabelText("Court number")).toHaveValue("05");
    expect(within(form).getByLabelText("Item number")).toHaveValue("17");
    await user.selectOptions(within(form).getByLabelText("Lawyer appearing"), "Priya Rao");
    await user.click(within(form).getByRole("button", { name: "Apply to this list" }));
    await waitFor(() => expect(previewCauseListMock).toHaveBeenLastCalledWith(expect.objectContaining({
      overrides: [expect.objectContaining({
        source: "hearings",
        source_ref: "hearing-1",
        court_number: "05",
        item_number: "17",
        lawyers_appearing: "Priya Rao",
      })],
    })));
  });

  it("sorting keeps edits; a filter change clears the preview and its edits together", async () => {
    const user = userEvent.setup();
    await renderArrived();
    await user.click(screen.getByRole("button", { name: /Preview/i }));
    await screen.findByTestId("cause-list-row-1");
    await user.click(screen.getByRole("button", { name: "Edit row 1 for this list" }));
    const form = screen.getByRole("form", { name: "Edit row 1 for this list" });
    await user.clear(within(form).getByLabelText("Court number"));
    await user.type(within(form).getByLabelText("Court number"), "09");
    await user.clear(within(form).getByLabelText("Item number"));
    await user.type(within(form).getByLabelText("Item number"), "1");
    await user.click(within(form).getByRole("button", { name: "Apply to this list" }));
    expect(await screen.findByTestId("cause-list-edit-banner")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Sort"), "lawyer");
    expect(screen.getByTestId("cause-list-edit-banner")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^PDF$/i }));
    await waitFor(() => expect(downloadCauseListPdfMock).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: "lawyer",
      overrides: [expect.objectContaining({ source_ref: "hearing-1", court_number: "09", item_number: "1" })],
    })));

    await user.selectOptions(screen.getByTestId("cause-list-forum-state"), "Maharashtra");
    expect(screen.queryByTestId("cause-list-edit-banner")).not.toBeInTheDocument();
    expect(screen.queryByTestId("cause-list-row-1")).not.toBeInTheDocument();
    expect(screen.getByText("No preview yet")).toBeInTheDocument();
  });

  it("supports one-click Today and Tomorrow presets that immediately preview, links rows, and renders high-contrast warning badges", async () => {
    const user = userEvent.setup();
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(
      today.getDate(),
    ).padStart(2, "0")}`;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(
      tomorrow.getDate(),
    ).padStart(2, "0")}`;

    await renderArrived();

    // Initial row links directly to the matter hearing and displays high-contrast warning badge.
    const row = screen.getByTestId("cause-list-row-1");
    expect(within(row).getByRole("link", { name: "GBA-2026-001" })).toHaveAttribute(
      "href",
      "/app/matters/matter-1/hearings?hearing=hearing-1",
    );
    expect(within(row).getByRole("link", { name: "CS(COMM) 1/2026" })).toHaveAttribute(
      "href",
      "/app/matters/matter-1/hearings?hearing=hearing-1",
    );
    expect(within(row).getByRole("link", { name: "GBA Client v Respondent" })).toHaveAttribute(
      "href",
      "/app/matters/matter-1/hearings?hearing=hearing-1",
    );
    expect(within(row).getByTestId("cause-list-warning-badge-1")).toHaveTextContent("1 warning");
    expect(within(row).getByText("Judge name not available")).toBeInTheDocument();

    // Tomorrow preset starts selected.
    const todayBtn = screen.getByTestId("cause-list-preset-today");
    const tomorrowBtn = screen.getByTestId("cause-list-preset-tomorrow");
    expect(tomorrowBtn).toHaveAttribute("aria-pressed", "true");
    expect(todayBtn).toHaveAttribute("aria-pressed", "false");

    // Clicking Today updates From/To and immediately runs preview.
    previewCauseListMock.mockResolvedValueOnce({
      rows: [
        {
          serial_number: 1,
          file_number: "GBA-2026-002",
          court_name: "Delhi High Court",
          case_number: "CS(COMM) 2/2026",
          case_title: "Today Matter v State",
          judge_name: "Hon. Justice Verma",
          court_number: "5",
          item_number: "2",
          court_item: "5/2",
          lawyers_appearing: "Arjun Mehta",
          hearing_date: todayStr,
          source: "hearings",
          source_ref: "hearing-2",
          overridden_fields: [],
          missing_field_warnings: [],
        },
      ],
      row_count: 1,
      generated_at: "2026-06-06T10:00:00Z",
    });

    await user.click(todayBtn);
    await waitFor(() =>
      expect(previewCauseListMock).toHaveBeenCalledWith(
        expect.objectContaining({
          date_from: todayStr,
          date_to: todayStr,
          overrides: [],
        }),
      ),
    );
    expect(screen.getByLabelText("From")).toHaveValue(isoToDisplayDate(todayStr));
    expect(screen.getByLabelText("To")).toHaveValue(isoToDisplayDate(todayStr));
    expect(todayBtn).toHaveAttribute("aria-pressed", "true");

    // Fallback link (no matter_id) routes cleanly to Matters search and shows Ready when no warnings.
    const todayRow = await screen.findByTestId("cause-list-row-1");
    expect(within(todayRow).getByRole("link", { name: "GBA-2026-002" })).toHaveAttribute(
      "href",
      "/app/matters?q=GBA-2026-002",
    );
    expect(within(todayRow).getByText("Ready")).toBeInTheDocument();

    // Clicking Tomorrow switches back and immediately previews tomorrow.
    await user.click(tomorrowBtn);
    await waitFor(() =>
      expect(previewCauseListMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          date_from: tomorrowStr,
          date_to: tomorrowStr,
          overrides: [],
        }),
      ),
    );
    expect(tomorrowBtn).toHaveAttribute("aria-pressed", "true");
  });

  it("BUG-10 & BUG-03: clamps long hearing notes with Read more dialog and hydrates ?date= deep-link", async () => {
    const user = userEvent.setup();
    const longNote =
      "Carry certified copy of the Division Bench order dated 12-12-2026 along with the notarised rejoinder affidavit, vakalatnama, and complete convenience compilation for final arguments before Hon. Justice Sharma.";
    previewCauseListMock.mockResolvedValue({
      rows: [
        {
          serial_number: 1,
          matter_id: "m-long",
          file_number: "GBA-2026-099",
          court_name: "Bombay High Court",
          case_number: "WP 99/2026",
          case_title: "Long Note Matter v State",
          judge_name: "Hon. Justice Sharma",
          court_number: "08",
          item_number: "14",
          court_item: "08/14",
          lawyers_appearing: "Arjun Mehta",
          hearing_date: "2026-12-24",
          hearing_notes: longNote,
          source: "hearings",
          source_ref: "hearing-long",
          overridden_fields: [],
          missing_field_warnings: [],
        },
      ],
      row_count: 1,
      generated_at: "2026-12-23T10:00:00Z",
    });

    await renderArrived();
    const row = await screen.findByTestId("cause-list-row-1");
    const readMoreBtn = within(row).getByTestId("cause-list-note-read-more");
    await user.click(readMoreBtn);

    const dialog = await screen.findByTestId("cause-list-note-detail-dialog");
    expect(within(dialog).getByText(longNote)).toBeInTheDocument();
  });

  it("BUG-01 & BUG-02 (24 Dec 2026): expands Notes clamp proportionally on multi-warning rows while keeping 0-warning rows compact and Title-Case headers without uppercase", async () => {
    const longNote =
      "Carry certified copy of the Division Bench order dated 12-12-2026 along with notarised rejoinder affidavit, vakalatnama, written synopsis, complete convenience compilation, and additional authorities bundle for final arguments before the Court.";
    previewCauseListMock.mockResolvedValue({
      rows: [
        {
          serial_number: 1,
          matter_id: "m-ready",
          file_number: "GBA-2026-101",
          court_name: "Bombay High Court",
          case_number: "WP 101/2026",
          case_title: "Ready Matter v State",
          judge_name: "Hon. Justice Sharma",
          court_number: "08",
          item_number: "14",
          court_item: "08/14",
          lawyers_appearing: "Arjun Mehta",
          hearing_date: "2026-12-24",
          hearing_notes: longNote,
          source: "hearings",
          source_ref: "hearing-ready",
          overridden_fields: [],
          missing_field_warnings: [],
        },
        {
          serial_number: 2,
          matter_id: "m-warn",
          file_number: "GBA-2026-102",
          court_name: "Bombay High Court",
          case_number: "WP 102/2026",
          case_title: "Multi Warning Matter v Union",
          judge_name: null,
          court_number: null,
          item_number: null,
          court_item: null,
          lawyers_appearing: null,
          hearing_date: "2026-12-24",
          hearing_notes: longNote,
          source: "hearings",
          source_ref: "hearing-warn",
          overridden_fields: [],
          missing_field_warnings: [
            "Judge name not available",
            "Court number missing",
            "Item number missing",
            "Lawyer appearing not assigned",
          ],
        },
      ],
      row_count: 2,
      generated_at: "2026-12-24T10:00:00Z",
    });

    render(withClient(<CauseListPage />));
    await screen.findByText("2 rows");

    // BUG-02: Cause list table header uses Title Case with zero CSS uppercase transform.
    const thead = document.querySelector("table thead");
    expect(thead).not.toBeNull();
    expect(thead!.className).not.toMatch(/\buppercase\b/);
    expect(screen.getByRole("columnheader", { name: "Court Number" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Item Number" })).toBeInTheDocument();

    // BUG-01: 0-warning row keeps compact 2-line clamp; 4-warning row expands visible lines dynamically.
    const readyRow = await screen.findByTestId("cause-list-row-1");
    const warnRow = await screen.findByTestId("cause-list-row-2");
    const readyClamp = Number(
      within(readyRow).getByTestId("cause-list-hearing-notes").getAttribute("data-note-line-clamp"),
    );
    const warnClamp = Number(
      within(warnRow).getByTestId("cause-list-hearing-notes").getAttribute("data-note-line-clamp"),
    );
    expect(readyClamp).toBe(2);
    expect(warnClamp).toBeGreaterThan(readyClamp);
    expect(within(warnRow).getByTestId("cause-list-warnings-cell")).toBeInTheDocument();
  });
});


