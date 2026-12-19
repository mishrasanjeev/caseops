import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceParityRepository } from "./workspace-parity.ts";

test("workspace-parity repository covers all 44 methods across search, matters, calendar, tracking, clients, notices, and intake", async () => {
  const calls: string[] = [];
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? "GET";
    calls.push(`${method} ${path}`);

    if (path.startsWith("/api/matters/code-available?")) {
      return { available: true, normalised: "LIT-10", suggestion: "LIT-11", reason: null } as T;
    }
    if (path === "/api/matters/" && method === "POST") {
      return { id: "m-1", matter_code: "LIT-10", title: "Acme Suit" } as T;
    }
    if (path === "/api/matters/m-1" && method === "GET") {
      return {
        id: "m-1",
        updated_at: "2026-12-01T00:00:00Z",
        practice_area: "IP",
        forum_level: "high_court",
        opposing_party: "Beta Ltd",
        opposing_counsel: "Counsel X",
        judge_name: "Justice Y",
        has_stay: true,
        has_interim_order: true,
        conflict_status: "cleared",
      } as T;
    }
    if (path.startsWith("/api/matters/m-1/timeline?")) {
      return {
        items: [{ id: "tl-1", event_type: "order", event_date: "2026-12-01", event_time: "10:30", title: "Stay order", status: "active", summary: "Granted", badges: ["interim"], order_kind: "stay", stay_status: "active" }],
      } as T;
    }
    if (path === "/api/matters/m-1/communications" && method === "GET") {
      return {
        communications: [{ id: "cm-1", direction: "inbound", channel: "email", subject: "Notice", body: "Received", recipient_name: "Client", recipient_email: "c@acme.in", status: "sent", occurred_at: "2026-12-01", created_at: "2026-12-01" }],
      } as T;
    }
    if (path === "/api/matters/m-1/statute-references" && method === "GET") {
      return {
        references: [{ id: "sr-1", section_id: "sec-1", statute_id: "st-1", statute_short_name: "CPC", section_number: "151", section_label: "Inherent powers", legal_status: "in_force", relevance: "cited", notes: "Key" }],
      } as T;
    }
    if (path === "/api/statutes/") {
      return { statutes: [{ id: "st-1", short_name: "CPC", long_name: "Code of Civil Procedure" }] } as T;
    }
    if (path === "/api/statutes/st-1/sections") {
      return { sections: [{ id: "sec-1", section_number: "151", title: "Inherent powers" }] } as T;
    }
    if (path === "/api/matters/m-1/workspace") {
      return {
        time_entries: [{ id: "te-1", work_date: "2026-12-01", description: "Drafting", duration_minutes: 90, billable: true, rate_currency: "INR", rate_amount_minor: 500000, total_amount_minor: 750000, is_invoiced: false, author_name: "Priya" }],
        invoices: [{ id: "inv-1", invoice_number: "INV-01", status: "sent", issued_on: "2026-12-01", due_on: "2026-12-31", client_name: "Acme", currency: "INR", total_amount_minor: 1000000, paid_amount_minor: 250000 }],
      } as T;
    }
    if (path === "/api/matters/m-1/strategy-entries" && method === "GET") {
      return { entries: [{ id: "se-1", title: "Seek stay", body: "File IA", entry_type: "plan", status: "active", owner_name: "Priya", updated_at: "2026-12-01" }] } as T;
    }
    if (path === "/api/matters/m-1/recommendations") {
      const rec = {
        id: "rec-1",
        matter_id: "m-1",
        type: "remedy",
        title: "Interim injunction",
        rationale: "Balance of convenience",
        confidence: "high",
        review_required: true,
        status: "pending",
        assumptions: ["Title clear"],
        missing_facts: ["Invoice copy"],
        retrieved_authorities: ["auth-1"],
        options: [{ id: "opt-1", rank: 1, label: "Order 39", rationale: "Strong prima facie", confidence: "high", risk_notes: "Notice required" }],
        decisions: [{ id: "dec-1", decision: "accepted", notes: "Approved", created_at: "2026-12-01" }],
        created_at: "2026-12-01",
      };
      return (method === "POST" ? rec : { recommendations: [rec] }) as T;
    }
    if (path === "/api/matters/m-1/drafts" && method === "POST") {
      return { id: "dr-1", title: "Reply Brief" } as T;
    }
    if (path.startsWith("/api/calendar/events?")) {
      return {
        events: [{ id: "ev-1", kind: "hearing", display_type: "hearing", occurs_on: "2026-12-19", title: "Arguments", matter_id: "m-1", matter_title: "Acme", matter_code: "LIT-10", status: "scheduled", is_overdue: false, is_completed: false }],
      } as T;
    }
    if (path === "/api/cause-lists/preview") {
      return {
        rows: [{ serial_number: 5, file_number: "LIT-10", court_name: "DHC", case_number: "CS 10/2026", case_title: "Acme v Beta", judge_name: "Justice Y", court_item: "Item 5", lawyers_appearing: "Priya", hearing_date: "2026-12-19", source: "hearings", matter_id: "m-1" }],
      } as T;
    }
    if (path === "/api/case-tracking/status") {
      return { enabled: true, provider: "ecourtsindia", configured: true, reason: null } as T;
    }
    if (path.startsWith("/api/case-tracking/bookmarks?") || (path === "/api/case-tracking/bookmarks" && method === "POST") || path.endsWith("/refresh")) {
      const bm = {
        id: "bm-1",
        matter_id: "m-1",
        matter_code: "LIT-10",
        name: "Acme Case",
        notification_enabled: true,
        update_count: 2,
        tracked_case: { cnr_number: "DLHC010000012026", case_number: "CS 10/2026", court_name: "DHC", case_title: "Acme v Beta", current_status: "Pending", current_stage: "Arguments", next_hearing_on: "2026-12-22" },
        updated_at: "2026-12-19",
      };
      if (path.endsWith("/refresh")) return { bookmark: bm } as T;
      return (method === "POST" ? bm : { bookmarks: [bm], next_cursor: "bm-2" }) as T;
    }
    if (path === "/api/case-tracking/search") {
      return { results: [{ provider: "ecourtsindia", cnr_number: "DLHC010000012026", case_title: "Acme v Beta", court_name: "DHC" }] } as T;
    }
    if (path === "/api/case-tracking/bookmarks/bm-1/updates") {
      return {
        updates: [
          { id: "u-1", update_type: "order", title: "Order uploaded", summary: "Adjourned", ai_summary: "Plain summary", order_date: "2026-12-18", created_at: "2026-12-18" },
          { id: "u-2", update_type: "hearing", title: "Next date", ai_summary: { overview: "Listed for final arguments", key_points: ["File written submissions", "  "] }, hearing_date: "2026-12-22", created_at: "2026-12-19" },
        ],
      } as T;
    }
    if (path.startsWith("/api/clients/")) {
      const client = {
        id: "cl-1",
        name: "Acme Corp",
        client_type: "corporate",
        primary_contact_name: "Rohan",
        primary_contact_email: "rohan@acme.in",
        primary_contact_phone: "+919999999999",
        city: "Mumbai",
        state: "MH",
        pan: "ABCDE1234F",
        gstin: "27ABCDE1234F1Z5",
        internal_notes: "Key client",
        is_active: true,
        matter_count: 3,
      };
      if (path.includes("?")) return { clients: [client], next_cursor: "cl-2" } as T;
      return client as T;
    }
    if (path.startsWith("/api/notices/summary")) {
      return { received_count: 3, sent_count: 2, pending_reply_count: 1, overdue_reply_count: 1, due_today_reply_count: 0, due_this_week_reply_count: 1 } as T;
    }
    if (path.startsWith("/api/notices/")) {
      const notice = {
        id: "n-1",
        direction: "received",
        source_kind: "standalone",
        read_only: false,
        subject: "Demand Notice",
        type: "legal_notice",
        status: "Open",
        authority: "Tax Dept",
        received_from: "Opponent",
        received_on: "2026-12-01",
        reply_due_on: "2026-12-25",
        reply_required: true,
        reply_sent: false,
        currency: "INR",
        matter_links: [{ matter_id: "m-1", matter_code: "LIT-10", matter_title: "Acme Suit" }],
        has_file: true,
        updated_at: "2026-12-01T00:00:00Z",
      };
      if (path.includes("?")) return { notices: [notice], total: 1, next_cursor: "n-2" } as T;
      return notice as T;
    }
    if (path.startsWith("/api/intake/requests")) {
      const req = {
        id: "in-1",
        title: "MSA review",
        category: "contract_review",
        priority: "high",
        status: "new",
        requester_name: "Sales Lead",
        requester_email: "sales@acme.in",
        business_unit: "Enterprise",
        description: "Review enterprise MSA",
        desired_by: "2026-12-30",
        promotable: true,
        created_at: "2026-12-01",
      };
      return (method === "GET" ? { requests: [req] } : req) as T;
    }
    return { ok: true } as T;
  };

  const repo = createWorkspaceParityRepository(request, ["clients:view", "authorities:search"]);

  // Short query returns empty without requests
  const shortRes = await repo.globalSearch("a");
  assert.equal(shortRes.matters.length, 0);

  // Error tolerance in globalSearch
  const failingRepo = createWorkspaceParityRepository(async () => {
    throw new Error("Transient failure");
  }, ["clients:view", "authorities:search"]);
  const fallbackRes = await failingRepo.globalSearch("Acme");
  assert.deepEqual(fallbackRes, { matters: [], clients: [], contracts: [], notices: [], authorities: [] });

  assert.equal((await repo.checkMatterCode("lit-10")).available, true);
  assert.equal((await repo.createMatter({ title: "Acme Suit", matter_code: "LIT-10", practice_area: "litigation", forum_level: "high_court" })).id, "m-1");
  assert.equal((await repo.matterExtendedMeta("m-1")).has_stay, true);
  await repo.updateMatter("m-1", { expected_updated_at: "2026-12-01T00:00:00Z", title: "Acme Suit v2" });
  assert.equal((await repo.matterTimeline("m-1", "asc"))[0].order_kind, "stay");
  assert.equal((await repo.matterCommunications("m-1"))[0].direction, "inbound");
  await repo.createCommunication("m-1", { channel: "note", direction: "outbound", body: "Spoke to client" });
  assert.equal((await repo.matterStatutes("m-1"))[0].section_number, "151");
  await repo.addMatterStatute("m-1", { section_id: "sec-1", relevance: "cited" });
  await repo.removeMatterStatute("m-1", "sr-1");
  assert.equal((await repo.listStatutesLite())[0].short_name, "CPC");
  assert.equal((await repo.listStatuteSectionsLite("st-1"))[0].section_label, "Inherent powers");

  const billing = await repo.matterBilling("m-1");
  assert.equal(billing.time_entries[0].duration_minutes, 90);
  assert.equal(billing.invoices[0].balance_due_minor, 750000);
  await repo.createTimeEntry("m-1", { work_date: "2026-12-01", description: "Call", duration_minutes: 30, billable: true });

  assert.equal((await repo.matterStrategyEntries("m-1"))[0].entry_type, "plan");
  await repo.createStrategyEntry("m-1", { title: "File IA", body: "Urgent", entry_type: "plan" });
  assert.equal((await repo.matterRecommendations("m-1"))[0].options[0].rank, 1);
  assert.equal((await repo.generateRecommendation("m-1", { type: "remedy" })).id, "rec-1");

  assert.equal((await repo.createDraft("m-1", { title: "Reply Brief", draft_type: "reply" })).id, "dr-1");
  await repo.updateDraftBody("m-1", "dr-1", "Updated body");
  await repo.generateDraftVersion("m-1", "dr-1", "Focus on jurisdiction");
  await repo.transitionDraft("m-1", "dr-1", "submit", "Ready");

  assert.equal((await repo.calendarRange("2026-12-01", "2026-12-31"))[0].matter_code, "LIT-10");
  assert.equal((await repo.causeListPreview("2026-12-19", "DHC"))[0].serial_number, 5);
  assert.equal((await repo.caseTrackingStatus()).configured, true);
  assert.equal((await repo.listCaseTrackingBookmarks("Acme", "bm-0")).bookmarks[0].cnr_number, "DLHC010000012026");
  assert.equal((await repo.searchTrackedCases({ query: "Acme" }))[0].court_name, "DHC");
  assert.equal((await repo.createTrackedCaseBookmark({ case_title: "Acme" })).id, "bm-1");
  assert.equal((await repo.refreshTrackedCaseBookmark("bm-1")).id, "bm-1");

  const updates = await repo.listTrackedCaseUpdates("bm-1");
  assert.equal(updates[0].ai_summary, "Plain summary");
  assert.equal(updates[1].ai_summary, "Listed for final arguments • File written submissions");

  assert.equal((await repo.listClients("Acme", "cl-0")).clients[0].pan, "ABCDE1234F");
  assert.equal((await repo.getClient("cl-1")).gstin, "27ABCDE1234F1Z5");
  assert.equal((await repo.createClient({ name: "Acme Corp", client_type: "corporate" })).id, "cl-1");

  assert.equal((await repo.listNotices({ query: "Demand", direction: "received", matter_id: "m-1", reply_status: "pending", cursor: "n-0" })).notices[0].has_file, true);
  assert.equal((await repo.noticeSummary("m-1")).overdue_reply_count, 1);
  assert.equal((await repo.getNotice("n-1")).subject, "Demand Notice");
  assert.equal((await repo.createNotice({ subject: "Demand", direction: "received" })).id, "n-1");
  assert.equal((await repo.updateNotice("n-1", { expected_updated_at: "2026-12-01T00:00:00Z", status: "Replied" })).id, "n-1");

  assert.equal((await repo.listIntake("new", true))[0].promotable, true);
  assert.equal((await repo.createIntake({ title: "MSA", requester_name: "Sales", description: "Review" })).id, "in-1");
  assert.equal((await repo.updateIntake("in-1", { status: "triaging" })).id, "in-1");
  assert.equal((await repo.promoteIntake("in-1", { matter_code: "LIT-10" })).id, "in-1");
  assert.ok(calls.length >= 42);
});
