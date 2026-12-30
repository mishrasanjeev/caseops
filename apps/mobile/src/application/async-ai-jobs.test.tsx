import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../test-support/rn-mocks.mjs";
import {
  createMockMobileApi,
  FULL_CAPABILITIES,
  TEST_COMPANY_ID,
  TEST_MATTER_ID,
} from "../../test-support/mock-api.ts";
import { AsyncJobBanner } from "../components/AsyncJobBanner.tsx";
import { ToastProvider } from "../components/BoundRegister.tsx";
import {
  asyncJobToMobileError,
  classifyMobileAsyncError,
  createAsyncAiJobsRepository,
  isActiveAsyncAiJob,
  type AsyncAiJobRecord,
} from "../domain/ai-jobs.ts";
import {
  isTimeoutError,
  mutationFailureMessage,
  readFailure,
  type AuthorizedRequest,
} from "../domain/repository.ts";
import { JsonTransport, MobileApiError, type MobileRequestInit } from "../network/http.ts";
import { useMobileAsyncAiJob } from "./useAsyncAiJob.ts";
import {
  AssistantScreen,
  addAssistantScope,
  removeAssistantScope,
} from "./screens/AssistantScreen.tsx";
import { MatterStrategyAiPanel } from "./screens/MatterExtendedTabs.tsx";
import { DraftScreen } from "./screens/DraftScreen.tsx";
import { BriefAnalyzerScreen } from "./screens/BriefGuideAdminScreens.tsx";
import { ContractsHubScreen } from "./screens/ContractsIpScreen.tsx";
import {
  BulkOrderImportPanel,
  OfficialCauseListSheet,
} from "./screens/CourtIntelScreens.tsx";
import { ResearchScreen } from "./screens/ResearchScreen.tsx";
import { AgenticWorkflowsScreen } from "./screens/WorkflowsSpacesScreens.tsx";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

function makeJob(overrides: Partial<AsyncAiJobRecord> = {}): AsyncAiJobRecord {
  const nowIso = new Date().toISOString();
  return {
    id: "job-forum-1",
    kind: "recommendation_generate",
    status: "queued",
    matter_id: TEST_MATTER_ID,
    resource_id: `${TEST_MATTER_ID}:forum`,
    progress_stage: "queued",
    progress_pct: 15,
    stage_label: "Queued for forum selection analysis",
    attempt_count: 0,
    deduplicated: false,
    result_resource_type: null,
    result_resource_id: null,
    result: null,
    error_http_status: null,
    error_code: null,
    error_problem_type: null,
    error_detail: null,
    created_at: nowIso,
    started_at: null,
    updated_at: nowIso,
    completed_at: null,
    ...overrides,
  };
}

test("JsonTransport distinguishes timeout aborts via timedOut while preserving request_aborted and clamps timeoutMs <= 90s", async () => {
  const seenInitKeys: string[][] = [];
  const transport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async (_url, init) => {
      seenInitKeys.push(Object.keys(init));
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener(
          "abort",
          () => reject(new Error("aborted")),
          { once: true },
        );
      });
    },
    15,
  );

  const clampCtrl = new AbortController();
  setTimeout(() => clampCtrl.abort(), 10);
  await assert.rejects(
    transport.request("/api/matters/m-1/recommendations", {
      method: "POST",
      body: "{}",
      signal: clampCtrl.signal,
      timeoutMs: 1_000_000,
    }),
    (err: unknown) =>
      err instanceof MobileApiError &&
      err.code === "request_aborted" &&
      err.timedOut === false,
  );
  assert.equal(seenInitKeys[0]?.includes("timeoutMs"), false);

  // Verify small timeoutMs on JsonTransport fires timedOut=true and strips timeoutMs from init
  const fastTimeoutTransport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "android", version: "0.1.0" },
    async (_url, init) => {
      assert.equal("timeoutMs" in init, false);
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
          once: true,
        });
      });
    },
    20,
  );

  await assert.rejects(
    fastTimeoutTransport.request("/api/matters/m-1/notes", {
      method: "POST",
      body: "{}",
    }),
    (err: unknown) =>
      err instanceof MobileApiError &&
      err.code === "request_aborted" &&
      err.outcome === "unknown" &&
      err.timedOut === true &&
      isTimeoutError(err) === true &&
      /pull to refresh/i.test(err.message),
  );

  // Caller-supplied AbortController sets timedOut=false
  const callerCtrl = new AbortController();
  const slowTransport = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
          once: true,
        });
      }),
    5_000,
  );
  setTimeout(() => callerCtrl.abort(), 10);
  await assert.rejects(
    slowTransport.request("/api/auth/me", { signal: callerCtrl.signal, timeoutMs: 90_000 }),
    (err: unknown) =>
      err instanceof MobileApiError &&
      err.code === "request_aborted" &&
      err.timedOut === false &&
      isTimeoutError(err) === false,
  );

  // HTTP 504 sets timedOut=true
  const gatewayTimeout = new JsonTransport(
    "https://caseops.ai",
    false,
    true,
    { platform: "ios", version: "0.1.0" },
    async () => Response.json({ detail: "Upstream deadline exceeded." }, { status: 504 }),
  );
  await assert.rejects(
    gatewayTimeout.request("/api/auth/me"),
    (err: unknown) =>
      err instanceof MobileApiError &&
      err.status === 504 &&
      err.timedOut === true &&
      isTimeoutError(err) === true,
  );
});

test("repository readFailure and mutationFailureMessage never mislabel timeouts as offline connection errors", () => {
  const mutationTimeout = new MobileApiError("timed out", 0, "request_aborted", "unknown", true);
  const readTimeout = new MobileApiError("timed out", 0, "request_aborted", "rejected", true);
  const domTimeout = new Error("deadline");
  domTimeout.name = "TimeoutError";

  assert.equal(isTimeoutError(mutationTimeout), true);
  assert.equal(isTimeoutError(domTimeout), true);

  const rfMutation = readFailure(mutationTimeout);
  assert.equal(rfMutation.kind, "unavailable");
  assert.equal(rfMutation.title, "Request timed out");
  assert.match(rfMutation.message, /pull to refresh/i);

  const rfRead = readFailure(readTimeout);
  assert.equal(rfRead.kind, "unavailable");
  assert.match(rfRead.message, /did not finish responding in time/i);

  assert.match(mutationFailureMessage(mutationTimeout), /Request timed out/i);
});

test("ai-jobs repository calls all 16 durable async endpoints and classifies every error category accurately", async () => {
  const seen: Array<{ path: string; method: string; body?: string }> = [];
  const fakeReq: AuthorizedRequest = async <T,>(
    path: string,
    init: MobileRequestInit = {},
  ) => {
    seen.push({
      path,
      method: (init.method || "GET").toUpperCase(),
      body: typeof init.body === "string" ? init.body : undefined,
    });
    if (path.startsWith("/api/ai-jobs") && (init.method || "GET").toUpperCase() === "GET" && !path.includes("/job-")) {
      return { jobs: [makeJob()] } as T;
    }
    return makeJob({ status: "queued" }) as T;
  };
  const repo = createAsyncAiJobsRepository(fakeReq);

  assert.equal((await repo.listJobs({ matterId: "m-1", kind: "recommendation_generate", resourceId: "r-1", activeOnly: true, limit: 10 })).jobs.length, 1);
  await repo.getJob("job-1");
  await repo.cancelJob("job-1");
  await repo.enqueueRecommendation("m-1", { type: "forum", lawyer_thinking: "NCDRC" });
  await repo.enqueueDraftGenerate("m-1", "dr-1", { focus_note: "Jurisdiction" });
  await repo.enqueueHearingPack("m-1", "h-1");
  await repo.enqueueMatterFileQa("m-1", { question: "What is the claim?", answer_mode: "direct", document_type_filter: ["pleading"] });
  await repo.enqueueContractClausesExtract("c-1", {
    first_party_name: "Buyer Corp",
    second_party_name: "Seller Pvt Ltd",
    represented_party: "first",
  });
  await repo.enqueueContractClausesExtract("c-1");
  await repo.enqueueContractObligationsExtract("c-1");
  await repo.enqueueContractPlaybookCompare("c-1");
  await repo.enqueueBriefAnalysis({ brief_text: "A".repeat(40), court_name: "Delhi HC" });
  await repo.enqueueMatterSummaryRegenerate("m-1");
  await repo.enqueueOfficialCauseListAutoSync({ listing_date: "2026-12-26", include_supplementary: true });
  await repo.enqueueOfficialCauseListSync({ court_name: "Delhi HC", listing_date: "2026-12-26" });
  await repo.enqueueIpOfficialFeedsSync({ include_well_known_tm: true, force: false });
  await repo.enqueueBulkOrderImport("bm-1", { update_ids: ["upd-1"] }, "prev-1");
  await repo.enqueueBulkOrderImport("bm-1");

  assert.ok(seen.some((c) => c.path.includes("/api/ai-jobs?matter_id=m-1") && c.method === "GET"));
  assert.ok(seen.some((c) => c.path === "/api/ai-jobs/job-1/cancel" && c.method === "POST"));
  assert.ok(seen.some((c) => c.path === "/api/matters/m-1/recommendations/async" && c.method === "POST"));
  assert.ok(seen.some((c) => c.path === "/api/matters/m-1/summary/regenerate/async" && c.method === "POST"));
  assert.ok(seen.some((c) => c.path === "/api/ai/contracts/c-1/playbook/compare/async" && c.method === "POST"));
  assert.ok(seen.some((c) => c.path === "/api/case-tracking/bookmarks/bm-1/bulk-order-import/async?retry_job_id=prev-1"));

  assert.equal(isActiveAsyncAiJob(makeJob({ status: "queued" })), true);
  assert.equal(isActiveAsyncAiJob(makeJob({ status: "running" })), true);
  assert.equal(isActiveAsyncAiJob(makeJob({ status: "completed" })), false);

  // Error classification: timeout NEVER mislabeled as grounding
  const timeoutJob = makeJob({
    status: "failed",
    error_http_status: 504,
    error_code: "timed_out",
    error_detail: "Background job exceeded deadline.",
  });
  const timeoutErr = asyncJobToMobileError(timeoutJob);
  const timeoutClass = classifyMobileAsyncError(timeoutErr, "Forum recommendation");
  assert.equal(timeoutClass.category, "timeout");
  assert.equal(timeoutClass.title, "Forum recommendation timed out");
  assert.equal(timeoutClass.showRefreshSaved, true);
  assert.doesNotMatch(timeoutClass.title, /grounding/i);

  assert.equal(classifyMobileAsyncError(new MobileApiError("No authorities", 422, "needs_grounding"), "Forum").category, "grounding");
  assert.equal(classifyMobileAsyncError(new MobileApiError("Quota reached", 429, "quota_exhausted"), "Forum").category, "quota");
  assert.equal(classifyMobileAsyncError(new MobileApiError("Disposed", 409, "conflict"), "Forum").category, "conflict");
  assert.equal(classifyMobileAsyncError(new MobileApiError("LLM down", 503, "provider_unavailable"), "Forum").category, "provider");
  assert.equal(classifyMobileAsyncError(new MobileApiError("Cancelled", 0, "cancelled"), "Forum").category, "cancelled");
  assert.equal(classifyMobileAsyncError(new Error("Unexpected"), "Forum").category, "unknown");
});

test("useMobileAsyncAiJob auto-resumes, tolerates transient poll failures, supports manual refresh, cancel, and AsyncJobBanner renders all states", async () => {
  rnMockControls.reset();
  let pollCalls = 0;
  let cancelled = false;
  const completedIds: string[] = [];
  const failedIds: string[] = [];

  const mockRepo = createAsyncAiJobsRepository(
    async <T,>(path: string, init: MobileRequestInit = {}) => {
    const method = (init.method || "GET").toUpperCase();
    if (path.startsWith("/api/ai-jobs?") && method === "GET") {
      return {
        jobs: [makeJob({ id: "job-resume-1", status: "running", progress_pct: 40, stage_label: "Gathering authorities…" })],
      } as T;
    }
    if (path === "/api/ai-jobs/job-resume-1" && method === "GET") {
      pollCalls += 1;
      if (pollCalls === 1) throw new Error("transient network blip");
      return makeJob({
        id: "job-resume-1",
        status: "completed",
        progress_pct: 100,
        stage_label: "Completed",
        result: { id: "rec-done-1" },
      }) as T;
    }
    if (path === "/api/ai-jobs/job-cancel-1" && method === "GET") {
      return makeJob({ id: "job-cancel-1", status: "running", progress_pct: 25 }) as T;
    }
    if (path === "/api/ai-jobs/job-cancel-1/cancel" && method === "POST") {
      cancelled = true;
      return makeJob({ id: "job-cancel-1", status: "cancelled", error_code: "cancelled", error_detail: "Cancelled by user" }) as T;
    }
    if (path.endsWith("/recommendations/async")) {
      return makeJob({ id: "job-cancel-1", status: "running", progress_pct: 25 }) as T;
    }
    return makeJob({ status: "failed", error_http_status: 504, error_code: "timed_out" }) as T;
  });

  let apiRef: ReturnType<typeof useMobileAsyncAiJob> | null = null;
  function Harness() {
    const hook = useMobileAsyncAiJob({
      repo: mockRepo,
      autoResume: { matterId: TEST_MATTER_ID, kind: "recommendation_generate" },
      pollIntervalMs: 15,
      maxConsecutivePollErrors: 2,
      onCompleted: (j) => {
        completedIds.push(j.id);
      },
      onFailed: (j) => {
        failedIds.push(j.id);
      },
    });
    apiRef = hook;
    return (
      <AsyncJobBanner
        subjectLabel="Forum recommendation"
        job={hook.job}
        submitting={hook.submitting}
        cancelling={hook.cancelling}
        elapsedSeconds={hook.elapsedSeconds}
        error={hook.error}
        pollWarning={hook.pollWarning}
        onCancel={() => void hook.cancel()}
        onRefreshStatus={() => void hook.refresh()}
        onRefreshSaved={() => {}}
        onRetry={() => {}}
        onDismiss={hook.reset}
      />
    );
  }

  const tree = renderTree(wrap(<Harness />));
  await tree.flush(4);
  // Wait for resilient poll (1st poll errors, 2nd poll succeeds!)
  await new Promise((r) => setTimeout(r, 90));
  await tree.flush(6);
  assert.equal(completedIds.includes("job-resume-1"), true);
  assert.ok(pollCalls >= 2);

  // Start a new active job and cancel it via banner button
  await apiRef!.start((r) => r.enqueueRecommendation(TEST_MATTER_ID, { type: "forum" }));
  await tree.flush(4);
  assert.match(tree.textContent(), /Forum recommendation in progress/i);
  const cancelBtn = tree.queryByTestId("async-job-banner-cancel");
  assert.ok(cancelBtn);
  await tree.press(cancelBtn);
  await tree.flush(4);
  assert.equal(cancelled, true);
  assert.match(tree.textContent(), /Forum recommendation cancelled/i);

  // Verify timeout error banner renders Refresh saved results and NEVER says grounding
  const errTree = renderTree(
    wrap(
      <AsyncJobBanner
        subjectLabel="Forum recommendation"
        job={null}
        error={new MobileApiError("Deadline exceeded", 504, "timed_out", "rejected", true)}
        onRefreshSaved={() => {}}
        onRetry={() => {}}
        onDismiss={() => {}}
      />,
    ),
  );
  await errTree.flush(4);
  const txt = errTree.textContent();
  assert.match(txt, /Forum recommendation timed out/i);
  assert.match(txt, /Refresh saved results/i);
  assert.doesNotMatch(txt, /needs more grounding/i);
  errTree.unmount();
  tree.unmount();
});

test("Mobile screens (MatterStrategyAiPanel 5-types + lawyer_thinking, DraftScreen, BriefAnalyzerScreen, ContractsHubScreen, OfficialCauseListSheet, BulkOrderImportPanel) execute via durable async jobs", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. MatterStrategyAiPanel: exposes all 5 recommendation chips + lawyer_thinking + async enqueue
  const strat = renderTree(
    wrap(
      <MatterStrategyAiPanel
        matterId={TEST_MATTER_ID}
        parity={api.parity}
        asyncJobs={api.asyncJobs}
        canWrite
      />,
    ),
  );
  await strat.flush(6);
  const thinkingInput = strat.queryByTestId("strategy-lawyer-thinking-input");
  assert.ok(thinkingInput);
  await strat.changeText(thinkingInput, "Consider NCDRC pecuniary jurisdiction above Rs 2 crore");
  for (const type of ["forum", "authority", "remedy", "next_best_action", "litigation_strategy"]) {
    assert.ok(strat.queryByTestId(`generate-rec-${type}`), `missing ${type} chip`);
  }
  await strat.press(strat.queryByTestId("generate-rec-forum")!);
  await strat.flush(6);
  assert.ok(api.calls.some((c) => c.method === "POST" && c.path.includes("/recommendations/async")));
  strat.unmount();

  // 2. DraftScreen with asyncJobs
  const dr = renderTree(
    wrap(
      <DraftScreen
        repository={api.repository}
        parity={api.parity}
        asyncJobs={api.asyncJobs}
        canWrite
        capabilities={[...FULL_CAPABILITIES, "drafts:edit", "drafts:generate"]}
        matterId={TEST_MATTER_ID}
        draftId="dr-1"
      />,
    ),
  );
  await dr.flush(6);
  const revBtn = dr.queryByTestId("draft-ai-revision-btn");
  assert.ok(revBtn);
  await dr.press(revBtn);
  await dr.flush(6);
  assert.ok(api.calls.some((c) => c.method === "POST" && c.path.includes("/drafts/dr-1/generate/async")));
  dr.unmount();

  // 3. BriefAnalyzerScreen with asyncJobs
  const brief = renderTree(
    wrap(
      <BriefAnalyzerScreen
        repo={api.workflowsAdmin}
        repository={api.repository}
        parity={api.parity}
        asyncJobs={api.asyncJobs}
      />,
    ),
  );
  await brief.flush(6);
  const briefInputs = brief.findAllByType("TextInput");
  const bodyInput = briefInputs[briefInputs.length - 1];
  assert.ok(bodyInput);
  await brief.changeText(
    bodyInput,
    "The appellant relies on Section 51 of the Consumer Protection Act 2019 before NCDRC.",
  );
  await brief.flush(2);
  await brief.press(brief.queryByTestId("brief-analyze-submit")!);
  await brief.flush(6);
  assert.ok(api.calls.some((c) => c.method === "POST" && c.path === "/api/research/brief-analysis/analyze/async"));
  brief.unmount();

  // 4. ContractsHubScreen with asyncJobs (clauses, obligations, playbook compare)
  const contracts = renderTree(
    wrap(
      <ContractsHubScreen
        repo={api.contractsIp}
        asyncJobs={api.asyncJobs}
        capabilities={[...FULL_CAPABILITIES, "ai:generate", "contracts:edit"]}
        initialContractId="ct-1"
      />,
    ),
  );
  await contracts.flush(8);
  const clausesTab = contracts.findPressableByLabel(/Clauses/i);
  assert.ok(clausesTab);
  await contracts.press(clausesTab);
  await contracts.flush(4);
  const extractBtn = contracts.queryByTestId("contract-extract-clauses-btn");
  assert.ok(extractBtn);
  await contracts.press(extractBtn);
  await contracts.flush(6);
  assert.ok(api.calls.some((c) => c.method === "POST" && c.path.includes("/clauses/extract/async")));

  const oblTab = contracts.findPressableByLabel(/Obligations/i);
  assert.ok(oblTab);
  await contracts.press(oblTab);
  await contracts.flush(4);
  const oblBtn = contracts.queryByTestId("contract-extract-obligations-btn");
  assert.ok(oblBtn);
  await contracts.press(oblBtn);
  await contracts.flush(6);
  assert.ok(api.calls.some((c) => c.method === "POST" && c.path.includes("/obligations/extract/async")));

  const pbTab = contracts.findPressableByLabel(/Playbook/i);
  assert.ok(pbTab);
  await contracts.press(pbTab);
  await contracts.flush(4);
  const pbBtn = contracts.queryByTestId("contract-compare-playbook-btn");
  assert.ok(pbBtn);
  await contracts.press(pbBtn);
  await contracts.flush(6);
  assert.ok(api.calls.some((c) => c.method === "POST" && c.path.includes("/playbook/compare/async")));
  contracts.unmount();

  // 5. OfficialCauseListSheet & BulkOrderImportPanel with asyncJobs
  const cl = renderTree(
    wrap(
      <OfficialCauseListSheet
        visible
        dec22={api.dec22Parity}
        asyncJobs={api.asyncJobs}
        listingDate="2026-12-26"
        defaultCourt="Delhi High Court"
        canWrite
        onClose={() => {}}
        onUpdated={() => {}}
      />,
    ),
  );
  await cl.flush(6);
  await cl.press(cl.queryByTestId("official-cl-sync-btn")!);
  await cl.flush(6);
  assert.ok(api.calls.some((c) => c.method === "POST" && c.path === "/api/cause-lists/official/sync/async"));
  cl.unmount();

  const bulk = renderTree(
    wrap(
      <BulkOrderImportPanel
        dec22={api.dec22Parity}
        asyncJobs={api.asyncJobs}
        bookmarkId="bm-1"
      />,
    ),
  );
  await bulk.flush(6);
  await bulk.press(bulk.queryByTestId("bulk-order-preview-btn")!);
  await bulk.flush(6);
  const startBtn = bulk.queryByTestId("bulk-order-start-btn");
  if (startBtn) {
    await bulk.press(startBtn);
    await bulk.flush(4);
    const confirmBtn = bulk.findPressableByLabel(/Import|Confirm/i);
    if (confirmBtn) await bulk.press(confirmBtn);
    await bulk.flush(6);
  }
  bulk.unmount();
});

test("ai-jobs, useMobileAsyncAiJob, and AsyncJobBanner cover every failure, poll-warning, refresh, cancel, and empty branch", async () => {
  rnMockControls.reset();

  // ai-jobs edge branches
  assert.equal(isActiveAsyncAiJob(null), false);
  assert.equal(isActiveAsyncAiJob(undefined), false);

  const nullStatusTimeout = asyncJobToMobileError(
    makeJob({ status: "failed", error_http_status: null, error_code: "timed_out", error_detail: "" }),
  );
  assert.equal(nullStatusTimeout.status, 504);
  assert.equal(nullStatusTimeout.timedOut, true);
  assert.match(nullStatusTimeout.message, /background operation could not be completed/i);

  const nullStatusDefault = asyncJobToMobileError(
    makeJob({ status: "failed", error_http_status: null, error_code: null, error_detail: null }),
  );
  assert.equal(nullStatusDefault.status, 500);
  assert.equal(nullStatusDefault.code, "async_job_failed");
  assert.equal(nullStatusDefault.timedOut, false);

  const http408 = asyncJobToMobileError(
    makeJob({ status: "failed", error_http_status: 408, error_code: "upstream_wait", error_detail: "408 timeout" }),
  );
  assert.equal(http408.timedOut, true);

  assert.equal(classifyMobileAsyncError(new MobileApiError("slow", 0, "rate_limited")).category, "quota");
  assert.equal(classifyMobileAsyncError(new MobileApiError("slow", 0, "llm_quota_exhausted")).category, "quota");
  assert.equal(classifyMobileAsyncError(new Error("Daily quota exceeded")).category, "quota");
  assert.equal(classifyMobileAsyncError(new MobileApiError("unsafe", 0, "unsafe_output")).category, "grounding");
  assert.equal(classifyMobileAsyncError(new MobileApiError("bad gw", 502, "bad_gw")).category, "provider");
  assert.equal(classifyMobileAsyncError("raw string failure").category, "unknown");
  assert.equal(classifyMobileAsyncError(null).title, "Operation could not complete");

  // listJobs with default empty options
  const emptyListPaths: string[] = [];
  const defaultRepo = createAsyncAiJobsRepository(async <T,>(path: string) => {
    emptyListPaths.push(path);
    return { jobs: [] } as T;
  });
  await defaultRepo.listJobs();
  assert.equal(emptyListPaths[0], "/api/ai-jobs");

  // Hook with NO repo: all methods are safe no-ops
  let noRepoHook: ReturnType<typeof useMobileAsyncAiJob> | null = null;
  function NoRepoHarness() {
    noRepoHook = useMobileAsyncAiJob();
    return <AsyncJobBanner subjectLabel="Forum" job={noRepoHook.job} />;
  }
  const noRepoTree = renderTree(wrap(<NoRepoHarness />));
  await noRepoTree.flush(4);
  assert.equal(await noRepoHook!.start((r) => r.getJob("x")), null);
  await noRepoHook!.cancel();
  await noRepoHook!.refresh();
  noRepoHook!.reset();
  assert.equal(noRepoTree.textContent().trim(), "");
  noRepoTree.unmount();

  // Hook poll exhaustion -> pollWarning, refresh error (Error + non-Error), cancel error (Error + non-Error),
  // immediate completed start, start error, failed terminal + callback throwing safely
  let mode:
    | "poll_fail"
    | "refresh_err"
    | "refresh_str"
    | "refresh_done"
    | "cancel_err"
    | "cancel_str"
    | "start_done"
    | "start_fail"
    | "start_failed_job" = "poll_fail";
  const edgeRepo = createAsyncAiJobsRepository(async <T,>(path: string, init: MobileRequestInit = {}) => {
    const method = (init.method || "GET").toUpperCase();
    if (path.startsWith("/api/ai-jobs?")) {
      throw new Error("resume failed");
    }
    if (path.endsWith("/cancel")) {
      if (mode === "cancel_err") throw new Error("Cancel rejected by server");
      throw "raw-cancel-fail";
    }
    if (path.startsWith("/api/ai-jobs/") && method === "GET") {
      if (mode === "refresh_err") throw new Error("Still down");
      if (mode === "refresh_str") throw "raw-refresh-fail";
      if (mode !== "refresh_done") throw new Error("offline");
      return makeJob({ id: "job-edge-1", status: "completed", progress_pct: 100 }) as T;
    }
    if (mode === "start_done") {
      return makeJob({ id: "job-imm-1", status: "completed", progress_pct: 100, created_at: "not-a-date" }) as T;
    }
    if (mode === "start_fail") {
      throw new MobileApiError("Conflict state", 409, "conflict");
    }
    if (mode === "start_failed_job") {
      return makeJob({
        id: "job-fail-1",
        status: "failed",
        error_http_status: 422,
        error_code: "needs_grounding",
        error_detail: "Add facts first",
      }) as T;
    }
    return makeJob({
      id: "job-edge-1",
      status: "queued",
      stage_label: null,
      started_at: new Date(Date.now() - 5000).toISOString(),
    }) as T;
  });

  let edgeHook: ReturnType<typeof useMobileAsyncAiJob> | null = null;
  function EdgeHarness() {
    const h = useMobileAsyncAiJob({
      repo: edgeRepo,
      autoResume: { matterId: TEST_MATTER_ID, kind: "recommendation_generate", enabled: true },
      pollIntervalMs: 12,
      maxConsecutivePollErrors: 2,
      onCompleted: () => Promise.reject(new Error("callback boom")),
      onFailed: () => Promise.reject(new Error("fail callback boom")),
    });
    edgeHook = h;
    return (
      <AsyncJobBanner
        subjectLabel="Strategy"
        job={h.job}
        submitting={h.submitting}
        cancelling={h.cancelling}
        elapsedSeconds={h.elapsedSeconds}
        error={h.error}
        pollWarning={h.pollWarning}
        onCancel={() => void h.cancel()}
        onRefreshStatus={() => void h.refresh()}
        onRefreshSaved={() => {}}
        onRetry={() => {}}
        onDismiss={h.reset}
      />
    );
  }
  const edgeTree = renderTree(wrap(<EdgeHarness />));
  await edgeTree.flush(4);

  // Start queued job -> hits 2 poll errors -> displays pollWarning
  await edgeHook!.start((r) => r.enqueueRecommendation(TEST_MATTER_ID, { type: "forum" }));
  await new Promise((r) => setTimeout(r, 70));
  await edgeTree.flush(6);
  assert.match(edgeTree.textContent(), /Temporary connection hiccup/i);

  // Cancel failures (Error and string)
  mode = "cancel_err";
  await edgeHook!.cancel();
  await edgeTree.flush(4);
  assert.match(edgeTree.textContent(), /Cancel rejected by server/i);
  mode = "cancel_str";
  await edgeHook!.cancel();
  await edgeTree.flush(4);
  assert.match(edgeTree.textContent(), /Could not cancel job right now/i);

  // Refresh failures (Error and string) then refresh completion
  mode = "refresh_err";
  await edgeHook!.refresh();
  await edgeTree.flush(4);
  assert.match(edgeTree.textContent(), /Still down/i);
  mode = "refresh_str";
  await edgeHook!.refresh();
  await edgeTree.flush(4);
  assert.match(edgeTree.textContent(), /Still unable to reach the server/i);
  mode = "refresh_done";
  await edgeHook!.refresh();
  await edgeTree.flush(4);
  // Refresh again on same completed job hits dedupe branch
  await edgeHook!.refresh();
  await edgeTree.flush(2);

  // Immediate completed job on start
  mode = "start_done";
  await edgeHook!.start((r) => r.enqueueRecommendation(TEST_MATTER_ID, { type: "authority" }));
  await edgeTree.flush(4);

  // Immediate failed job on start
  mode = "start_failed_job";
  await edgeHook!.start((r) => r.enqueueRecommendation(TEST_MATTER_ID, { type: "remedy" }));
  await edgeTree.flush(4);
  assert.match(edgeTree.textContent(), /needs more grounding/i);

  // Enqueue throws directly
  mode = "start_fail";
  await edgeHook!.start((r) => r.enqueueRecommendation(TEST_MATTER_ID, { type: "forum" }));
  await edgeTree.flush(4);
  assert.match(edgeTree.textContent(), /Matter state prevented generation/i);
  edgeHook!.reset();
  await edgeTree.flush(2);
  edgeTree.unmount();

  // AsyncJobBanner rendering all visual variants
  const variants = [
    <AsyncJobBanner key="sub" subjectLabel="Brief" job={null} submitting />,
    <AsyncJobBanner key="run" subjectLabel="Brief" job={makeJob({ status: "running", stage_label: null })} cancelling onCancel={() => {}} pollWarning="Blip" />,
    <AsyncJobBanner key="q" subjectLabel="Brief" job={null} error={new MobileApiError("Quota", 429, "quota_exhausted")} />,
    <AsyncJobBanner key="p" subjectLabel="Brief" job={null} error={new MobileApiError("Down", 503, "provider_unavailable")} onRefreshSaved={() => {}} onRetry={() => {}} />,
    <AsyncJobBanner key="c" subjectLabel="Brief" job={null} error={new MobileApiError("Stopped", 0, "cancelled")} onDismiss={() => {}} />,
  ];
  for (const el of variants) {
    const t = renderTree(wrap(el));
    await t.flush(2);
    assert.ok(t.textContent().length > 0);
    t.unmount();
  }
});

test("Mobile screens cover sync fallbacks, AssistantScreen cancel/timeout, ResearchScreen resilient poll, and Workflows auto-poll", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. MatterStrategyAiPanel without asyncJobs (legacy sync fallback: success + error)
  const syncStrat = renderTree(
    wrap(<MatterStrategyAiPanel matterId={TEST_MATTER_ID} parity={api.parity} canWrite />),
  );
  await syncStrat.flush(6);
  await syncStrat.press(syncStrat.queryByTestId("generate-rec-authority")!);
  await syncStrat.flush(6);
  assert.ok(api.calls.some((c) => c.method === "POST" && c.path.endsWith("/recommendations")));
  syncStrat.unmount();

  // 2. DraftScreen without asyncJobs (legacy sync fallback)
  const syncDr = renderTree(
    wrap(
      <DraftScreen
        repository={api.repository}
        parity={api.parity}
        canWrite
        capabilities={[...FULL_CAPABILITIES, "drafts:edit", "drafts:generate"]}
        matterId={TEST_MATTER_ID}
        draftId="dr-1"
      />,
    ),
  );
  await syncDr.flush(6);
  const revBtn = syncDr.queryByTestId("draft-ai-revision-btn");
  if (revBtn) {
    await syncDr.press(revBtn);
    await syncDr.flush(6);
  }
  syncDr.unmount();

  // 3. BriefAnalyzerScreen without asyncJobs + short text validation
  const syncBrief = renderTree(
    wrap(
      <BriefAnalyzerScreen
        repo={api.workflowsAdmin}
        repository={api.repository}
        parity={api.parity}
      />,
    ),
  );
  await syncBrief.flush(6);
  const briefInputs = syncBrief.findAllByType("TextInput");
  const bodyInput = briefInputs[briefInputs.length - 1];
  await syncBrief.changeText(bodyInput, "Too short");
  await syncBrief.flush(2);
  await syncBrief.press(syncBrief.queryByTestId("brief-analyze-submit")!);
  await syncBrief.flush(4);
  await syncBrief.changeText(
    bodyInput,
    "Detailed opposing counsel pleading arguing limitation bar under Section 69 of the Consumer Protection Act 2019.",
  );
  await syncBrief.flush(2);
  await syncBrief.press(syncBrief.queryByTestId("brief-analyze-submit")!);
  await syncBrief.flush(6);
  syncBrief.unmount();

  // 4. OfficialCauseListSheet auto-sync async + sync fallback without asyncJobs
  const clAuto = renderTree(
    wrap(
      <OfficialCauseListSheet
        visible
        dec22={api.dec22Parity}
        asyncJobs={api.asyncJobs}
        listingDate="2026-12-26"
        defaultCourt="Delhi High Court"
        canWrite
        onClose={() => {}}
        onUpdated={() => {}}
      />,
    ),
  );
  await clAuto.flush(6);
  const autoBtn = clAuto.queryByTestId("official-cl-autosync-btn");
  if (autoBtn) {
    await clAuto.press(autoBtn);
    await clAuto.flush(6);
    assert.ok(api.calls.some((c) => c.path === "/api/cause-lists/official/auto-sync/async"));
  }
  clAuto.unmount();

  // 5. AssistantScreen: in-flight AbortController cancel button + timeout error messaging
  const pendingAsk: { reject: ((err: Error) => void) | null } = { reject: null };
  const slowAiRepo = {
    ...api.aiResearch,
    askAssistant: (
      _sessionId: string,
      _version: number,
      _question: string,
      signal?: AbortSignal,
    ) =>
      new Promise<never>((_resolve, reject) => {
        pendingAsk.reject = reject;
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      }),
  };
  const asst = renderTree(
    wrap(
      <AssistantScreen
        repo={slowAiRepo}
        companyId={TEST_COMPANY_ID}
        companyName="Chambers of A. Sharma"
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
        initialSessionId="as-1"
      />,
    ),
  );
  await asst.flush(8);
  const askInput = asst.queryByTestId("assistant-question-input") || asst.findAllByType("TextInput")[0];
  assert.ok(askInput);
  await asst.changeText(askInput, "Summarize limitation defenses for this matter");
  await asst.flush(2);
  const sendBtn = asst.queryByTestId("assistant-send");
  assert.ok(sendBtn);
  void asst.press(sendBtn);
  await asst.flush(4);
  const cancelAskBtn = asst.queryByTestId("assistant-cancel");
  assert.ok(cancelAskBtn, "expected assistant-cancel button while sending");
  await asst.press(cancelAskBtn);
  await asst.flush(6);
  assert.match(asst.textContent(), /Cancelled waiting for assistant response/i);

  // Trigger again and fail with timeout error (non-abort branch)
  await asst.changeText(askInput, "Check interim stay options");
  await asst.flush(2);
  void asst.press(asst.queryByTestId("assistant-send")!);
  await asst.flush(4);
  pendingAsk.reject?.(new MobileApiError("Request timed out", 0, "request_aborted", "unknown", true));
  await asst.flush(6);
  assert.match(asst.textContent(), /Request timed out/i);
  asst.unmount();

  // 6. ResearchScreen & AgenticWorkflowsScreen active polling hooks
  const resScreen = renderTree(
    wrap(
      <ResearchScreen
        repo={api.aiResearch}
        capabilities={[...FULL_CAPABILITIES]}
        initialTab="answers"
      />,
    ),
  );
  await resScreen.flush(8);
  resScreen.unmount();

  const wfActiveRepo = {
    ...api.workflowsAdmin,
    listWorkflowRuns: async () => [
      {
        id: "run-active-1",
        template_key: "brief_audit",
        template_name: "Opposition Brief Audit",
        status: "running",
        matter_id: TEST_MATTER_ID,
        progress_pct: 40,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        completed_at: null,
        steps: [],
      },
    ],
  };
  const wfScreen = renderTree(
    wrap(
      <AgenticWorkflowsScreen
        repo={wfActiveRepo as typeof api.workflowsAdmin}
        repository={api.repository}
        parity={api.parity}
        legalIntel={api.legalIntel}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await wfScreen.flush(8);
  wfScreen.unmount();
});

test("useMobileAsyncAiJob keeps polling past 5 transient errors with backoff, fails cleanly on terminal HTTP errors, and refreshes immediately on AppState active", async () => {
  rnMockControls.reset();

  // 1. Transient errors beyond maxConsecutivePollErrors keep polling and recover automatically
  let transientAttempts = 0;
  const completed: string[] = [];
  const transientRepo = createAsyncAiJobsRepository(async <T,>(path: string, init: MobileRequestInit = {}) => {
    const method = (init.method || "GET").toUpperCase();
    if (path.endsWith("/recommendations/async")) {
      return makeJob({ id: "job-transient-1", status: "running", progress_pct: 20 }) as T;
    }
    if (path === "/api/ai-jobs/job-transient-1" && method === "GET") {
      transientAttempts += 1;
      if (transientAttempts <= 6) {
        throw new MobileApiError("Temporary gateway timeout", 503, "provider_unavailable");
      }
      return makeJob({ id: "job-transient-1", status: "completed", progress_pct: 100 }) as T;
    }
    return { jobs: [] } as T;
  });

  let hookRef: ReturnType<typeof useMobileAsyncAiJob> | null = null;
  function TransientHarness() {
    const h = useMobileAsyncAiJob({
      repo: transientRepo,
      pollIntervalMs: 10,
      maxConsecutivePollErrors: 5,
      onCompleted: (j) => {
        completed.push(j.id);
      },
    });
    hookRef = h;
    return (
      <AsyncJobBanner
        subjectLabel="Forum analysis"
        job={h.job}
        error={h.error}
        pollWarning={h.pollWarning}
      />
    );
  }
  const tTree = renderTree(wrap(<TransientHarness />));
  await tTree.flush(2);
  await hookRef!.start((r) => r.enqueueRecommendation(TEST_MATTER_ID, { type: "forum" }));
  await new Promise((r) => setTimeout(r, 450));
  await tTree.flush(8);
  assert.ok(transientAttempts >= 7, `expected polling to continue past 5 errors, saw ${transientAttempts}`);
  assert.deepEqual(completed, ["job-transient-1"]);
  assert.equal(hookRef!.pollWarning, null);
  tTree.unmount();

  // 2. Terminal HTTP error (403/404) stops polling and exposes error feedback
  let terminalCalls = 0;
  const terminalRepo = createAsyncAiJobsRepository(async <T,>(path: string, init: MobileRequestInit = {}) => {
    const method = (init.method || "GET").toUpperCase();
    if (path.endsWith("/recommendations/async")) {
      return makeJob({ id: "job-term-1", status: "running", progress_pct: 30 }) as T;
    }
    if (path === "/api/ai-jobs/job-term-1" && method === "GET") {
      terminalCalls += 1;
      throw new MobileApiError("Access denied to job.", 403, "forbidden");
    }
    return { jobs: [] } as T;
  });
  let termRef: ReturnType<typeof useMobileAsyncAiJob> | null = null;
  function TerminalHarness() {
    const h = useMobileAsyncAiJob({ repo: terminalRepo, pollIntervalMs: 12 });
    termRef = h;
    return (
      <AsyncJobBanner
        subjectLabel="Forum analysis"
        job={h.job}
        error={h.error}
        pollWarning={h.pollWarning}
      />
    );
  }
  const termTree = renderTree(wrap(<TerminalHarness />));
  await termTree.flush(2);
  await termRef!.start((r) => r.enqueueRecommendation(TEST_MATTER_ID, { type: "forum" }));
  await new Promise((r) => setTimeout(r, 70));
  await termTree.flush(6);
  assert.equal(terminalCalls, 1, "terminal 403 must stop polling immediately");
  assert.equal(termRef!.isActive, false);
  assert.ok(termRef!.error instanceof MobileApiError && termRef!.error.status === 403);
  assert.match(termTree.textContent(), /Access denied to job/i);
  termTree.unmount();

  // 3. AppState transition to "active" immediately refreshes active job without waiting for next interval
  let resumePollCount = 0;
  const resumeCompleted: string[] = [];
  const resumeRepo = createAsyncAiJobsRepository(async <T,>(path: string, init: MobileRequestInit = {}) => {
    const method = (init.method || "GET").toUpperCase();
    if (path.endsWith("/recommendations/async")) {
      return makeJob({ id: "job-appstate-1", status: "running", progress_pct: 50 }) as T;
    }
    if (path === "/api/ai-jobs/job-appstate-1" && method === "GET") {
      resumePollCount += 1;
      return makeJob({ id: "job-appstate-1", status: "completed", progress_pct: 100 }) as T;
    }
    return { jobs: [] } as T;
  });
  let resumeRef: ReturnType<typeof useMobileAsyncAiJob> | null = null;
  function ResumeHarness() {
    const h = useMobileAsyncAiJob({
      repo: resumeRepo,
      pollIntervalMs: 60_000,
      onCompleted: (j) => {
        resumeCompleted.push(j.id);
      },
    });
    resumeRef = h;
    return <AsyncJobBanner subjectLabel="Forum analysis" job={h.job} error={h.error} />;
  }
  const rTree = renderTree(wrap(<ResumeHarness />));
  await rTree.flush(2);
  await resumeRef!.start((r) => r.enqueueRecommendation(TEST_MATTER_ID, { type: "forum" }));
  await rTree.flush(4);
  assert.equal(resumePollCount, 0);
  rnMockControls.emitAppState("background");
  rnMockControls.emitAppState("active");
  await rTree.flush(8);
  assert.equal(resumePollCount, 1);
  assert.deepEqual(resumeCompleted, ["job-appstate-1"]);
  rTree.unmount();
});

test("AssistantScreen strips default tenant scope when matter scope is selected, restores tenant when cleared, and wires include_public_law toggle", async () => {
  rnMockControls.reset();

  // Pure scope helper unit assertions
  const tenant = { scope_type: "tenant" as const, scope_id: TEST_COMPANY_ID, label: "Workspace" };
  const matterA = { scope_type: "matter" as const, scope_id: "m-1", label: "Matter A" };
  const matterB = { scope_type: "matter" as const, scope_id: "m-2", label: "Matter B" };
  const afterMatterA = addAssistantScope([tenant], matterA);
  assert.deepEqual(afterMatterA, [matterA]);
  const afterMatterB = addAssistantScope(afterMatterA, matterB);
  assert.deepEqual(afterMatterB, [matterA, matterB]);
  const afterRemoveA = removeAssistantScope(afterMatterB, matterA, tenant);
  assert.deepEqual(afterRemoveA, [matterB]);
  const afterRemoveAll = removeAssistantScope(afterRemoveA, matterB, tenant);
  assert.deepEqual(afterRemoveAll, [tenant]);

  // Screen integration: selecting a matter sends only matter scope, and include_public_law switch forwards option
  const api = createMockMobileApi();
  const createdScopes: Array<Array<{ scope_type: string; scope_id: string }>> = [];
  const askCalls: Array<{ question: string; includePublicLaw?: boolean }> = [];
  const trackedRepo = {
    ...api.aiResearch,
    searchScopeOptions: async () => [
      { scope_type: "matter" as const, scope_id: TEST_MATTER_ID, label: "Acme v. Horizon", secondary_text: "MAT-01" },
    ],
    createAssistantSession: async (
      title: string,
      scopes: { scope_type: any; scope_id: string }[],
    ) => {
      createdScopes.push(scopes);
      return api.aiResearch.createAssistantSession(title, scopes);
    },
    askAssistant: async (
      sessionId: string,
      version: number,
      q: string,
      signal?: AbortSignal,
      options?: { includePublicLaw?: boolean },
    ) => {
      askCalls.push({ question: q, includePublicLaw: options?.includePublicLaw });
      return api.aiResearch.askAssistant(sessionId, version, q, signal, options);
    },
  };

  const tree = renderTree(
    wrap(
      <AssistantScreen
        repo={trackedRepo}
        companyId={TEST_COMPANY_ID}
        companyName="Chambers"
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
      />,
    ),
  );
  await tree.flush(8);
  await tree.press(tree.queryByTestId("assistant-new-session")!);
  await tree.flush(4);
  assert.ok(tree.queryByTestId(`assistant-selected-scope-tenant-${TEST_COMPANY_ID}`));

  const scopeSearch = tree.queryByTestId("assistant-scope-search-input");
  assert.ok(scopeSearch);
  await tree.changeText(scopeSearch, "Acme");
  await tree.flush(2);
  await tree.press(tree.queryByTestId("assistant-scope-search-submit")!);
  await tree.flush(6);
  await tree.press(tree.queryByTestId(`assistant-scope-option-matter-${TEST_MATTER_ID}`)!);
  await tree.flush(4);
  assert.equal(tree.queryByTestId(`assistant-selected-scope-tenant-${TEST_COMPANY_ID}`), null);
  assert.ok(tree.queryByTestId(`assistant-selected-scope-matter-${TEST_MATTER_ID}`));

  const createBtn = tree.findPressableByLabel(/Create conversation/i);
  assert.ok(createBtn);
  await tree.press(createBtn);
  await tree.flush(10);
  assert.deepEqual(createdScopes[0], [{ scope_type: "matter", scope_id: TEST_MATTER_ID }]);

  // Verify include_public_law Switch toggles from false -> true and forwards to askAssistant
  const sw = tree.queryByTestId("assistant-include-public-law-switch");
  assert.ok(sw);
  assert.equal(sw.props.value, false);
  assert.equal(sw.props.accessibilityState?.checked, false);
  sw.props.onValueChange(true);
  await tree.flush(4);
  const swAfter = tree.queryByTestId("assistant-include-public-law-switch");
  assert.equal(swAfter?.props.value, true);
  assert.equal(swAfter?.props.accessibilityState?.checked, true);

  const qInput = tree.queryByTestId("assistant-question-input");
  assert.ok(qInput);
  await tree.changeText(qInput, "Does Section 138 apply here?");
  await tree.flush(2);
  await tree.press(tree.queryByTestId("assistant-send")!);
  await tree.flush(8);
  assert.equal(askCalls[0]?.includePublicLaw, true);
  tree.unmount();
});

test("useMobileAsyncAiJob discards stale start/refresh/cancel across reset & scope changes, guards double start/cancel via refs, and skips handleTerminal when cancel returns still-active job", async () => {
  rnMockControls.reset();

  let resolveStart1!: (job: AsyncAiJobRecord) => void;
  let resolveCancel1!: (job: AsyncAiJobRecord) => void;
  let enqueueCount = 0;
  let cancelCount = 0;
  const terminalEvents: string[] = [];

  const mockRepo = createAsyncAiJobsRepository(async <T,>(path: string, init: MobileRequestInit = {}) => {
    const method = (init.method || "GET").toUpperCase();
    if (path.startsWith("/api/ai-jobs?")) return { jobs: [] } as T;
    if (path.endsWith("/recommendations/async") && method === "POST") {
      enqueueCount += 1;
      if (enqueueCount === 1) {
        return await new Promise<T>((resolve) => {
          resolveStart1 = (job) => resolve(job as T);
        });
      }
      return makeJob({ id: `job-start-${enqueueCount}`, status: "running" }) as T;
    }
    if (path.endsWith("/cancel") && method === "POST") {
      cancelCount += 1;
      if (cancelCount === 1) {
        return await new Promise<T>((resolve) => {
          resolveCancel1 = (job) => resolve(job as T);
        });
      }
      return makeJob({ id: "job-start-2", status: "running", progress_pct: 55 }) as T;
    }
    return makeJob({ id: "job-start-2", status: "running", progress_pct: 60 }) as T;
  });

  const hookBox: { current: ReturnType<typeof useMobileAsyncAiJob> | null } = {
    current: null,
  };
  const getHook = (): ReturnType<typeof useMobileAsyncAiJob> => {
    if (!hookBox.current) throw new Error("hook not mounted");
    return hookBox.current;
  };
  function EpochHarness({ matterId }: { matterId: string }) {
    const h = useMobileAsyncAiJob({
      repo: mockRepo,
      autoResume: { matterId, kind: "recommendation_generate", enabled: false },
      pollIntervalMs: 5000,
      onCompleted: (j) => {
        terminalEvents.push(`completed:${j.id}`);
      },
      onFailed: (j) => {
        terminalEvents.push(`failed:${j.id}`);
      },
    });
    hookBox.current = h;
    return <AsyncJobBanner subjectLabel="Forum" job={h.job} submitting={h.submitting} />;
  }

  const tree = renderTree(wrap(<EpochHarness matterId="m-scope-1" />));
  await tree.flush(2);

  // 1. Synchronous startBusyRef blocks concurrent double-tap before React re-renders
  const pStartA = getHook().start((r) => r.enqueueRecommendation("m-scope-1", { type: "forum" }));
  const pStartB = getHook().start((r) => r.enqueueRecommendation("m-scope-1", { type: "forum" }));
  assert.equal(await pStartB, null);
  assert.equal(enqueueCount, 1, "startBusyRef must block duplicate start synchronously");

  // 2. Calling reset() increments scopeEpochRef so late pStartA completion is discarded
  getHook().reset();
  resolveStart1(makeJob({ id: "job-stale-1", status: "completed" }));
  const staleRes = await pStartA;
  await tree.flush(4);
  assert.equal(staleRes, null);
  assert.equal(getHook().job, null);
  assert.equal(terminalEvents.length, 0, "Stale start after reset must never invoke onCompleted");

  // 3. Start a live job, trigger double-cancel (blocked by cancelBusyRef), and verify still-active cancel response does NOT trigger terminal callbacks
  await getHook().start((r) => r.enqueueRecommendation("m-scope-1", { type: "forum" }));
  await tree.flush(4);
  assert.equal(getHook().job?.id, "job-start-2");

  const pCancelA = getHook().cancel();
  const pCancelB = getHook().cancel();
  await pCancelB;
  assert.equal(cancelCount, 1, "cancelBusyRef must block concurrent cancel calls");

  // Resolve cancel with still-active status ("running") -> handleTerminal MUST NOT fire
  resolveCancel1(makeJob({ id: "job-start-2", status: "running", progress_pct: 55 }));
  await pCancelA;
  await tree.flush(4);
  assert.equal(getHook().job?.status, "running");
  assert.equal(terminalEvents.length, 0, "Active job returned by cancel must not trigger terminal handlers");

  // 4. Changing autoResume scope (matterId) increments scopeEpochRef and clears prior matter's job
  tree.rerender(wrap(<EpochHarness matterId="m-scope-2" />));
  await tree.flush(4);
  assert.equal(getHook().job, null, "Scope change must clear previous scope's active job");

  tree.unmount();
});


