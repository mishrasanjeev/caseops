import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createContractsIpOpsRepository,
  extractIpDuplicateConflict,
  formatIpAlertBody,
  generateIpIdempotencyKey,
} from "./contracts-ip-ops.ts";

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

test("UDAY-3/9 & MOB-008 contracts-ip-ops covers outside counsel edit/detail/assign and contract attachments", async () => {
  const calls: Array<{ path: string; method?: string; body?: unknown }> = [];
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const body =
      typeof init?.body === "string"
        ? JSON.parse(init.body)
        : init?.body instanceof FormData
          ? "FormData"
          : undefined;
    calls.push({ path, method: init?.method, body });

    if (path === "/api/outside-counsel/profiles/oc-1" && !init?.method) {
      return {
        profile: {
          id: "oc-1",
          name: "Lex Chambers",
          primary_contact_name: "Arjun Rao",
          primary_contact_email: "arjun@lex.in",
          primary_contact_phone: "+919999999999",
          firm_city: "Delhi",
          panel_status: "active",
          internal_notes: "Senior litigation panel",
          practice_areas: ["Litigation"],
          jurisdictions: ["Delhi High Court"],
        },
        assignments: [
          {
            id: "as-1",
            matter_id: "m-1",
            matter_code: "MAT-01",
            matter_title: "Sharma v. Acme",
            counsel_id: "oc-1",
            role_summary: "Lead arguing counsel",
            status: "active",
            budget_amount_minor: 250000,
          },
        ],
        spend_records: [],
      } as T;
    }
    if (path === "/api/outside-counsel/profiles/oc-1" && init?.method === "PATCH") {
      return {
        id: "oc-1",
        name: "Lex Chambers LLP",
        panel_status: (body as Record<string, unknown>)?.panel_status ?? "inactive",
        practice_areas: ["Litigation"],
        jurisdictions: ["Delhi High Court"],
      } as T;
    }
    if (path === "/api/outside-counsel/assignments" && init?.method === "POST") {
      return {
        id: "as-2",
        matter_id: "m-2",
        counsel_id: "oc-1",
        role_summary: "Local counsel",
        status: "active",
      } as T;
    }
    if (path === "/api/contracts/c-1/workspace") {
      return {
        contract: { id: "c-1", title: "Cloud MSA" },
        attachments: [
          {
            id: "ca-1",
            contract_id: "c-1",
            original_filename: "msa-v1.pdf",
            content_type: "application/pdf",
            size_bytes: 4096,
            attachment_role: "primary_contract",
            processing_status: "indexed",
            document_date: "2026-01-01",
          },
        ],
        clauses: [],
        obligations: [],
        term_suggestions: [],
        playbook_rules: [],
        playbook_hits: [],
      } as T;
    }
    if (path.endsWith("/attachments") && init?.method === "POST") {
      return {
        id: "ca-2",
        contract_id: "c-1",
        original_filename: "msa-v2.pdf",
        content_type: "application/pdf",
        size_bytes: 5120,
        attachment_role: "amendment",
        processing_status: "pending",
      } as T;
    }
    if (path.endsWith("/replace") || path.endsWith("/metadata") || path.endsWith("/retry") || path.endsWith("/reindex")) {
      return {
        id: "ca-2",
        contract_id: "c-1",
        original_filename: "msa-v2.pdf",
        content_type: "application/pdf",
        size_bytes: 5120,
        attachment_role: "addendum",
        processing_status: "indexed",
      } as T;
    }
    if (path.endsWith("/redline")) {
      return {
        attachment_id: "ca-2",
        attachment_name: "msa-v2.docx",
        paragraph_count: 12,
        insertion_count: 3,
        deletion_count: 1,
        move_count: 0,
        uninterpreted_revision_count: 0,
        author_counts: { "Priya Sharma": 4 },
        changes: [
          { index: 0, kind: "deletion", author: "Priya Sharma", text: "Cap: 6 months", paragraph_index: 2, context_before: "Liability ", context_after: "." },
          { index: 1, kind: "insertion", author: "Priya Sharma", text: "Cap: 12 months", paragraph_index: 2, context_before: "Liability ", context_after: "." },
        ],
      } as T;
    }
    throw new Error(`Unexpected path ${path}`);
  };

  const bytePaths: string[] = [];
  const requestBytes = async (path: string) => {
    bytePaths.push(path);
    return {
      bytes: new Uint8Array([37, 80, 68, 70]),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: null,
    };
  };

  const repo = createContractsIpOpsRepository(request);

  // UDAY-3 / UDAY-9 Outside Counsel detail, update (edit + deactivate), assign
  const detail = await repo.getOutsideCounselDetail("oc-1");
  assert.equal(detail.profile.internal_notes, "Senior litigation panel");
  assert.equal(detail.assignments.length, 1);
  assert.equal(detail.assignments[0].matter_code, "MAT-01");

  const updated = await repo.updateOutsideCounsel("oc-1", {
    name: "Lex Chambers LLP",
    panel_status: "inactive",
  });
  assert.equal(updated.panel_status, "inactive");

  const assigned = await repo.assignOutsideCounsel({
    matter_id: "m-2",
    counsel_id: "oc-1",
    role_summary: "Local counsel",
    budget_amount_minor: 100000,
  });
  assert.equal(assigned.matter_id, "m-2");

  // MOB-008 Contract attachments decode + upload/replace/metadata/retry/reindex/redline/download
  const ws = await repo.contractWorkspace("c-1");
  assert.equal(ws.attachments.length, 1);
  assert.equal(ws.attachments[0].attachment_role, "primary_contract");

  const uploaded = await repo.uploadContractAttachment("c-1", {
    name: "msa-v2.pdf",
    mimeType: "application/pdf",
    bytes: new Uint8Array([1, 2, 3]),
  });
  assert.equal(uploaded.id, "ca-2");
  assert.equal(uploaded.processing_status, "pending");

  const replaced = await repo.replaceContractAttachment("c-1", "ca-2", {
    name: "msa-v2-signed.pdf",
    mimeType: "application/pdf",
    bytes: new Uint8Array([4, 5, 6]),
  });
  assert.equal(replaced.processing_status, "indexed");

  const meta = await repo.updateContractAttachmentMetadata("c-1", "ca-2", {
    attachment_role: "addendum",
    document_date: "2026-02-01",
    notes: "Signed by both parties",
  });
  assert.equal(meta.attachment_role, "addendum");

  await repo.retryContractAttachment("c-1", "ca-2");
  await repo.reindexContractAttachment("c-1", "ca-2");

  const redline = await repo.getContractAttachmentRedline("c-1", "ca-2");
  assert.equal(redline.insertion_count, 3);
  assert.equal(redline.changes.length, 2);

  const dl = await repo.downloadContractAttachment("c-1", "ca-2", requestBytes, false);
  assert.equal(dl.bytes.byteLength, 4);
  await repo.downloadContractAttachment("c-1", "ca-2", requestBytes, true);
  assert.deepEqual(bytePaths, [
    "/api/contracts/c-1/attachments/ca-2/download",
    "/api/contracts/c-1/attachments/ca-2/preview",
  ]);
  assert.ok(calls.some((c) => c.path === "/api/outside-counsel/profiles/oc-1" && c.method === "PATCH"));
  assert.ok(calls.some((c) => c.path === "/api/outside-counsel/assignments" && c.method === "POST"));
  assert.ok(calls.some((c) => c.path === "/api/contracts/c-1/attachments" && c.method === "POST"));
  assert.ok(calls.some((c) => c.path === "/api/contracts/c-1/attachments/ca-2/replace" && c.method === "POST"));
  assert.ok(calls.some((c) => c.path === "/api/contracts/c-1/attachments/ca-2/metadata" && c.method === "PATCH"));
  assert.ok(calls.some((c) => c.path === "/api/contracts/c-1/attachments/ca-2/retry" && c.method === "POST"));
  assert.ok(calls.some((c) => c.path === "/api/contracts/c-1/attachments/ca-2/reindex" && c.method === "POST"));
});

test("contracts-ip-ops covers sparse/fallback decoders for contract attachments, redlines, and outside counsel", async () => {
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    if (path === "/api/contracts/c-s/workspace") {
      return {
        contract: { id: "c-s", title: "Sparse" },
        attachments: [
          { id: "a-1", processing_status: "needs_ocr", attachment_role: "invalid_role" },
          { id: "a-2", processing_status: "failed" },
          { id: "a-3", processing_status: "indexed" },
          { id: "a-4", processing_status: "unknown_status" },
        ],
      } as T;
    }
    if (path.endsWith("/attachments") || path.endsWith("/replace") || path.endsWith("/metadata")) {
      return { id: "a-new", contract_id: "c-s" } as T;
    }
    if (path.endsWith("/redline")) {
      return {
        author_counts: { Alice: 2, Bad: "nope" },
        changes: [{}],
      } as T;
    }
    if (path === "/api/outside-counsel/profiles/oc-s" && !init?.method) {
      return {
        profile: { id: "oc-s", name: "Sparse Counsel" },
        assignments: [{ id: "as-s" }],
        spend_records: [{ id: "sp-s" }],
      } as T;
    }
    if (path === "/api/outside-counsel/profiles/oc-s" && init?.method === "PATCH") {
      return { id: "oc-s", name: "Sparse Counsel", panel_status: "preferred" } as T;
    }
    if (path === "/api/outside-counsel/assignments" && init?.method === "POST") {
      return { id: "as-new" } as T;
    }
    throw new Error(`Unexpected sparse contracts-ip path ${path}`);
  };

  const repo = createContractsIpOpsRepository(request);
  const ws = await repo.contractWorkspace("c-s");
  assert.equal(ws.attachments.length, 4);
  assert.equal(ws.attachments[0].processing_status, "needs_ocr");
  assert.equal(ws.attachments[0].attachment_role, null);
  assert.equal(ws.attachments[1].processing_status, "failed");
  assert.equal(ws.attachments[2].processing_status, "indexed");
  assert.equal(ws.attachments[3].processing_status, "pending");

  await repo.uploadContractAttachment(
    "c-s",
    { name: "f.pdf", mimeType: "", bytes: new Uint8Array([1]) },
    {
      attachment_role: "amendment",
      parent_attachment_id: "a-1",
      document_date: "2026-12-20",
      notes: "Note text",
    },
  );
  await repo.replaceContractAttachment("c-s", "a-1", {
    name: "f2.pdf",
    mimeType: "",
    bytes: new Uint8Array([2]),
  });
  await repo.updateContractAttachmentMetadata("c-s", "a-1", {});

  const rl = await repo.getContractAttachmentRedline("c-s", "a-1");
  assert.deepEqual(rl.author_counts, { Alice: 2 });
  assert.equal(rl.changes[0].kind, "insertion");

  const det = await repo.getOutsideCounselDetail("oc-s");
  assert.equal(det.assignments[0].currency, "INR");
  assert.equal(det.spend_records[0].counsel_id, "oc-s");

  await repo.updateOutsideCounsel("oc-s", {
    name: "Full Edit",
    primary_contact_name: "Lead",
    primary_contact_email: "lead@firm.in",
    primary_contact_phone: "+911234567890",
    firm_city: "Mumbai",
    practice_areas: ["Corporate"],
    jurisdictions: ["Bombay High Court"],
    panel_status: "preferred",
    internal_notes: "Preferred panel",
  });
  await repo.updateOutsideCounsel("oc-s", {});

  const asg = await repo.assignOutsideCounsel({
    matter_id: "m-1",
    counsel_id: "oc-s",
    currency: "USD",
    status: "approved",
    internal_notes: "Approved by GC",
  });
  assert.equal(asg.id, "as-new");
});

test("contracts-ip-ops sparse/fallback decoder branches across IP, contracts, notifications, and phone", async () => {
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    if (path.startsWith("/api/contracts/?")) return { contracts: [{ id: "c-min" }] } as T;
    if (path === "/api/contracts/c-min/workspace") {
      return {
        contract: { id: "c-min" },
        clauses: [{ id: "cl-min" }],
        obligations: [{ id: "ob-min" }],
        term_suggestions: [{ id: "ts-min" }],
        playbook_rules: [{ id: "pr-min" }],
        playbook_hits: [{}],
      } as T;
    }
    if (path.endsWith("/playbook/install-default")) return {} as T;
    if (path.endsWith("/playbook/compare")) return { findings: [{}] } as T;
    if (path === "/api/ip/readiness") return {} as T;
    if (path.startsWith("/api/ip/portfolio?")) {
      return {
        rows: [
          { id: "dk-a", asset_title: "MARK-A", application_number: "111", status: "pending", asset_jurisdiction: "US", proprietor_name: "Prop A", application_date: "2024-01-01", renewal_due_date: "2034-01-01" },
          { docket_id: "dk-b", mark_name: "MARK-B" },
          { docket_id: "dk-c", title: "MARK-C" },
          { docket_id: "dk-d" },
        ],
        counts: {},
      } as T;
    }
    if (path === "/api/ip/renewals/portfolio") {
      return {
        counts: {},
        items: [
          { term_id: "t-a", mark_name: "M-A", application_number: "A1", status: "grace", renewal_due_on: "2027-01-01" },
          { docket_id: "dk-b", renewal_due_date: "2027-02-01" },
          {},
        ],
      } as T;
    }
    if (path === "/api/ip/daily-docket") {
      return {
        queues: [{ label: "Q1" }, {}],
        escalations: [{ docket_id: "dk-1" }, {}],
      } as T;
    }
    if (path.startsWith("/api/ip/patents/families?")) {
      return { families: [{ id: "f-min", title: "Min Family" }, { id: "f-min2" }] } as T;
    }
    if (path.startsWith("/api/ip/watch?")) {
      return {
        profiles: [{ id: "p-1", word_mark: "WORD1", nice_classes: [9] }],
        publications: [{ id: "pub-1", word_mark: "PUBWORD", publication_date: "2026-12-01", proprietor_name: "Owner" }],
        hits: [
          { id: "h-1", publication_id: "pub-1", profile_id: "p-1", similarity_score: 0.75, source_status: "available" },
          { id: "h-2", mark_text: "MARKTEXT", candidate_mark_json: { name: "NAME" }, compared_mark_json: { title: "TITLE" }, similarity_evidence_json: { overall_score: 0.8 }, classes_goods_json: {}, source_snapshot_json: { application_number: "SNAP1", journal_number: "J1", published_on: "2026-12-02" } },
          { id: "h-3", candidate_mark_json: { title: "T3", classes: [35] }, compared_mark_json: { mark_name: "MN3", classes: [42] }, similarity_evidence_json: { similarity_score: 0.5 } },
          { id: "h-4" },
        ],
      } as T;
    }
    if (path === "/api/outside-counsel/workspace") {
      return { profiles: [{ id: "oc-min" }], assignments: [{ id: "as-min" }], spend_records: [{ id: "sp-min" }] } as T;
    }
    if (path === "/api/notification-preferences" && !init?.method) return { user: {} } as T;
    if (path === "/api/notification-preferences/phone") return { channels: {} } as T;
    return {} as T;
  };

  const repo = createContractsIpOpsRepository(request);
  assert.equal((await repo.listContracts()).contracts[0].title, "Contract");
  const ws = await repo.contractWorkspace("c-min");
  assert.equal(ws.clauses[0].title, "Clause");
  assert.equal(ws.obligations[0].title, "Obligation");
  assert.equal(ws.playbook_rules[0].rule_name, "Playbook rule");
  assert.equal(ws.playbook_hits[0].rule_name, "Playbook rule");
  assert.equal((await repo.installDefaultPlaybook("c-min")).installed, 0);
  assert.equal((await repo.compareContractPlaybook("c-min")).findings.length, 1);
  assert.equal((await repo.ipReadiness()).workspace_available, false);
  const p = await repo.ipPortfolio();
  assert.equal(p.rows.length, 4);
  assert.equal(p.rows[3].mark_name, "Trademark docket");
  const r = await repo.ipRenewals();
  assert.equal(r.items.length, 3);
  assert.equal(r.items[2].title, "Trademark renewal");
  const d = await repo.ipDailyDocket();
  assert.equal(d.queues[1].label, "Unassigned queue");
  assert.equal(d.escalations[1].reason, "unowned");
  const pf = await repo.ipPatentFamilies();
  assert.equal(pf.families[1].title, "Patent family");
  const w = await repo.ipWatchWorkspace();
  assert.equal(w.hits.length, 4);
  assert.equal(w.hits[3].candidate_mark, "Published journal mark");
  const oc = await repo.outsideCounselWorkspace();
  assert.equal(oc.profiles[0].name, "Outside counsel");
  assert.equal(oc.spend_records[0].status, "submitted");
  const np = await repo.getNotificationPreferences();
  assert.equal(np.digest_frequency, "immediate");
  const ph = await repo.getPhoneContact();
  assert.equal(ph.verified, false);
  assert.equal(ph.channels.sms.deliverable, false);

  // ContractError paths on invalid top-level shapes
  const badRepo = createContractsIpOpsRepository(async <T>() => "not-an-object" as T);
  await assert.rejects(() => badRepo.ipReadiness());
  const badListRepo = createContractsIpOpsRepository(async <T>() => ({ contracts: [{}] }) as T);
  await assert.rejects(() => badListRepo.listContracts());

  // Contract attachments across all statuses, roles, and latest_job shapes
  const attRepo = createContractsIpOpsRepository(async <T>(path: string): Promise<T> => {
    if (path.startsWith("/api/contracts/c-att")) {
      return {
        contract: { id: "c-att", title: "MSA" },
        attachments: [
          {
            id: "a-1",
            original_filename: "msa-v1.pdf",
            processing_status: "indexed",
            attachment_role: "primary_contract",
            size_bytes: 2048,
            extracted_char_count: 500,
            latest_job: { status: "completed" },
          },
          {
            id: "a-2",
            original_filename: "msa-v2.pdf",
            processing_status: "needs_ocr",
            attachment_role: "amendment",
            latest_job: { status: "running" },
          },
          {
            id: "a-3",
            original_filename: "msa-v3.pdf",
            processing_status: "failed",
            attachment_role: "unknown_role",
            extraction_error: "corrupt",
          },
          {
            id: "a-4",
            processing_status: "pending",
          },
        ],
      } as T;
    }
    return {} as T;
  });
  const attWs = await attRepo.contractWorkspace("c-att");
  assert.equal(attWs.attachments.length, 4);
  assert.equal(attWs.attachments[0].processing_status, "indexed");
  assert.equal(attWs.attachments[0].attachment_role, "primary_contract");
  assert.equal(attWs.attachments[0].latest_job_status, "completed");
  assert.equal(attWs.attachments[1].processing_status, "needs_ocr");
  assert.equal(attWs.attachments[2].processing_status, "failed");
  assert.equal(attWs.attachments[2].attachment_role, null);
  assert.equal(attWs.attachments[3].original_filename, "document");
  assert.equal(attWs.attachments[3].processing_status, "pending");
});

test("decodePhoneContact decodes inbound_whatsapp, contacts array, max_contacts, and 2026-11-22 consent fallback", async () => {
  const { decodePhoneContact, decodePlaybookHit, PHONE_CONSENT_TEXT_VERSION } = await import(
    "./contracts-ip-ops.ts"
  );
  assert.equal(PHONE_CONSENT_TEXT_VERSION, "2026-11-22");

  const inbound = decodePhoneContact({
    phone_masked: "+91******4321",
    verified: false,
    verified_at: null,
    verification_pending: true,
    verification_channel: "whatsapp",
    verification_mode: "inbound_whatsapp",
    verification_expires_at: "2026-12-30T07:00:00Z",
    verification_inbound_code: "847291",
    verification_whatsapp_url: "https://wa.me/919999000000?text=VERIFY%20847291",
    verification_whatsapp_display_number: "+91 99990 00000",
    channels: {
      sms: { opted_in: false, tenant_enabled: true, provider_ready: true, deliverable: false },
      whatsapp: { opted_in: true, tenant_enabled: true, provider_ready: true, deliverable: false },
    },
    contacts: [
      {
        id: "pc-1",
        label: "Primary Mobile",
        phone_masked: "+91******4321",
        is_primary: true,
        verified: false,
        verified_at: null,
        verification_pending: true,
        verification_channel: "whatsapp",
        verification_mode: "inbound_whatsapp",
        verification_expires_at: "2026-12-30T07:00:00Z",
        verification_inbound_code: "847291",
        verification_whatsapp_url: "https://wa.me/919999000000?text=VERIFY%20847291",
        verification_whatsapp_display_number: "+91 99990 00000",
        channels: {
          sms: { opted_in: false, tenant_enabled: true, provider_ready: true, deliverable: false },
          whatsapp: { opted_in: true, tenant_enabled: true, provider_ready: true, deliverable: false },
        },
      },
      {
        id: "pc-2",
        label: "Backup SMS",
        phone_masked: "+91******9999",
        is_primary: false,
        verified: true,
        verified_at: "2026-12-20T00:00:00Z",
        verification_pending: false,
        verification_channel: "sms",
        verification_mode: "outbound_code",
        channels: {},
      },
    ],
    max_contacts: 10,
  });

  assert.equal(inbound.verification_mode, "inbound_whatsapp");
  assert.equal(inbound.verification_inbound_code, "847291");
  assert.equal(
    inbound.verification_whatsapp_url,
    "https://wa.me/919999000000?text=VERIFY%20847291",
  );
  assert.equal(inbound.verification_whatsapp_display_number, "+91 99990 00000");
  assert.equal(inbound.consent_text_version, "2026-11-22");
  assert.equal(inbound.max_contacts, 10);
  assert.equal(inbound.contacts.length, 2);
  assert.equal(inbound.contacts[0].id, "pc-1");
  assert.equal(inbound.contacts[0].is_primary, true);
  assert.equal(inbound.contacts[0].verification_mode, "inbound_whatsapp");
  assert.equal(inbound.contacts[0].verification_inbound_code, "847291");
  assert.equal(inbound.contacts[1].verification_mode, "outbound_code");

  // Unknown verification_mode normalizes to null, omitted max_contacts defaults to 10
  const fallback = decodePhoneContact({ verification_mode: "unknown_mode" });
  assert.equal(fallback.verification_mode, null);
  assert.equal(fallback.consent_text_version, "2026-11-22");
  assert.deepEqual(fallback.contacts, []);
  assert.equal(fallback.max_contacts, 10);

  // decodePlaybookHit preserves optional found_clause_id
  const hitWithClause = decodePlaybookHit({
    rule_id: "r-1",
    rule_name: "Indemnity cap",
    clause_type: "indemnity",
    severity: "high",
    status: "matched",
    summary: "Capped at 12 months fees",
    found_clause_id: "clause-42",
  });
  assert.equal(hitWithClause.found_clause_id, "clause-42");
  assert.equal(decodePlaybookHit({ rule_id: "r-2" }).found_clause_id, null);
});

test("ipWatchWorkspace decodes real backend similarity, classes, word_terms, proprietor_name, journal_date and contract AI methods set 90s timeoutMs", async () => {
  const seenTimeouts = new Map<string, number | undefined>();
  const repo = createContractsIpOpsRepository(
    async <T>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> => {
      seenTimeouts.set(path, init?.timeoutMs);
      if (path.startsWith("/api/ip/watch?")) {
        return {
          profile_total: 1,
          hit_total: 2,
          profiles: [
            {
              id: "prof-real",
              name: "Core Brand Watch",
              word_terms_json: ["caseops", "kaseops"],
              class_numbers_json: [9, 42],
            },
          ],
          publications: [
            {
              id: "pub-real",
              journal_number: "2195",
              journal_date: "2026-12-18",
              application_number: "6543210",
              mark_text: "CASEOPS PRO",
              proprietor_name: "Zenith Innovations Pvt Ltd",
              class_numbers_json: [9, 35],
              source_url: "https://ipindia.gov.in/journal/2195",
            },
          ],
          hits: [
            {
              id: "hit-real-1",
              version: 2,
              disposition: "new",
              profile_id: "prof-real",
              publication_id: "pub-real",
              compared_mark_json: {
                word_terms: ["caseops", "kaseops"],
                phonetic_terms: ["caseops"],
                device_references: ["https://cdn.example/logo.png"],
              },
              candidate_mark_json: {
                mark_text: "CASEOPS PRO",
                application_number: "6543210",
                proprietor_name: "Zenith Innovations Pvt Ltd",
              },
              classes_goods_json: {
                classes: [9, 35],
                goods_services: { "9": ["Software"] },
              },
              similarity_evidence_json: {
                version: "1",
                matched: true,
                word: [
                  { term: "kaseops", score: 0.45, contains: false },
                  { term: "caseops", score: 0.88, contains: true },
                ],
                phonetic: [
                  { term: "caseops", term_code: "C212", candidate_code: "C212", matched: true },
                  { term: "other", matched: false },
                ],
                device: { matched: true },
                class_overlap: [9],
                proprietor_matches: ["zenith"],
                jurisdiction_match: true,
              },
              source_snapshot_json: {
                journal_number: "2195",
                journal_date: "2026-12-18",
                proprietor_name: "Zenith Innovations Pvt Ltd",
                class_numbers: [9, 35],
              },
              source_status: "available",
              hit_date: "2026-12-19",
            },
            {
              id: "hit-real-2",
              version: 1,
              candidate_mark_json: { mark_text: "SNAPSHOT MARK" },
              compared_mark_json: { word_terms: ["solo"] },
              similarity_evidence_json: {
                word: [{ score: 0.65, contains: false }],
                phonetic: [{ matched: true }],
                class_overlap: [9, 42],
                device: { matched: false },
                jurisdiction_match: false,
              },
              source_snapshot_json: {
                journal_date: "2026-12-15",
                proprietor_name: "Snapshot Proprietor",
                class_numbers: [42],
              },
              hit_date: "2026-12-16",
            },
          ],
        } as T;
      }
      if (path.endsWith("/playbook/compare")) {
        return {
          findings: [{ rule_id: "r-1", found_clause_id: "cl-9", summary: "Aligned" }],
          provider: "vertex",
          model: "gemini",
        } as T;
      }
      return { ok: true } as T;
    },
  );

  const watch = await repo.ipWatchWorkspace();
  const h1 = watch.hits[0];
  assert.deepEqual(h1.candidate_classes, [9, 35]);
  assert.deepEqual(h1.compared_classes, [9, 42]);
  assert.equal(h1.compared_mark, "caseops, kaseops");
  assert.equal(h1.similarity_score, 0.88);
  assert.equal(h1.applicant_name, "Zenith Innovations Pvt Ltd");
  assert.equal(h1.published_on, "2026-12-18");
  assert.deepEqual(h1.similarity_reasons, [
    "Word match: caseops (88%)",
    "Phonetic match: caseops",
    "Class 9 overlap",
    "Proprietor match: zenith",
    "Device mark match",
    "Jurisdiction match",
  ]);

  const h2 = watch.hits[1];
  assert.deepEqual(h2.candidate_classes, [42]);
  assert.deepEqual(h2.compared_classes, [9, 42]);
  assert.equal(h2.compared_mark, "solo");
  assert.equal(h2.similarity_score, 0.65);
  assert.equal(h2.applicant_name, "Snapshot Proprietor");
  assert.equal(h2.published_on, "2026-12-15");
  assert.deepEqual(h2.similarity_reasons, [
    "Word similarity (65%)",
    "Phonetic match",
    "Classes 9, 42 overlap",
  ]);

  await repo.extractContractClauses("c-90");
  await repo.extractContractObligations("c-90");
  const cmp = await repo.compareContractPlaybook("c-90");
  assert.equal(cmp.findings[0].found_clause_id, "cl-9");
  assert.equal(seenTimeouts.get("/api/ai/contracts/c-90/clauses/extract"), 90_000);
  assert.equal(seenTimeouts.get("/api/ai/contracts/c-90/obligations/extract"), 90_000);
  assert.equal(seenTimeouts.get("/api/ai/contracts/c-90/playbook/compare"), 90_000);
});

test("contracts-ip-ops covers remaining phone, redline, upload bytes, IP portfolio/renewals/watch, and notification preference edge branches", async () => {
  let redlineCall = 0;
  let portfolioCall = 0;
  let watchCall = 0;
  let prefsCall = 0;
  const uploadedPaths: string[] = [];

  const repo = createContractsIpOpsRepository(async <T>(path: string, init?: RequestInit): Promise<T> => {
    if (init?.body instanceof FormData) {
      uploadedPaths.push(path);
      return {
        id: "att-up",
        original_filename: "agreement.pdf",
        size_bytes: 3,
        sha256_hex: "abc",
      } as T;
    }
    if (path === "/api/notification-preferences/phone") {
      return {
        contacts: [
          { id: "pc-min" },
          {
            id: "pc-wa",
            phone_masked: "+91******1234",
            verification_channel: "whatsapp",
            channels: { sms: { opted_in: true }, whatsapp: { opted_in: false } },
          },
          { id: "pc-sms", verification_channel: "sms" },
          { id: "pc-bad", verification_channel: "email" },
        ],
      } as T;
    }
    if (path.endsWith("/redline")) {
      redlineCall++;
      if (redlineCall === 1) {
        return {} as T;
      }
      return {
        author_counts: JSON.parse(
          '{"__proto__":1,"constructor":2,"prototype":3,"Alice":4,"Bad":"x"}',
        ),
        changes: [],
      } as T;
    }
    if (path.startsWith("/api/ip/portfolio?")) {
      portfolioCall++;
      if (portfolioCall === 1) {
        return {
          rows: [
            {
              id: "dk-1",
              proprietors: ["   ", 123, Number.NaN, null, "Acme Labs"],
            },
          ],
          counts: null,
        } as T;
      }
      return {
        rows: [],
        counts: {},
      } as T;
    }
    if (path === "/api/ip/renewals/portfolio") {
      return {
        items: [{ term: { id: "term-1", state: "grace_period" } }],
      } as T;
    }
    if (path.startsWith("/api/ip/watch?")) {
      watchCall++;
      if (watchCall === 1) {
        return {} as T;
      }
      return {
        profiles: [
          null,
          {},
          { id: "prof-json", word_terms_json: ["alpha", 99] },
          { id: "prof-empty" },
        ],
        publications: [
          null,
          {},
          { id: "pub-app", applicant_name: "Pub Applicant Ltd" },
        ],
        hits: [
          {
            id: "hit-1",
            profile_id: "prof-json",
            publication_id: "pub-app",
            candidate_mark_json: {},
            compared_mark_json: {},
            similarity_evidence_json: {
              word: [
                null,
                { term: "exact", contains: true },
                { score: 0.4 },
                { score: 0.9 },
                { score: 0.2 },
              ],
            },
          },
          {
            id: "hit-missing-refs",
            profile_id: "prof-nonexistent",
            publication_id: "pub-nonexistent",
          },
          {
            id: "hit-empty-profile",
            profile_id: "prof-empty",
          },
        ],
      } as T;
    }
    if (path === "/api/notification-preferences") {
      prefsCall++;
      if (prefsCall === 1) {
        return {} as T;
      }
      return {
        user: {
          event_categories: JSON.parse(
            '{"__proto__":true,"constructor":true,"prototype":true,"hearings":true,"bad":"yes"}',
          ),
        },
      } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  });

  // Phone contact items (missing channels/phone_masked, sms, whatsapp, invalid channel)
  const phone = await repo.getPhoneContact();
  assert.equal(phone.contacts[0].phone_masked, "");
  assert.equal(phone.contacts[0].verification_channel, null);
  assert.equal(phone.contacts[1].verification_channel, "whatsapp");
  assert.equal(phone.contacts[2].verification_channel, "sms");
  assert.equal(phone.contacts[3].verification_channel, null);

  // Attachment upload & replace snapshot bytes callback
  await repo.uploadContractAttachment("c-1", {
    name: "doc.pdf",
    mimeType: "application/pdf",
    bytes: new Uint8Array([1, 2, 3]),
  });
  await repo.replaceContractAttachment("c-1", "att-up", {
    name: "doc-v2.pdf",
    mimeType: "",
    bytes: new Uint8Array([4, 5]),
  });
  assert.deepEqual(uploadedPaths, [
    "/api/contracts/c-1/attachments",
    "/api/contracts/c-1/attachments/att-up/replace",
  ]);

  // Redline missing author_counts + prototype-pollution key guard
  const r1 = await repo.getContractAttachmentRedline("c-1", "att-1");
  assert.deepEqual(r1.author_counts, {});
  const r2 = await repo.getContractAttachmentRedline("c-1", "att-1");
  assert.deepEqual(r2.author_counts, { Alice: 4 });
  assert.equal(Object.prototype.hasOwnProperty.call(r2.author_counts, "constructor"), false);

  // IP portfolio: asStrArr edge items + counts null vs counts empty object
  const p1 = await repo.ipPortfolio();
  assert.deepEqual(p1.rows[0].proprietors, ["123", "Acme Labs"]);
  assert.equal(p1.total, null);
  assert.equal(p1.counts, null);
  const p2 = await repo.ipPortfolio();
  assert.equal(p2.total, null);
  assert.deepEqual(p2.counts, {
    total: 0,
    overdue_records: 0,
    incomplete_records: 0,
    unconfirmed_deadline_records: 0,
  });

  // IP renewals: missing counts + term.state fallback
  const ren = await repo.ipRenewals();
  assert.equal(ren.items[0].state, "grace_period");
  assert.equal(ren.counts.total, 1);

  // IP watch: completely empty payload + null entries, word_terms_json, score comparison, missing refs, pub applicant_name
  const w1 = await repo.ipWatchWorkspace();
  assert.equal(w1.profile_total, 0);
  assert.equal(w1.hit_total, 0);
  const w2 = await repo.ipWatchWorkspace();
  assert.equal(w2.hits[0].compared_mark, "alpha, 99");
  assert.equal(w2.hits[0].applicant_name, "Pub Applicant Ltd");
  assert.equal(w2.hits[0].similarity_score, 0.9);
  assert.ok(w2.hits[0].similarity_reasons.includes("Word match: exact"));
  assert.equal(w2.hits[1].compared_mark, null);
  assert.equal(w2.hits[2].compared_mark, null);

  // Notification preferences: missing user + prototype-pollution event_categories guard
  const np1 = await repo.getNotificationPreferences();
  assert.equal(np1.digest_frequency, "immediate");
  const np2 = await repo.getNotificationPreferences();
  assert.deepEqual(np2.event_categories, { hearings: true });
  assert.equal(Object.prototype.hasOwnProperty.call(np2.event_categories, "constructor"), false);
});

test("MOB-011/012 helpers: generateIpIdempotencyKey (native + fallback), extractIpDuplicateConflict (all shapes), formatIpAlertBody", () => {
  // 1. generateIpIdempotencyKey native randomUUID + manual Math.random fallback
  const nativeUuid = generateIpIdempotencyKey();
  assert.match(nativeUuid, /^[0-9a-f-]{36}$/i);

  const origCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  try {
    Object.defineProperty(globalThis, "crypto", {
      value: {},
      configurable: true,
      writable: true,
    });
    const fallbackUuid = generateIpIdempotencyKey();
    assert.match(
      fallbackUuid,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  } finally {
    if (origCryptoDesc) {
      Object.defineProperty(globalThis, "crypto", origCryptoDesc);
    }
  }

  // 2. extractIpDuplicateConflict rejection paths
  assert.equal(extractIpDuplicateConflict(null), null);
  assert.equal(extractIpDuplicateConflict("err"), null);
  assert.equal(extractIpDuplicateConflict({ status: 400, code: "ip_docket_duplicate" }), null);
  assert.equal(extractIpDuplicateConflict({ statusCode: 500 }), null);
  assert.equal(extractIpDuplicateConflict({}), null);
  assert.equal(extractIpDuplicateConflict({ statusCode: 409, code: "other_conflict" }), null);

  // matching_titles + matching_docket_ids (including mismatched lengths for fallback title)
  const c1 = extractIpDuplicateConflict({
    status: 409,
    data: {
      detail: {
        code: "ip_docket_duplicate",
        message: "Duplicate mark found",
        matching_titles: ["ALPHA"],
        matching_docket_ids: ["dk-1", "dk-2"],
      },
    },
  });
  assert.ok(c1);
  assert.equal(c1.message, "Duplicate mark found");
  assert.deepEqual(c1.matches, [
    { id: "dk-1", title: "ALPHA" },
    { id: "dk-2", title: "Existing trademark docket" },
  ]);

  // body + matching_dockets with mixed strings, blank strings, null, and alternate object keys
  const c2 = extractIpDuplicateConflict({
    statusCode: 409,
    body: {
      code: "ip_docket_duplicate",
      matching_dockets: [
        "  MARK STRING  ",
        "   ",
        null,
        { id: "dk-a", title: "Title A", primary_identifier: "TM-1" },
        { docket_id: "dk-b", docket_title: "Title B", application_number: "TM-2" },
        { name: "Name C" },
        {},
      ],
    },
  });
  assert.ok(c2);
  assert.equal(c2.matches.length, 5);
  assert.equal(c2.matches[0].title, "MARK STRING");
  assert.equal(c2.matches[1].identifier, "TM-1");
  assert.equal(c2.matches[2].id, "dk-b");
  assert.equal(c2.matches[2].title, "Title B");
  assert.equal(c2.matches[2].identifier, "TM-2");
  assert.equal(c2.matches[3].title, "Name C");
  assert.equal(c2.matches[4].title, "Existing trademark docket");
  assert.match(c2.message, /identical details already exists/i);

  // Error instance message fallback + no candidate lists
  const errInst = Object.assign(new Error("  Server duplicate notice  "), {
    status: 409,
    code: "ip_docket_duplicate",
  });
  const c3 = extractIpDuplicateConflict(errInst);
  assert.ok(c3);
  assert.equal(c3.message, "Server duplicate notice");
  assert.deepEqual(c3.matches, []);

  // Error instance with blank message falls through to default message
  const blankErr = Object.assign(new Error("   "), {
    status: 409,
    code: "ip_docket_duplicate",
    detail: { duplicates: [] },
  });
  assert.match(extractIpDuplicateConflict(blankErr)!.message, /confirm duplicate creation/i);

  // 3. formatIpAlertBody edge cases
  assert.deepEqual(formatIpAlertBody(null), { summary: "", isUnverifiedDeadline: false });
  assert.deepEqual(formatIpAlertBody(undefined), { summary: "", isUnverifiedDeadline: false });
  assert.deepEqual(formatIpAlertBody("   "), { summary: "", isUnverifiedDeadline: false });
  assert.deepEqual(
    formatIpAlertBody("Renewal due on 2027-04-09 (not a verified legal deadline) /app/ip?docket=123 ."),
    { summary: "Renewal due on 09-04-2027.", isUnverifiedDeadline: true },
  );
  assert.deepEqual(formatIpAlertBody("Hearing scheduled for 2026-12-31"), {
    summary: "Hearing scheduled for 31-12-2026",
    isUnverifiedDeadline: false,
  });
});

test("MOB-011/012 Trademark, Documents, Prosecution, Hearings, Deadlines, Renewals, Alerts, Access, Links & Evidence: rich + sparse/fallback branches", async () => {
  const queue: unknown[] = [];
  const calls: Array<{ path: string; method?: string; body?: unknown; headers?: unknown }> = [];
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    let body: unknown = init?.body;
    if (typeof init?.body === "string") {
      body = JSON.parse(init.body);
    } else if (typeof FormData !== "undefined" && init?.body instanceof FormData) {
      const part = init.body.get("upload") as { bytes?: () => Promise<Uint8Array> } | null;
      if (part && typeof part.bytes === "function") {
        await part.bytes();
      }
      body = init.body.get("metadata_json");
    }
    calls.push({ path, method: init?.method, body, headers: init?.headers });
    assert.ok(queue.length > 0, `No queued response for ${init?.method ?? "GET"} ${path}`);
    return queue.shift() as T;
  };
  const repo = createContractsIpOpsRepository(request);

  // --- getNiceClasses (with & without edition, rich + sparse) ---
  queue.push(
    {
      edition: "NCL(12-2025)",
      in_force_from: "2025-01-01",
      attribution: "WIPO",
      classes: [
        { number: 9, kind: "goods", heading: "Software", note: "Tech" },
        { number: 42, kind: "services", heading: "SaaS", note: null },
      ],
    },
    { classes: [{}] },
  );
  const ncRich = await repo.getNiceClasses("NCL(12-2025)");
  assert.equal(ncRich.classes[1].kind, "services");
  const ncSparse = await repo.getNiceClasses();
  assert.equal(ncSparse.edition, "NCL(12-2025)");
  assert.equal(ncSparse.classes[0].number, 1);
  assert.equal(ncSparse.classes[0].kind, "goods");

  // --- createManualTrademark (rich + minimal) ---
  queue.push(
    { docket: { id: "dk-tm-1", title: "ORCHESTRUM" }, application: { id: "app-1" } },
    {},
  );
  const tm1 = await repo.createManualTrademark({
    title: " ORCHESTRUM ",
    matter_id: " mat-1 ",
    restricted: true,
    asset_title: " ORCHESTRUM ",
    jurisdiction: "IN",
    office: "IP India",
    filing_phase: "filed",
    source_pending_identifier_allocation: false,
    application_number: {
      raw_value: " TM-1 ",
      source: " IP India ",
      effective_from: " 2026-01-01 ",
      is_primary: false,
    },
    mark_kind: "word",
    mark_text: " ORCHESTRUM ",
    classes: [
      { class_number: 9, specification: " Software ", nice_edition: "NCL-12" },
      { class_number: 42, specification: " Cloud " },
    ],
    nice_edition: "NCL-12-FALLBACK",
    applicant_name: " Orchestrum ",
    evidence_reference: " Ref 1 ",
    confirm_duplicate: true,
  });
  assert.equal(tm1.application_id, "app-1");

  const tm2 = await repo.createManualTrademark({
    title: "MINIMAL",
    matter_id: "   ",
    asset_title: "MINIMAL",
    jurisdiction: "IN",
    office: "IP India",
    filing_phase: "draft",
    source_pending_identifier_allocation: true,
    application_number: {
      raw_value: "TM-2",
      source: "Manual",
      effective_from: "2026-01-02",
    },
    mark_kind: "device",
    mark_text: "MINIMAL",
    classes: [{ class_number: 35, specification: "Services" }],
    applicant_name: "Applicant",
    evidence_reference: "Ref 2",
  });
  assert.equal(tm2.application_id, null);

  // Also cover application_number: null branch
  queue.push({ id: "dk-tm-3" });
  await repo.createManualTrademark({
    title: "NO-APP-NO",
    asset_title: "NO-APP-NO",
    jurisdiction: "IN",
    office: "IP India",
    filing_phase: "draft",
    source_pending_identifier_allocation: true,
    application_number: null,
    mark_kind: "word",
    mark_text: "NO-APP-NO",
    classes: [{ class_number: 9, specification: "Goods" }],
    applicant_name: "Applicant",
    evidence_reference: "Ref",
  });

  // --- getIpDocket (rich, alternate-field, sparse, includeInactive true/false) ---
  queue.push(
    {
      id: "dk-1",
      matter_id: "m-1",
      record_type: "trademark",
      title: "FULL MARK",
      primary_identifier: "TM-100",
      status: "ready",
      is_active: true,
      lifecycle_version: 3,
      lifecycle_reason: "OK",
      lifecycle_outcome: "Active",
      restricted: true,
      access_policy_version: 2,
      current_version: 2,
      source_application_on: "2026-01-01",
      source_renewal_due_on: "2036-01-01",
      current_particulars: {
        id: "pv-1",
        docket_id: "dk-1",
        version: 2,
        form_key: "TM-A",
        form_version: "2026.1",
        mark_kind: "composite",
        representation_json: { text: "FULL MARK" },
        classes_json: [
          { class_number: 9, specification: "App", nice_edition: "NCL12" },
          { class_number: 0, specification: "Bad" },
          { class_number: 99, specification: "OutOfRange" },
          null,
        ],
        parties_json: [{ role: "owner", name: "Acme" }, { role: "applicant", name: "" }, null],
        filing_manifest_json: [{ key: "rep" }, "ignored"],
        readiness_status: "ready",
        readiness_errors_json: ["none"],
        finalized_at: "2026-01-02T00:00:00Z",
        created_at: "2026-01-01T00:00:00Z",
      },
      evidence_candidates: [
        {
          id: "ec-1",
          docket_id: "dk-1",
          source_type: "email",
          source_id: "s-1",
          evidence_kind: "receipt",
          suggested_link_kind: "service",
          status: "accepted",
          accepted_effect: "linked",
          created_at: "2026-01-01",
        },
        { id: "ec-2", suggested_link_kind: "instruction" },
        { id: "ec-3", suggested_link_kind: "official_notice" },
        {},
      ],
      title_interests: [
        {
          id: "ti-1",
          interest_type: "assignment",
          party_name: "HoldCo",
          effective_from: "2026-01-01",
          recordal_status: "recorded",
        },
        {},
      ],
      related_right_obligations: [
        {
          id: "ob-1",
          title: "Affidavit",
          obligation_type: "filing",
          status: "done",
          due_on: "2026-06-01",
        },
        {},
      ],
      cost_items: [
        {
          id: "ci-1",
          category: "official_fee",
          description: "Fee",
          amount_minor: 9000,
          currency: "USD",
          amount_withheld: true,
          reconciliation_status: "reconciled",
        },
        {},
      ],
      created_at: "2026-01-01",
      updated_at: "2026-01-02",
    },
    {
      ip_type: "patent",
      application_number: "ALT-APP",
      filing_date: "2025-05-05",
      renewal_due_date: "2035-05-05",
      current_particulars: {
        filing_manifest_json: "not-an-array",
      },
    },
    {
      current_particulars: {
        representation_json: { application_date: "2024-04-04" },
      },
    },
  );
  const dkRich = await repo.getIpDocket("dk-1", true);
  assert.equal(dkRich.evidence_candidates[0].suggested_link_kind, "service");
  assert.equal(dkRich.evidence_candidates[1].suggested_link_kind, "instruction");
  assert.equal(dkRich.evidence_candidates[2].suggested_link_kind, "official_notice");
  assert.equal(dkRich.evidence_candidates[3].suggested_link_kind, "correspondence");
  assert.equal(dkRich.current_particulars?.classes_json.length, 1);
  assert.equal(dkRich.current_particulars?.parties_json.length, 1);
  const dkAlt = await repo.getIpDocket("dk-alt", false);
  assert.equal(dkAlt.id, "dk-alt");
  assert.equal(dkAlt.record_type, "patent");
  assert.equal(dkAlt.primary_identifier, "ALT-APP");
  assert.equal(dkAlt.source_application_on, "2025-05-05");
  const dkRepDate = await repo.getIpDocket("dk-rep");
  assert.equal(dkRepDate.source_application_on, "2024-04-04");

  // --- getIpDocketCoreRecords (rich + sparse) ---
  queue.push({
    assets: [
      { id: "a1", docket_id: "dk-1", asset_kind: "trademark", jurisdiction: "US", title: "Mark" },
      {},
    ],
    applications: [
      {
        id: "app-1",
        docket_id: "dk-1",
        asset_id: "a1",
        office: "USPTO",
        jurisdiction: "US",
        filing_phase: "filed",
        source_pending_identifier_allocation: true,
        version: 2,
      },
      {},
    ],
    proceedings: [
      {
        id: "pr-1",
        docket_id: "dk-1",
        application_id: "app-1",
        proceeding_kind: "opposition",
        side: "opponent",
        office: "IP India",
        jurisdiction: "IN",
        stage: "evidence",
        version: 3,
      },
      { id: "pr-2" },
    ],
    identifiers: [
      {
        id: "id-1",
        docket_id: "dk-1",
        identifier_kind: "registration",
        raw_value: "REG-1",
        normalized_value: "REG1",
        office: "IP India",
        jurisdiction: "IN",
        source: "registry",
        effective_from: "2026-01-01",
        effective_until: "2036-01-01",
        is_primary: true,
        application_id: "app-1",
        proceeding_id: "pr-1",
      },
      { raw_value: "RAW-ONLY" },
      {},
    ],
  });
  const core = await repo.getIpDocketCoreRecords("dk-1");
  assert.equal(core.assets.length, 2);
  assert.equal(core.identifiers[1].normalized_value, "RAW-ONLY");
  assert.equal(core.identifiers[2].normalized_value, "");

  // --- updateIpFilingPhase, updateIpPortfolioDates, createIpDocketVersion, addIpIdentifier ---
  queue.push(
    { id: "app-1", docket_id: "dk-1", asset_id: "a1", office: "IP India", jurisdiction: "IN", filing_phase: "filed", source_pending_identifier_allocation: false, version: 2 },
    {},
  );
  await repo.updateIpFilingPhase("app-1", { expected_version: 1, filing_phase: "filed", source_pending_identifier_allocation: false });
  const fpFallback = await repo.updateIpFilingPhase("app-2", { expected_version: 3, filing_phase: "draft", source_pending_identifier_allocation: true });
  assert.equal(fpFallback.version, 4);

  queue.push(
    { docket_id: "dk-1", current_version: 2, source_application_on: "2026-01-01", source_renewal_due_on: "2036-01-01", source_application_state: "verified", source_renewal_state: "verified" },
    {},
  );
  await repo.updateIpPortfolioDates("dk-1", { expected_current_version: 1, reason: "Updated dates", application_date: "2026-01-01", renewal_due_date: "2036-01-01" });
  const pdFallback = await repo.updateIpPortfolioDates("dk-1", { expected_current_version: 2, reason: "Reason only" });
  assert.equal(pdFallback.source_application_state, "manual");

  queue.push({ id: "dk-1" }, { id: "dk-1" });
  await repo.createIpDocketVersion("dk-1", {
    expected_current_version: 1,
    finalize: true,
    form_key: "TM-M",
    form_version: "2026.2",
    mark_kind: "word",
    representation: { text: "X" },
    classes: [{ class_number: 9, specification: "SW" }],
    parties: [{ role: "applicant", name: "Acme" }],
    filing_manifest: [{ key: "k", label: "L", required: true }],
  });
  await repo.createIpDocketVersion("dk-1", {
    expected_current_version: 2,
    mark_kind: "word",
    representation: {},
    classes: [],
    parties: [],
  });

  queue.push(
    {
      identifier: {
        id: "id-1",
        docket_id: "dk-1",
        identifier_kind: "registration",
        raw_value: "R1",
        normalized_value: "R1",
        office: "IP India",
        jurisdiction: "IN",
        source: "Manual",
        effective_from: "2026-01-01",
        is_primary: true,
      },
      duplicate_candidates: [{ id: "dup-1" }],
    },
    {},
  );
  const idRes1 = await repo.addIpIdentifier("dk-1", {
    identifier_kind: "registration",
    raw_value: " R1 ",
    office: " IP India ",
    jurisdiction: " IN ",
    source: " Manual ",
    effective_from: " 2026-01-01 ",
    effective_until: "2036-01-01",
    is_primary: true,
    application_id: "app-1",
    proceeding_id: "pr-1",
  });
  assert.equal(idRes1.duplicate_count, 1);
  const idRes2 = await repo.addIpIdentifier("dk-1", {
    identifier_kind: "application",
    raw_value: "A1",
    office: "IP India",
    jurisdiction: "IN",
    source: "Manual",
    effective_from: "2026-01-01",
  });
  assert.equal(idRes2.duplicate_count, 0);

  // --- Lifecycle preview & apply (transferred + ready + sparse) ---
  queue.push(
    {
      docket_id: "dk-1",
      from_status: "ready",
      to_status: "transferred",
      expected_lifecycle_version: 2,
      impacts: [
        { impact_kind: "deadline", record_id: "d1", current_state: "open", proposed_outcome: "cancel", blocking: true, blocker_code: "open_deadline" },
        {},
      ],
      blocker_codes: ["open_deadline"],
      requires_exception_acknowledgement: true,
      reopen_without_child_resurrection: false,
    },
    {},
    { docket_id: "dk-1", status: "transferred", is_active: false, lifecycle_version: 3 },
    {},
  );
  await repo.previewIpDocketLifecycle("dk-1", {
    expected_lifecycle_version: 2,
    to_status: "transferred",
    effective_at: "2026-12-30T00:00:00Z",
    reason: "Assigned to subsidiary",
    outcome: "Transferred",
    evidence_ref: "Deed 1",
    successor_docket_id: "dk-2",
    acknowledged_exception_codes: ["open_deadline"],
    linked_matter_handling: "reviewed",
  });
  await repo.previewIpDocketLifecycle("dk-1", {
    expected_lifecycle_version: 2,
    to_status: "ready",
    effective_at: "2026-12-30T00:00:00Z",
    reason: "Reopened docket",
    outcome: "Reopened",
    evidence_ref: "Order 1",
  });
  await repo.applyIpDocketLifecycle("dk-1", {
    expected_lifecycle_version: 2,
    to_status: "transferred",
    effective_at: "2026-12-30T00:00:00Z",
    reason: "Assigned",
    outcome: "Transferred",
    evidence_ref: "Deed 1",
  });
  const lcReady = await repo.applyIpDocketLifecycle("dk-1", {
    expected_lifecycle_version: 3,
    to_status: "ready",
    effective_at: "2026-12-30T00:00:00Z",
    reason: "Reopened",
    outcome: "Active",
    evidence_ref: "Order 2",
  });
  assert.equal(lcReady.is_active, true);
  assert.equal(lcReady.lifecycle_version, 4);

  // --- Documents (taxonomy, list, naming preview, upload, new-version, download, transition, retirement, retire) ---
  queue.push(
    { entries: [{ key: "spec", label: "Spec", is_active: false }, { key: "only_key" }, {}] },
    {
      items: [
        {
          id: "doc-1",
          taxonomy_key: "spec",
          taxonomy_label: "Spec",
          title: "Spec",
          confidentiality: "confidential",
          is_privileged: true,
          current_version: 2,
          versions: [
            { id: "v1", version: 1, original_filename: "a.pdf", display_name: "A.pdf", content_type: "application/pdf", size_bytes: 10, sha256_hex: "a".repeat(64), processing_status: "ready", state: "filed", created_at: "2026-01-01" },
            { original_filename: "b.pdf", state: "invalid_state" },
            {},
          ],
          retirement: { retired_at: "2026-02-01", retired_by_name: "Asha", reason: "Old" },
          read_only_reason: "retired",
        },
        {
          id: "doc-2",
          taxonomy_key: "other",
          confidentiality: "restricted",
          retirement: {},
          read_only_reason: "closed_record",
        },
        { id: "doc-3", confidentiality: "unknown", read_only_reason: "unknown" },
      ],
      next_cursor: "doc-cur-2",
    },
    { items: [] },
  );
  const tax = await repo.getIpDocumentTaxonomy();
  assert.equal(tax[2].label, "Document");
  const docs1 = await repo.listIpDocuments("dk-1", true);
  assert.equal(docs1.items[0].versions[1].state, "draft");
  assert.equal(docs1.items[0].versions[2].display_name, "document");
  assert.equal(docs1.items[1].read_only_reason, "closed_record");
  assert.equal(docs1.items[2].confidentiality, "internal");
  assert.equal(docs1.items[2].read_only_reason, null);
  await repo.listIpDocuments("dk-1", false);

  queue.push(
    { pattern: "{J}_{T}", requested_name: "req.pdf", resolved_name: "res.pdf", conflict_detected: true, warnings: ["dup"], export_safe_name: "exp.pdf" },
    { resolved_name: "only-resolved.pdf" },
    {},
  );
  await repo.previewIpDocumentName({
    asset_type: "Patent",
    client_code: "CL1",
    mark: "M",
    jurisdiction: "IN",
    application_no: "123",
    proceeding_type: "opp",
    proceeding_no: "P1",
    document_type: "spec",
    document_date: "2026-12-30",
    version: 1,
    extension: "pdf",
    existing_names: ["old.pdf"],
  });
  const npRes2 = await repo.previewIpDocumentName({ document_type: "spec", version: 1 });
  assert.equal(npRes2.export_safe_name, "only-resolved.pdf");
  const npRes3 = await repo.previewIpDocumentName({ document_type: "spec", version: 1 });
  assert.equal(npRes3.export_safe_name, "");

  queue.push(
    { document: { id: "doc-up-1" } },
    { id: "doc-up-2" },
    { document: { id: "doc-up-1" } },
    { id: "doc-up-2" },
  );
  await repo.uploadIpDocument(
    { name: "f.pdf", mimeType: "application/pdf", bytes: new Uint8Array([1, 2]) },
    {
      docket_id: "dk-1",
      taxonomy_key: "spec",
      title: "Title",
      confidentiality: "restricted",
      is_privileged: true,
      asset_type: "Patent",
      client_code: "CL",
      mark: "M",
      jurisdiction: "IN",
      application_no: "1",
      proceeding_type: "opp",
      proceeding_no: "2",
      document_date: "2026-12-30",
    },
  );
  await repo.uploadIpDocument(
    { name: "f.bin", mimeType: "", bytes: new Uint8Array([3]) },
    { docket_id: "dk-1", taxonomy_key: "other" },
  );
  await repo.uploadIpDocumentNewVersion(
    "doc-up-1",
    { name: "v2.pdf", mimeType: "application/pdf", bytes: new Uint8Array([4]) },
    {
      expected_current_version: 1,
      asset_type: "Patent",
      client_code: "CL",
      mark: "M",
      jurisdiction: "IN",
      application_no: "1",
      proceeding_type: "opp",
      proceeding_no: "2",
      document_date: "2026-12-30",
    },
  );
  await repo.uploadIpDocumentNewVersion(
    "doc-up-2",
    { name: "v2.bin", mimeType: "", bytes: new Uint8Array([5]) },
    { expected_current_version: 1 },
  );

  // downloadIpDocumentVersion valid + invalid version guards
  const reqBytes = async () => ({
    bytes: new Uint8Array([1]),
    contentType: "application/pdf",
    status: 200,
    contentRange: null,
    cacheControl: null,
  });
  await repo.downloadIpDocumentVersion("doc-1", 1, reqBytes);
  await assert.rejects(() => repo.downloadIpDocumentVersion("doc-1", 0, reqBytes));
  await assert.rejects(() => repo.downloadIpDocumentVersion("doc-1", 1.5, reqBytes));

  queue.push(
    { id: "doc-1" },
    {
      document_id: "doc-1",
      title: "Spec",
      current_version: 2,
      already_retired: false,
      may_retire: false,
      permission_reason: "Blocked",
      blockers: [{ kind: "patent", record_id: "p1", label: "Pat", status: "active", resolution: "Replace" }, {}],
    },
    {},
    { id: "doc-1" },
  );
  await repo.transitionIpDocumentVersion("doc-1", 1, { expected_current_version: 1, expected_state: "draft", target_state: "review" });
  const ret1 = await repo.getIpDocumentRetirement("doc-1");
  assert.equal(ret1.blockers.length, 2);
  const ret2 = await repo.getIpDocumentRetirement("doc-1");
  assert.equal(ret2.title, "Document");
  await repo.retireIpDocument("doc-1", { expected_current_version: 1, reason: "Superseded draft copy" });

  // --- Prosecution & Proceedings ---
  queue.push(
    {
      docket_id: "dk-1",
      lifecycle_status: "ready",
      lifecycle_version: 2,
      current_phase: "examination",
      registry_freshness: "fresh",
      data_quality_gaps: ["gap1"],
      events: [
        {
          id: "ev-1",
          docket_id: "dk-1",
          sequence: 1,
          event_kind: "response",
          source: "registry",
          source_reference: "R1",
          effective_at: "2026-01-01",
          entered_at: "2026-01-01",
          responsible_membership_id: "m1",
          reason: "Replied",
          before_phase: "examination",
          after_phase: "response_filed",
          candidate_status: "confirmed",
          created_at: "2026-01-01",
        },
        {},
      ],
    },
    {},
    { docket_id: "dk-1", lifecycle_version: 2, current_phase: "examination", proposed_phase: "accepted", backdated: true, recalculation_required: true, unresolved_exception_codes: ["e1"] },
    {},
    { id: "ev-2" },
    { id: "ev-3" },
    { id: "pr-1" },
    { id: "pr-2" },
    { proceeding: { id: "pr-1" } },
    { id: "pr-1" },
  );
  await repo.getIpProsecution("dk-1");
  const prosEmpty = await repo.getIpProsecution("dk-1");
  assert.equal(prosEmpty.current_phase, "draft");
  await repo.previewIpProsecutionEvent("dk-1", {
    expected_lifecycle_version: 2,
    expected_application_version: 1,
    application_id: "app-1",
    event_kind: "response",
    source: "registry",
    source_reference: "REF",
    effective_at: "2026-12-30T00:00:00Z",
    responsible_membership_id: "m1",
    reason: "Filed",
    evidence_refs: ["e1"],
    document_refs: ["d1"],
    acknowledged_exception_codes: ["c1"],
  });
  await repo.previewIpProsecutionEvent("dk-1", {
    expected_lifecycle_version: 2,
    event_kind: "filing",
    effective_at: "2026-12-30T00:00:00Z",
    responsible_membership_id: "m1",
    reason: "Minimal",
  });
  await repo.createIpProsecutionEvent("dk-1", {
    expected_lifecycle_version: 2,
    expected_application_version: 1,
    application_id: "app-1",
    event_kind: "response",
    source: "registry",
    source_reference: "REF",
    effective_at: "2026-12-30T00:00:00Z",
    responsible_membership_id: "m1",
    reason: "Filed",
    evidence_refs: ["e1"],
    document_refs: ["d1"],
    acknowledged_exception_codes: ["c1"],
  });
  await repo.createIpProsecutionEvent("dk-1", {
    expected_lifecycle_version: 2,
    event_kind: "filing",
    effective_at: "2026-12-30T00:00:00Z",
    responsible_membership_id: "m1",
    reason: "Minimal",
  });
  await repo.createIpProceeding("dk-1", {
    application_id: "app-1",
    proceeding_kind: "opposition",
    side: "applicant",
    office: "IP India",
    jurisdiction: "IN",
    stage: "notice_filed",
    origin_kind: "watch_hit",
    opposition_number: "OPP-1",
    identifier_source: "Registry",
    identifier_effective_from: "2026-12-30",
  });
  await repo.createIpProceeding("dk-1", {
    proceeding_kind: "rectification",
    side: "respondent",
    office: "IP India",
    jurisdiction: "IN",
    opposition_number: "RECT-1",
  });
  await repo.transitionIpProceedingStage("dk-1", "pr-1", {
    expected_lifecycle_version: 2,
    expected_proceeding_version: 1,
    to_stage: "counter_statement",
    effective_at: "2026-12-30T00:00:00Z",
    responsible_membership_id: "m1",
    reason: "Filed",
    source_reference: "REF",
    outcome: "Pending",
  });
  await repo.transitionIpProceedingStage("dk-1", "pr-1", {
    expected_lifecycle_version: 2,
    expected_proceeding_version: 2,
    to_stage: "hearing",
    effective_at: "2026-12-30T00:00:00Z",
    responsible_membership_id: "m1",
    reason: "Minimal",
  });

  // --- Hearings (all time_status, hearing_mode, status, reminder branches) ---
  queue.push(
    {
      hearings: [
        { id: "h1", ip_docket_id: "dk-1", hearing_on: "2027-01-01", time_status: "exact", hearing_time: "10:00", timezone: "UTC", hearing_mode: "virtual", forum_name: "TMR", purpose: "Arg", status: "completed", created_at: "2026-01-01" },
        { id: "h2", target_id: "dk-t", time_status: "session", status: "adjourned" },
        { id: "h3", status: "cancelled" },
        { id: "h4" },
      ],
    },
    { id: "h5" },
    { id: "h6" },
    { id: "h7" },
    { id: "h5" },
  );
  const hs = await repo.listIpHearings("dk-1");
  assert.equal(hs[1].ip_docket_id, "dk-t");
  assert.equal(hs[2].status, "cancelled");
  assert.equal(hs[3].status, "scheduled");
  await repo.createIpHearing({
    docket_id: "dk-1",
    hearing_on: "2027-01-01",
    time_status: "exact",
    hearing_time: "10:30:00",
    timezone: "UTC",
    forum_name: "TMR",
    judge_name: "Registrar",
    purpose: "Show cause",
    hearing_mode: "physical",
    location_text: "Delhi",
    meeting_url: "https://ignored-for-physical",
    responsible_membership_id: "m1",
    attendee_membership_ids: ["m1"],
    reminder_offsets_hours: [12],
    reminder_channels: ["email"],
    reminder_recipient_membership_ids: ["m1"],
  });
  await repo.createIpHearing({
    docket_id: "dk-1",
    hearing_on: "2027-01-02",
    time_status: "session",
    session_label: "Morning",
    forum_name: "TMR",
    purpose: "Opposition",
    hearing_mode: "virtual",
    meeting_url: "https://meet.example/1",
    responsible_membership_id: "m1",
  });
  await repo.createIpHearing({
    docket_id: "dk-1",
    hearing_on: "2027-01-03",
    time_status: "time_not_published",
    forum_name: "TMR",
    purpose: "Mention",
    hearing_mode: "unknown",
  });
  await repo.updateIpHearing("h5", { docket_id: "dk-1", status: "adjourned", outcome_note: "Next month" });

  // --- Deadlines, Renewals & In-App Notifications ---
  queue.push(
    {
      docket_id: "dk-1",
      rules: [{ id: "r1", key: "k1", jurisdiction: "US", stage: "exam", status: "active" }, {}],
      eligible_rule_version_ids: ["r1"],
      eligible_responsible_membership_ids: ["m1"],
      calendars: [{ id: "c1", key: "ck", name: "US Cal", jurisdiction: "US", status: "active" }, {}],
      deadlines: [
        { id: "dl-1", docket_id: "dk-1", title: "Reply", trigger_kind: "exam", base_date: "2026-01-01", certainty: "certain", result_on: "2026-02-01", explanation: "30d", rule_citation: "R33", is_critical: true, state: "confirmed", version: 2 },
        { id: "dl-2" },
      ],
    },
    {},
    { id: "dl-3" },
    { id: "dl-4" },
    { id: "dl-3" },
    { id: "dl-3" },
    { id: "dl-3" },
  );
  await repo.getIpDeadlineWorkspace("dk-1");
  await repo.getIpDeadlineWorkspace("dk-1");
  await repo.proposeIpDeadline("dk-1", { title: "D1", rule_version_id: "r1", calendar_version_id: "c1", base_date: "2026-12-01", base_date_certainty: "certain", is_critical: false });
  await repo.proposeIpDeadline("dk-1", { title: "D2", rule_version_id: "r1", calendar_version_id: "c1", base_date: null, base_date_certainty: "unknown" });
  await repo.confirmIpDeadline("dl-3", { expected_version: 1, responsibilities: [{ membership_id: "m1", role: "primary", accepted: false }], internal_target_on: "2027-01-01", reminder_offsets_days: [3] });
  await repo.confirmIpDeadline("dl-3", { expected_version: 2, responsibilities: [{ membership_id: "m1", role: "backup" }] });
  await repo.completeIpDeadline("dl-3", { expected_version: 3, evidence_reference: "CBR", attestation: "Filed" });

  queue.push(
    {
      items: [
        {
          id: "t1",
          docket_id: "dk-1",
          term_sequence: 2,
          registration_event_id: "e1",
          renewal_deadline_id: "dl1",
          grace_deadline_id: "dl2",
          state: "instructed",
          version: 2,
          updated_at: "2026-12-01",
          instructions: [
            { id: "i1", row_version: 2, decision: "do_not_renew", status: "recorded", source_channel: "portal", authority_name: "GC", authority_reference: "R1", received_at: "2026-01-01", updated_at: "2026-01-01" },
            { decision: "defer" },
            { decision: "clarification_required" },
            {},
          ],
        },
        { id: "t2" },
      ],
    },
    { id: "t3" },
    { id: "t4" },
    { id: "t3" },
    { id: "t3" },
  );
  const terms = await repo.listIpRenewalTerms("dk-1");
  assert.equal(terms[0].instructions[0].decision, "do_not_renew");
  assert.equal(terms[0].instructions[3].decision, "renew");
  await repo.createIpRenewalTerm("dk-1", { registration_event_id: "e1", renewal_deadline_id: "dl1", grace_deadline_id: "dl2", fee_cost_item_id: "c1" });
  await repo.createIpRenewalTerm("dk-1", { registration_event_id: "e1", renewal_deadline_id: "dl1" });
  await repo.recordIpRenewalInstruction("dk-1", "t3", {
    decision: "renew",
    scope: { scope_kind: "partial" },
    source_channel: "email",
    authority_name: "GC",
    authority_reference: "REF",
    evidence_refs: ["E1"],
    received_at: "2026-12-30T00:00:00Z",
    expected_current_instruction_id: "i1",
    expected_current_row_version: 1,
  });
  await repo.recordIpRenewalInstruction("dk-1", "t3", {
    decision: "defer",
    source_channel: "email",
    authority_name: "GC",
    evidence_refs: [],
    received_at: "2026-12-30T00:00:00Z",
  });

  queue.push(
    {
      items: [
        { id: "n1", docket_id: "dk-1", title: "T1", body: "B1", status: "read", created_at: "2026-01-01", read_at: "2026-01-02" },
        { id: "n2", status: "dismissed" },
        { id: "n3" },
      ],
      next_cursor: "nc2",
    },
    { items: [] },
    { id: "n1", status: "dismissed" },
  );
  const notes = await repo.listIpInAppNotifications("dk-1", true, "nc1");
  assert.equal(notes.items[0].status, "read");
  assert.equal(notes.items[1].status, "dismissed");
  assert.equal(notes.items[2].status, "unread");
  await repo.listIpInAppNotifications("dk-1");
  await repo.updateIpInAppNotification("dk-1", "n1", { expected_status: "read", status: "dismissed" });

  // --- Access, Matter Links & Evidence ---
  queue.push(
    {
      docket_id: "dk-1",
      docket_title: "TM",
      restricted: true,
      access_policy_version: 2,
      linked_matter_id: "m1",
      grants: [
        { id: "g1", subject_type: "team", subject_id: "t1", subject_label: "IP", reason: "OK", revoked_at: null, created_at: "2026-01-01" },
        {},
      ],
      walls: [
        { id: "w1", subject_type: "team", subject_id: "t2", subject_label: "Lit", reason: "Conflict", revoked_at: null, created_at: "2026-01-01" },
        {},
      ],
      active_internal_membership_count: 5,
    },
    { docket_id: "dk-1", access_policy_version: 2, action: "grant", preview_token: "tok-1", visibility_gain_count: 1, visibility_loss_count: 0, warnings: ["w"] },
    { preview_token: "tok-2" },
    { panel: { docket_id: "dk-1" } },
    {},
  );
  const ap = await repo.getIpDocketAccess("dk-1");
  assert.equal(ap.grants[0].subject_type, "team");
  assert.equal(ap.grants[1].subject_type, "membership");
  assert.equal(ap.walls[0].subject_type, "team");
  assert.equal(ap.walls[1].subject_type, "membership");
  await repo.previewIpDocketAccess("dk-1", { action: "grant", expected_access_policy_version: 2, reason: "Add", subject_type: "membership", subject_id: "m1", grant_id: "g1", wall_id: "w1", restricted: true });
  await repo.previewIpDocketAccess("dk-1", { action: "set_restricted", expected_access_policy_version: 2, reason: "Restrict" });
  await repo.applyIpDocketAccess("dk-1", { action: "grant", expected_access_policy_version: 2, reason: "Add", preview_token: "tok-1", subject_type: "membership", subject_id: "m1", grant_id: "g1", wall_id: "w1", restricted: true });
  await repo.applyIpDocketAccess("dk-1", { action: "set_restricted", expected_access_policy_version: 2, reason: "Restrict", preview_token: "tok-2" });

  queue.push(
    {
      links: [
        { id: "l1", docket_id: "dk-1", matter_id: "m1", relation_role: "litigation", effective_from: "2026-01-01", reason: "R", lifecycle: { matter_id: "m1", matter_code: "M1", matter_title: "Lit Matter", matter_status: "open" }, updated_at: "2026-01-01" },
        { id: "l2", relation_role: "invalid", matter_code: "M2", matter_title: "Flat Matter", matter_status: "closed" },
        { id: "l3" },
      ],
    },
    { id: "l4" },
    { id: "l5" },
    { link: { id: "l1" } },
    { id: "l2" },
  );
  const ml = await repo.listIpMatterLinks("dk-1");
  assert.equal(ml[0].matter_title, "Lit Matter");
  assert.equal(ml[1].relation_role, "operational");
  assert.equal(ml[1].matter_title, "Flat Matter");
  assert.equal(ml[2].matter_title, "Linked matter");
  await repo.createIpMatterLink("dk-1", { matter_id: "m1", relation_role: "advisory", reason: "Adv", source_reference: "Ref", expected_docket_updated_at: "2026-01-01" });
  await repo.createIpMatterLink("dk-1", { matter_id: "m2", relation_role: "operational", reason: "Op", expected_docket_updated_at: "2026-01-01" });
  await repo.retireIpMatterLink("dk-1", "l1", { reason: "Done", expected_link_updated_at: "2026-01-01", expected_docket_updated_at: "2026-01-01" });
  await repo.retireIpMatterLink("dk-1", "l2", { reason: "Done", expected_link_updated_at: "2026-01-01", expected_docket_updated_at: "2026-01-01" });

  queue.push(
    {
      candidates: [
        { id: "c1", docket_id: "dk-1", source_type: "mail", source_id: "s1", evidence_kind: "notice", suggested_link_kind: "service", status: "needs_review", created_at: "2026-01-01" },
        { suggested_link_kind: "instruction" },
        { suggested_link_kind: "official_notice" },
        {},
      ],
      discovered_count: 4,
      duplicate_count: 1,
    },
    {},
    { id: "dk-1" },
    { id: "dk-1" },
    { id: "dk-1" },
  );
  const disc1 = await repo.discoverIpEvidence("dk-1");
  assert.equal(disc1.discovered_count, 4);
  const disc2 = await repo.discoverIpEvidence("dk-1");
  assert.equal(disc2.discovered_count, 0);
  await repo.reviewIpEvidence("dk-1", "c1", { expected_status: "needs_review", action: "accept", link_kind: "service", accepted_effect: "custom" });
  await repo.reviewIpEvidence("dk-1", "c1", { expected_status: "needs_review", action: "accept" });
  await repo.reviewIpEvidence("dk-1", "c1", { expected_status: "duplicate", action: "reject" });
  assert.ok(calls.length > 40);
});

test("MOB-011/012 Patents & Directory pickers: rich + sparse/fallback/alternate branches", async () => {
  const queue: unknown[] = [];
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    void path;
    void init;
    assert.ok(queue.length > 0);
    return queue.shift() as T;
  };
  const repo = createContractsIpOpsRepository(request);
  const docPin = {
    kind: "document_version" as const,
    document_id: "doc-1",
    document_version_id: "ver-1",
    content_sha256: "a".repeat(64),
  };
  const regPin = {
    kind: "registry_snapshot" as const,
    snapshot_id: "snap-1",
    raw_sha256: "b".repeat(64),
    normalized_sha256: "c".repeat(64),
  };

  // --- Patent Family: create, get (direct + fallback families array matched & first), correct, source pin shapes ---
  queue.push(
    {
      id: "fam-1",
      docket_id: "dk-f1",
      asset_id: "a-f1",
      version: 2,
      lifecycle_version: 3,
      lifecycle_status: "ready",
      is_active: true,
      created_at: "2026-01-01",
      updated_at: "2026-01-02",
      facts: {
        title: "Invention",
        client_id: "cl-1",
        disclosure_date: "2026-01-01",
        disclosure_narrative: "Narrative",
        source: regPin,
      },
    },
    { families: [{ id: "other" }, { id: "fam-2", title: "Flat Title" }] },
    { families: [{ id: "fam-3", facts: { source: { kind: "document_version", document_id: "d" } } }] },
    { id: "fam-4", facts: { source: { kind: "registry_snapshot", snapshot_id: "s" } } },
  );
  const f1 = await repo.createPatentFamily({
    title: "Invention",
    client_id: "cl-1",
    disclosure_date: "2026-01-01",
    disclosure_narrative: "Narrative",
    source: docPin,
  });
  assert.equal(f1.facts.source?.kind, "registry_snapshot");
  const f2 = await repo.getPatentFamily("fam-2");
  assert.equal(f2.facts.title, "Flat Title");
  const f3 = await repo.correctPatentFamily("fam-3", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    reason: "Clarified claims",
    facts: { title: "T", client_id: "cl-1", disclosure_date: "2026-01-01", disclosure_narrative: "N" },
  });
  assert.equal(f3.facts.source, null);
  const f4 = await repo.correctPatentFamily("fam-4", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    reason: "Updated pin",
    facts: { title: "T", client_id: "cl-1", disclosure_date: "2026-01-01", disclosure_narrative: "N", source: regPin },
  });
  assert.equal(f4.facts.source, null);

  // --- Patent Applications: list (with & without q/cursor), create, get, correct ---
  queue.push(
    {
      applications: [
        {
          id: "pa-1",
          docket_id: "dk-pa1",
          family_id: "fam-1",
          version: 2,
          lifecycle_version: 1,
          lifecycle_status: "ready",
          is_active: true,
          prosecution_phase: "filed",
          created_at: "2026-01-01",
          updated_at: "2026-01-01",
          facts: {
            title: "Complete App",
            application_kind: "complete",
            jurisdiction: "IN",
            office: "IP India",
            filing_date: "2026-01-01",
            publication_date: "2026-06-01",
            identifiers: [
              { identifier_kind: "publication", raw_value: "PUB-1", source: docPin },
              { identifier_kind: "grant", raw_value: "GR-1" },
              { identifier_kind: "application", raw_value: "" },
            ],
            source_pending_identifier_allocation: false,
            source: docPin,
          },
        },
        { id: "pa-2", facts: { application_kind: "unknown_kind" } },
      ],
      next_cursor: "pa-cur-2",
    },
    { applications: [] },
    { id: "pa-1" },
    { id: "pa-1" },
    { id: "pa-1" },
  );
  const apps1 = await repo.listPatentApplications("fam-1", "all", "search", "cur-1");
  assert.equal(apps1.applications[0].facts.identifiers.length, 2);
  assert.equal(apps1.applications[0].facts.identifiers[1].source.kind, "document_version");
  assert.equal(apps1.applications[1].facts.application_kind, "provisional");
  await repo.listPatentApplications("fam-1");
  await repo.createPatentApplication({
    family_id: "fam-1",
    expected_family_version: 1,
    expected_family_lifecycle_version: 1,
    facts: {
      title: "App",
      application_kind: "provisional",
      jurisdiction: "in",
      office: "IP India",
      filing_date: null,
      publication_date: null,
      identifiers: [],
      source_pending_identifier_allocation: true,
      source: docPin,
    },
  });
  await repo.getPatentApplication("pa-1");
  await repo.correctPatentApplication("pa-1", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    reason: "Updated filing info",
    facts: {
      title: "App 2",
      application_kind: "complete",
      jurisdiction: "IN",
      office: "IP India",
      filing_date: "2026-01-01",
      publication_date: null,
      identifiers: [],
      source_pending_identifier_allocation: true,
      source: docPin,
    },
  });

  // --- Patent Parties, Priorities, Prosecution, Proceedings ---
  queue.push(
    {
      collection_sequence: 2,
      parties: [
        {
          id: "pp-1",
          docket_id: "dk-f1",
          sequence: 2,
          is_current: true,
          supersedes_party_id: "pp-0",
          reason: "Added",
          created_at: "2026-01-01",
          fact: {
            role: "applicant",
            name: "Acme",
            client_id: "cl-1",
            address: { address_lines: ["L1"], city: "Pune", region: "MH", postal_code: "411001", country_code: "IN" },
            effective_from: "2026-01-01",
            effective_until: "2030-01-01",
            source: docPin,
          },
        },
        { id: "pp-2", fact: { role: "unknown_role" } },
      ],
    },
    {},
    { id: "pp-3" },
    { id: "pp-4" },
  );
  const p1 = await repo.listPatentParties("dk-f1", true);
  assert.equal(p1.parties[0].fact.role, "applicant");
  assert.equal(p1.parties[1].fact.role, "inventor");
  const p2 = await repo.listPatentParties("dk-f1");
  assert.equal(p2.collection_sequence, 0);
  await repo.createPatentParty("dk-f1", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_party_sequence: 0,
    reason: "Inventor confirmed",
    supersedes_party_id: "pp-1",
    fact: {
      role: "inventor",
      name: "Dr. A",
      client_id: "cl-1",
      address: { address_lines: ["Line 1"], city: "Pune", region: "MH", postal_code: "411001", country_code: "IN" },
      effective_from: "2026-01-01",
      effective_until: "2030-01-01",
      source: docPin,
    },
  });
  await repo.createPatentParty("dk-f1", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_party_sequence: 1,
    reason: "Minimal party",
    fact: {
      role: "agent",
      name: "Agent B",
      address: { address_lines: ["Line 1"], city: "Delhi", country_code: "IN" },
      effective_from: "2026-01-01",
      source: docPin,
    },
  });

  queue.push(
    {
      collection_sequence: 1,
      priorities: [
        { id: "pr-1", application_id: "pa-1", parent_application_id: "pa-0", current_parent_title: "Parent", sequence: 1, relation_kind: "divisional_parent", priority_date: "2025-01-01", withdrawn: true, is_current: false, review_flags: ["late"], reason: "Div", created_at: "2026-01-01" },
        { id: "pr-2", relation_kind: "unknown" },
      ],
    },
    {},
    { id: "pr-3" },
  );
  const prList = await repo.listPatentPriorities("pa-1", true);
  assert.equal(prList.priorities[0].relation_kind, "divisional_parent");
  assert.equal(prList.priorities[1].relation_kind, "priority");
  await repo.listPatentPriorities("pa-1");
  await repo.createPatentPriority("pa-1", {
    parent_application_id: "pa-0",
    relation_kind: "priority",
    priority_date: "2025-01-01",
    source: docPin,
    expected_application_version: 1,
    expected_parent_version: 1,
    expected_lifecycle_version: 1,
    expected_parent_lifecycle_version: 1,
    expected_priority_sequence: 0,
    supersedes_priority_id: "pr-1",
    withdrawn: true,
    reason: "Priority claim recorded",
  });

  queue.push(
    {
      work_sequence: 2,
      records: [
        { id: "pe-1", application_id: "pa-1", sequence: 1, event_kind: "office_action", received_on: "2026-01-01", effective_on: "2026-01-01", before_phase: "filed", after_phase: "examination", reason: "FER", created_at: "2026-01-01" },
        { id: "pe-2", event_kind: "unknown" },
      ],
    },
    {},
    { application_id: "pa-1", work_sequence: 2, current_phase: "filed", proposed_phase: "examination", backdated: true, required_acknowledgements: ["ack"], preview_sha256: "a".repeat(64) },
    { preview_sha256: "b".repeat(64) },
    { id: "pe-3" },
    { id: "pe-4" },
  );
  const pros1 = await repo.listPatentProsecution("pa-1");
  assert.equal(pros1.records[1].event_kind, "filing");
  assert.equal((await repo.listPatentProsecution("pa-1")).work_sequence, 0);
  await repo.previewPatentProsecution("pa-1", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_work_sequence: 0,
    reason: "FER issued",
    event_kind: "office_action",
    received_on: "2026-01-01",
    effective_on: "2026-01-01",
    source: docPin,
    evidence_id: "ev-1",
    expected_phase: "filed",
    exceptional_transition_reason: "Out of order",
  });
  await repo.previewPatentProsecution("pa-1", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_work_sequence: 0,
    reason: "Minimal preview",
    event_kind: "filing",
    received_on: "2026-01-01",
    effective_on: "2026-01-01",
    source: docPin,
    expected_phase: "disclosure",
  });
  await repo.createPatentProsecution("pa-1", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_work_sequence: 0,
    reason: "FER issued",
    event_kind: "office_action",
    received_on: "2026-01-01",
    effective_on: "2026-01-01",
    source: docPin,
    evidence_id: "ev-1",
    expected_phase: "filed",
    exceptional_transition_reason: "Out of order",
    preview_sha256: "a".repeat(64),
    acknowledged_exception_codes: ["ack"],
  });
  await repo.createPatentProsecution("pa-1", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_work_sequence: 1,
    reason: "Minimal create",
    event_kind: "filing",
    received_on: "2026-01-01",
    effective_on: "2026-01-01",
    source: docPin,
    expected_phase: "disclosure",
  });

  queue.push(
    {
      work_sequence: 1,
      records: [
        {
          id: "pgo-1",
          application_id: "pa-1",
          docket_id: "dk-pa1",
          proceeding_kind: "patent_pre_grant_opposition",
          title: "Rep u/s 25(1)",
          counterparty: "Rival",
          side: "opponent",
          office: "IP India",
          jurisdiction: "IN",
          version: 2,
          stage: "hearing",
          operational: false,
          latest: { reason: "Served", proceeding_number: "PGO-1", effective_on: "2026-01-01" },
        },
        { id: "pgo-2" },
      ],
    },
    {},
    { id: "pgo-3" },
    { id: "pgo-4" },
  );
  const procs1 = await repo.listPatentProceedings("pa-1");
  assert.equal(procs1.records[0].side, "opponent");
  assert.equal(procs1.records[1].side, "applicant");
  assert.equal((await repo.listPatentProceedings("pa-1")).work_sequence, 0);
  await repo.createPatentProceeding("pa-1", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_work_sequence: 0,
    reason: "Opposition notice",
    source: docPin,
    received_on: "2026-01-01",
    effective_on: "2026-01-01",
    proceeding_number: " PGO-1 ",
    title: "Rep",
    counterparty: "Rival",
    side: "applicant",
    source_pending_identifier_allocation: false,
  });
  await repo.createPatentProceeding("pa-1", {
    expected_version: 1,
    expected_lifecycle_version: 1,
    expected_work_sequence: 1,
    reason: "Pending number",
    source: docPin,
    received_on: "2026-01-01",
    effective_on: "2026-01-01",
    proceeding_number: null,
    title: "Rep 2",
    counterparty: "Rival 2",
    side: "opponent",
    source_pending_identifier_allocation: true,
  });

  // --- Directory pickers: clients, matters, users, teams (all alternate shapes + filter edges) ---
  queue.push(
    { clients: [{ id: "cl-1", name: "Acme", client_code: "C1", status: "active" }, { id: "cl-2" }], next_cursor: "c2" },
    { items: [{ id: "cl-3" }] },
    {},
    { matters: [{ id: "m1", title: "Matter 1", matter_code: "M1", client_name: "Acme", status: "open" }, { id: "m2" }], next_cursor: "m2" },
    { matters: [] },
    {
      users: [
        { membership_id: "mem-1", full_name: "Asha", email: "a@x.com", role: "partner", membership_active: false },
        { id: "mem-2", email: "b@x.com" },
        { id: "mem-3" },
        {},
      ],
    },
    { teams: [{ id: "tm-1", name: "IP Team", is_active: false }, { id: "tm-2" }, {}] },
    { items: [{ id: "tm-3" }] },
    {},
  );
  const cl1 = await repo.listIpActiveClients("Acme", "c1");
  assert.equal(cl1.clients[1].name, "Client");
  assert.equal((await repo.listIpActiveClients()).clients.length, 1);
  assert.equal((await repo.listIpActiveClients()).clients.length, 0);

  const m1 = await repo.listIpMatters("Matter", "m0");
  assert.equal(m1.matters[1].title, "Matter");
  assert.equal((await repo.listIpMatters()).matters.length, 0);

  const us = await repo.listIpWorkspaceUsers();
  assert.equal(us.length, 3);
  assert.equal(us[1].full_name, "b@x.com");
  assert.equal(us[2].full_name, "Member");

  const tms1 = await repo.listIpWorkspaceTeams();
  assert.equal(tms1.length, 2);
  assert.equal(tms1[1].name, "Team");
  assert.equal((await repo.listIpWorkspaceTeams()).length, 1);
  assert.equal((await repo.listIpWorkspaceTeams()).length, 0);
});



