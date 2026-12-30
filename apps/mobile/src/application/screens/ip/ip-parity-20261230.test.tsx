import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../../../test-support/rn-mocks.mjs";
import { FULL_CAPABILITIES } from "../../../../test-support/mock-api.ts";
import { ToastProvider } from "../../../components/BoundRegister.tsx";
import {
  createContractsIpOpsRepository,
  extractIpDuplicateConflict,
  formatIpAlertBody,
  type ContractsIpOpsRepository,
  type PatentApplicationDetail,
  type PatentFamilyDetail,
} from "../../../domain/contracts-ip-ops.ts";
import { MobileApiError } from "../../../network/http.ts";
import type { RequestBytes } from "../../../viewer/contracts.ts";
type RequestJson = Parameters<typeof createContractsIpOpsRepository>[0];
import { IpSuiteScreen } from "../ContractsIpScreen.tsx";
import {
  CreatePatentApplicationModal,
  CreatePatentFamilyModal,
  CreateTrademarkModal,
} from "./IpCreateModals.tsx";
import { IpDocketDetailView } from "./IpDocketDetailView.tsx";
import { PatentDetailView } from "./PatentDetailView.tsx";

const VALID_SHA = "a".repeat(64);
const DOCKET_ID = "11111111-1111-4111-8111-111111111111";
const APP_ID = "22222222-2222-4222-8222-222222222222";
const FAMILY_ID = "33333333-3333-4333-8333-333333333333";
const PAT_FAMILY_DOCKET_ID = "44444444-4444-4444-8444-444444444444";
const PAT_APP_ID = "55555555-5555-4555-8555-555555555555";
const PAT_APP_DOCKET_ID = "66666666-6666-4666-8666-666666666666";
const PAT_PARENT_APP_ID = "77777777-7777-4777-8777-777777777777";
const CLIENT_ID = "88888888-8888-4888-8888-888888888888";
const MATTER_ID = "99999999-9999-4999-8999-999999999999";
const DOC_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DOC_VER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MEMBER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const HEARING_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const DEADLINE_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const TERM_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const NOTE_ID = "12121212-1212-4121-8121-121212121212";
const PROCEEDING_ID = "13131313-1313-4131-8131-131313131313";
const LINK_ID = "14141414-1414-4141-8141-141414141414";
const CAND_ID = "15151515-1515-4151-8151-151515151515";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

function getNodeText(node: any): string {
  if (!node) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getNodeText).join(" ");
  if (Array.isArray(node.children)) {
    return node.children.map(getNodeText).filter(Boolean).join(" ");
  }
  return "";
}

function findPressableByExact(tree: ReturnType<typeof renderTree>, exact: string) {
  const matches = tree.findAll((n: any) => {
    if (typeof n.props?.onPress !== "function" || n.props?.disabled) return false;
    const text = getNodeText(n).trim();
    const a11y = String(n.props?.accessibilityLabel ?? "").trim();
    return text === exact || a11y === exact;
  });
  return matches[0] ?? null;
}

type RecordedCall = {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
};

function makeBackendDoc(id = DOC_ID) {
  return {
    id,
    taxonomy_key: "specification",
    taxonomy_label: "Specification / Claims",
    title: "Complete Specification Draft",
    confidentiality: "restricted",
    is_privileged: true,
    current_version: 1,
    read_only_reason: null,
    retirement: null,
    versions: [
      {
        id: DOC_VER_ID,
        version: 1,
        state: "approved",
        display_name: "IN_SPEC_v1.pdf",
        original_filename: "spec.pdf",
        content_type: "application/pdf",
        size_bytes: 2048,
        sha256_hex: VALID_SHA,
        processing_status: "ready",
        created_at: "2026-12-01T10:00:00Z",
      },
    ],
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  };
}

function makeBackendDocket() {
  return {
    id: DOCKET_ID,
    matter_id: MATTER_ID,
    record_type: "trademark",
    title: "ORCHESTRUM CLOUD",
    primary_identifier: "TM-6421998",
    status: "ready",
    is_active: true,
    lifecycle_version: 2,
    lifecycle_reason: null,
    lifecycle_outcome: null,
    restricted: false,
    access_policy_version: 1,
    current_version: 1,
    source_application_on: "2026-01-15",
    source_renewal_due_on: "2036-01-15",
    current_particulars: {
      id: "ver-1",
      docket_id: DOCKET_ID,
      version: 1,
      form_key: "TM-A",
      form_version: "2026",
      mark_kind: "word",
      representation_json: { mark_text: "ORCHESTRUM CLOUD", evidence_ref: "EV-01" },
      classes_json: [{ class_number: 42, specification: "Legal practice SaaS" }],
      parties_json: [{ role: "applicant", name: "Orchestrum Technologies Pvt. Ltd." }],
      filing_manifest_json: [],
      readiness_status: "ready",
      readiness_errors_json: [],
      finalized_at: null,
      created_at: "2026-01-15T10:00:00Z",
    },
    evidence_candidates: [
      {
        id: CAND_ID,
        docket_id: DOCKET_ID,
        source_type: "matter_document",
        source_id: "src-1",
        evidence_kind: "filing_receipt",
        suggested_link_kind: "official_notice",
        status: "needs_review",
        accepted_effect: null,
        created_at: "2026-12-15T08:00:00Z",
      },
    ],
    title_interests: [
      {
        id: "ti-1",
        interest_type: "assignment",
        party_name: "Orchestrum Holdings Ltd.",
        effective_from: "2026-06-01",
        recordal_status: "recorded",
      },
    ],
    related_right_obligations: [
      {
        id: "ob-1",
        title: "Submit user affidavit",
        obligation_type: "prosecution",
        status: "open",
        due_on: "2027-02-01",
      },
    ],
    cost_items: [
      {
        id: "cost-1",
        category: "official_fee",
        description: "TM-A E-filing fee",
        amount_minor: 900000,
        currency: "INR",
        amount_withheld: false,
        reconciliation_status: "reconciled",
      },
    ],
    created_at: "2026-01-15T10:00:00Z",
    updated_at: "2026-12-20T10:00:00Z",
  };
}

function makeBackendCoreRecords() {
  return {
    assets: [
      {
        id: "asset-tm-1",
        docket_id: DOCKET_ID,
        asset_kind: "trademark",
        jurisdiction: "IN",
        title: "ORCHESTRUM CLOUD",
      },
    ],
    applications: [
      {
        id: APP_ID,
        docket_id: DOCKET_ID,
        asset_id: "asset-tm-1",
        office: "IP India",
        jurisdiction: "IN",
        filing_phase: "filed",
        source_pending_identifier_allocation: false,
        version: 1,
      },
    ],
    identifiers: [
      {
        id: "ident-1",
        docket_id: DOCKET_ID,
        kind: "application",
        raw_value: "TM-6421998",
        normalized_value: "TM6421998",
        source: "IP India",
        effective_from: "2026-01-15",
        effective_until: null,
        is_primary: true,
      },
    ],
    proceedings: [
      {
        id: PROCEEDING_ID,
        docket_id: DOCKET_ID,
        kind: "opposition",
        proceeding_number: "OPP-2026-881",
        office: "IP India",
        jurisdiction: "IN",
        stage: "notice_filed",
        stage_version: 1,
        counterparty: "CloudMark Ventures",
        title: "Notice of Opposition — CloudMark",
      },
    ],
  };
}

function makeSampleFamily(): PatentFamilyDetail {
  return {
    id: FAMILY_ID,
    docket_id: PAT_FAMILY_DOCKET_ID,
    asset_id: "asset-pat-1",
    version: 1,
    lifecycle_version: 1,
    lifecycle_status: "ready",
    is_active: true,
    created_at: "2026-11-10T10:00:00Z",
    updated_at: "2026-12-20T10:00:00Z",
    facts: {
      title: "Deterministic Citation Graph Engine",
      client_id: CLIENT_ID,
      disclosure_date: "2026-11-10",
      disclosure_narrative:
        "Graph-backed legal citation verifier with SHA-256 authority pinning.",
      confidentiality: "restricted",
      source: null,
    },
  };
}

function makeSamplePatentApp(
  id = PAT_APP_ID,
  title = "Deterministic Citation Graph Engine — Complete IN",
  kind: PatentApplicationDetail["facts"]["application_kind"] = "complete",
): PatentApplicationDetail {
  return {
    id,
    docket_id:
      id === PAT_APP_ID ? PAT_APP_DOCKET_ID : "78787878-7878-4787-8787-787878787878",
    family_id: FAMILY_ID,
    version: 1,
    lifecycle_version: 1,
    lifecycle_status: "ready",
    is_active: true,
    prosecution_phase: "filing_preparation",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-22T10:00:00Z",
    facts: {
      title,
      application_kind: kind,
      jurisdiction: "IN",
      office: "IP India",
      filing_date: "2026-12-01",
      publication_date: null,
      identifiers: [
        {
          identifier_kind: "application",
          raw_value: id === PAT_APP_ID ? "202641099881" : "202541011223",
          source: {
            kind: "document_version",
            document_id: DOC_ID,
            document_version_id: DOC_VER_ID,
            content_sha256: VALID_SHA,
          },
        },
      ],
      source_pending_identifier_allocation: false,
      source: {
        kind: "document_version",
        document_id: DOC_ID,
        document_version_id: DOC_VER_ID,
        content_sha256: VALID_SHA,
      },
    },
  };
}

function createIpHarness(options?: {
  simulateDuplicateOnce?: boolean;
  familyDocsEmpty?: boolean;
}) {
  const calls: RecordedCall[] = [];
  let duplicateTriggered = false;
  let docketState: Record<string, any> = makeBackendDocket();
  let coreState = makeBackendCoreRecords();
  let familyState = makeSampleFamily();
  let appState = makeSamplePatentApp();
  const parentAppState = makeSamplePatentApp(
    PAT_PARENT_APP_ID,
    "Deterministic Citation Graph Engine — Provisional IN",
    "provisional",
  );
  let docsState: Array<Record<string, any>> = options?.familyDocsEmpty ? [] : [makeBackendDoc()];
  let noteStatus: "unread" | "read" | "dismissed" = "unread";
  let hearingsState: Array<Record<string, any>> = [
    {
      id: HEARING_ID,
      ip_docket_id: DOCKET_ID,
      hearing_on: "2027-01-20",
      time_status: "exact" as const,
      hearing_time: "11:00:00",
      session_label: null,
      timezone: "Asia/Kolkata",
      hearing_mode: "virtual",
      location_text: "Delhi Registry",
      meeting_url: null,
      forum_name: "Trade Marks Registry",
      judge_name: "Senior Examiner",
      purpose: "Show cause hearing",
      status: "scheduled" as const,
      outcome_note: null,
      responsible_membership_id: MEMBER_ID,
      created_at: "2026-12-10T10:00:00Z",
    },
  ];
  let deadlinesState = [
    {
      id: DEADLINE_ID,
      docket_id: DOCKET_ID,
      title: "Reply to Examination Report",
      trigger_kind: "examination_report",
      base_date: "2026-12-01",
      certainty: "computed",
      result_on: "2027-01-01",
      explanation: "30 days from receipt of examination report",
      rule_citation: "Rule 33(4), Trade Marks Rules 2017",
      is_critical: true,
      state: "candidate",
      version: 1,
      confirmed_at: null,
      completed_evidence_ref: null,
    },
  ];
  let termsState = [
    {
      id: TERM_ID,
      docket_id: DOCKET_ID,
      term_sequence: 1,
      registration_event_id: "ev-reg-1",
      renewal_deadline_id: DEADLINE_ID,
      grace_deadline_id: null,
      state: "due",
      version: 1,
      updated_at: "2026-12-20T10:00:00Z",
      instructions: [] as Array<Record<string, unknown>>,
    },
  ];
  let linksState: Array<Record<string, any>> = [
    {
      id: LINK_ID,
      docket_id: DOCKET_ID,
      matter_id: MATTER_ID,
      relation_role: "operational",
      effective_from: "2026-01-15",
      retired_at: null as string | null,
      reason: "Primary trademark prosecution matter",
      retirement_reason: null as string | null,
      source_reference: null,
      access_mismatch_warning: false,
      matter_code: "MAT-2026-01",
      matter_title: "Orchestrum IP Prosecution",
      matter_status: "active",
      updated_at: "2026-12-01T10:00:00Z",
    },
  ];
  let partiesState: Array<Record<string, any>> = [
    {
      id: "party-1",
      docket_id: PAT_FAMILY_DOCKET_ID,
      sequence: 1,
      is_current: true,
      supersedes_party_id: null as string | null,
      reason: "Initial inventor disclosure",
      created_at: "2026-11-10T10:00:00Z",
      fact: {
        role: "inventor" as const,
        name: "Dr. Meera Iyer",
        client_id: null,
        address: {
          address_lines: ["42 Tech Park"],
          city: "Bengaluru",
          region: "Karnataka",
          postal_code: "560001",
          country_code: "IN",
        },
        effective_from: "2026-11-10",
        effective_until: null,
        source: null,
      },
    },
  ];
  let prioritiesState: Array<Record<string, unknown>> = [];
  let prosRecords: Array<Record<string, unknown>> = [];
  let procRecords: Array<Record<string, unknown>> = [];

  const requestJson: RequestJson = async <T,>(
    path: string,
    init?: RequestInit,
  ): Promise<T> => {
    const method = (init?.method ?? "GET").toUpperCase();
    const hdrObj: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          hdrObj[k] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) hdrObj[k] = v;
      } else {
        Object.assign(hdrObj, init.headers);
      }
    }
    let parsedBody: unknown = init?.body ?? null;
    if (typeof init?.body === "string") {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    calls.push({ method, path, headers: hdrObj, body: parsedBody });

    const [pathname, qs] = path.split("?");
    const params = new URLSearchParams(qs ?? "");

    if (method === "GET" && pathname === "/api/ip/nice-classes") {
      return {
        edition: "NCL(12-2025)",
        in_force_from: "2025-01-01",
        attribution: "WIPO Nice Classification",
        classes: [
          { number: 9, kind: "goods", heading: "Scientific and computer apparatus and software", note: null },
          { number: 35, kind: "services", heading: "Advertising; business management", note: null },
          { number: 42, kind: "services", heading: "Software as a service and legal tech engineering", note: null },
        ],
      } as T;
    }

    if (method === "POST" && pathname === "/api/ip/trademark-applications/manual") {
      const b = parsedBody as Record<string, unknown>;
      if (options?.simulateDuplicateOnce && !duplicateTriggered && !b.confirm_duplicate) {
        duplicateTriggered = true;
        const err = new MobileApiError(
          "An active IP docket with identical details already exists. Review the existing docket or confirm duplicate creation.",
          409,
          "ip_docket_duplicate",
        ) as MobileApiError & { detail?: Record<string, unknown> };
        err.detail = {
          code: "ip_docket_duplicate",
          message: err.message,
          matching_docket_ids: [DOCKET_ID],
          matching_titles: ["ORCHESTRUM CLOUD"],
        };
        throw err;
      }
      return {
        docket: docketState,
        application: { id: APP_ID, filing_phase: String(b.filing_phase ?? "draft") },
        version: docketState.current_particulars,
      } as T;
    }

    if (method === "GET" && pathname === "/api/ip/portfolio") {
      return {
        rows: [
          {
            docket_id: DOCKET_ID,
            application_id: APP_ID,
            mark_name: docketState.title,
            application_number: "TM-6421998",
            application_numbers: ["TM-6421998"],
            nice_classes: [42],
            filing_phase: coreState.applications[0].filing_phase,
            docket_status: docketState.status,
            jurisdiction: "IN",
            office: "IP India",
            proprietor_name: "Orchestrum Technologies Pvt. Ltd.",
            proprietors: ["Orchestrum Technologies Pvt. Ltd."],
            client_name: "Orchestrum Technologies Pvt. Ltd.",
            responsible_lawyer: "Asha Sharma",
            application_date: docketState.source_application_on,
            renewal_due_date: docketState.source_renewal_due_on,
            open_deadline_count: 1,
            unconfirmed_deadline_count: 1,
            overdue_deadline_count: 0,
            record_complete: true,
            incomplete_reasons: [],
            registry_sync_state: "fresh",
          },
        ],
        total: 1,
        next_cursor: null,
        counts: {
          total: 1,
          overdue_records: 0,
          unconfirmed_deadline_records: 1,
          incomplete_records: 0,
        },
      } as T;
    }
    if (method === "GET" && pathname === "/api/ip/renewals") {
      return { items: [], counts: { total: 0, due: 0, action_required: 0, overdue: 0 } } as T;
    }
    if (method === "GET" && pathname === "/api/ip/docket/daily") {
      return { counts_are_complete: true, stale_sources: [], escalations: [], queues: [] } as T;
    }
    if (method === "GET" && pathname === "/api/ip/watch/workspace") {
      return { profile_total: 0, hit_total: 0, hits: [], next_hits_cursor: null } as T;
    }

    if (method === "GET" && pathname === `/api/ip/dockets/${DOCKET_ID}`) {
      return docketState as T;
    }
    if (method === "GET" && pathname === `/api/ip/dockets/${DOCKET_ID}/core-records`) {
      return coreState as T;
    }
    if (method === "PATCH" && pathname === `/api/ip/applications/${APP_ID}/filing-phase`) {
      const b = parsedBody as Record<string, unknown>;
      coreState = {
        ...coreState,
        applications: coreState.applications.map((a) => ({
          ...a,
          filing_phase: String(b.filing_phase ?? "pre_filing"),
          version: a.version + 1,
        })),
      };
      return coreState.applications[0] as T;
    }
    if (method === "PATCH" && pathname === `/api/ip/dockets/${DOCKET_ID}/portfolio-dates`) {
      const b = parsedBody as Record<string, unknown>;
      docketState = {
        ...docketState,
        source_application_on:
          (b.application_date as string | null) ?? docketState.source_application_on,
        source_renewal_due_on:
          (b.renewal_due_date as string | null) ?? docketState.source_renewal_due_on,
      };
      return docketState as T;
    }
    if (method === "POST" && pathname === `/api/ip/dockets/${DOCKET_ID}/versions`) {
      const b = parsedBody as Record<string, unknown>;
      const rep = (b.representation_json as Record<string, unknown>) ?? {};
      const nextPart = {
        ...docketState.current_particulars,
        id: "ver-2",
        version: docketState.current_version + 1,
        mark_kind: String(b.mark_kind ?? "word"),
        representation_json: rep,
      };
      docketState = {
        ...docketState,
        title: String(rep.mark_text ?? docketState.title),
        current_version: nextPart.version,
        current_particulars: nextPart,
      };
      return nextPart as T;
    }
    if (method === "POST" && pathname === `/api/ip/dockets/${DOCKET_ID}/identifiers`) {
      const b = parsedBody as Record<string, unknown>;
      const ident = {
        id: "ident-new",
        docket_id: DOCKET_ID,
        kind: String(b.kind ?? "registration"),
        raw_value: String(b.raw_value ?? "REG-9911"),
        normalized_value: String(b.raw_value ?? "REG9911"),
        source: String(b.source ?? "Manual"),
        effective_from: String(b.effective_from ?? "2026-12-30"),
        effective_until: null,
        is_primary: Boolean(b.is_primary),
      };
      coreState = { ...coreState, identifiers: [...coreState.identifiers, ident] };
      return ident as T;
    }
    if (method === "POST" && pathname.endsWith("/lifecycle/preview")) {
      const b = parsedBody as Record<string, unknown>;
      return {
        docket_id: DOCKET_ID,
        current_status: docketState.status,
        to_status: String(b.to_status ?? "closed"),
        lifecycle_version: docketState.lifecycle_version,
        impacted_deadlines: 1,
        impacted_hearings: 1,
        impacted_renewals: 0,
        warnings: ["Open deadlines will be archived on close."],
      } as T;
    }
    if (method === "POST" && pathname.endsWith("/lifecycle")) {
      const b = parsedBody as Record<string, unknown>;
      docketState = {
        ...docketState,
        status: String(b.to_status ?? "closed"),
        lifecycle_version: docketState.lifecycle_version + 1,
        is_active: String(b.to_status) === "ready",
      };
      return {
        docket_id: DOCKET_ID,
        status: docketState.status,
        lifecycle_version: docketState.lifecycle_version,
        is_active: docketState.is_active,
      } as T;
    }

    if (method === "GET" && pathname === "/api/ip/documents/taxonomy") {
      return {
        items: [
          { key: "application_form", label: "Application Form", is_active: true },
          { key: "specification", label: "Specification / Claims", is_active: true },
        ],
      } as T;
    }
    if (method === "GET" && pathname === "/api/ip/documents") {
      return { items: docsState } as T;
    }
    if (method === "POST" && pathname === "/api/ip/documents/naming-preview") {
      return {
        suggested_name: "IN_TM-6421998_APPLICATION_FORM_20261230.pdf",
        components: { jurisdiction: "IN" },
      } as T;
    }
    if (method === "POST" && pathname === "/api/ip/documents/upload") {
      const added = {
        ...makeBackendDoc("doc-uploaded-1"),
        title: "Signed TM-A Form",
      };
      docsState = [added, ...docsState];
      return added as T;
    }
    if (method === "POST" && pathname.endsWith("/new-version")) {
      const updated = {
        ...docsState[0],
        current_version: 2,
        versions: [
          {
            ...docsState[0].versions[0],
            id: "ver-new-2",
            version: 2,
            display_name: "IN_SPEC_v2.pdf",
          },
          ...docsState[0].versions,
        ],
      };
      docsState = [updated, ...docsState.slice(1)];
      return updated as T;
    }
    if (method === "POST" && pathname.includes("/versions/") && pathname.endsWith("/transition")) {
      const b = parsedBody as Record<string, unknown>;
      const nextState = String(b.to_state ?? "filed");
      docsState = docsState.map((d) => ({
        ...d,
        versions: d.versions.map((v: Record<string, any>, idx: number) =>
          idx === 0 ? { ...v, state: nextState } : v,
        ),
      }));
      return docsState[0] as T;
    }
    if (method === "GET" && pathname.endsWith("/retirement")) {
      return {
        document_id: DOC_ID,
        title: "Complete Specification Draft",
        current_version: 2,
        already_retired: false,
        may_retire: true,
        permission_reason: null,
        blockers: [],
      } as T;
    }
    if (method === "POST" && pathname.endsWith("/retire")) {
      docsState = docsState.map((d) =>
        d.id === DOC_ID
          ? {
              ...d,
              read_only_reason: "retired",
              retirement: {
                retired_at: "2026-12-30T12:00:00Z",
                retired_by_name: "Asha Sharma",
                reason: "Superseded draft",
              },
            }
          : d,
      );
      return docsState[0] as T;
    }

    if (method === "GET" && pathname === `/api/ip/dockets/${DOCKET_ID}/prosecution`) {
      return {
        docket_id: DOCKET_ID,
        lifecycle_status: docketState.status,
        lifecycle_version: docketState.lifecycle_version,
        current_phase: "examination",
        registry_freshness: "fresh",
        data_quality_gaps: [],
        events: [
          {
            id: "ev-1",
            docket_id: DOCKET_ID,
            sequence: 1,
            event_kind: "filing",
            source: "IP India",
            source_reference: "CBR-1001",
            effective_at: "2026-01-15T00:00:00Z",
            entered_at: "2026-01-15T09:00:00Z",
            responsible_membership_id: MEMBER_ID,
            reason: "Initial TM-A filing",
            before_phase: "draft",
            after_phase: "filed",
            candidate_status: "confirmed",
            created_at: "2026-01-15T09:00:00Z",
          },
        ],
      } as T;
    }
    if (method === "POST" && pathname === `/api/ip/dockets/${DOCKET_ID}/events/preview`) {
      return {
        docket_id: DOCKET_ID,
        lifecycle_version: docketState.lifecycle_version,
        current_phase: "examination",
        proposed_phase: "response_filed",
        backdated: false,
        recalculation_required: true,
        unresolved_exception_codes: [],
      } as T;
    }
    if (method === "POST" && pathname === `/api/ip/dockets/${DOCKET_ID}/events`) {
      return {
        id: "ev-2",
        docket_id: DOCKET_ID,
        sequence: 2,
        event_kind: "response",
        source: "Manual",
        source_reference: "RESP-01",
        effective_at: "2026-12-29T00:00:00Z",
        entered_at: "2026-12-30T10:00:00Z",
        responsible_membership_id: MEMBER_ID,
        reason: "Filed examination reply",
        before_phase: "examination",
        after_phase: "response_filed",
        candidate_status: "confirmed",
        created_at: "2026-12-30T10:00:00Z",
      } as T;
    }
    if (method === "POST" && pathname === `/api/ip/dockets/${DOCKET_ID}/proceedings`) {
      const b = parsedBody as Record<string, unknown>;
      const created = {
        id: "proc-new",
        docket_id: DOCKET_ID,
        kind: String(b.kind ?? "opposition"),
        proceeding_number: String(b.proceeding_number ?? "OPP-NEW-1"),
        office: "IP India",
        jurisdiction: "IN",
        stage: "notice_filed",
        stage_version: 1,
        counterparty: "Rival Corp",
        title: "New Opposition",
      };
      coreState = { ...coreState, proceedings: [...coreState.proceedings, created] };
      return created as T;
    }
    if (method === "POST" && pathname.includes("/proceedings/") && pathname.endsWith("/stage")) {
      const b = parsedBody as Record<string, unknown>;
      coreState = {
        ...coreState,
        proceedings: coreState.proceedings.map((p) =>
          p.id === PROCEEDING_ID
            ? {
                ...p,
                stage: String(b.to_stage ?? "counter_statement"),
                stage_version: p.stage_version + 1,
              }
            : p,
        ),
      };
      return coreState.proceedings[0] as T;
    }

    if (method === "GET" && pathname === "/api/ip/hearings") {
      return { hearings: hearingsState } as T;
    }
    if (method === "POST" && pathname === "/api/ip/hearings") {
      const b = parsedBody as Record<string, unknown>;
      const added = {
        ...hearingsState[0],
        id: "hearing-2",
        hearing_on: String(b.hearing_on ?? "2027-02-15"),
        purpose: String(b.purpose ?? "Opposition hearing"),
      };
      hearingsState = [...hearingsState, added];
      return added as T;
    }
    if (method === "PATCH" && pathname.startsWith("/api/ip/hearings/")) {
      const b = parsedBody as Record<string, unknown>;
      hearingsState = hearingsState.map((h) => ({
        ...h,
        status: (b.status as typeof h.status) ?? h.status,
        outcome_note: (b.outcome_note as string | null) ?? h.outcome_note,
      }));
      return hearingsState[0] as T;
    }
    if (method === "GET" && pathname.endsWith("/deadline-workspace")) {
      return {
        docket_id: DOCKET_ID,
        rules: [{ id: "rule-1", key: "in_tm_exam_reply", jurisdiction: "IN", stage: "examination", status: "active" }],
        eligible_rule_version_ids: ["rule-1"],
        eligible_responsible_membership_ids: [MEMBER_ID],
        calendars: [{ id: "cal-1", key: "in_ip_2026", name: "IP India 2026", jurisdiction: "IN", status: "active" }],
        deadlines: deadlinesState,
      } as T;
    }
    if (method === "POST" && pathname.endsWith("/deadlines")) {
      const added = { ...deadlinesState[0], id: "dl-2", title: "Counter Statement Deadline" };
      deadlinesState = [...deadlinesState, added];
      return added as T;
    }
    if (method === "POST" && pathname.includes("/deadlines/") && pathname.endsWith("/confirm")) {
      deadlinesState = deadlinesState.map((d) => ({ ...d, state: "confirmed", version: d.version + 1 }));
      return deadlinesState[0] as T;
    }
    if (method === "POST" && pathname.includes("/deadlines/") && pathname.endsWith("/complete")) {
      deadlinesState = deadlinesState.map((d) => ({ ...d, state: "completed", version: d.version + 1 }));
      return deadlinesState[0] as T;
    }
    if (method === "GET" && pathname.endsWith("/renewal-terms")) {
      return { items: termsState } as T;
    }
    if (method === "POST" && pathname.endsWith("/renewal-terms")) {
      const added = { ...termsState[0], id: "term-2", term_sequence: 2 };
      termsState = [...termsState, added];
      return added as T;
    }
    if (method === "POST" && pathname.endsWith("/instructions")) {
      const b = parsedBody as Record<string, unknown>;
      const instr = {
        id: "inst-1",
        row_version: 1,
        decision: String(b.decision ?? "renew"),
        status: "recorded",
        source_channel: String(b.source_channel ?? "email"),
        authority_name: String(b.authority_name ?? "General Counsel"),
        authority_reference: (b.authority_reference as string | null) ?? null,
        received_at: "2026-12-30T10:00:00Z",
        updated_at: "2026-12-30T10:00:00Z",
      };
      termsState = termsState.map((t) => ({ ...t, instructions: [instr] }));
      return instr as T;
    }
    if (method === "GET" && pathname === "/api/in-app-notifications") {
      const dismissedParam = params.get("dismissed") === "true";
      const matches = dismissedParam ? noteStatus === "dismissed" : noteStatus !== "dismissed";
      return {
        items: matches
          ? [
              {
                id: NOTE_ID,
                docket_id: DOCKET_ID,
                title: "Renewal date updated",
                body: "Portfolio renewal due on 2027-03-15 (not a verified legal deadline) /app/ip?docket=11111111-1111-4111-8111-111111111111",
                status: noteStatus,
                created_at: "2026-12-29T10:00:00Z",
                read_at: noteStatus === "read" ? "2026-12-30T10:00:00Z" : null,
              },
            ]
          : [],
      } as T;
    }
    if (method === "PATCH" && pathname.startsWith("/api/in-app-notifications/")) {
      const b = parsedBody as Record<string, unknown>;
      const nextStatus = String(b.status);
      if (nextStatus === "dismissed" || nextStatus === "read" || nextStatus === "unread") {
        noteStatus = nextStatus;
      }
      return {
        id: NOTE_ID,
        docket_id: DOCKET_ID,
        title: "Renewal date updated",
        body: "Portfolio renewal due on 2027-03-15 (not a verified legal deadline) /app/ip?docket=11111111-1111-4111-8111-111111111111",
        status: noteStatus,
        created_at: "2026-12-29T10:00:00Z",
        read_at: noteStatus === "read" ? "2026-12-30T10:00:00Z" : null,
      } as T;
    }

    if (method === "GET" && pathname.endsWith("/access")) {
      return {
        docket_id: DOCKET_ID,
        docket_title: docketState.title,
        restricted: docketState.restricted,
        access_policy_version: 1,
        linked_matter_id: MATTER_ID,
        grants: [],
        walls: [],
        active_internal_membership_count: 4,
      } as T;
    }
    if (method === "POST" && pathname.endsWith("/access/preview")) {
      const b = parsedBody as Record<string, unknown>;
      return {
        docket_id: DOCKET_ID,
        access_policy_version: 1,
        action: String(b.action ?? "set_restricted"),
        preview_token: "tok-preview-1",
        visibility_gain_count: 0,
        visibility_loss_count: 3,
        warnings: ["3 members without explicit grants will lose visibility."],
      } as T;
    }
    if (method === "POST" && pathname.endsWith("/access/apply")) {
      docketState = { ...docketState, restricted: true };
      return {
        docket_id: DOCKET_ID,
        docket_title: docketState.title,
        restricted: true,
        access_policy_version: 2,
        linked_matter_id: MATTER_ID,
        grants: [],
        walls: [],
        active_internal_membership_count: 4,
      } as T;
    }
    if (method === "GET" && pathname.endsWith("/matter-links")) {
      return { links: linksState } as T;
    }
    if (method === "POST" && pathname.endsWith("/matter-links")) {
      const b = parsedBody as Record<string, unknown>;
      const added = {
        ...linksState[0],
        id: "link-2",
        relation_role: (b.relation_role as "litigation") ?? "litigation",
        reason: String(b.reason ?? "Opposition enforcement"),
      };
      linksState = [...linksState, added];
      return added as T;
    }
    if (method === "POST" && pathname.includes("/matter-links/") && pathname.endsWith("/retire")) {
      linksState = linksState.map((l) =>
        l.id === LINK_ID ? { ...l, retired_at: "2026-12-30T10:00:00Z" } : l,
      );
      return linksState[0] as T;
    }
    if (method === "POST" && pathname.endsWith("/evidence/discover")) {
      return { discovered_count: 1, candidates: docketState.evidence_candidates } as T;
    }
    if (method === "POST" && pathname.includes("/evidence/") && pathname.endsWith("/review")) {
      const b = parsedBody as Record<string, unknown>;
      const nextStatus = b.decision === "accept" ? "accepted" : "rejected";
      docketState = {
        ...docketState,
        evidence_candidates: docketState.evidence_candidates.map(
          (c: Record<string, any>) => ({
            ...c,
            status: nextStatus,
          }),
        ),
      };
      return docketState.evidence_candidates[0] as T;
    }

    if (method === "GET" && pathname === "/api/ip/patents/families") {
      return {
        families: [
          {
            id: familyState.id,
            docket_id: familyState.docket_id,
            title: familyState.facts.title,
            disclosure_date: familyState.facts.disclosure_date,
            disclosure_narrative: familyState.facts.disclosure_narrative,
            lifecycle_status: familyState.lifecycle_status,
            is_active: familyState.is_active,
            updated_at: familyState.updated_at,
          },
        ],
        next_cursor: null,
      } as T;
    }
    if (method === "POST" && pathname === "/api/ip/patents/families") {
      const b = parsedBody as Record<string, unknown>;
      familyState = {
        ...familyState,
        facts: {
          ...familyState.facts,
          title: String(b.title ?? familyState.facts.title),
          client_id: String(b.client_id ?? CLIENT_ID),
          disclosure_date: String(b.disclosure_date ?? "2026-12-30"),
          disclosure_narrative: String(b.disclosure_narrative ?? ""),
        },
      };
      return familyState as T;
    }
    if (method === "GET" && pathname === `/api/ip/patents/families/${FAMILY_ID}`) {
      return familyState as T;
    }
    if (method === "POST" && pathname === `/api/ip/patents/families/${FAMILY_ID}/corrections`) {
      const b = parsedBody as Record<string, unknown>;
      const facts = (b.facts as Record<string, unknown>) ?? {};
      familyState = {
        ...familyState,
        version: familyState.version + 1,
        facts: {
          ...familyState.facts,
          title: String(facts.title ?? familyState.facts.title),
          disclosure_narrative: String(
            facts.disclosure_narrative ?? familyState.facts.disclosure_narrative,
          ),
        },
      };
      return familyState as T;
    }
    if (method === "GET" && pathname === "/api/ip/patents/applications") {
      return { applications: [appState, parentAppState], next_cursor: null } as T;
    }
    if (method === "POST" && pathname === "/api/ip/patents/applications") {
      const b = parsedBody as Record<string, unknown>;
      const facts = (b.facts as Record<string, unknown>) ?? {};
      appState = {
        ...appState,
        facts: {
          ...appState.facts,
          title: String(facts.title ?? appState.facts.title),
          application_kind:
            (facts.application_kind as PatentApplicationDetail["facts"]["application_kind"]) ??
            "provisional",
        },
      };
      return appState as T;
    }
    if (method === "GET" && pathname === `/api/ip/patents/applications/${PAT_APP_ID}`) {
      return appState as T;
    }
    if (method === "POST" && pathname === `/api/ip/patents/applications/${PAT_APP_ID}/corrections`) {
      const b = parsedBody as Record<string, unknown>;
      const facts = (b.facts as Record<string, unknown>) ?? {};
      appState = {
        ...appState,
        version: appState.version + 1,
        facts: { ...appState.facts, title: String(facts.title ?? appState.facts.title) },
      };
      return appState as T;
    }
    if (method === "GET" && pathname.includes("/patents/dockets/") && pathname.endsWith("/parties")) {
      return { collection_sequence: partiesState.length, parties: partiesState } as T;
    }
    if (method === "POST" && pathname.includes("/patents/dockets/") && pathname.endsWith("/parties")) {
      const b = parsedBody as Record<string, unknown>;
      const fact = (b.fact as Record<string, unknown>) ?? {};
      const addr = (fact.address as Record<string, unknown>) ?? {};
      const created = {
        id: `party-${partiesState.length + 1}`,
        docket_id: PAT_FAMILY_DOCKET_ID,
        sequence: partiesState.length + 1,
        is_current: true,
        supersedes_party_id: (b.supersedes_party_id as string | null) ?? null,
        reason: String(b.reason ?? ""),
        created_at: "2026-12-30T10:00:00Z",
        fact: {
          role: (fact.role as "inventor") ?? "inventor",
          name: String(fact.name ?? "New Inventor"),
          client_id: null,
          address: {
            address_lines: Array.isArray(addr.address_lines)
              ? (addr.address_lines as string[])
              : ["Line 1"],
            city: String(addr.city ?? "Bengaluru"),
            region: null,
            postal_code: null,
            country_code: String(addr.country_code ?? "IN"),
          },
          effective_from: String(fact.effective_from ?? "2026-12-30"),
          effective_until: null,
          source: null,
        },
      };
      partiesState = [...partiesState, created];
      return created as T;
    }
    if (method === "GET" && pathname.endsWith("/priorities")) {
      return { collection_sequence: prioritiesState.length, priorities: prioritiesState } as T;
    }
    if (method === "POST" && pathname.endsWith("/priorities")) {
      const b = parsedBody as Record<string, unknown>;
      const created = {
        id: "prio-1",
        application_id: PAT_APP_ID,
        parent_application_id: String(b.parent_application_id),
        current_parent_title: parentAppState.facts.title,
        sequence: 1,
        relation_kind: String(b.relation_kind ?? "priority"),
        priority_date: String(b.priority_date ?? "2025-12-01"),
        withdrawn: false,
        is_current: true,
        review_flags: [],
        reason: String(b.reason ?? ""),
        created_at: "2026-12-30T10:00:00Z",
      };
      prioritiesState = [created];
      return created as T;
    }
    if (method === "GET" && pathname.endsWith("/prosecution")) {
      return { work_sequence: prosRecords.length, records: prosRecords } as T;
    }
    if (method === "POST" && pathname.endsWith("/prosecution/preview")) {
      return {
        application_id: PAT_APP_ID,
        work_sequence: prosRecords.length,
        current_phase: appState.prosecution_phase,
        proposed_phase: "filed",
        backdated: false,
        required_acknowledgements: ["late_filing_acknowledgement"],
        preview_sha256: VALID_SHA,
      } as T;
    }
    if (method === "POST" && pathname.endsWith("/prosecution")) {
      const b = parsedBody as Record<string, unknown>;
      const created = {
        id: "pat-pros-1",
        application_id: PAT_APP_ID,
        sequence: 1,
        event_kind: String(b.event_kind ?? "filing"),
        received_on: String(b.received_on ?? "2026-12-30"),
        effective_on: String(b.effective_on ?? "2026-12-30"),
        before_phase: appState.prosecution_phase,
        after_phase: "filed",
        reason: String(b.reason ?? ""),
        created_at: "2026-12-30T10:00:00Z",
      };
      prosRecords = [created];
      appState = { ...appState, prosecution_phase: "filed" };
      return created as T;
    }
    if (method === "GET" && pathname.endsWith("/proceedings")) {
      return { work_sequence: procRecords.length, records: procRecords } as T;
    }
    if (method === "POST" && pathname.endsWith("/proceedings")) {
      const b = parsedBody as Record<string, unknown>;
      const created = {
        id: "pat-proc-1",
        application_id: PAT_APP_ID,
        docket_id: PAT_APP_DOCKET_ID,
        proceeding_kind: "patent_pre_grant_opposition",
        title: String(b.title ?? "Pre-grant Opposition"),
        counterparty: String(b.counterparty ?? "Rival Systems"),
        side: String(b.side ?? "applicant"),
        office: "IP India",
        jurisdiction: "IN",
        version: 1,
        stage: "representation_filed",
        operational: true,
        latest_reason: String(b.reason ?? ""),
        latest_proceeding_number: (b.proceeding_number as string | null) ?? null,
        latest_effective_on: String(b.effective_on ?? "2026-12-30"),
      };
      procRecords = [created];
      return created as T;
    }

    if (method === "GET" && pathname === "/api/clients/") {
      return {
        clients: [
          {
            id: CLIENT_ID,
            name: "Orchestrum Technologies Pvt. Ltd.",
            client_code: "CL-001",
            status: "active",
          },
        ],
        next_cursor: null,
      } as T;
    }
    if (method === "GET" && pathname === "/api/matters/") {
      return {
        matters: [
          {
            id: MATTER_ID,
            title: "Orchestrum IP Prosecution",
            matter_code: "MAT-2026-01",
            client_name: "Orchestrum Technologies Pvt. Ltd.",
            status: "active",
          },
        ],
        next_cursor: null,
      } as T;
    }
    if (method === "GET" && pathname === "/api/companies/current/users") {
      return {
        users: [
          {
            membership_id: MEMBER_ID,
            full_name: "Asha Sharma",
            email: "asha@orchestrum.in",
            role: "partner",
            membership_active: true,
          },
        ],
      } as T;
    }
    if (method === "GET" && pathname === "/api/teams/") {
      return {
        teams: [{ id: "team-1", name: "IP Prosecution Team", is_active: true }],
      } as T;
    }

    throw new Error(`Unexpected request in test harness: ${method} ${path}`);
  };

  const downloadedPaths: string[] = [];
  const requestBytes: RequestBytes = async (path) => {
    downloadedPaths.push(path);
    return {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "no-store",
    };
  };

  const repo: ContractsIpOpsRepository = createContractsIpOpsRepository(requestJson);
  return { repo, calls, requestBytes, downloadedPaths };
}

test("MOB-011/012 Domain layer: exact endpoints, Idempotency-Key headers, 409 duplicate extraction, alert formatter", async () => {
  const { repo, calls, requestBytes, downloadedPaths } = createIpHarness({
    simulateDuplicateOnce: true,
  });

  // Alert body formatter strips /app/ip?docket=..., detects unverified deadline, normalizes YYYY-MM-DD -> DD-MM-YYYY
  const formatted = formatIpAlertBody(
    "Portfolio renewal due on 2027-03-15 (not a verified legal deadline) /app/ip?docket=11111111-1111-4111-8111-111111111111",
  );
  assert.equal(formatted.isUnverifiedDeadline, true);
  assert.match(formatted.summary, /15-03-2027/);
  assert.doesNotMatch(formatted.summary, /\/app\/ip\?docket=/);
  assert.doesNotMatch(formatted.summary, /not a verified legal deadline/i);
  assert.deepEqual(formatIpAlertBody(null), { summary: "", isUnverifiedDeadline: false });

  // Nice classes
  const nice = await repo.getNiceClasses();
  assert.equal(nice.edition, "NCL(12-2025)");
  assert.equal(nice.classes.length, 3);

  // Manual TM create: first hits 409 ip_docket_duplicate, second succeeds with confirm_duplicate: true
  let conflictErr: unknown = null;
  try {
    await repo.createManualTrademark({
      title: "ORCHESTRUM CLOUD",
      asset_title: "ORCHESTRUM CLOUD",
      jurisdiction: "IN",
      office: "IP India",
      filing_phase: "draft",
      source_pending_identifier_allocation: true,
      mark_kind: "word",
      mark_text: "ORCHESTRUM CLOUD",
      classes: [{ class_number: 42, specification: "Legal SaaS" }],
      applicant_name: "Orchestrum Technologies",
      evidence_reference: "Word mark representation",
    });
  } catch (e) {
    conflictErr = e;
  }
  const conflict = extractIpDuplicateConflict(conflictErr);
  assert.ok(conflict);
  assert.equal(conflict.matches.length, 1);
  assert.equal(conflict.matches[0].id, DOCKET_ID);
  assert.equal(conflict.matches[0].title, "ORCHESTRUM CLOUD");

  // Plain runtime MobileApiError(msg, 409, "ip_docket_duplicate") must also be recognized
  const plainConflict = extractIpDuplicateConflict(
    new MobileApiError("Duplicate trademark exists.", 409, "ip_docket_duplicate"),
  );
  assert.ok(plainConflict);
  assert.match(plainConflict.message, /Duplicate trademark exists/);
  assert.equal(extractIpDuplicateConflict(new Error("generic")), null);

  const createdTm = await repo.createManualTrademark({
    title: "ORCHESTRUM CLOUD",
    asset_title: "ORCHESTRUM CLOUD",
    jurisdiction: "IN",
    office: "IP India",
    filing_phase: "draft",
    source_pending_identifier_allocation: true,
    mark_kind: "word",
    mark_text: "ORCHESTRUM CLOUD",
    classes: [{ class_number: 42, specification: "Legal SaaS" }],
    applicant_name: "Orchestrum Technologies",
    evidence_reference: "Word mark representation",
    confirm_duplicate: true,
  });
  assert.equal(createdTm.docket.id, DOCKET_ID);

  // Patent Family + Application + Party + Priority + Prosecution + Proceeding must all include Idempotency-Key
  const fam = await repo.createPatentFamily({
    title: "Deterministic Citation Graph Engine",
    client_id: CLIENT_ID,
    disclosure_date: "2026-12-30",
    disclosure_narrative: "Novel citation graph verification architecture.",
  });
  assert.equal(fam.id, FAMILY_ID);

  const pin = {
    kind: "document_version" as const,
    document_id: DOC_ID,
    document_version_id: DOC_VER_ID,
    content_sha256: VALID_SHA,
  };
  await repo.createPatentApplication({
    family_id: FAMILY_ID,
    expected_family_version: 1,
    expected_family_lifecycle_version: 1,
    facts: {
      title: "Provisional Filing IN",
      application_kind: "provisional",
      jurisdiction: "IN",
      office: "IP India",
      filing_date: "2026-12-30",
      publication_date: null,
      identifiers: [],
      source_pending_identifier_allocation: true,
      source: pin,
    },
  });
  await repo.createPatentParty(PAT_FAMILY_DOCKET_ID, {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_party_sequence: 1,
    reason: "Inventor confirmed on executed Form 1",
    fact: {
      role: "inventor",
      name: "Dr. Rohan Kulkarni",
      address: { address_lines: ["10 MG Road"], city: "Pune", country_code: "IN" },
      effective_from: "2026-12-30",
      source: pin,
    },
  });
  await repo.createPatentPriority(PAT_APP_ID, {
    parent_application_id: PAT_PARENT_APP_ID,
    relation_kind: "priority",
    priority_date: "2025-12-01",
    source: pin,
    expected_application_version: 1,
    expected_parent_version: 1,
    expected_lifecycle_version: 1,
    expected_parent_lifecycle_version: 1,
    expected_priority_sequence: 0,
    reason: "Priority claimed from Indian provisional application",
  });
  const preview = await repo.previewPatentProsecution(PAT_APP_ID, {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_work_sequence: 0,
    reason: "Filing receipt verified from portal",
    event_kind: "filing",
    received_on: "2026-12-30",
    effective_on: "2026-12-30",
    source: pin,
    expected_phase: "filing_preparation",
  });
  assert.equal(preview.preview_sha256, VALID_SHA);
  await repo.createPatentProsecution(PAT_APP_ID, {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_work_sequence: 0,
    reason: "Filing receipt verified from portal",
    event_kind: "filing",
    received_on: "2026-12-30",
    effective_on: "2026-12-30",
    source: pin,
    expected_phase: "filing_preparation",
    preview_sha256: preview.preview_sha256,
    acknowledged_exception_codes: ["late_filing_acknowledgement"],
  });
  await repo.createPatentProceeding(PAT_APP_ID, {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_work_sequence: 0,
    reason: "Pre-grant representation served via IP India portal",
    source: pin,
    received_on: "2026-12-30",
    effective_on: "2026-12-30",
    proceeding_number: null,
    title: "Representation u/s 25(1)",
    counterparty: "Rival Systems",
    side: "applicant",
    source_pending_identifier_allocation: true,
  });

  const patentPostPaths = [
    "/api/ip/patents/families",
    "/api/ip/patents/applications",
    `/api/ip/patents/dockets/${PAT_FAMILY_DOCKET_ID}/parties`,
    `/api/ip/patents/applications/${PAT_APP_ID}/priorities`,
    `/api/ip/patents/applications/${PAT_APP_ID}/prosecution`,
    `/api/ip/patents/applications/${PAT_APP_ID}/proceedings`,
  ];
  for (const expectedPath of patentPostPaths) {
    const match = calls.find((c) => c.method === "POST" && c.path === expectedPath);
    assert.ok(match, `Expected POST ${expectedPath}`);
    assert.ok(
      typeof match.headers["Idempotency-Key"] === "string" &&
        match.headers["Idempotency-Key"].length >= 16,
      `Expected Idempotency-Key header on POST ${expectedPath}`,
    );
  }

  // Document multipart upload + new-version + authorized download + retirement
  await repo.uploadIpDocument(
    { name: "tma.pdf", mimeType: "application/pdf", bytes: new Uint8Array([1, 2, 3, 4]) },
    {
      docket_id: DOCKET_ID,
      asset_type: "Trademark",
      taxonomy_key: "application_form",
      title: "TM-A Signed",
      confidentiality: "internal",
      is_privileged: false,
      document_date: "2026-12-30",
    },
  );
  await repo.uploadIpDocumentNewVersion(
    DOC_ID,
    { name: "spec-v2.pdf", mimeType: "application/pdf", bytes: new Uint8Array([5, 6, 7]) },
    { expected_current_version: 1, asset_type: "Patent", document_date: "2026-12-30" },
  );
  const dl = await repo.downloadIpDocumentVersion(DOC_ID, 1, requestBytes);
  assert.equal(dl.contentType, "application/pdf");
  assert.deepEqual(downloadedPaths, [`/api/ip/documents/${DOC_ID}/versions/1/download`]);
  await repo.createIpRenewalTerm(DOCKET_ID, {
    registration_event_id: "ev-reg-1",
    renewal_deadline_id: DEADLINE_ID,
  });

  // Directory helpers
  const clients = await repo.listIpActiveClients();
  assert.equal(clients.clients[0].id, CLIENT_ID);
  const matters = await repo.listIpMatters();
  assert.equal(matters.matters[0].id, MATTER_ID);
  const users = await repo.listIpWorkspaceUsers();
  assert.equal(users[0].membership_id, MEMBER_ID);
  const teams = await repo.listIpWorkspaceTeams();
  assert.equal(teams[0].id, "team-1");
});

test("MOB-012 Creation modals: CreateTrademarkModal (multi-class + 409 duplicate confirmation), CreatePatentFamilyModal, CreatePatentApplicationModal", async () => {
  rnMockControls.reset();

  // 1. CreateTrademarkModal with multi-class add/remove, Nice picker, Matter picker, advanced toggle & 409 recovery
  const tmHarness = createIpHarness({ simulateDuplicateOnce: true });
  const createdDocketIds: string[] = [];
  const tmTree = renderTree(
    wrap(
      <CreateTrademarkModal
        visible
        repo={tmHarness.repo}
        onClose={() => {}}
        onCreated={(id) => createdDocketIds.push(id)}
      />,
    ),
  );
  await tmTree.flush(8);
  assert.match(tmTree.textContent(), /New trademark application/);

  // Open Nice class picker on row 0 and select Class 42
  await tmTree.press("ip-tm-pick-class-0");
  await tmTree.flush(6);
  await tmTree.press(tmTree.findPressableByLabel(/Class 42/i)!);
  await tmTree.flush(4);

  // Add second class row, fill specs, open matter picker, expand advanced section
  await tmTree.press("ip-tm-add-class");
  await tmTree.flush(4);
  await tmTree.changeText("ip-tm-class-num-1", "9");
  await tmTree.changeText("ip-tm-class-spec-1", "Downloadable legal software");
  await tmTree.changeText("ip-create-tm-title", "ORCHESTRUM CLOUD");
  await tmTree.changeText("ip-create-tm-mark", "ORCHESTRUM CLOUD");
  await tmTree.changeText("ip-create-tm-applicant", "Orchestrum Technologies");
  await tmTree.changeText("ip-create-tm-evidence", "Standard word mark representation");
  await tmTree.press("ip-create-tm-matter-field");
  await tmTree.flush(6);
  await tmTree.press(tmTree.findPressableByLabel(/Orchestrum IP Prosecution/i)!);
  await tmTree.flush(4);
  await tmTree.press("ip-create-tm-advanced-toggle");
  await tmTree.flush(2);

  await tmTree.press("ip-create-tm-submit");
  await tmTree.flush(8);

  // Duplicate conflict UI must appear and allow confirm_duplicate submission
  assert.ok(tmTree.queryByTestId("ip-create-tm-duplicate-card"));
  assert.ok(tmTree.queryByTestId("ip-create-tm-confirm-duplicate"));
  await tmTree.press("ip-create-tm-confirm-duplicate");
  await tmTree.flush(8);
  assert.deepEqual(createdDocketIds, [DOCKET_ID]);
  const tmPosts = tmHarness.calls.filter(
    (c) => c.method === "POST" && c.path === "/api/ip/trademark-applications/manual",
  );
  assert.equal(tmPosts.length, 2);
  assert.equal((tmPosts[1].body as Record<string, unknown>).confirm_duplicate, true);
  tmTree.unmount();

  // 2. CreatePatentFamilyModal
  const famHarness = createIpHarness();
  const createdFamilies: PatentFamilyDetail[] = [];
  const famTree = renderTree(
    wrap(
      <CreatePatentFamilyModal
        visible
        repo={famHarness.repo}
        onClose={() => {}}
        onCreated={(f) => createdFamilies.push(f)}
      />,
    ),
  );
  await famTree.flush(6);
  assert.match(famTree.textContent(), /Restricted confidentiality/i);
  await famTree.press("ip-create-pat-client-field");
  await famTree.flush(8);
  await famTree.press(
    famTree.findPressableByLabel(/Orchestrum Technologies Pvt\. Ltd\./i)!,
  );
  await famTree.flush(4);
  await famTree.changeText("ip-create-pat-title", "Deterministic Citation Graph Engine");
  await famTree.changeText("ip-create-pat-date", "2026-12-30");
  await famTree.changeText(
    "ip-create-pat-narrative",
    "Graph-based statutory and case-law verification architecture.",
  );
  await famTree.press("ip-create-pat-submit");
  await famTree.flush(8);
  assert.equal(createdFamilies.length, 1);
  assert.equal(createdFamilies[0].id, FAMILY_ID);
  famTree.unmount();

  // 3a. CreatePatentApplicationModal when family has no documents yet -> prompts Go to Documents tab
  const emptyDocHarness = createIpHarness({ familyDocsEmpty: true });
  let openedDocsTab = false;
  const appEmptyTree = renderTree(
    wrap(
      <CreatePatentApplicationModal
        visible
        repo={emptyDocHarness.repo}
        family={makeSampleFamily()}
        onClose={() => {}}
        onOpenDocuments={() => {
          openedDocsTab = true;
        }}
        onCreated={() => {}}
      />,
    ),
  );
  await appEmptyTree.flush(8);
  assert.match(appEmptyTree.textContent(), /Source document required/i);
  await appEmptyTree.press("ip-create-pat-app-open-docs");
  assert.equal(openedDocsTab, true);
  appEmptyTree.unmount();

  // 3b. CreatePatentApplicationModal when family has a verified source document
  const appHarness = createIpHarness();
  const createdApps: PatentApplicationDetail[] = [];
  const appTree = renderTree(
    wrap(
      <CreatePatentApplicationModal
        visible
        repo={appHarness.repo}
        family={makeSampleFamily()}
        onClose={() => {}}
        onCreated={(a) => createdApps.push(a)}
      />,
    ),
  );
  await appTree.flush(8);
  assert.match(appTree.textContent(), /Complete Specification Draft/);
  await appTree.press("ip-create-pat-app-submit");
  await appTree.flush(8);
  assert.equal(createdApps.length, 1);
  assert.equal(createdApps[0].id, PAT_APP_ID);
  appTree.unmount();
});

test("MOB-011 IpDocketDetailView: deep-linked live fetch + all 5 tabs (Overview, Documents, Proceedings, Hearings & Deadlines + In-App Alerts, Access & Links)", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const { repo, calls, requestBytes } = createIpHarness();

  // Stage a mock PDF file via rnMockControls.seedFile for DocumentPicker upload/replace flows
  const mockPdfUri = "file:///storage/emulated/0/Download/tma-form.pdf";
  const mockPdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
  rnMockControls.seedFile(mockPdfUri, mockPdfBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [
      {
        uri: mockPdfUri,
        name: "tma-form.pdf",
        mimeType: "application/pdf",
        size: mockPdfBytes.length,
      },
    ],
  };

  const tree = renderTree(
    wrap(
      <IpDocketDetailView
        repo={repo}
        docketId={DOCKET_ID}
        snapshot={null}
        capabilities={[...FULL_CAPABILITIES]}
        requestBytes={requestBytes}
        onBack={() => {}}
      />,
    ),
  );
  await tree.flush(10);

  // 1. Overview tab: fetched live even with snapshot=null
  const overviewText = tree.textContent();
  assert.match(overviewText, /ORCHESTRUM CLOUD/);
  assert.match(overviewText, /TM-6421998/);
  assert.match(overviewText, /Orchestrum Holdings Ltd\./);
  assert.match(overviewText, /Submit user affidavit/);
  assert.doesNotMatch(overviewText, /not returned in the current portfolio page/i);

  // Edit filing phase
  await tree.press("ip-edit-phase-btn");
  await tree.flush(4);
  await tree.press("ip-edit-phase-submit");
  await tree.flush(6);
  assert.ok(
    calls.some(
      (c) => c.method === "PATCH" && c.path === `/api/ip/applications/${APP_ID}/filing-phase`,
    ),
  );

  // Edit particulars (new version)
  await tree.press("ip-edit-particulars-btn");
  await tree.flush(4);
  await tree.changeText("ip-part-mark", "ORCHESTRUM CLOUD TM");
  await tree.press("ip-part-submit");
  await tree.flush(6);
  assert.ok(
    calls.some(
      (c) => c.method === "POST" && c.path === `/api/ip/dockets/${DOCKET_ID}/versions`,
    ),
  );

  // Add identifier
  await tree.press("ip-add-identifier-btn");
  await tree.flush(4);
  await tree.changeText("ip-id-raw-value", "REG-888123");
  await tree.press("ip-id-submit");
  await tree.flush(6);
  assert.ok(
    calls.some(
      (c) => c.method === "POST" && c.path === `/api/ip/dockets/${DOCKET_ID}/identifiers`,
    ),
  );

  // Lifecycle preview & apply
  await tree.press("ip-lifecycle-open-btn");
  await tree.flush(4);
  await tree.changeText("ip-lifecycle-reason", "Client requested closure of redundant docket");
  await tree.press("ip-lifecycle-preview-btn");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-lifecycle-preview-card"));
  await tree.press(findPressableByExact(tree, "Close")!);
  await tree.flush(4);

  // 2. Documents tab: list, download, upload + naming preview, replace, transition, retire
  await tree.press(findPressableByExact(tree, "Documents")!);
  await tree.flush(8);
  assert.match(tree.textContent(), /Complete Specification Draft/);

  // Download version via authorized requestBytes -> invokes native preview/share
  await tree.press(`ip-doc-download-${DOC_ID}`);
  await tree.flush(8);
  assert.ok(
    rnMockControls.filePreviewCalls.length > 0 || rnMockControls.shareCalls.length > 0,
    "Expected downloaded IP document to invoke native file preview or share sheet",
  );

  // Upload new document with naming preview
  await tree.press("ip-doc-upload-btn");
  await tree.flush(4);
  await tree.changeText("ip-doc-upload-title", "Signed TM-A Form");
  await tree.press("ip-doc-naming-preview-btn");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-doc-naming-preview-result"));
  await tree.press("ip-doc-upload-pick-submit");
  await tree.flush(8);
  assert.ok(calls.some((c) => c.method === "POST" && c.path === "/api/ip/documents/upload"));

  // Replace document (new-version)
  await tree.press(`ip-doc-replace-${DOC_ID}`);
  await tree.flush(8);
  assert.ok(
    calls.some((c) => c.method === "POST" && c.path === `/api/ip/documents/${DOC_ID}/new-version`),
  );

  // Transition document state
  await tree.press(`ip-doc-transition-${DOC_ID}`);
  await tree.flush(4);
  await tree.press("ip-doc-transition-submit");
  await tree.flush(6);
  assert.ok(calls.some((c) => c.method === "POST" && c.path.includes("/transition")));

  // Retire document (with blocker preview)
  await tree.press(`ip-doc-retire-${DOC_ID}`);
  await tree.flush(6);
  await tree.changeText("ip-doc-retire-reason", "Superseded by revised executed copy");
  await tree.press("ip-doc-retire-submit");
  await tree.flush(8);
  assert.ok(calls.some((c) => c.method === "POST" && c.path === `/api/ip/documents/${DOC_ID}/retire`));

  // 3. Proceedings tab: prosecution event preview -> record, create opposition, transition stage
  await tree.press(tree.findPressableByLabel(/Proceedings/i)!);
  await tree.flush(8);
  assert.match(tree.textContent(), /Opposition/i);
  assert.match(tree.textContent(), /Notice filed/i);
  await tree.press("ip-prosecution-add-btn");
  await tree.flush(4);
  await tree.changeText("ip-prosecution-reason", "Submitted reply to examination report");
  await tree.press("ip-prosecution-preview-btn");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-prosecution-preview-card"));
  await tree.press("ip-prosecution-submit");
  await tree.flush(6);
  assert.ok(
    calls.some((c) => c.method === "POST" && c.path === `/api/ip/dockets/${DOCKET_ID}/events`),
  );

  await tree.press("ip-proceeding-add-btn");
  await tree.flush(4);
  await tree.changeText("ip-proceeding-number", "OPP-2026-999");
  await tree.press("ip-proceeding-submit");
  await tree.flush(6);
  assert.ok(
    calls.some((c) => c.method === "POST" && c.path === `/api/ip/dockets/${DOCKET_ID}/proceedings`),
  );

  await tree.press(`ip-proceeding-stage-${PROCEEDING_ID}`);
  await tree.flush(4);
  await tree.changeText("ip-proceeding-to-stage", "counter_statement");
  await tree.changeText("ip-proceeding-stage-reason", "Counter-statement filed within 2 months");
  await tree.press("ip-proceeding-stage-submit");
  await tree.flush(6);
  assert.ok(
    calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === `/api/ip/dockets/${DOCKET_ID}/proceedings/${PROCEEDING_ID}/stage`,
    ),
  );

  // 4. Hearings & Deadlines tab: In-App Alerts + Hearings + Deadlines + Portfolio Dates + Renewals
  await tree.press(findPressableByExact(tree, "Hearings & Deadlines")!);
  await tree.flush(10);
  const schedText = tree.textContent();
  assert.match(schedText, /Your In-App Alerts/i);
  assert.match(schedText, /15-03-2027/);
  assert.match(schedText, /Not a verified legal deadline/i);
  assert.doesNotMatch(schedText, /\/app\/ip\?docket=/);
  assert.match(schedText, /Show cause hearing/);
  assert.match(schedText, /Reply to Examination Report/);

  // Mark read -> Dismiss -> Dismissed tab -> Restore
  await tree.press(`ip-alert-read-${NOTE_ID}`);
  await tree.flush(6);
  await tree.press(`ip-alert-toggle-${NOTE_ID}`);
  await tree.flush(6);
  await tree.press(findPressableByExact(tree, "Dismissed")!);
  await tree.flush(6);
  await tree.press(`ip-alert-toggle-${NOTE_ID}`);
  await tree.flush(6);
  assert.ok(
    calls.filter((c) => c.method === "PATCH" && c.path.startsWith("/api/in-app-notifications/"))
      .length >= 3,
  );

  // Schedule new hearing + update existing hearing
  await tree.press("ip-hearing-add-btn");
  await tree.flush(4);
  await tree.changeText("ip-hearing-date", "2027-02-15");
  await tree.press("ip-hearing-submit");
  await tree.flush(6);
  assert.ok(calls.some((c) => c.method === "POST" && c.path === "/api/ip/hearings"));

  await tree.press(`ip-hearing-edit-${HEARING_ID}`);
  await tree.flush(4);
  await tree.changeText("ip-hearing-edit-outcome", "Adjourned by examiner");
  await tree.press("ip-hearing-edit-submit");
  await tree.flush(6);
  assert.ok(calls.some((c) => c.method === "PATCH" && c.path === `/api/ip/hearings/${HEARING_ID}`));

  // Propose + confirm + complete legal deadline
  await tree.press("ip-deadline-propose-btn");
  await tree.flush(4);
  await tree.changeText("ip-deadline-propose-title", "Counter Statement Deadline");
  await tree.press("ip-deadline-propose-submit");
  await tree.flush(6);
  await tree.press(`ip-deadline-confirm-${DEADLINE_ID}`);
  await tree.flush(4);
  await tree.press("ip-deadline-confirm-submit");
  await tree.flush(6);
  assert.ok(
    calls.some((c) => c.method === "POST" && c.path === `/api/ip/deadlines/${DEADLINE_ID}/confirm`),
  );

  // Inline portfolio dates save
  await tree.changeText("ip-dates-renewal", "2036-02-01");
  await tree.changeText("ip-dates-reason", "Verified against official certificate");
  await tree.press("ip-dates-save");
  await tree.flush(6);
  assert.ok(
    calls.some(
      (c) => c.method === "PATCH" && c.path === `/api/ip/dockets/${DOCKET_ID}/portfolio-dates`,
    ),
  );

  // Record renewal instruction
  await tree.press(`ip-renewal-instruct-${TERM_ID}`);
  await tree.flush(4);
  await tree.changeText("ip-renewal-instr-authority", "General Counsel");
  await tree.changeText("ip-renewal-instr-evidence", "Email approval 30 Dec 2026");
  await tree.press("ip-renewal-instr-submit");
  await tree.flush(6);
  assert.ok(
    calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === `/api/ip/dockets/${DOCKET_ID}/renewal-terms/${TERM_ID}/instructions`,
    ),
  );

  // 5. Access & Links tab: access preview -> apply, matter link create & retire, evidence discover & review
  await tree.press(findPressableByExact(tree, "Access & Links")!);
  await tree.flush(10);
  const accessText = tree.textContent();
  assert.match(accessText, /Orchestrum IP Prosecution/);
  assert.match(accessText, /Filing receipt/i);

  await tree.press("ip-access-manage-btn");
  await tree.flush(4);
  await tree.changeText("ip-access-reason", "Restrict docket pending opposition settlement");
  await tree.press("ip-access-preview-btn");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-access-preview-card"));
  await tree.press("ip-access-apply-btn");
  await tree.flush(6);
  assert.ok(
    calls.some((c) => c.method === "POST" && c.path === `/api/ip/dockets/${DOCKET_ID}/access/apply`),
  );

  await tree.press("ip-matter-link-add-btn");
  await tree.flush(4);
  await tree.press("ip-link-matter-field");
  await tree.flush(6);
  await tree.press(tree.findPressableByLabel(/Orchestrum IP Prosecution/i)!);
  await tree.flush(4);
  await tree.changeText("ip-link-matter-reason", "Linked for opposition enforcement");
  await tree.press("ip-link-matter-submit");
  await tree.flush(6);
  assert.ok(
    calls.some((c) => c.method === "POST" && c.path === `/api/ip/dockets/${DOCKET_ID}/matter-links`),
  );

  await tree.press("ip-evidence-discover-btn");
  await tree.flush(6);
  assert.ok(
    calls.some(
      (c) => c.method === "POST" && c.path === `/api/ip/dockets/${DOCKET_ID}/evidence/discover`,
    ),
  );
  await tree.press(`ip-evidence-accept-${CAND_ID}`);
  await tree.flush(6);
  assert.ok(
    calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === `/api/ip/dockets/${DOCKET_ID}/evidence/${CAND_ID}/review`,
    ),
  );

  tree.unmount();
});

test("MOB-011 PatentDetailView & PatentApplicationDetailView: disclosure edit, applications, priorities, prosecution preview/ack, proceedings, parties, and nested backHandler", async () => {
  rnMockControls.reset();
  const { repo, calls, requestBytes } = createIpHarness();
  const backHandler = { current: null as (() => boolean) | null };
  let backedOutOfFamily = false;
  const linkedDocketClicks: string[] = [];

  const tree = renderTree(
    wrap(
      <PatentDetailView
        repo={repo}
        familyId={FAMILY_ID}
        capabilities={[...FULL_CAPABILITIES]}
        requestBytes={requestBytes}
        backHandler={backHandler}
        onBack={() => {
          backedOutOfFamily = true;
        }}
        onOpenLinkedDocket={(id) => linkedDocketClicks.push(id)}
      />,
    ),
  );
  await tree.flush(10);

  // 1. Disclosure tab: live family details + edit disclosure + Open linked IP docket
  assert.match(tree.textContent(), /Deterministic Citation Graph Engine/);
  assert.match(tree.textContent(), /Restricted/);

  await tree.press("patent-edit-disclosure-btn");
  await tree.flush(4);
  await tree.changeText("patent-edit-title", "Deterministic Citation Graph Engine v2");
  await tree.changeText("patent-edit-reason", "Clarified claims summary after inventor sign-off");
  await tree.press("patent-edit-submit");
  await tree.flush(8);
  assert.ok(
    calls.some(
      (c) => c.method === "POST" && c.path === `/api/ip/patents/families/${FAMILY_ID}/corrections`,
    ),
  );
  assert.match(tree.textContent(), /Deterministic Citation Graph Engine v2/);

  await tree.press("patent-open-linked-docket-btn");
  assert.deepEqual(linkedDocketClicks, [PAT_FAMILY_DOCKET_ID]);

  // 2. Parties tab: list existing inventor + add new party with source document pin
  await tree.press(findPressableByExact(tree, "Parties")!);
  await tree.flush(8);
  assert.match(tree.textContent(), /Dr\. Meera Iyer/);
  await tree.press("patent-add-party-btn");
  await tree.flush(8);
  await tree.changeText("patent-party-name", "Dr. Vikram Deshmukh");
  await tree.changeText("patent-party-address", "15 Science Road");
  await tree.changeText("patent-party-city", "Mumbai");
  await tree.changeText("patent-party-reason", "Co-inventor added per signed Form 1");
  await tree.press("patent-party-submit");
  await tree.flush(8);
  assert.ok(
    calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === `/api/ip/patents/dockets/${PAT_FAMILY_DOCKET_ID}/parties`,
    ),
  );

  // 3. Documents, Schedule, Access & Lifecycle tabs on family
  await tree.press(findPressableByExact(tree, "Documents")!);
  await tree.flush(6);
  assert.match(tree.textContent(), /Complete Specification Draft/);

  await tree.press(findPressableByExact(tree, "Hearings & Deadlines")!);
  await tree.flush(6);
  assert.match(tree.textContent(), /Your In-App Alerts/i);

  await tree.press(findPressableByExact(tree, "Access & Lifecycle")!);
  await tree.flush(6);
  assert.match(tree.textContent(), /Access/i);

  // 4. Applications tab -> open PatentApplicationDetailView
  await tree.press(findPressableByExact(tree, "Applications")!);
  await tree.flush(8);
  assert.ok(tree.queryByTestId(`patent-app-row-${PAT_APP_ID}`));
  await tree.press(`patent-app-row-${PAT_APP_ID}`);
  await tree.flush(8);
  assert.ok(tree.queryByTestId("patent-app-detail"));
  assert.match(tree.textContent(), /202641099881/);

  // Edit application
  await tree.press("patent-edit-app-btn");
  await tree.flush(6);
  await tree.changeText("patent-edit-app-title", "Citation Graph Engine — Complete IN (Amended)");
  await tree.changeText("patent-edit-app-reason", "Updated title to match Form 2 specification");
  await tree.press("patent-edit-app-submit");
  await tree.flush(8);
  assert.ok(
    calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === `/api/ip/patents/applications/${PAT_APP_ID}/corrections`,
    ),
  );

  // Priorities & Parties tab on application -> add priority claim
  await tree.press(findPressableByExact(tree, "Priorities & Parties")!);
  await tree.flush(8);
  await tree.press("patent-add-priority-btn");
  await tree.flush(8);
  await tree.changeText("patent-prio-date", "2025-12-01");
  await tree.changeText(
    "patent-prio-reason",
    "Claiming priority from Indian provisional application",
  );
  await tree.press("patent-prio-submit");
  await tree.flush(8);
  assert.ok(
    calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === `/api/ip/patents/applications/${PAT_APP_ID}/priorities`,
    ),
  );

  // Prosecution & Proceedings tab -> two-step preview + ack + record, plus pre-grant opposition
  await tree.press(findPressableByExact(tree, "Prosecution & Proceedings")!);
  await tree.flush(8);
  await tree.press("patent-add-prosecution-btn");
  await tree.flush(8);
  await tree.changeText("patent-pros-reason", "Complete filing receipt issued by IP India");
  await tree.press("patent-pros-preview-btn");
  await tree.flush(6);
  assert.match(tree.textContent(), /Late filing acknowledgement/i);
  await tree.press(tree.findPressableByLabel(/Late filing acknowledgement/i)!);
  await tree.flush(2);
  await tree.press("patent-pros-commit-btn");
  await tree.flush(8);
  assert.ok(
    calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === `/api/ip/patents/applications/${PAT_APP_ID}/prosecution`,
    ),
  );

  await tree.press("patent-add-proceeding-btn");
  await tree.flush(8);
  await tree.changeText("patent-proc-title", "Pre-grant Representation u/s 25(1)");
  await tree.changeText("patent-proc-counterparty", "Rival Systems Pvt. Ltd.");
  await tree.changeText("patent-proc-reason", "Opposition notice served via IP India portal");
  await tree.press("patent-proc-submit");
  await tree.flush(8);
  assert.ok(
    calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === `/api/ip/patents/applications/${PAT_APP_ID}/proceedings`,
    ),
  );

  // Application Documents & Lifecycle tabs
  await tree.press(findPressableByExact(tree, "Documents")!);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-documents-section"));
  await tree.press(findPressableByExact(tree, "Lifecycle")!);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-lifecycle-open-btn"));

  // Nested backHandler: first back exits app detail back to family; second back calls onBack
  assert.equal(backHandler.current?.(), true);
  await tree.flush(6);
  assert.equal(tree.queryByTestId("patent-app-detail"), null);
  assert.ok(tree.queryByTestId("patent-family-detail"));
  assert.equal(backedOutOfFamily, false);

  assert.equal(backHandler.current?.(), true);
  assert.equal(backedOutOfFamily, true);
  tree.unmount();
});

test("MOB-011/012 IpSuiteScreen wiring: + New trademark / + New patent buttons, capability gating, and full PatentDetailView navigation", async () => {
  rnMockControls.reset();
  const { repo, requestBytes } = createIpHarness();
  const backHandler = { current: null as (() => boolean) | null };

  // 1. With write capability: creation buttons visible on Portfolio & Patents tabs
  const tree = renderTree(
    wrap(
      <IpSuiteScreen
        repo={repo}
        capabilities={[...FULL_CAPABILITIES]}
        requestBytes={requestBytes}
        backHandler={backHandler}
      />,
    ),
  );
  await tree.flush(8);
  assert.ok(tree.queryByTestId("ip-new-trademark-btn"));
  assert.ok(tree.queryByTestId("ip-new-patent-btn"));

  // Tapping + New trademark opens CreateTrademarkModal
  await tree.press("ip-new-trademark-btn");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-create-trademark-modal"));
  await tree.press(findPressableByExact(tree, "Close")!);
  await tree.flush(4);

  // Switch to Patents tab -> + New patent visible -> tap family -> opens full PatentDetailView
  await tree.press(findPressableByExact(tree, "Patents")!);
  await tree.flush(8);
  assert.ok(tree.queryByTestId("ip-patents-new-patent-btn"));
  await tree.press(tree.findPressableByLabel(/Deterministic Citation Graph Engine/i)!);
  await tree.flush(8);
  assert.ok(tree.queryByTestId("patent-family-detail"));

  // Hardware back returns from PatentDetailView to Patents list
  assert.equal(backHandler.current?.(), true);
  await tree.flush(4);
  assert.equal(tree.queryByTestId("patent-family-detail"), null);
  tree.unmount();

  // 2. Without write capability: creation buttons hidden
  const roTree = renderTree(
    wrap(<IpSuiteScreen repo={repo} capabilities={["ip:read"]} />),
  );
  await roTree.flush(8);
  assert.equal(roTree.queryByTestId("ip-new-trademark-btn"), null);
  assert.equal(roTree.queryByTestId("ip-new-patent-btn"), null);
  roTree.unmount();
});

test("MOB-011/012 Validation guards, deadline completion, lifecycle apply, matter link retire, evidence reject, and read-only enforcement", async () => {
  rnMockControls.reset();

  // 1. Creation modal validation guards
  const valHarness = createIpHarness();
  const tmVal = renderTree(
    wrap(
      <CreateTrademarkModal
        visible
        repo={valHarness.repo}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    ),
  );
  await tmVal.flush(6);
  // Submitting empty form triggers validation error (never calls API)
  await tmVal.press("ip-create-tm-submit");
  await tmVal.flush(2);
  assert.match(tmVal.textContent(), /title/i);
  await tmVal.press("ip-tm-add-class");
  await tmVal.flush(2);
  await tmVal.press("ip-tm-remove-class-1");
  await tmVal.flush(2);
  tmVal.unmount();

  const patVal = renderTree(
    wrap(
      <CreatePatentFamilyModal
        visible
        repo={valHarness.repo}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    ),
  );
  await patVal.flush(4);
  await patVal.press("ip-create-pat-submit");
  await patVal.flush(2);
  assert.match(patVal.textContent(), /client/i);
  patVal.unmount();

  // 2. IpDocketDetailView: complete confirmed deadline, retire matter link, reject evidence, apply lifecycle close
  const { repo, calls, requestBytes } = createIpHarness();
  const dkTree = renderTree(
    wrap(
      <IpDocketDetailView
        repo={repo}
        docketId={DOCKET_ID}
        snapshot={null}
        capabilities={[...FULL_CAPABILITIES]}
        requestBytes={requestBytes}
        onBack={() => {}}
      />,
    ),
  );
  await dkTree.flush(8);

  // Confirm then complete deadline
  await dkTree.press(findPressableByExact(dkTree, "Hearings & Deadlines")!);
  await dkTree.flush(8);
  await dkTree.press(`ip-deadline-confirm-${DEADLINE_ID}`);
  await dkTree.flush(4);
  await dkTree.press("ip-deadline-confirm-submit");
  await dkTree.flush(6);
  await dkTree.press(`ip-deadline-complete-${DEADLINE_ID}`);
  await dkTree.flush(4);
  await dkTree.changeText("ip-deadline-complete-evidence", "CBR-2026-88101");
  await dkTree.changeText("ip-deadline-complete-attestation", "Filed online via IP India portal");
  await dkTree.press("ip-deadline-complete-submit");
  await dkTree.flush(6);
  assert.ok(
    calls.some((c) => c.method === "POST" && c.path === `/api/ip/deadlines/${DEADLINE_ID}/complete`),
  );

  // Retire matter link & reject evidence candidate
  await dkTree.press(findPressableByExact(dkTree, "Access & Links")!);
  await dkTree.flush(8);
  await dkTree.press(`ip-matter-link-retire-${LINK_ID}`);
  await dkTree.flush(4);
  await dkTree.press(dkTree.findPressableByLabel(/Retire link/i)!);
  await dkTree.flush(6);
  await dkTree.press(`ip-evidence-reject-${CAND_ID}`);
  await dkTree.flush(6);
  assert.ok(
    calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === `/api/ip/dockets/${DOCKET_ID}/evidence/${CAND_ID}/review`,
    ),
  );

  // Apply lifecycle transition (Overview tab)
  await dkTree.press(findPressableByExact(dkTree, "Overview")!);
  await dkTree.flush(6);
  await dkTree.press("ip-lifecycle-open-btn");
  await dkTree.flush(4);
  await dkTree.changeText("ip-lifecycle-reason", "Duplicate filing retired after client signoff");
  await dkTree.press("ip-lifecycle-preview-btn");
  await dkTree.flush(6);
  await dkTree.press("ip-lifecycle-apply-btn");
  await dkTree.flush(6);
  assert.ok(calls.some((c) => c.method === "POST" && c.path === `/api/ip/dockets/${DOCKET_ID}/lifecycle`));
  dkTree.unmount();

  // 3. Read-only mode hides write buttons on both IpDocketDetailView and PatentDetailView
  const roDk = renderTree(
    wrap(
      <IpDocketDetailView
        repo={repo}
        docketId={DOCKET_ID}
        snapshot={null}
        capabilities={["ip:read"]}
        onBack={() => {}}
      />,
    ),
  );
  await roDk.flush(8);
  assert.equal(roDk.queryByTestId("ip-edit-phase-btn"), null);
  assert.equal(roDk.queryByTestId("ip-lifecycle-open-btn"), null);
  roDk.unmount();

  const patHarness = createIpHarness();
  const patTree = renderTree(
    wrap(
      <PatentDetailView
        repo={patHarness.repo}
        familyId={FAMILY_ID}
        capabilities={[...FULL_CAPABILITIES]}
        onBack={() => {}}
      />,
    ),
  );
  await patTree.flush(8);
  // Short reason (< 8 chars) blocked on edit disclosure
  await patTree.press("patent-edit-disclosure-btn");
  await patTree.flush(4);
  await patTree.changeText("patent-edit-reason", "short");
  await patTree.press("patent-edit-submit");
  await patTree.flush(2);
  assert.match(patTree.textContent(), /at least 8 characters/i);
  await patTree.press(findPressableByExact(patTree, "Close")!);
  await patTree.flush(2);

  // Replace existing party flow
  await patTree.press(findPressableByExact(patTree, "Parties")!);
  await patTree.flush(6);
  await patTree.press(patTree.findPressableByLabel(/Replace party record/i)!);
  await patTree.flush(6);
  await patTree.changeText("patent-party-reason", "Updated inventor residential address");
  await patTree.press("patent-party-submit");
  await patTree.flush(6);
  assert.ok(
    patHarness.calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === `/api/ip/patents/dockets/${PAT_FAMILY_DOCKET_ID}/parties` &&
        (c.body as Record<string, unknown>).supersedes_party_id === "party-1",
    ),
  );
  patTree.unmount();
});

