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

export function isActiveAsyncAiJob(
  job: Pick<AsyncAiJobRecord, "status"> | null | undefined,
): boolean {
  return job?.status === "queued" || job?.status === "running";
}

export function asyncJobToMobileError(job: AsyncAiJobRecord): MobileApiError {
  const httpStatus = job.error_http_status ?? (job.error_code === "timed_out" ? 504 : 500);
  const code = job.error_code || "async_job_failed";
  const detail =
    job.error_detail?.trim() ||
    "The background operation could not be completed. Try again.";
  const timedOut = code === "timed_out" || httpStatus === 504 || httpStatus === 408;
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
  if (isTimeoutError(error) || code === "timed_out") {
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
      return request<AsyncAiJobListResponse>(`/api/ai-jobs${suffix}`, { signal });
    },

    async getJob(jobId: string, signal?: AbortSignal): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>(
        `/api/ai-jobs/${encodeURIComponent(jobId)}`,
        { signal },
      );
    },

    async cancelJob(jobId: string): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>(
        `/api/ai-jobs/${encodeURIComponent(jobId)}/cancel`,
        { method: "POST" },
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
      return request<AsyncAiJobRecord>(
        `/api/matters/${encodeURIComponent(matterId)}/recommendations/async`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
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
      return request<AsyncAiJobRecord>(
        `/api/matters/${encodeURIComponent(matterId)}/drafts/${encodeURIComponent(draftId)}/generate/async`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
    },

    async enqueueHearingPack(
      matterId: string,
      hearingId: string,
    ): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>(
        `/api/matters/${encodeURIComponent(matterId)}/hearings/${encodeURIComponent(hearingId)}/pack/async`,
        { method: "POST" },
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
        analysis_language?: "en" | "hi";
        limit?: number;
      },
    ): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>(
        `/api/ai/matters/${encodeURIComponent(matterId)}/file-qa/async`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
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
      return request<AsyncAiJobRecord>(
        `/api/ai/contracts/${encodeURIComponent(contractId)}/clauses/extract/async`,
        {
          method: "POST",
          ...(payload ? { body: JSON.stringify(payload) } : {}),
        },
      );
    },

    async enqueueContractObligationsExtract(
      contractId: string,
    ): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>(
        `/api/ai/contracts/${encodeURIComponent(contractId)}/obligations/extract/async`,
        { method: "POST" },
      );
    },

    async enqueueContractPlaybookCompare(
      contractId: string,
    ): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>(
        `/api/ai/contracts/${encodeURIComponent(contractId)}/playbook/compare/async`,
        { method: "POST" },
      );
    },

    async enqueueBriefAnalysis(payload: {
      title?: string;
      brief_text: string;
      court_name?: string;
      matter_id?: string | null;
      forum_level?: string | null;
    }): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>(
        "/api/research/brief-analysis/analyze/async",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
    },

    async enqueueMatterSummaryRegenerate(
      matterId: string,
    ): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>(
        `/api/matters/${encodeURIComponent(matterId)}/summary/regenerate/async`,
        { method: "POST" },
      );
    },

    async enqueueOfficialCauseListAutoSync(payload: {
      listing_date: string;
      list_type?: "daily" | "supplementary" | "weekly" | "advance" | "mentioning";
      include_supplementary?: boolean;
      include_ecourtsindia_batch?: boolean;
      include_public_feeds?: boolean;
      notify_portal_clients?: boolean;
    }): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>(
        "/api/cause-lists/official/auto-sync/async",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
    },

    async enqueueOfficialCauseListSync(payload: {
      court_name: string;
      bench_name?: string;
      listing_date: string;
      list_type?: string;
    }): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>("/api/cause-lists/official/sync/async", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },

    async enqueueIpOfficialFeedsSync(payload: {
      include_well_known_tm?: boolean;
      include_gi_register?: boolean;
      include_gi_journal?: boolean;
      force?: boolean;
    } = {}): Promise<AsyncAiJobRecord> {
      return request<AsyncAiJobRecord>(
        "/api/ip/registry/sync-official-feeds/async",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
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
      return request<AsyncAiJobRecord>(
        `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import/async${qs}`,
        {
          method: "POST",
          ...(payload ? { body: JSON.stringify(payload) } : {}),
        },
      );
    },
  };
}

export type AsyncAiJobsRepository = ReturnType<
  typeof createAsyncAiJobsRepository
>;
