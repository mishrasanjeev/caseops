import { z } from "zod";
import { calendarEventSyncStatus } from "./schemas-calendar";


// BUG-039 (Hari 2026-05-09) — bounded manual bulk Outlook sync.
export const outlookConfigurationItemStatus = z.object({
  name: z.string(),
  configured: z.boolean(),
});


export const outlookApprovalItemStatus = z.object({
  key: z.string(),
  label: z.string(),
  approved: z.boolean(),
});


export const outlookMachineReadinessControlStatus = z.object({
  key: z.string(),
  label: z.string(),
  version: z.string(),
  status: z.enum(["passed", "failed", "blocked", "not_run"]),
  detail: z.string().nullable().optional(),
});


const LEGACY_CONNECTOR_MACHINE_CONTROL_VERSION = "legacy-api-unversioned";

const legacyMachineControlUnavailable = {
  key: "machine_controls_unavailable",
  label: "Machine readiness controls unavailable",
  version: LEGACY_CONNECTOR_MACHINE_CONTROL_VERSION,
  status: "blocked",
  detail: "Wait for the connector-readiness API revision before enabling automation.",
} as const;


export const outlookTenantConfigurationResponse = z.object({
  provider: z.literal("outlook").default("outlook"),
  configured: z.boolean(),
  config_source: z.enum(["tenant_admin", "environment", "missing"]),
  enabled: z.boolean(),
  required_config: z.array(outlookConfigurationItemStatus),
  required_approvals: z.array(outlookApprovalItemStatus),
  machine_control_version: z
    .string()
    .default(LEGACY_CONNECTOR_MACHINE_CONTROL_VERSION),
  machine_controls: z
    .array(outlookMachineReadinessControlStatus)
    .default([legacyMachineControlUnavailable]),
  approved_scopes: z.array(z.string()).default([]),
  missing_config_names: z.array(z.string()).default([]),
  missing_approval_keys: z.array(z.string()).default([]),
  missing_machine_control_keys: z
    .array(z.string())
    .default([legacyMachineControlUnavailable.key]),
  connection_count: z.number().int().min(0),
  connected_account_count: z.number().int().min(0),
  last_test_status: z
    .enum(["passed", "failed", "blocked", "not_run"])
    .default("not_run"),
  last_tested_at: z.string().nullable(),
  last_error_redacted: z.string().nullable(),
  adp20_readiness: z.enum([
    "blocked_pending_admin_configuration",
    "ready_for_adp20_implementation",
  ]),
  expected_redirect_uri: z.string().nullable().optional(),
}).transform((value) =>
  value.machine_control_version === LEGACY_CONNECTOR_MACHINE_CONTROL_VERSION
    ? {
        ...value,
        last_test_status: "blocked" as const,
        adp20_readiness: "blocked_pending_admin_configuration" as const,
      }
    : value,
);


export const outlookReadinessCheckResult = z.object({
  key: z.string(),
  label: z.string(),
  status: z.enum(["passed", "failed", "blocked", "not_run"]),
  detail: z.string().nullable().optional(),
});


export const outlookReadinessTestResponse = z.object({
  provider: z.literal("outlook").default("outlook"),
  status: z.enum(["passed", "failed", "blocked", "not_run"]),
  checks: z.array(outlookReadinessCheckResult),
  machine_control_version: z
    .string()
    .default(LEGACY_CONNECTOR_MACHINE_CONTROL_VERSION),
  adp20_readiness: z.enum([
    "blocked_pending_admin_configuration",
    "ready_for_adp20_implementation",
  ]),
  tested_at: z.string(),
}).transform((value) =>
  value.machine_control_version === LEGACY_CONNECTOR_MACHINE_CONTROL_VERSION
    ? {
        ...value,
        status: "blocked" as const,
        adp20_readiness: "blocked_pending_admin_configuration" as const,
      }
    : value,
);


export const googleWorkspaceConfigurationItemStatus = z.object({
  name: z.string(),
  configured: z.boolean(),
});


export const googleWorkspaceApprovalItemStatus = z.object({
  key: z.string(),
  label: z.string(),
  approved: z.boolean(),
});


export const googleWorkspaceMachineReadinessControlStatus = z.object({
  key: z.string(),
  label: z.string(),
  version: z.string(),
  status: z.enum(["passed", "failed", "blocked", "not_run"]),
  detail: z.string().nullable().optional(),
});


export const googleWorkspaceConnectionCounts = z.object({
  calendar_connection_count: z.number().int().min(0),
  gmail_connection_count: z.number().int().min(0),
  drive_connection_count: z.number().int().min(0),
  connected_calendar_account_count: z.number().int().min(0),
  connected_gmail_account_count: z.number().int().min(0),
  connected_drive_account_count: z.number().int().min(0),
});


export const googleWorkspaceTenantConfigurationResponse = z.object({
  provider: z.literal("google_workspace").default("google_workspace"),
  configured: z.boolean(),
  config_source: z.enum(["tenant_admin", "environment", "missing"]),
  enabled: z.boolean(),
  calendar_enabled: z.boolean(),
  gmail_enabled: z.boolean(),
  drive_enabled: z.boolean(),
  required_config: z.array(googleWorkspaceConfigurationItemStatus),
  required_approvals: z.array(googleWorkspaceApprovalItemStatus),
  machine_control_version: z
    .string()
    .default(LEGACY_CONNECTOR_MACHINE_CONTROL_VERSION),
  machine_controls: z
    .array(googleWorkspaceMachineReadinessControlStatus)
    .default([legacyMachineControlUnavailable]),
  approved_scopes: z.array(z.string()).default([]),
  missing_config_names: z.array(z.string()).default([]),
  missing_approval_keys: z.array(z.string()).default([]),
  missing_machine_control_keys: z
    .array(z.string())
    .default([legacyMachineControlUnavailable.key]),
  connection_counts: googleWorkspaceConnectionCounts,
  last_test_status: z
    .enum(["passed", "failed", "blocked", "not_run"])
    .default("not_run"),
  last_tested_at: z.string().nullable(),
  last_error_redacted: z.string().nullable(),
  readiness: z.enum([
    "blocked_pending_admin_configuration",
    "ready_for_user_connections",
  ]),
}).transform((value) =>
  value.machine_control_version === LEGACY_CONNECTOR_MACHINE_CONTROL_VERSION
    ? {
        ...value,
        last_test_status: "blocked" as const,
        readiness: "blocked_pending_admin_configuration" as const,
      }
    : value,
);


export const googleWorkspaceReadinessCheckResult = z.object({
  key: z.string(),
  label: z.string(),
  status: z.enum(["passed", "failed", "blocked", "not_run"]),
  detail: z.string().nullable().optional(),
});


export const googleWorkspaceReadinessTestResponse = z.object({
  provider: z.literal("google_workspace").default("google_workspace"),
  status: z.enum(["passed", "failed", "blocked", "not_run"]),
  checks: z.array(googleWorkspaceReadinessCheckResult),
  machine_control_version: z
    .string()
    .default(LEGACY_CONNECTOR_MACHINE_CONTROL_VERSION),
  readiness: z.enum([
    "blocked_pending_admin_configuration",
    "ready_for_user_connections",
  ]),
  tested_at: z.string(),
}).transform((value) =>
  value.machine_control_version === LEGACY_CONNECTOR_MACHINE_CONTROL_VERSION
    ? {
        ...value,
        status: "blocked" as const,
        readiness: "blocked_pending_admin_configuration" as const,
      }
    : value,
);


export const outlookBulkSyncItem = z.object({
  source_type: z.enum(["matter_hearing", "matter_deadline", "matter_task"]),
  source_id: z.string(),
  sync_status: z.union([calendarEventSyncStatus, z.literal("skipped")]),
  matter_id: z.string().nullable(),
  matter_title: z.string().nullable(),
  provider_event_id: z.string().nullable().optional(),
  last_error: z.string().nullable().optional(),
  skip_reason: z.string().nullable().optional(),
});


export const outlookBulkSyncResponse = z.object({
  examined: z.number().int(),
  created: z.number().int(),
  updated: z.number().int(),
  failed: z.number().int(),
  skipped: z.number().int(),
  items: z.array(outlookBulkSyncItem),
  durable_automation: z.enum([
    "blocked_pending_provider_approval",
    "caseops_to_outlook_hearings_ready",
  ]),
});


export const tenantDataGovernanceIntegrityCheck = z.object({
  check_id: z.string(),
  status: z.enum(["ok", "findings", "unavailable"]),
  summary: z.string(),
  findings: z.array(z.string()),
  blocked_by: z.string().nullable(),
});


export const tenantDataGovernanceIntegrityReport = z.object({
  checks: z.array(tenantDataGovernanceIntegrityCheck),
  ok_count: z.number().int().min(0),
  finding_count: z.number().int().min(0),
  unavailable_count: z.number().int().min(0),
  is_complete: z.boolean(),
});


// Aggregate preservation state deliberately excludes hold titles, authorities,
// requester/approver identities, scopes, and held-item references.
export const tenantLegalHoldSummary = z.object({
  draft_count: z.number().int().min(0),
  active_count: z.number().int().min(0),
  released_count: z.number().int().min(0),
  cancelled_count: z.number().int().min(0),
  active_company_wide_count: z.number().int().min(0),
  active_scoped_count: z.number().int().min(0),
  active_item_count: z.number().int().min(0),
  preservation_effective: z.boolean(),
});


const tenantDataOperationType = z.enum([
  "tenant_export",
  "retention_purge",
  "tenant_offboarding",
  "restore_validation",
]);


const tenantDataOperationApprovalStatus = z.enum([
  "not_requested",
  "requested",
  "rejected",
]);


export const tenantDataOperationDryRunInput = z.object({
  operationType: tenantDataOperationType,
  requestEvidenceRef: z.string().min(1).max(512),
  items: z.array(
    z.object({
      dataClassId: z.string().min(1).max(160),
      targetType: z.string().min(1).max(80),
      targetReferenceHash: z.string().regex(/^[0-9a-f]{64}$/),
      candidateRecordCount: z.number().int().min(0),
      estimatedBytes: z.number().int().min(0),
      detailRedacted: z.string().max(500).nullable().optional(),
    }),
  ).min(1).max(500),
  retentionPolicyVersionId: z.string().max(36).nullable().optional(),
  asOf: z.string().nullable().optional(),
});


export const tenantDataOperationTenantDryRunInput = z.object({
  operationType: tenantDataOperationType,
  dataClassIds: z.array(z.string().min(1).max(160)).min(1).max(50),
  requestEvidenceRef: z.string().max(512).nullable().optional(),
});


export const tenantDataClassCatalogResponse = z.object({
  data_classes: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      confidentiality: z.string(),
    }),
  ),
});


export const tenantDataOperationDryRunSummary = z.object({
  id: z.string(),
  operation_type: tenantDataOperationType,
  execution_mode: z.literal("dry_run"),
  status: z.literal("dry_run_complete"),
  approval_status: tenantDataOperationApprovalStatus,
  rejection_reason: z.string().nullable(),
  request_scope_hash: z.string(),
  manifest_hash: z.string(),
  request_evidence_ref: z.string(),
  completed_at: z.string(),
  as_of: z.string(),
  // Set once approved. The manifest itself keeps `approval_status: "requested"`
  // because the separate execute row is the record of the outcome, so this is
  // the only field that distinguishes an approved manifest from a pending one.
  approved_operation_id: z.string().nullable().default(null),
});


export const tenantDataOperationDryRunListResponse = z.object({
  operations: z.array(tenantDataOperationDryRunSummary),
});


export const tenantDataOperationDryRunRecord = tenantDataOperationDryRunSummary.extend({
  items: z.array(
    z.object({
      id: z.string(),
      data_class_id: z.string(),
      target_type: z.string(),
      target_reference_hash: z.string(),
      item_status: z.enum(["pending", "eligible", "held", "blocked"]),
      candidate_record_count: z.number().int().min(0),
      estimated_bytes: z.number().int().min(0),
      legal_hold_id: z.string().nullable(),
      safe_to_execute: z.literal(false),
      detail_redacted: z.string().nullable(),
    }),
  ),
  exclusions: z.array(z.unknown()),
  offboarding_plan: z.array(z.unknown()),
  dependency_plan: z.unknown().nullable(),
});


export const providerAdapterLegalCoverageRecord = z.object({
  jurisdiction: z.string(),
  office: z.string(),
  asset_types: z.array(z.string()).default([]),
  identifier_types: z.array(z.string()).default([]),
  register_fields: z.array(z.string()).default([]),
  document_types: z.array(z.string()).default([]),
  coverage_status: z.enum(["verified", "partial", "unverified"]),
  evidence_ref: z.string().nullable().default(null),
});


export const providerAdapterContractRecord = z.object({
  provider: z.string(),
  display_name: z.string(),
  domain: z.enum([
    "court_tracking",
    "ip_office_registry",
    "international_trademark_registry",
    "legal_research",
  ]),
  adapter_status: z.enum([
    "implemented",
    "implemented_default_off",
    "blocked_pending_provider_contract",
  ]),
  commercial_terms_status: z.enum([
    "support_matrix_governed",
    "runtime_metadata_governed",
    "public_source_terms_reviewed",
    "not_approved",
  ]),
  required_capabilities: z.array(z.string()).default([]),
  implemented_capabilities: z.array(z.string()).default([]),
  attribution_label: z.string(),
  cost_categories: z.array(z.string()).default([]),
  health_path: z.string().nullable().default(null),
  support_matrix_path: z.string().nullable().default(null),
  operations_path: z.string(),
  endpoint_paths: z.array(z.string()).default([]),
  legal_coverage: z.array(providerAdapterLegalCoverageRecord).default([]),
  activation_blockers: z.array(z.string()).default([]),
  limitations: z.array(z.string()).default([]),
});


export const providerReadinessRecord = z.object({
  provider: z.string(),
  display_name: z.string(),
  adp_slice: z.string(),
  state: z.enum([
    "blocked_missing_config",
    "blocked_pending_admin_approval",
    "foundation_available",
    "ready",
  ]),
  configured: z.boolean(),
  enabled: z.boolean(),
  external_calls_enabled: z.boolean(),
  durable_workflow_available: z.boolean(),
  required_config_names: z.array(z.string()).default([]),
  missing_config_names: z.array(z.string()).default([]),
  required_approval_keys: z.array(z.string()).default([]),
  missing_approval_keys: z.array(z.string()).default([]),
  endpoint_paths: z.array(z.string()).default([]),
  idempotency_fields: z.array(z.string()).default([]),
  change_detection_fields: z.array(z.string()).default([]),
  review_queue: z.string().nullable(),
  retry_dead_letter: z.string(),
  limitations: z.array(z.string()).default([]),
  adapter_contract: providerAdapterContractRecord.nullable().optional(),
});


export const providerReadinessListResponse = z.object({
  providers: z.array(providerReadinessRecord),
});


export const tenantConnectorRecord = z.object({
  key: z.string(),
  name: z.string(),
  category: z.string(),
  provider: z.string(),
  status: z.enum([
    "healthy",
    "degraded",
    "blocked",
    "disabled",
    "configured",
    "missing_config",
    "connected",
    "token_expired",
    "scope_missing",
    "rate_limited",
    "provider_outage",
    "blocked_by_policy",
  ]),
  enabled: z.boolean(),
  configured: z.boolean(),
  blocked: z.boolean(),
  healthy: z.boolean(),
  degraded: z.boolean(),
  last_success: z.string().nullable(),
  last_failure: z.string().nullable(),
  next_run: z.string().nullable(),
  webhook_status: z.string().nullable(),
  polling_status: z.string().nullable().optional(),
  rate_limit_status: z.string().nullable().optional(),
  token_expiry: z.string().nullable(),
  token_refresh_status: z.string().nullable().optional(),
  required_scopes: z.array(z.string()).default([]),
  granted_scopes: z.array(z.string()).default([]),
  missing_scopes: z.array(z.string()).default([]),
  error_category: z.string().nullable().optional(),
  disabled_reason: z.string().nullable().optional(),
  last_checked_at: z.string().nullable().optional(),
  operational_alerts: z.array(z.string()).default([]),
  setup_actions: z.array(z.string()).default([]),
  required_config_names: z.array(z.string()).default([]),
  scopes: z.array(z.string()).default([]),
  runbook_link: z.string().nullable(),
  provider_operations_link: z.string().nullable(),
});


export const connectorRecord = tenantConnectorRecord.extend({
  internal_cost_label: z.string().nullable(),
  risk_label: z.string().nullable(),
  platform_notes: z.array(z.string()).default([]),
});


export const tenantConnectorRegistryResponse = z.object({
  connectors: z.array(tenantConnectorRecord),
});


export const connectorRegistryResponse = z.object({
  connectors: z.array(connectorRecord),
});


export const connectorHealthRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  provider: z.string(),
  configured_state: tenantConnectorRecord.shape.status,
  connected_state: tenantConnectorRecord.shape.status,
  last_success_at: z.string().nullable(),
  last_failure_at: z.string().nullable(),
  error_category: z.string().nullable(),
  required_scopes: z.array(z.string()).default([]),
  granted_scopes: z.array(z.string()).default([]),
  missing_scopes: z.array(z.string()).default([]),
  token_expires_at: z.string().nullable(),
  token_refresh_status: z.string().nullable(),
  webhook_status: z.string().nullable(),
  polling_status: z.string().nullable(),
  rate_limit_status: z.string().nullable(),
  next_retry_at: z.string().nullable(),
  disabled_reason: z.string().nullable(),
  last_checked_at: z.string().nullable(),
  last_attempted_at: z.string().nullable(),
  last_good_at: z.string().nullable(),
  next_scheduled_at: z.string().nullable(),
  freshness_state: z.enum([
    "fresh",
    "stale",
    "never_succeeded",
    "disabled",
    "blocked",
    "unknown",
  ]),
  operational_state: z.enum(["healthy", "unhealthy", "disabled", "blocked"]),
  freshness_threshold_minutes: z.number().int().positive(),
  freshness_age_minutes: z.number().int().min(0).nullable(),
  response_class: z.enum([
    "success",
    "no_change",
    "timeout",
    "authentication",
    "rate_limit",
    "parse_error",
    "provider_outage",
    "configuration",
    "policy",
    "unknown",
  ]),
  operator_attention_required: z.boolean(),
  current_error_redacted: z.string().nullable(),
  operational_alerts: z.array(z.string()).default([]),
  setup_actions: z.array(z.string()).default([]),
  provider_operations_link: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const connectorHealthListResponse = z.object({
  health: z.array(connectorHealthRecord),
  healthy_count: z.number().int().min(0),
  unhealthy_count: z.number().int().min(0),
  stale_count: z.number().int().min(0),
  disabled_count: z.number().int().min(0),
});


export const microsoft365TenantConfigurationResponse = z.object({
  provider: z.literal("microsoft_365").default("microsoft_365"),
  configured: z.boolean(),
  enabled: z.boolean(),
  required_config: z.array(z.object({ name: z.string(), configured: z.boolean() })),
  required_approvals: z.array(
    z.object({ key: z.string(), label: z.string(), approved: z.boolean() }),
  ),
  approved_scopes: z.array(z.string()).default([]),
  missing_config_names: z.array(z.string()).default([]),
  missing_approval_keys: z.array(z.string()).default([]),
  mail_enabled: z.boolean(),
  calendar_enabled: z.boolean(),
  drive_enabled: z.boolean(),
  connection_count: z.number().int().min(0),
  connected_account_count: z.number().int().min(0),
  last_test_status: z.enum(["passed", "blocked", "not_run"]),
  last_tested_at: z.string().nullable(),
  last_error_redacted: z.string().nullable(),
  readiness: z.enum([
    "blocked_pending_admin_configuration",
    "ready_for_review_first_workflows",
  ]),
  // Nov 27 row 8: setup guidance computed by the server. The redirect URI is
  // the exact callback the Microsoft sign-in flow on this deployment uses.
  registration_model: z.literal("customer_entra_app_registration"),
  expected_redirect_uri: z.string(),
  callback_path: z.string(),
  saved_redirect_uri: z.string().nullable(),
  redirect_uri_matches_expected: z.boolean(),
  client_id: z.string().nullable(),
  tenant_id: z.string().nullable(),
  secret_saved: z.boolean(),
  required_permissions: z.array(
    z.object({
      scope: z.string(),
      kind: z.literal("delegated"),
      purpose: z.string(),
    }),
  ),
});


export const microsoft365ReadinessTestResponse = z.object({
  provider: z.literal("microsoft_365"),
  status: z.enum(["passed", "blocked", "not_run"]),
  checks: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      status: z.enum(["passed", "blocked", "not_run"]),
      detail: z.string().nullable().optional(),
    }),
  ),
  readiness: z.enum([
    "blocked_pending_admin_configuration",
    "ready_for_review_first_workflows",
  ]),
  tested_at: z.string(),
});


export type Microsoft365ReadinessTestResponse = z.infer<typeof microsoft365ReadinessTestResponse>;


export const providerCostProfileRecord = z.object({
  id: z.string(),
  category: z.enum([
    "case_refresh",
    "bulk_case_refresh",
    "llm",
    "llm_input",
    "llm_output",
    "embedding",
    "document_processing",
    "ocr_page",
    "translation_characters",
    "storage",
    "bandwidth_export",
    "payment_mdr",
    "payment_fixed_fee",
    "payment_refund_fee",
    "payment_chargeback_fee",
    "email",
    "sms",
    "whatsapp",
    "manual_support",
    "legal_source_search",
    "legal_source_document",
    "legal_source_original_document",
    "legal_source_fragment",
    "legal_source_metadata",
  ]),
  provider: z.string(),
  currency: z.literal("INR"),
  unit_amount_minor: z.number().int().nullable(),
  unit_amount_bps: z.number().int().nullable(),
  unit_label: z.string().nullable().optional(),
  effective_from: z.string(),
  effective_until: z.string().nullable(),
  status: z.enum(["active", "inactive"]),
  source: z.string().nullable(),
  tax_fee_notes: z.string().nullable().optional(),
  cost_basis: z.enum(["estimated", "actual"]).optional().default("estimated"),
  confidence_level: z.enum(["low", "medium", "high"]).optional().default("low"),
  evidence_ref: z.string().nullable().optional(),
  founder_approval_status: z
    .enum(["pending", "approved", "rejected"])
    .optional()
    .default("pending"),
  approved_at: z.string().nullable().optional(),
  approved_by_platform_admin_id: z.string().nullable().optional(),
  notes: z.string().nullable(),
  created_by_platform_admin_id: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const providerCostProfileListResponse = z.object({
  cost_profiles: z.array(providerCostProfileRecord),
});


export const marginSimulationRecord = z.object({
  id: z.string(),
  scenario_name: z.string().nullable(),
  plan_code: z.string().nullable().optional(),
  scenario_code: z.string().nullable().optional(),
  currency: z.literal("INR"),
  input: z.record(z.string(), z.unknown()),
  result: z.record(z.string(), z.unknown()),
  warnings: z.array(z.record(z.string(), z.unknown())),
  minimum_gross_margin_bps: z.number().int().optional().default(7000),
  uses_unapproved_estimated_costs: z.boolean().optional().default(true),
  readiness_blocked: z.boolean().optional().default(true),
  founder_approval_status: z
    .enum(["pending", "approved", "rejected"])
    .optional()
    .default("pending"),
  approved_at: z.string().nullable().optional(),
  approved_by_platform_admin_id: z.string().nullable().optional(),
  run_by_platform_admin_id: z.string().nullable(),
  created_at: z.string(),
});


export const marginSimulationListResponse = z.object({
  simulations: z.array(marginSimulationRecord),
});


export const marginReadinessResponse = z.object({
  minimum_gross_margin_bps: z.number().int(),
  blocked: z.boolean(),
  required_scenarios: z.array(
    z.object({
      scenario_code: z.string(),
      label: z.string(),
      latest_simulation_id: z.string().nullable(),
      latest_gross_margin_bps: z.number().int().nullable(),
      readiness_blocked: z.boolean(),
      uses_unapproved_estimated_costs: z.boolean(),
      missing: z.boolean().optional().default(false),
    }),
  ),
});


export const mfaSecurityStatusResponse = z.object({
  mfa_status: z.enum(["not_enrolled", "pending", "enrolled", "disabled"]),
  mfa_required: z.boolean(),
  mfa_enforced_at: z.string().nullable(),
  grace_period_ends_at: z.string().nullable(),
  recent_step_up_expires_at: z.string().nullable(),
  recovery_codes_remaining: z.number().int(),
  platform_admin_required: z.boolean().optional().default(false),
  tenant_admin_required: z.boolean().optional().default(false),
  all_users_required: z.boolean().optional().default(false),
});


export const mfaEnrollmentStartResponse = z.object({
  enrollment_id: z.string(),
  secret: z.string(),
  otpauth_url: z.string(),
  qr_svg: z.string(),
  status: z.literal("pending"),
});


export const mfaEnrollmentVerifyResponse = z.object({
  status: z.literal("enrolled"),
  recovery_codes: z.array(z.string()),
});


export const mfaStepUpResponse = z.object({
  status: z.literal("verified"),
  expires_at: z.string(),
});


export const pineLabsUatReadinessResponse = z.object({
  run_id: z.string(),
  run_status: z.string(),
  provider_mode: z.string(),
  environment: z.string(),
  complete: z.boolean(),
  missing_required_scenarios: z.array(z.string()),
  // The preceding API revision does not emit this field.  Defaulting to false
  // keeps a new web revision compatible and fail-closed during a rolling deploy.
  activation_prerequisites_met: z.boolean().default(false),
  production_activation_blocked: z.boolean(),
  activation_blockers: z.array(z.string()).default([]),
  latest_decision: z.record(z.string(), z.unknown()).nullable(),
  webhook_secret_configured: z.boolean().optional().default(false),
  live_checkout_enabled: z.boolean().optional().default(false),
  resolved_api_base_url: z.string().nullable().optional().default(null),
  scenarios: z.array(
    z.object({
      scenario_code: z.string(),
      label: z.string(),
      required: z.boolean(),
      result_status: z.string(),
      provider_order_id: z.string().nullable(),
      webhook_id: z.string().nullable(),
      observed_at: z.string().nullable(),
      operator_notes: z.string().nullable(),
      attachment_refs: z.array(z.string()),
    }),
  ),
});


export const productionBillingSignoffResponse = z.object({
  signoff_id: z.string(),
  status: z.string(),
  complete: z.boolean(),
  missing_required_checks: z.array(z.string()),
  signed_off_at: z.string().nullable(),
  notes: z.string().nullable(),
  checks: z.array(
    z.object({
      check_code: z.string(),
      label: z.string(),
      result_status: z.string(),
      evidence_ref: z.string().nullable(),
      operator_notes: z.string().nullable(),
      recorded_at: z.string().nullable(),
    }),
  ),
});


export const passwordResetReadinessResponse = z.object({
  reset_link_domain: z.string(),
  reset_path: z.string(),
  public_app_url: z.string(),
  email_provider: z.literal("sendgrid"),
  provider_configured: z.boolean(),
  sender_email_configured: z.boolean(),
  sender_name: z.string(),
  template_kind: z.literal("employee_password_reset_plain_text"),
  subject_template: z.string(),
  token_ttl_minutes: z.number().int(),
  debug_tokens_allowed: z.boolean(),
  non_prod_debug_tokens_only: z.boolean(),
  secrets_exposed: z.literal(false),
});


export const readinessClassification = z.enum([
  "live",
  "review-first",
  "provider-gated",
  "founder-only",
  "disabled until UAT",
  "planned",
]);


export const evidenceStatus = z.enum([
  "pending",
  "pass",
  "fail",
  "blocked",
  "not_applicable",
]);


export const secretRotationEvidenceRecord = z.object({
  id: z.string(),
  provider: z.string(),
  affected_app: z.string(),
  credential_label: z.string(),
  status: z.enum(["pending", "blocked", "rotated", "revoked", "validated", "not_applicable"]),
  old_credential_revoked: z.boolean(),
  validation_performed: z.boolean(),
  rotation_completed_at: z.string().nullable(),
  evidence_ref: z.string().nullable(),
  residual_risk: z.string().nullable(),
  operator_notes: z.string().nullable(),
  last_evidence_at: z.string(),
  recorded_by_platform_admin_id: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});


export const secretRotationEvidenceListResponse = z.object({
  complete: z.boolean(),
  not_ready_reasons: z.array(z.string()),
  records: z.array(secretRotationEvidenceRecord),
});


export const platformOperationalReadinessRecord = z.object({
  id: z.string().nullable(),
  category: z.string(),
  gate_code: z.string(),
  label: z.string(),
  status: evidenceStatus,
  readiness_classification: readinessClassification,
  blocker_reason: z.string().nullable(),
  evidence_ref: z.string().nullable(),
  evidence: z.record(z.string(), z.unknown()).nullable(),
  last_evidence_at: z.string().nullable(),
  owner_label: z.string().nullable(),
});


export const platformProductionReadinessGate = z.object({
  category: z.string(),
  gate_code: z.string(),
  label: z.string(),
  status: evidenceStatus,
  readiness_classification: readinessClassification,
  ready: z.boolean(),
  not_ready_reason: z.string().nullable(),
  evidence_ref: z.string().nullable(),
  last_evidence_at: z.string().nullable(),
});


export const platformProductionReadinessResponse = z.object({
  ready: z.boolean(),
  not_ready_reasons: z.array(z.string()),
  gates: z.array(platformProductionReadinessGate),
  secret_rotation: secretRotationEvidenceListResponse,
  operational_evidence: z.array(platformOperationalReadinessRecord),
});


export const tenantEnterpriseReadinessResponse = z.object({
  enterprise_identity: z.object({
    provider: z.literal("enterprise_identity"),
    readiness_classification: readinessClassification,
    oidc_status: z.string(),
    saml_status: z.string(),
    scim_status: z.string(),
    sso_enforcement_status: z.string(),
    enabled: z.boolean(),
    not_enabled_reason: z.string(),
    last_test_status: z.string(),
    last_tested_at: z.string().nullable(),
    required_evidence: z.array(z.string()),
  }),
  agent_trust_plane: z.object({
    provider: z.literal("agent_trust_plane"),
    readiness_classification: readinessClassification,
    autonomous_execution_enabled: z.literal(false),
    grant_count: z.number().int(),
    active_grant_count: z.number().int(),
    execution_count: z.number().int(),
    blocked_execution_count: z.number().int(),
    not_enabled_reason: z.string(),
  }),
  ai_governance: z.object({
    provider: z.literal("ai_governance"),
    readiness_classification: readinessClassification,
    approved_policy_count: z.number().int(),
    pending_policy_count: z.number().int(),
    blocked_policy_count: z.number().int(),
    legal_disclaimer_required: z.boolean(),
    regression_gates_required: z.boolean(),
  }),
});


export const financeListResponse = z.object({
  rows: z.array(z.record(z.string(), z.unknown())),
});


export const caseTrackingSupportMatrixTenantRecord = z.object({
  id: z.string(),
  provider: z.string(),
  court: z.string(),
  bench_jurisdiction: z.string().nullable(),
  lookup_method: z.string(),
  rate_limit: z.string().nullable(),
  freshness_sla: z.string().nullable(),
  legal_tos_status: z.string(),
  failure_code_mapping: z.record(z.string(), z.unknown()).nullable(),
  enabled: z.boolean(),
  status_notes: z.string().nullable(),
});


export const caseTrackingSupportMatrixTenantResponse = z.object({
  rows: z.array(caseTrackingSupportMatrixTenantRecord),
});


export const caseTrackingSupportMatrixAdminResponse = z.object({
  rows: z.array(
    caseTrackingSupportMatrixTenantRecord.extend({
      refresh_cost_minor: z.number().int(),
      bulk_refresh_cost_minor: z.number().int(),
      currency: z.literal("INR"),
      tenant_visible: z.boolean(),
      evidence_ref: z.string().nullable(),
      created_at: z.string(),
      updated_at: z.string(),
    }),
  ),
});

export type OutlookTenantConfigurationResponse = z.infer<
  typeof outlookTenantConfigurationResponse
>;

export type OutlookReadinessTestResponse = z.infer<
  typeof outlookReadinessTestResponse
>;

export type GoogleWorkspaceTenantConfigurationResponse = z.infer<
  typeof googleWorkspaceTenantConfigurationResponse
>;

export type GoogleWorkspaceReadinessTestResponse = z.infer<
  typeof googleWorkspaceReadinessTestResponse
>;

export type OutlookBulkSyncItem = z.infer<typeof outlookBulkSyncItem>;

export type OutlookBulkSyncResponse = z.infer<typeof outlookBulkSyncResponse>;

export type TenantDataGovernanceIntegrityCheck =
  z.infer<typeof tenantDataGovernanceIntegrityCheck>;

export type TenantDataGovernanceIntegrityReport =
  z.infer<typeof tenantDataGovernanceIntegrityReport>;

export type TenantLegalHoldSummary = z.infer<typeof tenantLegalHoldSummary>;

export type TenantDataOperationDryRunSummary =
  z.infer<typeof tenantDataOperationDryRunSummary>;

export type TenantDataOperationDryRunInput =
  z.infer<typeof tenantDataOperationDryRunInput>;

export type TenantDataOperationTenantDryRunInput =
  z.infer<typeof tenantDataOperationTenantDryRunInput>;

export type TenantDataClassCatalogResponse =
  z.infer<typeof tenantDataClassCatalogResponse>;

export type TenantDataOperationDryRunListResponse =
  z.infer<typeof tenantDataOperationDryRunListResponse>;

export type TenantDataOperationDryRunRecord =
  z.infer<typeof tenantDataOperationDryRunRecord>;

export type ProviderAdapterContractRecord = z.infer<
  typeof providerAdapterContractRecord
>;

export type ProviderReadinessRecord = z.infer<typeof providerReadinessRecord>;

export type ProviderReadinessListResponse =
  z.infer<typeof providerReadinessListResponse>;

export type ConnectorHealthRecord = z.infer<typeof connectorHealthRecord>;

export type ConnectorHealthListResponse = z.infer<typeof connectorHealthListResponse>;

export type Microsoft365TenantConfigurationResponse = z.infer<
  typeof microsoft365TenantConfigurationResponse
>;

export type TenantConnectorRecord = z.infer<typeof tenantConnectorRecord>;

export type ConnectorRecord = z.infer<typeof connectorRecord>;

export type TenantConnectorRegistryResponse = z.infer<
  typeof tenantConnectorRegistryResponse
>;

export type ConnectorRegistryResponse = z.infer<typeof connectorRegistryResponse>;

export type ProviderCostProfileRecord = z.infer<typeof providerCostProfileRecord>;

export type ProviderCostProfileListResponse = z.infer<
  typeof providerCostProfileListResponse
>;

export type MarginSimulationRecord = z.infer<typeof marginSimulationRecord>;

export type MarginSimulationListResponse = z.infer<typeof marginSimulationListResponse>;

export type MarginReadinessResponse = z.infer<typeof marginReadinessResponse>;

export type MFASecurityStatusResponse = z.infer<typeof mfaSecurityStatusResponse>;

export type MFAEnrollmentStartResponse = z.infer<typeof mfaEnrollmentStartResponse>;

export type MFAEnrollmentVerifyResponse = z.infer<typeof mfaEnrollmentVerifyResponse>;

export type MFAStepUpResponse = z.infer<typeof mfaStepUpResponse>;

export type PineLabsUatReadinessResponse = z.infer<typeof pineLabsUatReadinessResponse>;

export type ProductionBillingSignoffResponse = z.infer<
  typeof productionBillingSignoffResponse
>;

export type PasswordResetReadinessResponse = z.infer<
  typeof passwordResetReadinessResponse
>;

export type SecretRotationEvidenceListResponse = z.infer<
  typeof secretRotationEvidenceListResponse
>;

export type PlatformOperationalReadinessRecord = z.infer<
  typeof platformOperationalReadinessRecord
>;

export type PlatformProductionReadinessResponse = z.infer<
  typeof platformProductionReadinessResponse
>;

export type TenantEnterpriseReadinessResponse = z.infer<
  typeof tenantEnterpriseReadinessResponse
>;

export type FinanceListResponse = z.infer<typeof financeListResponse>;

export type CaseTrackingSupportMatrixTenantResponse = z.infer<
  typeof caseTrackingSupportMatrixTenantResponse
>;

export type CaseTrackingSupportMatrixAdminResponse = z.infer<
  typeof caseTrackingSupportMatrixAdminResponse
>;
