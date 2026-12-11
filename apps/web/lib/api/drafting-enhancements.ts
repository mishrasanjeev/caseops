/**
 * Client API helpers for Wave 1 Drafting Suite enhancements
 * (BUG-078, BUG-095, BUG-112, BUG-113, BUG-114, BUG-115).
 *
 * Kept separate from `endpoints.ts` to maintain clean module ownership.
 */

import { apiRequest } from "./client";
import type {
  CourtFormatProfile,
  FilingChecklistItem,
  FilingChecklistResponse,
} from "./endpoints";
import type { Draft } from "./schemas";

export type TemplatePrefillResponse = {
  matter_id: string;
  template_type: string;
  values: Record<string, unknown>;
  sources: Record<string, string>;
  populated_count: number;
  total_fields: number;
};

export async function fetchDraftingPrefill(input: {
  matterId: string;
  templateType: string;
}): Promise<TemplatePrefillResponse> {
  return apiRequest<TemplatePrefillResponse>(
    `/api/drafting/matters/${encodeURIComponent(input.matterId)}/prefill/${encodeURIComponent(input.templateType)}`,
  );
}

export type PersistedFilingChecklistItem = FilingChecklistItem & {
  checked?: boolean;
};

export type PersistedFilingChecklistResponse = Omit<
  FilingChecklistResponse,
  "items"
> & {
  items: PersistedFilingChecklistItem[];
  checked_items?: Record<string, boolean>;
};

export async function fetchPersistedFilingChecklist(input: {
  matterId: string;
  draftId: string;
  courtProfile?: string;
}): Promise<PersistedFilingChecklistResponse> {
  const params = new URLSearchParams();
  if (input.courtProfile) params.set("court_profile", input.courtProfile);
  const qs = params.toString();
  const path = `/api/drafting/matters/${encodeURIComponent(input.matterId)}/drafts/${encodeURIComponent(input.draftId)}/filing-checklist${qs ? `?${qs}` : ""}`;
  return apiRequest<PersistedFilingChecklistResponse>(path);
}

export async function saveFilingChecklist(input: {
  matterId: string;
  draftId: string;
  items: Record<string, boolean>;
  courtProfile?: string;
}): Promise<PersistedFilingChecklistResponse> {
  return apiRequest<PersistedFilingChecklistResponse>(
    `/api/drafting/matters/${encodeURIComponent(input.matterId)}/drafts/${encodeURIComponent(input.draftId)}/filing-checklist`,
    {
      method: "PUT",
      body: {
        items: input.items,
        court_profile: input.courtProfile ?? null,
      },
    },
  );
}

export async function listCourtFormatProfilesByCategory(
  category?: string | null,
  opts?: { includeAll?: boolean },
): Promise<CourtFormatProfile[]> {
  const params = new URLSearchParams();
  if (category) params.set("category", category);
  if (opts?.includeAll) params.set("include_all", "true");
  const qs = params.toString();
  const data = await apiRequest<{ profiles: CourtFormatProfile[] }>(
    `/api/drafting/court-profiles${qs ? `?${qs}` : ""}`,
  );
  return data.profiles;
}

export type DraftCourtProfileState = {
  draft_id: string;
  court_profile_key: string | null;
  generated_court_profile_key: string | null;
  needs_profile_regeneration: boolean;
  missing_facts: string[];
};

export async function fetchDraftCourtProfileState(input: {
  matterId: string;
  draftId: string;
}): Promise<DraftCourtProfileState> {
  return apiRequest<DraftCourtProfileState>(
    `/api/drafting/matters/${encodeURIComponent(input.matterId)}/drafts/${encodeURIComponent(input.draftId)}/court-profile`,
  );
}

export type DraftWithProfileMeta = Draft & {
  court_profile_key?: string | null;
  generated_court_profile_key?: string | null;
  needs_profile_regeneration?: boolean;
  missing_facts?: string[];
};

export async function updateDraftCourtProfile(input: {
  matterId: string;
  draftId: string;
  courtProfile: string | null;
  regenerate: boolean;
  focusNote?: string | null;
}): Promise<DraftWithProfileMeta> {
  return apiRequest<DraftWithProfileMeta>(
    `/api/drafting/matters/${encodeURIComponent(input.matterId)}/drafts/${encodeURIComponent(input.draftId)}/court-profile`,
    {
      method: "PATCH",
      body: {
        court_profile: input.courtProfile,
        regenerate: input.regenerate,
        focus_note: input.focusNote ?? null,
      },
    },
  );
}

export async function generateDraftWithCourtProfile(input: {
  matterId: string;
  draftId: string;
  focusNote?: string | null;
  courtProfile?: string | null;
}): Promise<DraftWithProfileMeta> {
  return apiRequest<DraftWithProfileMeta>(
    `/api/drafting/matters/${encodeURIComponent(input.matterId)}/drafts/${encodeURIComponent(input.draftId)}/generate`,
    {
      method: "POST",
      body: {
        focus_note: input.focusNote ?? null,
        template_key: null,
        court_profile: input.courtProfile ?? null,
      },
    },
  );
}
