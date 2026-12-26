import { apiRequest } from "./client";
import { ApiError } from "./config";

export type AsyncAiJobKind =
  | "recommendation_generate"
  | "draft_generate"
  | "hearing_pack_generate"
  | "matter_file_qa"
  | "contract_clauses_extract"
  | "contract_obligations_extract"
  | "contract_playbook_compare"
  | "brief_analysis"
  | "matter_summary_regenerate"
  | "official_cause_list_sync"
  | "ip_official_feeds_sync"
  | "legal_update_source_sync"
  | "bulk_order_import";

export type AsyncAiJobStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type AsyncAiJobRecord = {
  id: string;
  company_id: string;
  matter_id: string | null;
  created_by_membership_id: string | null;
  kind: AsyncAiJobKind;
  resource_id: string | null;
  status: AsyncAiJobStatus;
  progress_stage: string;
  progress_pct: number;
  stage_label: string;
  result_resource_type: string | null;
  result_resource_id: string | null;
  result: Record<string, unknown> | null;
  error_http_status: number | null;
  error_code: string | null;
  error_problem_type: string | null;
  error_detail: string | null;
  attempt_count: number;
  deduplicated: boolean;
  created_at: string;
  started_at: string | null;
  updated_at: string;
  completed_at: string | null;
};

export type AsyncAiJobListResponse = {
  jobs: AsyncAiJobRecord[];
};

const JOB_POLL_TIMEOUT_MS = 20_000;
const JOB_ENQUEUE_TIMEOUT_MS = 30_000;
const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_MAX_WAIT_MS = 10 * 60 * 1000; // 10 min matching Cloud Run Job 600s envelope
const MAX_CONSECUTIVE_POLL_ERRORS = 5;

export function listAsyncAiJobs(params?: {
  matterId?: string | null;
  kind?: AsyncAiJobKind | null;
  resourceId?: string | null;
  activeOnly?: boolean;
  limit?: number;
  signal?: AbortSignal;
}): Promise<AsyncAiJobListResponse> {
  const qs = new URLSearchParams();
  if (params?.matterId) qs.set("matter_id", params.matterId);
  if (params?.kind) qs.set("kind", params.kind);
  if (params?.resourceId) qs.set("resource_id", params.resourceId);
  if (params?.activeOnly) qs.set("active_only", "true");
  if (params?.limit) qs.set("limit", String(params.limit));
  const query = qs.toString();
  return apiRequest<AsyncAiJobListResponse>(
    `/api/ai-jobs${query ? `?${query}` : ""}`,
    {
      method: "GET",
      signal: params?.signal,
      timeoutMs: JOB_POLL_TIMEOUT_MS,
    },
  );
}

export function getAsyncAiJob(
  jobId: string,
  options?: { signal?: AbortSignal },
): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/ai-jobs/${encodeURIComponent(jobId)}`,
    {
      method: "GET",
      signal: options?.signal,
      timeoutMs: JOB_POLL_TIMEOUT_MS,
    },
  );
}

export function cancelAsyncAiJob(jobId: string): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/ai-jobs/${encodeURIComponent(jobId)}/cancel`,
    {
      method: "POST",
      timeoutMs: JOB_POLL_TIMEOUT_MS,
    },
  );
}

export function enqueueRecommendationJob(input: {
  matterId: string;
  type: string;
  recommendationContext?: string | null;
  customGoal?: string | null;
  lawyerThinking?: string | null;
}): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/matters/${encodeURIComponent(input.matterId)}/recommendations/async`,
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
      body: {
        type: input.type,
        recommendation_context: input.recommendationContext ?? null,
        custom_goal: input.customGoal ?? null,
        lawyer_thinking: input.lawyerThinking ?? null,
      },
    },
  );
}

export function enqueueDraftGenerateJob(input: {
  matterId: string;
  draftId: string;
  focusNote?: string | null;
  templateKey?: string | null;
  courtProfile?: string | null;
}): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/matters/${encodeURIComponent(input.matterId)}/drafts/${encodeURIComponent(input.draftId)}/generate/async`,
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
      body: {
        focus_note: input.focusNote ?? null,
        template_key: input.templateKey ?? null,
        court_profile: input.courtProfile ?? null,
      },
    },
  );
}

export function enqueueHearingPackJob(input: {
  matterId: string;
  hearingId: string;
}): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/matters/${encodeURIComponent(input.matterId)}/hearings/${encodeURIComponent(input.hearingId)}/pack/async`,
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
    },
  );
}

export function enqueueMatterFileQaJob(input: {
  matterId: string;
  question: string;
  documentTypeFilter?: string[] | null;
  answerMode?: string;
  analysisLanguage?: string;
  limit?: number;
}): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/ai/matters/${encodeURIComponent(input.matterId)}/file-qa/async`,
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
      body: {
        question: input.question,
        ...(input.documentTypeFilter ? { document_type_filter: input.documentTypeFilter } : {}),
        ...(input.answerMode ? { answer_mode: input.answerMode } : {}),
        ...(input.analysisLanguage ? { analysis_language: input.analysisLanguage } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      },
    },
  );
}

export function enqueueContractClausesJob(input: {
  contractId: string;
  partyRequest?: {
    first_party_name: string;
    second_party_name: string;
    first_party_aliases?: string[];
    second_party_aliases?: string[];
    represented_party: "first" | "second";
  } | null;
}): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/ai/contracts/${encodeURIComponent(input.contractId)}/clauses/extract/async`,
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
      body: input.partyRequest ?? undefined,
    },
  );
}

export function enqueueContractObligationsJob(input: {
  contractId: string;
}): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/ai/contracts/${encodeURIComponent(input.contractId)}/obligations/extract/async`,
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
    },
  );
}

export function enqueueContractPlaybookCompareJob(input: {
  contractId: string;
}): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/ai/contracts/${encodeURIComponent(input.contractId)}/playbook/compare/async`,
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
    },
  );
}

export function enqueueBriefAnalysisJob(
  payload: Record<string, unknown>,
): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    "/api/research/brief-analysis/analyze/async",
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
      body: payload,
    },
  );
}

export function enqueueMatterSummaryRegenerateJob(
  matterId: string,
): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/matters/${encodeURIComponent(matterId)}/summary/regenerate/async`,
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
    },
  );
}

export function enqueueOfficialCauseListAutoSyncJob(
  payload: Record<string, unknown>,
): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    "/api/cause-lists/official/auto-sync/async",
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
      body: payload,
    },
  );
}

export function enqueueOfficialCauseListSyncJob(
  payload: Record<string, unknown>,
): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    "/api/cause-lists/official/sync/async",
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
      body: payload,
    },
  );
}

export function enqueueIpOfficialFeedsSyncJob(
  payload: Record<string, unknown>,
): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    "/api/ip/registry/sync-official-feeds/async",
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
      body: payload,
    },
  );
}

export function enqueueLegalUpdateSourceSyncJob(
  sourceKey: string,
  limit = 25,
): Promise<AsyncAiJobRecord> {
  return apiRequest<AsyncAiJobRecord>(
    `/api/statutes/legal-updates/sources/${encodeURIComponent(sourceKey)}/sync/async?limit=${encodeURIComponent(String(limit))}`,
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
    },
  );
}

export function enqueueBulkOrderImportJob(
  bookmarkId: string,
  options?: { updateIds?: string[]; retryJobId?: string | null },
): Promise<AsyncAiJobRecord> {
  const qs = options?.retryJobId
    ? `?retry_job_id=${encodeURIComponent(options.retryJobId)}`
    : "";
  return apiRequest<AsyncAiJobRecord>(
    `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import/async${qs}`,
    {
      method: "POST",
      timeoutMs: JOB_ENQUEUE_TIMEOUT_MS,
      body:
        options?.updateIds && options.updateIds.length > 0
          ? { update_ids: options.updateIds }
          : undefined,
    },
  );
}

export function asyncJobToError(job: AsyncAiJobRecord): ApiError {
  if (job.status === "cancelled") {
    return new ApiError(
      499,
      job.error_detail || "Operation was cancelled.",
      job,
      "cancelled",
    );
  }
  const status = job.error_http_status ?? 500;
  const problemType = job.error_problem_type ?? job.error_code ?? null;
  const detail =
    job.error_detail ||
    (problemType === "timed_out"
      ? "The background task exceeded its processing window. Refresh to check whether results were saved before retrying."
      : "The background task could not be completed.");
  return new ApiError(status, detail, job, problemType);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function pollAsyncAiJobToCompletion<TResult = Record<string, unknown>>(
  initialJob: AsyncAiJobRecord,
  options?: {
    onProgress?: (job: AsyncAiJobRecord) => void;
    signal?: AbortSignal;
    pollIntervalMs?: number;
    maxWaitMs?: number;
    cancelOnAbort?: boolean;
  },
): Promise<{ job: AsyncAiJobRecord; result: TResult }> {
  const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const maxWaitMs = options?.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const startedAt = Date.now();
  let current = initialJob;
  let consecutiveErrors = 0;

  options?.onProgress?.(current);

  while (current.status === "queued" || current.status === "running") {
    if (options?.signal?.aborted) {
      if (options.cancelOnAbort) {
        await cancelAsyncAiJob(current.id).catch(() => undefined);
      }
      throw new DOMException("Aborted", "AbortError");
    }
    if (Date.now() - startedAt > maxWaitMs) {
      throw new ApiError(
        504,
        "The background job is still running on the server. Refresh this page shortly to see the saved result.",
        current,
        "timed_out",
      );
    }
    await sleep(pollIntervalMs, options?.signal);
    try {
      current = await getAsyncAiJob(current.id, { signal: options?.signal });
      consecutiveErrors = 0;
      options?.onProgress?.(current);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        if (options?.cancelOnAbort) {
          await cancelAsyncAiJob(current.id).catch(() => undefined);
        }
        throw err;
      }
      consecutiveErrors += 1;
      if (consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
        throw err;
      }
    }
  }

  if (current.status === "completed") {
    return {
      job: current,
      result: (current.result ?? {}) as TResult,
    };
  }
  throw asyncJobToError(current);
}
