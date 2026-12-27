import { sourceListEntries } from "./source-navigation.ts";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ContractError, displayDay } from "./contracts.ts";
import { formatEnumLabel } from "./display-labels.ts";
import { readFailure } from "./repository.ts";
import type { AuthorizedRequest } from "./repository.ts";
import {
  advanceSourcePage,
  createSourceRecordsRepository,
  decodeContractSource,
  decodeContractSourcePage,
  decodeIpAvailability,
  decodeIpDocketSource,
  decodeIpPortfolioSource,
  decodeIpSourcePage,
  decodeSourceRef,
  filingPhaseLabel,
  filingPhaseNote,
  formatSourceValue,
  SOURCE_GAPS,
  sourceDateStateLabel,
  sourceKey,
} from "./source-records.ts";

// Synthetic, unverified evidence. Shapes follow the current Python response
// schemas; these unit transports are not backend/native acceptance receipts.
const company = "synthetic-company";
const stamp = "2026-10-25T01:02:03.123456+05:30";
function contract(overrides: Record<string, unknown> = {}) {
  return {
    id: "synthetic-contract",
    company_id: company,
    linked_matter_id: null,
    owner_membership_id: "synthetic-owner",
    title: "Synthetic unverified contract",
    contract_code: "SYN-C-01",
    counterparty_name: null,
    contract_type: "NDA",
    contract_type_key: "nda",
    contract_type_notes: null,
    status: "draft",
    jurisdiction: null,
    effective_on: "2024-02-29",
    expires_on: null,
    renewal_on: "2026-10-25",
    auto_renewal: false,
    currency: "INR",
    total_value_minor: 1,
    summary: null,
    created_at: stamp,
    updated_at: stamp,
    ...overrides,
  };
}
function docket(overrides: Record<string, unknown> = {}) {
  return {
    id: "synthetic-docket",
    company_id: company,
    matter_id: null,
    record_type: "patent",
    title: "Synthetic patent",
    primary_identifier: null,
    status: "draft",
    is_active: true,
    lifecycle_version: 3,
    access_policy_version: 2,
    current_version: 4,
    updated_at: stamp,
    ...overrides,
  };
}
function ip(overrides: Record<string, unknown> = {}) {
  return {
    application_id: "synthetic-application",
    docket_id: "synthetic-docket",
    matter_id: null,
    asset_id: null,
    asset_kind: null,
    asset_title: null,
    asset_jurisdiction: null,
    docket_title: "Synthetic unverified application",
    docket_status: "draft",
    primary_identifier: null,
    application_numbers: [],
    opposition_numbers: [],
    nice_classes: [],
    goods_services: [],
    representation_kinds: [],
    proprietors: [],
    agents: [],
    source_renewal_due_on: "2028-02-29",
    source_application_on: "2024-02-29",
    current_version: 2,
    source_application_state: "imported_unverified",
    source_renewal_state: "manual",
    source_renewal_alert_at: null,
    source_renewal_alert_status: null,
    source_renewal_alert_body: null,
    client_name: null,
    responsible_lawyer: "Synthetic responsible lawyer",
    responsible_membership_id: "synthetic-owner",
    team_name: null,
    team_id: null,
    office: null,
    jurisdiction: null,
    filing_phase: "draft",
    is_active: true,
    lifecycle_version: 0,
    pending_identifier_allocation: true,
    record_complete: false,
    incomplete_reasons: ["Source identifier pending"],
    open_deadline_count: 0,
    unconfirmed_deadline_count: 0,
    overdue_deadline_count: 0,
    registry_sync_state: "unavailable",
    registry_last_success_at: null,
    provenance: ["Synthetic unverified import"],
    application_created_at: stamp,
    updated_at: stamp,
    ...overrides,
  };
}
function filters() {
  return {
    query: null,
    matter_id: null,
    client: [],
    proprietor: [],
    nice_class: [],
    responsible_membership_id: [],
    team_id: [],
    asset_kind: [],
    jurisdiction: [],
    office: [],
    filing_phase: [],
    docket_status: [],
    deadline_state: [],
    opposition_only: false,
    registry_sync_state: [],
    include_inactive: false,
    application_date_from: null,
    application_date_to: null,
    renewal_due_from: null,
    renewal_due_to: null,
    renewal_tracker_state: [],
  };
}
function ipPage(rows = [ip()], next: string | null = null) {
  return {
    rows,
    counts: {
      total: rows.length,
      complete_records: 0,
      incomplete_records: rows.length,
      unconfirmed_deadline_records: 0,
      overdue_records: 0,
      stale_sync_records: 0,
      synchronized_records: 0,
      sync_failure_records: null,
      registry_sync_state: "unavailable",
    },
    filters: filters(),
    limit: 25,
    next_cursor: next,
    latest_record_updated_at: stamp,
    latest_registry_success_at: null,
  };
}
function feature(overrides: Record<string, unknown> = {}) {
  return {
    feature_id: "workspace_core",
    available: true,
    reason: "available",
    owner: "product-ip",
    required_capabilities: ["ip:read"],
    missing_capabilities: [],
    entitlement_key: "ip_workspace",
    entitled: true,
    rollout_flag: "ip_workspace_enabled",
    rollout_enabled: true,
    rollout_expires_at: null,
    manual_fallback_feature_id: null,
    blocked_by_incident_id: null,
    ...overrides,
  };
}
function readiness(overrides: Record<string, unknown> = {}) {
  return {
    timezone: "Asia/Kolkata",
    workspace_available: true,
    manual_docketing_available: false,
    configuration_status: {
      configuration: {
        id: "synthetic-configuration",
        version: 1,
        enabled_asset_types_json: ["trademark"],
        jurisdictions_json: ["IN"],
        offices_json: ["Synthetic office"],
        timezone: "Asia/Kolkata",
        holiday_calendar_key: "synthetic",
        working_day_policy_json: {},
        document_taxonomy_version: "synthetic",
        event_catalog_version: "synthetic",
        deadline_rule_versions_json: {},
        notification_channels_json: [],
        renewal_reminder_cadence_days: 1,
        renewal_reminder_delivery_time: "09:00",
        critical_event_policy_json: {},
        escalation_owner_membership_id: "synthetic-owner",
        provider_keys_json: [],
        provider_terms_version: null,
        provider_terms_accepted_by_membership_id: null,
        provider_terms_accepted_at: null,
        enabled_automations_json: [],
        workspace_enabled: true,
        updated_by_membership_id: "synthetic-owner",
        created_at: stamp,
        updated_at: stamp,
      },
      tests: [],
      ready_for_manual_docketing: false,
      enablement_blockers: [],
      provider_adapters: [],
    },
    features: [feature()],
    domains: [],
    ...overrides,
  };
}
function setup(
  handler: (path: string, init?: RequestInit) => unknown | Promise<unknown>,
  capabilities = ["ip:read"],
) {
  const calls: { path: string; init?: RequestInit }[] = [];
  const request: AuthorizedRequest = async <T>(
    path: string,
    init?: RequestInit,
  ): Promise<T> => {
    calls.push({ path, init });
    return (await handler(path, init)) as T;
  };
  return {
    repository: createSourceRecordsRepository(request, company, capabilities),
    calls,
  };
}
const locator = {
  kind: "ip_docket" as const,
  docketId: "synthetic-docket",
  applicationId: "synthetic-application",
  cursor: null,
};
const contractRef = { kind: "contract", id: "synthetic-contract" } as const;
const contractLocator = {
  kind: "contract",
  contractId: "synthetic-contract",
  cursor: null,
} as const;
const ipRef = { kind: "ip_docket", id: "synthetic-docket" } as const;

test("canonical contract projection preserves nullable retained data, real dates, status, identity and exact minor units", () => {
  const value = decodeContractSource(contract(), company, "synthetic-contract");
  assert.equal(value.kind, "contract");
  assert.equal(value.linked_matter_id, null);
  assert.equal(value.effective_on, "2024-02-29");
  assert.equal(value.renewal_on, "2026-10-25");
  assert.equal(value.expires_on, null);
  assert.equal(value.status, "draft");
  assert.equal(value.updated_at, stamp);
  assert.equal(value.currency, "INR");
  assert.equal(
    formatSourceValue(value.total_value_minor, value.currency),
    "INR 1 minor unit",
  );
  assert.equal(
    formatSourceValue(9007199254740991, "USD"),
    "USD 9007199254740991 minor units",
  );
  assert.equal(formatSourceValue(0, "JPY"), "JPY 0 minor units");
  assert.equal(formatSourceValue(null, "KWD"), "Not recorded");
  assert.throws(() => formatSourceValue(0.5, "INR"), ContractError);
  assert.equal(
    decodeContractSource(
      contract({
        owner_membership_id: null,
        contract_type: "",
        currency: "CREDIT",
        total_value_minor: null,
        updated_at: "2026-10-25T01:02:03",
      }),
      company,
    ).updated_at,
    "2026-10-25T01:02:03",
  );
  assert.match(displayDay(value.effective_on!), /29/);
  assert.equal(
    decodeContractSource(contract({ status: "terminated" }), company).status,
    "terminated",
  );
});

test("contract decoder rejects wrong tenant, identity, source type, invalid facts and missing required nullable keys", () => {
  for (const changed of [
    { company_id: "another-tenant" },
    { id: "another-contract" },
    { status: "active" },
    { effective_on: "2025-02-29" },
    { expires_on: "2026-10-25T00:00:00Z" },
    { auto_renewal: "false" },
    { total_value_minor: Number.MAX_SAFE_INTEGER + 1 },
    { total_value_minor: -1 },
    { total_value_minor: "1" },
    { currency: null },
    { currency: "" },
    { updated_at: "2026-13-01T00:00:00Z" },
    { owner_membership_id: 4 },
  ])
    assert.throws(
      () =>
        decodeContractSource(contract(changed), company, "synthetic-contract"),
      ContractError,
    );
  for (const key of [
    "linked_matter_id",
    "expires_on",
    "counterparty_name",
    "summary",
    "total_value_minor",
  ])
    assert.throws(
      () => decodeContractSource({ ...contract(), [key]: undefined }, company),
      ContractError,
    );
  assert.throws(() => decodeContractSource(ip(), company), ContractError);
});

test("canonical paged contract DTOs retain continuation without row accumulation or cross-tenant siblings", () => {
  const page = {
    company_id: company,
    contracts: [contract()],
    next_cursor: "a+b/c=",
  };
  assert.equal(decodeContractSourcePage(page, company).next_cursor, "a+b/c=");
  assert.deepEqual(
    decodeContractSourcePage(
      { ...page, contracts: [], next_cursor: null },
      company,
    ).contracts,
    [],
  );
  for (const changed of [
    { company_id: "another-company" },
    { contracts: [contract(), contract()] },
    { contracts: [contract(), contract({ id: "other", company_id: "other" })] },
    { contracts: [], next_cursor: "next" },
    { next_cursor: "" },
    { next_cursor: undefined },
    {
      contracts: Array.from({ length: 26 }, (_, i) =>
        contract({ id: `synthetic-${i}` }),
      ),
    },
  ])
    assert.throws(
      () => decodeContractSourcePage({ ...page, ...changed }, company),
      ContractError,
    );
  assert.throws(
    () => decodeContractSourcePage(page, company, "a+b/c="),
    ContractError,
  );
});

test("canonical IP portfolio preserves distinct docket/application identities and unverified source dates/provenance", () => {
  const row = decodeIpPortfolioSource(ip());
  assert.equal(row.kind, "ip_docket");
  assert.equal(row.id, "synthetic-docket");
  assert.equal(row.application_id, "synthetic-application");
  assert.equal(row.matter_id, null);
  assert.equal(row.primary_identifier, null);
  assert.equal(row.source_application_on, "2024-02-29");
  assert.equal(row.source_application_state, "imported_unverified");
  assert.equal(row.source_renewal_due_on, "2028-02-29");
  assert.equal(row.source_renewal_state, "manual");
  assert.equal(row.current_version, 2);
  assert.equal(row.responsible_membership_id, "synthetic-owner");
  assert.deepEqual(row.provenance, ["Synthetic unverified import"]);
  assert.equal(
    sourceDateStateLabel(row.source_application_state),
    "Imported; not verified",
  );
  assert.equal(
    sourceDateStateLabel(row.source_renewal_state),
    "Manual date; not verified",
  );
  assert.equal(
    sourceDateStateLabel("verified"),
    "Server reports verified; verification evidence not supplied",
  );
  assert.equal(
    decodeIpPortfolioSource(
      ip({ source_application_on: null, source_application_state: "missing" }),
    ).source_application_on,
    null,
  );
});

test("IP strict decoder rejects date/state mismatches, malformed nested source facts and cross-type DTOs", () => {
  for (const changed of [
    { source_application_state: "missing" },
    { source_application_state: "approved" },
    { source_renewal_due_on: null },
    { source_renewal_due_on: "2026-02-29" },
    { source_renewal_state: undefined },
    { current_version: 0 },
    { pending_identifier_allocation: 1 },
    { provenance: [null] },
    { responsible_membership_id: 9 },
    { registry_sync_state: "ready" },
    { registry_last_success_at: "yesterday" },
    { incomplete_reasons: "none" },
    { source_renewal_alert_at: "2026-10-25T25:01:00Z" },
  ])
    assert.throws(() => decodeIpPortfolioSource(ip(changed)), ContractError);
  assert.throws(() => decodeIpPortfolioSource(contract()), ContractError);
});

test("IP pagination validates requested limit/filter scope and application uniqueness, not merely docket uniqueness", () => {
  assert.equal(
    decodeIpSourcePage(
      ipPage([ip(), ip({ application_id: "second-application" })]),
    ).rows.length,
    2,
  );
  for (const changed of [
    { limit: 50 },
    { rows: [ip(), ip()] },
    { filters: { ...filters(), include_inactive: true } },
    { filters: { ...filters(), responsible_membership_id: ["other-member"] } },
    { filters: { ...filters(), query: "unexpected" } },
    { filters: { ...filters(), matter_id: "synthetic-matter" } },
    { rows: [ip({ is_active: false })] },
    { rows: [], next_cursor: "next" },
    {
      rows: Array.from({ length: 26 }, (_, i) =>
        ip({ application_id: `app-${i}` }),
      ),
    },
  ])
    assert.throws(
      () => decodeIpSourcePage({ ...ipPage(), ...changed }),
      ContractError,
    );
  assert.throws(
    () => decodeIpSourcePage(ipPage([ip()], "same"), "same"),
    ContractError,
  );
});

test("source references cannot relabel IP/contracts as Matters, collide across kinds or accept arbitrary kinds", () => {
  assert.notEqual(
    sourceKey({ kind: "contract", id: "same" }),
    sourceKey({ kind: "ip_docket", id: "same" }),
  );
  for (const value of [
    { kind: "matter", id: "same" },
    { kind: "ip_application", id: "same" },
    { kind: "contract", id: "" },
    { kind: "ip_docket", id: "bad\nvalue" },
  ])
    assert.throws(() => decodeSourceRef(value), ContractError);
});

test("continuation history detects non-adjacent cycles and remains bounded with an explicit first-page recovery", () => {
  assert.deepEqual(advanceSourcePage([null, "a"], "b"), [null, "a", "b"]);
  // A window that has slid past the first page no longer starts with null,
  // but the first-page null can never appear later in the window.
  assert.deepEqual(advanceSourcePage(["a", "b"], "c"), ["a", "b", "c"]);
  assert.throws(() => advanceSourcePage([null, "a", null], "b"), ContractError);
  assert.throws(() => advanceSourcePage(["a", null], "b"), ContractError);
  assert.throws(() => advanceSourcePage([null, "a", "b"], "a"), ContractError);
  const full = [null, ...Array.from({ length: 99 }, (_, i) => `cursor-${i}`)];
  const advanced = advanceSourcePage(full, "next");
  assert.deepEqual(advanced, [...full.slice(1), "next"]);
  assert.equal(advanced.length, 100);
  assert.throws(() => advanceSourcePage(advanced, "cursor-0"), ContractError);
  assert.deepEqual(advanceSourcePage(advanced, "later"), [
    ...advanced.slice(1),
    "later",
  ]);
  assert.throws(
    () => advanceSourcePage([...full, "extra"], "next"),
    ContractError,
  );
  assert.throws(() => advanceSourcePage([], "next"), ContractError);
  assert.throws(() => advanceSourcePage([null], ""), ContractError);
});

test("IP filing phase reads in words and a pre-filing record points to the web filing record (IPLF-039I)", () => {
  assert.equal(filingPhaseLabel("pre_filing"), "Pre-filing");
  assert.equal(filingPhaseLabel("filed"), "Filed");
  assert.equal(filingPhaseLabel("response_filed"), "Response filed");
  assert.equal(filingPhaseLabel("a_future_phase"), "A future phase");
  assert.equal(filingPhaseLabel(""), "Not recorded");
  // Only a pre-filing application has filing steps left to record; mobile
  // stays read-only (MOB-17) and never offers a dead-end action.
  assert.match(filingPhaseNote("pre_filing") ?? "", /CaseOps web workspace.*becomes Filed when the office's acceptance is recorded/);
  for (const phase of ["draft", "filed", "registered", "refused"]) {
    assert.equal(filingPhaseNote(phase), null, phase);
  }
});

test("IP availability follows the server's workspace_core capability/entitlement/rollout decision", () => {
  assert.deepEqual(decodeIpAvailability(readiness()), { state: "available" });
  assert.deepEqual(
    decodeIpAvailability(
      readiness({
        features: [
          feature({
            feature_id: "manual_docketing",
            available: false,
            reason: "missing_capability",
          }),
          feature(),
        ],
      }),
    ),
    { state: "available" },
  );
  for (const reason of [
    "missing_entitlement",
    "rollout_expired",
    "workspace_not_configured",
    "tenant_disabled",
    "incident_kill_switch",
  ])
    assert.equal(
      decodeIpAvailability(
        readiness({
          workspace_available: false,
          features: [feature({ available: false, reason })],
        }),
      ).state,
      "unavailable",
    );
  for (const changed of [
    { features: [] },
    { workspace_available: "true" },
    { features: [feature(), feature()] },
    { workspace_available: false },
    { features: [feature({ entitled: false })] },
    { configuration_status: { configuration: null } },
    { configuration_status: { configuration: { workspace_enabled: false } } },
    { configuration_status: undefined },
    { features: [feature({ rollout_enabled: false })] },
    { features: [feature({ entitlement_key: "invented" })] },
    { features: [feature({ missing_capabilities: ["ip:read"] })] },
    { features: [feature({ required_capabilities: [] })] },
    { features: [feature({ blocked_by_incident_id: "incident" })] },
  ])
    assert.throws(
      () => decodeIpAvailability(readiness(changed)),
      ContractError,
    );
});

test("contract reads use CurrentContext rather than creator roles, billing or IP entitlement", async () => {
  const { repository, calls } = setup(
    () => assert.fail("No transport expected"),
    [],
  );
  const availability = await repository.availability();
  assert.deepEqual(availability.contract, { state: "available" });
  assert.equal(availability.ip_docket.state, "unavailable");
  assert.equal((await repository.ipPage()).state, "unavailable");
  assert.deepEqual(calls, []);
});

test("contract list is one bounded page; exact-ID detail uses one encoded GET and same signal", async () => {
  const controller = new AbortController();
  const { repository, calls } = setup(
    (path) =>
      path.startsWith("/api/contracts/?")
        ? {
            company_id: company,
            contracts: [contract({ id: "contract/test" })],
            next_cursor: null,
          }
        : contract({ id: "contract/test" }),
    [],
  );
  await repository.contracts("a+b/c=", controller.signal);
  const result = await repository.detail(
    { kind: "contract", id: "contract/test" },
    { kind: "contract", contractId: "contract/test", cursor: "a+b/c=" },
    controller.signal,
  );
  assert.equal(result.state, "ready");
  if (result.state === "ready") assert.equal(result.record.id, "contract/test");
  assert.deepEqual(
    calls.map((call) => call.path),
    [
      "/api/contracts/?limit=25&cursor=a%2Bb%2Fc%3D",
      "/api/contracts/contract%2Ftest",
    ],
  );
  assert(
    calls.every(
      (call) =>
        !call.init?.method &&
        !call.init?.body &&
        call.init?.signal === controller.signal,
    ),
  );
});

test("oversized/malformed source continuations and cross-type locators fail before transport", async () => {
  const { repository, calls } = setup(() =>
    assert.fail("No transport expected"),
  );
  await assert.rejects(repository.contracts("x".repeat(8001)), ContractError);
  await assert.rejects(repository.ipPage(""), ContractError);
  await assert.rejects(
    repository.detail(contractRef, { ...contractLocator, contractId: "other" }),
    ContractError,
  );
  await assert.rejects(
    repository.detail(ipRef, contractLocator),
    ContractError,
  );
  await assert.rejects(
    repository.detail({ kind: "contract", id: "synthetic-contract" }, locator),
    ContractError,
  );
  await assert.rejects(
    repository.detail(ipRef, { ...locator, docketId: "another-docket" }),
    ContractError,
  );
  await assert.rejects(
    repository.detail(ipRef, { ...locator, applicationId: "" }),
    ContractError,
  );
  await assert.rejects(
    repository.detail(ipRef, {
      ...locator,
      cursor: undefined as unknown as null,
    }),
    ContractError,
  );
  assert.deepEqual(calls, []);
});

test("IP page and detail each refresh the real gate once, use one bounded page and never fan out docket/source requests", async () => {
  const controller = new AbortController();
  const { repository, calls } = setup((path) =>
    path === "/api/ip/readiness" ? readiness() : ipPage(),
  );
  assert.equal(
    (await repository.ipPage(null, controller.signal)).state,
    "ready",
  );
  const detail = await repository.detail(
    ipRef,
    { ...locator, cursor: "a+b/c=" },
    controller.signal,
  );
  assert.equal(detail.state, "ready");
  if (detail.state === "ready")
    assert.equal(detail.record.id, "synthetic-docket");
  assert.deepEqual(
    calls.map((call) => call.path),
    [
      "/api/ip/readiness",
      "/api/ip/portfolio?limit=25",
      "/api/ip/readiness",
      "/api/ip/portfolio?limit=25&cursor=a%2Bb%2Fc%3D",
    ],
  );
  assert(
    calls.every(
      (call) =>
        !call.init?.method &&
        !call.init?.body &&
        call.init?.signal === controller.signal,
    ),
  );
});

test("Calendar IP source rechecks readiness then reads one generic exact-ID summary without portfolio or Matter scans", async () => {
  const controller = new AbortController();
  const { repository, calls } = setup((path) =>
    path === "/api/ip/readiness" ? readiness() : docket({ id: "docket/test" }),
  );
  const result = await repository.detail(
    { kind: "ip_docket", id: "docket/test" },
    undefined,
    controller.signal,
  );
  assert.equal(result.state, "ready");
  if (result.state === "ready") {
    assert.ok("record_type" in result.record);
    assert.equal(result.record.record_type, "patent");
    assert.equal("source_renewal_due_on" in result.record, false);
    assert.equal("application_id" in result.record, false);
  }
  assert.deepEqual(
    calls.map((call) => call.path),
    ["/api/ip/readiness", "/api/ip/dockets/docket%2Ftest/summary"],
  );
  assert(
    calls.every(
      (call) =>
        !call.init?.method &&
        !call.init?.body &&
        call.init?.signal === controller.signal,
    ),
  );
});

test("bare contract source reads and reloads current scalar DTO directly, independently of original page membership", async () => {
  let title = "Before update";
  const { repository, calls } = setup(() => contract({ title }));
  const first = await repository.detail(contractRef);
  title = "Current server title";
  const second = await repository.detail(contractRef, contractLocator);
  assert.equal(first.state, "ready");
  assert.equal(second.state, "ready");
  if (first.state === "ready" && second.state === "ready") {
    assert.equal(
      "title" in first.record && first.record.title,
      "Before update",
    );
    assert.equal(
      "title" in second.record && second.record.title,
      "Current server title",
    );
  }
  assert.deepEqual(
    calls.map((call) => call.path),
    ["/api/contracts/synthetic-contract", "/api/contracts/synthetic-contract"],
  );
});

test("IP locator must match both source identities; moving/invisible records do not trigger automatic continuation", async () => {
  for (const row of [
    ip({ docket_id: "other" }),
    ip({ application_id: "other" }),
  ]) {
    const { repository, calls } = setup((path) =>
      path === "/api/ip/readiness" ? readiness() : ipPage([row], "next"),
    );
    assert.deepEqual(
      await repository.detail(ipRef, locator),
      SOURCE_GAPS.ipMoved,
    );
    assert.equal(calls.length, 2);
  }
});

test("changed IP readiness is not cached; disabled or unentitled module returns no portfolio labels", async () => {
  let enabled = true;
  const { repository, calls } = setup((path) =>
    path === "/api/ip/readiness"
      ? readiness(
          enabled
            ? {}
            : {
                workspace_available: false,
                features: [
                  feature({
                    available: false,
                    reason: "missing_entitlement",
                    entitled: false,
                  }),
                ],
              },
        )
      : ipPage(),
  );
  assert.equal((await repository.detail(ipRef, locator)).state, "ready");
  enabled = false;
  const result = await repository.detail(ipRef, locator);
  assert.equal(result.state, "unavailable");
  assert.equal("record" in result, false);
  assert.deepEqual(
    calls.map((call) => call.path),
    ["/api/ip/readiness", "/api/ip/portfolio?limit=25", "/api/ip/readiness"],
  );
});

test("restricted, offline and invalid-contract outcomes remain distinct and never cause scan/provider retries", async () => {
  for (const status of [401, 403, 404]) {
    const failure = Object.assign(new Error("Synthetic rejection"), { status });
    const { repository, calls } = setup(() => {
      throw failure;
    });
    await assert.rejects(
      repository.detail(contractRef, contractLocator),
      (error) => readFailure(error).kind === "restricted",
    );
    assert.equal(calls.length, 1);
  }
  const { repository, calls } = setup(() => {
    throw new TypeError("Synthetic offline transport");
  });
  await assert.rejects(
    repository.ipPage(),
    (error) => readFailure(error).kind === "offline",
  );
  assert.equal(calls.length, 1);
  const wrong = setup(() => contract({ company_id: "other-tenant" }));
  await assert.rejects(
    wrong.repository.detail(contractRef, contractLocator),
    (error) => readFailure(error).kind === "contract",
  );
  const crossType = setup(() => ip());
  await assert.rejects(
    crossType.repository.detail(contractRef, contractLocator),
    ContractError,
  );
});

test("generic IP summary preserves recorded type and rejects tenant/identity/inactive/type drift", () => {
  for (const record_type of ["trademark", "patent", "design"]) {
    const value = decodeIpDocketSource(
      docket({ record_type }),
      company,
      "synthetic-docket",
    );
    assert.deepEqual(value, { kind: "ip_docket", ...docket({ record_type }) });
  }
  for (const changed of [
    { id: "wrong" },
    { company_id: "foreign" },
    { is_active: false },
    { is_active: "true" },
    { lifecycle_version: -1 },
    { access_policy_version: 0.5 },
    { current_version: 0 },
    { record_type: "" },
    { matter_id: 42 },
    { updated_at: "yesterday" },
    { updated_at: "2026-10-27T01:02:03" },
  ])
    assert.throws(
      () => decodeIpDocketSource(docket(changed), company, "synthetic-docket"),
      ContractError,
    );
  for (const field of Object.keys(docket())) {
    assert.throws(
      () =>
        decodeIpDocketSource(
          { ...docket(), [field]: undefined },
          company,
          "synthetic-docket",
        ),
      ContractError,
    );
  }
});

test("generic IP deep link refuses a changed gate before summary and propagates exact transport/schema failure without retry", async () => {
  let available = true;
  const { repository, calls } = setup((path) =>
    path === "/api/ip/readiness"
      ? readiness(
          available
            ? {}
            : {
                workspace_available: false,
                features: [
                  feature({
                    available: false,
                    entitled: false,
                    reason: "missing_entitlement",
                  }),
                ],
              },
        )
      : docket(),
  );
  assert.equal((await repository.detail(ipRef)).state, "ready");
  available = false;
  assert.equal((await repository.detail(ipRef)).state, "unavailable");
  assert.deepEqual(
    calls.map((call) => call.path),
    [
      "/api/ip/readiness",
      "/api/ip/dockets/synthetic-docket/summary",
      "/api/ip/readiness",
    ],
  );
  for (const value of [
    docket({ id: "wrong" }),
    docket({ company_id: "foreign" }),
    docket({ is_active: false }),
  ]) {
    const invalid = setup((path) =>
      path === "/api/ip/readiness" ? readiness() : value,
    );
    await assert.rejects(invalid.repository.detail(ipRef), ContractError);
    assert.equal(invalid.calls.length, 2);
  }
  const original = new TypeError("Synthetic summary transport failure");
  const failed = setup((path) => {
    if (path === "/api/ip/readiness") return readiness();
    throw original;
  });
  await assert.rejects(
    failed.repository.detail(ipRef),
    (error) => error === original,
  );
  assert.equal(failed.calls.length, 2);
});

// Source composition contracts; actual scroll/back/device rendering remain in
// the separately expanded native plan, not in these source tests.
test("Calendar source callback composes into the originating tab stack and generic IP view without fabricated application IDs", () => {
  const file = ts.createSourceFile(
    "MobileApplication.tsx",
    readFileSync(
      new URL("../application/MobileApplication.tsx", import.meta.url),
      "utf8",
    ),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let calendar: ts.JsxSelfClosingElement | undefined;
  const visit = (node: ts.Node) => {
    if (
      ts.isJsxSelfClosingElement(node) &&
      node.tagName.getText(file) === "CalendarScreen"
    )
      calendar = node;
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.ok(calendar);
  const attribute = calendar.attributes.properties.find(
    (value) =>
      ts.isJsxAttribute(value) && value.name.getText(file) === "openSource",
  );
  assert.ok(
    attribute &&
      ts.isJsxAttribute(attribute) &&
      attribute.initializer &&
      ts.isJsxExpression(attribute.initializer),
  );
  const exprText = attribute.initializer.expression?.getText(file) ?? "";
  assert.match(exprText, /push\(\{\s*type:\s*"contracts-hub",\s*initialContractId:\s*source\.id\s*\}\)/);
  assert.match(exprText, /push\(\{\s*type:\s*"ip-hub",\s*initialDocketId:\s*source\.id\s*\}\)/);
  let list: ts.JsxSelfClosingElement | undefined;
  const findList = (node: ts.Node) => {
    if (
      ts.isJsxSelfClosingElement(node) &&
      node.tagName.getText(file) === "SourceRecordsScreen"
    )
      list = node;
    ts.forEachChild(node, findList);
  };
  findList(file);
  assert.ok(list);
  const attrs = Object.fromEntries(
    list.attributes.properties
      .filter(ts.isJsxAttribute)
      .map((node) => [
        node.name.getText(file),
        node.initializer?.getText(file),
      ]),
  );
  assert.equal(attrs.kind, "{sourceKind}");
  assert.equal(attrs.onKindChange, "{setSourceKind}");
  assert.equal(attrs.active, "{origin === tab && entry === route}");
  assert.equal(attrs.key, "{key}");
  let mapping: ts.Node = list;
  while (!ts.isJsxExpression(mapping)) mapping = mapping.parent;
  assert.match(
    mapping.getText(file),
    /sourceListEntries\(stacks, identity\.company\.id, sourceKind\)/,
  );
  assert.ok(
    list.pos < calendar.pos,
    "Sources instances precede route-specific screens in one stable sibling slot",
  );
  const screen = readFileSync(
    new URL("../application/screens/SourceRecordsScreen.tsx", import.meta.url),
    "utf8",
  );
  assert.match(screen, /repository\.contracts\(cursor, signal\)/);
  assert.match(screen, /"record_type" in result\.record/);
  assert.match(screen, /<IpDocketDetail record=\{result\.record\}/);
  assert.match(
    screen.replace(/\s+/g, " "),
    /no dates are inferred from the Calendar event/,
  );
});

// Execute the list's actual TSX and resource hook, with synthetic native
// primitives and the real repository decoder. This is source-level evidence.
function sourceListHarness(respond: (path: string) => unknown) {
  type Node = { type: unknown; props: Record<string, unknown>; key?: string };
  type Instance = { hooks: unknown[]; index: number };
  type Effect = { deps?: unknown[]; cleanup?: () => void };
  const instances = new Map<string, Instance>();
  const calls: { path: string; signal: AbortSignal }[] = [];
  const opened: unknown[][] = [];
  const kinds: string[] = [];
  let current: Instance;
  let kind: "contract" | "ip_docket" = "contract";
  let active = true;
  type HarnessRoute = {
    type: string;
    instance?: number;
    [key: string]: unknown;
  };
  const stacks: Record<string, HarnessRoute[]> = {
    today: [{ type: "home" }, { type: "source-list", instance: 1 }],
    matters: [{ type: "home" }],
    calendar: [{ type: "home" }],
    work: [{ type: "home" }],
  };
  let tab = "today",
    sequence = 1;
  let nodes: Node[] = [];
  let visible: string[] = [];
  let seen = new Set<string>();
  // Like React, only a changed state value schedules another commit.
  let scheduled = false;
  const layout: (() => void)[] = [];
  const effects: (() => void)[] = [];

  function effect(queue: (() => void)[]) {
    return (setup: () => (() => void) | undefined, deps?: unknown[]) => {
      const instance = current;
      const slot = instance.index++;
      const old = instance.hooks[slot] as Effect | undefined;
      if (
        deps &&
        old?.deps?.length === deps.length &&
        deps.every((value, index) => Object.is(value, old.deps?.[index]))
      )
        return;
      const next: Effect = { deps };
      instance.hooks[slot] = next;
      queue.push(() => {
        old?.cleanup?.();
        next.cleanup = setup();
      });
    };
  }
  const react = {
    useState<T>(initial: T) {
      const instance = current;
      const slot = instance.index++;
      if (!(slot in instance.hooks)) instance.hooks[slot] = initial;
      return [
        instance.hooks[slot] as T,
        (value: T | ((previous: T) => T)) => {
          const previous = instance.hooks[slot] as T;
          instance.hooks[slot] =
            typeof value === "function"
              ? (value as (previous: T) => T)(previous)
              : value;
          if (!Object.is(previous, instance.hooks[slot])) scheduled = true;
        },
      ];
    },
    useRef<T>(value: T) {
      return (current.hooks[current.index++] ??= { current: value });
    },
    useCallback<T>(value: T, deps: unknown[]) {
      const slot = current.index++;
      const old = current.hooks[slot] as
        | { deps: unknown[]; value: T }
        | undefined;
      if (
        old?.deps.length === deps.length &&
        deps.every((item, index) => Object.is(item, old.deps[index]))
      )
        return old.value;
      current.hooks[slot] = { deps, value };
      return value;
    },
    useEffect: effect(effects),
    useLayoutEffect: effect(layout),
  };
  const jsx = (
    type: unknown,
    props: Record<string, unknown>,
    key?: string,
  ): Node => ({ type, props, key });
  const load = (relative: string, bindings: Record<string, unknown>) => {
    const { outputText } = ts.transpileModule(
      readFileSync(new URL(relative, import.meta.url), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      },
    );
    const module = { exports: {} as Record<string, unknown> };
    new Function("require", "module", "exports", outputText)(
      (name: string) => {
        assert.ok(Object.hasOwn(bindings, name), name);
        return bindings[name];
      },
      module,
      module.exports,
    );
    return module.exports;
  };
  const screen = load("../application/screens/SourceRecordsScreen.tsx", {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": { ScrollView: "ScrollView", Text: "Text", View: "View" },
    "../../components/BoundRegister": { formatEnumLabel },
    "../../components/Content": { Fact: "Fact", RecordRow: "RecordRow" },
    "../../components/ContractObligations": {
      ContractObligations: "Obligations",
    },
    "../../components/NativeControls": {
      NativeButton: "NativeButton",
      NativeProgress: "NativeProgress",
      NativeSegments: "NativeSegments",
    },
    "../../components/theme": { styles: {} },
    "../../domain/contracts": { displayDay },
    "../../domain/repository": { readFailure },
    "../../domain/source-records": {
      advanceSourcePage,
      filingPhaseLabel,
      filingPhaseNote,
      formatSourceValue,
      SOURCE_GAPS,
      sourceDateStateLabel,
    },
    "../useResource": load("../application/useResource.ts", {
      react,
      "../domain/repository": { readFailure },
    }),
  }).SourceRecordsScreen;
  const repository = createSourceRecordsRepository(
    async <T>(path: string, init?: RequestInit) => {
      assert.equal(init?.method, undefined);
      assert.ok(init?.signal);
      calls.push({ path, signal: init.signal });
      return respond(path) as T;
    },
    company,
    ["ip:read"],
  );
  function visit(value: unknown, path: string) {
    if (Array.isArray(value))
      value.forEach((item, index) =>
        visit(item, path + "." + (item?.key ?? index)),
      );
    else if (typeof value === "string" || typeof value === "number")
      visible.push(String(value));
    else if (value && typeof value === "object") {
      const node = value as Node;
      if (typeof node.type === "function") {
        const key = path + ":" + node.type.name + ":" + (node.key ?? "");
        let instance = instances.get(key);
        if (!instance) {
          instance = { hooks: [], index: 0 };
          instances.set(key, instance);
        }
        seen.add(key);
        current = instance;
        current.index = 0;
        visit(node.type(node.props), key);
      } else {
        nodes.push(node);
        visit(node.props.children, path + "." + String(node.type));
      }
    }
  }
  const retire = (instance: Instance) => {
    for (const value of instance.hooks)
      (value as Effect | null | undefined)?.cleanup?.();
  };
  // Execute the actual app's Sources JSX fragment. This covers its ownership
  // keys and activation topology as well as the real screen/resource hooks.
  const appFile = ts.createSourceFile(
    "MobileApplication.tsx",
    readFileSync(
      new URL("../application/MobileApplication.tsx", import.meta.url),
      "utf8",
    ),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let sourceNode: ts.Node | undefined;
  const findSource = (node: ts.Node) => {
    if (
      ts.isJsxSelfClosingElement(node) &&
      node.tagName.getText(appFile) === "SourceRecordsScreen"
    )
      sourceNode = node;
    ts.forEachChild(node, findSource);
  };
  findSource(appFile);
  assert.ok(sourceNode);
  while (!ts.isJsxExpression(sourceNode)) {
    sourceNode = sourceNode.parent;
    assert.ok(sourceNode);
  }
  const expression = sourceNode.expression;
  assert.ok(expression);
  const fragment = ts.transpileModule(
    `export function render({SourceRecordsScreen,stacks,stack,route,tab,identity,sourceKind,sources,setSourceKind,push,sourceListEntries}:any){return (${expression.getText(appFile)});}`,
    {
      fileName: "fragment.tsx",
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
  const compiled = { exports: {} as { render?: (value: unknown) => unknown } };
  new Function("require", "module", "exports", fragment)(
    (name: string) => {
      assert.equal(name, "react/jsx-runtime");
      return { jsx, jsxs: jsx };
    },
    compiled,
    compiled.exports,
  );
  assert.ok(compiled.exports.render);
  function render() {
    scheduled = false;
    nodes = [];
    visible = [];
    seen = new Set();
    const stack = stacks[tab];
    visit(
      compiled.exports.render!({
        SourceRecordsScreen: screen,
        stacks,
        stack,
        route: active ? stack.at(-1) : { type: "source" },
        tab,
        identity: { company: { id: company } },
        sourceKind: kind,
        sources: repository,
        setSourceKind(value: typeof kind) {
          kinds.push(value);
          kind = value;
        },
        push(value: HarnessRoute) {
          if (value.type === "source")
            opened.push(
              value.locator === undefined
                ? [value.source]
                : [value.source, value.locator],
            );
        },
        sourceListEntries,
      }),
      "root",
    );
    for (const [key, instance] of instances) {
      if (seen.has(key)) continue;
      retire(instance);
      instances.delete(key);
    }
    layout.splice(0).forEach((setup) => setup());
    effects.splice(0).forEach((setup) => setup());
  }
  return {
    render,
    async settle() {
      render();
      await new Promise<void>((resolve) => setImmediate(resolve));
      render();
    },
    control(testID: string) {
      const matches = nodes.filter((node) => node.props.testID === testID);
      assert.equal(matches.length, 1, testID);
      return matches[0].props.onPress as () => void;
    },
    choose() {
      const picker = nodes.find((node) => node.type === "NativeSegments");
      assert.ok(picker);
      return picker.props.onChange as (value: typeof kind) => void;
    },
    setActive(value: boolean) {
      active = value;
    },
    pushAccount() {
      stacks[tab].push({ type: "account" });
    },
    pushSources() {
      stacks[tab].push({ type: "source-list", instance: ++sequence });
    },
    popRoute() {
      assert.ok(stacks[tab].length > 1);
      stacks[tab].pop();
    },
    switchTab(value: string) {
      assert.ok(stacks[value]);
      tab = value;
    },
    scheduled: () => scheduled,
    text: () => visible.join(" "),
    has: (testID: string) => nodes.some((node) => node.props.testID === testID),
    calls,
    opened,
    kinds,
    unmount() {
      for (const instance of instances.values()) retire(instance);
      instances.clear();
    },
  };
}

function readSourceCursor(path: string) {
  return new URL(path, "https://caseops.invalid").searchParams.get("cursor");
}

function numberedContractPage(path: string) {
  const cursor = readSourceCursor(path);
  const page = cursor === null ? 1 : Number(cursor);
  return {
    company_id: company,
    contracts: [
      contract({ id: `contract-${page}`, title: `Contract ${page}` }),
    ],
    next_cursor: page === 3 ? null : String(page + 1),
  };
}

test("a retained Sources Next cannot rewind a later contract page", async (t) => {
  const app = sourceListHarness(numberedContractPage);
  t.after(app.unmount);
  await app.settle();
  const firstNext = app.control("source-next-page");
  firstNext();
  firstNext();
  await app.settle();
  assert.match(app.text(), /Page +2/);
  app.control("source-next-page")();
  await app.settle();
  assert.match(app.text(), /Page +3/);
  firstNext();
  await app.settle();
  assert.match(app.text(), /Page +3/);
  assert.deepEqual(
    app.calls.map(({ path }) => path),
    [
      "/api/contracts/?limit=25",
      "/api/contracts/?limit=25&cursor=2",
      "/api/contracts/?limit=25&cursor=3",
    ],
  );
});

test("Sources refresh retires the displayed rows before a permission refusal", async (t) => {
  let denied = false;
  const app = sourceListHarness((path) => {
    if (denied)
      throw Object.assign(new Error("Synthetic denied"), { status: 403 });
    return numberedContractPage(path);
  });
  t.after(app.unmount);
  await app.settle();
  const retainedRow = app.control("source-row-contract-contract-1");
  const retainedNext = app.control("source-next-page");
  denied = true;
  app.control("source-reload")();
  retainedRow();
  retainedNext();
  await app.settle();
  retainedRow();
  assert.deepEqual(app.opened, []);
  assert.doesNotMatch(app.text(), /Page +[12]/);
  assert.equal(app.has("source-row-contract-contract-1"), false);
  assert.match(app.text(), /Not available to this account/);
  assert.equal(app.calls[0].signal.aborted, true);
  assert.deepEqual(
    app.calls.map(({ path }) => path),
    ["/api/contracts/?limit=25", "/api/contracts/?limit=25"],
  );
});

test("Sources retires held type and IP row controls and opens the exact admitted source once", async (t) => {
  const app = sourceListHarness((path) => {
    if (path === "/api/ip/readiness") return readiness();
    if (!path.startsWith("/api/ip/portfolio?"))
      return numberedContractPage(path);
    const cursor = readSourceCursor(path);
    return cursor === null
      ? ipPage(
          [ip({ docket_id: "docket-1", application_id: "application-1" })],
          "opaque/+=",
        )
      : ipPage([
          ip({ docket_id: "docket-2", application_id: "application-2" }),
        ]);
  });
  t.after(app.unmount);
  await app.settle();
  const firstKind = app.choose();
  const retiredContract = app.control("source-row-contract-contract-1");
  const retiredNext = app.control("source-next-page");
  const retiredReload = app.control("source-reload");
  firstKind("ip_docket");
  firstKind("ip_docket");
  retiredContract();
  // Held list actions only touch the contract list this commit unmounts.
  retiredNext();
  retiredReload();
  await app.settle();
  const next = app.control("source-next-page");
  next();
  next();
  await app.settle();
  firstKind("contract");
  const open = app.control("source-row-ip_docket-docket-2-application-2");
  open();
  open();
  app.setActive(false);
  await app.settle();
  open();
  assert.deepEqual(app.kinds, ["ip_docket"]);
  assert.deepEqual(app.opened, [
    [
      { kind: "ip_docket", id: "docket-2" },
      {
        kind: "ip_docket",
        docketId: "docket-2",
        applicationId: "application-2",
        cursor: "opaque/+=",
      },
    ],
  ]);
  assert.deepEqual(
    app.calls.map(({ path }) => path),
    [
      "/api/contracts/?limit=25",
      "/api/ip/readiness",
      "/api/ip/portfolio?limit=25",
      "/api/ip/readiness",
      "/api/ip/portfolio?limit=25&cursor=opaque%2F%2B%3D",
    ],
  );
});

test("a Sources action that changes nothing still commits, so its fresh controls are admitted", async (t) => {
  const app = sourceListHarness(numberedContractPage);
  t.after(app.unmount);
  await app.settle();
  assert.equal(app.scheduled(), false);
  // The harness parent records the open without navigating, like a declined
  // navigation: nothing else would re-render the screen.
  const retained = app.control("source-row-contract-contract-1");
  retained();
  retained();
  assert.equal(app.opened.length, 1);
  assert.equal(app.scheduled(), true);
  app.render();
  app.control("source-row-contract-contract-1")();
  retained();
  assert.equal(app.opened.length, 2);
  app.render();
  app.control("source-next-page")();
  await app.settle();
  assert.match(app.text(), /Page +2/);
  assert.deepEqual(
    app.calls.map(({ path }) => path),
    ["/api/contracts/?limit=25", "/api/contracts/?limit=25&cursor=2"],
  );
});

test("Sources reaches and opens the exact older application beyond 100 pages", async (t) => {
  const pageCount = 101;
  const pageSize = 25;
  const cursorFor = (page: number) => `page-${page}/+=`;
  const app = sourceListHarness((path) => {
    if (path === "/api/ip/readiness") return readiness();
    if (path.startsWith("/api/contracts/?")) return numberedContractPage(path);
    const url = new URL(path, "https://caseops.invalid");
    assert.equal(url.pathname, "/api/ip/portfolio");
    assert.equal(url.searchParams.get("limit"), String(pageSize));
    const cursor = readSourceCursor(path);
    const page =
      cursor === null ? 1 : Number(/^page-(\d+)\/\+=$/.exec(cursor)?.[1]);
    assert.ok(page >= 1 && page <= pageCount);
    return ipPage(
      Array.from({ length: pageSize }, (_, offset) => {
        const n = (page - 1) * pageSize + offset + 1;
        return ip({
          docket_id: `docket-${n}`,
          application_id: `application-${n}`,
        });
      }),
      page < pageCount ? cursorFor(page + 1) : null,
    );
  });
  t.after(app.unmount);
  await app.settle();
  app.choose()("ip_docket");
  await app.settle();
  for (let page = 1; page < pageCount; page++) {
    assert.match(app.text(), new RegExp(`Page +${page}$`));
    app.control("source-next-page")();
    await app.settle();
  }

  assert.match(app.text(), /Page +101$/);
  assert.equal(app.has("source-next-page"), false);
  assert.equal(app.has("source-first-page"), true);
  assert.equal(
    app.has("source-row-ip_docket-docket-2500-application-2500"),
    false,
  );
  app.control("source-row-ip_docket-docket-2525-application-2525")();
  assert.deepEqual(app.opened, [
    [
      { kind: "ip_docket", id: "docket-2525" },
      {
        kind: "ip_docket",
        docketId: "docket-2525",
        applicationId: "application-2525",
        cursor: cursorFor(pageCount),
      },
    ],
  ]);
  const expected = ["/api/contracts/?limit=25"];
  for (let page = 1; page <= pageCount; page++) {
    const query = new URLSearchParams({ limit: String(pageSize) });
    if (page > 1) query.set("cursor", cursorFor(page));
    expected.push("/api/ip/readiness", `/api/ip/portfolio?${query}`);
  }
  assert.deepEqual(
    app.calls.map(({ path }) => path),
    expected,
  );
});

test("Sources detail suspension retains page cursor but remounts an authorized list without cached rows", async (t) => {
  const app = sourceListHarness(numberedContractPage);
  t.after(app.unmount);
  await app.settle();
  app.control("source-next-page")();
  await app.settle();
  assert.equal(app.has("source-row-contract-contract-2"), true);
  app.control("source-row-contract-contract-2")();
  assert.equal(app.opened.length, 1);
  const retired = [
    "source-next-page",
    "source-first-page",
    "source-reload",
    "source-row-contract-contract-2",
  ].map((id) => app.control(id));
  app.setActive(false);
  app.render();
  assert.equal(app.text(), "");
  assert.equal(app.calls.at(-1)!.signal.aborted, true);
  for (const action of retired) action();
  app.setActive(true);
  app.render();
  assert.equal(app.has("source-row-contract-contract-2"), false);
  await app.settle();
  assert.match(app.text(), /Page +2/);
  assert.equal(app.has("source-row-contract-contract-2"), true);
  assert.deepEqual(
    app.calls.map(({ path }) => readSourceCursor(path)),
    [null, "2", "2"],
  );
});

test("Sources Back hides a revoked page and ignores completion from its unmounted reader", async (t) => {
  let resolve: (value: unknown) => void = () => {};
  let mode = "ready";
  const app = sourceListHarness((path) => {
    if (mode === "denied")
      throw Object.assign(new Error("Synthetic denied"), { status: 403 });
    if (mode === "pending")
      return new Promise((done) => {
        resolve = done;
      });
    return numberedContractPage(path);
  });
  t.after(app.unmount);
  await app.settle();
  mode = "pending";
  app.control("source-next-page")();
  app.render();
  assert.equal(app.has("source-row-contract-contract-1"), false);
  app.setActive(false);
  app.render();
  assert.equal(app.calls.at(-1)!.signal.aborted, true);
  mode = "denied";
  app.setActive(true);
  app.render();
  assert.equal(app.has("source-row-contract-contract-1"), false);
  resolve(numberedContractPage("/api/contracts/?cursor=2"));
  await app.settle();
  assert.match(app.text(), /Not available to this account/);
  assert.doesNotMatch(app.text(), /Page +[12]/);
  assert.equal(app.has("source-row-contract-contract-2"), false);
  assert.deepEqual(
    app.calls.map(({ path }) => readSourceCursor(path)),
    [null, "2", "2"],
  );
});
test("Sources kind changes and pop/reopen discard the retained page history", async (t) => {
  const app = sourceListHarness((path) =>
    path === "/api/ip/readiness"
      ? readiness()
      : path.startsWith("/api/ip/portfolio?")
        ? ipPage([])
        : numberedContractPage(path),
  );
  t.after(app.unmount);
  await app.settle();
  app.control("source-next-page")();
  await app.settle();
  assert.match(app.text(), /Page +2/);
  app.choose()("ip_docket");
  await app.settle();
  assert.match(app.text(), /Page +1/);
  app.choose()("contract");
  await app.settle();
  assert.match(app.text(), /Page +1/);
  app.control("source-next-page")();
  await app.settle();
  app.unmount();
  await app.settle();
  assert.match(app.text(), /Page +1/);
});

test("actual app gives a nested Sources entry a fresh cursor and restores the older list on Back", async (t) => {
  const app = sourceListHarness(numberedContractPage);
  t.after(app.unmount);
  await app.settle();
  app.control("source-next-page")();
  await app.settle();
  assert.match(app.text(), /Page +2/);
  const retired = app.control("source-next-page");
  app.pushAccount();
  app.render();
  assert.equal(app.text(), "");
  const before = app.calls.length;
  retired();
  app.render();
  assert.equal(app.calls.length, before);
  app.pushSources();
  await app.settle();
  assert.match(app.text(), /Page +1/);
  app.popRoute();
  app.render();
  app.popRoute();
  app.render();
  assert.equal(app.has("source-row-contract-contract-2"), false);
  await app.settle();
  assert.match(app.text(), /Page +2/);
  assert.deepEqual(
    app.calls.map(({ path }) => readSourceCursor(path)),
    [null, "2", null, "2"],
  );
});
test("actual app keeps independent Sources cursors across tabs without inactive reader requests", async (t) => {
  const app = sourceListHarness(numberedContractPage);
  t.after(app.unmount);
  await app.settle();
  app.control("source-next-page")();
  await app.settle();
  app.switchTab("matters");
  app.pushSources();
  await app.settle();
  assert.match(app.text(), /Page +1/);
  app.control("source-next-page")();
  await app.settle();
  app.control("source-next-page")();
  await app.settle();
  assert.match(app.text(), /Page +3/);
  const old = app.control("source-first-page");
  app.switchTab("today");
  await app.settle();
  assert.match(app.text(), /Page +2/);
  const reads = app.calls.length;
  old();
  app.render();
  assert.equal(app.calls.length, reads);
  app.switchTab("matters");
  await app.settle();
  assert.match(app.text(), /Page +3/);
  assert.deepEqual(
    app.calls.map(({ path }) => readSourceCursor(path)),
    [null, "2", null, "2", "3", "2", "3"],
  );
});
test("actual app replaces a popped Sources entry at the same stack index within one commit", async (t) => {
  const app = sourceListHarness(numberedContractPage);
  t.after(app.unmount);
  await app.settle();
  app.control("source-next-page")();
  await app.settle();
  const retired = app.control("source-first-page");
  app.popRoute();
  app.pushSources();
  app.render();
  retired();
  assert.equal(app.has("source-row-contract-contract-2"), false);
  await app.settle();
  assert.match(app.text(), /Page +1/);
  assert.deepEqual(
    app.calls.map(({ path }) => readSourceCursor(path)),
    [null, "2", null],
  );
});

test("Sources navigation descriptors bind each exact instance, company, kind and originating tab", () => {
  const a = { type: "source-list", instance: 1 },
    b = { type: "source-list", instance: 2 },
    c = { type: "source-list", instance: 3 };
  const stacks = {
    today: [{ type: "home" }, a, { type: "account" }, b],
    matters: [{ type: "home" }, c],
  };
  const entries = sourceListEntries(stacks, "company-a", "contract");
  assert.deepEqual(
    entries.map((x) => [x.entry, x.origin]),
    [
      [a, "today"],
      [b, "today"],
      [c, "matters"],
    ],
  );
  assert.equal(new Set(entries.map((x) => x.key)).size, 3);
  for (const [company, kind] of [
    ["company-b", "contract"],
    ["company-a", "ip_docket"],
  ])
    assert.equal(
      entries.some((x) =>
        sourceListEntries(stacks, company, kind).some((y) => x.key === y.key),
      ),
      false,
    );
  for (const instance of [
    undefined,
    0,
    -1,
    1.5,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ])
    assert.throws(() =>
      sourceListEntries(
        { today: [{ type: "source-list", instance }] },
        "company-a",
        "contract",
      ),
    );
  assert.throws(() =>
    sourceListEntries({ today: [a, a] }, "company-a", "contract"),
  );
});
test("actual Sources mapping never adopts a former reader's late result into a newer navigation entry", async (t) => {
  let mode = "ready",
    resolve: (value: unknown) => void = () => {};
  const app = sourceListHarness((path) =>
    mode === "pending"
      ? new Promise((done) => {
          resolve = done;
        })
      : numberedContractPage(path),
  );
  t.after(app.unmount);
  await app.settle();
  app.control("source-next-page")();
  await app.settle();
  mode = "pending";
  app.control("source-reload")();
  app.render();
  const obsolete = app.calls.at(-1)!;
  app.pushAccount();
  app.render();
  assert.equal(obsolete.signal.aborted, true);
  mode = "ready";
  app.pushSources();
  await app.settle();
  assert.match(app.text(), /Page +1/);
  resolve(numberedContractPage("/api/contracts/?cursor=2"));
  await app.settle();
  assert.match(app.text(), /Page +1/);
  assert.equal(app.has("source-row-contract-contract-2"), false);
  app.popRoute();
  app.render();
  app.popRoute();
  await app.settle();
  assert.match(app.text(), /Page +2/);
});

test("actual Sources entry callback allocates a fresh instance before each batched push", () => {
  const file = ts.createSourceFile(
    "MobileApplication.tsx",
    readFileSync(
      new URL("../application/MobileApplication.tsx", import.meta.url),
      "utf8",
    ),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let callback: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(file) === "openSourceList"
    )
      callback = node.initializer;
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.ok(callback);
  const instance = { current: 0 },
    created: { type: string; instance: number }[] = [];
  const invoke = new Function(
    "sourceListInstance",
    "push",
    `return (${callback.getText(file)})`,
  )(instance, (route: { type: string; instance: number }) =>
    created.push(route),
  ) as () => void;
  invoke();
  invoke();
  assert.deepEqual(created, [
    { type: "source-list", instance: 1 },
    { type: "source-list", instance: 2 },
  ]);
  assert.equal(
    new Set(
      sourceListEntries({ today: created }, company, "contract").map(
        (x) => x.key,
      ),
    ).size,
    2,
  );
  const declined = { current: 0 },
    accepted: { type: string; instance: number }[] = [];
  let allow = false;
  const conditional = new Function(
    "sourceListInstance",
    "push",
    `return (${callback.getText(file)})`,
  )(declined, (route: { type: string; instance: number }) => {
    if (allow) accepted.push(route);
  }) as () => void;
  conditional();
  allow = true;
  conditional();
  assert.equal(declined.current, 2);
  assert.deepEqual(accepted, [{ type: "source-list", instance: 2 }]);
  instance.current = Number.MAX_SAFE_INTEGER;
  invoke();
  assert.equal(created.length, 2);
  assert.equal(instance.current, Number.MAX_SAFE_INTEGER);
});
