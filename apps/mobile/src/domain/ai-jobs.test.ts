import assert from "node:assert/strict";
import { test } from "node:test";
import { ContractError } from "./contracts.ts";
import {
  asyncJobToMobileError,
  classifyMobileAsyncError,
  createAsyncAiJobsRepository,
  decodeAsyncAiJob,
  decodeAsyncAiJobList,
  isActiveAsyncAiJob,
  type AsyncAiJobRecord,
  type MatterFileQaAnalysisLanguage,
  type OfficialCauseListAutoSyncType,
} from "./ai-jobs.ts";
import type { AuthorizedRequest } from "./repository.ts";
import { MobileApiError, type MobileRequestInit } from "../network/http.ts";

function makeRawJob(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "job-1",
    kind: "recommendation_generate",
    status: "queued",
    matter_id: "m-1",
    resource_id: "m-1:forum",
    progress_stage: "queued",
    progress_pct: 10,
    stage_label: "Queued",
    attempt_count: 1,
    deduplicated: false,
    result_resource_type: null,
    result_resource_id: null,
    result: null,
    error_http_status: null,
    error_code: null,
    error_problem_type: null,
    error_detail: null,
    created_at: "2026-12-30T00:00:00Z",
    started_at: null,
    updated_at: "2026-12-30T00:00:01Z",
    completed_at: null,
    ...overrides,
  };
}

test("decodeAsyncAiJob and decodeAsyncAiJobList validate shapes, clamp progress_pct, and reject malformed payloads", () => {
  const decoded = decodeAsyncAiJob(
    makeRawJob({
      progress_pct: 145.4,
      result: { id: "rec-1" },
      deduplicated: true,
    }),
  );
  assert.equal(decoded.id, "job-1");
  assert.equal(decoded.progress_pct, 100);
  assert.equal(decoded.deduplicated, true);
  assert.deepEqual(decoded.result, { id: "rec-1" });

  // Minimal valid payload defaults optional fields cleanly
  const minimal = decodeAsyncAiJob({
    id: "job-min",
    kind: "draft_generate",
    status: "running",
    progress_pct: -5,
  });
  assert.equal(minimal.progress_pct, 0);
  assert.equal(minimal.attempt_count, 0);
  assert.equal(minimal.deduplicated, false);
  assert.equal(minimal.result, null);
  assert.equal(minimal.created_at, "");

  // List decoder works
  const list = decodeAsyncAiJobList({ jobs: [makeRawJob({ id: "j-a" })] });
  assert.equal(list.jobs.length, 1);
  assert.equal(list.jobs[0].id, "j-a");

  // Malformed payloads fail closed with ContractError
  for (const bad of [
    null,
    [],
    "string",
    {},
    { kind: "draft_generate", status: "queued" },
    { id: "   ", kind: "draft_generate", status: "queued" },
    { id: "j-1", status: "queued" },
    { id: "j-1", kind: "draft_generate", status: "unknown_status" },
    { id: "j-1", kind: "draft_generate", status: "completed", result: ["bad-array"] },
    { id: "j-1", kind: "draft_generate", status: "completed", result: "bad-string" },
  ]) {
    assert.throws(() => decodeAsyncAiJob(bad), ContractError);
  }

  for (const badList of [null, {}, { jobs: "not-array" }, { jobs: [{ id: "bad" }] }]) {
    assert.throws(() => decodeAsyncAiJobList(badList), ContractError);
  }
});

test("asyncJobToMobileError uses error_problem_type when error_code is missing or generic and classifies accurately", () => {
  // Missing error_code -> falls back to error_problem_type
  const quotaJob = decodeAsyncAiJob(
    makeRawJob({
      status: "failed",
      error_http_status: 429,
      error_code: null,
      error_problem_type: "llm_quota_exhausted",
      error_detail: "Monthly AI limit reached.",
    }),
  );
  const quotaErr = asyncJobToMobileError(quotaJob);
  assert.equal(quotaErr.code, "llm_quota_exhausted");
  assert.equal(quotaErr.status, 429);
  assert.equal(classifyMobileAsyncError(quotaErr, "Brief").category, "quota");

  // Generic error_code ("internal_error", "server_error", "async_job_failed") -> inspects error_problem_type
  for (const genericCode of ["async_job_failed", "internal_error", "server_error"]) {
    const timedOutJob = decodeAsyncAiJob(
      makeRawJob({
        status: "failed",
        error_http_status: null,
        error_code: genericCode,
        error_problem_type: "job_timed_out",
        error_detail: null,
      }),
    );
    const err = asyncJobToMobileError(timedOutJob);
    assert.equal(err.code, "job_timed_out");
    assert.equal(err.status, 504);
    assert.equal(err.timedOut, true);
    assert.equal(classifyMobileAsyncError(err, "Sync").category, "timeout");
  }

  // Non-generic error_code is preserved over error_problem_type
  const specificJob = decodeAsyncAiJob(
    makeRawJob({
      status: "failed",
      error_http_status: 422,
      error_code: "needs_grounding",
      error_problem_type: "generic_problem",
      error_detail: "Add case pleadings first.",
    }),
  );
  const specificErr = asyncJobToMobileError(specificJob);
  assert.equal(specificErr.code, "needs_grounding");
  assert.equal(classifyMobileAsyncError(specificErr, "Draft").category, "grounding");

  // Generic error_code with no error_problem_type retains code or defaults to async_job_failed
  const bareGeneric = asyncJobToMobileError(
    decodeAsyncAiJob(makeRawJob({ status: "failed", error_code: "server_error" })),
  );
  assert.equal(bareGeneric.code, "server_error");
  assert.equal(bareGeneric.status, 500);
  assert.equal(bareGeneric.timedOut, false);

  const bareEmpty = asyncJobToMobileError(
    decodeAsyncAiJob(makeRawJob({ status: "failed" })),
  );
  assert.equal(bareEmpty.code, "async_job_failed");
  assert.equal(bareEmpty.status, 500);
  assert.match(bareEmpty.message, /background operation could not be completed/i);

  // Explicit HTTP 408 marks timedOut = true
  const reqTimeout = asyncJobToMobileError(
    decodeAsyncAiJob(makeRawJob({ status: "failed", error_http_status: 408 })),
  );
  assert.equal(reqTimeout.timedOut, true);
});

test("isActiveAsyncAiJob and classifyMobileAsyncError cover all categories and edge inputs", () => {
  assert.equal(isActiveAsyncAiJob({ status: "queued" }), true);
  assert.equal(isActiveAsyncAiJob({ status: "running" }), true);
  assert.equal(isActiveAsyncAiJob({ status: "completed" }), false);
  assert.equal(isActiveAsyncAiJob({ status: "failed" }), false);
  assert.equal(isActiveAsyncAiJob({ status: "cancelled" }), false);
  assert.equal(isActiveAsyncAiJob(null), false);
  assert.equal(isActiveAsyncAiJob(undefined), false);

  assert.equal(
    classifyMobileAsyncError(new MobileApiError("Cancelled", 0, "cancelled")).category,
    "cancelled",
  );
  assert.equal(
    classifyMobileAsyncError(new MobileApiError("Timed out", 504, "job_timed_out")).category,
    "timeout",
  );
  assert.equal(
    classifyMobileAsyncError(new MobileApiError("Quota exceeded", 400, "other")).category,
    "quota",
  );
  assert.equal(
    classifyMobileAsyncError(new MobileApiError("Unsafe", 422, "unsafe_output")).category,
    "grounding",
  );
  assert.equal(
    classifyMobileAsyncError(new MobileApiError("State conflict", 409, "conflict")).category,
    "conflict",
  );
  assert.equal(
    classifyMobileAsyncError(new MobileApiError("Upstream", 502, "bad_gateway")).category,
    "provider",
  );
  assert.equal(classifyMobileAsyncError("non-error string").category, "unknown");
});

test("createAsyncAiJobsRepository supports all Indic file-QA languages, backend cause-list types, and validates every response", async () => {
  const seen: Array<{ path: string; method: string; body?: Record<string, unknown> }> = [];
  const request: AuthorizedRequest = async <T,>(
    path: string,
    init: MobileRequestInit = {},
  ) => {
    const method = (init.method ?? "GET").toUpperCase();
    const body =
      typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;
    seen.push({ path, method, body });
    if (path.startsWith("/api/ai-jobs") && method === "GET" && !path.includes("/job-")) {
      return { jobs: [makeRawJob()] } as T;
    }
    return makeRawJob({ id: `job-${seen.length}` }) as T;
  };

  const repo = createAsyncAiJobsRepository(request);

  // List / get / cancel
  assert.equal(
    (await repo.listJobs({ matterId: "m-1", kind: "matter_file_qa", resourceId: "r-1", activeOnly: true, limit: 5 })).jobs.length,
    1,
  );
  assert.equal((await repo.listJobs()).jobs.length, 1);
  assert.equal((await repo.getJob("job-1")).id, "job-3");
  assert.equal((await repo.cancelJob("job-1")).id, "job-4");

  // All 8 backend-supported Matter File QA analysis languages
  const languages: MatterFileQaAnalysisLanguage[] = [
    "en",
    "hi",
    "mr",
    "gu",
    "ta",
    "te",
    "kn",
    "bn",
  ];
  for (const lang of languages) {
    const job: AsyncAiJobRecord = await repo.enqueueMatterFileQa("m-1", {
      question: "Summarize interim orders",
      analysis_language: lang,
    });
    assert.equal(job.status, "queued");
  }
  assert.equal(seen.at(-1)?.body?.analysis_language, "bn");

  // All 7 backend-supported official cause-list auto-sync types + optional listing_date & court_name
  const listTypes: OfficialCauseListAutoSyncType[] = [
    "daily",
    "supplementary",
    "advance",
    "urgent",
    "revised",
    "civil",
    "criminal",
  ];
  await repo.enqueueOfficialCauseListAutoSync();
  assert.deepEqual(seen.at(-1)?.body, {});
  for (const lt of listTypes) {
    await repo.enqueueOfficialCauseListAutoSync({
      court_name: "Delhi High Court",
      list_type: lt,
      include_supplementary: lt === "daily",
    });
  }
  assert.equal(seen.at(-1)?.body?.court_name, "Delhi High Court");
  assert.equal(seen.at(-1)?.body?.list_type, "criminal");
  assert.equal(seen.at(-1)?.body?.listing_date, undefined);

  // Remaining enqueue endpoints
  await repo.enqueueRecommendation("m-1", { type: "forum" });
  await repo.enqueueDraftGenerate("m-1", "dr-1");
  await repo.enqueueHearingPack("m-1", "h-1");
  await repo.enqueueContractClausesExtract("c-1");
  await repo.enqueueContractClausesExtract("c-1", {
    first_party_name: "Alpha",
    second_party_name: "Beta",
    represented_party: "first",
  });
  await repo.enqueueContractObligationsExtract("c-1");
  await repo.enqueueContractPlaybookCompare("c-1");
  await repo.enqueueBriefAnalysis({ brief_text: "Opposing submission text" });
  await repo.enqueueMatterSummaryRegenerate("m-1");
  await repo.enqueueOfficialCauseListSync({
    court_name: "Delhi High Court",
    listing_date: "2026-12-30",
    list_type: "urgent",
  });
  await repo.enqueueIpOfficialFeedsSync();
  await repo.enqueueBulkOrderImport("bm-1", { update_ids: ["u-1"] }, "prev-1");
  await repo.enqueueBulkOrderImport("bm-1");

  // Malformed response from transport fails closed with ContractError
  const badRepo = createAsyncAiJobsRepository(async <T,>() => ({ bad: true }) as T);
  await assert.rejects(() => badRepo.getJob("job-bad"), ContractError);
  await assert.rejects(() => badRepo.listJobs(), ContractError);
  await assert.rejects(
    () => badRepo.enqueueOfficialCauseListAutoSync({ list_type: "daily" }),
    ContractError,
  );
});
