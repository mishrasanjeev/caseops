import { z } from "zod";


export const contractStatus = z.enum([
  "draft",
  "under_review",
  "negotiation",
  "executed",
  "expired",
  "terminated",
]);


export const contract = z.object({
  id: z.string(),
  company_id: z.string(),
  linked_matter_id: z.string().nullable(),
  owner_membership_id: z.string().nullable(),
  title: z.string(),
  contract_code: z.string(),
  counterparty_name: z.string().nullable(),
  contract_type: z.string(),
  contract_type_key: z.string().nullable().optional(),
  contract_type_notes: z.string().nullable().optional(),
  status: contractStatus,
  jurisdiction: z.string().nullable(),
  effective_on: z.string().nullable(),
  expires_on: z.string().nullable(),
  renewal_on: z.string().nullable(),
  auto_renewal: z.boolean(),
  currency: z.string(),
  total_value_minor: z.number().int().nullable(),
  summary: z.string().nullable(),
  previous_status: contractStatus.nullable().optional(),
  archived_at: z.string().nullable().optional(),
  is_archived: z.boolean().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const contractsList = z.object({
  company_id: z.string(),
  contracts: z.array(contract),
  next_cursor: z.string().nullable().optional(),
  total_count: z.number().int().nonnegative().nullable().optional(),
  archived_count: z.number().int().nonnegative().nullable().optional(),
});


// Hari-BUG-023 (2026-04-22): the values below MUST match
// db.models.OutsideCounselPanelStatus exactly. The previous list
// (preferred, approved, trial, inactive, blocked) appeared to be
// confused with the assignment-status enum and caused every workspace
// load to throw a Zod parse error on `panel_status`, which in turn
// made the Outside Counsel module appear broken (Hari-BUG-018).
export const panelStatus = z.enum([
  "active",
  "preferred",
  "inactive",
]);


export const outsideCounsel = z.object({
  id: z.string(),
  company_id: z.string(),
  name: z.string(),
  primary_contact_name: z.string().nullable(),
  primary_contact_email: z.string().nullable(),
  primary_contact_phone: z.string().nullable(),
  firm_city: z.string().nullable(),
  jurisdictions: z.array(z.string()),
  practice_areas: z.array(z.string()),
  panel_status: panelStatus,
  internal_notes: z.string().nullable(),
  total_matters_count: z.number().int(),
  active_matters_count: z.number().int(),
  total_spend_minor: z.number().int(),
  approved_spend_minor: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
});


// Every count and total is required by the API (OutsideCounselPortfolioSummary);
// optional fields here let the page invent zeros for a malformed response.
export const outsideCounselPortfolioSummary = z.object({
  profile_count: z.number().int(),
  total_counsel_count: z.number().int(),
  active_assignment_count: z.number().int(),
  total_agreed_minor: z.number().int(),
  total_budget_minor: z.number().int(),
  total_spend_minor: z.number().int(),
  approved_spend_minor: z.number().int(),
  total_paid_minor: z.number().int(),
  total_pending_minor: z.number().int(),
  pending_invoice_count: z.number().int(),
  overdue_invoice_count: z.number().int(),
  currency: z.string().default("INR"),
  currency_codes: z.array(z.string()).default(["INR"]),
  currency_count: z.number().int(),
  multi_currency: z.boolean(),
  outstanding_invoice_minor: z.number().int(),
  profitability_signal_minor: z.number().int(),
  payment_status_counts: z.record(z.string(), z.number().int()),
}).passthrough();


// Hari-BUG-018/023 follow-up (2026-04-22): assignment status MUST
// match db.models.OutsideCounselAssignmentStatus exactly. The
// previous enum had `declined` and `completed`, neither of which
// the backend emits — so any spend record with the canonical
// `active` or `closed` status would have crashed Zod parsing on
// the workspace fetch (same failure mode as panel_status drift).
export const outsideCounselAssignmentStatus = z.enum([
  "proposed",
  "approved",
  "active",
  "closed",
]);


export const outsideCounselAssignment = z.object({
  id: z.string(),
  company_id: z.string(),
  matter_id: z.string(),
  matter_title: z.string(),
  matter_code: z.string(),
  counsel_id: z.string(),
  counsel_name: z.string(),
  assigned_by_membership_id: z.string().nullable(),
  assigned_by_name: z.string().nullable(),
  role_summary: z.string().nullable(),
  budget_amount_minor: z.number().int().nullable(),
  fee_agreed_minor: z.number().int().nullable().optional(),
  currency: z.string(),
  status: outsideCounselAssignmentStatus,
  internal_notes: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});


// Hari-BUG-018/023 follow-up (2026-04-22): spend status MUST match
// db.models.OutsideCounselSpendStatus exactly. Backend emits
// `partially_approved` (a real outcome when a partner approves
// some line items but not others); the previous enum was missing
// it AND included `rejected` which the backend never emits.
export const outsideCounselSpendStatus = z.enum([
  "submitted",
  "approved",
  "partially_approved",
  "disputed",
  "paid",
]);


export const outsideCounselSpend = z.object({
  id: z.string(),
  company_id: z.string(),
  matter_id: z.string(),
  matter_title: z.string(),
  matter_code: z.string(),
  counsel_id: z.string(),
  counsel_name: z.string(),
  assignment_id: z.string().nullable(),
  description: z.string(),
  stage_label: z.string().nullable(),
  currency: z.string(),
  amount_minor: z.number().int(),
  approved_amount_minor: z.number().int().nullable(),
  paid_amount_minor: z.number().int().optional(),
  pending_amount_minor: z.number().int().optional(),
  status: outsideCounselSpendStatus,
  payment_status: outsideCounselSpendStatus.optional(),
  payment_tracking_status: z.enum(["unpaid", "partially_paid", "paid"]).optional(),
  invoice_reference: z.string().nullable().optional(),
  due_on: z.string().nullable().optional(),
  paid_on: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
}).passthrough();


export const outsideCounselMatterSpendSummary = z.object({
  matter_id: z.string(),
  matter_title: z.string(),
  matter_code: z.string(),
  currency: z.string().default("INR"),
  currency_codes: z.array(z.string()).default(["INR"]),
  currency_count: z.number().int(),
  multi_currency: z.boolean(),
  assigned_counsel_count: z.number().int(),
  invoice_count: z.number().int(),
  pending_invoice_count: z.number().int(),
  overdue_invoice_count: z.number().int(),
  total_agreed_minor: z.number().int(),
  total_spend_minor: z.number().int(),
  approved_spend_minor: z.number().int(),
  total_paid_minor: z.number().int(),
  total_pending_minor: z.number().int(),
  payment_status_counts: z.record(z.string(), z.number().int()),
}).passthrough();


export const outsideCounselWorkspace = z.object({
  summary: outsideCounselPortfolioSummary,
  profiles: z.array(outsideCounsel),
  assignments: z.array(outsideCounselAssignment).default([]),
  spend_records: z.array(outsideCounselSpend).default([]),
  matter_summaries: z.array(outsideCounselMatterSpendSummary).default([]),
}).passthrough();


export type Contract = z.infer<typeof contract>;

export type ContractsList = z.infer<typeof contractsList>;

export type OutsideCounsel = z.infer<typeof outsideCounsel>;

export type OutsideCounselWorkspace = z.infer<typeof outsideCounselWorkspace>;
