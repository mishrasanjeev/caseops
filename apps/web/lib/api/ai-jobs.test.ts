import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiRequestMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
}));

vi.mock("./client", () => ({
  apiRequest: apiRequestMock,
}));

import {
  asyncJobToError,
  cancelAsyncAiJob,
  enqueueBriefAnalysisJob,
  enqueueBulkOrderImportJob,
  enqueueContractClausesJob,
  enqueueContractObligationsJob,
  enqueueContractPlaybookCompareJob,
  enqueueDraftGenerateJob,
  enqueueHearingPackJob,
  enqueueIpOfficialFeedsSyncJob,
  enqueueLegalUpdateSourceSyncJob,
  enqueueMatterFileQaJob,
  enqueueMatterSummaryRegenerateJob,
  enqueueOfficialCauseListAutoSyncJob,
  enqueueOfficialCauseListSyncJob,
  enqueueRecommendationJob,
  getAsyncAiJob,
  listAsyncAiJobs,
  pollAsyncAiJobToCompletion,
  type AsyncAiJobRecord,
} from "./ai-jobs";
import { ApiError } from "./config";

function makeJob(overrides: Partial<AsyncAiJobRecord> = {}): AsyncAiJobRecord {
  const now = "2026-12-26T10:00:00Z";
  return {
    id: "job-1",
    company_id: "comp-1",
    matter_id: "m-1",
    created_by_membership_id: "mem-1",
    kind: "recommendation_generate",
    resource_id: "m-1:forum",
    status: "queued",
    progress_stage: "queued",
    progress_pct: 5,
    stage_label: "Queued",
    result_resource_type: null,
    result_resource_id: null,
    result: null,
    error_http_status: null,
    error_code: null,
    error_problem_type: null,
    error_detail: null,
    attempt_count: 0,
    deduplicated: false,
    created_at: now,
    started_at: null,
    updated_at: now,
    completed_at: null,
    ...overrides,
  };
}

describe("lib/api/ai-jobs client wrappers and poller", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
  });

  it("serializes list, get, cancel, and all 14 async enqueue endpoints accurately", async () => {
    const job = makeJob();
    apiRequestMock.mockResolvedValue({ jobs: [job] });

    await listAsyncAiJobs();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/ai-jobs", {
      method: "GET",
      signal: undefined,
      timeoutMs: 20_000,
    });

    const controller = new AbortController();
    await listAsyncAiJobs({
      matterId: "m-1",
      kind: "recommendation_generate",
      resourceId: "m-1:forum",
      activeOnly: true,
      limit: 10,
      signal: controller.signal,
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ai-jobs?matter_id=m-1&kind=recommendation_generate&resource_id=m-1%3Aforum&active_only=true&limit=10",
      {
        method: "GET",
        signal: controller.signal,
        timeoutMs: 20_000,
      },
    );

    apiRequestMock.mockResolvedValue(job);
    await getAsyncAiJob("job/1", { signal: controller.signal });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/ai-jobs/job%2F1", {
      method: "GET",
      signal: controller.signal,
      timeoutMs: 20_000,
    });

    await cancelAsyncAiJob("job-1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/ai-jobs/job-1/cancel", {
      method: "POST",
      timeoutMs: 20_000,
    });

    await enqueueRecommendationJob({
      matterId: "m-1",
      type: "forum",
      recommendationContext: "ctx",
      customGoal: "goal",
      lawyerThinking: "think",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/matters/m-1/recommendations/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: {
          type: "forum",
          recommendation_context: "ctx",
          custom_goal: "goal",
          lawyer_thinking: "think",
        },
      },
    );

    await enqueueRecommendationJob({ matterId: "m-1", type: "remedy" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/matters/m-1/recommendations/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: {
          type: "remedy",
          recommendation_context: null,
          custom_goal: null,
          lawyer_thinking: null,
        },
      },
    );

    await enqueueDraftGenerateJob({
      matterId: "m-1",
      draftId: "d-1",
      focusNote: "note",
      templateKey: "tpl",
      courtProfile: "hc",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/matters/m-1/drafts/d-1/generate/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: {
          focus_note: "note",
          template_key: "tpl",
          court_profile: "hc",
        },
      },
    );

    await enqueueDraftGenerateJob({ matterId: "m-1", draftId: "d-1" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/matters/m-1/drafts/d-1/generate/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: {
          focus_note: null,
          template_key: null,
          court_profile: null,
        },
      },
    );

    await enqueueHearingPackJob({ matterId: "m-1", hearingId: "h-1" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/matters/m-1/hearings/h-1/pack/async",
      {
        method: "POST",
        timeoutMs: 30_000,
      },
    );

    await enqueueMatterFileQaJob({
      matterId: "m-1",
      question: "When was possession promised?",
      documentTypeFilter: ["agreement"],
      answerMode: "concise",
      analysisLanguage: "en",
      limit: 5,
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ai/matters/m-1/file-qa/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: {
          question: "When was possession promised?",
          document_type_filter: ["agreement"],
          answer_mode: "concise",
          analysis_language: "en",
          limit: 5,
        },
      },
    );

    await enqueueMatterFileQaJob({
      matterId: "m-1",
      question: "Minimal question",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ai/matters/m-1/file-qa/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: { question: "Minimal question" },
      },
    );

    await enqueueContractClausesJob({ contractId: "c-1" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ai/contracts/c-1/clauses/extract/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: undefined,
      },
    );

    await enqueueContractClausesJob({
      contractId: "c-1",
      partyRequest: {
        first_party_name: "Alpha",
        second_party_name: "Beta",
        represented_party: "first",
      },
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ai/contracts/c-1/clauses/extract/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: {
          first_party_name: "Alpha",
          second_party_name: "Beta",
          represented_party: "first",
        },
      },
    );

    await enqueueContractObligationsJob({ contractId: "c-1" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ai/contracts/c-1/obligations/extract/async",
      {
        method: "POST",
        timeoutMs: 30_000,
      },
    );

    await enqueueContractPlaybookCompareJob({ contractId: "c-1" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ai/contracts/c-1/playbook/compare/async",
      {
        method: "POST",
        timeoutMs: 30_000,
      },
    );

    await enqueueBriefAnalysisJob({ title: "Appeal", brief_text: "Text" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/research/brief-analysis/analyze/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: { title: "Appeal", brief_text: "Text" },
      },
    );

    await enqueueMatterSummaryRegenerateJob("m-1");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/matters/m-1/summary/regenerate/async",
      {
        method: "POST",
        timeoutMs: 30_000,
      },
    );

    await enqueueOfficialCauseListAutoSyncJob({ listing_date: "2026-12-26" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/cause-lists/official/auto-sync/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: { listing_date: "2026-12-26" },
      },
    );

    await enqueueOfficialCauseListSyncJob({ court_name: "Delhi HC" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/cause-lists/official/sync/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: { court_name: "Delhi HC" },
      },
    );

    await enqueueIpOfficialFeedsSyncJob({ feeds: ["well_known_tm"] });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ip/registry/sync-official-feeds/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: { feeds: ["well_known_tm"] },
      },
    );

    await enqueueLegalUpdateSourceSyncJob("prs_acts", 15);
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/statutes/legal-updates/sources/prs_acts/sync/async?limit=15",
      {
        method: "POST",
        timeoutMs: 30_000,
      },
    );

    await enqueueLegalUpdateSourceSyncJob("prs_acts");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/statutes/legal-updates/sources/prs_acts/sync/async?limit=25",
      {
        method: "POST",
        timeoutMs: 30_000,
      },
    );

    await enqueueBulkOrderImportJob("bm-1");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/case-tracking/bookmarks/bm-1/bulk-order-import/async",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: undefined,
      },
    );

    await enqueueBulkOrderImportJob("bm-1", {
      updateIds: ["u-1", "u-2"],
      retryJobId: "prev-1",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/case-tracking/bookmarks/bm-1/bulk-order-import/async?retry_job_id=prev-1",
      {
        method: "POST",
        timeoutMs: 30_000,
        body: { update_ids: ["u-1", "u-2"] },
      },
    );
  });

  it("maps cancelled, timed-out, problem-typed, and generic failed jobs via asyncJobToError", () => {
    const cancelled = asyncJobToError(makeJob({ status: "cancelled", error_detail: null }));
    expect(cancelled).toBeInstanceOf(ApiError);
    expect(cancelled.status).toBe(499);
    expect(cancelled.problemType).toBe("cancelled");
    expect(cancelled.message).toContain("cancelled");

    const cancelledDetail = asyncJobToError(
      makeJob({ status: "cancelled", error_detail: "Stopped by counsel" }),
    );
    expect(cancelledDetail.message).toBe("Stopped by counsel");

    const timedOut = asyncJobToError(
      makeJob({ status: "failed", error_http_status: 504, error_code: "timed_out" }),
    );
    expect(timedOut.status).toBe(504);
    expect(timedOut.problemType).toBe("timed_out");
    expect(timedOut.message).toContain("exceeded its processing window");

    const fallback = asyncJobToError(makeJob({ status: "failed" }));
    expect(fallback.status).toBe(500);
    expect(fallback.problemType).toBeNull();
    expect(fallback.message).toBe("The background task could not be completed.");

    const quota = asyncJobToError(
      makeJob({
        status: "failed",
        error_http_status: 429,
        error_problem_type: "llm_quota_exhausted",
        error_detail: "Monthly quota reached",
      }),
    );
    expect(quota.status).toBe(429);
    expect(quota.problemType).toBe("llm_quota_exhausted");
    expect(quota.message).toBe("Monthly quota reached");
  });

  it("polls through transient errors to completion and handles failed/null results", async () => {
    const onProgress = vi.fn();
    apiRequestMock
      .mockRejectedValueOnce(new Error("blip 1"))
      .mockResolvedValueOnce(makeJob({ status: "running", progress_pct: 60 }))
      .mockResolvedValueOnce(makeJob({ status: "completed", progress_pct: 100, result: { ok: true } }));

    const out = await pollAsyncAiJobToCompletion<{ ok: boolean }>(makeJob(), {
      onProgress,
      pollIntervalMs: 1,
    });
    expect(out.result).toEqual({ ok: true });
    expect(onProgress).toHaveBeenCalledTimes(3);

    // Completed with null result returns {}
    const nullResult = await pollAsyncAiJobToCompletion(
      makeJob({ status: "completed", result: null }),
    );
    expect(nullResult.result).toEqual({});

    // Failed terminal job throws ApiError
    await expect(
      pollAsyncAiJobToCompletion(
        makeJob({ status: "failed", error_http_status: 422, error_code: "needs_grounding", error_detail: "Missing citations" }),
      ),
    ).rejects.toMatchObject({ status: 422, problemType: "needs_grounding" });
  });

  it("throws after 5 consecutive poll errors, on maxWaitMs exceeded, and on AbortSignal with cancelOnAbort", async () => {
    const err = new Error("offline");
    apiRequestMock.mockRejectedValue(err);
    await expect(
      pollAsyncAiJobToCompletion(makeJob(), { pollIntervalMs: 1 }),
    ).rejects.toBe(err);
    expect(apiRequestMock).toHaveBeenCalledTimes(5);

    // maxWaitMs exceeded
    await expect(
      pollAsyncAiJobToCompletion(makeJob(), { pollIntervalMs: 1, maxWaitMs: -1 }),
    ).rejects.toMatchObject({ status: 504, problemType: "timed_out" });

    // Pre-aborted signal with cancelOnAbort
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue(makeJob({ status: "cancelled" }));
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      pollAsyncAiJobToCompletion(makeJob(), {
        signal: preAborted.signal,
        cancelOnAbort: true,
        pollIntervalMs: 1,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(apiRequestMock).toHaveBeenCalledWith("/api/ai-jobs/job-1/cancel", {
      method: "POST",
      timeoutMs: 20_000,
    });

    // Abort mid-sleep
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue(makeJob({ status: "cancelled" }));
    const midSleep = new AbortController();
    const pendingSleep = pollAsyncAiJobToCompletion(makeJob(), {
      signal: midSleep.signal,
      pollIntervalMs: 50,
    });
    midSleep.abort();
    await expect(pendingSleep).rejects.toMatchObject({ name: "AbortError" });

    // AbortError thrown by getAsyncAiJob with cancelOnAbort
    apiRequestMock.mockReset();
    apiRequestMock
      .mockRejectedValueOnce(new DOMException("Aborted", "AbortError"))
      .mockResolvedValueOnce(makeJob({ status: "cancelled" }));
    await expect(
      pollAsyncAiJobToCompletion(makeJob(), {
        pollIntervalMs: 1,
        cancelOnAbort: true,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/ai-jobs/job-1/cancel", {
      method: "POST",
      timeoutMs: 20_000,
    });
  });
});
