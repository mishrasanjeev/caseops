# Brutal Root-Cause Analysis & Permanent Learnings — `CaseOps_Bug_ListAishwarya17Dec2026.xlsx` (`BUG-01`–`BUG-08`)

**Date:** 2026-12-17
**Source workbook:** `CaseOps_Bug_ListAishwarya17Dec2026.xlsx` (8 items: `BUG-01` through `BUG-08`)
**Branch / Release scope:** `fix/aishwarya-17dec2026-bugs`

---

## 1. Honest Classification Matrix (Defects vs. Enhancements vs. Design Policy vs. Data Boundaries)

| Classification | Items | Summary |
|---|---|---|
| **Confirmed Software Defects (Fixed)** | `BUG-01` (OCR/Unicode bleed detection + title recovery + layout cleanup), `BUG-02`, `BUG-03`, `BUG-04` (+ Custom Roles sibling), `BUG-05`, `BUG-06` (+ 5 sibling search inputs across IP & Access Reviews) | Every defect was reproduced against live production payloads (`api.caseops.ai`) or source code before editing. All 6 defects and their product-wide siblings were repaired end-to-end across backend schemas/services and frontend UI. |
| **Valid Product / UX Enhancement (Implemented)** | `BUG-07` | Implemented an independent hidden-scrollbar scroll container (`scrollbar-none`, `overflow-y-auto`, `overscroll-contain`) inside `ConflictCheckCard` that dynamically measures and displays exactly the first 5 candidate matches initially across both desktop and mobile widths while allowing internal scrolling for all remaining candidates without stretching the Matter page. |
| **Design-System Policy Conflict (Not Fixed — Pending Explicit Product Owner Override)** | `BUG-08` | Blanket Strict Title Case across every heading, module, button, and label conflicts with CaseOps's locked Smart Sentence Case design standard (`AGENTS.md`, `display-labels.ts:sentenceCase()`, 5,000+ locked assertions, and frozen production journeys). Per `BUG-08`'s explicit governance rule, this item is **not** marked `Fixed`; the policy decision, residual audit, and full migration scope are documented formally below for explicit PO sign-off. |
| **Persisted Corpus Data Boundary (Disclosed Honestly)** | `BUG-01` (legacy upstream `ecourts-sc` SUVAS S3 PDFs persisted with `original_file_retained=False`) | Forensic inspection of live prod views (`2024_3_1014_1022_MAR.pdf`, `2024_4_270_307_MAR.pdf`, `2022_8_581_583_HIN.pdf`, `2023_14_123_134_HIN.pdf`, `2023_4_445_472_HIN.pdf`, `2021_8_167_183_HIN.pdf`) proved their source PDF text layers come from upstream SUVAS Tesseract OCR with English-mode bleed (`Wl HM van`, `fest`, `quis`, `Ura`, `We`, `Re`, `Va`, `feet`, `weer`, `ees a`, `BMI`), Vedic accent noise (`\u0951`/`\u0952`), and OCR word manglings (`थाषा`, `अचुवादित`, `१९८ मार्च २०२४`, `अधिकाय्यावर`). Per CaseOps legal-integrity rules, authoritative judicial text is **never** silently rewritten or fabricated; instead, all 6/6 live prod Marathi & Hindi views are now accurately flagged with quality warnings on both search cards and full viewer, broken titles (`(इंग्रजीत टं`, `प्रतिवेद्य`) are replaced with real Marathi/Hindi cause titles, and repeated PDF headers/URLs are stripped cleanly while preserving every legal word. |

---

## 2. Brutal Self-Critique: Where Engineering Went Wrong (Why Defects Reopened or Escaped)

### Pattern 1 — Declaring Indic OCR Hygiene "Done" After Catching Only KrutiDev Font-Swaps (`BUG-01`)
- **What went wrong:**
  - On 15 Dec we detected `(cid:N)` tokens; on 16 Dec we added impossible matra sequences and KrutiDev/Shree-Dev glyph swaps (`लदवाणी`, `न्यायलनणणय`). Yet on 17 Dec, **4 out of 4 live Hindi Supreme Court judgments** (`acit_hin`, `hin_fest`, `hin_re`, `hin_quis`) and **Somnath's Marathi search card** STILL returned `has_ocr_encoding_artifacts=False`!
  - Why? Because upstream Supreme Court SUVAS translated PDFs are produced by Tesseract OCR in mixed Devanagari+English mode, emitting **well-formed Unicode codepoints** polluted with isolated ASCII English OCR bleed (`Wl HM van`, `HSC MUR`, `fest`, `quis`, `Ura`, `We`, `Re`, `Va`, `feet`, `weer`, `Ao`, `QV`, `Baa`), Vedic accent characters (`\u0951`, `\u0952` such as `फेटाछ\u0952ला`), and Devanagari OCR substitutions (`थाषा`, `अचुवादित`, `अधिकाय्यावर`, `१९८ मार्च २०२४`) — none of which broke matra rules or looked like `(cid:N)`!
  - Worse, `authority_viewer.py` only checked `full_text[:8000]`, missing OCR bleed deeper in long judgments, and `search_authority_catalog` didn't load opening chunks for non-English language searches, creating search-vs-viewer flag divergence.
  - Finally, `_ECOURTS_PORTAL_URL_LINE_RE` only stripped `hcservices.ecourts.gov.in` / `services.ecourts.gov.in`, completely missing `judgments.ecourts.gov.in` watermarks and explicit `Page N of M` footer lines.
- **Permanent rule:** Indic OCR artifact detection must cover **all three** upstream failure families — `(cid:N)`, broken `ToUnicode` font-swap / invalid matra sequences, **and** Tesseract mixed-script English OCR bleed (`has_devanagari_english_ocr_bleed`) + Vedic tone noise (`\u0951`/`\u0952`) — kept in exact parity between backend `retrieval.py` and frontend `isGarbledSnippet`, evaluated across the same widened text window (`full_text[:24000]` + opening chunks `0, 1`) on both search and viewer, while proving clean Devanagari and bilingual legal prose (`IPC`, `CrPC`, `SCC`, `AIR`, `Section 138 Negotiable Instruments Act`) stay 100% unflagged. Never fabricate or silently rewrite authoritative court text; separate layout-only cleanup (`clean_judgment_display_text`) from honest OCR warnings and offline upstream re-ingestion.

### Pattern 2 — Treating Number-Only Docket Hits as "Exact Case-Number Match" (`BUG-02`)
- **What went wrong:**
  - When we fixed `CRL.M.C. 1272/2017` vs `W.P.(C) 1272/2017` on 16 Dec, we fixed prefix preservation when the user *typed* a case type, but left `_classify_parsed_citation_match` returning `"exact_case_number"` for **every** `parsed.reporter_kind == "docket"` match — even when `parsed.docket_type_key` was `None`!
  - Consequently, typing `1272/2017` or `393/2014` returned multiple different case types (`CRL.M.C.`, `W.P.(C)`, `Crl.A.`) all stamped with the misleading badge `"exact case-number match"`.
- **Permanent rule:** A docket match may be classified as `"exact_case_number"` **only** when the query explicitly specifies a canonical case-type prefix (`parsed.docket_type_key` is non-empty). Number+year-only queries (`1272/2017`, `393/2014`) must be classified as `"partial_case_number_year"` and explained as `"partial case-number and year match"` across both own-metadata and citation-graph branches.

### Pattern 3 — Patching One High Court's PDF Header Format Instead of Auditing Every Indian High Court (`BUG-03`)
- **What went wrong:**
  - On 16 Dec we wrote a squashed-header extractor for one Madras HC example (`State Express Transport v. P. Ganapathi`), yet live production Madras HC Court Mode still showed **48 out of 50 results** as generic `"Judgment — Madras High Court (YYYY-MM-DD)"`!
  - Four compounding root causes were hiding in plain sight:
    1. `is_broken_or_nondescriptive_title` did not even treat generic `"Judgment — <Court>"`, `"CORAM:"`, or `"प्रतिवेद्य"` as nondescriptive titles!
    2. `_load_opening_chunk_texts` only fetched `chunk_index == 0`, which for many ingested judgments is a synthetic 1-line title chunk (`"Judgment — Madras High Court"`), and `resolve_display_title` let that synthetic `opening_text` shadow `document.summary`!
    3. Indian High Courts use at least 6 distinct PDF cause-title layouts: Madras HC (squashed tokens, Bail Slip preambles, glued `R.PavananS/o Ramanathan`, numbered multi-party `1.Sivalingam2.Raji`, no-space `vsState`), Calcutta HC (`-Versus-` / `-Vs-`), Allahabad HC (`Applicant :- ... Opposite Party :- ...`, carefully excluding Madras counsel lines `For Appellant: ...`), Bombay HC (multi-line age/occupation/Central Prison/bench city lines before `Versus`), Karnataka/Kerala HC (`BETWEEN: ... AND`), and Marathi/Hindi (`विरुध्द` / `विरुद्ध` / `बनाम`).
    4. `corpus_ingest._derive_title` didn't even call `_extract_case_caption_from_text`, so newly ingested High Court PDFs kept producing generic titles!
- **Permanent rule:** Always verify title extraction across a **real multi-court sample** (Madras, Calcutta, Allahabad, Bombay, Karnataka, Supreme Court Marathi/Hindi) before closing a title-resolution bug. Fetch both `chunk_index` `0` and `1` when resolving broken or bare docket-only placeholders, evaluate both `opening_text` and `summary` so synthetic chunk `0` never shadows real text, and wire the exact same caption extractor into ingestion (`corpus_ingest._derive_title`) so new uploads never regress.

### Pattern 4 — Rolling Out `field_validation.py` Without Auditing Admin Schemas, Edit Dialogs, or Bulk Upload Parity (`BUG-04`, `BUG-05`)
- **What went wrong:**
  - When strict `field_validation.py` validators were added to Matters, Clients, Hearings, and IP forms, `schemas/employees.py` (Add & Edit Employee) and sibling `schemas/custom_roles.py` were completely omitted — and `apps/web/app/app/admin/employees/page.tsx` had zero client-side field validation on Add or Edit!
  - As a result, a tester created an employee with Name `%$%$%$%^%`, Department `&^^%^^`, Designation `&^&&&`, and Mobile `^%^%%^56` — and the exact same invalid values bypassed CSV & XLSX bulk upload validation too!
  - Even worse, in `BulkEmployeeImportDialog`, invalid rows showed `"Not set"` in the Name/Department/Designation/Mobile preview columns (because `row.normalized` was empty) instead of displaying the sanitized uploaded cell value next to the error, and `_parse_xlsx` hardcoded `xl/worksheets/sheet1.xml` and didn't normalize numeric Excel phone floats (`9876543210.0`).
- **Permanent rule:** Every time strict input validation is added or tightened for an entity, enforce the **exact same validators** in **all four places simultaneously**: (1) Create Pydantic schema, (2) Update/Edit Pydantic schema, (3) Bulk Import CSV **and** XLSX preview/commit pipeline (preserving formula-injection defenses and numeric Excel phone normalization), and (4) client-side Add, Edit, and Bulk Preview UI — plus audit every sibling admin schema (`custom_roles.py`, `admin/roles/page.tsx`).

### Pattern 5 — Separating Draft Input State From Committed Query State Without Clearing on Empty (`BUG-06`)
- **What went wrong:**
  - `apps/web/app/app/ip/portfolio/page.tsx` stored typed search text in `queryDraft` and only copied it into `filters.query` on form submit. Clearing the text input left `filters.query` stuck on `"GREENLEAF ORGANICS"`, leaving stale filtered results on screen!
  - A codebase-wide sibling audit caught **five more components** with the exact same bug: `IpPortfolioDates.tsx` (`ip-renewal-tracker-search`), `PatentFamilyWorkspace.tsx` (`patent-search`), `PatentApplicationWorkspace.tsx` (`patent-application-search`), `PatentPriorities.tsx` (`priority-parent-search`), and `admin/access-reviews/page.tsx` (`review-search`)!
- **Permanent rule:** Whenever a search field uses a submit-deferred draft state (`queryDraft` / `search` separate from committed `query`), clearing the input to empty (`!next.trim()`) must **immediately** reset the active committed query (and pagination cursor / saved-view selection) back to the unfiltered default listing without requiring a second click or Enter press — while keeping `<Input>`'s accessible role unchanged (do not change `type="text"` to `type="search"` where existing tests/accessibility contracts expect `textbox`).

### Pattern 6 — Rendering Unbounded Inline Lists in Matter Cockpit Cards (`BUG-07`)
- **What went wrong:**
  - `ConflictCheckCard.tsx` rendered `<ul className="flex flex-col gap-2">` with no height cap, even though CaseOps already had the `.scrollbar-none` design-system utility (`apps/web/app/globals.css:540`) wired across Hearings, Documents, Notices, Billing Usage, Playbooks, and IP Governance cards. When a matter returned 10–30 conflict candidates, the Conflict Check card ballooned vertically and pushed the rest of the Matter Cockpit off-screen.
- **Permanent rule:** Long variable-length match/evidence lists inside dashboard or cockpit cards must cap initial visibility cleanly (exact first-5-item dynamic measurement via `ResizeObserver` + `max-h-[21rem]` fallback for `ConflictCheckCard`) inside an accessible `role="region"` with `overflow-y-auto overscroll-contain scrollbar-none` and keyboard focus (`tabIndex={0}` when overflowing), proved via real browser bounding-box geometry (`item[4].bottom <= box.bottom + 2` and `item[5].top >= box.bottom - 2`) on both desktop and mobile viewports.

### Pattern 7 — Recurring Capitalization Conflict (`BUG-08` — Honest Governance Boundary)
- **What went wrong / Governance Reality:**
  - `BUG-08` re-raised application-wide Strict Title Case (previously `BUG-03` on 16 Dec) with explicit status `Open – Rework Required / Product Owner Approval Pending`, explicitly stating: *"If approval is declined, the exact reason and decision must be documented, and the requirement must not be marked as Fixed."*
  - CaseOps's locked engineering & design-system contract (`AGENTS.md`, `apps/web/lib/display-labels.ts:sentenceCase()`, 5,000+ unit & Playwright assertions across `apps/web` and `tests/e2e`) mandates **Smart Sentence Case** (`Trademark portfolio`, `Open matters`, `Filing date`, `Record action`) while preserving acronyms (`IP`, `API`, `AI`, `CNR`, `IPC`, `CrPC`, `BNS`) and never mutating user-entered data.
  - **Audit performed:** Verified zero residual Tailwind `capitalize` utility classes remain in `apps/web/app/` or `apps/web/components/` (preventing CSS from overriding formatted labels), and verified `display-labels.ts` preserves all standard acronyms.
  - **Formal Decision & Migration Scope (Pending Explicit PO Override):** Retained Smart Sentence Case and marked `BUG-08` **`Not Fixed — Design-System Policy Conflict (Smart Sentence Case Retained Pending Explicit PO Override)`**. If the Product Owner formally approves overturning Smart Sentence Case in favor of Strict Title Case, a dedicated migration PR must: (1) add a centralized `strictTitleCase()` formatter with an acronym allowlist (`API`, `IP`, `AI`, `CNR`, `IPC`, `CrPC`, `BNS`, `GST`, `PAN`, `PDF`, `CSV`, `XLSX`, `OTP`, `MFA`, `SLA`, `UID`, `URL`) in `display-labels.ts`, (2) update all static headings, nav items, buttons, tabs, labels, table headers, and dialogs across ~240 TSX files (strictly excluding user-entered/saved data), (3) update `AGENTS.md` and `docs/STRICT_BUG_TASKLIST_2026-04-22.md`, and (4) update all affected Vitest & Playwright exact-label assertions across the full regression suite.

---

## 3. Sibling Audit Summary (Preventing Similar Bugs Product-Wide)

| Bug Pattern | Sibling Surface Audited | Action Taken |
|---|---|---|
| `BUG-01` OCR bleed & watermarks | `retrieval.py`, `authority_viewer.py`, `authorities.py`, `research/page.tsx` | Unified Devanagari Vedic mark + SUVAS corruption + isolated English OCR bleed detection across backend & frontend; expanded eCourts watermark stripping to `judgments.ecourts.gov.in` + explicit `Page N of M` lines; synced search & viewer windows (`full_text[:24000]` + chunks `0, 1`). |
| `BUG-03` Generic HC titles | Madras, Calcutta, Allahabad, Bombay, Karnataka HCs + SC Marathi/Hindi + `corpus_ingest._derive_title` | Added structured multi-court extractors (Madras squashed/bail-slip/numbered/glued `S/o`, Calcutta `-Versus-`/`-Vs-`, Allahabad `:-`, Bombay prison/city skip, Karnataka `BETWEEN:/AND`, Marathi `विरुध्द`), bare docket-placeholder upgrade, and ingestion-time caption extraction. |
| `BUG-04` Admin form validation | `schemas/custom_roles.py` + `apps/web/app/app/admin/roles/page.tsx` | Enforced identical `validate_person_or_org_name` / `validate_meaningful_text` backend + inline client validation on Custom Role name and description (both create and edit). |
| `BUG-05` Bulk upload validation | Both CSV & XLSX paths (`employee_imports.py`) + `BulkEmployeeImportDialog` | Unified Pydantic validation across CSV & XLSX, added whole-number Excel numeric normalization (`9876543210.0` → `9876543210`), resolved non-default first worksheet names via `workbook.xml` + `.rels`, displayed Designation/Mobile & sanitized raw values next to row errors, and retained formula-injection blocking. |
| `BUG-06` Stale search after clear | `IpPortfolioDates.tsx`, `PatentFamilyWorkspace.tsx`, `PatentApplicationWorkspace.tsx`, `PatentPriorities.tsx`, `admin/access-reviews/page.tsx` | Fixed all 5 sibling search inputs alongside `ip/portfolio/page.tsx` so clearing the search text immediately resets active filters and pagination cursors. |
| `BUG-07` Hidden-scrollbar cockpit lists | Checked all existing `.scrollbar-none` cards across Matters, Hearings, Documents, Notices, Contracts, Billing, IP | Aligned `ConflictCheckCard` with the canonical `.scrollbar-none` + `overscroll-contain` utility plus exact 5-row dynamic viewport height measurement. |

---

## 4. Verification & Production Rollout Evidence

- **Pre-merge Local Verification (2026-12-17):**
  - Whole-API lint: `uv --directory apps/api run ruff check src tests` — **PASS (0 errors)**
  - TypeScript & Production Next.js build: `npm run typecheck:web && npm run typecheck:e2e && npm run build:web` — **PASS (`102/102` pages)**
  - Backend pytest: `test_aishwarya_17dec2026_bugs.py` (18), `test_aishwarya_16dec2026_bugs.py`, `test_legalworkspace_employee_admin.py`, `test_legalworkspace_bulk_employee_upload.py`, `test_legalworkspace_custom_roles.py`, `test_batch5_release_wiring.py`, `test_prod_playwright_evidence.py` (71 focused), `test_api_ui_caller_inventory.py`, `test_route_coverage_matrix.py`, `test_20260928_docker_acceptance_guards.py` — **ALL PASSED**; `ip_data_governance_map.py check-change` — **VALID**
  - Frontend Vitest & static audits: `isGarbledSnippet.test.ts`, `admin/employees/page.test.tsx`, `admin/roles/page.test.tsx`, `ip/portfolio/page.test.tsx`, `ConflictCheckCard.test.tsx` (**51/51 PASSED**), static audits (**58/58 PASSED**), `prod-tester-source-inventory.test.ts` (**87/87 PASSED**, 916 desktop + 98 mobile Playwright discovery reconciled)
  - Local Docker full-stack Playwright E2E (`tests/e2e/aishwarya-2026-12-17-bugs.spec.ts`, `--config=playwright.docker.config.ts --project=app-chromium --retries=0` against Postgres + Valkey + API + canonical loopback proxy + standalone Web): **3/3 PASSED in 40.8s (0 retries)** covering desktop `1440×900` and mobile `393×851` across `BUG-01`..`BUG-08` and siblings.
- **Production Rollout & Live Verification:** Pending PR merge and `deploy-prod.yml` execution; exact production release SHA, Cloud Run API & Web revisions, and live `https://caseops.ai` Playwright E2E + API verification evidence will be appended immediately upon production rollout completion.
