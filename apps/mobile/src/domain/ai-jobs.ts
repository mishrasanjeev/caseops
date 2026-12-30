import { ContractError, object } from "./contracts.ts";
import type { AuthorizedRequest } from "./repository.ts";
import { errorStatus, isTimeoutError } from "./repository.ts";
import { MobileApiError } from "../network/http.ts";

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

export type MatterFileQaAnalysisLanguage =
  | "en"
  | "hi"
  | "mr"
  | "gu"
  | "ta"
  | "te"
  | "kn"
  | "bn";

export type OfficialCauseListAutoSyncType =
  | "daily"
  | "supplementary"
  | "advance"
  | "urgent"
  | "revised"
  | "civil"
  | "criminal";

export type AsyncAiJobRecord = {
  id: string;
  kind: AsyncAiJobKind | string;
  status: AsyncAiJobStatus;
  matter_id: string | null;
  resource_id: string | null;
  progress_stage: string | null;
  progress_pct: number;
  stage_label: string | null;
  attempt_count: number;
  deduplicated: boolean;
  result_resource_type: string | null;
  result_resource_id: string | null;
  result: Record<string, unknown> | null;
  error_http_status: number | null;
  error_code: string | null;
  error_problem_type: string | null;
  error_detail: string | null;
  created_at: string;
  started_at: string | null;
  updated_at: string;
  completed_at: string | null;
};

export type AsyncAiJobListResponse = {
  jobs: AsyncAiJobRecord[];
};

export type MobileAsyncErrorCategory =
  | "grounding"
  | "quota"
  | "timeout"
  | "conflict"
  | "provider"
  | "cancelled"
  | "unknown";

export type MobileAsyncErrorPresentation = {
  category: MobileAsyncErrorCategory;
  title: string;
  detail: string;
  showRefreshSaved: boolean;
  retryable: boolean;
};

const VALID_ASYNC_JOB_STATUSES = new Set<AsyncAiJobStatus>([
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
]);

const GENERIC_JOB_ERROR_CODES = new Set([
  "async_job_failed",
  "internal_error",
  "server_error",
]);

function optStr(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function optNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function optObj(v: unknown, label: string): Record<string, unknown> | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "object" || Array.isArray(v)) {
    throw new ContractError(label);
  }
  return v as Record<string, unknown>;
}

export function decodeAsyncAiJob(raw: unknown): AsyncAiJobRecord {
  const o = object(raw, "async AI job");
  const id = optStr(o.id);
  if (!id) throw new ContractError("async AI job id");
  const kind = optStr(o.kind);
  if (!kind) throw new ContractError("async AI job kind");
  const status = typeof o.status === "string" ? o.status : "";
  if (!VALID_ASYNC_JOB_STATUSES.has(status as AsyncAiJobStatus)) {
    throw new ContractError("async AI job status");
  }
  const pct = optNum(o.progress_pct) ?? 0;
  return {
    id,
    kind,
    status: status as AsyncAiJobStatus,
    matter_id: optStr(o.matter_id),
    resource_id: optStr(o.resource_id),
    progress_stage: optStr(o.progress_stage),
    progress_pct: Math.max(0, Math.min(100, Math.round(pct))),
    stage_label: optStr(o.stage_label),
    attempt_count: optNum(o.attempt_count) ?? 0,
    deduplicated: typeof o.deduplicated === "boolean" ? o.deduplicated : false,
    result_resource_type: optStr(o.result_resource_type),
    result_resource_id: optStr(o.result_resource_id),
    result: optObj(o.result, "async AI job result"),
    error_http_status: optNum(o.error_http_status),
    error_code: optStr(o.error_code),
    error_problem_type: optStr(o.error_problem_type),
    error_detail: optStr(o.error_detail),
    created_at: typeof o.created_at === "string" ? o.created_at : "",
    started_at: optStr(o.started_at),
    updated_at: typeof o.updated_at === "string" ? o.updated_at : "",
    completed_at: optStr(o.completed_at),
  };
}

export function decodeAsyncAiJobList(raw: unknown): AsyncAiJobListResponse {
  const o = object(raw, "async AI job list");
  if (!Array.isArray(o.jobs)) {
    throw new ContractError("async AI job list");
  }
  return {
    jobs: o.jobs.slice(0, 200).map(decodeAsyncAiJob),
  };
}

export function isActiveAsyncAiJob(
  job: Pick<AsyncAiJobRecord, "status"> | null | undefined,
): boolean {
  return job?.status === "queued" || job?.status === "running";
}

export function asyncJobToMobileError(job: AsyncAiJobRecord): MobileApiError {
  const rawCode = job.error_code?.trim() || "";
  const problemType = job.error_problem_type?.trim() || "";
  const code =
    rawCode && !GENERIC_JOB_ERROR_CODES.has(rawCode)
      ? rawCode
      : problemType || rawCode || "async_job_failed";
  const isTimedOutCode = code === "timed_out" || code === "job_timed_out";
  const httpStatus = job.error_http_status ?? (isTimedOutCode ? 504 : 500);
  const detail =
    job.error_detail?.trim() ||
    "The background operation could not be completed. Try again.";
  const timedOut = isTimedOutCode || httpStatus === 504 || httpStatus === 408;
  return new MobileApiError(detail, httpStatus, code, "rejected", timedOut);
}

export function classifyMobileAsyncError(
  error: unknown,
  subjectLabel = "Operation",
): MobileAsyncErrorPresentation {
  const status = errorStatus(error);
  const code =
    error && typeof error === "object" && typeof (error as Record<string, unknown>).code === "string"
      ? String((error as Record<string, unknown>).code)
      : "";
  const message =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : "The operation could not be completed. Try again.";
  const lower = message.toLowerCase();

  if (code === "cancelled") {
    return {
      category: "cancelled",
      title: `${subjectLabel} cancelled`,
      detail: message,
      showRefreshSaved: false,
      retryable: true,
    };
  }
  if (isTimeoutError(error) || code === "timed_out" || code === "job_timed_out") {
    return {
      category: "timeout",
      title: `${subjectLabel} timed out`,
      detail:
        "The server did not finish responding in time. Refresh saved results first to check if it already completed before retrying.",
      showRefreshSaved: true,
      retryable: true,
    };
  }
  if (
    status === 429 ||
    code === "quota_exhausted" ||
    code === "rate_limited" ||
    code === "llm_quota_exhausted" ||
    lower.includes("quota")
  ) {
    return {
      category: "quota",
      title: "AI quota limit reached",
      detail: message,
      showRefreshSaved: false,
      retryable: false,
    };
  }
  if (status === 422 || code === "needs_grounding" || code === "unsafe_output") {
    return {
      category: "grounding",
      title: `${subjectLabel} needs more grounding`,
      detail: message,
      showRefreshSaved: false,
      retryable: true,
    };
  }
  if (status === 409 || code === "conflict") {
    return {
      category: "conflict",
      title: "Matter state prevented generation",
      detail: message,
      showRefreshSaved: true,
      retryable: false,
    };
  }
  if (status === 502 || status === 503 || code === "provider_unavailable") {
    return {
      category: "provider",
      title: "Service temporarily unavailable",
      detail: message,
      showRefreshSaved: true,
      retryable: true,
    };
  }
  return {
    category: "unknown",
    title: `${subjectLabel} could not complete`,
    detail: message,
    showRefreshSaved: true,
    retryable: true,
  };
}

export function createAsyncAiJobsRepository(request: AuthorizedRequest) {
  return {
    async listJobs(
      params: {
        matterId?: string;
        kind?: AsyncAiJobKind;
        resourceId?: string;
        activeOnly?: boolean;
        limit?: number;
      } = {},
      signal?: AbortSignal,
    ): Promise<AsyncAiJobListResponse> {
      const qs = new URLSearchParams();
      if (params.matterId) qs.set("matter_id", params.matterId);
      if (params.kind) qs.set("kind", params.kind);
      if (params.resourceId) qs.set("resource_id", params.resourceId);
      if (params.activeOnly) qs.set("active_only", "true");
      if (params.limit) qs.set("limit", String(params.limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return decodeAsyncAiJobList(
        await request<unknown>(`/api/ai-jobs${suffix}`, { signal }),
      );
    },

    async getJob(jobId: string, signal?: AbortSignal): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/ai-jobs/${encodeURIComponent(jobId)}`,
          { signal },
        ),
      );
    },

    async cancelJob(jobId: string): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/ai-jobs/${encodeURIComponent(jobId)}/cancel`,
          { method: "POST" },
        ),
      );
    },

    async enqueueRecommendation(
      matterId: string,
      payload: {
        type:
          | "forum"
          | "authority"
          | "remedy"
          | "next_best_action"
          | "litigation_strategy";
        recommendation_context?: string;
        custom_goal?: string;
        lawyer_thinking?: string;
      },
    ): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/recommendations/async`,
          {
            method: "POST",
            body: JSON.stringify(payload),
          },
        ),
      );
    },

    async enqueueDraftGenerate(
      matterId: string,
      draftId: string,
      payload: {
        focus_note?: string | null;
        template_key?: string | null;
        court_profile?: string | null;
      } = {},
    ): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/drafts/${encodeURIComponent(draftId)}/generate/async`,
          {
            method: "POST",
            body: JSON.stringify(payload),
          },
        ),
      );
    },

    async enqueueHearingPack(
      matterId: string,
      hearingId: string,
    ): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/hearings/${encodeURIComponent(hearingId)}/pack/async`,
          { method: "POST" },
        ),
      );
    },

    async enqueueMatterFileQa(
      matterId: string,
      payload: {
        question: string;
        document_type_filter?: string[] | null;
        answer_mode?:
          | "direct"
          | "summary"
          | "sections"
          | "allegations"
          | "evidence"
          | "chronology"
          | "gaps";
        analysis_language?: MatterFileQaAnalysisLanguage;
        limit?: number;
      },
    ): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/ai/matters/${encodeURIComponent(matterId)}/file-qa/async`,
          {
            method: "POST",
            body: JSON.stringify(payload),
          },
        ),
      );
    },

    async enqueueContractClausesExtract(
      contractId: string,
      payload?: {
        first_party_name: string;
        second_party_name: string;
        first_party_aliases?: string[];
        second_party_aliases?: string[];
        represented_party: "first" | "second";
      },
    ): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/ai/contracts/${encodeURIComponent(contractId)}/clauses/extract/async`,
          {
            method: "POST",
            ...(payload ? { body: JSON.stringify(payload) } : {}),
          },
        ),
      );
    },

    async enqueueContractObligationsExtract(
      contractId: string,
    ): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/ai/contracts/${encodeURIComponent(contractId)}/obligations/extract/async`,
          { method: "POST" },
        ),
      );
    },

    async enqueueContractPlaybookCompare(
      contractId: string,
    ): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/ai/contracts/${encodeURIComponent(contractId)}/playbook/compare/async`,
          { method: "POST" },
        ),
      );
    },

    async enqueueBriefAnalysis(payload: {
      title?: string;
      brief_text: string;
      court_name?: string;
      matter_id?: string | null;
      forum_level?: string | null;
    }): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          "/api/research/brief-analysis/analyze/async",
          {
            method: "POST",
            body: JSON.stringify(payload),
          },
        ),
      );
    },

    async enqueueMatterSummaryRegenerate(
      matterId: string,
    ): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/summary/regenerate/async`,
          { method: "POST" },
        ),
      );
    },

    async enqueueOfficialCauseListAutoSync(payload: {
      listing_date?: string | null;
      court_name?: string | null;
      list_type?: OfficialCauseListAutoSyncType;
      include_supplementary?: boolean;
      include_ecourtsindia_batch?: boolean;
      include_public_feeds?: boolean;
      notify_portal_clients?: boolean;
    } = {}): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          "/api/cause-lists/official/auto-sync/async",
          {
            method: "POST",
            body: JSON.stringify(payload),
          },
        ),
      );
    },

    async enqueueOfficialCauseListSync(payload: {
      court_name: string;
      bench_name?: string;
      listing_date: string;
      list_type?: OfficialCauseListAutoSyncType | string;
    }): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>("/api/cause-lists/official/sync/async", {
          method: "POST",
          body: JSON.stringify(payload),
        }),
      );
    },

    async enqueueIpOfficialFeedsSync(payload: {
      include_well_known_tm?: boolean;
      include_gi_register?: boolean;
      include_gi_journal?: boolean;
      force?: boolean;
    } = {}): Promise<AsyncAiJobRecord> {
      return decodeAsyncAiJob(
        await request<unknown>(
          "/api/ip/registry/sync-official-feeds/async",
          {
            method: "POST",
            body: JSON.stringify(payload),
          },
        ),
      );
    },

    async enqueueBulkOrderImport(
      bookmarkId: string,
      payload?: { update_ids?: string[] | null },
      retryJobId?: string,
    ): Promise<AsyncAiJobRecord> {
      const qs = retryJobId
        ? `?retry_job_id=${encodeURIComponent(retryJobId)}`
        : "";
      return decodeAsyncAiJob(
        await request<unknown>(
          `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import/async${qs}`,
          {
            method: "POST",
            ...(payload ? { body: JSON.stringify(payload) } : {}),
          },
        ),
      );
    },
  };
}

export type AsyncAiJobsRepository = ReturnType<
  typeof createAsyncAiJobsRepository
>;
