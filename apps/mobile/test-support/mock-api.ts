import type { SessionIdentity } from "../src/auth/types.ts";
import type { AuthorizedRequest } from "../src/domain/repository.ts";
import { createRepository } from "../src/domain/repository.ts";
import { createWorkspaceParityRepository } from "../src/domain/workspace-parity.ts";
import { createAsyncAiJobsRepository } from "../src/domain/ai-jobs.ts";
import { createAiResearchRepository } from "../src/domain/ai-research.ts";
import { createContractsIpOpsRepository } from "../src/domain/contracts-ip-ops.ts";
import { createLegalIntelVaultsRepository } from "../src/domain/legal-intel-vaults.ts";
import { createWorkflowsSpacesAdminRepository } from "../src/domain/workflows-spaces-admin.ts";
import { createDec22ParityRepository } from "../src/domain/dec22-parity.ts";
import { createSourceRecordsRepository } from "../src/domain/source-records.ts";
import { workspaceConductRepository } from "../src/domain/workspace-conduct.ts";
import {
  draftFixture,
  matterFixture,
  noteFixture,
  todayFixture,
  workspaceFixture,
} from "../src/domain/test-fixtures.ts";

export const TEST_MATTER_ID = "11111111-1111-4111-8111-111111111111";
export const TEST_COMPANY_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const TEST_USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const TEST_MEMBER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

export const FULL_CAPABILITIES = [
  "matters:read",
  "matters:write",
  "documents:upload",
  "drafts:write",
  "calendar:write",
  "billing:read",
  "billing:write",
  "clients:write",
  "contracts:read",
  "contracts:write",
  "ip:read",
  "ip:write",
  "research:read",
  "assistant:use",
  "workflows:write",
  "vaults:write",
  "knowledge:write",
  "shared_spaces:write",
  "admin:manage",
  "members:manage",
  "security:manage",
] as const;

export const TEST_IDENTITY: SessionIdentity = {
  company: {
    id: TEST_COMPANY_ID,
    name: "Chambers of A. Sharma",
    slug: "sharma-chambers",
  },
  user: {
    id: TEST_USER_ID,
    email: "asha@sharmachambers.in",
    full_name: "Asha Sharma",
  },
  membership: {
    id: TEST_MEMBER_ID,
    role: "owner",
  },
  capabilities: [...FULL_CAPABILITIES],
};

export function createMockMobileApi() {
  const calls: Array<{ method: string; path: string }> = [];
  const matter = matterFixture({
    id: TEST_MATTER_ID,
    company_id: TEST_COMPANY_ID,
    matter_code: "MAT-2026-001",
    title: "Sharma v. Acme Infra Ltd.",
    status: "active",
    lifecycle_version: 2,
    court_name: "Delhi High Court",
    cnr_number: "DLHC010012342026",
  });
  const note = noteFixture({
    id: "note-1",
    matter_id: TEST_MATTER_ID,
    body: "Interim stay continued till next date.",
    author_name: "Asha Sharma",
    author_membership_id: TEST_MEMBER_ID,
  });
  const draft = draftFixture({
    id: "dr-1",
    matter_id: TEST_MATTER_ID,
    title: "Application for Interim Injunction",
    versions: [
      {
        id: "version-current",
        draft_id: "dr-1",
        revision: 2,
        body: "1. The applicant seeks an ad-interim injunction under Order XXXIX Rules 1 and 2 CPC.",
        citations: ["(1992) 1 SCC 719"],
        verified_citation_count: 1,
      },
      {
        id: "version-1",
        draft_id: "dr-1",
        revision: 1,
        body: "Initial draft petition.",
        citations: [],
        verified_citation_count: 0,
      },
    ],
  });
  const workspace = workspaceFixture({
    matter,
    notes: [note],
    attachments: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        matter_id: TEST_MATTER_ID,
        original_filename: "Petition.pdf",
        processing_status: "indexed",
        created_at: "2026-12-18T10:00:00Z",
      },
    ],
    tasks: [
      {
        id: "33333333-3333-4333-8333-333333333333",
        matter_id: TEST_MATTER_ID,
        title: "File rejoinder affidavit",
        description: null,
        status: "todo",
        priority: "high",
        source_type: "user",
        due_on: "2026-12-22",
        owner_name: "Asha Sharma",
        updated_at: "2026-12-18T10:00:00Z",
        cancelled_by_matter_disposal: false,
        immutable_lifecycle_history: false,
      },
    ],
    hearings: [],
    activity: [
      {
        id: "act-1",
        title: "Hearing recorded",
        detail: "Listed before Court 4",
        created_at: "2026-12-18T12:00:00Z",
        actor_name: "Asha Sharma",
      },
    ],
  });
  const todayRaw = todayFixture({
    today: "2026-12-19",
    horizon_days: 7,
    hearings_next_7d: [
      {
        id: "hr-1",
        matter,
        hearing_on: "2026-12-20",
        forum_name: "Delhi High Court",
        purpose: "Final Arguments",
      },
    ],
    tasks_due_or_overdue: [
      {
        id: "tsk-1",
        matter,
        title: "File rejoinder affidavit",
        due_on: "2026-12-20",
        status: "todo",
        priority: "high",
      },
    ],
    deadlines_next_7d: [
      {
        id: "dl-1",
        matter,
        title: "Statutory limitation reply",
        due_on: "2026-12-21",
        status: "open",
        severity: "critical",
      },
    ],
    overdue_invoices: [
      {
        id: "inv-1",
        invoice_number: "INV-2026-01",
        status: "overdue",
        due_on: "2026-12-01",
        days_overdue: 18,
        currency: "INR",
        total_amount_minor: 2500000,
        matter,
      },
    ],
    ip_coverage_actions: [
      {
        coverage_id: "cov-1",
        docket_id: "ip-1",
        docket_title: "CASEOPS Wordmark",
        kind: "acknowledge",
        critical: true,
        due_on: "2026-12-24",
        deadline_title: "FER Response",
        reason: "Unacknowledged statutory deadline",
      },
    ],
  });

  const vaultObj = {
    id: "v-1",
    name: "M&A Diligence Room",
    vault_code: "VLT-01",
    practice_type: "corporate",
    status: "active",
    document_count: 2,
    is_shared_external: false,
    linked_matter_id: TEST_MATTER_ID,
    linked_matter_code: "MAT-2026-001",
    linked_matter_title: matter.title,
    can_delete: true,
    created_at: "2026-12-10T00:00:00Z",
    updated_at: "2026-12-19T00:00:00Z",
  };
  const vaultDoc = {
    id: "vd-1",
    vault_id: "v-1",
    folder_path: "/agreements",
    filename: "SPA.pdf",
    content_type: "application/pdf",
    byte_size: 4096,
    page_count: 18,
    char_count: 14000,
    processing_status: "ready",
    extracted_text: "Clause 10: Liability cap shall not exceed 20% of purchase price.",
    pages: [{ page_number: 1, text: "SPA Clause 10 text", headings: ["10. Indemnity"] }],
    created_at: "2026-12-12T00:00:00Z",
  };
  const vaultCell = {
    id: "vc-1",
    review_table_id: "rt-1",
    vault_document_id: "vd-1",
    column_key: "cap",
    extracted_value: "20% of purchase price",
    verbatim_quote: "shall not exceed 20%",
    page_number: 1,
    confidence: 0.94,
    risk_level: "medium",
    review_status: "pending",
  };
  const vaultMatrix = {
    table: {
      id: "rt-1",
      vault_id: "v-1",
      name: "M&A Matrix",
      template_key: "ma-dd",
      columns: [{ key: "cap", label: "Liability Cap", data_type: "text", extraction_instructions: "Find cap" }],
      last_run_status: "completed",
      last_run_at: "2026-12-19T00:00:00Z",
    },
    documents: [vaultDoc],
    cells: [vaultCell],
    summary_stats: {
      total_cells: 1,
      populated_cells: 1,
      approved_cells: 0,
      flagged_cells: 0,
      pending_cells: 1,
      high_risk_cells: 0,
      total_char_indexed: 14000,
    },
  };
  const circular = {
    id: "cir-1",
    regulator_code: "RBI",
    circular_number: "RBI/2026-27/12",
    title: "Master Direction on Digital Lending",
    document_kind: "master_direction",
    issue_date: "2026-04-01",
    legal_status: "in_force",
    summary: "Lending disclosure norms",
    body_text: "All regulated entities shall disclose KFS.",
  };
  const spaceComment = {
    comment_id: "cm-1",
    item_id: "it-1",
    author_name: "Asha Sharma",
    author_side: "firm",
    stance: "proposed_revision",
    body: "Propose 12 months cap",
    clause_ref: "10.2",
    proposed_redline_text: "Capped at 12 months fees",
    created_at: "2026-12-19T09:00:00Z",
  };
  const spaceItem = {
    item_id: "it-1",
    item_type: "redline",
    title: "SPA Indemnity Redline",
    content_text: "Revised liability cap text",
    clause_ref: "10.2",
    shared_by_name: "Asha Sharma",
    shared_by_side: "firm",
    turnaround_due_on: "2026-12-24",
    status: "awaiting_client_review",
    comments: [spaceComment],
    shared_at: "2026-12-18T10:00:00Z",
  };
  const spaceObj = {
    id: "sp-1",
    name: "Acme Acquisition Room",
    space_slug: "acme-acq",
    description: "External client redline workspace",
    matter_id: TEST_MATTER_ID,
    matter_code: "MAT-2026-001",
    matter_title: matter.title,
    client_id: "cl-1",
    client_name: "Acme Infra Ltd.",
    vault_id: "v-1",
    vault_name: "M&A Diligence Room",
    status: "active",
    allow_client_uploads: true,
    allow_shared_ai_qa: true,
    require_portal_mfa: false,
    shared_item_count: 1,
    comment_count: 1,
    participants: [{ email: "gc@acme.in", full_name: "Meera Nair", organization: "Acme", side: "client" }],
    items: [spaceItem],
    updated_at: "2026-12-19T10:00:00Z",
  };
  const runObj = {
    id: "run-1",
    template_id: "tpl-1",
    matter_id: TEST_MATTER_ID,
    workflow_name: "Opposition Brief Audit",
    builtin_template_key: "brief-audit",
    durable_dispatch_mode: "durable",
    status: "awaiting_approval",
    current_step_id: "step-2",
    step_results: [
      { step_id: "step-1", node_type: "extract", title: "Extract citations", status: "completed", summary: "Found 4 citations" },
      { step_id: "step-2", node_type: "hitl", title: "Counsel Approval", status: "awaiting_approval", summary: "Review adverse citation" },
    ],
    created_at: "2026-12-19T08:00:00Z",
    updated_at: "2026-12-19T08:30:00Z",
  };
  const transcriptObj = {
    id: "tr-1",
    matter_id: TEST_MATTER_ID,
    title: "Delhi HC Hearing Dec 18",
    recording_kind: "court_hearing",
    language_code: "en-IN",
    duration_seconds: 95,
    media_filename: "hearing-dec18.vtt",
    status: "completed",
    transcript_text: "Counsel submitted that the notice was served on 10 December.",
    full_transcript_text: "Counsel submitted that the notice was served on 10 December.",
    segments: [{ segment_index: 0, start_ms: 0, end_ms: 15000, timestamp_label: "00:00", start_seconds: 0, end_seconds: 15, speaker: "Justice Mehta", text: "List on 20 December." }],
    contradictions: [
      {
        contradiction_id: "c-1",
        claim: "Service date",
        timestamp_label: "00:05",
        speaker: "Counsel",
        oral_statement: "Notice was served on 10 December",
        transcript_excerpt: "10 December",
        pleading_excerpt: "14 December",
        conflict_type: "date_discrepancy",
        severity: "high",
        explanation: "Four-day discrepancy",
      },
    ],
    created_at: "2026-12-18T14:00:00Z",
  };
  const contractItem = {
    id: "ct-1",
    contract_code: "CTR-2026-01",
    title: "Master Services Agreement",
    contract_type: "msa",
    status: "active",
    counterparty_name: "Acme Infra Ltd.",
    matter_id: TEST_MATTER_ID,
    effective_on: "2026-01-01",
    expires_on: "2027-01-01",
    renewal_notice_days: 30,
    auto_renew: true,
    value_minor: 15000000,
    currency: "INR",
    governing_law: "India",
    obligations_count: 1,
    obligations: [
      {
        id: "ob-1",
        contract_id: "ct-1",
        title: "Quarterly audit report",
        obligation_type: "reporting",
        due_on: "2026-12-30",
        status: "open",
        owner_name: "Asha Sharma",
        responsible_party: "Vendor",
        clause_reference: "Cl. 4.2",
        notes: "Send to GC",
      },
    ],
    updated_at: "2026-12-19T00:00:00Z",
  };
  const ipDocketItem = {
    id: "ip-1",
    docket_code: "TM-2026-001",
    title: "CASEOPS Wordmark",
    ip_type: "trademark",
    status: "prosecution",
    jurisdiction: "IN",
    application_number: "5891234",
    registration_number: null,
    filing_date: "2025-06-01",
    classes: ["9", "42"],
    owner_name: "Acme Infra Ltd.",
    matter_id: TEST_MATTER_ID,
    next_deadline_on: "2026-12-24",
    deadlines: [
      {
        id: "ipd-1",
        docket_id: "ip-1",
        title: "FER Reply",
        due_on: "2026-12-24",
        status: "open",
        severity: "critical",
        rule_code: "TM_FER_30D",
      },
    ],
  };

  const request: AuthorizedRequest = async <T,>(
    path: string,
    init?: RequestInit,
  ): Promise<T> => {
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, path });
    const basePath = path.split("?")[0];

    // Core workspace & matters
    if (basePath === "/api/today" || basePath === "/api/me/today") return todayRaw as T;
    if ((basePath === "/api/matters" || basePath === "/api/matters/") && method === "GET") {
      return { matters: [matter], next_cursor: null } as T;
    }
    if ((basePath === "/api/matters" || basePath === "/api/matters/") && method === "POST") {
      return matter as T;
    }
    if (basePath === `/api/matters/${TEST_MATTER_ID}/workspace`) {
      return workspace as T;
    }
    if (basePath === `/api/matters/${TEST_MATTER_ID}/notes` && method === "POST") {
      return note as T;
    }
    if (basePath === `/api/matters/${TEST_MATTER_ID}/attachments` && method === "GET") {
      return {
        matter_id: TEST_MATTER_ID,
        lifecycle_version: 2,
        attachments: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            matter_id: TEST_MATTER_ID,
            original_filename: "Petition.pdf",
            content_type: "application/pdf",
            size_bytes: 12000,
            sha256_hex: "a".repeat(64),
            processing_status: "indexed",
            source_kind: "upload",
            created_at: "2026-12-18T10:00:00Z",
          },
        ],
        next_cursor: null,
        storage_governance: {
          state: "ok",
          quota_bytes: 100 * 1024 * 1024,
          used_bytes: 12000,
          remaining_bytes: 99 * 1024 * 1024,
          max_upload_size_bytes: 20 * 1024 * 1024,
          warning_threshold_percent: 80,
        },
      } as T;
    }
    if (basePath.endsWith("/drafts") && method === "GET") {
      return { drafts: [draft] } as T;
    }
    if (basePath.includes("/drafts/dr-1")) {
      return draft as T;
    }
    if (basePath.endsWith("/drafts") && method === "POST") {
      return draft as T;
    }
    if (basePath.endsWith("/tasks") || basePath.endsWith("/hearings") || basePath.endsWith("/deadlines")) {
      if (method === "POST") {
        return {
          id: "rec-new",
          matter_id: TEST_MATTER_ID,
          title: "New item",
          status: "open",
          due_on: "2026-12-25",
          hearing_on: "2026-12-25",
          lifecycle_version: 2,
        } as T;
      }
      return { items: [], tasks: [], hearings: [], deadlines: [] } as T;
    }

    // Calendar & Court Ops
    if (basePath === "/api/calendar/agenda") {
      const qs = new URLSearchParams(path.split("?")[1] ?? "");
      const from = qs.get("from") ?? "2026-12-19";
      const to = qs.get("to") ?? from;
      return {
        range_from: from,
        range_to: to,
        events: [
          {
            id: "ev-1",
            kind: "hearing",
            title: "Final Arguments",
            occurs_on: from,
            matter,
            ip_docket_id: null,
            detail: "Court 4 · Item 12",
            hearing_time: "10:30:00",
            timezone: "Asia/Kolkata",
            session_label: "Morning Board",
          },
        ],
      } as T;
    }
    if (basePath === "/api/calendar/date-suggestions") {
      return {
        suggestions: [
          {
            id: "sug-1",
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            matter_title: matter.title,
            suggested_date: "2026-12-23",
            kind: "hearing",
            title: "Next hearing from order PDF",
            confidence: 0.92,
            status: "pending",
          },
        ],
      } as T;
    }
    if (basePath === "/api/cause-lists/preview") {
      return {
        rows: [
          {
            serial_number: 1,
            file_number: "MAT-2026-001",
            court_name: "Delhi High Court",
            case_number: "CS(COMM) 412/2026",
            case_title: matter.title,
            judge_name: "Hon'ble Justice R. Verma",
            court_item: "Court 4 · Item 12",
            court_number: "Court 4",
            item_number: "12",
            hearing_notes: "Carry original stay compilation.",
            meeting_url: "https://delhihighcourt.webex.com/meet/court4",
            official_entry_id: "oce-1",
            official_match_status: "matched",
            official_match_reason: "Exact CNR match",
            official_list_type: "daily",
            official_version: 1,
            official_source_name: "Delhi High Court Official Cause List",
            official_source_url: "https://delhihighcourt.nic.in/causelist",
            lawyers_appearing: "Asha Sharma",
            hearing_date: "2026-12-23",
            source: "hearings",
            source_ref: "hr-1",
            matter_id: TEST_MATTER_ID,
          },
        ],
      } as T;
    }
    if (basePath === "/api/calendar/cause-list") {
      return {
        date: "2026-12-19",
        total_hearings: 1,
        courts: [
          {
            court_name: "Delhi High Court",
            items: [
              {
                hearing_id: "hr-1",
                matter_id: TEST_MATTER_ID,
                matter_code: "MAT-2026-001",
                matter_title: matter.title,
                hearing_on: "2026-12-19",
                hearing_time: "10:30",
                courtroom: "Court 4",
                item_number: "12",
                purpose: "Final Arguments",
              },
            ],
          },
        ],
      } as T;
    }
    // --- Dec 21-22 Parity Endpoints ---
    if (basePath.startsWith("/api/matters/court-cards")) {
      const card = {
        id: "cc-1",
        title: "Delhi HC Commercial",
        court_name: "Delhi High Court",
        forum_level: "high_court",
        practice_area: "Commercial",
        position: 0,
        pending_count: 8,
        disposed_count: 3,
        intake_count: 1,
        total_count: 12,
        created_at: "2026-12-21T10:00:00Z",
        updated_at: "2026-12-22T10:00:00Z",
      };
      if (method === "DELETE") return {} as T;
      if (method === "POST" || method === "PATCH") return card as T;
      return { cards: [card], available_courts: ["Delhi High Court", "Supreme Court of India"] } as T;
    }
    if (basePath.startsWith("/api/matters/active-alerts/party-rules")) {
      const rule = {
        id: "pr-1",
        matter_id: TEST_MATTER_ID,
        rule_kind: "alias",
        canonical_party: "Acme Infra Ltd.",
        alias_name: "Acme Infrastructure",
        created_at: "2026-12-21T10:00:00Z",
      };
      if (method === "DELETE") return {} as T;
      if (method === "POST") return rule as T;
      return { rules: [rule] } as T;
    }
    if (basePath.startsWith("/api/matters/active-alerts/") && basePath.endsWith("/action")) {
      return {
        alert_key: "alert-1",
        action: "acknowledge",
        is_read: true,
        acknowledged_at: "2026-12-22T12:00:00Z",
        dismissed_at: null,
        muted_rule_id: null,
      } as T;
    }
    if (basePath === "/api/matters/active-alerts") {
      return {
        alerts: [
          {
            id: "alert-1",
            alert_type: "new_order",
            severity: "high",
            title: "Interim Stay Order Uploaded",
            summary: "Delhi High Court uploaded order dated 2026-12-22 in CS(COMM) 412/2026.",
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            matter_title: matter.title,
            court_name: "Delhi High Court",
            forum_state: "Delhi",
            case_number: "CS(COMM) 412/2026",
            cnr_number: "DLHC010012342026",
            matched_party: "Acme Infra Ltd.",
            match_confidence: "confirmed",
            match_reason: "Exact CNR match",
            source: "ecourts",
            source_name: "Delhi High Court eCourts",
            source_url: "https://delhihighcourt.nic.in",
            order_pdf_url: null,
            occurred_at: "2026-12-22T09:30:00Z",
            last_checked_at: "2026-12-22T10:00:00Z",
            is_read: false,
            acknowledged_at: null,
            dismissed_at: null,
            is_muted: false,
            href: `/app/matters/${TEST_MATTER_ID}`,
          },
        ],
        tracked_matter_count: 5,
        ecourts_sync_enabled: true,
        unread_count: 1,
        total_count: 1,
        last_checked_at: "2026-12-22T10:00:00Z",
        source_status_note: "Checked active workspace & eCourts monitors.",
      } as T;
    }
    if (basePath === "/api/matters/court-registry") {
      return {
        hierarchies: [
          { value: "supreme_court", label: "Supreme Court" },
          { value: "high_court", label: "High Courts" },
          { value: "tribunal", label: "Tribunals" },
        ],
        states: ["Delhi", "Maharashtra"],
        courts: [
          {
            court_id: "dhc",
            forum_hierarchy: "high_court",
            state: "Delhi",
            court_name: "Delhi High Court",
            benches: ["Principal Bench, New Delhi"],
            case_types: ["CS(COMM)", "W.P.(C)", "FAO(OS)"],
            connector_name: "Delhi HC Official",
            automation_mode: "manual_portal",
            requires_captcha: true,
            official_portal_url: "https://delhihighcourt.nic.in",
            vc_portal_url: "https://delhihighcourt.webex.com",
            cause_list_portal_url: "https://delhihighcourt.nic.in/causelist",
            capabilities: { vc: true, cause_list: true },
          },
        ],
        partner_api_configured: false,
        refresh_cycle_minutes: 30,
        checked_at: "2026-12-22T10:00:00Z",
      } as T;
    }
    if (basePath === "/api/matters/related-search/import" && method === "POST") {
      return {
        outcome: "imported",
        matter_id: TEST_MATTER_ID,
        matter_code: "MAT-2026-099",
        matter_title: "Imported Commercial Suit",
        tracked_case_id: "tc-99",
        bookmark_id: "bm-99",
        practice_area: "Commercial Litigation",
        practice_area_is_caseops_classification: true,
        message: "Case imported into workspace.",
      } as T;
    }
    if (basePath === "/api/matters/related-search") {
      return {
        query: "Acme",
        workspace_matters: [
          {
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            title: matter.title,
            status: "active",
            court_name: "Delhi High Court",
            case_number: "CS(COMM) 412/2026",
            cnr_number: "DLHC010012342026",
            client_name: "Sharma Holdings",
            opposing_party: "Acme Infra Ltd.",
            next_hearing_on: "2026-12-24",
            match_reason: "Opposing party match",
          },
        ],
        tracked_cases: [
          {
            tracked_case_id: "tc-1",
            case_title: "Acme Infra v. State of Delhi",
            case_number: "W.P.(C) 901/2026",
            cnr_number: "DLHC010099992026",
            court_name: "Delhi High Court",
            current_status: "Pending",
            next_hearing_on: "2026-12-28",
            linked_matter_id: null,
            provider: "ecourts",
          },
        ],
        indian_court_records: [
          {
            authority_id: "auth-99",
            title: "Acme Infra Ltd. v. Metro Rail Corp",
            court_name: "Delhi High Court",
            forum_level: "high_court",
            state: "Delhi",
            bench_name: "Principal Bench, New Delhi",
            case_type: "CS(COMM)",
            case_number: "CS(COMM) 777/2025",
            case_year: 2025,
            filing_number: null,
            cnr_number: "DLHC010077772025",
            petitioner: "Acme Infra Ltd.",
            respondent: "Metro Rail Corp",
            status: "Pending",
            filing_date: "2025-05-10",
            next_hearing_on: "2027-01-12",
            last_order_date: "2026-12-10",
            judge_name: "Hon'ble Justice R. Verma",
            courtroom: "Court 4",
            citation: "2026:DHC:4421",
            decision_date: null,
            source: "Indian Court Record",
            source_url: "https://delhihighcourt.nic.in",
            retrieved_at: "2026-12-22T09:00:00Z",
            summary: "Commercial dispute regarding infrastructure EPC contract.",
            href: null,
            existing_matter_id: null,
            existing_matter_code: null,
            is_duplicate_in_workspace: false,
          },
        ],
        ecourts_live_status: "provider_not_configured",
        ecourts_portal_note: "Official court portals require manual CAPTCHA verification.",
        connector_name: "Delhi HC Official",
        requires_manual_portal: true,
        official_portal_url: "https://delhihighcourt.nic.in",
        last_checked_at: "2026-12-22T10:00:00Z",
      } as T;
    }
    if (basePath === "/api/matters/portfolio-report/columns") {
      const cols = [
        { key: "matter_code", label: "Matter Code", default_enabled: true, enabled: true },
        { key: "title", label: "Title", default_enabled: true, enabled: true },
        { key: "client_name", label: "Client", default_enabled: true, enabled: true },
        { key: "court_name", label: "Court", default_enabled: true, enabled: true },
        { key: "status", label: "Status", default_enabled: true, enabled: true },
        { key: "item_number", label: "Item No.", default_enabled: false, enabled: false },
        { key: "filing_date", label: "Filing Date", default_enabled: false, enabled: false },
      ];
      return { columns: cols, selected_columns: cols.filter((c) => c.enabled).map((c) => c.key) } as T;
    }
    if (basePath === "/api/matters/portfolio-report/preview") {
      const cols = [
        { key: "matter_code", label: "Matter Code", default_enabled: true, enabled: true },
        { key: "title", label: "Title", default_enabled: true, enabled: true },
        { key: "court_name", label: "Court", default_enabled: true, enabled: true },
      ];
      return {
        generated_at: "2026-12-22T10:00:00Z",
        columns: cols,
        selected_columns: ["matter_code", "title", "court_name"],
        total_rows: 1,
        rows: [
          {
            matter_code: "MAT-2026-001",
            title: matter.title,
            court_name: "Delhi High Court",
          },
        ],
      } as T;
    }
    if (basePath === "/api/matters/vc-directory") {
      return {
        entries: [
          {
            id: "vc-dhc",
            court_name: "Delhi High Court",
            platform: "Cisco Webex",
            url: "https://delhihighcourt.webex.com/meet/court4",
            notes: "Join 10 minutes before item call.",
            source_name: "Delhi HC Circular",
            source_url: "https://delhihighcourt.nic.in/vc",
            is_portal_only: false,
            verification_status: "verified",
          },
        ],
        suggested_url: "https://delhihighcourt.webex.com/meet/court4",
      } as T;
    }
    if (basePath === "/api/matters/vc-links/resolve") {
      return {
        id: "vcl-1",
        court_name: "Delhi High Court",
        bench_name: "Principal Bench",
        courtroom_number: "Court 4",
        platform_name: "Cisco Webex",
        meeting_url: "https://delhihighcourt.webex.com/meet/court4",
        meeting_id: "2514 889 1200",
        access_instructions: "Keep microphone muted until item is called.",
        is_portal_only: false,
        action_label: "Join virtual hearing",
        source_name: "Delhi HC VC Notice",
        source_url: "https://delhihighcourt.nic.in/vc",
        source_published_on: "2026-12-15",
        last_verified_at: "2026-12-20T09:00:00Z",
        verification_status: "verified",
        needs_verification_warning: false,
        warning_message: null,
        effective_from: "2026-12-01",
        effective_to: null,
        is_active: true,
        superseded_by_id: null,
        resolution_source: "tenant_registry",
      } as T;
    }
    if (basePath === "/api/matters/vc-links") {
      const ep = {
        id: "vcl-1",
        court_name: "Delhi High Court",
        bench_name: "Principal Bench",
        courtroom_number: "Court 4",
        platform_name: "Cisco Webex",
        meeting_url: "https://delhihighcourt.webex.com/meet/court4",
        meeting_id: "2514 889 1200",
        access_instructions: "Keep microphone muted.",
        is_portal_only: false,
        action_label: "Join virtual hearing",
        source_name: "Delhi HC VC Notice",
        source_url: "https://delhihighcourt.nic.in/vc",
        source_published_on: "2026-12-15",
        last_verified_at: "2026-12-20T09:00:00Z",
        verification_status: "verified",
        needs_verification_warning: false,
        warning_message: null,
        effective_from: "2026-12-01",
        effective_to: null,
        is_active: true,
        superseded_by_id: null,
        resolution_source: "tenant_registry",
      };
      return (method === "POST" ? ep : { endpoints: [ep] }) as T;
    }
    if (basePath.includes("/invoices/") && basePath.endsWith("/notifications")) {
      return {
        items: [
          {
            id: "in-1",
            invoice_id: "inv-1",
            event_type: "invoice_issued",
            recipient_email: "billing@sharmaholdings.in",
            recipient_name: "Sharma Holdings",
            subject: "Invoice INV-2026-01 Issued",
            status: "sent",
            has_pdf_attachment: true,
            attachment_filename: "INV-2026-01.pdf",
            created_at: "2026-11-15T09:00:00Z",
            dispatched_at: "2026-11-15T09:00:05Z",
            dispatch_error: null,
          },
        ],
      } as T;
    }
    if (basePath === "/api/cause-lists/rows" && method === "PATCH") {
      return {
        source: "hearings",
        source_ref: "hr-1",
        court_number: "Court 4",
        item_number: "12",
        hearing_notes: "Carry original stay compilation.",
        saved: true,
      } as T;
    }
    if (basePath.startsWith("/api/cause-lists/official/entries/") && method === "PATCH") {
      return {
        id: "oce-1",
        snapshot_id: "ocs-1",
        matter_id: TEST_MATTER_ID,
        hearing_id: "hr-1",
        listing_date: "2026-12-23",
        cnr_number: "DLHC010012342026",
        case_type: "CS(COMM)",
        case_number: "CS(COMM) 412/2026",
        case_year: 2026,
        case_title: matter.title,
        item_number: "14",
        court_number: "Court 5",
        judge_name: "Hon'ble Justice R. Verma",
        match_status: "matched",
        match_reason: "Manual override",
        manual_override_fields: ["item_number", "court_number"],
        original_values: { item_number: "12", court_number: "Court 4" },
        updated_at: "2026-12-23T06:00:00Z",
      } as T;
    }
    if (basePath.startsWith("/api/cause-lists/official")) {
      const snap = {
        id: "ocs-1",
        court_name: "Delhi High Court",
        bench_name: "Principal Bench",
        listing_date: "2026-12-23",
        list_type: "daily",
        version_number: 1,
        is_latest: true,
        source_name: "Delhi High Court Official Cause List",
        source_url: "https://delhihighcourt.nic.in/causelist",
        source_title: "Daily Cause List 23 Dec 2026",
        published_at: "2026-12-22T18:00:00Z",
        retrieved_at: "2026-12-23T05:00:00Z",
        connector_status: "manual_portal_required",
        status_detail: "Portal requires manual verification; upload or ingest parsed entries.",
        matched_count: 1,
        needs_review_count: 0,
        no_match_count: 0,
        entries: [
          {
            id: "oce-1",
            snapshot_id: "ocs-1",
            matter_id: TEST_MATTER_ID,
            hearing_id: "hr-1",
            listing_date: "2026-12-23",
            cnr_number: "DLHC010012342026",
            case_type: "CS(COMM)",
            case_number: "CS(COMM) 412/2026",
            case_year: 2026,
            case_title: matter.title,
            item_number: "12",
            court_number: "Court 4",
            judge_name: "Hon'ble Justice R. Verma",
            match_status: "matched",
            match_reason: "Exact CNR match",
            manual_override_fields: [],
            original_values: {},
            updated_at: "2026-12-23T05:00:00Z",
          },
        ],
      };
      return (method === "POST" ? snap : { snapshots: [snap] }) as T;
    }
    if (basePath === "/api/case-tracking/lookup-matter-details" && method === "POST") {
      return {
        found: true,
        source: "tracked_case_cache",
        provider_status: "ok",
        message: "Fetched case details from workspace eCourts cache.",
        title: "Sharma v. Acme Infra Ltd.",
        judge_name: "Hon'ble Justice R. Verma",
        client_name: "Sharma Holdings",
        opposing_party: "Acme Infra Ltd.",
        court_name: "Delhi High Court",
        court_forum_number: "Court 4",
        item_number: "12",
        practice_area: "Commercial Litigation",
        next_hearing_on: "2027-01-15",
        cnr_number: "DLHC010012342026",
        case_number: "CS(COMM) 412/2026",
        filing_date: "2026-03-10",
      } as T;
    }
    if (basePath.includes("/bulk-order-import/preview")) {
      return {
        bookmark_id: "bm-1",
        tracked_case_id: "tc-1",
        matter_id: TEST_MATTER_ID,
        matter_code: "MAT-2026-001",
        matter_title: matter.title,
        can_upload_documents: true,
        permission_reason: null,
        available_count: 2,
        already_imported_count: 1,
        items: [
          {
            update_id: "upd-1",
            source_record_key: "ord-2026-12-10",
            source_title: "Interim Stay Order dated 10.12.2026",
            source_order_date: "2026-12-10",
            source_url: "https://delhihighcourt.nic.in/orders/1.pdf",
            update_type: "order",
            date_review_required: false,
            already_imported: false,
            existing_attachment_id: null,
            linked_court_order_id: null,
            linked_hearing_id: null,
            sequence_index: 1,
          },
          {
            update_id: "upd-2",
            source_record_key: "ord-undated",
            source_title: "Notice Issuance Order",
            source_order_date: null,
            source_url: "https://delhihighcourt.nic.in/orders/2.pdf",
            update_type: "order",
            date_review_required: true,
            already_imported: true,
            existing_attachment_id: "att-existing",
            linked_court_order_id: null,
            linked_hearing_id: null,
            sequence_index: 2,
          },
        ],
      } as T;
    }
    if (basePath.includes("/bulk-order-import")) {
      return {
        id: "boij-1",
        bookmark_id: "bm-1",
        tracked_case_id: "tc-1",
        matter_id: TEST_MATTER_ID,
        matter_code: "MAT-2026-001",
        matter_title: matter.title,
        status: "completed_with_errors",
        total_files: 2,
        processed_files: 2,
        imported_files: 1,
        duplicate_files: 0,
        failed_files: 1,
        review_required_files: 1,
        error_summary: "1 order PDF temporarily unavailable",
        started_at: "2026-12-22T10:00:00Z",
        completed_at: "2026-12-22T10:00:08Z",
        created_at: "2026-12-22T10:00:00Z",
        items: [
          {
            id: "boii-1",
            tracked_case_update_id: "upd-1",
            source_record_key: "ord-2026-12-10",
            dedup_key: "k1",
            provider_name: "ecourts",
            source_order_id: "o1",
            source_url: "https://delhihighcourt.nic.in/orders/1.pdf",
            source_title: "Interim Stay Order dated 10.12.2026",
            source_order_date: "2026-12-10",
            date_review_required: false,
            status: "imported",
            attachment_id: "att-new-1",
            linked_court_order_id: "co-1",
            linked_hearing_id: null,
            sequence_index: 1,
            file_sha256: "a".repeat(64),
            provider_status_code: 200,
            error_message: null,
            retrieved_at: "2026-12-22T10:00:04Z",
          },
          {
            id: "boii-2",
            tracked_case_update_id: "upd-2",
            source_record_key: "ord-undated",
            dedup_key: "k2",
            provider_name: "ecourts",
            source_order_id: "o2",
            source_url: "https://delhihighcourt.nic.in/orders/2.pdf",
            source_title: "Notice Issuance Order",
            source_order_date: null,
            date_review_required: true,
            status: "failed",
            attachment_id: null,
            linked_court_order_id: null,
            linked_hearing_id: null,
            sequence_index: 2,
            file_sha256: null,
            provider_status_code: 503,
            error_message: "Court portal returned 503",
            retrieved_at: null,
          },
        ],
      } as T;
    }
    if (basePath === "/api/outside-counsel/search") {
      return {
        query: "Mumbai",
        workspace_results: [
          {
            id: "oc-1",
            name: "Adv. Meera Deshmukh",
            firm_name: "Deshmukh Chambers",
            primary_contact_name: "Meera Deshmukh",
            city: "Mumbai",
            state: "Maharashtra",
            courts: ["Bombay High Court"],
            practice_areas: ["Commercial Litigation"],
            email: "meera@deshmukh.in",
            phone: "+91-9820011223",
            status: "active",
            source: "workspace",
          },
        ],
        external_suggestions: [
          {
            directory_id: "dir-1",
            name: "Adv. Vikramaditya Rao",
            firm_name: "Rao & Associates",
            city: "Mumbai",
            state: "Maharashtra",
            courts: ["Bombay High Court", "NCLT Mumbai"],
            practice_areas: ["Insolvency", "Arbitration"],
            contact_email: "office@raoassociates.in",
            contact_phone: null,
            website_url: "https://raoassociates.in",
            source_name: "Indian Legal Directory",
            source_url: "https://lawrato.com/lawyers",
            experience_summary: "18 years commercial & IBC practice at Bombay HC.",
            already_in_workspace: false,
            existing_counsel_id: null,
          },
        ],
        external_directory_url: "https://lawrato.com/lawyers?q=Mumbai",
        external_source_note: "Curated Indian legal directory; external link opens official portal.",
      } as T;
    }
    if (basePath === "/api/outside-counsel/import-and-assign" && method === "POST") {
      return {
        counsel_id: "oc-new-1",
        name: "Adv. Vikramaditya Rao",
        firm_name: "Rao & Associates",
        created_new: true,
        assigned_to_matter: true,
        assignment_id: "asgn-new-1",
      } as T;
    }

    if (basePath.startsWith("/api/case-tracking")) {
      if (basePath.includes("/sync") || method === "POST") {
        return { id: "ctrk-1", cnr_number: "DLHC010012342026", status: "synced", synced: true } as T;
      }
      return {
        tracks: [
          {
            id: "ctrk-1",
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            matter_title: matter.title,
            cnr_number: "DLHC010012342026",
            court_name: "Delhi High Court",
            case_status: "Pending",
            next_hearing_on: "2026-12-20",
            last_synced_at: "2026-12-19T06:00:00Z",
            sync_status: "ok",
          },
        ],
        items: [],
      } as T;
    }

    // Matter Extended Tabs: Billing, Comms, Timeline, Statutes, Strategy, Notices
    if (basePath.includes("/billing") || basePath.includes("/time-entries") || basePath.includes("/invoices") || basePath.includes("/expenses")) {
      if (method === "POST") return { id: "bill-new", status: "draft", amount_minor: 50000 } as T;
      return {
        summary: {
          currency: "INR",
          unbilled_minutes: 120,
          unbilled_amount_minor: 1500000,
          billed_amount_minor: 5000000,
          paid_amount_minor: 2500000,
          overdue_amount_minor: 2500000,
        },
        time_entries: [
          { id: "te-1", matter_id: TEST_MATTER_ID, description: "Drafted injunction", minutes: 90, billable: true, status: "unbilled", entry_date: "2026-12-18", rate_minor: 1000000, currency: "INR" },
        ],
        expenses: [
          { id: "ex-1", matter_id: TEST_MATTER_ID, description: "Court fee stamp", amount_minor: 50000, currency: "INR", expense_date: "2026-12-18", status: "unbilled" },
        ],
        invoices: [
          { id: "inv-1", invoice_number: "INV-2026-01", status: "overdue", total_amount_minor: 2500000, currency: "INR", issued_on: "2026-11-15", due_on: "2026-12-01" },
        ],
      } as T;
    }
    if (basePath.includes("/communications") || basePath.includes("/messages") || basePath.includes("/email")) {
      if (method === "POST") return { id: "msg-new", status: "sent", subject: "Update" } as T;
      return {
        communications: [
          { id: "msg-1", channel: "email", direction: "outbound", subject: "Hearing Date Confirmed", body_preview: "Listed on 20 Dec", counterparty: "gc@acme.in", occurred_at: "2026-12-18T11:00:00Z" },
        ],
        items: [],
      } as T;
    }
    if (basePath.includes("/timeline")) {
      return {
        events: [
          { id: "tl-1", kind: "hearing", title: "Interim Stay Granted", occurred_at: "2026-12-10T10:30:00Z", summary: "Stay till next date" },
        ],
      } as T;
    }
    if (basePath.includes("/statutes/search") || basePath === "/api/statutes" || basePath.endsWith("/statutes")) {
      if (method === "POST") return { id: "st-link-1", statute_id: "ipc-1860", section_number: "420" } as T;
      return {
        statutes: [
          { id: "ipc-1860", short_name: "IPC", long_name: "Indian Penal Code, 1860", status: "repealed", section_count: 511, sections: [{ section_number: "420", heading: "Cheating", text: "Whoever cheats..." }] },
        ],
        provisions: [
          { id: "prov-1", statute_id: "ipc-1860", statute_short_name: "IPC", section_number: "420", heading: "Cheating", status: "repealed" },
        ],
        items: [],
      } as T;
    }
    if (basePath.includes("/strategy") || basePath.includes("/predictions") || basePath.includes("/recommendations")) {
      return {
        recommendations: [
          {
            id: "rec-1",
            matter_id: TEST_MATTER_ID,
            title: "File Section 9 Application",
            kind: "litigation_strategy",
            status: "open",
            confidence: 0.88,
            rationale: "Preserves interim assets",
            options: [{ id: "opt-1", label: "Adopt", action: "accept" }],
          },
        ],
        summary: "Strong prima facie case under Order XXXIX.",
        risk_score: 0.35,
        factors: ["Jurisdiction undisputed", "Written contract on record"],
      } as T;
    }
    // Readthrough (/api/matter-readthrough/:matterId/...)
    if (basePath.startsWith("/api/matter-readthrough/")) {
      const scope = {
        company_id: TEST_COMPANY_ID,
        matter_id: TEST_MATTER_ID,
        matter_status: "active",
        matter_is_active: true,
        matter_lifecycle_version: 2,
      };
      const recId = "55555555-5555-4555-8555-555555555555";
      const packId = "66666666-6666-4666-8666-666666666666";
      const hearingId = "44444444-4444-4444-8444-444444444444";
      const recSummary = {
        id: recId,
        read_state: "available",
        record: {
          type: "authority",
          title: "File Section 9 Application",
          confidence: "high",
          review_required: true,
          status: "proposed",
        },
        created_at: "2026-10-28T00:00:00.000001+00:00",
        updated_at: "2026-10-28T01:00:00.000002+00:00",
      };
      if (basePath.endsWith("/options")) {
        return {
          scope,
          kind: "recommendation_options",
          order: "rank_asc_id_asc",
          parent_id: recId,
          limit: 25,
          items: [
            {
              id: "opt-1",
              rank: 0,
              read_state: "available",
              record: {
                label: "File urgent Section 9 petition",
                rationale: "Preserves interim assets before arbitration",
                confidence: "high",
                supporting_citations: ["(1992) 1 SCC 719"],
                risk_notes: "Requires bank guarantee undertaking",
              },
            },
          ],
          next_cursor: null,
        } as T;
      }
      if (basePath.endsWith("/decisions")) {
        return {
          scope,
          kind: "recommendation_decisions",
          order: "created_at_desc_id_desc",
          parent_id: recId,
          limit: 25,
          items: [
            {
              id: "dec-1",
              read_state: "available",
              record: {
                actor_membership_id: TEST_MEMBER_ID,
                decision: "accepted",
                selected_option_index: 0,
                notes: "Proceed with urgent filing",
              },
              created_at: "2026-10-28T02:00:00.000001+00:00",
            },
          ],
          next_cursor: null,
        } as T;
      }
      if (basePath.includes("/recommendations/")) {
        return {
          ...recSummary,
          scope,
          record: {
            ...recSummary.record,
            rationale: "Strong prima facie case under Order XXXIX CPC",
            primary_option_index: 0,
            assumptions: ["Contract arbitration clause is valid"],
            missing_facts: ["Latest bank balance"],
            next_action: "Draft petition",
            retrieved_authorities: ["Dalpat Kumar v. Prahlad Singh (1992) 1 SCC 719"],
            strategy_payload: null,
            analysis: null,
          },
        } as T;
      }
      if (basePath.endsWith("/recommendations")) {
        return {
          scope,
          kind: "recommendations",
          order: "created_at_desc_id_desc",
          parent_id: null,
          limit: 25,
          items: [recSummary],
          next_cursor: null,
        } as T;
      }
      if (basePath.endsWith("/items")) {
        return {
          scope,
          kind: "hearing_pack_items",
          order: "rank_asc_id_asc",
          parent_id: packId,
          limit: 25,
          items: [
            {
              id: "item-1",
              rank: 0,
              created_at: "2026-10-28T03:00:00.000002+00:00",
              read_state: "available",
              record: {
                item_type: "authority_card",
                title: "Dalpat Kumar Injunction Standard",
                body: "Three-factor test for interim relief.",
                source_ref: "2026-DHC-001",
              },
            },
          ],
          next_cursor: null,
        } as T;
      }
      if (basePath.endsWith("/pack") || basePath.includes("/hearing-packs/")) {
        return {
          id: packId,
          scope,
          hearing_id: hearingId,
          generated_at: "2026-10-28T03:00:00.000001+00:00",
          reviewed_at: "2026-10-28T04:00:00.000001+00:00",
          read_state: "available",
          record: {
            generated_by_membership_id: TEST_MEMBER_ID,
            reviewed_by_membership_id: TEST_MEMBER_ID,
            model_run_id: null,
            status: "reviewed",
            summary: "Complete hearing pack for interim relief arguments.",
            review_required: false,
          },
        } as T;
      }
    }

    if (basePath.includes("/hearing-pack")) {
      return {
        id: "hp-1",
        hearing_id: "hr-1",
        matter_id: TEST_MATTER_ID,
        title: "Final Arguments Hearing Pack",
        status: "ready",
        items: [{ id: "hpi-1", title: "Petition.pdf", item_kind: "attachment", sort_order: 1 }],
      } as T;
    }

    // Outside Counsel Context (CounselScreen) & Workspace (OutsideCounselHubScreen)
    if (basePath.startsWith("/api/outside-counsel/matters/") && basePath.endsWith("/context")) {
      const ts = "2026-10-27T06:00:00+00:00";
      const counselUuid = "77777777-7777-4777-8777-777777777777";
      const assignUuid = "88888888-8888-4888-8888-888888888888";
      const spendUuid = "99999999-9999-4999-8999-999999999999";
      return {
        matter_id: TEST_MATTER_ID,
        matter_title: matter.title,
        matter_code: matter.matter_code,
        matter_status: "active",
        matter_is_active: true,
        lifecycle_version: 2,
        totals_scope: "page",
        assignment_limit: 10,
        spend_limit: 25,
        assignment_next_after: null,
        spend_next_after: null,
        assignments: [
          {
            id: assignUuid,
            company_id: TEST_COMPANY_ID,
            matter_id: TEST_MATTER_ID,
            matter_title: matter.title,
            matter_code: matter.matter_code,
            counsel_id: counselUuid,
            counsel_name: "Lex Chambers LLP",
            currency: "INR",
            created_at: ts,
            updated_at: ts,
            assigned_by_membership_id: TEST_MEMBER_ID,
            assigned_by_name: "Asha Sharma",
            role_summary: "Lead Arguing Counsel",
            budget_amount_minor: 5000000,
            fee_agreed_minor: 2500000,
            status: "approved",
            internal_notes: "Approved for Delhi HC hearings",
          },
        ],
        spend_records: [
          {
            id: spendUuid,
            company_id: TEST_COMPANY_ID,
            matter_id: TEST_MATTER_ID,
            matter_title: matter.title,
            matter_code: matter.matter_code,
            counsel_id: counselUuid,
            counsel_name: "Lex Chambers LLP",
            currency: "INR",
            created_at: ts,
            updated_at: ts,
            assignment_id: assignUuid,
            recorded_by_membership_id: TEST_MEMBER_ID,
            recorded_by_name: "Asha Sharma",
            invoice_reference: "INV-2026-041",
            stage_label: "Interim Arguments",
            description: "Senior counsel appearance before DB-II",
            amount_minor: 1500000,
            approved_amount_minor: 1500000,
            paid_amount_minor: 1000000,
            pending_amount_minor: 500000,
            status: "partially_approved",
            payment_status: "partially_paid",
            payment_tracking_status: "partially_paid",
            billed_on: "2026-12-01",
            due_on: "2026-12-30",
            paid_on: "2026-12-10",
            notes: "TDS deducted u/s 194J",
          },
        ],
        currencies: [
          {
            currency: "INR",
            recorded_budget_minor: 5000000,
            unpriced_assignment_count: 0,
            amount_minor: 1500000,
            approved_amount_minor: 1500000,
            paid_amount_minor: 1000000,
            pending_amount_minor: 500000,
          },
        ],
      } as T;
    }
    if (basePath === "/api/outside-counsel/workspace") {
      return {
        profiles: [
          {
            id: "oc-1",
            name: "Lex Chambers LLP",
            primary_contact_name: "Arjun Rao",
            primary_contact_email: "arjun@lexchambers.in",
            primary_contact_phone: "+919999999999",
            firm_city: "New Delhi",
            panel_status: "preferred",
            practice_areas: ["Litigation", "IP"],
            jurisdictions: ["IN"],
          },
        ],
        spend_records: [
          {
            id: "sp-1",
            matter_id: TEST_MATTER_ID,
            counsel_id: "oc-1",
            description: "High Court appearance",
            currency: "INR",
            amount_minor: 1500000,
            status: "approved",
            billed_on: "2026-12-01",
            invoice_reference: "INV-1",
          },
        ],
      } as T;
    }
    if (basePath.startsWith("/api/outside-counsel/profiles") || basePath.startsWith("/api/outside-counsel/spend-records")) {
      return { id: "oc-new", ok: true } as T;
    }
    if (basePath.includes("/counsel")) {
      return {
        matter_id: TEST_MATTER_ID,
        counsel_records: [
          { id: "cr-1", name: "Sr. Adv. V. Krishnan", role: "lead_counsel", side: "petitioner", email: "vk@chambers.in", phone: "+91-9810000000" },
        ],
        items: [],
      } as T;
    }

    // Practice Ops: Clients, Notices, Intake, Global Search
    if (basePath.startsWith("/api/clients")) {
      if (method === "POST") return { id: "cl-new", name: "New Client", client_type: "corporate", status: "active" } as T;
      if (basePath.includes("/cl-1")) {
        return {
          id: "cl-1",
          name: "Acme Infra Ltd.",
          client_type: "corporate",
          status: "active",
          email: "legal@acme.in",
          phone: "+91-22-40001111",
          matters: [matter],
          contacts: [{ id: "con-1", full_name: "Meera Nair", email: "gc@acme.in", role: "GC" }],
        } as T;
      }
      return {
        clients: [
          { id: "cl-1", name: "Acme Infra Ltd.", client_type: "corporate", status: "active", email: "legal@acme.in", active_matter_count: 1 },
        ],
      } as T;
    }
    if (basePath.startsWith("/api/notices") || basePath.includes("/notices")) {
      if (method === "POST") return { id: "nt-new", title: "Demand Notice", status: "draft", direction: "outbound" } as T;
      return {
        notices: [
          { id: "nt-1", notice_code: "NTC-01", title: "Section 138 Demand Notice", direction: "outbound", status: "sent", matter_id: TEST_MATTER_ID, matter_code: "MAT-2026-001", sent_on: "2026-12-10", response_due_on: "2026-12-25", counterparty_name: "Acme Infra Ltd." },
        ],
      } as T;
    }
    if (basePath.startsWith("/api/intake")) {
      if (method === "POST") return { id: "int-1", status: "converted", matter_id: TEST_MATTER_ID } as T;
      return {
        requests: [
          { id: "int-1", title: "Vendor Arbitration Inquiry", requester_name: "Rohan Das", requester_email: "rohan@acme.in", status: "pending_review", practice_area: "disputes", submitted_at: "2026-12-18T09:00:00Z" },
        ],
        items: [],
      } as T;
    }
    if (basePath.startsWith("/api/search")) {
      return {
        query: "acme",
        matters: [{ id: TEST_MATTER_ID, matter_code: "MAT-2026-001", title: matter.title, status: "active" }],
        clients: [{ id: "cl-1", name: "Acme Infra Ltd.", status: "active" }],
        contracts: [{ id: "ct-1", title: "Master Services Agreement", status: "active" }],
        notices: [{ id: "nt-1", title: "Section 138 Demand Notice", status: "sent" }],
        authorities: [{ id: "auth-1", title: "State v. Sharma", court_name: "Supreme Court", citation: "(2024) 5 SCC 100" }],
      } as T;
    }

    // Notification Preferences & Phone Verification (NotificationPrefsScreen)
    if (basePath.startsWith("/api/notification-preferences")) {
      if (basePath.startsWith("/api/notification-preferences/phone")) {
        return {
          phone_masked: "+91******1234",
          verified: true,
          verified_at: "2026-12-01T00:00:00Z",
          verification_pending: true,
          verification_channel: "whatsapp",
          verification_expires_at: "2026-12-20T00:00:00Z",
          consent_text_version: "v2",
          channels: {
            sms: { opted_in: true, tenant_enabled: true, provider_ready: true, deliverable: true },
            whatsapp: { opted_in: false, tenant_enabled: true, provider_ready: true, deliverable: false, blocked_reason: "not_opted_in" },
          },
        } as T;
      }
      if (basePath.endsWith("/test")) return { delivered: true, sent: true } as T;
      return {
        user: {
          digest_frequency: "daily",
          channels: { in_app: true, email: { enabled: true }, sms: { enabled: false }, whatsapp: { enabled: false } },
          event_categories: { hearing: true, deadline: true, task: true, contract_renewal: true },
        },
        provider_configured: { in_app: true, email: true, sms: true, whatsapp: true },
      } as T;
    }

    // Inbox & Notifications
    if (basePath.startsWith("/api/inbox") || basePath.startsWith("/api/notifications")) {
      return {
        items: [
          {
            id: "inb-1",
            kind: "hearing_reminder",
            title: "Hearing tomorrow at 10:30",
            body: "Delhi High Court · Court 4",
            read_at: null,
            created_at: "2026-12-19T07:00:00Z",
            target: { kind: "matter", matter_id: TEST_MATTER_ID, section: "overview" },
          },
        ],
        unread_count: 1,
        next_cursor: null,
      } as T;
    }

    // Contracts & AI Playbook (ContractsHubScreen)
    if (basePath.startsWith("/api/ai/contracts/")) {
      if (basePath.endsWith("/playbook/install-default")) return { installed: 8 } as T;
      if (basePath.endsWith("/playbook/compare")) {
        return { findings: [{ rule_id: "pr-1", detail: "Uncapped indemnity flagged" }], provider: "vertex", model: "gemini" } as T;
      }
      return { extracted: 3, ok: true } as T;
    }
    if (basePath.startsWith("/api/contracts")) {
      if (basePath.endsWith("/workspace")) {
        return {
          contract: contractItem,
          clauses: [{ id: "cl-1", title: "Limitation of Liability", clause_type: "liability", clause_text: "Capped at 12 months fees.", risk_level: "high", notes: "Review indemnity carve-outs" }],
          obligations: [{ id: "ob-1", title: "Quarterly Compliance Report", description: "Submit SOC2 attestation", due_on: "2026-12-30", status: "pending", priority: "high" }],
          term_suggestions: [
            {
              id: "ts-1",
              status: "suggested",
              suggested_effective_on: "2026-01-01",
              suggested_expires_on: "2027-01-01",
              suggested_renewal_on: "2026-11-01",
              suggested_duration_months: 12,
              source_attachment_name: "msa.pdf",
              updated_at: "2026-12-01T00:00:00Z",
            },
          ],
          playbook_rules: [{ id: "pr-1", rule_name: "Liability Cap", clause_type: "liability", expected_position: "12m fees", severity: "high" }],
          playbook_hits: [{ rule_id: "pr-1", rule_name: "Liability Cap", clause_type: "liability", severity: "high", status: "flagged", summary: "Uncapped indemnity", expected_position: "12m fees" }],
        } as T;
      }
      if (basePath.endsWith("/obligations")) {
        if (method === "POST") return { id: "ob-new", title: "New Obligation", status: "pending", priority: "medium" } as T;
        return { obligations: contractItem.obligations, truncated: false } as T;
      }
      if (basePath.includes("/term-suggestions/") || basePath.includes("/obligations/")) return { ok: true } as T;
      if (method === "POST") return { ...contractItem, id: "ct-new", title: "Master Services Agreement" } as T;
      if (basePath.includes("/ct-1")) return contractItem as T;
      return { contracts: [contractItem], next_cursor: null } as T;
    }

    // IP Suite (IpSuiteScreen)
    if (basePath.startsWith("/api/ip")) {
      if (basePath === "/api/ip/readiness") {
        return { workspace_available: true, manual_docketing_available: true } as T;
      }
      if (basePath.startsWith("/api/ip/portfolio")) {
        return {
          rows: [
            {
              docket_id: "ip-1",
              docket_title: "CASEOPS WORDMARK",
              primary_identifier: "TM-100234",
              application_numbers: ["TM-100234"],
              filing_phase: "registered",
              docket_status: "active",
              jurisdiction: "IN",
              office: "Delhi",
              proprietors: ["Orchestrum LLP"],
              client_name: "Orchestrum",
              responsible_lawyer: "Asha Sharma",
              nice_classes: [9, 42],
              source_application_on: "2024-01-01",
              source_renewal_due_on: "2034-01-01",
              open_deadline_count: 1,
              unconfirmed_deadline_count: 0,
              overdue_deadline_count: 0,
              record_complete: false,
              incomplete_reasons: ["missing_certificate"],
              registry_sync_state: "synced",
            },
          ],
          next_cursor: null,
          counts: { total: 10, overdue_records: 1, incomplete_records: 2, unconfirmed_deadline_records: 1 },
        } as T;
      }
      if (basePath === "/api/ip/renewals/portfolio") {
        return {
          counts: { total: 1, overdue: 1, action_required: 1, due_for_renewal: 1, grace_period: 1, instruction_pending: 0 },
          items: [
            {
              term: { id: "term-1", docket_id: "ip-1", state: "due" },
              docket_title: "CASEOPS WORDMARK",
              primary_identifier: "TM-100234",
              reporting_state: "grace",
              calendar_phase: "grace",
              renewal_deadline: { result_on: "2026-12-20" },
              grace_deadline: { result_on: "2027-06-20" },
              action_required: "instruction_needed",
              days_until_renewal: -5,
              days_until_grace_end: 175,
              state_reconciliation_required: true,
            },
          ],
        } as T;
      }
      if (basePath === "/api/ip/daily-docket") {
        return {
          generated_at: "2026-12-19T00:00:00Z",
          stale_sources: ["tm_registry"],
          counts_are_complete: false,
          queues: [
            { membership_id: TEST_MEMBER_ID, label: "Asha Sharma", active: true, capacity_state: "available", assigned_count: 4, critical_count: 1, unacknowledged_count: 2 },
          ],
          escalations: [{ coverage_id: "cov-1", docket_id: "ip-1", reason: "overdue", critical: true, escalate_to_membership_id: TEST_MEMBER_ID }],
        } as T;
      }
      if (basePath.startsWith("/api/ip/patents/families")) {
        return {
          families: [
            {
              id: "fam-1",
              docket_id: "ip-1",
              facts: { title: "AI Legal Citation Verifier", disclosure_date: "2025-05-01", disclosure_narrative: "Hybrid neural-symbolic quote verification" },
              lifecycle_status: "active",
              is_active: true,
              updated_at: "2026-12-01T00:00:00Z",
            },
          ],
          next_cursor: null,
        } as T;
      }
      if (basePath.startsWith("/api/ip/watch/hits/") && basePath.endsWith("/disposition")) {
        return { ok: true, id: "hit-1", disposition: "relevant" } as T;
      }
      if (basePath.startsWith("/api/ip/watch")) {
        return {
          profile_total: 1,
          hit_total: 1,
          next_hits_cursor: null,
          profiles: [{ id: "prof-1", name: "CASEOPS Watch", word_mark: "CASEOPS", nice_classes: [9, 42] }],
          hit_profiles: [],
          publications: [
            { id: "pub-1", mark_name: "CASEOPZ", nice_classes: [9], application_number: "999111", journal_number: "2190", published_on: "2026-12-10", applicant_name: "Other Co", source_url: "https://ipindia.gov.in/j/2190" },
          ],
          hits: [
            {
              id: "hit-1",
              version: 3,
              disposition: "reviewing",
              disposition_reason: "Phonetic match",
              publication_id: "pub-1",
              profile_id: "prof-1",
              candidate_mark_json: { mark_text: "CASEOPZ", application_number: "999111", applicant_name: "Other Co" },
              compared_mark_json: { word_mark: "CASEOPS" },
              classes_goods_json: { candidate_classes: [9], compared_classes: [9, 42] },
              similarity_evidence_json: { score: 0.91, reasons: ["phonetic"], matched_factors: ["class_9"], signals: ["prefix"] },
              source_status: "stale",
              stale_source_alert: true,
              advisory_notice: "Verify journal PDF",
              hit_date: "2026-12-11",
            },
          ],
        } as T;
      }
      if (basePath.includes("/ip-1")) return ipDocketItem as T;
      return { dockets: [ipDocketItem], deadlines: ipDocketItem.deadlines, next_cursor: null } as T;
    }

    // Workspace Assistant (AssistantScreen)
    if (basePath.startsWith("/api/workspace-assistant")) {
      if (basePath.startsWith("/api/workspace-assistant/scope-options")) {
        return {
          items: [{ scope_type: "matter", scope_id: TEST_MATTER_ID, label: "MAT-2026-001", secondary_text: matter.title }],
        } as T;
      }
      if (basePath === "/api/workspace-assistant/sessions" && method === "POST") {
        return { id: "s-1", title: "Injunction Strategy", status: "active", version: 1, scopes: [{ scope_type: "matter", scope_id: TEST_MATTER_ID, label: "MAT-2026-001" }] } as T;
      }
      if (basePath === "/api/workspace-assistant/sessions" && method === "GET") {
        return {
          items: [
            {
              id: "s-1",
              title: "Injunction Strategy",
              status: "active",
              version: 2,
              scope_state: "permission_changed",
              scopes: [{ scope_type: "matter", scope_id: TEST_MATTER_ID, label: "MAT-2026-001" }],
              created_at: "2026-12-01T08:00:00Z",
              updated_at: "2026-12-19T08:00:00Z",
            },
          ],
          next_cursor: null,
          has_more: false,
        } as T;
      }
      if (basePath.endsWith("/turns")) {
        return {
          items: [
            { id: "t-1", sequence: 1, role: "user", content: "Summarize stay order", citations: [], suggested_searches: [], proposed_actions: [] },
            {
              id: "t-2",
              sequence: 2,
              role: "assistant",
              content: "Interim stay granted under Order XXXIX Rule 1 CPC.",
              citations: [
                {
                  citation_id: "c-1",
                  title: "Order.pdf",
                  snippet: "Interim stay granted",
                  kind: "matter_document",
                  matter_id: TEST_MATTER_ID,
                },
                {
                  citation_id: "c-2-auth",
                  title: "Dalpat Kumar v. Prahlad Singh",
                  snippet: "Prima facie case and balance of convenience",
                  source_type: "authority_document",
                  authority_id: "auth-1",
                },
                {
                  citation_id: "c-3-note",
                  title: "Internal bench memo",
                  snippet: "Read-only summary without record link",
                  source_type: "note",
                },
              ],
              suggested_searches: ["Order 39 Rule 1 CPC"],
              proposed_actions: [{ proposal_id: "p-1", action_type: "task", title: "Serve copy on Respondent", summary: "Within 48 hours" }],
            },
          ],
          next_cursor: null,
        } as T;
      }
      if (basePath.endsWith("/ask")) {
        return {
          session: { id: "s-1", version: 3 },
          user_turn: { id: "t-3", sequence: 3, role: "user", content: "Summarize the latest hearing order." },
          assistant_turn: {
            id: "t-4",
            sequence: 4,
            role: "assistant",
            content: "Court extended interim protection until next date.",
            citations: [
              {
                citation_id: "c-2",
                title: "Order.pdf",
                snippet: "Stay extended",
                kind: "matter_document",
                source_url: `/app/matters/${TEST_MATTER_ID}`,
              },
            ],
            suggested_searches: ["Dalpat Kumar"],
            proposed_actions: [],
          },
        } as T;
      }
      if (basePath.endsWith("/archive")) {
        return { id: "s-1", status: "archived", version: 4 } as T;
      }
      return { id: "s-1", title: "Injunction Strategy", status: "active", version: 2, scopes: [{ scope_type: "matter", scope_id: TEST_MATTER_ID, label: "MAT-2026-001" }] } as T;
    }

    // Legal Research: Authorities, Treatments, Answers, Statutes, Courts (ResearchScreen)
    if (basePath === "/api/authorities/search") {
      return {
        results: [
          {
            authority_document_id: "auth-1",
            title: "Dalpat Kumar v. Prahlad Singh",
            court_name: "Supreme Court of India",
            forum_level: "supreme_court",
            document_type: "judgment",
            decision_date: "1991-12-16",
            neutral_citation: "1992 INSC 1",
            adverse_count: 1,
            signal_color: "green",
            total_incoming_citations: 120,
            snippet: "Three-factor test for grant of temporary injunction under Order 39 CPC.",
          },
        ],
        total_after_filter: 1,
        coverage_notice: "SC + 25 High Courts verified corpus",
        corpus_coverage: { scope_summary: "Verified Indian appellate corpus" },
      } as T;
    }
    if (basePath.startsWith("/api/authorities/documents/")) {
      return {
        id: "auth-1",
        title: "Dalpat Kumar v. Prahlad Singh",
        court_name: "Supreme Court of India",
        forum_level: "supreme_court",
        decision_date: "1991-12-16",
        neutral_citation: "1992 INSC 1",
        official_url: "https://main.sci.gov.in/judgment/1991-12-16",
        judges: ["Justice K. Ramaswamy"],
        sections_cited: ["Order 39 Rule 1 CPC"],
        pages: [{ page_number: 1, text: "Satisfaction that there is a prima facie case by itself is not sufficient." }],
      } as T;
    }
    if (basePath.startsWith("/api/authorities/") && basePath.endsWith("/treatments")) {
      return {
        authority_document_id: "auth-1",
        total_incoming: 12,
        adverse_count: 1,
        has_adverse_treatment: true,
        worst_treatment: "distinguished",
        signal_color: "mixed",
        present_colors: ["green", "orange"],
        counts_by_treatment: { followed: 11, distinguished: 1 },
        buckets: [
          {
            treatment: "followed",
            signal_color: "green",
            count: 11,
            samples: [{ citing_authority_document_id: "auth-2", citing_title: "Seema Arshad Zaheer", citation_text: "(2006) 5 SCC 282", treatment: "followed", citing_bench_strength: 2, paragraph_ref: "para 30" }],
          },
        ],
        proposition_treatments: [{ proposition_text: "Balance of convenience", signal_color: "green", is_mixed: false, treatments: ["followed"], citing_count: 11 }],
        statutory_treatments: [{ statute_name: "CPC", section_number: "Order 39", statutory_outcome: "applied", signal_color: "green", citing_count: 11 }],
      } as T;
    }
    if (basePath.startsWith("/api/research/answers")) {
      const fullAnswer = {
        id: "ans-1",
        status: "answered",
        query: "Order 39 CPC temporary injunction standard",
        created_at: "2026-12-19T08:00:00Z",
        sources: [
          {
            number: 1,
            id: "auth-1",
            kind: "judgment",
            title: "Dalpat Kumar v. Prahlad Singh",
            citation: "(1992) 1 SCC 719",
            court: "Supreme Court of India",
            decision_date: "1991-12-16",
            repealed: false,
            treatment_signal: { adverse_count: 0, worst_treatment: "followed" },
          },
        ],
        answer: {
          law_checked_as_of: "2026-12-19",
          facts_insufficient: false,
          short_answer: { text: "Applicant must prove prima facie case, balance of convenience, and irreparable injury.", citations: [1], unsupported: false },
          key_points: [{ text: "All three factors must coexist.", citations: [1] }],
          missing_facts: ["Date of dispossession"],
          assumptions: ["Civil suit pending"],
          coverage_gaps: [],
          sections: [
            {
              heading: "Governing Test",
              paragraphs: [{ text: "Under Order 39 Rule 1 CPC.", citations: [1] }],
              steps: [{ text: "File IA with supporting affidavit.", citations: [1] }],
              timeline: [{ period: "30 days", starts: "Ex-parte order", detail: { text: "Disposal mandate under Rule 3A.", citations: [1] } }],
            },
          ],
          authorities: [{ source: 1, disposition: "supporting", proposition: "Three-prong injunction test", relevance: "Binding SC law", passage: "Prima facie case alone is not sufficient.", passage_verified: true, paragraph: "5" }],
          disclaimer: "Verify with official court record.",
        },
        suggestions: ["Check Order 39 Rule 3A compliance"],
      };
      if (method === "POST" || basePath.includes("/ans-1")) return fullAnswer as T;
      return { items: [{ id: "ans-1", status: "answered", query: fullAnswer.query, created_at: fullAnswer.created_at }] } as T;
    }
    if (basePath === "/api/statutes/" || basePath === "/api/statutes") {
      return {
        statutes: [
          { id: "st-1", short_name: "NI Act", long_name: "Negotiable Instruments Act, 1881", enacted_year: 1881, jurisdiction: "IN", legal_status: "in_force", section_count: 148, catalog_section_count: 148, coverage_label: "Complete" },
        ],
        total_section_count: 148,
        coverage_label: "Verified",
      } as T;
    }
    if (basePath.startsWith("/api/statutes/st-1/sections/")) {
      return {
        statute: { short_name: "NI Act", long_name: "Negotiable Instruments Act, 1881" },
        section: {
          section_number: "138",
          section_label: "Dishonour of cheque",
          section_text: "Where any cheque drawn by a person on an account maintained by him...",
          legal_status: "in_force",
          verification_status: "verified_official",
          is_provisional: false,
          source_publisher: "India Code",
          issuing_body: "Parliament of India",
          exact_source_version: "Act 26 of 1881",
        },
      } as T;
    }
    if (basePath === "/api/statutes/st-1/sections") {
      return {
        statute: { short_name: "NI Act", long_name: "Negotiable Instruments Act, 1881" },
        sections: [
          { id: "sec-138", section_number: "138", title: "Dishonour of cheque", chapter_title: "Chapter XVII", legal_status: "in_force", verification_status: "verified_official" },
        ],
      } as T;
    }
    if (basePath === "/api/courts/" || basePath === "/api/courts") {
      return {
        courts: [{ id: "court-1", name: "Delhi High Court", short_name: "DHC", forum_level: "high_court", jurisdiction: "Delhi", seat_city: "New Delhi" }],
      } as T;
    }
    if (basePath.startsWith("/api/courts/")) {
      return {
        court: { id: "court-1", name: "Delhi High Court", forum_level: "high_court" },
        judges: [{ id: "j-1", honorific: "Justice", full_name: "Prathiba M. Singh", status: "Sitting", mapped_authority_count: 42, is_active: true }],
        portfolio_matter_count: 12,
        authority_document_count: 5000,
        recent_authorities: [{ authority_document_id: "auth-1", title: "Dalpat Kumar v. Prahlad Singh", decision_date: "2026-12-01", neutral_citation: "2026 DHC 1" }],
      } as T;
    }
    if (basePath === "/api/research/brief-analysis/extract-file") {
      return {
        filename: "Opponent_Brief.pdf",
        file_extension: ".pdf",
        byte_size: 4096,
        char_count: 98,
        truncated: false,
        virus_scan_status: "clean",
        extracted_text:
          "Respondent relies on Dashrath Rupsingh Rathod (2014) 9 SCC 129 and Section 420 IPC for territorial venue.",
      } as T;
    }
    if (basePath.startsWith("/api/research/brief-analysis")) {
      return {
        title: "Opposing Brief Audit",
        generated_at: "2026-12-19T09:00:00Z",
        char_count: 1200,
        summary: { citations_audited: 1, corpus_resolved_citations: 1, adverse_or_caution_signals: 1, overruled_or_adverse_count: 1, quotes_audited: 1, exact_quote_matches: 0, quote_discrepancies: 1, statutes_extracted: 1, new_code_crosswalk_matches: 1, counter_authorities_found: 1 },
        cited_authorities: [{ citation_key: "(2014) 9 SCC 129", extracted_citation: "(2014) 9 SCC 129", authority_document_id: "auth-1", resolved_title: "Dashrath", signal_color: "red", signal_label: "Overruled", is_adverse: true, adverse_count: 1, adverse_citing_samples: [{ citing_authority_id: "auth-2", citing_title: "Bridgestone", treatment_label: "overruled", evidence_text: "Superseded by NI Act amendment" }] }],
        quote_audits: [{ quote_index: 0, quoted_text: "Venue lies only at drawee bank", attributed_citation: "(2014) 9 SCC 129", verification_status: "mismatch", verification_label: "Discrepancy", detected_qualifiers: [] }],
        statute_references: [{ statute_id: "ipc", statute_short_name: "IPC", section_number: "420", canonical_provision: "IPC s.420", is_repealed_code: true, crosswalk_entries: [{ old_act: "IPC", old_section: "420", new_act: "BNS", new_section: "318", topic: "Cheating", change_summary: "Renumbered" }] }],
        counter_authorities: [{ authority_document_id: "auth-2", title: "Bridgestone India", court_name: "Supreme Court", signal_color: "green", signal_label: "Good Law", recommendation_kind: "counter", recommendation_label: "Counter-authority", addresses_proposition: "Venue", verbatim_passage: "Section 142(2) applies retrospectively." }],
      } as T;
    }

    // Vaults, Knowledge, Point-in-Time Statutes, Circulars, Litigation Analytics, Tribunals
    if (basePath === "/api/vaults/templates") {
      return { templates: [{ template_key: "ma-dd", name: "M&A Due Diligence", practice_type: "corporate", description: "Checks liability caps", columns: [{ key: "cap", label: "Liability Cap", data_type: "text", extraction_instructions: "Find cap" }] }] } as T;
    }
    if (basePath === "/api/vaults/" && method === "GET") return { vaults: [vaultObj] } as T;
    if (basePath === "/api/vaults/" && method === "POST") return vaultObj as T;
    if (basePath.startsWith("/api/vaults/") && basePath.endsWith("/upload") && method === "POST") {
      return {
        vault_id: "v-1",
        uploaded: [vaultDoc],
        deduplicated_skipped: [],
        rejected: [],
        total_vault_documents: 3,
      } as T;
    }
    if (basePath === "/api/vaults/v-1" && method === "DELETE") {
      return {
        vault_id: "v-1",
        vault_name: vaultObj.name,
        deleted: true,
        linked_matter_preserved: true,
        status: "archived",
        message: "Vault deleted.",
      } as T;
    }
    if (basePath === "/api/vaults/v-1") return { vault: vaultObj, documents: [vaultDoc], review_tables: [vaultMatrix.table] } as T;
    if (basePath.startsWith("/api/vaults/v-1/documents/")) return vaultDoc as T;
    if (basePath.includes("/review-tables")) return vaultMatrix as T;
    if (basePath.includes("/cells/")) return vaultCell as T;
    if (basePath === "/api/vaults/v-1/ask") {
      return { vault_id: "v-1", question: "Cap?", answer: "20% of purchase price.", citations: [{ document_id: "vd-1", filename: "SPA.pdf", page_number: 1, verbatim_quote: "shall not exceed 20%" }] } as T;
    }
    if (basePath.startsWith("/api/knowledge/clauses")) {
      const clause = { id: "cl-1", title: "Standard Indemnity Cap", clause_category: "indemnity", party_stance: "balanced", tier: "gold", clause_text: "Aggregate liability shall not exceed 100% of fees.", usage_count: 5, updated_at: "2026-12-19" };
      return (method === "POST" ? clause : { total_count: 1, clauses: [clause] }) as T;
    }
    if (basePath.startsWith("/api/knowledge/precedents")) {
      if (basePath.endsWith("/instantiate")) return { draft_id: "dr-1", version_id: "v-1", matter_id: TEST_MATTER_ID, precedent_key: "spa-in", title: "Indian SPA Draft", section_count: 10 } as T;
      const prec = { precedent_key: "spa-in", title: "Indian Share Purchase Agreement", short_code: "SPA", practice_group: "corporate", contract_type_key: "spa", summary: "Standard Indian M&A SPA", section_count: 10 };
      if (basePath.includes("/spa-in")) return { ...prec, statutory_checklist: [{ statute_or_regulator: "FEMA", requirement: "FC-TRS filing", mandatory: true }], sections: [{ section_number: "1", heading: "Definitions", body: "Defined terms", practice_note: "Verify FEMA pricing" }] } as T;
      return { total_count: 1, precedents: [prec] } as T;
    }
    if (basePath.startsWith("/api/knowledge/market-standards")) {
      return {
        contract_type_key: "spa",
        as_of_date: "2026-12-19",
        firm_clause_sample_count: 12,
        vault_cell_sample_count: 45,
        numeric_benchmarks: [{ metric_key: "cap", metric_label: "Indemnity Cap", unit: "%", p25: 10, p50_median: 20, p75: 30, p90: 50, sample_size: 20, market_standard_band: "15%-25%" }],
        categorical_benchmarks: [{ metric_key: "law", metric_label: "Governing Law", sample_size: 20, distribution: [{ label: "India", percentage: 90, is_market_standard: true }] }],
      } as T;
    }
    if (basePath === "/api/knowledge/ooxml/playbook-redline") {
      return {
        filename: "SPA_Draft.docx",
        party_stance: "buyer",
        contract_type_key: "spa",
        overall_risk_score: 64,
        compliant_count: 4,
        deviation_count: 1,
        missing_protection_count: 1,
        findings: [
          {
            finding_id: "f-1",
            rule_name: "Indemnity Cap",
            clause_category: "indemnification",
            severity: "high",
            party_stance: "buyer",
            status: "deviation",
            section_heading: "Clause 10.2",
            original_excerpt: "Aggregate liability capped at 5% of purchase price.",
            proposed_rewrite: "Aggregate liability capped at 25% of purchase price.",
            negotiation_rationale: "Market median for Indian M&A SPA is 20-25%.",
            word_diff: [
              { op: "delete", text: "5%" },
              { op: "insert", text: "25%" },
            ],
          },
        ],
        ooxml_inspection: { insertion_count: 2, deletion_count: 1, comment_count: 1 },
        redlined_docx_base64: "UEsDBBQAAAAIA",
      } as T;
    }
    if (basePath === "/api/knowledge/ooxml/import-to-draft") {
      return {
        draft_id: "dr-1",
        version_id: "v-1",
        matter_id: TEST_MATTER_ID,
        title: "Imported SPA Redline",
        paragraph_count: 14,
        heading_count: 5,
        table_count: 1,
        defined_terms: ["Purchase Price", "Closing Date"],
        markdown_body: "# Share Purchase Agreement\n\n## 1. Definitions",
      } as T;
    }
    if (basePath.includes("/point-in-time")) {
      return {
        statute_id: "ipc-1860",
        statute_short_name: "IPC",
        as_of_date: "2024-06-01",
        available_sections: ["420", "302"],
        available_statutes: [{ statute_id: "ipc-1860", short_name: "IPC", long_name: "Indian Penal Code" }],
        redline: { tokens: [{ kind: "added", text: "BNS 318" }], added_word_count: 2, removed_word_count: 1, unchanged_word_count: 10, similarity_ratio: 0.85 },
        timeline: [{ id: "ver-1", effective_from: "2024-07-01", status: "in_force", section_number: "420", text: "Cheating and dishonestly inducing delivery of property" }],
      } as T;
    }
    if (basePath.startsWith("/api/research-intel/circulars")) {
      if (basePath.endsWith("/chain")) return { focus_circular: circular, ancestors: [], successors: [], currently_in_force: circular, chain: [circular] } as T;
      return { total_count: 1, circulars: [circular] } as T;
    }
    if (basePath.startsWith("/api/research-intel/analytics/judges")) {
      return { total_count: 1, judges: [{ judge_name: "Justice A. Mehta", court_name: "Delhi High Court", total_decisions: 42, grant_rate: 0.62, top_cited_authorities: [{ citation_text: "(1992) 1 SCC 719", title: "Dalpat Kumar", cite_count: 8 }], doctrinal_quotes: [{ doctrine_tag: "Injunction", quote_text: "Balance of convenience", pinpoint_label: "p. 722", case_title: "Dalpat Kumar" }] }] } as T;
    }
    if (basePath.startsWith("/api/research-intel/analytics/counsel")) {
      return { total_count: 1, counsel_entities: [{ display_name: "Sr. Adv. V. Krishnan", designation: "Senior Advocate", total_appearances: 25, grant_rate: 0.68, bench_familiarity: [{ judge_name: "Justice A. Mehta", appearances: 6 }] }] } as T;
    }
    if (basePath.startsWith("/api/research-intel/analytics/motions")) {
      return { total_count: 1, motions: [{ motion_code: "sec_9", motion_label: "Section 9 Arbitration", court_scope: "Delhi High Court", total_decided: 50, grant_rate: 0.58, p50_median_days: 45 }] } as T;
    }
    if (basePath.startsWith("/api/research-intel/tribunals")) {
      if (basePath.endsWith("/parse-order")) return { tribunal_code: "NCLT", tribunal_name: "National Company Law Tribunal", disposition_code: "admitted", operative_summary: "CIRP admitted under s.7 IBC." } as T;
      return { total_count: 1, tribunals: [{ code: "NCLT", full_name: "National Company Law Tribunal", short_label: "NCLT", parent_statute: "Companies Act 2013", practice_domain: "insolvency" }] } as T;
    }

    // Workflows, Shared Spaces, Product Guide, Admin Governance
    if (basePath.startsWith("/api/agentic-workflows/catalog")) {
      return { total_builtin_agents: 1, categories: ["litigation"], agents: [{ key: "brief-audit", name: "Opposition Brief Audit", category: "litigation", description: "Checks citations", has_hitl_checkpoint: true, steps: [{ step_id: "s1", node_type: "classify", title: "Extract", description: "Extract cites", depends_on: [] }, { step_id: "s2", node_type: "human_approval_checkpoint", title: "Partner Review", description: "Approve cites", depends_on: ["s1"] }] }] } as T;
    }
    if (basePath === "/api/agentic-workflows/templates") {
      const tpl = {
        id: "tpl-1",
        slug: "custom-diligence",
        name: "Custom Diligence",
        category: "corporate_ma",
        description: "Checks clauses",
        steps: [
          { step_id: "s1", node_type: "classify", title: "Extract", description: "Check", depends_on: [] },
          { step_id: "s2", node_type: "human_approval_checkpoint", title: "Partner Sign-off", description: "Review", depends_on: ["s1"] },
        ],
        topological_order: ["s1", "s2"],
        is_system_seeded: false,
        is_active: true,
        updated_at: "2026-12-19",
      };
      if (method === "POST") return tpl as T;
      return { templates: [tpl] } as T;
    }
    if (basePath.startsWith("/api/agentic-workflows/runs")) {
      if (method === "POST" || basePath.includes("/run-1")) return runObj as T;
      return { runs: [runObj] } as T;
    }
    if (basePath.startsWith("/api/agentic-workflows/audio-transcripts")) {
      if (basePath.endsWith("/search")) return { query: "notice", total_hits: 1, hits: [{ transcript_id: "tr-1", title: transcriptObj.title, snippet: "notice was served", start_seconds: 0 }] } as T;
      if (method === "POST") return transcriptObj as T;
      return { transcripts: [transcriptObj] } as T;
    }
    if (basePath === "/api/shared-spaces/gc-panel") {
      return {
        active_shared_spaces_count: 1,
        pending_deliverables_count: 1,
        overdue_deliverables_count: 0,
        spend_summary: { currency: "INR", total_budget_minor: 5000000, total_billed_minor: 2000000, total_approved_minor: 1800000, utilization_pct: 40 },
        firms: [{ counsel_id: "oc-1", firm_name: "Lex Partners", firm_city: "Mumbai", panel_status: "active", active_assignments: 2, budget_minor: 5000000, billed_minor: 2000000, approved_minor: 1800000 }],
        pending_deliverables: [{ space_id: "sp-1", space_name: spaceObj.name, item_id: "it-1", title: spaceItem.title, status: "awaiting_client_review", turnaround_due_on: "2026-12-24", shared_by_side: "firm" }],
      } as T;
    }
    if (basePath.startsWith("/api/shared-spaces")) {
      if (basePath.endsWith("/items")) return spaceItem as T;
      if (basePath.endsWith("/comments")) return spaceComment as T;
      if (basePath.endsWith("/ask")) return { space_id: "sp-1", question: "Cap?", answer: "12 months fees", citations: [{ item_id: "it-1", title: spaceItem.title, excerpt: "12 months" }] } as T;
      if (method === "POST" || basePath.includes("/sp-1")) return spaceObj as T;
      return { spaces: [spaceObj], total: 1 } as T;
    }
    if (basePath === "/api/product-guide/catalog") {
      return { display_version: "2026.12", updated_on: "2026-12-19", sections: [{ id: "matters", title: "Matters Workspace", summary: "Organize cases and filings", keywords: ["matter", "case"], href: "/app/matters" }] } as T;
    }
    if (basePath.startsWith("/api/product-guide/search")) {
      return { status: "ok", query: "matter", results: [{ kind: "guide", id: "matters", title: "Matters Workspace", summary: "Organize cases", href: "/app/matters" }], suggested_queries: ["hearings"] } as T;
    }
    if (basePath.startsWith("/api/companies/current/employees")) {
      if (basePath.endsWith("/resend-setup") || basePath.endsWith("/reset-password")) return { delivered: true, delivery_error: null } as T;
      return { employees: [{ membership_id: TEST_MEMBER_ID, user_id: TEST_USER_ID, email: "asha@sharmachambers.in", full_name: "Asha Sharma", role: "owner", employment_status: "active", membership_active: true }] } as T;
    }
    if (basePath.startsWith("/api/teams")) {
      if (basePath === "/api/teams/scoping") return { enabled: true } as T;
      if (method === "POST") return { id: "t-2", name: "IP Practice", slug: "ip", kind: "practice_area", is_active: true, member_count: 0, assigned_matter_count: 0, members: [] } as T;
      return { team_scoping_enabled: true, teams: [{ id: "t-1", name: "Litigation", slug: "lit", kind: "team", is_active: true, member_count: 1, assigned_matter_count: 1, members: [{ id: "tm-1", membership_id: TEST_MEMBER_ID, member_name: "Asha Sharma", member_email: "asha@sharmachambers.in", is_lead: true }] }] } as T;
    }
    if (basePath.startsWith("/api/matters/ethical-walls")) {
      return { truncated: false, walls: [{ id: "w-1", matter_id: TEST_MATTER_ID, matter_code: "MAT-2026-001", matter_title: matter.title, excluded_full_name: "Rohan", excluded_email: "rohan@sharmachambers.in", excluded_role: "member", enforced: true, created_at: "2026-12-19" }] } as T;
    }
    if (basePath.startsWith("/api/enterprise-security/ethical-walls/owner-proof")) {
      const policy = { id: "op-1", ethical_wall_id: "w-1", matter_code: "MAT-2026-001", enforce_on_owners: true, approval_status: "active" };
      return (method === "POST" ? policy : { policies: [policy] }) as T;
    }
    if (basePath.startsWith("/api/admin/data-governance/holds")) {
      const hold = { id: "h-1", title: "SEBI Investigation Hold", authority_reference: "SEBI/2026/1", status: "active", scope: "company", data_class_ids: ["matters"], updated_at: "2026-12-19T00:00:00Z" };
      return (method === "POST" ? hold : { has_more: false, holds: [hold] }) as T;
    }
    if (basePath.startsWith("/api/access-reviews")) {
      const camp = { id: "c-1", title: "Q4 Access Review", reason: "Quarterly audit", trigger: "periodic", status: "open", version: 1, created_at: "2026-12-19", snapshot: { target_type: "matter", target_title: matter.title, grants: [{ id: "g-1", subject_type: "membership", subject_label: "Asha Sharma" }] }, decisions: [] };
      return (method === "POST" ? camp : { campaigns: [camp] }) as T;
    }
    if (basePath === "/api/admin/storage-governance") {
      return { used_bytes: 12000, quota_bytes: 100 * 1024 * 1024, state: "ok", usage_by_matter: [{ matter_id: TEST_MATTER_ID, matter_code: "MAT-2026-001", matter_title: matter.title, used_bytes: 12000, attachment_count: 1 }] } as T;
    }
    if (basePath === "/api/admin/ai-token-governance") {
      return { firm_used_tokens: 15000, firm_quota_tokens: 1000000, firm_state: "ok", top_users: [{ actor_membership_id: TEST_MEMBER_ID, user_label: "Asha Sharma", used_tokens: 15000, run_count: 8, state: "ok" }], usage_by_purpose_model: [{ purpose: "assistant", provider: "vertex", model: "gemini-2.5-pro", used_tokens: 15000, run_count: 8 }] } as T;
    }
    if (basePath === "/api/admin/tenant-ai-policy") {
      return { workspace_assistant_enabled: true, predictive_bench_strategy_enabled: true, zero_data_retention_required: true, policy_version: 2 } as T;
    }
    if (basePath.startsWith("/api/auth/native/sessions")) {
      if (method === "POST") return { revoked: true } as T;
      return { sessions: [{ id: "s-cur", platform: "ios", current: true, created_at: "2026-12-18T10:00:00Z", last_used_at: "2026-12-19T10:00:00Z", expires_at: "2027-01-18T10:00:00Z", revoked_at: null }] } as T;
    }
    if (basePath.startsWith("/api/privacy") || basePath.startsWith("/api/account/deletion")) {
      return { requests: [], request: null, has_more: false, next_cursor: null } as T;
    }
    if (basePath.startsWith("/api/workspace-conduct") || basePath.includes("/conduct") || basePath.includes("/use-policy")) {
      return { policy_version: "2026-10", accepted: true, accepted_at: "2026-12-19T00:00:00Z", summary: ["Use workspace professionally"], policy_url: "https://caseops.ai/workspace-use", report_id: "rep-1" } as T;
    }

    if (basePath === "/api/ai-jobs") {
      return { jobs: [] } as T;
    }
    if (basePath.startsWith("/api/ai-jobs/")) {
      const id = basePath.split("/")[3] || "job-1";
      const nowIso = "2026-12-26T00:00:00Z";
      if (basePath.endsWith("/cancel")) {
        return {
          id,
          kind: "recommendation_generate",
          status: "cancelled",
          matter_id: TEST_MATTER_ID,
          resource_id: `${TEST_MATTER_ID}:forum`,
          progress_stage: "cancelled",
          progress_pct: 100,
          stage_label: "Cancelled by user",
          attempt_count: 1,
          deduplicated: false,
          result_resource_type: null,
          result_resource_id: null,
          result: null,
          error_http_status: null,
          error_code: "cancelled",
          error_problem_type: null,
          error_detail: "Cancelled before completion.",
          created_at: nowIso,
          started_at: nowIso,
          updated_at: nowIso,
          completed_at: nowIso,
        } as T;
      }
      return {
        id,
        kind: "recommendation_generate",
        status: "completed",
        matter_id: TEST_MATTER_ID,
        resource_id: `${TEST_MATTER_ID}:forum`,
        progress_stage: "completed",
        progress_pct: 100,
        stage_label: "Completed",
        attempt_count: 1,
        deduplicated: false,
        result_resource_type: "recommendation",
        result_resource_id: "rec-1",
        result: { id: "rec-1", type: "forum", title: "Forum Recommendation" },
        error_http_status: null,
        error_code: null,
        error_problem_type: null,
        error_detail: null,
        created_at: nowIso,
        started_at: nowIso,
        updated_at: nowIso,
        completed_at: nowIso,
      } as T;
    }
    if (method === "POST" && basePath.endsWith("/async")) {
      const nowIso = "2026-12-26T00:00:00Z";
      const kind = basePath.includes("/recommendations/async")
        ? "recommendation_generate"
        : basePath.includes("/drafts/")
          ? "draft_generate"
          : basePath.includes("/brief-analysis/")
            ? "brief_analysis"
            : basePath.includes("/clauses/extract/async")
              ? "contract_clauses_extract"
              : basePath.includes("/obligations/extract/async")
                ? "contract_obligations_extract"
                : basePath.includes("/playbook/compare/async")
                  ? "contract_playbook_compare"
                  : basePath.includes("/cause-lists/")
                    ? "official_cause_list_sync"
                    : basePath.includes("/bulk-order-import/async")
                      ? "bulk_order_import"
                      : "recommendation_generate";
      return {
        id: `job-${kind}`,
        kind,
        status: "completed",
        matter_id: TEST_MATTER_ID,
        resource_id: TEST_MATTER_ID,
        progress_stage: "completed",
        progress_pct: 100,
        stage_label: "Completed",
        attempt_count: 1,
        deduplicated: false,
        result_resource_type: kind,
        result_resource_id: "res-1",
        result:
          kind === "contract_playbook_compare"
            ? { contract_id: "con-1", findings: [] }
            : kind === "official_cause_list_sync"
              ? { status_detail: "Checked Delhi High Court." }
              : kind === "bulk_order_import"
                ? {
                    id: "bulk-1",
                    status: "completed",
                    total_files: 1,
                    processed_files: 1,
                    imported_files: 1,
                    duplicate_files: 0,
                    failed_files: 0,
                    review_required_files: 0,
                    items: [],
                  }
                : { id: "res-1" },
        error_http_status: null,
        error_code: null,
        error_problem_type: null,
        error_detail: null,
        created_at: nowIso,
        started_at: nowIso,
        updated_at: nowIso,
        completed_at: nowIso,
      } as T;
    }

    // Safe fallback for any additive GET/POST endpoint
    return {} as T;
  };

  return {
    calls,
    matter,
    draft,
    todayRaw,
    request,
    repository: createRepository(request),
    parity: createWorkspaceParityRepository(request),
    asyncJobs: createAsyncAiJobsRepository(request),
    aiResearch: createAiResearchRepository(request),
    contractsIp: createContractsIpOpsRepository(request),
    legalIntel: createLegalIntelVaultsRepository(request),
    workflowsAdmin: createWorkflowsSpacesAdminRepository(request),
    dec22Parity: createDec22ParityRepository(request),
    sourceRecords: createSourceRecordsRepository(request, TEST_COMPANY_ID, [...FULL_CAPABILITIES]),
    conduct: workspaceConductRepository(request),
  };
}
