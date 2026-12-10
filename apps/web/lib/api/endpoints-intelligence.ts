import { apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { affidavitIntelligenceResponse, type AffidavitIntelligenceResponse, type DecisionKind, hearingCoachReportResponse, type HearingCoachReportResponse, hearingCoachStatusResponse, type HearingCoachStatusResponse, legalKnowledgeGraphResponse, type LegalKnowledgeGraphResponse, type LitigationIntelligenceReviewAction, type LitigationIntelligenceReviewItem, litigationIntelligenceReviewMutationResponse, type LitigationIntelligenceReviewMutationResponse, litigationIntelligenceReviewResponse, type LitigationIntelligenceReviewResponse, type MatterFileQAAnalysisLanguage, type MatterFileQAAnswerMode, matterFileQAExportNoteResponse, type MatterFileQAExportNoteResponse, matterFileQAHistoryResponse, type MatterFileQAHistoryResponse, matterFileQAResponse, type MatterFileQAResponse, matterStrategyEntry, type MatterStrategyEntry, matterStrategyEntryList, type MatterStrategyEntryList, type MatterStrategyEntryStatus, type MatterStrategyEntryType, mockHearingListResponse, type MockHearingListResponse, mockHearingReadinessResponse, type MockHearingReadinessResponse, mockHearingSession, type MockHearingSession, predictiveIntelligenceResponse, type PredictiveIntelligenceResponse, proceedingIntelligenceResponse, type ProceedingIntelligenceResponse, recommendation, type Recommendation, recommendationList, type RecommendationList, type RecommendationObjectiveContext, type RecommendationType } from "./schemas-intelligence";

export async function askMatterFileQuestion(input: {
  matterId: string;
  question: string;
  answerMode?: MatterFileQAAnswerMode;
  analysisLanguage?: MatterFileQAAnalysisLanguage;
  documentTypeFilter?: string[] | null;
  limit?: number;
}): Promise<MatterFileQAResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(`/api/ai/matters/${matterId}/file-qa`, {
    method: "POST",
    body: {
      question: input.question,
      answer_mode: input.answerMode ?? "direct",
      analysis_language: input.analysisLanguage ?? "en",
      document_type_filter: input.documentTypeFilter ?? null,
      limit: input.limit ?? 8,
    },
  });
  return matterFileQAResponse.parse(data);
}

export async function fetchMatterFileQAHistory(input: {
  matterId: string;
}, options?: EndpointRequestOptions): Promise<MatterFileQAHistoryResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiGetRequest<unknown>(`/api/ai/matters/${matterId}/file-qa/history`, options);
  return matterFileQAHistoryResponse.parse(data);
}

export async function exportMatterFileQANote(input: {
  matterId: string;
  entryId: string;
}): Promise<MatterFileQAExportNoteResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const entryId = encodeURIComponent(input.entryId);
  const data = await apiRequest<unknown>(
    `/api/ai/matters/${matterId}/file-qa/${entryId}/export-note`,
    { method: "POST" },
  );
  return matterFileQAExportNoteResponse.parse(data);
}

export async function fetchProceedingIntelligence(input: {
  matterId: string;
}, options?: EndpointRequestOptions): Promise<ProceedingIntelligenceResponse> {
  const data = await apiGetRequest<unknown>(
    `/api/matters/${input.matterId}/proceeding-intelligence`, options,
  );
  return proceedingIntelligenceResponse.parse(data);
}

export async function fetchLitigationIntelligenceReview(input: {
  matterId: string;
}, options?: EndpointRequestOptions): Promise<LitigationIntelligenceReviewResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiGetRequest<unknown>(
    `/api/matters/${matterId}/litigation-intelligence/review`, options,
  );
  return litigationIntelligenceReviewResponse.parse(data);
}

export async function mutateLitigationIntelligenceReviewItem(input: {
  matterId: string;
  itemId: string;
  itemType: LitigationIntelligenceReviewItem["item_type"];
  action: LitigationIntelligenceReviewAction;
  note?: string | null;
}): Promise<LitigationIntelligenceReviewMutationResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/litigation-intelligence/review/actions`,
    {
      method: "POST",
      body: {
        item_id: input.itemId,
        item_type: input.itemType,
        action: input.action,
        note: input.note ?? null,
      },
    },
  );
  return litigationIntelligenceReviewMutationResponse.parse(data);
}

export async function fetchLegalKnowledgeGraph(input: {
  matterId: string;
}, options?: EndpointRequestOptions): Promise<LegalKnowledgeGraphResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiGetRequest<unknown>(
    `/api/matters/${matterId}/legal-knowledge-graph`, options,
  );
  return legalKnowledgeGraphResponse.parse(data);
}

export async function materializeLegalKnowledgeGraph(input: {
  matterId: string;
}): Promise<LegalKnowledgeGraphResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/legal-knowledge-graph/materialize`,
    { method: "POST", body: {} },
  );
  return legalKnowledgeGraphResponse.parse(data);
}

export async function fetchAffidavitIntelligence(input: {
  matterId: string;
}, options?: EndpointRequestOptions): Promise<AffidavitIntelligenceResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiGetRequest<unknown>(
    `/api/matters/${matterId}/affidavit-intelligence`, options,
  );
  return affidavitIntelligenceResponse.parse(data);
}

export async function analyzeAffidavitIntelligence(input: {
  matterId: string;
  attachmentId: string;
}): Promise<AffidavitIntelligenceResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const attachmentId = encodeURIComponent(input.attachmentId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/attachments/${attachmentId}/affidavit-intelligence/analyze`,
    { method: "POST", body: {} },
  );
  return affidavitIntelligenceResponse.parse(data);
}

export async function fetchMockHearings(input: {
  matterId: string;
}, options?: EndpointRequestOptions): Promise<MockHearingListResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiGetRequest<unknown>(`/api/matters/${matterId}/mock-hearings`, options);
  return mockHearingListResponse.parse(data);
}

export async function fetchMockHearingReadiness(input: {
  matterId: string;
}, options?: EndpointRequestOptions): Promise<MockHearingReadinessResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiGetRequest<unknown>(`/api/matters/${matterId}/mock-hearing-readiness`, options);
  return mockHearingReadinessResponse.parse(data);
}

export async function startMockHearing(input: {
  matterId: string;
  mode?: "client_preparation" | "counsel_practice" | "witness_preparation";
  participantLabel?: string | null;
  maxQuestions?: number;
}): Promise<MockHearingSession> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiRequest<unknown>(`/api/matters/${matterId}/mock-hearings`, {
    method: "POST",
    body: {
      mode: input.mode ?? "client_preparation",
      participant_label: input.participantLabel ?? null,
      max_questions: input.maxQuestions ?? 8,
    },
  });
  return mockHearingSession.parse(data);
}

export async function submitMockHearingResponse(input: {
  matterId: string;
  sessionId: string;
  questionId?: string | null;
  responseText: string;
  elapsedSeconds?: number | null;
}): Promise<MockHearingSession> {
  const matterId = encodeURIComponent(input.matterId);
  const sessionId = encodeURIComponent(input.sessionId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/mock-hearings/${sessionId}/responses`,
    {
      method: "POST",
      body: {
        question_id: input.questionId ?? null,
        response_text: input.responseText,
        elapsed_seconds: input.elapsedSeconds ?? null,
      },
    },
  );
  return mockHearingSession.parse(data);
}

export async function completeMockHearing(input: {
  matterId: string;
  sessionId: string;
}): Promise<MockHearingSession> {
  const matterId = encodeURIComponent(input.matterId);
  const sessionId = encodeURIComponent(input.sessionId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/mock-hearings/${sessionId}/complete`,
    { method: "POST", body: {} },
  );
  return mockHearingSession.parse(data);
}

export async function fetchHearingCoach(input: {
  matterId: string;
}, options?: EndpointRequestOptions): Promise<HearingCoachStatusResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const data = await apiGetRequest<unknown>(`/api/matters/${matterId}/hearing-coach`, options);
  return hearingCoachStatusResponse.parse(data);
}

export async function generateHearingCoach(input: {
  matterId: string;
  sessionId: string;
  acknowledged: boolean;
}): Promise<HearingCoachReportResponse> {
  const matterId = encodeURIComponent(input.matterId);
  const sessionId = encodeURIComponent(input.sessionId);
  const data = await apiRequest<unknown>(
    `/api/matters/${matterId}/mock-hearings/${sessionId}/coach`,
    {
      method: "POST",
      body: {
        acknowledged: input.acknowledged,
      },
    },
  );
  return hearingCoachReportResponse.parse(data);
}

// BAAD-001 slice 4 (Sprint P5, 2026-04-25). Bench strategy context
// for the appeal-drafting flow. Read-only; auth + tenancy gated by
// the matters route. Used by the BenchContextCard component on the
// drafting stepper.
export type BenchContextJudgeCandidate = {
  judge_id: string;
  full_name: string;
  structured_authority_count: number;
  fallback_authority_count: number;
};

export type BenchContextCitableAuthority = {
  id: string;
  title: string;
  decision_date: string | null;
  case_reference: string | null;
  neutral_citation: string | null;
  bench_name: string | null;
  forum_level: string | null;
  structured_match: boolean;
};

export type BenchContextPracticeAreaPattern = {
  area: string;
  authority_count: number;
  sample_authority_ids: string[];
};

export type BenchContextRecurringTest = {
  phrase: string;
  occurrences: number;
  sample_authority_ids: string[];
};

export type BenchContextCitedAuthority = {
  citation: string;
  occurrences: number;
};

export type BenchSpecificAuthority = {
  id: string;
  title: string;
  decision_date: string | null;
  case_reference: string | null;
  neutral_citation: string | null;
  bench_name: string | null;
  forum_level: string | null;
  matched_judge_ids: string[];
  // 'practice_area' = selected because it matches the matter's
  // practice area (advocate-bias positive selection per PRD §2.1).
  // 'general' = on-bench but not specifically aligned.
  relevance: "practice_area" | "general";
};

export type BenchStrategyContext = {
  matter_id: string;
  court_name: string | null;
  structured_match_coverage_percent: number;
  context_quality: "none" | "low" | "medium" | "high";
  judge_candidates: BenchContextJudgeCandidate[];
  similar_authorities: BenchContextCitableAuthority[];
  practice_area_patterns: BenchContextPracticeAreaPattern[];
  recurring_tests: BenchContextRecurringTest[];
  authorities_frequently_cited: BenchContextCitedAuthority[];
  drafting_cautions: string[];
  unsupported_gaps: string[];
  // Slice C (MOD-TS-001-D, 2026-04-25). Bench-specific block.
  // Empty when no upcoming listing exists OR the listing's bench
  // hasn't been resolved (judges_json IS NULL).
  bench_specific_authorities?: BenchSpecificAuthority[];
  bench_specific_limitation_note?: string | null;
  next_listing_id?: string | null;
  // PG-107 (2026-05-01). Tenant policy gate.
  mode?: "evidence_only" | "predictive";
  disclaimer?: string | null;
  // PG-107 v2 (2026-05-01). Descriptive stats; only when predictive
  // mode + sample_size ≥5.
  predictive_summary?: {
    sample_size: number;
    favorable_count: number;
    adverse_count: number;
    neutral_count: number;
    top_outcome_label: string | null;
    practice_area_key: string;
  } | null;
};

export async function fetchBenchStrategyContext(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<BenchStrategyContext> {
  return apiGetRequest<BenchStrategyContext>(
    `/api/matters/${matterId}/bench-strategy-context`, options,
  );
}

// MOD-TS-018 (2026-04-26). Bench-Strategy Phase 4 panel.
// Surfaces L-A/L-B/L-C analysis layers as a tenant-scoped read.
// Citation-grounded view first; predictive surfaces (judge tendencies)
// land when L-E (outcome classification) ships.

export type BenchStrategyAuthority = {
  authority_id: string;
  title: string | null;
  citation_count: number;
  last_year: number | null;
  sample_judgment_id: string | null;
};

export type BenchStrategyStatute = {
  statute_section_id: string;
  statute_id: string;
  section_number: string;
  section_label: string | null;
  citation_count: number;
  last_year: number | null;
  sample_judgment_id: string | null;
};

export type BenchStrategy = {
  matter_id: string;
  bench_judge_ids: string[];
  total_decisions_indexed: number;
  evidence_quality: "strong" | "partial" | "weak" | "insufficient" | string;
  top_authorities: BenchStrategyAuthority[];
  top_statute_sections: BenchStrategyStatute[];
  disclaimer: string;
};

export async function fetchBenchStrategy(
  matterId: string,
  opts?: { authorityLimit?: number; statuteLimit?: number; signal?: AbortSignal },
): Promise<BenchStrategy> {
  const params = new URLSearchParams();
  if (opts?.authorityLimit) params.set("authority_limit", String(opts.authorityLimit));
  if (opts?.statuteLimit) params.set("statute_limit", String(opts.statuteLimit));
  const qs = params.toString();
  return apiRequest<BenchStrategy>(
    `/api/matters/${matterId}/bench-strategy${qs ? `?${qs}` : ""}`,
    { signal: opts?.signal },
  );
}

export async function fetchPredictiveIntelligence(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<PredictiveIntelligenceResponse> {
  const data = await apiGetRequest<unknown>(
    `/api/matters/${matterId}/predictive-intelligence`, options,
  );
  return predictiveIntelligenceResponse.parse(data);
}

// MOD-TS-001-A (Sprint P, 2026-04-25). Appeal Strength Analyzer.
// Per-ground argument-completeness analysis on an appeal_memorandum
// draft. Frame: argument completeness, NOT outcome prediction.

export type AppealStrengthAuthorityRef = {
  citation: string;
  resolved_authority_id: string | null;
  title: string | null;
  forum_level: string | null;
  strength_label: "binding" | "peer" | "persuasive" | "unknown";
};

export type AppealStrengthGround = {
  ordinal: number;
  summary: string;
  citation_coverage: "supported" | "partial" | "uncited";
  supporting_authorities: AppealStrengthAuthorityRef[];
  bench_history_match_count: number;
  suggestions: string[];
};

export type AppealStrengthReport = {
  matter_id: string;
  draft_id: string | null;
  overall_strength: "strong" | "moderate" | "weak";
  bench_context_quality: "none" | "low" | "medium" | "high";
  has_draft: boolean;
  ground_assessments: AppealStrengthGround[];
  weak_evidence_paths: string[];
  recommended_edits: string[];
  // PG-107 (2026-05-01). Tenant policy gate.
  mode?: "evidence_only" | "predictive";
  disclaimer?: string | null;
};

export async function fetchAppealStrength(
  matterId: string,
  draftId?: string,
  options?: EndpointRequestOptions,
): Promise<AppealStrengthReport> {
  const qs = draftId ? `?draft_id=${encodeURIComponent(draftId)}` : "";
  return apiGetRequest<AppealStrengthReport>(
    `/api/matters/${matterId}/appeal-strength${qs}`, options,
  );
}

export async function listRecommendations(matterId: string, options?: EndpointRequestOptions): Promise<RecommendationList> {
  const data = await apiGetRequest<unknown>(`/api/matters/${matterId}/recommendations`, options);
  return recommendationList.parse(data);
}

export async function generateRecommendation(input: {
  matterId: string;
  type: RecommendationType;
  recommendationContext?: RecommendationObjectiveContext | null;
  customGoal?: string | null;
  lawyerThinking?: string | null;
}): Promise<Recommendation> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/recommendations`,
    {
      method: "POST",
      body: {
        type: input.type,
        recommendation_context: input.recommendationContext ?? null,
        custom_goal: input.customGoal ?? null,
        lawyer_thinking: input.lawyerThinking ?? null,
      },
    },
  );
  return recommendation.parse(data);
}

export async function recordRecommendationDecision(input: {
  recommendationId: string;
  decision: DecisionKind;
  selectedOptionIndex?: number | null;
  notes?: string | null;
}): Promise<Recommendation> {
  const data = await apiRequest<unknown>(
    `/api/recommendations/${input.recommendationId}/decisions`,
    {
      method: "POST",
      body: {
        decision: input.decision,
        selected_option_index: input.selectedOptionIndex ?? null,
        notes: input.notes ?? null,
      },
    },
  );
  return recommendation.parse(data);
}

export type MatterStrategyEntryInput = {
  title: string;
  body: string;
  entry_type?: MatterStrategyEntryType;
  status?: MatterStrategyEntryStatus;
  owner_membership_id?: string | null;
  source_recommendation_id?: string | null;
};

export async function listStrategyEntries(
  matterId: string,
  options?: EndpointRequestOptions,
): Promise<MatterStrategyEntryList> {
  const data = await apiGetRequest<unknown>(
    `/api/matters/${matterId}/strategy-entries`, options,
  );
  return matterStrategyEntryList.parse(data);
}

export async function createStrategyEntry(input: {
  matterId: string;
  entry: MatterStrategyEntryInput;
}): Promise<MatterStrategyEntry> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/strategy-entries`,
    { method: "POST", body: input.entry },
  );
  return matterStrategyEntry.parse(data);
}

export async function updateStrategyEntry(input: {
  matterId: string;
  entryId: string;
  entry: Partial<MatterStrategyEntryInput>;
}): Promise<MatterStrategyEntry> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/strategy-entries/${input.entryId}`,
    { method: "PATCH", body: input.entry },
  );
  return matterStrategyEntry.parse(data);
}

export async function deleteStrategyEntry(input: {
  matterId: string;
  entryId: string;
}): Promise<void> {
  await apiRequest<unknown>(
    `/api/matters/${input.matterId}/strategy-entries/${input.entryId}`,
    { method: "DELETE" },
  );
}
