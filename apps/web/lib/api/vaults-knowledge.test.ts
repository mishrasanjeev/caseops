import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  apiRequestMock,
  apiDownloadRequestMock,
  fetchBlobWithTimeoutMock,
  getCsrfHeadersMock,
} = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  apiDownloadRequestMock: vi.fn(),
  fetchBlobWithTimeoutMock: vi.fn(),
  getCsrfHeadersMock: vi.fn(() => ({ "X-CSRF-Token": "csrf-123" })),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
  apiDownloadRequest: apiDownloadRequestMock,
  fetchBlobWithTimeout: fetchBlobWithTimeoutMock,
  getCsrfHeaders: getCsrfHeadersMock,
}));

vi.mock("@/lib/api/config", () => ({
  API_BASE_URL: "https://api.caseops.test",
}));

import {
  askVaultQuestion,
  createFirmClause,
  createVault,
  createVaultReviewTable,
  downloadOoxmlPlaybookRedlineDocx,
  downloadVaultMatrixXlsx,
  generateTableOfAuthorities,
  getCorporatePrecedentDetail,
  getMarketStandardsBenchmarks,
  getVaultDetail,
  getVaultDocumentDetail,
  getVaultReviewTableMatrix,
  importDocxToDraft,
  instantiatePrecedentToDraft,
  listCorporatePrecedents,
  listFirmClauses,
  listVaultTemplates,
  listVaults,
  mineClausesFromDocument,
  runOoxmlPlaybookRedline,
  runVaultReviewTable,
  updateVaultCellReview,
  uploadVaultFiles,
} from "./vaults-knowledge";

describe("vaults-knowledge API client", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiDownloadRequestMock.mockReset();
    fetchBlobWithTimeoutMock.mockReset();
    getCsrfHeadersMock.mockReset();
    getCsrfHeadersMock.mockReturnValue({ "X-CSRF-Token": "csrf-123" });
  });

  it("calls vault listing, creation, detail, document, and file upload endpoints", async () => {
    apiRequestMock.mockResolvedValue({ ok: true });

    await listVaultTemplates();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/vaults/templates");

    await listVaults();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/vaults/");

    await createVault({ name: "Series B Diligence", practice_type: "corporate_ma" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/vaults/", {
      method: "POST",
      body: { name: "Series B Diligence", practice_type: "corporate_ma" },
    });

    await getVaultDetail("vault/1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/vaults/vault%2F1");

    const fileA = new File(["alpha"], "nda.pdf", { type: "application/pdf" });
    const fileB = new File(["beta"], "sha.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });

    await uploadVaultFiles("v-1", [fileA]);
    let lastCall = apiRequestMock.mock.calls.at(-1)!;
    expect(lastCall[0]).toBe("/api/vaults/v-1/upload");
    expect(lastCall[1].method).toBe("POST");
    expect(lastCall[1].body).toBeInstanceOf(FormData);
    expect((lastCall[1].body as FormData).get("folder_path")).toBe("/");
    expect((lastCall[1].body as FormData).getAll("files")).toHaveLength(1);

    await uploadVaultFiles("v/2", [fileA, fileB], "/closing");
    lastCall = apiRequestMock.mock.calls.at(-1)!;
    expect(lastCall[0]).toBe("/api/vaults/v%2F2/upload");
    expect((lastCall[1].body as FormData).get("folder_path")).toBe("/closing");
    expect((lastCall[1].body as FormData).getAll("files")).toHaveLength(2);

    await getVaultDocumentDetail("v/1", "doc/9");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/vaults/v%2F1/documents/doc%2F9");
  });

  it("calls review table, cell review, vault Q&A, and matrix XLSX download endpoints", async () => {
    apiRequestMock.mockResolvedValue({ ok: true });
    apiDownloadRequestMock.mockResolvedValue({ blob: new Blob(), filename: "matrix.xlsx" });

    await createVaultReviewTable("v-1", { name: "SPA Matrix", template_key: "ma_spa", auto_run: true });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/vaults/v-1/review-tables", {
      method: "POST",
      body: { name: "SPA Matrix", template_key: "ma_spa", auto_run: true },
    });

    await getVaultReviewTableMatrix("v-1", "tbl/1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/vaults/v-1/review-tables/tbl%2F1");

    await runVaultReviewTable("v-1", "tbl/1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/vaults/v-1/review-tables/tbl%2F1/run", {
      method: "POST",
    });

    await updateVaultCellReview("v-1", "cell/5", {
      review_status: "approved",
      reviewer_note: "Verified against Schedule 4",
      extracted_value: "18 months",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/vaults/v-1/cells/cell%2F5", {
      method: "PATCH",
      body: {
        review_status: "approved",
        reviewer_note: "Verified against Schedule 4",
        extracted_value: "18 months",
      },
    });

    await askVaultQuestion("v-1", { question: "Which contracts have CoC clauses?", document_ids: ["d1"] });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/vaults/v-1/ask", {
      method: "POST",
      body: { question: "Which contracts have CoC clauses?", document_ids: ["d1"] },
    });

    await downloadVaultMatrixXlsx("v/1", "tbl/2");
    expect(apiDownloadRequestMock).toHaveBeenCalledWith(
      "/api/vaults/v%2F1/review-tables/tbl%2F2/export.xlsx",
    );
  });

  it("calls clause bank, corporate precedents, market standards, and OOXML endpoints across all parameter branches", async () => {
    apiRequestMock.mockResolvedValue({ ok: true });
    fetchBlobWithTimeoutMock.mockResolvedValue({ blob: new Blob(["docx"]), filename: "redline.docx" });

    await listFirmClauses();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/knowledge/clauses");

    await listFirmClauses({
      clause_category: "indemnity",
      party_stance: "buyer",
      tier: "preferred",
      contract_type_key: "spa",
      q: "cap",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/knowledge/clauses?clause_category=indemnity&party_stance=buyer&tier=preferred&contract_type_key=spa&q=cap",
    );

    await createFirmClause({
      title: "Indemnity Cap",
      clause_category: "indemnity",
      clause_text: "Liability capped at 100% of fees.",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/knowledge/clauses", {
      method: "POST",
      body: {
        title: "Indemnity Cap",
        clause_category: "indemnity",
        clause_text: "Liability capped at 100% of fees.",
      },
    });

    await mineClausesFromDocument({ document_text: "Clause 1", persist_to_bank: true });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/knowledge/clauses/mine", {
      method: "POST",
      body: { document_text: "Clause 1", persist_to_bank: true },
    });

    await listCorporatePrecedents();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/knowledge/precedents");

    await listCorporatePrecedents({ practice_group: "ma", q: "shareholders" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/knowledge/precedents?practice_group=ma&q=shareholders",
    );

    await getCorporatePrecedentDetail("sha/series-a");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/knowledge/precedents/sha%2Fseries-a");

    await instantiatePrecedentToDraft("sha/series-a", {
      matter_id: "m-1",
      party_a_name: "Alpha",
      party_b_name: "Beta",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/knowledge/precedents/sha%2Fseries-a/instantiate",
      {
        method: "POST",
        body: { matter_id: "m-1", party_a_name: "Alpha", party_b_name: "Beta" },
      },
    );

    await getMarketStandardsBenchmarks();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/knowledge/market-standards");

    await getMarketStandardsBenchmarks("saas/msa");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/knowledge/market-standards?contract_type_key=saas%2Fmsa",
    );

    await runOoxmlPlaybookRedline({ contract_text: "Agreement body", party_stance: "customer" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/knowledge/ooxml/playbook-redline", {
      method: "POST",
      body: { contract_text: "Agreement body", party_stance: "customer" },
    });

    const dlPayload = { contract_text: "Agreement body", party_stance: "vendor" as const };
    await downloadOoxmlPlaybookRedlineDocx(dlPayload);
    expect(fetchBlobWithTimeoutMock).toHaveBeenCalledWith(
      "https://api.caseops.test/api/knowledge/ooxml/playbook-redline/download.docx",
      {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": "csrf-123",
        },
        body: JSON.stringify(dlPayload),
      },
    );

    await importDocxToDraft({ docx_base64: "UEsDBAo=", filename: "agreement.docx" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/knowledge/ooxml/import-to-draft", {
      method: "POST",
      body: { docx_base64: "UEsDBAo=", filename: "agreement.docx" },
    });

    await generateTableOfAuthorities({ text: "See (2023) 1 SCC 100." });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/knowledge/ooxml/table-of-authorities", {
      method: "POST",
      body: { text: "See (2023) 1 SCC 100." },
    });
  });
});
