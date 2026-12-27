import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  fetchCore: vi.fn(),
  fetchMatterWorkspace: vi.fn(),
  fetchReports: vi.fn(),
  fetchDocket: vi.fn(),
  fetchDockets: vi.fn(),
  finalize: vi.fn(),
  getReview: vi.fn(),
  listMatters: vi.fn(),
  listReviews: vi.fn(),
  publish: vi.fn(),
  searchParams: "report=report-1",
  update: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.searchParams),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchAuthorityResearchReports: mocks.fetchReports,
  fetchIpCoreRecords: mocks.fetchCore,
  fetchIpDocket: mocks.fetchDocket,
  fetchIpDockets: mocks.fetchDockets,
  fetchMatterWorkspace: mocks.fetchMatterWorkspace,
  listMatters: mocks.listMatters,
}));

vi.mock("@/lib/api/intelligent-reviews", () => ({
  createIntelligentReview: mocks.create,
  finalizeIntelligentReview: mocks.finalize,
  getIntelligentReview: mocks.getReview,
  listIntelligentReviews: mocks.listReviews,
  publishIntelligentReview: mocks.publish,
  updateIntelligentReviewAuthorities: mocks.update,
}));

vi.mock("@/lib/capabilities", () => ({
  can: () => true,
  useCapability: () => true,
  useResolvedCapabilities: () => [
    "recommendations:generate",
    "recommendations:decide",
    "drafts:review",
  ],
  useRole: () => "owner",
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import IntelligentReviewsPage from "@/app/app/research/reviews/page";

const report = {
  id: "report-1",
  company_id: "company-1",
  created_by_membership_id: "membership-1",
  name: "Opposition authorities",
  query: "prior use and deceptive similarity",
  mode: "keyword",
  criteria: {},
  results: [
    {
      authority_document_id: "authority-support",
      title: "Aster Brands v Nova",
      court_name: "Supreme Court of India",
      forum_level: "supreme_court",
      document_type: "judgment",
      decision_date: "2025-01-10",
      case_reference: "CA 100/2025",
      neutral_citation: "2025 INSC 100",
      source: "official",
      source_reference: "https://judgments.example/support",
      source_action: {
        state: "available",
        label: "Open source",
        open_url: "/api/source-actions/targets/authority_document/authority-support/open",
        source_reference: "https://judgments.example/support",
        reason: null,
        opens_new_tab: true,
      },
    },
    {
      authority_document_id: "authority-contrary",
      title: "Nova Products v Aster",
      court_name: "Delhi High Court",
      forum_level: "high_court",
      document_type: "judgment",
      decision_date: "2024-02-10",
      case_reference: "CS(COMM) 10/2024",
      neutral_citation: "2024:DHC:100",
      source: "official",
      source_reference: "https://judgments.example/contrary",
      source_action: {
        state: "available",
        label: "Open source",
        open_url: "/api/source-actions/targets/authority_document/authority-contrary/open",
        source_reference: "https://judgments.example/contrary",
        reason: null,
        opens_new_tab: true,
      },
    },
  ],
  analysis_version: "authority-search-v3",
  generated_at: "2026-08-28T08:00:00Z",
  created_at: "2026-08-28T08:00:00Z",
};

const supporting = {
  authority_document_id: "authority-support",
  disposition: "supporting",
  title: "Aster Brands v Nova",
  citation: "2025 INSC 100",
  court: "Supreme Court of India",
  decision_date: "2025-01-10",
  source_url: "https://judgments.example/support",
  source_action: {
    state: "available",
    label: "Open source",
    open_url: "/api/source-actions/targets/authority_document/authority-support/open",
    source_reference: "https://judgments.example/support",
    reason: null,
    opens_new_tab: true,
    target_type: "authority_document",
    target_id: "authority-support",
  },
  passage: "Proved prior use supported the passing-off claim.",
  relevance: "Supports the client's proved prior-use position.",
  treatment: "Applied",
  access_state: "available",
  content_hash: "support-hash",
  source_version: "official-v1",
  retrieved_at: "2026-08-27T08:00:00Z",
  selected: true,
} as const;

const contrary = {
  authority_document_id: "authority-contrary",
  disposition: "contrary",
  title: "Nova Products v Aster",
  citation: "2024:DHC:100",
  court: "Delhi High Court",
  decision_date: "2024-02-10",
  source_url: "https://judgments.example/contrary",
  source_action: {
    state: "available",
    label: "Open source",
    open_url: "/api/source-actions/targets/authority_document/authority-contrary/open",
    source_reference: "https://judgments.example/contrary",
    reason: null,
    opens_new_tab: true,
    target_type: "authority_document",
    target_id: "authority-contrary",
  },
  passage: "Visual comparison alone did not prove likely confusion.",
  relevance: "Tests the evidentiary gap in the proposed opposition.",
  treatment: "Distinguished",
  access_state: "available",
  content_hash: "contrary-hash",
  source_version: "official-v1",
  retrieved_at: "2026-08-27T08:00:00Z",
  selected: true,
} as const;

function reviewFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "review-1",
    company_id: "company-1",
    matter_id: "matter-1",
    ip_docket_id: null,
    ip_proceeding_id: null,
    source_research_report_id: "report-1",
    state: "ready",
    progress: 100,
    error_code: null,
    issue: "Does prior use support the trademark opposition?",
    relevant_facts: ["The client claims continuous use from 2018."],
    applicable_provisions: [
      { text: "Prior-use principles require proved use.", authority_document_ids: ["authority-support"] },
    ],
    supporting_authorities: [supporting],
    contrary_authorities: [contrary],
    factual_analogies: [
      { text: "Both records turn on market evidence.", authority_document_ids: ["authority-support", "authority-contrary"] },
    ],
    gaps: ["Registry status requires current verification."],
    lawyer_checks: ["Verify the current statutory text."],
    unresolved_contradictions: ["First-use date is recorded as both 2018 and 2019."],
    abstention_reason: null,
    stale_warning: null,
    source_freshness_at: "2026-08-27T08:00:00Z",
    non_exhaustive_disclaimer: "This is source-bounded decision support, not exhaustive legal research.",
    lawyer_notes: null,
    completeness: {
      selected_authority_count: 2,
      supporting_authority_count: 1,
      contrary_authority_count: 1,
      cited_assertion_count: 2,
      unsupported_assertion_count: 0,
      complete: true,
      reasons: [],
    },
    review_template_version: "caseops-intelligent-review-v1",
    prompt_policy_version: "caseops-legal-review-safety-v2",
    model_run_id: "run-1",
    output_hash: "output-hash",
    finalized_by_membership_id: null,
    finalized_at: null,
    published_draft_id: null,
    created_at: "2026-08-28T08:00:00Z",
    updated_at: "2026-08-28T08:01:00Z",
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><IntelligentReviewsPage /></QueryClientProvider>);
}

describe("IntelligentReviewsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, "", "/app/research/reviews");
    mocks.searchParams = "report=report-1";
    mocks.fetchReports.mockResolvedValue({ reports: [report] });
    mocks.fetchCore.mockResolvedValue({ assets: [], applications: [], proceedings: [], identifiers: [] });
    mocks.fetchMatterWorkspace.mockResolvedValue({ attachments: [] });
    mocks.fetchDockets.mockResolvedValue({ dockets: [], count: 0, has_more: false, next_cursor: null, total_count: 0 });
    mocks.listMatters.mockResolvedValue({
      matters: [{ id: "matter-1", matter_code: "IP-101", title: "Aster opposition", status: "active" }],
      next_cursor: null,
    });
    mocks.listReviews.mockResolvedValue({ reviews: [reviewFixture()] });
    mocks.getReview.mockResolvedValue(reviewFixture());
  });

  it("renders both sides, exact source URLs, frozen metadata, gaps, and contradictions", async () => {
    renderPage();
    expect(await screen.findByText("Supporting and contrary authorities")).toBeInTheDocument();
    expect(mocks.getReview).not.toHaveBeenCalled();
    const detail = within(screen.getByTestId("intelligent-review-detail"));
    expect(detail.getByText("Aster Brands v Nova")).toBeInTheDocument();
    expect(detail.getByText("Nova Products v Aster")).toBeInTheDocument();
    expect(detail.getByText("https://judgments.example/support")).toBeInTheDocument();
    expect(detail.getByText("https://judgments.example/contrary")).toBeInTheDocument();
    expect(screen.getByText("Registry status requires current verification.")).toBeInTheDocument();
    expect(screen.getByText(/both 2018 and 2019/)).toBeInTheDocument();
    expect(screen.getByText(/not exhaustive legal research/)).toBeInTheDocument();
    expect(screen.getByText(/caseops-intelligent-review-v1/)).toBeInTheDocument();
  });

  it("refreshes a listed review while generation is still running", async () => {
    mocks.listReviews.mockResolvedValue({ reviews: [reviewFixture({ state: "running", progress: 50 })] });
    mocks.getReview.mockResolvedValue(reviewFixture());
    renderPage();
    expect(await screen.findByText("Supporting and contrary authorities")).toBeInTheDocument();
    expect(mocks.getReview).toHaveBeenCalledWith("review-1");
  });

  it("shows a terminal history update when selected detail still caches running", async () => {
    const user = userEvent.setup();
    const running = reviewFixture({
      state: "running", progress: 35, updated_at: "2026-08-28T08:01:00Z",
    });
    const abstained = reviewFixture({
      state: "abstained", progress: 100,
      abstention_reason: "No selected authority has both an accessible source and usable text.",
      updated_at: "2026-08-28T08:02:00Z",
    });
    mocks.listReviews
      .mockResolvedValueOnce({ reviews: [running] })
      .mockResolvedValue({ reviews: [abstained] });
    mocks.getReview.mockResolvedValue(running);
    renderPage();
    const detail = within(await screen.findByTestId("intelligent-review-detail"));
    expect(detail.getByText(/Verifying frozen sources/)).toBeInTheDocument();
    await waitFor(() => expect(mocks.getReview).toHaveBeenCalledWith("review-1"));
    await user.click(screen.getByRole("button", { name: "Refresh reviews" }));
    expect(await detail.findByText(/No selected authority has both an accessible source and usable text/))
      .toBeInTheDocument();
    expect(detail.queryByText(/Verifying frozen sources/)).not.toBeInTheDocument();
    expect(detail.getByText(/^abstained$/i)).toBeInTheDocument();
  });

  it("queues a review using server-owned Matter, report, and authority identifiers", async () => {
    const user = userEvent.setup();
    mocks.listReviews.mockResolvedValue({ reviews: [] });
    mocks.create.mockResolvedValue(reviewFixture({ state: "queued", progress: 0 }));
    renderPage();
    await screen.findByText("Opposition authorities");
    const target = screen.getByRole("combobox", { name: "Matter target" });
    await waitFor(() => expect(target).toBeEnabled());
    await user.selectOptions(target, "matter-1");
    await user.click(screen.getByRole("button", { name: "Generate review" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0]).toEqual(expect.objectContaining({
        sourceResearchReportId: "report-1",
        matterId: "matter-1",
        ipDocketId: null,
        includedAuthorityIds: ["authority-support", "authority-contrary"],
      }));
  });

  it("BUG-007 sibling: finds a Matter target by server search and lists refused Matters with the reason", async () => {
    const user = userEvent.setup();
    mocks.listReviews.mockResolvedValue({ reviews: [] });
    mocks.listMatters.mockImplementation(async (params: { q?: string }) =>
      params.q
        ? {
            matters: [{ id: "matter-old", matter_code: "IP-OLD-7", title: "Older opposition", status: "on_hold" }],
            next_cursor: null,
          }
        : {
            matters: [
              { id: "matter-1", matter_code: "IP-101", title: "Aster opposition", status: "active" },
              { id: "matter-2", matter_code: "IP-102", title: "Closed opposition", status: "closed" },
            ],
            next_cursor: null,
          });
    renderPage();
    const target = await screen.findByRole("combobox", { name: "Matter target" });
    expect(target.tagName).toBe("SELECT");
    await waitFor(() => expect(target).toBeEnabled());
    const closed = within(target).getByRole("option", { name: /IP-102/ }) as HTMLOptionElement;
    expect(closed.disabled).toBe(true);
    expect(closed.textContent).toMatch(/Disposed Matters cannot be reviewed/);

    await user.type(screen.getByLabelText("Search Matters"), "IP-OLD{Enter}");
    await waitFor(() => expect(mocks.listMatters).toHaveBeenCalledWith(expect.objectContaining({ q: "IP-OLD" })));
    await waitFor(() => expect(within(target).getByRole("option", { name: /IP-OLD-7/ })).toBeEnabled());
    expect(mocks.create).not.toHaveBeenCalled();
    await user.selectOptions(target, "matter-old");
    await user.click(screen.getByRole("button", { name: "Generate review" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0]).toEqual(expect.objectContaining({ matterId: "matter-old" }));
  });

  it("freezes a server-owned opposition proceeding for IP Draft handoff", async () => {
    const user = userEvent.setup();
    mocks.listReviews.mockResolvedValue({ reviews: [] });
    mocks.fetchDockets.mockResolvedValue({
      dockets: [{
        id: "docket-1",
        primary_identifier: "TM-1001",
        title: "Aster mark",
        record_type: "trademark",
        status: "active",
        is_active: true,
      }],
      count: 1, has_more: false, next_cursor: null, total_count: 1,
    });
    mocks.fetchCore.mockResolvedValue({
      assets: [], applications: [], identifiers: [],
      proceedings: [{
        id: "proceeding-1",
        docket_id: "docket-1",
        proceeding_kind: "opposition",
        side: "opponent",
        stage: "notice_filed",
        office: "Trade Marks Registry Delhi",
      }],
    });
    mocks.create.mockResolvedValue(reviewFixture({ state: "queued", progress: 0 }));
    renderPage();
    await user.click(await screen.findByRole("tab", { name: "IP docket" }));
    const ipTarget = screen.getByRole("combobox", { name: "IP docket target" });
    await waitFor(() => expect(ipTarget).toBeEnabled());
    await user.selectOptions(ipTarget, "docket-1");
    await user.click(await screen.findByRole("combobox", { name: "Opposition proceeding for Draft handoff" }));
    await user.click(await screen.findByRole("option", { name: /opponent.*notice_filed/i }));
    await user.click(screen.getByRole("button", { name: "Generate review" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0]).toEqual(expect.objectContaining({
        matterId: null,
        ipDocketId: "docket-1",
        ipProceedingId: "proceeding-1",
      }));
  });

  it("requires completeness before finalization and preserves lawyer selection", async () => {
    const user = userEvent.setup();
    const incomplete = reviewFixture({
      supporting_authorities: [supporting],
      contrary_authorities: [{ ...contrary, selected: false }],
      completeness: {
        selected_authority_count: 1,
        supporting_authority_count: 1,
        contrary_authority_count: 0,
        cited_assertion_count: 1,
        unsupported_assertion_count: 1,
        complete: false,
        reasons: ["1 analysis assertion(s) no longer have a selected citation."],
      },
      updated_at: "2026-08-28T08:02:00Z",
    });
    mocks.update.mockResolvedValue(incomplete);
    renderPage();
    await screen.findByText("Supporting and contrary authorities");
    const contraryCheckbox = within(screen.getByTestId("intelligent-review-detail")).getByRole(
      "checkbox",
      { name: /Nova Products v Aster/ },
    );
    await user.click(contraryCheckbox);
    await user.click(screen.getByRole("button", { name: "Save selection" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      includedAuthorityIds: ["authority-support"],
    })));
    expect(await screen.findByText(/no longer have a selected citation/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finalize review" })).toBeDisabled();
  });

  it("finalizes and publishes only through the lawyer and Draft gates", async () => {
    const user = userEvent.setup();
    const finalized = reviewFixture({ state: "finalized", finalized_at: "2026-08-28T09:00:00Z", updated_at: "2026-08-28T09:00:00Z" });
    const published = reviewFixture({ state: "published", published_draft_id: "draft-1", updated_at: "2026-08-28T09:01:00Z" });
    mocks.finalize.mockResolvedValue(finalized);
    mocks.publish.mockResolvedValue({ review: published, draft_id: "draft-1", draft_version_id: "version-1" });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Finalize review" }));
    await user.click(await screen.findByRole("button", { name: "Publish to drafts" }));
    expect(await screen.findByRole("link", { name: /Open Draft/ })).toHaveAttribute(
      "href",
      "/app/matters/matter-1/drafts/draft-1",
    );
  });

  it("deep-links an IP review Draft into its exact proceeding workspace", async () => {
    const published = reviewFixture({
      state: "published",
      matter_id: null,
      ip_docket_id: "docket-1",
      ip_proceeding_id: "proceeding-1",
      published_draft_id: "draft-1",
    });
    mocks.listReviews.mockResolvedValue({ reviews: [published] });
    mocks.getReview.mockResolvedValue(published);
    renderPage();
    expect(await screen.findByRole("link", { name: /Open Draft/ })).toHaveAttribute(
      "href",
      "/app/ip?docket=docket-1&view=proceedings&proceeding=proceeding-1&draft=draft-1",
    );
  });

  it("loads a permission-visible review deep link even when it is outside bounded history", async () => {
    const linked = reviewFixture({ id: "review-linked", issue: "Linked opposition review" });
    mocks.searchParams = "report=report-1&review=review-linked";
    mocks.listReviews.mockResolvedValue({ reviews: [reviewFixture({ id: "review-newer" })] });
    mocks.getReview.mockImplementation(async (reviewId: string) => {
      expect(reviewId).toBe("review-linked");
      return linked;
    });

    renderPage();

    expect(await screen.findByRole("heading", { name: "Linked opposition review" })).toBeInTheDocument();
    expect(mocks.getReview).toHaveBeenCalledWith("review-linked");
  });

  it("reads a deep-linked review outside bounded history only after that history settles", async () => {
    const linked = reviewFixture({ id: "review-linked", issue: "Linked outside history" });
    let releaseHistory!: (value: { reviews: typeof linked[] }) => void;
    mocks.searchParams = "report=report-1&review=review-linked";
    mocks.listReviews.mockReturnValue(new Promise((resolve) => { releaseHistory = resolve; }));
    mocks.getReview.mockResolvedValue(linked);

    renderPage();

    await screen.findByText("Opposition authorities");
    expect(mocks.getReview).not.toHaveBeenCalled();
    releaseHistory({ reviews: [reviewFixture({ id: "review-newer" })] });
    await screen.findByText("Linked outside history");
    expect(screen.getByRole("heading", { name: "Linked outside history" })).toBeVisible();
    expect(mocks.getReview).toHaveBeenCalledTimes(1);
    expect(mocks.getReview).toHaveBeenCalledWith("review-linked");
  });

  it("opens with only the history and frozen reports, then loads targets on demand", async () => {
    // The API serves one request per instance with four kept warm. The page
    // used to open with five concurrent reads and one waited for a cold start.
    const user = userEvent.setup();
    let inFlight = 0;
    let maxInFlight = 0;
    const settle = <T,>(value: T) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<T>((resolve) => {
        setTimeout(() => {
          inFlight -= 1;
          resolve(value);
        }, 20);
      });
    };
    mocks.searchParams = "report=report-1&review=review-1";
    mocks.listReviews.mockImplementation(() => settle({ reviews: [reviewFixture()] }));
    mocks.fetchReports.mockImplementation(() => settle({ reports: [report] }));
    mocks.listMatters.mockImplementation(() =>
      settle({
        matters: [{ id: "matter-1", matter_code: "IP-101", title: "Aster opposition", status: "active" }],
        next_cursor: null,
      }),
    );
    mocks.fetchDockets.mockImplementation(() =>
      settle({ dockets: [], count: 0, has_more: false, next_cursor: null, total_count: 0 }),
    );
    mocks.getReview.mockImplementation(() => settle(reviewFixture()));

    renderPage();

    expect(await screen.findByText("Supporting and contrary authorities")).toBeInTheDocument();
    expect(mocks.listReviews).toHaveBeenCalledTimes(1);
    expect(mocks.fetchReports).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mocks.listMatters).toHaveBeenCalledTimes(1));
    expect(mocks.getReview).not.toHaveBeenCalled();
    expect(mocks.fetchDockets).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "IP docket" }));
    await waitFor(() => expect(mocks.fetchDockets).toHaveBeenCalledTimes(1));
    expect(mocks.getReview).not.toHaveBeenCalled();
    expect(maxInFlight).toBeLessThanOrEqual(2);
  });

  it("keeps two reads in flight while cached reports refresh after in-app navigation", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const settle = <T,>(value: T) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<T>((resolve) => {
        setTimeout(() => {
          inFlight -= 1;
          resolve(value);
        }, 20);
      });
    };
    mocks.listReviews.mockImplementation(() => settle({ reviews: [reviewFixture()] }));
    mocks.fetchReports.mockImplementation(() => settle({ reports: [report] }));
    mocks.listMatters.mockImplementation(() =>
      settle({
        matters: [{ id: "matter-1", matter_code: "IP-101", title: "Aster opposition", status: "active" }],
        next_cursor: null,
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Saved research left the frozen reports cached; this page refreshes them.
    client.setQueryData(["authorities", "research-reports"], { reports: [report] });

    render(<QueryClientProvider client={client}><IntelligentReviewsPage /></QueryClientProvider>);

    expect(await screen.findByText("Supporting and contrary authorities")).toBeInTheDocument();
    await waitFor(() => expect(mocks.listMatters).toHaveBeenCalledTimes(1));
    expect(mocks.fetchReports).toHaveBeenCalledTimes(1);
    expect(maxInFlight).toBeLessThanOrEqual(2);
  });

  it("shows typed abstention without presenting invented analysis", async () => {
    const abstained = reviewFixture({
      state: "abstained",
      error_code: "insufficient_accessible_sources",
      abstention_reason: "No selected authority has both an accessible source and usable text.",
      supporting_authorities: [],
      contrary_authorities: [],
    });
    mocks.listReviews.mockResolvedValue({ reviews: [abstained] });
    mocks.getReview.mockResolvedValue(abstained);
    renderPage();
    expect(await screen.findByText(/No selected authority has both an accessible source/)).toBeInTheDocument();
    expect(screen.queryByText(/insufficient_accessible_sources/)).not.toBeInTheDocument();
    expect(screen.queryByText("Supporting and contrary authorities")).not.toBeInTheDocument();
  });

  it("AISH-08 (BUG-008): shows user-safe failure detail without raw error codes and lets the user retry a failed review", async () => {
    const user = userEvent.setup();
    const failed = reviewFixture({
      id: "review-failed",
      state: "failed",
      progress: 100,
      error_code: "provider_unavailable",
      failure_detail: "The AI provider could not complete the review right now. Please retry in a moment.",
      abstention_reason: null,
      supporting_authorities: [],
      contrary_authorities: [],
    });
    const retried = reviewFixture({
      id: "review-retried",
      state: "queued",
      progress: 0,
      progress_pct: 5,
      progress_message: "Queued — preparing frozen authorities",
      supporting_authorities: [],
      contrary_authorities: [],
    });
    mocks.listReviews.mockResolvedValue({ reviews: [failed] });
    mocks.getReview.mockResolvedValue(failed);
    mocks.create.mockResolvedValue(retried);

    renderPage();

    const detail = within(await screen.findByTestId("intelligent-review-detail"));
    expect(detail.getByTestId("intelligent-review-failure-detail")).toHaveTextContent(
      "The AI provider could not complete the review right now. Please retry in a moment.",
    );
    expect(detail.queryByText(/provider_unavailable/)).not.toBeInTheDocument();

    const retryBtn = detail.getByTestId("intelligent-review-retry");
    await user.click(retryBtn);

    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          issue: failed.issue,
          sourceResearchReportId: "report-1",
          matterId: "matter-1",
          includedAuthorityIds: ["authority-support", "authority-contrary"],
        }),
      ),
    );
  });

  it("AISH-10 (BUG-010): displays granular progress_pct and progress_message while a review is running", async () => {
    const running = reviewFixture({
      state: "running",
      progress: 40,
      progress_pct: 62,
      progress_message: "Comparing supporting and contrary authorities against matter facts",
      supporting_authorities: [],
      contrary_authorities: [],
    });
    mocks.listReviews.mockResolvedValue({ reviews: [running] });
    mocks.getReview.mockResolvedValue(running);

    renderPage();

    const detail = within(await screen.findByTestId("intelligent-review-detail"));
    expect(detail.getByTestId("intelligent-review-progress-message")).toHaveTextContent(
      "Comparing supporting and contrary authorities against matter facts",
    );
    expect(detail.getByTestId("intelligent-review-progress-pct")).toHaveTextContent("62%");
    expect(detail.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "62");
  });

  it("ignores terminal progress_message strings when a review is running", async () => {
    const runningWithStaleTerminalMessage = reviewFixture({
      state: "running",
      progress: 35,
      progress_message: "Abstained",
      supporting_authorities: [],
      contrary_authorities: [],
    });
    mocks.listReviews.mockResolvedValue({ reviews: [runningWithStaleTerminalMessage] });
    mocks.getReview.mockResolvedValue(runningWithStaleTerminalMessage);

    renderPage();

    const detail = within(await screen.findByTestId("intelligent-review-detail"));
    expect(detail.getByTestId("intelligent-review-progress-message")).toHaveTextContent(
      /Verifying frozen sources and generating the review/,
    );
  });

  it("loads Matter documents only after a Matter target is chosen and inserts selected document reference", async () => {
    const user = userEvent.setup();
    mocks.listReviews.mockResolvedValue({ reviews: [] });
    mocks.fetchMatterWorkspace.mockResolvedValue({
      attachments: [
        {
          id: "att-tm-12",
          original_filename: "Prior_Use_Invoices_2018.pdf",
          created_at: "2026-08-20T08:00:00Z",
        },
      ],
    });
    mocks.create.mockResolvedValue(reviewFixture({ state: "queued", progress: 0 }));

    renderPage();
    await screen.findByText("Opposition authorities");

    // Gated: never called on initial mount before targetId is chosen
    expect(mocks.fetchMatterWorkspace).not.toHaveBeenCalled();

    const target = screen.getByRole("combobox", { name: "Matter target" });
    await waitFor(() => expect(target).toBeEnabled());
    await user.selectOptions(target, "matter-1");

    await waitFor(() => {
      expect(mocks.fetchMatterWorkspace).toHaveBeenCalledWith("matter-1");
    });

    const docPicker = await screen.findByTestId("review-pick-matter-doc");
    await waitFor(() => expect(docPicker).toBeEnabled());
    await user.selectOptions(docPicker, "att-tm-12");

    const refsTextarea = screen.getByLabelText("Document references");
    expect(refsTextarea).toHaveValue("Prior_Use_Invoices_2018.pdf (attachment:att-tm-12)");

    await user.click(screen.getByRole("button", { name: "Generate review" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        matterId: "matter-1",
        documentRefs: ["Prior_Use_Invoices_2018.pdf (attachment:att-tm-12)"],
      }),
    );
  });

  it("hydrates and filters review history by ?status=&q=&matter= with 250ms debounce", async () => {
    const user = userEvent.setup();
    mocks.searchParams = "report=report-1&status=finalized";
    mocks.listReviews.mockResolvedValue({
      reviews: [
        reviewFixture({
          id: "rev-ready",
          state: "ready",
          matter_id: "matter-1",
          issue: "Passing off interim injunction",
        }),
        reviewFixture({
          id: "rev-finalized",
          state: "finalized",
          matter_id: "matter-2",
          issue: "Patent revocation counterclaim",
        }),
      ],
    });

    renderPage();
    expect(
      (await screen.findAllByText("Patent revocation counterclaim")).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("Passing off interim injunction")).not.toBeInTheDocument();

    await user.selectOptions(screen.getByTestId("review-history-status"), "");
    expect(screen.getAllByText("Passing off interim injunction").length).toBeGreaterThanOrEqual(1);

    await user.type(screen.getByTestId("review-history-matter"), "matter-1");
    await waitFor(() => {
      expect(screen.queryByText("Patent revocation counterclaim")).not.toBeInTheDocument();
    });
    expect(screen.getAllByText("Passing off interim injunction").length).toBeGreaterThanOrEqual(1);
  });

  it("keeps a newly created second review selected instead of snapping back to an older finalized review while listReviews refetches", async () => {
    const user = userEvent.setup();
    const firstFinalized = reviewFixture({
      id: "rev-old-finalized",
      state: "finalized",
      lawyer_notes: "Old finalized notes",
    });
    const secondReady = reviewFixture({
      id: "rev-new-ready",
      state: "ready",
      lawyer_notes: "",
    });
    const deferred: { resolve: ((val: { reviews: unknown[] }) => void) | null } = {
      resolve: null,
    };
    mocks.listReviews
      .mockResolvedValueOnce({ reviews: [firstFinalized] })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            deferred.resolve = resolve;
          }),
      );
    mocks.getReview.mockImplementation(async (id: string) =>
      id === "rev-new-ready" ? secondReady : firstFinalized,
    );
    mocks.create.mockResolvedValue(secondReady);

    renderPage();
    const detail = await screen.findByTestId("intelligent-review-detail");
    expect(within(detail).getByLabelText("Review notes")).toBeDisabled();

    const target = screen.getByRole("combobox", { name: "Matter target" });
    await waitFor(() => expect(target).toBeEnabled());
    await user.selectOptions(target, "matter-1");
    await user.click(screen.getByRole("button", { name: "Generate review" }));

    await waitFor(() => {
      expect(mocks.getReview).toHaveBeenCalledWith("rev-new-ready");
      const liveDetail = screen.getByTestId("intelligent-review-detail");
      expect(within(liveDetail).getByLabelText("Review notes")).toBeEnabled();
    });

    deferred.resolve?.({ reviews: [secondReady, firstFinalized] });
    await waitFor(() => {
      const liveDetail = screen.getByTestId("intelligent-review-detail");
      expect(within(liveDetail).getByLabelText("Review notes")).toBeEnabled();
    });
  });
});
