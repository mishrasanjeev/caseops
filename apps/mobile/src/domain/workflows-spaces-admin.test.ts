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
