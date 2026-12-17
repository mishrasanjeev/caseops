import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  listFirmClausesMock,
  listCorporatePrecedentsMock,
  getCorporatePrecedentDetailMock,
  getMarketStandardsBenchmarksMock,
  runOoxmlPlaybookRedlineMock,
  instantiatePrecedentToDraftMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  listFirmClausesMock: vi.fn(),
  listCorporatePrecedentsMock: vi.fn(),
  getCorporatePrecedentDetailMock: vi.fn(),
  getMarketStandardsBenchmarksMock: vi.fn(),
  runOoxmlPlaybookRedlineMock: vi.fn(),
  instantiatePrecedentToDraftMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/vaults-knowledge", () => ({
  listFirmClauses: listFirmClausesMock,
  createFirmClause: vi.fn(),
  mineClausesFromDocument: vi.fn(),
  listCorporatePrecedents: listCorporatePrecedentsMock,
  getCorporatePrecedentDetail: getCorporatePrecedentDetailMock,
  instantiatePrecedentToDraft: instantiatePrecedentToDraftMock,
  getMarketStandardsBenchmarks: getMarketStandardsBenchmarksMock,
  runOoxmlPlaybookRedline: runOoxmlPlaybookRedlineMock,
  importDocxToDraft: vi.fn(),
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

describe("FirmKnowledgeStudioPage", () => {
  beforeEach(() => {
    listFirmClausesMock.mockReset();
    listCorporatePrecedentsMock.mockReset();
    getCorporatePrecedentDetailMock.mockReset();
    getMarketStandardsBenchmarksMock.mockReset();
    runOoxmlPlaybookRedlineMock.mockReset();
    instantiatePrecedentToDraftMock.mockReset();
    useCapabilityMock.mockReset();

    useCapabilityMock.mockReturnValue(true);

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

  it("switches to 26 Corporate Precedents tab and instantiates into Drafting Studio", async () => {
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
    fireEvent.click(screen.getByTestId("instantiate-precedent-btn"));
    expect(await screen.findByText(/Go to Drafting Studio/i)).toBeInTheDocument();
  });

  it("runs Native OOXML Word Playbook Redliner and renders <ins>/<del> + margin rationale bubbles", async () => {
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

    render(withClient(<FirmKnowledgeStudioPage />));
    await user.click(await screen.findByRole("tab", { name: /Native OOXML Word Redliner/i }));

    fireEvent.click(await screen.findByTestId("run-ooxml-redline-btn"));
    const preview = await screen.findByTestId("ooxml-redline-preview");
    expect(preview).toHaveTextContent("twenty percent (20%) of Purchase Price");
    expect(preview).toHaveTextContent("Word Comment #1 · CaseOps Legal AI");
    expect(screen.getByTestId("download-ooxml-docx-btn")).toBeInTheDocument();
  });

  it("renders Market Standards Benchmarks p25/p50/p75/p90 percentiles", async () => {
    const user = userEvent.setup();
    render(withClient(<FirmKnowledgeStudioPage />));
    await user.click(await screen.findByRole("tab", { name: /Market Standards Benchmarks/i }));

    expect(await screen.findByText("General Warranty Indemnity Cap")).toBeInTheDocument();
    expect(screen.getByText(/As of 17-12-2026/)).toBeInTheDocument();
    expect(screen.getByText(/Mumbai \(MCIA \/ Ad-hoc\)/)).toBeInTheDocument();
  });
});
