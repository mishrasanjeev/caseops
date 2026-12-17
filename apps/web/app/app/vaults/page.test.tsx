import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  listVaultsMock,
  listVaultTemplatesMock,
  getVaultDetailMock,
  getVaultReviewTableMatrixMock,
  updateVaultCellReviewMock,
  askVaultQuestionMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  listVaultsMock: vi.fn(),
  listVaultTemplatesMock: vi.fn(),
  getVaultDetailMock: vi.fn(),
  getVaultReviewTableMatrixMock: vi.fn(),
  updateVaultCellReviewMock: vi.fn(),
  askVaultQuestionMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/vaults-knowledge", () => ({
  listVaults: listVaultsMock,
  listVaultTemplates: listVaultTemplatesMock,
  getVaultDetail: getVaultDetailMock,
  getVaultReviewTableMatrix: getVaultReviewTableMatrixMock,
  updateVaultCellReview: updateVaultCellReviewMock,
  askVaultQuestion: askVaultQuestionMock,
  createVault: vi.fn(),
  uploadVaultFiles: vi.fn(),
  createVaultReviewTable: vi.fn(),
  runVaultReviewTable: vi.fn(),
  downloadVaultMatrixXlsx: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
}));

import VaultsDiligencePage from "@/app/app/vaults/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const VAULT_FIXTURE = {
  id: "vlt-1",
  company_id: "comp-1",
  linked_matter_id: "mat-1",
  linked_matter_title: "Project Falcon Acquisition",
  linked_matter_code: "MAT-FALCON-01",
  created_by_membership_id: "mem-1",
  name: "Project Falcon VDR",
  vault_code: "VLT-FALCON-01",
  practice_type: "ma_diligence",
  description: "Series C M&A Diligence",
  status: "active",
  document_count: 1,
  is_shared_external: false,
  created_at: "2026-12-17T10:00:00Z",
  updated_at: "2026-12-17T10:00:00Z",
};

const DOC_FIXTURE = {
  id: "doc-1",
  company_id: "comp-1",
  vault_id: "vlt-1",
  uploaded_by_membership_id: "mem-1",
  folder_path: "/01_Corporate",
  filename: "Falcon_Master_SPA.docx",
  content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  byte_size: 148000,
  content_sha256: "abc123",
  page_count: 42,
  char_count: 124500,
  doc_classification: "spa",
  processing_status: "ready",
  created_at: "2026-12-17T10:05:00Z",
  updated_at: "2026-12-17T10:05:00Z",
};

const TABLE_FIXTURE = {
  id: "tbl-1",
  company_id: "comp-1",
  vault_id: "vlt-1",
  created_by_membership_id: "mem-1",
  name: "M&A SPA Diligence Matrix",
  template_key: "ma_spa_sha_diligence",
  columns: [
    {
      key: "change_of_control",
      label: "Change of Control Consent",
      data_type: "boolean" as const,
      extraction_instructions: "Extract CoC consent trigger",
    },
  ],
  last_run_status: "completed",
  last_run_at: "2026-12-17T10:10:00Z",
  created_at: "2026-12-17T10:06:00Z",
  updated_at: "2026-12-17T10:10:00Z",
};

describe("VaultsDiligencePage", () => {
  beforeEach(() => {
    listVaultsMock.mockReset();
    listVaultTemplatesMock.mockReset();
    getVaultDetailMock.mockReset();
    getVaultReviewTableMatrixMock.mockReset();
    updateVaultCellReviewMock.mockReset();
    askVaultQuestionMock.mockReset();
    useCapabilityMock.mockReset();

    useCapabilityMock.mockReturnValue(true);
    listVaultTemplatesMock.mockResolvedValue({
      templates: [
        {
          template_key: "ma_spa_sha_diligence",
          name: "M&A Share Purchase / SHA Diligence",
          practice_type: "ma_diligence",
          description: "M&A risk matrix",
          default_doc_classifications: ["spa"],
          columns: TABLE_FIXTURE.columns,
        },
      ],
    });
  });

  it("renders Vault list, matter-link badge, DD-MM-YYYY date, and extraction matrix", async () => {
    listVaultsMock.mockResolvedValue({ vaults: [VAULT_FIXTURE] });
    getVaultDetailMock.mockResolvedValue({
      vault: VAULT_FIXTURE,
      documents: [DOC_FIXTURE],
      review_tables: [TABLE_FIXTURE],
    });
    getVaultReviewTableMatrixMock.mockResolvedValue({
      table: TABLE_FIXTURE,
      documents: [DOC_FIXTURE],
      cells: [
        {
          id: "cell-1",
          company_id: "comp-1",
          review_table_id: "tbl-1",
          vault_document_id: "doc-1",
          reviewed_by_membership_id: null,
          column_key: "change_of_control",
          extracted_value: "Yes — Prior written consent of Buyer required on CoC",
          normalized_value_json: { boolean: true },
          verbatim_quote: "Any Change of Control of the Target requires prior written consent.",
          page_number: 23,
          section_heading: "Clause 14.2 Change of Control",
          confidence: 94,
          risk_level: "high",
          review_status: "pending",
          reviewer_note: null,
          created_at: "2026-12-17T10:10:00Z",
          updated_at: "2026-12-17T10:10:00Z",
        },
      ],
      summary_stats: {
        total_cells: 1,
        populated_cells: 1,
        approved_cells: 0,
        flagged_cells: 0,
        pending_cells: 1,
        high_risk_cells: 1,
        total_char_indexed: 124500,
      },
    });

    render(withClient(<VaultsDiligencePage />));

    expect(await screen.findByText(/CaseOps Vaults & Review Matrices/i)).toBeInTheDocument();
    expect(await screen.findByText("VLT-FALCON-01")).toBeInTheDocument();
    expect(screen.getByText("MAT-FALCON-01")).toBeInTheDocument();
    expect(screen.getByText("17-12-2026")).toBeInTheDocument();

    const cellText = await screen.findByText(
      /Yes — Prior written consent of Buyer required on CoC/i,
    );
    fireEvent.click(cellText);

    const inspector = await screen.findByTestId("cell-citation-inspector");
    expect(inspector).toHaveTextContent("Page 23");
    expect(inspector).toHaveTextContent(
      "Any Change of Control of the Target requires prior written consent.",
    );
  });

  it("opens Ask this Vault Q&A drawer and renders grounded [Filename, Page N] citations", async () => {
    listVaultsMock.mockResolvedValue({ vaults: [VAULT_FIXTURE] });
    getVaultDetailMock.mockResolvedValue({
      vault: VAULT_FIXTURE,
      documents: [DOC_FIXTURE],
      review_tables: [],
    });
    askVaultQuestionMock.mockResolvedValue({
      vault_id: "vlt-1",
      question: "What is the Change of Control rule?",
      answer: "Grounded synthesis: [Falcon_Master_SPA.docx, Page 23] requires prior consent.",
      citations: [
        {
          document_id: "doc-1",
          filename: "Falcon_Master_SPA.docx",
          folder_path: "/01_Corporate",
          page_number: 23,
          section_heading: "Clause 14.2",
          citation_tag: "[Falcon_Master_SPA.docx, Page 23]",
          verbatim_quote: "Any Change of Control requires prior written consent.",
          relevance_score: 12.5,
        },
      ],
      searched_document_count: 1,
      total_chars_scanned: 124500,
    });

    render(withClient(<VaultsDiligencePage />));
    const toggleBtn = await screen.findByRole("button", { name: /Ask this Vault/i });
    fireEvent.click(toggleBtn);

    const input = await screen.findByLabelText("Ask Vault question");
    fireEvent.change(input, { target: { value: "What is the Change of Control rule?" } });
    fireEvent.click(screen.getByRole("button", { name: /^Ask Vault$/i }));

    expect(await screen.findByText("[Falcon_Master_SPA.docx, Page 23]")).toBeInTheDocument();
  });
});
