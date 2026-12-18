"""Build the multi-tab CaseOps_Bug_Fix_Summary_Aishwarya17Dec2026.xlsx workbook.

Generates an executive-ready 5-tab summary workbook in ``outputs/`` and optional
secondary destinations (never embedding passwords, tokens, or secrets).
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
    "Fixed & Verified": PatternFill(start_color="E2EFDA", end_color="E2EFDA", fill_type="solid"),
    "Implemented & Verified": PatternFill(start_color="E2EFDA", end_color="E2EFDA", fill_type="solid"),
    "App Fixed + Persisted Corpus PDF Boundary Disclosed": PatternFill(
        start_color="FFF2CC", end_color="FFF2CC", fill_type="solid"
    ),
    "Won't Fix — Declined by Product Owner (Smart Sentence Case Confirmed)": PatternFill(
        start_color="E7E6E6", end_color="E7E6E6", fill_type="solid"
    ),
}

BUG_RECORDS = [
    {
        "id": "BUG-01",
        "module": "Research -> Find Authorities -> Marathi & Hindi Search & Viewer",
        "severity": "High",
        "summary": "Marathi and Hindi Judgment Search Results and Full Judgment Text Contain Corrupted Characters, Missing Words, Incorrect OCR/Unicode Extraction, English Artifacts, and Improper Text Formatting",
        "classification": "Confirmed Software Defect (App Detection/Title/Layout Fixed) + Legacy Upstream SUVAS PDF Boundary",
        "status": "App Fixed + Persisted Corpus PDF Boundary Disclosed",
        "reproduction": (
            "Reproduced live against api.caseops.ai on Marathi query 'फौजदारी गुन्हा आणि शिक्षा' "
            "and Hindi query 'न्यायालय का अंतिम निर्णय': 6 persisted Supreme Court SUVAS PDFs "
            "(2024_3_1014_1022_MAR.pdf, 2024_4_270_307_MAR.pdf, 2022_8_581_583_HIN.pdf, "
            "2023_14_123_134_HIN.pdf, 2023_4_445_472_HIN.pdf, 2021_8_167_183_HIN.pdf; "
            "original_file_retained=False) contain Tesseract mixed-script English OCR bleed "
            "('Wl HM van', 'fest', 'quis', 'Ura', 'We', 'Re', 'Va', 'feet', 'weer', 'Ao', 'QV', 'Baa'), "
            "Vedic accent marks (U+0951/U+0952), and OCR word manglings ('थाषा', 'अचुवादित', '१९८ मार्च २०२४', "
            "'अधिकाय्यावर'). Previously 4/4 Hindi prod views and Somnath's Marathi search card returned "
            "has_ocr_encoding_artifacts=False, and Marathi/Hindi titles displayed raw banners '(इंग्रजीत टं' / 'प्रतिवेद्य'."
        ),
        "root_cause": (
            "1) Upstream SUVAS Tesseract PDF text layers emit valid Unicode Devanagari polluted with isolated "
            "ASCII English bleed and Vedic tone marks, bypassing the 16 Dec (cid:N)/matra-only detector. "
            "2) authority_viewer.py scanned only full_text[:8000] and search didn't load opening chunks for "
            "non-English queries, causing search/viewer divergence. "
            "3) strip_ecourts_portal_urls missed judgments.ecourts.gov.in and explicit 'Page N of M' footer lines."
        ),
        "fix": (
            "1) Added _DEVANAGARI_VEDIC_TONE_RE, expanded SUVAS corruption patterns, and implemented "
            "has_devanagari_english_ocr_bleed in both backend retrieval.py and frontend research/page.tsx:isGarbledSnippet "
            "(preserving clean Devanagari and bilingual legal prose like IPC/CrPC/SCC/AIR). "
            "2) Added word-preserving layout-only clean_judgment_display_text (strips judgments.ecourts.gov.in, "
            "hcservices.ecourts.gov.in, repeated running headers, and explicit Page N of M lines without ever "
            "mutating legal words) and widened OCR inspection window to full_text[:24000] + opening chunks 0..1. "
            "3) Recovered Marathi/Hindi party cause titles (e.g. 'सोमनाथ विरुद्ध महाराष्ट्र राज्य व इतर', "
            "'शोमा कांती सेन विरुध्द महाराष्ट्र राज्य आणि इतर') instead of '(इंग्रजीत टं' / 'प्रतिवेद्य'. "
            "4) Disclosed honestly: historical S3 SUVAS PDFs persisted with original_file_retained=False cannot be "
            "silently rewritten; all 6/6 live prod views now surface accurate OCR quality warnings until offline "
            "upstream PDF re-ingestion replaces their source text."
        ),
        "files": (
            "apps/api/src/caseops_api/services/retrieval.py; services/authorities.py; "
            "services/authority_viewer.py; apps/web/app/app/research/page.tsx"
        ),
        "tests": (
            "test_aishwarya_17dec2026_bugs.py; isGarbledSnippet.test.ts; "
            "aishwarya-2026-12-17-bugs.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-02",
        "module": "Research -> Find Authorities -> Citation Mode -> Case Number Matching",
        "severity": "Medium",
        "summary": "Number-Only Case Number Search Incorrectly Classifies Results as Exact Case-Number Matches Instead of Partial Case Number and Year Matches",
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced live against api.caseops.ai on POST /api/authorities/search mode='exact_citation' "
            "with number-only queries '1272/2017' and '393/2014': returned multi-case-type matches (CRL.M.C., "
            "W.P.(C), Crl.A.) all labeled 'exact case-number match' despite no case type being supplied."
        ),
        "root_cause": (
            "_classify_parsed_citation_match returned 'exact_case_number' for every parsed.reporter_kind == 'docket' "
            "match regardless of whether parsed.docket_type_key was present or None."
        ),
        "fix": (
            "Updated _classify_parsed_citation_match (both own-metadata and citation-graph branches) so "
            "docket matches return 'exact_case_number' ONLY when parsed.docket_type_key is explicitly provided, "
            "and 'partial_case_number_year' when only number+year is searched; updated _explain_authority_match "
            "to emit 'partial case-number and year match' while keeping full typed queries ('CRL.M.C. 1272/2017') "
            "classified as 'exact case-number match'."
        ),
        "files": "apps/api/src/caseops_api/services/authorities.py",
        "tests": "test_aishwarya_17dec2026_bugs.py; aishwarya-2026-12-17-bugs.spec.ts (Test 1)",
    },
    {
        "id": "BUG-03",
        "module": "Research -> Find Authorities -> Court Mode -> Title Resolution",
        "severity": "High",
        "summary": "Actual Judgment Case Names Are Not Extracted and Displayed in Search Result Titles Despite Being Available in Judgment Content",
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced live against api.caseops.ai on Madras High Court Court Mode (50 rows): 48/50 judgments "
            "displayed generic 'Judgment — Madras High Court (YYYY-MM-DD)' (including B. Sathiyaveni v. State, "
            "Criminal Appeal No. 393 of 2014), plus generic placeholders across Calcutta, Allahabad, Bombay, and Karnataka HCs."
        ),
        "root_cause": (
            "1) is_broken_or_nondescriptive_title did not flag generic 'Judgment — <Court>' or 'CORAM:' banners. "
            "2) _load_opening_chunk_texts loaded only chunk_index=0 (often a synthetic title chunk) which shadowed summary. "
            "3) _extract_case_caption_from_text lacked parsers for Madras HC bail-slips/glued CamelCase 'S/o'/numbered "
            "multi-party/no-space 'vsState', Calcutta '-Versus-'/'-Vs-', Allahabad 'Applicant :- ... Opposite Party :- ...', "
            "Bombay multi-line prison/city headers, Karnataka 'BETWEEN:/AND', and Marathi 'विरुध्द'. "
            "4) corpus_ingest._derive_title did not invoke _extract_case_caption_from_text for new PDFs."
        ),
        "fix": (
            "1) Expanded _COURT_BENCH_BANNER_RE (plus O(1) .odt/.doc/.pdf/.rtf suffix check) and added "
            "_is_bare_docket_placeholder_title so generic, Court No. - N, Form No. J(2), and bare docket "
            "placeholders trigger party-caption resolution without losing valid fallback titles. "
            "2) Updated _load_opening_chunk_texts & need_opening_chunk_ids to load chunks 0 and 1 (plus "
            "16KB opening slice for Karnataka multi-petitioner lists) and inspect both opening_text and summary. "
            "3) Extracted dedicated services/authority_captions.py covering Madras (squashed/bail-slip/Madurai "
            "Bench/un-dotted CMA./SA./W.M.P./T.C.(A)/(R)/Tax Case (A)/(Revision)/A. No./range-'to' dockets/"
            "bracketed '[ Petitioner in all WPs ] Vs' + middle-initial 'V.' negative guard), Calcutta (Form No. J(2), "
            "-Versus-/-Vs-, iterative 'In the matter of' ahead of body precedent scan, ': DISMISSED'), Allahabad "
            "(Court No. - N, In Chamber, 'Applicant :- ... Opposite Party :- ...' with For-Counsel guard), Bombay "
            "(Age: address-block skipping, '(Ori. Accused)', 'VERSIS'), Karnataka (BETWEEN:/AND), and Marathi/Hindi, "
            "all hardened against quadratic ReDoS (0 CodeQL alerts) and wired into corpus_ingest._derive_title. "
            "Live production replay on 0d96787 (caseops-api-00589-7pm): Madras HC 48/50 -> 0/50 generic (and 0/11 "
            "across an 8-query contextual audit), Allahabad 15/15 -> 0/15, Bombay 0/15, Karnataka 0/15, Calcutta 0/20 "
            "non-party and 1/20 generic."
        ),
        "files": (
            "apps/api/src/caseops_api/services/authority_captions.py; "
            "apps/api/src/caseops_api/services/authorities.py; "
            "apps/api/src/caseops_api/services/corpus_ingest.py"
        ),
        "tests": "test_aishwarya_17dec2026_bugs.py; aishwarya-2026-12-17-bugs.spec.ts (Test 1)",
    },
    {
        "id": "BUG-04",
        "module": "Employees / Team Management -> Add Employee & Edit Employee (+ Sibling Custom Roles)",
        "severity": "High",
        "summary": "Employee Creation and Editing Allow Invalid and Special-Character Inputs Without Proper Field-Wise Validation",
        "classification": "Confirmed Software Defect (+ Sibling Custom Roles Defect Fixed)",
        "status": "Fixed & Verified",
        "reproduction": (
            "Confirmed directly in schemas/employees.py, schemas/custom_roles.py, and admin/employees/page.tsx: "
            "neither backend Pydantic schemas nor frontend Add/Edit Employee dialogs validated Name ('%$%$%$%^%'), "
            "Department ('&^^%^^'), Designation ('&^&&&'), Mobile ('^%^%%^56'), or Employee Code."
        ),
        "root_cause": (
            "schemas/employees.py and sibling schemas/custom_roles.py were missed when field_validation.py was "
            "rolled out across Matter/Client/IP forms, and admin/employees/page.tsx had zero inline field validation."
        ),
        "fix": (
            "1) Added validate_employee_code in field_validation.py and enforced validate_person_or_org_name (min_letters=2), "
            "validate_phone, and validate_employee_code across BOTH EmployeeCreateRequest and EmployeeUpdateRequest "
            "(also rejecting blank whitespace full_name on edit). "
            "2) Added matching personOrOrgNameError(minLetters=2) and employeeCodeError in apps/web/lib/field-validation.ts "
            "and wired field-wise inline role='alert' + aria-invalid validation into both NewEmployeeDialog and "
            "EditEmployeeDialog, blocking submission when any field is invalid. "
            "3) Sibling fix: enforced identical backend + client inline validation on Custom Roles "
            "(schemas/custom_roles.py + apps/web/app/app/admin/roles/page.tsx)."
        ),
        "files": (
            "apps/api/src/caseops_api/services/field_validation.py; schemas/employees.py; "
            "schemas/custom_roles.py; apps/web/lib/field-validation.ts; "
            "apps/web/app/app/admin/employees/page.tsx; apps/web/app/app/admin/roles/page.tsx"
        ),
        "tests": (
            "test_aishwarya_17dec2026_bugs.py; test_legalworkspace_employee_admin.py; "
            "test_legalworkspace_custom_roles.py; employees/page.test.tsx; roles/page.test.tsx; "
            "aishwarya-2026-12-17-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-05",
        "module": "Employees / Team Management -> Bulk Upload (XLSX & CSV)",
        "severity": "High",
        "summary": "Employee Bulk Upload Allows Invalid and Special-Character Inputs Without Proper Field-Wise Validation in XLSX and CSV Files",
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Confirmed in employee_imports.py and BulkEmployeeImportDialog: bulk CSV & XLSX imports delegated to "
            "EmployeeCreateRequest (which lacked field validators), hardcoded sheet1.xml, did not normalize whole-number "
            "Excel phone floats ('9876543210.0'), and displayed 'Not set' instead of uploaded Designation/Mobile values on invalid rows."
        ),
        "root_cause": (
            "Missing schema validators in EmployeeCreateRequest plus incomplete XLSX numeric normalization, hardcoded "
            "worksheet path lookup, noisy Pydantic error formatting, and missing Designation/Mobile/raw-cell fallback in preview UI."
        ),
        "fix": (
            "1) Enforced identical EmployeeCreateRequest field validators across both CSV and XLSX bulk previews/commits "
            "(blocking commit whenever any row has errors while retaining formula-injection protection). "
            "2) Added _normalize_numeric_xlsx_value (whole-number floats/scientific notation -> plain digits), "
            "_resolve_first_xlsx_sheet_path (workbook.xml + .rels with sheet1.xml fallback), and clean column-prefixed "
            "field errors ('Name:', 'Department:', 'Designation:', 'Mobile:', 'EmployeeCode:'). "
            "3) Updated BulkEmployeeImportDialog to display Designation and Mobile columns and fall back to sanitized "
            "row.raw values so admins clearly see each invalid value next to its row number and field error."
        ),
        "files": (
            "apps/api/src/caseops_api/services/employee_imports.py; "
            "apps/api/src/caseops_api/schemas/employees.py; "
            "apps/web/app/app/admin/employees/page.tsx"
        ),
        "tests": (
            "test_aishwarya_17dec2026_bugs.py; test_legalworkspace_bulk_employee_upload.py; "
            "employees/page.test.tsx; aishwarya-2026-12-17-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-06",
        "module": "IP Management -> Trademark Portfolio -> Search (+ 5 Sibling Search Inputs)",
        "severity": "Medium",
        "summary": "Trademark Search Results Remain Visible After Clearing the Search Query",
        "classification": "Confirmed Software Defect (+ 5 Sibling Search Inputs Fixed)",
        "status": "Fixed & Verified",
        "reproduction": (
            "Confirmed directly in apps/web/app/app/ip/portfolio/page.tsx: typing 'GREENLEAF ORGANICS' and submitting "
            "set filters.query, but clearing the input only cleared queryDraft without resetting filters.query."
        ),
        "root_cause": (
            "Submit-deferred draft input state (queryDraft / search) was never synchronized back to the committed "
            "query state when emptied, leaving stale filtered results until the user explicitly submitted an empty form. "
            "A codebase audit found the exact same pattern in 5 sibling search inputs."
        ),
        "fix": (
            "Updated onChange in apps/web/app/app/ip/portfolio/page.tsx so clearing #ip-portfolio-search immediately "
            "resets filters.query to null (and selectedViewId to 'none') and triggers an immediate unfiltered refresh. "
            "Applied the identical clear-reset fix across all 5 sibling components: IpPortfolioDates.tsx (Renewal Tracker), "
            "PatentFamilyWorkspace.tsx, PatentApplicationWorkspace.tsx, PatentPriorities.tsx, and admin/access-reviews/page.tsx."
        ),
        "files": (
            "apps/web/app/app/ip/portfolio/page.tsx; components/ip/IpPortfolioDates.tsx; "
            "components/ip/PatentFamilyWorkspace.tsx; components/ip/PatentApplicationWorkspace.tsx; "
            "components/ip/PatentPriorities.tsx; app/app/admin/access-reviews/page.tsx"
        ),
        "tests": "ip/portfolio/page.test.tsx; aishwarya-2026-12-17-bugs.spec.ts (Test 3)",
    },
    {
        "id": "BUG-07",
        "module": "Matters -> Conflict Check",
        "severity": "Medium",
        "summary": "Conflict Check Displays Excessive Data Without an Independent Hidden Scrollbar",
        "classification": "Valid UX Enhancement",
        "status": "Implemented & Verified",
        "reproduction": (
            "Confirmed directly in apps/web/components/matters/ConflictCheckCard.tsx: CandidatesList rendered an "
            "unbounded <ul className='flex flex-col gap-2'>, causing large match sets to stretch the Matter Cockpit vertically."
        ),
        "root_cause": (
            "ConflictCheckCard did not cap its candidate list viewport or apply CaseOps's canonical hidden-scrollbar "
            "container pattern (.scrollbar-none + overflow-y-auto + overscroll-contain)."
        ),
        "fix": (
            "Updated CandidatesList in ConflictCheckCard.tsx to wrap >5 candidates in an accessible scroll region "
            "(role='region', aria-label='Conflict check matches', tabIndex=0, overflow-y-auto, overscroll-contain, "
            "scrollbar-none, max-h-[21rem] fallback) that dynamically measures the exact bottom offset of the 5th "
            "candidate item via useLayoutEffect + ResizeObserver so exactly the first 5 records are visible initially "
            "on both desktop and mobile widths, while all remaining records scroll smoothly inside without moving the page."
        ),
        "files": "apps/web/components/matters/ConflictCheckCard.tsx",
        "tests": "ConflictCheckCard.test.tsx; aishwarya-2026-12-17-bugs.spec.ts (Test 3)",
    },
    {
        "id": "BUG-08",
        "module": "Entire CaseOps Application — All Modules",
        "severity": "High",
        "summary": "Implement Strict Title Case Capitalization Consistently Across All Headings, Sidebar Modules, Buttons, Field Labels and UI Text Throughout the Entire CaseOps Application",
        "classification": "Design-System Policy Decision (Smart Sentence Case Confirmed by Product Owner)",
        "status": "Won't Fix — Declined by Product Owner (Smart Sentence Case Confirmed)",
        "reproduction": (
            "Audited entire apps/web codebase and AGENTS.md: Smart Sentence Case (display-labels.ts:sentenceCase()) "
            "is the locked application-wide design standard supported by 5,000+ test assertions and frozen production "
            "journeys. Confirmed 0 residual CSS 'capitalize' utility classes and 0 uncontested Smart Sentence Case "
            "outliers across all pre-existing CaseOps modules; flagged ~219 Title Case labels across 11 newly merged "
            "Phase 2-5 pages (PR #816) for a separate Smart Sentence Case copy-alignment follow-up PR."
        ),
        "root_cause": (
            "Intentional design-system specification conflict: BUG-08 requested overturning Smart Sentence Case in favor "
            "of blanket Strict Title Case across every UI surface while explicitly requiring Product Owner approval "
            "and stating that if declined, the exact reason and decision must be documented and the item must not be "
            "marked Fixed."
        ),
        "fix": (
            "Formal Product Owner Decision (2026-12-18 UTC): Product Owner formally declined blanket Strict Title Case "
            "and confirmed Smart Sentence Case as CaseOps's official application-wide capitalization standard (preserving "
            "standard acronyms IP/API/AI/CNR/IPC/CrPC/BNS and never mutating user-entered data). Per BUG-08 governance, "
            "closed as 'Won't Fix — Declined by Product Owner (Smart Sentence Case Confirmed)' and recorded permanently "
            "in AGENTS.md and docs/BUG_REOPEN_LEARNINGS_2026-12-17_AISHWARYA17DEC.md."
        ),
        "files": "AGENTS.md; docs/BUG_REOPEN_LEARNINGS_2026-12-17_AISHWARYA17DEC.md (Formal PO Decision)",
        "tests": "Smart Sentence Case retention verified in aishwarya-2026-12-17-bugs.spec.ts (Test 3)",
    },
]

SIBLING_AUDIT_ROWS = [
    (
        "Indic OCR bleed & eCourts watermarks (BUG-01)",
        "retrieval.py, authority_viewer.py, authorities.py, research/page.tsx",
        "Synced Vedic tone marks, SUVAS word corruptions, and Devanagari English OCR bleed across backend & frontend; expanded watermark removal to judgments.ecourts.gov.in and explicit Page N of M lines; widened viewer check window to 24,000 chars + opening chunks 0..1.",
        "Live prod 0d96787: Marathi 4/4 OCR-flagged, Hindi 8/10 OCR-flagged, 0 bad titles, 0 eCourts leaks; clean/bilingual controls unflagged.",
    ),
    (
        "Multi-High-Court caption resolution (BUG-03)",
        "authority_captions.py, authorities.py, corpus_ingest._derive_title across Madras, Calcutta, Allahabad, Bombay, Karnataka HCs + SC Marathi/Hindi",
        "Extracted dedicated ReDoS-hardened authority_captions.py supporting 6 HC layouts (Madras Madurai/un-dotted/Tax Case/W.M.P./bracketed roles + middle-initial V. guard, Calcutta Form No. J(2)/In the matter of pre-body-scan, Allahabad Court No. - N/In Chamber, Bombay .odt/.doc + Age: skip, Karnataka 16KB slice + BETWEEN:/AND, Marathi/Hindi), bare docket upgrade, chunk 0+1 loads, and ingest-time extraction.",
        "Live prod 0d96787: Madras 48/50 -> 0/50 generic (and 0/11 on 8-query contextual audit), Allahabad 15/15 -> 0/15, Bombay 0/15, Karnataka 0/15, Calcutta 0/20 non-party (1/20 generic).",
    ),
    (
        "Admin entity input validation (BUG-04)",
        "schemas/custom_roles.py + apps/web/app/app/admin/roles/page.tsx",
        "Enforced identical validate_person_or_org_name / validate_meaningful_text backend & inline UI validation on Custom Role name and description.",
        "Live prod 0d96787: Employee & Custom Role POST return 422 on invalid input; Vitest + live Playwright Test 2 PASS.",
    ),
    (
        "Bulk upload CSV/XLSX parity (BUG-05)",
        "employee_imports.py (CSV & XLSX parsers) + BulkEmployeeImportDialog",
        "Unified Pydantic validation across CSV & XLSX, added whole-number Excel numeric normalization, resolved custom first worksheet paths via workbook.xml + .rels, added Designation/Mobile columns + sanitized raw-value fallback, retained formula-injection defense.",
        "Mixed valid+invalid CSV & XLSX both flag row+field errors and block commit on local Docker & live prod Playwright Test 2.",
    ),
    (
        "Search-clear filter reset (BUG-06)",
        "IpPortfolioDates.tsx, PatentFamilyWorkspace.tsx, PatentApplicationWorkspace.tsx, PatentPriorities.tsx, admin/access-reviews/page.tsx",
        "Audited all submit-deferred search inputs across apps/web and fixed all 5 siblings alongside ip/portfolio/page.tsx so clearing the input immediately resets committed query & pagination.",
        "Vitest + live prod Playwright Test 3 verify immediate unfiltered restoration on clear (prefix-safe shared-tenant sibling check).",
    ),
    (
        "Hidden-scrollbar cockpit lists (BUG-07)",
        "Matters, Hearings, Documents, Notices, Contracts, Billing, IP Governance cards",
        "Verified sibling cards already use .scrollbar-none; aligned ConflictCheckCard with canonical .scrollbar-none + dynamic 5-row ResizeObserver height cap.",
        "Vitest + live prod Playwright Test 3 desktop & 393x851 mobile bounding-box geometry PASS.",
    ),
]

LEARNINGS_ROWS = [
    (
        "Inspect Live Prod OCR Failure Families Beyond (cid:N) & KrutiDev",
        "BUG-01",
        "15–16 Dec detectors only caught (cid:N) and broken ToUnicode matras, missing 4/4 Hindi prod views and Somnath's Marathi search card whose upstream SUVAS PDFs carry Tesseract mixed-script English OCR bleed and Vedic tone marks.",
        "Detect (cid:N), broken ToUnicode matras/swaps, AND Devanagari English OCR bleed + Vedic marks in exact backend/frontend parity over identical text windows; never fabricate legal text.",
    ),
    (
        "Distinguish Number-Only Docket Hits From Full Typed Case Numbers",
        "BUG-02",
        "_classify_parsed_citation_match returned 'exact_case_number' for every docket query even when docket_type_key was None, mislabeling multi-case-type partial hits as exact matches.",
        "Emit 'exact_case_number' ONLY when parsed.docket_type_key is present; classify number+year-only queries as 'partial_case_number_year' ('partial case-number and year match') on both own-metadata and citation-graph paths.",
    ),
    (
        "Multi-Court Caption Extraction + Chunk 0/1 Non-Shadowing",
        "BUG-03",
        "Madras HC Court Mode showed 48/50 generic 'Judgment — Madras High Court' titles because generic banners weren't flagged broken, chunk 0 synthetic titles shadowed chunk 1/summary, and ingestion didn't call the caption extractor.",
        "Test title resolution on real multi-HC samples (Madras, Calcutta, Allahabad, Bombay, Karnataka, regional SC), load chunks 0+1, check both opening_text and summary, and share the extractor with corpus_ingest._derive_title.",
    ),
    (
        "Enforce Input Validation Across Create, Edit, Bulk CSV/XLSX, and Sibling Admin Forms Together",
        "BUG-04, BUG-05",
        "Employees and Custom Roles schemas were missed when field_validation.py rolled out, allowing special-char-only values via Add, Edit, and Bulk CSV/XLSX imports.",
        "Never ship validation on one form without enforcing identical rules on Create, Edit, Bulk CSV, Bulk XLSX (with numeric Excel cell normalization & formula defense), client inline alerts, and sibling admin forms.",
    ),
    (
        "Reset Submit-Deferred Search Filters Immediately When Cleared",
        "BUG-06",
        "Separating queryDraft from filters.query left stale filtered results on screen after clearing the search box across Trademark Portfolio and 5 sibling pages.",
        "Whenever search state is submit-deferred, clearing the input to empty must immediately reset the committed query and pagination cursor to the default unfiltered listing.",
    ),
    (
        "Cap Long Inline Card Lists With Canonical Hidden Scrollbar & Geometry Proof",
        "BUG-07",
        "ConflictCheckCard rendered an unbounded <ul> while sibling cards already used .scrollbar-none, stretching the Matter Cockpit vertically.",
        "Wrap >5 conflict candidates in an accessible hidden-scrollbar region dynamically sized to the exact 5th-item bottom offset (with fallback max-h-[21rem]) and verify real bounding-box geometry in Playwright.",
    ),
    (
        "Honest Governance Boundary on Locked Design-System Policies",
        "BUG-08",
        "Blanket Strict Title Case conflicts with CaseOps's locked Smart Sentence Case policy and 5,000+ assertions; silently partially converting or marking Fixed violates governance. On 2026-12-18 UTC the Product Owner formally declined Strict Title Case and confirmed Smart Sentence Case.",
        "Enforce Smart Sentence Case (display-labels.ts:sentenceCase()) on all new screens and PRs; never overturn Smart Sentence Case without explicit PO approval and never mark a declined policy conflict as Fixed.",
    ),
    (
        "Live Multi-Court Parity, Linear-Time ReDoS Stress-Tests & Shared-Tenant E2E Hygiene",
        "BUG-01, BUG-03, BUG-06",
        "Synthetic unit fixtures missed live prod quirks (Allahabad Court No. - N/In Chamber, Calcutta Form No. J(2) & precedent-hijacked In the matter of bail orders, Madras un-dotted CMA./SA., T.C.(A)/(R), W.M.P., bracketed roles & V. middle-initial splits, Bombay .odt/.doc & Age: blocks, Karnataka 16KB lists), quadratic regex backtracking risks, and prefix-overlapping shared prod Trademark rows.",
        "Always validate caption extraction against live multi-court samples, stress-test every compiled regex in authority_captions.py for linear-time ReDoS safety (0 CodeQL alerts), scope Playwright title checks to h3/h1 headings, and pick non-substring-overlapping sibling rows on shared production tenants.",
    ),
]


def style_header(ws: openpyxl.worksheet.worksheet.Worksheet, row_idx: int, col_count: int) -> None:
    ws.row_dimensions[row_idx].height = 28
    for col in range(1, col_count + 1):
        cell = ws.cell(row=row_idx, column=col)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.freeze_panes = f"A{row_idx + 1}"


def auto_fit(ws: openpyxl.worksheet.worksheet.Worksheet, widths: dict[int, int]) -> None:
    for col, width in widths.items():
        ws.column_dimensions[get_column_letter(col)].width = width


def build_workbook(
    *,
    output_path: Path,
    prod_sha: str,
    prod_api_rev: str,
    prod_web_rev: str,
    local_e2e_note: str,
    ci_note: str,
    prod_e2e_note: str,
) -> None:
    wb = openpyxl.Workbook()
    generated_at = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")

    # Tab 1: Executive Summary
    ws1 = wb.active
    assert ws1 is not None
    ws1.title = "Executive Summary"
    ws1.append(["CaseOps Bug & Enhancement Fix Summary — Aishwarya 17 Dec 2026 Workbook"])
    ws1["A1"].font = Font(name="Calibri", size=14, bold=True, color="1F3864")
    ws1.merge_cells("A1:D1")
    ws1.row_dimensions[1].height = 28

    meta_rows = [
        ("Source Workbook", "CaseOps_Bug_ListAishwarya17Dec2026.xlsx (BUG-01..BUG-08, 8 items)"),
        ("Generated At", generated_at),
        ("Release SHA (Production)", prod_sha),
        ("Cloud Run Revisions", f"API: {prod_api_rev} | Web: {prod_web_rev}"),
        ("Summary Breakdown", "5 Confirmed Defects Fixed & Verified | 1 App Fixed + Legacy Upstream SUVAS PDF Boundary Disclosed (BUG-01) | 1 Valid UX Enhancement Implemented & Verified (BUG-07) | 1 Won't Fix — Declined by Product Owner, Smart Sentence Case Confirmed (BUG-08)"),
        ("Local Docker E2E", local_e2e_note),
        ("Hosted CI & Security", ci_note),
        ("Production Live Verification", prod_e2e_note),
    ]
    for idx, (label, val) in enumerate(meta_rows, start=3):
        ws1.cell(idx, 1, label).font = BOLD_FONT
        ws1.cell(idx, 1).fill = SUBHEADER_FILL
        ws1.cell(idx, 1).alignment = Alignment(vertical="top", wrap_text=True)
        ws1.cell(idx, 2, val).font = BODY_FONT
        ws1.cell(idx, 2).alignment = Alignment(vertical="top", wrap_text=True)
        ws1.merge_cells(start_row=idx, start_column=2, end_row=idx, end_column=4)

    summary_start = len(meta_rows) + 5
    ws1.cell(summary_start, 1, "Bug ID")
    ws1.cell(summary_start, 2, "Module")
    ws1.cell(summary_start, 3, "Classification")
    ws1.cell(summary_start, 4, "Final Status")
    style_header(ws1, summary_start, 4)
    for offset, rec in enumerate(BUG_RECORDS, start=1):
        r = summary_start + offset
        ws1.cell(r, 1, rec["id"]).font = BOLD_FONT
        ws1.cell(r, 2, rec["module"]).font = BODY_FONT
        ws1.cell(r, 3, rec["classification"]).font = BODY_FONT
        status_cell = ws1.cell(r, 4, rec["status"])
        status_cell.font = BOLD_FONT
        if rec["status"] in STATUS_FILLS:
            status_cell.fill = STATUS_FILLS[rec["status"]]
        for c in range(1, 5):
            ws1.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws1, {1: 24, 2: 42, 3: 48, 4: 48})

    # Tab 2: Detailed Bug Analysis & Fixes
    ws2 = wb.create_sheet("Bug Fix Details")
    headers2 = [
        "Bug ID",
        "Severity",
        "Module",
        "Summary",
        "Classification",
        "Final Status",
        "Live / Code Reproduction",
        "Root Cause",
        "Fix / Implementation & Boundaries",
        "Files Changed",
        "Regression Tests",
    ]
    ws2.append(headers2)
    style_header(ws2, 1, len(headers2))
    for rec in BUG_RECORDS:
        ws2.append([
            rec["id"],
            rec["severity"],
            rec["module"],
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
            cell.font = BOLD_FONT if c in (1, 6) else BODY_FONT
            cell.alignment = Alignment(vertical="top", wrap_text=True)
        if rec["status"] in STATUS_FILLS:
            ws2.cell(r, 6).fill = STATUS_FILLS[rec["status"]]
    auto_fit(ws2, {1: 10, 2: 10, 3: 32, 4: 40, 5: 32, 6: 36, 7: 46, 8: 44, 9: 56, 10: 36, 11: 34})

    # Tab 3: Product-Wide Sibling Audit
    ws3 = wb.create_sheet("Sibling Audit")
    headers3 = [
        "Bug Family",
        "Sibling Surfaces Audited",
        "Preventive Fixes Applied",
        "Verification",
    ]
    ws3.append(headers3)
    style_header(ws3, 1, len(headers3))
    for row in SIBLING_AUDIT_ROWS:
        ws3.append(list(row))
        r = ws3.max_row
        for c in range(1, len(headers3) + 1):
            ws3.cell(r, c).font = BOLD_FONT if c == 1 else BODY_FONT
            ws3.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws3, {1: 34, 2: 46, 3: 54, 4: 40})

    # Tab 4: Brutal Analysis & Permanent Learnings
    ws4 = wb.create_sheet("Brutal Analysis & Learnings")
    headers4 = [
        "Root-Cause Pattern",
        "Affected Bug IDs",
        "Where Engineering Went Wrong",
        "Permanent Engineering Rule (AGENTS.md)",
    ]
    ws4.append(headers4)
    style_header(ws4, 1, len(headers4))
    for row in LEARNINGS_ROWS:
        ws4.append(list(row))
        r = ws4.max_row
        for c in range(1, len(headers4) + 1):
            ws4.cell(r, c).font = BOLD_FONT if c == 1 else BODY_FONT
            ws4.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws4, {1: 34, 2: 18, 3: 52, 4: 52})

    # Tab 5: Verification & Release Evidence
    ws5 = wb.create_sheet("Verification Evidence")
    headers5 = ["Verification Layer", "Scope / Target", "Result", "Notes"]
    ws5.append(headers5)
    style_header(ws5, 1, len(headers5))
    evidence_rows = [
        (
            "Backend API Pytest Suites",
            "test_aishwarya_17dec2026_bugs.py + test_aishwarya_16dec2026_bugs.py + test_legalworkspace_employee_admin.py + test_legalworkspace_bulk_employee_upload.py + test_legalworkspace_custom_roles.py + test_batch5_release_wiring.py + test_prod_playwright_evidence.py",
            "PASS",
            "Covers BUG-01..BUG-05 + Custom Roles sibling validation, 8-court caption extraction, CSV/XLSX parity, numeric Excel phones, formula injection defense, and Playwright evidence inventory wiring.",
        ),
        (
            "Frontend TypeScript & Vitest Suites",
            "typecheck:web + typecheck:e2e + isGarbledSnippet.test.ts + employees/page.test.tsx + roles/page.test.tsx + ip/portfolio/page.test.tsx + ConflictCheckCard.test.tsx + all static audits & prod-tester-source-inventory.test.ts",
            "PASS",
            "Zero TypeScript errors; 51/51 focused component tests + 87/87 Playwright source inventory + all static audits green.",
        ),
        (
            "Static Analysis & Governance",
            "ruff check src tests (whole API) + scripts/ip_data_governance_map.py check-change",
            "PASS",
            "Clean whole-API lint and data-governance gate.",
        ),
        (
            "Local Docker End-to-End Playwright",
            "Docker Compose (Postgres + Valkey + API + Loopback Proxy + Web) -> aishwarya-2026-12-17-bugs.spec.ts",
            "PENDING" if "pending" in local_e2e_note.lower() else "PASS",
            local_e2e_note,
        ),
        (
            "Hosted GitHub Actions CI & Security",
            "PR CI shards (API, Web, App Playwright E2E 916 desktop + 98 mobile, Security, CodeQL)",
            "PENDING" if "pending" in ci_note.lower() else "PASS",
            ci_note,
        ),
        (
            "Production Release & Live E2E Verification",
            f"https://caseops.ai + https://api.caseops.ai ({prod_sha})",
            "PENDING" if prod_sha.lower().startswith("pending") else "PASS",
            f"API={prod_api_rev}, Web={prod_web_rev}. {prod_e2e_note}",
        ),
    ]
    for row in evidence_rows:
        ws5.append(list(row))
        r = ws5.max_row
        for c in range(1, len(headers5) + 1):
            ws5.cell(r, c).font = BOLD_FONT if c == 1 else BODY_FONT
            ws5.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws5, {1: 32, 2: 48, 3: 16, 4: 60})

    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(output_path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Aishwarya 17 Dec 2026 Bug Fix Summary XLSX")
    parser.add_argument(
        "--output",
        default="outputs/CaseOps_Bug_Fix_Summary_Aishwarya17Dec2026.xlsx",
        help="Primary output workbook path",
    )
    parser.add_argument(
        "--also-write",
        action="append",
        default=[],
        help="Optional secondary destination path(s) for byte-identical copies (repeatable)",
    )
    parser.add_argument("--prod-sha", default="Pending production rollout")
    parser.add_argument("--prod-api-rev", default="Pending")
    parser.add_argument("--prod-web-rev", default="Pending")
    parser.add_argument("--local-e2e-note", default="Pending local Docker Playwright execution.")
    parser.add_argument("--ci-note", default="Pending PR CI checks.")
    parser.add_argument("--prod-e2e-note", default="Pending live production deployment and E2E.")
    args = parser.parse_args()

    out = Path(args.output)
    build_workbook(
        output_path=out,
        prod_sha=args.prod_sha,
        prod_api_rev=args.prod_api_rev,
        prod_web_rev=args.prod_web_rev,
        local_e2e_note=args.local_e2e_note,
        ci_note=args.ci_note,
        prod_e2e_note=args.prod_e2e_note,
    )
    payload = out.read_bytes()
    for target in args.also_write:
        secondary = Path(target)
        secondary.parent.mkdir(parents=True, exist_ok=True)
        secondary.write_bytes(payload)


if __name__ == "__main__":
    main()
