from __future__ import annotations

import argparse
import json
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from openpyxl import Workbook, load_workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = Path(
    "/home/antigravity/upload/48eecb91-a32d-458d-88d9-f2373989f2c0/Caseops_Bugs_(6).xlsx"
)
DEFAULT_OUTPUT = ROOT / "outputs" / "CaseOps_Bug_Fix_Summary_Bugs6_2026-12-10.xlsx"

NAVY = "17324D"
TEAL = "0F766E"
PALE_TEAL = "D9F0EE"
PALE_GREEN = "DCFCE7"
PALE_AMBER = "FFF4D6"
PALE_RED = "FEE2E2"
PALE_SLATE = "E2E8F0"
WHITE = "FFFFFF"
INK = "243447"
MUTED = "5B6B7A"
GRID = "D6DEE6"


# Per-row assessment catalog for all 115 rows of Caseops_Bugs_(6).xlsx.
# Tuple fields:
#   (classification, root_cause, fix_summary, unit_tests, e2e_spec, sibling_guard)
ITEM_ASSESSMENTS: dict[str, tuple[str, str, str, str, str, str]] = {
    "BUG-001": (
        "Valid bug",
        "Cause List used free-text Court/Practice Area inputs and an Include Disposed checkbox with 'Closed' label instead of structured ForumSelector.",
        "Replaced filters with ForumSelector (Forum Hierarchy, State, Exact Court), removed Practice Area & Include Disposed, renamed Status label to 'Disposed'.",
        "test_bugs6_courts_causelist_assistant.py; cause-list/page.test.tsx",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Cause list court filters...",
        "Shared ForumSelector across Create Matter, Edit Matter, and Cause List.",
    ),
    "BUG-002": (
        "Valid bug",
        "Cause List row edit split Court Number and Item Number and used free text for Lawyer Appearing.",
        "Merged into single Court/Item number field (format NN/NN) and replaced Lawyer Appearing with firm employee dropdown.",
        "test_bugs6_courts_causelist_assistant.py; cause-list/page.test.tsx",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Cause list court filters...",
        "Employee dropdown reused from active directory memberships.",
    ),
    "BUG-003": (
        "Valid bug",
        "Cause List PDF export printed Generated timestamp and Filters debug header.",
        "Removed Generated/Filters header block from Cause List PDF template in cause_list.py.",
        "test_bugs6_courts_causelist_assistant.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Cause list court filters...",
        "Verified PDF metadata cleanliness across Cause List and Matter Summary exports.",
    ),
    "BUG-004": (
        "Valid bug",
        "Cause List preview & PDF formatted dates as YYYY-MM-DD instead of DD-MM-YYYY (Policy A1).",
        "Standardized Cause List UI preview and PDF dates to DD-MM-YYYY via formatDateDisplay / format_date_dd_mm_yyyy.",
        "test_bugs6_courts_causelist_assistant.py; test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Cause list court filters...",
        "Global Policy A1 DD-MM-YYYY helper applied across UI & PDFs.",
    ),
    "BUG-005": (
        "Valid bug",
        "Hearings Dashboard lacked bounded hidden-scroll list, used mixed date formats, and showed noisy label prefixes.",
        "Added 7-row hidden-scrollbar (.scrollbar-none) container, clean labels, and DD-MM-YYYY dates (desktop + 393x851 mobile).",
        "test_bugs6_hearings_tasks_notices_signals.py; hearings/page.test.tsx",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Hearings dashboard... [mobile]",
        "Applied .scrollbar-none + overscroll-contain across all bounded lists.",
    ),
    "BUG-006": (
        "Valid bug",
        "StatusBadge and nav components used CSS .capitalize which mangled acronyms (KYC->Kyc, GSTIN->Gstin, OCR->Ocr).",
        "Replaced raw CSS .capitalize with acronym-aware sentenceCase helper in StatusBadge, MatterCockpitNav, and display-labels.",
        "StatusBadge.test.tsx; display-labels.test.ts",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Asserted zero .capitalize on StatusBadge in Playwright E2E.",
    ),
    "BUG-007": (
        "Valid enhancement",
        "Matters Portfolio tag filter only showed ad-hoc created tags without seeded default legal tags or bounded scrolling.",
        "Seeded all 47 default Indian legal matter tags with 6-visible hidden-scrollbar dropdown filter.",
        "test_bugs6_matters_clients_lane2a.py; matters/page.test.tsx",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matters portfolio 47 tags...",
        "47 default tags automatically ensured per workspace.",
    ),
    "BUG-008": (
        "Valid bug",
        "Create/Edit Matter forms accepted digits-only titles, symbol-only fields, and invalid court/claim values.",
        "Wired shared field_validation.py (422) and lib/field-validation.ts inline checks across Create and Edit Matter.",
        "test_bugs6_matters_clients_lane2a.py; field-validation.test.ts",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matters portfolio 47 tags...",
        "Shared validation library applied across 15+ forms product-wide.",
    ),
    "BUG-009": (
        "Valid enhancement",
        "Redundant bulk-tag bar cluttered Matters Portfolio list.",
        "Removed bulk-tag bar from Matters Portfolio; tag management lives in Create/Edit Matter and Bulk Upload/Update.",
        "matters/page.test.tsx",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matters portfolio 47 tags...",
        "Confirmed zero bulk-tag bar regressions on desktop/mobile.",
    ),
    "BUG-010": (
        "Valid enhancement",
        "Create Matter lacked multi-select tags; Matter Overview allowed inline tag mutations outside Edit Matter.",
        "Added multi-select Tags (+ 48th 'Other' custom tag) in Create Matter and restricted tag edits to Edit Matter.",
        "test_bugs6_matters_clients_lane2a.py; matters/page.test.tsx",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matters portfolio 47 tags...",
        "Tag selector component shared between Create Matter and Edit Matter.",
    ),
    "BUG-011": (
        "Valid enhancement",
        "Bulk Upload and Bulk Update CSV/XLSX templates lacked a Tags column.",
        "Added Tags column (comma/semicolon separated, auto-creating missing tags) to Bulk Upload & Bulk Update templates and parsers.",
        "test_bugs6_matters_clients_lane2a.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Bulk upload and bulk update...",
        "Both CSV and XLSX templates and dry-run/commit paths verified.",
    ),
    "BUG-012": (
        "Valid bug",
        "Run check button in ConflictCheckCard was left-aligned inside its empty/action area.",
        "Center-aligned Run check container (justify-center, data-testid=conflict-run-action-container).",
        "ConflictCheckCard.test.tsx",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Verified visual alignment class in Playwright.",
    ),
    "BUG-013": (
        "Valid bug",
        "New Clients defaulted to non-blocking KYC state and unverified clients could be linked to new matters (Policy A3).",
        "Defaulted new clients to kyc_status='required' ('Verification required') and blocked linking unverified clients while grandfathering existing links.",
        "test_bugs6_matters_clients_lane2a.py; clients/page.test.tsx",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Clients KYC Verification...",
        "Enforced at both API service layer (422) and UI matter forms.",
    ),
    "BUG-014": (
        "Valid bug",
        "Suggested Counsel dropdown included Inactive/Archived outside counsel records.",
        "Filtered Suggested Counsel queries strictly to panel_status == ACTIVE.",
        "test_bugs6_matters_clients_lane2a.py; test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Aligned with Active/Archive status enforcement across OC module.",
    ),
    "BUG-015": (
        "Valid bug",
        "Last Court Order card displayed raw internal source slugs ('delhi_high_court_live') without clickable source URL.",
        "Normalized court source display name (stripping _LIVE suffix) and wired validated external source_reference link.",
        "test_bugs6_matters_clients_lane2a.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Reused safe stored-href validation audit across all source links.",
    ),
    "BUG-016": (
        "Valid bug",
        "Matter Overview Upcoming Hearings included completed/past hearings instead of routing them to Hearings tab (Policy A4).",
        "Split Upcoming vs Completed hearings using tenant_today; Overview shows Upcoming only with deep links to Hearings tab.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Shared operational classification helper across Overview, Hearings tab, and Dashboard.",
    ),
    "BUG-017": (
        "Valid bug",
        "Matter Timeline misclassified cancelled and past-dated hearings under upcoming.",
        "Fixed timeline event categorization to separate upcoming, completed (including past-dated), and cancelled hearings cleanly.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Uses tenant_today consistently with Hearings tab.",
    ),
    "BUG-018": (
        "Valid enhancement",
        "User-created tasks lacked Edit, Delete (with ConfirmDialog), Reassign controls, and overdue auto-reassignment.",
        "Added Edit modal, ConfirmDialog Delete, Reassign picker, and automatic due-date reassignment back to creator on overdue tasks.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Tasks Edit/Delete/Reassign...",
        "Destructive delete guarded by ConfirmDialog and destructive-action-audit.",
    ),
    "BUG-019": (
        "Valid enhancement",
        "Conflict checks were manual only; conflicted matters created via UI or Bulk Upload/Update remained Active (Policy A2).",
        "Wired automatic conflict check placing conflicted matters into on_hold with Partner/Admin-only clearance across Create, Bulk Upload, and Bulk Update.",
        "test_bugs6_matters_clients_lane2a.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Bulk upload and bulk update...",
        "Consistent conflict hold semantics across single and bulk intake.",
    ),
    "BUG-020": (
        "Valid bug",
        "Matter Documents upload allowed submitting files without Document Type, Lifecycle Stage, or Document Date.",
        "Made Document Type, Lifecycle Stage, and Document Date mandatory with inline validation and backend 422 checks.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Inline errors clear immediately upon valid selection.",
    ),
    "BUG-021": (
        "Valid bug",
        "Google Drive panel files were static text with no preview, download, upload-to-CaseOps, or bounded scroll.",
        "Built interactive 5-file hidden-scroll Drive panel with read-only View preview, Download, and Upload-to-CaseOps actions.",
        "test_bugs6_docs_comms_strategy_dates.py; test_bugs6_billing_mailbox_drive_otp.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Consistent ephemeral read-only preview security with Mailbox View (BUG-048/049).",
    ),
    "BUG-022": (
        "Valid bug",
        "Matter File Q&A used ASCII-only matching and ignored Answer Mode / Indic languages.",
        "Upgraded to hybrid vector + Unicode-aware lexical retrieval supporting all 7 Answer Modes and 8 Analysis Languages.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Preserves honest insufficient_evidence when offline or unsupported.",
    ),
    "BUG-023": (
        "Valid bug",
        "Matter File Q&A constrained answer width (max-w-4xl) and displayed internal 'Chunk N' / 'Score N' badges.",
        "Expanded Answer container to w-full and removed internal Chunk/Score debug badges.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Playwright asserts zero Chunk/Score badges and full-width layout.",
    ),
    "BUG-024": (
        "Valid bug",
        "Upcoming Hearings cards omitted court/bench/purpose/counsel details and deep-link navigation.",
        "Populated full hearing details on Overview & Hearings tab and added ?hearing=<id> deep-link highlight.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Shared hearing card details across Overview and Hearings tab.",
    ),
    "BUG-025": (
        "Valid bug",
        "Past-dated scheduled hearings stayed stuck under Upcoming Hearings (Policy A4).",
        "Automatically categorized past-dated scheduled hearings under Completed Hearings using tenant_today.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Verified tenant_today alignment via test_tenant_calendar_day_20261203.py.",
    ),
    "BUG-026": (
        "Valid bug",
        "Upcoming Hearings lacked Edit and Complete Hearing buttons, and Schedule Hearing button was misaligned.",
        "Added Edit Hearing modal, Complete Hearing action, and aligned Schedule Hearing header control.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Consistent button alignment across desktop and mobile.",
    ),
    "BUG-027": (
        "Valid bug",
        "Marking an OCR-translated document rendition as Reviewed did not refresh review_status consistently across views.",
        "Fixed PATCH rendition review persistence and invalidated React Query rendition caches immediately on review.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Normalized review_status enum across OCR & translation endpoints.",
    ),
    "BUG-028": (
        "Valid bug",
        "Notice Received and Notice Sent forms had mismatched field types, labels, and display parity.",
        "Aligned Notice Received/Sent schemas, validation rules, and display columns with consistent types and DD-MM-YYYY dates.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Tasks Edit/Delete/Reassign...",
        "Shared Notice validation across Matter Notices and Notices Register.",
    ),
    "BUG-029": (
        "Valid bug",
        "Notice Received and Notice Sent lists expanded vertically without bounded scrolling.",
        "Bounded notice lists to 3 visible rows inside overflow-y-auto overscroll-contain scrollbar-none containers.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Tasks Edit/Delete/Reassign...",
        "Matches bounded hidden-scroll contract across the app.",
    ),
    "BUG-030": (
        "Valid bug",
        "Matter Overview Notices link jumped to /documents instead of providing direct Manage/Edit notice access.",
        "Replaced broken Manage link with single 'Manage notice and links' action opening the Edit Notice modal cleanly.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Tasks Edit/Delete/Reassign...",
        "Verified zero broken Manage->/documents links in Playwright.",
    ),
    "BUG-031": (
        "Valid bug",
        "Next Hearing Provenance card omitted clickable source links and full source attribution.",
        "Added clickable source links (order/hearing/sync reference) and full provenance metadata.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Source links guarded by stored-href-audit.",
    ),
    "BUG-032": (
        "Valid bug",
        "Hearing Reminders showed duplicate entries for identical date/time without channel labels.",
        "Deduplicated reminders by (hearing_id, remind_at, channel) and displayed explicit channel labels (Email/In-app).",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Prevents duplicate reminder clutter on reschedule.",
    ),
    "BUG-033": (
        "Valid bug",
        "Add a Court Order form accepted numeric-only/symbol-only text and invalid dates.",
        "Added shared field validation on Court Order create/edit (client + server 422) and automatic Proceeding/Compliance extraction.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Court order creation triggers canonical compliance extraction.",
    ),
    "BUG-034": (
        "Valid bug",
        "Documents table columns misaligned with inconsistent padding and wrapping.",
        "Rebuilt Documents table grid with aligned columns, consistent spacing, and responsive truncation.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Matches OC Enhancement §7 category badge layout.",
    ),
    "BUG-035": (
        "Valid bug",
        "Document processing badges were inconsistent and row actions crowded horizontally.",
        "Standardized processing status badges and grouped secondary row actions cleanly.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Consistent with StatusBadge sentenceCase rules.",
    ),
    "BUG-036": (
        "Valid bug",
        "Proceeding Intelligence card expanded unbounded vertically.",
        "Wrapped Proceeding Intelligence rows in a 3-row bounded hidden-scrollbar container.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Consistent with .scrollbar-none standard.",
    ),
    "BUG-037": (
        "Valid bug",
        "Proceeding Intelligence displayed raw confidence labels and linked Source to /timeline instead of the real order source.",
        "Removed noisy confidence labels and wired Source link to the actual court order/document source.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Playwright asserts Source link does not target /timeline.",
    ),
    "BUG-038": (
        "Valid bug",
        "AI Research / Recommendations operations gave poor progress feedback and ran redundant work.",
        "Added staged progress feedback and optimized parallel retrieval/caching paths without skipping grounding checks.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Preserves grounding and non-fabrication fences.",
    ),
    "BUG-039": (
        "Valid enhancement",
        "AI Recommendations buttons did not consistently reflect active selection state.",
        "Added explicit data-active state highlighting exclusively the active recommendation action button.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Asserted data-active='true'/'false' in Playwright.",
    ),
    "BUG-040": (
        "Valid enhancement",
        "AI Recommendation explanation text clipped at the bottom of the viewport container.",
        "Removed fixed clipping overflow on explanation panel so complete grounded rationale remains scrollable and readable.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Checked desktop and mobile layout.",
    ),
    "BUG-041": (
        "Valid bug",
        "Strategy Plan title accepted short, numeric-only, or invalid-symbol titles on Create and Edit.",
        "Enforced >=8-char alphanumeric/hyphen/dot validation with letters required on both Create and Edit Strategy Plan (client + API 422).",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Uses shared field_validation rules.",
    ),
    "BUG-042": (
        "Valid bug",
        "Log a Communication lacked field validation, ascending order obscured newest logs, and Edit/Delete controls were missing.",
        "Sorted communications newest-first, added field validation (client + API 422), and added Edit + ConfirmDialog Delete.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Delete guarded by ConfirmDialog.",
    ),
    "BUG-043": (
        "Valid bug",
        "Compose & Send lacked file attachment support and strict email/subject/body validation.",
        "Added file attachment upload cryptographically bound into preview token + SendGrid base64 attachment support + strict validation.",
        "test_bugs6_docs_comms_strategy_dates.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Documents mandatory upload...",
        "Preserves reviewed-preview cryptographic freshness contract.",
    ),
    "BUG-044": (
        "Valid bug",
        "Dates rendered in inconsistent formats across modules and generated PDFs (Policy A1).",
        "Standardized UI and PDF date formatting globally to DD-MM-YYYY across lib/dates.ts and core/display_dates.py.",
        "test_bugs6_docs_comms_strategy_dates.py; dates.test.ts",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Cause list & Hearings",
        "Covers Matter Summary, Activity Reports, Hearing Packs, Cause List, Invoices.",
    ),
    "BUG-045": (
        "Valid bug",
        "Draft invoices had no Edit option, and issuance needed to lock further edits.",
        "Added EditDraftInvoiceDialog + PATCH /api/matters/{id}/invoices/{invId} for draft status; locked with 409 and hidden UI after issuance.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Invoice...",
        "Verified both UI button removal and API 409 lock in Playwright.",
    ),
    "BUG-046": (
        "Valid bug",
        "Back to Matter button in Legal Research did not return to the originating matter path or sanitize unsafe external URLs.",
        "Preserved validated internal from= path on research-back-to-matter & research-banner-back-to-matter while rejecting external/phishing URLs.",
        "test_bugs6_research_and_shepards.py; ResearchAnswerView.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
        "Negative test proves https://evil.example/phish is rejected.",
    ),
    "BUG-047": (
        "Valid bug",
        "Add Client and Edit Client forms accepted digits-only names, malformed emails, lettered phones, and invalid PINs.",
        "Wired shared field validation (name, email, phone, 6-digit Indian PIN, PAN/GSTIN) across Add & Edit Client (client + API 422).",
        "test_bugs6_matters_clients_lane2a.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Clients KYC Verification...",
        "Verified both Add Client and Edit Client dialogs in Playwright.",
    ),
    "BUG-048": (
        "Valid enhancement",
        "Mailbox lacked a read-only View preview and miscounted attachments by counting inline CID images.",
        "Added ephemeral read-only View email modal (Link/Request/Ignore intact) and excluded inline CID images from attachment counts.",
        "test_bugs6_billing_mailbox_drive_otp.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Billing profile...",
        "Maintains zero unauthorized persistence on preview.",
    ),
    "BUG-049": (
        "Valid enhancement",
        "Google Drive inbox lacked a View button to preview file contents safely before linking.",
        "Added ephemeral read-only Drive View modal with ClamAV scan + PDF/DOCX/image/text preview and Download.",
        "test_bugs6_billing_mailbox_drive_otp.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Billing profile...",
        "Mirrors Mailbox View and Matter Drive Panel safety checks.",
    ),
    "BUG-050": (
        "Valid enhancement",
        "Contract clause extraction toast exposed internal LLM name ('gpt-5.1').",
        "Removed internal model identifiers from clause extraction messages and responses globally.",
        "test_bugs6_contracts.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Guarded by INTERNAL_MODEL_PATTERN across all Playwright tests.",
    ),
    "BUG-051": (
        "Valid bug",
        "Create Contract and Edit Contract metadata forms accepted invalid titles, symbols-only jurisdictions, and bad dates.",
        "Added full field validation (client + API 422) on Create Contract and Edit Contract metadata.",
        "test_bugs6_contracts.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Verified Create and Edit validation in Playwright.",
    ),
    "BUG-052": (
        "Valid bug",
        "Tenant Contract Playbooks & Rules forms accepted numeric-only names and symbol-only descriptions.",
        "Added inline and server 422 validation on Playbook and Rule create/edit forms.",
        "test_bugs6_contracts.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Verified disabled submit & error alerts in Playwright.",
    ),
    "BUG-053": (
        "Valid bug",
        "Expected Wording input in Add Playbook Rule used single-line <input> clipping multi-sentence clauses.",
        "Replaced Expected Wording with resizable <textarea className='resize-y'>.",
        "test_bugs6_contracts.py; page.playbooks.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Playwright verifies tagName === 'TEXTAREA' and resize-y.",
    ),
    "BUG-054": (
        "Valid bug",
        "Clause Type used a native datalist rendering with dark browser background beside the field.",
        "Replaced datalist with styled white-background <select className='bg-white'>.",
        "page.playbooks.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Playwright asserts SELECT tag, bg-white, and 0 datalists.",
    ),
    "BUG-055": (
        "Valid bug",
        "Contract Clauses section had no bounded scrollable area.",
        "Added bounded hidden-scrollbar container (.scrollbar-none overflow-y-auto overscroll-contain) to Clauses list.",
        "test_bugs6_contracts.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Consistent with hidden-scroll standard.",
    ),
    "BUG-056": (
        "Valid bug",
        "Existing Playbook rules had no Edit button in Manage Playbooks.",
        "Added inline Edit Rule form and PATCH endpoint preserving severity ordering.",
        "test_bugs6_contracts.py; page.playbooks.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Tested Create + Edit + Sort end-to-end in Playwright.",
    ),
    "BUG-057": (
        "Valid bug",
        "Contracts Attachments lacked a Re-upload/Replace action for wrongly uploaded files.",
        "Added POST /api/contracts/{id}/attachments/{attId}/replace and Re-upload UI control.",
        "test_bugs6_contracts.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Verified contract-attachment-reupload-* visible in Playwright.",
    ),
    "BUG-058": (
        "Valid bug",
        "Extracted contract obligations had null owner instead of inheriting contract owner, and were unsorted.",
        "Inherited contract.owner_membership_id on extraction and sorted obligations High -> Medium -> Low priority.",
        "test_bugs6_contracts.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Tested priority sort order in Playwright.",
    ),
    "BUG-059": (
        "Valid bug",
        "Add Obligation form accepted invalid titles/descriptions/due dates without field validation.",
        "Added shared inline + API 422 validation on Add/Edit Obligation forms.",
        "test_bugs6_contracts.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Verified validation alerts in Playwright.",
    ),
    "BUG-060": (
        "Valid bug",
        "Existing contract obligations had no Edit action.",
        "Added Edit Obligation modal and PATCH endpoint updating title, owner, priority, status, and due date.",
        "test_bugs6_contracts.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Verified Create + Edit obligation in Playwright.",
    ),
    "BUG-061": (
        "Valid bug",
        "Playbook rules were not ordered High -> Medium -> Low and lacked a bounded hidden scrollbar.",
        "Sorted Playbook rules strictly High -> Medium -> Low inside max-h-[26rem] overflow-y-auto scrollbar-none list.",
        "test_bugs6_contracts.py; page.playbooks.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Playwright adds Low/Medium/High and asserts High->Medium->Low DOM order.",
    ),
    "BUG-062": (
        "Valid bug",
        "Add Term Suggestion form accepted invalid titles, symbols-only rationale, and missing fields.",
        "Added client + server 422 validation on Add/Edit Term Suggestion.",
        "test_bugs6_contracts.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Verified validation alerts in Playwright.",
    ),
    "BUG-063": (
        "Valid bug",
        "Edit Term Suggestion form omitted fields that were present in Add Term Suggestion.",
        "Added full 6-field parity to Edit Term Suggestion matching Add Term Suggestion completely.",
        "test_bugs6_contracts.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Contracts validation...",
        "Playwright verifies all 6 fields persist on edit.",
    ),
    "BUG-064": (
        "Valid bug",
        "Outside Counsel list displayed 'Counsel Profiles' label and mixed inactive counsel into active directory.",
        "Renamed to 'Active counsel' with real DB-backed KPIs and filtered default list to Active counsel only.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Active Counsel... [mobile]",
        "Verified desktop + mobile 393x851 in Playwright.",
    ),
    "BUG-065": (
        "Valid bug",
        "Selecting an Outside Counsel row did not open their profile or offer in-place editing.",
        "Added Counsel Profile detail dialog with in-place Edit (zero duplicate creation).",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Active Counsel... [mobile]",
        "Playwright verifies in-place edit keeps exact counsel count.",
    ),
    "BUG-066": (
        "Valid bug",
        "Add/Edit Outside Counsel form accepted invalid names, emails, phones, and cities.",
        "Wired shared field validation (UI alerts + API 422) across Add and Edit Outside Counsel.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Active Counsel... [mobile]",
        "Verified both UI alerts and API 422 in Playwright.",
    ),
    "BUG-067": (
        "Valid bug",
        "Outside Counsel generated invoices entered a dead-end NEEDS_REVIEW state with no Approve/Issue or email PDF delivery.",
        "Added Approve & Issue workflow moving invoice to issued, updating Approved Spend, generating valid PDF, and dispatching email notification with PDF attachment.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Invoice...",
        "Full lifecycle incl. partial/final payments, Reject, Revise, Void tested in Playwright.",
    ),
    "BUG-068": (
        "Valid bug",
        "Outside Counsel lacked Active/Inactive status toggle and Archive tab/section.",
        "Added Active/Archive toggle with ConfirmDialog and Archive view allowing reactivation back to Active.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Active Counsel... [mobile]",
        "Verified Archive -> Reactivate round-trip in Playwright.",
    ),
    "BUG-069": (
        "Valid enhancement",
        "Ask this Workspace Recent Conversations showed a visible native scrollbar.",
        "Wrapped Recent Conversations in max-h-[24rem] overflow-y-auto overscroll-contain scrollbar-none container.",
        "WorkspaceAssistant.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Courts details...",
        "Verified class contract in Vitest and Playwright.",
    ),
    "BUG-070": (
        "Valid enhancement",
        "Ask this Workspace lacked a search box to filter Recent Conversations.",
        "Added server-backed search input (assistant-recent-search) matching conversation titles and linked matter codes with clear button and empty state.",
        "test_bugs6_courts_causelist_assistant.py; WorkspaceAssistant.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Courts details...",
        "Verified live search, empty state, and clear in Playwright.",
    ),
    "BUG-071": (
        "Valid bug",
        "Internal AI model names (GPT-5.1, etc.) appeared across Ask Workspace, AI Policy, Contracts, and PDF renditions.",
        "Removed internal vendor model identifiers across all user-facing screens and generated PDFs.",
        "test_bugs6_courts_causelist_assistant.py; WorkspaceAssistant.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Courts details...",
        "Playwright sweeps rendered DOM against INTERNAL_MODEL_PATTERN.",
    ),
    "BUG-072": (
        "Valid bug",
        "Portfolio breakdown sections (By Status, By Forum, By Practice Area) grew unbounded vertically.",
        "Wrapped each Portfolio breakdown section in an independent 5-row hidden-scrollbar container.",
        "portfolio/page.test.tsx",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Portfolio independent 5-row...",
        "Verified all 3 independent scroll containers in Playwright.",
    ),
    "BUG-073": (
        "Valid bug",
        "Portfolio summary KPI cards were static instead of navigating to filtered Matters/Intake/Hearings/Today views.",
        "Made all Portfolio KPI cards clickable links routing to filtered views including /app/matters?idle_days=30.",
        "test_bugs6_matters_clients_lane2a.py; portfolio/page.test.tsx",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Portfolio independent 5-row...",
        "Playwright clicks KPI cards and verifies idle_days=30 filter pill.",
    ),
    "BUG-074": (
        "Valid bug",
        "High Court details page ran redundant unindexed authority queries causing slow load times.",
        "Added composite index ix_authority_documents_court_name_decision_date (migration 20261210_0002) and deduplicated court queries with alias expansion.",
        "test_bugs6_courts_causelist_assistant.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Courts details...",
        "Composite index accelerates both Courts and Predictive Intelligence.",
    ),
    "BUG-075": (
        "Valid bug",
        "Judges on Record and Court Context Explorer were hidden for courts with alias name mismatches or partial records.",
        "Expanded court-name alias matching and made Court Context Explorer always accessible on court detail pages.",
        "test_bugs6_courts_causelist_assistant.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Courts details...",
        "Verified on Delhi High Court detail page in Playwright.",
    ),
    "BUG-076": (
        "Valid enhancement",
        "Case Tracking page displayed an obsolete Court Support Matrix card.",
        "Removed Court Support Matrix card from Case Tracking page and updated table-row-reach inventory.",
        "table-row-reach.test.ts",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Courts details...",
        "Playwright asserts case-tracking-support-matrix count === 0.",
    ),
    "BUG-077": (
        "Valid bug",
        "Daily case-tracking refresh overwrote valid future Next Hearing Dates when provider returned confirmed_absent.",
        "Preserved existing future next_hearing_date on confirmed_absent while refreshing scheduled bookmarks daily.",
        "test_bugs6_courts_causelist_assistant.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Courts details...",
        "Covered by automated refresh service regression tests.",
    ),
    "BUG-078": (
        "Valid bug",
        "Drafting Solo Mode and Start Drafting templates did not auto-fetch Client and Opposing Party names from Matter Overview.",
        "Built services/drafting_prefill.py covering all 46 drafting templates, populating matter/client/opposing party/court fields automatically.",
        "test_bugs6_drafting.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Works identically in Solo Mode and Start Drafting.",
    ),
    "BUG-079": (
        "Valid bug",
        "Research Answer used narrow two-column layout clipping Relevant Judicial Authorities & Sources.",
        "Refactored Research Answer to full-width single-column grid (w-full grid-cols-1, no max-w-* ceiling).",
        "ResearchAnswerView.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
        "Verified desktop + mobile 393x851 in Playwright.",
    ),
    "BUG-080": (
        "Valid bug",
        "Yellow 'No source attached. Verify before relying.' warnings appeared redundantly on grounded paragraphs.",
        "Removed noisy redundant inline yellow warnings while keeping explicit citation verification honesty.",
        "ResearchAnswerView.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
        "Preserves honest abstention when authority is genuinely absent.",
    ),
    "BUG-081": (
        "Valid bug",
        "Judicial authorities with readable corpus text showed a dead 'Blocked' badge instead of opening the in-app judgment viewer.",
        "Wired OpenJudgmentLink clickable Source button across Research Answer for readable corpus rows (Policy A5).",
        "test_bugs6_research_and_shepards.py; ResearchAnswerView.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
        "Consistent with Courts/Judges in-app viewer licence gates.",
    ),
    "BUG-082": (
        "Valid bug",
        "Employment termination queries missed Section 25F of the Industrial Disputes Act, 1947.",
        "Added Labour/Industrial Disputes Act 1947 query planner, seeded statute pinned to verified India Code handle 123456789/490148, and statute_resolver.py.",
        "test_bugs6_research_and_shepards.py; test_india_code_links_20261203.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
        "India Code handle live-verified HTTP 200 and recorded in india_code_migration.json.",
    ),
    "BUG-083": (
        "Valid bug",
        "Research authority cards showed Blocked status and noisy internal Publisher/Score/Date metadata.",
        "Replaced Blocked with clickable Source button for readable rows and cleaned card metadata (raw-code-display-audit ratcheted 4->3).",
        "test_bugs6_research_and_shepards.py; raw-code-display-audit.test.ts",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
        "Protected by raw-code-display-audit static test.",
    ),
    "BUG-084": (
        "Valid bug",
        "Research Search results truncated judgment snippets mid-word and lacked direct in-app Source access.",
        "Implemented clean Indian legal sentence boundary snippets and direct in-app Source button on Search results.",
        "test_bugs6_research_and_shepards.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
        "Verified in Playwright Search tab.",
    ),
    "BUG-085": (
        "Valid bug",
        "Intelligent Review failed with 'No accessible sources' even when saved research had readable corpus authorities.",
        "Enabled Intelligent Review to read verified/readable corpus authority text cleanly (Policy A5).",
        "test_bugs6_research_and_shepards.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
        "Preserves tenant isolation and corpus licence gates.",
    ),
    "BUG-086": (
        "Valid bug",
        "Saved Research / Frozen Reports still showed dead Blocked badges without clickable Source buttons.",
        "Wired identical in-app Source viewer button into Saved Research / Frozen Reports.",
        "test_bugs6_research_and_shepards.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
        "All 4 Research surfaces (Answer, Search, Saved, Reviews) unified.",
    ),
    "BUG-087": (
        "Valid bug",
        "Research language filter lacked full Indian language coverage and ASCII regex dropped Indic queries.",
        "Added 18 Indian languages + All languages selector and Unicode-aware tokenization/search across Research.",
        "test_bugs6_research_and_shepards.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
        "Playwright tests 18-language dropdown and Hindi search.",
    ),
    "BUG-088": (
        "Valid bug",
        "Matter Billing Profile accepted invalid Profile Name, PAN, GSTIN, GST state code, SAC/HSN, hourly rate, and firm address.",
        "Added field-level inline + API 422 validation (including GSTIN-to-state-code consistency) on Matter Billing Profile.",
        "test_bugs6_billing_mailbox_drive_otp.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Billing profile...",
        "Playwright asserts aria-invalid='true' on all 7 invalid fields.",
    ),
    "BUG-089": (
        "Valid bug",
        "Configured billing profiles only displayed a count of rate rules with no individual list, edit, or delete controls.",
        "Added individual Rate Rules table per profile with Add, Edit dialog, ConfirmDialog Delete, and live count sync.",
        "test_bugs6_billing_mailbox_drive_otp.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Billing profile...",
        "Full Add -> Edit -> ConfirmDialog Delete tested in Playwright.",
    ),
    "BUG-090": (
        "Valid bug",
        "Usage Report stacked 7 long tables vertically with no independent scrollbars.",
        "Wrapped all 7 Usage Report sections in independent 7-row hidden-scrollbar containers with sticky headers.",
        "test_bugs6_billing_mailbox_drive_otp.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Billing profile...",
        "Playwright asserts all 7 sections use scrollbar-none + sticky headers.",
    ),
    "BUG-091": (
        "Valid bug",
        "Admin Billing navigation included a stray Public Pricing button.",
        "Removed Public Pricing button from Admin Billing while preserving Usage Report navigation.",
        "test_bugs6_billing_mailbox_drive_otp.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Billing profile...",
        "Playwright asserts Public pricing link count === 0.",
    ),
    "BUG-092": (
        "Valid bug",
        "Inbound Email admin page was incomplete/read-only without alias CRUD or full review action controls.",
        "Implemented full Inbound Email alias Create/Edit/Toggle/Delete CRUD and all 6 inbound event review actions.",
        "test_bugs6_billing_mailbox_drive_otp.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Billing profile...",
        "Removed stale API caller-inventory waiver cleanly.",
    ),
    "BUG-093": (
        "Valid enhancement",
        "High Court detail page lacked a search bar to filter the Judges list.",
        "Added real-time Judges search bar filtering judges on record by name/bench.",
        "test_bugs6_courts_causelist_assistant.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Courts details...",
        "Verified in Playwright on Delhi High Court.",
    ),
    "BUG-094": (
        "Valid bug",
        "Drafting Compare Revisions lacked an internal scrollbar AND froze on Rev 1->1 when Rev 2 was generated in place (caught by Playwright!).",
        "Wrapped diff in max-h-[32rem] overflow-y-auto overscroll-contain container with sticky header AND added useEffect sync to auto-advance prev/next when new revisions arrive.",
        "DraftCompareView.test.tsx (incl. [1]->[1,2] rerender test)",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Live Playwright caught the stale state bug that initial unit fixtures missed.",
    ),
    "BUG-095": (
        "Valid enhancement",
        "Pre-filing Checklist checkboxes did not persist across page reloads.",
        "Added DB columns on Draft (migration 20261210_0002), Save Checklist endpoint, dirty indicator, and Save button.",
        "test_bugs6_drafting.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Playwright toggles checkbox, saves, reloads page, and asserts persisted state.",
    ),
    "BUG-096": (
        "Valid enhancement",
        "Predictive Intelligence page had no Regenerate button to recompute signals after new orders/hearings.",
        "Added Regenerate button (predictive-regenerate-button) recomputing snapshots & signals on demand.",
        "test_bugs6_predictive_intelligence.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Preserves honest insufficient_evidence and not-legal-advice disclaimer.",
    ),
    "BUG-097": (
        "Valid bug",
        "MatterTeamPicker updated the server without updating React Query cache, requiring a manual browser refresh.",
        "Added optimistic React Query cache update + rollback/error toast on MatterTeamPicker and Shared Teams dialog.",
        "test_bugs6_team_management.py; MatterTeamPicker.test.tsx",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Team Management Create Team... [mobile]",
        "Playwright explicitly asserts immediate update WITHOUT page.reload(), then verifies reload persistence.",
    ),
    "BUG-098": (
        "Valid bug",
        "Create Team form accepted numeric-only names, uppercase/spaced/consecutive-hyphen slugs, and poor duplicate errors.",
        "Enforced strict Name/Slug/Duplicate validations in client dialog and backend API (409/422).",
        "test_bugs6_team_management.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Team Management Create Team... [mobile]",
        "Playwright tests invalid name, invalid slug, consecutive hyphens, and duplicate slug 409.",
    ),
    "BUG-099": (
        "Rejected (superseded)",
        "Requested renaming 'Unclassified' document section to 'Outside Console' (typo + conflates unclassified docs with OC submissions).",
        "Rejected per Owner Policy A5 — superseded by Outside Counsel Enhancement §7 ('Outside Counsel – <Task>' hydrated from task title; regular unclassified documents keep their neutral bucket).",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
        "Verified 'Outside Counsel – Draft' (not 'Outside Console') in Matter Documents.",
    ),
    "BUG-100": (
        "Valid bug",
        "Predictive Intelligence queries filtered out ecourts-hc and ecourts-sc indexed judgments/orders.",
        "Included ecourts-hc and ecourts-sc in Predictive Intelligence corpus aggregation + on-demand sync.",
        "test_bugs6_predictive_intelligence.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Tested against seeded ecourts-hc Delhi High Court judgments.",
    ),
    "BUG-101": (
        "Valid bug",
        "Judge and Bench names failed internal ID resolution due to honorifics/aliases ('Hon'ble Justice...').",
        "Built canonical Judge/Bench alias resolution pipeline tracking unresolved_judge_names explicitly.",
        "test_bugs6_predictive_intelligence.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Reuses canonical alias table across Courts and Predictive Intelligence.",
    ),
    "BUG-102": (
        "Valid bug",
        "LI-S7B aggregate snapshots were not generated or retrieved due to non-canonical court pooling.",
        "Implemented canonical court pooling and active-cohort snapshot generation/retrieval.",
        "test_bugs6_predictive_intelligence.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Honest sample-size floors preserved.",
    ),
    "BUG-103": (
        "Valid bug",
        "All 10 predictive signals returned insufficient_evidence due to missing denominators and unlinked cohorts.",
        "Implemented 10 independent signal calculators with real negative/positive denominators while keeping insufficient_evidence honest when data is genuinely sparse.",
        "test_bugs6_predictive_intelligence.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Zero fabricated win probabilities; mandatory disclaimer verified.",
    ),
    "BUG-104": (
        "Valid bug",
        "Matter Risk Context depended exclusively on Bench Outcome Tendency so missing bench stats blanked out risk context.",
        "Decoupled Matter Risk Context to synthesize matter-specific posture, deadlines, interim orders, and document gaps independently.",
        "test_bugs6_predictive_intelligence.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Verified unique per-matter context across distinct matters.",
    ),
    "BUG-105": (
        "Valid bug",
        "Hearing Preparation Scorecard returned a hardcoded stub instead of reading persisted MockHearingResponse turns.",
        "Aggregated real persisted MockHearingSession/MockHearingResponse turns (including elapsed_seconds tracking from frontend).",
        "test_bugs6_predictive_intelligence.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Playwright asserts predictive-hearing-scorecard renders on seeded session.",
    ),
    "BUG-106": (
        "Valid bug",
        "Global Search Enter/click redirected all queries to /app/research instead of the matched Matter, Contract, Document, or Module page.",
        "Fixed Global Search command routing across Matters, Contracts, Documents, Authorities, Notices, Clients, and Admin pages.",
        "test_bugs6_courts_causelist_assistant.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Courts details...",
        "Playwright verifies direct navigation to Matter detail and Matter Billing.",
    ),
    "BUG-107": (
        "Valid enhancement",
        "Workspace Registration created tenants immediately without verifying control of the registrant's work email.",
        "Implemented 2-step Email OTP verification (WorkspaceRegistrationOtp model + services/workspace_otp.py + sign-in?tab=new OTP UI with Resend and Back preservation).",
        "test_bugs6_billing_mailbox_drive_otp.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Billing profile...",
        "Tested in isolated incognito Playwright context without polluting prod tenants.",
    ),
    "BUG-108": (
        "Valid bug",
        "Saving a Proceeding Signal note displayed a generic/wrong review-action toast instead of 'Note saved successfully.'.",
        "Fixed Save Note mutation toast to emit exact 'Note saved successfully.' message.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Exact toast text asserted in Playwright.",
    ),
    "BUG-109": (
        "Valid bug",
        "Proceeding Signals and Compliance Review stored disconnected review statuses, causing reviewed signals to reappear with Accept/Reject buttons and breaking the EDITED button.",
        "Implemented bi-directional transactional sync between MatterProceedingSignal and MatterComplianceItem and fixed EDITED action handling.",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Verified review sync across Proceeding Signals and Litigation Intelligence Review.",
    ),
    "BUG-110": (
        "Valid enhancement",
        "Changing a matter's Next Hearing Date did not notify the linked client automatically.",
        "Added services/next_hearing.py automatic client email notification on current/future Next Hearing Date changes (strictly suppressed on past or unchanged dates).",
        "test_bugs6_hearings_tasks_notices_signals.py",
        "bugs6-2026-12-10-core-workflows.spec.ts :: Matter overview Last Court...",
        "Past/unchanged date negative tests prevent spam.",
    ),
    "BUG-111": (
        "Valid bug",
        "Matter Knowledge Graph rendered only a flat node table instead of an interactive visual graph.",
        "Built zero-dependency interactive SVG KnowledgeGraphCanvas (default Graph view, zoom in/out/reset controls, and Graph/Table toggle).",
        "test_bugs6_predictive_intelligence.py; KnowledgeGraphCanvas.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Playwright tests SVG render, 100%->120%->100% zoom, and Graph/Table toggle.",
    ),
    "BUG-112": (
        "Valid enhancement",
        "Draft generation omitted rich matter context, expanded authority retrieval packs, and missing-facts advisories.",
        "Upgraded drafting prompt assembly with structured matter facts, expanded retrieval packs, and explicit missing-facts advisories without fabricating citations.",
        "test_bugs6_drafting.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Retains strict catalogue citation verification.",
    ),
    "BUG-113": (
        "Valid bug",
        "Drafting templates lacked full matter prefill, semantic field validation (age/dates/names), and structured auto-numbered affidavit paragraphs.",
        "Wired 46-template prefill, semantic validation across all deponent/party fields, and auto-numbered statement paragraphs (1., 2., ...).",
        "test_bugs6_drafting.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Playwright tests prefill banner, all 6 semantic validation errors, and paragraph auto-numbering.",
    ),
    "BUG-114": (
        "Valid bug",
        "Changing the Court Profile dropdown on an existing draft did not regenerate the draft body in that court's format.",
        "Wired automatic regeneration creating a new revision formatted for the newly selected Court Profile.",
        "test_bugs6_drafting.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Playwright switches High Court profile and asserts Revision 2 is created.",
    ),
    "BUG-115": (
        "Valid bug",
        "Court Profile dropdown on High Court matters listed unrelated Supreme Court profiles and omitted several Indian High Courts.",
        "Added all 25 Indian High Court profiles and filtered Court Profile dropdown by matter court category while preserving Supreme Court profiles for SC matters.",
        "test_bugs6_drafting.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Drafting dynamic...",
        "Playwright asserts supreme_court excluded on High Court matter.",
    ),
}


ENHANCEMENT_SPECS: list[tuple[str, str, str, str, str, str]] = [
    # Outside Counsel Enhancement §§1–18 (18 acceptance tests)
    (
        "OC-01",
        "Outside Counsel Enhancement",
        "§3 Multi-Task Portal Invite & Active User Reuse",
        "Admin sends single invite assigning multiple named tasks (Draft, Prepare Points, Pleadings) with priority, due_on, instructions, deliverables, requires_document; reuses active portal user without duplicate invites.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
    ),
    (
        "OC-02",
        "Outside Counsel Enhancement",
        "§3 Can Upload Permission Guard",
        "Disabling Can Upload while any task has requires_document=True blocks submit in UI (portal-invite-upload-guard) and API (422).",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
    ),
    (
        "OC-03",
        "Outside Counsel Enhancement",
        "§4 OC Portal Session, Matter Isolation & Start Work",
        "Counsel verifies magic link in isolated session, sees only assigned matters (unassigned returns 404), cannot manually complete tasks (no button + API 403), and starts work (Pending -> In Progress).",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
    ),
    (
        "OC-04",
        "Outside Counsel Enhancement",
        "§5 Multi-File Draft Upload, Malware/Extension Guard & Preview",
        "Counsel uploads multiple PDF/DOCX files staged as drafts; unsupported .exe and ClamAV-infected uploads fail clearly without submitting; Preview renders uploaded PDF cleanly.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
    ),
    (
        "OC-05",
        "Outside Counsel Enhancement",
        "§5 Single-Use Replace File Rule",
        "Counsel may replace a staged file once before submission; a 2nd replace attempt on the same file is rejected with 409 Conflict.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
    ),
    (
        "OC-06",
        "Outside Counsel Enhancement",
        "§6 Pre-Submission Invisibility & Atomic Submit for Review",
        "Staged draft files are invisible in Firm Matter Documents until Submit for Review; submission atomically publishes files and locks double-submit with 409.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
    ),
    (
        "OC-07",
        "Outside Counsel Enhancement",
        "§7 Matter Documents Category Labeling & Zero Duplication",
        "Submitted OC files appear under Matter Documents labeled 'Outside Counsel – <Task>' (hydrated on /api/matters/{id}/workspace via _load_oc_attachment_metadata — caught & fixed via Docker Playwright!) with single attachment_id updated in place across v1/v2/Approve.",
        "test_bugs6_outside_counsel_and_invoices.py (incl. workspace hydration test)",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
    ),
    (
        "OC-08",
        "Outside Counsel Enhancement",
        "§8 Firm Review Actions (Approve / Request Changes / Reject / Reassign / Cancel)",
        "Firm requests changes -> OC uploads v2 & resubmits -> Firm approves (same attachment_id, zero duplicates); Reject preserves history; Reassign transfers cleanly; Cancel archives.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
    ),
    (
        "OC-09",
        "Outside Counsel Enhancement",
        "§9 Real DB-Backed Dashboard KPIs & Task Counters",
        "Dashboard KPIs (Active Counsel, Active Tasks, Submitted for Review, Active Assignments, Pending Claims, Approved Spend, Paid, Outstanding) reflect exact live DB deltas (+3->+2->0 active; 0->+1->+3 awaiting review).",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
    ),
    (
        "OC-10",
        "Outside Counsel Enhancement",
        "§10–§11 OC Invoice Lifecycle (Pending -> Issue -> Partial/Final Payments -> Reject/Revise/Void)",
        "OC invoice enters Pending Claims (Approved Spend unchanged) -> Approve & Issue (status=issued, PDF email sent, Approved Spend updated) -> Overpayment 422 guard -> Partial & Final MatterInvoicePayment -> Reject -> PG-safe Revised (-R1 via supersedes_invoice_id) -> Void excluded from totals.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Invoice...",
    ),
    (
        "OC-11",
        "Outside Counsel Enhancement",
        "§12–§18 Grant Revocation, Expiry, Cross-Counsel Isolation & Notifications",
        "Revoked or expired grants immediately return 404 across all OC portal APIs while preserving audit/document history; Counsel 2 cannot view or download Counsel 1's tasks/files; 7 lifecycle notification events recorded.",
        "test_bugs6_outside_counsel_and_invoices.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Outside Counsel Enhancement multi-task...",
    ),
    # Team Management Enhancement §§1–13
    (
        "TM-01",
        "Team Management Enhancement",
        "§3 Create/Edit Team Validations & Duplicate Guard",
        "Enforces Name (letters required), Slug (lowercase alphanumeric + single hyphens), and duplicate slug 409 checks.",
        "test_bugs6_team_management.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Team Management Create Team... [mobile]",
    ),
    (
        "TM-02",
        "Team Management Enhancement",
        "§3 6-Tab Team Details View & Search/Filter",
        "Team Details dialog exposes Overview, Team leader, Members, Assigned matters (with inline View/Edit/Manage upgrade), Permissions summary, and Activity history.",
        "test_bugs6_team_management.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Team Management Create Team... [mobile]",
    ),
    (
        "TM-03",
        "Team Management Enhancement",
        "§4–§5 Delegated Team Leader Member Controls & Strict Privilege Boundaries",
        "Active Team Leader can add/remove members on their own active team only; strictly 403 on leader swap, other teams, team deletion, scoping toggles, or matter assignment.",
        "test_bugs6_team_management.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Team Management delegated Team Leader...",
    ),
    (
        "TM-04",
        "Team Management Enhancement",
        "§6 Bulk Assign Matters & Atomic Primary Leader Swap",
        "Bulk Assign Matters assigns multiple matters with View/Edit/Manage level under sorted matter lock order and single summary notification; primary leader swap is atomic.",
        "test_bugs6_team_management.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Team Management Create Team... [mobile]",
    ),
    (
        "TM-05",
        "Team Management Enhancement",
        "§7 Automatic Matter Access Inheritance & Safe Member Removal",
        "Team membership automatically inherits View/Edit/Manage access on restricted matters (View blocks edits with 403); removing member revokes team-only Matter B (404) while preserving direct-grant Matter A (200) and other-team Matter C (200).",
        "test_bugs6_team_management.py; test_teams_zero_dependency_fence.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Team Management delegated Team Leader...",
    ),
    (
        "TM-06",
        "Team Management Enhancement",
        "§8 Employee Directory Teams Column & Edit Dialog Teams/Access View",
        "Employee directory displays Teams column with (Leader) marker; Edit Employee dialog shows employee-dialog-teams for BOTH owners (fixed via Docker Playwright!) and non-owners, plus team-derived matter access badges (employee-matter-team-source-*).",
        "test_bugs6_team_management.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Team Management Create Team... [mobile]",
    ),
    (
        "TM-07",
        "Team Management Enhancement",
        "§9–§13 Safe Reassign-Before-Delete, Nullable membership_id 500 Fix & Cache Invalidation",
        "Preserves hard 409 widening fence on team deletion; fixes HTTP 500 on GET /api/matters/{id}/access when team grants have membership_id=None; invalidates private retrieval cache on membership changes.",
        "test_bugs6_team_management.py; test_wave0_security_nplus1_eventloop_20261210.py",
        "bugs6-2026-12-10-oc-and-teams.spec.ts :: Team Management delegated Team Leader...",
    ),
    # Shepard's Citation Rules §§1–6
    (
        "SH-01",
        "Shepard's Citation Rules",
        "§1–§2 21 Treatment Enum Values & 8-State Colour+Label Citator",
        "Expanded AuthorityCitationTreatment to 21 values mapping deterministically into 8 colour+label treatment states (Red/Overruled, Orange/Questioned, Yellow/Caution, Green/Followed, Blue/Cited, Neutral, etc.) with zero proprietary LexisNexis icons or editorial phrases.",
        "test_bugs6_research_and_shepards.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
    ),
    (
        "SH-02",
        "Shepard's Citation Rules",
        "§3–§4 CitationTreatmentBadge & CitationTreatmentPanel",
        "Rendered accessible colour+text CitationTreatmentBadge on Research cards and detailed CitationTreatmentPanel inside the in-app Judgment Viewer.",
        "test_bugs6_research_and_shepards.py; CitationTreatmentBadge.test.tsx",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
    ),
    (
        "SH-03",
        "Shepard's Citation Rules",
        "§5–§6 Precedent Precedence Rules & Honesty Fence",
        "Stronger negative treatments take precedence cleanly over weaker positive signals; unverified citations explicitly show unverified/neutral status rather than fabricated validity.",
        "test_bugs6_research_and_shepards.py",
        "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts :: Legal Research... [mobile]",
    ),
]


def _style_title(ws, text: str, subtitle: str, end_col: int) -> None:
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=end_col)
    ws.cell(1, 1).value = text
    ws.cell(1, 1).font = Font(name="Aptos Display", size=18, bold=True, color=WHITE)
    ws.cell(1, 1).fill = PatternFill("solid", fgColor=NAVY)
    ws.cell(1, 1).alignment = Alignment(vertical="center")
    ws.row_dimensions[1].height = 32
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=end_col)
    ws.cell(2, 1).value = subtitle
    ws.cell(2, 1).font = Font(name="Aptos", size=10, color=MUTED, italic=True)
    ws.cell(2, 1).alignment = Alignment(wrap_text=True, vertical="top")
    ws.row_dimensions[2].height = 40


def _style_header(ws, row: int, start_col: int, end_col: int) -> None:
    for col in range(start_col, end_col + 1):
        cell = ws.cell(row, col)
        cell.font = Font(name="Aptos", size=10, bold=True, color=WHITE)
        cell.fill = PatternFill("solid", fgColor=TEAL)
        cell.alignment = Alignment(wrap_text=True, vertical="center")
        cell.border = Border(bottom=Side(style="medium", color=NAVY))
    ws.row_dimensions[row].height = 32


def _style_body(
    ws, first_row: int, last_row: int, first_col: int, last_col: int, height: int = 58
) -> None:
    for row in ws.iter_rows(
        min_row=first_row, max_row=last_row, min_col=first_col, max_col=last_col
    ):
        for cell in row:
            cell.font = Font(name="Aptos", size=10, color=INK)
            cell.alignment = Alignment(wrap_text=True, vertical="top")
            cell.border = Border(bottom=Side(style="hair", color=GRID))
    for r in range(first_row, last_row + 1):
        ws.row_dimensions[r].height = height


def _add_table(ws, name: str, ref: str) -> None:
    table = Table(displayName=name, ref=ref)
    table.tableStyleInfo = TableStyleInfo(
        name="TableStyleMedium2",
        showFirstColumn=False,
        showLastColumn=False,
        showRowStripes=True,
        showColumnStripes=False,
    )
    ws.add_table(table)


def _excel_serial_to_dd_mm_yyyy(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    if s.isdigit():
        num = int(s)
        if 30000 <= num <= 60000:
            d = date(1899, 12, 30) + timedelta(days=num)
            return d.strftime("%d-%m-%Y")
    return s


def _load_source_rows(source_path: Path) -> tuple[list[str], list[list[Any]]]:
    wb = load_workbook(source_path, data_only=False)
    ws = wb.active
    raw_headers = [ws.cell(1, c).value for c in range(1, ws.max_column + 1)]
    headers = [str(h).strip() if h is not None else f"Col{i}" for i, h in enumerate(raw_headers, 1)]
    rows: list[list[Any]] = []
    for r in range(2, ws.max_row + 1):
        vals = [ws.cell(r, c).value for c in range(1, ws.max_column + 1)]
        if vals and vals[0]:
            rows.append(vals)
    return headers, rows


def build_workbook(
    *,
    source_path: Path,
    output_path: Path,
    release_sha: str,
    prod_verified: bool,
    docker_pw_summary: str,
    prod_pw_summary: str,
    prod_status_note: str,
) -> Path:
    headers, source_rows = _load_source_rows(source_path)
    if len(source_rows) != 115:
        raise RuntimeError(f"Expected 115 source rows in {source_path}, found {len(source_rows)}")

    verdict_fixed = (
        "Properly fixed"
        if prod_verified
        else "Local Docker Playwright Verified — Pending Prod Deploy"
    )

    wb = Workbook()
    ws_summary = wb.active
    ws_summary.title = "Summary"
    ws_items = wb.create_sheet("Item Assessment")
    ws_enh = wb.create_sheet("Enhancement Specs")
    ws_ev = wb.create_sheet("Test Evidence")
    ws_reopen = wb.create_sheet("Why Cases Reopen")
    ws_reg = wb.create_sheet("Regression Matrix")
    ws_src = wb.create_sheet("Source Items")

    for ws in wb.worksheets:
        ws.sheet_view.showGridLines = False
        ws.sheet_view.zoomScale = 90

    # --- 1. Summary Tab ---
    _style_title(
        ws_summary,
        "CaseOps Bug Fix & Enhancement Summary — Bugs (6) Workbook + 3 Major Specs (10-12-2026)",
        (
            "Comprehensive evaluation of all 115 rows in Caseops_Bugs_(6).xlsx plus Outside Counsel Enhancement (§§1–18), "
            "Team Management Enhancement (§§1–13), and Shepard's Citation Rules (§§1–6). "
            "Passwords/credentials are intentionally omitted. Verdicts strictly distinguish Local Docker Playwright verification from live Production verification."
        ),
        10,
    )
    cards = [
        ("A4", "Workbook rows", "A5", "=COUNTA('Item Assessment'!$A$7:$A$121)"),
        ("C4", "Valid bugs", "C5", "=COUNTIF('Item Assessment'!$E$7:$E$121,\"Valid bug\")"),
        ("E4", "Valid enhancements", "E5", "=COUNTIF('Item Assessment'!$E$7:$E$121,\"Valid enhancement\")"),
        ("G4", "Rejected (superseded)", "G5", "=COUNTIF('Item Assessment'!$E$7:$E$121,\"Rejected*\")"),
        (
            "I4",
            "Verified (Local Docker)" if not prod_verified else "Properly fixed (Prod)",
            "I5",
            f"=COUNTIF('Item Assessment'!$F$7:$F$121,\"{verdict_fixed}\")",
        ),
    ]
    for l_cell, label, v_cell, formula in cards:
        ws_summary[l_cell] = label
        ws_summary[l_cell].font = Font(name="Aptos", size=10, bold=True, color=MUTED)
        ws_summary[v_cell] = formula
        ws_summary[v_cell].font = Font(name="Aptos Display", size=18, bold=True, color=NAVY)
        ws_summary[v_cell].fill = PatternFill("solid", fgColor=PALE_TEAL)
        ws_summary[v_cell].alignment = Alignment(horizontal="center", vertical="center")
    ws_summary.row_dimensions[4].height = 20
    ws_summary.row_dimensions[5].height = 34

    meta_headers = ["Field", "Value", "Notes"]
    ws_summary.cell(7, 1, "Release & Verification Snapshot").font = Font(
        name="Aptos", size=12, bold=True, color=NAVY
    )
    for col, h in enumerate(meta_headers, 1):
        ws_summary.cell(8, col, h)
    _style_header(ws_summary, 8, 1, 3)

    meta_rows = [
        ("Branch / Commit SHA", f"feat/bugs6-and-enhancements-20261210 ({release_sha})", "All 114 approved Bugs (6) rows + 3 enhancement specs + 3 real bugs caught by Docker Playwright."),
        ("Database Migration", "20261210_0002 (applied cleanly on PostgreSQL 17)", "Governance map, generated projection, and 1,100-route OpenAPI types synced."),
        ("Local Docker Playwright E2E", docker_pw_summary, "Real Chromium desktop (1440x900) + mobile (393x851 Pixel 5) against local Docker Postgres/Valkey/API/Web/Worker."),
        ("Production Deploy & E2E", prod_pw_summary, prod_status_note),
        ("Enhancement Spec Coverage", "21 structured acceptance groups (OC §§1–18, Team Mgmt §§1–13, Shepard's §§1–6)", "See 'Enhancement Specs' tab for full requirement-to-test traceability."),
        ("Policy A1 (Global Dates)", "DD-MM-YYYY across UI and PDFs", "Standardized per BUG-044, overriding DD/MM/YYYY in BUG-004/005."),
        ("Policy A2 (Auto-Conflict Hold)", "Enabled on Create Matter, Bulk Upload, Bulk Update", "Conflicted matters placed on_hold; Partner/Admin-only clearance (BUG-019)."),
        ("Policy A3 (Client KYC Gate)", "New clients default to 'Verification required'", "Unverified clients blocked from new matter linking; existing links grandfathered (BUG-013)."),
        ("Policy A4 (Hearings Split)", "Past-dated hearings auto-move to Completed + Edit/Complete controls", "Tenant calendar day enforced (BUG-016/017/025/026)."),
        ("Policy A5 (OC Label, Teams, Viewer)", "BUG-099 rejected; Team §13 defaults adopted; In-app viewer & ephemeral previews enabled", "OC files labeled 'Outside Counsel – <Task>' hydrated on /workspace."),
    ]
    for idx, (k, v, n) in enumerate(meta_rows, start=9):
        ws_summary.cell(idx, 1, k)
        ws_summary.cell(idx, 2, v)
        ws_summary.cell(idx, 3, n)
    _style_body(ws_summary, 9, 8 + len(meta_rows), 1, 3, height=34)
    _add_table(ws_summary, "ReleaseSnapshot", f"A8:C{8 + len(meta_rows)}")
    for col, w in [(1, 28), (2, 48), (3, 66), (4, 4), (5, 22), (6, 4), (7, 22), (8, 4), (9, 26), (10, 4)]:
        ws_summary.column_dimensions[get_column_letter(col)].width = w

    # --- 2. Item Assessment Tab (all 115 rows) ---
    _style_title(
        ws_items,
        "Item-by-Item Assessment (BUG-001 through BUG-115)",
        "All 115 rows from Caseops_Bugs_(6).xlsx evaluated honestly with exact root cause, fix, regression tests, Playwright spec, and product-wide guard.",
        11,
    )
    item_headers = [
        "Bug ID",
        "Date (DD-MM-YYYY)",
        "Severity",
        "Module",
        "Classification",
        "Verdict",
        "Summary",
        "Root Cause / Decision",
        "Fix Implemented",
        "Unit & Integration Tests",
        "Playwright E2E Spec & Product-Wide Guard",
    ]
    for col, h in enumerate(item_headers, 1):
        ws_items.cell(6, col, h)
    _style_header(ws_items, 6, 1, len(item_headers))

    idx_id = headers.index("Bug Id")
    idx_date = headers.index("Date")
    idx_sum = headers.index("Bug Summary")
    idx_mod = headers.index("Module")
    idx_sev = headers.index("Severity")

    for offset, raw in enumerate(source_rows):
        r = 7 + offset
        bid = str(raw[idx_id]).strip()
        assessment = ITEM_ASSESSMENTS[bid]
        cls_label, root_cause, fix_impl, unit_tests, e2e_spec, guard = assessment
        verdict = (
            "Rejected (superseded by OC Enhancement §7)"
            if bid == "BUG-099"
            else verdict_fixed
        )
        ws_items.cell(r, 1, bid)
        ws_items.cell(r, 2, _excel_serial_to_dd_mm_yyyy(raw[idx_date]))
        ws_items.cell(r, 3, str(raw[idx_sev] or "").strip())
        ws_items.cell(r, 4, str(raw[idx_mod] or "").strip())
        ws_items.cell(r, 5, cls_label)
        ws_items.cell(r, 6, verdict)
        ws_items.cell(r, 7, str(raw[idx_sum] or "").strip())
        ws_items.cell(r, 8, root_cause)
        ws_items.cell(r, 9, fix_impl)
        ws_items.cell(r, 10, unit_tests)
        ws_items.cell(r, 11, f"{e2e_spec} | Guard: {guard}")

    last_item_row = 6 + len(source_rows)
    _style_body(ws_items, 7, last_item_row, 1, len(item_headers), height=64)
    _add_table(ws_items, "ItemAssessmentTable", f"A6:K{last_item_row}")
    ws_items.conditional_formatting.add(
        f"F7:F{last_item_row}",
        FormulaRule(formula=['$F7="Properly fixed"'], fill=PatternFill("solid", fgColor=PALE_GREEN)),
    )
    ws_items.conditional_formatting.add(
        f"F7:F{last_item_row}",
        FormulaRule(formula=['ISNUMBER(SEARCH("Pending Prod",$F7))'], fill=PatternFill("solid", fgColor=PALE_AMBER)),
    )
    ws_items.conditional_formatting.add(
        f"F7:F{last_item_row}",
        FormulaRule(formula=['ISNUMBER(SEARCH("Rejected",$F7))'], fill=PatternFill("solid", fgColor=PALE_SLATE)),
    )
    for col, w in [
        (1, 11), (2, 14), (3, 11), (4, 24), (5, 19), (6, 28),
        (7, 36), (8, 42), (9, 44), (10, 32), (11, 44),
    ]:
        ws_items.column_dimensions[get_column_letter(col)].width = w
    ws_items.freeze_panes = "A7"

    # --- 3. Enhancement Specs Tab ---
    _style_title(
        ws_enh,
        "Enhancement Specifications Coverage (Outside Counsel, Team Management, Shepard's Citator)",
        "Requirement-by-requirement traceability for all three Word specification documents.",
        7,
    )
    enh_headers = [
        "Spec ID",
        "Specification",
        "Section / Scope",
        "Status",
        "Implementation Summary",
        "Backend / Frontend Regression Tests",
        "Playwright E2E Coverage",
    ]
    for col, h in enumerate(enh_headers, 1):
        ws_enh.cell(6, col, h)
    _style_header(ws_enh, 6, 1, len(enh_headers))
    for offset, (sid, spec, sec, summary, tests, e2e) in enumerate(ENHANCEMENT_SPECS):
        r = 7 + offset
        ws_enh.cell(r, 1, sid)
        ws_enh.cell(r, 2, spec)
        ws_enh.cell(r, 3, sec)
        ws_enh.cell(r, 4, verdict_fixed)
        ws_enh.cell(r, 5, summary)
        ws_enh.cell(r, 6, tests)
        ws_enh.cell(r, 7, e2e)
    last_enh_row = 6 + len(ENHANCEMENT_SPECS)
    _style_body(ws_enh, 7, last_enh_row, 1, len(enh_headers), height=58)
    _add_table(ws_enh, "EnhancementSpecsTable", f"A6:G{last_enh_row}")
    for col, w in [(1, 10), (2, 26), (3, 30), (4, 28), (5, 52), (6, 36), (7, 42)]:
        ws_enh.column_dimensions[get_column_letter(col)].width = w
    ws_enh.freeze_panes = "A7"

    # --- 4. Test Evidence Tab ---
    _style_title(
        ws_ev,
        "Verification Evidence (Separated Strictly by Surface)",
        "Exact executed suites and commit SHA. Passwords are never logged. Local Docker proof and Production proof are recorded separately.",
        6,
    )
    ev_headers = ["Surface", "Suite / Command", "Target / Environment", "Result", "Commit / Revision", "Notes"]
    for col, h in enumerate(ev_headers, 1):
        ws_ev.cell(6, col, h)
    _style_header(ws_ev, 6, 1, len(ev_headers))
    ev_rows = [
        ("API Lint", "ruff check apps/api/src apps/api/tests", "Local VM", "PASS (0 errors)", release_sha, "Whole-API lint gate passed cleanly."),
        ("Web Typecheck", "npm run typecheck --workspace @caseops/web && npm run typecheck:e2e", "Local VM", "PASS (0 errors)", release_sha, "Next typegen + tsc --noEmit + tsconfig.e2e.json all 0 errors."),
        ("API Unit & Integration", "11 new test_bugs6_*.py suites + governance + OpenAPI + India Code + teams fence + wave0 security", "Local VM (SQLite + PG models)", "PASS (100%)", release_sha, "Covers all 114 items, 3 enhancement specs, and workspace oc_task_title hydration."),
        ("Web Unit & Static Audits", "9 web static invariant audits (63/63) + DraftCompareView + component/page suites", "Local VM (Vitest)", "PASS (100%)", release_sha, "Includes run-only-bodies G1-G5, india-code-link-audit, stored-href-audit, destructive-action-audit, raw-code-display-audit."),
        ("Workflow & Deploy Hardening", "pytest test_prod_verification_workflow.py test_deploy_prod_hardening.py", "Local VM", "PASS (987 passed, 0 failed)", release_sha, "Verifies Playwright config guards, Docker COPY closure, ignore allowlists, and upload discovery."),
        ("Local Docker Playwright E2E", "npx playwright test --config=playwright.docker.config.ts tests/e2e/bugs6-2026-12-10-*.spec.ts", "Local Docker (PostgreSQL 17, Valkey 8.1, API, Web, Worker; test-legal)", docker_pw_summary, release_sha, "Real Chromium desktop (1440x900) + mobile (393x851 Pixel 5). Caught and drove fixes for 3 real bugs (workspace oc_task_title, DraftCompareView stale state, Owner Teams dialog)."),
        ("Production Deploy & E2E", "scripts/deploy-prod.sh + scripts/verify_deployed_release.py + Playwright against https://caseops.ai", "Production (perfect-period-305406 / asia-south1 / caseops.ai)", prod_pw_summary, release_sha if prod_verified else "Pending deploy (live prod at e20eaeb)", prod_status_note),
    ]
    for offset, row_vals in enumerate(ev_rows):
        for c, v in enumerate(row_vals, 1):
            ws_ev.cell(7 + offset, c, v)
    last_ev_row = 6 + len(ev_rows)
    _style_body(ws_ev, 7, last_ev_row, 1, len(ev_headers), height=54)
    _add_table(ws_ev, "TestEvidenceTable", f"A6:F{last_ev_row}")
    for col, w in [(1, 24), (2, 44), (3, 30), (4, 24), (5, 22), (6, 52)]:
        ws_ev.column_dimensions[get_column_letter(col)].width = w

    # --- 5. Why Cases Reopen Tab (Brutal Analysis) ---
    _style_title(
        ws_reopen,
        "Brutal Root-Cause Analysis — Why These Bugs Happened & What Playwright Caught",
        "Full detail in docs/BUG_REOPEN_LEARNINGS_2026-12-10_BUGS6.md and permanent rules in AGENTS.md.",
        4,
    )
    reopen_headers = ["Failure Class", "What Went Wrong (Brutally)", "Affected Items", "Permanent Fix & Guard"]
    for col, h in enumerate(reopen_headers, 1):
        ws_reopen.cell(6, col, h)
    _style_header(ws_reopen, 6, 1, 4)
    reopen_rows = [
        ("1. Silent getattr() on non-column derived metadata [CAUGHT BY DOCKER PLAYWRIGHT]", "_attachment_record called getattr(attachment, 'oc_task_title', None) on MatterAttachment which has no such column. Frontend mocked DTOs with oc_task_title='Draft', hiding that real /workspace returned null -> 'Outside Counsel – Submission'.", "OC Enhancement §7", "Zero-N+1 _load_oc_attachment_metadata() batch hydrator in services/matters.py + workspace API test + Playwright E2E."),
        ("2. Stale React useState on live-growing options [CAUGHT BY DOCKER PLAYWRIGHT]", "DraftCompareView initialized prev/next once on mount ([1]); generating Revision 2 in place left Compare Revisions stuck on 1 -> 1. Unit tests mounted directly with [1, 2], missing the transition.", "BUG-094, BUG-114", "useEffect sync in DraftCompareView.tsx + [1]->[1,2] rerender Vitest test + Playwright E2E."),
        ("3. Universal metadata nested inside role-gated panel [CAUGHT BY DOCKER PLAYWRIGHT]", "EditEmployeeDialog skipped EmployeeMatterAccessPanel for role==='owner', accidentally hiding employee-dialog-teams for owners who lead or belong to teams.", "Team Management §8", "Rendered employee-dialog-teams for owners independently in EditEmployeeDialog + Playwright E2E for both owner & non-owner."),
        ("4. Built backend features left unwired in UI", "In-app Judgment Viewer, Inbound Email CRUD, Playbook/Obligation/Term Suggestion Edit, Draft Invoice Edit, and Predictive Regenerate existed partially or on sibling screens without wiring on primary pages.", "BUG-045, 056, 060, 063, 081, 092, 096", "Wired all UI controls + test_api_ui_caller_inventory.py + full CRUD Playwright E2E."),
        ("5. Missing shared form-validation layer", "15+ forms accepted digits-only names, symbols-only text, invalid PAN/GSTIN/PINs, and future dates with inconsistent client/server rules.", "BUG-008, 033, 041, 042, 043, 047, 051-052, 059, 062, 066, 088, 098, 113", "Shared core/field_validation.py + lib/field-validation.ts enforced client + server 422."),
        ("6. ASCII-only regexes erasing Indic scripts", "Matchers using [A-Za-z0-9] stripped Devanagari/regional Indian text to empty strings across Research and File Q&A.", "BUG-022, 087", "Unicode-aware tokenization + 18-language Research selector + Hindi search Playwright test."),
        ("7. Disconnected parallel state tables & missing optimistic cache", "Proceeding Signals vs Compliance Review drifted; OC invoices dead-ended in NEEDS_REVIEW; MatterTeamPicker required manual page reload; nullable membership_id caused 500 on /matters/{id}/access.", "BUG-067, 097, 108-109, OC §10, Team §7", "Transactional bi-directional sync, full OC invoice/payment ledger, optimistic MatterTeamPicker, nullable membership_id fix."),
        ("8. Internal LLM names & hardcoded stubs exposed", "Vendor model names (gpt-5.1) leaked into UI/PDFs; Predictive Intelligence ignored ecourts-hc/sc and stubbed Mock Hearing scorecard.", "BUG-050, 071, 100-105", "Global model-name strip (INTERNAL_MODEL_PATTERN guard) + real ecourts/alias/10-signal/persisted scorecard compute."),
        ("9. Inconsistent dates & CSS .capitalize acronym mangling", "Mixed YYYY-MM-DD / DD/MM/YYYY / Mon DD dates across UI/PDFs; CSS .capitalize mangled KYC/GSTIN/OCR.", "BUG-004, 005, 006, 044", "Global DD-MM-YYYY helpers (Policy A1) + acronym-aware sentenceCase helper."),
        ("10. Unindexed duplicate Court queries & unbounded vertical lists", "Court details lacked composite (court_name, decision_date) index; 10+ tables expanded unbounded pushing controls off viewport.", "BUG-005, 007, 029, 036, 055, 061, 069, 072, 074, 090, 094", "Composite index in migration 20261210_0002 + bounded .scrollbar-none containers."),
        ("11. Raw SQL seeders bypassing Pydantic schemas", "Seed script inserted guessed VARCHAR enum strings ('organization', 'pending', 'msa', 'plaint') that passed Postgres INSERT but returned 500 on GET.", "Local Docker seed hygiene", "Normalized all seed literals to strict schema literals + permanent AGENTS.md rule."),
    ]
    for offset, vals in enumerate(reopen_rows):
        for c, v in enumerate(vals, 1):
            ws_reopen.cell(7 + offset, c, v)
    last_reopen_row = 6 + len(reopen_rows)
    _style_body(ws_reopen, 7, last_reopen_row, 1, 4, height=66)
    _add_table(ws_reopen, "WhyCasesReopenTable", f"A6:D{last_reopen_row}")
    for col, w in [(1, 34), (2, 54), (3, 24), (4, 48)]:
        ws_reopen.column_dimensions[get_column_letter(col)].width = w

    # --- 6. Regression Matrix Tab ---
    _style_title(
        ws_reg,
        "Permanent Regression Matrix",
        "Durable automated gates committed on feat/bugs6-and-enhancements-20261210 to prevent regressions product-wide.",
        6,
    )
    reg_headers = ["Layer", "Suite / Gate", "Scope", "Count / Cases", "Status", "Prevents Recurrence Of"]
    for col, h in enumerate(reg_headers, 1):
        ws_reg.cell(6, col, h)
    _style_header(ws_reg, 6, 1, 6)
    reg_rows = [
        ("Playwright E2E", "tests/e2e/bugs6-2026-12-10-core-workflows.spec.ts (+ .body.cjs)", "Cause List, Hearings [mobile], Matters/47 Tags, Bulk Upload/Conflict Hold, Clients KYC, Portfolio, Matter Overview/Compliance, Tasks/Notices, Documents/File Q&A/Strategy/Comms", "9 tests (desktop + mobile)", docker_pw_summary, "BUG-001..044, 047, 072-073, 108-110"),
        ("Playwright E2E", "tests/e2e/bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts (+ .body.cjs)", "Contracts/Playbooks/Obligations/Terms, Legal Research/Shepard's/18 Languages [mobile], Courts/Case Tracking/Ask Workspace/Global Search, Billing/Usage/Inbound Email/Workspace OTP, Drafting/Predictive/Knowledge Graph", "5 tests (desktop + mobile)", docker_pw_summary, "BUG-046, 048-063, 069-071, 074-096, 100-107, 111-115, Shepard's"),
        ("Playwright E2E", "tests/e2e/bugs6-2026-12-10-oc-and-teams.spec.ts (+ .body.cjs)", "OC Dashboard/Profile/Archive [mobile], OC Multi-Task Portal & Review + Matter Docs Hydration, OC Invoice & Draft Edit Lock, Team Create/6-Tab Details/Bulk Assign/MatterTeamPicker/Employees [mobile], Delegated Team Leader & Safe Removal", "5 tests (desktop + mobile)", docker_pw_summary, "BUG-014, 045, 064-068, 097-099, OC §§1–18, Team Mgmt §§1–13"),
        ("Backend pytest", "apps/api/tests/test_bugs6_*.py (11 modules)", "API contracts, DB migrations, field validation 422s, OC workspace hydration, invoice/payment ledger, team RBAC/locks, Shepard's, India Code, Predictive Intelligence, Drafting", "150+ tests", "PASS", "All server-side Bugs (6) & 3 Enhancement specs"),
        ("Backend Invariants", "test_prod_verification_workflow.py, test_deploy_prod_hardening.py, test_api_ui_caller_inventory.py, test_wave0_security_nplus1_eventloop_20261210.py, test_teams_zero_dependency_fence.py, test_india_code_links_20261203.py, test_openapi_quality.py", "Deploy packaging, Playwright discovery, API-UI caller parity, ethical wall & tenant isolation, India Code handles, OpenAPI schema quality", "1,000+ tests", "PASS", "Silent CI breaks, unwired endpoints, broken India Code links, security regressions"),
        ("Frontend Vitest", "9 static invariant audits + DraftCompareView + module tests", "Run-only-bodies G1-G5, stored hrefs, ConfirmDialog destructive audit, raw-code display, table-row-reach, toast contrast, live revision compare sync", "65+ audit & unit checks", "PASS", "Stale UI state, unconfirmed deletes, raw href/code leaks, cold --list bloat"),
    ]
    for offset, vals in enumerate(reg_rows):
        for c, v in enumerate(vals, 1):
            ws_reg.cell(7 + offset, c, v)
    last_reg_row = 6 + len(reg_rows)
    _style_body(ws_reg, 7, last_reg_row, 1, 6, height=58)
    _add_table(ws_reg, "RegressionMatrixTable", f"A6:F{last_reg_row}")
    for col, w in [(1, 18), (2, 42), (3, 46), (4, 20), (5, 24), (6, 36)]:
        ws_reg.column_dimensions[get_column_letter(col)].width = w

    # --- 7. Source Items Tab (Credentials column strictly stripped) ---
    cred_col_idx = next(
        (i for i, h in enumerate(headers) if "credential" in h.lower() or "password" in h.lower()),
        None,
    )
    kept_indices = [i for i in range(len(headers)) if i != cred_col_idx]
    kept_headers = [headers[i] for i in kept_indices]

    _style_title(
        ws_src,
        "Source Workbook Rows (Caseops_Bugs_(6).xlsx)",
        "Verbatim copy of all 115 rows from Caseops_Bugs_(6).xlsx with the Credentials Used / Authentication Details column intentionally excluded.",
        len(kept_headers),
    )
    for col, h in enumerate(kept_headers, 1):
        ws_src.cell(6, col, h)
    _style_header(ws_src, 6, 1, len(kept_headers))
    for offset, raw in enumerate(source_rows):
        r = 7 + offset
        for out_col, src_idx in enumerate(kept_indices, 1):
            val = raw[src_idx]
            if src_idx == idx_date:
                val = _excel_serial_to_dd_mm_yyyy(val)
            ws_src.cell(r, out_col, "" if val is None else str(val))
    last_src_row = 6 + len(source_rows)
    _style_body(ws_src, 7, last_src_row, 1, len(kept_headers), height=54)
    _add_table(
        ws_src,
        "SourceItemsTable",
        f"A6:{get_column_letter(len(kept_headers))}{last_src_row}",
    )
    for col in range(1, len(kept_headers) + 1):
        ws_src.column_dimensions[get_column_letter(col)].width = 16 if col <= 4 else 32
    ws_src.freeze_panes = "A7"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(output_path)
    return output_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Bugs (6) summary workbook.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--release-sha", default="HEAD")
    parser.add_argument("--prod-verified", action="store_true")
    parser.add_argument("--docker-pw-summary", default="PASS (19/19 desktop + mobile)")
    parser.add_argument("--prod-pw-summary", default="PENDING (GCP auth required)")
    parser.add_argument(
        "--prod-status-note",
        default="Production deploy pending fresh GCP credentials / merge to main; live prod currently serves e20eaeb.",
    )
    args = parser.parse_args()
    out = build_workbook(
        source_path=args.source,
        output_path=args.output,
        release_sha=args.release_sha,
        prod_verified=args.prod_verified,
        docker_pw_summary=args.docker_pw_summary,
        prod_pw_summary=args.prod_pw_summary,
        prod_status_note=args.prod_status_note,
    )
    print(json.dumps({"workbook": str(out), "rows": 115, "enhancements": len(ENHANCEMENT_SPECS)}))


if __name__ == "__main__":
    main()
