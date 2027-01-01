"""Retain bounded, privacy-minimized native Playwright release evidence."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = Path("test-results/prod-native-evidence")
LIMIT = 64 * 1024 * 1024
SHA = re.compile(r"[a-f0-9]{40}")
INVOCATION = re.compile(r"[a-z][a-z0-9-]{0,63}")
OUTPUT_VARIABLES = (
    "PLAYWRIGHT_JSON_OUTPUT_FILE",
    "PLAYWRIGHT_JSON_OUTPUT_DIR",
    "PLAYWRIGHT_JSON_OUTPUT_NAME",
    "PLAYWRIGHT_JUNIT_OUTPUT_FILE",
    "PLAYWRIGHT_JUNIT_OUTPUT_DIR",
    "PLAYWRIGHT_JUNIT_OUTPUT_NAME",
)
REPORT_FILES = {
    "invocation.json",
    "discovery.json",
    "results.json",
    "results.xml",
    "native-discovery.json",
    "native-results.json",
    "native-results.xml",
    "progress.jsonl",
}
REPORTER = "./scripts/prod_playwright_reporter.cjs"
APP_PROJECT_PARTITIONS = {
    "ci-app-chromium-1": "app-chromium",
    "ci-app-chromium-2": "app-chromium",
    "ci-app-chromium-3": "app-chromium",
    "ci-app-mobile": "app-mobile",
}
# app-chromium runs as three contiguous file-name ranges of its canonical
# alphabetical order. Run 46816549579 spent 40.3 minutes in 197 files; these
# bounds split it 13.3 / 13.0 / 14.0. In this order the shards must concatenate
# to the whole canonical project, so a file outside every range cannot pass.
APP_FILE_RANGES = {
    "ci-app-chromium-1": (None, "public-content.spec.ts"),
    "ci-app-chromium-2": ("public-content.spec.ts", "ram-2026-10-15-ip-controls.spec.ts"),
    "ci-app-chromium-3": ("ram-2026-10-15-ip-controls.spec.ts", None),
}
APP_TEST_DIR = Path("tests/e2e")
APP_PROJECT_COUNTS = {"app-chromium": 950, "app-mobile": 98}
APP_BASE_PROJECT_COUNTS = {"app-chromium": 933, "app-mobile": 88}
COMPACT_MATTER_FILE = "matter-compact-cards.spec.ts"
COMPACT_MATTER_SUITE = "BUG-016 compact Matter cards"
COMPACT_MATTER_TITLES = {
    "app-chromium": "populated counsel and bench disclosures",
    "app-mobile": "[mobile] populated counsel and bench disclosures",
}
MOTOR_STATUTE_FILE = "ram-2026-09-07-statute-source-data.spec.ts"
MOTOR_STATUTE_TITLE_PREFIX = "BUG-018 Motor Vehicles source records "
MOTOR_STATUTE_RANGES = ("1-40", "41-80", "81-120", "121-160", "161-200", "201-240", "241-259")
NOV14_REFERENCE_FILE = "ram-2026-11-14-prod.spec.ts"
NOV14_DRAFT_FILE = "draft-quality20261114.spec.ts"
NOV15_DRAFT_FILE = "drafting-formats20261115.spec.ts"
NOV15_APP_CASES = (
    ("app-chromium", NOV15_DRAFT_FILE,
     "Draft formats 2026-11-15 desktop: guided deed choice, version history and exact downloads"),
    ("app-mobile", NOV15_DRAFT_FILE,
     "Draft formats 2026-11-15 [mobile] phone: "
     "guided deed choice, version history and exact downloads"),
)
NOV14_APP_CASES = (
    ("app-chromium", NOV14_REFERENCE_FILE,
     "IP India content and form references /app/ip/registry desktop"),
    ("app-chromium", NOV14_REFERENCE_FILE,
     "IP India content and form references /app/ip/patents desktop"),
    ("app-chromium", NOV14_DRAFT_FILE,
     "Draft quality 2026-11-14 desktop: generated findings survive correction and reload"),
    ("app-mobile", NOV14_REFERENCE_FILE,
     "[mobile] IP India content and form references /app/ip/registry phone"),
    ("app-mobile", NOV14_REFERENCE_FILE,
     "[mobile] IP India content and form references /app/ip/patents phone"),
    ("app-mobile", NOV14_DRAFT_FILE,
     "Draft quality 2026-11-14 [mobile] phone: generated findings survive correction and reload"),
)
BATCH5_CONTRACT_VERSION = 1
BATCH5_FILES = tuple(
    f"ram-2026-11-11-{name}.spec.ts" for name in ("statutes", "drafting", "contracts", "bugs")
)
BATCH5_PROJECTS = {"batch5-desktop": "batch5-prod-chromium", "batch5-mobile": "batch5-prod-mobile"}
BATCH5_PROOF_HELPERS = (
    "tests/e2e/support/draft_pdf_production_policy_20261111.ts",
    "tests/e2e/support/draft_pdf_production_20261111.ts",
    "tests/e2e/support/draft_pdf_render_proof_20261111.ts",
    "tests/e2e/support/draft_pdf_oracle_20261111.ts",
    "tests/e2e/support/bugs5_contract_reported_20261111.ts",
)
REPORTED_DRAFT_ANNOTATION = "caseops-b5-reported-draft"
REPORTED_DRAFT_PROOF = {
    "schema_version": 1,
    "status": "READ_ONLY_PARITY_VERIFIED",
    "matter_id": "7771c86f-a6d6-442f-a675-4be40622dc05",
    "draft_id": "3e81e0ec-e193-4be1-9f3f-b5fee1dcb4f5",
    "version_id": "cc114a40-7bb5-422d-9499-988b69c0f4d4",
    "body_sha256": "71cf6b959c63e107c46d84b93e736ed8f98418e95fbbf892dd6614490bf1f074",
    "unchanged": True,
    "attempted_mutations": 0,
}
BATCH5_MOVED_CASES = (
    ("ram-2026-11-07-contracts.spec.ts", "AI-CON-01 table-cell tracked changes retain source bytes and survive workspace reload"),
    ("ram-2026-11-07-teams.spec.ts", "AI-TEAM-01 membership and audited lead changes persist after reload"),
)
# Keep the observed774 app and423 production baselines separate from additions.
# Reviewed declarations must match fresh native collection before acceptance.
BATCH5_CASE_COUNTS = {
    "ram-2026-11-11-statutes.spec.ts": (1, 1),
    "ram-2026-11-11-drafting.spec.ts": (1, 1),
    "ram-2026-11-11-contracts.spec.ts": (1, 1),
    "ram-2026-11-11-bugs.spec.ts": (2, 2),
}
BATCH5_PROOF_SCOPES = {
    "ram-2026-11-11-statutes.spec.ts": "workflow-outcome",
    "ram-2026-11-11-contracts.spec.ts": "workflow-outcome",
    "ram-2026-11-11-drafting.spec.ts": "retained-readonly",
    "ram-2026-11-11-bugs.spec.ts": "preview-no-paid-guard",
}
BATCH5_CASE_PROOF_SCOPES = {
    "ram-2026-11-11-bugs.spec.ts": {
        "BUG-003 communications resolved preview and missing-value guard desktop":
        "preview-no-paid-guard",
        "[mobile] BUG-003 communications resolved preview and missing-value guard phone":
        "preview-no-paid-guard",
        ("B5-013/014 assistant factual citation, legal abstention "
         "and research mode navigation desktop"): "assistant-research-no-paid-guard",
        ("[mobile] B5-013/014 assistant factual citation, legal abstention "
         "and research mode navigation phone"): "assistant-research-no-paid-guard",
    },
}
# November 24 workbook journeys (rows 1-6), pinned by exact identity.
NOV24_FILE = "ram-2026-11-24-bugs.spec.ts"
NOV25_STATUTES_FILE = "nova-2026-11-25-statutes.spec.ts"
NOV25_CLIENTS_FILE = "nova-2026-11-25-client-links.spec.ts"
NOV25_ASSISTANT_FILE = "nova-2026-11-25-ask-workspace.spec.ts"
# Uday workbook 29 Nov 2026 journeys and the High Court directory, pinned by exact identity.
UDAY_NOV29_BUGS_FILE = "uday-2026-11-29-bugs.spec.ts"
UDAY_NOV29_GUIDE_FILE = "uday-2026-11-29-guide.spec.ts"
UDAY_NOV29_FIELDS_FILE = "uday-2026-11-29-api-only-fields.spec.ts"
UDAY_NOV29_DESKTOP_CASES = (
    (UDAY_NOV29_FIELDS_FILE, "client PAN and GSTIN set at create and edit survive a reload"),
    (UDAY_NOV29_FIELDS_FILE,
     "contract value and status edited on the detail page show in the contracts list"),
    (UDAY_NOV29_FIELDS_FILE,
     "tenant playbook dropdown explains an empty list, and a playbook created in the UI "
     "appears"),
    (UDAY_NOV29_BUGS_FILE,
     "row 2: a Rejected intake does not offer Promote to matter, other statuses keep it"),
    (UDAY_NOV29_BUGS_FILE,
     "row 3: tags are created on a matter and filter the Matters list by one or more tags"),
    (UDAY_NOV29_BUGS_FILE,
     "row 4: a claim is added in Edit Matter and shows in the portfolio, header, overview "
     "and claim filters"),
    (UDAY_NOV29_GUIDE_FILE, "sidebar User guide opens the guide inside the workspace on a desktop"),
    (UDAY_NOV29_GUIDE_FILE,
     "signed out, /app/guide asks for sign-in and the public /guide keeps its marketing shell"),
)
UDAY_NOV29_MOBILE_CASES = (
    (UDAY_NOV29_FIELDS_FILE, "[mobile] identity and commercial editors fit a phone"),
    (UDAY_NOV29_BUGS_FILE, "[mobile] row 4: the claim and tag controls fit a phone screen"),
    (UDAY_NOV29_GUIDE_FILE,
     "[mobile] drawer User guide opens the guide inside the workspace on a phone"),
)
HIGH_COURTS_PUBLIC_CASES = (
    ("public-content.spec.ts", "Public landing page and user guide",
     "High Court directory lists all 25 courts with structured data and no overflow at "
     "1440px and 390px"),
    ("public-content.spec.ts", "Public landing page and user guide",
     "/resources/legal-software-indian-high-courts has no dead internal links or fragments"),
)
# November 26 workbook BUG-001 research answer layout geometry.
NOV26_LAYOUT_FILE = "research-answer-layout-2026-11-26.spec.ts"
# November 26 workbook BUG-002/003/004 research focus, timing and guidance.
NOV26_RESEARCH_FILE = "research-answer-2026-11-26.spec.ts"
NOV27_OCR_FILE = "ram-2026-11-27-ocr-images.spec.ts"
NOV27_BENCH_STATUTES_FILE = "bugs7-2026-11-27-bench-statutes.spec.ts"
# November 27 workbook Case Tracking rows 6 and 10 (read-only as test-legal).
NOV27_TRACKING_FILE = "ram-2026-11-27-case-tracking.spec.ts"
# November 27 workbook rows 2-3: matter notice form validation.
NOV27_NOTICE_FILE = "notice-validation-2026-11-27.spec.ts"
# November 27 workbook ENH-001 (branded, verifiable billing PDFs).
NOV27_INVOICE_FILE = "ram-2026-11-27-invoice-branding.spec.ts"
# November 27 workbook rows 5, 7, 8, 9 (nova-legal report; production as test-legal).
NOV27_MATTER_FILE = "nova-2026-11-27-matter.spec.ts"
# November 27 workbook BUG-003 (test-legal): KYC documents are uploaded files.
NOV27_KYC_FILE = "ram-2026-11-27-kyc-documents.spec.ts"
# Ram workbook 2 Dec 2026 (test-legal), pinned by exact identity.
RAM_DEC02_OCR_FILE = "ram-2026-12-02-ocr-tables.spec.ts"
RAM_DEC02_ASK_FILE = "ram-2026-12-02-ask-workspace-modules.spec.ts"
RAM_DEC02_CAUSE_LIST_FILE = "ram-2026-12-02-cause-list.spec.ts"
RAM_DEC02_INVOICE_FILE = "ram-2026-12-02-invoice-view.spec.ts"
RAM_DEC02_ASSISTANT_FILE = "ram-2026-12-02-assistant-conversations.spec.ts"
# Production-only: it skips against a local app (an App expected skip below).
RAM_DEC02_PRODUCTION_ONLY_CASE = (
    RAM_DEC02_CAUSE_LIST_FILE,
    "BUG-004 production: the tester's own matter 9587 shows its recorded court number and "
    "lawyer on 01-12-2026",
)
RAM_DEC02_DESKTOP_CASES = (
    (RAM_DEC02_OCR_FILE,
     "BUG-001 OCR tables render as tables in OCR, translation and the translated PDF, never "
     "as tags"),
    (RAM_DEC02_ASK_FILE,
     "BUG-003 Ask Workspace answers the recorded litigation strategy and billing from the "
     "cited Matter tabs"),
    (RAM_DEC02_CAUSE_LIST_FILE,
     "BUG-004 the cause list prints the matter's court number and responsible lawyer, and "
     "edits stay on the list"),
    RAM_DEC02_PRODUCTION_ONLY_CASE,
    (RAM_DEC02_INVOICE_FILE,
     "Bug-005 View opens the invoice in the app before download, and Download saves the "
     "viewed PDF"),
    (RAM_DEC02_ASSISTANT_FILE,
     "Bug-006 conversations download as readable PDF/TXT, all are reachable, and delete "
     "removes and resets"),
)
RAM_DEC02_MOBILE_CASES = (
    (RAM_DEC02_INVOICE_FILE,
     "Bug-005 [mobile] View opens the invoice on a phone without sideways scroll"),
)
# Aishwarya workbook 3 Dec 2026 (reported in nova-legal; production runs as the
# test-legal tester), pinned by exact identity: one desktop and one phone case per row.
NOVA_DEC03_HEARINGS_FILE = "aishwarya-2026-12-03-hearings-past-listing.spec.ts"
NOVA_DEC03_ASSISTANT_FILE = "aishwarya-2026-12-03-assistant-composer.spec.ts"
NOVA_DEC03_TEAMS_FILE = "aishwarya-2026-12-03-team-delete-confirm.spec.ts"
NOVA_DEC03_INDIA_CODE_FILE = "aishwarya-2026-12-03-india-code-link.spec.ts"
NOVA_DEC03_COURT_FILE = "aishwarya-2026-12-03-court-source.spec.ts"
NOVA_DEC03_DOCUMENT_FILE = "aishwarya-2026-12-03-document-delete.spec.ts"
NOVA_DEC03_DESKTOP_CASES = (
    (NOVA_DEC03_ASSISTANT_FILE,
     "row 1: reopened conversation shows the latest message and a reachable question box"),
    (NOVA_DEC03_HEARINGS_FILE, "row 2: one Past listing date section, each matter once"),
    (NOVA_DEC03_TEAMS_FILE,
     "row 3: deleting a team with members asks first, Cancel keeps it, Delete removes it"),
    (NOVA_DEC03_INDIA_CODE_FILE,
     "row 4: the Statutes India Code link opens the migrated Act, and section sources never "
     "use the retired host"),
    (NOVA_DEC03_COURT_FILE,
     "row 5: a court case's Source document opens that judgment in the viewer, not a court "
     "profile"),
    (NOVA_DEC03_DOCUMENT_FILE,
     "row 6: an admin deletes a wrongly uploaded document after reviewing its dependencies; "
     "Roles lists documents:delete"),
)
NOVA_DEC03_MOBILE_CASES = (
    (NOVA_DEC03_ASSISTANT_FILE,
     "row 1 [mobile]: reopened conversation shows the latest message and a reachable question "
     "box on a phone"),
    (NOVA_DEC03_HEARINGS_FILE,
     "row 2 [mobile]: one Past listing date section, each matter once on a phone"),
    (NOVA_DEC03_TEAMS_FILE, "row 3 [mobile]: the team delete confirmation works on a phone"),
    (NOVA_DEC03_INDIA_CODE_FILE,
     "row 4 [mobile]: the India Code link and section sources work on a phone"),
    (NOVA_DEC03_COURT_FILE,
     "row 5 [mobile]: the judgment opens readably on a phone without sideways scroll"),
    (NOVA_DEC03_DOCUMENT_FILE,
     "row 6 [mobile]: document delete and the Roles permission work on a phone"),
)
# UX rework Phase 1, 4 Dec 2026: loopback browser proof for the hearing-day and
# calendar-sync defects. Local-only cases; no production role runs them.
UX_DEC04_FILE = "ux-rework-2026-12-04-hearings.spec.ts"
UX_DEC04_DESKTOP_CASES = (
    (UX_DEC04_FILE,
     "UX-P1 [local-only] a hearing entered with only a date shows no time of day, "
     "and a recorded time is shown as recorded"),
    (UX_DEC04_FILE,
     "UX-P1 [local-only] a Google Calendar record shows under Google Calendar in "
     "words, never under Sync to Outlook"),
    (UX_DEC04_FILE,
     "UX-P1 [local-only] Sync to Outlook works while Outlook is connected and is "
     "replaced by Connect once it is disconnected"),
)
UX_DEC04_MOBILE_CASES = (
    (UX_DEC04_FILE,
     "UX-P1 [mobile] [local-only] the hearing day and the calendar line fit a phone "
     "without sideways scroll"),
)
# UX rework Phase 2, 5 Dec 2026: loopback browser proof for the regrouped sidebar,
# the landing page and the search box. Local-only cases; no production role runs them.
UX_DEC05_FILE = "ux-rework-2026-12-05-navigation.spec.ts"
UX_DEC05_DESKTOP_CASES = (
    (UX_DEC05_FILE,
     "[local-only] the sidebar shows the daily links and keeps every other page one group away"),
    (UX_DEC05_FILE,
     "[local-only] a group opened for the current page closes again on leaving, unless the person opened it"),
    (UX_DEC05_FILE,
     "[local-only] the landing page leads with the work waiting and the user menu holds the personal pages"),
    (UX_DEC05_FILE,
     "[local-only] the search box finds a page, a matter and a client, and Enter still opens Research"),
    (UX_DEC05_FILE,
     "[local-only] the search box never shows a matter the person is walled from"),
)
UX_DEC05_MOBILE_CASES = (
    (UX_DEC05_FILE,
     "[mobile][local-only] the phone drawer shows the daily links, opens a group, and search fits the screen"),
)
# UX rework: Phase 3 (5 Dec 2026): matter tabs, overview order and the phone header.
# Local-only cases; no production role runs them.
UX_DEC05B_FILE = "ux-rework-2026-12-05-matter.spec.ts"
UX_DEC05B_DESKTOP_CASES = (
    (UX_DEC05B_FILE,
     "[local-only] a matter shows six tabs and More on one row at 1024 px, and the rest are one click away"),
    (UX_DEC05B_FILE,
     "[local-only] every earlier matter tab address still opens its page and marks its tab"),
    (UX_DEC05B_FILE,
     "[local-only] the overview and the Hearings tab put the working cards first"),
)
UX_DEC05B_MOBILE_CASES = (
    (UX_DEC05B_FILE,
     "[mobile][local-only] on a phone the matter facts are one compact card and no tab is off screen"),
)
# UX rework: Phase 4 (5 Dec 2026): the short New matter form, the Cause list on arrival, tax rates as percentages and the one-click assistant start.
# Local-only cases; no production role runs them.
UX_DEC05C_FILE = "ux-rework-2026-12-05-forms.spec.ts"
UX_DEC05C_DESKTOP_CASES = (
    (UX_DEC05C_FILE,
     "[local-only] New matter is created from the short form, and the optional fields under More details are saved"),
    (UX_DEC05C_FILE,
     "[local-only] the Cause list opens with tomorrow's list already shown"),
    (UX_DEC05C_FILE,
     "[local-only] Admin matter billing takes tax rates as percentages and stores them unchanged"),
    (UX_DEC05C_FILE,
     "[local-only] Ask Workspace starts over the whole workspace in one click"),
)
UX_DEC05C_MOBILE_CASES = (
    (UX_DEC05C_FILE,
     "[mobile][local-only] New matter on a phone: the short form fits and More details opens in place"),
)
# UX rework: Phases 5 and 6 (5 Dec 2026): first steps on an empty workspace, sign-in wording and accessibility of the changed surfaces.
# Local-only cases; no production role runs them.
UX_DEC05D_FILE = "ux-rework-2026-12-05-first-run.spec.ts"
UX_DEC05D_DESKTOP_CASES = (
    (UX_DEC05D_FILE,
     "[local-only] a new workspace lands on three first steps and reaches its first matter in one click"),
    (UX_DEC05D_FILE,
     "[local-only] sign-in asks for the work email first and for a workspace address, in plain words"),
    (UX_DEC05D_FILE,
     "[local-only] the surfaces this rework changed have no serious accessibility violation, with their menus open"),
)
UX_DEC05D_MOBILE_CASES = (
    (UX_DEC05D_FILE,
     "[mobile][local-only] on a phone the first steps, the drawer and a matter have no serious accessibility violation"),
)
# UX rework: the owner-approved follow-ups: a wall also hides the client, Earlier conversations, the Filters button, the New matter search action, Matter actions, and the Admin pages
# Local-only cases; no production role runs them.
UX_DEC05E_FILE = "ux-rework-2026-12-05-followups.spec.ts"
UX_DEC05E_DESKTOP_CASES = (
    (UX_DEC05E_FILE,
     "[local-only] an ethical wall also keeps the client from the walled colleague, on Clients, in search and by address"),
    (UX_DEC05E_FILE,
     "[local-only] Ask Workspace keeps a cleared conversation under Earlier conversations, and it opens to read only"),
    (UX_DEC05E_FILE,
     "[local-only] on a tablet the Matters and Notices filters open from a Filters button, and a laptop is unchanged"),
    (UX_DEC05E_FILE,
     "[local-only] the search box offers New matter and opens the form, also from the Matters page itself"),
    (UX_DEC05E_FILE,
     "[local-only] Dispose matter and Reopen matter are in Matter actions on every matter page, not on the summary card"),
    (UX_DEC05E_FILE,
     "[local-only] Admin opens on people, roles and teams, and audit export, storage and readiness have pages of their own"),
    (UX_DEC05E_FILE,
     "[local-only] a page opened by a link is on screen only once its title has arrived, and its head is never shown in part"),
)
UX_DEC05E_MOBILE_CASES = (
    (UX_DEC05E_FILE,
     "[mobile][local-only] on a phone the matter list comes first and Filters opens above it"),
)
# UX rework follow-up (5 Dec 2026): the text contrast of every kind of notice (toast)
# and its keyboard focus outline. Local-only desktop cases; no production role runs them.
UX_DEC05F_FILE = "ux-rework-2026-12-05-toast-contrast.spec.ts"
UX_DEC05F_DESKTOP_CASES = (
    (UX_DEC05F_FILE,
     "[local-only] every kind of notice keeps its text at 4.5:1 or better, the coloured kinds on house colours"),
    (UX_DEC05F_FILE,
     "[local-only] a notice, its close button and its action button show the house focus outline from the keyboard"),
)
# UX rework: the closing items: notices in search and the New notice action, the Filters button on Hearings and Intake, one-button empty states, and the latest-documents card
# Local-only cases; no production role runs them.
UX_DEC06_FILE = "ux-rework-2026-12-06-closing.spec.ts"
UX_DEC06_DESKTOP_CASES = (
    (UX_DEC06_FILE,
     "[local-only] the search box finds a notice and opens the Notices page on it, and offers New notice"),
    (UX_DEC06_FILE,
     "[local-only] on a tablet the Hearings date filter and the Intake tiles open from a Filters button"),
    (UX_DEC06_FILE,
     "[local-only] an empty page says what appears there and gives one button to add the first one"),
    (UX_DEC06_FILE,
     "[local-only] the matter Overview shows the three latest documents and opens one"),
)
UX_DEC06_MOBILE_CASES = (
    (UX_DEC06_FILE,
     "[mobile][local-only] on a phone the Hearings and Intake filters are behind Filters and nothing runs off the screen"),
)
# Bugs (6) workbook + Outside Counsel, Team Management & Shepard's Citation Rules (10 Dec 2026).
BUGS6_DEC10_CORE_FILE = "bugs6-2026-12-10-core-workflows.spec.ts"
BUGS6_DEC10_MODULES_FILE = "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts"
BUGS6_DEC10_OC_TEAMS_FILE = "bugs6-2026-12-10-oc-and-teams.spec.ts"
BUGS6_DEC10_DESKTOP_CASES = (
    (BUGS6_DEC10_CORE_FILE,
     "Cause list court filters, merged court-item edit, employee dropdown, and DD-MM-YYYY preview"),
    (BUGS6_DEC10_CORE_FILE,
     "Matters portfolio 47 tags dropdown, removed bulk-tag bar, New matter validation, multi-select tags, and Edit-only tag management"),
    (BUGS6_DEC10_CORE_FILE,
     "Bulk upload and bulk update templates include Tags column and auto-conflict hold workflow"),
    (BUGS6_DEC10_CORE_FILE,
     "Clients KYC Verification required default, unverified client linking, and Add/Edit Client validation"),
    (BUGS6_DEC10_CORE_FILE,
     "Portfolio independent 5-row hidden scrollbars and clickable summary cards with idle over 30d filter"),
    (BUGS6_DEC10_CORE_FILE,
     "Matter overview Last Court Order source, centered Run check, Upcoming/Completed hearing split, Edit/Complete hearing, Provenance, Reminders, Court order validation, Proceeding Intelligence, Save Note toast, and Compliance Review sync"),
    (BUGS6_DEC10_CORE_FILE,
     "Tasks Edit/Delete/Reassign and Notices parity, 3-row hidden scroll, and Manage notice and links edit modal"),
    (BUGS6_DEC10_CORE_FILE,
     "Documents mandatory upload fields, File Q&A full-width without chunk/score badges, AI Recommendations active state, Strategy title validation, and Communications descending order, Edit/Delete, and Compose attachment and email validation"),
    (BUGS6_DEC10_MODULES_FILE,
     "Contracts validation, no internal model names, Playbook rules severity sort, Edit, and Clause Type select, Obligation priority and Edit, Term Suggestion full Edit, and Clauses hidden scroll"),
    (BUGS6_DEC10_MODULES_FILE,
     "Courts details performance and judges search, Case Tracking without Court Support Matrix, Ask Workspace search and hidden scroll without model names, and Global Search direct module navigation"),
    (BUGS6_DEC10_MODULES_FILE,
     "Billing profile validation, individual rate rules CRUD, Usage Report 7-row hidden scrollbars, no Public Pricing button, Inbound Email alias management, and Workspace registration Email OTP step"),
    (BUGS6_DEC10_MODULES_FILE,
     "Drafting dynamic template prefill and validation, Compare Revision internal scroll, Pre-filing Checklist save persistence, High Court profile filtering and regeneration, Predictive Intelligence Regenerate and Matter Risk Context, and Knowledge Graph visual SVG canvas"),
    (BUGS6_DEC10_OC_TEAMS_FILE,
     "Outside Counsel Enhancement multi-task portal invite, permission guard, OC portal multi-file upload, single-use replace, Submit for Review, Matter Documents label, Request Changes v2, Approve, and exact task dashboard counts"),
    (BUGS6_DEC10_OC_TEAMS_FILE,
     "Outside Counsel Invoice Pending Claims to Issue, Approved Spend, Partial and Final Payments, Reject/Void/Revise, and Draft Invoice Edit lock after issuance"),
    (BUGS6_DEC10_OC_TEAMS_FILE,
     "Team Management delegated Team Leader member controls, privilege boundaries, automatic matter access inheritance, and safe removal preserving direct/other-team access"),
)
BUGS6_DEC10_MOBILE_CASES = (
    (BUGS6_DEC10_CORE_FILE,
     "Hearings dashboard hidden scroll, clean labels, and DD-MM-YYYY dates [mobile]"),
    (BUGS6_DEC10_MODULES_FILE,
     "Legal Research Back to matter, full-width Answer layout, clickable Source replacing Blocked, 18-language selector, Employment termination accuracy, and Shepard citation colour signals [mobile]"),
    (BUGS6_DEC10_OC_TEAMS_FILE,
     "Outside Counsel Active Counsel dashboard, profile detail & edit, field validation, and Active/Archive status toggle [mobile]"),
    (BUGS6_DEC10_OC_TEAMS_FILE,
     "Team Management Create Team Name/Slug/Duplicate validations, Team Details 6 tabs, Bulk Assign Matters, MatterTeamPicker immediate update without refresh, and Employee directory teams view [mobile]"),
)
# Bugs (7) IP validation, UX, filing corrections, access edits, and patent workflows (13 Dec 2026).
BUGS7_DEC13_TRADEMARK_FILE = "bugs7-2026-12-13-trademark-and-portfolio.spec.ts"
BUGS7_DEC13_PATENTS_FILE = "bugs7-2026-12-13-patents.spec.ts"
BUGS7_DEC13_DESKTOP_CASES = (
    (BUGS7_DEC13_PATENTS_FILE,
     "Patent disclosure validation and duplicate refusal, empty application source guidance, document and taxonomy alias validation, and uploaded source version availability"),
    (BUGS7_DEC13_PATENTS_FILE,
     "Patent application field and duplicate identifier validation, party fact validation, and lifecycle preview validation"),
    (BUGS7_DEC13_TRADEMARK_FILE,
     "Sidebar brand mark stays in app, Nice class picker scrolls cleanly, trademark identifier validation and duplicate override work, and portfolio search filters dockets"),
    (BUGS7_DEC13_TRADEMARK_FILE,
     "IP document upload validation, bulk classification preview, filing record document dropdown and transaction corrections, and lifecycle validation"),
    (BUGS7_DEC13_TRADEMARK_FILE,
     "Matter evidence unlinked rejection, physical hearing link hiding, compact calendar versions, title obligation and cost validation, incident switching, and access grant editing"),
    (BUGS7_DEC13_TRADEMARK_FILE,
     "Portfolio renewal date ordering validation, automatic export download, and separate XLSX and CSV portfolio imports"),
)
# BugsRam (14 Dec 2026): Draft court profiles & auto-fill, OC docs, Courts, Client/Matter validation, Sentence case.
BUGSRAM_DEC14_FILE = "bugsram-2026-12-14.spec.ts"
BUGSRAM_DEC14_DESKTOP_CASES = (
    (BUGSRAM_DEC14_FILE,
     "Draft court profile High Court and Supreme Court filtering and dynamic drafting auto-population across templates"),
    (BUGSRAM_DEC14_FILE,
     "Client Add and Edit field validation and Create Matter field validation including international postal codes"),
    (BUGSRAM_DEC14_FILE,
     "Direct Outside Counsel work-product document classification, Court details and Context Explorer consistency, and Smart Sentence case UI labels"),
)
# Bugs (8) Uday & Aishwarya workbooks: core workflows, global DD-MM-YYYY dates, drafting, multilingual research, and legacy parity (14 Dec 2026).
BUGS8_DEC14_CORE_FILE = "bugs8-2026-12-14-core-and-dates.spec.ts"
BUGS8_DEC14_DRAFTING_FILE = "bugs8-2026-12-14-drafting-research-and-legacy.spec.ts"
BUGS8_DEC14_DESKTOP_CASES = (
    (BUGS8_DEC14_CORE_FILE,
     "Recently opened matters reorder on open and global DD-MM-YYYY dates validate and round-trip without reversal"),
    (BUGS8_DEC14_CORE_FILE,
     "Task past due date rejection, automated overdue Admin escalation, and read-only completed hearings"),
    (BUGS8_DEC14_CORE_FILE,
     "Mailbox attachment controls, Drive read-only preview, New workspace validation, tenant playbook scope, predictive signals, and team creation and deletion"),
    (BUGS8_DEC14_DRAFTING_FILE,
     "Drafting prefill and semantic validation for Affidavit and Civil Suit in Solo Mode and Start Drafting"),
    (BUGS8_DEC14_DRAFTING_FILE,
     "Multilingual authority search across modes with DD-MM-YYYY dates, latency bounds, and Intelligent Review completion"),
    (BUGS8_DEC14_DRAFTING_FILE,
     "Ask Workspace sticky composer, single Past listing date section, India Code links, court authority links, and document deletion RBAC"),
)
# Calendar Enhancement (15 Dec 2026): Agenda view, time slots, filters/quick views, side panel, suggestions, briefing, availability, history.
CALENDAR_ENH_DEC15_FILE = "calendar-enhancement-2026-12-15.spec.ts"
CALENDAR_ENH_DEC15_DESKTOP_CASES = (
    (CALENDAR_ENH_DEC15_FILE,
     "Calendar Agenda view, time slots, filters, quick views, event side panel updates, and history"),
    (CALENDAR_ENH_DEC15_FILE,
     "Calendar mobile responsive layout across Agenda, time-slotted Day, filters, side panel, and Year view"),
)
# Aishwarya Bug List (15 Dec 2026): BUG-01..BUG-16 across IP, Research, Drafting, Matters, Shared Teams.
AISHWARYA_DEC15_FILE = "aishwarya-2026-12-15-bugs.spec.ts"
AISHWARYA_DEC15_DESKTOP_CASES = (
    (AISHWARYA_DEC15_FILE,
     "IP terminal docket preservation, read-only lifecycle history, evidence scrollbar, proceedings validation, import templates, and portfolio exports cleanup"),
    (AISHWARYA_DEC15_FILE,
     "Find Authorities Context validation, Citation, Party, Court title hygiene, Act and Section mode, deduplication, and OCR artifact notices"),
    (AISHWARYA_DEC15_FILE,
     "Draft body client-name auto-replacement, Matter List compact claims, Shared Teams layout alignment, Smart Sentence case, and mobile responsiveness"),
)
# Aishwarya Bug List (16 Dec 2026): BUG-01..BUG-12 across Research, Matters, Mailbox, Case Tracking, Drafting.
AISHWARYA_DEC16_FILE = "aishwarya-2026-12-16-bugs.spec.ts"
AISHWARYA_DEC16_DESKTOP_CASES = (
    (AISHWARYA_DEC16_FILE,
     "Find Authorities Indic OCR hygiene, back-navigation filter retention, citation accuracy, party hygiene, court captions, and statute language filters"),
    (AISHWARYA_DEC16_FILE,
     "Matters Active and Disposed tabs, Mailbox newest-first ordering and attachment preview/download, and case tracking sync"),
    (AISHWARYA_DEC16_FILE,
     "Draft body multi-entity synchronization across templates and revisions with mobile responsiveness"),
)
# Aishwarya Bug List (17 Dec 2026): BUG-01..BUG-08 across Research, Employees, Custom Roles, IP Portfolio, Conflict Check.
AISHWARYA_DEC17_FILE = "aishwarya-2026-12-17-bugs.spec.ts"
AISHWARYA_DEC17_DESKTOP_CASES = (
    (AISHWARYA_DEC17_FILE,
     "Find Authorities Indic OCR quality notices, number-only partial case-number classification, and High Court caption resolution"),
    (AISHWARYA_DEC17_FILE,
     "Employee directory Add, Edit, and CSV/XLSX bulk import field-wise validation with Custom Roles parity"),
    (AISHWARYA_DEC17_FILE,
     "Trademark Portfolio search clear reset, Matter Conflict Check five-record hidden scrollbar, and Smart Sentence case consistency on desktop and mobile"),
)
# Aishwarya Bug List, Requirements & Provakil MoM (21 Dec 2026): BUG-001..007, REQ-001..002, MOM-001..005.
AISHWARYA_DEC21_FILE = "aishwarya-2026-12-21-bugs.spec.ts"
AISHWARYA_DEC21_DESKTOP_CASES = (
    (AISHWARYA_DEC21_FILE,
     "Hybrid Legal Mode assistant workspace grounding, automatic client invoice email history, and manual scratch draft creation"),
    (AISHWARYA_DEC21_FILE,
     "Cause List separate court and item columns with persisted hearing notes PDF, eCourts matter auto-fetch fields, and hearing video conferencing links"),
    (AISHWARYA_DEC21_FILE,
     "Conflict Check button alignment, Matter Court link same-tab navigation, Custom Court-Wise Cards, Workspace Active Alerts, and cross-India related matters search on desktop and mobile"),
)
# Aishwarya Bug List, Bulk Order Import, Court Enhancements & Player2 MoM (22 Dec 2026): 15 items.
AISHWARYA_DEC22_FILE = "aishwarya-2026-12-22-bugs.spec.ts"
AISHWARYA_DEC22_DESKTOP_CASES = (
    (AISHWARYA_DEC22_FILE,
     "Cause List Action header and dedicated Notes column PDF, Official Cause List sync, collapsible More sidebar accordions, Bulk Upload Status alignment, and Workflows inline validation"),
    (AISHWARYA_DEC22_FILE,
     "Related Matters cascading court search and deduplicated import, Active Alerts Centre filters and actions, courtroom VC link resolution, and Case Tracking bulk order import"),
    (AISHWARYA_DEC22_FILE,
     "Outside Counsel Indian lawyers directory search, Matter Portfolio Report customisable columns with PDF Excel CSV exports, and mobile responsiveness"),
)
# Aishwarya Bug List (23 Dec 2026): BUG-01..BUG-15.
AISHWARYA_DEC23_FILE = "aishwarya-2026-12-23-bugs.spec.ts"
AISHWARYA_DEC23_DESKTOP_CASES = (
    (AISHWARYA_DEC23_FILE,
     "Outside Counsel honest directory emails, Cause List court and item persistence with long note expansion, and Official Cause List clean default court"),
    (AISHWARYA_DEC23_FILE,
     "Workspace Active Alerts pagination and authenticated order source viewer, Related Matters strict input validation, and Matter Portfolio Report clean PDF header"),
    (AISHWARYA_DEC23_FILE,
     "Scratch Draft and Approved Clause text validation, Notices listing balanced layout, and Vaults validation duplicate guard RBAC deletion and source verification layout"),
)
# Aishwarya Bug List (24 Dec 2026): BUG-01..BUG-06.
AISHWARYA_DEC24_FILE = "aishwarya-2026-12-24-bugs.spec.ts"
AISHWARYA_DEC24_DESKTOP_CASES = (
    (AISHWARYA_DEC24_FILE,
     "Cause List dynamic Notes expansion on multi-warning rows, global Title Case table headers, Title Case sidebar headers, and single User guide navigation"),
    (AISHWARYA_DEC24_FILE,
     "IP Client Portal strict Client Name validation and Madrid Portfolio Intake full field-level validation"),
)
# Durable Async AI Jobs & Timeout Resilience (26 Dec 2026).
ASYNC_AI_JOBS_DEC26_FILE = "async-ai-jobs-timeout-resilience.spec.ts"
ASYNC_AI_JOBS_DEC26_DESKTOP_CASES = (
    (ASYNC_AI_JOBS_DEC26_FILE,
     "Forum and Strategy async recommendations return 202 immediately, survive page reload, and accurately classify timeouts without grounding mislabeling"),
    (ASYNC_AI_JOBS_DEC26_FILE,
     "Draft generation and Opposing Brief Analysis async endpoints enqueue immediately and track durable job status"),
)
# Dec 28 Bugs & Enhancements (Aishwarya, Ram, Uday — 28 Dec 2026).
DEC28_FILE = "dec28-2026-bugs-and-enhancements.spec.ts"
DEC28_DESKTOP_CASES = (
    (DEC28_FILE, "Matter overview hover tooltips, clickable open tasks, and tasks assignee filter"),
    (DEC28_FILE, "Ask Workspace User Guide help mode and persistent session attachments across turns and reload"),
    (DEC28_FILE, "Research Auto Polish reviews before applying and preserves citations"),
    (DEC28_FILE, "Contracts terminated auto-archive, Archived tab, History tab, and Restore"),
    (DEC28_FILE, "Draft inline title editing and Finalize court-rules confirmation dialog"),
    (DEC28_FILE, "Case Tracking independent search criteria and non-blocking CNR hint"),
    (DEC28_FILE, "Notices delivery mode guidance and audited Send via email preview workflow"),
)
# Alerts, Action Links & Prepaid Wallet Billing (29 Dec 2026).
ALERTS_DEC29_FILE = "alerts-action-links-wallet-2026-12-29.spec.ts"
ALERTS_DEC29_DESKTOP_CASES = (
    (ALERTS_DEC29_FILE, "Notification bell navigates directly to action-linked task alerts, marks read, and preserves deep links through sign-in"),
    (ALERTS_DEC29_FILE, "Prepaid wallet passbook renders billing ledger cleanly with INR precision"),
)
# Dec 29 Bugs & Enhancements (Ram Web, Ram Mobile & Uday Mobile — 29 Dec 2026).
DEC29_BUGS_FILE = "dec29-2026-bugs-and-enhancements.spec.ts"
DEC29_BUGS_DESKTOP_CASES = (
    (DEC29_BUGS_FILE, "User Guide renders ordered steps without JSX artifacts and syncs trailing-slash mode query"),
    (DEC29_BUGS_FILE, "Court monitoring pin cards page creates displays counts drills down and removes cards"),
    (DEC29_BUGS_FILE, "Case Tracking accepts partial court and state search and exposes Find matching case on incomplete bookmarks"),
    (DEC29_BUGS_FILE, "Ask Workspace keeps explicit matter scope across multi-turn follow-up queries and tracks async insights jobs"),
)
# Dec 30 Bugs & Enhancements (Web & Mobile — 30 Dec 2026).
DEC30_BUGS_FILE = "dec30-2026-bugs-and-enhancements.spec.ts"
DEC30_BUGS_DESKTOP_CASES = (
    (DEC30_BUGS_FILE, "Ask Workspace retains matter document grounding across multi-turn natural follow-ups without unavailable errors"),
    (DEC30_BUGS_FILE, "IP docket in-app alerts render newest first with formatted DD-MM-YYYY dates and unverified source badges"),
    (DEC30_BUGS_FILE, "Matters menu exposes Bulk upload, Bulk update, and Litigant lookup flows cleanly"),
)
# Dec 31 Bugs & Enhancements (Web & Mobile — 31 Dec 2026).
DEC31_BUGS_FILE = "dec31-2026-bugs-and-enhancements.spec.ts"
DEC31_BUGS_DESKTOP_CASES = (
    (DEC31_BUGS_FILE, "IP top navigation exposes secondary IP modules via More IP dropdown across desktop and phone viewports"),
    (DEC31_BUGS_FILE, "DateInput retains DD-MM-YYYY separators during manual typing and New Matter eCourts lookup populates blank fields"),
    (DEC31_BUGS_FILE, "Cause List preview and PDF export populate matched court, judge, and item numbers and contracts AI endpoints succeed"),
)
# Public /pricing Talk to sales fragment anchors & Web interactive first-login platform tour (1 Jan 2027).
JAN01_TOUR_FILE = "platform-tour-2027-01-01.spec.ts"
JAN01_TOUR_DESKTOP_CASES = (
    (JAN01_TOUR_FILE, "pricing Talk to sales and homepage Request a demo scroll cleanly and hand focus to the form even when the hash is already active"),
    (JAN01_TOUR_FILE, "Interactive platform tour pops up on first login, traverses screens, persists completion, and relaunches from topbar, user menu, and guide"),
)
APP_REQUIRED_CASES = (
    ("app-chromium", "control-crawl-contract.spec.ts", (
        "control-crawl-contract.spec.ts",
        "control audit follows fieldset, first-legend and option-group disabled states",
    )),
    ("app-chromium", "watch-acl-query-states.spec.ts", (
        "watch-acl-query-states.spec.ts",
        "Watch removes revoked source evidence from the workspace and report after reload",
    )),
    ("app-chromium", "matter-ethical-walls-admin-2026-11-22.spec.ts", (
        "matter-ethical-walls-admin-2026-11-22.spec.ts",
        "admin walls a colleague off a Matter and lifts the wall at 1280px",
    )),
    ("app-mobile", "matter-ethical-walls-admin-2026-11-22.spec.ts", (
        "matter-ethical-walls-admin-2026-11-22.spec.ts",
        "[mobile] admin walls a colleague off a Matter and lifts the wall at 393px",
    )),
    ("app-chromium", "public-content.spec.ts", (
        "public-content.spec.ts", "Public landing page and user guide",
        "desktop November 22 product claims show their limits",
    )),
    ("app-chromium", "public-content.spec.ts", (
        "public-content.spec.ts", "Public landing page and user guide",
        "mobile November 22 product claims show their limits",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 1 header workspace group is at the right edge at 1920px",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 1 header workspace group is at the right edge at 1536px",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 1 header workspace group is at the right edge at 1365px",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 1 header workspace group is at the right edge at 1024px",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 2 Today and Next action open the exact task and deadline",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 3 sidebar groups expand and collapse",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 4 Next reaches page four without Load more",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 5 search by title finds a matter on an unloaded page",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 5 search by code finds a matter on an unloaded page",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 5 search by client finds a matter on an unloaded page",
    )),
    ("app-chromium", NOV24_FILE, (
        NOV24_FILE, "row 6 Suggested Counsel cards align at 80-150% zoom",
    )),
    ("app-mobile", NOV24_FILE, (
        NOV24_FILE, "[mobile] row 1 header avatar stays at the right edge on a phone",
    )),
    ("app-mobile", NOV24_FILE, (
        NOV24_FILE, "[mobile] row 3 sidebar groups expand and collapse",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 1-40 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 41-80 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 81-120 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 121-160 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 161-200 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 201-240 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 241-280 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 281-320 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 321-360 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 361-400 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 401-440 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 441-480 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Constitution source records 481-519 of 519",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 1-40 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 41-80 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 81-120 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 121-160 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 161-200 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 201-240 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 241-280 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 281-320 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 321-360 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 361-400 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 401-440 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 441-480 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 481-520 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 521-560 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 561-600 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 601-640 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 641-680 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 681-720 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 721-760 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 761-800 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 801-840 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 841-880 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 881-920 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 921-960 of 966",
    )),
    ("app-chromium", MOTOR_STATUTE_FILE, (
        MOTOR_STATUTE_FILE, "Nov25 Income-tax source records 961-966 of 966",
    )),
    ("app-chromium", NOV25_STATUTES_FILE, (
        NOV25_STATUTES_FILE,
        "row 1 Constitution Article 21 is chosen and attached from the Add Reference dialog",
    )),
    ("app-chromium", NOV25_STATUTES_FILE, (
        NOV25_STATUTES_FILE,
        "row 1 Income-tax Act Section 80C is chosen and attached from the Add Reference "
        "dialog",
    )),
    ("app-chromium", NOV25_CLIENTS_FILE, (
        NOV25_CLIENTS_FILE,
        "row 2 links a client from the client page and from the matter overview",
    )),
    ("app-chromium", NOV25_CLIENTS_FILE, (
        NOV25_CLIENTS_FILE, "row 2 new matter links an existing client at creation",
    )),
    ("app-chromium", NOV25_ASSISTANT_FILE, (
        NOV25_ASSISTANT_FILE,
        "row 3 Ask Workspace answers parties, pending actions, documents and Act sections "
        "from the cited Matter record",
    )),
    ("app-mobile", NOV25_STATUTES_FILE, (
        NOV25_STATUTES_FILE,
        "[mobile] row 1 Constitution Article 21 is chosen and attached from the Add Reference "
        "dialog",
    )),
    ("app-mobile", NOV25_STATUTES_FILE, (
        NOV25_STATUTES_FILE,
        "[mobile] row 1 Income-tax Act Section 80C is chosen and attached from the Add "
        "Reference dialog",
    )),
    ("app-mobile", NOV25_CLIENTS_FILE, (
        NOV25_CLIENTS_FILE, "[mobile] row 2 links a client from the matter overview on a phone",
    )),
    *(("app-chromium", file, (file, title)) for file, title in UDAY_NOV29_DESKTOP_CASES),
    *(("app-mobile", file, (file, title)) for file, title in UDAY_NOV29_MOBILE_CASES),
    *(("app-chromium", titles[0], titles) for titles in HIGH_COURTS_PUBLIC_CASES),
    ("app-chromium", NOV26_LAYOUT_FILE, (
        NOV26_LAYOUT_FILE,
        "BUG-001/BUG-002 research answer uses the full width, aligned with the question card, "
        "with even spacing at 1280-1920px and 80-150% zoom",
    )),
    ("app-mobile", NOV26_LAYOUT_FILE, (
        NOV26_LAYOUT_FILE,
        "[mobile] BUG-001/BUG-002 research answer fills a 375px phone with shared edges, a "
        "stacked timeline and no sideways scroll",
    )),
    ("app-chromium", NOV26_RESEARCH_FILE, (
        NOV26_RESEARCH_FILE,
        "BUG-002/003 an unnamed-Act cheque question is researched on Section 138 only, once, "
        "inside the promised time",
    )),
    ("app-mobile", NOV26_RESEARCH_FILE, (
        NOV26_RESEARCH_FILE,
        "[mobile] BUG-002/003 an unnamed-Act cheque question is researched on Section 138 only, "
        "once, inside the promised time",
    )),
    ("app-chromium", NOV26_RESEARCH_FILE, (
        NOV26_RESEARCH_FILE,
        "BUG-004 a vague question asks for detail without a matter and is researched from the "
        "matter record",
    )),
    ("app-chromium", NOV27_OCR_FILE, (
        NOV27_OCR_FILE, "BUG-001 OCR reads an uploaded JPG image instead of page_missing",
    )),
    ("app-chromium", NOV27_OCR_FILE, (
        NOV27_OCR_FILE, "BUG-001 OCR reads an uploaded JPEG image instead of page_missing",
    )),
    ("app-chromium", NOV27_OCR_FILE, (
        NOV27_OCR_FILE, "BUG-001 OCR reads an uploaded PNG image instead of page_missing",
    )),
    ("app-chromium", NOV27_BENCH_STATUTES_FILE, (
        NOV27_BENCH_STATUTES_FILE,
        "row 1 the Canonical bench picker offers the searched court's benches",
    )),
    ("app-chromium", NOV27_BENCH_STATUTES_FILE, (
        NOV27_BENCH_STATUTES_FILE,
        "row 4 a disabled Act says why, and a verified provision still attaches",
    )),
    ("app-mobile", NOV27_BENCH_STATUTES_FILE, (
        NOV27_BENCH_STATUTES_FILE,
        "[mobile] row 1 the Canonical bench picker offers the searched court's benches",
    )),
    ("app-mobile", NOV27_BENCH_STATUTES_FILE, (
        NOV27_BENCH_STATUTES_FILE,
        "[mobile] row 4 a disabled Act says why, and a verified provision still attaches",
    )),
    ("app-chromium", NOV27_TRACKING_FILE, (
        NOV27_TRACKING_FILE, "row 6 bookmark search finds a Matter Code on an unloaded page",
    )),
    ("app-chromium", NOV27_TRACKING_FILE, (
        NOV27_TRACKING_FILE,
        "row 10 delete bookmark icon shows its tooltip on hover and keyboard focus",
    )),
    ("app-chromium", NOV27_TRACKING_FILE, (
        NOV27_TRACKING_FILE, "[local-only] row 10 delete bookmark still deletes the bookmark",
    )),
    ("app-chromium", NOV27_NOTICE_FILE, (
        NOV27_NOTICE_FILE,
        "row 2 Notice Received refuses incomplete details and creates nothing",
    )),
    ("app-chromium", NOV27_NOTICE_FILE, (
        NOV27_NOTICE_FILE,
        "row 3 Notice Sent refuses invalid details and files, and handles duplicates",
    )),
    ("app-chromium", NOV27_INVOICE_FILE, (
        NOV27_INVOICE_FILE,
        "ENH-001 [local-only] admin uploads a logo and signature and the issued invoice carries "
        "both with a verifiable QR code",
    )),
    ("app-chromium", NOV27_INVOICE_FILE, (
        NOV27_INVOICE_FILE,
        "ENH-001 draft invoice PDF carries the letterhead, DRAFT watermark and a QR code that "
        "verifies until voided",
    )),
    ("app-mobile", NOV27_INVOICE_FILE, (
        NOV27_INVOICE_FILE,
        "ENH-001 [mobile] draft invoice QR code verifies and the verification page fits a phone",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 5 court badge opens the official court website in a new tab",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 5 a court without a verified website is plain text, not a dead link",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 7 mock hearing shows its prerequisites, runs affidavit intelligence, then starts",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 8 Microsoft 365 setup shows the redirect URI the flow uses and tenant ID guidance",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 8 [local-only] saving valid values and Test reports a complete setup",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1366x768",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1280x720",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1920x1080",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1366 at 80%",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1366 at 125%",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 sidebar stays fixed and scrolls independently at 1366 at 150%",
    )),
    ("app-chromium", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "row 9 full-height pages keep the sidebar fixed without horizontal overflow",
    )),
    ("app-mobile", NOV27_MATTER_FILE, (
        NOV27_MATTER_FILE,
        "[mobile] row 9 the phone navigation drawer still opens and scrolls to its last item",
    )),
    ("app-chromium", NOV27_KYC_FILE, (
        NOV27_KYC_FILE,
        "BUG-003 upload PAN and masked Aadhaar, re-submit, open each document and approve",
    )),
    # December 2: the homepage links the Android app on Google Play with a scannable QR.
    ("app-chromium", "public-content.spec.ts", (
        "public-content.spec.ts", "Public landing page and user guide",
        "homepage links the Android app on Google Play with a scannable QR code",
    )),
    # Ram workbook 2 Dec 2026; the production-only case is an App expected skip.
    *(("app-chromium", file, (file, title)) for file, title in RAM_DEC02_DESKTOP_CASES
      if (file, title) != RAM_DEC02_PRODUCTION_ONLY_CASE),
    *(("app-mobile", file, (file, title)) for file, title in RAM_DEC02_MOBILE_CASES),
    # Aishwarya workbook 3 Dec 2026: every row on desktop and phone.
    *(("app-chromium", file, (file, title)) for file, title in NOVA_DEC03_DESKTOP_CASES),
    *(("app-mobile", file, (file, title)) for file, title in NOVA_DEC03_MOBILE_CASES),
    # UX rework Phase 1, 4 Dec 2026.
    *(("app-chromium", file, (file, title)) for file, title in UX_DEC04_DESKTOP_CASES),
    *(("app-mobile", file, (file, title)) for file, title in UX_DEC04_MOBILE_CASES),
    # UX rework Phase 2, 5 Dec 2026.
    *(("app-chromium", file, (file, title)) for file, title in UX_DEC05_DESKTOP_CASES),
    *(("app-mobile", file, (file, title)) for file, title in UX_DEC05_MOBILE_CASES),
    # UX rework Dec05b.
    *(("app-chromium", file, (file, title)) for file, title in UX_DEC05B_DESKTOP_CASES),
    *(("app-mobile", file, (file, title)) for file, title in UX_DEC05B_MOBILE_CASES),
    # UX rework Dec05c.
    *(("app-chromium", file, (file, title)) for file, title in UX_DEC05C_DESKTOP_CASES),
    *(("app-mobile", file, (file, title)) for file, title in UX_DEC05C_MOBILE_CASES),
    # UX rework Dec05d.
    *(("app-chromium", file, (file, title)) for file, title in UX_DEC05D_DESKTOP_CASES),
    *(("app-mobile", file, (file, title)) for file, title in UX_DEC05D_MOBILE_CASES),
    # UX rework Dec05e.
    *(("app-chromium", file, (file, title)) for file, title in UX_DEC05E_DESKTOP_CASES),
    *(("app-mobile", file, (file, title)) for file, title in UX_DEC05E_MOBILE_CASES),
    # UX rework Dec05f.
    *(("app-chromium", file, (file, title)) for file, title in UX_DEC05F_DESKTOP_CASES),
    # UX rework Dec06.
    *(("app-chromium", file, (file, title)) for file, title in UX_DEC06_DESKTOP_CASES),
    *(("app-mobile", file, (file, title)) for file, title in UX_DEC06_MOBILE_CASES),
    # Bugs (6) + OC + Teams + Shepard's Dec10.
    *(("app-chromium", file, (file, title)) for file, title in BUGS6_DEC10_DESKTOP_CASES),
    *(("app-mobile", file, (file, title)) for file, title in BUGS6_DEC10_MOBILE_CASES),
    # Bugs (7) IP validation, UX, filing corrections, access edits, and patents Dec13.
    *(("app-chromium", file, (file, title)) for file, title in BUGS7_DEC13_DESKTOP_CASES),
    # BugsRam Dec14.
    *(("app-chromium", file, (file, title)) for file, title in BUGSRAM_DEC14_DESKTOP_CASES),
    # Bugs (8) Uday & Aishwarya workbooks Dec14.
    *(("app-chromium", file, (file, title)) for file, title in BUGS8_DEC14_DESKTOP_CASES),
    # Calendar Enhancement Dec15.
    *(("app-chromium", file, (file, title)) for file, title in CALENDAR_ENH_DEC15_DESKTOP_CASES),
    # Aishwarya Bug List Dec15.
    *(("app-chromium", file, (file, title)) for file, title in AISHWARYA_DEC15_DESKTOP_CASES),
    # Aishwarya Bug List Dec16.
    *(("app-chromium", file, (file, title)) for file, title in AISHWARYA_DEC16_DESKTOP_CASES),
    # Aishwarya Bug List Dec17.
    *(("app-chromium", file, (file, title)) for file, title in AISHWARYA_DEC17_DESKTOP_CASES),
    # Aishwarya Bug List, Requirements & Provakil MoM Dec21.
    *(("app-chromium", file, (file, title)) for file, title in AISHWARYA_DEC21_DESKTOP_CASES),
    # Aishwarya Bug List, Bulk Order Import, Court Enhancements & Player2 MoM Dec22.
    *(("app-chromium", file, (file, title)) for file, title in AISHWARYA_DEC22_DESKTOP_CASES),
    # Aishwarya Bug List Dec23.
    *(("app-chromium", file, (file, title)) for file, title in AISHWARYA_DEC23_DESKTOP_CASES),
    # Aishwarya Bug List Dec24.
    *(("app-chromium", file, (file, title)) for file, title in AISHWARYA_DEC24_DESKTOP_CASES),
    # Async AI Jobs & Timeout Resilience Dec26.
    *(("app-chromium", file, (file, title)) for file, title in ASYNC_AI_JOBS_DEC26_DESKTOP_CASES),
    # Dec 28 Bugs & Enhancements (Aishwarya, Ram, Uday — 28 Dec 2026).
    *(("app-chromium", file, (file, title)) for file, title in DEC28_DESKTOP_CASES),
    # Alerts, Action Links & Prepaid Wallet Billing (29 Dec 2026).
    *(("app-chromium", file, (file, title)) for file, title in ALERTS_DEC29_DESKTOP_CASES),
    # Dec 29 Bugs & Enhancements (Ram Web, Ram Mobile & Uday Mobile — 29 Dec 2026).
    *(("app-chromium", file, (file, title)) for file, title in DEC29_BUGS_DESKTOP_CASES),
    # Dec 30 Bugs & Enhancements (Web & Mobile — 30 Dec 2026).
    *(("app-chromium", file, (file, title)) for file, title in DEC30_BUGS_DESKTOP_CASES),
    # Dec 31 Bugs & Enhancements (Web & Mobile — 31 Dec 2026).
    *(("app-chromium", file, (file, title)) for file, title in DEC31_BUGS_DESKTOP_CASES),
    # Public /pricing Talk to sales fragment anchors & Web interactive first-login platform tour (1 Jan 2027).
    *(("app-chromium", file, (file, title)) for file, title in JAN01_TOUR_DESKTOP_CASES),
)
# Exact pre-existing capability/provider skips retained from the complete
# source-bound partial run, plus the reviewed production-only cases that skip
# against a local app; discovery's empty-result status is never a skip.
APP_EXPECTED_SKIPS = (
    ("app-chromium", "all-modules-regression.spec.ts",
     ("all-modules-regression.spec.ts", "All modules and critical court operations", "e-List search uses the entered case number through the real Docker API",)),
    ("app-chromium", "billing-payment.spec.ts",
     ("billing-payment.spec.ts", "Matter billing — Pine Labs payment link (provider-gated)", "create invoice + payment link, payment link reachable",)),
    ("app-chromium", "case-tracking-summary-2026-09-10.spec.ts",
     ("case-tracking-summary-2026-09-10.spec.ts", "dated async summary: visible fallback, release-image worker, retained source and no-paid fences",)),
    ("app-chromium", "ram-2026-08-24-bugs.spec.ts",
     ("ram-2026-08-24-bugs.spec.ts", "Ram 2026-08-24 local and deployed regressions", "exact deployed API and web identify the release under test",)),
    ("app-chromium", "ram-2026-09-02-bugs.spec.ts",
     ("ram-2026-09-02-bugs.spec.ts", "Ram 2026-09-02 workbook regressions", "exact production release identifies the deployed revision",)),
    ("app-chromium", "ram-2026-09-03-prod.spec.ts",
     ("ram-2026-09-03-prod.spec.ts", "Ram 2026-09-03 Bulk Matter Exact Court mapping", "exact production release identifies the deployed revision",)),
    ("app-chromium", "ram-2026-09-04-bugs.spec.ts",
     ("ram-2026-09-04-bugs.spec.ts", "Ram 2026-09-04 automatic next-hearing sync", "BUG-012 older cnr matter shows its scheduled hearing date without lifecycle mutation",)),
    ("app-chromium", "ram-2026-09-04-bugs.spec.ts",
     ("ram-2026-09-04-bugs.spec.ts", "Ram 2026-09-04 automatic next-hearing sync", "BUG-012 older case-number matter shows its scheduled hearing date without lifecycle mutation",)),
    ("app-chromium", "ram-2026-09-04-bugs.spec.ts",
     ("ram-2026-09-04-bugs.spec.ts", "Ram 2026-09-04 automatic next-hearing sync", "BUG-012 older backfill-bound matter shows its scheduled hearing date without lifecycle mutation",)),
    ("app-chromium", "ram-2026-09-04-bugs.spec.ts",
     ("ram-2026-09-04-bugs.spec.ts", "Ram 2026-09-04 automatic next-hearing sync", "production surface is exact-release ready and regular verification spends zero provider credits",)),
    ("app-chromium", "ram-2026-09-10-hearings.spec.ts",
     ("ram-2026-09-10-hearings.spec.ts", "BUG-014 scheduled CNR, combined registration and filing identities persist the nearest visible hearing",)),
    ("app-chromium", "ram-2026-09-10-hearings.spec.ts",
     ("ram-2026-09-10-hearings.spec.ts", "BUG-014 reported production Matters explain missing court identity without spending",)),
    ("app-chromium", "ram-2026-09-24-prod.spec.ts",
     ("ram-2026-09-24-prod.spec.ts", "QA-owned matter has a canonical hearing and automated eCourts lookup cannot spend",)),
    ("app-chromium", "ram-2026-09-24-prod.spec.ts",
     ("ram-2026-09-24-prod.spec.ts", "reported legacy Matters retain backfilled hearing evidence in their authorized workspace",)),
    ("app-chromium", "ram-2026-09-26-bugs.spec.ts",
     ("ram-2026-09-26-bugs.spec.ts", "Ram 2026-09-26 workbook (IV)", "BUG-032 case tracking recognises a Matter's own eCourts case and opens the existing Matter",)),
    ("app-chromium", "ram-2026-10-08-prod.spec.ts",
     ("ram-2026-10-08-prod.spec.ts", "BUG-003/004: live authorization scopes and rejected callback return to Calendar safely",)),
    ("app-chromium", "ram-2026-10-08-prod.spec.ts",
     ("ram-2026-10-08-prod.spec.ts", "BUG-003: owner-consented Google account remains connected after responsive reloads",)),
    ("app-chromium", "ram-2026-10-31-control-crawl.spec.ts",
     ("ram-2026-10-31-control-crawl.spec.ts", "BUG-015 controls on /app/ip reported docket are usable or explain themselves",)),
    ("app-chromium", "ram-2026-10-31-control-crawl.spec.ts",
     ("ram-2026-10-31-control-crawl.spec.ts", "BUG-015 controls on /app/matters reported Matter billing are usable or explain themselves",)),
    ("app-chromium", "ram-2026-10-31-invoice-pdf.spec.ts",
     ("ram-2026-10-31-invoice-pdf.spec.ts", "BUG-016 [prod-only] the reported invoices INVR-2026-028 and INVR-2026-068 download legible (read-only)",)),
    ("app-chromium", RAM_DEC02_CAUSE_LIST_FILE, RAM_DEC02_PRODUCTION_ONLY_CASE),
    ("app-mobile", "ram-2026-10-31-invoice-pdf.spec.ts",
     ("ram-2026-10-31-invoice-pdf.spec.ts", "BUG-016 [prod-only] [mobile] the reported invoices download legible at 393px (read-only)",)),
)
TESTER_PARTITIONS = {
    "tester": "tester-prod-chromium",
    "tester-catalog": "tester-prod-chromium",
    "tester-index": "tester-index-prod-chromium",
    "test-legal-write-oct13-a": "test-legal-write-prod-chromium",
    "test-legal-write-oct13-b": "test-legal-write-prod-chromium",
}
# Reviewed exact inventory; any new or removed case requires an explicit update.
TESTER_PARTITION_COUNTS = {
    "tester": 97, "tester-catalog": 18, "tester-index": 6,
    "test-legal-write-oct13-a": 40, "test-legal-write-oct13-b": 15,
}
# These mandatory positive journeys are separate from the reviewed tester union.
BATCH3_MANDATORY_CASES = {
    "batch3-clients-desktop": (
        "batch3-clients-prod-chromium", "ram-2026-10-22-bugs.spec.ts",
        "B3-CLIENT-01/02/03 contact edits preserve retained verified KYC and matter links",
    ),
    "batch3-clients-mobile": (
        "batch3-clients-prod-mobile", "ram-2026-10-22-bugs.spec.ts",
        "[mobile] B3-CLIENT-06 verified-client contact editing persists at 393px",
    ),
    "batch3-drafts-readonly": (
        "batch3-drafts-readonly-prod-chromium", "ram-2026-10-22-drafting.prod.spec.ts",
        "B3-DRAFT-PROD read-only retained finalized and mutable Appeal controls persist after "
        "reload",
    ),
}
# Tester batch 4 (2026-10-31): every production-eligible case per role, exactly.
# The governance roles are required only while the serving release's checked-in
# rule-governance state is enabled; the other roles never select that file.
_B4 = "ram-2026-10-31-{}.spec.ts".format
_B4_ADJ = "ram-2026-11-01-adj-{}.spec.ts".format
_B4_CRAWL = "BUG-015 controls on {} are usable or explain themselves".format
BATCH4_MANDATORY_CASES = {
    "batch4-desktop": ("batch4-prod-chromium", (
        (_B4("calendar-year"), "ENH-017 Year view shows Ram's UI-created hearing and task on "
         "their days in distinct colours and survives reload"),
        *((_B4("control-crawl"), _B4_CRAWL(route)) for route in (
            "/app/ip", "/app/ip Documents tab", "/app/ip/portfolio", "/app/ip/renewals",
            "/app/ip/madrid",
            "/app/ip/recordals", "/app/ip/foreign-associates", "/app/ip/registry",
            "/app/ip/watch", "/app/ip/reports", "/app/ip/client-portal", "/app/ip/patents",
            "/app/ip/specialist", "/app/calendar", "/app/admin/matter-billing",
            "/app/drive", "/app/mailbox", "/app/calendar/conflicts", "/app/admin/notifications",
            "/app/ip reported docket",
            "/app/matters reported Matter billing",
        )),
        (_B4("docket-sweep"), "DOCKET-SWEEP calendar-copy reviews: the daily docket counts "
         "every pending review the server reports, not the first 100"),
        (_B4("fixture-honesty"), "BUG-002 Ram's Documents Classification is provisioned, "
         "never seeded, and previews a classified name"),
        (_B4("foreign-associates"), "BUG-009/010/011/013 Ram walks a new instruction from "
         "every empty picker to a created and retired instruction"),
        (_B4("invoice-pdf"), "BUG-016 draft invoice PDF downloaded from the billing page is "
         "legible, one page and marked DRAFT"),
        (_B4("invoice-pdf"), "BUG-016 [prod-only] the reported invoices INVR-2026-028 and "
         "INVR-2026-068 download legible (read-only)"),
        (_B4("ip-create"), "BUG-001 BUG-002 Ram creates a two-class trademark that opens in "
         "view and records its Nice edition"),
        (_B4("madrid-portal"), "BUG-015 Madrid: Ram records an outbound IR choosing the basic "
         "mark docket through the picker"),
        (_B4("madrid-portal"), "BUG-015 client portal: every offered grant loads its "
         "shareable versions or says why there are none"),
        (_B4("madrid-portal"), "BUG-015 sweep: Madrid, client portal, renewals and reports "
         "ask for no internal record ID"),
        (_B4("matter-links"), "BUG-007 Ram finds a Matter by typing among 60+ Matters, links "
         "it and retires it at 1440x900"),
        (_B4("recordals"), "BUG-008 Ram uploads an instrument from the recordal form and both "
         "parties cite it"),
        (_B4("registry"), "BUG-012 Ram finds a docket beyond the first 50 by its number and "
         "records manual registry evidence through structured fields"),
        (_B4("watch"), "BUG-014 journal capture: 'Class 45' with captured evidence is "
         "recorded, listed and shown on the hit; a bad class token is refused at its field"),
        (_B4_ADJ("pickers"), "B4-ADJ-02 review queues find the Matter by typing and name it, "
         "never by id, at 1440x900"),
    )),
    "batch4-mobile": ("batch4-prod-mobile", (
        (_B4("calendar-year"), "ENH-017 [mobile] Year view opens on screen in one column at "
         "375 px, keeps chips legible, and opens a day"),
        (_B4("docket-sweep"), "[mobile] DOCKET-SWEEP calendar-copy reviews: the count and "
         "list state fit at 393px without horizontal page scroll"),
        (_B4("fixture-honesty"), "BUG-002 [mobile] Classification and its upload gate stay "
         "on screen without horizontal scroll"),
        (_B4("foreign-associates"), "[mobile] BUG-009/010/011/013 Ram walks the new "
         "instruction, records the quote and creates it at 393px"),
        (_B4("invoice-pdf"), "BUG-016 [mobile] draft invoice PDF journey works at 393px "
         "without page overflow"),
        (_B4("invoice-pdf"), "BUG-016 [prod-only] [mobile] the reported invoices download "
         "legible at 393px (read-only)"),
        (_B4("ip-create"), "BUG-001 BUG-002 [mobile] Ram creates a two-class trademark on a "
         "phone without horizontal scroll"),
        (_B4("madrid-portal"), "BUG-015 Madrid [mobile]: intake pickers fit a phone and never "
         "offer a dead choice"),
        (_B4("madrid-portal"), "BUG-015 client portal [mobile]: grant and publish controls "
         "fit a phone"),
        (_B4("matter-links"), "BUG-007 [mobile] Ram finds, links and retires a Matter on a "
         "phone without overflow"),
        (_B4("recordals"), "BUG-008 [mobile] the recordal journey works at Pixel 5 width "
         "without horizontal scroll"),
        (_B4("registry"), "BUG-012 [mobile] the registry journey works at phone width without "
         "horizontal scroll"),
        (_B4("watch"), "[mobile] BUG-014 journal capture works at 393px without horizontal "
         "page scroll"),
        (_B4_ADJ("pickers"), "B4-ADJ-02 [mobile] review queue Matter pickers fit a phone and "
         "name the Matter"),
    )),
    "batch4-governance-desktop": ("batch4-governance-prod-chromium", (
        (_B4("governance-ui"), "BUG-003/004 opposition governed-rule and calendar pickers are "
         "never dead selects"),
        (_B4("governance-ui"), "BUG-005/006 Ram proposes a calendar and sees the honest "
         "pending-approval state"),
    )),
    "batch4-governance-mobile": ("batch4-governance-prod-mobile", (
        (_B4("governance-ui"), "[mobile] BUG-003/004 opposition picker reasons and governance "
         "link fit 393px"),
        (_B4("governance-ui"), "[mobile] BUG-005 governance card controls fit 393px with a "
         "computed source hash"),
    )),
}
# Uday workbook 29 Nov 2026: every production case per role, exactly, as the
# test-legal tester against the exact serving release.
UDAY_NOV29_MANDATORY_CASES = {
    "uday-nov29-desktop": ("uday-nov29-prod-chromium", UDAY_NOV29_DESKTOP_CASES),
    "uday-nov29-mobile": ("uday-nov29-prod-mobile", UDAY_NOV29_MOBILE_CASES),
}
# Nov 27 workbook production roles, run by prod-verify as the test-legal tester
# in this order. Each role owes exactly the App-pinned cases of its file at its
# width, less the [local-only] ones its prod-ram project never selects.
NOV27_CONTRACT_VERSION = 1
NOV27_ROLES = {
    "nov27-tracking": ("nov27-tracking-prod-chromium", NOV27_TRACKING_FILE, "app-chromium"),
    "nov27-ocr": ("nov27-ocr-prod-chromium", NOV27_OCR_FILE, "app-chromium"),
    "nov27-statutes-desktop": (
        "nov27-statutes-prod-chromium", NOV27_BENCH_STATUTES_FILE, "app-chromium",
    ),
    "nov27-statutes-mobile": (
        "nov27-statutes-prod-mobile", NOV27_BENCH_STATUTES_FILE, "app-mobile",
    ),
    "nov27-notices": ("nov27-notices-prod-chromium", NOV27_NOTICE_FILE, "app-chromium"),
    "nov27-invoice-desktop": ("nov27-invoice-prod-chromium", NOV27_INVOICE_FILE, "app-chromium"),
    "nov27-invoice-mobile": ("nov27-invoice-prod-mobile", NOV27_INVOICE_FILE, "app-mobile"),
    "nov27-matter-desktop": ("nov27-matter-prod-chromium", NOV27_MATTER_FILE, "app-chromium"),
    "nov27-matter-mobile": ("nov27-matter-prod-mobile", NOV27_MATTER_FILE, "app-mobile"),
    "nov27-kyc": ("nov27-kyc-prod-chromium", NOV27_KYC_FILE, "app-chromium"),
}
# prod-verify matrix suites; each stays well inside the 38-minute job bound
# (the OCR role alone may wait on the document-processing cadence).
NOV27_PARTITIONS = {
    "nov27-a": ("nov27-tracking", "nov27-ocr"),
    "nov27-b": (
        "nov27-statutes-desktop", "nov27-statutes-mobile", "nov27-notices",
        "nov27-invoice-desktop", "nov27-invoice-mobile", "nov27-matter-desktop",
        "nov27-matter-mobile", "nov27-kyc",
    ),
}
NOV27_MANDATORY_CASES = {
    invocation: (project, tuple(
        (name, title_path[-1]) for app, name, title_path in APP_REQUIRED_CASES
        if app == app_project and name == file and "[local-only]" not in title_path[-1]
    ))
    for invocation, (project, file, app_project) in NOV27_ROLES.items()
}
# Ram workbook 2 Dec 2026: every production case per role, exactly, as the
# test-legal tester against the exact serving release.
RAM_DEC02_MANDATORY_CASES = {
    "ram-dec02-desktop": ("ram-dec02-prod-chromium", RAM_DEC02_DESKTOP_CASES),
    "ram-dec02-mobile": ("ram-dec02-prod-mobile", RAM_DEC02_MOBILE_CASES),
}
# Aishwarya workbook 3 Dec 2026: every production case per role, exactly, as the
# test-legal tester against the exact serving release.
NOVA_DEC03_MANDATORY_CASES = {
    "nova-dec03-desktop": ("nova-dec03-prod-chromium", NOVA_DEC03_DESKTOP_CASES),
    "nova-dec03-mobile": ("nova-dec03-prod-mobile", NOVA_DEC03_MOBILE_CASES),
}
GOVERNANCE_STATE = Path("deploy/ip-rule-governance-state.json")
GOVERNANCE_STATE_KEYS = {
    "schema_version", "enabled", "rollout_expires_at", "approved_by", "evidence",
}
TESTER_CATALOG_FILE = "ram-2026-09-05-bugs.spec.ts"
TESTER_PARTITION_CONTRACT = 3
TESTER_CANONICAL_FILES = {"canonical-native-discovery.json", "canonical-discovery.json"}
INDEX_FILES = {
    "ram-2026-10-10-prod.spec.ts": 4,
    "ram-2026-10-12-prod.spec.ts": 2,
}
OCT13_FILES = {
    "ram-2026-10-13-hearings.spec.ts": 2,
    "ram-2026-10-13-ip-portfolio.spec.ts": 4,
    "ram-2026-10-15-ip-controls.spec.ts": 34,
    "ram-2026-10-15-ip-renewal-tracker.spec.ts": 2,
    "ram-2026-10-17-calendar-readiness.spec.ts": 2,
    "ram-2026-10-17-ip-reminders.spec.ts": 4,
    "ram-2026-10-17-ip-tracker.spec.ts": 2,
    "ram-2026-10-22-prod.spec.ts": 1,
}


# Preserve the original51 oracle above; four references now use its existing
# reporting principal. Tuple order retains the two native discovery blocks.
OCT13_PARTITION_FILES = {
    "test-legal-write-oct13-a": (
        "ram-2026-10-13-hearings.spec.ts",
        "ram-2026-10-13-ip-portfolio.spec.ts",
        "ram-2026-10-15-ip-controls.spec.ts",
    ),
    "test-legal-write-oct13-b": (
        "ram-2026-10-15-ip-renewal-tracker.spec.ts",
        "ram-2026-10-17-calendar-readiness.spec.ts",
        "ram-2026-10-17-ip-reminders.spec.ts",
        "ram-2026-10-17-ip-tracker.spec.ts",
        "ram-2026-10-22-prod.spec.ts",
        NOV14_REFERENCE_FILE,
    ),
}
OCT13_PROJECT = "test-legal-write-prod-chromium"


class EvidenceError(ValueError):
    pass


def _require_current_oct13_namespace(invocation, *, project=None):
    if type(invocation) is not str:
        raise EvidenceError("invalid_release_or_invocation")
    if (
        (invocation.startswith("test-legal-write-oct13") or project == OCT13_PROJECT)
        and invocation not in OCT13_PARTITION_FILES
    ):
        raise EvidenceError("unreviewed_oct13_partition_invocation")


def _app_project_partition(binding):
    invocation = binding["invocation"]
    if invocation not in APP_PROJECT_PARTITIONS:
        if invocation.startswith("ci-app-"):
            raise EvidenceError("unreviewed_app_project_invocation")
        return None
    project = APP_PROJECT_PARTITIONS[invocation]
    expected = {
        f"--project={project}", "--config=playwright.app.config.ts",
        "--workers=1", "--retries=0", "--reporter=list",
        f"--output=test-results/{project}",
    }
    if (binding["config"] != "playwright.app.config.ts"
            or binding["project"] != project
            or len(binding["arguments"]) != len(expected)
            or set(binding["arguments"]) != expected):
        raise EvidenceError("app_project_binding_mismatch")
    return invocation


def _nov14_rows(rows, *, production=False, execution=False):
    files = {NOV14_REFERENCE_FILE, NOV14_DRAFT_FILE}
    selected = [row for row in rows if row["file"] in files]
    expected = Counter(
        (OCT13_PROJECT if production else project, file, (file, title))
        for project, file, title in NOV14_APP_CASES
        if not production or file == NOV14_REFERENCE_FILE
    )
    if (Counter((row["project_name"], row["file"], tuple(row["title_path"]))
                for row in selected) != expected
            or len({row["id"] for row in selected}) != len(selected)
            or any(row["project_id"] != row["project_name"]
                   or type(row["retries"]) is not int or row["retries"] != 0
                   or type(row["repeat_each_index"]) is not int or row["repeat_each_index"] != 0
                   or row["expected_status"] != "passed" for row in selected)):
        raise EvidenceError("nov14_required_case_identity_mismatch")
    if execution and any(
        row["status"] != "expected" or len(row["results"]) != 1
        or row["results"][0]["status"] != "passed"
        or type(row["results"][0]["retry"]) is not int or row["results"][0]["retry"] != 0
        for row in selected
    ):
        raise EvidenceError("nov14_required_case_not_passed")
    return selected


def _nov15_rows(rows, *, execution=False):
    selected = [row for row in rows if row["file"] == NOV15_DRAFT_FILE]
    expected = Counter((project, file, (file, title)) for project, file, title in NOV15_APP_CASES)
    if (Counter((row["project_name"], row["file"], tuple(row["title_path"])) for row in selected) != expected
            or len({row["id"] for row in selected}) != len(selected)
            or any(row["project_id"] != row["project_name"]
                   or type(row["retries"]) is not int or row["retries"] != 0
                   or type(row["repeat_each_index"]) is not int or row["repeat_each_index"] != 0
                   or row["expected_status"] != "passed" for row in selected)):
        raise EvidenceError("nov15_required_case_identity_mismatch")
    if execution and any(
        row["status"] != "expected" or len(row["results"]) != 1
        or row["results"][0]["status"] != "passed"
        or type(row["results"][0]["retry"]) is not int or row["results"][0]["retry"] != 0
        for row in selected
    ):
        raise EvidenceError("nov15_required_case_not_passed")
    return selected


def _app_inventory(canonical):
    rows = canonical["tests"]
    batch5 = [row for row in rows if row["file"] in BATCH5_FILES]
    _nov14_rows(rows)
    _nov15_rows(rows)
    motor = [row for row in rows if row["file"] == MOTOR_STATUTE_FILE
             and row["title_path"][-1].startswith(MOTOR_STATUTE_TITLE_PREFIX)]
    motor_ids = {row["id"] for row in motor}
    expected_motor = Counter(
        ("app-chromium", MOTOR_STATUTE_FILE,
         (MOTOR_STATUTE_FILE, f"{MOTOR_STATUTE_TITLE_PREFIX}{limits} of 259"))
        for limits in MOTOR_STATUTE_RANGES
    )
    if (Counter(_app_skip_identity(row) for row in motor) != expected_motor
            or any(row["expected_status"] != "passed" for row in motor)):
        raise EvidenceError("motor_vehicles_statute_inventory_mismatch")
    compact = [row for row in rows if row["file"] == COMPACT_MATTER_FILE
               and row["title_path"][1:-1] == [COMPACT_MATTER_SUITE]]
    expected_compact = Counter(
        (project, COMPACT_MATTER_FILE, (COMPACT_MATTER_FILE, COMPACT_MATTER_SUITE, title))
        for project, title in COMPACT_MATTER_TITLES.items()
    )
    if (Counter(_app_skip_identity(row) for row in compact) != expected_compact
            or any(row["expected_status"] != "passed" for row in compact)):
        raise EvidenceError("compact_matter_inventory_mismatch")
    additive_ids = motor_ids | {row["id"] for row in compact}
    legacy = [row for row in rows
              if row["id"] not in additive_ids
              and row["file"] not in (*BATCH5_FILES, NOV14_REFERENCE_FILE, NOV14_DRAFT_FILE, NOV15_DRAFT_FILE)]
    if batch5 or BATCH5_CASE_COUNTS:
        _batch5_rows(batch5, {"app-chromium": 0, "app-mobile": 1}, include_moved=False)
    if (Counter(row["project_name"] for row in rows) != APP_PROJECT_COUNTS
            or Counter(row["project_name"] for row in legacy) != APP_BASE_PROJECT_COUNTS
            or len({row["id"] for row in rows}) != sum(APP_PROJECT_COUNTS.values())
            or [row["project_name"] for row in legacy] != [
                project for project, count in APP_BASE_PROJECT_COUNTS.items() for _ in range(count)
            ]
            or len(set(APP_EXPECTED_SKIPS)) != 22
            or not set(APP_EXPECTED_SKIPS).issubset({_app_skip_identity(row) for row in rows})
            or not set(APP_REQUIRED_CASES).issubset({_app_skip_identity(row) for row in rows})
            or any(row["project_id"] != row["project_name"] for row in rows)
            or any(row["retries"] != 0 or row["repeat_each_index"] != 0
                   or row["results"] for row in rows)
            or canonical["configuration"]["workers"] != 1
            or canonical["global_error_count"] != 0
            or canonical["report_status"] != "passed"
            or any(canonical["stats"][key] for key in ("expected", "unexpected", "flaky"))
            or len(canonical["projects"]) != len(APP_PROJECT_COUNTS)
            or {(p["id"], p["name"]) for p in canonical["projects"]}
            != {(project, project) for project in APP_PROJECT_COUNTS}
            or any(p["retries"] != 0 or p["repeatEach"] != 1
                   for p in canonical["projects"])):
        raise EvidenceError("app_canonical_inventory_mismatch")
    return rows


def _batch5_counts():
    if (set(BATCH5_CASE_COUNTS) != set(BATCH5_FILES)
            or any(type(counts) not in (tuple, list) or len(counts) != 2
                   or any(type(count) is not int or count < 0 for count in counts)
                   or counts[0] < 1 for counts in BATCH5_CASE_COUNTS.values())
            or BATCH5_CASE_COUNTS[BATCH5_FILES[0]][1] < 1):
        raise EvidenceError("unreviewed_batch5_case_counts")
    return {**BATCH5_CASE_COUNTS, **{file: (1, 1) for file, _ in BATCH5_MOVED_CASES}}


def _batch5_partition(binding):
    invocation, project = binding["invocation"], binding.get("project")
    if invocation not in BATCH5_PROJECTS:
        if invocation.startswith("batch5") or project in BATCH5_PROJECTS.values():
            raise EvidenceError("unreviewed_batch5_invocation")
        return None
    expected_project = BATCH5_PROJECTS[invocation]
    expected = {
        "--config=playwright.prod-ram.config.ts", f"--project={expected_project}",
        "--workers=1", "--retries=0", "--reporter=list", f"--output=test-results/{invocation}",
    }
    if (binding["config"] != "playwright.prod-ram.config.ts" or project != expected_project
            or len(binding["arguments"]) != len(expected) or set(binding["arguments"]) != expected):
        raise EvidenceError("batch5_role_binding_mismatch")
    _batch5_counts()
    return invocation


def _batch5_rows(rows, projects, *, include_moved=True):
    counts = _batch5_counts()
    if not include_moved:
        counts = {file: pair for file, pair in counts.items() if file in BATCH5_FILES}
    expected = Counter({(file, project): pair[index]
                        for file, pair in counts.items() for project, index in projects.items()
                        if pair[index]})
    if (Counter((row["file"], row["project_name"]) for row in rows) != expected
            or len({row["id"] for row in rows}) != len(rows)
            or any(row["project_id"] != row["project_name"]
                   or ("[mobile]" in row["title_path"][-1]) != (projects[row["project_name"]] == 1)
                   or "[local-only]" in row["title_path"][-1]
                   or row["retries"] != 0 or row["repeat_each_index"] != 0 for row in rows)):
        raise EvidenceError("batch5_case_inventory_mismatch")
    for file, title in BATCH5_MOVED_CASES:
        if file not in counts:
            continue
        expected_titles = {
            project: ("[mobile] " if index else "") + title for project, index in projects.items()
        }
        if any(row["title_path"] != [file, expected_titles[row["project_name"]]]
               for row in rows if row["file"] == file):
            raise EvidenceError("batch5_moved_case_identity_mismatch")
    for file, cases in BATCH5_CASE_PROOF_SCOPES.items():
        expected_cases = Counter(
            (project, (file, title))
            for project, index in projects.items() for title in cases
            if ("[mobile]" in title) == (index == 1)
        )
        actual_cases = Counter(
            (row["project_name"], tuple(row["title_path"]))
            for row in rows if row["file"] == file
        )
        if actual_cases != expected_cases:
            raise EvidenceError("batch5_required_case_identity_mismatch")
    return rows


def _check_batch5_selection(binding, selected, canonical, *, execution=False):
    invocation = _batch5_partition(binding)
    if invocation is None:
        raise EvidenceError("unreviewed_batch5_invocation")
    projects = {project: index for index, project in enumerate(BATCH5_PROJECTS.values())}
    all_rows = [row for row in canonical["tests"] if row["project_name"] in projects]
    _batch5_rows(all_rows, projects)
    expected = [row for row in all_rows if row["project_name"] == BATCH5_PROJECTS[invocation]]
    if (canonical["global_error_count"] or canonical["report_status"] != "passed"
            or any(row["results"] for row in canonical["tests"])
            or selected["projects"] != canonical["projects"]
            or selected["configuration"] != canonical["configuration"]
            or [_tester_case_identity(row) for row in selected["tests"]]
            != [_tester_case_identity(row) for row in expected]):
        raise EvidenceError("batch5_canonical_selection_mismatch")
    if execution:
        if (selected["global_error_count"] or selected["report_status"] != "passed"
                or any(row["status"] != "expected" or len(row["results"]) != 1
                       or row["results"][0]["status"] != "passed"
                       or row["results"][0]["retry"] != 0 for row in selected["tests"])):
            raise EvidenceError("batch5_case_not_passed")
        _batch5_proofs(selected)
    elif selected["global_error_count"] or any(row["results"] for row in selected["tests"]):
        raise EvidenceError("batch5_discovery_executed_tests")


def _batch5_proofs(document):
    scopes = []
    for row in document["tests"]:
        annotations = row["annotations"] + row["results"][0]["annotations"]
        declared = {item.get("description") for item in annotations if item["type"] == "caseops-b5-proof"}
        moved = row["file"] in {file for file, _ in BATCH5_MOVED_CASES}
        cases = BATCH5_CASE_PROOF_SCOPES.get(row["file"])
        if cases is not None:
            if len(row["title_path"]) != 2 or row["title_path"][0] != row["file"]:
                raise EvidenceError("batch5_required_case_identity_mismatch")
            expected = cases.get(row["title_path"][1])
            if expected is None:
                raise EvidenceError("batch5_required_case_identity_mismatch")
        else:
            expected = "legacy-workflow-outcome" if moved else BATCH5_PROOF_SCOPES[row["file"]]
        if (not moved and declared != {expected}) or (moved and declared and declared != {expected}):
            raise EvidenceError("batch5_proof_scope_mismatch")
        receipts = [item for item in annotations if item["type"] == REPORTED_DRAFT_ANNOTATION]
        if row["file"] == "ram-2026-11-11-drafting.spec.ts":
            if not receipts:
                raise EvidenceError("missing_reported_draft_proof")
            for item in receipts:
                _reported_draft_description(item.get("description"))
            if any(sum(item["type"] == REPORTED_DRAFT_ANNOTATION for item in channel) > 1
                   for channel in (row["annotations"], row["results"][0]["annotations"])):
                raise EvidenceError("duplicate_reported_draft_proof")
        elif receipts:
            raise EvidenceError("reported_draft_proof_scope_mismatch")
        scopes.append({"id": row["id"], "file": row["file"], "scope": expected})
    return scopes


def _batch5_source_hashes(root):
    files = ("playwright.app.config.ts", "playwright.prod-ram.config.ts",
             "scripts/prod_playwright_evidence.py", REPORTER, *BATCH5_PROOF_HELPERS,
             f"tests/e2e/{NOV14_REFERENCE_FILE}",
             *(f"tests/e2e/{file}" for file in (*BATCH5_FILES, *(file for file, _ in BATCH5_MOVED_CASES))))
    if any(not (root / file).is_file() or (root / file).is_symlink() for file in files):
        raise EvidenceError("missing_or_linked_batch5_source")
    return {file: _hash(root / file) for file in files}


def _app_skip_identity(row):
    return row["project_name"], row["file"], tuple(row["title_path"])


def _in_app_range(invocation, file):
    low, high = APP_FILE_RANGES.get(invocation, (None, None))
    return (low is None or file >= low) and (high is None or file < high)


def _app_file_filters(root, binding):
    """Exact checked-in spec files of one app-chromium range, as CLI filters."""
    invocation = _app_project_partition(binding)
    if invocation not in APP_FILE_RANGES:
        return []
    directory = root / APP_TEST_DIR
    names = sorted(
        path.relative_to(directory).as_posix()
        for path in directory.rglob("*.spec.ts") if path.is_file()
    )
    selected = [name for name in names if _in_app_range(invocation, name)]
    if not selected:
        raise EvidenceError("empty_app_file_range")
    files = "|".join(re.escape(name).replace("/", r"[/\\]") for name in selected)
    return [rf"(?:^|[/\\])(?:{files})$"]


def _source_file_filters(root, binding):
    return [*_tester_file_filters(binding), *_app_file_filters(root, binding)]


def _check_app_selection(binding, selected, canonical, *, execution=False):
    invocation = _app_project_partition(binding)
    if invocation is None:
        raise EvidenceError("unreviewed_app_project_binding")
    project = APP_PROJECT_PARTITIONS[invocation]

    def owned(row):
        return row["project_name"] == project and _in_app_range(invocation, row["file"])

    expected = [row for row in _app_inventory(canonical) if owned(row)]
    if (selected["configuration"] != canonical["configuration"]
            # FullConfig retains every declaration even for --project. Only
            # native test rows are selected; the declaration map stays whole.
            or selected["projects"] != canonical["projects"]
            or [_tester_case_identity(row) for row in selected["tests"]]
            != [_tester_case_identity(row) for row in expected]):
        raise EvidenceError("app_project_selection_mismatch")
    if not execution:
        if (selected["global_error_count"] or selected["report_status"] != "passed"
                or any(row["results"] for row in selected["tests"])
                or any(selected["stats"][key] for key in ("expected", "unexpected", "flaky"))):
            raise EvidenceError("app_project_discovery_executed_tests")
        return
    allowed_skips = {
        row for row in APP_EXPECTED_SKIPS
        if row[0] == project and _in_app_range(invocation, row[1])
    }
    # A selected App partition owns its share of the six-case reviewed cohort.
    _nov14_rows([row for row in canonical["tests"] if not owned(row)]
                + selected["tests"], execution=False)
    _nov15_rows([row for row in canonical["tests"] if not owned(row)]
                + selected["tests"], execution=False)
    actual_skips = set()
    for row in selected["tests"]:
        attempts = row["results"]
        if len(attempts) != 1 or attempts[0]["retry"] != 0:
            raise EvidenceError("app_project_attempt_mismatch")
        actual = attempts[0]["status"]
        if actual == "skipped" and row["status"] == "skipped":
            actual_skips.add(_app_skip_identity(row))
        elif actual != "passed" or row["status"] != "expected":
            raise EvidenceError("app_project_case_not_passed")
    if actual_skips != allowed_skips:
        raise EvidenceError("app_project_skip_inventory_mismatch")


def _tester_partition(binding):
    invocation = binding["invocation"]
    _require_current_oct13_namespace(invocation, project=binding.get("project"))
    if invocation not in TESTER_PARTITIONS:
        return None
    if binding["config"] != "playwright.prod-ram.config.ts":
        raise EvidenceError("tester_partition_config_mismatch")
    if binding["project"] != TESTER_PARTITIONS[invocation]:
        raise EvidenceError("tester_partition_project_mismatch")
    if "--workers=1" not in binding["arguments"] or "--retries=0" not in binding["arguments"]:
        raise EvidenceError("tester_partition_serial_zero_retry_required")
    return invocation


def _tester_inventory(canonical):
    projects = set(TESTER_PARTITIONS.values())
    rows = [row for row in canonical["tests"] if row["project_name"] in projects]
    if any(row["file"] in {NOV14_DRAFT_FILE, NOV15_DRAFT_FILE} for row in canonical["tests"]):
        raise EvidenceError("local_draft_quality_in_production_inventory")
    _nov14_rows(rows, production=True)
    if not rows or len({row["id"] for row in rows}) != len(rows):
        raise EvidenceError("empty_or_duplicate_tester_canonical_inventory")
    expected_counts = Counter()
    for invocation, count in TESTER_PARTITION_COUNTS.items():
        expected_counts[TESTER_PARTITIONS[invocation]] += count
    if Counter(row["project_name"] for row in rows) != expected_counts:
        raise EvidenceError("reviewed_tester_partition_counts_mismatch")
    semantic_cases = {
        (row["file"], tuple(row["title_path"]), row["repeat_each_index"])
        for row in rows
    }
    if len(semantic_cases) != len(rows):
        raise EvidenceError("duplicate_tester_semantic_identity")
    for project, expected_files in (
        (TESTER_PARTITIONS["tester-index"], INDEX_FILES), (OCT13_PROJECT, {**OCT13_FILES, NOV14_REFERENCE_FILE: 4})
    ):
        actual = Counter(
            Path(row["file"]).name
            for row in rows
            if row["project_name"] == project
        )
        if actual != Counter(expected_files):
            raise EvidenceError("mandatory_tester_partition_inventory_mismatch")
    core = [row for row in rows if row["project_name"] == TESTER_PARTITIONS["tester"]]
    if not core or any(Path(row["file"]).name in INDEX_FILES | OCT13_FILES for row in core):
        raise EvidenceError("tester_core_partition_overlap")
    if sum(Path(row["file"]).name == TESTER_CATALOG_FILE for row in core) != (
        TESTER_PARTITION_COUNTS["tester-catalog"]
    ):
        raise EvidenceError("mandatory_tester_catalog_inventory_mismatch")
    return rows


def _tester_selected_rows(canonical, invocation):
    rows = [row for row in _tester_inventory(canonical)
            if row["project_name"] == TESTER_PARTITIONS[invocation]]
    if invocation in {"tester", "tester-catalog"}:
        rows = [row for row in rows if (Path(row["file"]).name == TESTER_CATALOG_FILE)
                == (invocation == "tester-catalog")]
    elif invocation in OCT13_PARTITION_FILES:
        rows = [row for row in rows if Path(row["file"]).name in OCT13_PARTITION_FILES[invocation]]
    return rows


def _tester_file_filters(binding):
    invocation = _tester_partition(binding)
    if invocation in OCT13_PARTITION_FILES:
        files = "|".join(re.escape(name) for name in OCT13_PARTITION_FILES[invocation])
        return [rf"(?:^|[/\\])(?:{files})$"]
    if invocation not in {"tester", "tester-catalog"}:
        return []
    catalog = rf"(?:^|[/\\]){re.escape(TESTER_CATALOG_FILE)}$"
    return [catalog if invocation == "tester-catalog" else rf"^(?!.*{catalog}).*$"]


def _check_tester_selection(binding, discovery, canonical, *, execution=False):
    invocation = _tester_partition(binding)
    if invocation is None:
        raise EvidenceError("unreviewed_tester_partition_binding")
    expected = [
        _tester_case_identity(row) for row in _tester_selected_rows(canonical, invocation)
    ]
    if [_tester_case_identity(row) for row in discovery["tests"]] != expected:
        raise EvidenceError("tester_partition_selection_mismatch")
    if binding["invocation"] == "test-legal-write-oct13-b":
        _nov14_rows(discovery["tests"], production=True, execution=execution)


def _tester_case_identity(row):
    return (
        row["id"], _identity(row), tuple(row["tags"]),
        row["retries"], row["repeat_each_index"],
    )


def _check_mandatory_cases(batch, project, cases, binding, document, *, execution=False):
    """Require exactly ``cases`` (file, title), each an actual zero-retry pass."""
    if (
        binding["config"] != "playwright.prod-ram.config.ts"
        or binding["project"] != project
        or not {
            "--config=playwright.prod-ram.config.ts", f"--project={project}",
            "--workers=1", "--retries=0",
        }.issubset(binding["arguments"])
        or type(document["configuration"]["workers"]) is not int
        or document["configuration"]["workers"] != 1
    ):
        raise EvidenceError(f"{batch}_role_binding_mismatch")
    rows = document["tests"]
    # Evidence stores titles in their privacy-minimized form (a query string is redacted).
    expected = Counter(
        (_safe(file, {}), (_safe(file, {}), _safe(title, {}))) for file, title in cases
    )
    if len(rows) != len(cases) or Counter(
        (row["file"], tuple(row["title_path"])) for row in rows
    ) != expected or any(
        row["project_id"] != project or row["project_name"] != project
        or type(row["retries"]) is not int or row["retries"] != 0
        or type(row["repeat_each_index"]) is not int or row["repeat_each_index"] != 0
        for row in rows
    ):
        raise EvidenceError(f"mandatory_{batch}_case_inventory_mismatch")
    if any(row["expected_status"] != "passed" for row in rows) or execution and (
        any(
            row["status"] != "expected" or len(row["results"]) != 1
            or row["results"][0]["status"] != "passed"
            or type(row["results"][0]["retry"]) is not int or row["results"][0]["retry"] != 0
            for row in rows
        )
        or document["report_status"] != "passed" or document["global_error_count"] != 0
    ):
        raise EvidenceError(f"mandatory_{batch}_case_not_passed")


def _check_batch3_evidence(binding, document, *, execution=False):
    expected = BATCH3_MANDATORY_CASES.get(binding["invocation"])
    if expected is None:
        return
    project, file, title = expected
    _check_mandatory_cases(
        "batch3", project, ((file, title),), binding, document, execution=execution,
    )


def _check_batch4_evidence(binding, document, *, execution=False):
    expected = BATCH4_MANDATORY_CASES.get(binding["invocation"])
    if expected is None:
        return
    project, cases = expected
    _check_mandatory_cases("batch4", project, cases, binding, document, execution=execution)


def _check_uday_nov29_evidence(binding, document, *, execution=False):
    invocation, project = binding["invocation"], binding.get("project")
    expected = UDAY_NOV29_MANDATORY_CASES.get(invocation)
    if expected is None:
        if invocation.startswith("uday-nov29") or project in {
            role_project for role_project, _ in UDAY_NOV29_MANDATORY_CASES.values()
        }:
            raise EvidenceError("unreviewed_uday_nov29_invocation")
        return
    project, cases = expected
    _check_mandatory_cases("uday_nov29", project, cases, binding, document, execution=execution)


def _check_nov27_evidence(binding, document, *, execution=False):
    expected = NOV27_MANDATORY_CASES.get(binding["invocation"])
    if expected is None:
        if binding["invocation"].startswith("nov27") or binding.get("project") in {
            project for project, _, _ in NOV27_ROLES.values()
        }:
            raise EvidenceError("unreviewed_nov27_invocation")
        return
    project, cases = expected
    _check_mandatory_cases("nov27", project, cases, binding, document, execution=execution)


def _check_ram_dec02_evidence(binding, document, *, execution=False):
    invocation, project = binding["invocation"], binding.get("project")
    expected = RAM_DEC02_MANDATORY_CASES.get(invocation)
    if expected is None:
        if invocation.startswith("ram-dec02") or project in {
            role_project for role_project, _ in RAM_DEC02_MANDATORY_CASES.values()
        }:
            raise EvidenceError("unreviewed_ram_dec02_invocation")
        return
    project, cases = expected
    _check_mandatory_cases("ram_dec02", project, cases, binding, document, execution=execution)


def _check_nova_dec03_evidence(binding, document, *, execution=False):
    invocation, project = binding["invocation"], binding.get("project")
    expected = NOVA_DEC03_MANDATORY_CASES.get(invocation)
    if expected is None:
        if invocation.startswith("nova-dec03") or project in {
            role_project for role_project, _ in NOVA_DEC03_MANDATORY_CASES.values()
        }:
            raise EvidenceError("unreviewed_nova_dec03_invocation")
        return
    project, cases = expected
    _check_mandatory_cases("nova_dec03", project, cases, binding, document, execution=execution)


def nov27_contract(root: Path):
    """Prove the serving checkout owns every Nov 27 spec and production project."""
    for file in dict.fromkeys(file for _, file, _ in NOV27_ROLES.values()):
        path = root / "tests/e2e" / file
        if path.is_symlink() or not path.is_file():
            raise EvidenceError("missing_or_linked_nov27_source")
    config = root / "playwright.prod-ram.config.ts"
    if config.is_symlink() or not config.is_file():
        raise EvidenceError("missing_or_linked_nov27_source")
    source = config.read_text(encoding="utf-8")
    roles = {}
    for invocation, (project, _, _) in NOV27_ROLES.items():
        cases = NOV27_MANDATORY_CASES[invocation][1]
        if source.count(f'name: "{project}"') != 1 or not cases:
            raise EvidenceError("unreviewed_nov27_role")
        roles[invocation] = {"project": project, "cases": len(cases)}
    if sorted(role for members in NOV27_PARTITIONS.values() for role in members) != sorted(roles):
        raise EvidenceError("unreviewed_nov27_partition")
    return {"nov27_contract": NOV27_CONTRACT_VERSION, "partitions": NOV27_PARTITIONS,
            "roles": roles}


def batch4_governance_state(root: Path) -> bool:
    """Return the serving release's checked-in rule-governance switch, strictly."""
    try:
        state = _json(root / GOVERNANCE_STATE)
    except EvidenceError:
        raise EvidenceError("invalid_rule_governance_state") from None
    if (
        not isinstance(state, dict) or set(state) != GOVERNANCE_STATE_KEYS
        or type(state["schema_version"]) is not int or state["schema_version"] != 1
        or type(state["enabled"]) is not bool
    ):
        raise EvidenceError("invalid_rule_governance_state")
    return state["enabled"]


def _check_notes22_evidence(binding, document, *, execution=False):
    _require_current_oct13_namespace(binding["invocation"], project=binding.get("project"))
    if binding["invocation"] != "test-legal-write-oct13-b":
        return
    project = "test-legal-write-prod-chromium"
    file = "ram-2026-10-22-prod.spec.ts"
    title = "NOTES22 newest three of four saved notes persist after reload at 1280px and 393px"
    if (
        binding["config"] != "playwright.prod-ram.config.ts"
        or binding["project"] != project
        or not {"--config=playwright.prod-ram.config.ts", f"--project={project}",
                "--workers=1", "--retries=0"}.issubset(binding["arguments"])
        or type(document["configuration"]["workers"]) is not int
        or document["configuration"]["workers"] != 1
    ):
        raise EvidenceError("notes22_role_binding_mismatch")
    rows = [row for row in document["tests"] if row["file"] == file]
    if len(rows) != 1:
        raise EvidenceError("mandatory_notes22_case_inventory_mismatch")
    row = rows[0]
    if (
        row["project_id"] != project or row["project_name"] != project
        or row["title_path"] != [file, title]
        or type(row["retries"]) is not int or row["retries"] != 0
        or type(row["repeat_each_index"]) is not int or row["repeat_each_index"] != 0
    ):
        raise EvidenceError("mandatory_notes22_case_inventory_mismatch")
    if row["expected_status"] != "passed" or execution and (
        row["status"] != "expected" or len(row["results"]) != 1
        or row["results"][0]["status"] != "passed"
        or type(row["results"][0]["retry"]) is not int or row["results"][0]["retry"] != 0
        or document["report_status"] != "passed" or document["global_error_count"] != 0
    ):
        raise EvidenceError("mandatory_notes22_case_not_passed")


def _json(path: Path):
    if not path.is_file() or path.stat().st_size > LIMIT:
        raise EvidenceError("missing_or_oversized_report")
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (UnicodeError, ValueError):
        raise EvidenceError("invalid_utf8_json") from None


def _write(path: Path, value) -> None:
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write("\n")


def _hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _safe(value, env) -> str:
    result = str(value)
    for key, secret in env.items():
        if (
            re.search(r"PASSWORD|SECRET|TOKEN|API_KEY|COOKIE|AUTH", key, re.I)
            and len(secret) >= 4
        ):
            result = result.replace(secret, "[redacted]")
    # Annotation descriptions are evidence, not a response-body or attachment channel.
    if re.search(
        r"[{}<>]|authorization\s*:|cookie\s*:|\b(?:body|payload)\s*[:=]", result, re.I
    ):
        return "[redacted structured annotation]"
    result = re.sub(r"https?://\S+", "[url-redacted]", result)
    result = re.sub(
        r"[^\s?]*\?[^\s]+|\bBearer\s+\S+", "[query-or-token-redacted]", result, flags=re.I
    )
    result = re.sub(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}", "[email-redacted]", result)
    return result


def _reported_draft_description(description):
    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError
            result[key] = value
        return result

    try:
        if type(description) is not str or len(description.encode("utf-8")) > 1024:
            raise ValueError
        proof = json.loads(description, object_pairs_hook=unique_object)
        if (type(proof) is not dict or proof.keys() != REPORTED_DRAFT_PROOF.keys()
                or any(type(proof[key]) is not type(value) or proof[key] != value
                       for key, value in REPORTED_DRAFT_PROOF.items())):
            raise ValueError
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise EvidenceError("invalid_reported_draft_proof") from None
    # Emit only reviewed constants, never arbitrary structured annotation data.
    return json.dumps(REPORTED_DRAFT_PROOF, sort_keys=True, separators=(",", ":"))


def _annotations(items, env):
    return [
        {
            "type": _safe(item.get("type", ""), env),
            "description": (_reported_draft_description(item.get("description"))
                            if item.get("type") == REPORTED_DRAFT_ANNOTATION
                            else _safe(item.get("description", ""), env)),
        }
        for item in items
    ]


def _inventory(document, env):
    rows = []

    def visit(suite, titles):
        titles = [*titles, suite.get("title", "")]
        for spec in suite.get("specs", []):
            for ordinal, test in enumerate(spec.get("tests", [])):
                rows.append(
                    {
                        "id": f"{spec['id']}:{test['projectId']}:{ordinal}",
                        "native_spec_id": spec["id"],
                        "file": _safe(spec["file"], env),
                        "line": spec["line"],
                        "column": spec.get("column", 0),
                        "tags": spec["tags"],
                        "title_path": [
                            _safe(title, env) for title in [*titles, spec["title"]]
                        ],
                        "project_id": test["projectId"],
                        "project_name": test["projectName"],
                        "expected_status": test.get("expectedStatus"),
                        "status": test.get("status"),
                        "timeout": test["timeout"],
                        "retries": test["retries"],
                        "repeat_each_index": test["repeatEachIndex"],
                        "annotations": _annotations(test.get("annotations", []), env),
                        "results": [
                            {
                                "status": result["status"],
                                "retry": result["retry"],
                                "duration": result.get("duration", 0),
                                "worker_index": result.get("workerIndex"),
                                "parallel_index": result.get("parallelIndex"),
                                "start_time": result.get("startTime"),
                                "error_count": len(result.get("errors", [])),
                                "network_evidence": result.get(
                                    "networkEvidence", {"status": "absent"}
                                ),
                                "annotations": _annotations(
                                    result.get("annotations", []), env
                                ),
                            }
                            for result in test.get("results", [])
                        ],
                    }
                )
        for child in suite.get("suites", []):
            visit(child, titles)

    for suite in document.get("suites", []):
        visit(suite, [])
    ids = [row["id"] for row in rows]
    if not ids or len(set(ids)) != len(ids):
        raise EvidenceError("empty_or_duplicate_inventory")
    return rows


def _native(path, binding, env, phase):
    document = _json(path)
    if (
        document.get("release_sha") != binding["release_sha"]
        or document.get("invocation") != binding["invocation"]
        or document.get("phase") != phase
    ):
        raise EvidenceError("native_invocation_binding_mismatch")
    config = document["config"]
    if Path(config["configFile"]).resolve() != Path(binding["config_path"]).resolve():
        raise EvidenceError("native_config_mismatch")
    root = Path(binding["config_path"]).parent.resolve()
    for directory in [config["rootDir"], *[p["testDir"] for p in config["projects"]]]:
        if not Path(directory).resolve().is_relative_to(root):
            raise EvidenceError("native_test_directory_outside_checkout")
    projects = [
        {
            **{
                key: p[key]
                for key in ("id", "name", "retries", "repeatEach", "timeout")
            },
            "test_directory": Path(p["testDir"]).resolve().relative_to(root).as_posix(),
        }
        for p in config["projects"]
    ]
    options = dict(argument[2:].split("=", 1) for argument in binding["arguments"])
    if (
        type(config["workers"]) is not int
        or config["workers"] <= 0
        or ("workers" in options and config["workers"] != int(options["workers"]))
        or ("retries" in options and options["retries"] != "0")
        or len({(p["id"], p["name"]) for p in projects}) != len(projects)
        or any(
            type(p["retries"]) is not int
            or p["retries"] != 0
            or type(p["repeatEach"]) is not int
            or p["repeatEach"] != 1
            for p in projects
        )
    ):
        raise EvidenceError("native_zero_retry_configuration_mismatch")
    rows = _inventory(document, env)
    for row in rows:
        source = (Path(config["rootDir"]) / row["file"]).resolve()
        if not source.is_relative_to(root) or not source.is_file():
            raise EvidenceError("native_spec_outside_or_missing_from_checkout")
    requested = binding["project"]
    if requested and requested not in {row["project_name"] for row in rows}:
        raise EvidenceError("native_project_mismatch")
    if any(
        (row["project_id"], row["project_name"])
        not in {(p["id"], p["name"]) for p in projects}
        for row in rows
    ):
        raise EvidenceError("undeclared_native_project")
    for row in rows:
        if (
            type(row["retries"]) is not int
            or row["retries"] != 0
            or type(row["repeat_each_index"]) is not int
            or row["repeat_each_index"] != 0
            or type(row["line"]) is not int
            or row["line"] < 1
            or type(row["column"]) is not int
            or row["column"] < 1
            or not all(isinstance(title, str) for title in row["title_path"])
            or not isinstance(row["tags"], list)
            or not all(isinstance(tag, str) for tag in row["tags"])
        ):
            raise EvidenceError("native_case_metadata_mismatch")
    stats = {
        key: document["stats"][key]
        for key in (
            "startTime",
            "duration",
            "expected",
            "skipped",
            "unexpected",
            "flaky",
        )
    }
    if sum(stats[key] for key in ("expected", "skipped", "unexpected", "flaky")) != len(
        rows
    ):
        raise EvidenceError("native_stats_inventory_mismatch")
    if Counter(row["status"] for row in rows) != Counter(
        {key: stats[key] for key in ("expected", "skipped", "unexpected", "flaky")}
    ):
        raise EvidenceError("native_stats_outcome_mismatch")
    return {
        "binding": binding,
        "projects": projects,
        "configuration": {
            "workers": config["workers"],
            "root_directory": Path(config["rootDir"])
            .resolve()
            .relative_to(root)
            .as_posix(),
        },
        "tests": rows,
        "stats": stats,
        "global_error_count": len(document.get("errors", [])),
        "report_status": document["status"],
    }


def _identity(row):
    return (
        row["native_spec_id"],
        row["project_id"],
        row["project_name"],
        row["file"],
        row["line"],
        row["column"],
        tuple(row["title_path"]),
    )


def _progress(path: Path, binding, result, env, native_errors) -> None:
    if not path.is_file() or path.stat().st_size > LIMIT:
        raise EvidenceError("missing_or_oversized_progress")
    try:
        content = path.read_text(encoding="utf-8")
        rows = [json.loads(line) for line in content.splitlines()]
    except (UnicodeError, ValueError):
        raise EvidenceError("invalid_progress_json") from None
    if not content.endswith("\n") or len(rows) < 2:
        raise EvidenceError("incomplete_progress")
    if not all(isinstance(row, dict) for row in rows):
        raise EvidenceError("progress_event_schema_mismatch")
    started, completion = rows[0], rows[-1]
    if (
        set(started) != {"event", "release_sha", "invocation"}
        or started["event"] != "invocation_started"
        or started["release_sha"] != binding["release_sha"]
        or started["invocation"] != binding["invocation"]
        or set(completion) != {"event", "status", "test_count"}
        or completion["event"] != "session_finished"
        or completion["status"] != result["report_status"]
        or type(completion["test_count"]) is not int
        or completion["test_count"] != len(result["tests"])
    ):
        raise EvidenceError("progress_binding_or_completion_mismatch")
    collections = [row for row in rows[1:-1] if row.get("event") == "collection"]
    if len(collections) != 1:
        raise EvidenceError("progress_collection_mismatch")
    collection = collections[0]
    if (
        set(collection) != {"event", "release_sha", "invocation", "suites"}
        or collection["release_sha"] != binding["release_sha"]
        or collection["invocation"] != binding["invocation"]
    ):
        raise EvidenceError("progress_collection_mismatch")
    collected = _inventory(collection, env)

    def identity(row):
        return (_identity(row), row["tags"], row["retries"], row["repeat_each_index"])

    if [identity(row) for row in collected] != [
        identity(row) for row in result["tests"]
    ] or any(row["results"] for row in collected):
        raise EvidenceError("progress_collection_mismatch")
    expected = {row["id"]: row for row in result["tests"]}
    observed = set()
    errors = []
    collection_seen = False
    for packet in rows[1:-1]:
        if packet.get("event") == "collection":
            collection_seen = True
            continue
        if packet.get("event") == "global_error":
            if set(packet) != {"event", "error"}:
                raise EvidenceError("progress_event_schema_mismatch")
            errors.append(packet["error"])
            continue
        if (
            not collection_seen
            or set(packet) != {"event", "suites"}
            or packet["event"] != "test_end"
        ):
            raise EvidenceError("progress_event_schema_mismatch")
        attempts = _inventory(packet, env)
        if len(attempts) != 1:
            raise EvidenceError("progress_attempt_inventory_mismatch")
        row = attempts[0]
        if row["id"] in observed or row != expected.get(row["id"]):
            raise EvidenceError("progress_attempt_mismatch")
        observed.add(row["id"])
    if (
        observed != set(expected)
        or len(errors) != result["global_error_count"]
        or errors != native_errors
    ):
        raise EvidenceError("progress_missing_attempt_or_error")


def _reconcile(discovery, result):
    if (
        discovery["projects"] != result["projects"]
        or discovery["configuration"] != result["configuration"]
        or [
            (r["id"], _identity(r), r["tags"], r["retries"], r["repeat_each_index"])
            for r in discovery["tests"]
        ]
        != [
            (r["id"], _identity(r), r["tags"], r["retries"], r["repeat_each_index"])
            for r in result["tests"]
        ]
    ):
        raise EvidenceError("runtime_inventory_mismatch")
    for row in result["tests"]:
        attempts = row["results"]
        if (
            len(attempts) != 1
            or type(attempts[0]["retry"]) is not int
            or attempts[0]["retry"] != 0
        ):
            raise EvidenceError("native_zero_retry_attempt_mismatch")
        actual = attempts[0]["status"]
        if row["expected_status"] not in {"passed", "failed", "timedOut", "skipped"}:
            raise EvidenceError("native_expected_status_mismatch")
        outcome = (
            "skipped"
            if actual == "skipped"
            else ("expected" if actual == row["expected_status"] else "unexpected")
        )
        if actual != "interrupted" and row["status"] != outcome:
            raise EvidenceError("native_case_outcome_mismatch")


def _junit(raw: Path, output: Path | None, env, result):
    if not raw.is_file() or raw.stat().st_size > LIMIT:
        raise EvidenceError("missing_or_oversized_junit")
    raw_bytes = raw.read_bytes()
    if len(raw_bytes) > LIMIT:
        raise EvidenceError("missing_or_oversized_junit")
    if b"<!DOCTYPE" in raw_bytes.upper() or b"<!ENTITY" in raw_bytes.upper():
        raise EvidenceError("invalid_junit")
    try:
        root = ET.fromstring(raw_bytes)
    except ET.ParseError:
        raise EvidenceError("invalid_junit") from None
    tree = ET.ElementTree(root)
    cases = list(root.iter("testcase"))
    if len(cases) != len(result["tests"]):
        raise EvidenceError("junit_inventory_mismatch")
    if len(list(root.iter("skipped"))) != result["stats"]["skipped"]:
        raise EvidenceError("junit_skipped_mismatch")
    if (
        len(list(root.iter("failure"))) + len(list(root.iter("error")))
        != result["stats"]["unexpected"]
    ):
        raise EvidenceError("junit_failed_mismatch")
    actual = []
    by_identity = {_identity(row): row for row in result["tests"]}
    if root.tag != "testsuites" or any(s.tag != "testsuite" for s in root):
        raise EvidenceError("junit_structure_mismatch")
    for suite in root:
        native_cases = suite.findall("testcase")
        if len(native_cases) != 1:
            raise EvidenceError("junit_structure_mismatch")
        case = native_cases[0]
        try:
            titles = json.loads(case.attrib["caseops-title-path"])
            if (
                not isinstance(titles, list)
                or len(titles) < 2
                or not all(isinstance(title, str) for title in titles)
            ):
                raise ValueError
            line, column = int(case.attrib["line"]), int(case.attrib["column"])
            identity = (
                case.attrib["caseops-id"],
                case.attrib["caseops-project-id"],
                case.attrib["caseops-project-name"],
                case.attrib["file"],
                line,
                column,
                tuple(titles),
            )
            outcome = case.attrib["caseops-outcome"]
        except (KeyError, ValueError, TypeError):
            raise EvidenceError("junit_identity_mismatch") from None
        if (
            case.get("line") != str(line)
            or case.get("column") != str(column)
            or case.get("name") != " \u203a ".join(titles[1:])
            or case.get("classname") != titles[0]
            or suite.get("name") != titles[0]
            or suite.get("hostname") != identity[2]
            or suite.get("tests") != "1"
            or suite.get("errors") != "0"
            or suite.get("failures") != str(int(outcome == "unexpected"))
            or suite.get("skipped") != str(int(outcome == "skipped"))
            or len(case.findall("failure")) != int(outcome == "unexpected")
            or len(case.findall("skipped")) != int(outcome == "skipped")
            or case.findall("error")
            or outcome not in {"expected", "skipped", "unexpected", "flaky"}
        ):
            raise EvidenceError("junit_case_outcome_or_display_mismatch")
        properties = case.findall("properties/property")
        if any(set(item.attrib) != {"name", "value"} or list(item) or (item.text or "").strip()
               for item in properties if item.get("name") == REPORTED_DRAFT_ANNOTATION):
            raise EvidenceError("invalid_reported_draft_proof")
        proof_values = [_reported_draft_description(item.get("value")) for item in properties
                        if item.get("name") == REPORTED_DRAFT_ANNOTATION]
        if identity in by_identity:
            expected_proofs = [_reported_draft_description(item.get("description"))
                               for item in by_identity[identity]["annotations"]
                               if item["type"] == REPORTED_DRAFT_ANNOTATION]
            if Counter(proof_values) != Counter(expected_proofs):
                raise EvidenceError("junit_reported_draft_proof_mismatch")
        actual.append((identity, outcome))
    # Multiplicity is part of the proof: never deduplicate or match joined titles.
    if Counter(actual) != Counter(
        (_identity(row), row["status"]) for row in result["tests"]
    ):
        raise EvidenceError("junit_identity_outcome_mismatch")
    if output is None:
        return
    # Native XML structure/outcomes survive; body/error/output/attachment data do not.
    for element in tree.iter():
        proof_property = (element.tag == "property"
                          and element.get("name") == REPORTED_DRAFT_ANNOTATION)
        element.attrib = {
            key: value
            if element.tag == "testcase" and key == "caseops-title-path"
            else (_reported_draft_description(value) if proof_property and key == "value"
                  else _safe(value, env))
            for key, value in element.attrib.items()
            if key
            in {
                "name",
                "classname",
                "file",
                "time",
                "tests",
                "failures",
                "errors",
                "skipped",
                "timestamp",
                "type",
                "value",
                "hostname",
                "line",
                "column",
                "caseops-id",
                "caseops-project-id",
                "caseops-project-name",
                "caseops-title-path",
                "caseops-outcome",
            }
            or (element.tag == "skipped" and key == "message")
        }
        if element.tag in {"failure", "error"}:
            element.text = "Native test failure; private detail omitted."
        elif element.tag == "skipped":
            element.text = _safe(element.text or "", env)
        else:
            element.text = None
        element.tail = None
        for child in list(element):
            if child.tag not in {
                "testsuite",
                "testcase",
                "properties",
                "property",
                "skipped",
                "failure",
                "error",
            }:
                element.remove(child)
    with output.open("xb") as stream:
        tree.write(stream, encoding="utf-8", xml_declaration=True)


def _check_checkout(root, expected, *, completion=False):
    command = ["git", "-c", "core.fsmonitor=false", "-c", f"core.hooksPath={os.devnull}"]
    head = subprocess.run(
        [*command, "rev-parse", "HEAD"], cwd=root, check=True,
        capture_output=True, text=True, timeout=15,
    ).stdout.strip()
    if head != expected:
        raise EvidenceError("checkout_changed_during_execution" if completion else "checkout_sha_mismatch")
    # Native reports and process-only secrets are ignored/untracked, not source.
    dirty = subprocess.run(
        [*command, "diff", "--no-ext-diff", "--no-textconv", "--quiet", expected, "--"],
        cwd=root, check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15,
    )
    if dirty.returncode:
        if dirty.returncode != 1:
            raise EvidenceError("source_checkout_verification_failed")
        raise EvidenceError("tracked_source_changed_during_execution" if completion else "tracked_source_dirty")
    final_head = subprocess.run(
        [*command, "rev-parse", "HEAD"], cwd=root, check=True,
        capture_output=True, text=True, timeout=15,
    ).stdout.strip()
    if final_head != expected:
        raise EvidenceError("checkout_changed_during_execution" if completion else "checkout_sha_mismatch")
    return head


def _binding(root, invocation, args, env):
    expected = env.get("CASEOPS_EXPECTED_RELEASE_SHA", "")
    if not SHA.fullmatch(expected) or not INVOCATION.fullmatch(invocation):
        raise EvidenceError("invalid_release_or_invocation")
    _require_current_oct13_namespace(invocation)
    head = _check_checkout(root, expected)
    options = {}
    for argument in args:
        if not re.fullmatch(
            r"--(config|project|workers|retries|reporter|output)=[\w./-]+", argument
        ):
            raise EvidenceError("unreviewed_invocation_argument")
        key, value = argument[2:].split("=", 1)
        if key in options:
            raise EvidenceError("duplicate_invocation_option")
        options[key] = value
    if "config" not in options or "output" not in options:
        raise EvidenceError("missing_invocation_option")
    config = root / options["config"]
    if not config.resolve().is_relative_to(root.resolve()) or not config.is_file():
        raise EvidenceError("missing_release_config")
    if options.get("reporter") != "list":
        raise EvidenceError("unreviewed_reporter")
    binding = {
        "release_sha": expected,
        "checkout_sha": head,
        "invocation": invocation,
        "config": options["config"],
        "config_path": str(config.resolve()),
        "config_sha256": _hash(config),
        "project": options.get("project"),
        "arguments": args,
        "capture_version": 2,
    }
    _tester_partition(binding)
    _app_project_partition(binding)
    _batch5_partition(binding)
    return binding


def run(root: Path, invocation: str, args, env=None, launch=subprocess.run) -> int:
    env = dict(os.environ if env is None else env)
    binding = _binding(root, invocation, args, env)
    filters = _source_file_filters(root, binding)
    batch5_sources = _batch5_source_hashes(root) if invocation in BATCH5_PROJECTS else None
    destination = root / EVIDENCE / invocation
    destination.mkdir(parents=True, exist_ok=False)
    # Absolute host paths are checked internally, but never archived.
    public_binding = {
        key: value for key, value in binding.items() if key != "config_path"
    }
    _write(
        destination / "invocation.json",
        {
            "binding": public_binding,
            "source_owned_file_filters": filters,
            "invocation_id": str(uuid4()),
            "started_at": datetime.now(UTC).isoformat(),
        },
    )
    marker = {
        "binding": public_binding,
        "phase": "discovery",
        "discovery_exit": None,
        "execution_exit": None,
        "completed": False,
    }
    code = 1
    try:
        cli = root / "node_modules/@playwright/test/cli.js"
        node = shutil.which("node")
        if not node or not cli.is_file() or not (root / REPORTER).is_file():
            raise EvidenceError("missing_release_playwright_cli")
        child_env = {
            key: value for key, value in env.items() if key not in OUTPUT_VARIABLES
        }
        child_env["CASEOPS_PW_EVIDENCE_JSON_FILE"] = str(
            destination / "native-discovery.json"
        )
        child_env["CASEOPS_PW_EVIDENCE_INVOCATION"] = invocation
        child_env["CASEOPS_PW_EVIDENCE_PHASE"] = "discovery"
        discovery_args = [arg for arg in args if not arg.startswith("--reporter=")]
        selected_args = [*discovery_args, *filters]
        process = launch(
            [
                node,
                str(cli),
                "test",
                *selected_args,
                "--list",
                f"--reporter={REPORTER}",
            ],
            cwd=root,
            env=child_env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        marker["discovery_exit"] = process.returncode
        if process.returncode:
            raise EvidenceError("discovery_process_failed")
        discovery = _native(
            destination / "native-discovery.json", binding, env, "discovery"
        )
        if (
            discovery["global_error_count"]
            or any(
                discovery["stats"][key] for key in ("expected", "unexpected", "flaky")
            )
            or any(row["results"] for row in discovery["tests"])
        ):
            raise EvidenceError("discovery_executed_tests")
        discovery["binding"] = public_binding
        _write(destination / "discovery.json", discovery)
        _check_batch3_evidence(binding, discovery)
        _check_batch4_evidence(binding, discovery)
        _check_uday_nov29_evidence(binding, discovery)
        _check_nov27_evidence(binding, discovery)
        _check_ram_dec02_evidence(binding, discovery)
        _check_nova_dec03_evidence(binding, discovery)
        _check_notes22_evidence(binding, discovery)
        partition = _tester_partition(binding)
        app_partition = _app_project_partition(binding)
        batch5_partition = _batch5_partition(binding)
        if partition is not None or app_partition is not None or batch5_partition is not None:
            canonical_invocation = f"{invocation}-canonical"
            canonical_directory = root / EVIDENCE / canonical_invocation
            canonical_directory.mkdir(parents=True, exist_ok=False)
            canonical_args = [arg for arg in discovery_args if not arg.startswith("--project=")]
            canonical_binding = {
                **binding,
                "invocation": canonical_invocation,
                "project": None,
                "arguments": [arg for arg in args if not arg.startswith("--project=")],
            }
            canonical_env = {
                **child_env,
                "CASEOPS_PW_EVIDENCE_INVOCATION": canonical_invocation,
                "CASEOPS_PW_EVIDENCE_JSON_FILE": str(canonical_directory / "native-discovery.json"),
            }
            process = launch(
                [node, str(cli), "test", *canonical_args, "--list", f"--reporter={REPORTER}"],
                cwd=root,
                env=canonical_env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
            marker["canonical_discovery_exit"] = process.returncode
            if process.returncode:
                raise EvidenceError("canonical_tester_discovery_failed")
            canonical_path = canonical_directory / "native-discovery.json"
            canonical = _native(canonical_path, canonical_binding, env, "discovery")
            if canonical["global_error_count"] or any(row["results"] for row in canonical["tests"]):
                raise EvidenceError("canonical_tester_discovery_executed_tests")
            canonical["binding"] = {
                key: value for key, value in canonical_binding.items() if key != "config_path"
            }
            if partition is not None:
                _check_tester_selection(binding, discovery, canonical)
            elif batch5_partition is not None:
                _check_batch5_selection(binding, discovery, canonical)
            else:
                _check_app_selection(binding, discovery, canonical)
            with (destination / "canonical-native-discovery.json").open("xb") as stream:
                stream.write(canonical_path.read_bytes())
            _write(destination / "canonical-discovery.json", canonical)
            canonical_path.unlink()
            canonical_directory.rmdir()
        marker["phase"] = "execution"
        child_env["CASEOPS_PW_EVIDENCE_JSON_FILE"] = str(
            destination / "native-results.json"
        )
        child_env["CASEOPS_PW_EVIDENCE_JUNIT_FILE"] = str(
            destination / "native-results.xml"
        )
        child_env["CASEOPS_PW_EVIDENCE_PHASE"] = "execution"
        effective = [
            f"--reporter=list,{REPORTER}" if arg == "--reporter=list" else arg
            for arg in args
        ]
        effective.extend(filters)
        process = launch(
            [node, str(cli), "test", *effective],
            cwd=root,
            env=child_env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        marker["execution_exit"] = process.returncode
        result = _native(destination / "native-results.json", binding, env, "execution")
        result["binding"] = public_binding
        _write(destination / "results.json", result)
        _reconcile(discovery, result)
        if partition is not None:
            _check_tester_selection(binding, result, canonical, execution=True)
        if app_partition is not None:
            _check_app_selection(binding, result, canonical, execution=True)
        if batch5_partition is not None:
            _check_batch5_selection(binding, result, canonical, execution=True)
        _check_batch3_evidence(binding, result, execution=True)
        _check_batch4_evidence(binding, result, execution=True)
        _check_uday_nov29_evidence(binding, result, execution=True)
        _check_nov27_evidence(binding, result, execution=True)
        _check_ram_dec02_evidence(binding, result, execution=True)
        _check_nova_dec03_evidence(binding, result, execution=True)
        _check_notes22_evidence(binding, result, execution=True)
        if (
            process.returncode < 0
            or result["report_status"] == "interrupted"
            or any(
                r["status"] == "interrupted"
                for row in result["tests"]
                for r in row["results"]
            )
        ):
            raise EvidenceError("interrupted_execution")
        if any(
            not row["results"]
            or any(
                r["status"]
                not in {
                    "passed",
                    "failed",
                    "timedOut",
                    "skipped",
                }
                for r in row["results"]
            )
            for row in result["tests"]
        ):
            raise EvidenceError("missing_or_invalid_runtime_result")
        _junit(
            destination / "native-results.xml", destination / "results.xml", env, result
        )
        _progress(
            destination / "progress.jsonl",
            binding,
            result,
            env,
            _json(destination / "native-results.json").get("errors", []),
        )
        if _hash(root / binding["config"]) != binding["config_sha256"]:
            raise EvidenceError("config_changed_during_execution")
        _check_checkout(root, binding["checkout_sha"], completion=True)
        if batch5_sources is not None and _batch5_source_hashes(root) != batch5_sources:
            raise EvidenceError("batch5_source_changed_during_execution")
        marker["phase"] = "complete"
        marker["completed"] = True
        code = process.returncode
        if (
            result["report_status"] != "passed"
            or result["global_error_count"]
            or any(row["status"] == "unexpected" for row in result["tests"])
        ):
            code = code or 1
        _write(
            destination / "completion.json",
            {
                **marker,
                "finished_at": datetime.now(UTC).isoformat(),
                "test_count": len(result["tests"]),
                **({"batch5_proof_scopes": _batch5_proofs(result)} if batch5_partition is not None else {}),
                **({"batch5_source_sha256": batch5_sources} if batch5_partition is not None else {}),
                "sha256": {
                    name: _hash(destination / name)
                    for name in sorted(
                        REPORT_FILES | (TESTER_CANONICAL_FILES
                                        if partition is not None or app_partition is not None or batch5_partition is not None
                                        else set())
                    )
                },
            },
        )
    except (
        EvidenceError,
        KeyError,
        TypeError,
        OSError,
        ValueError,
        subprocess.SubprocessError,
    ) as error:
        marker["incomplete_reason"] = (
            str(error) if isinstance(error, EvidenceError) else type(error).__name__
        )
    finally:
        _write(
            destination / "exit.json",
            {
                **marker,
                "wrapper_exit": code,
                "finished_at": datetime.now(UTC).isoformat(),
            },
        )
        print(
            json.dumps(
                {
                    "invocation": invocation,
                    "release_sha": binding["release_sha"],
                    "completed": marker["completed"],
                    "exit": code,
                }
            )
        )
    return code


def _app_native_fields(document):
    """Validate the new App reporter's raw schema before normalization."""
    import math

    def refuse():
        raise EvidenceError("app_raw_native_value_mismatch")

    def fields(value, *, strings="", counts="", signed="", numbers="",
               booleans="", arrays="", objects="", nullable="", required=""):
        groups = {"strings": strings.split(), "counts": counts.split(),
                  "signed": signed.split(), "numbers": numbers.split(),
                  "booleans": booleans.split(), "arrays": arrays.split(),
                  "objects": objects.split(), "nullable": nullable.split()}
        allowed = {key for names in groups.values() for key in names}
        if not isinstance(value, dict) or not set(value) <= allowed:
            raise EvidenceError("app_raw_native_unreviewed_field")
        if not set(required.split()) <= set(value):
            refuse()
        for group, names in groups.items():
            for key in names:
                if key not in value:
                    continue
                item = value[key]
                valid = {
                    "strings": lambda: type(item) is str,
                    "counts": lambda: type(item) is int and 0 <= item <= 9007199254740991,
                    "signed": lambda: type(item) is int and -1 <= item <= 9007199254740991,
                    "numbers": lambda: type(item) in (int, float) and 0 <= item <= 9007199254740991 and math.isfinite(item),
                    "booleans": lambda: type(item) is bool,
                    "arrays": lambda: type(item) is list,
                    "objects": lambda: type(item) is dict,
                    "nullable": lambda: item is None or type(item) is str,
                }[group]()
                if not valid:
                    refuse()

    def timestamp(value):
        if type(value) is not str or not re.fullmatch(
                r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", value):
            refuse()
        try:
            datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            refuse()

    def safe_string(value):
        if type(value) is not str or _safe(value, {}) != value or re.search(
                r"[\x00-\x08\x0b\x0c\x0e-\x1f]", value):
            refuse()

    def location(value):
        fields(value, strings="file", counts="line column", required="file")
        if (Path(value["file"]).is_absolute() or ".." in Path(value["file"]).parts
                or not re.fullmatch(r"[\w./-]+\.[cm]?[jt]sx?", value["file"])
                or any(value[key] < 1 for key in ("line", "column") if key in value)):
            refuse()

    def annotations(values):
        for value in values:
            fields(value, strings="type description", objects="location", required="type")
            for key in ("type", "description"):
                if key in value:
                    if key == "description" and value["type"] == REPORTED_DRAFT_ANNOTATION:
                        _reported_draft_description(value[key])
                    else:
                        safe_string(value[key])
            if "location" in value:
                location(value["location"])

    def errors(values):
        for value in values:
            fields(value, strings="message", objects="location", required="message")
            if value["message"] != "[redacted native test error; outcome retained]":
                refuse()
            if "location" in value:
                location(value["location"])

    def network(value):
        if type(value) is not dict:
            refuse()
        status = value.get("status")
        if status == "absent":
            fields(value, strings="status", required="status")
            return
        if status == "rejected":
            fields(value, strings="status reason", required="status reason")
            if value["reason"] not in {
                    "type_or_path", "body_bound", "invalid_utf8", "invalid_json", "snapshot_schema",
                    "outcome", "record_schema", "response_schema", "transport_schema", "attachment_inventory"}:
                refuse()
            return
        if status != "retained":
            refuse()
        fields(value, strings="status name contentType", objects="snapshot",
               required="status name contentType snapshot")
        if value["name"] != "sanitized-network-evidence" or value["contentType"] != "application/json":
            refuse()
        snapshot = value["snapshot"]
        fields(snapshot, counts="schemaVersion omitted", booleans="drainTimedOut", arrays="records",
               required="schemaVersion omitted drainTimedOut records")
        if snapshot["schemaVersion"] != 1 or len(snapshot["records"]) > 64:
            refuse()
        routes = {
            "auth/session", "matter/bulk-update", "matter/attachment", "matter/recommendations",
            "notice/attachment", "team/list", "team/record", "team/members", "team/member-lead",
            "ip/title-interest", "ip/application", "calendar/events", "ip/renewal-tracker",
            "ip/portfolio-families", "ip/madrid-list", "ip/madrid-workspace",
            "ip/foreign-associate-list", "ip/foreign-associate-workspace", "ip/recordal-list",
            "ip/recordal-workspace", "ip/portfolio-export-preview", "ip/portfolio-export",
            "ip/portfolio-export-status", "ip/portfolio-export-download", "ip/portfolio-export-retry",
            "web/sign-in", "web/app-navigation",
        }
        problems = {
            "database_lock_timeout", "database_busy", "database_unavailable", "invalid_token",
            "missing_bearer_token", "rate_limited", "capability_required", "role_required", "step_up_required",
            "mfa_enrollment_required", "validation_error",
        }
        transports = {
            "net::ERR_CONNECTION_RESET", "net::ERR_CONNECTION_CLOSED", "net::ERR_CONNECTION_REFUSED",
            "net::ERR_TIMED_OUT", "net::ERR_ABORTED", "net::ERR_FAILED", "net::ERR_INTERNET_DISCONNECTED",
            "net::ERR_NAME_NOT_RESOLVED", "net::ERR_SSL_PROTOCOL_ERROR", "unclassified_transport_failure",
        }
        for row in snapshot["records"]:
            if type(row) is not dict:
                refuse()
            outcome = row.get("outcome")
            if type(outcome) is not str or outcome not in {"response_completed", "transport_failed", "pending_at_test_end",
                               "response_unavailable", "diagnostic_unavailable"}:
                refuse()
            response = outcome == "response_completed"
            fields(row, strings="route method startedAt outcome" + (" failureCode" if outcome == "transport_failed" else ""),
                   nullable="finishedAt" + (" requestId problemType" if response else ""),
                   counts="status" if response else "",
                   required="route method startedAt finishedAt outcome" + (
                       " status requestId problemType" if response else " failureCode" if outcome == "transport_failed" else ""))
            if row["route"] not in routes or row["method"] not in {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}:
                refuse()
            timestamp(row["startedAt"])
            if outcome == "pending_at_test_end":
                if row["finishedAt"] is not None:
                    refuse()
            else:
                timestamp(row["finishedAt"])
            if response:
                if not 100 <= row["status"] <= 599:
                    refuse()
                request_id = row["requestId"]
                if request_id is not None and not re.fullmatch(
                        r"(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})", request_id):
                    refuse()
                if row["problemType"] is not None and row["problemType"] not in problems:
                    refuse()
            elif outcome == "transport_failed" and row["failureCode"] not in transports:
                refuse()

    fields(document, objects="config stats", arrays="suites errors", strings="status release_sha invocation phase",
           required="config stats suites errors status release_sha invocation phase")
    fields(document["stats"], strings="startTime", numbers="duration", counts="expected skipped unexpected flaky",
           required="startTime duration expected skipped unexpected flaky")
    timestamp(document["stats"]["startTime"])
    fields(document["config"], strings="configFile rootDir", counts="workers", arrays="projects",
           required="configFile rootDir workers projects")
    for project in document["config"]["projects"]:
        fields(project, strings="id name testDir", counts="retries repeatEach timeout",
               required="id name testDir retries repeatEach timeout")
    errors(document["errors"])

    def visit(suites):
        for suite in suites:
            fields(suite, strings="title file", arrays="specs suites", required="title")
            safe_string(suite["title"])
            for spec in suite.get("specs", []):
                fields(spec, strings="title id file", counts="line column", booleans="ok", arrays="tags tests",
                       required="title id file line column tags tests")
                safe_string(spec["title"])
                for tag in spec["tags"]:
                    safe_string(tag)
                for test in spec["tests"]:
                    fields(test, counts="timeout retries repeatEachIndex", arrays="annotations results",
                           strings="expectedStatus projectId projectName status",
                           required="timeout retries repeatEachIndex annotations results expectedStatus projectId projectName status")
                    annotations(test["annotations"])
                    for attempt in test["results"]:
                        fields(attempt, signed="workerIndex parallelIndex", counts="retry", numbers="duration",
                               strings="status startTime", arrays="annotations errors", objects="networkEvidence",
                               required="status retry")
                        if "startTime" in attempt:
                            timestamp(attempt["startTime"])
                        annotations(attempt.get("annotations", []))
                        errors(attempt.get("errors", []))
                        if "networkEvidence" in attempt:
                            network(attempt["networkEvidence"])
            visit(suite.get("suites", []))
    visit(document["suites"])


def _validate_app_native(root, directory, binding, discovery, result, canonical):
    """Independently bind raw native channels; a rehashed envelope is not enough."""
    internal = {**binding, "config_path": str((root / binding["config"]).resolve())}
    for name, phase, normalized, selected_binding in (
        ("native-discovery.json", "discovery", discovery, internal),
        ("native-results.json", "execution", result, internal),
        ("canonical-native-discovery.json", "discovery", canonical, {
            **internal, "invocation": f'{binding["invocation"]}-canonical',
            "project": None,
            "arguments": [arg for arg in binding["arguments"]
                          if not arg.startswith("--project=")],
        }),
    ):
        _app_native_fields(_json(directory / name))
        observed = _native(directory / name, selected_binding, {}, phase)
        observed["binding"] = {
            key: value for key, value in selected_binding.items() if key != "config_path"
        }
        if observed != normalized:
            raise EvidenceError("app_raw_native_normalized_mismatch")
    if (_hash(root / binding["config"]) != binding["config_sha256"]
            or result["report_status"] != "passed"
            or result["global_error_count"] or result["stats"]["unexpected"]
            or result["stats"]["flaky"]):
        raise EvidenceError("app_project_source_or_result_mismatch")


def validate(root: Path, required, expected: str) -> None:
    if not SHA.fullmatch(expected) or not required:
        raise EvidenceError("empty_validation_scope")
    for invocation in required:
        if not INVOCATION.fullmatch(invocation):
            raise EvidenceError("invalid_validation_invocation")
        directory = root / EVIDENCE / invocation
        completion = _json(directory / "completion.json")
        exit_marker = _json(directory / "exit.json")
        if not completion["completed"] or not exit_marker["completed"]:
            raise EvidenceError("incomplete_invocation")
        binding = completion["binding"]
        partition = _tester_partition(binding)
        app_partition = _app_project_partition(binding)
        batch5_partition = _batch5_partition(binding)
        report_files = REPORT_FILES | (
            TESTER_CANONICAL_FILES
            if partition is not None or app_partition is not None or batch5_partition is not None else set()
        )
        if (
            binding["release_sha"] != expected
            or binding["checkout_sha"] != expected
            or binding["invocation"] != invocation
            or exit_marker["binding"] != binding
        ):
            raise EvidenceError("completion_release_mismatch")
        if exit_marker["wrapper_exit"] or completion["execution_exit"]:
            raise EvidenceError("failed_invocation")
        if (app_partition is not None or batch5_partition is not None) and (
            completion.get("phase") != "complete"
            or exit_marker.get("phase") != "complete"
            or completion.get("discovery_exit") != 0
            or completion.get("canonical_discovery_exit") != 0
            or exit_marker.get("discovery_exit") != 0
            or exit_marker.get("canonical_discovery_exit") != 0
            or exit_marker.get("execution_exit") != 0
        ):
            raise EvidenceError("app_project_nonterminal_native_exit")
        for name, digest in completion["sha256"].items():
            if name not in report_files:
                raise EvidenceError("unreviewed_evidence_file")
            if _hash(directory / name) != digest:
                raise EvidenceError("evidence_hash_mismatch")
        if set(completion["sha256"]) != report_files:
            raise EvidenceError("missing_required_evidence")
        for name in ("invocation.json", "discovery.json", "results.json"):
            if _json(directory / name)["binding"] != binding:
                raise EvidenceError("evidence_binding_mismatch")
        discovery = _json(directory / "discovery.json")
        result = _json(directory / "results.json")
        if partition is not None or app_partition is not None or batch5_partition is not None:
            canonical = _json(directory / "canonical-discovery.json")
            canonical_binding = canonical["binding"]
            if (
                canonical_binding != {
                    **binding,
                    "invocation": f"{invocation}-canonical",
                    "project": None,
                    "arguments": [
                        arg for arg in binding["arguments"] if not arg.startswith("--project=")
                    ],
                }
                or canonical["global_error_count"]
                or any(row["results"] for row in canonical["tests"])
            ):
                raise EvidenceError("canonical_tester_binding_mismatch")
            if partition is not None:
                _check_tester_selection(binding, discovery, canonical)
                _check_tester_selection(binding, result, canonical, execution=True)
            elif batch5_partition is not None:
                _validate_app_native(root, directory, binding, discovery, result, canonical)
                _check_batch5_selection(binding, discovery, canonical)
                _check_batch5_selection(binding, result, canonical, execution=True)
                if completion.get("batch5_source_sha256") != _batch5_source_hashes(root):
                    raise EvidenceError("batch5_source_receipt_mismatch")
                if completion.get("batch5_proof_scopes") != _batch5_proofs(result):
                    raise EvidenceError("batch5_proof_receipt_mismatch")
            else:
                _validate_app_native(root, directory, binding, discovery, result, canonical)
                _check_app_selection(binding, discovery, canonical)
                _check_app_selection(binding, result, canonical, execution=True)
        if (
            completion["test_count"] <= 0
            or len(result["tests"]) != completion["test_count"]
            or [r["id"] for r in discovery["tests"]]
            != [r["id"] for r in result["tests"]]
        ):
            raise EvidenceError("completion_inventory_mismatch")
        _reconcile(discovery, result)
        _check_batch3_evidence(binding, discovery)
        _check_batch3_evidence(binding, result, execution=True)
        _check_batch4_evidence(binding, discovery)
        _check_batch4_evidence(binding, result, execution=True)
        _check_uday_nov29_evidence(binding, discovery)
        _check_uday_nov29_evidence(binding, result, execution=True)
        _check_nov27_evidence(binding, discovery)
        _check_nov27_evidence(binding, result, execution=True)
        _check_ram_dec02_evidence(binding, discovery)
        _check_ram_dec02_evidence(binding, result, execution=True)
        _check_nova_dec03_evidence(binding, discovery)
        _check_nova_dec03_evidence(binding, result, execution=True)
        _check_notes22_evidence(binding, discovery)
        _check_notes22_evidence(binding, result, execution=True)
        _junit(directory / "native-results.xml", None, {}, result)
        _junit(directory / "results.xml", None, {}, result)
        _progress(
            directory / "progress.jsonl",
            binding,
            result,
            {},
            _json(directory / "native-results.json").get("errors", []),
        )


def validate_tester_partition_union(root: Path, required, expected: str) -> None:
    if len(required) != len(TESTER_PARTITIONS) or set(required) != set(TESTER_PARTITIONS):
        raise EvidenceError("missing_or_duplicate_tester_partition")
    validate(root, required, expected)
    selected = []
    oct13_selected = []
    canonical_ids = None
    config_hash = None
    for invocation in TESTER_PARTITIONS:
        directory = root / EVIDENCE / invocation
        result = _json(directory / "results.json")
        binding = result["binding"]
        if _tester_partition(binding) != invocation:
            raise EvidenceError("unreviewed_tester_partition_binding")
        digest = binding["config_sha256"]
        if _hash(root / binding["config"]) != digest or (config_hash and config_hash != digest):
            raise EvidenceError("tester_partition_source_mismatch")
        config_hash = digest
        canonical = _tester_inventory(_json(directory / "canonical-discovery.json"))
        identities = [_tester_case_identity(row) for row in canonical]
        if canonical_ids is not None and canonical_ids != identities:
            raise EvidenceError("tester_canonical_inventories_disagree")
        canonical_ids = identities
        if invocation != "tester" and any(
            len(row["results"]) != 1 or row["results"][0]["status"] != "passed"
            or row["results"][0]["retry"] != 0 or row["status"] != "expected"
            for row in result["tests"]
        ):
            raise EvidenceError("mandatory_tester_partition_not_passed")
        selected.extend(_tester_case_identity(row) for row in result["tests"])
        if invocation in OCT13_PARTITION_FILES:
            oct13_selected.extend(_tester_case_identity(row) for row in result["tests"])
    if len(set(selected)) != len(selected) or Counter(selected) != Counter(canonical_ids):
        raise EvidenceError("tester_partition_union_mismatch")
    if oct13_selected != [_tester_case_identity(row) for row in canonical
                           if row["project_name"] == OCT13_PROJECT]:
        raise EvidenceError("oct13_partition_order_or_union_mismatch")


def validate_batch5_release_union(root: Path, required, expected: str):
    roles = [*TESTER_PARTITIONS, *BATCH5_PROJECTS]
    if len(required) != len(roles) or set(required) != set(roles):
        raise EvidenceError("missing_or_duplicate_batch5_release_role")
    validate_tester_partition_union(root, list(TESTER_PARTITIONS), expected)
    validate(root, list(BATCH5_PROJECTS), expected)
    selected = []
    canonical_identity = None
    config_digest = None
    for role in roles:
        directory = root / EVIDENCE / role
        result = _json(directory / "results.json")
        binding = result["binding"]
        digest = binding["config_sha256"]
        if config_digest is not None and digest != config_digest:
            raise EvidenceError("batch5_release_source_mismatch")
        config_digest = digest
        canonical = _json(directory / "canonical-discovery.json")
        retained = _tester_inventory(canonical)
        batch5 = [row for row in canonical["tests"]
                  if row["project_name"] in BATCH5_PROJECTS.values()]
        _batch5_rows(batch5, {project: index for index, project in enumerate(BATCH5_PROJECTS.values())})
        identities = [_tester_case_identity(row) for row in (*retained, *batch5)]
        if canonical_identity is not None and identities != canonical_identity:
            raise EvidenceError("batch5_release_canonical_mismatch")
        canonical_identity = identities
        selected.extend(_tester_case_identity(row) for row in result["tests"])
    if len(selected) != len(set(selected)) or Counter(selected) != Counter(canonical_identity):
        raise EvidenceError("batch5_release_union_mismatch")
    new_references = len(_nov14_rows(retained, production=True))
    original = (
        sum(TESTER_PARTITION_COUNTS.values()) - new_references + 2 * len(BATCH5_MOVED_CASES)
    )
    if original != 176:
        raise EvidenceError("batch5_original_inventory_mismatch")
    return {"tester_release_union": TESTER_PARTITION_CONTRACT, "original_case_count": original,
            "new_reference_case_count": new_references,
            "new_batch5_case_count": sum(sum(pair) for pair in BATCH5_CASE_COUNTS.values()),
            "test_count": len(selected), "release_sha": expected}


def validate_app_project_union(root: Path, required, expected: str):
    if (len(required) != len(APP_PROJECT_PARTITIONS)
            or set(required) != set(APP_PROJECT_PARTITIONS)):
        raise EvidenceError("missing_or_duplicate_app_project")
    validate(root, required, expected)
    canonical_identities = None
    config_hash = None
    selected = []
    roles = []
    for invocation, project in APP_PROJECT_PARTITIONS.items():
        directory = root / EVIDENCE / invocation
        result = _json(directory / "results.json")
        binding = result["binding"]
        if _app_project_partition(binding) != invocation:
            raise EvidenceError("unreviewed_app_project_binding")
        digest = binding["config_sha256"]
        if _hash(root / binding["config"]) != digest or (config_hash and config_hash != digest):
            raise EvidenceError("app_project_source_mismatch")
        config_hash = digest
        canonical = _app_inventory(_json(directory / "canonical-discovery.json"))
        identities = [_tester_case_identity(row) for row in canonical]
        if canonical_identities is not None and canonical_identities != identities:
            raise EvidenceError("app_canonical_inventories_disagree")
        canonical_identities = identities
        selected.extend(_tester_case_identity(row) for row in result["tests"])
        roles.append({
            "invocation": invocation, "project": project,
            "file_range": list(APP_FILE_RANGES.get(invocation, (None, None))),
            "test_count": len(result["tests"]),
            "outcomes": dict(Counter(row["status"] for row in result["tests"])),
            "completion_sha256": _hash(directory / "completion.json"),
            "exit_sha256": _hash(directory / "exit.json"),
        })
    if len(set(selected)) != len(selected) or selected != canonical_identities:
        raise EvidenceError("app_project_order_or_union_mismatch")
    identity_bytes = json.dumps(canonical_identities, ensure_ascii=False,
                                separators=(",", ":")).encode("utf-8")
    return {
        "completed": True, "app_project_union": 1,
        "release_sha": expected, "config": "playwright.app.config.ts",
        "config_sha256": config_hash, "test_count": len(selected),
        "canonical_identity_sha256": hashlib.sha256(identity_bytes).hexdigest(),
        "expected_skip_count": len(APP_EXPECTED_SKIPS), "roles": roles,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    runner = modes.add_parser("run")
    runner.add_argument("--invocation", required=True)
    runner.add_argument("arguments", nargs=argparse.REMAINDER)
    validator = modes.add_parser("validate")
    validator.add_argument("--required", nargs="+", required=True)
    union = validator.add_mutually_exclusive_group()
    union.add_argument("--tester-partition-union", action="store_true")
    union.add_argument("--app-project-union", action="store_true")
    union.add_argument("--batch5-release-union", action="store_true")
    contract = modes.add_parser("tester-partition-contract")
    contract.add_argument("--required-version", type=int, choices=[TESTER_PARTITION_CONTRACT])
    modes.add_parser("batch4-governance")
    modes.add_parser("batch5-contract")
    modes.add_parser("nov27-contract")
    options = parser.parse_args()
    try:
        if options.mode == "tester-partition-contract":
            print(json.dumps({"tester_partition_contract": TESTER_PARTITION_CONTRACT,
                              "partitions": TESTER_PARTITION_COUNTS,
                              "catalog_file": TESTER_CATALOG_FILE}))
            return 0
        if options.mode == "batch4-governance":
            print("enabled" if batch4_governance_state(ROOT) else "disabled")
            return 0
        if options.mode == "batch5-contract":
            counts = _batch5_counts()
            _batch5_source_hashes(ROOT)
            print(json.dumps({"batch5_contract": BATCH5_CONTRACT_VERSION, "files": counts,
                              "roles": BATCH5_PROJECTS, "proof_scopes": BATCH5_PROOF_SCOPES,
                              "case_proof_scopes": BATCH5_CASE_PROOF_SCOPES}))
            return 0
        if options.mode == "nov27-contract":
            print(json.dumps(nov27_contract(ROOT)))
            return 0
        if options.mode == "validate":
            validation = (
                validate_batch5_release_union if options.batch5_release_union else
                validate_app_project_union if options.app_project_union else
                validate_tester_partition_union if options.tester_partition_union else validate
            )
            receipt = validation(
                ROOT,
                options.required,
                os.environ.get("CASEOPS_EXPECTED_RELEASE_SHA", ""),
            )
            if options.app_project_union or options.batch5_release_union:
                print(json.dumps(receipt))
            return 0
        arguments = options.arguments
        if arguments[:1] == ["--"]:
            arguments = arguments[1:]
        return run(ROOT, options.invocation, arguments)
    except (
        EvidenceError,
        OSError,
        ValueError,
        TypeError,
        KeyError,
        subprocess.SubprocessError,
    ) as error:
        print(
            json.dumps(
                {
                    "completed": False,
                    "reason": str(error)
                    if isinstance(error, EvidenceError)
                    else type(error).__name__,
                }
            )
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
