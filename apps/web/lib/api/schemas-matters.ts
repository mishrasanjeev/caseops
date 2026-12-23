import { z } from "zod";


export const matter = z.object({
  id: z.string(),
  matter_code: z.string(),
  matter_type: z.string().nullable().optional(),
  title: z.string(),
  client_name: z.string().nullable().optional(),
  client_code: z.string().nullable().optional(),
  client_contact_number: z.string().nullable().optional(),
  client_email: z.string().nullable().optional(),
  opposing_party: z.string().nullable().optional(),
  opposing_counsel: z.string().nullable().optional(),
  status: z.string(),
  lifecycle_version: z.number().int().min(0),
  practice_area: z.string().nullable().optional(),
  forum_level: z.string().nullable().optional(),
  court_id: z.string().nullable().optional(),
  court_name: z.string().nullable().optional(),
  court_website_url: z.string().nullable().optional(),
  court_forum_number: z.string().nullable().optional(),
  item_number: z.string().nullable().optional(),
  forum_catalog_entry_id: z.string().nullable().optional(),
  forum_state: z.string().nullable().optional(),
  forum_district: z.string().nullable().optional(),
  forum_city: z.string().nullable().optional(),
  forum_consumer_level: z.string().nullable().optional(),
  judge_name: z.string().nullable().optional(),
  case_number: z.string().nullable().optional(),
  temporary_e_case_number: z.string().max(120).nullable().optional(),
  filing_number: z.string().nullable().optional(),
  filing_date: z.string().nullable().optional(),
  cnr_number: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  next_hearing_on: z.string().nullable().optional(),
  next_hearing_source: z.string().optional().default("unknown"),
  next_hearing_source_ref_type: z.string().nullable().optional(),
  next_hearing_source_ref_id: z.string().nullable().optional(),
  next_hearing_updated_by_membership_id: z.string().nullable().optional(),
  next_hearing_updated_at: z.string().nullable().optional(),
  next_hearing_manual_lock: z.boolean().optional().default(false),
  billing_profile_id: z.string().nullable().optional(),
  claim_amount_minor: z.number().int().nullable().optional(),
  claim_currency: z.string().optional().default("INR"),
  claim_amount_notes: z.string().nullable().optional(),
  tags: z
    .array(
      z.object({
        id: z.string(),
        company_id: z.string(),
        name: z.string(),
        slug: z.string(),
        color_key: z.string().nullable().optional(),
        created_at: z.string().optional(),
      }),
    )
    .optional()
    .default([]),
  has_stay: z.boolean().optional().default(false),
  has_interim_order: z.boolean().optional().default(false),
  assignee_membership_id: z.string().nullable().optional(),
  responsible_lawyer_membership_id: z.string().nullable().optional(),
  responsible_lawyer_name: z.string().nullable().optional(),
  responsible_lawyer_email: z.string().nullable().optional(),
  team_id: z.string().nullable().optional(),
  // Phase C-3c (MOD-TS-016, 2026-04-25). Per-matter outside-counsel
  // cross-visibility flag. Defaults False on read (backend's DB
  // default) so legacy matters without the column don't break.
  oc_cross_visibility_enabled: z.boolean().optional().default(false),
  created_at: z.string(),
  // Every mutation uses this server-issued optimistic-concurrency token.
  // Treating it as optional allowed UI callers to silently issue unsafe PATCHes.
  updated_at: z.string(),
});


export const mattersList = z.object({
  matters: z.array(matter),
  next_cursor: z.string().nullable().optional(),
  total_count: z.number().int().nonnegative().nullable().optional(),
});


export const matterNextActionSchema = z.object({
  kind: z.enum(["hearing", "task", "draft", "invoice", "deadline"]),
  label: z.string(),
  detail: z.string(),
  severity: z.enum(["urgent", "soon", "normal"]),
  href: z.string(),
  due_on_iso: z.string().nullable().default(null),
});


export const matterWorkspaceSchema = z
  .object({
    matter,
    responsible_lawyer_name: z.string().nullable().optional(),
    responsible_lawyer_email: z.string().nullable().optional(),
    next_action: matterNextActionSchema.nullable().optional(),
  })
  .passthrough();


export const matterDashboardSummary = z.object({
  company_id: z.string(),
  total_visible_count: z.number().int().nonnegative(),
  active_matters_count: z.number().int().nonnegative(),
  intake_matters_count: z.number().int().nonnegative(),
  hearings_next_7_days_count: z.number().int().nonnegative(),
  upcoming_hearings_total_count: z.number().int().nonnegative(),
  upcoming_hearings: z.array(matter),
  upcoming_hearings_limit: z.number().int().positive(),
  recent_matters: z.array(matter),
  recent_matters_limit: z.number().int().positive(),
});


const matterCountBucket = z.object({
  key: z.string().nullable(),
  count: z.number().int().nonnegative(),
});


/** Counts over every visible Matter, from GET /api/matters/portfolio-health. */
export const matterPortfolioHealth = z.object({
  company_id: z.string(),
  total_visible_count: z.number().int().nonnegative(),
  active_matters_count: z.number().int().nonnegative(),
  intake_matters_count: z.number().int().nonnegative(),
  hearings_next_7_days_count: z.number().int().nonnegative(),
  status_counts: z.array(matterCountBucket),
  forum_level_counts: z.array(matterCountBucket),
  practice_area_counts: z.array(matterCountBucket),
  idle_after_days: z.number().int().positive(),
  idle_active_count: z.number().int().nonnegative(),
  idle_active_matters: z.array(matter),
  idle_active_limit: z.number().int().positive(),
});


export const matterHearingPortfolio = z.object({
  company_id: z.string(),
  matters: z.array(matter),
  total_count: z.number().int().nonnegative().nullable().optional(),
  limit: z.number().int().positive(),
  truncated: z.boolean(),
  next_cursor: z.string().nullable().optional(),
  date: z.string().nullable().optional(),
  /** The workspace's calendar day the server used; bucket by this, not the browser clock. */
  today: z.string().nullable().optional(),
});


export const matterHearingFollowUp = z.object({
  company_id: z.string(),
  overdue_matters: z.array(matter),
  missing_date_matters: z.array(matter),
  overdue_count: z.number().int().nonnegative().nullable().optional(),
  missing_date_count: z.number().int().nonnegative().nullable().optional(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative().default(0),
  truncated: z.boolean(),
  next_cursor: z.string().nullable().optional(),
  /** The workspace's calendar day that decides "past listing date". */
  today: z.string().nullable().optional(),
});


export const matterComplianceExtractionRun = z.object({
  id: z.string(),
  company_id: z.string(),
  matter_id: z.string(),
  court_order_id: z.string().nullable().optional(),
  attachment_id: z.string().nullable().optional(),
  // The source document was deleted (US-075); it can no longer be processed.
  attachment_removed: z.boolean().optional().default(false),
  source_type: z.string(),
  trigger: z.string(),
  status: z.string(),
  skip_reason: z.string().nullable().optional(),
  model_run_id: z.string().nullable().optional(),
  parser_version: z.string(),
  started_at: z.string().nullable().optional(),
  completed_at: z.string().nullable().optional(),
  error_message_redacted: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
  created_at: z.string(),
});


export const matterComplianceItem = z.object({
  id: z.string(),
  company_id: z.string(),
  matter_id: z.string(),
  court_order_id: z.string().nullable().optional(),
  attachment_id: z.string().nullable().optional(),
  attachment_removed: z.boolean().optional().default(false),
  extraction_run_id: z.string(),
  description: z.string(),
  responsible_party: z.string().nullable().optional(),
  due_on: z.string().nullable().optional(),
  timeline_text: z.string().nullable().optional(),
  filing_requirement: z.string().nullable().optional(),
  court_direction: z.string().nullable().optional(),
  next_action: z.string().nullable().optional(),
  source_snippet: z.string(),
  source_page: z.number().int().nullable().optional(),
  source_paragraph: z.string().nullable().optional(),
  confidence_label: z.string(),
  status: z.string(),
  review_status: z.string(),
  generated_task_id: z.string().nullable().optional(),
  generated_deadline_id: z.string().nullable().optional(),
  dedupe_key: z.string(),
  rejection_reason: z.string().nullable().optional(),
  waived_reason: z.string().nullable().optional(),
  completed_at: z.string().nullable().optional(),
  reviewed_by_membership_id: z.string().nullable().optional(),
  reviewed_at: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const matterComplianceListResponse = z.object({
  runs: z.array(matterComplianceExtractionRun),
  items: z.array(matterComplianceItem),
});


export const nextHearingHistoryRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  matter_id: z.string(),
  old_date: z.string().nullable().optional(),
  new_date: z.string().nullable().optional(),
  source: z.string(),
  source_ref_type: z.string().nullable().optional(),
  source_ref_id: z.string().nullable().optional(),
  changed_by_membership_id: z.string().nullable().optional(),
  change_reason: z.string().nullable().optional(),
  manual_lock: z.boolean(),
  created_at: z.string(),
});


export const nextHearingSuggestionRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  matter_id: z.string(),
  suggested_date: z.string(),
  existing_date: z.string().nullable().optional(),
  source: z.string(),
  source_ref_type: z.string().nullable().optional(),
  source_ref_id: z.string().nullable().optional(),
  confidence_label: z.string(),
  reason: z.string().nullable().optional(),
  status: z.string(),
  decided_by_membership_id: z.string().nullable().optional(),
  decided_at: z.string().nullable().optional(),
  created_at: z.string(),
});


export const nextHearingHistoryResponse = z.object({
  history: z.array(nextHearingHistoryRecord),
  suggestions: z.array(nextHearingSuggestionRecord),
});


export const matterBillingRate = z.object({
  id: z.string(),
  company_id: z.string(),
  billing_profile_id: z.string(),
  rate_scope: z.string(),
  membership_id: z.string().nullable().optional(),
  role: z.string().nullable().optional(),
  practice_area: z.string().nullable().optional(),
  currency: z.string(),
  amount_minor_per_hour: z.number().int(),
  effective_from: z.string().nullable().optional(),
  effective_to: z.string().nullable().optional(),
  is_active: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const matterBillingProfile = z.object({
  id: z.string(),
  company_id: z.string(),
  name: z.string(),
  is_default: z.boolean(),
  currency: z.string(),
  firm_legal_name: z.string().nullable().optional(),
  firm_address: z.string().nullable().optional(),
  firm_gstin: z.string().nullable().optional(),
  firm_pan: z.string().nullable().optional(),
  default_place_of_supply: z.string().nullable().optional(),
  default_sac_hsn: z.string().nullable().optional(),
  gst_applicable: z.boolean(),
  gstin_state_code: z.string().nullable().optional(),
  cgst_rate_bps: z.number().int(),
  sgst_rate_bps: z.number().int(),
  igst_rate_bps: z.number().int(),
  tax_rate_bps: z.number().int(),
  invoice_prefix: z.string(),
  next_invoice_sequence: z.number().int(),
  payment_terms_days: z.number().int(),
  billing_mode: z.string(),
  default_rate_minor_per_hour: z.number().int().nullable().optional(),
  notes_template: z.string().nullable().optional(),
  footer_text: z.string().nullable().optional(),
  expense_categories: z.array(z.string()).optional().default([]),
  retainer_adjustments_enabled: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
  rates: z.array(matterBillingRate).optional().default([]),
});


export const matterBillingProfileListResponse = z.object({
  profiles: z.array(matterBillingProfile),
});


export const invoiceNumberPreviewResponse = z.object({
  invoice_number: z.string(),
  next_invoice_sequence: z.number().int(),
});


export const causeListRow = z.object({
  serial_number: z.number().int(),
  file_number: z.string(),
  court_name: z.string(),
  case_number: z.string(),
  case_title: z.string(),
  judge_name: z.string(),
  court_number: z.string(),
  item_number: z.string(),
  // BUG-004: the one Court/Item text the preview shows and the PDF prints.
  court_item: z.string(),
  lawyers_appearing: z.string(),
  hearing_date: z.string(),
  source: z.string(),
  source_ref: z.string().nullable().optional(),
  matter_id: z.string().nullable().optional(),
  hearing_notes: z.string().nullable().optional(),
  meeting_url: z.string().nullable().optional(),
  // ENH-004: official court cause-list overlay provenance when matched.
  official_source_name: z.string().nullable().optional(),
  official_source_url: z.string().nullable().optional(),
  official_list_type: z.string().nullable().optional(),
  official_version: z.number().int().nullable().optional(),
  official_version_number: z.number().int().nullable().optional(),
  official_match_status: z.string().nullable().optional(),
  official_retrieved_at: z.string().nullable().optional(),
  // Fields edited for this list only; the Matter is never changed.
  overridden_fields: z.array(z.string()).optional().default([]),
  missing_field_warnings: z.array(z.string()).optional().default([]),
});


export const causeListPreviewResponse = z.object({
  generated_at: z.string(),
  filters: z.record(z.string(), z.unknown()),
  rows: z.array(causeListRow),
});


export const matterTag = z.object({
  id: z.string(),
  company_id: z.string(),
  name: z.string(),
  slug: z.string(),
  color_key: z.string().nullable().optional(),
  created_at: z.string().optional(),
});


export const matterTagsList = z.object({
  tags: z.array(matterTag),
});


export const forumCatalogEntry = z.object({
  id: z.string(),
  parent_id: z.string().nullable().optional(),
  court_id: z.string().nullable().optional(),
  name: z.string(),
  forum_type: z.string(),
  forum_level: z.string(),
  state: z.string().nullable().optional(),
  district: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  consumer_level: z.string().nullable().optional(),
  source_name: z.string(),
  source_url: z.string().nullable().optional(),
  lineage: z.string(),
  display_order: z.number().int(),
  // Optional keeps the web revision compatible while API instances roll; the
  // server always emits the field after the catalog-alias migration.
  aliases: z.array(z.string()).optional(),
});


export const forumCatalogResponse = z.object({
  entries: z.array(forumCatalogEntry),
});


export const forumCatalogAliasType = z.enum([
  "court_complex",
  "abbreviation",
  "legacy_name",
  "local_name",
  "spelling_variant",
  "provider_label",
  "other",
]);


export const forumCatalogAliasVerificationStatus = z.enum([
  "pending",
  "verified",
  "rejected",
]);


export const forumCatalogAliasRecord = z
  .object({
    id: z.string(),
    forum_catalog_entry_id: z.string(),
    canonical_name: z.string(),
    forum_type: z.string(),
    forum_level: z.string(),
    state: z.string().nullable(),
    district: z.string().nullable(),
    city: z.string().nullable(),
    lineage: z.string(),
    alias: z.string(),
    normalized_alias: z.string(),
    alias_type: forumCatalogAliasType,
    source_name: z.string(),
    source_url: z.string().nullable(),
    verification_status: forumCatalogAliasVerificationStatus,
    is_active: z.boolean(),
    reviewed_at: z.string().nullable(),
    record_version: z.number().int().nonnegative(),
    created_by_platform_admin_id: z.string().nullable(),
    reviewed_by_platform_admin_id: z.string().nullable(),
    updated_by_platform_admin_id: z.string().nullable(),
    created_at: z.string(),
    updated_at: z.string(),
  })
  .strict();


export const forumCatalogAliasListResponse = z
  .object({
    aliases: z.array(forumCatalogAliasRecord),
    returned_count: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    has_more: z.boolean(),
  })
  .strict();

export type Matter = z.infer<typeof matter>;

export type MattersList = z.infer<typeof mattersList>;

export type MatterNextAction = z.infer<typeof matterNextActionSchema>;

export type MatterWorkspace = z.infer<typeof matterWorkspaceSchema>;

export type MatterDashboardSummary = z.infer<typeof matterDashboardSummary>;

export type MatterPortfolioHealth = z.infer<typeof matterPortfolioHealth>;

export type MatterHearingPortfolio = z.infer<typeof matterHearingPortfolio>;

export type MatterHearingFollowUp = z.infer<typeof matterHearingFollowUp>;

export type MatterComplianceExtractionRun = z.infer<typeof matterComplianceExtractionRun>;

export type MatterComplianceItem = z.infer<typeof matterComplianceItem>;

export type MatterComplianceListResponse = z.infer<typeof matterComplianceListResponse>;

export type NextHearingHistoryRecord = z.infer<typeof nextHearingHistoryRecord>;

export type NextHearingSuggestionRecord = z.infer<typeof nextHearingSuggestionRecord>;

export type NextHearingHistoryResponse = z.infer<typeof nextHearingHistoryResponse>;

export type MatterBillingRate = z.infer<typeof matterBillingRate>;

export type MatterBillingProfile = z.infer<typeof matterBillingProfile>;

export type MatterBillingProfileListResponse = z.infer<typeof matterBillingProfileListResponse>;

export type InvoiceNumberPreviewResponse = z.infer<typeof invoiceNumberPreviewResponse>;

export type CauseListRow = z.infer<typeof causeListRow>;

export type CauseListPreviewResponse = z.infer<typeof causeListPreviewResponse>;

export type MatterTag = z.infer<typeof matterTag>;

export type MatterTagsList = z.infer<typeof matterTagsList>;

export type ForumCatalogEntry = z.infer<typeof forumCatalogEntry>;

export type ForumCatalogResponse = z.infer<typeof forumCatalogResponse>;

export type ForumCatalogAliasType = z.infer<typeof forumCatalogAliasType>;

export type ForumCatalogAliasVerificationStatus = z.infer<
  typeof forumCatalogAliasVerificationStatus
>;

export type ForumCatalogAliasRecord = z.infer<typeof forumCatalogAliasRecord>;

export type ForumCatalogAliasListResponse = z.infer<typeof forumCatalogAliasListResponse>;


export const matterTimelineItem = z.object({
  id: z.string(),
  event_type: z.enum([
    "hearing",
    "court_order",
    "document",
    "deadline",
    "task",
    "activity",
    "ip_event",
  ]),
  event_date: z.string(),
  event_time: z.string().nullable().optional(),
  title: z.string(),
  status: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  source_type: z.string(),
  source_id: z.string().nullable().optional(),
  badges: z.array(z.string()).optional().default([]),
  links: z.object({
    matter: z.string(),
    document: z.string().nullable().optional(),
    ip_docket: z.string().nullable().optional(),
  }),
  order_kind: z.string().nullable().optional(),
  is_interim_order: z.boolean().optional().default(false),
  stay_status: z.string().nullable().optional(),
  stay_effective_until: z.string().nullable().optional(),
  linked_attachment_id: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.union([z.string(), z.boolean(), z.number(), z.null()])).optional().default({}),
});


export const matterTimelineResponse = z.object({
  matter_id: z.string(),
  sort: z.enum(["asc", "desc"]),
  items: z.array(matterTimelineItem),
  next_cursor: z.string().nullable().optional(),
  generated_at: z.string(),
});


export type MatterTimelineItem = z.infer<typeof matterTimelineItem>;

export type MatterTimelineResponse = z.infer<typeof matterTimelineResponse>;


export const matterAuditEvent = z.object({
  id: z.string(),
  company_id: z.string(),
  actor_type: z.string(),
  actor_membership_id: z.string().nullable(),
  actor_label: z.string().nullable(),
  matter_id: z.string().nullable(),
  action: z.string(),
  target_type: z.string(),
  target_id: z.string().nullable(),
  result: z.string(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  request_id: z.string().nullable().optional(),
  created_at: z.string(),
});


export const matterAuditList = z.object({
  matter_id: z.string(),
  events: z.array(matterAuditEvent),
  total: z.number().int().nullable().optional(),
  limit: z.number().int(),
  offset: z.number().int(),
  next_cursor: z.string().nullable().optional(),
});

export type MatterAuditEvent = z.infer<typeof matterAuditEvent>;

export type MatterAuditList = z.infer<typeof matterAuditList>;


export const hearingPackItemKind = z.enum([
  "chronology",
  "last_order",
  "pending_compliance",
  "issue",
  "opposition_point",
  "authority_card",
  "oral_point",
]);


export const hearingPackItem = z.object({
  id: z.string(),
  item_type: hearingPackItemKind,
  title: z.string(),
  body: z.string(),
  rank: z.number().int(),
  source_ref: z.string().nullable(),
  created_at: z.string(),
});


export const hearingPack = z.object({
  id: z.string(),
  matter_id: z.string(),
  hearing_id: z.string().nullable(),
  generated_by_membership_id: z.string().nullable(),
  reviewed_by_membership_id: z.string().nullable(),
  model_run_id: z.string().nullable(),
  status: z.enum(["draft", "reviewed"]),
  summary: z.string(),
  review_required: z.boolean(),
  generated_at: z.string(),
  reviewed_at: z.string().nullable(),
  items: z.array(hearingPackItem),
});


export type HearingPackItemKind = z.infer<typeof hearingPackItemKind>;

export type HearingPackItem = z.infer<typeof hearingPackItem>;

export type HearingPack = z.infer<typeof hearingPack>;
