import { apiRequest } from "@/lib/api/client";
import type { ConflictCheckRecord } from "@/lib/api/endpoints";
import { mattersList, type MattersList } from "@/lib/api/schemas";

export type MatterTagItem = {
  id: string;
  company_id: string;
  name: string;
  slug: string;
  color_key?: string | null;
  created_at?: string;
};

export const CLIENT_KYC_LINK_REQUIRED_MESSAGE =
  "Client KYC verification is required before linking this client to a matter.";

export const KYC_STATUS_LABELS: Record<string, string> = {
  not_required: "not required",
  required: "Verification required",
  requested: "requested",
  submitted: "submitted",
  under_review: "under review",
  verified: "verified",
  rejected: "rejected",
  expired: "expired",
};

export function kycStatusLabel(status: string | null | undefined): string {
  const key = (status ?? "required").trim().toLowerCase();
  return KYC_STATUS_LABELS[key] ?? KYC_STATUS_LABELS.required;
}

export type ExtendedMatterListParams = {
  id?: string;
  limit?: number;
  cursor?: string | null;
  q?: string;
  client_name?: string;
  opposing_party?: string;
  forum_level?: string;
  court_id?: string;
  status?: string;
  exclude_status?: string;
  created_from?: string;
  created_to?: string;
  next_hearing_from?: string;
  next_hearing_to?: string;
  tag?: string;
  tags?: string[];
  has_stay?: boolean;
  min_claim_amount_minor?: number;
  max_claim_amount_minor?: number;
  idle_days?: number;
  include_total?: boolean;
};

function appendParam(
  qs: URLSearchParams,
  key: string,
  value: string | number | boolean | null | undefined,
): void {
  if (value === undefined || value === null || value === "") return;
  qs.set(key, String(value));
}

export async function listMattersWithIdleDays(
  params?: ExtendedMatterListParams,
  options?: { signal?: AbortSignal },
): Promise<MattersList> {
  const qs = new URLSearchParams();
  appendParam(qs, "id", params?.id);
  appendParam(qs, "limit", params?.limit);
  appendParam(qs, "cursor", params?.cursor);
  appendParam(qs, "q", params?.q);
  appendParam(qs, "client_name", params?.client_name);
  appendParam(qs, "opposing_party", params?.opposing_party);
  appendParam(qs, "forum_level", params?.forum_level);
  appendParam(qs, "court_id", params?.court_id);
  appendParam(qs, "status", params?.status);
  appendParam(qs, "exclude_status", params?.exclude_status);
  appendParam(qs, "created_from", params?.created_from);
  appendParam(qs, "created_to", params?.created_to);
  appendParam(qs, "next_hearing_from", params?.next_hearing_from);
  appendParam(qs, "next_hearing_to", params?.next_hearing_to);
  appendParam(qs, "tag", params?.tag);
  if (params?.tags && params.tags.length > 0) qs.set("tags", params.tags.join(","));
  appendParam(qs, "has_stay", params?.has_stay);
  appendParam(qs, "min_claim_amount_minor", params?.min_claim_amount_minor);
  appendParam(qs, "max_claim_amount_minor", params?.max_claim_amount_minor);
  appendParam(qs, "idle_days", params?.idle_days);
  if (params?.include_total) qs.set("include_total", "true");
  const path = qs.toString() ? `/api/matters/?${qs.toString()}` : "/api/matters/";
  const data = options?.signal
    ? await apiRequest<unknown>(path, { signal: options.signal })
    : await apiRequest<unknown>(path);
  return mattersList.parse(data);
}

export async function fetchMatterTagsSafe(): Promise<{ tags: MatterTagItem[] }> {
  return apiRequest<{ tags: MatterTagItem[] }>("/api/matter-tags/");
}

export async function approveConflictHold(input: {
  checkId: string;
  status: "cleared" | "conflicted" | "waived";
  resolution_note?: string;
}): Promise<ConflictCheckRecord> {
  const { checkId, ...body } = input;
  return apiRequest<ConflictCheckRecord>(`/api/conflict-checks/${checkId}/approve-hold`, {
    method: "POST",
    body,
  });
}
