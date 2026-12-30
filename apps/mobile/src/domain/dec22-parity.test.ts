import assert from "node:assert/strict";
import { test } from "node:test";
import { checkedApiPath } from "../network/http.ts";
import {
  createDec22ParityRepository,
  filterAssistantSuggestions,
  formatPortfolioReportCsv,
  isPlaceholderEmail,
  meaningfulTextError,
  sanitizeDirectoryEmail,
  validateRelatedMattersSearchInput,
  validateVcMeetingUrl,
  validateWorkflowTemplateInput,
  workflowStepIdError,
} from "./dec22-parity.ts";
import { decodeQuickRecord, quickDefaults, quickPayload } from "./quick-work.ts";
import { createMockMobileApi, TEST_MATTER_ID } from "../../test-support/mock-api.ts";

test("Dec 21-22 validators enforce strict VC URLs, meaningful text, workflow step IDs, and suggestion filtering", () => {
  assert.equal(validateVcMeetingUrl(""), null);
  assert.equal(validateVcMeetingUrl("https://delhihighcourt.webex.com/meet/court4"), null);
  assert.match(validateVcMeetingUrl("http://insecure.example.com/vc") ?? "", /https:\/\//i);
  assert.match(validateVcMeetingUrl("javascript:alert(1)") ?? "", /https:\/\//i);
  assert.match(validateVcMeetingUrl("https://bad url with spaces") ?? "", /spaces|valid/i);

  assert.equal(meaningfulTextError("Delhi High Court", "Title"), null);
  assert.match(meaningfulTextError("a", "Title", 2) ?? "", /at least 2/i);
  assert.match(meaningfulTextError("---!!!---", "Title", 2) ?? "", /descriptive words/i);

  assert.equal(workflowStepIdError("draft_notice_1"), null);
  assert.match(workflowStepIdError("1bad") ?? "", /start with a letter/i);
  assert.match(workflowStepIdError("Bad Step") ?? "", /letters, digits/i);

  // Workflow template validation (BUG-08)
  assert.equal(
    validateWorkflowTemplateInput({
      name: "Notice Review Flow",
      description: "Validates notices and checks statutory limitation dates.",
      steps: [
        { step_id: "ingest", title: "Ingest notice", description: "Read notice PDF" },
        { step_id: "review", title: "Review citations" },
      ],
    }),
    null,
  );
  assert.match(
    validateWorkflowTemplateInput({
      name: "!!!",
      description: "Valid description here",
      steps: [{ step_id: "step_one", title: "Step one" }],
    }) ?? "",
    /descriptive words/i,
  );
  assert.match(
    validateWorkflowTemplateInput({
      name: "Valid Flow",
      description: "Valid description here",
      steps: [{ step_id: "123bad", title: "Step one" }],
    }) ?? "",
    /start with a letter/i,
  );
  assert.match(
    validateWorkflowTemplateInput({
      name: "Valid Flow",
      description: "Valid description here",
      steps: [{ step_id: "s1", title: "Step one", description: "???" }],
    }) ?? "",
    /descriptive words/i,
  );
  assert.match(
    validateWorkflowTemplateInput({
      name: "Valid Flow",
      description: "Valid description here",
      steps: [
        { step_id: "dup", title: "Step one" },
        { step_id: "dup", title: "Step two" },
      ],
    }) ?? "",
    /duplicate/i,
  );

  // Assistant suggested search filter (BUG-001)
  const filtered = filterAssistantSuggestions([
    "  ",
    "11111111-1111-4111-8111-111111111111",
    "Try to search verified legal sources or narrow the workspace scope.",
    "What is the limitation period under Section 138 NI Act?",
    "What is the limitation period under Section 138 NI Act?",
    "Summarize the interim stay order",
  ]);
  assert.deepEqual(filtered, [
    "What is the limitation period under Section 138 NI Act?",
    "Summarize the interim stay order",
  ]);
});

test("formatPortfolioReportCsv neutralizes spreadsheet formulas and escapes quotes/commas", () => {
  const csv = formatPortfolioReportCsv(
    [
      { key: "matter_code", label: "Matter Code" },
      { key: "title", label: "Title" },
    ],
    [
      { matter_code: "=CMD|' /C calc'!A0", title: 'Acme, "Pvt." Ltd.' },
      { matter_code: "+SUM(A1:A2)", title: "@Formula" },
      { matter_code: "-100", title: "\tTabbed" },
    ],
  );
  const lines = csv.split("\n");
  assert.equal(lines[0], "Matter Code,Title");
  assert.equal(lines[1], `'=CMD|' /C calc'!A0,"Acme, ""Pvt."" Ltd."`);
  assert.equal(lines[2], "'+SUM(A1:A2),'@Formula");
  assert.equal(lines[3], "'-100,'\tTabbed");
});

test("createDec22ParityRepository calls exact backend routes and decodes all 9 endpoint families", async () => {
  const api = createMockMobileApi();
  const dec22 = api.dec22Parity;

  // 1. Court Cards
  const cards = await dec22.listCourtCards();
  assert.equal(cards.cards.length, 1);
  assert.equal(cards.cards[0].pending_count, 8);
  const createdCard = await dec22.createCourtCard({
    title: "Bombay HC IP",
    court_name: "Bombay High Court",
    forum_level: "high_court",
  });
  assert.equal(createdCard.id, "cc-1");
  await dec22.updateCourtCard("cc-1", { title: "Updated Card" });
  await dec22.deleteCourtCard("cc-1");

  // 2. Active Alerts & Party Rules
  const alerts = await dec22.listActiveAlerts({ limit: 10, read_state: "unread", event_type: "new_order" });
  assert.equal(alerts.unread_count, 1);
  assert.equal(alerts.alerts[0].id, "alert-1");
  const act = await dec22.actOnActiveAlert("alert-1", { action: "acknowledge" });
  assert.equal(act.is_read, true);
  const rules = await dec22.listAlertPartyRules();
  assert.equal(rules.length, 1);
  const createdRule = await dec22.createAlertPartyRule({
    rule_kind: "alias",
    canonical_party: "Acme Infra Ltd.",
    alias_name: "Acme Infrastructure",
  });
  assert.equal(createdRule.id, "pr-1");
  await dec22.deleteAlertPartyRule("pr-1");

  // 3. Court Registry & Related Matters Search + Import
  const registry = await dec22.getCourtRegistry({ forum_hierarchy: "high_court", state: "Delhi" });
  assert.equal(registry.courts[0].court_name, "Delhi High Court");
  const rel = await dec22.searchRelatedMatters({ q: "Acme", forum_hierarchy: "high_court" });
  assert.equal(rel.indian_court_records.length, 1);
  assert.equal(rel.requires_manual_portal, true);
  const imported = await dec22.importExternalCase({
    title: "Acme Infra Ltd. v. Metro Rail Corp",
    court_name: "Delhi High Court",
    cnr_number: "DLHC010077772025",
  });
  assert.equal(imported.outcome, "imported");

  // 4. Portfolio Report
  const cols = await dec22.getPortfolioReportColumns();
  assert.ok(cols.selected_columns.includes("matter_code"));
  await dec22.updatePortfolioReportColumns(["matter_code", "title"]);
  const preview = await dec22.previewPortfolioReport({ selected_columns: ["matter_code", "title"] });
  assert.equal(preview.total_rows, 1);

  // 5. VC Directory, Resolve, List, Save
  const dir = await dec22.getVcDirectory("Delhi High Court");
  assert.equal(dir.suggested_url, "https://delhihighcourt.webex.com/meet/court4");
  const resolved = await dec22.resolveVcLink({ court_name: "Delhi High Court", courtroom_number: "Court 4" });
  assert.equal(resolved.verification_status, "verified");
  const vcList = await dec22.listVcLinks("Delhi High Court");
  assert.equal(vcList.length, 1);
  const savedVc = await dec22.saveVcLink({
    court_name: "Delhi High Court",
    meeting_url: "https://delhihighcourt.webex.com/meet/court4",
    verified: true,
  });
  assert.equal(savedVc.id, "vcl-1");

  // 6. Cause List Row Notes & Official Cause Lists
  const savedRow = await dec22.saveCauseListRowNote({
    source: "hearings",
    source_ref: "hr-1",
    court_number: "Court 4",
    item_number: "12",
    hearing_notes: "Carry original stay compilation.",
  });
  assert.equal(savedRow.saved, true);
  const snaps = await dec22.listOfficialCauseLists({ date_from: "2026-12-23", include_history: true });
  assert.equal(snaps.length, 1);
  const synced = await dec22.syncOfficialCauseList({
    court_name: "Delhi High Court",
    listing_date: "2026-12-23",
  });
  assert.equal(synced.connector_status, "manual_portal_required");
  const ingested = await dec22.ingestOfficialCauseList({
    court_name: "Delhi High Court",
    listing_date: "2026-12-23",
    entries: [{ case_number: "CS(COMM) 412/2026", court_number: "Court 4", item_number: "12" }],
  });
  assert.equal(ingested.version_number, 1);
  const overridden = await dec22.overrideOfficialCauseListEntry("oce-1", {
    court_number: "Court 5",
    item_number: "14",
  });
  assert.deepEqual(overridden.manual_override_fields, ["item_number", "court_number"]);

  // 7. eCourts Matter Lookup & Bulk Order Import
  const lookedUp = await dec22.lookupMatterEcourts({ cnr_number: "DLHC010012342026" });
  assert.equal(lookedUp.found, true);
  assert.equal(lookedUp.court_forum_number, "Court 4");
  const bulkPrev = await dec22.previewBulkOrderImport("bm-1");
  assert.equal(bulkPrev.available_count, 2);
  const bulkJob = await dec22.startBulkOrderImport("bm-1");
  assert.equal(bulkJob.failed_files, 1);
  const bulkStatus = await dec22.getBulkOrderImportJob("bm-1", bulkJob.id);
  assert.equal(bulkStatus.id, bulkJob.id);
  const retried = await dec22.retryFailedBulkOrderImport("bm-1", bulkJob.id);
  assert.equal(retried.id, bulkJob.id);

  // 8. Invoice Notifications
  const invLogs = await dec22.listInvoiceNotifications(TEST_MATTER_ID, "inv-1");
  assert.equal(invLogs.length, 1);
  assert.equal(invLogs[0].has_pdf_attachment, true);

  // 9. Outside Counsel Combined Directory & Import
  const ocSearch = await dec22.searchOutsideCounselDirectory({ q: "Mumbai" });
  assert.equal(ocSearch.external_suggestions.length, 1);
  const ocImported = await dec22.importAndAssignOutsideCounsel({
    name: "Adv. Vikramaditya Rao",
    matter_id: TEST_MATTER_ID,
  });
  assert.equal(ocImported.assigned_to_matter, true);
});

test("quick-work hearing VC rules auto-promote unknown -> virtual and reject meeting_url on physical hearings", () => {
  // Reject meeting_url on physical mode
  assert.throws(
    () =>
      quickPayload(
        "hearing",
        {
          ...quickDefaults("hearing"),
          forum_name: "Delhi High Court",
          purpose: "Stay Hearing",
          hearing_on: "2026-12-28",
          hearing_mode: "physical",
          meeting_url: "https://delhihighcourt.webex.com/meet/court4",
        },
        null,
      ),
    /meeting_url|physical|hearing/i,
  );

  // Auto-promote unknown -> virtual when meeting_url is set
  const payload = quickPayload(
    "hearing",
    {
      ...quickDefaults("hearing"),
      forum_name: "Delhi High Court",
      purpose: "Stay Hearing",
      hearing_on: "2026-12-28",
      hearing_mode: "unknown",
      meeting_url: "https://delhihighcourt.webex.com/meet/court4",
      court_number: "Court 4",
      item_number: "12",
      cause_list_notes: "Join early",
    },
    null,
  );
  assert.equal(payload.hearing_mode, "virtual");
  assert.equal(payload.meeting_url, "https://delhihighcourt.webex.com/meet/court4");
  assert.equal(payload.court_number, "Court 4");
  assert.equal(payload.item_number, "12");
  assert.equal(payload.cause_list_notes, "Join early");

  // Decode round-trip
  const decoded = decodeQuickRecord(
    {
      id: "22222222-2222-4222-8222-222222222222",
      matter_id: TEST_MATTER_ID,
      cancelled_by_matter_disposal: false,
      immutable_lifecycle_history: false,
      updated_at: "2026-12-22T10:00:00Z",
      forum_name: "Delhi High Court",
      judge_name: null,
      purpose: "Stay Hearing",
      hearing_on: "2026-12-28",
      status: "scheduled",
      outcome_note: null,
      time_status: "time_not_published",
      hearing_time: null,
      session_label: null,
      timezone: "Asia/Kolkata",
      hearing_mode: "virtual",
      location_text: null,
      meeting_url: "https://delhihighcourt.webex.com/meet/court4",
      court_number: "Court 4",
      item_number: "12",
      cause_list_notes: "Join early",
      reminder_policy: { critical: false, channels: [] },
    },
    "hearing",
    TEST_MATTER_ID,
  );
  assert.equal(decoded.fields.hearing_mode, "virtual");
  assert.equal(decoded.fields.court_number, "Court 4");
  assert.equal(decoded.fields.item_number, "12");
  assert.equal(decoded.fields.cause_list_notes, "Join early");
});

test("native mobile transport fence continues blocking /api/platform-admin and /api/platform-console routes", () => {
  assert.throws(() => checkedApiPath("/api/platform-admin/trials"), /platform realm/i);
  assert.throws(() => checkedApiPath("/api/platform-console/trials"), /platform realm/i);
  assert.throws(() => checkedApiPath("/api/portal/intake"), /platform realm/i);
  assert.equal(checkedApiPath("/api/matters/active-alerts"), "/api/matters/active-alerts");
});

test("dec22-parity validators and repository decoders cover sparse payloads, fallbacks, all optional query filters, and ContractError branches", async () => {
  // Additional validator edge cases
  assert.match(validateVcMeetingUrl("https://example.com/" + "a".repeat(2050)) ?? "", /too long/i);
  assert.match(validateVcMeetingUrl("https://user:pass@meet.example.com/room") ?? "", /credentials/i);
  assert.match(validateVcMeetingUrl("https://localhost/room") ?? "", /public/i);
  assert.match(validateVcMeetingUrl("https://intranet.local/room") ?? "", /public/i);
  assert.match(validateVcMeetingUrl("https://singlehost/room") ?? "", /public/i);

  assert.match(meaningfulTextError("   ", "Name") ?? "", /required/i);
  assert.equal(meaningfulTextError("# Heading\n- Valid bullet text", "Body", 5, true), null);
  assert.match(meaningfulTextError("# 123\n- ---", "Body", 3, true) ?? "", /descriptive words/i);
  assert.match(workflowStepIdError("   ") ?? "", /required/i);

  assert.match(
    validateWorkflowTemplateInput({ name: "Valid Name", description: "12345", steps: [{ step_id: "s1", title: "Step" }] }) ?? "",
    /descriptive words/i,
  );
  assert.match(
    validateWorkflowTemplateInput({ name: "Valid Name", description: "Valid description", steps: [] }) ?? "",
    /at least one/i,
  );
  assert.match(
    validateWorkflowTemplateInput({ name: "Valid Name", description: "Valid description", steps: [{ step_id: "s1", title: "!!" }] }) ?? "",
    /descriptive words/i,
  );
  assert.deepEqual(
    filterAssistantSuggestions([null as unknown as string, "Valid query", "valid query"]),
    ["Valid query"],
  );
  assert.equal(
    formatPortfolioReportCsv([{ key: "a", label: "A" }], [{}]),
    "A\n",
  );

  // Sparse/minimal backend responses testing every ?? fallback and non-array/non-object branch
  const requestedUrls: string[] = [];
  const sparseReq = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    requestedUrls.push(`${init?.method ?? "GET"} ${path}`);
    if (path === "/api/matters/court-cards" && !init?.method) {
      return {
        cards: [{ id: "c1", title: "Sparse Card" }],
        available_courts: null,
      } as T;
    }
    if (path === "/api/matters/court-cards" && init?.method === "POST") {
      return { id: "c2", title: "Created Sparse" } as T;
    }
    if (path.startsWith("/api/matters/active-alerts/party-rules")) {
      if (init?.method === "POST") {
        return { id: "r1", canonical_party: "Party", alias_name: "Alias" } as T;
      }
      return { rules: [{ id: "r1", canonical_party: "Party", alias_name: "Alias", rule_kind: "muted" }] } as T;
    }
    if (path.includes("/active-alerts/") && path.endsWith("/action")) {
      return {} as T;
    }
    if (path.startsWith("/api/matters/active-alerts")) {
      return {
        alerts: [
          { id: "a1", title: "Minimal alert" },
          { id: "a2", title: "Medium possible alert", severity: "medium", match_confidence: "possible" },
        ],
      } as T;
    }
    if (path.startsWith("/api/matters/court-registry")) {
      return {
        hierarchies: [{ value: "hc", label: "HC" }],
        states: ["Delhi"],
        courts: [{ court_id: "dhc", court_name: "Delhi HC", capabilities: "not-an-object" }],
      } as T;
    }
    if (path === "/api/matters/related-search/import") {
      return { matter_id: TEST_MATTER_ID, outcome: "already_exists" } as T;
    }
    if (path.startsWith("/api/matters/related-search")) {
      return {
        workspace_matters: [{ matter_id: TEST_MATTER_ID, title: "Sparse Matter" }],
        tracked_cases: [{ tracked_case_id: "tc1" }],
        indian_court_records: [{ title: "Sparse Record" }],
      } as T;
    }
    if (path.startsWith("/api/matters/portfolio-report/columns")) {
      return {
        columns: [{ key: "code", label: "Code" }],
        selected_columns: ["code"],
      } as T;
    }
    if (path === "/api/matters/portfolio-report/preview") {
      return {
        columns: [{ key: "code", label: "Code" }],
        selected_columns: ["code"],
        rows: [{ code: null, extra: 42 }],
      } as T;
    }
    if (path.startsWith("/api/matters/vc-directory")) {
      return { entries: [{ id: "v1", court_name: "SC", url: "https://sci.gov.in/vc" }] } as T;
    }
    if (path.startsWith("/api/matters/vc-links")) {
      if (path.includes("/resolve")) return { court_name: "SC" } as T;
      if (init?.method === "POST") return { court_name: "SC" } as T;
      return { endpoints: [{ court_name: "SC" }] } as T;
    }
    if (path === "/api/cause-lists/rows") {
      return {} as T;
    }
    if (path.startsWith("/api/cause-lists/official/entries/")) {
      return { id: "e1", original_values: "not-a-map" } as T;
    }
    if (path.startsWith("/api/cause-lists/official")) {
      if (init?.method === "POST") {
        return {
          id: "s1",
          court_name: "Delhi HC",
          entries: [{ id: "e1", original_values: { a: "1", b: 2 } }],
        } as T;
      }
      return {
        snapshots: [{ id: "s1", court_name: "Delhi HC", entries: [{ id: "e1" }] }],
      } as T;
    }
    if (path === "/api/case-tracking/lookup-matter-details") {
      return {} as T;
    }
    if (path.includes("/bulk-order-import/preview")) {
      return { items: [{ update_id: "u1" }] } as T;
    }
    if (path.includes("/bulk-order-import")) {
      return { id: "j1", matter_id: TEST_MATTER_ID, items: [{ id: "bi1" }] } as T;
    }
    if (path.includes("/notifications")) {
      return { items: [{ id: "n1", recipient_email: "client@example.com" }] } as T;
    }
    if (path.startsWith("/api/outside-counsel/search")) {
      return {
        workspace_results: [{ id: "w1", name: "Adv A" }],
        external_suggestions: [{ directory_id: "d1", name: "Adv B" }],
      } as T;
    }
    if (path === "/api/outside-counsel/import-and-assign") {
      return { counsel_id: "c1" } as T;
    }
    return {} as T;
  };

  const repo = createDec22ParityRepository(sparseReq);

  // Validation rejections
  await assert.rejects(() => repo.createCourtCard({ title: "!", court_name: "Delhi HC" }));
  await assert.rejects(() => repo.createCourtCard({ title: "Valid Card" }));
  await assert.rejects(() => repo.actOnActiveAlert("k1", { action: "mute_party" }));
  await assert.rejects(() =>
    repo.createAlertPartyRule({ rule_kind: "alias", canonical_party: "!", alias_name: "Valid" }),
  );
  await assert.rejects(() =>
    repo.createAlertPartyRule({ rule_kind: "alias", canonical_party: "Valid", alias_name: "!" }),
  );
  await assert.rejects(() => repo.updatePortfolioReportColumns([]));
  await assert.rejects(() => repo.saveVcLink({ court_name: "HC", meeting_url: "http://bad.com" }));
  await assert.rejects(() =>
    repo.saveVcLink({
      court_name: "HC",
      meeting_url: "https://good.example.com/vc",
      source_url: "http://bad-source.com",
    }),
  );
  await assert.rejects(() => repo.lookupMatterEcourts({}));

  // Sparse decodes + EVERY optional query parameter
  const cc = await repo.listCourtCards();
  assert.equal(cc.cards[0].pending_count, 0);
  assert.deepEqual(cc.available_courts, []);
  await repo.createCourtCard({ title: "Practice Card", practice_area: "IP" });

  const al = await repo.listActiveAlerts({
    limit: 5,
    q: "stay",
    court: "Delhi HC",
    state: "Delhi",
    event_type: "order",
    matter_id: TEST_MATTER_ID,
    read_state: "acknowledged",
    include_dismissed: true,
  });
  assert.equal(al.alerts[0].alert_type, "court_update");
  assert.equal(al.alerts[1].severity, "medium");
  assert.equal(al.alerts[1].match_confidence, "possible");
  await repo.listActiveAlerts();
  const act = await repo.actOnActiveAlert("k1", { action: "mute_party", matched_party: "Acme" });
  assert.equal(act.alert_key, "k1");
  const pr = await repo.listAlertPartyRules();
  assert.equal(pr[0].rule_kind, "muted");
  await repo.createAlertPartyRule({ rule_kind: "muted", canonical_party: "Acme", alias_name: "Acme Ltd" });

  const reg = await repo.getCourtRegistry({ forum_hierarchy: "hc", state: "Delhi", q: "Del" });
  assert.deepEqual(reg.courts[0].capabilities, {});
  await repo.getCourtRegistry();

  const rel = await repo.searchRelatedMatters({
    q: "Acme",
    limit: 10,
    forum_hierarchy: "hc",
    state: "Delhi",
    court_name: "Delhi HC",
    bench_name: "Principal",
    case_type: "WP",
    case_number: "123",
    case_year: 2026,
    cnr_number: "DLHC01001",
    party_name: "Acme",
    advocate_name: "Sharma",
    status_filter: "pending",
  });
  assert.equal(rel.workspace_matters[0].status, "active");
  assert.equal(rel.tracked_cases[0].provider, "ecourts");
  assert.equal(rel.indian_court_records[0].source, "Indian Court Record");
  const imp = await repo.importExternalCase({ title: "Fallback Title", court_name: "Delhi HC" });
  assert.equal(imp.outcome, "already_exists");
  assert.equal(imp.matter_title, "Fallback Title");

  await repo.getPortfolioReportColumns();
  const prev = await repo.previewPortfolioReport({
    status: "active",
    court_name: "Delhi HC",
    practice_area: "Litigation",
    q: "Acme",
    include_disposed: false,
  });
  assert.equal(prev.rows[0].code, "");
  assert.equal(prev.rows[0].extra, "42");
  await repo.previewPortfolioReport();

  await repo.getVcDirectory();
  await repo.resolveVcLink({
    court_name: "SC",
    bench_name: "Main",
    courtroom_number: "1",
    hearing_date: "2026-12-23",
    hearing_meeting_url: "https://sci.gov.in/vc",
  });
  await repo.listVcLinks("SC", true);
  await repo.listVcLinks();
  await repo.saveVcLink({
    court_name: "SC",
    bench_name: "Main",
    courtroom_number: "1",
    meeting_url: "https://sci.gov.in/vc",
    meeting_id: "123",
    access_instructions: "Join 10m early",
    is_portal_only: true,
    source_name: "Official Circular",
    source_url: "https://sci.gov.in/circular",
    source_published_on: "2026-12-20",
    verified: true,
    effective_from: "2026-12-20",
    effective_to: "2027-12-20",
  });

  const savedRow = await repo.saveCauseListRowNote({ source: "hearings", source_ref: "h1" });
  assert.equal(savedRow.saved, true);
  await repo.listOfficialCauseLists({
    date_from: "2026-12-20",
    date_to: "2026-12-25",
    court_name: "Delhi HC",
    include_history: false,
    limit: 5,
  });
  await repo.listOfficialCauseLists();
  await repo.syncOfficialCauseList({ court_name: "Delhi HC", bench_name: "Main", listing_date: "2026-12-23" });
  const ing = await repo.ingestOfficialCauseList({
    court_name: "Delhi HC",
    bench_name: "Main",
    listing_date: "2026-12-23",
    source_name: "Manual",
    source_url: "https://delhihighcourt.nic.in",
    source_title: "Daily List",
    entries: [],
  });
  assert.equal(ing.entries[0].original_values.a, "1");
  assert.equal(ing.entries[0].original_values.b, null);
  const ov = await repo.overrideOfficialCauseListEntry("e1", {});
  assert.deepEqual(ov.original_values, {});

  const lu = await repo.lookupMatterEcourts({ case_number: "CS 1/2026", court_name: "Delhi HC", court_code: "DLHC" });
  assert.equal(lu.found, false);
  const bp = await repo.previewBulkOrderImport("bm-1");
  assert.equal(bp.bookmark_id, "bm-1");
  await repo.startBulkOrderImport("bm-1", ["u1"]);
  const inv = await repo.listInvoiceNotifications(TEST_MATTER_ID, "inv-1");
  assert.equal(inv[0].invoice_id, "inv-1");
  const oc = await repo.searchOutsideCounselDirectory({
    q: "Rao",
    city: "Mumbai",
    practice_area: "Arbitration",
    court: "Bombay HC",
    limit: 5,
  });
  assert.equal(oc.external_suggestions[0].source_name, "Indian Legal Directory");
  await repo.searchOutsideCounselDirectory({});
  const ocImp = await repo.importAndAssignOutsideCounsel({ name: "Adv B", role_summary: "Lead Counsel" });
  assert.equal(ocImp.name, "Adv B");

  // Non-object / missing required string contract failures
  const badRepo = createDec22ParityRepository(async <T,>() => "not-an-object" as T);
  await assert.rejects(() => badRepo.listCourtCards());
  const emptyIdRepo = createDec22ParityRepository(async <T,>() => ({ cards: [{ id: "  ", title: "X" }] }) as T);
  await assert.rejects(() => emptyIdRepo.listCourtCards());
  assert.ok(requestedUrls.some((u) => u.includes("include_dismissed=true")));
});

test("Dec 23 validators strip placeholder emails, enforce related search rules, and decode alert pagination + deleteVault", async () => {
  // BUG-01: Placeholder email stripping (all branches)
  assert.equal(isPlaceholderEmail(null), false);
  assert.equal(isPlaceholderEmail(undefined), false);
  assert.equal(isPlaceholderEmail("adv.test@example.in"), true);
  assert.equal(isPlaceholderEmail("counsel@sub.example.com"), true);
  assert.equal(isPlaceholderEmail("advocate@chambers.in"), false);
  assert.equal(sanitizeDirectoryEmail(null), null);
  assert.equal(sanitizeDirectoryEmail("adv.test@example.in"), null);
  assert.equal(sanitizeDirectoryEmail("  "), null);
  assert.equal(sanitizeDirectoryEmail("advocate@chambers.in"), "advocate@chambers.in");

  // BUG-06: Related Matters Search validation (all branches)
  assert.match(validateRelatedMattersSearchInput({ q: "x".repeat(201) }) ?? "", /200 characters/i);
  assert.match(validateRelatedMattersSearchInput({ q: "^^$^%^%^%" }) ?? "", /special-character-only/i);
  assert.match(validateRelatedMattersSearchInput({ q: "a" }) ?? "", /at least 2/i);
  assert.match(validateRelatedMattersSearchInput({ q: "<script>alert(1)</script>" }) ?? "", /unsupported HTML/i);
  assert.match(validateRelatedMattersSearchInput({ q: "1' OR '1'='1" }) ?? "", /unsupported HTML/i);
  assert.match(validateRelatedMattersSearchInput({ cnr_number: "<script>1</script>" }) ?? "", /unsupported characters/i);
  assert.match(validateRelatedMattersSearchInput({ cnr_number: "12345" }) ?? "", /16-character CNR/i);
  assert.match(validateRelatedMattersSearchInput({ case_year: "abcd" }) ?? "", /4-digit year/i);
  assert.match(validateRelatedMattersSearchInput({ case_year: "1800" }) ?? "", /between 1900/i);
  assert.match(validateRelatedMattersSearchInput({ case_year: "2999" }) ?? "", /between 1900/i);
  assert.match(validateRelatedMattersSearchInput({ case_number: "@@@@" }) ?? "", /valid case number/i);
  assert.match(validateRelatedMattersSearchInput({ case_number: "WP!@#" }) ?? "", /valid case number/i);
  assert.match(validateRelatedMattersSearchInput({ party_name: "12345" }) ?? "", /alphabetic/i);
  assert.match(validateRelatedMattersSearchInput({ party_name: "A" }) ?? "", /alphabetic/i);
  assert.match(validateRelatedMattersSearchInput({ advocate_name: "%%%%" }) ?? "", /alphabetic/i);
  assert.match(validateRelatedMattersSearchInput({ advocate_name: "X" }) ?? "", /alphabetic/i);
  assert.match(validateRelatedMattersSearchInput({ case_type: "WP(C)" }) ?? "", /Select a court/i);
  assert.match(validateRelatedMattersSearchInput({}) ?? "", /at least one valid search filter/i);
  assert.equal(validateRelatedMattersSearchInput({ q: "Acme Holdings" }), null);
  assert.equal(validateRelatedMattersSearchInput({ cnr_number: "DLHC010123452026" }), null);
  assert.equal(
    validateRelatedMattersSearchInput({
      court_name: "Delhi High Court",
      case_type: "WP(C)",
      case_number: "123/2026",
      case_year: "2026",
      party_name: "Acme Holdings",
      advocate_name: "Adv. R. Sharma",
    }),
    null,
  );

  // BUG-05 + BUG-13: Alert offset pagination & deleteVault contract
  const api = createMockMobileApi();
  const page = await api.dec22Parity.listActiveAlerts({ limit: 10, offset: 5 });
  assert.equal(page.offset, 5);
  assert.equal(page.has_more, false);
  assert.ok(api.calls.some((c) => c.path.includes("offset=5")));

  const deleted = await api.legalIntel.deleteVault("v-1");
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.linked_matter_preserved, true);
  assert.ok(api.calls.some((c) => c.path === "/api/vaults/v-1" && c.method === "DELETE"));
});

test("syncOfficialCauseList and startBulkOrderImport pass 90s timeoutMs", async () => {
  const timeouts = new Map<string, number | undefined>();
  const repo = createDec22ParityRepository(
    async <T>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> => {
      timeouts.set(path, init?.timeoutMs);
      if (path === "/api/cause-lists/official/sync") {
        return {
          id: "snap-90",
          court_name: "Delhi High Court",
          listing_date: "2026-12-30",
          list_type: "daily",
          source_name: "DHC",
          retrieved_at: "2026-12-30T00:00:00Z",
          connector_status: "synced",
          entries: [],
        } as T;
      }
      return {
        id: "boj-90",
        tracked_case_id: "tc-1",
        matter_id: "m-1",
        status: "completed",
        items: [],
      } as T;
    },
  );
  await repo.syncOfficialCauseList({
    court_name: "Delhi High Court",
    listing_date: "2026-12-30",
  });
  await repo.startBulkOrderImport("bm-90", ["u-1"]);
  assert.equal(timeouts.get("/api/cause-lists/official/sync"), 90_000);
  assert.equal(
    timeouts.get("/api/case-tracking/bookmarks/bm-90/bulk-order-import"),
    90_000,
  );
});

test("dec22-parity covers CSV nullish cells, mute_party case/CNR identifiers, sparse VC/search fallbacks, and verified VC save", async () => {
  // formatPortfolioReportCsv nullish fallback branch
  const csv = formatPortfolioReportCsv(
    [{ key: "a", label: undefined as unknown as string }],
    [{ a: "ok" }],
  );
  assert.equal(csv, "\nok");

  const savedPayloads: Array<Record<string, unknown>> = [];
  const repo = createDec22ParityRepository(async <T>(path: string, init?: RequestInit): Promise<T> => {
    if (typeof init?.body === "string") {
      savedPayloads.push(JSON.parse(init.body) as Record<string, unknown>);
    }
    if (path.startsWith("/api/matters/active-alerts/")) {
      return { alert_key: "ak-1", action: "mute_party", is_read: true } as T;
    }
    if (path.startsWith("/api/matters/related-search?")) {
      return {} as T;
    }
    if (path.startsWith("/api/matters/vc-links/resolve?")) {
      return {} as T;
    }
    if (path === "/api/matters/vc-links" && init?.method === "POST") {
      return { court_name: "Delhi High Court", meeting_url: "https://vc.example.in/room" } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  });

  // mute_party allowed when only case_number OR only cnr_number is provided
  const muteByCase = await repo.actOnActiveAlert("ak-1", {
    action: "mute_party",
    case_number: "WP(C) 10/2026",
  });
  assert.equal(muteByCase.action, "mute_party");

  const muteByCnr = await repo.actOnActiveAlert("ak-2", {
    action: "mute_party",
    cnr_number: "DLHC010123452026",
  });
  assert.equal(muteByCnr.action, "mute_party");

  // searchRelatedMatters without params.q or raw.query falls back to ""
  const rel = await repo.searchRelatedMatters({ court_name: "Delhi High Court" });
  assert.equal(rel.query, "");

  // decodeVcEndpoint fallback when court_name is omitted
  const resolved = await repo.resolveVcLink({});
  assert.equal(resolved.court_name, "Court");

  // saveVcLink with verified omitted (defaults false) and verified: true
  await repo.saveVcLink({
    court_name: "Delhi High Court",
    meeting_url: "https://vc.example.in/room",
  });
  await repo.saveVcLink({
    court_name: "Delhi High Court",
    meeting_url: "https://vc.example.in/room",
    verified: true,
  });
  const vcPayloads = savedPayloads.filter((p) => "meeting_url" in p);
  assert.equal(vcPayloads[0].verified, false);
  assert.equal(vcPayloads[1].verified, true);
});



