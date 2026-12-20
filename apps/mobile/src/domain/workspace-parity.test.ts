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

