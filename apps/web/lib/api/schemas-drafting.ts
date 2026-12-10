import { z } from "zod";


export const draftStatus = z.enum([
  "draft",
  "in_review",
  "changes_requested",
  "approved",
  "finalized",
  "filed",
  "filing_rejected",
  "served",
]);

export const draftType = z.enum(["brief", "notice", "reply", "memo", "other"]);

export const draftReviewAction = z.enum([
  "edit",
  "submit",
  "request_changes",
  "approve",
  "finalize",
  "file",
  "reject_filing",
  "serve",
]);


export const draftVersion = z.object({
  id: z.string(),
  draft_id: z.string(),
  revision: z.number().int(),
  body: z.string(),
  citations: z.array(z.string()),
  verified_citation_count: z.number().int(),
  summary: z.string().nullable(),
  generated_by_membership_id: z.string().nullable(),
  model_run_id: z.string().nullable(),
  template_manifest: z.record(z.string(), z.unknown()),
  context_manifest: z.record(z.string(), z.unknown()),
  source_manifest: z.array(z.record(z.string(), z.unknown())),
  created_at: z.string(),
});


export const draftReview = z.object({
  id: z.string(),
  draft_id: z.string(),
  version_id: z.string().nullable(),
  actor_membership_id: z.string().nullable(),
  action: draftReviewAction,
  notes: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  created_at: z.string(),
});


export const draft = z.object({
  id: z.string(),
  company_id: z.string(),
  matter_id: z.string().nullable(),
  ip_docket_id: z.string().nullable(),
  ip_proceeding_id: z.string().nullable(),
  created_by_membership_id: z.string().nullable(),
  title: z.string(),
  draft_type: draftType,
  template_type: z.string().nullable().optional(),
  status: draftStatus,
  review_required: z.boolean(),
  current_version_id: z.string().nullable(),
  versions: z.array(draftVersion),
  reviews: z.array(draftReview),
  created_at: z.string(),
  updated_at: z.string(),
});


export const draftList = z.object({
  drafts: z.array(draft),
  next_cursor: z.string().nullable().optional(),
});


export const draftingDataFieldStatus = z.enum([
  "suggested",
  "needs_review",
  "confirmed",
  "overridden",
  "rejected",
]);

export const draftingDataConfidenceBand = z.enum(["high", "medium", "low"]);

export const draftingDataField = z.object({
  id: z.string(),
  matter_id: z.string(),
  source_attachment_id: z.string().nullable(),
  // The source document was deleted (US-075); the value stays usable.
  source_attachment_removed: z.boolean().optional().default(false),
  field_key: z.string(),
  label: z.string(),
  proposed_value: z.string(),
  reviewed_value: z.string().nullable(),
  effective_value: z.string().nullable(),
  confidence_band: draftingDataConfidenceBand,
  status: draftingDataFieldStatus,
  source_snippet: z.string().nullable(),
  source_verified: z.boolean(),
  reviewed_by_membership_id: z.string().nullable(),
  reviewed_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const draftingDataStatusCounts = z.object({
  suggested: z.number().int(),
  needs_review: z.number().int(),
  confirmed: z.number().int(),
  overridden: z.number().int(),
  rejected: z.number().int(),
});

export const draftingDataExtractionResponse = z.object({
  matter_id: z.string(),
  fields: z.array(draftingDataField),
  counts: draftingDataStatusCounts,
  created_count: z.number().int(),
  updated_count: z.number().int(),
  source_attachment_count: z.number().int(),
});


export type DraftStatus = z.infer<typeof draftStatus>;

export type DraftType = z.infer<typeof draftType>;

export type DraftReviewAction = z.infer<typeof draftReviewAction>;

export type DraftVersion = z.infer<typeof draftVersion>;

export type DraftReview = z.infer<typeof draftReview>;

export type Draft = z.infer<typeof draft>;

export type DraftList = z.infer<typeof draftList>;

export type DraftingDataFieldStatus = z.infer<typeof draftingDataFieldStatus>;

export type DraftingDataConfidenceBand = z.infer<typeof draftingDataConfidenceBand>;

export type DraftingDataField = z.infer<typeof draftingDataField>;

export type DraftingDataExtractionResponse = z.infer<
  typeof draftingDataExtractionResponse
>;
