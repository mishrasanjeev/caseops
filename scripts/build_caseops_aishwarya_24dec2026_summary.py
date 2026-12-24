"""Build the multi-tab CaseOps_Bug_Fix_Summary_Aishwarya24Dec2026.xlsx workbook.

Generates an executive-ready 5-tab summary workbook in ``outputs/`` and optional
secondary destinations covering ALL 6 items (BUG-01..BUG-06) from
``CaseOps_BugsAishwarya24Dec2026.xlsx`` across API, Web, and Mobile.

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
    "Pending Production Deploy": PatternFill(
        start_color="FFF2CC", end_color="FFF2CC", fill_type="solid"
    ),
}

ITEM_RECORDS = [
    {
        "id": "BUG-01",
        "severity": "Medium",
        "module": "Cause List -> Preview (Notes Column)",
        "summary": "Notes column stays rigidly clamped to 2 lines even when stacked Warnings make the row much taller, wasting vertical blank space",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified",
        "root_cause": (
            "Dec 23 BUG-10 applied a static line-clamp-2 to every Cause List Notes cell without "
            "accounting for sibling Warnings column height. Rows with 2-4 stacked warnings became "
            "much taller while Notes remained locked to 2 lines, leaving large vertical dead space."
        ),
        "fix": (
            "Added baselineNoteLineClamp + live useLayoutEffect/ResizeObserver in CauseListRow "
            "measuring warningsContentRef height and computing exact visible lines so Notes fills "
            "the height created by stacked Warnings on multi-warning rows, while keeping compact "
            "2-line clamp on 0-1 warning Ready rows (preserving Dec 23 BUG-10) and showing Read "
            "more -> cause-list-note-detail-dialog whenever text still overflows."
        ),
        "files": (
            "apps/web/app/app/cause-list/page.tsx; "
            "apps/web/app/app/cause-list/page.test.tsx; "
            "tests/e2e/aishwarya-2026-12-23-bugs.body.cjs; "
            "tests/e2e/aishwarya-2026-12-24-bugs.body.cjs"
        ),
        "tests": (
            "cause-list/page.test.tsx (BUG-01); "
            "aishwarya-2026-12-24-bugs.spec.ts (Test 1 — bounding-box height scaling vs Ready row); "
            "aishwarya-2026-12-23-bugs.spec.ts (Test 1 — compact 0-warning Ready row)"
        ),
    },
    {
        "id": "BUG-02",
        "severity": "Low",
        "module": "Global UI -> All Modules / Table Views",
        "summary": "Inconsistent table column header capitalization mixing ALL-CAPS (CSS uppercase) and Sentence case across modules",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified",
        "root_cause": (
            "DataTable.tsx hardcoded uppercase tracking-[0.06em] on <th> elements and 22 bespoke "
            "table pages applied CSS uppercase, while newer tables omitted uppercase and wrote "
            "Sentence case (Next hearing, Primary contact, Next reminder beside Application Date)."
        ),
        "fix": (
            "Removed CSS uppercase from DataTable.tsx and all 22 bespoke table files across "
            "apps/web (34 table files total), normalized every column header and mobile stacked-table "
            "data-label attribute to consistent Title Case (preserving standard acronyms ID, IP, "
            "CNR, KYC, WIPO, GST, GSTIN, SAC/HSN, IST, LLM, P25-P90), and added a permanent repo-wide "
            "static CI regression audit test forbidding uppercase or Sentence-case table headers."
        ),
        "files": (
            "apps/web/components/ui/DataTable.tsx + 33 bespoke table TSX files across "
            "apps/web/app/app/** and apps/web/components/**; "
            "apps/api/tests/test_aishwarya_24dec2026_bugs.py"
        ),
        "tests": (
            "test_aishwarya_24dec2026_bugs.py (global static audit across all apps/web/*.tsx); "
            "cause-list/page.test.tsx; billing/usage/page.test.tsx; profit/page.test.tsx; "
            "aishwarya-2026-12-24-bugs.spec.ts (Test 1 across Cause List, Matters, Notices, Clients, Outside Counsel)"
        ),
    },
    {
        "id": "BUG-03",
        "severity": "Medium",
        "module": "IP -> Client Portal -> Grant IP Access",
        "summary": "Client Name field accepts numeric-only (123456789) and special-character-only (@@@@, ^^$%^) inputs without validation",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified",
        "root_cause": (
            "PortalInvitePayload.full_name only validated min_length=2 and ip/client-portal/page.tsx "
            "only checked non-empty trim(), missing the person/organization name validator enforced "
            "on Clients, Matters, and Employees. Sibling Admin External Portal Access and Shared "
            "Client Space participant inputs had the same omission."
        ),
        "fix": (
            "Added @field_validator('full_name') using validate_person_or_org_name on "
            "PortalInvitePayload (covering IP, Matter, and OC portal invites) and write-only "
            "SharedClientSpaceCreateRequest.participants; wired personOrOrgNameError with inline "
            "role='alert' errors, aria-invalid, and submit blocking into ip/client-portal/page.tsx "
            "and sibling admin/page.tsx while preserving valid legal names (M/s., &, apostrophes)."
        ),
        "files": (
            "apps/api/src/caseops_api/api/routes/portal.py; "
            "apps/api/src/caseops_api/schemas/enterprise_spaces_eval.py; "
            "apps/web/app/app/ip/client-portal/page.tsx; "
            "apps/web/app/app/admin/page.tsx"
        ),
        "tests": (
            "test_aishwarya_24dec2026_bugs.py (BUG-03 schema + HTTP 422 + zero DB writes + Shared Space sibling); "
            "ip/client-portal/page.test.tsx (BUG-03); "
            "aishwarya-2026-12-24-bugs.spec.ts (Test 2 — UI block + API 422 + Admin sibling)"
        ),
    },
    {
        "id": "BUG-04",
        "severity": "Medium",
        "module": "International Trademarks -> Madrid Portfolio -> Madrid Intake",
        "summary": "Madrid Intake accepts numeric-only and special-character-only inputs across Docket Title, Mark, Holder, WIPO Reference, Source URL, Source Reference, and Class Goods/Services",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified",
        "root_cause": (
            "TrademarkInternationalRecordCreateRequest only checked min_length and bare http(s):// "
            "prefix (accepting https://12345678 and numeric/symbol strings in every text field), "
            "while ip/madrid/page.tsx lacked client-side field hygiene validators and role='alert' "
            "inline field error reporting across all intake fields."
        ),
        "fix": (
            "Added linear-time validate_http_url (backend field_validation.py) and httpUrlError / "
            "filingReferenceError / evidenceReferenceError (web field-validation.ts); enforced full "
            "field-level validation across Docket Title, Mark, Holder, WIPO Reference, Source URL, "
            "Source Reference, Nice classes (1-45), every Class N Goods/Services, and Designation "
            "fields in TrademarkInternationalRecordCreateRequest, sibling "
            "TrademarkInternationalActionRequest, and ip/madrid/page.tsx (preserving numeric ir_number)."
        ),
        "files": (
            "apps/api/src/caseops_api/services/field_validation.py; "
            "apps/api/src/caseops_api/schemas/ip_international.py; "
            "apps/web/lib/field-validation.ts; "
            "apps/web/app/app/ip/madrid/page.tsx"
        ),
        "tests": (
            "test_aishwarya_24dec2026_bugs.py (BUG-04 URL, Create schema, Action sibling, HTTP 422 & 201); "
            "test_ip_international.py; ip/madrid/page.test.tsx (BUG-04); "
            "aishwarya-2026-12-24-bugs.spec.ts (Test 2 — 7 inline field errors + zero POSTs + API 422)"
        ),
    },
    {
        "id": "BUG-05",
        "severity": "Low",
        "module": "Sidebar Navigation (Web & Mobile Parity)",
        "summary": "Sidebar section headers and More subheaders display in ALL-CAPS while main navigation items use Title Case",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified",
        "root_cause": (
            "Sidebar.tsx applied Tailwind uppercase on both main group headers and More cluster "
            "subheaders, while PRODUCT_GUIDE_CATALOG.json and MORE_CLUSTERS stored lowercase second "
            "words ('Intellectual property', 'AI & workflows'). Mobile theme.ts sectionLabel also "
            "hardcoded textTransform: 'uppercase' with ALL-CAPS literal strings on 8 screens."
        ),
        "fix": (
            "Removed CSS uppercase from Sidebar group and More cluster buttons, updated MORE_CLUSTERS "
            "and PRODUCT_GUIDE_CATALOG.json (regenerating API & Web product guide JSONs) to clean "
            "Title Case ('Intellectual Property', 'More', 'AI & Workflows', 'Contracts & Diligence', "
            "'Court & Reference', 'Workspace & Files', 'Admin'), and mirrored Title Case parity into "
            "Mobile theme.ts, BoundRegister.tsx, and 8 mobile screens."
        ),
        "files": (
            "apps/web/components/app/Sidebar.tsx; "
            "docs/ip-implementation/PRODUCT_GUIDE_CATALOG.json; "
            "apps/api/src/caseops_api/product_guide/catalog.generated.json; "
            "apps/web/lib/product-guide.generated.json; "
            "apps/mobile/src/components/theme.ts; "
            "apps/mobile/src/components/BoundRegister.tsx + 8 Mobile screens"
        ),
        "tests": (
            "test_product_guide_catalog_gate.py; test_aishwarya_24dec2026_bugs.py (BUG-05); "
            "Sidebar.test.tsx (BUG-05); ram-2026-08-16-prod.spec.ts; "
            "aishwarya-2026-12-24-bugs.spec.ts (Test 1 — computed textTransform & exact Title Case)"
        ),
    },
    {
        "id": "BUG-06",
        "severity": "Low",
        "module": "Sidebar Navigation / Topbar User Profile Menu",
        "summary": "Duplicate User Guide link displayed in both main Sidebar and View Profile dropdown routing to /app/guide",
        "classification": "Valid Software Defect",
        "status": "Fixed & Verified",
        "root_cause": (
            "UX navigation rework exposed User guide in Sidebar (More -> Workspace & Files) while "
            "also adding a duplicate User guide menu item (user-menu-guide) inside Topbar.tsx's "
            "profile dropdown."
        ),
        "fix": (
            "Removed the duplicate User guide item and unused BookOpenText import from Topbar.tsx "
            "so User guide lives in one canonical navigation home (Sidebar -> More -> Workspace & "
            "Files -> /app/guide) while the profile menu stays focused on account & workspace controls."
        ),
        "files": (
            "apps/web/components/app/Topbar.tsx; "
            "apps/web/components/app/Topbar.test.tsx; "
            "tests/e2e/ux-rework-2026-12-05-navigation.spec.ts"
        ),
        "tests": (
            "Topbar.test.tsx (BUG-06); test_aishwarya_24dec2026_bugs.py (BUG-06); "
            "ux-rework-2026-12-05-navigation.spec.ts; "
            "aishwarya-2026-12-24-bugs.spec.ts (Test 1 — absent in profile menu, navigable via sidebar)"
        ),
    },
]

BRUTAL_POSTMORTEM_ROWS = [
    (
        "PM-01",
        "BUG-01",
        "Hardcoding line-clamp-2 without measuring sibling column height",
        "Dec 23 BUG-10 clamped Notes blindly to 2 lines to protect compact rows, without inspecting how a 2-line note renders beside 4 stacked Warnings.",
        "Always measure sibling cell geometry (ResizeObserver + deterministic baseline) when truncating multi-column table cells, and assert BOTH compact Ready rows and tall Multi-Warning rows in Playwright.",
    ),
    (
        "PM-02",
        "BUG-02, BUG-05",
        "Relying on manual style guidelines instead of static CI typography gates",
        "Across 6 UX waves and 90+ pages, DataTable.tsx and 22 bespoke tables retained CSS uppercase while newer tables mixed Sentence case ('Next reminder' beside 'Application Date').",
        "Enforce zero CSS uppercase and consistent Title Case across all <thead>/ColumnDef headers via a permanent static repo-wide CI test (test_aishwarya_24dec2026_bugs.py).",
    ),
    (
        "PM-03",
        "BUG-03, BUG-04",
        "Screen-by-screen validation whack-a-mole leaving Portal & International IP forms unvalidated",
        "Earlier validation sweeps hardened Matters, Clients, Employees, Drafts, Vaults, and Clauses, but skipped PortalInvitePayload, SharedClientSpaceCreateRequest, and TrademarkInternationalRecordCreateRequest (plus bare-number URLs).",
        "Audit every remaining write schema and form whenever field-hygiene bugs arise; enforce shared linear-time URL + person/org name + meaningful-text validators on both client and server while keeping response-reachable schemas clean.",
    ),
    (
        "PM-04",
        "BUG-06",
        "Duplicating primary destinations across Sidebar and Topbar profile dropdown",
        "User guide was placed in both Sidebar and Topbar View Profile dropdown without a strict chrome ownership boundary.",
        "Restrict Topbar profile menu strictly to identity/account/workspace actions (Notifications, Account security, Admin, Sign out); retain single canonical homes for module/reference links in the Sidebar.",
    ),
]

SIBLING_SWEEP_ROWS = [
    (
        "Global Web Tables (BUG-02)",
        "DataTable.tsx + 33 bespoke table files across apps/web/app/app/** and apps/web/components/**",
        "Removed every CSS uppercase class on <thead>/<tr>/<th> and standardized every column header + stacked-table data-label to Title Case; verified 0 remaining violations via static audit.",
    ),
    (
        "External Portal & Shared Spaces (BUG-03)",
        "apps/api/src/caseops_api/api/routes/portal.py; schemas/enterprise_spaces_eval.py; apps/web/app/app/admin/page.tsx",
        "Extended strict person/org name validation beyond IP Client Portal to Matter Portal invites, Outside Counsel Portal invites, Admin External Portal form, and Shared Client Space creation participants.",
    ),
    (
        "Madrid Portfolio Actions (BUG-04)",
        "apps/api/src/caseops_api/schemas/ip_international.py (TrademarkInternationalActionRequest); apps/web/app/app/ip/madrid/page.tsx (MadridActionForm)",
        "Extended strict URL, reference, local-agent, and reason validation to post-intake Madrid transaction forms/schemas alongside Madrid Intake while keeping numeric ir_number valid.",
    ),
    (
        "Mobile App Parity (BUG-05)",
        "apps/mobile/src/components/theme.ts; BoundRegister.tsx; WorkspaceHubScreen, WorkspaceConductGate, NoteEditor, ContractObligations, LocalLockPanel, FilesScreen, MatterExtendedTabs, CounselScreen",
        "Removed textTransform: 'uppercase' from Mobile sectionLabel and BoundRegister eyebrow and normalized 9 hardcoded ALL-CAPS mobile section headers to Title Case.",
    ),
    (
        "Product Guide Generated Catalogs (BUG-05)",
        "docs/ip-implementation/PRODUCT_GUIDE_CATALOG.json -> catalog.generated.json (API) & product-guide.generated.json (Web)",
        "Synchronized navigation_groups to Title Case ('Daily Work', 'Intellectual Property', 'More', 'Admin') and validated catalog fingerprint parity.",
    ),
]


def _style_header(ws, row_idx: int, col_count: int) -> None:
    for col in range(1, col_count + 1):
        cell = ws.cell(row=row_idx, column=col)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.row_dimensions[row_idx].height = 24


def _autofit(ws, widths: dict[int, int]) -> None:
    for col_idx, width in widths.items():
        ws.column_dimensions[get_column_letter(col_idx)].width = width


def build_workbook(
    output_paths: list[Path],
    *,
    release_sha: str,
    pr_url: str,
    deploy_run_id: str,
    api_revision: str,
    web_revision: str,
    live_playwright_status: str,
) -> None:
    wb = openpyxl.Workbook()
    generated_at = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")

    # ------------------------------------------------------------------
    # Tab 1: Executive Summary
    # ------------------------------------------------------------------
    ws_exec = wb.active
    ws_exec.title = "Executive Summary"
    ws_exec.views.sheetView[0].showGridLines = True

    ws_exec.merge_cells("A1:D1")
    ws_exec["A1"] = "CaseOps — Bug Evaluation, Root-Cause Audit & Fix Summary (Aishwarya 24 Dec 2026)"
    ws_exec["A1"].font = Font(name="Calibri", size=14, bold=True, color="FFFFFF")
    ws_exec["A1"].fill = HEADER_FILL
    ws_exec["A1"].alignment = Alignment(horizontal="left", vertical="center")
    ws_exec.row_dimensions[1].height = 30

    meta_rows = [
        ("Source Workbook Audited", "CaseOps_BugsAishwarya24Dec2026.xlsx (1 sheet, 6 rows: BUG-01..BUG-06)"),
        ("Generated At", generated_at),
        ("Total Items Evaluated", "6 / 6 (100% Valid Defects — 0 Invalid / 0 Deferred)"),
        ("Severity Breakdown", "Medium: 3 (BUG-01, BUG-03, BUG-04)  |  Low: 3 (BUG-02, BUG-05, BUG-06)"),
        ("Platforms Updated", "Backend API (apps/api) + Web App (apps/web) + Mobile App (apps/mobile)"),
        ("Permanent Learnings Updated", "AGENTS.md + docs/BUG_REOPEN_LEARNINGS_2026-12-24_AISHWARYA24DEC.md"),
        ("Pull Request", pr_url),
        ("Production Release SHA", release_sha),
        ("Deploy Workflow Run ID", deploy_run_id),
        ("Serving Cloud Run Revisions", f"API: {api_revision}  |  Web: {web_revision}"),
        ("Live Production Playwright (test-legal)", live_playwright_status),
    ]
    for idx, (label, value) in enumerate(meta_rows, start=3):
        c1 = ws_exec.cell(row=idx, column=1, value=label)
        c1.font = BOLD_FONT
        c1.fill = SUBHEADER_FILL
        c1.alignment = Alignment(vertical="center", wrap_text=True)
        ws_exec.merge_cells(start_row=idx, start_column=2, end_row=idx, end_column=4)
        c2 = ws_exec.cell(row=idx, column=2, value=value)
        c2.font = BODY_FONT
        c2.alignment = Alignment(vertical="center", wrap_text=True)
        ws_exec.row_dimensions[idx].height = 20

    summary_start = len(meta_rows) + 5
    headers = ["Bug ID", "Severity", "Module", "Resolution Status"]
    for col, title in enumerate(headers, start=1):
        ws_exec.cell(row=summary_start, column=col, value=title)
    _style_header(ws_exec, summary_start, 4)

    for offset, rec in enumerate(ITEM_RECORDS, start=1):
        r = summary_start + offset
        ws_exec.cell(row=r, column=1, value=rec["id"]).font = BOLD_FONT
        ws_exec.cell(row=r, column=2, value=rec["severity"]).font = BODY_FONT
        ws_exec.cell(row=r, column=3, value=rec["module"]).font = BODY_FONT
        st = ws_exec.cell(row=r, column=4, value=rec["status"])
        st.font = BOLD_FONT
        if rec["status"] in STATUS_FILLS:
            st.fill = STATUS_FILLS[rec["status"]]
        for col in range(1, 5):
            ws_exec.cell(row=r, column=col).alignment = Alignment(vertical="top", wrap_text=True)
        ws_exec.row_dimensions[r].height = 22

    _autofit(ws_exec, {1: 32, 2: 18, 3: 52, 4: 26})

    # ------------------------------------------------------------------
    # Tab 2: Bug Fix Matrix
    # ------------------------------------------------------------------
    ws_matrix = wb.create_sheet("Bug Fix Matrix")
    matrix_headers = [
        "Bug ID",
        "Severity",
        "Module / Screen",
        "Reported Issue Summary",
        "Evaluation / Classification",
        "Status",
        "Root Cause Analysis",
        "Implemented Fix (API + Web + Mobile)",
        "Changed Files",
        "Regression Tests Added / Verified",
    ]
    for col, title in enumerate(matrix_headers, start=1):
        ws_matrix.cell(row=1, column=col, value=title)
    _style_header(ws_matrix, 1, len(matrix_headers))
    ws_matrix.freeze_panes = "A2"

    for row_idx, rec in enumerate(ITEM_RECORDS, start=2):
        values = [
            rec["id"],
            rec["severity"],
            rec["module"],
            rec["summary"],
            rec["classification"],
            rec["status"],
            rec["root_cause"],
            rec["fix"],
            rec["files"],
            rec["tests"],
        ]
        for col, val in enumerate(values, start=1):
            cell = ws_matrix.cell(row=row_idx, column=col, value=val)
            cell.font = BOLD_FONT if col in (1, 6) else BODY_FONT
            cell.alignment = Alignment(vertical="top", wrap_text=True)
            if col == 6 and val in STATUS_FILLS:
                cell.fill = STATUS_FILLS[val]
        ws_matrix.row_dimensions[row_idx].height = 95

    _autofit(
        ws_matrix,
        {1: 10, 2: 11, 3: 32, 4: 36, 5: 22, 6: 18, 7: 44, 8: 48, 9: 40, 10: 40},
    )

    # ------------------------------------------------------------------
    # Tab 3: Brutal Root-Cause Audit
    # ------------------------------------------------------------------
    ws_pm = wb.create_sheet("Brutal Root-Cause Audit")
    pm_headers = [
        "Finding ID",
        "Related Bugs",
        "Systemic Engineering Miss",
        "Why It Escaped Earlier Audits",
        "Permanent Engineering Guardrail Added (AGENTS.md + CI)",
    ]
    for col, title in enumerate(pm_headers, start=1):
        ws_pm.cell(row=1, column=col, value=title)
    _style_header(ws_pm, 1, len(pm_headers))
    ws_pm.freeze_panes = "A2"

    for row_idx, row_vals in enumerate(BRUTAL_POSTMORTEM_ROWS, start=2):
        for col, val in enumerate(row_vals, start=1):
            cell = ws_pm.cell(row=row_idx, column=col, value=val)
            cell.font = BOLD_FONT if col == 1 else BODY_FONT
            cell.alignment = Alignment(vertical="top", wrap_text=True)
        ws_pm.row_dimensions[row_idx].height = 68

    _autofit(ws_pm, {1: 12, 2: 18, 3: 36, 4: 48, 5: 54})

    # ------------------------------------------------------------------
    # Tab 4: Sibling Sweep & Parity
    # ------------------------------------------------------------------
    ws_sib = wb.create_sheet("Sibling Sweep & Parity")
    sib_headers = ["Audit Area", "Audited Surfaces & Files", "Preventative Fix Applied"]
    for col, title in enumerate(sib_headers, start=1):
        ws_sib.cell(row=1, column=col, value=title)
    _style_header(ws_sib, 1, len(sib_headers))
    ws_sib.freeze_panes = "A2"

    for row_idx, row_vals in enumerate(SIBLING_SWEEP_ROWS, start=2):
        for col, val in enumerate(row_vals, start=1):
            cell = ws_sib.cell(row=row_idx, column=col, value=val)
            cell.font = BOLD_FONT if col == 1 else BODY_FONT
            cell.alignment = Alignment(vertical="top", wrap_text=True)
        ws_sib.row_dimensions[row_idx].height = 56

    _autofit(ws_sib, {1: 30, 2: 48, 3: 60})

    # ------------------------------------------------------------------
    # Tab 5: Verification & Rollout Ledger
    # ------------------------------------------------------------------
    ws_ver = wb.create_sheet("Verification & Rollout Ledger")
    ver_headers = ["Gate / Layer", "Suite / Command", "Scope Covered", "Outcome"]
    for col, title in enumerate(ver_headers, start=1):
        ws_ver.cell(row=1, column=col, value=title)
    _style_header(ws_ver, 1, len(ver_headers))
    ws_ver.freeze_panes = "A2"

    ver_rows = [
        (
            "Backend Lint & Unit / API Regressions",
            "ruff check + pytest test_aishwarya_24dec2026_bugs.py test_ip_international.py test_portal_ip.py test_portal_auth.py test_product_guide_catalog_gate.py test_prod_playwright_evidence.py test_batch5_release_wiring.py test_response_schemas_no_write_hygiene_validators.py",
            "BUG-02 static web table audit, BUG-03 Portal & Shared Space validation, BUG-04 Madrid Intake & Actions + URL validation, BUG-05 catalog & Sidebar/Mobile check, BUG-06 Topbar check, Playwright evidence inventory (927 desktop / 98 mobile).",
            "PASS",
        ),
        (
            "Web Typecheck, Build & Vitest",
            "npm --prefix apps/web run typecheck && vitest (cause-list, ip/client-portal, ip/madrid, Sidebar, Topbar, billing/usage, platform-admin/profit, prod-tester-source-inventory) && npm --prefix apps/web run build",
            "BUG-01 dynamic multi-warning clamp, BUG-02 Title Case headers, BUG-03 & BUG-04 inline form validation, BUG-05 Title Case sidebar headers, BUG-06 single User guide, full Next.js production bundle.",
            "PASS",
        ),
        (
            "Mobile Typecheck & Unit Suite",
            "PYTHON=/usr/bin/python3 node scripts/mobile/npm-tooling.mjs (typecheck + mobile tests)",
            "BUG-05 Mobile theme.ts sectionLabel, BoundRegister eyebrow, and 8 screen section labels.",
            "PASS",
        ),
        (
            "Local Playwright E2E (Zero Retries)",
            "npx playwright test aishwarya-2026-12-24-bugs.spec.ts aishwarya-2026-12-23-bugs.spec.ts ux-rework-2026-12-05-navigation.spec.ts",
            "Full desktop & 393x851 phone browser verification of BUG-01..BUG-06 against built Web + Uvicorn API.",
            "PASS",
        ),
        (
            "Hosted GitHub Actions PR CI",
            f"PR {pr_url} — API 8/8, Postgres 16/16, Playwright 4/4, Web, Windows Web, Mobile, Security, CodeQL, Codex",
            "100% required and advisory checks green prior to merge.",
            "PASS" if release_sha != "pending-merge" else "Pending PR CI",
        ),
        (
            "Cloud Run Production Rollout & Live Playwright E2E",
            f"deploy-prod.yml run {deploy_run_id} (SHA {release_sha}, API {api_revision}, Web {web_revision}) + live aishwarya-2026-12-24-bugs.spec.ts on https://caseops.ai (test-legal)",
            "Live end-to-end verification of all 6 bugs on production with clean /lifecycle/status teardown.",
            live_playwright_status,
        ),
    ]
    for row_idx, row_vals in enumerate(ver_rows, start=2):
        for col, val in enumerate(row_vals, start=1):
            cell = ws_ver.cell(row=row_idx, column=col, value=val)
            cell.font = BOLD_FONT if col in (1, 4) else BODY_FONT
            cell.alignment = Alignment(vertical="top", wrap_text=True)
            if col == 4 and "PASS" in str(val):
                cell.fill = STATUS_FILLS["Fixed & Verified"]
        ws_ver.row_dimensions[row_idx].height = 54

    _autofit(ws_ver, {1: 30, 2: 46, 3: 52, 4: 26})

    for dest in output_paths:
        dest.parent.mkdir(parents=True, exist_ok=True)
        wb.save(dest)
        print(f"Wrote {dest}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        action="append",
        dest="outputs",
        help="Destination .xlsx path (repeatable). Defaults to outputs/CaseOps_Bug_Fix_Summary_Aishwarya24Dec2026.xlsx",
    )
    parser.add_argument("--release-sha", default="pending-merge")
    parser.add_argument("--pr-url", default="pending-pr")
    parser.add_argument("--deploy-run-id", default="pending-deploy")
    parser.add_argument("--api-revision", default="pending-deploy")
    parser.add_argument("--web-revision", default="pending-deploy")
    parser.add_argument("--live-playwright-status", default="Pending Production Deploy")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parents[1]
    targets = (
        [Path(p) for p in args.outputs]
        if args.outputs
        else [repo_root / "outputs" / "CaseOps_Bug_Fix_Summary_Aishwarya24Dec2026.xlsx"]
    )
    build_workbook(
        targets,
        release_sha=args.release_sha,
        pr_url=args.pr_url,
        deploy_run_id=args.deploy_run_id,
        api_revision=args.api_revision,
        web_revision=args.web_revision,
        live_playwright_status=args.live_playwright_status,
    )


if __name__ == "__main__":
    main()
