import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../../test-support/react-tree-renderer.mjs";
import { FULL_CAPABILITIES } from "../../../test-support/mock-api.ts";
import { SearchBar, ToastProvider } from "../../components/BoundRegister.tsx";
import { target } from "../../components/theme.ts";
import { parseFlexibleDateInput } from "../../domain/contracts.ts";
import { createContractsIpOpsRepository } from "../../domain/contracts-ip-ops.ts";
import { createDec22ParityRepository } from "../../domain/dec22-parity.ts";
import { parseAppActionPath } from "../../domain/record-links.ts";
import { createWorkspaceParityRepository } from "../../domain/workspace-parity.ts";
import type { RequestBytes } from "../../viewer/contracts.ts";
import { IpSuiteScreen, OutsideCounselHubScreen } from "./ContractsIpScreen.tsx";
import { CauseListScreen } from "./CourtOpsScreen.tsx";
import { GlobalSearchScreen, type GlobalSearchAction } from "./GlobalSearchScreen.tsx";
import {
  IpClientPortalPanel,
  IpForeignAssociatesPanel,
  IpMadridMergedPanel,
  IpPostRegistrationPanel,
  IpRegistryReconciliationPanel,
} from "./ip/IpExtendedModules.tsx";
import { CreateMatterModal } from "./MatterExtendedTabs.tsx";

type Req = Parameters<typeof createContractsIpOpsRepository>[0];

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

const DOCKET_UUID = "11111111-1111-4111-8111-111111111111";

test("MOB-022: SearchBar reserves clean vertical inset around Search and Clear buttons without shrinking", () => {
  const tree = renderTree(
    wrap(
      <SearchBar
        testID="mob022-search"
        submitTestID="mob022-submit"
        clearTestID="mob022-clear"
        value="contract"
        onChangeText={() => {}}
        onSubmit={() => {}}
        onClear={() => {}}
        placeholder="Search..."
      />,
    ),
  );
  const container = tree.findByTestId("mob022-search-container");
  assert.ok(container.props.style.minHeight >= target + 10);
  assert.equal(container.props.style.paddingVertical, 4);
  const submitStyle = tree.findByTestId("mob022-submit").props.style({ pressed: false });
  assert.ok(submitStyle.minHeight >= target && submitStyle.minWidth >= target);
  assert.equal(submitStyle.flexShrink, 0);
  const clearStyle = tree.findByTestId("mob022-clear").props.style;
  assert.ok(clearStyle.minHeight >= target && clearStyle.minWidth >= target);
  assert.equal(clearStyle.flexShrink, 0);
  tree.unmount();
});

test("MOB-018: OutsideCounselHubScreen defaults to Active panel, hides deactivated profiles from Active, and shows them under Archived", async () => {
  const req: Req = async <T,>(path: string, init?: RequestInit) => {
    if (path === "/api/outside-counsel/workspace") {
      return {
        profiles: [
          {
            id: "oc-active",
            name: "Active Senior Counsel",
            primary_contact_name: "A. Mehta",
            primary_contact_email: "mehta@chambers.in",
            firm_city: "New Delhi",
            panel_status: "active",
            practice_areas: ["Litigation"],
            jurisdictions: ["Delhi High Court"],
          },
          {
            id: "oc-archived",
            name: "Deactivated Counsel LLP",
            primary_contact_name: "R. Rao",
            primary_contact_email: "rao@chambers.in",
            firm_city: "Mumbai",
            panel_status: "inactive",
            practice_areas: ["Corporate"],
            jurisdictions: ["Bombay High Court"],
          },
        ],
        assignments: [],
        spend_records: [],
      } as T;
    }
    if (path.startsWith("/api/outside-counsel/profiles/") && init?.method === "PATCH") {
      return { id: "oc-archived", name: "Deactivated Counsel LLP", panel_status: "active", practice_areas: [], jurisdictions: [] } as T;
    }
    return {} as T;
  };
  const tree = renderTree(
    wrap(
      <OutsideCounselHubScreen
        repo={createContractsIpOpsRepository(req)}
        capabilities={["outside_counsel:manage", "outside_counsel:view"]}
      />,
    ),
  );
  await tree.flush(6);
  // Active tab is default: active profile visible, inactive profile hidden
  assert.ok(tree.queryByTestId("outside-counsel-profile-oc-active"));
  assert.equal(tree.queryByTestId("outside-counsel-profile-oc-archived"), null);
  assert.match(tree.textContent(), /Active \(1\)/);
  assert.match(tree.textContent(), /Archived \(1\)/);

  // Switch to Archived tab: inactive profile visible with Archived badge, active hidden
  await tree.press(tree.findByTestId("outside-counsel-panel-filter-archived"));
  await tree.flush(4);
  assert.equal(tree.queryByTestId("outside-counsel-profile-oc-active"), null);
  assert.ok(tree.queryByTestId("outside-counsel-profile-oc-archived"));
  assert.match(tree.textContent(), /Deactivated Counsel LLP/);
  tree.unmount();
});

test("MOB-019: IpSuiteScreen exposes all 5 missing Web IP sub-modules and maps /app/ip/* deep links", async () => {
  // Deep-link parity check
  assert.deepEqual(parseAppActionPath("/app/ip/foreign-associates"), {
    type: "ip-hub",
    initialTab: "foreign_associates",
  });
  assert.deepEqual(parseAppActionPath("/app/ip/international"), {
    type: "ip-hub",
    initialTab: "madrid",
  });
  assert.deepEqual(parseAppActionPath("/app/ip/post-registration"), {
    type: "ip-hub",
    initialTab: "post_registration",
  });
  assert.deepEqual(parseAppActionPath("/app/ip/registry"), {
    type: "ip-hub",
    initialTab: "registry",
  });
  assert.deepEqual(parseAppActionPath("/app/ip/portal"), {
    type: "ip-hub",
    initialTab: "client_portal",
  });

  const calls: string[] = [];
  const req: Req = async <T,>(path: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (path.startsWith("/api/ip/portfolio/families")) {
      return {
        grouping: "mark",
        families: [
          {
            grouping: "mark",
            family_key: "caseops",
            label: "CASEOPS Global Family",
            member_count: 2,
            distinct_jurisdictions: ["IN", "US"],
            distinct_filing_phases: ["registered"],
            members: [
              {
                application_id: "app-1",
                docket_id: DOCKET_UUID,
                asset_id: null,
                office: "IP India",
                jurisdiction: "IN",
                filing_phase: "registered",
                lifecycle_version: 2,
                primary_identifier: "TM-555111",
                open_deadline_count: 1,
                overdue_deadline_count: 0,
              },
            ],
          },
        ],
        ungrouped_member_count: 0,
        limit: 25,
        next_cursor: null,
      } as T;
    }
    if (path.startsWith("/api/ip/portfolio")) {
      return { rows: [], next_cursor: null, total: 0, counts: { total: 0, overdue_records: 0, unconfirmed_deadline_records: 0, incomplete_records: 0 } } as T;
    }
    if (path.startsWith("/api/ip/foreign-associate-instructions")) {
      return {
        items: [
          {
            id: "fa-1",
            docket_id: DOCKET_UUID,
            instruction_thread_key: "US-FILING-01",
            instruction_version: 1,
            row_version: 1,
            target_jurisdiction: "US",
            outside_counsel_id: "oc-1",
            assignment_id: null,
            responsible_membership_id: "m-1",
            budget_policy_reference: "POL-1",
            status: "dispatched",
            response_due_at: "2027-01-20T00:00:00Z",
            dispatched_at: "2026-12-30T00:00:00Z",
            acknowledged_at: null,
            acknowledgement_reference: null,
            filing_identifier: "USPTO-9911",
            filing_reported_at: null,
            filing_verified_at: null,
            scope_json: { filing_kind: "national_filing", source_reference: "REF-1" },
            updated_at: "2026-12-31T00:00:00Z",
          },
        ],
        total: 1,
        offset: 0,
      } as T;
    }
    if (path.startsWith("/api/ip/international-registrations")) {
      return {
        items: [
          {
            id: "mad-1",
            docket_id: DOCKET_UUID,
            record_kind: "international_registration",
            direction: "inbound",
            parent_registration_id: null,
            international_application_number: null,
            ir_number: "1799001",
            wipo_reference: "WIPO-2026-99",
            holder_name: "Acme Holdings Ltd.",
            mark_name: "CASEOPS MADRID",
            office_of_origin: "WIPO",
            designated_member_code: null,
            designated_office: null,
            jurisdiction: null,
            classes_json: [9, 42],
            wipo_status: "registered",
            national_status: null,
            local_agent_name: null,
            source_url: "https://www3.wipo.int/madrid/monitor/en/",
            source_reference: "WIPO Gazette",
            application_date: "2026-01-01",
            international_registration_date: "2026-03-01",
            renewal_due_date: "2036-03-01",
            dependency_end_date: null,
            version: 1,
            updated_at: "2026-12-31T00:00:00Z",
          },
        ],
        total: 1,
        offset: 0,
      } as T;
    }
    if (path.startsWith("/api/ip/recordals")) {
      return {
        items: [
          {
            id: "rec-1",
            docket_id: DOCKET_UUID,
            docket_title: "CASEOPS Mark Docket",
            recordal_type: "assignment",
            legal_basis: "Section 45 Trade Marks Act",
            form_code: "TM-P",
            parties_json: [{ role: "assignor", name: "Old Co", evidence_reference: "doc-1" }],
            executed_on: "2026-11-01",
            effective_on: "2026-12-01",
            affected_registration_refs_json: ["REG-1"],
            affected_classes_json: [9],
            status: "filed",
            version: 1,
            updated_at: "2026-12-31T00:00:00Z",
          },
        ],
        total: 1,
        offset: 0,
      } as T;
    }
    if (path.startsWith("/api/ip/registry-links")) {
      return {
        items: [
          {
            link: {
              id: "rl-1",
              docket_id: DOCKET_UUID,
              application_id: "app-1",
              proceeding_id: null,
              provider_key: "ipindia-registry",
              office: "IP India",
              jurisdiction: "IN",
              identifier_kind: "application",
              raw_identifier: "5432100",
              normalized_identifier: "5432100",
              source_url: "https://ipindiaonline.gov.in/",
              match_status: "confirmed",
              match_confidence: 1,
              freshness_status: "current",
              last_successful_at: "2026-12-31T00:00:00Z",
              last_error_redacted: null,
              version: 1,
              updated_at: "2026-12-31T00:00:00Z",
            },
            attempts: [],
            snapshots: [{ source_retrieved_at: "2026-12-31T00:00:00Z" }],
          },
        ],
        total: 1,
        offset: 0,
      } as T;
    }
    if (path === "/api/ip/registry/providers") {
      return {
        journal_watch_schedule_ist: "Weekly",
        tm_journal_documents: 4,
        tm_journal_entries: 120,
        patent_design_journal_documents: 2,
        patent_design_journal_notices: 30,
        well_known_tm_count: 90,
        registered_gi_count: 45,
        gi_journal_documents: 1,
        gi_journal_notices: 10,
        providers: [],
      } as T;
    }
    if (path === "/api/ip/registry/live-search") {
      return {
        asset_type: "trademark",
        routing_mode: "direct_first",
        vendor_fallback_used: false,
        sources_consulted: ["ipindia_well_known_tm"],
        sources_skipped: {},
        total_results: 1,
        results: [
          {
            source_kind: "official_register",
            source_label: "Well-Known Trade Marks",
            asset_type: "trademark",
            application_number: "5432100",
            title: "CASEOPS WELL KNOWN",
            applicant_or_proprietor: "CaseOps Labs",
            status: "Well-Known",
            classes_or_ipc: ["9"],
            from_cache: true,
          },
        ],
        checked_at: "2026-12-31T00:00:00Z",
      } as T;
    }
    if (path === "/api/admin/portal/ip-grants") {
      return {
        grants: [
          {
            id: "grant-1",
            portal_user_id: "pu-1",
            portal_user_email: "client@acme.in",
            portal_user_name: "Acme IP Counsel",
            client_id: "cl-1",
            client_name: "Acme Corp",
            ip_docket_record_id: DOCKET_UUID,
            docket_title: "CASEOPS Mark Docket",
            status: "active",
            document_categories: ["filing_receipt"],
            expires_at: "2027-06-30T00:00:00Z",
            revoked_at: null,
            row_version: 1,
            publishable: true,
            publication_blocked_reason: null,
          },
        ],
      } as T;
    }
    if (path === "/api/ip/portal/client-instructions") {
      return { instructions: [], total: 0 } as T;
    }
    return {} as T;
  };

  const repo = createContractsIpOpsRepository(req);

  // 1. Foreign Associates
  const faTree = renderTree(
    wrap(
      <IpSuiteScreen
        repo={repo}
        capabilities={[...FULL_CAPABILITIES, "portal:manage_grants"]}
        initialTab="foreign_associates"
      />,
    ),
  );
  await faTree.flush(6);
  assert.ok(faTree.queryByTestId("ip-module-foreign-associates"));
  assert.match(faTree.textContent(), /US-FILING-01/);
  faTree.unmount();

  // 2. Madrid & Merged Families
  const madTree = renderTree(
    wrap(
      <IpSuiteScreen
        repo={repo}
        capabilities={[...FULL_CAPABILITIES, "portal:manage_grants"]}
        initialTab="madrid"
      />,
    ),
  );
  await madTree.flush(6);
  assert.ok(madTree.queryByTestId("ip-module-madrid"));
  assert.match(madTree.textContent(), /CASEOPS MADRID/);
  await madTree.press(madTree.findByTestId("ip-madrid-mode-families"));
  await madTree.flush(6);
  assert.match(madTree.textContent(), /CASEOPS Global Family/);
  madTree.unmount();

  // 3. Post-Registration Recordals
  const recTree = renderTree(
    wrap(
      <IpSuiteScreen
        repo={repo}
        capabilities={[...FULL_CAPABILITIES, "portal:manage_grants"]}
        initialTab="post_registration"
      />,
    ),
  );
  await recTree.flush(6);
  assert.ok(recTree.queryByTestId("ip-module-post-registration"));
  assert.match(recTree.textContent(), /Form TM-P/);
  recTree.unmount();

  // 4. Registry Reconciliation & Live Search
  const regTree = renderTree(
    wrap(
      <IpSuiteScreen
        repo={repo}
        capabilities={[...FULL_CAPABILITIES, "portal:manage_grants", "ip:registry_sync"]}
        initialTab="registry"
      />,
    ),
  );
  await regTree.flush(6);
  assert.ok(regTree.queryByTestId("ip-module-registry"));
  assert.match(regTree.textContent(), /5432100/);
  await regTree.press(regTree.findByTestId("ip-registry-mode-search"));
  await regTree.flush(6);
  await regTree.changeText(regTree.findByTestId("ip-live-registry-query"), "CASEOPS");
  await regTree.press(regTree.findByTestId("ip-live-registry-search-btn"));
  await regTree.flush(6);
  assert.match(regTree.textContent(), /CASEOPS WELL KNOWN/);
  regTree.unmount();

  // 5. Client Portal (visible with portal:manage_grants, hidden without it)
  const portalTree = renderTree(
    wrap(
      <IpSuiteScreen
        repo={repo}
        capabilities={[...FULL_CAPABILITIES, "portal:manage_grants"]}
        initialTab="client_portal"
      />,
    ),
  );
  await portalTree.flush(6);
  assert.ok(portalTree.queryByTestId("ip-module-client-portal"));
  assert.match(portalTree.textContent(), /Acme IP Counsel/);
  portalTree.unmount();

  const noPortalTree = renderTree(
    wrap(
      <IpSuiteScreen
        repo={repo}
        capabilities={["ip:read"]}
        initialTab="client_portal"
      />,
    ),
  );
  await noPortalTree.flush(6);
  assert.equal(noPortalTree.queryByTestId("ip-module-client-portal"), null);
  assert.doesNotMatch(noPortalTree.textContent(), /Client Portal/);
  noPortalTree.unmount();
  assert.ok(calls.some((c) => c.includes("/api/ip/registry/live-search")));
});

test("MOB-020: GlobalSearchScreen surfaces matching Modules & Pages (including IP sub-modules & Litigant Lookup) with capability gating", async () => {
  const actions: GlobalSearchAction[] = [];
  const req: Req = async <T,>(path: string) => {
    if (path.startsWith("/api/search")) {
      return {
        matters: [{ id: "m-1", matter_code: "LIT-1", title: "Madrid Arbitration", status: "active" }],
        clients: [],
        contracts: [],
        notices: [],
        authorities: [],
      } as T;
    }
    return {} as T;
  };
  const parity = createWorkspaceParityRepository(req, [...FULL_CAPABILITIES]);
  const tree = renderTree(
    wrap(
      <GlobalSearchScreen
        parity={parity}
        capabilities={["ip:read", "matters:read"]}
        onOpenMatter={() => {}}
        onOpenClient={() => {}}
        onOpenContract={() => {}}
        onOpenNotice={() => {}}
        onOpenAuthority={() => {}}
        onQuickAction={(a) => actions.push(a)}
      />,
    ),
  );

  // Typing "madrid" immediately shows IP Madrid & Merged Families module even before/alongside entity results
  await tree.changeText(tree.findByTestId("global-search-input"), "madrid");
  await tree.flush(4);
  assert.ok(tree.queryByTestId("global-search-modules-section"));
  assert.ok(tree.queryByTestId("global-search-module-ip-madrid"));
  await tree.press(tree.findByTestId("global-search-module-ip-madrid"));
  assert.deepEqual(actions[0], { type: "ip-hub", initialTab: "madrid" });

  // Without portal:manage_grants, searching "portal" must NOT expose IP Client Portal
  await tree.changeText(tree.findByTestId("global-search-input"), "portal");
  await tree.flush(4);
  assert.equal(tree.queryByTestId("global-search-module-ip-client-portal"), null);

  // Searching "litigant" exposes Litigant & Company Search
  await tree.changeText(tree.findByTestId("global-search-input"), "litigant");
  await tree.flush(4);
  assert.ok(tree.queryByTestId("global-search-module-litigant-lookup"));
  await tree.press(tree.findByTestId("global-search-module-litigant-lookup"));
  assert.deepEqual(actions[1], { type: "litigant-lookup" });
  tree.unmount();
});

test("MOB-021: CauseListScreen invokes bounded POST /api/cause-lists/download and zeros PDF bytes on completion", async () => {
  const byteCalls: Array<{ path: string; method?: string; body?: Record<string, unknown> }> = [];
  const backing = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
  const requestBytes: RequestBytes = async (path, options) => {
    byteCalls.push({ path, method: options.method, body: options.body });
    return {
      bytes: backing,
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "no-store",
    };
  };
  const req: Req = async <T,>(path: string) => {
    if (path === "/api/cause-lists/preview") {
      return { rows: [] } as T;
    }
    return {} as T;
  };
  const tree = renderTree(
    wrap(
      <CauseListScreen
        parity={createWorkspaceParityRepository(req, [...FULL_CAPABILITIES])}
        requestBytes={requestBytes}
        initialDate="2026-12-31"
      />,
    ),
  );
  await tree.flush(6);
  const btn = tree.findByTestId("cause-list-download-pdf-btn");
  await tree.press(btn);
  await tree.flush(6);
  assert.equal(byteCalls.length, 1);
  assert.equal(byteCalls[0].path, "/api/cause-lists/download");
  assert.equal(byteCalls[0].method, "POST");
  assert.equal(byteCalls[0].body?.date, "2026-12-31");
  // Returned PDF bytes must be zeroed in finally regardless of native share mock outcome
  assert.deepEqual(Array.from(backing), [0, 0, 0, 0, 0, 0, 0, 0]);
  tree.unmount();
});

test("Mobile BUG-002 & BUG-004 parity: flexible DD-MM-YYYY date parsing and CreateMatterModal eCourts lookup + filing_number", async () => {
  assert.equal(parseFlexibleDateInput("31-12-2026"), "2026-12-31");
  assert.equal(parseFlexibleDateInput("31122026"), "2026-12-31");
  assert.equal(parseFlexibleDateInput("2026-12-31"), "2026-12-31");
  assert.equal(parseFlexibleDateInput("31/12/2026"), "2026-12-31");
  assert.equal(parseFlexibleDateInput("31-02-2026"), null);

  let createdPayload: Record<string, unknown> | null = null;
  const req: Req = async <T,>(path: string, init?: RequestInit) => {
    if (path === "/api/case-tracking/lookup-matter-details") {
      return {
        found: true,
        source: "ecourts",
        provider_status: "configured",
        title: "Fetched eCourts Title",
        court_name: "High Court of Delhi",
        case_number: "CS(COMM) 901/2026",
        cnr_number: "DLHC010123452026",
        filing_number: "FIL-2026-445",
        filing_date: "2026-12-31",
        judge_name: "Justice Verma",
      } as T;
    }
    if (path === "/api/matters/" && init?.method === "POST") {
      createdPayload = JSON.parse(String(init.body));
      return { id: "m-new", matter_code: "LIT-31", title: "My Manual Title" } as T;
    }
    if (path.startsWith("/api/matters/check-code")) {
      return { available: true, reason: null, suggestion: null } as T;
    }
    return {} as T;
  };

  const tree = renderTree(
    wrap(
      <CreateMatterModal
        visible
        parity={createWorkspaceParityRepository(req, [...FULL_CAPABILITIES])}
        dec22={createDec22ParityRepository(req)}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    ),
  );
  await tree.flush(4);
  // Pre-fill title & code manually — eCourts lookup must NOT clobber manual title
  const inputs = tree.findAllByType("TextInput");
  await tree.changeText(tree.findByTestId("create-matter-ecourts-input"), "DLHC010123452026");
  await tree.changeText(inputs[1], "My Manual Title");
  await tree.changeText(inputs[2], "LIT-31");
  await tree.press(tree.findByTestId("create-matter-ecourts-fetch"));
  await tree.flush(6);
  // Filing date accepts DD-MM-YYYY manual typing
  await tree.changeText(tree.findByTestId("create-matter-filing-date"), "31-12-2026");
  const createBtn = tree.findPressableByLabel(/Create matter/i);
  assert.ok(createBtn);
  await tree.press(createBtn);
  await tree.flush(6);
  assert.ok(createdPayload);
  assert.equal(createdPayload["title"], "My Manual Title");
  assert.equal(createdPayload["filing_number"], "FIL-2026-445");
  assert.equal(createdPayload["filing_date"], "2026-12-31");
  tree.unmount();
});

test("MOB-019 deep: IpForeignAssociatesPanel workspace, schedule reminders, readiness check, filters, empty & error", async () => {
  const openedDockets: string[] = [];
  let failList = false;
  let emptyList = false;
  let failReminders = false;
  let failReadiness = false;
  const faItem = {
    id: "fa-1",
    docket_id: DOCKET_UUID,
    instruction_thread_key: "FA-US-01",
    instruction_version: 2,
    row_version: 3,
    target_jurisdiction: "US",
    outside_counsel_id: "oc-1",
    assignment_id: null,
    responsible_membership_id: "m-1",
    budget_policy_reference: "POL-1",
    status: "dispatched",
    response_due_at: "2027-01-15T00:00:00Z",
    dispatched_at: "2026-12-30T00:00:00Z",
    acknowledged_at: null,
    acknowledgement_reference: null,
    filing_identifier: "US-991",
    filing_reported_at: null,
    filing_verified_at: null,
    scope_json: { filing_kind: "office_action", source_reference: "REF-1" },
    updated_at: "2026-12-31T00:00:00Z",
  };
  const req: Req = async <T,>(path: string, init?: RequestInit) => {
    if (path.startsWith("/api/ip/foreign-associate-instructions/fa-1/reminders") && init?.method === "POST") {
      if (failReminders) throw new Error("Reminder service busy");
      return { created_count: 2, existing_count: 1 } as T;
    }
    if (path.startsWith("/api/ip/foreign-associate-instructions/fa-1/workspace")) {
      return {
        instruction: faItem,
        docket: { id: DOCKET_UUID, title: "CASEOPS US Trademark", lifecycle_version: 4 },
        associate_name: "Baker Global IP",
        delivery_status: "delivered",
        delivered_at: "2026-12-30T00:00:00Z",
        acknowledgement_status: "outstanding",
        filing_evidence_status: "reported_unverified",
        invoice_status: "pending",
        response_overdue: true,
        reminders: [
          {
            id: "rem-1",
            event_type: "response_due",
            channel: "in_app",
            status: "scheduled",
            scheduled_for: "2027-01-10T00:00:00Z",
            delivered_at: null,
            critical: true,
          },
        ],
        transactions: [{}],
        documents: [{}],
      } as T;
    }
    if (path.startsWith("/api/ip/foreign-associate-instructions/create-options")) {
      if (failReadiness) throw new Error("Docket not found");
      return {
        docket_id: DOCKET_UUID,
        docket_title: "CASEOPS US Trademark",
        lifecycle_version: 4,
        matter_id: "m-1",
        matter_title: "US Prosecution",
        target_jurisdiction: "EP",
        jurisdictions: [{ code: "EP", name: "European Patent Office", associate_count: 1 }],
        associates: [
          {
            id: "ac-1",
            name: "Baker Global IP",
            firm_city: "Munich",
            panel_status: "active",
            filing_jurisdictions: ["US", "EP"],
          },
        ],
        assignment_required: true,
        assignments: [
          {
            id: "as-1",
            counsel_id: "ac-1",
            counsel_name: "Baker Global IP",
            status: "active",
            currency: "USD",
            budget_amount_minor: 250000,
            compatible_estimate_ids: ["est-1"],
          },
        ],
        estimates: [
          {
            id: "est-1",
            description: "OA Response",
            amount_minor: 200000,
            currency: "USD",
            evidence_reference: "EST-01",
          },
        ],
        client_instructions: [
          {
            id: "ci-1",
            submitted_by: "Client",
            instruction_kind: "oa_reply",
            instruction_version: 1,
          },
        ],
        documents: [{ id: "d-1", title: "OA Notice", is_privileged: false }],
        blockers: [{ code: "missing_poa", field: "poa", message: "Upload signed POA." }],
      } as T;
    }
    if (path.startsWith("/api/ip/foreign-associate-instructions")) {
      if (failList) throw new Error("Foreign associates API unavailable");
      if (emptyList) return { items: [], total: 0, offset: 0 } as T;
      return { items: [faItem], total: 1, offset: 0 } as T;
    }
    return {} as T;
  };
  const repo = createContractsIpOpsRepository(req);
  const tree = renderTree(
    wrap(
      <IpForeignAssociatesPanel
        repo={repo}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenDocket={(id) => openedDockets.push(id)}
      />,
    ),
  );
  await tree.flush(6);
  // Open workspace + schedule reminders (success & failure) + open docket
  await tree.press(tree.findByTestId("ip-fa-open-fa-1"));
  await tree.flush(6);
  const wsModal = tree.findByTestId("ip-fa-workspace-modal");
  assert.ok(wsModal);
  await tree.press(tree.findByTestId("ip-fa-schedule-reminders-btn"));
  await tree.flush(6);
  failReminders = true;
  await tree.press(tree.findByTestId("ip-fa-schedule-reminders-btn"));
  await tree.flush(6);
  await tree.press(tree.findByTestId("ip-fa-workspace-open-docket"));
  assert.ok(openedDockets.includes(DOCKET_UUID));

  // Readiness check modal: blank validation -> success -> error
  await tree.press(tree.findByTestId("ip-fa-readiness-btn"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("ip-fa-readiness-submit"));
  await tree.flush(4);
  assert.match(tree.textContent(), /Enter a docket ID/);
  await tree.changeText(tree.findByTestId("ip-fa-readiness-docket-input"), DOCKET_UUID);
  await tree.press(tree.findByTestId("ip-fa-readiness-submit"));
  await tree.flush(6);
  assert.match(tree.textContent(), /Upload signed POA/);
  failReadiness = true;
  await tree.press(tree.findByTestId("ip-fa-readiness-submit"));
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Docket not found/i);

  // Filter chips -> empty state -> error state
  emptyList = true;
  const awaitingChip = tree.findPressableByLabel(/Awaiting response/i);
  if (awaitingChip) await tree.press(awaitingChip);
  await tree.flush(6);
  assert.match(tree.textContent(), /No foreign associate instructions/);
  failList = true;
  const dispatchedChip = tree.findPressableByLabel(/Dispatched/i);
  if (dispatchedChip) await tree.press(dispatchedChip);
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|unavailable/i);
  tree.unmount();
});

test("MOB-019 deep: IpMadridMergedPanel workspace, create validation & submit, merged families search & grouping", async () => {
  const openedDockets: string[] = [];
  let createdCount = 0;
  let failCreate = false;
  let emptyFamilies = false;
  const madridItem = {
    id: "mad-1",
    docket_id: DOCKET_UUID,
    record_kind: "international_registration",
    direction: "inbound",
    parent_registration_id: null,
    international_application_number: null,
    ir_number: "1789456",
    wipo_reference: "WIPO-2026-1001",
    holder_name: "CaseOps Holdings",
    mark_name: "CASEOPS GLOBAL",
    office_of_origin: "WIPO",
    designated_member_code: null,
    designated_office: null,
    jurisdiction: null,
    classes_json: [9, 42],
    wipo_status: "registered",
    national_status: null,
    local_agent_name: null,
    source_url: "https://www3.wipo.int/madrid/monitor/en/",
    source_reference: "WIPO Gazette 2026/52",
    application_date: "2026-01-01",
    international_registration_date: "2026-03-01",
    renewal_due_date: "2036-12-31",
    dependency_end_date: null,
    version: 1,
    updated_at: "2026-12-31T00:00:00Z",
  };
  const req: Req = async <T,>(path: string, init?: RequestInit) => {
    if (path === "/api/ip/international-registrations" && init?.method === "POST") {
      if (failCreate) throw new Error("Duplicate WIPO reference");
      createdCount += 1;
      return { ...madridItem, id: "mad-2", mark_name: "ORION", wipo_reference: "WIPO-2026-2002" } as T;
    }
    if (path.startsWith("/api/ip/international-registrations/mad-1/workspace")) {
      return {
        record: madridItem,
        docket: { id: DOCKET_UUID, title: "CASEOPS GLOBAL (Madrid)", lifecycle_version: 2 },
        parent: null,
        designations: [
          {
            ...madridItem,
            id: "des-1",
            record_kind: "international_designation",
            designated_member_code: "IN",
            designated_office: "IP India",
            national_status: "protected",
          },
        ],
        data_quality_gaps: ["Verify national statement of grant"],
        next_required_actions: ["Monitor 5-year dependency window"],
        provider_mode: "manual_sourced_only",
        unresolved_source_candidates: [{}],
        deadlines: [{}],
        events: [{}],
      } as T;
    }
    if (path.startsWith("/api/ip/international-registrations")) {
      return { items: [madridItem], total: 1, offset: 0 } as T;
    }
    if (path.startsWith("/api/ip/portfolio/families")) {
      if (emptyFamilies) {
        return { grouping: "mark", families: [], next_cursor: null } as T;
      }
      return {
        grouping: "mark",
        families: [
          {
            grouping: "mark",
            family_key: "fam-caseops",
            label: "CASEOPS Mark Family",
            member_count: 1,
            distinct_jurisdictions: ["IN"],
            distinct_filing_phases: ["registered"],
            members: [
              {
                application_id: "app-caseops-in",
                docket_id: DOCKET_UUID,
                asset_id: "asset-caseops-in",
                office: "IP India",
                jurisdiction: "IN",
                filing_phase: "registered",
                lifecycle_version: 2,
                primary_identifier: "5432100",
                open_deadline_count: 1,
                overdue_deadline_count: 0,
              },
            ],
          },
        ],
        next_cursor: null,
      } as T;
    }
    return {} as T;
  };
  const repo = createContractsIpOpsRepository(req);
  const tree = renderTree(
    wrap(
      <IpMadridMergedPanel
        repo={repo}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenDocket={(id) => openedDockets.push(id)}
      />,
    ),
  );
  await tree.flush(6);
  // Open Madrid workspace modal & open linked docket
  await tree.press(tree.findByTestId("ip-madrid-card-mad-1"));
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-madrid-workspace-modal"));
  const wsOpen = tree.findPressableByLabel(/Open linked docket/i);
  assert.ok(wsOpen);
  await tree.press(wsOpen);
  assert.ok(openedDockets.includes(DOCKET_UUID));

  // Create Madrid IR modal: required validation -> bad class -> bad date -> error -> valid DD-MM-YYYY
  await tree.press(tree.findByTestId("ip-madrid-new-btn"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("ip-madrid-create-submit"));
  await tree.flush(4);
  assert.match(tree.textContent(), /Mark name, holder, WIPO reference/);

  const textInputs = tree.findAllByType("TextInput");
  await tree.changeText(textInputs[0], "ORION");
  await tree.changeText(textInputs[1], "Orion Legal Pvt Ltd");
  await tree.changeText(textInputs[2], "WIPO-2026-2002");
  await tree.changeText(textInputs[3], "1888111");
  await tree.changeText(textInputs[5], "99"); // invalid class > 45
  await tree.changeText(textInputs[6], "Legal software");
  await tree.changeText(textInputs[8], "WIPO Gazette 2026/53");
  await tree.press(tree.findByTestId("ip-madrid-create-submit"));
  await tree.flush(4);
  assert.match(tree.textContent(), /valid Nice class numbers/);

  await tree.changeText(textInputs[5], "9, 42");
  await tree.changeText(textInputs[9], "31-02-2036"); // invalid date
  await tree.press(tree.findByTestId("ip-madrid-create-submit"));
  await tree.flush(4);
  assert.match(tree.textContent(), /DD-MM-YYYY or YYYY-MM-DD/);

  await tree.changeText(textInputs[9], "31-12-2036");
  failCreate = true;
  await tree.press(tree.findByTestId("ip-madrid-create-submit"));
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Duplicate WIPO reference/i);

  failCreate = false;
  await tree.press(tree.findByTestId("ip-madrid-create-submit"));
  await tree.flush(6);
  assert.equal(createdCount, 1);

  // Switch to Merged Families sub-mode, search & toggle grouping
  await tree.press(tree.findByTestId("ip-madrid-mode-families"));
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-family-card-fam-caseops"));
  await tree.changeText(tree.findByTestId("ip-families-search"), "CASEOPS");
  emptyFamilies = true;
  const byClientBtn = tree.findPressableByLabel(/By client/i);
  if (byClientBtn) await tree.press(byClientBtn);
  await tree.flush(6);
  tree.unmount();
});

test("MOB-019 deep: IpPostRegistrationPanel filters, workspace detail, empty & error", async () => {
  const openedDockets: string[] = [];
  let failList = false;
  let emptyList = false;
  const recItem = {
    id: "rec-1",
    docket_id: DOCKET_UUID,
    docket_title: "CASEOPS TM",
    recordal_type: "assignment",
    legal_basis: "Section 45 Trade Marks Act",
    form_code: "TM-P",
    parties_json: [{ role: "assignor", name: "Old Co", evidence_reference: "doc-1" }],
    executed_on: "2026-11-01",
    effective_on: "2026-12-01",
    affected_registration_refs_json: ["5432100"],
    affected_classes_json: [9],
    status: "filed",
    version: 1,
    updated_at: "2026-12-31T00:00:00Z",
  };
  const req: Req = async <T,>(path: string) => {
    if (path.startsWith("/api/ip/recordals/rec-1/workspace")) {
      return {
        recordal: recItem,
        docket: { id: DOCKET_UUID, title: "CASEOPS TM", lifecycle_version: 2 },
        documents: [{}],
        cited_documents: [{}],
        registry_workspaces: [{}],
        deadline_workspace: { deadlines: [{}] },
      } as T;
    }
    if (path.startsWith("/api/ip/recordals")) {
      if (failList) throw new Error("Recordals service error");
      if (emptyList) return { items: [], total: 0, offset: 0 } as T;
      return { items: [recItem], total: 1, offset: 0 } as T;
    }
    return {} as T;
  };
  const tree = renderTree(
    wrap(
      <IpPostRegistrationPanel
        repo={createContractsIpOpsRepository(req)}
        onOpenDocket={(id) => openedDockets.push(id)}
      />,
    ),
  );
  await tree.flush(6);
  await tree.press(tree.findByTestId("ip-recordal-card-rec-1"));
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-recordal-workspace-modal"));
  const openBtn = tree.findPressableByLabel(/Open linked docket/i);
  assert.ok(openBtn);
  await tree.press(openBtn);
  assert.ok(openedDockets.includes(DOCKET_UUID));

  emptyList = true;
  const assignFilter = tree.findPressableByLabel(/Assignment/i);
  assert.ok(assignFilter);
  await tree.press(assignFilter);
  await tree.flush(6);
  failList = true;
  const licenseFilter = tree.findPressableByLabel(/Licence/i);
  assert.ok(licenseFilter);
  await tree.press(licenseFilter);
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Recordals service error/i);
  tree.unmount();
});

test("MOB-019 deep: IpRegistryReconciliationPanel links, match decision, diff resolve, official search & feed sync", async () => {
  let decisionCalls = 0;
  let resolveCalls = 0;
  let syncCalls = 0;
  let failSearch = false;
  let emptySearch = false;
  const linkObj = {
    id: "lnk-1",
    docket_id: DOCKET_UUID,
    application_id: "app-1",
    proceeding_id: null,
    provider_key: "ipindia-registry",
    office: "CGPDTM",
    jurisdiction: "IN",
    identifier_kind: "application",
    raw_identifier: "5432100",
    normalized_identifier: "5432100",
    source_url: "https://ipindiaonline.gov.in/",
    match_status: "pending_review",
    match_confidence: 0.92,
    freshness_status: "stale",
    last_successful_at: "2026-12-31T00:00:00Z",
    last_error_redacted: null,
    version: 1,
    updated_at: "2026-12-31T00:00:00Z",
  };
  const diffObj = {
    id: "diff-1",
    snapshot_id: "snap-1",
    field_path: "status",
    change_kind: "changed",
    before_value_json: "Examined",
    after_value_json: "Registered",
    risk_level: "high",
    risk_reasons_json: ["Status transition"],
    resolution_status: "pending",
    resolution_reason: null,
    deadline_recalculation_state: "not_applicable",
    version: 1,
  };
  const req: Req = async <T,>(path: string, init?: RequestInit) => {
    if (path.includes("/match-decision") && init?.method === "POST") {
      decisionCalls += 1;
      return { ...linkObj, match_status: "confirmed", version: 2 } as T;
    }
    if (path.includes("/api/ip/registry-diffs/diff-1/resolve") && init?.method === "POST") {
      resolveCalls += 1;
      return { ...diffObj, resolution_status: "deferred" } as T;
    }
    if (path.startsWith("/api/ip/registry-links/lnk-1/diffs")) {
      return { items: [diffObj], total: 1 } as T;
    }
    if (path.startsWith("/api/ip/registry-links")) {
      return {
        items: [
          {
            link: linkObj,
            attempts: [{}],
            snapshots: [{ source_retrieved_at: "2026-12-31T00:00:00Z" }],
          },
        ],
        total: 1,
        offset: 0,
      } as T;
    }
    if (path.startsWith("/api/ip/registry/providers")) {
      return {
        journal_watch_schedule_ist: "Weekly",
        tm_journal_documents: 4,
        tm_journal_entries: 120,
        patent_design_journal_documents: 2,
        patent_design_journal_notices: 30,
        well_known_tm_count: 90,
        registered_gi_count: 45,
        gi_journal_documents: 1,
        gi_journal_notices: 10,
        providers: [
          {
            provider_key: "cgpdtm_tm_journal",
            display_name: "CGPDTM Trade Marks Journal",
            asset_scope: ["trademark"],
            automation_mode: "direct",
            requires_captcha: false,
            configured: true,
            enabled: true,
            cost_note: "Free official feed",
            coverage_summary: "Weekly TM Journal",
            reason: null,
          },
        ],
      } as T;
    }
    if (path.startsWith("/api/ip/registry/live-search")) {
      if (failSearch) throw new Error("Official register temporarily throttled");
      if (emptySearch) {
        return {
          asset_type: "trademark",
          routing_mode: "direct_first",
          vendor_fallback_used: false,
          sources_consulted: ["cgpdtm_tm_journal"],
          sources_skipped: {},
          total_results: 0,
          results: [],
          checked_at: "2026-12-31T00:00:00Z",
        } as T;
      }
      return {
        asset_type: "trademark",
        routing_mode: "direct_first",
        vendor_fallback_used: false,
        sources_consulted: ["cgpdtm_tm_journal"],
        sources_skipped: {},
        total_results: 1,
        results: [
          {
            source_kind: "cgpdtm_tm_journal",
            source_label: "TM Journal 2180",
            asset_type: "trademark",
            title: "CASEOPS",
            application_number: "5432100",
            applicant_or_proprietor: "CaseOps Legal Tech",
            status: "advertised_before_accepted",
            classes_or_ipc: ["9", "42"],
            source_url: "https://ipindia.gov.in/journal/2180",
            from_cache: false,
          },
        ],
        checked_at: "2026-12-31T00:00:00Z",
      } as T;
    }
    if (path.startsWith("/api/ip/registry/sync-official-feeds") && init?.method === "POST") {
      syncCalls += 1;
      return {
        results: [{ source_key: "well_known_tm", status: "ok", records_stored: 12, unchanged: false }],
        synced_at: "2026-12-31T00:00:00Z",
      } as T;
    }
    return {} as T;
  };
  const tree = renderTree(
    wrap(
      <IpRegistryReconciliationPanel
        repo={createContractsIpOpsRepository(req)}
        capabilities={[...FULL_CAPABILITIES, "ip:registry_sync"]}
        onOpenDocket={() => {}}
      />,
    ),
  );
  await tree.flush(6);
  // Open link diffs modal -> confirm match -> mismatch -> defer diff -> reject diff
  await tree.press(tree.findByTestId("ip-registry-link-lnk-1"));
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-registry-diffs-modal"));
  await tree.changeText(tree.findByTestId("ip-registry-reason-input"), "Verified with TMR Mumbai");
  await tree.press(tree.findByTestId("ip-registry-confirm-btn"));
  await tree.flush(6);
  assert.equal(decisionCalls, 1);
  const mismatchBtn = tree.findPressableByLabel(/Flag mismatch/i);
  assert.ok(mismatchBtn);
  await tree.press(mismatchBtn);
  await tree.flush(6);
  assert.equal(decisionCalls, 2);
  const deferBtn = tree.findPressableByLabel(/Defer/i);
  assert.ok(deferBtn);
  await tree.press(deferBtn);
  await tree.flush(6);
  const rejectBtn = tree.findPressableByLabel(/Reject diff/i);
  assert.ok(rejectBtn);
  await tree.press(rejectBtn);
  await tree.flush(6);
  assert.equal(resolveCalls, 2);

  // Switch to Official Search & Feeds -> empty validation -> hit -> empty hit -> error -> sync feeds
  await tree.press(tree.findByTestId("ip-registry-mode-search"));
  await tree.flush(6);
  await tree.press(tree.findByTestId("ip-live-registry-search-btn"));
  await tree.flush(4);
  assert.match(tree.textContent(), /Enter a mark\/title query/);
  await tree.changeText(tree.findByTestId("ip-live-registry-query"), "CASEOPS");
  await tree.changeText(tree.findByTestId("ip-live-registry-appno"), "5432100");
  await tree.press(tree.findByTestId("ip-live-registry-search-btn"));
  await tree.flush(6);
  assert.match(tree.textContent(), /Advertised before accepted/i);
  emptySearch = true;
  await tree.press(tree.findByTestId("ip-live-registry-search-btn"));
  await tree.flush(6);
  assert.match(tree.textContent(), /No official records matched/);
  failSearch = true;
  await tree.press(tree.findByTestId("ip-live-registry-search-btn"));
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|temporarily throttled/i);
  await tree.press(tree.findByTestId("ip-live-registry-sync-btn"));
  await tree.flush(6);
  assert.equal(syncCalls, 1);
  tree.unmount();
});

test("MOB-019 deep: IpClientPortalPanel grants share/revoke, client instructions acknowledge, and missing capability gate", async () => {
  let publishedCount = 0;
  let revokedCount = 0;
  let ackCount = 0;
  const grantObj = {
    id: "gr-1",
    portal_user_id: "pu-1",
    portal_user_name: "Priya Client",
    portal_user_email: "priya@client.example",
    client_id: "cl-1",
    client_name: "Acme Corp",
    ip_docket_record_id: DOCKET_UUID,
    docket_title: "CASEOPS TM",
    status: "active",
    document_categories: ["filing_receipt"],
    expires_at: "2027-06-30T00:00:00Z",
    revoked_at: null,
    row_version: 1,
    publishable: true,
    publication_blocked_reason: null,
  };
  const instObj = {
    id: "ci-1",
    docket_id: DOCKET_UUID,
    docket_title: "CASEOPS TM",
    publication_id: "pub-1",
    instruction_version: 1,
    row_version: 1,
    instruction_kind: "renewal_approval",
    decision: "approve",
    submitted_by: "Priya Client",
    status: "pending",
    note: "Please proceed with renewal for 10 years.",
    received_at: "2026-12-31T00:00:00Z",
    acknowledged_at: null,
    acknowledgement_reason: null,
  };
  const req: Req = async <T,>(path: string, init?: RequestInit) => {
    if (path.includes("/shareable-documents")) {
      return {
        grant_id: "gr-1",
        docket_title: "CASEOPS TM",
        document_categories: ["filing_receipt"],
        documents: [
          {
            document_id: "doc-1",
            document_title: "Examination Report Reply.pdf",
            version_number: 2,
            version_state: "approved",
            display_name: "Examination Report Reply.pdf",
            taxonomy_key: "filing_receipt",
            taxonomy_label: "Filing Receipt",
          },
        ],
      } as T;
    }
    if (path === "/api/ip/portal/document-publications" && init?.method === "POST") {
      publishedCount += 1;
      return { id: "pub-1", status: "published" } as T;
    }
    if (path.includes("/revoke") && init?.method === "POST") {
      revokedCount += 1;
      return { ...grantObj, status: "revoked", publishable: false } as T;
    }
    if (path.includes("/acknowledge") && init?.method === "POST") {
      ackCount += 1;
      return { ...instObj, status: "accepted" } as T;
    }
    if (path.startsWith("/api/admin/portal/ip-grants")) {
      return { grants: [grantObj] } as T;
    }
    if (path.startsWith("/api/ip/portal/client-instructions")) {
      return { instructions: [instObj], total: 1 } as T;
    }
    return {} as T;
  };
  const repo = createContractsIpOpsRepository(req);

  // Without portal:manage_grants -> denied info banner
  const denied = renderTree(
    wrap(<IpClientPortalPanel repo={repo} capabilities={["ip:read"]} onOpenDocket={() => {}} />),
  );
  assert.match(denied.textContent(), /portal:manage_grants/);
  denied.unmount();

  // With full capabilities -> Share docs -> Publish -> Revoke -> Switch to Instructions -> Acknowledge
  const tree = renderTree(
    wrap(
      <IpClientPortalPanel
        repo={repo}
        capabilities={[...FULL_CAPABILITIES, "portal:manage_grants", "ip:approve", "ip:write"]}
        onOpenDocket={() => {}}
      />,
    ),
  );
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-portal-grant-gr-1"));
  const shareBtn = tree.findPressableByLabel(/Share documents/i);
  assert.ok(shareBtn);
  await tree.press(shareBtn);
  await tree.flush(6);
  const pubBtn = tree.findPressableByLabel(/Publish to portal/i);
  assert.ok(pubBtn);
  await tree.press(pubBtn);
  await tree.flush(6);
  assert.equal(publishedCount, 1);

  await tree.press(tree.findByTestId("ip-portal-revoke-gr-1"));
  await tree.flush(4);
  const confirmRevoke = tree.findPressableByLabel(/Revoke grant/i);
  assert.ok(confirmRevoke);
  await tree.press(confirmRevoke);
  await tree.flush(6);
  assert.equal(revokedCount, 1);

  await tree.press(tree.findByTestId("ip-portal-tab-instructions"));
  await tree.flush(6);
  assert.ok(tree.queryByTestId("ip-portal-inst-ci-1"));
  await tree.press(tree.findByTestId("ip-portal-ack-ci-1"));
  await tree.flush(4);
  // Short note warning -> valid note submit
  await tree.changeText(tree.findByTestId("ip-portal-ack-reason"), "ok");
  await tree.press(tree.findByTestId("ip-portal-ack-submit"));
  await tree.flush(4);
  await tree.changeText(tree.findByTestId("ip-portal-ack-reason"), "Renewal filing initiated.");
  await tree.press(tree.findByTestId("ip-portal-ack-submit"));
  await tree.flush(6);
  assert.equal(ackCount, 1);
  tree.unmount();
});

test("MOB-019 repository decoders: sparse fallbacks and query params across all 5 IP modules", async () => {
  const seenPaths: string[] = [];
  const req: Req = async <T,>(path: string, init?: RequestInit) => {
    seenPaths.push(`${init?.method ?? "GET"} ${path}`);
    if (path.startsWith("/api/ip/portfolio/families")) {
      return {
        families: [
          {
            members: [{ application_id: "a-1", docket_id: DOCKET_UUID }],
          },
        ],
      } as T;
    }
    if (path.startsWith("/api/ip/foreign-associate-instructions/fa-x/workspace")) {
      return {
        instruction: { id: "fa-x", docket_id: DOCKET_UUID },
        acknowledgement_status: "received",
        filing_evidence_status: "verified",
        reminders: [{ id: "r-1" }],
      } as T;
    }
    if (path.startsWith("/api/ip/foreign-associate-instructions/create-options")) {
      return {
        docket_id: DOCKET_UUID,
        jurisdictions: [{}],
        associates: [{ id: "ac-x" }],
        assignments: [{ id: "as-x" }],
        estimates: [{ id: "es-x" }],
        client_instructions: [{ id: "ci-x" }],
        documents: [{ id: "d-x" }],
        blockers: [{}],
      } as T;
    }
    if (path.startsWith("/api/ip/foreign-associate-instructions/fa-x/reminders")) {
      return {} as T;
    }
    if (path.startsWith("/api/ip/foreign-associate-instructions")) {
      return { items: [{ id: "fa-x", docket_id: DOCKET_UUID }] } as T;
    }
    if (path.startsWith("/api/ip/international-registrations/m-x/workspace")) {
      return {
        record: { id: "m-x", docket_id: DOCKET_UUID },
        parent: { id: "m-parent", docket_id: DOCKET_UUID },
        designations: [],
      } as T;
    }
    if (path === "/api/ip/international-registrations" && init?.method === "POST") {
      return { id: "m-new", docket_id: DOCKET_UUID } as T;
    }
    if (path.startsWith("/api/ip/international-registrations")) {
      return { items: [{ id: "m-x", docket_id: DOCKET_UUID }] } as T;
    }
    if (path.startsWith("/api/ip/recordals/rec-x/workspace")) {
      return { recordal: { id: "rec-x", docket_id: DOCKET_UUID } } as T;
    }
    if (path.startsWith("/api/ip/recordals")) {
      return { items: [{ id: "rec-x", docket_id: DOCKET_UUID }] } as T;
    }
    if (path.startsWith("/api/ip/registry-links/lnk-x/diffs")) {
      return { items: [{ id: "df-x", link_id: "lnk-x", docket_id: DOCKET_UUID }] } as T;
    }
    if (path.startsWith("/api/ip/registry-links/lnk-x/match-decision")) {
      return { id: "lnk-x", docket_id: DOCKET_UUID } as T;
    }
    if (path.startsWith("/api/ip/registry-links")) {
      return { items: [{ link: { id: "lnk-x", docket_id: DOCKET_UUID } }] } as T;
    }
    if (path.startsWith("/api/ip/registry-diffs/df-x/resolve")) {
      return { id: "df-x", link_id: "lnk-x", docket_id: DOCKET_UUID } as T;
    }
    if (path.startsWith("/api/ip/registry/providers")) {
      return { providers: [{}] } as T;
    }
    if (path.startsWith("/api/ip/registry/live-search")) {
      return {
        sources_skipped: { ip_india: "captcha_required", bad_val: 123 },
        results: [{}],
      } as T;
    }
    if (path.startsWith("/api/ip/registry/sync-official-feeds")) {
      return { results: [{}] } as T;
    }
    if (path.startsWith("/api/admin/portal/ip-grants/gr-x/revoke")) {
      return { id: "gr-x", portal_user_id: "pu-1", docket_id: DOCKET_UUID } as T;
    }
    if (path.startsWith("/api/admin/portal/ip-grants")) {
      return { grants: [{ id: "gr-x", portal_user_id: "pu-1", docket_id: DOCKET_UUID }] } as T;
    }
    if (path.startsWith("/api/ip/portal/grants/gr-x/shareable-documents")) {
      return { documents: [{ document_id: "doc-x" }] } as T;
    }
    if (path.startsWith("/api/ip/portal/document-publications")) {
      return { id: "pub-x" } as T;
    }
    if (path.startsWith("/api/ip/portal/client-instructions/ci-x/acknowledge")) {
      return { id: "ci-x", docket_id: DOCKET_UUID } as T;
    }
    if (path.startsWith("/api/ip/portal/client-instructions")) {
      return { instructions: [{ id: "ci-x", docket_id: DOCKET_UUID }] } as T;
    }
    return {} as T;
  };
  const repo = createContractsIpOpsRepository(req);

  const fam = await repo.listIpPortfolioFamilies("client", "CASEOPS", "cur-1");
  assert.equal(fam.families[0]?.label, "Portfolio family");
  assert.ok(seenPaths.some((p) => p.includes("query=CASEOPS") && p.includes("cursor=cur-1")));

  const faList = await repo.listIpForeignAssociates({
    status: "draft",
    outstanding_response: false,
    offset: 10,
  });
  assert.equal(faList.items.length, 1);
  const faWs = await repo.getIpForeignAssociateWorkspace("fa-x");
  assert.equal(faWs.acknowledgement_status, "received");
  assert.equal(faWs.filing_evidence_status, "verified");
  const faOpts = await repo.getIpForeignAssociateCreateOptions(DOCKET_UUID, "eu");
  assert.equal(faOpts.docket_title, "IP Docket");
  const faRem = await repo.scheduleIpForeignAssociateReminders("fa-x", {
    expected_version: 1,
    expected_lifecycle_version: 1,
  });
  assert.equal(faRem.created_count, 0);

  await repo.listIpInternationalRegistrations({
    record_kind: "international_designation",
    offset: 5,
  });
  const mWs = await repo.getIpInternationalWorkspace("m-x");
  assert.ok(mWs.parent);
  await repo.createIpInternationalRegistration({
    record_kind: "international_designation",
    direction: "inbound",
    docket_title: "Designate IN",
    wipo_reference: "WIPO-X",
    holder_name: "Holder",
    mark_name: "MARK",
    classes: [9],
    goods_services: { "9": "Software" },
    source_url: "https://www3.wipo.int/madrid/monitor/en/",
    source_reference: "Gazette",
    source_retrieved_at: "2026-12-31T00:00:00Z",
    designated_member_code: "in",
    designated_office: "IP India",
    jurisdiction: "IN",
  });

  await repo.listIpRecordals({ recordal_type: "assignment", status: "draft", offset: 5 });
  const rWs = await repo.getIpRecordalWorkspace("rec-x");
  assert.equal(rWs.docket_title, "IP Docket");

  await repo.listIpRegistryWorkspaces(DOCKET_UUID, 5);
  await repo.listIpRegistryDiffs("lnk-x", "all");
  await repo.decideIpRegistryMatch("lnk-x", {
    expected_version: 1,
    decision: "retire",
    reason: "Superseded",
  });
  await repo.resolveIpRegistryDiff("df-x", {
    expected_version: 1,
    decision: "defer",
    reason: "Review later",
  });

  const prov = await repo.listIpLiveRegistryProviders();
  assert.equal(prov.providers[0]?.display_name, "Registry Source");
  const live = await repo.searchIpLiveRegistry({
    asset_type: "patent",
    application_number: "202611000111",
    class_number: null,
    jurisdiction: "ALL",
    routing_mode: "all_sources",
    live_refresh: true,
    include_live_utilities: true,
  });
  assert.equal(live.jurisdiction, "ALL");
  assert.equal(live.sources_skipped.ip_india, "captcha_required");
  assert.equal(live.results[0]?.title, "Official IP Record");
  assert.ok(Array.isArray(live.results[0]?.legal_status_events));
  const sync = await repo.syncIpOfficialFeeds({
    include_well_known_tm: false,
    include_gi_register: false,
    include_gi_journal: true,
    force: true,
  });
  assert.equal(sync.results[0]?.status, "ok");

  const grants = await repo.listAdminPortalIpGrants();
  assert.equal(grants.grants.length, 1);
  await repo.revokePortalIpGrant("gr-x", { expected_row_version: 1, reason: "Expired" });
  const docs = await repo.listPortalGrantShareableDocuments("gr-x");
  assert.equal(docs.documents[0]?.document_title, "Document");
  const pub = await repo.publishIpDocumentToPortal({
    portal_user_id: "pu-1",
    grant_id: "gr-x",
    document_id: "doc-x",
    version_number: 1,
    title: "Shared Doc",
  });
  assert.equal(pub.status, "published");
  const insts = await repo.listIpPortalClientInstructions();
  assert.equal(insts.total, 1);
  await repo.acknowledgeIpPortalClientInstruction("ci-x", {
    expected_row_version: 1,
    status: "clarification_required",
    reason: "Need executed POA",
  });
});



