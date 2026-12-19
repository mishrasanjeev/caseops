import assert from "node:assert/strict";
import { test } from "node:test";
import { ContractError } from "./contracts.ts";
import { readFailure } from "./repository.ts";
import {
  createLegalIntelVaultsRepository,
  decodeCircularChain,
  decodeCounselProfile,
  decodeFirmClause,
  decodeJudgeProfile,
  decodeMarketStandards,
  decodeMotionAnalytics,
  decodePrecedentDetail,
  decodeStatutePointInTime,
  decodeTribunalForum,
  decodeTribunalOrderParse,
  decodeVault,
  decodeVaultAsk,
  decodeVaultDetail,
  decodeVaultMatrix,
} from "./legal-intel-vaults.ts";

test("vaults decoders parse list, detail, review matrix, cell patch, and grounded ask", async () => {
  const calls: { path: string; method: string; body?: unknown }[] = [];
  const repo = createLegalIntelVaultsRepository((async (path: string, init?: RequestInit) => {
    calls.push({
      path,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (path === "/api/vaults/" && !init?.method) {
      return {
        vaults: [
          {
            id: "v-1",
            name: "Series B Diligence",
            vault_code: "VLT-001",
            practice_type: "corporate_ma",
            description: "Shareholder and commercial review",
            status: "active",
            document_count: 12,
            is_shared_external: false,
            linked_matter_id: "m-1",
            linked_matter_code: "MAT-2026-01",
            linked_matter_title: "Acme Series B",
          },
        ],
      };
    }
    if (path === "/api/vaults/v-1") {
      return {
        vault: {
          id: "v-1",
          name: "Series B Diligence",
          vault_code: "VLT-001",
          practice_type: "corporate_ma",
          status: "active",
          document_count: 1,
          is_shared_external: false,
        },
        documents: [
          {
            id: "d-1",
            vault_id: "v-1",
            folder_path: "/corporate",
            filename: "SHA_Final.pdf",
            content_type: "application/pdf",
            byte_size: 45200,
            page_count: 34,
            char_count: 42000,
            doc_classification: "shareholders_agreement",
            processing_status: "indexed",
          },
        ],
        review_tables: [
          {
            id: "t-1",
            vault_id: "v-1",
            name: "Change of Control Matrix",
            template_key: "ma_dd",
            columns: [
              {
                key: "coc",
                label: "Change of Control",
                data_type: "boolean",
                extraction_instructions: "Find consent triggers",
              },
            ],
            last_run_status: "completed",
            last_run_at: "2026-12-18T10:00:00Z",
          },
        ],
      };
    }
    if (path === "/api/vaults/v-1/review-tables/t-1") {
      return {
        table: {
          id: "t-1",
          vault_id: "v-1",
          name: "Change of Control Matrix",
          template_key: "ma_dd",
          columns: [{ key: "coc", label: "Change of Control", data_type: "boolean" }],
          last_run_status: "completed",
        },
        documents: [{ id: "d-1", filename: "SHA_Final.pdf", page_count: 34 }],
        cells: [
          {
            id: "c-1",
            review_table_id: "t-1",
            vault_document_id: "d-1",
            column_key: "coc",
            extracted_value: "Requires prior written consent of Investor",
            verbatim_quote: "No change of control shall occur without Investor consent.",
            page_number: 14,
            section_heading: "Clause 11.2",
            confidence: 0.94,
            risk_level: "high",
            review_status: "pending",
          },
        ],
        summary_stats: {
          total_cells: 1,
          populated_cells: 1,
          approved_cells: 0,
          flagged_cells: 0,
          pending_cells: 1,
          high_risk_cells: 1,
          total_char_indexed: 42000,
        },
      };
    }
    if (path === "/api/vaults/v-1/cells/c-1" && init?.method === "PATCH") {
      return {
        id: "c-1",
        review_table_id: "t-1",
        vault_document_id: "d-1",
        column_key: "coc",
        extracted_value: "Requires prior written consent of Investor",
        confidence: 0.94,
        review_status: "approved",
      };
    }
    if (path === "/api/vaults/v-1/ask" && init?.method === "POST") {
      return {
        vault_id: "v-1",
        question: "Any consent triggers?",
        answer: "Yes, Clause 11.2 requires Investor consent prior to a change of control.",
        citations: [
          {
            document_id: "d-1",
            filename: "SHA_Final.pdf",
            folder_path: "/corporate",
            page_number: 14,
            section_heading: "Clause 11.2",
            citation_tag: "V1",
            verbatim_quote: "No change of control shall occur without Investor consent.",
            relevance_score: 0.96,
          },
        ],
        searched_document_count: 1,
        total_chars_scanned: 42000,
      };
    }
    throw new Error(`unexpected path: ${path}`);
  }) as any);

  const vaults = await repo.listVaults();
  assert.equal(vaults.length, 1);
  assert.equal(vaults[0].vault_code, "VLT-001");

  const detail = await repo.vaultDetail("v-1");
  assert.equal(detail.documents[0].filename, "SHA_Final.pdf");
  assert.equal(detail.review_tables[0].columns[0].key, "coc");

  const matrix = await repo.reviewTableMatrix("v-1", "t-1");
  assert.equal(matrix.summary_stats.high_risk_cells, 1);
  assert.equal(matrix.cells[0].page_number, 14);

  const patched = await repo.updateCellReview("v-1", "c-1", {
    review_status: "approved",
  });
  assert.equal(patched.review_status, "approved");

  const answer = await repo.askVault("v-1", "Any consent triggers?");
  assert.equal(answer.citations.length, 1);
  assert.equal(answer.citations[0].citation_tag, "V1");
  assert.equal(calls.length, 5);
});

test("knowledge decoders handle clauses, precedents, instantiation, and market standards", async () => {
  const repo = createLegalIntelVaultsRepository((async (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/knowledge/clauses")) {
      return {
        total_count: 1,
        clauses: [
          {
            id: "cl-1",
            title: "Capped Indemnity",
            clause_category: "indemnification",
            party_stance: "vendor",
            tier: "preferred",
            jurisdiction: "India",
            clause_text: "Aggregate liability shall not exceed 100% of fees paid.",
            practice_note: "Standard commercial cap",
            usage_count: 7,
            is_approved: true,
          },
        ],
      };
    }
    if (path === "/api/knowledge/precedents/sha-series-a") {
      return {
        precedent_key: "sha-series-a",
        title: "Shareholders Agreement (Series A)",
        short_code: "SHA-A",
        practice_group: "corporate_ma",
        contract_type_key: "sha",
        default_party_stance: "buyer",
        governing_statutes: ["Companies Act, 2013", "FEMA, 1999"],
        stamp_duty_summary: "Article 5(h) Maharashtra Stamp Act",
        section_count: 12,
        summary: "Investor-aligned SHA template",
        attorney_practice_notes: ["Verify FEMA pricing guidelines"],
        statutory_checklist: [
          {
            statute_or_regulator: "RBI / FEMA",
            requirement: "FC-GPR filing within 30 days of allotment",
            mandatory: true,
          },
        ],
        sections: [
          {
            section_number: "1",
            heading: "Definitions",
            body: "Capitalised terms have meanings set out below.",
            practice_note: "Align with SSA definitions.",
          },
        ],
      };
    }
    if (
      path === "/api/knowledge/precedents/sha-series-a/instantiate" &&
      init?.method === "POST"
    ) {
      return {
        draft_id: "dr-99",
        version_id: "ver-1",
        matter_id: "mat-7",
        title: "SHA — Acme",
        precedent_key: "sha-series-a",
        section_count: 12,
      };
    }
    if (path.startsWith("/api/knowledge/market-standards")) {
      return {
        contract_type_key: "msa",
        as_of_date: "2026-12-18",
        firm_clause_sample_count: 18,
        vault_cell_sample_count: 64,
        numeric_benchmarks: [
          {
            metric_key: "liability_cap_months",
            metric_label: "Liability Cap",
            unit: "months of fees",
            p25: 6,
            p50_median: 12,
            p75: 18,
            p90: 24,
            sample_size: 82,
            firm_average: 12,
            market_standard_band: "12 months",
            off_market_threshold: "> 24 months",
            rating_guidance: "Cap at 12 months fees",
          },
        ],
        categorical_benchmarks: [
          {
            metric_key: "seat",
            metric_label: "Arbitration Seat",
            sample_size: 40,
            distribution: [
              { label: "Mumbai", percentage: 52, is_market_standard: true },
              { label: "New Delhi", percentage: 30, is_market_standard: false },
            ],
          },
        ],
      };
    }
    throw new Error(`unexpected path: ${path}`);
  }) as any);

  const clauses = await repo.listClauses({ tier: "preferred", q: "indemnity" });
  assert.equal(clauses.clauses[0].usage_count, 7);

  const prec = await repo.precedentDetail("sha-series-a");
  assert.equal(prec.statutory_checklist[0].mandatory, true);
  assert.equal(prec.sections[0].heading, "Definitions");

  const inst = await repo.instantiatePrecedent("sha-series-a", {
    title: "SHA — Acme",
  });
  assert.equal(inst.draft_id, "dr-99");
  assert.equal(inst.matter_id, "mat-7");

  const market = await repo.marketStandards("msa");
  assert.equal(market.numeric_benchmarks[0].p50_median, 12);
  assert.equal(market.categorical_benchmarks[0].distribution[0].label, "Mumbai");
});

test("point-in-time statute redlines, circular supersession chains, and litigation analytics decode cleanly", () => {
  const pit = decodeStatutePointInTime({
    statute_id: "arbitration-1996",
    statute_short_name: "Arbitration Act",
    statute_long_name: "Arbitration and Conciliation Act, 1996",
    section_number: "Section 11",
    as_of_date: "2026-12-18",
    compare_to_date: "2016-06-01",
    resolution_status: "in_force_on_date",
    active_version: {
      id: "sv-2",
      section_number: "Section 11",
      version_label: "Post-2019 Amendment",
      effective_from: "2019-08-30",
      effective_to: null,
      amending_act_title: "Arbitration and Conciliation (Amendment) Act, 2019",
      section_text: "Arbitral institutions designated by the Supreme Court...",
      is_current: true,
    },
    redline: {
      tokens: [
        { op: "unchanged", text: "Arbitral " },
        { op: "removed", text: "Court " },
        { op: "added", text: "institution " },
      ],
      added_word_count: 1,
      removed_word_count: 1,
      unchanged_word_count: 1,
      similarity_ratio: 0.75,
    },
    timeline: [
      {
        id: "sv-1",
        section_number: "Section 11",
        version_label: "2015 Amendment",
        effective_from: "2015-10-23",
        effective_to: "2019-08-29",
        section_text: "Sub-section (6A) confinement...",
        is_current: false,
      },
    ],
    available_sections: ["Section 9", "Section 11"],
    available_statutes: [
      {
        statute_id: "arbitration-1996",
        short_name: "Arbitration Act",
        long_name: "Arbitration and Conciliation Act, 1996",
      },
    ],
  });
  assert.equal(pit.redline?.tokens.length, 3);
  assert.equal(pit.timeline.length, 1);

  const chain = decodeCircularChain({
    focus_circular: {
      id: "cir-1",
      regulator_code: "RBI",
      circular_number: "RBI/2024-25/12",
      title: "Master Direction — KYC",
      document_kind: "master_direction",
      issue_date: "2024-05-10",
      legal_status: "superseded",
      summary: "Updated KYC rules",
      body_text: "Full circular body",
    },
    ancestors: [],
    successors: [],
    currently_in_force: {
      id: "cir-2",
      regulator_code: "RBI",
      circular_number: "RBI/2025-26/04",
      title: "Master Direction — KYC (Updated)",
      document_kind: "master_direction",
      issue_date: "2025-04-01",
      legal_status: "in_force",
      summary: "Latest KYC rules",
      body_text: "Latest body",
    },
    chain: [],
  });
  assert.equal(chain.currently_in_force?.id, "cir-2");

  const judge = decodeJudgeProfile({
    judge_name: "Justice A. Sharma",
    court_name: "Delhi High Court",
    total_decisions: 45,
    authored_count: 30,
    dissenting_count: 2,
    dissent_rate: 0.044,
    grant_count: 27,
    grant_rate: 0.6,
    wilson_ci_lower: 0.45,
    wilson_ci_upper: 0.73,
    top_cited_authorities: [
      { citation_text: "(2020) 20 SCC 760", title: "Perkins Eastman", cite_count: 8 },
    ],
    doctrinal_quotes: [
      {
        doctrine_tag: "Arbitral Neutrality",
        quote_text: "Unilateral appointment is impermissible.",
        pinpoint_label: "Para 21",
        case_title: "ABC v. XYZ",
      },
    ],
    motion_breakdown: { section_9_interim: 15 },
    sample_source: "live_corpus",
  });
  assert.equal(judge.grant_rate, 0.6);
  assert.equal(judge.doctrinal_quotes[0].doctrine_tag, "Arbitral Neutrality");

  const counsel = decodeCounselProfile({
    entity_key: "sr-adv-1",
    display_name: "Sr. Adv. M. Rao",
    designation: "senior_advocate",
    total_appearances: 20,
    petitioner_appearances: 12,
    respondent_appearances: 8,
    petitioner_share: 0.6,
    respondent_share: 0.4,
    win_count: 13,
    grant_rate: 0.65,
    wilson_ci_lower: 0.43,
    wilson_ci_upper: 0.82,
    bench_familiarity: [{ judge_name: "Justice A. Sharma", appearances: 6 }],
    top_motion_vehicles: ["Section 9 Interim Relief"],
  });
  assert.equal(counsel.bench_familiarity[0].appearances, 6);

  const motion = decodeMotionAnalytics({
    motion_code: "sec_9",
    motion_label: "Section 9 Interim Relief",
    court_scope: "Delhi High Court",
    total_decided: 50,
    granted_count: 25,
    partial_grant_count: 10,
    dismissed_count: 15,
    grant_rate: 0.5,
    partial_grant_rate: 0.2,
    dismissal_rate: 0.3,
    wilson_ci_lower: 0.36,
    wilson_ci_upper: 0.64,
    duration_sample_size: 42,
    p25_days: 12,
    p50_median_days: 28,
    p75_days: 60,
    p90_days: 110,
  });
  assert.equal(motion.p50_median_days, 28);

  const trib = decodeTribunalForum({
    code: "NCLT",
    full_name: "National Company Law Tribunal",
    short_label: "NCLT",
    parent_statute: "Companies Act, 2013",
    appellate_forum: "NCLAT",
    benches: ["New Delhi", "Mumbai", "Bengaluru"],
    docket_prefixes: ["CP (IB)", "IA"],
    practice_domain: "insolvency",
  });
  assert.equal(trib.benches.length, 3);

  const parsed = decodeTribunalOrderParse({
    tribunal_code: "NCLT",
    tribunal_name: "National Company Law Tribunal",
    bench_location: "Mumbai Bench-IV",
    docket_number: "CP (IB) 104/MB/2025",
    coram_judicial_members: ["K. R. Saji Kumar"],
    coram_technical_members: ["Sanjiv Dutt"],
    statutory_provisions: ["Section 7 IBC"],
    disposition_code: "admitted",
    operative_summary: "CIRP admitted against Corporate Debtor.",
  });
  assert.equal(parsed.disposition_code, "admitted");
});

test("defensive decoders reject malformed inputs and readFailure never reflects raw HTTP bodies", () => {
  assert.throws(() => decodeVault(null), ContractError);
  assert.throws(() => decodeVault({ id: "" }), ContractError);
  assert.throws(() => decodeVaultDetail({ vault: {} }), ContractError);
  assert.throws(() => decodeVaultMatrix({ table: null }), ContractError);
  assert.throws(() => decodeVaultAsk({ answer: "" }), ContractError);
  assert.throws(() => decodeFirmClause({ id: "1", title: "X" }), ContractError);
  assert.throws(() => decodePrecedentDetail({}), ContractError);
  assert.throws(() => decodeMarketStandards("bad"), ContractError);
  assert.throws(() => decodeStatutePointInTime({}), ContractError);
  assert.throws(() => decodeJudgeProfile({}), ContractError);

  const leaked = Object.assign(new Error("SENSITIVE_TENANT_SECRET_BODY"), {
    status: 500,
  });
  const failure = readFailure(leaked);
  assert.equal(failure.kind, "unavailable");
  assert.ok(!failure.message.includes("SENSITIVE_TENANT_SECRET_BODY"));
});
