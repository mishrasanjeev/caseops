import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchAffidavitMock,
  fetchGoogleDriveStatusMock,
  fetchMatterFileQAHistoryMock,
  listGoogleDriveFilesMock,
  useCapabilityMock,
  workspaceData,
} = vi.hoisted(() => ({
  fetchAffidavitMock: vi.fn(),
  fetchGoogleDriveStatusMock: vi.fn(),
  fetchMatterFileQAHistoryMock: vi.fn(),
  listGoogleDriveFilesMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  workspaceData: { current: null as unknown },
}));

vi.mock("@/lib/api/endpoints", () => ({
  uploadMatterAttachment: vi.fn(),
  updateMatterAttachmentMetadata: vi.fn(),
  retryMatterAttachment: vi.fn(),
  reindexMatterAttachment: vi.fn(),
  askMatterFileQuestion: vi.fn(),
  fetchMatterFileQAHistory: fetchMatterFileQAHistoryMock,
  exportMatterFileQANote: vi.fn(),
  fetchAffidavitIntelligence: fetchAffidavitMock,
  analyzeAffidavitIntelligence: vi.fn(),
  matterAttachmentBulkDownloadUrl: vi.fn(() => "http://localhost:8000/bulk"),
  fetchGoogleDriveStatus: fetchGoogleDriveStatusMock,
  listGoogleDriveFiles: listGoogleDriveFilesMock,
  revokeGoogleDriveConnection: vi.fn(),
  startGoogleDriveConnection: vi.fn(),
  listMatterDocumentRenditions: vi.fn().mockResolvedValue({ matter_id: "m1", renditions: [] }),
  listAttachmentRenditions: vi.fn(),
  createAttachmentRendition: vi.fn(),
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: () => ({ data: workspaceData.current }),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => useCapabilityMock(cap),
}));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "m1" }) }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import MatterDocumentsPage from "@/app/app/matters/[id]/documents/page";

const pad = (value: number) => String(value).padStart(2, "0");

// Cap (5) + 5: the page asked for 10 files, said "Loaded 10", and showed 5.
const DRIVE_FILES = Array.from({ length: 10 }, (_, index) => ({
  provider_file_id: `file-${index + 1}`,
  name: `Matter drive file ${pad(index + 1)}.pdf`,
  mime_type: "application/pdf",
  size_bytes: 2048,
  modified_time: "2026-06-08T09:00:00Z",
  web_url: null,
}));

// Statements cap (6) + 5 = 11; the first 9 are evidence gaps, so gaps cap (4) + 5.
const STATEMENTS = Array.from({ length: 11 }, (_, index) => ({
  id: `stmt-${index + 1}`,
  run_id: "run1",
  matter_id: "m1",
  attachment_id: "aff1",
  source_chunk_id: "chunk1",
  source_chunk_index: 0,
  page_reference: "page 2",
  statement_type: index < 9 ? "evidence_gap" : "admission",
  statement_text: `Affidavit statement ${pad(index + 1)}`,
  source_quote: `Quoted line ${pad(index + 1)}`,
  confidence_label: "low",
  review_status: "review_required",
  created_at: "2026-05-11T10:00:00Z",
  updated_at: "2026-05-11T10:00:00Z",
}));

// Cap (3) + 5: each saved answer showed three sources and hid the rest.
const SOURCES = Array.from({ length: 8 }, (_, index) => ({
  source_id: `src-${index + 1}`,
  attachment_id: "a1",
  attachment_name: "complaint.pdf",
  chunk_id: `chunk-${index + 1}`,
  chunk_index: index,
  document_type: "complaint_petition",
  page_number: null,
  snippet: `Saved answer source ${pad(index + 1)}`,
  score: 80,
  matched_terms: [],
}));

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MatterDocumentsPage />
    </QueryClientProvider>,
  );
}

describe("MatterDocumentsPage list caps", () => {
  beforeEach(() => {
    workspaceData.current = {
      matter: { id: "m1", matter_code: "X", title: "T", status: "active" },
      hearings: [],
      attachments: [
        { id: "a1", filename: "complaint.pdf", original_filename: "complaint.pdf", created_at: "2026-05-13T10:00:00Z" },
        {
          id: "aff1",
          original_filename: "chief-affidavit.pdf",
          document_type: "chief_affidavit",
          lifecycle_stage: "pleadings",
          processing_status: "indexed",
          created_at: "2026-05-05T10:00:00Z",
          size_bytes: 1024,
        },
      ],
      invoices: [],
      time_entries: [],
      activity: [],
      tasks: [],
      notes: [],
      court_orders: [],
      cause_list_entries: [],
      storage_governance: {
        company_id: "company-1",
        used_bytes: 1024,
        quota_bytes: 4096,
        remaining_bytes: 3072,
        max_upload_size_bytes: 26214400,
        state: "ok",
        warning_threshold_percent: 90,
      },
    };
    useCapabilityMock.mockReset().mockImplementation(() => true);
    fetchGoogleDriveStatusMock.mockReset().mockResolvedValue({
      provider: "google_drive",
      configured: true,
      missing_config_names: [],
      connections: [
        {
          id: "drive-1",
          company_id: "company-1",
          membership_id: "member-1",
          provider: "google_drive",
          provider_account_id: "google-user-1",
          display_email: "lawyer@example.com",
          status: "connected",
          scopes: ["https://www.googleapis.com/auth/drive.readonly"],
          connected_at: "2026-06-08T10:00:00Z",
          last_list_at: null,
          created_at: "2026-06-08T10:00:00Z",
          updated_at: "2026-06-08T10:00:00Z",
        },
      ],
    });
    listGoogleDriveFilesMock.mockReset().mockResolvedValue({
      provider: "google_drive",
      connection_id: "drive-1",
      files: DRIVE_FILES,
    });
    const run = {
      id: "run1",
      matter_id: "m1",
      attachment_id: "aff1",
      status: "completed",
      extraction_method: "deterministic",
      parser_version: "caseops-affidavit-deterministic-v1",
      source_hash: "hash",
      source_char_count: 180,
      missing_data: [],
      model_run_id: null,
      created_by_membership_id: "mem1",
      created_at: "2026-05-11T10:00:00Z",
      updated_at: "2026-05-11T10:00:00Z",
      statements: STATEMENTS,
      questions: [],
    };
    fetchAffidavitMock.mockReset().mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-05-11T10:00:00Z",
      disclaimer: "Affidavit intelligence is source-backed decision support. It is not legal advice.",
      runs: [run],
      latest_run: run,
    });
    fetchMatterFileQAHistoryMock.mockReset().mockResolvedValue({
      matter_id: "m1",
      entries: [
        {
          id: "h1",
          matter_id: "m1",
          question: "What allegation appears?",
          answer_status: "answered",
          answer: "The uploaded complaint alleges non-payment.",
          confidence: "medium",
          answer_mode: "allegations",
          sources: SOURCES,
          structured_items: [],
          limitations: [],
          model_run_id: "run1",
          exported_note_id: null,
          exported_at: null,
          created_at: "2026-05-13T10:10:00Z",
        },
      ],
    });
  });

  it("shows every Drive file the stated count says was loaded", async () => {
    renderPage();

    fireEvent.click(await screen.findByTestId("matter-google-drive-list"));

    expect(await screen.findByTestId("matter-google-drive-message")).toHaveTextContent(
      "Loaded 10 recent Drive files.",
    );
    for (const file of DRIVE_FILES) expect(screen.getByText(file.name)).toBeInTheDocument();
  });

  it("states the statement and gap counts and reaches every row", async () => {
    renderPage();

    const statements = within(await screen.findByTestId("affidavit-statements"));
    expect(statements.getByText("Affidavit statement 01")).toBeInTheDocument();
    expect(statements.getByTestId("affidavit-statements-cap-count")).toHaveTextContent(
      "Showing 6 of 11 statements.",
    );
    expect(statements.queryByText("Affidavit statement 07")).not.toBeInTheDocument();
    fireEvent.click(statements.getByRole("button", { name: "Show all 11" }));
    for (const row of STATEMENTS) expect(statements.getByText(row.statement_text)).toBeInTheDocument();

    const gaps = within(screen.getByTestId("affidavit-gaps"));
    expect(gaps.getByTestId("affidavit-gaps-cap-count")).toHaveTextContent("Showing 4 of 9 gaps.");
    expect(gaps.queryByText("Affidavit statement 05")).not.toBeInTheDocument();
    fireEvent.click(gaps.getByRole("button", { name: "Show all 9" }));
    for (const row of STATEMENTS.slice(0, 9)) expect(gaps.getByText(row.statement_text)).toBeInTheDocument();
  });

  it("states the saved-answer source count and reaches every source", async () => {
    renderPage();

    const history = await screen.findByTestId("matter-file-qa-history");
    await waitFor(() => expect(history).toHaveTextContent("Saved answer source 01"));
    const cap = within(history).getByTestId("matter-file-qa-history-sources-cap-h1");
    expect(within(cap).getByTestId("matter-file-qa-history-sources-cap-h1-count")).toHaveTextContent(
      "Showing 3 of 8 sources.",
    );
    expect(history).not.toHaveTextContent("Saved answer source 04");

    fireEvent.click(within(cap).getByRole("button", { name: "Show all 8" }));

    for (const source of SOURCES) {
      expect(within(history).getByTestId(`matter-file-qa-history-source-${source.source_id}`)).toBeInTheDocument();
    }
  });
});
