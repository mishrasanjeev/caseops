import assert from "node:assert/strict";
import { test } from "node:test";
import { createContractsIpOpsRepository } from "./contracts-ip-ops.ts";

test("contracts-ip-ops covers all 28 repository methods, decoders, and contract/IP/notification invariants", async () => {
  const calls: Array<{ path: string; method?: string; body?: unknown }> = [];
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ path, method: init?.method, body });

    if (path.startsWith("/api/contracts/?")) {
      return {
        contracts: [
          {
            id: "c-1",
            title: "Master Services Agreement",
            contract_code: "MSA-01",
            counterparty_name: "Acme Ltd",
            contract_type: "Commercial",
            status: "executed",
            jurisdiction: "IN",
            effective_on: "2026-01-01",
            expires_on: "2027-01-01",
            renewal_on: "2026-12-01",
            auto_renewal: true,
            currency: "INR",
            total_value_minor: 500000,
            summary: "Cloud MSA",
            linked_matter_id: "m-1",
            updated_at: "2026-12-01T00:00:00Z",
          },
        ],
        next_cursor: "cur-2",
      } as T;
    }
    if (path === "/api/contracts/" && init?.method === "POST") {
      return { id: "c-2", title: "NDA" } as T;
    }
    if (path === "/api/contracts/c-1/workspace") {
      return {
        contract: { id: "c-1", title: "MSA" },
        clauses: [{ id: "cl-1", title: "Indemnity", clause_type: "liability", clause_text: "Cap", risk_level: "high", notes: "Review" }],
        obligations: [{ id: "ob-1", title: "Quarterly audit", description: "Deliver report", due_on: "2026-12-30", status: "pending", priority: "high" }],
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
        playbook_rules: [{ id: "pr-1", rule_name: "Liability cap", clause_type: "liability", expected_position: "12m fees", severity: "high" }],
        playbook_hits: [{ rule_id: "pr-1", rule_name: "Liability cap", clause_type: "liability", severity: "high", status: "flagged", summary: "Uncapped", expected_position: "12m fees" }],
      } as T;
    }
    if (path.endsWith("/playbook/install-default")) return { installed: 8 } as T;
    if (path.endsWith("/playbook/compare")) {
      return {
        findings: [{ rule_id: "pr-1", detail: "Mismatch" }],
        provider: "vertex",
        model: "gemini",
      } as T;
    }
    if (path === "/api/ip/readiness") {
      return { workspace_available: true, manual_docketing_available: true } as T;
    }
    if (path.startsWith("/api/ip/portfolio?")) {
      return {
        rows: [
          {
            docket_id: "dk-1",
            docket_title: "CASEOPS",
            primary_identifier: "TM-100",
            application_numbers: ["TM-100"],
            filing_phase: "registered",
            docket_status: "active",
            jurisdiction: "IN",
            office: "Delhi",
            proprietors: ["Orchestrum LLP"],
            client_name: "Orchestrum",
            responsible_lawyer: "Priya",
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
        next_cursor: "ip-next",
        counts: { total: 10, overdue_records: 1, incomplete_records: 2, unconfirmed_deadline_records: 1 },
      } as T;
    }
    if (path === "/api/ip/renewals/portfolio") {
      return {
        counts: { total: 2, overdue: 1, action_required: 1, due_for_renewal: 1, grace_period: 1, instruction_pending: 0 },
        items: [
          {
            term: { id: "term-1", docket_id: "dk-1", state: "due" },
            docket_title: "CASEOPS",
            primary_identifier: "TM-100",
            reporting_state: "grace",
            calendar_phase: "grace",
            renewal_deadline: { result_on: "2026-12-20" },
            grace_deadline: { result_on: "2027-06-20" },
            action_required: "instruction_needed",
            days_until_renewal: -5,
            days_until_grace_end: 175,
            state_reconciliation_required: true,
          },
          {
            id: "term-2",
            docket_id: "dk-2",
            title: "SECOND",
            action_required: true,
          },
        ],
      } as T;
    }
    if (path === "/api/ip/daily-docket") {
      return {
        generated_at: "2026-12-19T00:00:00Z",
        stale_sources: ["tm_registry"],
        counts_are_complete: false,
        queues: [
          { membership_id: "mem-1", label: "Priya", active: true, capacity_state: "available", assigned_count: 4, critical_count: 1, unacknowledged_count: 2 },
          { key: "unassigned", title: "Unassigned", capacity_state: "unavailable", assigned_count: null, critical_count: null, unacknowledged_count: null },
        ],
        escalations: [{ coverage_id: "cov-1", docket_id: "dk-1", reason: "overdue", critical: true, escalate_to_membership_id: "mem-2" }],
      } as T;
    }
    if (path.startsWith("/api/ip/patents/families?")) {
      return {
        families: [
          {
            id: "fam-1",
            docket_id: "dk-p1",
            facts: { title: "AI Engine", disclosure_date: "2025-05-01", disclosure_narrative: "Core model" },
            lifecycle_status: "active",
            is_active: true,
            updated_at: "2026-12-01T00:00:00Z",
          },
        ],
        next_cursor: "fam-next",
      } as T;
    }
    if (path.startsWith("/api/ip/watch?")) {
      return {
        profile_total: 2,
        hit_total: 2,
        next_hits_cursor: "hit-next",
        profiles: [{ id: "prof-1", name: "CASEOPS Watch", word_mark: "CASEOPS", nice_classes: [9] }],
        hit_profiles: [{ id: "prof-2", mark_text: "KASEOPS", nice_classes: [42] }],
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
          {
            id: "hit-2",
            profile_id: "prof-2",
            matched_mark: "KASEOP",
            source_status: "unavailable",
          },
        ],
      } as T;
    }
    if (path === "/api/outside-counsel/workspace") {
      return {
        profiles: [
          { id: "oc-1", name: "Lex Chambers", primary_contact_name: "Arjun", primary_contact_email: "arjun@lex.in", primary_contact_phone: "+919999999999", firm_city: "Delhi", panel_status: "preferred", practice_areas: ["IP"], jurisdictions: ["IN"] },
        ],
        spend_records: [
          { id: "sp-1", matter_id: "m-1", counsel_id: "oc-1", description: "Appearance", currency: "INR", amount_minor: 150000, status: "approved", billed_on: "2026-12-01", invoice_reference: "INV-1" },
        ],
      } as T;
    }
    if (path === "/api/notification-preferences" && !init?.method) {
      return {
        user: {
          digest_frequency: "daily",
          channels: { in_app: true, email: { enabled: true }, sms: { enabled: false }, whatsapp: "invalid" },
          event_categories: { hearing: true, ignored: "not-bool" },
        },
        provider_configured: { in_app: true, email: true, sms: true, whatsapp: false },
      } as T;
    }
    if (path.startsWith("/api/notification-preferences/phone")) {
      return {
        phone_masked: "+91******1234",
        verified: true,
        verified_at: "2026-12-01T00:00:00Z",
        verification_pending: false,
        verification_channel: "whatsapp",
        verification_expires_at: null,
        consent_text_version: "v2",
        channels: {
          sms: { opted_in: true, tenant_enabled: true, provider_ready: true, deliverable: true },
          whatsapp: { opted_in: false, tenant_enabled: true, provider_ready: false, deliverable: false, blocked_reason: "not_opted_in" },
        },
      } as T;
    }
    return { ok: true, id: "ok-1" } as T;
  };

  const repo = createContractsIpOpsRepository(request);

  const list = await repo.listContracts("MSA", "c-0");
  assert.equal(list.contracts[0].auto_renewal, true);
  assert.equal(list.next_cursor, "cur-2");

  const created = await repo.createContract({ title: "NDA", contract_code: "NDA-1", contract_type: "NDA" });
  assert.equal(created.id, "c-2");

  const ws = await repo.contractWorkspace("c-1");
  assert.equal(ws.clauses.length, 1);
  assert.equal(ws.obligations.length, 1);
  assert.equal(ws.term_suggestions.length, 1);
  assert.equal(ws.playbook_rules.length, 1);
  assert.equal(ws.playbook_hits[0].detail, "Uncapped");

  await repo.createContractObligation("c-1", { title: "File notice", priority: "high" });
  await repo.updateContractObligationStatus("c-1", "ob-1", "completed");
  await repo.extractContractClauses("c-1");
  await repo.extractContractObligations("c-1");
  await repo.decideContractTerm("c-1", "ts-1", "accept", "2026-12-01T00:00:00Z");
  assert.equal((await repo.installDefaultPlaybook("c-1")).installed, 8);
  const cmp = await repo.compareContractPlaybook("c-1");
  assert.equal(cmp.findings.length, 1);
  assert.equal(cmp.provider, "vertex");

  const ready = await repo.ipReadiness();
  assert.equal(ready.workspace_available, true);

  const port = await repo.ipPortfolio("CASEOPS", "c-0");
  assert.equal(port.rows[0].nice_classes.length, 2);
  assert.equal(port.counts?.total, 10);

  const renewals = await repo.ipRenewals();
  assert.equal(renewals.items[0].action_required, true);
  assert.equal(renewals.items[1].action_required_code, "action_required");
  assert.equal(renewals.counts.due, 2);

  const daily = await repo.ipDailyDocket();
  assert.equal(daily.queues[0].assigned_count, 4);
  assert.equal(daily.queues[1].assigned_count, null);
  assert.equal(daily.queues[1].capacity_state, "unavailable");
  assert.equal(daily.escalations[0].critical, true);

  const fams = await repo.ipPatentFamilies("AI", "all", "f-0");
  assert.equal(fams.families[0].title, "AI Engine");

  const watch = await repo.ipWatchWorkspace("h-0");
  assert.equal(watch.hits[0].candidate_mark, "CASEOPZ");
  assert.equal(watch.hits[0].compared_mark, "CASEOPS");
  assert.equal(watch.hits[0].similarity_reasons.length, 3);
  assert.equal(watch.hits[0].source_status, "stale");
  assert.equal(watch.hits[1].source_status, "unavailable");

  await repo.decideWatchHit("hit-1", { expected_version: 3, disposition: "relevant", reason: "Close mark", source_confirmed: true });

  const oc = await repo.outsideCounselWorkspace();
  assert.equal(oc.profiles[0].firm_city, "Delhi");
  assert.equal(oc.spend_records[0].amount_minor, 150000);
  await repo.createOutsideCounsel({ name: "New Firm", panel_status: "active" });
  await repo.logOutsideCounselSpend({ matter_id: "m-1", counsel_id: "oc-1", description: "Fee", amount_minor: 50000 });

  const prefs = await repo.getNotificationPreferences();
  assert.equal(prefs.channels.in_app, true);
  assert.equal(prefs.channels.email, true);
  assert.equal(prefs.channels.sms, false);
  assert.equal(prefs.channels.whatsapp, false);
  assert.deepEqual(prefs.event_categories, { hearing: true });

  await repo.updateNotificationPreferences({
    digest_frequency: "weekly",
    channels: { in_app: false, email: true },
    event_categories: { hearing: true },
  });
  await repo.sendTestNotification();

  const phone = await repo.getPhoneContact();
  assert.equal(phone.verification_channel, "whatsapp");
  assert.equal(phone.channels.sms.deliverable, true);
  await repo.startPhoneVerification("+919999999999", "sms");
  await repo.confirmPhoneVerification("123456");
  await repo.setPhoneConsent({ channel: "sms", optedIn: true, consentTextVersion: "v2" });
  await repo.setPhoneConsent({ channel: "whatsapp", optedIn: false });
  await repo.removePhoneContact();

  assert.equal(calls.length, 29);
});
