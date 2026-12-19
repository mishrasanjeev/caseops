import assert from "node:assert/strict";
import { test } from "node:test";
import { ContractError } from "./contracts.ts";
import {
  createWorkflowsSpacesAdminRepository,
  decodeAccessReviewPage,
  decodeAdminEmployees,
  decodeAdminEthicalWalls,
  decodeAdminTeamList,
  decodeAgentWorkflowCatalog,
  decodeAgentWorkflowRun,
  decodeAiTokenGovernance,
  decodeAudioTranscript,
  decodeBriefAnalysisReport,
  decodeGcPanelDashboard,
  decodeLegalHoldList,
  decodeOwnerProofWallPolicies,
  decodeProductGuideCatalog,
  decodeProductGuideSearch,
  decodeSharedClientSpace,
  decodeSharedSpaceAsk,
  decodeStorageGovernance,
  decodeTenantAiPolicy,
} from "./workflows-spaces-admin.ts";

test("agentic workflows and audio transcript repository decodes catalog, HITL decision, and search", async () => {
  const calls: { path: string; method: string; body?: unknown }[] = [];
  const repo = createWorkflowsSpacesAdminRepository((async (
    path: string,
    init?: RequestInit,
  ) => {
    calls.push({
      path,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (path.startsWith("/api/agentic-workflows/catalog")) {
      return {
        total_builtin_agents: 25,
        categories: ["litigation", "corporate_ma"],
        supported_node_types: ["classify", "human_approval_checkpoint"],
        durable_backend_mode: "temporal",
        temporal_workflow_type: "CaseOpsLegalWorkflow",
        agents: [
          {
            key: "lit-writ-audit",
            name: "Writ Petition Citation & Relief Audit",
            category: "litigation",
            category_label: "Litigation",
            description: "Audits writ reliefs and precedents.",
            has_hitl_checkpoint: true,
            steps: [
              {
                step_id: "s1",
                node_type: "human_approval_checkpoint",
                title: "Partner Review",
                description: "Partner verifies filing strategy",
                depends_on: [],
              },
            ],
          },
        ],
      };
    }
    if (path === "/api/agentic-workflows/runs" && init?.method === "POST") {
      return {
        id: "run-1",
        template_id: null,
        matter_id: "m-1",
        workflow_name: "Writ Petition Citation & Relief Audit",
        builtin_template_key: "lit-writ-audit",
        durable_dispatch_mode: "temporal",
        status: "awaiting_approval",
        current_step_id: "s1",
        step_results: [
          {
            step_id: "s1",
            node_type: "human_approval_checkpoint",
            title: "Partner Review",
            status: "awaiting_approval",
            summary: "Awaiting Partner sign-off.",
            executed_at: "2026-12-19T05:00:00Z",
          },
        ],
        final_output_markdown: null,
        approval_note: null,
        created_at: "2026-12-19T05:00:00Z",
        updated_at: "2026-12-19T05:00:00Z",
      };
    }
    if (path === "/api/agentic-workflows/runs/run-1/decision") {
      return {
        id: "run-1",
        workflow_name: "Writ Petition Citation & Relief Audit",
        durable_dispatch_mode: "temporal",
        status: "completed",
        step_results: [],
        final_output_markdown: "## Approved Output",
        approval_note: "Looks solid.",
        created_at: "2026-12-19T05:00:00Z",
        updated_at: "2026-12-19T05:05:00Z",
      };
    }
    if (path.startsWith("/api/agentic-workflows/audio-transcripts/search")) {
      return {
        query: "arbitration",
        total_hits: 1,
        hits: [
          {
            transcript_id: "tr-1",
            title: "Delhi HC Hearing",
            matter_id: "m-1",
            recording_kind: "court_hearing",
            language_code: "hi-IN",
            segment_index: 2,
            timestamp_label: "04:12",
            start_ms: 252000,
            speaker: "Counsel A",
            matched_text: "Clause 14 mandates arbitration.",
          },
        ],
      };
    }
    throw new Error(`Unexpected path ${path}`);
  }) as any);

  const cat = await repo.workflowCatalog("litigation");
  assert.equal(cat.total_builtin_agents, 25);
  assert.equal(cat.agents[0].has_hitl_checkpoint, true);

  const started = await repo.startWorkflowRun({
    builtin_template_key: "lit-writ-audit",
    matter_id: "m-1",
    inputs: { instructions: "Verify Article 226 maintainability" },
  });
  assert.equal(started.status, "awaiting_approval");
  assert.equal((calls[1].body as any).auto_approve, false);

  const decided = await repo.decideWorkflowRun("run-1", true, "Looks solid.");
  assert.equal(decided.status, "completed");
  assert.equal(decided.final_output_markdown, "## Approved Output");

  const audioHits = await repo.searchAudioTranscripts("arbitration");
  assert.equal(audioHits.total_hits, 1);
  assert.equal(audioHits.hits[0].timestamp_label, "04:12");
});

test("shared client spaces and GC panel decoders enforce isolation flags and spend summaries", async () => {
  const repo = createWorkflowsSpacesAdminRepository((async (
    path: string,
    init?: RequestInit,
  ) => {
    if (path === "/api/shared-spaces/" && init?.method === "POST") {
      return {
        id: "sp-1",
        name: "Series B SPA Room",
        space_slug: "series-b-spa",
        status: "active",
        allow_client_uploads: true,
        allow_shared_ai_qa: true,
        require_portal_mfa: true,
        shared_item_count: 0,
        comment_count: 0,
        participants: [],
        items: [],
        updated_at: "2026-12-19T05:00:00Z",
      };
    }
    if (path === "/api/shared-spaces/sp-1/ask") {
      return {
        space_id: "sp-1",
        question: "What is the liability cap?",
        answer: "Cap is 12 months fees [1].",
        citations: [
          {
            item_id: "item-1",
            citation_label: "[1]",
            title: "Clause 12 Redline",
            item_type: "clause_redline",
            excerpt: "Aggregate liability shall not exceed 12 months fees.",
          },
        ],
        isolated_to_space: true,
        excluded_internal_notes: true,
        shared_items_evaluated: 2,
        generated_at: "2026-12-19T05:10:00Z",
      };
    }
    if (path === "/api/shared-spaces/gc-panel") {
      return {
        company_slug: "acme",
        as_of_date: "2026-12-19",
        active_shared_spaces_count: 4,
        active_shared_matters_count: 3,
        outside_counsel_firms_count: 2,
        pending_deliverables_count: 5,
        overdue_deliverables_count: 1,
        on_track_sla_pct: 91.5,
        avg_redline_turnaround_hours: 14.2,
        spend_summary: {
          currency: "INR",
          total_budget_minor: 500_000_00,
          total_billed_minor: 225_000_00,
          total_approved_minor: 200_000_00,
          utilization_pct: 45.0,
        },
        firms: [
          {
            counsel_id: "oc-1",
            firm_name: "Chambers Alpha LLP",
            firm_city: "New Delhi",
            panel_status: "active",
            active_assignments: 2,
            budget_minor: 300_000_00,
            billed_minor: 150_000_00,
            approved_minor: 140_000_00,
            currency: "INR",
          },
        ],
        pending_deliverables: [],
      };
    }
    throw new Error(`Unexpected path ${path}`);
  }) as any);

  const created = await repo.createSharedSpace({
    name: "Series B SPA Room",
    require_portal_mfa: true,
  });
  assert.equal(created.require_portal_mfa, true);

  const ask = await repo.askSharedSpace("sp-1", "What is the liability cap?");
  assert.equal(ask.isolated_to_space, true);
  assert.equal(ask.excluded_internal_notes, true);
  assert.equal(ask.citations.length, 1);

  const gc = await repo.gcPanelDashboard();
  assert.equal(gc.spend_summary.utilization_pct, 45.0);
  assert.equal(gc.firms[0].firm_name, "Chambers Alpha LLP");
});

test("brief analyzer, product guide, and admin governance decoders validate contracts strictly", () => {
  const brief = decodeBriefAnalysisReport({
    title: "Counter-Affidavit Audit",
    generated_at: "2026-12-19T05:00:00Z",
    char_count: 1200,
    summary: {
      citations_audited: 3,
      adverse_or_caution_signals: 1,
      quote_discrepancies: 1,
      counter_authorities_found: 1,
    },
    cited_authorities: [
      {
        citation_key: "2017-10-scc-1",
        extracted_citation: "(2017) 10 SCC 1",
        signal_color: "green",
        signal_label: "Positive treatment",
        resolved_in_corpus: true,
        authority_document_id: "auth-1",
        resolved_title: "Justice K.S. Puttaswamy v. Union of India",
      },
    ],
    quote_audits: [
      {
        quote_index: 0,
        quoted_text: "Privacy is a fundamental right",
        attributed_citation: "(2017) 10 SCC 1",
        verification_status: "exact_match",
        verification_label: "Exact Match",
        finding_note: "Matches paragraph 320.",
      },
    ],
    statute_references: [
      {
        statute_id: "ipc",
        statute_short_name: "IPC",
        section_number: "420",
        canonical_provision: "IPC Section 420",
        is_repealed_code: true,
        crosswalk_entries: [
          {
            old_act: "IPC",
            old_section: "420",
            new_act: "BNS",
            new_section: "318(4)",
            topic: "Cheating",
            change_summary: "Replaced by BNS s.318(4).",
          },
        ],
      },
    ],
    counter_authorities: [
      {
        authority_document_id: "auth-2",
        title: "Distinguishing Precedent",
        court_name: "Supreme Court of India",
        recommendation_kind: "distinguishes_opponent_authority",
        recommendation_label: "Distinguishes",
        addresses_proposition: "Scope of interim stay",
        verbatim_passage: "The ratio is confined to its facts.",
      },
    ],
  });
  assert.equal(brief.cited_authorities[0].signal_color, "green");
  assert.equal(brief.statute_references[0].crosswalk_entries[0].new_section, "318(4)");

  const guide = decodeProductGuideCatalog({
    display_version: "2026.12",
    updated_on: "2026-12-19",
    sections: [
      {
        id: "vaults",
        title: "Vaults & Review Tables",
        summary: "AI extraction matrices.",
        keywords: ["vault"],
        href: "/guide#vaults",
      },
    ],
  });
  assert.equal(guide.sections.length, 1);

  const search = decodeProductGuideSearch({
    status: "matched",
    query: "vault",
    results: [
      {
        kind: "command",
        id: "cmd-vaults",
        title: "Open Vaults",
        summary: "Launch document review rooms.",
        href: "/app/vaults",
      },
    ],
    permission: null,
    suggested_queries: [],
  });
  assert.equal(search.results[0].kind, "command");

  const emps = decodeAdminEmployees({
    employees: [
      {
        membership_id: "mem-1",
        user_id: "u-1",
        email: "partner@firm.in",
        full_name: "Asha Rao",
        role: "partner",
        employment_status: "active",
        membership_active: true,
      },
    ],
  });
  assert.equal(emps[0].full_name, "Asha Rao");

  const teams = decodeAdminTeamList({
    team_scoping_enabled: true,
    teams: [
      {
        id: "t-1",
        name: "Delhi Litigation",
        slug: "delhi-litigation",
        kind: "team",
        is_active: true,
        member_count: 5,
        assigned_matter_count: 12,
        members: [],
      },
    ],
  });
  assert.equal(teams.team_scoping_enabled, true);

  const walls = decodeAdminEthicalWalls({
    truncated: false,
    walls: [
      {
        id: "w-1",
        matter_id: "m-1",
        matter_code: "MAT-101",
        matter_title: "Acme v. Beta",
        excluded_full_name: "Rohan Verma",
        excluded_email: "rohan@firm.in",
        excluded_role: "partner",
        enforced: true,
        created_at: "2026-12-19T00:00:00Z",
      },
    ],
  });
  assert.equal(walls.walls[0].enforced, true);

  const opWalls = decodeOwnerProofWallPolicies({
    policies: [
      {
        id: "op-1",
        ethical_wall_id: "w-1",
        matter_code: "MAT-101",
        enforce_on_owners: true,
        approval_status: "pending_second_custodian",
      },
    ],
  });
  assert.equal(opWalls[0].enforce_on_owners, true);

  const holds = decodeLegalHoldList({
    has_more: false,
    holds: [
      {
        id: "h-1",
        title: "SEBI Inquiry Hold",
        authority_reference: "SEBI/2026/001",
        status: "draft",
        scope: "company",
        data_class_ids: [],
        updated_at: "2026-12-19T04:00:00Z",
      },
    ],
  });
  assert.equal(holds.holds[0].status, "draft");

  const reviews = decodeAccessReviewPage({
    campaigns: [
      {
        id: "c-1",
        title: "Q4 Restricted Matter Audit",
        reason: "Quarterly certification",
        trigger: "periodic",
        status: "open",
        version: 2,
        created_at: "2026-12-19T00:00:00Z",
        snapshot: {
          target_type: "matter",
          target_title: "MAT-101",
          grants: [
            {
              id: "g-1",
              subject_type: "membership",
              subject_label: "Asha Rao",
            },
          ],
        },
        decisions: [],
      },
    ],
  });
  assert.equal(reviews[0].grants.length, 1);

  const storage = decodeStorageGovernance({
    used_bytes: 2_000_000,
    quota_bytes: 10_000_000,
    state: "ok",
    usage_by_matter: [],
  });
  assert.equal(storage.used_bytes, 2_000_000);

  const aiTokens = decodeAiTokenGovernance({
    firm_used_tokens: 45_000,
    firm_quota_tokens: 500_000,
    firm_state: "ok",
    top_users: [],
    usage_by_purpose_model: [],
  });
  assert.equal(aiTokens.firm_used_tokens, 45_000);

  const policy = decodeTenantAiPolicy({
    workspace_assistant_enabled: true,
    predictive_bench_strategy_enabled: false,
    zero_data_retention_required: true,
    policy_version: 3,
  });
  assert.equal(policy.policy_version, 3);
});

test("phase 3 decoders reject malformed inputs with ContractError", () => {
  assert.throws(() => decodeAgentWorkflowCatalog(null), ContractError);
  assert.throws(() => decodeAgentWorkflowRun({}), ContractError);
  assert.throws(() => decodeAudioTranscript("bad"), ContractError);
  assert.throws(() => decodeSharedClientSpace({ name: "No ID" }), ContractError);
  assert.throws(() => decodeSharedSpaceAsk({}), ContractError);
  assert.throws(() => decodeGcPanelDashboard(123), ContractError);
  assert.throws(() => decodeBriefAnalysisReport([]), ContractError);
});

test("createWorkflowsSpacesAdminRepository covers all 31 endpoints and nested array item decoders", async () => {
  const { createWorkflowsSpacesAdminRepository } = await import("./workflows-spaces-admin.ts");
  const calls: string[] = [];
  const runObj = {
    id: "run-1",
    workflow_name: "Draft Summary",
    status: "awaiting_approval",
    current_step_index: 1,
    total_steps: 2,
    steps: [{ step_index: 0, title: "Extract", status: "completed", summary: "Done" }],
    created_at: "2026-12-19T00:00:00Z",
    updated_at: "2026-12-19T00:00:00Z",
  };
  const transcriptObj = {
    id: "tr-1",
    title: "Hearing Dec 19",
    recording_kind: "court_hearing",
    language_code: "hi",
    status: "completed",
    transcript_text: "Transcript body",
    segments: [{ start_seconds: 0, end_seconds: 12, speaker: "Judge", text: "Heard counsel" }],
    contradictions: [{ claim: "Date", transcript_excerpt: "10 Dec", pleading_excerpt: "12 Dec", severity: "high", explanation: "Date conflict" }],
    created_at: "2026-12-19T00:00:00Z",
  };
  const commentObj = {
    comment_id: "cm-1",
    item_id: "it-1",
    author_name: "Priya",
    author_side: "firm",
    stance: "proposed_revision",
    body: "Propose 12m cap",
    clause_ref: "9.1",
    proposed_redline_text: "Capped at 12 months fees",
    created_at: "2026-12-19T00:00:00Z",
  };
  const itemObj = {
    item_id: "it-1",
    item_type: "redline",
    title: "Clause 9",
    content_text: "Revised liability cap",
    status: "awaiting_client_review",
    shared_by_side: "firm",
    comments: [commentObj],
    shared_at: "2026-12-19T00:00:00Z",
  };
  const spaceObj = {
    id: "sp-1",
    name: "Acme Deal Room",
    status: "active",
    allow_client_uploads: true,
    allow_shared_ai_qa: true,
    require_portal_mfa: false,
    participants: [{ full_name: "Client GC", email: "gc@acme.in", side: "client", organization: "Acme" }],
    items: [itemObj],
    updated_at: "2026-12-19T00:00:00Z",
  };
  const wallPolicyObj = {
    id: "op-1",
    ethical_wall_id: "w-1",
    matter_code: "MAT-1",
    enforce_on_owners: true,
    approval_status: "active",
  };
  const holdObj = {
    id: "h-1",
    title: "SEBI Hold",
    authority_reference: "SEBI/1",
    status: "active",
    scope: "company",
    data_class_ids: ["matters"],
    updated_at: "2026-12-19T00:00:00Z",
  };
  const campaignObj = {
    id: "c-1",
    title: "Q4 Review",
    reason: "Audit",
    trigger: "periodic",
    status: "closed",
    version: 2,
    created_at: "2026-12-19T00:00:00Z",
    snapshot: { target_type: "matter", target_title: "MAT-1", grants: [{ id: "g-1", subject_type: "membership", subject_label: "Asha" }] },
    decisions: [{ grant_id: "g-1", decision: "keep", reason: "Active counsel", created_at: "2026-12-19T00:00:00Z" }],
  };

  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (path.startsWith("/api/agentic-workflows/catalog")) {
      return {
        agents: [{ key: "k1", name: "W1", category: "litigation", description: "D", steps: [{ step_id: "s1", node_type: "classify", title: "Step 1", description: "Check", depends_on: [] }] }],
      } as T;
    }
    if (path === "/api/agentic-workflows/templates") {
      return {
        templates: [{ id: "tpl-1", name: "Custom Tpl", category: "corporate", description: "Desc", steps: [{ step_id: "s1", node_type: "classify", title: "Step 1", description: "Check", depends_on: [] }], is_system_seeded: false, updated_at: "2026-12-19T00:00:00Z" }],
      } as T;
    }
    if (path.startsWith("/api/agentic-workflows/runs") && !init?.method) {
      if (path.includes("/runs/run-1")) return runObj as T;
      return { runs: [runObj] } as T;
    }
    if (path.startsWith("/api/agentic-workflows/runs") && init?.method === "POST") return runObj as T;
    if (path.startsWith("/api/agentic-workflows/audio-transcripts/search")) return { query: "heard", hits: [{ transcript_id: "tr-1", title: "Hearing", snippet: "Heard", start_seconds: 0 }] } as T;
    if (path.startsWith("/api/agentic-workflows/audio-transcripts") && !init?.method) return { transcripts: [transcriptObj] } as T;
    if (path === "/api/agentic-workflows/audio-transcripts" && init?.method === "POST") return transcriptObj as T;
    if (path === "/api/shared-spaces/gc-panel") {
      return {
        active_shared_spaces_count: 1,
        pending_deliverables_count: 1,
        overdue_deliverables_count: 0,
        firms: [{ counsel_id: "co-1", firm_name: "Lex Partners", firm_city: "Mumbai", panel_status: "active", active_assignments: 2, budget_minor: 100000, billed_minor: 50000, approved_minor: 50000 }],
        pending_deliverables: [{ space_id: "sp-1", space_name: "Acme", item_id: "it-1", title: "Clause 9", status: "awaiting_client_review", turnaround_due_on: "2026-12-25", shared_by_side: "firm" }],
      } as T;
    }
    if (path.endsWith("/items")) return itemObj as T;
    if (path.endsWith("/comments")) return commentObj as T;
    if (path.endsWith("/ask")) return { space_id: "sp-1", question: "What is the cap?", answer: "Cap is 12m", citations: [{ item_id: "it-1", title: "Clause 9", excerpt: "Cap" }] } as T;
    if (path.startsWith("/api/shared-spaces/") && !init?.method) {
      if (path.includes("/sp-1")) return spaceObj as T;
      return { spaces: [spaceObj] } as T;
    }
    if (path === "/api/shared-spaces/" && init?.method === "POST") return spaceObj as T;
    if (path === "/api/research/brief-analysis/analyze") {
      return {
        title: "Opposing Brief",
        summary: { citations_audited: 1, corpus_resolved_citations: 1, adverse_or_caution_signals: 1, overruled_or_adverse_count: 1, quotes_audited: 1, exact_quote_matches: 0, quote_discrepancies: 1, statutes_extracted: 1, new_code_crosswalk_matches: 1, counter_authorities_found: 1 },
        cited_authorities: [
          {
            citation_key: "(2014) 9 SCC 129",
            extracted_citation: "(2014) 9 SCC 129",
            authority_document_id: "a1",
            resolved_title: "Dashrath",
            signal_color: "red",
            adverse_count: 1,
            adverse_citing_samples: [{ citing_authority_id: "a2", citing_title: "Later SC", treatment_label: "overruled", evidence_text: "Overruled by statute" }],
          },
        ],
        quote_audits: [{ quote_index: 0, quoted_text: "Jurisdiction", attributed_citation: "(2014) 9 SCC 129", verification_status: "mismatch", detected_qualifiers: ["except"] }],
        statute_references: [{ statute_id: "ipc", statute_short_name: "IPC", section_number: "420", canonical_provision: "IPC s.420", is_repealed_code: true, crosswalk_entries: [{ old_act: "IPC", old_section: "420", new_act: "BNS", new_section: "318", topic: "Cheating", change_summary: "Renumbered" }] }],
        counter_authorities: [{ authority_document_id: "a3", title: "Bridgestone", court_name: "SC", signal_color: "green", recommendation_kind: "counter", addresses_proposition: "Venue", verbatim_passage: "Statutory amendment restored jurisdiction" }],
      } as T;
    }
    if (path === "/api/product-guide/catalog") return { display_version: "1.0", updated_on: "2026-12-19", sections: [{ id: "matters", title: "Matters", summary: "Manage matters", keywords: ["matter"], href: "/app/matters" }] } as T;
    if (path.startsWith("/api/product-guide/search")) return { status: "ok", query: "matter", results: [{ kind: "command", id: "matters", title: "Matters", summary: "Manage", href: "/app/matters" }], permission: { message: "Allowed" }, suggested_queries: ["dockets"] } as T;
    if (path.startsWith("/api/companies/current/employees") && !init?.method) return { employees: [{ membership_id: "m1", user_id: "u1", full_name: "Asha", email: "a@f.in", role: "owner", employment_status: "active", membership_active: true }] } as T;
    if (path.endsWith("/resend-setup") || path.endsWith("/reset-password")) return { delivered: true, delivery_error: null } as T;
    if (path === "/api/teams/scoping") return { enabled: true } as T;
    if (path === "/api/teams/" && !init?.method) {
      return {
        team_scoping_enabled: true,
        teams: [{ id: "t-1", name: "Lit", slug: "lit", kind: "team", is_active: true, member_count: 1, assigned_matter_count: 2, members: [{ id: "tm-1", membership_id: "m1", member_name: "Asha", member_email: "a@f.in", is_lead: true }] }],
      } as T;
    }
    if (path === "/api/teams/" && init?.method === "POST") return { id: "t-2", name: "IP", slug: "ip", kind: "practice_area", is_active: true, member_count: 0, assigned_matter_count: 0, members: [] } as T;
    if (path.startsWith("/api/matters/ethical-walls")) return { truncated: false, walls: [{ id: "w-1", matter_id: "m-1", matter_code: "MAT-1", matter_title: "M", excluded_full_name: "R", excluded_email: "r@f.in", excluded_role: "member", enforced: true, created_at: "2026-12-19" }] } as T;
    if (path === "/api/enterprise-security/ethical-walls/owner-proof") return { policies: [wallPolicyObj] } as T;
    if (path.includes("/owner-proof/")) return wallPolicyObj as T;
    if (path.startsWith("/api/admin/data-governance/holds") && !init?.method) return { has_more: false, holds: [holdObj] } as T;
    if (path.endsWith("/activate")) return holdObj as T;
    if (path === "/api/access-reviews") return { campaigns: [campaignObj] } as T;
    if (path.includes("/access-reviews/")) return campaignObj as T;
    if (path === "/api/admin/storage-governance") {
      return {
        used_bytes: 1000,
        quota_bytes: 5000,
        state: "ok",
        usage_by_matter: [{ matter_id: "m-1", matter_code: "MAT-1", matter_title: "Acme", used_bytes: 1000, attachment_count: 2 }],
      } as T;
    }
    if (path === "/api/admin/ai-token-governance") {
      return {
        firm_used_tokens: 1000,
        firm_quota_tokens: 10000,
        firm_state: "ok",
        top_users: [{ actor_membership_id: "m1", user_label: "Asha", used_tokens: 1000, run_count: 5, state: "ok" }],
        usage_by_purpose_model: [{ purpose: "assistant", provider: "vertex", model: "gemini", used_tokens: 1000, run_count: 5 }],
      } as T;
    }
    if (path === "/api/admin/tenant-ai-policy") {
      return { workspace_assistant_enabled: true, predictive_bench_strategy_enabled: true, zero_data_retention_required: true, policy_version: 2 } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  };

  const repo = createWorkflowsSpacesAdminRepository(request);
  await repo.workflowCatalog("litigation");
  assert.equal((await repo.workflowTemplates()).length, 1);
  assert.equal((await repo.workflowRuns("m-1")).length, 1);
  assert.equal((await repo.workflowRunDetail("run-1")).id, "run-1");
  await repo.startWorkflowRun({ builtin_template_key: "k1", matter_id: "m-1", inputs: { a: 1 }, auto_approve: true });
  await repo.decideWorkflowRun("run-1", true, "Approved");
  assert.equal((await repo.audioTranscripts("m-1"))[0].segments.length, 1);
  assert.equal((await repo.ingestAudioTranscript({ title: "Hearing", recording_kind: "court_hearing", language_code: "hi-IN", transcript_or_caption_text: "Text", pleading_reference_text: "Ref", matter_id: "m-1" })).contradictions.length, 1);
  await repo.searchAudioTranscripts("heard", "m-1");

  assert.equal((await repo.sharedSpaces("m-1")).spaces[0].participants.length, 1);
  assert.equal((await repo.sharedSpaceDetail("sp-1")).items[0].comments.length, 1);
  await repo.createSharedSpace({ name: "Deal", description: "Desc" });
  await repo.addSharedSpaceItem("sp-1", { item_type: "clause_redline", title: "Clause 9", content_text: "Cap", clause_ref: "9.1", turnaround_due_on: "2026-12-25" });
  assert.equal((await repo.addSharedSpaceComment("sp-1", { item_id: "it-1", stance: "counter_redline", body: "Propose", clause_ref: "9.1", proposed_redline_text: "Cap" })).comment_id, "cm-1");
  await repo.askSharedSpace("sp-1", "What is the cap?");
  assert.equal((await repo.gcPanelDashboard()).pending_deliverables.length, 1);

  const brief = await repo.analyzeBrief({ title: "Brief", brief_text: "Text", court_name: "DHC" });
  assert.equal(brief.cited_authorities[0].adverse_citing_samples.length, 1);
  assert.equal(brief.quote_audits.length, 1);
  assert.equal(brief.statute_references[0].crosswalk_entries.length, 1);
  assert.equal(brief.counter_authorities.length, 1);
  await repo.productGuideCatalog();
  await repo.searchProductGuide("matter", 5);

  await repo.employees({ q: "Asha", status: "active" });
  assert.equal((await repo.resendEmployeeSetup("m1")).delivered, true);
  assert.equal((await repo.resetEmployeePassword("m1")).delivered, true);
  assert.equal((await repo.teams()).teams[0].members.length, 1);
  await repo.createTeam({ name: "IP", slug: "ip", kind: "practice_area", description: "IP team", practice_area: "IP" });
  assert.equal(await repo.setTeamScoping(true), true);
  await repo.ethicalWalls("MAT");
  await repo.ownerProofWalls();
  await repo.initiateOwnerProofWall("w-1", true);
  await repo.cosignOwnerProofWall("w-1");
  await repo.legalHolds();
  await repo.activateLegalHold("h-1", "2026-12-19T00:00:00Z");
  assert.equal((await repo.accessReviewCampaigns())[0].decisions.length, 1);
  await repo.decideAccessReview("c-1", { expected_version: 2, grant_id: "g-1", decision: "keep", reason: "Needed" });
  await repo.finalizeAccessReview("c-1", 2);
  assert.equal((await repo.storageGovernance()).usage_by_matter.length, 1);
  assert.equal((await repo.aiTokenGovernance()).top_users.length, 1);
  await repo.tenantAiPolicy();
  await repo.updateTenantAiPolicy({ workspace_assistant_enabled: true, expected_version: 2 });
  assert.equal(calls.length, 38);
});

