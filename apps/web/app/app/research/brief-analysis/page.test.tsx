import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  BriefAnalysisResponse,
  BriefFileExtractionResponse,
} from "@/lib/api/endpoints-brief-and-crosswalk";

const {
  analyzeOpposingBriefMock,
  listAsyncAiJobsMock,
  extractOpposingBriefFileMock,
  listMattersMock,
  fetchMatterWorkspaceMock,
  fetchMatterAttachmentBlobMock,
  fetchAuthorityDocumentViewMock,
  fetchStatuteSectionMock,
  useCapabilityMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  analyzeOpposingBriefMock: vi.fn(),
  listAsyncAiJobsMock: vi.fn(),
  extractOpposingBriefFileMock: vi.fn(),
  listMattersMock: vi.fn(),
  fetchMatterWorkspaceMock: vi.fn(),
  fetchMatterAttachmentBlobMock: vi.fn(),
  fetchAuthorityDocumentViewMock: vi.fn(),
  fetchStatuteSectionMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: toastErrorMock,
    success: vi.fn(),
  },
}));

vi.mock("@/lib/session", () => ({
  getStoredContext: () => ({
    user: { id: "user-brief-1" },
    company: { id: "comp-1" },
  }),
}));

vi.mock("@/lib/api/endpoints", () => ({
  listMatters: listMattersMock,
  fetchMatterWorkspace: fetchMatterWorkspaceMock,
  fetchMatterAttachmentBlob: fetchMatterAttachmentBlobMock,
}));

vi.mock("@/lib/api/endpoints-research", () => ({
  fetchAuthorityDocumentView: fetchAuthorityDocumentViewMock,
  fetchStatuteSection: fetchStatuteSectionMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
}));

vi.mock("@/lib/api/endpoints-brief-and-crosswalk", async (load) => ({
  ...(await load<typeof import("@/lib/api/endpoints-brief-and-crosswalk")>()),
  extractOpposingBriefFile: extractOpposingBriefFileMock,
}));

vi.mock("@/lib/api/ai-jobs", async (load) => ({
  ...(await load<typeof import("@/lib/api/ai-jobs")>()),
  enqueueBriefAnalysisJob: analyzeOpposingBriefMock,
  listAsyncAiJobs: listAsyncAiJobsMock,
}));

import OpposingBriefAnalysisPage from "@/app/app/research/brief-analysis/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const SAMPLE_RESPONSE: BriefAnalysisResponse = {
  title: "Respondent Written Submissions in Crl.M.C. 412/2026",
  char_count: 412,
  generated_at: "2026-12-17T06:00:00Z",
  summary: {
    citations_audited: 2,
    corpus_resolved_citations: 2,
    unresolved_external_citations: 0,
    supra_or_ibid_resolved: 1,
    adverse_or_caution_signals: 1,
    overruled_or_adverse_count: 1,
    quotes_audited: 1,
    exact_quote_matches: 0,
    quote_discrepancies: 1,
    statutes_extracted: 1,
    new_code_crosswalk_matches: 1,
    counter_authorities_found: 1,
  },
  cited_authorities: [
    {
      citation_key: "auth-overruled",
      extracted_citation: "(2018) 5 SCC 101",
      party_title: "Old Precedent Ltd. v. State of Maharashtra",
      reporter_or_neutral: "(2018) 5 SCC 101",
      occurrence_count: 2,
      supra_mentions_resolved: 1,
      context_excerpt:
        "Reliance is placed on Old Precedent Ltd. v. State of Maharashtra, (2018) 5 SCC 101.",
      resolved_in_corpus: true,
      authority_document_id: "doc-overruled-1",
      resolved_title: "Old Precedent Ltd. v. State of Maharashtra",
      court_name: "Supreme Court of India",
      forum_level: "supreme_court",
      decision_date: "2018-04-12",
      canonical_citation: "(2018) 5 SCC 101",
      signal_color: "red",
      signal_label: "Overruled / Not Good Law",
      is_adverse: true,
      is_caution: false,
      worst_treatment: "overruled",
      adverse_count: 1,
      total_incoming_citations: 1,
      adverse_citing_samples: [
        {
          citing_authority_id: "doc-bench-2024",
          citing_title: "Constitution Bench Ruling v. Union of India",
          citing_citation: "2024 INSC 512",
          citing_court_name: "Supreme Court of India",
          citing_decision_date: "2024-07-18",
          treatment: "overruled",
          treatment_label: "Overruled",
          evidence_text: "Old Precedent Ltd. is hereby overruled.",
        },
      ],
      viewer_href: "/app/research/authorities/doc-overruled-1",
    },
  ],
  quote_audits: [
    {
      quote_index: 1,
      quoted_text:
        "inherent jurisdiction under Section 482 CrPC is wholly unrestricted even after conviction",
      attributed_citation: "(2018) 5 SCC 101",
      authority_document_id: "doc-overruled-1",
      resolved_authority_title: "Old Precedent Ltd. v. State of Maharashtra",
      verification_status: "quote_mismatch",
      verification_label: "Quote mismatch",
      similarity_score: 0.54,
      actual_corpus_passage:
        "inherent jurisdiction under Section 482 CrPC is circumscribed by statutory appellate remedies",
      paragraph_ref: "Para 14",
      omitted_text: null,
      detected_qualifiers: ["circumscribed"],
      finding_note:
        "Quoted wording diverges materially from the indexed judgment text.",
      viewer_href: "/app/research/authorities/doc-overruled-1",
    },
  ],
  statute_references: [
    {
      statute_id: "ipc-1860",
      statute_short_name: "IPC",
      section_number: "Section 420",
      canonical_provision: "IPC Section 420",
      occurrence_count: 1,
      is_repealed_code: true,
      crosswalk_entries: [
        {
          id: "ipc-420-bns-318-4",
          code_pair: "ipc_bns",
          code_pair_label: "IPC, 1860 <-> BNS, 2023",
          topic: "Cheating and dishonestly inducing delivery of property",
          change_category: "consolidated_with_changes",
          change_label: "Consolidated with changes",
          change_summary:
            "Consolidated under Section 318(4) of BNS, 2023 with identical 7-year maximum imprisonment.",
          effective_date: "2024-07-01",
          old_provision: {
            statute_id: "ipc-1860",
            statute_short_name: "IPC",
            statute_long_name: "Indian Penal Code, 1860",
            era: "old",
            section_number: "420",
            canonical_section: "Section 420",
            base_section_number: "420",
            matched_db_section_number: "Section 420",
            section_id: "sec-ipc-420",
            hydrated_from_parent: false,
            heading: "Cheating and dishonestly inducing delivery of property",
            section_text: "Whoever cheats and thereby dishonestly induces...",
            verification_status: "verified_official",
            is_verified_text: true,
            legal_status: "repealed",
            section_url: "/app/statutes/ipc-1860",
          },
          new_provision: {
            statute_id: "bns-2023",
            statute_short_name: "BNS",
            statute_long_name: "Bharatiya Nyaya Sanhita, 2023",
            era: "new",
            section_number: "318(4)",
            canonical_section: "Section 318(4)",
            base_section_number: "318",
            matched_db_section_number: "Section 318",
            section_id: "sec-bns-318",
            hydrated_from_parent: true,
            heading: "Cheating",
            section_text: "Whoever cheats and thereby dishonestly induces...",
            verification_status: "verified_official",
            is_verified_text: true,
            legal_status: "enacted",
            section_url: "/app/statutes/bns-2023",
          },
          word_diff: null,
        },
      ],
    },
  ],
  contested_propositions: [],
  counter_authorities: [
    {
      authority_document_id: "doc-bench-2024",
      title: "Constitution Bench Ruling v. Union of India",
      court_name: "Supreme Court of India",
      forum_level: "supreme_court",
      decision_date: "2024-07-18",
      citation: "2024 INSC 512",
      signal_color: "green",
      signal_label: "Followed / Good Law",
      recommendation_kind: "overrules_opponent_authority",
      recommendation_label: "Overrules or displaces opponent authority",
      addresses_proposition: "Inherent jurisdiction limits post-conviction",
      targets_opponent_citation: "(2018) 5 SCC 101",
      verbatim_passage: "Old Precedent Ltd. stands overruled.",
      viewer_href: "/app/research/authorities/doc-bench-2024",
    },
  ],
};

function completedBriefJob(id: string) {
  return {
    id,
    company_id: "comp-1",
    matter_id: null,
    created_by_membership_id: "mem-1",
    kind: "brief_analysis" as const,
    resource_id: null,
    status: "completed" as const,
    progress_stage: "completed",
    progress_pct: 100,
    stage_label: "Completed",
    result_resource_type: "brief_analysis",
    result_resource_id: null,
    result: SAMPLE_RESPONSE,
    error_http_status: null,
    error_code: null,
    error_problem_type: null,
    error_detail: null,
    attempt_count: 1,
    deduplicated: false,
    created_at: "2026-12-17T06:00:00Z",
    started_at: "2026-12-17T06:00:00Z",
    updated_at: "2026-12-17T06:00:02Z",
    completed_at: "2026-12-17T06:00:02Z",
  };
}

function activateTab(el: HTMLElement) {
  fireEvent.mouseDown(el, { button: 0, ctrlKey: false });
  fireEvent.click(el);
}

describe("OpposingBriefAnalysisPage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, "", "/app/research/brief-analysis");
    analyzeOpposingBriefMock.mockReset();
    listAsyncAiJobsMock.mockReset();
    listAsyncAiJobsMock.mockResolvedValue({ jobs: [] });
    extractOpposingBriefFileMock.mockReset();
    listMattersMock.mockReset();
    fetchMatterWorkspaceMock.mockReset();
    fetchMatterAttachmentBlobMock.mockReset();
    fetchAuthorityDocumentViewMock.mockReset();
    fetchStatuteSectionMock.mockReset();
    useCapabilityMock.mockReset();
    toastErrorMock.mockReset();

    useCapabilityMock.mockReturnValue(true);
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "mat-412",
          company_id: "comp-1",
          matter_code: "CRL-412-2026",
          title: "State v. Old Precedent Directors",
          client_name: "Respondent No. 2",
          status: "active",
          is_active: true,
          updated_at: "2026-12-17T06:00:00Z",
          created_at: "2026-12-17T06:00:00Z",
        },
      ],
      next_cursor: null,
    });
    fetchMatterWorkspaceMock.mockResolvedValue({
      attachments: [
        {
          id: "att-brief-1",
          original_filename: "Opponent_Written_Submissions.pdf",
          content_type: "application/pdf",
          created_at: "2026-12-17T05:00:00Z",
        },
      ],
    });
    fetchAuthorityDocumentViewMock.mockResolvedValue({
      id: "doc-overruled-1",
      title: "Old Precedent Ltd. v. State of Maharashtra",
      citation: "(2018) 5 SCC 101",
      neutral_citation: "(2018) 5 SCC 101",
      court_name: "Supreme Court of India",
      decision_date: "2018-04-12",
      legal_review_status: "verified",
      text_state: "available",
      pages: [
        {
          page_number: 1,
          text: "Para 14: inherent jurisdiction under Section 482 CrPC is circumscribed by statutory appellate remedies.",
        },
      ],
    });
    fetchStatuteSectionMock.mockResolvedValue({
      statute: {
        id: "bns-2023",
        act_name: "Bharatiya Nyaya Sanhita, 2023",
        short_title: "Bharatiya Nyaya Sanhita, 2023",
        title: "Bharatiya Nyaya Sanhita, 2023",
      },
      section: {
        statute_id: "bns-2023",
        section_number: "318",
        section_label: "Cheating",
        section_text:
          "Whoever cheats and thereby dishonestly induces delivery of property...",
        verification_status: "verified_official",
        legal_status: "in_force",
        is_provisional: false,
      },
    });
  });

  it("renders analyzer controls and disables submit when brief text is under 20 characters", () => {
    render(withClient(<OpposingBriefAnalysisPage />));

    expect(
      screen.getByText("Opposing brief & pleading analyzer"),
    ).toBeInTheDocument();
    const submitBtn = screen.getByTestId("analyze-brief-submit");
    expect(submitBtn).toBeDisabled();

    fireEvent.change(screen.getByTestId("brief-text-input"), {
      target: { value: "Too short" },
    });
    expect(submitBtn).toBeDisabled();
  });

  it("submits brief text and renders Shepard's signals, quote audit, crosswalk, and counter-authorities tabs", async () => {
    analyzeOpposingBriefMock.mockResolvedValueOnce(completedBriefJob("job-brief-1"));

    render(withClient(<OpposingBriefAnalysisPage />));

    fireEvent.change(screen.getByTestId("brief-title-input"), {
      target: { value: "Respondent Written Submissions in Crl.M.C. 412/2026" },
    });
    fireEvent.change(screen.getByTestId("brief-text-input"), {
      target: {
        value:
          'Reliance is placed on Old Precedent Ltd. v. State of Maharashtra, (2018) 5 SCC 101 under Section 420 IPC stating "inherent jurisdiction under Section 482 CrPC is wholly unrestricted even after conviction".',
      },
    });

    const submitBtn = screen.getByTestId("analyze-brief-submit");
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByTestId("brief-analysis-results")).toBeInTheDocument();
    });

    expect(analyzeOpposingBriefMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Respondent Written Submissions in Crl.M.C. 412/2026",
      }),
    );
    expect(
      screen.getByText("Old Precedent Ltd. v. State of Maharashtra"),
    ).toBeInTheDocument();
    expect(screen.getByText("Overruled / Not Good Law")).toBeInTheDocument();
    expect(screen.getByText(/Decided 12-04-2018/)).toBeInTheDocument();

    activateTab(screen.getByTestId("tab-quote-audit"));
    await waitFor(() => {
      expect(screen.getByText("Quote mismatch")).toBeInTheDocument();
    });

    activateTab(screen.getByTestId("tab-statute-crosswalk"));
    await waitFor(() => {
      expect(screen.getAllByText(/Section 318\(4\)/).length).toBeGreaterThan(0);
    });

    activateTab(screen.getByTestId("tab-counter-authorities"));
    await waitFor(() => {
      expect(
        screen.getByText("Constitution Bench Ruling v. Union of India"),
      ).toBeInTheDocument();
    });
  });

  it("extracts uploaded brief file text and populates title and textarea", async () => {
    const extraction: BriefFileExtractionResponse = {
      filename: "opposing_reply_brief.pdf",
      file_extension: "pdf",
      byte_size: 4096,
      char_count: 85,
      truncated: false,
      virus_scan_status: "clean",
      extracted_text:
        "Opposing reply submissions citing (2018) 5 SCC 101 and Section 420 IPC on criminal breach of contract.",
    };
    extractOpposingBriefFileMock.mockResolvedValueOnce(extraction);

    render(withClient(<OpposingBriefAnalysisPage />));

    const file = new File(["%PDF-1.4 sample"], "opposing_reply_brief.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByTestId("brief-file-input"), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(
        screen.getByTestId("brief-uploaded-file-banner"),
      ).toBeInTheDocument();
    });

    expect(extractOpposingBriefFileMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("brief-title-input")).toHaveValue(
      "opposing_reply_brief.pdf",
    );
    expect(screen.getByTestId("analyze-brief-submit")).not.toBeDisabled();
  });

  it("links a Matter via MatterPicker, loads an opposing brief from Matter documents, and passes matter_id to analyzeOpposingBrief", async () => {
    fetchMatterAttachmentBlobMock.mockResolvedValueOnce(
      new Blob(["%PDF-1.4 matter brief"], { type: "application/pdf" }),
    );
    extractOpposingBriefFileMock.mockResolvedValueOnce({
      filename: "Opponent_Written_Submissions.pdf",
      file_extension: "pdf",
      byte_size: 8192,
      char_count: 96,
      truncated: false,
      virus_scan_status: "clean",
      extracted_text:
        "Opponent submissions relying on (2018) 5 SCC 101 under Section 420 IPC for quashing petition.",
    });
    analyzeOpposingBriefMock.mockResolvedValueOnce(completedBriefJob("job-brief-2"));

    render(withClient(<OpposingBriefAnalysisPage />));

    const matterSelect = await screen.findByLabelText("Linked Matter (optional)");
    await waitFor(() => {
      expect((matterSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(matterSelect, { target: { value: "mat-412" } });

    const docSelect = await screen.findByTestId("brief-matter-document-select");
    await waitFor(() => {
      expect((docSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(docSelect, { target: { value: "att-brief-1" } });

    await waitFor(() => {
      expect(fetchMatterAttachmentBlobMock).toHaveBeenCalledWith({
        matterId: "mat-412",
        attachmentId: "att-brief-1",
      });
      expect(extractOpposingBriefFileMock).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("brief-text-input")).toHaveValue(
        "Opponent submissions relying on (2018) 5 SCC 101 under Section 420 IPC for quashing petition.",
      );
    });

    fireEvent.click(screen.getByTestId("analyze-brief-submit"));
    await waitFor(() => {
      expect(analyzeOpposingBriefMock).toHaveBeenCalledWith(
        expect.objectContaining({
          matter_id: "mat-412",
          title: "Opponent_Written_Submissions.pdf",
        }),
      );
    });
  });

  it("persists runs to localStorage with ?run=&tab=&matter= URL sync, hydrates on reload, renders LegalHandoffBar, and opens inline verification drawer", async () => {
    analyzeOpposingBriefMock.mockResolvedValueOnce(completedBriefJob("job-brief-3"));

    const view = render(withClient(<OpposingBriefAnalysisPage />));

    const matterSelect = await screen.findByLabelText("Linked Matter (optional)");
    await waitFor(() => {
      expect((matterSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(matterSelect, { target: { value: "mat-412" } });

    fireEvent.change(screen.getByTestId("brief-title-input"), {
      target: { value: "Persisted Bail Counter Audit" },
    });
    fireEvent.change(screen.getByTestId("brief-text-input"), {
      target: {
        value:
          "Reliance is placed on Old Precedent Ltd. v. State of Maharashtra, (2018) 5 SCC 101 under Section 420 IPC.",
      },
    });
    fireEvent.click(screen.getByTestId("analyze-brief-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("brief-analysis-results")).toBeInTheDocument();
    });

    expect(window.location.search).toContain("run=");
    expect(window.location.search).toContain("matter=mat-412");
    expect(screen.getByTestId("brief-analysis-recent-runs")).toHaveTextContent(
      "Persisted Bail Counter Audit",
    );
    expect(screen.getByTestId("legal-handoff-bar")).toBeInTheDocument();

    // Switch tab -> updates ?tab=quotes
    activateTab(screen.getByTestId("tab-quote-audit"));
    await waitFor(() => {
      expect(window.location.search).toContain("tab=quotes");
    });

    // Click Verify inline on quote audit -> opens SourceVerificationDrawer
    fireEvent.click(screen.getByTestId("verify-quote-audit-1"));
    await waitFor(() => {
      expect(fetchAuthorityDocumentViewMock).toHaveBeenCalledWith(
        "doc-overruled-1",
        expect.anything(),
      );
    });

    // Unmount and remount with the saved ?run=<id>&tab=quotes&matter=mat-412 URL: hydrates without re-running API
    const savedSearch = window.location.search;
    view.unmount();
    window.history.replaceState(
      null,
      "",
      `/app/research/brief-analysis${savedSearch}`,
    );

    render(withClient(<OpposingBriefAnalysisPage />));
    expect(await screen.findByTestId("brief-analysis-results")).toBeInTheDocument();
    expect(screen.getByText("Quote mismatch")).toBeInTheDocument();
    expect(analyzeOpposingBriefMock).toHaveBeenCalledTimes(1);

    // Click Remove run -> discards persisted run and clears ?run=
    fireEvent.click(screen.getByRole("button", { name: /Remove run/i }));
    await waitFor(() => {
      expect(
        screen.queryByTestId("brief-analysis-recent-runs"),
      ).not.toBeInTheDocument();
      expect(window.location.search).not.toContain("run=");
    });
  });
});
