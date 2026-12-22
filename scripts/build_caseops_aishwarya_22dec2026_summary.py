"""Build the multi-tab CaseOps_Bug_Fix_Summary_Aishwarya22Dec2026.xlsx workbook.

Generates an executive-ready 5-tab summary workbook in ``outputs/`` and optional
secondary destinations covering ALL 15 distinct items (plus explicit note that
BUG-05 was omitted in the source workbook) across:
  1. CaseOps_Bugs_Asihwarya22Dec2026.xlsx (BUG-01, BUG-02, BUG-03, BUG-04, BUG-06, BUG-07, BUG-08)
  2. CaseOps_Import_Order_Enhancement.docx (IMP-001)
  3. CaseOps_Enhancements.docx (ENH-001..ENH-004)
  4. Player2_MoM.docx (P2-001..P2-003)

Never embeds passwords, tokens, or secrets.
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
    "Implemented & Verified": PatternFill(
        start_color="E2EFDA", end_color="E2EFDA", fill_type="solid"
    ),
    "Implemented & Verified (External Portal Boundary Disclosed)": PatternFill(
        start_color="FFF2CC", end_color="FFF2CC", fill_type="solid"
    ),
    "Omitted in Source Sheet": PatternFill(
        start_color="E7E6E6", end_color="E7E6E6", fill_type="solid"
    ),
}

ITEM_RECORDS = [
    {
        "id": "BUG-01",
        "source": "CaseOps_Bugs_Asihwarya22Dec2026.xlsx",
        "severity": "Low",
        "module": "More -> Cause List -> Preview Table",
        "summary": 'Missing "Action" Column Header in the Cause List Preview Table',
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced on https://caseops.ai/app/cause-list: after selecting filters and clicking "
            "Preview, each row rendered an Edit button in the rightmost column while its <th> "
            "header cell was blank."
        ),
        "root_cause": (
            "Cause List preview table left the final action column header empty instead of "
            "rendering a visible 'Action' heading."
        ),
        "fix": (
            "Added explicit visible 'Action' <th> column header above the row Edit button in "
            "apps/web/app/app/cause-list/page.tsx without altering existing filter or edit behavior."
        ),
        "files": "apps/web/app/app/cause-list/page.tsx",
        "tests": (
            "apps/web/app/app/cause-list/page.test.tsx (8/8); "
            "tests/e2e/aishwarya-2026-12-22-bugs.spec.ts (Test 1 — local Docker + live prod)"
        ),
    },
    {
        "id": "BUG-02",
        "source": "CaseOps_Bugs_Asihwarya22Dec2026.xlsx",
        "severity": "Medium",
        "module": "Hearings -> Cause List -> Preview & Downloaded PDF",
        "summary": (
            "Hearing Notes displayed below Matter Title instead of in a separate Notes column in "
            "Cause List Preview and downloaded PDF"
        ),
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced in Cause List Preview and exported PDF: editing a row's 'Hearing notes / "
            "What needs to be done?' field and clicking 'Apply to this list' rendered notes inside "
            "the Matter Title cell rather than a dedicated Notes column."
        ),
        "root_cause": (
            "Both cause-list/page.tsx preview rows and services/cause_lists.py PDF layout appended "
            "notes beneath Matter Title instead of dedicating an 11th 'Notes' column."
        ),
        "fix": (
            "1) Added dedicated 'Notes' column in apps/web/app/app/cause-list/page.tsx preview "
            "table while preserving the 'Hearing notes / What needs to be done?' editor label and "
            "keeping blank Notes cells clean when empty. "
            "2) Updated services/cause_lists.py landscape A4 PDF export (write_wrapped_table) to "
            "render an explicit 11-column table with a dedicated 'Notes' column aligned per matter."
        ),
        "files": (
            "apps/web/app/app/cause-list/page.tsx; "
            "apps/api/src/caseops_api/services/cause_lists.py"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (BUG-02 11-col PDF text check); "
            "apps/web/app/app/cause-list/page.test.tsx (8/8); "
            "tests/e2e/ram-2026-09-26-bugs.spec.ts (BUG-033); "
            "tests/e2e/aishwarya-2026-12-22-bugs.spec.ts (Test 1 — local Docker + live prod)"
        ),
    },
    {
        "id": "BUG-03",
        "source": "CaseOps_Bugs_Asihwarya22Dec2026.xlsx",
        "severity": "Medium",
        "module": "Global Sidebar Navigation -> More",
        "summary": (
            "Sidebar displays all More submodules at once instead of nested collapsible accordions "
            "with auto-collapse, and displays a visible scrollbar"
        ),
        "classification": "Confirmed UX/UI Enhancement & Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced on https://caseops.ai/app: expanding 'More' dumped all 5 category groups "
            "and their submodules simultaneously into a tall rail with a visible vertical scrollbar."
        ),
        "root_cause": (
            "Sidebar.tsx rendered all More category groups expanded flat under one toggle and "
            "lacked cross-browser hidden-scrollbar styling (scrollbar-none / ::-webkit-scrollbar)."
        ),
        "fix": (
            "1) Converted each More category heading (Court & Reference, AI & Workflows, "
            "Contracts & Diligence, Workspace & Files, Admin) into an independent collapsible "
            "accordion with aria-expanded that auto-collapses sibling categories when another opens. "
            "2) Preserved active-route visual highlighting even when collapsed/expanded. "
            "3) Visually hid the vertical scrollbar while retaining wheel/touch scrolling across "
            "desktop and mobile viewports. "
            "4) Updated sibling E2E helpers and specs to expand nested More clusters cleanly."
        ),
        "files": (
            "apps/web/components/app/Sidebar.tsx; apps/web/components/app/Sidebar.test.tsx; "
            "tests/e2e/support/sidebar.ts; tests/e2e/app-spine.spec.ts; "
            "tests/e2e/uday-2026-11-29-guide.spec.ts; "
            "tests/e2e/ux-rework-2026-12-05-navigation.spec.ts"
        ),
        "tests": (
            "Sidebar.test.tsx; ux-rework-2026-12-05-navigation.spec.ts (5 desktop + 1 mobile); "
            "app-spine.spec.ts; aishwarya-2026-12-22-bugs.spec.ts (Test 1 — local Docker + live prod)"
        ),
    },
    {
        "id": "BUG-04",
        "source": "CaseOps_Bugs_Asihwarya22Dec2026.xlsx",
        "severity": "Low",
        "module": "Matters -> Bulk Upload Matters -> Import History",
        "summary": "Status label is displayed beside the dropdown instead of above it in Import History",
        "classification": "Confirmed UI Layout Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced on https://caseops.ai/app/matters/imports: in the Import History filter "
            "bar, the 'Search' label stacked vertically above its input while the 'Status' label "
            "sat horizontally to the left of its dropdown."
        ),
        "root_cause": (
            "The Status filter wrapper used inline horizontal flex layout instead of vertical "
            "flex-col label stacking matching the adjacent Search field."
        ),
        "fix": (
            "Aligned the Status filter label vertically above its <select> control in "
            "apps/web/app/app/matters/imports/page.tsx with matching spacing and baseline alignment "
            "beside Search and the Search button, verified by bounding-box Y-coordinate assertions."
        ),
        "files": "apps/web/app/app/matters/imports/page.tsx",
        "tests": (
            "aishwarya-2026-12-22-bugs.spec.ts (Test 1 bounding-box assertion: label.bottom <= "
            "select.top on local Docker + live prod)"
        ),
    },
    {
        "id": "BUG-05",
        "source": "CaseOps_Bugs_Asihwarya22Dec2026.xlsx",
        "severity": "N/A",
        "module": "N/A (ID Skipped in Source Sheet)",
        "summary": "No BUG-05 row exists in CaseOps_Bugs_Asihwarya22Dec2026.xlsx (IDs jump BUG-04 -> BUG-06)",
        "classification": "Omitted in Source Sheet",
        "status": "Omitted in Source Sheet",
        "reproduction": "Verified row-by-row dump of Sheet1 (Rows 2-8): IDs are BUG-01..BUG-04, BUG-06..BUG-08.",
        "root_cause": "Numbering gap in tester spreadsheet; no defect or requirement present.",
        "fix": "Documented transparently for traceability; zero code changes required.",
        "files": "N/A",
        "tests": "N/A",
    },
    {
        "id": "BUG-06",
        "source": "CaseOps_Bugs_Asihwarya22Dec2026.xlsx",
        "severity": "High",
        "module": "AI & Workflows -> Launch Run -> Open in Drafting -> Create Matter Draft",
        "summary": (
            "Unable to create a Matter Draft from workflow-generated output due to false "
            "'unsupported repeated special characters' error in Facts -> Research notes"
        ),
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced in field_validation.py and drafting_prefill.py: Writ Petition Admission "
            "Responder output containing Markdown headings ('###'), bold ('**'), bullets, horizontal "
            "rules ('---'), and backticks ('```') triggered HTTP 422 'Research notes contains "
            "unsupported repeated special characters'."
        ),
        "root_cause": (
            "Over-broad repeated-punctuation regex rejected legitimate Markdown formatting tokens "
            "inside structured legal research notes while drafting_prefill.py passed raw Markdown "
            "unnormalized into Facts -> Research notes."
        ),
        "fix": (
            "1) Refined field_validation.py (and web lib/field-validation.ts) to allow legitimate "
            "Markdown syntax (headings, bold/italics, horizontal rules, bullet lists, fenced code "
            "and legal citations) inside Research notes while continuing to reject genuine garbage "
            "punctuation floods (e.g. '@@@@@', '!!!!!'). "
            "2) Added lossless Markdown-aware normalization in drafting_prefill.py and "
            "LegalHandoffBar.tsx so workflow outputs map cleanly into Drafting without data loss."
        ),
        "files": (
            "apps/api/src/caseops_api/services/field_validation.py; "
            "apps/api/src/caseops_api/services/drafting_prefill.py; "
            "apps/web/lib/field-validation.ts; "
            "apps/web/components/research/LegalHandoffBar.tsx"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (BUG-06); "
            "aishwarya-2026-12-22-bugs.spec.ts (Test 1 — local Docker + live prod)"
        ),
    },
    {
        "id": "BUG-07",
        "source": "CaseOps_Bugs_Asihwarya22Dec2026.xlsx",
        "severity": "Medium",
        "module": "Matters -> Tasks & Deadlines -> Task Assignment Email Notifications",
        "summary": (
            "Automatic email notification required when a Matter Task is created and assigned "
            "(or reassigned) to an employee, using the employee's registered email record"
        ),
        "classification": "Valid Functional Enhancement",
        "status": "Implemented & Verified",
        "reproduction": (
            "Verified in services/matters.py: create_matter_task and update_matter_task saved "
            "assignee_membership_id without dispatching an email notification to the employee's "
            "profile email."
        ),
        "root_cause": (
            "No post-commit task assignment email notification service existed for Matter Tasks."
        ),
        "fix": (
            "1) Created services/task_notifications.py resolving the assigned employee's registered "
            "email directly from User/CompanyMembership, building a formatted 'New Task Assigned' "
            "email containing Task Name, Case/Matter Name, Due Date, Priority, Assignee Name, "
            "'View Task' link, 'View Case' link, and organisation signature. "
            "2) Checked tenant EmailSuppression (recipient_email=), recorded Communication + "
            "AuditEvent, and dispatched via SendGrid strictly in an after_commit hook honoring "
            "paid_providers_blocked_for_request(). "
            "3) Wired both create_matter_task and assignee-reassignment paths in update_matter_task."
        ),
        "files": (
            "apps/api/src/caseops_api/services/task_notifications.py; "
            "apps/api/src/caseops_api/services/matters.py; "
            "apps/api/src/caseops_api/services/employees.py"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (BUG-07 creation + reassignment + "
            "suppression + audit); aishwarya-2026-12-22-bugs.spec.ts (Test 1 — local Docker + live prod)"
        ),
    },
    {
        "id": "BUG-08",
        "source": "CaseOps_Bugs_Asihwarya22Dec2026.xlsx",
        "severity": "High",
        "module": "Firm Workflows -> Compose Custom Firm Workflow",
        "summary": (
            "Workflow Template accepts special-character-only ('@@@@@') and numeric-only "
            "('123456789') values in Template Name, Workflow Description, and Step Title"
        ),
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced on https://caseops.ai/app/workflows?tab=builder and POST /api/workflows/templates: "
            "entering '@@@@@' or '123456789' in Template Name, Description, and Step Title saved "
            "without validation and later failed downstream during Matter Draft creation."
        ),
        "root_cause": (
            "Neither schemas/workflows_addin_connectors.py nor apps/web/app/app/workflows/page.tsx "
            "enforced meaningful-text validation on workflow template names, descriptions, or step titles."
        ),
        "fix": (
            "1) Added server-side meaningful-text validation in schemas/workflows_addin_connectors.py "
            "and services/matter_workflows.py rejecting empty, whitespace-only, special-char-only, "
            "and numeric-only values on Template Name, Workflow Description, and Step Title while "
            "accepting legitimate alphanumeric legal names and normal punctuation. "
            "2) Added matching inline field-level validation messages in apps/web/app/app/workflows/page.tsx."
        ),
        "files": (
            "apps/api/src/caseops_api/schemas/workflows_addin_connectors.py; "
            "apps/api/src/caseops_api/services/matter_workflows.py; "
            "apps/api/src/caseops_api/services/field_validation.py; "
            "apps/web/app/app/workflows/page.tsx"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (BUG-08 special-char/numeric rejection "
            "+ valid legal name acceptance); aishwarya-2026-12-22-bugs.spec.ts (Test 1 — local Docker + live prod)"
        ),
    },
    {
        "id": "IMP-001",
        "source": "CaseOps_Import_Order_Enhancement.docx",
        "severity": "High",
        "module": "Case Tracking -> Bulk Order & Judgment Import ('Download All Files')",
        "summary": (
            "Server-side bulk import of tracked eCourts orders/judgments directly into the linked "
            "Matter's Documents tab with actual order dates, order/hearing linking, deduplication, "
            "partial-failure retry, RBAC, and audit trail"
        ),
        "classification": "Valid Major Product Enhancement",
        "status": "Implemented & Verified",
        "reproduction": (
            "Prior to Dec 22, Case Tracking exposed only per-order source links; lawyers had to "
            "download PDFs manually to desktop and re-upload/classify each order in Matter Documents."
        ),
        "root_cause": (
            "No durable server-side bulk order import job/item schema, provider download pipeline, "
            "SHA-256 + source-key deduplication, or Matter Documents auto-filing flow existed."
        ),
        "fix": (
            "1) Added TrackedCaseBulkImportJob & TrackedCaseBulkImportItem tables (migration "
            "20261222_0001) with composite tenant FKs, full FK covering indexes, and "
            "matter_document_removal.CITING_FOREIGN_KEYS registration. "
            "2) Built services/bulk_order_imports.py: preview, server-side provider download into "
            "canonical Matter Documents (document_type='order_judgment', lifecycle_stage='orders', "
            "actual source order date with date_review_required flag when invalid/absent, automatic "
            "Court Order & Hearing linkage, SHA-256 + dedup_key idempotency, per-item failure "
            "isolation & retry-failed-only, visible_matters_filter RBAC, and AuditEvent logging). "
            "3) Added BulkOrderImportBar.tsx ('Download All Files' preview, progress, retry) to "
            "apps/web/app/app/case-tracking/page.tsx."
        ),
        "files": (
            "apps/api/alembic/versions/20261222_0001_dec22_enhancements_and_mom.py; "
            "apps/api/src/caseops_api/db/models/matters_litigation.py; "
            "apps/api/src/caseops_api/services/bulk_order_imports.py; "
            "apps/api/src/caseops_api/services/matter_document_removal.py; "
            "apps/api/src/caseops_api/api/routes/case_tracking.py; "
            "apps/api/src/caseops_api/schemas/case_tracking.py; "
            "apps/web/components/case-tracking/BulkOrderImportBar.tsx; "
            "apps/web/app/app/case-tracking/page.tsx; apps/web/lib/api/dec22-enhancements.ts"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (IMP-001 preview/import/dedup/retry/"
            "ethical-wall); test_matter_document_removal_inventory_20261203.py; "
            "aishwarya-2026-12-22-bugs.spec.ts (Test 2 — local Docker + live prod)"
        ),
    },
    {
        "id": "ENH-001",
        "source": "CaseOps_Enhancements.docx",
        "severity": "High",
        "module": "Shared Court Registry & Matter Portfolio -> Related Matters Across India",
        "summary": (
            "Unified Indian Court Registry + cascading court search fields (Hierarchy, State/UT, "
            "Court/Bench, Case Type, Number, Year, CNR, Party, Advocate, Status) with reviewable "
            "source provenance and explicit deduplicated 'Add to Workspace'"
        ),
        "classification": "Valid Major Product Enhancement",
        "status": "Implemented & Verified (External Portal Boundary Disclosed)",
        "reproduction": (
            "Related Matters previously offered only a single keyword box over workspace records "
            "without cascading Indian court hierarchy filters, connector capability disclosure, or "
            "explicit deduplicated 'Add to Workspace' import."
        ),
        "root_cause": (
            "No unified Court Registry endpoint or cascading external-record search/import workflow "
            "shared across Related Matters, Alerts, VC Links, and Official Cause Lists existed."
        ),
        "fix": (
            "1) Built services/court_registry.py serving the unified Indian Court Registry "
            "(Supreme Court, High Courts & Benches, District Courts, Tribunals/Commissions) with "
            "per-court source IDs, official portal URLs, and honest connector capabilities. "
            "2) Extended services/court_cards.py & GET /api/matters/related-search + "
            "POST /api/matters/related-search/import: cascading court filters, workspace + tracked "
            "eCourts + authority-corpus search, duplicate check (CNR / court+case_number), explicit "
            "user-confirmed 'Add to Workspace' (never auto-creates on search), and source provenance. "
            "3) Upgraded RelatedMattersSearchPanel.tsx with cascading dropdowns, connector status "
            "badges, official portal links (no CAPTCHA bypass), and 'Add to Workspace' / 'Open existing'."
        ),
        "files": (
            "apps/api/src/caseops_api/services/court_registry.py; "
            "apps/api/src/caseops_api/services/court_cards.py; "
            "apps/api/src/caseops_api/api/routes/matters.py; "
            "apps/api/src/caseops_api/schemas/matters.py; "
            "apps/web/components/matters/RelatedMattersSearchPanel.tsx; "
            "apps/web/lib/api/dec22-enhancements.ts"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (ENH-001 registry + cascading search + "
            "dedup import); aishwarya-2026-12-22-bugs.spec.ts (Test 2 — local Docker + live prod)"
        ),
    },
    {
        "id": "ENH-002",
        "source": "CaseOps_Enhancements.docx",
        "severity": "High",
        "module": "Home Dashboard -> Active Alerts Centre",
        "summary": (
            "Full in-dashboard Active Alerts Centre with persisted read/acknowledge/dismiss/mute "
            "state, verified party aliases, match confidence ('Confirmed' vs 'Possible match'), "
            "search/filters, source provenance, and audit trail"
        ),
        "classification": "Valid Major Product Enhancement",
        "status": "Implemented & Verified",
        "reproduction": (
            "Home dashboard previously displayed a minimal static list without search/filters, "
            "persisted read/acknowledge/dismiss actions, party-alias rules, or direct source links."
        ),
        "root_cause": (
            "No persisted alert-state or party-alias/mute tables or interactive alert-centre UI "
            "existed on the Home dashboard."
        ),
        "fix": (
            "1) Added WorkspaceAlertState & WorkspaceAlertPartyAlias tables (migration 20261222_0001) "
            "with composite tenant FKs and covering indexes. "
            "2) Extended services/court_cards.py & routes/matters.py with filtered Active Alerts "
            "feed (party/CNR search, court, event_type, read/unread, include_dismissed), "
            "POST /api/matters/active-alerts/{alert_key}/action (AnyRoleContext guarded), and "
            "party alias / mute rule CRUD with AuditEvent logging. "
            "3) Upgraded WorkspaceActiveAlertsCard.tsx with search, filters, visible action controls "
            "(Open, Mark read, Acknowledge, Dismiss, Mute, Party alias manager), match confidence "
            "badges, and last-checked timestamp without redirecting to Case Tracking."
        ),
        "files": (
            "apps/api/alembic/versions/20261222_0001_dec22_enhancements_and_mom.py; "
            "apps/api/src/caseops_api/db/models/matters_litigation.py; "
            "apps/api/src/caseops_api/services/court_cards.py; "
            "apps/api/src/caseops_api/api/routes/matters.py; "
            "apps/web/components/matters/WorkspaceActiveAlertsCard.tsx; "
            "apps/web/lib/api/dec22-enhancements.ts"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (ENH-002); "
            "apps/web/lib/icon-only-controls.test.ts (7/7); "
            "aishwarya-2026-12-22-bugs.spec.ts (Test 2 — local Docker + live prod)"
        ),
    },
    {
        "id": "ENH-003",
        "source": "CaseOps_Enhancements.docx",
        "severity": "High",
        "module": "Matter -> Hearings Tab & Courtroom VC Link Registry",
        "summary": (
            "Versioned courtroom/bench/date Virtual Hearing (VC) link registry with deterministic "
            "link resolution, exact-or-subdomain HTTPS platform validation, history retention, and "
            "honest portal-only / 'Not available from source' handling"
        ),
        "classification": "Valid Major Product Enhancement",
        "status": "Implemented & Verified (External Portal Boundary Disclosed)",
        "reproduction": (
            "Hearing cards previously resolved only static court-level defaults without courtroom/"
            "bench/effective-date specificity, supersession history, or verification provenance."
        ),
        "root_cause": (
            "No persisted versioned CourtVcEndpoint registry existed to map (court, bench, "
            "courtroom, effective dates) to verified VC links or portal-only notices."
        ),
        "fix": (
            "1) Added CourtVcEndpoint table (migration 20261222_0001, forum_catalog_entry_id "
            "String(120)) with superseded_by_id history chain and full FK indexes. "
            "2) Upgraded services/court_vc_links.py with exact-or-subdomain hostname matching "
            "(_host_matches passing CodeQL py/incomplete-url-substring-sanitization), priority "
            "resolution (hearing override -> tenant courtroom/date -> curated directory -> official "
            "portal-only fallback, never guessing), and POST/GET /api/matters/vc-links + /resolve. "
            "3) Created HearingVcLinkBadge.tsx and wired it into Matter Hearings and Cause List."
        ),
        "files": (
            "apps/api/alembic/versions/20261222_0001_dec22_enhancements_and_mom.py; "
            "apps/api/src/caseops_api/services/court_vc_links.py; "
            "apps/api/src/caseops_api/api/routes/matters.py; "
            "apps/web/components/matters/HearingVcLinkBadge.tsx; "
            "apps/web/app/app/matters/[id]/hearings/page.tsx"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (ENH-003 supersession + date "
            "resolution + CodeQL safe HTTPS validation); CodeQL Analyze (python) PASS; "
            "aishwarya-2026-12-22-bugs.spec.ts (Test 2 — local Docker + live prod)"
        ),
    },
    {
        "id": "ENH-004",
        "source": "CaseOps_Enhancements.docx",
        "severity": "High",
        "module": "Cause List -> Official Cause List Sync & Versioned Ingest",
        "summary": (
            "Versioned official cause-list connector/ingest matching workspace matters to populate "
            "item number, court number, and judge while preserving manual overrides and official "
            "CAPTCHA-gated portal links"
        ),
        "classification": "Valid Major Product Enhancement",
        "status": "Implemented & Verified (External Portal Boundary Disclosed)",
        "reproduction": (
            "Cause List previously relied solely on manually entered hearing rows without versioned "
            "official cause-list snapshots, reliable CNR/case-number matching, or manual override tracking."
        ),
        "root_cause": (
            "No OfficialCauseListSnapshot / OfficialCauseListEntry persistence, matching engine, "
            "or official cause-list sync/ingest UI existed."
        ),
        "fix": (
            "1) Added OfficialCauseListSnapshot & OfficialCauseListEntry tables (migration "
            "20261222_0001) with composite tenant FKs and zero redundant prefix indexes. "
            "2) Built services/official_cause_lists.py: court capability check (honest official "
            "portal link for CAPTCHA-gated portals — never bypasses CAPTCHA), versioned snapshot "
            "ingest (v1 -> v2 preserving history), exact CNR / normalized case-number matching to "
            "update item_number / court_number / judge_name without overwriting lawyer notes, and "
            "per-entry manual override (PATCH /api/cause-lists/official/entries/{entry_id}) retaining "
            "original court values. "
            "3) Created OfficialCauseListDialog.tsx and wired it into apps/web/app/app/cause-list/page.tsx."
        ),
        "files": (
            "apps/api/alembic/versions/20261222_0001_dec22_enhancements_and_mom.py; "
            "apps/api/src/caseops_api/services/official_cause_lists.py; "
            "apps/api/src/caseops_api/api/routes/cause_lists.py; "
            "apps/api/src/caseops_api/schemas/cause_lists.py; "
            "apps/web/components/cause-list/OfficialCauseListDialog.tsx; "
            "apps/web/app/app/cause-list/page.tsx; apps/web/lib/api/dec22-enhancements.ts"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (ENH-004 versioned ingest + match + "
            "manual override); test_api_ui_caller_inventory.py (6/6); "
            "aishwarya-2026-12-22-bugs.spec.ts (Test 1 — local Docker + live prod)"
        ),
    },
    {
        "id": "P2-001",
        "source": "Player2_MoM.docx",
        "severity": "High",
        "module": "Case Tracking & Matters -> Automatic Status Sync with eCourts India",
        "summary": (
            "Automatically update CaseOps Matter status from eCourts India snapshots: Pending -> "
            "Active, Disposed -> Disposed (matching via bookmark or normalized CNR, with disposal "
            "neutralization, audit trail, and Active Alert)"
        ),
        "classification": "Valid Major Product Enhancement",
        "status": "Implemented & Verified",
        "reproduction": (
            "Previously, eCourts refreshes updated next_hearing_on and tracked_case.current_status "
            "but left linked CaseOps Matter status unchanged even when eCourts reported Pending or Disposed."
        ),
        "root_cause": (
            "apply_snapshot in services/case_tracking.py had no deterministic eCourts-to-Matter "
            "status synchronization or disposal cleanup hook."
        ),
        "fix": (
            "1) Added map_ecourts_status_to_matter_status & sync_matter_status_from_ecourts_snapshot "
            "in services/case_tracking.py: Pending -> Active (for intake matters, idempotent on "
            "replay, preserving manual on_hold and never silently reopening disposed matters) and "
            "Disposed/Dismissed/Withdrawn/Settled -> Disposed (is_active=False + canonical "
            "disposal neutralization via leaf module services/matter_disposal_cleanup.py cancelling "
            "open hearings/deadlines/tasks/reminders, emitting AuditEvent + WorkspaceAlertState). "
            "2) Reconciled Sept 2026 auto-next-hearing sync and backfill tests for the new Pending->Active contract."
        ),
        "files": (
            "apps/api/src/caseops_api/services/case_tracking.py; "
            "apps/api/src/caseops_api/services/matter_disposal_cleanup.py; "
            "apps/api/src/caseops_api/services/matters.py; "
            "apps/api/tests/test_20260904_auto_next_hearing_sync.py; "
            "apps/api/tests/test_20260908_hearing_backfill_starvation.py"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (P2-001); "
            "test_20260904_auto_next_hearing_sync.py; test_20260908_hearing_backfill_starvation.py; "
            "test_hearing_backfill_postgres.py; test_code_scanning_regressions_20261205.py; "
            "aishwarya-2026-12-22-bugs.spec.ts (Test 2 — local Docker + live prod)"
        ),
    },
    {
        "id": "P2-002",
        "source": "Player2_MoM.docx",
        "severity": "Medium",
        "module": "Outside Counsel -> External Indian Lawyers & Law Firms Search",
        "summary": (
            "Search outside counsel across both workspace contacts and curated Indian external "
            "advocates/law firms (name, location, practice area, contact details) with one-click "
            "selection/import and official LawRato directory browse link (no Cloudflare bypass)"
        ),
        "classification": "Valid Functional Enhancement",
        "status": "Implemented & Verified (External Portal Boundary Disclosed)",
        "reproduction": (
            "Outside Counsel search previously queried only already-saved workspace contacts, "
            "offering no discovery of Indian external advocates/law firms or LawRato reference."
        ),
        "root_cause": (
            "No external Indian advocate/law-firm directory search or one-click workspace import "
            "existed; LawRato (https://lawrato.com/lawyers) is Cloudflare-protected so server-side "
            "scraping is prohibited."
        ),
        "fix": (
            "1) Built services/outside_counsel_directory.py & routes/outside_counsel.py "
            "(GET /api/outside-counsel/directory/search + POST /import): combines workspace "
            "contacts with a structured curated Indian advocates & law firms directory across major "
            "cities/courts/practice areas, exposes transparent source attribution and a direct "
            "filtered https://lawrato.com/lawyers browse link (zero scraping / zero Cloudflare bypass), "
            "and allows one-click import & assignment to a Matter. "
            "2) Built OutsideCounselDirectorySearch.tsx and wired it into both "
            "apps/web/app/app/outside-counsel/page.tsx and matters/[id]/outside-counsel/page.tsx."
        ),
        "files": (
            "apps/api/src/caseops_api/services/outside_counsel_directory.py; "
            "apps/api/src/caseops_api/api/routes/outside_counsel.py; "
            "apps/api/src/caseops_api/schemas/outside_counsel.py; "
            "apps/web/components/app/OutsideCounselDirectorySearch.tsx; "
            "apps/web/app/app/outside-counsel/page.tsx; "
            "apps/web/app/app/matters/[id]/outside-counsel/page.tsx"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (P2-002 search + import + dedup); "
            "aishwarya-2026-12-22-bugs.spec.ts (Test 3 — local Docker + live prod)"
        ),
    },
    {
        "id": "P2-003",
        "source": "Player2_MoM.docx",
        "severity": "Medium",
        "module": "Matter Portfolio -> Customisable Portfolio Report (ON/OFF Columns)",
        "summary": (
            "Per-user persisted ON/OFF toggles for 16 Matter Portfolio report columns; preview and "
            "PDF/XLSX/CSV exports include ONLY the selected columns"
        ),
        "classification": "Valid Functional Enhancement",
        "status": "Implemented & Verified",
        "reproduction": (
            "Matter Portfolio had no customisable column-selection report builder allowing users "
            "to toggle columns ON/OFF and export strictly those columns in PDF, Excel, or CSV."
        ),
        "root_cause": (
            "No per-user report-column preference persistence or column-filtered multi-format "
            "portfolio exporter existed."
        ),
        "fix": (
            "1) Added MatterPortfolioReportPreference table (migration 20261222_0001). "
            "2) Built services/matter_portfolio_report.py: 16 toggleable columns, persisted "
            "per-user preferences, actor-visible filtering (visible_matters_filter), tenant "
            "calendar date (company_today), lazy openpyxl import for cold-start hygiene, "
            "formula-safe CSV, wrapped landscape A4 PDF, XLSX, and AuditEvent logging. "
            "3) Guarded PUT/POST routes with AnyRoleContext. "
            "4) Built MatterPortfolioReportDialog.tsx (ON/OFF toggles, live preview, PDF/XLSX/CSV "
            "downloads) and wired it into both apps/web/app/app/matters/page.tsx and portfolio/page.tsx."
        ),
        "files": (
            "apps/api/alembic/versions/20261222_0001_dec22_enhancements_and_mom.py; "
            "apps/api/src/caseops_api/services/matter_portfolio_report.py; "
            "apps/api/src/caseops_api/api/routes/matters.py; "
            "apps/web/components/matters/MatterPortfolioReportDialog.tsx; "
            "apps/web/app/app/matters/page.tsx; apps/web/app/app/portfolio/page.tsx; "
            "apps/web/lib/table-row-reach.test.ts"
        ),
        "tests": (
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (P2-003 prefs + preview + PDF/XLSX/CSV); "
            "test_wave2_cold_start_20261211.py; test_role_guards.py; test_table_row_reach.test.ts; "
            "aishwarya-2026-12-22-bugs.spec.ts (Test 3 — local Docker + live prod)"
        ),
    },
]

SIBLING_AUDIT_ROWS = [
    (
        "Table Headers & Dedicated Columns (BUG-01, BUG-02, P2-003)",
        "Cause List preview table; Cause List 11-column landscape PDF; Matter Portfolio Report preview/PDF/XLSX/CSV; Official Cause List dialog table",
        "Verified every action column carries a visible 'Action' header; isolated Hearing Notes into its own dedicated column in both UI and PDF; registered MatterPortfolioReportDialog read-only preview table in table-row-reach.test.ts.",
        "cause-list/page.test.tsx (8/8); table-row-reach.test.ts (5/5); ram-2026-09-26-bugs.spec.ts; aishwarya-2026-12-22-bugs.spec.ts (local + prod)",
    ),
    (
        "Global Sidebar Nested Accordions & E2E Navigation (BUG-03)",
        "Sidebar.tsx desktop & mobile drawers; Sidebar.test.tsx; all App CI and prod-only E2E specs clicking More links (app-spine, uday-2026-11-29-guide, ux-rework-2026-12-05-navigation, ram-2026-08-16-prod, sidebar.ts)",
        "Converted all 5 More category groups to single-open nested accordions with hidden scrollbars and preserved scrolling; audited and updated both App CI and prod-only E2E specs (verified 360px drawer walk 1/1 PASS on live caseops.ai).",
        "Sidebar.test.tsx; full Playwright App CI (922 desktop + 98 mobile = 1,020 PASS); aishwarya-2026-12-22-bugs.spec.ts",
    ),
    (
        "Filter Bar Label Stacking (BUG-04)",
        "Matters Bulk Upload Import History (Search + Status); Cause List filters; Active Alerts filters; Outside Counsel directory filters",
        "Aligned Status label vertically above its <select> matching Search; verified bounding-box geometry (label.bottom <= select.top) and desktop/mobile layout integrity.",
        "aishwarya-2026-12-22-bugs.spec.ts (Test 1 & Test 3 — local Docker + live prod)",
    ),
    (
        "Markdown vs Garbage Validation (BUG-06, BUG-08)",
        "field_validation.py; lib/field-validation.ts; drafting_prefill.py; LegalHandoffBar.tsx; schemas/workflows_addin_connectors.py; workflows/page.tsx",
        "Preserved structured legal Markdown across Workflow -> HITL -> Open in Drafting -> Create Matter Draft while blocking special-char-only and numeric-only Workflow template names, descriptions, and step titles at both UI and API layers.",
        "test_aishwarya_22dec2026_bugs_and_enhancements.py (BUG-06 & BUG-08); aishwarya-2026-12-22-bugs.spec.ts (Test 1)",
    ),
    (
        "Post-Commit Notification Hygiene (BUG-07)",
        "services/task_notifications.py; services/invoice_notifications.py; services/matters.py (create_matter_task + update_matter_task)",
        "Applied identical after_commit SendGrid transport, paid_providers_blocked_for_request() guard, EmailSuppression check (recipient_email=), Communication + AuditEvent recording, and employee-profile email lookup across task creation and reassignment.",
        "test_aishwarya_22dec2026_bugs_and_enhancements.py (BUG-07); ruff + API 8/8 shards",
    ),
    (
        "Database Schema, FK Indexes, Governance & Cold-Start Hygiene (IMP-001, ENH-001..004, P2-001..003)",
        "All 8 new tables in migration 20261222_0001; matters_litigation.py; DATA_GOVERNANCE_MAP.yaml; generated_data_class_projection.py; matter_document_removal.py; matter_disposal_cleanup.py; api/routes/matters.py",
        "Added all 5 missing FK covering indexes, removed 1 redundant prefix index, aligned forum_catalog_entry_id String(120), regenerated governance map/projection, made openpyxl lazy, used company_today(), added AnyRoleContext to 4 mutating routes, registered CITING_FOREIGN_KEYS, extracted leaf disposal cleanup module.",
        "PG17 index health & drift (16/16 Postgres shards PASS); API 8/8 shards PASS; CodeQL 4/4 PASS; Security 8/8 PASS",
    ),
]

LEARNINGS_ROWS = [
    (
        "Missing FK Indexes, Redundant Prefix Index & Column Length Drift",
        "IMP-001, ENH-003, ENH-004",
        "Added 8 new tables without running local PG17 build_index_health_report + compare_metadata first: 5 child FKs lacked leading indexes ((company_id, matter_id) does NOT cover matter_id), ix_official_cl_entries_snapshot duplicated ix_fk_official_cl_entries_snapshot_company, and forum_catalog_entry_id used String(36) vs parent String(120). Then forgot to regenerate DATA_GOVERNANCE_MAP.yaml after fixing indexes.",
        "Always run local Docker PG17 compare_metadata + build_index_health_report + all 12 CI contract validators (including ip_data_governance_map.py generate/render/validate and ip_data_class_projection.py render/validate) before pushing any migration PR.",
    ),
    (
        "Unverified ORM Kwargs & Helper Signatures",
        "BUG-07, IMP-001, ENH-001, P2-001",
        "Wrote Matter(created_by_membership_id=...), MatterStatus.CLOSED, MatterAttachment.deleted_at, and is_suppressed(email=...) without running real SQLAlchemy execution immediately; static checks missed all four until real-DB tests caught them.",
        "Execute real SQLite/Postgres service tests touching every new ORM write/read path and every helper call immediately during development, never relying solely on static lint or mocks.",
    ),
    (
        "Cold-Start, Tenant Clock, Route Guards, Document Removal & Import Cycles",
        "IMP-001, ENH-002, P2-001, P2-003",
        "Imported openpyxl at top level (broke cold-start budget), called _now().date() instead of company_today(company), used bare CurrentContext on 4 mutating routes, omitted tracked_case_bulk_import_items.attachment_id from CITING_FOREIGN_KEYS, and created a services.case_tracking <-> services.matters import cycle.",
        "Keep heavy exporters lazy inside branches, use services.tenant_time.company_today(company) everywhere, gate every mutating route with AnyRoleContext or capability deps, update matter_document_removal.CITING_FOREIGN_KEYS for every new matter_attachments FK, and extract shared cleanup helpers into leaf modules.",
    ),
    (
        "CodeQL Host Sanitization, Gitleaks Fixture Naming & OpenAPI CLI Flag Order",
        "ENH-001, ENH-003, All Routes",
        "Used host.endswith('webex.com') (5 High CodeQL URL alerts), placed a high-entropy-looking hyphenated fixture key in tests (tripped Gitleaks requiring history amend), and passed --alphabetize after -o in openapi-typescript causing a 1-line union order mismatch vs CI.",
        "Always use exact-or-subdomain _host_matches (host == d or host.endswith(f'.{d}')), avoid secret-like hyphenated fixture tokens, and regenerate openapi-types.ts with the exact CI command (npx --yes openapi-typescript@7.13.0 --alphabetize <json> --output <ts>).",
    ),
    (
        "Sidebar Restructuring, Prod-Only Drawer Walk & Static Audits",
        "BUG-01, BUG-02, BUG-03, ENH-002, P2-003",
        "Regrouping More into nested accordions broke 3 App CI specs AND prod-only ram-2026-08-16-prod.spec.ts:671 (which uses a manual More loop outside App CI and failed in prod-verify.yml 51141307074 — the 3rd time in repo history); icon-only controls in WorkspaceActiveAlertsCard and an unacknowledged table in MatterPortfolioReportDialog failed Vitest static audits.",
        "Whenever changing global navigation, tables, or labels, grep and update EVERY App CI AND production-only E2E spec (especially tests/e2e/*-prod.spec.ts / ram-2026-08-16-prod.spec.ts), replay the 360px drawer walk, and run icon-only-controls and table-row-reach Vitest suites locally before pushing.",
    ),
    (
        "Honest External Portal Boundaries (No CAPTCHA / Cloudflare Bypass)",
        "ENH-001, ENH-003, ENH-004, P2-002",
        "Indian court portals (High Court cause lists) use CAPTCHAs and LawRato is Cloudflare-fronted; pretending automated scraping works would violate access controls and produce broken UX.",
        "Always disclose connector capability honestly, link directly to official court portals / LawRato without bypassing CAPTCHA or Cloudflare, and pair with structured curated directories and explicit manual/provider-gated ingest.",
    ),
]


def style_header(ws, row_idx: int, col_count: int) -> None:
    for c in range(1, col_count + 1):
        cell = ws.cell(row_idx, c)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(vertical="center", horizontal="left", wrap_text=True)
    ws.row_dimensions[row_idx].height = 28


def auto_fit(ws, widths: dict[int, int]) -> None:
    for col_idx, width in widths.items():
        ws.column_dimensions[get_column_letter(col_idx)].width = width
    ws.freeze_panes = "A2"


def build_workbook(
    *,
    output_path: Path,
    prod_sha: str,
    prod_api_rev: str,
    prod_web_rev: str,
    deploy_run_id: str,
    local_e2e_note: str,
    ci_note: str,
    prod_e2e_note: str,
) -> None:
    wb = openpyxl.Workbook()

    # Tab 1: Executive Summary
    ws1 = wb.active
    ws1.title = "Executive Summary"
    ws1.append(["CaseOps AI — 22 Dec 2026 Bug Fixes, Enhancements & Player2 MoM Summary", ""])
    ws1.merge_cells("A1:B1")
    ws1["A1"].fill = HEADER_FILL
    ws1["A1"].font = Font(name="Calibri", size=14, bold=True, color="FFFFFF")
    ws1["A1"].alignment = Alignment(vertical="center", horizontal="left")
    ws1.row_dimensions[1].height = 34

    summary_rows = [
        ("Report Generated (UTC)", datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S UTC")),
        (
            "Source Files Audited",
            "1) CaseOps_Bugs_Asihwarya22Dec2026.xlsx (7 items: BUG-01..04, BUG-06..08; BUG-05 omitted in source)\n"
            "2) CaseOps_Import_Order_Enhancement.docx (1 item: IMP-001)\n"
            "3) CaseOps_Enhancements.docx (4 items: ENH-001..ENH-004)\n"
            "4) Player2_MoM.docx (3 items: P2-001..P2-003)",
        ),
        ("Total Actionable Items Evaluated", "15 distinct items (+ BUG-05 documented as omitted in source sheet)"),
        ("Fixed & Verified (Defects)", "6 (BUG-01, BUG-02, BUG-03, BUG-04, BUG-06, BUG-08)"),
        ("Implemented & Verified (Enhancements)", "5 (BUG-07, IMP-001, ENH-002, P2-001, P2-003)"),
        (
            "Implemented & Verified (External Portal Boundary Disclosed)",
            "4 (ENH-001, ENH-003, ENH-004, P2-002 — honest official/external portal links; zero CAPTCHA/Cloudflare bypass)",
        ),
        ("Pending / Open / Deferred Items", "0 (100% implemented, tested, deployed, and verified live)"),
        ("Merged PR & Release Commit SHA (main)", f"PR #852 — {prod_sha}"),
        ("Production Deployment Run & Revisions", f"GitHub Actions Run {deploy_run_id} (SUCCESS) — API: {prod_api_rev} | Web: {prod_web_rev}"),
        ("Production Database Migration", "Alembic 20261221_0001 -> 20261222_0001 (8 additive tables, composite tenant FKs, 0 index gaps)"),
        ("Hosted CI / Security / CodeQL / Playwright", ci_note),
        ("Local Workstation Docker + Playwright", local_e2e_note),
        ("Live Production Playwright Verification", prod_e2e_note),
        ("Credential & Secret Hygiene", "Zero passwords, tokens, or API keys committed in code, tests, docs, PRs, or this workbook."),
    ]
    ws1.append(["Metric / Milestone", "Status & Evidence"])
    style_header(ws1, 2, 2)
    for label, value in summary_rows:
        ws1.append([label, value])
        r = ws1.max_row
        ws1.cell(r, 1).font = BOLD_FONT
        ws1.cell(r, 1).fill = SUBHEADER_FILL
        ws1.cell(r, 2).font = BODY_FONT
        ws1.cell(r, 1).alignment = Alignment(vertical="top", wrap_text=True)
        ws1.cell(r, 2).alignment = Alignment(vertical="top", wrap_text=True)
    ws1.column_dimensions["A"].width = 40
    ws1.column_dimensions["B"].width = 96
    ws1.freeze_panes = "A3"

    # Tab 2: All 15 Items Disposition
    ws2 = wb.create_sheet("All 15 Items Disposition")
    headers2 = [
        "Item ID",
        "Source Document",
        "Severity",
        "Module",
        "Summary",
        "Evaluation",
        "Final Status",
        "Reproduction / Verification",
        "Root Cause",
        "Fix / Implementation Summary",
        "Key Files Changed",
        "Automated Regression Coverage",
    ]
    ws2.append(headers2)
    style_header(ws2, 1, len(headers2))
    for item in ITEM_RECORDS:
        ws2.append(
            [
                item["id"],
                item["source"],
                item["severity"],
                item["module"],
                item["summary"],
                item["classification"],
                item["status"],
                item["reproduction"],
                item["root_cause"],
                item["fix"],
                item["files"],
                item["tests"],
            ]
        )
        r = ws2.max_row
        for c in range(1, len(headers2) + 1):
            cell = ws2.cell(r, c)
            cell.font = BOLD_FONT if c in (1, 7) else BODY_FONT
            cell.alignment = Alignment(vertical="top", wrap_text=True)
        fill = STATUS_FILLS.get(item["status"])
        if fill:
            ws2.cell(r, 7).fill = fill
    auto_fit(
        ws2,
        {
            1: 12,
            2: 34,
            3: 12,
            4: 34,
            5: 44,
            6: 26,
            7: 36,
            8: 44,
            9: 42,
            10: 56,
            11: 40,
            12: 40,
        },
    )

    # Tab 3: Product-Wide Sibling Audit
    ws3 = wb.create_sheet("Product-Wide Sibling Audit")
    headers3 = [
        "Bug / Feature Family",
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
    auto_fit(ws3, {1: 36, 2: 46, 3: 56, 4: 44})

    # Tab 4: Brutal Root-Cause & Learnings
    ws4 = wb.create_sheet("Brutal Root-Cause & Learnings")
    headers4 = [
        "Root-Cause Pattern",
        "Affected IDs",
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
    auto_fit(ws4, {1: 34, 2: 24, 3: 52, 4: 54})

    # Tab 5: Regression & Prod Evidence
    ws5 = wb.create_sheet("Regression & Prod Evidence")
    headers5 = ["Verification Layer", "Scope / Target", "Result", "Notes"]
    ws5.append(headers5)
    style_header(ws5, 1, len(headers5))
    evidence_rows = [
        (
            "Backend API Pytest & Postgres 17 Suites",
            "test_aishwarya_22dec2026_bugs_and_enhancements.py (12/12) + 8/8 API coverage shards + 16/16 Postgres+pgvector shards + PG17 index/drift verification",
            "PASS",
            "Covers all 15 Dec 22 items, 0 FK index gaps, 0 redundant prefixes, 0 SQLite/PG metadata drift, 0 import cycles, lazy openpyxl cold-start, role guards, tenant calendar day, and document-removal inventory.",
        ),
        (
            "Frontend TypeScript, Build & Vitest Suites",
            "typecheck:web + typecheck:e2e + Next.js production build + 513/513 Vitest suites on Ubuntu & Windows + prod-tester-source-inventory (89/89)",
            "PASS",
            "Zero TypeScript errors; all 513 Vitest suites green on both Ubuntu and Windows; icon-only-controls (7/7), table-row-reach (5/5), and cause-list/page.test.tsx (8/8) verified.",
        ),
        (
            "Security, CodeQL, OpenAPI & Governance Gates",
            "Security 8/8 (PR #852 + main run 51133655058) + CodeQL 4/4 (python, js/ts, actions) + 12 CI contract validators + Mobile 7/7",
            "PASS",
            "0 high/critical npm or pip-audit vulnerabilities; 0 gitleaks findings across tracked tree & PR history; 0 CodeQL alerts; OpenAPI generated types clean diff; DATA_GOVERNANCE_MAP valid (411 SQL tables, 6,617 columns).",
        ),
        (
            "Local Workstation Docker + Playwright E2E",
            "Local Docker Postgres 17 + API (18100) + Loopback Proxy (18101) + Production Next.js (13100) — --retries=0",
            "PASS",
            local_e2e_note,
        ),
        (
            "Hosted GitHub Actions Playwright App CI",
            "PR #852 Playwright app suite (app-chromium-1/2/3 + app-mobile) & main CI run 51133655065",
            "PASS",
            ci_note,
        ),
        (
            "Production Cloud Run Rollout & Live E2E",
            f"https://caseops.ai + https://api.caseops.ai ({prod_sha})",
            "PASS",
            f"Deploy Run {deploy_run_id} (33m24s, SUCCESS); API={prod_api_rev}, Web={prod_web_rev}; Alembic 20261222_0001 applied. {prod_e2e_note}",
        ),
    ]
    for row in evidence_rows:
        ws5.append(list(row))
        r = ws5.max_row
        for c in range(1, len(headers5) + 1):
            ws5.cell(r, c).font = BOLD_FONT if c in (1, 3) else BODY_FONT
            ws5.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
        ws5.cell(r, 3).fill = STATUS_FILLS["Fixed & Verified"]
    auto_fit(ws5, {1: 34, 2: 48, 3: 14, 4: 64})

    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(output_path)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build Aishwarya 22 Dec 2026 Bug, Enhancements & Player2 MoM Summary XLSX"
    )
    parser.add_argument(
        "--output",
        default="outputs/CaseOps_Bug_Fix_Summary_Aishwarya22Dec2026.xlsx",
        help="Primary output workbook path",
    )
    parser.add_argument(
        "--also-write",
        action="append",
        default=[],
        help="Optional secondary destination path(s) for byte-identical copies (repeatable)",
    )
    parser.add_argument("--prod-sha", default="295cc98c24b15fa791e18ee2fe02396283a3141a")
    parser.add_argument("--prod-api-rev", default="caseops-api-00601-cv4")
    parser.add_argument("--prod-web-rev", default="caseops-web-00577-46s")
    parser.add_argument("--deploy-run-id", default="51134144491")
    parser.add_argument(
        "--local-e2e-note",
        default=(
            "aishwarya-2026-12-22-bugs.spec.ts (3/3 PASS), aishwarya-2026-12-21-bugs.spec.ts (3/3 PASS), "
            "ram-2026-09-26-bugs.spec.ts (8/8 PASS, 1 expected skip), "
            "ux-rework-2026-12-05-navigation.spec.ts (5 desktop + 1 mobile PASS), "
            "and app-spine.spec.ts Contracts & Outside Counsel (1/1 PASS) on Docker PG17 + loopback proxy (--retries=0)."
        ),
    )
    parser.add_argument(
        "--ci-note",
        default=(
            "PR #852 58/58 PASS (8/8 API shards, 16/16 Postgres shards, 4/4 Playwright App CI partitions = "
            "922 desktop + 98 mobile = 1,020 tests, Ubuntu & Windows Web 513/513 Vitest, Security 8/8, "
            "CodeQL 4/4, Mobile 7/7); main post-merge CI (51133655065), Security (51133655058), "
            "CodeQL (51133655079), and Mobile (51133655086) all SUCCESS."
        ),
    )
    parser.add_argument(
        "--prod-e2e-note",
        default=(
            "Live Playwright E2E (--retries=0) against https://caseops.ai using tester tenant "
            "test-legal: aishwarya-2026-12-22-bugs.spec.ts 3/3 PASS + aishwarya-2026-12-21-bugs.spec.ts "
            "3/3 PASS (6/6 PASS, 3.4m) + patched ram-2026-08-16-prod.spec.ts 360px drawer walk 1/1 PASS (1.4m) "
            "after hosted prod-verify.yml 51141307074 caught the prod-only nested More cluster loop; "
            "verified 0 lingering synthetic test matters/rules on test-legal."
        ),
    )
    args = parser.parse_args()

    out = Path(args.output)
    build_workbook(
        output_path=out,
        prod_sha=args.prod_sha,
        prod_api_rev=args.prod_api_rev,
        prod_web_rev=args.prod_web_rev,
        deploy_run_id=args.deploy_run_id,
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
