import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  listFirmClausesMock,
  createFirmClauseMock,
  listCorporatePrecedentsMock,
  getCorporatePrecedentDetailMock,
  getMarketStandardsBenchmarksMock,
  runOoxmlPlaybookRedlineMock,
  instantiatePrecedentToDraftMock,
  importDocxToDraftMock,
  listMattersMock,
  useCapabilityMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  listFirmClausesMock: vi.fn(),
  createFirmClauseMock: vi.fn(),
  listCorporatePrecedentsMock: vi.fn(),
  getCorporatePrecedentDetailMock: vi.fn(),
  getMarketStandardsBenchmarksMock: vi.fn(),
  runOoxmlPlaybookRedlineMock: vi.fn(),
  instantiatePrecedentToDraftMock: vi.fn(),
  importDocxToDraftMock: vi.fn(),
  listMattersMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: toastErrorMock,
    success: vi.fn(),
  },
}));

vi.mock("@/lib/api/endpoints", () => ({
  listMatters: listMattersMock,
}));

vi.mock("@/lib/api/vaults-knowledge", () => ({
  listFirmClauses: listFirmClausesMock,
  createFirmClause: createFirmClauseMock,
  mineClausesFromDocument: vi.fn(),
  listCorporatePrecedents: listCorporatePrecedentsMock,
  getCorporatePrecedentDetail: getCorporatePrecedentDetailMock,
  instantiatePrecedentToDraft: instantiatePrecedentToDraftMock,
  getMarketStandardsBenchmarks: getMarketStandardsBenchmarksMock,
  runOoxmlPlaybookRedline: runOoxmlPlaybookRedlineMock,
  importDocxToDraft: importDocxToDraftMock,
  generateTableOfAuthorities: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
}));

import FirmKnowledgeStudioPage from "@/app/app/knowledge/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const SAMPLE_MATTER = {
  id: "mat-1",
  company_id: "comp-1",
  matter_code: "MAT-CORP-01",
  title: "Series B SHA Transaction",
  client_name: "Aurelia Tech Pvt Ltd",
  status: "active",
  is_active: true,
  updated_at: "2026-12-17T09:00:00Z",
  created_at: "2026-12-17T09:00:00Z",
};

describe("FirmKnowledgeStudioPage", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app/knowledge");
    listFirmClausesMock.mockReset();
    listCorporatePrecedentsMock.mockReset();
    getCorporatePrecedentDetailMock.mockReset();
    getMarketStandardsBenchmarksMock.mockReset();
    runOoxmlPlaybookRedlineMock.mockReset();
    instantiatePrecedentToDraftMock.mockReset();
    importDocxToDraftMock.mockReset();
    listMattersMock.mockReset();
    useCapabilityMock.mockReset();
    toastErrorMock.mockReset();

    useCapabilityMock.mockReturnValue(true);
    listMattersMock.mockResolvedValue({
      matters: [SAMPLE_MATTER],
      next_cursor: null,
    });

    listFirmClausesMock.mockResolvedValue({
      total_count: 1,
      clauses: [
        {
          id: "fc-1",
          company_id: "comp-1",
          created_by_membership_id: "mem-1",
          title: "Buyer Preferred 35% Indemnity Cap",
          clause_category: "indemnification",
          contract_type_key: "spa",
          party_stance: "buyer",
          tier: "preferred",
          jurisdiction: "India",
          clause_text: "Aggregate Seller indemnity capped at 35% of Purchase Price.",
          practice_note: "Carve out Title & Tax at 100%.",
          negotiation_rationale: "Market upper quartile buyer protection.",
          deal_metrics_json: { indemnity_cap_pct: 35 },
          tags_json: ["indemnification"],
          usage_count: 4,
          is_approved: true,
          created_at: "2026-12-17T09:00:00Z",
          updated_at: "2026-12-17T09:00:00Z",
        },
      ],
    });

    listCorporatePrecedentsMock.mockResolvedValue({
      total_count: 26,
      precedents: [
        {
          precedent_key: "sha",
          title: "Shareholders' Agreement (SHA)",
          short_code: "SHA-IND",
          practice_group: "M&A and Private Equity",
          contract_type_key: "sha",
          default_party_stance: "buyer",
          governing_statutes: ["Companies Act, 2013"],
          stamp_duty_summary: "Article 5 State Stamp Act e-Stamp.",
          section_count: 4,
          summary: "Institutional PE/VC Shareholders' Agreement.",
        },
      ],
    });

    getCorporatePrecedentDetailMock.mockResolvedValue({
      precedent_key: "sha",
      title: "Shareholders' Agreement (SHA)",
      short_code: "SHA-IND",
      practice_group: "M&A and Private Equity",
      contract_type_key: "sha",
      default_party_stance: "buyer",
      governing_statutes: ["Companies Act, 2013"],
      stamp_duty_summary: "Article 5 State Stamp Act e-Stamp.",
      section_count: 1,
      summary: "Institutional PE/VC Shareholders' Agreement.",
      attorney_practice_notes: ["Mirror all SHA transfer restrictions in AoA."],
      statutory_checklist: [
        {
          statute_or_regulator: "Companies Act, 2013 Sec. 14",
          requirement: "Special Resolution & Form MGT-14 filing within 30 days.",
          mandatory: true,
        },
      ],
      sections: [
        {
          section_number: "1",
          heading: "Board Composition & Quorum",
          body: "Board comprises 5 Directors including Investor Nominees.",
          practice_note: "Require Investor Nominee for quorum.",
        },
      ],
      rendered_template_markdown: "# SHAREHOLDERS' AGREEMENT",
    });

    getMarketStandardsBenchmarksMock.mockResolvedValue({
      contract_type_key: "all",
      as_of_date: "2026-12-17",
      firm_clause_sample_count: 1,
      vault_cell_sample_count: 2,
      numeric_benchmarks: [
        {
          metric_key: "indemnity_cap_pct",
          metric_label: "General Warranty Indemnity Cap",
          unit: "% of Deal Value",
          p25: 15,
          p50_median: 20,
          p75: 30,
          p90: 50,
          sample_size: 15,
          firm_average: 35,
          market_standard_band: "15% – 25% of Deal Value",
          off_market_threshold: "< 10% or Uncapped",
          rating_guidance: "20% median for Indian private M&A.",
        },
      ],
      categorical_benchmarks: [
        {
          metric_key: "arbitration_seat",
          metric_label: "Seat of Arbitration (Indian M&A & Commercial)",
          sample_size: 100,
          distribution: [
            { label: "Mumbai (MCIA / Ad-hoc)", percentage: 42, is_market_standard: true },
          ],
        },
      ],
    });
  });

  it("renders Clause Bank with Preferred tier badge and DD-MM-YYYY date", async () => {
    render(withClient(<FirmKnowledgeStudioPage />));
    expect(
      await screen.findByText(/Firm Knowledge, Precedents & Word Playbook Redliner/i),
    ).toBeInTheDocument();
    expect(await screen.findByText("Buyer Preferred 35% Indemnity Cap")).toBeInTheDocument();
    expect(screen.getByText("Updated 17-12-2026")).toBeInTheDocument();
  });

  it("switches to 26 Corporate Precedents tab, picks Target Matter, and links directly to instantiated draft", async () => {
    const user = userEvent.setup();
    instantiatePrecedentToDraftMock.mockResolvedValue({
      draft_id: "drf-1",
      version_id: "ver-1",
      matter_id: "mat-1",
      title: "Shareholders' Agreement (SHA) — Target Pvt Ltd",
      precedent_key: "sha",
      section_count: 4,
      char_count: 3200,
    });

    render(withClient(<FirmKnowledgeStudioPage />));
    await user.click(await screen.findByRole("tab", { name: /26 Corporate & M&A Precedents/i }));

    expect(
      await screen.findByText(/Mirror all SHA transfer restrictions in AoA\./i),
    ).toBeInTheDocument();

    const matterSelect = screen.getByLabelText("Target Matter (optional)");
    await waitFor(() => {
      expect((matterSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(matterSelect, { target: { value: "mat-1" } });

    fireEvent.click(screen.getByTestId("instantiate-precedent-btn"));
    await waitFor(() => {
      expect(instantiatePrecedentToDraftMock).toHaveBeenCalledWith(
        "sha",
        expect.objectContaining({ matter_id: "mat-1" }),
      );
    });

    const draftLink = await screen.findByRole("link", { name: /Go to Drafting Studio/i });
    expect(draftLink).toHaveAttribute("href", "/app/matters/mat-1/drafts/drf-1");
  });

  it("runs Native OOXML Word Playbook Redliner, handles .docx source mode & Matter import, and surfaces error toasts", async () => {
    const user = userEvent.setup();
    runOoxmlPlaybookRedlineMock.mockResolvedValue({
      filename: "counterparty_spa.docx",
      party_stance: "seller",
      contract_type_key: "spa",
      overall_risk_score: 70,
      compliant_count: 0,
      deviation_count: 1,
      missing_protection_count: 0,
      findings: [
        {
          finding_id: "pb-indemnity_cap",
          rule_name: "Indemnity Cap & Quantitative Exposure Ceiling",
          clause_category: "indemnification",
          severity: "critical",
          party_stance: "seller",
          status: "deviation",
          matched_paragraph_index: 0,
          section_heading: "INDEMNIFICATION",
          original_excerpt: "unlimited, uncapped basis",
          proposed_rewrite: "shall not exceed twenty percent (20%)",
          negotiation_rationale:
            "[SELLER PLAYBOOK — CRITICAL] Counterparty draft imposes uncapped indemnification.",
          word_diff: [
            { op: "delete", text: "unlimited, uncapped basis" },
            { op: "insert", text: "twenty percent (20%) of Purchase Price" },
          ],
          comment_id: 1,
        },
      ],
      ooxml_inspection: {
        insertion_count: 1,
        deletion_count: 1,
        comment_count: 1,
        has_comments_xml_part: true,
        has_comments_relationship: true,
        has_comments_content_type: true,
        revisions: [],
        comments: [],
      },
      redlined_docx_base64: "UEsDBBQAAAAIA==",
      table_of_authorities: {
        supreme_court_cases: [
          {
            citation: "Perkins Eastman Architects DPC v. HSCC (India) Ltd., (2020) 20 SCC 760",
            category: "supreme_court",
            pinpoints: ["Page 1 (L5)"],
            occurrences: 1,
            sample_context: "Perkins Eastman",
          },
        ],
        high_court_tribunal_cases: [],
        statutes_and_rules: [],
        total_authorities: 1,
        formatted_markdown: "## Table of Authorities",
      },
    });
    importDocxToDraftMock.mockResolvedValue({
      draft_id: "drf-99",
      version_id: "ver-99",
      matter_id: "mat-1",
      title: "Counterparty SPA Redline",
      paragraph_count: 14,
      heading_count: 3,
      table_count: 0,
      defined_terms: ["Seller", "Buyer"],
      markdown_body: "# SPA",
    });

    render(withClient(<FirmKnowledgeStudioPage />));
    await user.click(await screen.findByRole("tab", { name: /Native OOXML Word Redliner/i }));

    // Upload a .docx file and verify explicit source mode banner + clear button
    const docxInput = await screen.findByLabelText("Upload counterparty docx");
    const validDocx = new File(["PK\x03\x04mock"], "counterparty_v2.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    fireEvent.change(docxInput, { target: { files: [validDocx] } });

    const modeBanner = await screen.findByTestId("docx-source-mode-banner");
    expect(modeBanner).toHaveTextContent("Using uploaded .docx: counterparty_v2.docx");
    fireEvent.click(screen.getByRole("button", { name: /Switch to pasted text/i }));
    expect(screen.queryByTestId("docx-source-mode-banner")).toBeNull();

    // Oversized file triggers toast.error cleanly
    const hugeDocx = new File(["x"], "huge.docx");
    Object.defineProperty(hugeDocx, "size", { value: 20 * 1024 * 1024 });
    fireEvent.change(docxInput, { target: { files: [hugeDocx] } });
    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "DOCX file exceeds the 15 MiB size limit.",
      );
    });

    fireEvent.click(await screen.findByTestId("run-ooxml-redline-btn"));
    const preview = await screen.findByTestId("ooxml-redline-preview");
    expect(preview).toHaveTextContent("twenty percent (20%) of Purchase Price");
    expect(preview).toHaveTextContent("Word Comment #1 · CaseOps Legal AI");
    expect(screen.getByTestId("download-ooxml-docx-btn")).toBeInTheDocument();

    // Select Target Matter and import .docx to Drafting Studio
    const matterSelect = screen.getByLabelText("Target Matter (optional)");
    await waitFor(() => {
      expect((matterSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(matterSelect, { target: { value: "mat-1" } });

    fireEvent.click(screen.getByTestId("import-docx-to-draft-btn"));
    await waitFor(() => {
      expect(importDocxToDraftMock).toHaveBeenCalledWith(
        expect.objectContaining({ matter_id: "mat-1" }),
      );
    });
    const importedLink = await screen.findByRole("link", {
      name: /Open imported draft in Drafting Studio/i,
    });
    expect(importedLink).toHaveAttribute("href", "/app/matters/mat-1/drafts/drf-99");
  });

  it("renders Market Standards Benchmarks p25/p50/p75/p90 percentiles", async () => {
    const user = userEvent.setup();
    render(withClient(<FirmKnowledgeStudioPage />));
    await user.click(await screen.findByRole("tab", { name: /Market Standards Benchmarks/i }));

    expect(await screen.findByText("General Warranty Indemnity Cap")).toBeInTheDocument();
    expect(screen.getByText(/As of 17-12-2026/)).toBeInTheDocument();
    expect(screen.getByText(/Mumbai \(MCIA \/ Ad-hoc\)/)).toBeInTheDocument();
  });

  it("syncs ?tab=&q= URL query params and debounces search queries", async () => {
    window.history.replaceState(
      null,
      "",
      "/app/knowledge?tab=clauses&q=indemnity",
    );
    render(withClient(<FirmKnowledgeStudioPage />));

    const searchInput = await screen.findByLabelText("Search clauses");
    expect(searchInput).toHaveValue("indemnity");
    await waitFor(() => {
      expect(listFirmClausesMock).toHaveBeenCalledWith(
        expect.objectContaining({ q: "indemnity" }),
      );
    });

    listFirmClausesMock.mockClear();
    fireEvent.change(searchInput, { target: { value: "arbitration" } });
    expect(window.location.search).toContain("q=arbitration");
    // Debounced: does not fire synchronously on keystroke
    expect(listFirmClausesMock).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(listFirmClausesMock).toHaveBeenCalledWith(
        expect.objectContaining({ q: "arbitration" }),
      );
    });
  });

  it("BUG-15: rejects numeric-only and symbol-only Approved Firm Clause inputs inline without calling createFirmClause", async () => {
    createFirmClauseMock.mockReset();
    render(withClient(<FirmKnowledgeStudioPage />));
    const addBtn = await screen.findByRole("button", { name: /Add approved clause/i });
    fireEvent.click(addBtn);

    fireEvent.change(screen.getByTestId("clause-title-input"), {
      target: { value: "1234567890" },
    });
    fireEvent.change(screen.getByTestId("clause-category-input"), {
      target: { value: "@@@@@" },
    });
    fireEvent.change(screen.getByTestId("clause-text-input"), {
      target: { value: "99999999999999" },
    });
    fireEvent.click(screen.getByTestId("clause-save-btn"));

    expect(screen.getByTestId("clause-form-error")).toBeInTheDocument();
    expect(screen.getByTestId("clause-title-error")).toBeInTheDocument();
    expect(screen.getByTestId("clause-category-error")).toBeInTheDocument();
    expect(screen.getByTestId("clause-text-error")).toBeInTheDocument();
    expect(createFirmClauseMock).not.toHaveBeenCalled();
  });
});
