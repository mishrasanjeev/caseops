import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceParityRepository } from "./workspace-parity.ts";
import { createAiResearchRepository } from "./ai-research.ts";
import { createContractsIpOpsRepository } from "./contracts-ip-ops.ts";
import { createRepository } from "./repository.ts";

test("globalSearch calls canonical trailing-slash paths, uses query= for notices, and respects capabilities", async () => {
  const calls: { path: string; method?: string; body?: string }[] = [];
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    calls.push({
      path,
      method: init?.method,
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    if (path.startsWith("/api/matters/?")) {
      return {
        matters: [{ id: "m1", matter_code: "LIT-01", title: "Acme v. Zenith", status: "active" }],
      } as T;
    }
    if (path.startsWith("/api/clients/?")) {
      return {
        clients: [{ id: "c1", name: "Acme Corp", client_type: "corporate", city: "Mumbai" }],
      } as T;
    }
    if (path.startsWith("/api/contracts/?")) {
      return {
        contracts: [{ id: "ct1", contract_code: "CON-01", title: "Cloud MSA", status: "executed" }],
      } as T;
    }
    if (path.startsWith("/api/notices/?")) {
      return {
        notices: [{ id: "n1", subject: "Section 138 Demand", direction: "received", status: "Open", reply_due_on: "2026-12-28" }],
      } as T;
    }
    if (path === "/api/authorities/search") {
      return {
        results: [{ authority_document_id: "a1", title: "Acme SC Judgment", court_name: "Supreme Court", decision_date: "2024-05-01", neutral_citation: "2024 INSC 101" }],
      } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  };

  const parity = createWorkspaceParityRepository(request, [
    "clients:view",
    "authorities:search",
  ]);
  const res = await parity.globalSearch("Acme");
  assert.equal(res.matters.length, 1);
  assert.equal(res.clients.length, 1);
  assert.equal(res.contracts.length, 1);
  assert.equal(res.notices.length, 1);
  assert.equal(res.authorities.length, 1);

  assert.ok(calls.some((c) => c.path === "/api/matters/?q=Acme&limit=5"));
  assert.ok(calls.some((c) => c.path === "/api/clients/?q=Acme&limit=8"));
  assert.ok(calls.some((c) => c.path === "/api/contracts/?q=Acme&limit=5"));
  assert.ok(calls.some((c) => c.path === "/api/notices/?query=Acme&limit=5"));
  const authCall = calls.find((c) => c.path === "/api/authorities/search");
  assert.equal(authCall?.method, "POST");
  assert.equal(JSON.parse(authCall?.body ?? "{}").mode, "keyword");

  // Without clients:view or authorities:search, those endpoints must not be called
  const restrictedCalls: string[] = [];
  const restricted = createWorkspaceParityRepository(
    async <T>(path: string): Promise<T> => {
      restrictedCalls.push(path);
      return { matters: [], contracts: [], notices: [] } as T;
    },
    ["matters:read"],
  );
  await restricted.globalSearch("Acme");
  assert.equal(
    restrictedCalls.some((p) => p.includes("/api/clients") || p.includes("/api/authorities")),
    false,
  );
});

test("recommendation decision uses top-level /api/recommendations/{id}/decisions and past-tense enum", async () => {
  let calledPath = "";
  let calledBody: Record<string, unknown> = {};
  const parity = createWorkspaceParityRepository(async <T>(path: string, init?: RequestInit) => {
    calledPath = path;
    calledBody = JSON.parse(String(init?.body ?? "{}"));
    return {
      id: "rec-1",
      matter_id: "m-1",
      type: "next_best_action",
      title: "Seek urgent interim stay",
      rationale: "Grounded rationale",
      confidence: "high",
      review_required: true,
      status: "accepted",
      assumptions: [],
      missing_facts: [],
      retrieved_authorities: [],
      options: [],
      decisions: [],
      created_at: "2026-12-17T00:00:00Z",
    } as T;
  });
  const updated = await parity.decideRecommendation("rec-1", {
    decision: "accepted",
    notes: "Confirmed with partner",
  });
  assert.equal(calledPath, "/api/recommendations/rec-1/decisions");
  assert.deepEqual(calledBody, {
    decision: "accepted",
    notes: "Confirmed with partner",
  });
  assert.equal(updated.status, "accepted");
});

test("workspace-parity mutations use exact FastAPI routes and optimistic concurrency fields", async () => {
  const seen: { method?: string; path: string; body?: Record<string, unknown> }[] = [];
  const parity = createWorkspaceParityRepository(async <T>(path: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    seen.push({ method: init?.method, path, body });
    if (path === "/api/matters/") return { id: "m-new", matter_code: "LIT-99", title: "New Matter" } as T;
    if (path === "/api/matters/m-new/time-entries") return { id: "te-1" } as T;
    if (path === "/api/notices/n-1") {
      return {
        id: "n-1",
        direction: "received",
        source_kind: "standalone",
        read_only: false,
        subject: "Tax notice",
        status: "Replied",
        reply_required: true,
        reply_sent: true,
        currency: "INR",
        matter_links: [],
        has_file: false,
        updated_at: "2026-12-17T05:00:00Z",
      } as T;
    }
    if (path === "/api/intake/requests/in-1/promote") {
      return {
        id: "in-1",
        title: "Vendor dispute",
        category: "litigation_support",
        priority: "high",
        status: "in_progress",
        requester_name: "Ops Lead",
        description: "Need dispute assessment",
        linked_matter_id: "m-new",
        linked_matter_code: "LIT-99",
        promotable: false,
        created_at: "2026-12-17T00:00:00Z",
      } as T;
    }
    if (path === "/api/cause-lists/preview") {
      return {
        rows: [
          {
            serial_number: 1,
            file_number: "LIT-99",
            court_name: "Delhi High Court",
            case_number: "CS(COMM) 12/2026",
            case_title: "Acme v Zenith",
            judge_name: "Justice A",
            court_item: "Court 4 / Item 11",
            lawyers_appearing: "S. Mishra",
            hearing_date: "2026-12-17",
            source: "hearings",
          },
        ],
      } as T;
    }
    throw new Error(`Unexpected ${path}`);
  });

  await parity.createMatter({
    title: "New Matter",
    matter_code: "LIT-99",
    practice_area: "Litigation",
    forum_level: "high_court",
  });
  await parity.createTimeEntry("m-new", {
    work_date: "2026-12-17",
    description: "Court appearance",
    duration_minutes: 90,
    billable: true,
  });
  await parity.updateNotice("n-1", {
    expected_updated_at: "2026-12-17T01:00:00Z",
    reply_sent: true,
    status: "Replied",
  });
  await parity.promoteIntake("in-1", { matter_code: "LIT-99" });
  const causeRows = await parity.causeListPreview("2026-12-17");

  assert.equal(seen[0].path, "/api/matters/");
  assert.equal(seen[1].path, "/api/matters/m-new/time-entries");
  assert.equal(seen[2].path, "/api/notices/n-1");
  assert.equal(seen[2].body?.expected_updated_at, "2026-12-17T01:00:00Z");
  assert.equal(seen[3].path, "/api/intake/requests/in-1/promote");
  assert.equal(causeRows.length, 1);
  assert.equal(causeRows[0].court_item, "Court 4 / Item 11");
});

test("ai-research repository uses structured scopes array, expected_version, and canonical trailing slashes", async () => {
  const seen: { method?: string; path: string; body?: Record<string, unknown> }[] = [];
  const repo = createAiResearchRepository(async <T>(path: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    seen.push({ method: init?.method, path, body });
    if (path === "/api/workspace-assistant/sessions") {
      return {
        id: "s-1",
        title: "Prep",
        status: "active",
        version: 1,
        scope_state: "current",
        scopes: [{ scope_type: "matter", scope_id: "m-1" }],
      } as T;
    }
    if (path === "/api/workspace-assistant/sessions/s-1/ask") {
      return {
        session: { id: "s-1", title: "Prep", status: "active", version: 2, scope_state: "current", scopes: [] },
        user_turn: { id: "u-1", sequence: 1, role: "user", status: "completed", render_status: "visible", content: "What is next?" },
        assistant_turn: {
          id: "a-1",
          sequence: 2,
          role: "assistant",
          status: "completed",
          render_status: "visible",
          content: "Hearing on 24 Dec.",
          citations: [{ id: "cit-1", label: "Order dated 10 Dec", excerpt: "Listed on 24 Dec" }],
        },
      } as T;
    }
    if (path === "/api/statutes/") {
      return { statutes: [{ id: "st-1", short_name: "CPC", long_name: "Code of Civil Procedure", section_count: 158 }], total_section_count: 158 } as T;
    }
    if (path === "/api/courts/") {
      return { courts: [{ id: "ct-1", name: "Supreme Court of India", forum_level: "supreme_court" }] } as T;
    }
    throw new Error(`Unexpected ${path}`);
  });

  const session = await repo.createAssistantSession("Prep", [{ scope_type: "matter", scope_id: "m-1" }]);
  assert.equal(session.version, 1);
  assert.deepEqual(seen[0].body, {
    title: "Prep",
    scopes: [{ scope_type: "matter", scope_id: "m-1" }],
  });

  const asked = await repo.askAssistant("s-1", 1, "What is next?");
  assert.equal(asked.session.version, 2);
  assert.equal(asked.assistant_turn.citations.length, 1);
  assert.deepEqual(seen[1].body, { expected_version: 1, question: "What is next?" });

  const statutes = await repo.listStatutes();
  assert.equal(statutes.statutes[0].short_name, "CPC");
  const courts = await repo.listCourts();
  assert.equal(courts[0].name, "Supreme Court of India");
  assert.equal(seen[2].path, "/api/statutes/");
  assert.equal(seen[3].path, "/api/courts/");
});

test("contracts-ip-ops uses /api/outside-counsel/spend-records and expected_updated_at on term decisions", async () => {
  const seen: { method?: string; path: string; body?: Record<string, unknown> }[] = [];
  const repo = createContractsIpOpsRepository(async <T>(path: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    seen.push({ method: init?.method, path, body });
    if (path === "/api/contracts/c-1/term-suggestions/t-1/accept") return { id: "t-1", status: "accepted" } as T;
    if (path === "/api/outside-counsel/spend-records") return { id: "sp-1" } as T;
    if (path === "/api/ip/watch/hits/h-1/disposition") return { id: "h-1", disposition: "relevant" } as T;
    throw new Error(`Unexpected ${path}`);
  });

  await repo.decideContractTerm("c-1", "t-1", "accept", "2026-12-17T00:00:00Z");
  await repo.logOutsideCounselSpend({
    matter_id: "m-1",
    counsel_id: "oc-1",
    description: "Appearance fee",
    amount_minor: 5000000,
  });
  await repo.decideWatchHit("h-1", {
    expected_version: 2,
    disposition: "relevant",
    reason: "Identical mark in class 42",
    source_confirmed: true,
  });

  assert.equal(seen[0].path, "/api/contracts/c-1/term-suggestions/t-1/accept");
  assert.equal(seen[0].body?.expected_updated_at, "2026-12-17T00:00:00Z");
  assert.equal(seen[1].path, "/api/outside-counsel/spend-records");
  assert.equal(seen[2].path, "/api/ip/watch/hits/h-1/disposition");
});

test("repository.matters forwards optional status filter only when specific status is chosen", async () => {
  const paths: string[] = [];
  const repo = createRepository(async <T>(path: string) => {
    paths.push(path);
    return { matters: [], next_cursor: null } as T;
  });
  await repo.matters("Acme", null);
  await repo.matters("Acme", null, undefined, "all");
  await repo.matters("Acme", null, undefined, "active");
  assert.equal(paths[0], "/api/matters/?limit=25&q=Acme");
  assert.equal(paths[1], "/api/matters/?limit=25&q=Acme");
  assert.equal(paths[2], "/api/matters/?limit=25&q=Acme&status=active");
});

test("parity.listCourts requests /api/courts/ with optional forum_level and filters client-side by query", async () => {
  const paths: string[] = [];
  const parity = createWorkspaceParityRepository(async <T>(path: string): Promise<T> => {
    paths.push(path);
    return {
      courts: [
        {
          id: "dhc",
          name: "Delhi High Court",
          short_name: "DHC",
          forum_level: "high_court",
          jurisdiction: "NCT of Delhi",
          seat_city: "New Delhi",
        },
        {
          id: "bhc",
          name: "Bombay High Court",
          short_name: "BHC",
          forum_level: "high_court",
          jurisdiction: "Maharashtra & Goa",
          seat_city: "Mumbai",
        },
      ],
    } as T;
  });

  const allHc = await parity.listCourts("high_court");
  assert.equal(paths[0], "/api/courts/?forum_level=high_court");
  assert.equal(allHc.length, 2);

  const mumbaiOnly = await parity.listCourts("high_court", "mumbai");
  assert.equal(mumbaiOnly.length, 1);
  assert.equal(mumbaiOnly[0].short_name, "BHC");

  const unfiltered = await parity.listCourts();
  assert.equal(paths[2], "/api/courts/");
  assert.equal(unfiltered.length, 2);
});

test("Dec 29 workspace-parity covers UDAY-8, MOB-001, MOB-003, MOB-004, MOB-005, and MOB-006 endpoints and decoders", async () => {
  const calls: Array<{ path: string; method?: string; body?: unknown }> = [];
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const body =
      typeof init?.body === "string"
        ? JSON.parse(init.body)
        : init?.body instanceof FormData
          ? "FormData"
          : undefined;
    calls.push({ path, method: init?.method, body });

    // MOB-003 billing & extended invoices
    if (path === "/api/matters/m-1/workspace") {
      return {
        time_entries: [],
        invoices: [
          {
            id: "inv-1",
            invoice_number: "INV-2026-01",
            status: "partially_paid",
            currency: "INR",
            total_amount_minor: 100000,
            amount_received_minor: 40000,
            issued_on: "2026-12-01",
            due_on: "2026-12-31",
          },
        ],
      } as T;
    }
    if (path === "/api/matters/m-1/invoices-ext") {
      return {
        invoices: [
          {
            id: "inv-2",
            invoice_number: "INV-2026-02",
            status: "draft",
            currency: "INR",
            subtotal_amount_minor: 50000,
            tax_amount_minor: 9000,
            total_amount_minor: 59000,
            amount_received_minor: 0,
            balance_due_minor: 59000,
            line_items: [
              {
                id: "li-1",
                invoice_id: "inv-2",
                description: "Drafting",
                duration_minutes: 120,
                unit_rate_amount_minor: 25000,
                line_total_amount_minor: 50000,
              },
            ],
            payments: [],
          },
        ],
      } as T;
    }
    if (path === "/api/matters/m-1/invoices" && init?.method === "POST") {
      return {
        id: "inv-3",
        invoice_number: "INV-2026-03",
        status: "draft",
        currency: "INR",
        total_amount_minor: 75000,
        amount_received_minor: 0,
      } as T;
    }
    if (path.endsWith("/issue")) {
      return {
        id: "inv-2",
        invoice_number: "INV-2026-02",
        status: "issued",
        currency: "INR",
        total_amount_minor: 59000,
        amount_received_minor: 0,
      } as T;
    }
    if (path.endsWith("/void") || path.endsWith("/void-oc")) {
      return {
        id: "inv-2",
        invoice_number: "INV-2026-02",
        status: "void",
        currency: "INR",
        total_amount_minor: 59000,
        amount_received_minor: 0,
      } as T;
    }
    if (path.endsWith("/payments") && init?.method === "POST") {
      return {
        id: "inv-2",
        invoice_number: "INV-2026-02",
        status: "partially_paid",
        currency: "INR",
        total_amount_minor: 59000,
        amount_received_minor: 25000,
        payments: [
          {
            id: "pay-1",
            invoice_id: "inv-2",
            matter_id: "m-1",
            amount_minor: 25000,
            currency: "INR",
            paid_on: "2026-12-29",
            payment_mode: "bank_transfer",
            payment_reference: "UTR123",
          },
        ],
      } as T;
    }

    // MOB-001 company users & manage task + listMattersLite
    if (path === "/api/companies/current/users") {
      return {
        users: [
          {
            membership_id: "mem-1",
            user_id: "u-1",
            full_name: "Priya Sharma",
            email: "priya@firm.in",
            role: "partner",
            membership_active: true,
            user_active: true,
          },
        ],
      } as T;
    }
    if (path === "/api/matters/m-1/tasks/t-1" && init?.method === "PATCH") {
      return { id: "t-1", owner_membership_id: "mem-1" } as T;
    }
    if (path.startsWith("/api/matters/?limit=")) {
      return {
        matters: [{ id: "m-1", matter_code: "MAT-01", title: "Sharma v. Acme", status: "active" }],
      } as T;
    }

    // UDAY-8 client-matter link/unlink & is_primary
    if (path === "/api/clients/c-1") {
      return {
        id: "c-1",
        name: "Sharma Holdings",
        client_type: "corporate",
        kyc_status: "pending",
        matters: [
          {
            matter_id: "m-1",
            matter_code: "MAT-01",
            matter_title: "Sharma v. Acme",
            status: "active",
            role: "petitioner",
            is_primary: true,
          },
        ],
      } as T;
    }
    if (path === "/api/matters/m-2/clients" && init?.method === "POST") {
      return { id: "link-1", matter_id: "m-2", client_id: "c-1", role: "petitioner", is_primary: true } as T;
    }
    if (path === "/api/matters/m-2/clients/c-1" && init?.method === "DELETE") return { ok: true } as T;

    // MOB-004 matter communication emails
    if (path === "/api/matters/m-1/client-verification") {
      return {
        clients: [
          {
            client_id: "c-1",
            client_name: "Sharma Holdings",
            client_type: "corporate",
            primary_contact_email: "legal@sharma.in",
            role: "petitioner",
            is_primary: true,
            status: "verified",
          },
        ],
      } as T;
    }
    if (path === "/api/matters/m-1/communications/email-templates") {
      return {
        templates: [
          {
            id: "tpl-1",
            name: "Hearing update",
            kind: "update",
            subject_template: "Hearing update — {{matter_code}}",
            body_template: "Dear client,",
            is_active: true,
          },
        ],
      } as T;
    }
    if (path === "/api/matters/m-1/communications/email-attachments") {
      return {
        attachment_id: "ea-1",
        filename: "order.pdf",
        content_type: "application/pdf",
        size_bytes: 2048,
        sha256_hex: "a".repeat(64),
      } as T;
    }
    if (path === "/api/matters/m-1/communications/preview-email") {
      return {
        subject: "Hearing update — MAT-01",
        body: "Dear client, next date is 30 Dec.",
        missing_variables: [],
        invalid_placeholders: [],
        preview_token: "ptok-1",
        preview_expires_at: "2026-12-29T10:30:00Z",
        attachments: [{ attachment_id: "ea-1", filename: "order.pdf", size_bytes: 2048, sha256_hex: "a".repeat(64) }],
      } as T;
    }
    if (path === "/api/matters/m-1/communications/send-email") {
      return { id: "comm-1", sent_at: "2026-12-29T10:00:00Z", status: "sent" } as T;
    }

    // MOB-005 tracked case updates source_url
    if (path === "/api/case-tracking/bookmarks/bm-1/updates") {
      return {
        updates: [
          {
            id: "upd-1",
            update_type: "order",
            title: "Interim Order",
            order_date: "2026-12-20",
            source_url: "https://delhihighcourt.nic.in/order-123.pdf",
          },
        ],
      } as T;
    }

    // MOB-006 notices upload & email
    if (path === "/api/notices/upload-policy") {
      return {
        company_id: "co-1",
        max_upload_size_bytes: 20971520,
        remaining_bytes: 100000000,
        state: "ok",
      } as T;
    }
    if (path === "/api/notices/n-1/file" && init?.method === "POST") {
      return {
        id: "n-1",
        direction: "sent",
        source_kind: "standalone",
        read_only: false,
        subject: "Section 138 Notice",
        status: "Open",
        reply_required: true,
        reply_sent: false,
        currency: "INR",
        matter_links: [],
        has_file: true,
        filename: "notice-signed.pdf",
        updated_at: "2026-12-29T10:00:00Z",
      } as T;
    }
    if (path === "/api/notices/n-1/email-recipients") {
      return {
        notice_id: "n-1",
        default_subject: "Legal Notice — Section 138",
        default_body: "Please find attached the notice.",
        has_file: true,
        filename: "notice-signed.pdf",
        recipients: [
          { email: "counterparty@example.in", name: "Acme Legal", source: "notice_party" },
        ],
      } as T;
    }
    if (path === "/api/notices/n-1/preview-email") {
      return {
        notice_id: "n-1",
        source_kind: "standalone",
        recipient_email: "counterparty@example.in",
        recipient_name: "Acme Legal",
        subject: "Legal Notice — Section 138",
        body: "Please find attached the legal notice.",
        include_attachment: true,
        attachment_filename: "notice-signed.pdf",
        attachment_size_bytes: 1024,
        preview_token: "ntok-1",
        expires_at: "2026-12-29T10:30:00Z",
      } as T;
    }
    if (path === "/api/notices/n-1/send-email") {
      return {
        notice_id: "n-1",
        recipient_email: "counterparty@example.in",
        recipient_name: "Acme Legal",
        subject: "Legal Notice — Section 138",
        status: "sent",
        communication_id: "comm-n1",
        attachment_filename: "notice-signed.pdf",
        sent_at: "2026-12-29T10:05:00Z",
        detail: "Notice email sent.",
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

  const parity = createWorkspaceParityRepository(request, ["clients:view", "matters:read", "matters:write"]);

  // MOB-003: amount_received_minor bug fix + extended invoices + PDF
  const billing = await parity.matterBilling("m-1");
  assert.equal(billing.invoices[0].paid_amount_minor, 40000);
  assert.equal(billing.invoices[0].amount_received_minor, 40000);
  assert.equal(billing.invoices[0].balance_due_minor, 60000);
  const extInv = await parity.listMatterInvoicesExtended("m-1");
  assert.equal(extInv[0].line_items.length, 1);
  assert.equal(extInv[0].balance_due_minor, 59000);
  const newInv = await parity.createMatterInvoice("m-1", {
    issued_on: "2026-12-29",
    due_on: "2027-01-15",
    client_name: "Sharma Holdings",
    status: "draft",
    manual_items: [{ description: "Retainer", amount_minor: 75000 }],
  });
  assert.equal(newInv.id, "inv-3");
  assert.equal((await parity.issueMatterInvoice("m-1", "inv-2")).status, "issued");
  assert.equal((await parity.voidMatterInvoice("m-1", "inv-2", { isDraft: true })).status, "void");
  assert.equal((await parity.voidMatterInvoice("m-1", "inv-2", { isDraft: false, reason: "Credit note" })).status, "void");
  const afterPay = await parity.recordMatterInvoicePayment("m-1", "inv-2", {
    amount_minor: 25000,
    payment_mode: "bank_transfer",
    paid_on: "2026-12-29",
    payment_reference: "UTR123",
  });
  assert.equal(afterPay.amount_received_minor, 25000);
  const invPdf = await parity.downloadMatterInvoicePdf("m-1", "inv-2", requestBytes);
  assert.equal(invPdf.bytes.byteLength, 4);

  // MOB-001: company users + manageMatterTask + listMattersLite
  const users = await parity.listCompanyUsers();
  assert.equal(users[0].membership_id, "mem-1");
  await parity.manageMatterTask("m-1", "t-1", { owner_membership_id: "mem-1", expected_updated_at: "2026-12-20T00:00:00Z" });
  const mattersLite = await parity.listMattersLite("Sharma");
  assert.equal(mattersLite.matters[0].matter_code, "MAT-01");

  // UDAY-8: client detail is_primary + link/unlink
  const client = await parity.getClient("c-1");
  assert.equal(client.matters[0].is_primary, true);
  await parity.assignClientToMatter("m-2", { client_id: "c-1", role: "petitioner", is_primary: true });
  await parity.unassignClientFromMatter("m-2", "c-1");

  // MOB-004: matter clients, templates, attachment, preview, send email
  const mClients = await parity.listMatterClients("m-1");
  assert.equal(mClients[0].primary_contact_email, "legal@sharma.in");
  const templates = await parity.listMatterEmailTemplates("m-1");
  assert.equal(templates[0].id, "tpl-1");
  const att = await parity.uploadMatterEmailAttachment("m-1", {
    name: "order.pdf",
    mimeType: "application/pdf",
    bytes: new Uint8Array([1, 2, 3]),
  });
  assert.equal(att.attachment_id, "ea-1");
  const preview = await parity.previewMatterEmail("m-1", {
    subject: "Hearing update",
    body: "Next date is 30 Dec.",
    recipient_email: "legal@sharma.in",
    client_id: "c-1",
    attachment_ids: ["ea-1"],
  });
  assert.equal(preview.preview_token, "ptok-1");
  assert.equal(preview.attachments.length, 1);
  const sent = await parity.sendMatterEmail("m-1", {
    subject: "Hearing update",
    body: "Next date is 30 Dec.",
    recipient_email: "legal@sharma.in",
    client_id: "c-1",
    attachment_ids: ["ea-1"],
    preview_token: "ptok-1",
  });
  assert.equal(sent.status, "sent");

  // MOB-005: tracked case updates source_url + proxied download
  const updates = await parity.listTrackedCaseUpdates("bm-1");
  assert.equal(updates[0].source_url, "https://delhihighcourt.nic.in/order-123.pdf");
  const srcBytes = await parity.downloadTrackedCaseOrderSource("bm-1", "upd-1", requestBytes);
  assert.equal(srcBytes.bytes.byteLength, 4);

  // MOB-006: notice upload policy, upload file, download file, email recipients/preview/send
  const policy = await parity.getNoticeUploadPolicy();
  assert.equal(policy.max_upload_size_bytes, 20971520);
  const uploadedNotice = await parity.uploadNoticeFile("n-1", "2026-12-20T00:00:00Z", {
    name: "notice-signed.pdf",
    mimeType: "application/pdf",
    bytes: new Uint8Array([7, 8, 9]),
  });
  assert.equal(uploadedNotice.has_file, true);
  assert.equal(uploadedNotice.filename, "notice-signed.pdf");
  await parity.downloadNoticeFile("n-1", requestBytes);
  const recipients = await parity.getNoticeEmailRecipients("n-1");
  assert.equal(recipients.recipients[0].email, "counterparty@example.in");
  const nPreview = await parity.previewNoticeEmail("n-1", {
    recipient_email: "counterparty@example.in",
    subject: "Legal Notice",
    body: "Attached.",
    include_attachment: true,
  });
  assert.equal(nPreview.preview_token, "ntok-1");
  const nSent = await parity.sendNoticeEmail("n-1", {
    recipient_email: "counterparty@example.in",
    subject: "Legal Notice",
    body: "Attached.",
    include_attachment: true,
    preview_token: "ntok-1",
  });
  assert.equal(nSent.status, "sent");

  assert.deepEqual(bytePaths, [
    "/api/matters/m-1/invoices/inv-2/download",
    "/api/case-tracking/bookmarks/bm-1/updates/upd-1/source",
    "/api/notices/n-1/download",
  ]);
  assert.ok(calls.some((c) => c.path === "/api/matters/m-1/invoices/inv-2/void" && c.method === "POST"));
  assert.ok(calls.some((c) => c.path === "/api/matters/m-1/invoices/inv-2/void-oc" && c.method === "POST"));
});

test("Dec 29 workspace-parity handles sparse, fallback, and edge payloads across all new decoders", async () => {
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    if (path === "/api/matters/m-sparse/workspace") {
      return {
        time_entries: [{ id: "te-1" }],
        invoices: [{ id: "inv-s1", subtotal_amount_minor: 5000, paid_amount_minor: 1000 }],
      } as T;
    }
    if (path === "/api/matters/m-sparse/invoices-ext") {
      return {
        invoices: [
          {
            id: "inv-s2",
            line_items: [{ id: "li-s1" }],
            payments: [{ id: "p-s1" }],
          },
        ],
      } as T;
    }
    if (path === "/api/matters/m-sparse/invoices" && init?.method === "POST") {
      return { id: "inv-s3" } as T;
    }
    if (path.endsWith("/void") || path.endsWith("/void-oc") || path.endsWith("/payments")) {
      return { id: "inv-s2" } as T;
    }
    if (path === "/api/companies/current/users") {
      return { users: [{ membership_id: "m-u1", email: "only@email.in" }, { membership_id: "m-u2" }] } as T;
    }
    if (path.startsWith("/api/matters/?limit=")) {
      return { matters: [{ id: "m-1" }], next_cursor: "next-c" } as T;
    }
    if (path === "/api/matters/m-1/client-verification") {
      return { clients: [{ client_id: "c-sparse" }] } as T;
    }
    if (path === "/api/matters/m-1/communications/email-templates") {
      return { templates: [{ id: "t-sparse" }] } as T;
    }
    if (path === "/api/matters/m-1/communications/email-attachments") {
      return { attachment_id: "ea-sparse" } as T;
    }
    if (path === "/api/matters/m-1/communications/preview-email") {
      return { missing_variables: ["date"], invalid_placeholders: ["bad"], attachments: [{}] } as T;
    }
    if (path === "/api/matters/m-1/communications/send-email") {
      return { ok: true } as T;
    }
    if (path === "/api/case-tracking/bookmarks/bm-s/updates") {
      return {
        updates: [
          {
            id: "u-obj-ai",
            ai_summary: { summary: "Adjourned", key_points: ["Next hearing Jan 10", ""] },
          },
          {
            id: "u-obj-empty",
            ai_summary: {},
          },
        ],
      } as T;
    }
    if (path === "/api/matters/m-1/clients" && init?.method === "POST") {
      return {} as T;
    }
    if (path === "/api/notices/upload-policy") {
      return { state: "unknown_state" } as T;
    }
    if (path === "/api/notices/n-s/file") {
      return { id: "n-s", direction: "received", subject: "Notice" } as T;
    }
    if (path === "/api/notices/n-s/email-recipients") {
      return { recipients: [{ email: "a@b.in" }] } as T;
    }
    if (path === "/api/notices/n-s/preview-email") {
      return { preview_token: "tok-s" } as T;
    }
    if (path === "/api/notices/n-s/send-email") {
      return { status: "failed" } as T;
    }
    throw new Error(`Unexpected sparse path ${path}`);
  };

  const parity = createWorkspaceParityRepository(request, []);
  const b = await parity.matterBilling("m-sparse");
  assert.equal(b.invoices[0].balance_due_minor, 4000);
  const ext = await parity.listMatterInvoicesExtended("m-sparse");
  assert.equal(ext[0].currency, "INR");
  assert.equal(ext[0].line_items[0].description, "Line item");
  assert.equal(ext[0].payments[0].payment_mode, "Bank transfer");
  await parity.createMatterInvoice("m-sparse", { issued_on: "2026-12-29" });
  await parity.voidMatterInvoice("m-sparse", "inv-s2");
  await parity.recordMatterInvoicePayment("m-sparse", "inv-s2", {
    amount_minor: 100,
    paid_on: "2026-12-29",
    payment_mode: "cash",
  });
  const users = await parity.listCompanyUsers();
  assert.equal(users[0].full_name, "only@email.in");
  assert.equal(users[1].full_name, "Member");
  const ml = await parity.listMattersLite(undefined, "cur-1");
  assert.equal(ml.matters[0].title, "Untitled matter");
  assert.equal(ml.next_cursor, "next-c");

  const mc = await parity.listMatterClients("m-1");
  assert.equal(mc[0].client_name, "Client");
  const mt = await parity.listMatterEmailTemplates("m-1");
  assert.equal(mt[0].name, "Template");
  const ea = await parity.uploadMatterEmailAttachment("m-1", {
    name: "doc.bin",
    mimeType: "",
    bytes: new Uint8Array([1]),
  });
  assert.equal(ea.filename, "doc.bin");
  const mp = await parity.previewMatterEmail("m-1", { recipient_email: "x@y.in" });
  assert.equal(mp.missing_variables[0], "date");
  assert.equal(mp.attachments[0].filename, "attachment");
  await parity.sendMatterEmail("m-1", { recipient_email: "x@y.in", preview_token: "tok" });

  const ups = await parity.listTrackedCaseUpdates("bm-s");
  assert.match(ups[0].ai_summary ?? "", /Adjourned.*Next hearing Jan 10/);
  assert.equal(ups[1].ai_summary, null);
  await parity.downloadTrackedCaseOrderSource(
    "bm-s",
    "u-obj-ai",
    async () => ({
      bytes: new Uint8Array([1]),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: null,
    }),
    true,
  );

  const link = await parity.assignClientToMatter("m-1", { client_id: "c-1" });
  assert.equal(link.matter_id, "m-1");
  assert.equal(link.is_primary, false);

  const pol = await parity.getNoticeUploadPolicy();
  assert.equal(pol.state, "ok");
  await parity.uploadNoticeFile("n-s", "2026-12-20T00:00:00Z", {
    name: "f.bin",
    mimeType: "",
    bytes: new Uint8Array([1]),
  });
  const nr = await parity.getNoticeEmailRecipients("n-s");
  assert.equal(nr.notice_id, "n-s");
  const np = await parity.previewNoticeEmail("n-s", { recipient_email: "a@b.in" });
  assert.equal(np.recipient_email, "a@b.in");
  const ns = await parity.sendNoticeEmail("n-s", { recipient_email: "a@b.in", preview_token: "tok-s" });
  assert.equal(ns.status, "failed");
});

test("workspace-parity sparse/fallback decoder branches across search, timeline, comms, statutes, strategy, recs, calendar, cause-list, tracking, clients, notices, and intake", async () => {
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    if (path.startsWith("/api/matters/?q=")) return { matters: [{ id: "m-1" }] } as T;
    if (path.startsWith("/api/clients/?q=")) return { clients: [{ id: "c-1" }] } as T;
    if (path.startsWith("/api/contracts/?q=")) return { contracts: [{ id: "ct-1" }] } as T;
    if (path.startsWith("/api/notices/?query=")) return { notices: [{ id: "n-1" }] } as T;
    if (path === "/api/authorities/search") return { results: [{ id: "a-1" }] } as T;
    if (path.startsWith("/api/matters/m-1/timeline")) return { items: [{ id: "ev-1" }] } as T;
    if (path === "/api/matters/m-1/communications") return { communications: [{ id: "cm-1" }] } as T;
    if (path === "/api/matters/m-1/statute-references") return { references: [{ id: "sr-1", section_id: "sec-1", statute_id: "st-1" }] } as T;
    if (path === "/api/statutes/") return { statutes: [{ id: "st-1" }] } as T;
    if (path === "/api/statutes/st-1/sections") return { sections: [{ id: "sec-1", title: "Sec Title" }] } as T;
    if (path === "/api/matters/m-1/strategy-entries") return { entries: [{ id: "se-1" }] } as T;
    if (path === "/api/matters/m-1/recommendations") return { recommendations: [{ id: "r-1", matter_id: "m-1", options: [{ id: "o-1" }], decisions: [{ id: "d-1" }] }] } as T;
    if (path.startsWith("/api/calendar/events?")) return { events: [{ id: "cal-1" }] } as T;
    if (path === "/api/cause-lists/preview") return { rows: [{ official_original_values: { court: "Court 1", empty: 42 } }] } as T;
    if (path === "/api/case-tracking/status") return {} as T;
    if (path.startsWith("/api/case-tracking/bookmarks?")) return { bookmarks: [{ id: "bm-1" }] } as T;
    if (path === "/api/case-tracking/search") return { results: [{}] } as T;
    if (path === "/api/clients/?limit=30") return { clients: [{ id: "c-min", name: "Client", matters: [{ matter_id: "m-min" }] }] } as T;
    if (path === "/api/notices/?limit=30&include_total=true") return { notices: [{ id: "n-min", subject: "Notice", matter_links: [{ matter_id: "m-1" }] }] } as T;
    if (path === "/api/notices/summary") return {} as T;
    if (path === "/api/intake/requests") return { requests: [{ id: "in-min", title: "Intake request" }] } as T;
    if (path === "/api/courts/") return { courts: [{ id: "ct-min", name: "Court" }] } as T;
    if (init?.method === "POST" && path === "/api/matters/m-1/drafts") return { id: "d-new" } as T;
    return {} as T;
  };

  const parity = createWorkspaceParityRepository(request);
  assert.equal((await parity.globalSearch("xy")).matters[0].title, "");
  assert.equal((await parity.globalSearch("   ")).matters.length, 0);
  assert.equal((await parity.matterTimeline("m-1"))[0].title, "Event");
  assert.equal((await parity.matterCommunications("m-1"))[0].channel, "note");
  assert.equal((await parity.matterStatutes("m-1"))[0].statute_short_name, "Statute");
  assert.equal((await parity.listStatutesLite())[0].short_name, "Statute");
  assert.equal((await parity.listStatuteSectionsLite("st-1"))[0].section_label, "Sec Title");
  assert.equal((await parity.matterStrategyEntries("m-1"))[0].title, "Strategy entry");
  const recs = await parity.matterRecommendations("m-1");
  assert.equal(recs[0].options[0].label, "Option");
  assert.equal(recs[0].decisions[0].decision, "");
  assert.equal((await parity.createDraft("m-1", { title: "D", draft_type: "brief" })).title, "D");
  assert.equal((await parity.calendarRange("2026-12-01", "2026-12-31"))[0].title, "Event");
  const cl = await parity.causeListPreview("2026-12-29");
  assert.equal(cl[0].court_name, "Court not recorded");
  assert.equal(cl[0].official_original_values?.empty, null);
  assert.equal((await parity.caseTrackingStatus()).enabled, false);
  assert.equal((await parity.listCaseTrackingBookmarks()).bookmarks[0].case_title, "Tracked case");
  assert.equal((await parity.searchTrackedCases({ query: "test" }))[0].case_title, "Tracked case");
  const cls = await parity.listClients();
  assert.equal(cls.clients[0].name, "Client");
  assert.equal(cls.clients[0].matters[0].matter_title, "Untitled matter");
  const nts = await parity.listNotices();
  assert.equal(nts.notices[0].subject, "Notice");
  assert.equal((await parity.noticeSummary()).received_count, 0);
  assert.equal((await parity.listIntake())[0].title, "Intake request");
  assert.equal((await parity.listCourts())[0].name, "Court");

  // Error path on non-object response
  const badParity = createWorkspaceParityRepository(async <T>() => "bad" as T);
  await assert.rejects(() => badParity.noticeSummary());
});

test("workspace-parity passes 90s timeoutMs on sync AI/court endpoints and forwards court_rules_reviewed on draft finalize", async () => {
  const seen: Array<{ path: string; timeoutMs?: number; body?: Record<string, unknown> }> = [];
  const repo = createWorkspaceParityRepository(
    async <T>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> => {
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined;
      seen.push({ path, timeoutMs: init?.timeoutMs, body });
      if (path.endsWith("/recommendations")) {
        return { id: "rec-90", matter_id: "m-1", title: "Forum strategy" } as T;
      }
      if (path.endsWith("/refresh")) {
        return { bookmark: { id: "bm-90", tracked_case: { case_title: "Refreshed" } } } as T;
      }
      return { ok: true } as T;
    },
  );

  await repo.generateRecommendation("m-1", { type: "forum" });
  await repo.generateDraftVersion("m-1", "dr-1", "Focus on limitation");
  await repo.refreshTrackedCaseBookmark("bm-90");
  await repo.transitionDraft("m-1", "dr-1", "finalize", "Checked court rules", true);
  await repo.transitionDraft("m-1", "dr-1", "finalize", "Via options", {
    courtRulesReviewed: false,
  });
  await repo.transitionDraft("m-1", "dr-1", "approve", "Approved", true);

  assert.equal(seen[0].timeoutMs, 90_000);
  assert.equal(seen[1].timeoutMs, 90_000);
  assert.equal(seen[2].timeoutMs, 90_000);
  assert.deepEqual(seen[3].body, {
    notes: "Checked court rules",
    court_rules_reviewed: true,
  });
  assert.deepEqual(seen[4].body, {
    notes: "Via options",
    court_rules_reviewed: false,
  });
  assert.deepEqual(seen[5].body, { notes: "Approved" });
});

test("workspace-parity covers all remaining CRUD methods, optional query filters, multipart byte streams, and fallback branches", async () => {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const uploadedPaths: string[] = [];
  let codeCall = 0;
  let metaCall = 0;

  const repo = createWorkspaceParityRepository(async <T>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? "GET";
    if (init?.body instanceof FormData) {
      uploadedPaths.push(path);
      calls.push({ method, path });
      if (path.includes("/email-attachments")) {
        return { attachment_id: "ea-1", filename: "memo.pdf", size_bytes: 3, sha256_hex: "hex" } as T;
      }
      return { id: "n-up", subject: "Uploaded Notice" } as T;
    }
    const parsedBody =
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, path, body: parsedBody });

    if (path.startsWith("/api/matters/code-available?")) {
      codeCall++;
      if (codeCall === 1) {
        return { available: true, normalised: "MAT-01" } as T;
      }
      return { available: false, suggestion: "MAT-02-A", reason: "Already exists" } as T;
    }
    if (path === "/api/matters/m-1" && method === "GET") {
      metaCall++;
      if (metaCall === 1) {
        return {
          id: "m-1",
          updated_at: "2026-12-30T00:00:00Z",
          practice_area: "Arbitration",
          forum_level: "tribunal",
          opposing_party: "Beta Ltd",
          opposing_counsel: "Adv. Rao",
          judge_name: "Hon. Tribunal",
          court_forum_number: "Court 3",
          item_number: "14",
          filing_date: "2026-01-10",
          has_stay: true,
          has_interim_order: true,
          conflict_status: "cleared",
        } as T;
      }
      return { id: "m-1", updated_at: "2026-12-30T00:00:00Z" } as T;
    }
    if (path === "/api/matters/m-1" && method === "PATCH") {
      return { id: "m-1", title: "Updated Matter" } as T;
    }
    if (path === "/api/matters/m-1/communications" && method === "GET") {
      return {
        communications: [{ id: "cm-in", direction: "inbound", channel: "phone", body: "Client called" }],
      } as T;
    }
    if (path === "/api/matters/m-1/communications" && method === "POST") {
      return { id: "cm-new" } as T;
    }
    if (path === "/api/matters/m-1/statute-references" && method === "POST") {
      return { id: "ref-new" } as T;
    }
    if (path === "/api/matters/m-1/statute-references/ref-1" && method === "DELETE") {
      return {} as T;
    }
    if (path === "/api/matters/m-1/strategy-entries" && method === "POST") {
      return { id: "se-new" } as T;
    }
    if (path === "/api/matters/m-1/drafts/dr-1" && method === "PATCH") {
      return { id: "dr-1", body: "Revised body" } as T;
    }
    if (path === "/api/matters/m-1/drafts/dr-1/generate" && method === "POST") {
      return { id: "dr-1", version: 2 } as T;
    }
    if (path === "/api/matters/m-1/drafts/dr-1/submit" && method === "POST") {
      return { id: "dr-1", status: "submitted" } as T;
    }
    if (path === "/api/matters/m-1/recommendations" && method === "GET") {
      return {
        recommendations: [
          {
            id: "rec-noid",
            matter_id: "m-1",
            options: [{ rank: 2 }, {}],
            decisions: [{}],
          },
        ],
      } as T;
    }
    if (path === "/api/matters/m-1/invoices-ext" && method === "GET") {
      return {
        invoices: [
          {
            id: "inv-ext-1",
            line_items: [{}],
            payments: [{}],
          },
        ],
      } as T;
    }
    if (path === "/api/matters/m-1/workspace" && method === "GET") {
      return {
        time_entries: [],
        invoices: [
          { id: "inv-sub", subtotal_amount_minor: 5000, paid_amount_minor: 2000 },
          { id: "inv-zero" },
        ],
      } as T;
    }
    if (path === "/api/matters/m-1/invoices" && method === "POST") {
      return { id: "inv-created" } as T;
    }
    if (path === "/api/matters/m-1/invoices/inv-1/payments" && method === "POST") {
      return { id: "inv-1" } as T;
    }
    if (path === "/api/matters/m-1/communications/preview-email") {
      return { subject: "S", body: "B", preview_token: "tok-m" } as T;
    }
    if (path === "/api/matters/m-1/communications/send-email") {
      return { sent: true } as T;
    }
    if (path === "/api/authorities/search") {
      return { results: [{ authority_document_id: "auth-min" }] } as T;
    }
    if (path.startsWith("/api/matters/?q=")) return { matters: [] } as T;
    if (path.startsWith("/api/clients/?")) return { clients: [] } as T;
    if (path.startsWith("/api/contracts/?q=")) return { contracts: [] } as T;
    if (path.startsWith("/api/notices/?")) return { notices: [] } as T;
    if (path.startsWith("/api/courts/")) {
      return {
        courts: [
          { id: "c-1", name: "National Company Law Tribunal", short_name: "NCLT", jurisdiction: "West", seat_city: "Mumbai" },
          { id: "c-2", name: "Bare Court" },
        ],
      } as T;
    }
    if (path === "/api/cause-lists/preview") {
      return { rows: [] } as T;
    }
    if (path.startsWith("/api/case-tracking/bookmarks?")) {
      return { bookmarks: [] } as T;
    }
    if (path === "/api/case-tracking/bookmarks" && method === "POST") {
      return { id: "bm-new", tracked_case: { case_title: "Acme v Beta" } } as T;
    }
    if (path === "/api/clients/" && method === "POST") {
      return { id: "cli-new", name: "Acme Corp", client_type: "corporate" } as T;
    }
    if (path.startsWith("/api/notices/summary?")) {
      return { received_count: 2 } as T;
    }
    if (path === "/api/notices/n-1" && method === "GET") {
      return { id: "n-1", subject: "Loaded Notice" } as T;
    }
    if (path === "/api/notices/" && method === "POST") {
      return { id: "n-new", subject: "Demand Notice" } as T;
    }
    if (path === "/api/notices/n-1/preview-email") {
      return { preview_token: "tok-n" } as T;
    }
    if (path === "/api/notices/n-1/send-email") {
      return { status: "sent" } as T;
    }
    if (path.startsWith("/api/intake/requests?")) {
      return { requests: [] } as T;
    }
    if (path === "/api/intake/requests" && method === "POST") {
      return { id: "in-new", title: "New NDA" } as T;
    }
    if (path === "/api/intake/requests/in-1" && method === "PATCH") {
      return { id: "in-1", title: "New NDA", status: "triaging" } as T;
    }
    throw new Error(`Unexpected ${method} ${path}`);
  });

  // checkMatterCode (available + unavailable fallback normalisation)
  const avail = await repo.checkMatterCode("mat-01");
  assert.equal(avail.available, true);
  assert.equal(avail.normalised, "MAT-01");
  const taken = await repo.checkMatterCode("mat-02");
  assert.equal(taken.available, false);
  assert.equal(taken.normalised, "MAT-02");
  assert.equal(taken.suggestion, "MAT-02-A");

  // matterExtendedMeta (full + sparse) & updateMatter
  const fullMeta = await repo.matterExtendedMeta("m-1");
  assert.equal(fullMeta.has_stay, true);
  assert.equal(fullMeta.conflict_status, "cleared");
  const sparseMeta = await repo.matterExtendedMeta("m-1");
  assert.equal(sparseMeta.practice_area, "Litigation");
  assert.equal(sparseMeta.has_stay, false);
  await repo.updateMatter("m-1", { expected_updated_at: "2026-12-30T00:00:00Z", title: "Updated Matter" });

  // Communications (inbound direction + createCommunication)
  const comms = await repo.matterCommunications("m-1");
  assert.equal(comms[0].direction, "inbound");
  await repo.createCommunication("m-1", {
    channel: "email",
    direction: "outbound",
    subject: "Hearing update",
    recipient_name: "Client",
    body: "Adjourned to next month.",
  });

  // Matter statutes add & remove, strategy entry create, draft body update, no-note generate/submit
  await repo.addMatterStatute("m-1", { section_id: "sec-1", relevance: "cited", notes: "Key section" });
  await repo.removeMatterStatute("m-1", "ref-1");
  await repo.createStrategyEntry("m-1", {
    title: "Stay application",
    body: "File IA tomorrow",
    entry_type: "plan",
    status: "active",
  });
  await repo.updateDraftBody("m-1", "dr-1", "Revised body");
  await repo.generateDraftVersion("m-1", "dr-1");
  await repo.transitionDraft("m-1", "dr-1", "submit");

  // Recommendations missing option/decision IDs
  const recs = await repo.matterRecommendations("m-1");
  assert.equal(recs[0].options[0].id, "2");
  assert.equal(recs[0].options[1].id, "0");
  assert.equal(recs[0].decisions[0].id, "");

  // Invoices extended missing line_item/payment IDs, billing fallbacks, invoice & payment notes
  const exts = await repo.listMatterInvoicesExtended("m-1");
  assert.equal(exts[0].line_items[0].id, "");
  assert.equal(exts[0].payments[0].id, "");
  const billing = await repo.matterBilling("m-1");
  assert.equal(billing.invoices[0].total_amount_minor, 5000);
  assert.equal(billing.invoices[0].paid_amount_minor, 2000);
  assert.equal(billing.invoices[1].total_amount_minor, 0);
  assert.equal(billing.invoices[1].paid_amount_minor, 0);
  await repo.createMatterInvoice("m-1", { issued_on: "2026-12-30", notes: "  Note  " });
  await repo.recordMatterInvoicePayment("m-1", "inv-1", {
    amount_minor: 1000,
    paid_on: "2026-12-30",
    payment_mode: "NEFT",
    notes: "  Paid  ",
  });

  // Matter & notice email with trimmed recipient_name + multipart file bytes() execution
  await repo.uploadMatterEmailAttachment("m-1", {
    name: "memo.pdf",
    mimeType: "application/pdf",
    bytes: new Uint8Array([1, 2, 3]),
  });
  await repo.uploadNoticeFile("n-1", "2026-12-30T00:00:00Z", {
    name: "notice.pdf",
    mimeType: "application/pdf",
    bytes: new Uint8Array([7, 8]),
  });
  assert.deepEqual(uploadedPaths, [
    "/api/matters/m-1/communications/email-attachments",
    "/api/notices/n-1/file",
  ]);
  await repo.previewMatterEmail("m-1", { recipient_email: "a@b.in", recipient_name: "  Alice  " });
  await repo.sendMatterEmail("m-1", { recipient_email: "a@b.in", recipient_name: "  Alice  ", preview_token: "tok-m" });
  await repo.previewNoticeEmail("n-1", { recipient_email: "b@c.in", recipient_name: "  Bob  " });
  await repo.sendNoticeEmail("n-1", { recipient_email: "b@c.in", recipient_name: "  Bob  ", preview_token: "tok-n" });

  // Global search authority fallback title/court_name
  const gs = await repo.globalSearch("xy");
  assert.equal(gs.authorities[0].title, "Authority");
  assert.equal(gs.authorities[0].court_name, "");

  // listCourts filter matching short_name, jurisdiction, seat_city, non-match, and forumLevel fallback
  assert.equal((await repo.listCourts("tribunal", "nclt")).length, 1);
  assert.equal((await repo.listCourts("tribunal", "west")).length, 1);
  assert.equal((await repo.listCourts("tribunal", "mumbai")).length, 1);
  assert.equal((await repo.listCourts("tribunal", "nomatch")).length, 0);
  const allCourts = await repo.listCourts("tribunal");
  assert.equal(allCourts[1].forum_level, "tribunal");

  // Cause list preview with court filter, bookmarks with q & cursor, createTrackedCaseBookmark
  await repo.causeListPreview("2026-12-30", "Delhi High Court");
  await repo.listCaseTrackingBookmarks("acme", "cur-1");
  const bm = await repo.createTrackedCaseBookmark({ case_title: "Acme v Beta", cnr_number: "DLHC010123452026" });
  assert.equal(bm.id, "bm-new");

  // Clients list with q & cursor + createClient
  await repo.listClients("acme", "cur-1");
  const cli = await repo.createClient({ name: "Acme Corp", client_type: "corporate" });
  assert.equal(cli.id, "cli-new");

  // Notices with all filters, summary with matterId, getNotice, createNotice
  await repo.listNotices({
    query: "tax",
    direction: "received",
    matter_id: "m-1",
    reply_status: "pending",
    cursor: "cur-1",
  });
  assert.equal((await repo.noticeSummary("m-1")).received_count, 2);
  assert.equal((await repo.getNotice("n-1")).subject, "Loaded Notice");
  assert.equal((await repo.createNotice({ subject: "Demand Notice", direction: "received" })).id, "n-new");

  // Intake list with status & assignedToMe, createIntake, updateIntake
  await repo.listIntake("new", true);
  assert.equal(
    (await repo.createIntake({ title: "New NDA", requester_name: "Priya", description: "Review NDA" })).id,
    "in-new",
  );
  assert.equal((await repo.updateIntake("in-1", { status: "triaging", triage_notes: "Assigned" })).status, "triaging");

  assert.ok(calls.some((c) => c.path.includes("assigned_to_me=true") && c.path.includes("status=new")));
  assert.ok(calls.some((c) => c.path.includes("reply_status=pending") && c.path.includes("cursor=cur-1")));
});



