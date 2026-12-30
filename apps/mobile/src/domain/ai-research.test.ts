import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CITATION_SIGNAL_META,
  CORPUS_LANGUAGES,
  createAiResearchRepository,
  formatStatuteSectionHeading,
  isStatuteSectionVerified,
} from "./ai-research.ts";

test("ai-research helpers verify statute status and format section headings cleanly", () => {
  assert.equal(isStatuteSectionVerified("verified_official"), true);
  assert.equal(isStatuteSectionVerified("verified_licensed"), true);
  assert.equal(isStatuteSectionVerified("provisional"), false);
  assert.equal(isStatuteSectionVerified(null), false);

  assert.equal(formatStatuteSectionHeading("138", "Dishonour of cheque"), "Section 138 — Dishonour of cheque");
  assert.equal(formatStatuteSectionHeading("Article 21", "Protection of life"), "Article 21 — Protection of life");
  assert.equal(formatStatuteSectionHeading("Order 39 Rule 1"), "Order 39 Rule 1");
  assert.equal(formatStatuteSectionHeading("482", "   "), "Section 482");
  assert.ok(CORPUS_LANGUAGES.length >= 2);
  assert.ok(CITATION_SIGNAL_META.red.label.length > 0);
});

test("ai-research repository covers all 18 assistant, authority, answer, statute, and court methods", async () => {
  let answerCall = 0;
  const calls: string[] = [];
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    calls.push(`${init?.method ?? "GET"} ${path}`);

    if (path.startsWith("/api/workspace-assistant/scope-options?")) {
      return {
        items: [{ scope_type: "matter", scope_id: "m-1", label: "M-01", secondary_text: "Acme v Beta" }],
      } as T;
    }
    if (path.startsWith("/api/workspace-assistant/sessions?")) {
      return {
        items: [{ id: "s-1", title: "Draft prep", status: "active", version: 2, scope_state: "permission_changed", scopes: [{ scope_type: "matter", scope_id: "m-1", label: "M-01" }], created_at: "2026-12-01", updated_at: "2026-12-02" }],
        next_cursor: "s-2",
        has_more: true,
      } as T;
    }
    if (path === "/api/workspace-assistant/sessions" && init?.method === "POST") {
      return { id: "s-new", title: "New chat", status: "active", version: 1, scopes: [] } as T;
    }
    if (path === "/api/workspace-assistant/sessions/s-1") {
      return { id: "s-1", title: "Draft prep", status: "active", version: 2, scopes: [] } as T;
    }
    if (path.startsWith("/api/workspace-assistant/sessions/s-1/turns?")) {
      return {
        items: [
          {
            id: "t-1",
            sequence: 1,
            role: "user",
            content: "Summarize stay order",
            citations: [],
            suggested_searches: [],
            proposed_actions: [],
          },
          {
            id: "t-2",
            sequence: 2,
            role: "assistant",
            content: "Stay granted.",
            citations: [{ citation_id: "c-1", title: "Order.pdf", snippet: "Interim stay", kind: "matter_document" }],
            suggested_searches: ["Section 138 NI Act"],
            proposed_actions: [{ proposal_id: "p-1", action_type: "task", title: "Serve order", summary: "By tomorrow" }],
          },
        ],
        next_cursor: "t-0",
      } as T;
    }
    if (path === "/api/workspace-assistant/sessions/s-1/ask") {
      return {
        session: { id: "s-1", version: 3 },
        user_turn: { id: "t-3", sequence: 3, role: "user", content: "Next?" },
        assistant_turn: { id: "t-4", sequence: 4, role: "assistant", content: "Reply." },
      } as T;
    }
    if (path === "/api/workspace-assistant/sessions/s-1/archive") {
      return { id: "s-1", status: "archived", version: 4 } as T;
    }
    if (path === "/api/authorities/search") {
      return {
        results: [
          {
            authority_document_id: "auth-1",
            title: "Dashrath Rupsingh Rathod",
            court_name: "Supreme Court of India",
            forum_level: "supreme_court",
            document_type: "judgment",
            decision_date: "2014-08-01",
            neutral_citation: "2014 INSC 511",
            adverse_count: 2,
            signal_color: "red",
            total_incoming_citations: 50,
          },
          {
            authority_document_id: "auth-2",
            title: "Uncited Order",
            adverse_count: 0,
            total_incoming_citations: 0,
            signal_color: "unknown_color",
          },
        ],
        total_after_filter: 2,
        coverage_notice: "SC + 25 HCs",
        corpus_coverage: { scope_summary: "Verified corpus" },
      } as T;
    }
    if (path === "/api/authorities/documents/auth-1") {
      return {
        id: "auth-1",
        title: "Dashrath Rupsingh Rathod",
        court_name: "Supreme Court of India",
        forum_level: "supreme_court",
        judges: ["Justice T.S. Thakur"],
        sections_cited: ["Section 138 NI Act"],
        pages: [{ page_number: 1, text: "Held that..." }],
      } as T;
    }
    if (path === "/api/authorities/auth-1/treatments") {
      return {
        authority_document_id: "auth-1",
        total_incoming: 5,
        adverse_count: 1,
        has_adverse_treatment: true,
        worst_treatment: "overruled",
        signal_color: "mixed",
        present_colors: ["red", "green"],
        counts_by_treatment: { overruled: 1, followed: 4 },
        buckets: [
          {
            treatment: "overruled",
            signal_color: "red",
            count: 1,
            samples: [
              {
                citing_authority_document_id: "auth-9",
                citing_title: "Later SC Judgment",
                citation_text: "2015 Amendment",
                treatment: "overruled",
                citing_bench_strength: 3,
                paragraph_ref: "para 12",
              },
            ],
          },
        ],
        proposition_treatments: [
          { proposition_text: "Territorial jurisdiction", signal_color: "red", is_mixed: true, treatments: ["overruled"], citing_count: 2 },
        ],
        statutory_treatments: [
          { statute_name: "NI Act", section_number: "138", statutory_outcome: "amended", signal_color: "orange", citing_count: 3 },
        ],
      } as T;
    }
    if (path.startsWith("/api/research/answers?")) {
      return { items: [{ id: "ans-1", status: "answered", query: "Sec 138", created_at: "2026-12-01" }] } as T;
    }
    if (path === "/api/research/answers" && init?.method === "POST") {
      return {
        id: "ans-1",
        status: "answered",
        query: "Sec 138 territorial jurisdiction",
        sources: [
          {
            number: 1,
            id: "auth-1",
            kind: "judgment",
            title: "Dashrath",
            citation: "2014 INSC 511",
            court: "SC",
            decision_date: "2014-08-01",
            repealed: false,
            treatment_signal: { adverse_count: 1, worst_treatment: "overruled" },
          },
        ],
        answer: {
          law_checked_as_of: "2026-12-19",
          facts_insufficient: false,
          short_answer: { text: "Payee bank branch has jurisdiction.", citations: [1], unsupported: false },
          key_points: ["String bullet", { text: "Cited bullet", citations: [1] }, null],
          missing_facts: ["Cheque date"],
          assumptions: ["Commercial cheque"],
          coverage_gaps: [],
          sections: [
            {
              heading: "Jurisdiction",
              paragraphs: [{ text: "Under Section 142(2).", citations: [1] }],
              steps: [{ text: "File before JMFC.", citations: [1] }],
              timeline: [{ period: "30 days", starts: "Dishonour memo", detail: { text: "Issue statutory notice.", citations: [1] } }, { bad: true }],
            },
            {
              title: "Fallback body section",
              body: "Single text body",
            },
          ],
          authorities: [
            { source: 1, disposition: "contrary", proposition: "Old rule", relevance: "Superseded by 2015 amendment", passage: "Held...", passage_verified: true, paragraph: "14" },
          ],
          disclaimer: "Not legal advice.",
        },
        suggestions: ["Check limitation under s.142"],
      } as T;
    }
    if (path === "/api/research/answers/ans-2") {
      answerCall++;
      return {
        id: "ans-2",
        status: "abstained",
        query: "Unverified",
        sources: [
          { number: 1, id: "sec-1", kind: "statute_section", title: "Sec 138", repealed: true, treatment_signal: { adverse_count: 0 } },
        ],
        answer: { authorities: [], short_answer: "   " },
      } as T;
    }
    if (path === "/api/statutes/") {
      return {
        statutes: [{ id: "st-1", short_name: "NI Act", long_name: "Negotiable Instruments Act, 1881", enacted_year: 1881, jurisdiction: "IN", legal_status: "in_force", section_count: 148, catalog_section_count: 148, coverage_label: "Complete" }],
        total_section_count: 148,
        coverage_label: "Verified",
      } as T;
    }
    if (path === "/api/statutes/st-1/sections") {
      return {
        statute: { short_name: "NI Act", long_name: "Negotiable Instruments Act, 1881" },
        sections: [{ id: "sec-138", section_number: "138", title: "Dishonour of cheque", chapter_title: "Chapter XVII", legal_status: "in_force", verification_status: "verified_official" }],
      } as T;
    }
    if (path === "/api/statutes/st-1/sections/138") {
      return {
        statute: { short_name: "NI Act", long_name: "Negotiable Instruments Act, 1881" },
        section: {
          section_number: "138",
          section_label: "Dishonour of cheque",
          section_text: "Where any cheque drawn...",
          legal_status: "in_force",
          verification_status: "verified_official",
          is_provisional: false,
          source_publisher: "India Code",
          issuing_body: "Parliament",
          exact_source_version: "Act 26 of 1881",
        },
      } as T;
    }
    if (path.startsWith("/api/courts/?")) {
      return { courts: [{ id: "ct-1", name: "Delhi High Court", short_name: "DHC", forum_level: "high_court", jurisdiction: "Delhi", seat_city: "New Delhi" }] } as T;
    }
    if (path === "/api/courts/ct-1") {
      return {
        court: { id: "ct-1", name: "Delhi High Court", forum_level: "high_court" },
        judges: [
          { id: "j-1", honorific: "Justice", full_name: "Prathiba M. Singh", status: "Sitting", mapped_authority_count: 42, is_active: true },
          { id: "j-2", honorific: "Justice", full_name: "Justice Sanjeev Narula", current_position: "Sitting", mapped_authority_count: 35, is_active: true },
        ],
        portfolio_matter_count: 12,
        authority_document_count: 5000,
        recent_authorities: [{ authority_document_id: "auth-1", title: "Recent DHC", decision_date: "2026-12-01", neutral_citation: "2026 DHC 1" }],
      } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  };

  const repo = createAiResearchRepository(request);

  const scopes = await repo.searchScopeOptions("M-01");
  assert.equal(scopes[0].scope_id, "m-1");

  const sessions = await repo.listAssistantSessions("active", "s-0");
  assert.equal(sessions.items[0].scope_state, "permission_changed");
  assert.equal(sessions.has_more, true);

  const created = await repo.createAssistantSession("New chat", [{ scope_type: "matter", scope_id: "m-1" }]);
  assert.equal(created.id, "s-new");

  const loaded = await repo.getAssistantSession("s-1");
  assert.equal(loaded.version, 2);

  const turns = await repo.listAssistantTurns("s-1", { cursor: "t-10", limit: 20 });
  assert.equal(turns.items[1].citations[0].label, "Order.pdf");
  assert.equal(turns.items[1].proposed_actions[0].proposal_id, "p-1");
  await repo.listAssistantTurns("s-1");

  const asked = await repo.askAssistant("s-1", 2, "Next?");
  assert.equal(asked.assistant_turn.content, "Reply.");
  const archived = await repo.archiveAssistantSession("s-1", 3);
  assert.equal(archived.status, "archived");

  const search = await repo.searchAuthorities({ query: "section 138", mode: "contextual", forum_level: "supreme_court", document_type: "judgment", language: "en" });
  assert.equal(search.results[0].signal_color, "red");
  assert.equal(search.results[1].signal_color, "grey");
  assert.equal(search.scope_summary, "Verified corpus");

  const doc = await repo.authorityDocument("auth-1");
  assert.equal(doc.pages[0].page_number, 1);

  const tr = await repo.authorityTreatments("auth-1");
  assert.equal(tr.is_mixed, true);
  assert.equal(tr.buckets[0].samples[0].citing_bench_strength, 3);
  assert.equal(tr.proposition_treatments[0].citing_count, 2);
  assert.equal(tr.statutory_treatments[0].section_number, "138");

  const ansList = await repo.listResearchAnswers("m-1");
  assert.equal(ansList[0].id, "ans-1");

  const createdAns = await repo.createResearchAnswer("Sec 138 territorial jurisdiction", "m-1");
  assert.equal(createdAns.authorities[0].title, "Dashrath");
  assert.equal(createdAns.authorities[0].disposition, "contrary");
  assert.equal(createdAns.sections[0].timeline[0].period, "30 days");
  assert.equal(createdAns.sections[1].paragraphs[0].text, "Single text body");

  const ans2 = await repo.getResearchAnswer("ans-2");
  assert.equal(answerCall, 1);
  assert.equal(ans2.authorities[0].kind, "statute_section");
  assert.equal(ans2.authorities[0].repealed, true);
  assert.equal(ans2.short_answer, null);

  const statutes = await repo.listStatutes();
  assert.equal(statutes.total_section_count, 148);
  const secs = await repo.statuteSections("st-1");
  assert.equal(secs.sections[0].section_label, "Dishonour of cheque");
  const secDetail = await repo.statuteSectionDetail("st-1", "138");
  assert.equal(secDetail.source_reference, "Act 26 of 1881");

  const courts = await repo.listCourts("high_court");
  assert.equal(courts[0].short_name, "DHC");
  const profile = await repo.courtProfile("ct-1");
  assert.equal(profile.judges[0].display_name, "Justice Prathiba M. Singh");
  assert.equal(profile.judges[1].display_name, "Justice Sanjeev Narula");
  assert.equal(profile.recent_authorities[0].id, "auth-1");
  assert.ok(calls.length >= 19);
});

test("ai-research decoders handle sparse/null payloads, reject malformed contracts, and pass 90s timeoutMs on askAssistant", async () => {
  const seenInits: Array<{ path: string; timeoutMs?: number }> = [];
  const sparseRequest = async <T>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> => {
    seenInits.push({ path, timeoutMs: init?.timeoutMs });
    if (path.startsWith("/api/workspace-assistant/scope-options?")) {
      return { items: [{ scope_id: "m-sparse" }] } as T;
    }
    if (path.startsWith("/api/workspace-assistant/sessions?")) {
      return { items: [{ id: "s-sparse", scopes: [{}] }] } as T;
    }
    if (path.startsWith("/api/workspace-assistant/sessions/s-sparse/turns?")) {
      return {
        items: [
          {
            id: "t-sparse",
            citations: [{}, { source_label: "Alt Label", authority_document_id: "ad-1" }],
            proposed_actions: [{}, { id: "p-alt", label: "Alt Action" }],
          },
        ],
      } as T;
    }
    if (path === "/api/workspace-assistant/sessions/s-sparse/ask") {
      return {
        session: { id: "s-sparse" },
        user_turn: { id: "tu-1", role: "user" },
        assistant_turn: { id: "ta-1" },
      } as T;
    }
    if (path === "/api/authorities/search") {
      return {
        results: [
          { authority_document_id: "a-red", adverse_count: 1, total_incoming_citations: 2 },
          { authority_document_id: "a-blue", adverse_count: 0, total_incoming_citations: 3 },
          { authority_document_id: "a-grey" },
        ],
      } as T;
    }
    if (path === "/api/authorities/documents/a-sparse") {
      return { id: "a-sparse", pages: [{}] } as T;
    }
    if (path === "/api/authorities/a-sparse/treatments") {
      return {
        total_incoming: 2,
        adverse_count: 0,
        counts_by_treatment: JSON.parse(
          '{"__proto__":1,"constructor":2,"prototype":3,"bad":"x","followed":2}',
        ),
        buckets: [{ samples: [{}] }],
        proposition_treatments: [{}],
        statutory_treatments: [{}],
      } as T;
    }
    if (path === "/api/authorities/a-zero/treatments") {
      return { total_incoming: 0, adverse_count: 0 } as T;
    }
    if (path === "/api/authorities/a-adv/treatments") {
      return { total_incoming: 2, adverse_count: 1 } as T;
    }
    if (path === "/api/research/answers") {
      if (init?.method === "POST") {
        return {
          id: "ans-sparse",
          sources: [null, { number: 1, kind: "other" }, { number: 2 }],
          answer: {
            short_answer: { summary: "Summary fallback", citations: ["1", "bad"] },
            key_points: [{ content: "Content fallback" }, { text: "" }, 42],
            sections: [
              { paragraphs: [{ text: "Para" }], timeline: [null, { detail: { text: "Step" } }] },
              { content: "Only content" },
              {},
            ],
            authorities: [
              { source: 1, summary: "Fallback rel" },
              { case_name: "Fallback Case", neutral_citation: "2025 SC 1", disposition: "context" },
              { source: 99 },
              {},
            ],
          },
        } as T;
      }
      return { items: [{ id: "ans-s1" }] } as T;
    }
    if (path === "/api/research/answers/ans-empty") {
      return { id: "ans-empty", sources: [{ number: 1 }], answer: null } as T;
    }
    if (path === "/api/statutes/") {
      return { statutes: [{ id: "st-s" }] } as T;
    }
    if (path === "/api/statutes/st-s/sections") {
      return { sections: [{ id: "sec-s" }] } as T;
    }
    if (path === "/api/statutes/st-s/sections/1") {
      return { section: {} } as T;
    }
    if (path === "/api/courts/") {
      return { courts: [{ id: "ct-s" }] } as T;
    }
    if (path === "/api/courts/ct-s") {
      return {
        court: { id: "ct-s" },
        judges: [{ id: "j-s" }, { id: "j-s2", name: "Alt Judge" }],
        recent_authorities: [{ id: "ra-1" }],
      } as T;
    }
    if (path === "/api/courts/bad") {
      return "not-an-object" as T;
    }
    throw new Error(`Unexpected sparse path: ${path}`);
  };

  const repo = createAiResearchRepository(sparseRequest);

  const scopes = await repo.searchScopeOptions("test");
  assert.equal(scopes[0].label, "Record");
  const sessions = await repo.listAssistantSessions();
  assert.equal(sessions.items[0].title, "Workspace conversation");
  assert.equal(sessions.items[0].scopes[0].scope_type, "tenant");
  const turns = await repo.listAssistantTurns("s-sparse", { latest: false });
  assert.equal(turns.items[0].citations[0].label, "Cited record");
  assert.equal(turns.items[0].citations[1].authority_id, "ad-1");
  assert.equal(turns.items[0].proposed_actions[0].title, "Suggested action");

  await repo.askAssistant("s-sparse", 1, "Question?");
  assert.equal(
    seenInits.find((x) => x.path.endsWith("/ask"))?.timeoutMs,
    90_000,
  );

  // includePublicLaw option forwards include_public_law cleanly in the Ask payload
  const askBodies: Array<Record<string, unknown>> = [];
  const publicLawRepo = createAiResearchRepository(async <T>(path: string, init?: RequestInit) => {
    if (path.endsWith("/ask") && typeof init?.body === "string") {
      askBodies.push(JSON.parse(init.body) as Record<string, unknown>);
      return {
        session: { id: "s-pl", version: 2 },
        user_turn: { id: "tu-pl", role: "user", content: "Q" },
        assistant_turn: { id: "ta-pl", role: "assistant", content: "A" },
      } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  });
  await publicLawRepo.askAssistant("s-pl", 1, "Check s.138", undefined, {
    includePublicLaw: true,
  });
  await publicLawRepo.askAssistant("s-pl", 2, "Check workspace only", undefined, {
    includePublicLaw: false,
  });
  assert.equal(askBodies[0]?.include_public_law, true);
  assert.equal(askBodies[1]?.include_public_law, false);

  const search = await repo.searchAuthorities({ query: "q" });
  assert.equal(search.results[0].signal_color, "red");
  assert.equal(search.results[1].signal_color, "blue_i");
  assert.equal(search.results[2].signal_color, "grey");
  assert.equal(search.scope_summary, null);

  const doc = await repo.authorityDocument("a-sparse");
  assert.equal(doc.title, "Judgment");

  const tr = await repo.authorityTreatments("a-sparse");
  assert.equal(tr.signal_color, "blue_i");
  assert.equal(Object.prototype.hasOwnProperty.call(tr.counts_by_treatment, "constructor"), false);
  assert.equal((await repo.authorityTreatments("a-zero")).signal_color, "grey");
  assert.equal((await repo.authorityTreatments("a-adv")).signal_color, "red");

  const listAns = await repo.listResearchAnswers();
  assert.equal(listAns[0].status, "queued");
  const ans = await repo.createResearchAnswer("query");
  assert.equal(ans.short_answer?.text, "Summary fallback");
  assert.equal(ans.authorities[1].title, "Fallback Case");
  assert.equal(ans.authorities[2].title, "Authority [99]");
  assert.equal(ans.authorities[3].title, "Authority");
  const ansEmpty = await repo.getResearchAnswer("ans-empty");
  assert.equal(ansEmpty.authorities[0].title, "Source [1]");

  const st = await repo.listStatutes();
  assert.equal(st.statutes[0].short_name, "Statute");
  const secs = await repo.statuteSections("st-s");
  assert.equal(secs.sections[0].section_number, "");
  const secDet = await repo.statuteSectionDetail("st-s", "1");
  assert.equal(secDet.section_number, "1");

  const cts = await repo.listCourts();
  assert.equal(cts[0].name, "Court");
  const prof = await repo.courtProfile("ct-s");
  assert.equal(prof.judges[0].display_name, "Judge");
  assert.equal(prof.judges[1].display_name, "Alt Judge");

  await assert.rejects(repo.courtProfile("bad"), /court profile/i);
});

test("decodeTurn decodes full AssistantProposedAction schema fields and summary fallbacks, and statuteSections drops dead chapter_title read", async () => {
  const repo = createAiResearchRepository(async <T>(path: string): Promise<T> => {
    if (path.includes("/turns?")) {
      return {
        items: [
          {
            id: "t-real",
            sequence: 2,
            role: "assistant",
            content: "Actions prepared.",
            proposed_actions: [
              {
                proposal_id: "prop-draft",
                action_type: "draft",
                label: "Draft reply",
                href: "/app/matters/m-1/drafts",
                target_type: "matter",
                target_id: "m-1",
                target_label: "MAT-01 — Acme v. Zenith",
                instruction: "Prepare written statement under Order VIII",
                suggested_title: "Written Statement",
                requires_confirmation: true,
                execution_available: true,
                unavailable_reason: null,
              },
              {
                proposal_id: "prop-target",
                action_type: "navigation",
                suggested_title: "Open matter record",
                target_label: "MAT-02 — Beta Dispute",
                requires_confirmation: false,
                execution_available: true,
              },
              {
                proposal_id: "prop-blocked",
                action_type: "field_update",
                label: "Update court name",
                requires_confirmation: true,
                execution_available: false,
                unavailable_reason: "Matter is disposed; edits require reopen.",
              },
            ],
          },
        ],
      } as T;
    }
    if (path === "/api/statutes/st-clean/sections") {
      return {
        statute: { short_name: "BNS", long_name: "Bharatiya Nyaya Sanhita, 2023" },
        sections: [
          {
            id: "sec-1",
            section_number: "103",
            section_label: "Punishment for murder",
            chapter_title: "Should not be read as dead wire field",
            legal_status: "enacted",
            verification_status: "verified_official",
          },
        ],
      } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  });

  const turns = await repo.listAssistantTurns("s-real");
  const [draftAct, targetAct, blockedAct] = turns.items[0].proposed_actions;
  assert.equal(draftAct.proposal_id, "prop-draft");
  assert.equal(draftAct.title, "Draft reply");
  assert.equal(draftAct.summary, "Prepare written statement under Order VIII");
  assert.equal(draftAct.instruction, "Prepare written statement under Order VIII");
  assert.equal(draftAct.target_label, "MAT-01 — Acme v. Zenith");
  assert.equal(draftAct.suggested_title, "Written Statement");
  assert.equal(draftAct.href, "/app/matters/m-1/drafts");
  assert.equal(draftAct.target_type, "matter");
  assert.equal(draftAct.target_id, "m-1");
  assert.equal(draftAct.requires_confirmation, true);
  assert.equal(draftAct.execution_available, true);
  assert.equal(draftAct.unavailable_reason, null);

  assert.equal(targetAct.title, "Open matter record");
  assert.equal(targetAct.summary, "MAT-02 — Beta Dispute");
  assert.equal(targetAct.requires_confirmation, false);
  assert.equal(targetAct.execution_available, true);

  assert.equal(blockedAct.title, "Update court name");
  assert.equal(blockedAct.summary, "Matter is disposed; edits require reopen.");
  assert.equal(blockedAct.execution_available, false);
  assert.equal(blockedAct.unavailable_reason, "Matter is disposed; edits require reopen.");

  const secs = await repo.statuteSections("st-clean");
  assert.equal(secs.sections[0].section_label, "Punishment for murder");
  assert.equal(secs.sections[0].chapter_title, null);
});

test("ai-research rejects blank required strings and handles remaining sparse treatment, statute, and court fallbacks", async () => {
  const repo = createAiResearchRepository(async <T>(path: string): Promise<T> => {
    if (path === "/api/workspace-assistant/sessions/s-blank") {
      return { id: "   " } as T;
    }
    if (path === "/api/authorities/a-empty/treatments") {
      return {} as T;
    }
    if (path === "/api/research/answers/ans-sig-auth") {
      return {
        id: "ans-sig-auth",
        sources: [
          {
            number: 1,
            id: "auth-sig",
            kind: "judgment",
            title: "Signal Without Numeric Count",
            treatment_signal: { worst_treatment: "distinguished" },
          },
        ],
        answer: {
          authorities: [{ source: 1 }],
        },
      } as T;
    }
    if (path === "/api/research/answers/ans-sig-src") {
      return {
        id: "ans-sig-src",
        sources: [
          {
            number: 1,
            id: "auth-src",
            title: "Source Fallback Signal",
            treatment_signal: {},
          },
        ],
        answer: {
          authorities: [],
        },
      } as T;
    }
    if (path === "/api/statutes/st-1/sections/138") {
      return { statute: { short_name: "NI Act" } } as T;
    }
    if (path === "/api/courts/ct-empty") {
      return {} as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  });

  await assert.rejects(() => repo.getAssistantSession("s-blank"), /session id/i);

  const emptyTreatments = await repo.authorityTreatments("a-empty");
  assert.equal(emptyTreatments.total_incoming, 0);
  assert.equal(emptyTreatments.adverse_count, 0);
  assert.equal(emptyTreatments.signal_color, "grey");

  const sigAuth = await repo.getResearchAnswer("ans-sig-auth");
  assert.equal(sigAuth.authorities[0].adverse_count, 0);
  assert.equal(sigAuth.authorities[0].worst_treatment, "distinguished");

  const sigSrc = await repo.getResearchAnswer("ans-sig-src");
  assert.equal(sigSrc.authorities[0].adverse_count, 0);
  assert.equal(sigSrc.authorities[0].worst_treatment, null);

  const secDetail = await repo.statuteSectionDetail("st-1", "138");
  assert.equal(secDetail.statute_short_name, "NI Act");
  assert.equal(secDetail.section_number, "138");

  await assert.rejects(() => repo.courtProfile("ct-empty"), /court id/i);
});



