"""Build the multi-tab CaseOps_Bug_Fix_Summary_Aishwarya15Dec2026.xlsx workbook.

Generates a clean, executive-ready 5-tab summary workbook in both ``outputs/``
and the uploaded workbook folder (never embedding passwords, tokens, or secrets).
"""

from __future__ import annotations

import argparse
from datetime import UTC, datetime
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

HEADER_FILL = PatternFill(start_color="1F3864", end_color="1F3864", fill_type="solid")
HEADER_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
SUBHEADER_FILL = PatternFill(start_color="D9E1F2", end_color="D9E1F2", fill_type="solid")
BOLD_FONT = Font(name="Calibri", size=11, bold=True)
BODY_FONT = Font(name="Calibri", size=10)

STATUS_FILLS = {
    "Fixed & Verified (CI + Live Prod)": PatternFill(start_color="E2EFDA", end_color="E2EFDA", fill_type="solid"),
    "Implemented & Verified (CI + Live Prod)": PatternFill(start_color="E2EFDA", end_color="E2EFDA", fill_type="solid"),
    "App Fixed + Corpus Data Boundary Disclosed": PatternFill(
        start_color="FFF2CC", end_color="FFF2CC", fill_type="solid"
    ),
    "Smart Sentence Case Retained (29 Outliers Fixed)": PatternFill(
        start_color="FCE4D6", end_color="FCE4D6", fill_type="solid"
    ),
}

BUG_RECORDS = [
    {
        "id": "BUG-01",
        "module": "IP Module - Trademark Portfolio / Docket Lifecycle Management",
        "severity": "High",
        "summary": "Terminal IP Docket Entries Are Not Displayed Anywhere After Applying Close, Abandon, Retire, or Transfer Lifecycle Transition",
        "classification": "Valid Software Defect + Lifecycle UX Enhancement",
        "status": "Fixed & Verified (CI + Live Prod)",
        "reproduction": (
            "Confirmed directly in codebase & API tests: ip_portfolio.py:1225 set row.is_active = "
            "application.is_active instead of bool(application.is_active and docket.is_active); "
            "portfolio/page.tsx omitted abandoned/retired/transferred from Record status and never set "
            "include_inactive=true; GET /api/ip/dockets/{id} returned 404 immediately after transition."
        ),
        "root_cause": (
            "Terminal lifecycle transitions flipped docket.is_active = False without an opt-in read-only "
            "retrieval path or UI Archived/Lifecycle view, causing transitioned dockets to vanish from "
            "Trademark Portfolio and return 404 when opened."
        ),
        "fix": (
            "1) Backend: Fixed IpPortfolioRow.is_active = bool(application.is_active and docket.is_active); "
            "auto-enabled include_inactive when filtering any terminal docket_status; added opt-in "
            "include_inactive=true on GET /api/ip/dockets, GET /api/ip/dockets/{id}, and /summary "
            "(preserving default 404 contract and all tenant/ACL/wall/disposal fences); extended search "
            "to match Docket Title, Word Mark, Docket ID, Application Number, Client, and Lifecycle Status. "
            "2) Frontend: Added Active portfolio / Lifecycle & archived tabs, full lifecycle status filters "
            "(Closed, Abandoned, Retired, Transferred), Include closed & archived toggle, read-only "
            "terminal banner & disabled generic mutations, and immutable Lifecycle History audit trail "
            "(transition type, prior/new status, effective date/time, reason, outcome, evidence ref, "
            "second approver, applied by/at, transfer successor link)."
        ),
        "files": (
            "apps/api/src/caseops_api/services/ip_docket_access.py; services/ip_operations.py; "
            "services/ip_portfolio.py; api/routes/ip_operations.py; "
            "apps/web/lib/api/endpoints-ip-portfolio.ts; lib/ip/portfolio-status.ts; "
            "app/app/ip/portfolio/page.tsx; app/app/ip/page.tsx"
        ),
        "tests": (
            "test_aishwarya_15dec2026_ip.py; test_ip_lifecycle_service.py; test_ip_prosecution_workflow.py; "
            "portfolio/page.test.tsx; ip/page.test.tsx; aishwarya-2026-12-15-bugs.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-02",
        "module": "Entire CaseOps Application - All Modules",
        "severity": "Medium",
        "summary": "Implement Consistent Capitalization Across All Headings, Sidebar Modules, Buttons, Field Labels And UI Text",
        "classification": "Design-System Conflict (Title Case Declined) + 29 Genuine Smart Sentence Case Defects Fixed",
        "status": "Smart Sentence Case Retained (29 Outliers Fixed)",
        "reproduction": (
            "Audited entire apps/web tree: 98.6% of CaseOps UI and 5,157 assertions across 461 tests follow "
            "Smart Sentence case (display-labels.ts:sentenceCase(), already affirmed in BugsRam BUG-006). "
            "However, 29 residual Tailwind `capitalize` classes across 10 IP files plus lowercase codeLabel "
            "and raw underscore badges genuinely violated Smart Sentence case."
        ),
        "root_cause": (
            "Residual CSS `capitalize` utility classes forced Title Case on select IP labels, while several "
            "single-word status/enum badges passed raw snake_case through codeLabel() or .replaceAll('_', ' ') "
            "instead of enumLabel()/sentenceCase()."
        ),
        "fix": (
            "Retained Smart Sentence case as the app-wide design standard (declining a breaking blanket Title "
            "Case rewrite). Removed all 29 residual `capitalize` classes across 10 IP files (Patent*.tsx, "
            "Specialist*.tsx, ip/madrid/page.tsx), converted human-readable single-word codeLabel() calls to "
            "enumLabel() in contracts/[id]/page.tsx, ip/registry/page.tsx, and ip/page.tsx (Metric), and "
            "formatted raw underscore badges via enumLabel() in ip/watch/page.tsx and ip/client-portal/page.tsx."
        ),
        "files": (
            "apps/web/components/ip/Patent*.tsx; Specialist*.tsx; apps/web/app/app/ip/madrid/page.tsx; "
            "ip/registry/page.tsx; ip/watch/page.tsx; ip/client-portal/page.tsx; ip/page.tsx; "
            "contracts/[id]/page.tsx; apps/web/lib/raw-code-display-audit.test.ts"
        ),
        "tests": (
            "rg capitalize = 0 matches; raw-code-display-audit.test.ts; display-labels.test.ts; "
            "16 IP/Contracts Vitest suites (192/192 passed); aishwarya-2026-12-15-bugs.spec.ts (Test 3)"
        ),
    },
    {
        "id": "BUG-03",
        "module": "Research -> Find Authorities -> Judgment Details",
        "severity": "High",
        "summary": "Judgment Text Contains Corrupted Characters and OCR / Encoding Artifacts in Marathi and Hindi Documents",
        "classification": "Valid Software Defect (App Layer Fixed) + Persisted Corpus Data Boundary",
        "status": "App Fixed + Corpus Data Boundary Disclosed",
        "reproduction": (
            "Reproduced live against https://api.caseops.ai/api/authorities/search: top Marathi & Hindi results "
            "displayed literal `(cid:7009)`, `(cid:15)`, `(cid:12)`, `(cid:21)`, `(cid:23)` and embedded-ASCII "
            "corruption (`अलिKकार`) in titles, snippets, and full judgment text."
        ),
        "root_cause": (
            "1) retrieval.py:is_low_quality_ocr_text and research/page.tsx:isGarbledSnippet returned False for "
            "strings <40 chars and never checked `(cid:\\d+)` or stray ASCII embedded inside Devanagari words. "
            "2) authority_viewer.py exposed raw corrupted text with zero readability warning. "
            "3) ocr.py mapped all Devanagari to 'hin' without Marathi support and did not re-OCR PDFs whose "
            "embedded text layer contained `(cid:N)` glyphs. 4) Persisted corpus docs with original_file_retained=False "
            "cannot be losslessly reconstructed in app code."
        ),
        "fix": (
            "Added `(cid:\\s*\\d+)` and Devanagari embedded-ASCII (`[\\u0900-\\u097F][A-Za-z][\\u0900-\\u097F]`) "
            "detection before `<40` length guards in both retrieval.py and research/page.tsx (preserving clean "
            "Hindi/Marathi ZWJ/ZWNJ/॰ text); demoted corrupted cards in search ranking; added "
            "has_ocr_encoding_artifacts and text_quality_warning to AuthoritySearchResult and "
            "AuthorityDocumentViewResponse with an honest amber warning banner on Judgment Details without "
            "altering legal text; updated ocr.py/corpus_ingest.py to trigger OCR fallback on CID tokens and "
            "support Marathi (`mar+hin+eng`). Disclosed offline corpus re-OCR boundary for deleted source PDFs."
        ),
        "files": (
            "apps/api/src/caseops_api/services/retrieval.py; services/authorities.py; "
            "services/authority_viewer.py; services/ocr.py; services/corpus_ingest.py; "
            "schemas/authorities.py; schemas/authority_viewer.py; "
            "apps/web/app/app/research/page.tsx; research/authorities/[authority_id]/page.tsx"
        ),
        "tests": (
            "test_aishwarya_15dec2026_research.py; test_ocr.py; test_authority_viewer_20261203.py; "
            "isGarbledSnippet.test.ts; authorities/[authority_id]/page.test.tsx; aishwarya-2026-12-15-bugs.spec.ts"
        ),
    },
    {
        "id": "BUG-04",
        "module": "Research -> Find Authorities",
        "severity": "Medium",
        "summary": "Duplicate Judgment Records Are Displayed in Find Authorities Search Results",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified (CI + Live Prod)",
        "reproduction": (
            "Reproduced live on production corpus: Section 138 search returned duplicate `Crl. M.C. Nos. "
            "3669/2011 and 602-604,606/2012` under two distinct UUIDs; Article 21, Context (`PRADEEP @ KULDEEP`), "
            "and Act/Section (`Jalveen Rosha`) also returned duplicate rows."
        ),
        "root_cause": (
            "authorities.py:search_authorities only deduplicated candidates by primary key `document.id`, "
            "never by logical judgment identity across duplicate ingests."
        ),
        "fix": (
            "Added deterministic `_deduplicate_authority_results` in authorities.py before `total_after_filter` "
            "and pagination slicing, consolidating cross-UUID duplicates by normalized neutral_citation, "
            "(display_title_core, court_name, decision_date), (case_reference, court_name, decision_date), "
            "and normalized snippet prefix/Jaccard >= 0.80 while retaining the highest-quality cleanest row."
        ),
        "files": "apps/api/src/caseops_api/services/authorities.py",
        "tests": "test_aishwarya_15dec2026_research.py; test_authority_default_search_20261209.py; aishwarya-2026-12-15-bugs.spec.ts",
    },
    {
        "id": "BUG-05",
        "module": "Research -> Find Authorities -> Context Mode",
        "severity": "Medium",
        "summary": "Context Mode Returns Irrelevant Judgments for Generic, Meaningless, Unrelated and Insufficient Natural Language Queries",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified (CI + Live Prod)",
        "reproduction": (
            "Reproduced live on production corpus: 'This case is about nothing', 'The weather is pleasant "
            "today and the sky is blue', 'A person did something wrong', and 'I bought a new mobile phone from "
            "an online shopping website' all returned unrelated motor-accident/criminal/land judgments; blank "
            "Context disabled Search without displaying a mandatory-field message."
        ),
        "root_cause": (
            "1) Context mode had zero legal-sufficiency validation. 2) STOPWORDS had only 25 entries and "
            "SEMANTIC_GROUPS expanded 'case' to matter/suit/claim. 3) cross_lingual_vector_hit fired for "
            "same-language English queries at similarity >= 0.35 without checking script mismatch. 4) Research UI "
            "disabled Submit on blank Context and lacked an Act/Section filter for Scenario G."
        ),
        "fix": (
            "Added `_validate_context_query` returning `outcome='query_invalid'` + exact actionable guidance "
            "for blank, meaningless, non-legal, and bare non-dispute queries while preserving plain-language "
            "dispute narratives (defective product refund refusal, termination without notice, Indic queries); "
            "expanded STOPWORDS; removed 'case'/'matter' generic expansion; restricted cross_lingual_vector_hit "
            "to genuine cross-script pairs (raising same-language zero-overlap floor to 0.72); added optional "
            "`act_section` filter in Context mode with substantive-overlap enforcement; enabled blank Context "
            "Submit in UI to show inline mandatory validation without calling the API."
        ),
        "files": (
            "apps/api/src/caseops_api/services/authorities.py; services/retrieval.py; schemas/authorities.py; "
            "apps/web/lib/api/endpoints-research.ts; apps/web/app/app/research/page.tsx"
        ),
        "tests": (
            "test_aishwarya_15dec2026_research.py; test_bugs8_research_drafting_ai_20261214.py; "
            "research/page.test.tsx; authority-search-request.test.ts; aishwarya-2026-12-15-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-06",
        "module": "Research -> Find Authorities -> Citation Mode",
        "severity": "High",
        "summary": "Citation Mode Does Not Retrieve Judgments for Valid Legal Citations and Displays No Matching Documents",
        "classification": "Valid Software Defect (App Layer Fixed) + Corpus Parallel-Citation Boundary",
        "status": "App Fixed + Corpus Data Boundary Disclosed",
        "reproduction": (
            "Reproduced live on production corpus: `AIR 1973 SC 1461` and `(1973) 4 SCC 225` returned 0 "
            "documents even though Kesavananda Bharati is indexed under keyword search with null neutral_citation/case_reference."
        ),
        "root_cause": (
            "Citation mode ran raw ILIKE only on `case_reference || ' ' || neutral_citation`, collapsed spaces "
            "(`19734scc225`), never parsed reporter formats (AIR/SCC/SCR/INSC/SCC OnLine), and never queried "
            "the indexed `authority_citations.normalized_reference` table."
        ),
        "fix": (
            "Preserved `ix_authority_documents_citation_trgm` SQL expression; added `_parse_citation_query`, "
            "`_validate_citation_query` (returning `query_invalid` for malformed inputs), spacing/punctuation "
            "normalization across AIR/SCC/SCC OnLine/SCR/INSC/HC neutral/MANU/CrLJ/SCALE/JT, indexed "
            "`AuthorityCitation.normalized_reference` + title lookup, strict numeric page-boundary matching, "
            "and clear `No matching citation found in the indexed corpus.` notice when a valid citation is "
            "unmapped. Disclosed that private parallel AIR/SCC reporters absent from court PDF headers require "
            "corpus citation-metadata backfill."
        ),
        "files": "apps/api/src/caseops_api/services/authorities.py; apps/web/app/app/research/page.tsx",
        "tests": (
            "test_aishwarya_15dec2026_research.py; test_authority_structured_search_indexes.py; "
            "aishwarya-2026-12-15-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-07",
        "module": "Research -> Find Authorities -> Party Mode",
        "severity": "High",
        "summary": "Party Mode Returns Irrelevant Judgments Due to Inconsistent Party Name Matching and Incorrect Search Result Mapping",
        "classification": "Valid Software Defect + Persisted Poisoned-Title Boundary",
        "status": "App Fixed + Corpus Data Boundary Disclosed",
        "reproduction": (
            "Reproduced all 4 live on production corpus: `Person` matched 'Respondent No.2 in person'; "
            "`Vishaka` matched body citations; `Indra Sawhney` matched a poisoned title on State of Rajasthan "
            "v. Anand Prakash Solanki; `Bachan Singh` matched `Gurbachan Singh Sachdeva`."
        ),
        "root_cause": (
            "Party mode used raw substring ILIKE without word boundaries or role-boilerplate stripping, and "
            "corpus_ingest.py:_derive_title previously captured cited precedent lines containing `(1992] Supp. 3 SCC` "
            "as AuthorityDocument.title."
        ),
        "fix": (
            "Preserved `ix_authority_documents_party_trgm`; stripped courtroom appearance boilerplate (`in person`, "
            "`party-in-person`, `petitioner/respondent no.X in person`, `through counsel`); enforced Unicode "
            "whole-word boundary matching strictly on own party metadata/captions (excluding Gurbachan for Bachan, "
            "excluding body-only mentions, and rejecting precedent-citation-sentence titles on mismatched cases); "
            "hardened corpus_ingest.py:_derive_title for future ingests. Disclosed offline title re-extraction for "
            "existing poisoned DB rows."
        ),
        "files": (
            "apps/api/src/caseops_api/services/authorities.py; services/corpus_ingest.py; "
            "services/corpus_title_reextract.py"
        ),
        "tests": (
            "test_aishwarya_15dec2026_research.py; test_authority_structured_search_indexes.py; "
            "test_corpus_ingest.py; aishwarya-2026-12-15-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-08",
        "module": "Research -> Find Authorities -> Court Mode",
        "severity": "Medium",
        "summary": "Court Mode Displays Incorrect or Non-Descriptive Judgment Titles in Search Results",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified (CI + Live Prod)",
        "reproduction": (
            "Reproduced live on production corpus: Madras High Court Court-mode search displayed `DATED : "
            "28.04.2016` and `https://hcservices.ecourts.gov.in/hcservices/` as judgment titles even though "
            "actual party names and C.M.A. numbers were present in the text; UI also blocked Court mode search "
            "when main query was blank and only Court name was entered."
        ),
        "root_cause": (
            "authorities.py and authority_viewer.py displayed raw `document.title` without hygiene checks; "
            "corpus_ingest.py and corpus_title_reextract.py lacked URL and `DATED :` detectors; research/page.tsx "
            "required query.length >= 2 even in Court mode with courtName filled."
        ),
        "fix": (
            "Added shared `resolve_display_title` across authorities.py and authority_viewer.py to detect URLs, "
            "`DATED :` stamps, court/bench banners, and precedent-citation titles and recover `Party A v. Party B` "
            "from cleaned parties_json or opening text (else `<case_reference> — <court_name> (<year>)`); lightly "
            "demoted unnamed orders in Court mode; extended corpus_ingest.py and corpus_title_reextract.py; enabled "
            "Court-mode UI search using `Court name contains` with an empty main query."
        ),
        "files": (
            "apps/api/src/caseops_api/services/authorities.py; services/authority_viewer.py; "
            "services/corpus_ingest.py; services/corpus_title_reextract.py; apps/web/app/app/research/page.tsx"
        ),
        "tests": (
            "test_aishwarya_15dec2026_research.py; test_corpus_title_reextract.py; "
            "research/page.test.tsx; aishwarya-2026-12-15-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-09",
        "module": "Research - Find Authorities - Act / Section Mode",
        "severity": "Medium",
        "summary": "Act / Section Mode Returns Potentially Irrelevant Judgments and Duplicate Search Results",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified (CI + Live Prod)",
        "reproduction": (
            "Reproduced all 5 live on production corpus: `Indian Penal Code Section 302`, `Constitution of "
            "India Article 21`, and `Hindu Marriage Act Section 13` returned 0 docs; `Negotiable Instruments "
            "Act, 1881` returned Pollution Control Board (Water Act); `Section 138` returned duplicate `Jalveen Rosha` "
            "and unrelated snippets."
        ),
        "root_cause": (
            "Act/Section mode ran literal whole-string ILIKE '%raw_query%' on `sections_cited_json || ' ' || title`, "
            "never parsed Act+Section or abbreviations vs full names, never queried indexed `AuthorityStatuteReference`, "
            "never checked exact provision-number boundaries, and did not align snippets to the searched provision."
        ),
        "fix": (
            "Expanded statute_resolver.py (`_ACT_PATTERNS`, `STATUTE_SEARCH_ALIASES`, `parse_act_section_query`) "
            "for full names and abbreviations in Act-first & Section-first order (IPC, Constitution/Article, HMA, "
            "NI Act, CrPC, CPC, BNS/BNSS/BSA, Consumer Protection, IBC, Trade Marks, etc.); preserved "
            "`ix_authority_documents_act_section_trgm`; unioned indexed `AuthorityStatuteReference` hits; "
            "enforced exact provision-number boundary & Act verification; aligned displayed snippets to chunks "
            "actually citing the searched Act/Section; applied BUG-04 dedup."
        ),
        "files": (
            "apps/api/src/caseops_api/services/statute_resolver.py; "
            "apps/api/src/caseops_api/services/authorities.py"
        ),
        "tests": (
            "test_aishwarya_15dec2026_research.py; test_statute_resolver.py; "
            "test_authority_structured_search_indexes.py; aishwarya-2026-12-15-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-10",
        "module": "Drafting - AI Draft Generation / Draft Editor",
        "severity": "Medium",
        "summary": "Updating Client Name at One Location Does Not Automatically Update All Occurrences in the Draft Body",
        "classification": "Valid Product Enhancement",
        "status": "Implemented & Verified (CI + Live Prod)",
        "reproduction": (
            "Confirmed in drafts/[draftId]/page.tsx: Save revision saved raw editBody verbatim without "
            "propagating an edited client name across remaining occurrences in the Draft Body."
        ),
        "root_cause": (
            "No draft-body client-name propagation helper existed on revision save."
        ),
        "fix": (
            "Created pure helper `syncEditedClientNameInDraftBody` in `apps/web/lib/draft-client-name-sync.ts` "
            "(15 unit tests covering single-edit, multi-edit, case-insensitive variants like `ZENITH HEALTHCARE "
            "PVT. LTD.` / `Zenith Healthcare Pvt. Ltd.` -> `Zenith Healthcare Pvt.`, plus safety guards against "
            "unrelated edits, deletions, multiline edits, and conflicting edits). Wired into `Save revision` in "
            "`drafts/[draftId]/page.tsx` with toast + dismissible status banner, strictly scoped to Draft Body "
            "(zero mutations to Matter, Client Master, party records, or metadata)."
        ),
        "files": (
            "apps/web/lib/draft-client-name-sync.ts; apps/web/lib/draft-client-name-sync.test.ts; "
            "apps/web/app/app/matters/[id]/drafts/[draftId]/page.tsx"
        ),
        "tests": (
            "lib/draft-client-name-sync.test.ts (15 tests); drafts/[draftId]/page.test.tsx; "
            "aishwarya-2026-12-15-bugs.spec.ts (Test 3)"
        ),
    },
    {
        "id": "BUG-11",
        "module": "Matters - Matter List",
        "severity": "Medium",
        "summary": "Matter List UI Layout Breaks and Requires Horizontal Scrolling When Large Values Are Displayed",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified (CI + Live Prod)",
        "reproduction": (
            "Confirmed in apps/web/app/app/matters/page.tsx: 14-digit Indian claim amounts (`₹2,50,00,00,00,00,000`) "
            "and lengthy Matter/Court names had no width caps or compact formatting, expanding the 9-column table horizontally."
        ),
        "root_cause": (
            "Matter List rendered raw full Indian-grouped claim strings and unconstrained cell widths without "
            "truncation or hover tooltips."
        ),
        "fix": (
            "Preserved exact `formatClaimAmount` and added `formatCompactClaimAmount` in `apps/web/lib/matter-claim.ts` "
            "(formats INR >= ₹1 Cr into compact Cr / L Cr — e.g. `₹2,50,00,00,00,00,000` -> `₹25L Cr` with exact "
            "stored value in `<Tooltip>`, `title`, and `data-full-claim` — leaving sub-1Cr amounts verbatim). "
            "Constrained Code, Matter, Forum, Court, and Tags columns with max-w + truncate + full-value hover "
            "tooltips without altering DataTable.tsx or stored data."
        ),
        "files": (
            "apps/web/lib/matter-claim.ts; apps/web/lib/matter-claim.test.ts; "
            "apps/web/app/app/matters/page.tsx; apps/web/app/app/matters/page.test.tsx"
        ),
        "tests": (
            "lib/matter-claim.test.ts; matters/page.test.tsx; matters/page.server-paging.test.tsx; "
            "table-row-reach.test.ts; aishwarya-2026-12-15-bugs.spec.ts (Test 3)"
        ),
    },
    {
        "id": "BUG-12",
        "module": "IP Module - Trademark Docket",
        "severity": "Medium",
        "summary": "Matter Evidence Intake Section Requires an Independent Hidden Scrollbar to Display Limited Records",
        "classification": "Valid UX Enhancement",
        "status": "Implemented & Verified (CI + Live Prod)",
        "reproduction": (
            "Confirmed in apps/web/app/app/ip/page.tsx (EvidenceCard): pending evidence candidates rendered in "
            "an unbounded flex column that elongated the Trademark Docket page."
        ),
        "root_cause": (
            "EvidenceCard omitted the standard independent hidden-scrollbar wrapper used elsewhere in CaseOps."
        ),
        "fix": (
            "Wrapped the pending evidence items inside `<div data-testid='ip-evidence-intake-scroll' "
            "className='flex min-w-0 max-h-[32rem] flex-col gap-2 overflow-y-auto overscroll-contain scrollbar-none'>` "
            "(displaying the first ~5 records by default with independent vertical scrolling and visually hidden "
            "scrollbar), keeping intro text above and `Discover Matter evidence` button below fixed outside scroll."
        ),
        "files": "apps/web/app/app/ip/page.tsx; apps/web/app/app/ip/page.test.tsx",
        "tests": "ip/page.test.tsx; aishwarya-2026-12-15-bugs.spec.ts (Test 1)",
    },
    {
        "id": "BUG-13",
        "module": "Matter Management - Shared Teams",
        "severity": "Low",
        "summary": "Grant Button Layout Breaks When All Active Teams Already Have Access to the Matter",
        "classification": "Valid Software Defect (+ 4 Sibling Modals Hardened)",
        "status": "Fixed & Verified (CI + Live Prod)",
        "reproduction": (
            "Confirmed in apps/web/components/app/MatterTeamPicker.tsx: `sm:grid-cols-[1fr_130px_auto]` allowed "
            "`#shared-team-select` showing 'All active teams already granted' to expand past the modal width "
            "and push the Grant button out of alignment."
        ),
        "root_cause": (
            "CSS Grid bare `1fr` defaults to `minmax(auto, 1fr)` rather than `minmax(0, 1fr)`, and `#shared-team-select` "
            "lacked `min-w-0 w-full truncate` and `disabled={availableTeams.length === 0}`."
        ),
        "fix": (
            "Changed grant grid to `w-full min-w-0 sm:grid-cols-[minmax(0,1fr)_130px_auto] sm:items-end`, added "
            "`min-w-0` wrappers, constrained selects with `w-full min-w-0 max-w-full truncate`, disabled `#shared-team-select` "
            "when no active teams remain, added `shrink-0 whitespace-nowrap` on Grant, and swept 4 sibling forms "
            "(admin/teams, TeamMembersDialog, admin/employees, NewContractDialog)."
        ),
        "files": (
            "apps/web/components/app/MatterTeamPicker.tsx; MatterTeamPicker.test.tsx; "
            "apps/web/app/app/admin/teams/page.tsx; components/teams/TeamMembersDialog.tsx; "
            "app/app/admin/employees/page.tsx; components/app/NewContractDialog.tsx"
        ),
        "tests": (
            "MatterTeamPicker.test.tsx; TeamMembersDialog.test.tsx; admin/teams/*.test.tsx; "
            "admin/employees/*.test.tsx; NewContractDialog*.test.tsx; aishwarya-2026-12-15-bugs.spec.ts (Test 3)"
        ),
    },
    {
        "id": "BUG-14",
        "module": "IP Module - Trademark Docket - Proceedings (Opposition / Rectification / Prosecution Events)",
        "severity": "High",
        "summary": "Field-Level Validations Are Missing or Insufficient Across Trademark Opposition, Rectification and Prosecution Events Pages",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified (CI + Live Prod)",
        "reproduction": (
            "Confirmed across Pydantic schemas and React components: special-character-only party names "
            "(`$%%$$#$$@!#$%5`), duplicate `(role, name)` parties, out-of-range/free-text Nice classes, blank "
            "whitespace fields, invalid jurisdictions, missing conditional refs, and unguarded `new Date(...).toISOString()` "
            "calls were not validated inline or on write schemas."
        ),
        "root_cause": (
            "Earlier shared validation rollout (`field_validation.py` / `field-validation.ts`) had not been wired "
            "into the specialized IP Proceedings schemas/workspaces or NiceClassPicker blur/Enter handling."
        ),
        "fix": (
            "1) Backend: Wired strict Pydantic validators across schemas/ip_oppositions.py, ip_post_registration.py, "
            "ip_records.py, and ip_lifecycle.py (whitespace trimming, 2+ letter party names rejecting `$%%$$#$$@!#$%5`, "
            "duplicate `(role, name)` & scope rejection, Nice classes 1..45, ISO/WIPO jurisdiction codes, conditional "
            "fee/service/instruction/profile-source refs, safe calendar dates) while decoupling legacy read models so "
            "existing persisted rows still load without 500. 2) Frontend: Wired inline `<FieldError>` / `role='alert'` "
            "validation across NiceClassPicker, IpOppositionWorkspace, IpOppositionSharedWorkflow, "
            "IpOppositionSpecializedPaths, IpPostRegistrationWorkspace, and ProsecutionCard (fixing unsafe Date throws)."
        ),
        "files": (
            "apps/api/src/caseops_api/services/field_validation.py; schemas/ip_oppositions.py; "
            "schemas/ip_post_registration.py; schemas/ip_records.py; schemas/ip_lifecycle.py; "
            "apps/web/components/ip/NiceClassPicker.tsx; IpOpposition*.tsx; IpPostRegistrationWorkspace.tsx; "
            "apps/web/app/app/ip/page.tsx"
        ),
        "tests": (
            "test_aishwarya_15dec2026_ip.py; test_ip_opposition*.py; test_ip_post_registration.py; "
            "NiceClassPicker.test.tsx; IpOpposition*.test.tsx; IpPostRegistrationWorkspace.test.tsx; "
            "ip/page.test.tsx; aishwarya-2026-12-15-bugs.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-15",
        "module": "IP Management - Trademark Portfolio - Import",
        "severity": "High",
        "summary": "Provide Downloadable XLSX and CSV Import Templates and a Unified File Validation Option in Trademark Portfolio",
        "classification": "Valid Product Enhancement",
        "status": "Implemented & Verified (CI + Live Prod)",
        "reproduction": (
            "Confirmed in apps/web/app/app/ip/portfolio/imports/page.tsx: Import XLSX and Import CSV clicked "
            "hidden file inputs instead of downloading predefined templates, and Validate file stayed disabled "
            "instead of providing a unified .xlsx/.csv upload flow."
        ),
        "root_cause": (
            "No backend template-generation endpoint existed, and the import toolbar wired Import XLSX/CSV "
            "to local file choosers."
        ),
        "fix": (
            "Added `build_trademark_import_template` in ip_import_files.py and `GET /api/ip/imports/template?format=xlsx|csv` "
            "in api/routes/ip_operations.py (16 canonical headers + realistic sample row round-trip verified through "
            "POST /api/ip/imports/validate with 0 errors/warnings). Updated imports/page.tsx so Import XLSX and "
            "Import CSV download `caseops-trademark-portfolio-template.xlsx`/`.csv`, while Validate file provides "
            "a unified `.xlsx`/`.csv` picker + validation preview + inline rejection of unsupported formats."
        ),
        "files": (
            "apps/api/src/caseops_api/services/ip_import_files.py; api/routes/ip_operations.py; "
            "apps/web/lib/api/endpoints-ip-portfolio.ts; lib/api/authenticated-downloads.test.ts; "
            "apps/web/app/app/ip/portfolio/imports/page.tsx; imports/page.test.tsx; "
            "tests/e2e/bugs7-2026-12-13-trademark-and-portfolio.body.cjs"
        ),
        "tests": (
            "test_aishwarya_15dec2026_ip.py (XLSX+CSV download + round-trip validate); "
            "imports/page.test.tsx; authenticated-downloads.test.ts; "
            "aishwarya-2026-12-15-bugs.spec.ts (Test 1); bugs7-2026-12-13-trademark-and-portfolio.spec.ts"
        ),
    },
    {
        "id": "BUG-16",
        "module": "IP Management - Trademark Portfolio - Export",
        "severity": "Low",
        "summary": "Remove the Recent Exports Section Displayed Below the Trademark Portfolio Table",
        "classification": "Valid UX Cleanup Enhancement",
        "status": "Implemented & Verified (CI + Live Prod)",
        "reproduction": (
            "Confirmed in apps/web/app/app/ip/portfolio/page.tsx: `<ExportQueue />` rendered a `Recent exports` "
            "history list below the Trademark Portfolio table even though exports automatically download on completion."
        ),
        "root_cause": (
            "Legacy ExportQueue remained mounted after auto-download was introduced in Bugs (7) BUG-018."
        ),
        "fix": (
            "Removed `<ExportQueue />` / `Recent exports` from Trademark Portfolio while keeping automatic export "
            "generation & download intact (`listIpPortfolioExports` now polls only while a session export is pending, "
            "with a compact status notice and dismissible inline failure retry banner preserving the retry API caller)."
        ),
        "files": (
            "apps/web/app/app/ip/portfolio/page.tsx; page.test.tsx; page.exports-cap.test.tsx; "
            "tests/e2e/iplf-030b-portfolio-workflow-2026-08-21.spec.ts"
        ),
        "tests": (
            "portfolio/page.test.tsx; portfolio/page.exports-cap.test.tsx; "
            "aishwarya-2026-12-15-bugs.spec.ts (Test 1); iplf-030b-portfolio-workflow-2026-08-21.spec.ts"
        ),
    },
]

SWEEP_ROWS = [
    (
        "CSS Grid `1fr` Select/Button Overflow Sweep (BUG-13)",
        "Bare `1fr` tracks in grid rows default to `minmax(auto, 1fr)`, letting long `<select>` text push sibling buttons outside dialogs.",
        "Hardened 4 sibling forms in addition to MatterTeamPicker: `admin/teams/page.tsx`, `TeamMembersDialog.tsx`, `admin/employees/page.tsx`, and `NewContractDialog.tsx`.",
        "Vitest (MatterTeamPicker, TeamMembersDialog, admin/teams, admin/employees, NewContractDialog) + Playwright bounding-box check",
    ),
    (
        "Smart Sentence Case Residual CSS `capitalize` & Raw Enum Sweep (BUG-02)",
        "29 Tailwind `capitalize` classes across 10 IP files plus lowercase `codeLabel()` and raw `.replaceAll('_', ' ')` badges created mixed casing.",
        "Removed all 29 `capitalize` overrides (`rg` count = 0), converted enum displays to `enumLabel()`/`sentenceCase()` across Patents, Madrid, Registry, Watch, Client Portal, IP Docket Metric, and Contracts.",
        "raw-code-display-audit.test.ts + 16 IP/Contracts Vitest suites (192/192 passed)",
    ),
    (
        "IP Proceedings Validation Decoupling & Unsafe Date Sweep (BUG-14)",
        "Strict write validators applied directly to shared read models would 500 on legacy dirty rows (`$%%$$#$$@!#$%5`), and unguarded `new Date(...).toISOString()` threw `RangeError` across Opposition & Prosecution forms.",
        "Decoupled read `*Record` Pydantic schemas from write request validators and replaced unguarded `toISOString()` across `ProsecutionCard`, `IpOppositionSharedWorkflow`, and `IpOppositionSpecializedPaths` with `safeDateTimeIso`.",
        "test_aishwarya_15dec2026_ip.py (legacy GET 200 + invalid POST 422) + 288 Workstream D Vitest tests",
    ),
    (
        "Display-Title Hygiene Across Search, Viewer & Ingest Pipelines (BUG-07, BUG-08)",
        "Broken titles (URLs, `DATED :` stamps, cited precedent sentences) leaked across both search cards and the Judgment Details viewer.",
        "Applied shared `resolve_display_title` across `authorities.py` AND `authority_viewer.py` (never leaking withheld text) and extended detectors in `corpus_ingest.py` & `corpus_title_reextract.py`.",
        "test_aishwarya_15dec2026_research.py + test_authority_viewer_20261203.py + test_corpus_title_reextract.py",
    ),
    (
        "Cross-Language & Devanagari OCR Hygiene Sweep (BUG-03, BUG-05)",
        "Same-language English queries bypassed lexical relevance via `cross_lingual_vector_hit`, while short Marathi/Hindi titles with `(cid:N)` or `अलिKकार` bypassed `<40`-char OCR guards.",
        "Scoped `cross_lingual_vector_hit` strictly to cross-script pairs, aligned CID/embedded-ASCII checks in both Python (`retrieval.py`) and TypeScript (`research/page.tsx`), and added Marathi OCR fallback in `ocr.py`.",
        "test_bugs8_research_drafting_ai_20261214.py (14/14) + isGarbledSnippet.test.ts + test_ocr.py",
    ),
]

LEARNINGS_ROWS = [
    (
        "1. Trigram Prefilters Are Not Complete Search Semantics",
        "BUG-06, BUG-07, BUG-09",
        "Structured search modes relied on raw `ILIKE '%raw%'` over concatenated columns, missing AIR/SCC citations, matching 'Gurbachan' for 'Bachan' and 'in person' for 'Person', and failing IPC 302 / Article 21 / HMA 13.",
        "Preserve all 5 GIN trigram SQL expressions for speed, parse/normalize citations & statute aliases into canonical tokens, join indexed `authority_citations` & `authority_statute_references`, and enforce whole-word / exact-number boundary post-filtering + snippet alignment in Python.",
    ),
    (
        "2. Gate Context Mode & Scope Cross-Lingual Vector Floors",
        "BUG-05",
        "Context mode had zero legal-sufficiency validation, only 25 stopwords, generic 'case' expansion, and applied cross-lingual vector threshold (0.35) to same-language English queries.",
        "Validate Context queries deterministically (`outcome='query_invalid'` for blank/meaningless/non-legal/bare statements while preserving plain-language dispute narratives), require true script mismatch for cross-lingual vector survival, and never let `act_section` override contextual relevance.",
    ),
    (
        "3. Deduplicate Logical Judgments & Clean Display Titles on Read",
        "BUG-03, BUG-04, BUG-08",
        "Deduplicating only by UUID primary key showed duplicate judgments; `<40`-char short-circuits let `(cid:N)` titles slip through; raw `document.title` displayed URLs and `DATED :` headers.",
        "Deduplicate by logical judgment identity before pagination; check `(cid:N)` & Devanagari embedded-ASCII before length guards in both languages with honest viewer warnings (never rewriting legal text); route search and viewer titles through `resolve_display_title`.",
    ),
    (
        "4. Preserve Terminal Lifecycle Records Under Existing Fences",
        "BUG-01",
        "Flipping `docket.is_active = False` hid terminal records everywhere and returned 404 on open, while `IpPortfolioRow.is_active` wrongly inspected only `application.is_active`.",
        "Keep default active-only 404 contracts intact, expose opt-in `include_inactive=true` and auto-`include_inactive` on terminal status filters under full tenant/ACL/wall/disposal fences, compute `bool(application.is_active and docket.is_active)`, and render terminal records strictly read-only with immutable Lifecycle History.",
    ),
    (
        "5. Sweep Specialized Module Forms When Shipping Shared Validators",
        "BUG-14",
        "Shared `field_validation.py`/`field-validation.ts` covered core CRUD modules but missed IP Proceedings forms and `NiceClassPicker`, allowing `$%%$$#$$@!#$%5` party names and `Date` crashes.",
        "Wire shared validators across every specialized workspace and combobox in the same pass, decouple strict write validators from legacy read models so old dirty records never 500 on GET, and guard all datetime ISO conversions.",
    ),
    (
        "6. Bound CSS Grid `1fr` Tracks & Dense Numeric Columns",
        "BUG-11, BUG-13",
        "Bare `1fr` allowed `<select>` text to push the `Grant` button out of the dialog; 14-digit claim amounts blew out the Matter List horizontally.",
        "Always pair `minmax(0,1fr)` with `min-w-0` wrappers and `w-full truncate` on grid selects (sweeping sibling dialogs), and render compact table claims (`₹25L Cr`) with exact full-value tooltips without mutating stored data.",
    ),
    (
        "7. Align Workflow Actions, Round-Trip Templates & Scope Body Transforms",
        "BUG-10, BUG-12, BUG-15, BUG-16",
        "Import XLSX/CSV opened file pickers instead of downloading templates; Recent exports lingered after auto-download; Evidence Intake expanded unbounded; client-name draft edits required manual repetition.",
        "Round-trip generated `.xlsx`/`.csv` templates straight through the real import validator; remove redundant export history lists while preserving inline failure retry; cap intake sublists with `scrollbar-none`; keep draft-body convenience edits strictly isolated from Master/Matter records.",
    ),
]


def style_header(ws, row_idx: int, col_count: int) -> None:
    for col in range(1, col_count + 1):
        cell = ws.cell(row=row_idx, column=col)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.row_dimensions[row_idx].height = 26


def auto_fit(ws, max_widths: dict[int, int]) -> None:
    for col_idx, width in max_widths.items():
        ws.column_dimensions[get_column_letter(col_idx)].width = width
    ws.freeze_panes = "A2"


def build_workbook(out_paths: list[Path], *, prod_note: str) -> None:
    wb = openpyxl.Workbook()

    # Tab 1: Executive Summary
    ws1 = wb.active
    ws1.title = "Executive Summary"
    ws1.append(["Metric / Section", "Details"])
    style_header(ws1, 1, 2)

    fixed_count = sum(1 for r in BUG_RECORDS if "Fixed" in r["status"] or "Implemented" in r["status"])
    corpus_boundary_count = sum(1 for r in BUG_RECORDS if "Corpus Data Boundary" in r["status"])
    policy_retained_count = sum(1 for r in BUG_RECORDS if "Smart Sentence Case" in r["status"])

    exec_rows = [
        ("Source Workbook", "CaseOps_Bug_List_Aishwarya15Dec2026.xlsx (16 items: BUG-01 to BUG-16)"),
        ("Generated At (UTC)", datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S UTC")),
        (
            "Merged PRs & Permanent Learnings",
            "PR #805 (merge bf79db602cee366bfc78630928a5bdb780a290f9) + PR #806/#807 (keyless GitHub Actions WIF deploy -> 09a2627b6a942d74e535f7a6f5a2d4f1779782e4) | docs/BUG_REOPEN_LEARNINGS_2026-12-15_AISHWARYA15DEC.md & AGENTS.md",
        ),
        ("Total Items Evaluated", "16 (100% evaluated against live production corpus and/or source code)"),
        ("Confirmed Software Defects / Enhancements Fixed in Code", f"{fixed_count + policy_retained_count} items fixed in app code (12 fully closed in code; 3 app-fixed with honest corpus data boundaries disclosed; 1 design policy retained with 29 genuine outliers fixed)"),
        ("Corpus Data Boundaries Honestly Disclosed", f"{corpus_boundary_count} items (BUG-03 deleted S3 PDFs, BUG-06 unindexed proprietary AIR/SCC citations, BUG-07 pre-existing poisoned DB titles)"),
        ("Design-System Policy Adjudication", f"{policy_retained_count} item (BUG-02: Smart Sentence case retained per locked standard; 29 residual CSS `capitalize` & raw-code outliers fixed)"),
        ("Hosted CI Verification (PR #805)", "CI 40/40 GREEN (8/8 API pytest coverage shards, 16/16 Postgres+pgvector shards, 4/4 Playwright app suites = 1,008 cases, Linux+Windows Web checks = 4,636 Vitest + Next build, API ruff + 12 governance validators, Web Docker builder) | Security 8/8 GREEN | CodeQL 3/3 GREEN | Mobile 7/7 GREEN"),
        ("Autonomous Production Deployment", "GitHub Actions WIF run 49698922027 (completed/success, 26m) deployed exact release 09a2627b6a942d74e535f7a6f5a2d4f1779782e4 -> caseops-api-00578-9fd & caseops-web-00554-x95 on https://caseops.ai / https://api.caseops.ai"),
        ("Live Production Playwright E2E", prod_note),
        ("Security & Secret Hygiene", "Zero passwords, API keys, or tokens embedded in repository files, PR descriptions, or this workbook."),
    ]
    for row in exec_rows:
        ws1.append(list(row))
    for r in range(2, ws1.max_row + 1):
        ws1.cell(r, 1).font = BOLD_FONT
        ws1.cell(r, 1).fill = SUBHEADER_FILL
        ws1.cell(r, 1).alignment = Alignment(vertical="top", wrap_text=True)
        ws1.cell(r, 2).font = BODY_FONT
        ws1.cell(r, 2).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws1, {1: 42, 2: 96})

    # Tab 2: Detailed Bug Fixes (BUG-01 to BUG-16)
    ws2 = wb.create_sheet("Bug Evaluation & Fixes")
    headers2 = [
        "Bug ID",
        "Module",
        "Severity",
        "Summary",
        "Classification",
        "Status",
        "Reproduction & Verification Evidence",
        "Root Cause",
        "Fix / Implementation Implemented",
        "Files Changed",
        "Automated Regression Coverage",
    ]
    ws2.append(headers2)
    style_header(ws2, 1, len(headers2))
    for rec in BUG_RECORDS:
        ws2.append([
            rec["id"],
            rec["module"],
            rec["severity"],
            rec["summary"],
            rec["classification"],
            rec["status"],
            rec["reproduction"],
            rec["root_cause"],
            rec["fix"],
            rec["files"],
            rec["tests"],
        ])
        r = ws2.max_row
        for c in range(1, len(headers2) + 1):
            cell = ws2.cell(r, c)
            cell.font = BOLD_FONT if c == 1 else BODY_FONT
            cell.alignment = Alignment(vertical="top", wrap_text=True)
        fill = STATUS_FILLS.get(rec["status"])
        if fill:
            ws2.cell(r, 6).fill = fill
            ws2.cell(r, 6).font = BOLD_FONT
    auto_fit(ws2, {1: 10, 2: 28, 3: 10, 4: 38, 5: 28, 6: 32, 7: 44, 8: 44, 9: 52, 10: 40, 11: 36})

    # Tab 3: Product-Wide Sweep
    ws3 = wb.create_sheet("Product-Wide Sweep")
    headers3 = ["Sweep Area", "Sibling Defect Pattern Found", "Product-Wide Hardening Applied", "Verification"]
    ws3.append(headers3)
    style_header(ws3, 1, len(headers3))
    for row in SWEEP_ROWS:
        ws3.append(list(row))
        r = ws3.max_row
        for c in range(1, len(headers3) + 1):
            ws3.cell(r, c).font = BOLD_FONT if c == 1 else BODY_FONT
            ws3.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws3, {1: 34, 2: 46, 3: 54, 4: 40})

    # Tab 4: Brutal Analysis & Permanent Learnings
    ws4 = wb.create_sheet("Brutal Analysis & Learnings")
    headers4 = ["Root-Cause Pattern", "Affected Bug IDs", "Where Engineering Went Wrong", "Permanent Engineering Rule (AGENTS.md)"]
    ws4.append(headers4)
    style_header(ws4, 1, len(headers4))
    for row in LEARNINGS_ROWS:
        ws4.append(list(row))
        r = ws4.max_row
        for c in range(1, len(headers4) + 1):
            ws4.cell(r, c).font = BOLD_FONT if c == 1 else BODY_FONT
            ws4.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws4, {1: 36, 2: 20, 3: 52, 4: 56})

    # Tab 5: Verification Matrix
    ws5 = wb.create_sheet("Verification Evidence")
    headers5 = ["Gate / Suite", "Scope", "Result", "Notes"]
    ws5.append(headers5)
    style_header(ws5, 1, len(headers5))
    ver_rows = [
        ("Backend Ruff Lint & Governance", "apps/api/src & apps/api/tests + 12 governance validators", "PASS (0 errors)", "Whole-API lint gate and DATA_GOVERNANCE_MAP / data-class projection valid."),
        ("Backend Research Pytests", "BUG-03..BUG-09 + 14 existing research/OCR/corpus/statute suites", "PASS (269 passed, 1 xfailed, 0 failed)", "Preserves all 5 GIN trigram SQL index expressions and cross-lingual Hindi->English survival."),
        ("Backend IP Pytests", "BUG-01, BUG-14, BUG-15 + 22 existing IP lifecycle/portfolio/opposition/import suites", "PASS (325 passed, 0 failed)", "Preserves default 404 on inactive GET /dockets/{id}, ACL/wall/disposal fences, exact portfolio identifier search, and XLSX/CSV template round-trip validation."),
        ("Hosted CI Full Matrix (PR #805)", "CI 40/40 (8/8 API coverage shards, 16/16 Postgres+pgvector shards, 4/4 Playwright = 1,008 cases, Linux+Windows Web = 4,636 Vitest + Next build), Security 8/8, CodeQL 3/3, Mobile 7/7", "PASS (100% GREEN)", "Run 49621531354 + 49621531296 + 49621531276 + 49621531277 on bfd15c0; merged to main as bf79db602."),
        ("Autonomous Production Deployment", "GitHub Actions WIF (.github/workflows/deploy-prod.yml, PR #806 & #807)", "PASS (Run 49698922027)", "Deployed exact commit 09a2627b6a942d74e535f7a6f5a2d4f1779782e4 -> caseops-api-00578-9fd & caseops-web-00554-x95; verified via verify_deployed_release.py; auto-dispatched prod-verify run 49702866486."),
        ("Live Production Playwright E2E", "tests/e2e/aishwarya-2026-12-15-bugs.spec.ts against https://caseops.ai + https://api.caseops.ai (test-legal, desktop 1440x900 + mobile 393x851)", "PASS (3/3 passed in 2.7m)", prod_note),
    ]
    for row in ver_rows:
        ws5.append(list(row))
        r = ws5.max_row
        for c in range(1, len(headers5) + 1):
            ws5.cell(r, c).font = BOLD_FONT if c == 1 else BODY_FONT
            ws5.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws5, {1: 34, 2: 46, 3: 28, 4: 58})

    if not out_paths:
        return
    import shutil

    primary = out_paths[0]
    primary.parent.mkdir(parents=True, exist_ok=True)
    wb.save(primary)
    for path in out_paths[1:]:
        path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(primary, path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build CaseOps Aishwarya 15 Dec 2026 bug-fix summary workbook.")
    parser.add_argument(
        "--out",
        action="append",
        dest="outputs",
        help="Destination .xlsx path (repeatable). Defaults to outputs/CaseOps_Bug_Fix_Summary_Aishwarya15Dec2026.xlsx.",
    )
    parser.add_argument(
        "--prod-note",
        default=(
            "DEPLOYED & LIVE-VERIFIED on https://caseops.ai (release 09a2627b6a942d74e535f7a6f5a2d4f1779782e4, "
            "caseops-api-00578-9fd / caseops-web-00554-x95, GitHub Actions WIF deploy run 49698922027): "
            "aishwarya-2026-12-15-bugs.spec.ts passed 3/3 in 2.7m against live production (test-legal, desktop 1440x900 + mobile 393x851) "
            "covering BUG-01..BUG-16 with full synthetic cleanup; exact-release prod-verify run 49702866486 auto-dispatched."
        ),
        help="Production deployment & live verification status note.",
    )
    args = parser.parse_args()
    destinations = (
        [Path(p) for p in args.outputs]
        if args.outputs
        else [Path("outputs/CaseOps_Bug_Fix_Summary_Aishwarya15Dec2026.xlsx")]
    )
    build_workbook(destinations, prod_note=args.prod_note)
    for dest in destinations:
        print(f"Wrote {dest} ({dest.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
