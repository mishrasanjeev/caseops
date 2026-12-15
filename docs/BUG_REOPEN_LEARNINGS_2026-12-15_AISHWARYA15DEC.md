# Brutal Root-Cause Analysis & Permanent Learnings — `CaseOps_Bug_List_Aishwarya15Dec2026.xlsx` (`BUG-01`–`BUG-16`)

**Date:** 2026-12-15
**Source workbook:** `CaseOps_Bug_List_Aishwarya15Dec2026.xlsx` (16 items: `BUG-01` through `BUG-16`)
**Branch / Release scope:** `fix/aishwarya-15dec2026-bugs`

---

## 1. Honest Classification Matrix (Defects vs. Enhancements vs. Design Policy vs. Corpus Data Boundaries)

| Classification | Items | Summary |
|---|---|---|
| **Confirmed Software Defects (Fixed)** | `BUG-01`, `BUG-03` (app layer), `BUG-04`, `BUG-05`, `BUG-06` (parser + citation graph), `BUG-07` (matcher + title guard), `BUG-08`, `BUG-09`, `BUG-11`, `BUG-13`, `BUG-14` | All 7 Research defects (`BUG-03`–`BUG-09`) were reproduced verbatim against the live 828k-doc production corpus before coding; all IP/UI defects (`BUG-01`, `BUG-11`, `BUG-13`, `BUG-14`) were confirmed directly in code and tests. |
| **Valid Product / UX Enhancements (Implemented)** | `BUG-01` (Archived tab + read-only history UX), `BUG-10`, `BUG-12`, `BUG-15`, `BUG-16` | Draft Body client-name auto-propagation on Save (`BUG-10`), Matter Evidence Intake independent hidden scrollbar (`BUG-12`), downloadable `.xlsx`/`.csv` import templates + unified `Validate file` (`BUG-15`), `Recent exports` cleanup below portfolio table (`BUG-16`). |
| **Design-System Conflict Retained + Genuine Outliers Fixed** | `BUG-02` | Full Title Case across the entire app conflicts with CaseOps's locked Smart Sentence case design standard (98.6% of UI, 5,157 test assertions; already adjudicated in `BUG-006` of `CaseOps_BugsRam.xlsx`). Title Case mandate is honestly declined, while **all 29 genuine residual CSS `capitalize` violations** across 10 IP files plus lowercase `codeLabel` / raw underscore display outliers in Contracts and IP were fixed. |
| **External / Persisted Corpus Data Boundaries (Disclosed Honestly)** | `BUG-03` (deleted S3 source PDFs), `BUG-06` (unmapped private AIR/SCC parallel citations), `BUG-07` / `BUG-08` (pre-existing poisoned DB titles) | App code now detects/demotes/warns on `(cid:N)` & embedded-ASCII OCR corruption, resolves indexed `authority_citations.normalized_reference`, cleans display titles on read from `parties_json`/opening text, and prevents future ingests from storing broken titles — while honestly disclosing that already-persisted S3 PDFs with `original_file_retained=False`, unindexed proprietary parallel citations, and historical DB title rows require offline corpus backfill jobs rather than silent fabrication. |

---

## 2. Brutal Self-Critique: Where Engineering Went Wrong

### Pattern 1 — Treating Trigram Prefilters as Complete Search Semantics (`BUG-06`, `BUG-07`, `BUG-09`)
- **What went wrong:** Structured Authority Search modes (`exact_citation`, `party`, `act_section`) relied on raw substring `ILIKE '%raw_query%'` over concatenated columns (`case_reference || ' ' || neutral_citation`, `title || ' ' || parties_json`, `sections_cited_json || ' ' || title`).
  - `exact_citation` ignored `citation_extraction.py` and the indexed `authority_citations.normalized_reference` table, and collapsed spaces (`19734scc225`) so standard Indian citations (`AIR 1973 SC 1461`, `(1973) 4 SCC 225`) returned 0 hits.
  - `party` matched substrings inside words (`Bachan` → `Gurbachan`), matched courtroom appearance boilerplate (`Respondent No.2 in person` → `"Person"`), and trusted body-cited precedent headers (`Indra Sawhney ... (1992] Supp. 3 SCC`) stored as `AuthorityDocument.title` on an unrelated case (`State of Rajasthan v. Anand Prakash Solanki`).
  - `act_section` ran literal whole-string `ILIKE`, so `Indian Penal Code Section 302`, `Constitution of India Article 21`, and `Hindu Marriage Act Section 13` returned 0 hits while `Section 138` matched unrelated snippets and `Negotiable Instruments Act, 1881` returned a Pollution Control Board judgment.
- **Permanent rule:** Preserve GIN trigram index SQL expressions for candidate retrieval, **always** parse/normalize legal identifiers (citations, statutes/aliases, party tokens) into canonical forms, join indexed graph/statute tables (`authority_citations`, `authority_statute_references`), and enforce strict word/number-boundary post-filtering + passage-aligned snippet selection in Python before ranking.

### Pattern 2 — Unbounded Context Mode Keyword Fallback & Misapplied Cross-Lingual Threshold (`BUG-05`)
- **What went wrong:** Context mode had zero legal-sufficiency validation, only 25 stopwords, expanded generic `"case"` to `matter`/`suit`/`claim`, and applied `cross_lingual_vector_hit` (`vector_similarity >= 0.35`) to **same-language English** queries — allowing `"This case is about nothing"`, `"The weather is pleasant today and the sky is blue"`, and `"I bought a new mobile phone from an online shopping website"` to return unrelated criminal and motor-accident judgments. Meanwhile, the frontend disabled the Search button on empty Context input instead of surfacing the required inline validation message.
- **Permanent rule:** Gate Context mode with deterministic legal-sufficiency validation (blank, meaningless, non-legal, and bare non-dispute statements return `outcome="query_invalid"` with actionable guidance while accepting plain-language dispute narratives without legal jargon); require genuine cross-script difference before applying cross-lingual vector thresholds (`>= 0.35`); and never let an `act_section` filter override contextual relevance.

### Pattern 3 — Missing Logical Deduplication & Raw Uncleaned Display Metadata (`BUG-03`, `BUG-04`, `BUG-08`)
- **What went wrong:**
  - `authorities.py` deduplicated only by `AuthorityDocument.id` (UUID primary key), letting duplicate ingests of the exact same judgment (`Crl. M.C. Nos. 3669/2011...`, `PRADEEP @ KULDEEP`, `Jalveen Rosha`) appear twice.
  - `is_low_quality_ocr_text` and `isGarbledSnippet` short-circuited on `< 40` characters and never checked `\(cid:\s*\d+\)` or stray ASCII embedded inside Devanagari words (`अलिKकार`), letting `(cid:N)` Marathi/Hindi corruption rank cleanly with zero warning in Judgment Details.
  - Search results and Judgment Details rendered raw `document.title` directly, displaying `DATED : 28.04.2016` and `https://hcservices.ecourts.gov.in/hcservices/` instead of extracting `Party A v. Party B` from `parties_json` / opening headers or falling back to `<case_reference> — <court_name>`.
- **Permanent rule:** Deduplicate search results by logical judgment identity (`neutral_citation`, normalized `(title, court, date)`, `(case_ref, court, date)`, and snippet similarity) before `total_after_filter`/pagination; run CID & embedded-ASCII Indic checks before length short-circuits in both Python and TypeScript without rewriting legal text; and route every judgment title through `resolve_display_title` on both search and viewer surfaces.

### Pattern 4 — Hiding Terminal Records Behind Hard-Filtered Active Queries (`BUG-01`)
- **What went wrong:** Applying Close, Abandon, Retire, or Transfer set `docket.is_active = False`, making the record disappear from `/app/ip/portfolio` (whose `Record status` dropdown omitted `abandoned`/`retired`/`transferred` and never set `include_inactive=true`) and return HTTP 404 on `GET /api/ip/dockets/{id}`. Worse, `ip_portfolio.py:1225` set `row.is_active = application.is_active` instead of `bool(application.is_active and docket.is_active)`, leaving date-editing enabled on terminal dockets if ever shown.
- **Permanent rule:** Terminal lifecycle states are **preserved historical records**, not deleted data. Keep default active-only `GET /api/ip/dockets/{id}` (404) intact where existing lifecycle fences expect it, expose opt-in `include_inactive=true` + auto-`include_inactive` when filtering any terminal `docket_status`, enforce `bool(application.is_active and docket.is_active)` on portfolio rows, preserve every tenant/ACL/ethical-wall/disposal fence, and render terminal records strictly read-only with full immutable Lifecycle History.

### Pattern 5 — Partial Validation Rollout Leaving Specialized Forms Exposed (`BUG-14`)
- **What went wrong:** Shared field validators (`field_validation.py` / `field-validation.ts`) were wired into Matters, Clients, Billing, OC, and Teams in earlier cycles, yet Trademark Opposition, Post-Registration/Rectification, Prosecution Events, and `NiceClassPicker` were missed — allowing `$%%$$#$$@!#$%5` counsel names, free-text invalid class numbers, duplicate `(role, party_name)` rows, and `new Date(effectiveAt).toISOString()` crashes.
- **Permanent rule:** Whenever a shared validation module is introduced, sweep **every** specialized module workspace (including IP Proceedings and combobox pickers) in the same pass, decouple strict write validators from read response models so pre-existing legacy rows never cause HTTP 500 on `GET`, and enforce identical rules on both Pydantic schemas and inline React form controls.

### Pattern 6 — CSS Grid `1fr` Blowout & Unconstrained Table Columns Under Realistic Extremes (`BUG-11`, `BUG-13`)
- **What went wrong:** Bare `1fr` in `sm:grid-cols-[1fr_130px_auto]` defaults to `minmax(auto, 1fr)`, allowing a `<select>` with long option text (`"All active teams already granted"`) to expand past the modal border and push the `Grant` button out of bounds. Similarly, unconstrained Matter List columns expanded horizontally when rendering 14-digit INR claims (`₹2,50,00,00,00,00,000`) and lengthy matter names.
- **Permanent rule:** Always use `minmax(0, 1fr)` with `min-w-0` wrappers and `w-full min-w-0 truncate` on `<select>` elements inside CSS Grid rows (sweeping sibling modals whenever one breaks), and constrain dense data-table columns with compact display helpers (`formatCompactClaimAmount`) + exact stored-value tooltips while never mutating persisted values.

### Pattern 7 — Conflicting Workflows Shipped Without Reviewing User Intent (`BUG-12`, `BUG-15`, `BUG-16`, `BUG-10`)
- **What went wrong:**
  - `Import XLSX` and `Import CSV` opened local file choosers instead of downloading predefined templates, leaving users without the expected column structure.
  - `Recent exports` remained below the Trademark Portfolio table even after exports switched to automatic browser download, cluttering the page with raw job ID hashes.
  - `EvidenceCard` expanded vertically unbounded instead of bounding visible intake cards in an independent `scrollbar-none` container matching the rest of the workspace.
  - Editing a client name in a multi-section AI draft required tedious manual find-and-replace across headings, recitals, affidavits, and verification blocks.
- **Permanent rule:** Align template/download/upload actions cleanly (`GET /api/ip/imports/template` round-tripped against `POST /api/ip/imports/validate`), remove redundant history lists when auto-download supersedes them (retaining inline failure retry), cap repeating intake sublists with `overflow-y-auto overscroll-contain scrollbar-none`, and keep draft-body convenience transforms strictly scoped to the draft body without mutating master Matter/Client records.
