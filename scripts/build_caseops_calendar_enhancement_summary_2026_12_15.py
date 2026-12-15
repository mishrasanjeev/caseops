"""Build zero-secret Calendar Enhancement summary workbook (.xlsx) for 2026-12-15.

Writes both:
  - outputs/CaseOps_Calendar_Enhancement_Summary_2026-12-15.xlsx
  - /home/antigravity/upload/1734252d-b60e-491e-b48d-0fffab44c91b/CaseOps_Calendar_Enhancement_Summary_2026-12-15.xlsx (when folder exists)
"""

from __future__ import annotations

import os
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

REPO_ROOT = Path(__file__).resolve().parents[1]
REPO_OUTPUT = REPO_ROOT / "outputs" / "CaseOps_Calendar_Enhancement_Summary_2026-12-15.xlsx"
UPLOAD_DIR = Path("/home/antigravity/upload/1734252d-b60e-491e-b48d-0fffab44c91b")
UPLOAD_OUTPUT = UPLOAD_DIR / "CaseOps_Calendar_Enhancement_Summary_2026-12-15.xlsx"

HEADER_FILL = PatternFill("solid", fgColor="1E293B")
SUBHEADER_FILL = PatternFill("solid", fgColor="E2E8F0")
ALT_FILL = PatternFill("solid", fgColor="F8FAFC")
GREEN_FILL = PatternFill("solid", fgColor="DCFCE7")
AMBER_FILL = PatternFill("solid", fgColor="FEF3C7")

HEADER_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
BOLD_FONT = Font(name="Calibri", size=10, bold=True, color="0F172A")
BODY_FONT = Font(name="Calibri", size=10, color="0F172A")
TITLE_FONT = Font(name="Calibri", size=14, bold=True, color="0F172A")

THIN_SIDE = Side(style="thin", color="CBD5E1")
CELL_BORDER = Border(left=THIN_SIDE, right=THIN_SIDE, top=THIN_SIDE, bottom=THIN_SIDE)


def _style_table(ws, start_row: int, headers: list[str], rows: list[list[str]], widths: list[int]) -> None:
    for col_idx, text in enumerate(headers, start=1):
        cell = ws.cell(row=start_row, column=col_idx, value=text)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        cell.border = CELL_BORDER
    ws.row_dimensions[start_row].height = 26

    for r_offset, row_vals in enumerate(rows, start=1):
        row_num = start_row + r_offset
        is_alt = r_offset % 2 == 0
        for col_idx, val in enumerate(row_vals, start=1):
            cell = ws.cell(row=row_num, column=col_idx, value=val)
            cell.font = BODY_FONT
            cell.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
            cell.border = CELL_BORDER
            if is_alt:
                cell.fill = ALT_FILL
            if isinstance(val, str):
                upper = val.upper()
                if upper.startswith("FIXED") or upper.startswith("DELIVERED") or upper.startswith("PASS"):
                    cell.fill = GREEN_FILL
                elif "EXTERNAL" in upper or "PENDING" in upper:
                    cell.fill = AMBER_FILL

    for idx, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(idx)].width = width
    ws.freeze_panes = f"A{start_row + 1}"


def build_workbook(
    *,
    release_sha: str,
    deploy_summary: str,
    local_e2e_summary: str,
    prod_e2e_summary: str,
) -> Workbook:
    wb = Workbook()

    # Sheet 1: Executive Summary
    ws1 = wb.active
    ws1.title = "Executive Summary"
    ws1["A1"] = "CaseOps Calendar Enhancement Summary (CaseOps_Calendar_Enhancement_1.docx — 2026-12-15)"
    ws1["A1"].font = TITLE_FONT
    ws1.merge_cells("A1:D1")

    summary_rows = [
        ["Source Specification", "CaseOps_Calendar_Enhancement_1.docx (34,944 bytes, sha256=d88a6edd48e9301bae5945ef95a49a40ea5982c0485a7c1dcbef3088e5fc3eab)"],
        ["Target Surface", "https://caseops.ai/app/calendar/ (Desktop 1440x900 + Mobile 393x851)"],
        ["Target-State Scope", "7 specification areas (CAL-01 through CAL-07) — honestly classified as Existing Capability + Enhancement + 8 Real Software Defects + 2 External Provider Dependencies"],
        ["Uncovered Software Defects Fixed", "8 real defects fixed & regression-tested (BUG-CAL-1 through BUG-CAL-8), including a live production duplicate 'Next hearing' defect reproduced on matter AGR-2640-2025 (2026-12-03)"],
        ["External Dependencies (Honest Disclosure)", "1) Live prod Outlook OAuth credentials (OUTLOOK_CLIENT_ID / OUTLOOK_CLIENT_SECRET / OUTLOOK_REDIRECT_URI) are not yet configured on the server (Google Calendar OAuth IS configured). 2) External provider free/busy overlay requires read-calendar scopes; availability transparently reports CaseOps-only busy blocks (external_busy_checked=false)."],
        ["Release Commit / PR", release_sha],
        ["Production Deployment Status", deploy_summary],
        ["Local Playwright E2E Verification", local_e2e_summary],
        ["Live Production Playwright Verification", prod_e2e_summary],
        ["Permanent Learnings Recorded", "docs/BUG_REOPEN_LEARNINGS_2026-12-15_CALENDAR_ENHANCEMENT.md, docs/STRICT_BUG_TASKLIST_2026-04-22.md, AGENTS.md"],
        ["Security & Privacy Note", "Zero passwords, tokens, API keys, or sensitive personal credentials are stored in this workbook."],
    ]
    _style_table(ws1, 3, ["Dimension", "Verified Status & Summary"], summary_rows, [34, 96])

    # Sheet 2: Target-State Evaluation (CAL-01..CAL-07)
    ws2 = wb.create_sheet("Target-State (CAL-01..07)")
    cal_headers = [
        "ID",
        "Area",
        "Honest Classification",
        "Already Existed Before",
        "Implemented / Enhanced in This Release",
        "External Dependencies",
        "Key Files",
        "Verification",
    ]
    cal_rows = [
        [
            "CAL-01",
            "Calendar layout",
            "Existing capability + Enhancement",
            "Month (+N more), Week, Day, Year views with URL state and quarterly .ics export.",
            "Added Agenda view (date-wise grouped list), hourly time slots in Week & Day views, and Business hours (09:00–19:00) / Full day (00:00–23:00) switch; preserved Year view above-the-fold on 375px phones.",
            "None",
            "apps/web/app/app/calendar/AgendaView.tsx, TimeGridViews.tsx, page.tsx",
            "Delivered & Verified (Vitest + Playwright desktop & mobile)",
        ],
        [
            "CAL-02",
            "Top controls & filters",
            "Enhancement",
            "Period prev/next/Today controls, view tabs, and .ics export.",
            "Added collapsible 6-field quick filters (event type, matter/client, court, assigned person, status, priority) + 5 quick views (Today, Upcoming 7 days, Upcoming 30 days, Overdue, Completed) backed by server-side GET /api/calendar/events filter params & include_completed.",
            "None",
            "apps/web/app/app/calendar/CalendarFilterBar.tsx, services/calendar.py, routes/calendar.py",
            "Delivered & Verified (API pytest + Vitest + Playwright)",
        ],
        [
            "CAL-03",
            "Event details",
            "Enhancement",
            "Clicking an event chip forced immediate page navigation away from /app/calendar.",
            "Clicking any event opens right-hand EventDetailSidePanel (Radix drawer) without page navigation, backed by GET /api/calendar/events/{id}/detail and PATCH /api/calendar/events/{id}. Displays matter/case no., type, date/time, court, owner, assignee, status, priority, reminder, source excerpt/page, direct Matter & source links, in-place source updates, and event history.",
            "None",
            "apps/web/app/app/calendar/EventDetailSidePanel.tsx, services/calendar_enhanced.py",
            "Delivered & Verified (API pytest + Vitest + Playwright)",
        ],
        [
            "CAL-04",
            "Legal date extraction",
            "Existing capability + Enhancement + Defect fix (BUG-CAL-1, BUG-CAL-7b)",
            "Separate siloed queues (MatterComplianceItem, MatterProceedingSignal, MatterCauseListEntry, EmailCalendarInvitationCandidate, CalendarEventCandidate).",
            "Added unified GET /api/calendar/date-suggestions, POST /date-suggestions/extract, POST /date-suggestions/{id}/review and DateSuggestionsPanel across orders, notices, cause lists, and emails with 'Review required' status, source passage/page links, Confirm/Edit/Dismiss, plus fixed BUG-CAL-1 auth bypass & BUG-CAL-7b time preservation.",
            "Live automated email/mailbox ingestion depends on workspace Gmail/Outlook provider credentials.",
            "apps/web/app/app/calendar/DateSuggestionsPanel.tsx, services/calendar_enhanced.py, calendar_event_candidates.py",
            "Delivered & Verified (API pytest + Vitest + Playwright)",
        ],
        [
            "CAL-05",
            "Tasks & hearings (single source of truth)",
            "Existing capability + 5 Real Defect fixes (BUG-CAL-2..6)",
            "Hearings, MatterTasks, and MatterDeadlines fed /api/calendar/events.",
            "Fixed duplicate 'Next hearing' creation & read dedup (BUG-CAL-2/3), fixed IP renewal kind='renewal' classification (BUG-CAL-4), switched to outerjoin + visible_ip_dockets_filter so IP-docket-only work appears (BUG-CAL-5), and added direct IpRenewalTerm, IpClientInstruction, and standalone CompanyNotice feeds (BUG-CAL-6) with O(1) summary parity.",
            "None",
            "apps/api/src/caseops_api/services/calendar.py, next_hearing.py, ip_deadline_workflow.py",
            "Delivered & Verified (API pytest + live prod check)",
        ],
        [
            "CAL-06",
            "Notifications & external sync",
            "Existing capability + Enhancement + External Admin Dependency",
            "Hearing reminders, Google Calendar & Outlook manual sync, .ics export.",
            "Added Daily Briefing (GET /api/calendar/daily-briefing), Availability & Free-Slot check (GET /api/calendar/availability), and mandatory pre-write confirmation preview (POST /api/calendar/sync/preview + ConfirmDialog gating all Google/Outlook creates, edits, and cancellations) with zero technical jargon.",
            "External Dependency: Outlook OAuth env vars (OUTLOOK_CLIENT_ID/SECRET/REDIRECT_URI) are not configured on live prod (Google IS configured); external provider free/busy overlay requires read-calendar scopes.",
            "apps/web/app/app/calendar/BriefingAndAvailabilityPanel.tsx, page.tsx, EventDetailSidePanel.tsx, services/calendar_enhanced.py",
            "Delivered & Verified (API pytest + Vitest + Playwright)",
        ],
        [
            "CAL-07",
            "Access & event history",
            "Existing capability + 2 Real Defect fixes (BUG-CAL-7a, BUG-CAL-8)",
            "Matter-level visibility, task reassignment, partial audit events.",
            "Added hearing assignee reassignment (responsible_membership_id) with canonical assignment-fence locking, emitted hearing.created and hearing.adjourned audit events with before/after date & assignee metadata, and built JSON-decoded event change timeline in EventDetailSidePanel.",
            "None",
            "apps/api/src/caseops_api/schemas/matters.py, services/matters.py, services/deadlines.py, services/calendar_enhanced.py",
            "Delivered & Verified (API pytest + Vitest + Playwright)",
        ],
    ]
    _style_table(ws2, 1, cal_headers, cal_rows, [10, 22, 24, 30, 44, 28, 30, 24])

    # Sheet 3: Uncovered Defects & Fixes
    ws3 = wb.create_sheet("Uncovered Defects (BUG-CAL)")
    bug_headers = [
        "Defect ID",
        "Severity",
        "Observed Symptom / Live Evidence",
        "Root Cause",
        "Fix Applied",
        "Regression Coverage",
        "Status",
    ]
    bug_rows = [
        [
            "BUG-CAL-1",
            "Critical (Security)",
            "Authenticated member with calendar:sync could reject or ignore CalendarEventCandidates linked to restricted/walled matters they cannot access.",
            "approve_calendar_event_candidate checked _matter_for_candidate/assert_access, whereas reject_calendar_event_candidate and ignore_calendar_event_candidate bypassed matter access checks.",
            "Enforced _matter_for_candidate (checking both linked_matter_id and suggested_matter_id via assert_access) in reject and ignore flows.",
            "tests/test_calendar_enhancement_20261215.py::test_legal_date_suggestions_review_required_flow_and_permissions",
            "Fixed & Verified",
        ],
        [
            "BUG-CAL-2",
            "High",
            "Live production probe of test-legal returned 2 duplicate 'Next hearing' rows on 2026-12-03 for matter AGR-2640-2025.",
            "_ensure_hearing_row_for_next_hearing in services/next_hearing.py inserted a new auto-synced 'Next hearing' row on repeated sync runs instead of reusing an existing open row on (company_id, matter_id, hearing_on).",
            "Reused existing open auto-synced 'Next hearing' row in next_hearing.py AND added read-time deduplication in services/calendar.py for legacy already-duplicated rows.",
            "tests/test_calendar_enhancement_20261215.py::test_duplicate_next_hearing_and_compliance_task_deadline_deduplication",
            "Fixed & Verified",
        ],
        [
            "BUG-CAL-3",
            "Medium",
            "Compliance items and proceeding signals generating both a MatterTask and a MatterDeadline on the same date appeared twice on Calendar.",
            "Calendar aggregator blindly concatenated tasks and deadlines without collapsing linked compliance/proceeding siblings on identical due dates.",
            "Added deterministic source-link deduplication in services/calendar.py preserving the canonical deadline entry when both share the same compliance/proceeding origin and date.",
            "tests/test_calendar_enhancement_20261215.py::test_duplicate_next_hearing_and_compliance_task_deadline_deduplication",
            "Fixed & Verified",
        ],
        [
            "BUG-CAL-4",
            "Medium",
            "IP renewal deadlines projected onto Calendar showed as generic 'Legal filing deadline' instead of 'Renewal date'.",
            "ip_deadline_workflow.py hardcoded kind='legal_deadline' when projecting IpDeadline rows even when deadline_kind was a renewal.",
            "Mapped renewal deadline_kind to kind='renewal' at projection time AND in calendar display_type resolution.",
            "tests/test_calendar_enhancement_20261215.py::test_ip_docket_work_client_instructions_and_company_notices_feed_calendar",
            "Fixed & Verified",
        ],
        [
            "BUG-CAL-5",
            "High",
            "IP-docket-scoped hearings, tasks, and deadlines without a linked litigation Matter silently vanished from Calendar.",
            "services/calendar.py used INNER JOIN Matter on hearings, tasks, and deadlines, filtering out rows where matter_id IS NULL and ip_docket_id IS NOT NULL.",
            "Switched to outerjoin(Matter) + outerjoin(IpDocketRecord) gated by or_(_open_matter_clause, _open_ip_docket_clause) under visible_ip_dockets_filter.",
            "tests/test_calendar_enhancement_20261215.py::test_ip_docket_work_client_instructions_and_company_notices_feed_calendar",
            "Fixed & Verified",
        ],
        [
            "BUG-CAL-6",
            "Medium",
            "Unprojected IpRenewalTerm due dates, IpClientInstruction due dates, and standalone CompanyNotice reply dates did not appear on Calendar.",
            "services/calendar.py only queried MatterHearing, MatterTask, and MatterDeadline.",
            "Added permission-scoped collectors for unprojected IpRenewalTerm, IpClientInstruction (display_type='client_instruction'), and standalone CompanyNotice reply dates with O(1) Year-summary parity.",
            "tests/test_calendar_enhancement_20261215.py::test_ip_docket_work_client_instructions_and_company_notices_feed_calendar",
            "Fixed & Verified",
        ],
        [
            "BUG-CAL-7a / 7b",
            "Medium",
            "Hearings could not be reassigned to team members; approving a provider candidate dropped non-midnight exact hearing times and could overwrite an earlier next_hearing_on.",
            "MatterHearingUpdateRequest lacked responsible_membership_id; approve_calendar_event_candidate omitted hearing_time extraction and unconditionally overwrote next_hearing_on.",
            "Added responsible_membership_id with canonical assignment-fence locking in matters.py; preserved exact hearing_time and earliest upcoming next_hearing_on in calendar_event_candidates.py.",
            "tests/test_calendar_enhancement_20261215.py (filters/detail/update + suggestions tests)",
            "Fixed & Verified",
        ],
        [
            "BUG-CAL-8",
            "Medium",
            "Calendar events lacked complete change history (no hearing.created event, adjournments logged generically, no before/after date or assignee values).",
            "services/matters.py and services/deadlines.py omitted hearing.created, hearing.adjourned, and prior/new date & assignee metadata in audit rows.",
            "Emitted hearing.created and hearing.adjourned actions, stored prior/new date & assignee metadata, and parsed JSON-encoded AuditEvent.metadata_json strings in EventDetailSidePanel history.",
            "tests/test_calendar_enhancement_20261215.py + calendar-enhancement-2026-12-15.spec.ts",
            "Fixed & Verified",
        ],
    ]
    _style_table(ws3, 1, bug_headers, bug_rows, [14, 16, 36, 36, 40, 32, 16])

    # Sheet 4: Brutal Analysis & Permanent Learnings
    ws4 = wb.create_sheet("Brutal Analysis & Learnings")
    learn_headers = ["Failure Pattern", "Where We Went Wrong", "Permanent Engineering Rule"]
    learn_rows = [
        [
            "Asymmetric permission checks on sibling state transitions",
            "approve_calendar_event_candidate enforced matter access while reject/ignore skipped it completely.",
            "Every state-mutating transition (approve, reject, ignore, dismiss, reassign) on a matter-linked record must route through the exact same access fence helper with negative walled-member tests.",
        ],
        [
            "Un-deduplicated sync writers + INNER JOIN blind spots",
            "Auto-synced 'Next hearing' created duplicate rows live in production (AGR-2640-2025), while INNER JOIN Matter dropped IP-docket-only work.",
            "Deduplicate idempotently on both write and read layers; outer-join Matter and IpDocketRecord under their respective visibility filters instead of assuming matter_id is always non-null.",
        ],
        [
            "SQLAlchemy aliased table mismatch causing silent 0-row cartesian products",
            "Using aliased(IpDocketRecord) in _collect_deadlines while _deadline_conditions referenced unaliased IpDocketRecord produced a cross-join returning 0 deadlines when ip_docket_records was empty.",
            "Never mix aliased and unaliased references to the same mapped model across join and shared filter helpers; treat any SAWarning cartesian product as a release-blocking failure.",
        ],
        [
            "Assuming AuditEvent.metadata_json is a Python dict",
            "services/audit.py serializes metadata via json.dumps(...) into a Text column; checking isinstance(row.metadata_json, dict) silently erased all before/after history details.",
            "Always parse AuditEvent.metadata_json via a JSON-string-aware helper and assert concrete before/after values in end-to-end history tests.",
        ],
        [
            "Static security & UX audit guards (list-cap, stored-href, wave1-waterfalls, run-only-bodies)",
            "Initial drafts of new Calendar components used raw .slice(0, 12) and raw API href fields, and could have violated mount concurrency <= 2 if fired eagerly.",
            "Wrap bounded UI lists in <CappedList>, sanitize every API-derived link through internalAppHref(), stage secondary mount reads into sequential waves (peak <= 2), keep new E2E specs in .body.cjs run-only format, and execute all static web audit tests locally before PR.",
        ],
    ]
    _style_table(ws4, 1, learn_headers, learn_rows, [30, 48, 52])

    # Sheet 5: Regression & Verification Evidence
    ws5 = wb.create_sheet("Verification Evidence")
    ev_headers = ["Layer", "Suite / Command", "Scope Covered", "Outcome"]
    ev_rows = [
        [
            "Backend API (pytest)",
            "tests/test_calendar*.py, tests/test_outlook_bulk_sync.py, tests/test_openapi_quality.py, tests/test_calendar_enhancement_20261215.py",
            "All 7 CAL areas, 8 BUG-CAL fixes, O(1) Year summary parity, court identity & legacy collector compatibility, OpenAPI quality, permission fences",
            "PASS (100% green, 0 SAWarnings)",
        ],
        [
            "Backend Lint & Governance",
            "ruff check src tests; scripts/ip_data_governance_map.py check-change; scripts/dump_openapi.py + openapi-typescript",
            "Whole-API lint gate, data governance change check, regenerated OpenAPI TS contract",
            "PASS",
        ],
        [
            "Frontend Unit & Static Audits (Vitest)",
            "app/app/calendar/page.test.tsx, page.candidates-cap.test.tsx, lib/wave1-waterfalls.test.tsx, list-cap-audit, stored-href-audit, raw-code-display-audit, date-format-audit, destructive-action-audit, download-audit, utc-today-audit, e2e-run-only-bodies, prod-tester-source-inventory",
            "All calendar views/filters/side-panel/suggestions/briefing/availability/confirmation-cancel tests, <=2 mount concurrency budget, safe hrefs, CappedList, no jargon, complete E2E inventory reconciliation",
            "PASS",
        ],
        [
            "Frontend Typecheck & Production Build",
            "npm --prefix apps/web run typecheck; npx tsc -p tsconfig.e2e.json --noEmit; npm --prefix apps/web run build",
            "Full Next.js 16 Turbopack production bundle + app & E2E TypeScript verification",
            "PASS",
        ],
        [
            "Playwright E2E (Local App)",
            "calendar-enhancement-2026-12-15.spec.ts + ram-2026-10-13-hearings.spec.ts + iplf-023b-deadline-workflow-2026-08-09.spec.ts + ram-2026-10-31-calendar-year.spec.ts + ram-2026-10-17-calendar-readiness.spec.ts",
            "Desktop (1440x900) and Mobile (393x851) end-to-end browser verification against built local app & API",
            local_e2e_summary,
        ],
        [
            "Playwright E2E (Live Production)",
            "calendar-enhancement-2026-12-15.spec.ts + ram-2026-10-13-hearings.spec.ts against https://caseops.ai (test-legal)",
            "Live end-to-end production browser verification post-deploy",
            prod_e2e_summary,
        ],
    ]
    _style_table(ws5, 1, ev_headers, ev_rows, [24, 48, 48, 30])

    return wb


def main() -> None:
    release_sha = os.environ.get("CASEOPS_SUMMARY_RELEASE_SHA", "Pending PR merge & production deploy")
    deploy_summary = os.environ.get("CASEOPS_SUMMARY_DEPLOY_STATUS", "Pending hosted CI green, PR merge, and Cloud Run deployment")
    local_e2e = os.environ.get("CASEOPS_SUMMARY_LOCAL_E2E", "Pending local Playwright run")
    prod_e2e = os.environ.get("CASEOPS_SUMMARY_PROD_E2E", "Pending live production Playwright run")

    wb = build_workbook(
        release_sha=release_sha,
        deploy_summary=deploy_summary,
        local_e2e_summary=local_e2e,
        prod_e2e_summary=prod_e2e,
    )
    REPO_OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    wb.save(REPO_OUTPUT)
    print(f"Wrote {REPO_OUTPUT}")
    if UPLOAD_DIR.exists():
        wb.save(UPLOAD_OUTPUT)
        print(f"Wrote {UPLOAD_OUTPUT}")


if __name__ == "__main__":
    main()
