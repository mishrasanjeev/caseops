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

test("createLegalIntelVaultsRepository covers all 23 endpoints across vaults, knowledge, statutes, circulars, analytics, and tribunals", async () => {
  const { createLegalIntelVaultsRepository } = await import("./legal-intel-vaults.ts");
  const calls: string[] = [];
  const vault = { id: "v-1", name: "M&A Room", practice_type: "corporate", status: "active", document_count: 1, review_table_count: 1, created_at: "2026-12-19" };
  const doc = {
    id: "d-1",
    title: "SPA.pdf",
    filename: "SPA.pdf",
    content_type: "application/pdf",
    page_count: 20,
    status: "ready",
    extracted_text: "Clause 1",
    pages: [{ page_number: 1, text: "Clause 1 body", headings: ["1. Definitions"] }],
    created_at: "2026-12-19",
  };
  const cell = { id: "c-1", vault_document_id: "d-1", column_key: "cap", extracted_value: "100%", review_status: "verified", confidence: 0.9 };
  const matrix = { table: { id: "rt-1", name: "Diligence", status: "ready", columns: [{ key: "cap", label: "Cap", prompt: "Find cap" }] }, documents: [doc], cells: [cell] };
  const clause = { id: "cl-1", title: "Indemnity", clause_category: "indemnity", party_stance: "balanced", tier: "gold", clause_text: "Indemnify...", usage_count: 3, updated_at: "2026-12-19" };
  const precSummary = { precedent_key: "spa-in", title: "Indian SPA", practice_group: "corporate", summary: "Standard SPA", section_count: 10 };
  const circular = { id: "cir-1", regulator_code: "RBI", circular_number: "RBI/2026/1", title: "KYC", document_kind: "circular", issue_date: "2026-01-01", legal_status: "in_force", summary: "KYC", body_text: "Text" };

  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (path === "/api/vaults/templates") return { templates: [{ template_key: "ma-dd", name: "M&A Due Diligence", practice_type: "corporate", description: "Checks CoC", columns: [{ key: "coc", label: "Change of Control", extraction_instructions: "Check CoC" }] }] } as T;
    if (path === "/api/vaults/" && !init?.method) return { vaults: [vault] } as T;
    if (path === "/api/vaults/" && init?.method === "POST") return vault as T;
    if (path === "/api/vaults/v-1") return { vault, documents: [doc], review_tables: [matrix.table] } as T;
    if (path === "/api/vaults/v-1/documents/d-1") return doc as T;
    if (path.includes("/review-tables")) return matrix as T;
    if (path === "/api/vaults/v-1/cells/c-1") return cell as T;
    if (path === "/api/vaults/v-1/ask") return { answer: "Cap is 100%", citations: [{ document_id: "d-1", title: "SPA.pdf", excerpt: "100%" }] } as T;
    if (path.startsWith("/api/knowledge/clauses") && !init?.method) return { total_count: 1, clauses: [clause] } as T;
    if (path === "/api/knowledge/clauses" && init?.method === "POST") return clause as T;
    if (path.startsWith("/api/knowledge/precedents") && !path.includes("/spa-in")) return { total_count: 1, precedents: [precSummary] } as T;
    if (path === "/api/knowledge/precedents/spa-in") return { ...precSummary, statutory_checklist: [{ statute_or_regulator: "CA 2013", requirement: "Board resolution", mandatory: true }], sections: [{ section_number: "1", heading: "Definitions", body: "Defined terms", practice_note: "Check" }] } as T;
    if (path === "/api/knowledge/precedents/spa-in/instantiate") return { draft_id: "dr-1", version_id: "v-1", matter_id: "m-1", precedent_key: "spa-in", title: "SPA Draft", section_count: 10 } as T;
    if (path.startsWith("/api/knowledge/market-standards")) {
      return {
        contract_type_key: "spa",
        numeric_benchmarks: [{ metric_key: "cap", metric_label: "Liability Cap", unit: "%", p25: 10, p50_median: 20, p75: 30, p90: 50, sample_size: 10 }],
        categorical_benchmarks: [{ metric_key: "law", metric_label: "Governing Law", sample_size: 10, distribution: [{ label: "India", percentage: 90, is_market_standard: true }] }],
      } as T;
    }
    if (path.includes("/point-in-time")) {
      return {
        statute_id: "st-1",
        statute_short_name: "IPC",
        as_of_date: "2024-06-01",
        available_statutes: [{ statute_id: "st-1", short_name: "IPC", long_name: "Indian Penal Code" }],
        redline: { tokens: [{ kind: "added", text: "BNS" }], added_word_count: 1, removed_word_count: 0, unchanged_word_count: 5, similarity_ratio: 0.9 },
        timeline: [{ id: "ver-1", effective_from: "2024-07-01", status: "in_force", section_number: "420", text: "Text" }],
      } as T;
    }
    if (path.startsWith("/api/research-intel/circulars") && !path.endsWith("/chain")) return { total_count: 1, circulars: [circular] } as T;
    if (path.endsWith("/chain")) return { focus_circular: circular, ancestors: [], successors: [], currently_in_force: circular, chain: [circular] } as T;
    if (path.startsWith("/api/research-intel/analytics/judges")) return { total_count: 1, judges: [{ judge_name: "Justice A", court_name: "DHC", total_decisions: 10, grant_rate: 0.5, top_cited_authorities: [{ citation_text: "2020 SCC 1", title: "Case A", cite_count: 3 }], doctrinal_quotes: [{ doctrine_tag: "Arbitration", quote_text: "Minimal interference", pinpoint_label: "p. 12", case_title: "Case A" }] }] } as T;
    if (path.startsWith("/api/research-intel/analytics/counsel")) return { total_count: 1, counsel_entities: [{ display_name: "Sr Adv B", total_appearances: 5, bench_familiarity: [{ judge_name: "Justice A", appearances: 3 }] }] } as T;
    if (path.startsWith("/api/research-intel/analytics/motions")) return { total_count: 1, motions: [{ motion_code: "sec_9", motion_label: "Sec 9", total_decided: 10 }] } as T;
    if (path === "/api/research-intel/tribunals") return { total_count: 1, tribunals: [{ code: "NCLT", full_name: "National Company Law Tribunal" }] } as T;
    if (path === "/api/research-intel/tribunals/parse-order") return { tribunal_code: "NCLT", tribunal_name: "NCLT", disposition_code: "admitted", operative_summary: "Admitted" } as T;
    throw new Error(`Unexpected path: ${path}`);
  };

  const repo = createLegalIntelVaultsRepository(request);
  assert.equal((await repo.listVaultTemplates())[0].template_key, "ma-dd");
  assert.equal((await repo.listVaults())[0].id, "v-1");
  await repo.createVault({ name: "M&A Room", practice_type: "corporate" });
  await repo.vaultDetail("v-1");
  const vaultDoc = await repo.vaultDocument("v-1", "d-1");
  assert.equal(vaultDoc.extracted_text, "Clause 1");
  assert.equal(vaultDoc.pages.length, 1);
  await repo.createReviewTable("v-1", { name: "Diligence", template_key: "ma-dd", auto_run: true });
  await repo.reviewTableMatrix("v-1", "rt-1");
  await repo.runReviewTable("v-1", "rt-1");
  await repo.updateCellReview("v-1", "c-1", { review_status: "approved", reviewer_note: "Checked" });
  await repo.askVault("v-1", "What is the liability cap?");
  await repo.listClauses({ tier: "gold", q: "indemnity" });
  await repo.createClause({ title: "Indemnity", clause_category: "indemnity", clause_text: "Text" });
  await repo.listPrecedents({ practice_group: "corporate", q: "SPA" });
  await repo.precedentDetail("spa-in");
  await repo.instantiatePrecedent("spa-in", { title: "SPA Draft", governing_city: "Mumbai" });
  await repo.marketStandards("spa");
  await repo.statutePointInTime({ statuteId: "st-1", asOfDate: "2024-06-01", compareToDate: "2024-07-01", sectionNumber: "420" });
  await repo.listCirculars({ regulatorCode: "RBI", query: "KYC", legalStatus: "in_force" });
  await repo.circularChain("cir-1");
  await repo.judgeAnalytics({ judgeName: "Justice A", courtName: "DHC" });
  await repo.counselAnalytics({ query: "Sr Adv", courtName: "DHC" });
  await repo.motionAnalytics({ courtName: "DHC", motionCode: "sec_9" });
  await repo.listTribunals();
  await repo.parseTribunalOrder({ order_text: "CP (IB) admitted", tribunal_hint: "NCLT" });
  assert.equal(calls.length, 24);
});

test("encodeBytesBase64, uploadVaultFiles Expo 58 multipart, linked_matter_id, instantiatePrecedent matter_id, playbookRedline, and importDocxToDraft work cleanly", async () => {
  const {
    createLegalIntelVaultsRepository,
    decodeDocxImportToDraft,
    decodePlaybookRedline,
    encodeBytesBase64,
  } = await import("./legal-intel-vaults.ts");

  for (const sample of [
    new Uint8Array([]),
    new Uint8Array([65]),
    new Uint8Array([65, 66]),
    new Uint8Array([65, 66, 67]),
    new Uint8Array([0, 255, 128, 64, 32, 16, 8, 4, 2, 1]),
  ]) {
    assert.equal(encodeBytesBase64(sample), Buffer.from(sample).toString("base64"));
  }

  assert.throws(() => decodePlaybookRedline(null), ContractError);
  assert.throws(() => decodeDocxImportToDraft({}), ContractError);

  const seenBodies: Record<string, unknown> = {};
  const repo = createLegalIntelVaultsRepository(async <T>(
    path: string,
    init?: RequestInit,
  ): Promise<T> => {
    if (path === "/api/vaults/" && init?.method === "POST") {
      const parsed = JSON.parse(String(init.body));
      seenBodies.createVault = parsed;
      return {
        id: "v-99",
        name: parsed.name,
        vault_code: "VLT-99",
        practice_type: parsed.practice_type,
        status: "active",
        document_count: 0,
        linked_matter_id: parsed.linked_matter_id,
      } as T;
    }
    if (path === "/api/vaults/v-99/upload" && init?.method === "POST") {
      const fd = init.body as unknown as { get: (k: string) => any };
      seenBodies.uploadForm = fd;
      assert.equal(fd.get("folder_path"), "/agreements");
      const filePart = fd.get("files");
      assert.ok(filePart && typeof filePart === "object");
      assert.equal("uri" in filePart, false);
      assert.equal(filePart.name, "SPA_Final.pdf");
      assert.equal(filePart.type, "application/pdf");
      const buf = await filePart.bytes();
      assert.ok(buf instanceof Uint8Array && buf.length > 0);
      assert.equal(new TextDecoder().decode(buf), "%PDF-1.4");
      return {
        vault_id: "v-99",
        uploaded: [{ id: "vd-99", filename: "SPA_Final.pdf", byte_size: 12 }],
        deduplicated_skipped: [{ filename: "Old.pdf", reason: "duplicate_sha256" }],
        rejected: [{ filename: "bad.exe", reason: "unsupported_extension" }],
        total_vault_documents: 1,
      } as T;
    }
    if (path === "/api/knowledge/precedents/spa-in/instantiate" && init?.method === "POST") {
      const parsed = JSON.parse(String(init.body));
      seenBodies.instantiate = parsed;
      return {
        draft_id: "dr-55",
        version_id: "ver-1",
        matter_id: parsed.matter_id,
        title: parsed.title ?? "SPA",
        precedent_key: "spa-in",
        section_count: 10,
      } as T;
    }
    if (path === "/api/knowledge/ooxml/playbook-redline" && init?.method === "POST") {
      seenBodies.redline = JSON.parse(String(init.body));
      return {
        filename: "SPA.docx",
        party_stance: "buyer",
        contract_type_key: "spa",
        overall_risk_score: 58,
        compliant_count: 3,
        deviation_count: 1,
        missing_protection_count: 1,
        findings: [
          {
            finding_id: "f-1",
            rule_name: "Indemnity Cap",
            clause_category: "indemnification",
            severity: "high",
            party_stance: "buyer",
            status: "deviation",
            section_heading: "10.2",
            original_excerpt: "5% cap",
            proposed_rewrite: "25% cap",
            negotiation_rationale: "Market median",
            word_diff: [{ op: "insert", text: "25%" }],
          },
        ],
        ooxml_inspection: { insertion_count: 1, deletion_count: 1, comment_count: 1 },
        redlined_docx_base64: "UEsDBBQ=",
      } as T;
    }
    if (path === "/api/knowledge/ooxml/import-to-draft" && init?.method === "POST") {
      const parsed = JSON.parse(String(init.body));
      seenBodies.importDocx = parsed;
      return {
        draft_id: "dr-88",
        version_id: "ver-2",
        matter_id: parsed.matter_id ?? "m-auto",
        title: parsed.title ?? "Imported SPA",
        paragraph_count: 12,
        heading_count: 4,
        table_count: 1,
        defined_terms: ["Closing"],
        markdown_body: "# SPA",
      } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  });

  const createdVault = await repo.createVault({
    name: "Series C Room",
    practice_type: "corporate_ma",
    linked_matter_id: "mat-123",
  });
  assert.equal(createdVault.linked_matter_id, "mat-123");

  await assert.rejects(() => repo.uploadVaultFiles("v-99", []), ContractError);
  await assert.rejects(
    () => repo.uploadVaultFiles("v-99", [{ name: "empty.pdf", mimeType: "application/pdf", bytes: new Uint8Array(0) }]),
    ContractError,
  );
  const originalFormData = globalThis.FormData;
  class ExpoFormFixture {
    parts: [string, unknown][] = [];
    append(name: string, value: unknown) {
      this.parts.push([name, value]);
    }
    get(name: string) {
      return this.parts.find(([k]) => k === name)?.[1] ?? null;
    }
    entries() {
      return this.parts.values();
    }
  }
  globalThis.FormData = ExpoFormFixture as unknown as typeof FormData;
  try {
    const uploadRes = await repo.uploadVaultFiles(
      "v-99",
      [{ name: "SPA Final.pdf", mimeType: "application/pdf", bytes: new TextEncoder().encode("%PDF-1.4") }],
      "/agreements",
    );
    assert.equal(uploadRes.uploaded.length, 1);
    assert.equal(uploadRes.deduplicated_skipped[0].filename, "Old.pdf");
    assert.equal(uploadRes.rejected[0].filename, "bad.exe");
    const sentPart = (seenBodies.uploadForm as ExpoFormFixture).get("files") as {
      bytes: () => Promise<Uint8Array>;
    };
    const zeroed = await sentPart.bytes();
    assert.equal(zeroed.every((b) => b === 0), true);
  } finally {
    globalThis.FormData = originalFormData;
  }

  const inst = await repo.instantiatePrecedent("spa-in", {
    matter_id: "mat-123",
    title: "Series C SPA",
  });
  assert.equal(inst.matter_id, "mat-123");

  const redline = await repo.playbookRedline({
    docx_base64: "UEsDBBQ=",
    filename: "SPA.docx",
    party_stance: "buyer",
    contract_type_key: "spa",
  });
  assert.equal(redline.deviation_count, 1);
  assert.equal(redline.ooxml_inspection.insertion_count, 1);

  const imported = await repo.importDocxToDraft({
    docx_base64: redline.redlined_docx_base64,
    filename: "SPA.docx",
    title: "Series C Redlined Draft",
    matter_id: "mat-123",
  });
  assert.equal(imported.draft_id, "dr-88");
  assert.equal(imported.matter_id, "mat-123");
});


