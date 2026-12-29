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
