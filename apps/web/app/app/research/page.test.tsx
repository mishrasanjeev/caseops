import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as navigation from "next/navigation";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  statsMock,
  searchMock,
  createReportMock,
  indianKanoonReadinessMock,
  indianKanoonSearchMock,
  crawlerSourcesMock,
  crawlerSyncMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  statsMock: vi.fn(),
  searchMock: vi.fn(),
  createReportMock: vi.fn(),
  indianKanoonReadinessMock: vi.fn(),
  indianKanoonSearchMock: vi.fn(),
  crawlerSourcesMock: vi.fn(),
  crawlerSyncMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchAuthorityCorpusStats: statsMock,
  searchAuthorities: searchMock,
  createAuthorityResearchReport: createReportMock,
  createAuthorityAnnotation: vi.fn(),
  fetchIndianKanoonReadiness: indianKanoonReadinessMock,
  searchIndianKanoon: indianKanoonSearchMock,
}));

vi.mock("@/lib/api/judgment-crawlers", () => ({
  fetchJudgmentCrawlerSources: crawlerSourcesMock,
  syncJudgmentCrawlers: crawlerSyncMock,
}));

vi.mock("@/lib/api/research-answers", async (load) => ({
  ...(await load<typeof import("@/lib/api/research-answers")>()),
  listResearchAnswers: vi.fn().mockResolvedValue({ items: [] }),
  createResearchAnswer: vi.fn(),
  fetchResearchAnswer: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => useCapabilityMock(cap),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import ResearchPage from "@/app/app/research/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("ResearchPage", () => {
  beforeEach(() => {
    statsMock.mockReset();
    searchMock.mockReset();
    createReportMock.mockReset();
    indianKanoonReadinessMock.mockReset();
    indianKanoonSearchMock.mockReset();
    crawlerSourcesMock.mockReset();
    crawlerSyncMock.mockReset();
    createReportMock.mockResolvedValue({ id: "report-1" });
    useCapabilityMock.mockReset();
    useCapabilityMock.mockImplementation(() => true);
    statsMock.mockResolvedValue({ document_count: 0 });
    searchMock.mockResolvedValue({
      query: "",
      mode: "keyword",
      provider: "caseops-authority-search-v2",
      generated_at: "2026-05-23T00:00:00Z",
      results: [],
      contextual_plan: null,
      coverage_notice: null,
      total_after_filter: 0,
      offset: 0,
      outcome: "no_matching_documents",
      diagnostics: {},
      corpus_coverage: {
        document_count: 0,
        chunk_count: 0,
        embedded_chunk_count: 0,
        forum_counts: {},
        last_ingested_at: null,
        last_indexed_at: null,
        index_state: "unavailable",
        scope_summary: "indexed authority corpus; en language scope",
      },
    });
    indianKanoonReadinessMock.mockResolvedValue({
      provider: "indian-kanoon",
      state: "ready",
      configured: true,
      enabled: true,
      external_calls_enabled: true,
      missing_config_names: [],
      invalid_terms_config: [],
      missing_approval_keys: [],
      missing_cost_categories: [],
      permitted_uses: ["document_display", "research_storage", "search"],
      daily_budget_minor: 10000,
      monthly_budget_minor: 100000,
      retention_days: 30,
      terms_owner: "CaseOps legal",
      terms_approved_at: "2026-08-24T00:00:00Z",
      terms_expires_at: "2026-09-24T00:00:00Z",
      kill_switch_name: "INDIAN_KANOON_ENABLED",
      attribution: {
        label: "Powered by Indian Kanoon",
        provider_url: "https://indiankanoon.org/",
        terms_url: "https://indiankanoon.org/terms.html",
        logo_required: true,
      },
      limitations: [],
    });
    indianKanoonSearchMock.mockResolvedValue({
      query: "constitutional proportionality",
      page_number: 0,
      returned_count: 1,
      results: [
        {
          document_id: "12345",
          title: "Example Industries v State",
          publisher: "Supreme Court of India",
          jurisdiction: "India",
          issuing_body: "Supreme Court of India",
          source_category: "supreme_court",
          document_type: "judgment",
          decision_or_publication_date: "2026-08-20",
          canonical_citation: "2026 INSC 101",
          authority_status: "provider_record_unreviewed",
          binding_status: "verify_jurisdiction_and_precedential_status",
          canonical_url: "https://indiankanoon.org/doc/12345/",
          source_action: {
            state: "available",
            label: "Open source",
            open_url:
              "/api/source-actions/open?url=https%3A%2F%2Findiankanoon.org%2Fdoc%2F12345%2F",
            source_reference: "https://indiankanoon.org/doc/12345/",
            reason: null,
            opens_new_tab: true,
          },
          attribution: {
            label: "Powered by Indian Kanoon",
            provider_url: "https://indiankanoon.org/",
            terms_url: "https://indiankanoon.org/terms.html",
            logo_required: true,
          },
          rank: 1,
          headline: "The exact passage matched the query.",
        },
      ],
      call: {
        cached: false,
        stale: false,
        freshness_warning: null,
        retrieved_at: "2026-08-25T00:00:00Z",
        estimated_cost_minor: 50,
        currency: "INR",
        cost_category: "legal_source_search",
        cost_basis: "verified_actual",
      },
      attribution: {
        label: "Powered by Indian Kanoon",
        provider_url: "https://indiankanoon.org/",
        terms_url: "https://indiankanoon.org/terms.html",
        logo_required: true,
      },
      disclaimer:
        "Verify the exact passage and subsequent treatment before reliance.",
    });
  });

  it("renders the research query input and submit button", () => {
    render(withClient(<ResearchPage />));
    expect(screen.getByTestId("research-query-input")).toBeInTheDocument();
    expect(screen.getByTestId("research-query-submit")).toBeInTheDocument();
  });

  it.each(["q", "query"])("loads the encoded research question from the %s link parameter", async (key) => {
    const question = "What are the applicable sections and Acts in this matter?";
    const searchParams = vi.spyOn(navigation, "useSearchParams").mockReturnValue(
      new URLSearchParams({ [key]: question, mode: "contextual" }) as ReturnType<typeof navigation.useSearchParams>,
    );
    try {
      render(withClient(<ResearchPage />));
      await waitFor(() => expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({ query: question, mode: "contextual", offset: 0 }),
      ));
      expect(screen.getByTestId("research-query-input")).toHaveValue(question);
      expect(indianKanoonSearchMock).not.toHaveBeenCalled();
    } finally {
      searchParams.mockRestore();
    }
  });

  it("prefers the canonical q parameter when a legacy query parameter is also present", async () => {
    const searchParams = vi.spyOn(navigation, "useSearchParams").mockReturnValue(
      new URLSearchParams({ q: "Madras High Court", query: "conflicting legacy question", mode: "court" }) as ReturnType<typeof navigation.useSearchParams>,
    );
    try {
      render(withClient(<ResearchPage />));
      await waitFor(() => expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({ query: "Madras High Court", mode: "court" }),
      ));
      expect(screen.getByTestId("research-query-input")).toHaveValue("Madras High Court");
    } finally {
      searchParams.mockRestore();
    }
  });

  it("routes an incoming corpus question away from the staged licensed source without a provider call", async () => {
    const searchParams = vi.spyOn(navigation, "useSearchParams").mockReturnValue(
      new URLSearchParams() as ReturnType<typeof navigation.useSearchParams>,
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => <QueryClientProvider client={client}><ResearchPage /></QueryClientProvider>;
    try {
      const view = render(tree());
      fireEvent.click(screen.getByTestId("research-source-indian-kanoon"));
      await screen.findByText("Powered by Indian Kanoon. Licensed access is active for this workspace.");
      expect(indianKanoonSearchMock).not.toHaveBeenCalled();
      searchParams.mockReturnValue(new URLSearchParams({ q: "Madras", mode: "court" }) as ReturnType<typeof navigation.useSearchParams>);
      view.rerender(tree());
      await waitFor(() => expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({ query: "Madras", mode: "court" }),
      ));
      expect(screen.getByTestId("research-source-caseops-corpus")).toHaveAttribute("aria-pressed", "true");
      expect(indianKanoonSearchMock).not.toHaveBeenCalled();
    } finally {
      searchParams.mockRestore();
      client.clear();
    }
  });

  it.each([
    ["keyword", "bail custody parity"],
    ["contextual", "Does prolonged custody support bail on these recorded facts?"],
    ["exact_citation", "2026:MHC:811"],
    ["party", "Aster Labs"],
    ["court", "Madras High Court"],
    ["judge", "Justice M. Sundar"],
    ["act_section", "Section 483 BNSS"],
  ])("submits the selected %s mode and staged court filter", async (mode, question) => {
    render(withClient(<ResearchPage />));
    fireEvent.click(screen.getByTestId(`research-mode-${mode.replace("_", "-")}`));
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: question },
    });
    fireEvent.change(screen.getByTestId("research-filter-court"), {
      target: { value: "Madras" },
    });
    expect(searchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("research-query-submit"));
    await waitFor(() => expect(searchMock).toHaveBeenCalledWith(
      expect.objectContaining({ query: question, mode, courtName: "Madras", offset: 0 }),
    ));
    expect(indianKanoonSearchMock).not.toHaveBeenCalled();
  });

  it.each([
    "keyword", "contextual", "exact_citation", "party", "court", "judge", "act_section",
  ])("applies a same-query URL navigation to %s without retaining the previous mode", async (mode) => {
    const query = "Madras";
    const oldMode = mode === "keyword" ? "party" : "keyword";
    const params = (nextMode: string) => new URLSearchParams({ q: query, mode: nextMode }) as ReturnType<typeof navigation.useSearchParams>;
    const searchParams = vi.spyOn(navigation, "useSearchParams").mockReturnValue(params(oldMode));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => <QueryClientProvider client={client}><ResearchPage /></QueryClientProvider>;
    try {
      const view = render(tree());
      await waitFor(() => expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({ query, mode: oldMode }),
      ));
      searchParams.mockReturnValue(params(mode));
      view.rerender(tree());
      await waitFor(() => expect(searchMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ query, mode, offset: 0 }),
      ));
      expect(screen.getByTestId(`research-mode-${mode.replace("_", "-")}`))
        .toHaveAttribute("aria-pressed", "true");
      expect(indianKanoonSearchMock).not.toHaveBeenCalled();
    } finally {
      searchParams.mockRestore();
      client.clear();
    }
  });

  it("clears the previous submitted query after navigation back to the empty research URL", async () => {
    const searchParams = vi.spyOn(navigation, "useSearchParams").mockReturnValue(
      new URLSearchParams({ q: "Madras", mode: "court" }) as ReturnType<typeof navigation.useSearchParams>,
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => <QueryClientProvider client={client}><ResearchPage /></QueryClientProvider>;
    try {
      const view = render(tree());
      await waitFor(() => expect(searchMock).toHaveBeenCalledTimes(1));
      searchParams.mockReturnValue(new URLSearchParams() as ReturnType<typeof navigation.useSearchParams>);
      view.rerender(tree());
      await waitFor(() => expect(screen.getByTestId("research-query-input")).toHaveValue(""));
      expect(screen.getByTestId("research-query-submit")).toBeDisabled();
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(indianKanoonSearchMock).not.toHaveBeenCalled();
    } finally {
      searchParams.mockRestore();
      client.clear();
    }
  });

  it("runs a readiness-gated licensed search with attribution and source access", async () => {
    render(withClient(<ResearchPage />));
    fireEvent.click(screen.getByTestId("research-source-indian-kanoon"));
    expect(
      await screen.findByText(
        "Powered by Indian Kanoon. Licensed access is active for this workspace.",
      ),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "constitutional proportionality" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));

    expect(
      await screen.findByText("Example Industries v State"),
    ).toBeInTheDocument();
    expect(indianKanoonSearchMock).toHaveBeenCalledWith({
      query: "constitutional proportionality",
      maxResults: 20,
    });
    expect(
      screen.getByTestId("research-indian-kanoon-attribution"),
    ).toContainElement(screen.getByRole("img", { name: "Powered by IKanoon" }));
    expect(
      screen.getByRole("img", { name: "Powered by IKanoon" }),
    ).toHaveAttribute(
      "src",
      "https://api.indiankanoon.org/static/pics/ikanoon6_powered_transparent.png",
    );
    expect(
      screen.getByTestId("research-indian-kanoon-attribution"),
    ).toHaveTextContent("estimated provider cost ₹0.50");
    expect(screen.getByTestId("source-action-open")).toHaveTextContent(
      "Source",
    );
    expect(searchMock).not.toHaveBeenCalled();
  });

  it("keeps licensed provider calls fail-closed when readiness is blocked", async () => {
    indianKanoonReadinessMock.mockResolvedValueOnce({
      ...(await indianKanoonReadinessMock()),
      state: "blocked_terms",
      enabled: false,
      external_calls_enabled: false,
      invalid_terms_config: ["INDIAN_KANOON_TERMS_EXPIRES_AT"],
    });
    indianKanoonReadinessMock.mockClear();
    render(withClient(<ResearchPage />));
    fireEvent.click(screen.getByTestId("research-source-indian-kanoon"));
    expect(
      await screen.findByText(
        "Licensed access has invalid or expired terms metadata: INDIAN_KANOON_TERMS_EXPIRES_AT.",
      ),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "constitutional proportionality" },
    });
    expect(screen.getByTestId("research-query-submit")).toBeDisabled();
    expect(indianKanoonSearchMock).not.toHaveBeenCalled();
  });

  it("explains incomplete disabled setup without exposing raw configuration keys", async () => {
    indianKanoonReadinessMock.mockResolvedValueOnce({
      ...(await indianKanoonReadinessMock()),
      state: "blocked_disabled",
      enabled: false,
      external_calls_enabled: false,
      missing_config_names: [
        "INDIAN_KANOON_TOKEN",
        "INDIAN_KANOON_TERMS_OWNER",
        "INDIAN_KANOON_PERMITTED_USES",
        "INDIAN_KANOON_RETENTION_DAYS",
        "INDIAN_KANOON_DAILY_BUDGET_MINOR",
      ],
      missing_cost_categories: ["legal_source_search"],
    });
    indianKanoonReadinessMock.mockClear();

    render(withClient(<ResearchPage />));
    fireEvent.click(screen.getByTestId("research-source-indian-kanoon"));

    const message = screen.getByTestId("research-indian-kanoon-readiness");
    await waitFor(() =>
      expect(message).toHaveTextContent("setup is incomplete"),
    );
    expect(message).toHaveTextContent("provider credentials");
    expect(message).toHaveTextContent("contractual terms");
    expect(message).toHaveTextContent("verified cost profiles");
    expect(message).toHaveTextContent("No provider call will be made");
    expect(message).not.toHaveTextContent("INDIAN_KANOON_TOKEN");
    expect(screen.getByTestId("research-query-submit")).toBeDisabled();
    expect(indianKanoonSearchMock).not.toHaveBeenCalled();
  });

  it("uses search coverage without issuing a competing corpus-stats request", async () => {
    render(withClient(<ResearchPage />));

    expect(statsMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "bail application" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));

    await waitFor(() => expect(searchMock).toHaveBeenCalledTimes(1));
    expect(statsMock).not.toHaveBeenCalled();
    expect(
      await screen.findByText(
        "Searching 0 judgments across SC + HCs. Every result links to source.",
      ),
    ).toBeInTheDocument();
  });

  it("submits contextual mode for fact-pattern research", async () => {
    render(withClient(<ResearchPage />));

    fireEvent.click(screen.getByTestId("research-mode-contextual"));
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: {
        value:
          "Cheque bounced due to insufficient funds and notice was sent after 35 days",
      },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));

    await waitFor(() => {
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "contextual",
          query:
            "Cheque bounced due to insufficient funds and notice was sent after 35 days",
        }),
      );
    });
  });

  it("keeps filter edits staged until Search is clicked", async () => {
    render(withClient(<ResearchPage />));

    const submit = screen.getByTestId("research-query-submit");
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "Section 138 notice delay" },
    });
    fireEvent.change(screen.getByTestId("research-filter-court"), {
      target: { value: "Delhi" },
    });

    expect(submit).not.toBeDisabled();
    expect(searchMock).not.toHaveBeenCalled();

    fireEvent.click(submit);

    await waitFor(() => {
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          query: "Section 138 notice delay",
          courtName: "Delhi",
        }),
      );
    });
  });

  it("leaves short orders out unless the lawyer includes them, staged until Search", async () => {
    render(withClient(<ResearchPage />));

    const group = screen.getByRole("group", { name: "Judgments and orders under 3,000 characters" });
    expect(group).toBe(screen.getByTestId("research-short-toggle"));
    expect(screen.getByTestId("research-short-hidden")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("research-short-shown")).toHaveAttribute("aria-pressed", "false");

    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "Section 138 notice delay" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));
    await waitFor(() => {
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({ query: "Section 138 notice delay", includeShort: false }),
      );
    });
    // The search found nothing, and says what it was told to leave out.
    expect(await screen.findByTestId("research-left-out-note")).toHaveTextContent(
      "Judgments and orders under 3,000 characters, and copies in other languages, were left out of this search. Include them above and search again.",
    );

    // Choosing "Included" is staged like every other filter.
    searchMock.mockClear();
    fireEvent.click(screen.getByTestId("research-short-shown"));
    expect(screen.getByTestId("research-short-shown")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("research-short-hidden")).toHaveAttribute("aria-pressed", "false");
    expect(searchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("research-query-submit"));
    await waitFor(() => {
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({ query: "Section 138 notice delay", includeShort: true }),
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId("research-left-out-note")).toHaveTextContent(
        "Copies in other languages were left out of this search. Choose All languages above and search again.",
      );
    });

    // With both brought back via the Language dropdown there is nothing left out to mention.
    fireEvent.click(screen.getByTestId("research-language-select"));
    fireEvent.click(await screen.findByTestId("research-language-option-any"));
    fireEvent.click(screen.getByTestId("research-query-submit"));
    await waitFor(() => {
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({ includeShort: true, language: "any" }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByTestId("research-left-out-note")).not.toBeInTheDocument();
    });
  });

  it("submits exact citation mode and keeps the search action operable", async () => {
    render(withClient(<ResearchPage />));
    fireEvent.click(screen.getByTestId("research-mode-exact-citation"));
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "2026:DHC:111" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));
    await waitFor(() =>
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "exact_citation",
          query: "2026:DHC:111",
        }),
      ),
    );
  });

  it("renders corpus unavailable separately from no matching documents", async () => {
    searchMock.mockResolvedValue({
      query: "section 11 trademark",
      mode: "keyword",
      provider: "caseops-authority-search-v2",
      generated_at: "2026-08-04T00:00:00Z",
      results: [],
      contextual_plan: null,
      coverage_notice: "The authority corpus is unavailable.",
      total_after_filter: 0,
      offset: 0,
      outcome: "corpus_unavailable",
      diagnostics: {},
      corpus_coverage: {
        document_count: 0,
        chunk_count: 0,
        embedded_chunk_count: 0,
        forum_counts: {},
        last_ingested_at: null,
        last_indexed_at: null,
        index_state: "unavailable",
        scope_summary: "indexed authority corpus; en language scope",
      },
    });
    render(withClient(<ResearchPage />));
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "section 11 trademark" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));
    expect(await screen.findByText("Corpus unavailable")).toBeInTheDocument();
    expect(screen.getByTestId("research-corpus-coverage")).toHaveTextContent(
      "index unavailable",
    );
  });

  it("submits a partial court filter and renders the matching court result", async () => {
    searchMock.mockResolvedValue({
      query: "Triple test for bail under BNSS s.483; parity; custody duration",
      mode: "keyword",
      provider: "caseops-authority-search-v2",
      generated_at: "2026-06-29T00:00:00Z",
      results: [
        {
          authority_document_id: "madras-bnss-483-bail",
          title: "Triple test for bail under BNSS section 483",
          court_name: "Madras High Court",
          forum_level: "high_court",
          document_type: "judgment",
          decision_date: "2026-06-15",
          case_reference: "CRL.O.P. 483/2026",
          neutral_citation: "2026:MHC:483",
          bench_name: "Justice M. Sundar",
          summary: "Madras High Court judgment on parity and custody duration.",
          source: "test",
          source_reference: "https://official.example.test/madras-bail.pdf",
          snippet:
            "The Madras High Court applied the triple test for bail under BNSS section 483, considering parity and custody duration.",
          score: 220,
          matched_terms: ["triple", "bail", "bnss", "parity", "custody"],
          relevance_reason:
            "Why this result: indexed passage match on bail; no adverse treatment found in the indexed citation graph. Verify the source before relying on it.",
          worst_treatment: null,
          adverse_count: 0,
        },
      ],
      contextual_plan: null,
      coverage_notice: null,
      total_after_filter: 1,
      offset: 0,
    });
    render(withClient(<ResearchPage />));

    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: {
        value:
          "Triple test for bail under BNSS s.483; parity; custody duration",
      },
    });
    fireEvent.change(screen.getByTestId("research-filter-court"), {
      target: { value: "Madras" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));

    expect(
      await screen.findByText("Triple test for bail under BNSS section 483"),
    ).toBeInTheDocument();
    expect(screen.getByText("Madras High Court")).toBeInTheDocument();
    expect(screen.getByText(/2026:MHC:483/)).toBeInTheDocument();
    // BUG-083: raw Publisher and internal score are no longer printed on cards.
    expect(screen.queryByText(/Publisher:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/score 220/)).not.toBeInTheDocument();
    // Clickable Source button opens the in-app judgment viewer preserving committed search state (BUG-02).
    const sourceHref = screen
      .getByTestId("research-source-btn-madras-bnss-483-bail")
      .getAttribute("href");
    expect(sourceHref).toMatch(
      /^\/app\/research\/authorities\/madras-bnss-483-bail\?from=/,
    );
    const decodedFrom = decodeURIComponent(sourceHref!.split("?from=")[1]!);
    expect(decodedFrom).toContain("/app/research?");
    expect(decodedFrom).toContain("court=Madras");
    expect(decodedFrom).toContain("mode=keyword");
    expect(screen.getByTestId("citation-treatment-badge")).toHaveTextContent(
      "Not checked",
    );
    expect(screen.getByTestId("research-result-relevance")).toHaveTextContent(
      "Why this result",
    );
    expect(searchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        courtName: "Madras",
      }),
    );
  });

  it("suppresses garbled OCR result cards when readable authority results exist", async () => {
    searchMock.mockResolvedValue({
      query:
        "Cheque bounced due to insufficient funds and notice was sent after 35 days",
      mode: "contextual",
      provider: "caseops-authority-contextual-search-v1",
      generated_at: "2026-06-27T00:00:00Z",
      contextual_plan: {
        key_facts: ["cheque dishonour"],
        likely_issues: ["demand notice timing for cheque dishonour"],
        statutes_or_sections: ["Section 138 Negotiable Instruments Act"],
        procedural_posture: [],
        jurisdiction_hints: [],
        timing_signals: ["after 35 days"],
        planned_query:
          "Cheque bounced due to insufficient funds and notice was sent after 35 days",
      },
      coverage_notice: null,
      total_after_filter: 2,
      offset: 0,
      results: [
        {
          authority_document_id: "clean-cheque-138",
          title: "Cheque dishonour demand notice limitation under Section 138",
          court_name: "High Court of Delhi",
          forum_level: "high_court",
          document_type: "judgment",
          decision_date: "2026-05-01",
          case_reference: "CRL.A. 138/2026",
          bench_name: "Justice A. Rao",
          summary: "Readable authority on Section 138.",
          source: "test",
          source_reference: "https://official.example.test/cheque-138.pdf",
          snippet:
            "A cheque was dishonoured for insufficient funds. The court analysed Section 138 and Section 142 of the Negotiable Instruments Act.",
          score: 245,
          matched_terms: ["cheque", "notice", "section", "138"],
          relevance_reason: null,
          worst_treatment: null,
          adverse_count: 0,
        },
        {
          authority_document_id: "garbled-cheque-138",
          title: "Cheque dishonour Section 138 notice delay OCR damaged record",
          court_name: "High Court of Delhi",
          forum_level: "high_court",
          document_type: "judgment",
          decision_date: "2026-06-01",
          case_reference: "CRL.A. OCR/2026",
          bench_name: "Justice OCR Damaged",
          summary: "OCR damaged record.",
          source: "test",
          source_reference: "https://official.example.test/garbled.pdf",
          snippet:
            "Section 138 cheque notice insufficient funds after 35 days $O ?J '>2> 380 :J $)2J* J!'>) /=, +> +/2J?(=2>) :J ?( $!?( ! ?2J: 488 $O 477 .*J.:J.",
          score: 240,
          matched_terms: ["cheque", "notice", "section", "138"],
          relevance_reason: null,
          worst_treatment: null,
          adverse_count: 0,
        },
      ],
    });
    render(withClient(<ResearchPage />));

    fireEvent.click(screen.getByTestId("research-mode-contextual"));
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: {
        value:
          "Cheque bounced due to insufficient funds and notice was sent after 35 days",
      },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));

    expect(
      await screen.findByText(
        "Cheque dishonour demand notice limitation under Section 138",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "Cheque dishonour Section 138 notice delay OCR damaged record",
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("research-result-garbled"),
    ).not.toBeInTheDocument();
  });

  it("omits an unreadable OCR-only authority card instead of rendering corrupted text", async () => {
    searchMock.mockResolvedValue({
      query:
        "Cheque bounced due to insufficient funds and notice was sent after 35 days",
      mode: "contextual",
      provider: "caseops-authority-contextual-search-v1",
      generated_at: "2026-07-02T00:00:00Z",
      contextual_plan: {
        key_facts: ["cheque dishonour"],
        likely_issues: ["demand notice timing for cheque dishonour"],
        statutes_or_sections: ["Section 138 Negotiable Instruments Act"],
        procedural_posture: [],
        jurisdiction_hints: [],
        timing_signals: ["after 35 days"],
        planned_query:
          "Cheque bounced due to insufficient funds and notice was sent after 35 days",
      },
      coverage_notice:
        "Indexed authority records matched the query, but their extracted text is not readable enough to preview.",
      total_after_filter: 1,
      offset: 0,
      results: [
        {
          authority_document_id: "screenshot-garbled-cheque-138",
          title: "[2003] 3 -- f.t 'II'. 178",
          court_name: "Supreme Court of India",
          forum_level: "supreme_court",
          document_type: "judgment",
          decision_date: "2026-06-20",
          case_reference: "CRL.A. SCREEN/2026",
          bench_name: null,
          summary:
            "[2003] 3 -- f.t 'II'. 178, ; 3ffillllll mi aRT 'A III' 1Tfffi .mi -- aRT .. 12 -- d, 2002. lila l?1t. tt. 1950, 27 3TR 28 JTR.",
          source: "test",
          source_reference: "https://official.example.test/screenshot.pdf",
          snippet:
            "Section 138 cheque notice insufficient funds after 35 days. [2003] 3 -- f.t 'II'. 178, ; 3ffillllll mi aRT 'A III' 1Tfffi .mi -- aRT .. 12 -- d, 2002. lila l?1t. tt. 1950, 27 3TR 28 JTR. SIftIII'l cff. fcIrlTT ;ifo1l. C1>lx mt fl 4<1i fclr q1fiun'l llC1>lll1a fcIrq -- fl .wf. fcIrnl -- <ITT -j+t H.",
          score: 240,
          matched_terms: ["cheque", "notice", "section", "138"],
          relevance_reason:
            "Source-backed match on Section 138 Negotiable Instruments Act.",
          worst_treatment: null,
          adverse_count: 0,
        },
      ],
    });
    render(withClient(<ResearchPage />));

    fireEvent.click(screen.getByTestId("research-mode-contextual"));
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: {
        value:
          "Cheque bounced due to insufficient funds and notice was sent after 35 days",
      },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));

    expect(
      await screen.findByText(/Matching records were omitted/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\[2003\] 3 -- f\.t/i)).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("research-result-garbled"),
    ).not.toBeInTheDocument();
  });

  it("does not render the removed Judgment Alerts submodule", () => {
    render(withClient(<ResearchPage />));

    expect(
      screen.queryByTestId("judgment-alert-center"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Judgment alerts/i)).not.toBeInTheDocument();
  });

  it("gates authority search and licensed readiness while on the answer tab, and switches back when ?q= arrives without tab=answer", async () => {
    const searchParams = vi.spyOn(navigation, "useSearchParams").mockReturnValue(
      new URLSearchParams({ tab: "answer", q: "bail parity" }) as ReturnType<
        typeof navigation.useSearchParams
      >,
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const tree = () => (
      <QueryClientProvider client={client}>
        <ResearchPage />
      </QueryClientProvider>
    );
    try {
      const view = render(tree());
      expect(screen.getByTestId("research-tool-answer")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      // Hidden authority search tab must not issue background searches or provider readiness checks.
      expect(searchMock).not.toHaveBeenCalled();
      expect(indianKanoonReadinessMock).not.toHaveBeenCalled();

      // Navigating to a URL with ?q= (and without tab=answer) switches back to search.
      searchParams.mockReturnValue(
        new URLSearchParams({ q: "Madras High Court", mode: "court" }) as ReturnType<
          typeof navigation.useSearchParams
        >,
      );
      view.rerender(tree());

      await waitFor(() =>
        expect(searchMock).toHaveBeenCalledWith(
          expect.objectContaining({ query: "Madras High Court", mode: "court" }),
        ),
      );
      expect(screen.getByTestId("research-tool-search")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    } finally {
      searchParams.mockRestore();
      client.clear();
    }
  });

  it("shows a Back to matter button when opened from a matter and preserves the safe target (BUG-046)", () => {
    const searchParams = vi.spyOn(navigation, "useSearchParams").mockReturnValue(
      new URLSearchParams({
        tab: "answer",
        matter: "matter-42",
        from: "/app/matters/matter-42/overview",
      }) as ReturnType<typeof navigation.useSearchParams>,
    );
    try {
      render(withClient(<ResearchPage />));
      const backBtn = screen.getByTestId("research-back-to-matter");
      expect(backBtn.closest("a")).toHaveAttribute(
        "href",
        "/app/matters/matter-42/overview",
      );
    } finally {
      searchParams.mockRestore();
    }
  });

  it("ignores unsafe external from params and falls back to the exact matter page (BUG-046)", () => {
    const searchParams = vi.spyOn(navigation, "useSearchParams").mockReturnValue(
      new URLSearchParams({
        matter: "matter-42",
        from: "https://evil.example/phish",
      }) as ReturnType<typeof navigation.useSearchParams>,
    );
    try {
      render(withClient(<ResearchPage />));
      const backBtn = screen.getByTestId("research-back-to-matter");
      expect(backBtn.closest("a")).toHaveAttribute("href", "/app/matters/matter-42");
    } finally {
      searchParams.mockRestore();
    }
  });

  it("offers all supported Indian languages in the Language dropdown and submits Hindi cleanly (BUG-087)", async () => {
    searchMock.mockResolvedValue({
      query: "कर्मचारी बर्खास्तगी",
      mode: "keyword",
      provider: "caseops-authority-search-v2",
      generated_at: "2026-12-10T00:00:00Z",
      results: [
        {
          authority_document_id: "hin-doc-1",
          title: "कर्मचारी बर्खास्तगी नोटिस अपील",
          court_name: "Supreme Court of India",
          forum_level: "supreme_court",
          document_type: "judgment",
          decision_date: "2025-05-01",
          case_reference: "CA 55/2025",
          neutral_citation: "2025 INSC 55",
          bench_name: null,
          summary: "कर्मचारी की बिना नोटिस बर्खास्तगी पर निर्णय।",
          source: "ecourts-sc",
          source_reference: "2025_5_100_120_HIN.pdf",
          source_action: {
            state: "blocked",
            label: "Open source",
            open_url: null,
            source_reference: "2025_5_100_120_HIN.pdf",
            reason: "File name, not a URL.",
            opens_new_tab: true,
          },
          snippet:
            "माननीय उच्च न्यायालय ने कर्मचारी की बिना पूर्व नोटिस के की गई बर्खास्तगी को औद्योगिक विवाद अधिनियम की धारा 25एफ के विरुद्ध अवैध घोषित किया।",
          score: 180,
          matched_terms: ["कर्मचारी", "बर्खास्तगी"],
          relevance_reason: null,
          worst_treatment: null,
          adverse_count: 0,
          signal_color: "green",
          signal_label: "Followed",
          is_mixed_treatment: false,
          present_signal_colors: ["green"],
          treatment_counts: { followed: 2 },
          total_incoming_citations: 2,
        },
      ],
      contextual_plan: null,
      coverage_notice: null,
      total_after_filter: 1,
      offset: 0,
      outcome: "results_found",
      diagnostics: {},
    });

    render(withClient(<ResearchPage />));
    fireEvent.click(screen.getByTestId("research-language-select"));
    expect(await screen.findByTestId("research-language-option-any")).toBeInTheDocument();
    expect(screen.getByTestId("research-language-option-tam")).toBeInTheDocument();
    expect(screen.getByTestId("research-language-option-mar")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("research-language-option-hin"));

    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "कर्मचारी बर्खास्तगी" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));

    await waitFor(() =>
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({ query: "कर्मचारी बर्खास्तगी", language: "hin" }),
      ),
    );
    // Hindi judgment card is visible (not dropped by OCR detector) with GREEN badge and clickable Source.
    expect(await screen.findByText("कर्मचारी बर्खास्तगी नोटिस अपील")).toBeInTheDocument();
    expect(screen.getByTestId("citation-treatment-badge")).toHaveTextContent("Followed");
    const hinHref = screen
      .getByTestId("research-source-btn-hin-doc-1")
      .getAttribute("href");
    expect(hinHref).toMatch(/^\/app\/research\/authorities\/hin-doc-1\?from=/);
    const decodedHinFrom = decodeURIComponent(hinHref!.split("?from=")[1]!);
    expect(decodedHinFrom).toContain("/app/research?");
    expect(decodedHinFrom).toContain("lang=hin");
  });

  it("AISH-10 & AISH-02: shows active-stage search progress while fetching and formats ingest/decision dates as DD-MM-YYYY", async () => {
    let resolveSearch!: (value: unknown) => void;
    searchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSearch = resolve;
        }),
    );

    render(withClient(<ResearchPage />));
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "arbitration limitation" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));

    const progress = await screen.findByTestId("research-search-progress");
    expect(progress).toHaveTextContent("Searching source-backed legal authorities…");
    expect(screen.getByTestId("research-search-elapsed")).toHaveAttribute("aria-hidden", "true");

    resolveSearch({
      query: "arbitration limitation",
      mode: "keyword",
      provider: "caseops-authority-search-v2",
      generated_at: "2026-08-20T00:00:00Z",
      results: [],
      contextual_plan: null,
      coverage_notice: null,
      total_after_filter: 0,
      offset: 0,
      outcome: "no_matching_documents",
      diagnostics: {},
      corpus_coverage: {
        document_count: 1200,
        chunk_count: 5000,
        embedded_chunk_count: 5000,
        forum_counts: {},
        last_ingested_at: "2026-08-20T10:00:00Z",
        last_indexed_at: "2026-08-20T10:00:00Z",
        index_state: "current",
        scope_summary: "indexed authority corpus; en language scope",
      },
    });

    expect(await screen.findByTestId("research-corpus-coverage")).toHaveTextContent(
      "Latest ingest 20-08-2026.",
    );

    // Also verify Indian Kanoon decision date uses DD-MM-YYYY rather than "20 Aug 2026".
    fireEvent.click(screen.getByTestId("research-source-indian-kanoon"));
    await screen.findByText(
      "Powered by Indian Kanoon. Licensed access is active for this workspace.",
    );
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "constitutional proportionality" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));
    const ikCard = await screen.findByTestId("research-indian-kanoon-result-12345");
    expect(ikCard).toHaveTextContent("20-08-2026");
    expect(ikCard).not.toHaveTextContent(/Aug 2026|2026-08-20/);
  });

  it("BUG-05: shows mandatory-field validation for blank Context without calling the API and forwards optional Act/Section filter", async () => {
    render(withClient(<ResearchPage />));
    fireEvent.click(screen.getByTestId("research-mode-contextual"));
    expect(screen.getByTestId("research-query-submit")).toBeEnabled();

    // Blank submission in Context mode blocks API call and shows exact inline error.
    fireEvent.click(screen.getByTestId("research-query-submit"));
    expect(screen.getByTestId("research-query-error")).toHaveTextContent(
      "Context is required. Please enter a description of the legal issue.",
    );
    expect(searchMock).not.toHaveBeenCalled();

    // Entering context + Act/Section clears the inline error and forwards actSection.
    searchMock.mockResolvedValueOnce({
      query: "A person purchased a car",
      mode: "contextual",
      provider: "caseops-authority-search-v2",
      generated_at: "2026-12-15T00:00:00Z",
      results: [],
      contextual_plan: null,
      coverage_notice:
        "The entered context is too brief or generic to identify a legal issue. Please describe the dispute, problem, or legal question involved.",
      total_after_filter: 0,
      offset: 0,
      outcome: "query_invalid",
      diagnostics: {},
      corpus_coverage: {
        document_count: 828857,
        chunk_count: 1000000,
        embedded_chunk_count: 1000000,
        forum_counts: {},
        last_ingested_at: null,
        last_indexed_at: null,
        index_state: "current",
        scope_summary: "indexed authority corpus; en language scope",
      },
    });
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "A person purchased a car" },
    });
    expect(screen.queryByTestId("research-query-error")).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId("research-filter-act-section"), {
      target: { value: "Section 138 NI Act" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));

    await waitFor(() =>
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          query: "A person purchased a car",
          mode: "contextual",
          actSection: "Section 138 NI Act",
        }),
      ),
    );
    expect(await screen.findByText("Refine your search input")).toBeInTheDocument();
    expect(
      screen.getByText(/too brief or generic to identify a legal issue/i),
    ).toBeInTheDocument();
  });

  it("BUG-08: allows Court mode search using Court name contains with an empty main query", async () => {
    render(withClient(<ResearchPage />));
    fireEvent.click(screen.getByTestId("research-mode-court"));
    expect(screen.getByTestId("research-query-submit")).toBeDisabled();

    fireEvent.change(screen.getByTestId("research-filter-court"), {
      target: { value: "Madras High Court" },
    });
    expect(screen.getByTestId("research-query-submit")).toBeEnabled();
    fireEvent.click(screen.getByTestId("research-query-submit"));

    await waitFor(() =>
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          query: "",
          mode: "court",
          courtName: "Madras High Court",
        }),
      ),
    );
  });

  it("BUG-02: hydrates full search query, mode, filters, language, short-order toggle, and cached results when navigating back from judgment details", async () => {
    const returnParams = new URLSearchParams({
      q: "जमीन मालकी हक्काचा वाद",
      mode: "contextual",
      forum: "high_court",
      court: "Bombay High Court",
      type: "judgment",
      act: "Transfer of Property Act Section 54",
      lang: "mar",
      short: "1",
      page: "1",
    });
    const searchParams = vi.spyOn(navigation, "useSearchParams").mockReturnValue(
      returnParams as ReturnType<typeof navigation.useSearchParams>,
    );
    try {
      render(withClient(<ResearchPage />));
      await waitFor(() =>
        expect(searchMock).toHaveBeenCalledWith(
          expect.objectContaining({
            query: "जमीन मालकी हक्काचा वाद",
            mode: "contextual",
            forumLevel: "high_court",
            courtName: "Bombay High Court",
            documentType: "judgment",
            actSection: "Transfer of Property Act Section 54",
            language: "mar",
            includeShort: true,
            offset: 10,
          }),
        ),
      );
      expect(screen.getByTestId("research-query-input")).toHaveValue("जमीन मालकी हक्काचा वाद");
      expect(screen.getByTestId("research-mode-contextual")).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByTestId("research-filter-court")).toHaveValue("Bombay High Court");
      expect(screen.getByTestId("research-filter-act-section")).toHaveValue(
        "Transfer of Property Act Section 54",
      );
      expect(screen.getByTestId("research-short-shown")).toHaveAttribute("aria-pressed", "true");
      expect(indianKanoonSearchMock).not.toHaveBeenCalled();
    } finally {
      searchParams.mockRestore();
    }
  });

  it("hydrates a persisted research answer from ?mode=answer&answer=<id> via fetchResearchAnswer without authority or licensed searches", async () => {
    const researchAnswersMod = await import("@/lib/api/research-answers");
    const fetchAnswerMock = vi.mocked(researchAnswersMod.fetchResearchAnswer);
    fetchAnswerMock.mockResolvedValue({
      id: "ans-url-42",
      status: "answered",
      query: "What is the limitation period under Section 138 NI Act?",
      error_code: null,
      message: null,
      analysis_version: "v1",
      created_at: "2026-12-01T10:00:00Z",
      completed_at: "2026-12-01T10:01:00Z",
      context_matter: null,
      saved_matter: null,
      saved_at: null,
      answer: {
        short_answer: {
          text: "Notice must be sent within 30 days [1].",
          citations: [1],
          unsupported: false,
        },
        key_points: [],
        facts_insufficient: false,
        missing_facts: [],
        assumptions: [],
        sections: [],
        authorities: [
          {
            source: 1,
            disposition: "supporting",
            proposition: "30-day demand notice.",
            relevance: "Direct statutory text.",
            passage: null,
            passage_verified: false,
            paragraph: null,
            cited_inline: true,
          },
        ],
        matter_facts: [],
        question_focus: [],
        coverage_gaps: [],
        verification: {
          removed_citation_markers: 0,
          unverified_passages: 0,
          uncited_paragraphs: 0,
          removed_unverified_mentions: 0,
          unlinked_authorities: 0,
          notes: [],
        },
        law_checked_as_of: "2026-12-01",
        sources_retrieved_from: null,
        sources_retrieved_to: null,
        disclaimer: "Source-bounded research support.",
      },
      sources: [
        {
          number: 1,
          kind: "statute_section",
          id: "sec-138",
          title: "Section 138, NI Act",
          citation: "NI Act s.138",
          court: null,
          bench: null,
          decision_date: null,
          weight: "Statutory provision",
          source_action: null,
          in_app_href: "/app/statutes/ni-act-1881/sections/Section%20138",
          focus_engagement: null,
          treatment_signal: null,
          retrieved_at: null,
          repealed: false,
        },
      ],
      suggestions: [],
    });

    const searchParams = vi.spyOn(navigation, "useSearchParams").mockReturnValue(
      new URLSearchParams({
        mode: "answer",
        answer: "ans-url-42",
      }) as ReturnType<typeof navigation.useSearchParams>,
    );
    try {
      render(withClient(<ResearchPage />));
      expect(screen.getByTestId("research-tool-answer")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(await screen.findByTestId("research-answer")).toBeInTheDocument();
      expect(fetchAnswerMock).toHaveBeenCalledWith(
        "ans-url-42",
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(searchMock).not.toHaveBeenCalled();
      expect(indianKanoonReadinessMock).not.toHaveBeenCalled();
      expect(indianKanoonSearchMock).not.toHaveBeenCalled();
    } finally {
      searchParams.mockRestore();
      fetchAnswerMock.mockReset();
    }
  });

  it("renders live left-rail facets, refines search on facet click, and validates inverted years", async () => {
    searchMock.mockResolvedValue({
      query: "insolvency moratorium",
      mode: "keyword",
      provider: "caseops-authority-search-v2",
      generated_at: "2026-12-25T00:00:00Z",
      results: [
        {
          authority_document_id: "doc-nclat-1",
          title: "State Bank of India v. Orion Steel Ltd",
          court_name: "National Company Law Appellate Tribunal (NCLAT)",
          forum_level: "tribunal",
          document_type: "order",
          decision_date: "2026-06-15",
          case_reference: "CA (AT) 101/2026",
          neutral_citation: null,
          bench_name: "Court - 3",
          outcome_label: "Allowed",
          summary: "Section 7 IBC insolvency order.",
          source: "crawler-ibbi_nclat",
          source_reference: "https://ibbi.gov.in/uploads/order/nclat.pdf",
          source_action: null,
          snippet: "The appeal is allowed and the impugned order is set aside.",
          score: 95,
          matched_terms: ["insolvency"],
          relevance_reason: null,
          worst_treatment: null,
          adverse_count: 0,
        },
      ],
      contextual_plan: null,
      coverage_notice: null,
      total_after_filter: 1,
      offset: 0,
      outcome: "results_found",
      diagnostics: {},
      corpus_coverage: {
        document_count: 1,
        chunk_count: 1,
        embedded_chunk_count: 1,
        forum_counts: { tribunal: 1 },
        last_ingested_at: "2026-12-25T00:00:00Z",
        last_indexed_at: "2026-12-25T00:00:00Z",
        index_state: "current",
        scope_summary: "indexed authority corpus; en language scope",
      },
      facets: {
        by_forum: [{ value: "tribunal", label: "Tribunal & Regulator", count: 1 }],
        by_court: [
          {
            value: "National Company Law Appellate Tribunal (NCLAT)",
            label: "National Company Law Appellate Tribunal (NCLAT)",
            count: 1,
          },
        ],
        by_year: [{ value: "2026", label: "2026", count: 1 }],
        by_document_type: [{ value: "order", label: "Order", count: 1 }],
        by_outcome: [{ value: "Allowed", label: "Allowed", count: 1 }],
      },
    });

    render(withClient(<ResearchPage />));
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "insolvency moratorium" },
    });
    // Inverted year range shows validation error without calling API
    fireEvent.change(screen.getByTestId("research-filter-year-from"), {
      target: { value: "2026" },
    });
    fireEvent.change(screen.getByTestId("research-filter-year-to"), {
      target: { value: "2020" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));
    expect(screen.getByTestId("research-query-error")).toHaveTextContent(
      /Start year cannot be greater than end year/i,
    );
    expect(searchMock).not.toHaveBeenCalled();

    // Clear invalid years and run search
    fireEvent.change(screen.getByTestId("research-filter-year-from"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByTestId("research-filter-year-to"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));

    expect(await screen.findByTestId("research-facets-rail")).toBeInTheDocument();
    expect(screen.getByTestId("research-result-outcome")).toHaveTextContent("Allowed");

    // Clicking a live year facet refines search immediately
    fireEvent.click(screen.getByTestId("research-facet-year-2026"));
    await waitFor(() =>
      expect(searchMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          query: "insolvency moratorium",
          decisionYearFrom: 2026,
          decisionYearTo: 2026,
        }),
      ),
    );
  });

  it("lazily loads official judgment portal crawlers on expand and allows authorized sync", async () => {
    searchMock.mockResolvedValue({
      query: "insolvency",
      mode: "keyword",
      provider: "caseops-authority-search-v2",
      generated_at: "2026-12-25T00:00:00Z",
      results: [],
      contextual_plan: null,
      coverage_notice: null,
      total_after_filter: 0,
      offset: 0,
      outcome: "no_matching_documents",
      diagnostics: {},
      corpus_coverage: {
        document_count: 833341,
        chunk_count: 2500000,
        embedded_chunk_count: 2500000,
        forum_counts: {
          supreme_court: 87853,
          high_court: 743950,
          tribunal: 32,
        },
        last_ingested_at: "2026-12-25T00:00:00Z",
        last_indexed_at: "2026-12-25T00:00:00Z",
        index_state: "ready",
        scope_summary: "indexed authority corpus; en language scope",
      },
    });
    crawlerSourcesMock.mockResolvedValue({
      sources: [
        {
          source_key: "ibbi_nclat",
          display_name: "IBBI — NCLAT Insolvency Orders",
          court_name: "National Company Law Appellate Tribunal (NCLAT)",
          forum_level: "tribunal",
          document_type: "order",
          issuing_body: "NCLAT",
          source_domain: "ibbi.gov.in",
          zero_captcha: true,
          robots_compliant: true,
          ingested_count: 14,
          latest_decision_date: "2026-12-09",
          last_ingested_at: "2026-12-25T00:00:00Z",
        },
        {
          source_key: "sat_via_sebi",
          display_name: "Securities Appellate Tribunal (SAT) Orders",
          court_name: "Securities Appellate Tribunal (SAT)",
          forum_level: "tribunal",
          document_type: "order",
          issuing_body: "SAT",
          source_domain: "sebi.gov.in",
          zero_captcha: true,
          robots_compliant: true,
          ingested_count: 5,
          latest_decision_date: "2026-12-20",
          last_ingested_at: "2026-12-25T00:00:00Z",
        },
      ],
      total_crawler_documents: 19,
      policy_note:
        "All 25 official portals are zero-CAPTCHA and robots.txt compliant.",
    });
    crawlerSyncMock.mockResolvedValue({
      started_at: "2026-12-25T00:00:00Z",
      completed_at: "2026-12-25T00:00:05Z",
      sources_requested: ["ibbi_nclat"],
      total_discovered: 20,
      total_ingested: 3,
      total_skipped_existing: 16,
      total_deferred_ocr: 1,
      total_failed: 0,
      total_chunks_created: 12,
      results: [],
    });

    render(withClient(<ResearchPage />));
    expect(crawlerSourcesMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "insolvency" },
    });
    fireEvent.click(screen.getByTestId("research-query-submit"));
    expect(
      await screen.findByText(
        /833,341 judgments across SC \+ HCs \+ Tribunals & Regulators/i,
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("research-official-crawlers-toggle"));
    expect(
      await screen.findByText(/IBBI — NCLAT Insolvency Orders/i),
    ).toBeInTheDocument();
    expect(screen.getByTestId("research-crawler-schedule-note")).toHaveTextContent(
      /02:00 IST.*03:30 IST/i,
    );
    expect(crawlerSourcesMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("research-crawler-sync-button"));
    expect(
      await screen.findByTestId("research-crawler-sync-summary"),
    ).toHaveTextContent(/3 newly indexed.*1 scanned PDF\(s\) queued for nightly OCR/i);
    expect(crawlerSyncMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sources: null,
        maxPerSource: 3,
        maxPages: 1,
        embedDocuments: true,
        allowOcr: false,
      }),
    );

    fireEvent.click(screen.getByTestId("research-crawler-sync-sat_via_sebi"));
    await waitFor(() =>
      expect(crawlerSyncMock).toHaveBeenCalledWith(
        expect.objectContaining({
          sources: ["sat_via_sebi"],
          maxPerSource: 3,
        }),
      ),
    );
  });

  it("auto-recognises citations, party disputes, and statutory references from the single search box and allows switching back to keyword", async () => {
    render(withClient(<ResearchPage />));
    expect(screen.getByTestId("research-filters-panel")).toBeInTheDocument();

    // Citation auto-detection
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "AIR 1973 SC 1461" },
    });
    expect(screen.getByTestId("research-auto-mode-hint")).toHaveTextContent(
      /Recognised as Citation/i,
    );
    expect(screen.getByTestId("research-mode-exact-citation")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByTestId("research-query-submit"));
    await waitFor(() =>
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          query: "AIR 1973 SC 1461",
          mode: "exact_citation",
        }),
      ),
    );

    // Party dispute auto-detection
    searchMock.mockClear();
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "Bachan Singh v. State of Punjab" },
    });
    expect(screen.getByTestId("research-auto-mode-hint")).toHaveTextContent(
      /Recognised as Party names/i,
    );
    fireEvent.click(screen.getByTestId("research-query-submit"));
    await waitFor(() =>
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          query: "Bachan Singh v. State of Punjab",
          mode: "party",
        }),
      ),
    );

    // Act / section auto-detection + one-click override to keyword
    searchMock.mockClear();
    fireEvent.change(screen.getByTestId("research-query-input"), {
      target: { value: "Section 138 NI Act" },
    });
    expect(screen.getByTestId("research-auto-mode-hint")).toHaveTextContent(
      /Recognised as Act \/ section/i,
    );
    fireEvent.click(screen.getByTestId("research-auto-mode-use-keyword"));
    expect(screen.queryByTestId("research-auto-mode-hint")).toBeNull();
    expect(screen.getByTestId("research-mode-keyword")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByTestId("research-query-submit"));
    await waitFor(() =>
      expect(searchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          query: "Section 138 NI Act",
          mode: "keyword",
        }),
      ),
    );

    // Auto reset re-enables recognition
    fireEvent.click(screen.getByTestId("research-mode-auto"));
    expect(screen.getByTestId("research-auto-mode-hint")).toHaveTextContent(
      /Recognised as Act \/ section/i,
    );
  });
});
