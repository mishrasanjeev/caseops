import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AsyncAiJobRecord } from "@/lib/api/ai-jobs";

const {
  listRecommendationsMock,
  recordRecommendationDecisionMock,
  enqueueRecommendationJobMock,
  listAsyncAiJobsMock,
  getAsyncAiJobMock,
  cancelAsyncAiJobMock,
} = vi.hoisted(() => ({
  listRecommendationsMock: vi.fn(),
  recordRecommendationDecisionMock: vi.fn(),
  enqueueRecommendationJobMock: vi.fn(),
  listAsyncAiJobsMock: vi.fn(),
  getAsyncAiJobMock: vi.fn(),
  cancelAsyncAiJobMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  listRecommendations: listRecommendationsMock,
  recordRecommendationDecision: recordRecommendationDecisionMock,
}));

vi.mock("@/lib/api/ai-jobs", async (load) => ({
  ...(await load<typeof import("@/lib/api/ai-jobs")>()),
  enqueueRecommendationJob: enqueueRecommendationJobMock,
  listAsyncAiJobs: listAsyncAiJobsMock,
  getAsyncAiJob: getAsyncAiJobMock,
  cancelAsyncAiJob: cancelAsyncAiJobMock,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "m-1" }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import RecommendationsPage from "@/app/app/matters/[id]/recommendations/page";
import { NetworkError } from "@/lib/api/config";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function makeJob(overrides: Partial<AsyncAiJobRecord> = {}): AsyncAiJobRecord {
  const now = new Date().toISOString();
  return {
    id: "job-rec-1",
    company_id: "comp-1",
    matter_id: "m-1",
    created_by_membership_id: "mem-1",
    kind: "recommendation_generate",
    resource_id: "m-1:authority",
    status: "completed",
    progress_stage: "completed",
    progress_pct: 100,
    stage_label: "Completed",
    result_resource_type: "recommendation",
    result_resource_id: "rec-1",
    result: { id: "rec-1", type: "authority" },
    error_http_status: null,
    error_code: null,
    error_problem_type: null,
    error_detail: null,
    attempt_count: 1,
    deduplicated: false,
    created_at: now,
    started_at: now,
    updated_at: now,
    completed_at: now,
    ...overrides,
  };
}

describe("RecommendationsPage", () => {
  beforeEach(() => {
    listRecommendationsMock.mockReset();
    recordRecommendationDecisionMock.mockReset();
    enqueueRecommendationJobMock.mockReset();
    listAsyncAiJobsMock.mockReset();
    getAsyncAiJobMock.mockReset();
    cancelAsyncAiJobMock.mockReset();
    listAsyncAiJobsMock.mockResolvedValue({ jobs: [] });
  });

  it("renders Generate buttons + does NOT show last-error Card initially", async () => {
    listRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      recommendations: [],
    });
    render(withClient(<RecommendationsPage />));
    await waitFor(() =>
      expect(
        screen.getByTestId("generate-authority-recommendation"),
      ).toBeInTheDocument(),
    );
    expect(screen.getByTestId("recommendation-objective-select")).toBeInTheDocument();
    expect(screen.getByTestId("recommendation-lawyer-thinking")).toBeInTheDocument();
    expect(
      screen.queryByTestId("recommendation-last-error"),
    ).not.toBeInTheDocument();
  });

  it("sends lawyer thinking when filled via durable async enqueue", async () => {
    listRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      recommendations: [],
    });
    enqueueRecommendationJobMock.mockResolvedValue(
      makeJob({
        id: "job-custom",
        resource_id: "m-1:authority",
        status: "completed",
      }),
    );

    render(withClient(<RecommendationsPage />));
    const thinking = await screen.findByTestId("recommendation-lawyer-thinking");
    fireEvent.change(thinking, {
      target: { value: "I am considering skipping the next reply filing." },
    });
    fireEvent.click(screen.getByTestId("generate-authority-recommendation"));

    await waitFor(() =>
      expect(enqueueRecommendationJobMock).toHaveBeenCalledWith({
        matterId: "m-1",
        type: "authority",
        recommendationContext: null,
        customGoal: null,
        lawyerThinking: "I am considering skipping the next reply filing.",
      }),
    );
  });

  it("omits lawyer thinking when blank", async () => {
    listRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      recommendations: [],
    });
    enqueueRecommendationJobMock.mockResolvedValue(makeJob({ status: "completed" }));

    render(withClient(<RecommendationsPage />));
    fireEvent.click(await screen.findByTestId("generate-authority-recommendation"));

    await waitFor(() =>
      expect(enqueueRecommendationJobMock).toHaveBeenCalledWith({
        matterId: "m-1",
        type: "authority",
        recommendationContext: null,
        customGoal: null,
        lawyerThinking: null,
      }),
    );
  });

  it("auto-resumes an active in-flight Forum job on mount and allows cancellation", async () => {
    listRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      recommendations: [],
    });
    const runningForumJob = makeJob({
      id: "job-forum-live",
      resource_id: "m-1:forum",
      status: "running",
      progress_stage: "gathering_sources",
      progress_pct: 42,
      stage_label: "Retrieving verified authorities and matter context…",
      result: null,
      completed_at: null,
    });
    listAsyncAiJobsMock.mockResolvedValue({ jobs: [runningForumJob] });
    cancelAsyncAiJobMock.mockResolvedValue({
      ...runningForumJob,
      status: "cancelled",
      stage_label: "Cancelled by user",
    });

    render(withClient(<RecommendationsPage />));

    const progressBanner = await screen.findByTestId("recommendation-progress");
    expect(progressBanner).toHaveTextContent(
      /Retrieving verified authorities and matter context/i,
    );
    expect(progressBanner).toHaveTextContent("42%");
    expect(screen.getByTestId("generate-forum-recommendation")).toBeDisabled();

    fireEvent.click(screen.getByTestId("async-job-cancel"));
    await waitFor(() =>
      expect(cancelAsyncAiJobMock).toHaveBeenCalledWith("job-forum-live"),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("recommendation-progress")).not.toBeInTheDocument(),
    );
  });

  it("labels timeout errors accurately and NEVER mislabels them as needs more grounding", async () => {
    listRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      recommendations: [],
    });
    enqueueRecommendationJobMock.mockRejectedValue(
      new NetworkError(
        "The workspace API did not respond within 90 seconds. Try again.",
        new DOMException("Request deadline exceeded.", "TimeoutError"),
      ),
    );

    render(withClient(<RecommendationsPage />));
    fireEvent.click(await screen.findByTestId("generate-forum-recommendation"));

    const errorCard = await screen.findByTestId("recommendation-last-error");
    expect(errorCard).toHaveTextContent(/Forum generation took longer than expected/i);
    expect(errorCard).not.toHaveTextContent(/needs more grounding/i);
    expect(screen.getByTestId("async-job-refresh-results")).toBeInTheDocument();
  });

  it("labels AI recommendations distinctly and excludes lawyer strategy entries", async () => {
    listRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      recommendations: [
        {
          id: "rec-1",
          matter_id: "m-1",
          type: "authority",
          title: "Authority support",
          rationale: "Use cited authority.",
          primary_option_index: 0,
          assumptions: [],
          missing_facts: [],
          confidence: "medium",
          review_required: true,
          status: "proposed",
          next_action: null,
          created_at: "2026-05-07T00:00:00Z",
          options: [
            {
              id: "opt-1",
              rank: 0,
              label: "File reply",
              rationale: "Grounded option.",
              confidence: "medium",
              supporting_citations: ["A v B"],
              risk_notes: null,
            },
          ],
          decisions: [],
          retrieved_authorities: ["A v B"],
          strategy_payload: null,
          analysis: {
            recommendation: "Use cited authority for lawyer review.",
            risk_analysis: ["Record gaps may affect reliance."],
            legal_impact: ["Supports the procedural posture."],
            suggested_actions: ["Verify facts against the record."],
            confidence_score: "medium",
            confidence_explanation: "One verified citation supports the recommendation.",
          },
        },
        {
          id: "rec-2",
          matter_id: "m-1",
          type: "litigation_strategy",
          title: "Legacy AI strategy row",
          rationale: "Should live on the Strategy tab.",
          primary_option_index: 0,
          assumptions: [],
          missing_facts: [],
          confidence: "low",
          review_required: true,
          status: "proposed",
          next_action: null,
          created_at: "2026-05-07T00:00:00Z",
          options: [],
          decisions: [],
          retrieved_authorities: [],
          strategy_payload: null,
          analysis: null,
        },
      ],
    });

    render(withClient(<RecommendationsPage />));

    expect(await screen.findByText("Authority support")).toBeInTheDocument();
    expect(screen.getByText("AI recommendations")).toBeInTheDocument();
    expect(screen.getByText(/not lawyer-owned strategy/i)).toBeInTheDocument();
    expect(screen.queryByText("Legacy AI strategy row")).not.toBeInTheDocument();
    expect(screen.getByText("Risk analysis")).toBeInTheDocument();
    expect(screen.getByText("Legal impact")).toBeInTheDocument();
    expect(screen.getByText("Suggested actions")).toBeInTheDocument();
    expect(screen.getByText("Confidence score")).toBeInTheDocument();
    expect(screen.getByTestId("ai-recommendations-disclaimer")).toHaveTextContent(
      /does not create or approve a lawyer-owned strategy entry/i,
    );
  });

  it("BUG-016: shows persistent grounding error Card with Try-again button after a 422 job failure", async () => {
    listRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      recommendations: [],
    });
    enqueueRecommendationJobMock.mockResolvedValue(
      makeJob({
        id: "job-422",
        resource_id: "m-1:authority",
        status: "failed",
        error_http_status: 422,
        error_code: "needs_grounding",
        error_detail: "Add more detail to the matter description.",
        result: null,
      }),
    );
    render(withClient(<RecommendationsPage />));
    const trigger = await screen.findByTestId(
      "generate-authority-recommendation",
    );
    fireEvent.click(trigger);
    await waitFor(() =>
      expect(
        screen.getByTestId("recommendation-last-error"),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/Authority generation needs more grounding/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Add more detail to the matter description/),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("recommendation-retry-from-banner"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("recommendation-dismiss-banner"),
    ).toBeInTheDocument();
  });

  it("BUG-005: quota exhaustion keeps actionable provider guidance instead of calling it grounding", async () => {
    listRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      recommendations: [],
    });
    enqueueRecommendationJobMock.mockResolvedValue(
      makeJob({
        id: "job-quota",
        resource_id: "m-1:remedy",
        status: "failed",
        error_http_status: 503,
        error_code: "quota_exhausted",
        error_problem_type: "llm_quota_exhausted",
        error_detail:
          "Could not generate the recommendation: the configured AI provider quota is exhausted. Restore or top up provider credits, then retry. No output was saved.",
        result: null,
      }),
    );

    render(withClient(<RecommendationsPage />));
    fireEvent.click(await screen.findByTestId("generate-remedy-recommendation"));

    await waitFor(() =>
      expect(
        screen.getByTestId("recommendation-last-error"),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/Remedy generation is temporarily unavailable/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/needs more grounding/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/provider quota is exhausted/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No output was saved/i),
    ).toBeInTheDocument();
  });

  it("BUG-016: dismissing the error Card removes it without re-generating", async () => {
    listRecommendationsMock.mockResolvedValue({
      matter_id: "m-1",
      recommendations: [],
    });
    enqueueRecommendationJobMock.mockRejectedValue(new Error("rejected"));
    render(withClient(<RecommendationsPage />));
    const trigger = await screen.findByTestId(
      "generate-authority-recommendation",
    );
    fireEvent.click(trigger);
    await waitFor(() =>
      expect(
        screen.getByTestId("recommendation-last-error"),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId("recommendation-dismiss-banner"));
    await waitFor(() =>
      expect(
        screen.queryByTestId("recommendation-last-error"),
      ).not.toBeInTheDocument(),
    );
    expect(enqueueRecommendationJobMock).toHaveBeenCalledTimes(1);
  });

  it("renders LegalHandoffBar when recommendations are loaded with Ask Workspace scoped to matterId", async () => {
    listRecommendationsMock.mockResolvedValueOnce({
      matter_id: "m-1",
      recommendations: [],
    });

    const emptyView = render(withClient(<RecommendationsPage />));
    await screen.findByText("No AI recommendations yet");
    expect(screen.queryByTestId("legal-handoff-bar")).not.toBeInTheDocument();
    emptyView.unmount();

    listRecommendationsMock.mockResolvedValueOnce({
      matter_id: "m-1",
      recommendations: [
        {
          id: "rec-handoff-1",
          matter_id: "m-1",
          type: "next_best_action",
          title: "File interim reply before hearing",
          rationale: "Preserves objections under CPC Order VIII.",
          primary_option_index: 0,
          assumptions: [],
          missing_facts: [],
          confidence: "high",
          review_required: true,
          status: "proposed",
          next_action: "Draft interim reply",
          created_at: "2026-06-01T00:00:00Z",
          options: [
            {
              id: "opt-1",
              rank: 0,
              label: "Serve preliminary objections",
              rationale: "Supported by verified precedent.",
              confidence: "high",
              supporting_citations: ["2024 SCC OnLine SC 101"],
              risk_notes: null,
            },
          ],
          decisions: [],
          retrieved_authorities: ["2024 SCC OnLine SC 101"],
          strategy_payload: null,
          analysis: null,
        },
      ],
    });

    render(withClient(<RecommendationsPage />));
    expect(
      await screen.findByText("File interim reply before hearing"),
    ).toBeInTheDocument();

    expect(screen.getByTestId("legal-handoff-bar")).toBeInTheDocument();
    expect(
      screen.getByTestId("legal-handoff-bar-save-to-matter"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("legal-handoff-bar-open-in-drafting"),
    ).toBeInTheDocument();

    const askLink = screen.getByTestId("legal-handoff-bar-ask-workspace");
    const href = askLink.getAttribute("href") ?? "";
    const parsedUrl = new URL(href, "http://localhost");
    expect(parsedUrl.pathname).toBe("/app/assistant");
    expect(parsedUrl.searchParams.get("matterId")).toBe("m-1");
    expect(parsedUrl.searchParams.get("q")).toContain(
      "File interim reply before hearing",
    );
  });
});
