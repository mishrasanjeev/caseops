import { apiRequest } from "@/lib/api/client";
import { safePostLoginPath } from "@/lib/safe-next-path";

export type AssistantScopeType =
  | "tenant"
  | "client"
  | "matter"
  | "ip_docket"
  | "ip_asset"
  | "trademark_application"
  | "ip_proceeding"
  | "matter_document"
  | "ip_document";

export type AssistantScopeInput = {
  scope_type: AssistantScopeType;
  scope_id: string;
};

export type AssistantScopeOption = AssistantScopeInput & {
  label: string;
  secondary_text: string | null;
  href: string;
  resource_version: string;
};

export type AssistantScopeRecord = AssistantScopeInput & {
  resource_version: string | null;
  ordinal: number;
};

export type AssistantSessionRecord = {
  id: string;
  title: string;
  status: "active" | "archived";
  version: number;
  policy_version: number;
  scope_state: "current" | "permission_changed";
  scopes: AssistantScopeRecord[];
  retention_expires_at: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AssistantSessionSummary = Pick<
  AssistantSessionRecord,
  | "id"
  | "title"
  | "status"
  | "version"
  | "retention_expires_at"
  | "archived_at"
  | "created_at"
  | "updated_at"
>;

export type AssistantCitation = {
  id: string;
  ordinal: number;
  source_type: string;
  source_id: string;
  source_version: string;
  source_sha256: string | null;
  source_url: string | null;
  label: string;
  excerpt: string | null;
  verified_at: string | null;
};

export type AssistantModelMetadata = {
  run_id: string;
  provider: string;
  model: string;
  purpose: string;
  prompt_tokens: number;
  completion_tokens: number;
  latency_ms: number;
  status: string;
};

export type AssistantProposedAction = {
  proposal_id: string;
  action_type: "navigation" | "search" | "draft" | "task" | "field_update";
  label: string;
  href: string | null;
  target_type: string | null;
  target_id: string | null;
  target_version: string | null;
  target_label: string | null;
  instruction: string | null;
  requires_confirmation: boolean;
  execution_available: boolean;
  unavailable_reason: string | null;
};

export type AssistantMatterField =
  | "title"
  | "description"
  | "matter_type"
  | "client_name"
  | "opposing_party"
  | "opposing_counsel"
  | "practice_area"
  | "court_name"
  | "judge_name";

export type AssistantActionInput = {
  title?: string;
  description?: string;
  due_on?: string;
  priority?: "low" | "medium" | "high" | "urgent";
  draft_type?: "brief" | "notice" | "reply" | "memo" | "other";
  template_key?: string;
  field_name?: AssistantMatterField;
  field_value?: string;
};

export type AssistantActionPreview = {
  preview_id: string;
  proposal_id: string;
  action_type: "draft" | "task" | "field_update";
  status: "pending" | "superseded" | "confirmed";
  session_version: number;
  resulting_session_version: number | null;
  target_type: string;
  target_id: string;
  target_label: string;
  summary: string;
  changes: Array<{ field: string; before: string | null; after: string | null }>;
  warnings: string[];
  required_capabilities: string[];
  preview_token: string;
  expires_at: string;
  result_type: string | null;
  result_id: string | null;
  result_href: string | null;
};

export type AssistantTurn = {
  id: string;
  sequence: number;
  role: "user" | "assistant";
  status: "queued" | "completed" | "abstained" | "failed" | "cancelled";
  render_status: "visible" | "permission_changed";
  content: string;
  citations: AssistantCitation[];
  model: AssistantModelMetadata | null;
  suggested_searches: string[];
  proposed_actions: AssistantProposedAction[];
  created_at: string;
};

export type AssistantAskResponse = {
  session: AssistantSessionRecord;
  user_turn: AssistantTurn;
  assistant_turn: AssistantTurn;
};

export type AssistantSessionExport = {
  schema_version: number;
  exported_at: string;
  session: AssistantSessionRecord;
  turns: AssistantTurn[];
  retention_disposition: string;
};

export type AssistantTurnPage = {
  items: AssistantTurn[];
  limit: number;
  offset: number;
  has_more: boolean;
  next_cursor?: string | null;
};

// Bug-006: ask for the server's whole page (20) and honour its `truncated`
// flag; each record type used to stop at five matches without saying so.
export const ASSISTANT_SCOPE_SEARCH_LIMIT = 20;

export function searchAssistantScopes(query: string, limit = ASSISTANT_SCOPE_SEARCH_LIMIT) {
  const params = new URLSearchParams({ q: query.trim(), limit: String(limit) });
  return apiRequest<{ query: string; items: AssistantScopeOption[]; truncated: boolean }>(
    `/api/workspace-assistant/scope-options?${params}`,
    { timeoutMs: 15_000 },
  );
}

export const ASSISTANT_SESSION_PAGE_SIZE = 25;

export type AssistantSessionPage = {
  items: AssistantSessionSummary[];
  limit: number;
  offset: number;
  has_more: boolean;
  /** Every conversation the filters match (Bug-006: no silent cap) when include_total is true. */
  total?: number | null;
  next_cursor?: string | null;
};

export function listAssistantSessions(
  options: {
    status?: "active" | "archived";
    offset?: number;
    limit?: number;
    cursor?: string | null;
    include_total?: boolean;
    q?: string;
  } = {},
) {
  const params = new URLSearchParams({
    limit: String(options.limit ?? ASSISTANT_SESSION_PAGE_SIZE),
  });
  if (options.cursor) {
    params.set("cursor", options.cursor);
    if (options.offset !== undefined) params.set("offset", String(options.offset));
  } else {
    params.set("offset", String(options.offset ?? 0));
  }
  if (options.status) params.set("status", options.status);
  if (options.include_total !== undefined) {
    params.set("include_total", String(options.include_total));
  }
  if (options.q?.trim()) params.set("q", options.q.trim());
  return apiRequest<AssistantSessionPage>(`/api/workspace-assistant/sessions?${params}`);
}

export function createAssistantSession(title: string, scopes: AssistantScopeInput[]) {
  return apiRequest<AssistantSessionRecord>("/api/workspace-assistant/sessions", {
    method: "POST",
    body: { title, scopes },
  });
}

export function getAssistantSession(sessionId: string) {
  return apiRequest<AssistantSessionRecord>(
    `/api/workspace-assistant/sessions/${sessionId}`,
  );
}

export function replaceAssistantScopes(
  sessionId: string,
  expectedVersion: number,
  scopes: AssistantScopeInput[],
) {
  return apiRequest<AssistantSessionRecord>(
    `/api/workspace-assistant/sessions/${sessionId}/scopes`,
    { method: "PUT", body: { expected_version: expectedVersion, scopes } },
  );
}

export function archiveAssistantSession(sessionId: string, expectedVersion: number) {
  return apiRequest<AssistantSessionRecord>(
    `/api/workspace-assistant/sessions/${sessionId}/archive`,
    { method: "POST", body: { expected_version: expectedVersion } },
  );
}

export function askWorkspaceAssistant(
  sessionId: string,
  expectedVersion: number,
  question: string,
) {
  return apiRequest<AssistantAskResponse>(
    `/api/workspace-assistant/sessions/${sessionId}/ask`,
    {
      method: "POST",
      body: { expected_version: expectedVersion, question },
      timeoutMs: 75_000,
    },
  );
}

export function listAssistantTurns(
  sessionId: string,
  options: {
    limit?: number;
    offset?: number;
    cursor?: string | null;
    snapshot?: boolean;
    latest?: boolean;
  } = {},
) {
  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;
  const cursor = options.cursor ?? null;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50
    || !Number.isInteger(offset) || offset < 0 || offset > 10000
    || (options.snapshot && offset !== 0)
    || (options.latest && (options.snapshot || offset !== 0))
    || (cursor !== null && (options.snapshot || options.latest || offset !== 0))) {
    throw new RangeError("Invalid assistant history page.");
  }
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor !== null) {
    params.set("cursor", cursor);
  } else {
    params.set("offset", String(offset));
  }
  if (options.snapshot) params.set("snapshot", "true");
  // The newest page, in conversation order; has_more means older turns exist.
  if (options.latest) params.set("latest", "true");
  return apiRequest<AssistantTurnPage>(
    `/api/workspace-assistant/sessions/${sessionId}/turns?${params}`,
  );
}

export function safeAssistantCitationHref(candidate: unknown): string {
  // Assistant sources resolve workspace records, not external authority URLs.
  // Reject the login helper's fallback instead of navigating to it.
  if (typeof candidate !== "string" || candidate.length > 2048
    || safePostLoginPath(candidate) !== candidate) {
    throw new Error("The citation destination is unavailable. Reopen the conversation and try again.");
  }
  const path = new URL(candidate, "https://caseops.invalid").pathname;
  // Matter-record evidence opens the Matter tab that holds it; research saved
  // to or launched from a Matter opens Research for that Matter.
  if (!/^\/app(?:\/(?:clients|research|matters(?:\/[A-Za-z0-9_-]{1,36}(?:\/(?:hearings|tasks|documents|statutes|timeline|notices|drafts|recommendations|strategy|predictive-intelligence|litigation-intelligence|knowledge-graph|communications|billing|audit))?)?|ip(?:\/documents)?))?$/.test(path)) {
    throw new Error("The citation destination is unavailable. Reopen the conversation and try again.");
  }
  return candidate;
}

export async function openAssistantCitation(sessionId: string, citationId: string) {
  const response = await apiRequest<{ citation_id: string; source_url: string }>(
    `/api/workspace-assistant/sessions/${sessionId}/citations/${citationId}/open`,
    { method: "POST" },
  );
  if (response?.citation_id !== citationId || typeof response.source_url !== "string"
    || !response.source_url.trim()) {
    throw new Error("The citation destination is unavailable. Reopen the conversation and try again.");
  }
  safeAssistantCitationHref(response.source_url);
  return response;
}

export function previewAssistantAction(
  sessionId: string,
  expectedVersion: number,
  turnId: string,
  proposalId: string,
  input: AssistantActionInput,
) {
  return apiRequest<AssistantActionPreview>(
    `/api/workspace-assistant/sessions/${sessionId}/actions/preview`,
    {
      method: "POST",
      body: {
        expected_version: expectedVersion,
        turn_id: turnId,
        proposal_id: proposalId,
        input,
      },
    },
  );
}

export function confirmAssistantAction(
  sessionId: string,
  previewId: string,
  expectedVersion: number,
  previewToken: string,
) {
  return apiRequest<AssistantActionPreview>(
    `/api/workspace-assistant/sessions/${sessionId}/actions/${previewId}/confirm`,
    {
      method: "POST",
      body: { expected_version: expectedVersion, preview_token: previewToken },
    },
  );
}

export function exportAssistantSession(sessionId: string) {
  return apiRequest<AssistantSessionExport>(
    `/api/workspace-assistant/sessions/${sessionId}/export`,
  );
}

export type AssistantTranscriptFormat = "pdf" | "txt";

/**
 * Bug-006: a readable transcript (PDF or plain text) of the same redacted
 * content the JSON export returns, named by the server.
 */
export function assistantTranscriptPath(sessionId: string, format: AssistantTranscriptFormat) {
  return `/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}/export?format=${format}`;
}

export function deleteAssistantSession(sessionId: string) {
  return apiRequest<void>(`/api/workspace-assistant/sessions/${sessionId}`, {
    method: "DELETE",
  });
}
