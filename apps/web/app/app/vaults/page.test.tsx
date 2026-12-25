import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  listVaultsMock,
  listVaultTemplatesMock,
  getVaultDetailMock,
  getVaultDocumentDetailMock,
  getVaultReviewTableMatrixMock,
  updateVaultCellReviewMock,
  askVaultQuestionMock,
  createVaultMock,
  uploadVaultFilesMock,
  createVaultReviewTableMock,
  runVaultReviewTableMock,
  downloadVaultMatrixXlsxMock,
  deleteVaultMock,
  listMattersMock,
  fetchMatterWorkspaceMock,
  fetchMatterAttachmentBlobMock,
  useCapabilityMock,
  toastErrorMock,
  toastWarningMock,
  toastSuccessMock,
} = vi.hoisted(() => ({
  listVaultsMock: vi.fn(),
  listVaultTemplatesMock: vi.fn(),
  getVaultDetailMock: vi.fn(),
  getVaultDocumentDetailMock: vi.fn(),
  getVaultReviewTableMatrixMock: vi.fn(),
  updateVaultCellReviewMock: vi.fn(),
  askVaultQuestionMock: vi.fn(),
  createVaultMock: vi.fn(),
  uploadVaultFilesMock: vi.fn(),
  createVaultReviewTableMock: vi.fn(),
  runVaultReviewTableMock: vi.fn(),
  downloadVaultMatrixXlsxMock: vi.fn(),
  deleteVaultMock: vi.fn(),
  listMattersMock: vi.fn(),
  fetchMatterWorkspaceMock: vi.fn(),
  fetchMatterAttachmentBlobMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastWarningMock: vi.fn(),
  toastSuccessMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: toastErrorMock,
    warning: toastWarningMock,
    success: toastSuccessMock,
  },
}));

vi.mock("@/lib/api/endpoints", () => ({
  listMatters: listMattersMock,
  fetchMatterWorkspace: fetchMatterWorkspaceMock,
  fetchMatterAttachmentBlob: fetchMatterAttachmentBlobMock,
}));

vi.mock("@/lib/api/vaults-knowledge", () => ({
  listVaults: listVaultsMock,
  listVaultTemplates: listVaultTemplatesMock,
  getVaultDetail: getVaultDetailMock,
  getVaultDocumentDetail: getVaultDocumentDetailMock,
  getVaultReviewTableMatrix: getVaultReviewTableMatrixMock,
  updateVaultCellReview: updateVaultCellReviewMock,
  askVaultQuestion: askVaultQuestionMock,
  createVault: createVaultMock,
  uploadVaultFiles: uploadVaultFilesMock,
  createVaultReviewTable: createVaultReviewTableMock,
  runVaultReviewTable: runVaultReviewTableMock,
  downloadVaultMatrixXlsx: downloadVaultMatrixXlsxMock,
  deleteVault: deleteVaultMock,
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

const MATTER_FIXTURE = {
  id: "mat-1",
  company_id: "comp-1",
  matter_code: "MAT-FALCON-01",
  title: "Project Falcon Acquisition",
  client_name: "Falcon Holdings Ltd",
  status: "active",
  is_active: true,
  updated_at: "2026-12-17T10:00:00Z",
  created_at: "2026-12-17T10:00:00Z",
};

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
    window.history.replaceState(null, "", "/app/vaults");
    listVaultsMock.mockReset();
    listVaultTemplatesMock.mockReset();
    getVaultDetailMock.mockReset();
    getVaultDocumentDetailMock.mockReset();
    getVaultReviewTableMatrixMock.mockReset();
    updateVaultCellReviewMock.mockReset();
    askVaultQuestionMock.mockReset();
    createVaultMock.mockReset();
    uploadVaultFilesMock.mockReset();
    createVaultReviewTableMock.mockReset();
    runVaultReviewTableMock.mockReset();
    downloadVaultMatrixXlsxMock.mockReset();
    listMattersMock.mockReset();
    fetchMatterWorkspaceMock.mockReset();
    fetchMatterAttachmentBlobMock.mockReset();
    useCapabilityMock.mockReset();
    toastErrorMock.mockReset();
    toastWarningMock.mockReset();
    toastSuccessMock.mockReset();

    useCapabilityMock.mockReturnValue(true);
    listMattersMock.mockResolvedValue({
      matters: [MATTER_FIXTURE],
      next_cursor: null,
    });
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
    getVaultDocumentDetailMock.mockResolvedValue({
      ...DOC_FIXTURE,
      document: DOC_FIXTURE,
      extracted_text: "Any Change of Control of the Target requires prior written consent.",
      pages: [
        {
          page_number: 23,
          page: 23,
          text: "Clause 14.2: Any Change of Control of the Target requires prior written consent.",
          char_start: 0,
          char_end: 82,
          headings: ["Clause 14.2 Change of Control"],
        },
      ],
    });
  });

  it("renders Vault list, matter-link badge, MatterName header, DD-MM-YYYY date, and extraction matrix", async () => {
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

    expect(await screen.findByRole("heading", { level: 1, name: "Vaults" })).toBeInTheDocument();
    expect(await screen.findByText("VLT-FALCON-01")).toBeInTheDocument();
    expect(screen.getByText("MAT-FALCON-01")).toBeInTheDocument();
    expect(screen.getByText("17-12-2026")).toBeInTheDocument();

    const header = await screen.findByTestId("selected-vault-header");
    await waitFor(() => {
      expect(header).toHaveTextContent("MAT-FALCON-01 · Project Falcon Acquisition");
    });

    const cellText = await screen.findByText(
      /Yes — Prior written consent of Buyer required on CoC/i,
    );
    fireEvent.click(cellText);

    const inspector = await screen.findByTestId("cell-citation-inspector");
    expect(inspector).toHaveTextContent("Page 23");
    expect(inspector).toHaveTextContent(
      "Any Change of Control of the Target requires prior written consent.",
    );
    expect(window.location.search).toContain("cell=cell-1");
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

  it("creates a Vault with MatterPicker and imports selected Matter attachments into the Vault", async () => {
    listVaultsMock.mockResolvedValue({ vaults: [VAULT_FIXTURE] });
    getVaultDetailMock.mockResolvedValue({
      vault: VAULT_FIXTURE,
      documents: [DOC_FIXTURE],
      review_tables: [TABLE_FIXTURE],
    });
    getVaultReviewTableMatrixMock.mockResolvedValue({
      table: TABLE_FIXTURE,
      documents: [DOC_FIXTURE],
      cells: [],
      summary_stats: {
        total_cells: 0,
        populated_cells: 0,
        approved_cells: 0,
        flagged_cells: 0,
        pending_cells: 0,
        high_risk_cells: 0,
        total_char_indexed: 0,
      },
    });
    createVaultMock.mockResolvedValue({
      ...VAULT_FIXTURE,
      id: "vlt-2",
      name: "Project Eagle VDR",
    });
    fetchMatterWorkspaceMock.mockResolvedValue({
      attachments: [
        {
          id: "att-101",
          original_filename: "Shareholders_Agreement_Executed.pdf",
          content_type: "application/pdf",
          created_at: "2026-12-17T10:00:00Z",
        },
      ],
    });
    fetchMatterAttachmentBlobMock.mockResolvedValue(
      new Blob(["%PDF-1.4 mock"], { type: "application/pdf" }),
    );
    uploadVaultFilesMock.mockResolvedValue({
      vault_id: "vlt-1",
      uploaded: [DOC_FIXTURE],
      deduplicated_skipped: [],
      rejected: [
        {
          filename: "corrupt.bin",
          folder_path: "/01_DataRoom",
          reason: "unsupported_extension",
        },
      ],
      total_vault_documents: 2,
    });

    render(withClient(<VaultsDiligencePage />));

    // Open New Vault form and select Matter via MatterPicker
    fireEvent.click(await screen.findByTestId("toggle-new-vault-btn"));
    const pickerSelect = await screen.findByLabelText("Linked Matter (optional)");
    await waitFor(() => {
      expect((pickerSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(pickerSelect, { target: { value: "mat-1" } });
    fireEvent.change(screen.getByLabelText("Vault name"), {
      target: { value: "Project Eagle VDR" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Create Vault$/i }));

    await waitFor(() => {
      expect(createVaultMock).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Project Eagle VDR",
          linked_matter_id: "mat-1",
        }),
      );
    });

    // Open Import from Matter panel (pre-selected with linked_matter_id "mat-1")
    fireEvent.click(await screen.findByTestId("toggle-import-from-matter-btn"));
    const checkbox = await screen.findByLabelText("Shareholders_Agreement_Executed.pdf");
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: /Import selected/i }));

    await waitFor(() => {
      expect(fetchMatterAttachmentBlobMock).toHaveBeenCalledWith({
        matterId: "mat-1",
        attachmentId: "att-101",
      });
      expect(uploadVaultFilesMock).toHaveBeenCalledTimes(1);
    });
    const [calledVaultId, calledFiles, calledFolder] = uploadVaultFilesMock.mock.calls[0];
    expect(calledVaultId).toBe("vlt-2");
    expect(calledFolder).toBe("/01_DataRoom");
    expect(calledFiles[0]).toBeInstanceOf(File);
    expect(calledFiles[0].name).toBe("Shareholders_Agreement_Executed.pdf");
    expect(toastWarningMock).toHaveBeenCalledWith(
      expect.stringContaining("corrupt.bin"),
    );
  });

  it("surfaces error toasts when Vault mutations or Excel export fail", async () => {
    listVaultsMock.mockResolvedValue({ vaults: [VAULT_FIXTURE] });
    getVaultDetailMock.mockResolvedValue({
      vault: VAULT_FIXTURE,
      documents: [DOC_FIXTURE],
      review_tables: [TABLE_FIXTURE],
    });
    getVaultReviewTableMatrixMock.mockResolvedValue({
      table: TABLE_FIXTURE,
      documents: [DOC_FIXTURE],
      cells: [],
      summary_stats: {
        total_cells: 0,
        populated_cells: 0,
        approved_cells: 0,
        flagged_cells: 0,
        pending_cells: 0,
        high_risk_cells: 0,
        total_char_indexed: 0,
      },
    });
    downloadVaultMatrixXlsxMock.mockRejectedValue(new Error("Excel export backend unavailable"));

    render(withClient(<VaultsDiligencePage />));
    const exportBtn = await screen.findByTestId("export-xlsx-btn");
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith("Excel export backend unavailable");
    });
  });

  it("hydrates ?vault=&table=&cell= from URL, opens SourceVerificationDrawer on Verify source page, and cancels pending extraction/query via AbortController", async () => {
    window.history.replaceState(
      null,
      "",
      "/app/vaults?vault=vlt-1&table=tbl-1&cell=cell-1",
    );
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
          extracted_value: "Yes — Prior written consent required",
          normalized_value_json: { boolean: true },
          verbatim_quote:
            "Any Change of Control of the Target requires prior written consent.",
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

    runVaultReviewTableMock.mockImplementation(
      (_vaultId: string, _tableId: string, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    askVaultQuestionMock.mockImplementation(
      (
        _vaultId: string,
        _payload: { question: string },
        options?: { signal?: AbortSignal },
      ) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    render(withClient(<VaultsDiligencePage />));

    // Hydrated cell inspector is automatically open from ?cell=cell-1
    const verifyBtn = await screen.findByTestId("vault-verify-source-page");
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      expect(getVaultDocumentDetailMock).toHaveBeenCalledWith("vlt-1", "doc-1");
    });
    expect(
      await screen.findByTestId("source-verification-highlight"),
    ).toHaveTextContent(
      "Any Change of Control of the Target requires prior written consent.",
    );
    fireEvent.click(screen.getByTestId("source-verification-close"));

    // Start extraction and cancel cleanly via Stop extraction
    fireEvent.click(screen.getByRole("button", { name: /Run full-document review/i }));
    expect(await screen.findByTestId("vault-extraction-progress")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("vault-stop-extraction"));
    await waitFor(() => {
      expect(
        screen.queryByTestId("vault-extraction-progress"),
      ).not.toBeInTheDocument();
    });
    expect(toastErrorMock).not.toHaveBeenCalled();

    // Start Ask Vault Q&A and cancel cleanly via Stop query
    fireEvent.click(screen.getByRole("button", { name: /Ask this Vault/i }));
    const askInput = await screen.findByLabelText("Ask Vault question");
    fireEvent.change(askInput, { target: { value: "Check indemnity cap" } });
    fireEvent.click(screen.getByRole("button", { name: /^Ask Vault$/i }));

    const stopQueryBtn = await screen.findByTestId("vault-stop-query");
    fireEvent.click(stopQueryBtn);
    await waitFor(() => {
      expect(screen.queryByTestId("vault-stop-query")).not.toBeInTheDocument();
    });
    expect(toastErrorMock).not.toHaveBeenCalled();
  });

  it("BUG-11/12/13/14: validates vault fields, displays 409 duplicate inline, gates RBAC delete behind ConfirmDialog, and renders full-page document view", async () => {
    const deletableVault = { ...VAULT_FIXTURE, can_delete: true };
    listVaultsMock.mockResolvedValue({ vaults: [deletableVault] });
    getVaultDetailMock.mockResolvedValue({
      vault: deletableVault,
      documents: [DOC_FIXTURE],
      review_tables: [TABLE_FIXTURE],
    });
    getVaultReviewTableMatrixMock.mockResolvedValue({
      table: TABLE_FIXTURE,
      documents: [DOC_FIXTURE],
      cells: [],
      summary_stats: {
        total_cells: 0,
        populated_cells: 0,
        approved_cells: 0,
        flagged_cells: 0,
        pending_cells: 0,
        high_risk_cells: 0,
        total_char_indexed: 0,
      },
    });
    deleteVaultMock.mockResolvedValue({
      vault_id: "vlt-1",
      vault_name: "Project Falcon VDR",
      deleted: true,
      linked_matter_preserved: true,
      status: "archived",
      message: "Vault deleted.",
    });

    render(withClient(<VaultsDiligencePage />));

    // BUG-11: Reject numeric-only name and symbol-only description without calling API
    fireEvent.click(await screen.findByTestId("toggle-new-vault-btn"));
    fireEvent.change(screen.getByTestId("new-vault-name-input"), {
      target: { value: "1234567890" },
    });
    fireEvent.change(screen.getByTestId("new-vault-desc-input"), {
      target: { value: "@@@@@@@@" },
    });
    fireEvent.click(screen.getByTestId("create-vault-submit-btn"));
    expect(screen.getByTestId("new-vault-name-error")).toBeInTheDocument();
    expect(screen.getByTestId("new-vault-desc-error")).toBeInTheDocument();
    expect(createVaultMock).not.toHaveBeenCalled();

    // BUG-12: 409 duplicate vault surfaces inline on Vault Name input
    const duplicateErr = Object.assign(new Error("A vault with this name already exists."), {
      status: 409,
      detail: "A vault named 'Project Falcon VDR' already exists for this matter.",
    });
    createVaultMock.mockRejectedValueOnce(duplicateErr);
    fireEvent.change(screen.getByTestId("new-vault-name-input"), {
      target: { value: "Project Falcon VDR" },
    });
    fireEvent.change(screen.getByTestId("new-vault-desc-input"), {
      target: { value: "Valid description" },
    });
    fireEvent.click(screen.getByTestId("create-vault-submit-btn"));
    expect(await screen.findByTestId("new-vault-name-error")).toHaveTextContent(/already exists/i);

    // BUG-13: Delete vault button visible for authorized creator/admin and uses ConfirmDialog
    const deleteBtn = await screen.findByTestId("vault-delete-btn");
    fireEvent.click(deleteBtn);
    expect(await screen.findByTestId("vault-delete-confirm-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("vault-delete-confirm-dialog-confirm"));
    await waitFor(() => {
      expect(deleteVaultMock).toHaveBeenCalledWith("vlt-1");
    });
  });

  it("BUG-13/14: hides Delete vault when can_delete=false and renders full-page document reader from ?doc=&page=&view=full", async () => {
    const readOnlyVault = { ...VAULT_FIXTURE, can_delete: false };
    listVaultsMock.mockResolvedValue({ vaults: [readOnlyVault] });
    getVaultDetailMock.mockResolvedValue({
      vault: readOnlyVault,
      documents: [DOC_FIXTURE],
      review_tables: [TABLE_FIXTURE],
    });
    getVaultReviewTableMatrixMock.mockResolvedValue({
      table: TABLE_FIXTURE,
      documents: [DOC_FIXTURE],
      cells: [],
      summary_stats: {
        total_cells: 0,
        populated_cells: 0,
        approved_cells: 0,
        flagged_cells: 0,
        pending_cells: 0,
        high_risk_cells: 0,
        total_char_indexed: 0,
      },
    });
    getVaultDocumentDetailMock.mockResolvedValue({
      ...DOC_FIXTURE,
      pages: [
        { page_number: 1, text: "Page one cover sheet" },
        { page_number: 2, text: "Page two governing law clause in full." },
      ],
    });

    // First verify Delete button is hidden when can_delete=false
    const { unmount } = render(withClient(<VaultsDiligencePage />));
    await screen.findByText("Project Falcon VDR");
    expect(screen.queryByTestId("vault-delete-btn")).not.toBeInTheDocument();
    unmount();

    // Now hydrate full-page document reader URL
    window.history.replaceState(
      null,
      "",
      "/app/vaults?vault=vlt-1&doc=doc-1&page=2&view=full",
    );
    render(withClient(<VaultsDiligencePage />));
    expect(await screen.findByTestId("vault-full-page-reader")).toBeInTheDocument();
    expect(await screen.findByText(/Page two governing law clause in full/)).toBeInTheDocument();
  });
});
