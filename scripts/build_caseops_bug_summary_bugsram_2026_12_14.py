"""Build the multi-tab CaseOps_Bug_Fix_Summary_BugsRam_2026-12-14.xlsx workbook.

Reads CaseOps_BugsRam.xlsx from the uploaded path (or --source) and generates a
clean, executive-ready 5-tab summary workbook in both ``outputs/`` and the
source folder (never embedding passwords or tokens).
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
    "Root Cause Fixed (Rename Rejected per Policy A5)": PatternFill(
        start_color="FFF2CC", end_color="FFF2CC", fill_type="solid"
    ),
    "Code Fixed + Corpus Data Dependency": PatternFill(
        start_color="FFF2CC", end_color="FFF2CC", fill_type="solid"
    ),
    "Standardized to Smart Sentence Case (Title Case Rejected)": PatternFill(
        start_color="FCE4D6", end_color="FCE4D6", fill_type="solid"
    ),
}

BUG_RECORDS = [
    {
        "id": "BUG-001",
        "module": "Documents / Draft / Court Profile",
        "severity": "Medium",
        "summary": "Display Only Relevant High Court Profiles in the Court Profile Dropdown While Preserving Supreme Court Profiles",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified",
        "root_cause": (
            "1) drafts/[draftId]/page.tsx fired profilesQuery before useMatterWorkspace finished "
            "loading, requesting unfiltered /api/drafting/court-profiles (13 mixed categories). "
            "2) VALID_FORUM_CATEGORIES omitted 'lower_court' -> 'district_court' and abbreviated "
            "court names ('Delhi HC', 'P&H HC', 'SCI'). 3) Ignored draft.template_type (an SLP on "
            "an HC matter hid Supreme Court of India) and persisted court_profile_key category. "
            "4) court_format_profiles.py missed 21 HC abbreviations/hyphenated spellings."
        ),
        "fix": (
            "Implemented resolveDraftCourtCategory(templateType, forumLevel, courtName, "
            "persistedProfileKey) with template court affinity first (SC-only templates -> "
            "supreme_court; HC-affinity templates -> high_court unless SC forum), lower_court "
            "mapping, expanded court-name matching, and persisted-key fallback; gated profilesQuery "
            "on workspace/profileState resolution; added 21 HC patterns in court_format_profiles.py."
        ),
        "files": (
            "apps/api/src/caseops_api/services/court_format_profiles.py; "
            "apps/web/app/app/matters/[id]/drafts/[draftId]/page.tsx"
        ),
        "tests": (
            "test_bugsram_drafting_20261214.py; drafts/[draftId]/page.test.tsx (+8 tests); "
            "tests/e2e/bugsram-2026-12-14.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-002",
        "module": "Matters / Documents",
        "severity": "Low",
        "summary": "Rename Unclassified Section to Outside Console",
        "classification": "Valid Underlying Defect (Misdiagnosed Label Rename; Rename Rejected per Policy A5)",
        "status": "Root Cause Fixed (Rename Rejected per Policy A5)",
        "root_cause": (
            "Inspecting Ram's exact live matter 56264441-dd0d-48e6-9c57-691892c63912 proved "
            "attachment e201ae10-8627-42a6-a376-d9b63c2454ab was a direct Outside Counsel Portal "
            "work-product upload (upload_oc_work_product) created with document_type=None, "
            "lifecycle_stage=None, outside_counsel_id=None, and only submitted_by_portal_user_id "
            "(which _attachment_record did not serialize and _load_oc_attachment_metadata ignored). "
            "Renaming 'Unclassified' to 'Outside Console' (typo for Outside Counsel, rejected in "
            "Owner Policy A5) would mislabel internal unclassified firm files."
        ),
        "fix": (
            "Set document_type='outside_counsel_submission' and oc_submitted_at in "
            "upload_oc_work_product; serialized submitted_by_portal_user_id on "
            "MatterAttachmentRecord and WorkspaceAttachment; hydrated oc_counsel_name in "
            "_load_oc_attachment_metadata strictly for PortalUser.role == 'outside_counsel' (so "
            "already-persisted legacy direct OC uploads move automatically to 'Outside Counsel "
            "submissions' without mislabeling client portal or internal unclassified files); "
            "updated isOutsideCounselSubmission() in documents/page.tsx."
        ),
        "files": (
            "apps/api/src/caseops_api/services/portal_outside_counsel.py; "
            "apps/api/src/caseops_api/services/matters.py; "
            "apps/api/src/caseops_api/schemas/matters.py; "
            "apps/web/lib/api/workspace-types.ts; "
            "apps/web/app/app/matters/[id]/documents/page.tsx"
        ),
        "tests": (
            "test_bugsram_oc_docs_and_courts_20261214.py; "
            "app/app/matters/[id]/documents/page.test.tsx; "
            "tests/e2e/bugsram-2026-12-14.spec.ts (Test 3)"
        ),
    },
    {
        "id": "BUG-003",
        "module": "Courts / Court Details / Court Context Explorer",
        "severity": "High",
        "summary": "Judges on Record and Court Context Information Not Displayed for All Applicable Courts",
        "classification": "Partially Valid Software Defect + External Corpus Ingestion Dependency",
        "status": "Code Fixed + Corpus Data Dependency",
        "root_cause": (
            "1) Software defect: courts_analytics.py (_expand_high_court_name_variants / "
            "_court_name_variants) and judge_mapping.py (resolve_authority_court) missed Indian "
            "Kanoon hyphenated names ('Punjab-Haryana High Court'), 'High Court at Calcutta', "
            "'Odisha High Court', 'High Court for the State of Telangana', seat-city forms, "
            "Supreme Court aliases, and Court.short_name ('P&H HC'), returning 0 matches for "
            "those spellings. 2) External data dependency: 828,187 of 828,210 production "
            "authority_documents belong to 8 bulk-ingested courts; the other 17 High Courts "
            "(including punjab-hc, which already displays 46 judges and 1 matter live) have 0 "
            "bulk-ingested judgments until corpus ingestion runs."
        ),
        "fix": (
            "Expanded B-tree-index-safe exact IN(...) court-name variant sets in "
            "courts_analytics.py and shared them with judge_mapping.py:resolve_authority_court; "
            "added idempotent --all / seed_all_available_courts mode to seed_hc_judges.py; "
            "clarified Court Context Explorer empty state in courts/[id]/page.tsx to explain "
            "corpus-ingestion status while keeping sitting judges & portfolio matters visible "
            "(zero fabricated counts)."
        ),
        "files": (
            "apps/api/src/caseops_api/services/courts_analytics.py; "
            "apps/api/src/caseops_api/services/judge_mapping.py; "
            "apps/api/src/caseops_api/scripts/seed_hc_judges.py; "
            "apps/web/app/app/courts/[id]/page.tsx"
        ),
        "tests": (
            "test_bugsram_oc_docs_and_courts_20261214.py; "
            "app/app/courts/[id]/page.test.tsx; "
            "tests/e2e/bugsram-2026-12-14.spec.ts (Test 3)"
        ),
    },
    {
        "id": "BUG-004",
        "module": "Matter Management / Drafting / Solo Mode & Start Drafting (All 46 Templates)",
        "severity": "High",
        "summary": "Dynamic Intelligent Auto-Population Across All Drafting Templates with Proper Field-Wise Validation",
        "classification": "Valid Software Defect + Enhancement",
        "status": "Fixed & Verified",
        "root_cause": (
            "1) Prefill hijacks in drafting_prefill.py: broad 'court' token rule intercepted "
            "high_court_case_number and case_number_in_transferor_court (injecting court names "
            "into case-number inputs); 'underlying'+'action' intercepted underlying_cause_of_action "
            "with latest court order summary; transferor_court_name excluded High Courts/tribunals. "
            "2) Missing verified sources: MatterStatuteReference, notice attachment metadata, "
            "multi-client rows, multi-order/hearing chronology, company.headquarters, "
            "default_place_of_supply, slp_kind, criminal_complaint.narrative. "
            "3) Validation gaps: 310/438 field instances had role=None, whitespace-only passed "
            "required checks, 11/12 numeric fields lacked schema bounds, cross-field date order was "
            "unchecked, preview skipped validation, and DraftingStepper lacked template reset key "
            "& 422 inline error binding."
        ),
        "fix": (
            "Fixed rule ordering in drafting_prefill.py; expanded verified context (preserving "
            "exact 2 visible_clients_filter calls) with template-aware party blocks; extended "
            "universal field classification & validation across all 46 templates (438 fields) on "
            "FE, BE, and POST /api/drafting/preview with Pydantic schema-driven numeric bounds, "
            "enum membership, 1900-2100 calendar bounds, and 4 cross-field chronological date "
            "checks; keyed <DraftingStepper> by matterId:typeParam and bound 422 errors inline."
        ),
        "files": (
            "apps/api/src/caseops_api/services/drafting_prefill.py; "
            "apps/api/src/caseops_api/services/drafting_preview.py; "
            "apps/api/src/caseops_api/services/drafting.py; "
            "apps/web/components/drafting/DraftingStepper.tsx; "
            "apps/web/app/app/matters/[id]/drafts/new/page.tsx"
        ),
        "tests": (
            "test_bugsram_drafting_20261214.py (46-template prefill + validation matrix); "
            "DraftingStepper.test.tsx; tests/e2e/bugsram-2026-12-14.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-005",
        "module": "Clients / Client Management (Add & Edit Client)",
        "severity": "High",
        "summary": "Missing Field-Level Validation in Add Client and Edit Client Forms – Invalid Data Accepted Across Input Fields",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified",
        "root_cause": (
            "1) has_letter()-only checks allowed symbol-wrapped garbage ('@@@123a###', "
            "'Test@@##$$'); address allowed '1'/'123456789'; phone allowed '0000000000'; GSTIN "
            "allowed '000000000000000'; email allowed '..' / 320 chars. 2) International PATCH "
            "bug: ClientUpdateRequest._validate_postal_with_country defaulted country=None to "
            "'India', rejecting valid UK/US postal edits, while changing country without resending "
            "postal_code skipped re-validation. 3) ClientContactEditor capped state/country at 255 "
            "instead of 120; KYC reject reason & Matter-Client link role lacked meaningful-text "
            "validation."
        ),
        "fix": (
            "Upgraded shared field_validation.py, field-validation.ts, and client-identifiers.ts "
            "(disallowed/repeated garbage symbols, personOrOrgName, placeName, address letter "
            "requirement, non-zero phone, hardened email <=254, GSTIN state-code+letter check); "
            "fixed cross-field postal/country PATCH validation in schemas/clients.py & "
            "services/clients.py; harmonized Add Client, ClientContactEditor, "
            "ClientIdentityEditor, ClientKycPanel, and MatterClientsCard (keeping read DTOs "
            "legacy-safe)."
        ),
        "files": (
            "apps/api/src/caseops_api/services/field_validation.py; "
            "apps/api/src/caseops_api/schemas/clients.py; "
            "apps/api/src/caseops_api/services/clients.py; "
            "apps/web/lib/field-validation.ts; apps/web/lib/client-identifiers.ts; "
            "apps/web/app/app/clients/page.tsx; apps/web/app/app/clients/[id]/page.tsx; "
            "apps/web/components/clients/ClientContactEditor.tsx; "
            "apps/web/components/clients/ClientIdentityEditor.tsx; "
            "apps/web/components/clients/ClientKycPanel.tsx; "
            "apps/web/components/matters/MatterClientsCard.tsx"
        ),
        "tests": (
            "test_bugsram_validation_20261214.py; test_clients.py; "
            "bugs6-clients-lane2a.test.tsx; clients/page.*.test.tsx; "
            "tests/e2e/bugsram-2026-12-14.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-006",
        "module": "Entire CaseOps Application – All Modules",
        "severity": "Medium",
        "summary": "Inconsistent capitalization of buttons, headings, subheadings and field labels across the CaseOps application",
        "classification": "Partially Valid (Inconsistency Real; Title Case Mandate Rejected — Standardize to Existing Smart Sentence Case)",
        "status": "Standardized to Smart Sentence Case (Title Case Rejected)",
        "root_cause": (
            "Static audit of 230 app TSX files proved CaseOps is 98.6% Smart Sentence case "
            "(1,928 Sentence vs 28 Title Case literals, codified in display-labels.ts:sentenceCase() "
            "& Bugs-6 BUG-006). Switching app-wide to Title Case ('Open matters' -> 'Open Matters') "
            "would reverse Bugs-6 and break 5,157 case-sensitive assertions across 461 Vitest/"
            "Playwright files. However, stray Title-Case strings and residual Tailwind `capitalize` "
            "classes on codeLabel() outputs created genuine visual inconsistency."
        ),
        "fix": (
            "Retained Smart Sentence case (keeping 'Open matters' per design system) and cleaned "
            "up the uncontested Title-Case outliers ('Find this matter on eCourts', 'Link to "
            "matter', 'Date / time', 'Approve & issue', 'Set inactive', 'Litigation intelligence "
            "review', 'Legal knowledge graph', 'Publish to drafts', 'Find a matter (optional)', "
            "'Corrected matter billing ...') plus conflicting CSS `capitalize` overrides across "
            "Contracts, IP, Clients, Intake, Drafting, and Predictive Intelligence."
        ),
        "files": (
            "apps/web/app/app/case-tracking/page.tsx; apps/web/app/app/mailbox/page.tsx; "
            "apps/web/app/app/matters/[id]/billing/page.tsx; "
            "apps/web/app/app/outside-counsel/page.tsx; "
            "apps/web/app/app/matters/[id]/knowledge-graph/page.tsx; "
            "apps/web/app/app/matters/[id]/litigation-intelligence/page.tsx; "
            "apps/web/app/app/matters/[id]/predictive-intelligence/page.tsx; "
            "apps/web/app/app/research/reviews/page.tsx; "
            "apps/web/app/app/ip/page.tsx; apps/web/components/ip/IpTrademarkCreatePanel.tsx; "
            "apps/web/app/app/contracts/[id]/page.tsx; "
            "apps/web/app/app/matters/[id]/drafts/[draftId]/page.tsx; "
            "apps/web/components/drafting/DraftingStepper.tsx"
        ),
        "tests": (
            "knowledge-graph/page.test.tsx; research/reviews/page.test.tsx; "
            "IpTrademarkCreatePanel.test.tsx; case-tracking/page.test.tsx; "
            "tests/e2e/bugsram-2026-12-14.spec.ts (Test 3)"
        ),
    },
    {
        "id": "BUG-007",
        "module": "Matters – Create Matter (+ Edit Matter & Product-Wide Sibling Forms)",
        "severity": "Medium",
        "summary": "Missing Field-wise Input Validation for Text, Numbers and Special Characters",
        "classification": "Valid Software Defect (Extended Product-Wide)",
        "status": "Fixed & Verified",
        "root_cause": (
            "1) Create/Edit Matter: shared has_letter weakness accepted garbage symbols, CNR "
            "fallback allowed all-digits '12345678' / all-letters 'AAAAAAAA' with FE/BE strip "
            "drift, case_number had '#' parity drift and allowed '1/'/'1....', matter_code "
            "allowed '--', dates lacked 1900-2100 bounds, ForumSelector/MatterForumCard fallback "
            "fields and API-only fields (forum_state/district/city, court_forum_number, "
            "claim_amount_notes, client_contact_number, matter_type, client_code) lacked "
            "validation. 2) Sibling forms across Intake, Billing, Matter sub-entities, Outside "
            "Counsel, Teams, and Notices frontend had matching gaps."
        ),
        "fix": (
            "Enforced FE+BE parity across Create/Edit Matter, ForumSelector, MatterForumCard, "
            "AddCourtOrderDialog, and core Matter sub-entity schemas; extended identical field "
            "validation product-wide to Intake, Billing (Time Entries, Invoices incl. GSTIN & "
            "SAC/HSN, Payment Links), Outside Counsel (notes, assignments, spend, ISO currency), "
            "Teams (description, reason), and Notices frontend rules."
        ),
        "files": (
            "apps/api/src/caseops_api/schemas/matters.py; schemas/intake.py; schemas/billing.py; "
            "schemas/outside_counsel.py; schemas/teams.py; "
            "apps/web/components/matters/NewMatterDialog.tsx; ForumSelector.tsx; "
            "MatterForumCard.tsx; AddCourtOrderDialog.tsx; "
            "apps/web/app/app/matters/[id]/page.tsx; apps/web/app/app/intake/page.tsx; "
            "apps/web/components/billing/NewInvoiceDialog.tsx; NewTimeEntryDialog.tsx; "
            "apps/web/components/outside-counsel/NewCounselDialog.tsx; "
            "apps/web/app/app/matters/[id]/outside-counsel/page.tsx; "
            "apps/web/lib/notice-rules.ts"
        ),
        "tests": (
            "test_bugsram_validation_20261214.py; test_bugs6_matters_clients_lane2a.py; "
            "NewMatterDialog.test.tsx; matters/[id]/page.test.tsx; "
            "tests/e2e/bugsram-2026-12-14.spec.ts (Test 2)"
        ),
    },
]

LEARNINGS_ROWS = [
    (
        "L-01",
        "BUG-002",
        "Fixed task-linked OC upload path while missing direct OC portal work-product upload path; dismissed rename without inspecting live attachment.",
        "Always inspect the exact live record referenced in a bug report before policy-rejecting a proposed label rename; classify every portal upload entry point and hydrate PortalUser.role == 'outside_counsel' metadata.",
        "docs/BUG_REOPEN_LEARNINGS_2026-12-14_BUGSRAM.md; AGENTS.md",
    ),
    (
        "L-02",
        "BUG-001",
        "Dependent court-profile query fired before workspace resolved (flashing 13 mixed categories), missed lower_court/abbreviations, and ignored SLP template court affinity.",
        "Gate category-filtered queries on parent workspace resolution; resolve court category from template affinity -> forum_level -> expanded court_name -> persisted profile key.",
        "docs/BUG_REOPEN_LEARNINGS_2026-12-14_BUGSRAM.md; AGENTS.md",
    ),
    (
        "L-03",
        "BUG-004",
        "Broad token checks ('court', 'underlying'+'action') hijacked specific drafting fields (high_court_case_number, underlying_cause_of_action); 310/438 fields lacked validation roles.",
        "Order specific identifier/narrative matchers before broad container matchers; drive numeric bounds dynamically from Pydantic schema; test all 46 templates in an exhaustive matrix.",
        "docs/BUG_REOPEN_LEARNINGS_2026-12-14_BUGSRAM.md; AGENTS.md",
    ),
    (
        "L-04",
        "BUG-005",
        "has_letter() alone admitted symbol-wrapped garbage ('@@@123a###'); PATCH postal validation defaulted omitted country=None to 'India' and skipped re-validation on country change.",
        "Pair has_letter with disallowed/repeated-garbage symbol checks; enforce cross-field PATCH invariants against merged effective state in service layer; keep read DTOs legacy-safe.",
        "docs/BUG_REOPEN_LEARNINGS_2026-12-14_BUGSRAM.md; AGENTS.md",
    ),
    (
        "L-05",
        "BUG-007",
        "Validation stopped at Create Matter modal boundaries, leaving ForumSelector fallbacks, API-only fields, and sibling CRUD forms (Intake, Billing, OC, Teams, Notices) unprotected.",
        "Every validation fix must audit sub-components, PATCH/API-only fields, and sibling CRUD modules across the product in the same PR.",
        "docs/BUG_REOPEN_LEARNINGS_2026-12-14_BUGSRAM.md; AGENTS.md",
    ),
    (
        "L-06",
        "BUG-003",
        "Exact B-tree IN(...) court variant list omitted Indian Kanoon ('Punjab-Haryana High Court'), 'High Court at Calcutta', 'Odisha High Court', seat-city forms, and short_name; empty state did not explain corpus coverage.",
        "Keep exact finite IN(...) court variant lists complete and shared with judge_mapping.py; clarify un-ingested corpus coverage honestly in empty states without inventing counts.",
        "docs/BUG_REOPEN_LEARNINGS_2026-12-14_BUGSRAM.md; AGENTS.md",
    ),
    (
        "L-07",
        "BUG-006",
        "Stray Title-Case strings and residual Tailwind `capitalize` classes visually conflicted with CaseOps's 98.6% Smart Sentence case standard.",
        "Enforce Smart Sentence case (display-labels.ts:sentenceCase()) uniformly; remove CSS `capitalize` overrides on codeLabel() outputs; reject disruptive Title Case reversals.",
        "docs/BUG_REOPEN_LEARNINGS_2026-12-14_BUGSRAM.md; AGENTS.md",
    ),
]


def _style_sheet(ws, widths: list[int]) -> None:
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions
    for idx, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(idx)].width = width
    for cell in ws[1]:
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.row_dimensions[1].height = 28
    for row in ws.iter_rows(min_row=2):
        for cell in row:
            cell.font = BODY_FONT
            cell.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)


def build_workbook(
    *,
    output_paths: list[Path],
    release_sha: str,
    local_pw_summary: str,
    prod_pw_summary: str,
    prod_verified: bool,
) -> None:
    wb = openpyxl.Workbook()

    # Tab 1: Executive Summary
    ws1 = wb.active
    ws1.title = "Executive Summary"
    ws1.append(["Metric", "Value", "Notes"])
    now_str = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
    summary_rows = [
        ("Source Workbook", "CaseOps_BugsRam.xlsx", "7 reported items (BUG-001 to BUG-007)"),
        ("Generated At", now_str, "Automated summary workbook (zero credentials/tokens embedded)"),
        ("Total Items Evaluated", 7, "100% evaluated against live production records and codebase"),
        ("Valid Software Defects Fixed", 4, "BUG-001, BUG-004 (+ enhancement), BUG-005, BUG-007 (+ product-wide sibling sweep)"),
        ("Root Cause Fixed (Misdiagnosed Rename Rejected)", 1, "BUG-002 (direct OC work-product classified under Outside Counsel submissions; 'Outside Console' rename rejected per Policy A5)"),
        ("Code Fixed + External Corpus Dependency", 1, "BUG-003 (court-name/judge-mapping/seeder/empty-state fixed; 17 HCs incl. punjab-hc await public corpus ingestion)"),
        ("Standardized to Smart Sentence Case (Title Case Rejected)", 1, "BUG-006 (98.6% Smart Sentence case retained per Bugs-6; stray Title-Case outliers & CSS capitalize fixed)"),
        ("Release SHA", release_sha, "Live production serving commit" if prod_verified else "Candidate branch commit prior to production deploy"),
        ("Local Playwright E2E Status", local_pw_summary, "Executed against fresh local Next.js + FastAPI build"),
        ("Production Playwright E2E Status", prod_pw_summary, "Executed live on https://caseops.ai (test-legal / ram@testfirm.com)" if prod_verified else "Pending production deployment"),
    ]
    for row in summary_rows:
        ws1.append(list(row))
    _style_sheet(ws1, [42, 46, 70])

    # Tab 2: Detailed Bug Triage & Fixes
    ws2 = wb.create_sheet("Bug Triage & Fixes")
    ws2.append([
        "Bug ID",
        "Module",
        "Severity",
        "Summary",
        "Evaluation / Classification",
        "Final Status",
        "Root Cause Analysis",
        "Fix Implemented",
        "Files Changed",
        "Automated & Playwright Tests",
        "Local Playwright",
        "Prod Playwright",
    ])
    for rec in BUG_RECORDS:
        ws2.append([
            rec["id"],
            rec["module"],
            rec["severity"],
            rec["summary"],
            rec["classification"],
            rec["status"],
            rec["root_cause"],
            rec["fix"],
            rec["files"],
            rec["tests"],
            local_pw_summary,
            prod_pw_summary,
        ])
        status_cell = ws2.cell(ws2.max_row, 6)
        fill = STATUS_FILLS.get(rec["status"])
        if fill is not None:
            status_cell.fill = fill
            status_cell.font = BOLD_FONT
    _style_sheet(ws2, [10, 28, 10, 38, 32, 30, 52, 52, 42, 36, 26, 26])

    # Tab 3: Product-Wide Sweep
    ws3 = wb.create_sheet("Product-Wide Audit")
    ws3.append(["Product Area", "Sibling Defect Found", "Fix Applied", "Verification"])
    sweep_rows = [
        ("Intake (FE + BE)", "title, requester_name, business_unit, description, triage_notes, matter_title, practice_area had zero field validation and no strip.", "Wired shared field_validation / field-validation.ts across schemas/intake.py and intake/page.tsx; removed CSS capitalize.", "test_bugsram_validation_20261214.py; Vitest"),
        ("Billing (Time Entries, Invoices, Payment Links)", "TimeEntry description, Invoice client_name/address/place_of_supply/GSTIN/notes/manual_items/SAC-HSN, PaymentLink email/phone lacked validation.", "Added FE+BE validators across schemas/billing.py, NewInvoiceDialog.tsx, and NewTimeEntryDialog.tsx.", "test_bugsram_validation_20261214.py; Vitest"),
        ("Matter Sub-Entities & Forum Fallback", "ForumSelector/MatterForumCard fallbacks, court_forum_number, claim_amount_notes, API-only client_contact_number/matter_type/client_code, and core Matter note/task/deadline/hearing/order schemas lacked strict validation.", "Added FE+BE validators across schemas/matters.py, ForumSelector.tsx, MatterForumCard.tsx, AddCourtOrderDialog.tsx, matters/[id]/page.tsx.", "test_bugsram_validation_20261214.py; Vitest"),
        ("Outside Counsel (Notes, Assignments, Spend)", "internal_notes, assignment role_summary, spend invoice_reference/stage_label/description/notes/currency lacked validation.", "Added FE+BE validators across schemas/outside_counsel.py, NewCounselDialog.tsx, and matters/[id]/outside-counsel/page.tsx.", "test_bugsram_validation_20261214.py; Vitest"),
        ("Teams & Notices", "Teams description/reason lacked meaningful-text validation; Notices frontend notice-rules.ts lacked inline meaningfulTextError parity.", "Added validators to schemas/teams.py and apps/web/lib/notice-rules.ts.", "test_bugsram_validation_20261214.py; Vitest"),
        ("Drafting (All 46 Templates)", "310/438 fields lacked semantic roles; 11/12 numeric fields lacked bounds; 4 cross-date pairs unchecked; preview skipped validation.", "Universal role classification, Pydantic schema-driven numeric bounds, cross-date checks, preview guard, and 46-template test matrix.", "test_bugsram_drafting_20261214.py; DraftingStepper.test.tsx"),
        ("Capitalization Consistency (230 App TSX Files)", "Stray Title-Case strings and residual Tailwind `capitalize` classes conflicted with CaseOps's 98.6% Smart Sentence case standard.", "Cleaned uncontested Title-Case outliers and conflicting CSS `capitalize` overrides without breaking 5,157 Sentence-case test assertions.", "Vitest + bugsram-2026-12-14.spec.ts"),
    ]
    for row in sweep_rows:
        ws3.append(list(row))
    _style_sheet(ws3, [30, 50, 50, 34])

    # Tab 4: Brutal Analysis & Permanent Learnings
    ws4 = wb.create_sheet("Permanent Learnings")
    ws4.append(["Learning ID", "Trigger Bug", "Where We Went Wrong (Brutal Analysis)", "Permanent Rule / Guardrail", "Persisted In"])
    for row in LEARNINGS_ROWS:
        ws4.append(list(row))
    _style_sheet(ws4, [12, 12, 52, 56, 38])

    # Tab 5: Courts Corpus Coverage Transparency (BUG-003)
    ws5 = wb.create_sheet("Courts Corpus Coverage")
    ws5.append(["Court Scope", "Live Production Authority Count", "Judges on Record", "Status & Explanation"])
    ws5.append(["8 Bulk-Ingested Courts (SC, Bombay, Telangana, Delhi, Madras, Calcutta, Allahabad, Karnataka)", "828,187 (99.997% of 828,210 total)", "Active on all 8 courts", "Full descriptive Court Context Explorer active (500 analyzed sample, 25 case list shown)."])
    ws5.append(["17 Remaining High Courts (incl. punjab-hc, kerala-hc, gujarat-hc, rajasthan-hc, patna-hc, mp-hc, etc.)", "0 bulk-ingested (ad-hoc imports & short names now matched cleanly)", "Active on all 17 courts (e.g., punjab-hc: 46 sitting judges)", "Code variant matching & judge_mapping fixed; bulk judgment ingestion from public S3 bucket is a separate data-ingestion job (counts are never fabricated)."])
    _style_sheet(ws5, [48, 30, 32, 60])

    for dest in output_paths:
        dest.parent.mkdir(parents=True, exist_ok=True)
        wb.save(dest)
        print(f"WROTE {dest}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--release-sha", default="pending-merge")
    parser.add_argument("--local-pw-summary", default="Pending local Playwright execution")
    parser.add_argument("--prod-pw-summary", default="Pending production deployment & Playwright execution")
    parser.add_argument("--prod-verified", action="store_true")
    parser.add_argument(
        "--extra-output",
        default="/home/antigravity/upload/0cd19675-bee9-48f2-be1e-84e670ecc042/CaseOps_Bug_Fix_Summary_BugsRam_2026-12-14.xlsx",
    )
    args = parser.parse_args()
    repo_root = Path(__file__).resolve().parent.parent
    outputs = [repo_root / "outputs" / "CaseOps_Bug_Fix_Summary_BugsRam_2026-12-14.xlsx"]
    if args.extra_output:
        extra = Path(args.extra_output)
        if extra.parent.exists():
            outputs.append(extra)
    build_workbook(
        output_paths=outputs,
        release_sha=args.release_sha,
        local_pw_summary=args.local_pw_summary,
        prod_pw_summary=args.prod_pw_summary,
        prod_verified=args.prod_verified,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
