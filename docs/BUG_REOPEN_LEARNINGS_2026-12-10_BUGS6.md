# Bugs (6) Workbook & Three Enhancement Specs (2026-12-10): Brutal Root-Cause Analysis & Permanent Learnings

- **Source inputs (SHA-256 verified before triage)**:
  - `Caseops_Bugs_(6).xlsx` (`sha256=f7c783ac8554ce0d7041f7058d86cb62d476fc47dafe8c54904df348eafbae2d`, 1 sheet, 115 rows: `BUG-001`–`BUG-115`; reported in `nova-legal` & `test-legal` workspaces).
  - `CaseOps_Outside_Counsel_Enhancement.docx` (`sha256=1ef8771e1c3ee2c14c95328f3fa8681592c1dd842a0d52ed97eb007462136f04`, §§1–18, 18 acceptance test cases).
  - `CaseOps_Team_Management_Enhancement.docx` (`sha256=91fc29040d48b7d32c1037947849ae2613a77271b259460e6b14fdd3ce0b8d09`, §§1–13).
  - `CaseOps_Shepards_Citation_Rule_Implementation.docx` (`sha256=c4baf93dae437e07c283ed5b45cc7a8b5b1a03d5fdf65365a02ff8a3a59a5314`, §§1–6).
- **Branch**: `feat/bugs6-and-enhancements-20261210`
- **Owner policy decisions (explicitly overriding prior repo conventions)**:
  - **A1 (Date format)**: Standardize ALL UI and PDF dates globally to `DD-MM-YYYY` (`BUG-044`, superseding `DD/MM/YYYY` requests in `BUG-004`/`BUG-005`).
  - **A2 (Auto-conflict hold)**: Automatically run conflict check and place conflicted matters on `on_hold` (Partner/Admin-only clearance) across Create Matter, Bulk Upload, and Bulk Update (`BUG-019`, superseding the 2026-07-22 non-blocking policy).
  - **A3 (Client KYC gate)**: Default newly created Clients to `required` ("Verification required") and block linking unverified clients to matters while grandfathering existing already-linked clients (`BUG-013`).
  - **A4 (Hearings completion)**: Auto-move past-dated scheduled hearings out of Upcoming into Completed AND provide explicit Edit + Complete Hearing controls (`BUG-016`/`017`/`025`/`026`).
  - **A5 (OC labeling, Team defaults, Viewer/Preview)**: Reject `BUG-099` ("Outside Console" rename of Unclassified) as superseded by OC Enhancement §7 (`Outside Counsel – <Task>`); adopt all Team Management §13 defaults; route readable corpus rows to the in-app judgment viewer (`Source` button) and allow readable corpus text in Intelligent Review; permit ephemeral read-only Mailbox/Drive `View` previews.

---

## Classification Summary (115 Workbook Rows + 3 Enhancement Specs)

| Category | Count | Key IDs |
| --- | ---: | --- |
| Valid software defects (functional, UI, data integrity, 500 crash) | 71 | `BUG-001`–`006`, `012`–`018`, `020`–`038`, `041`–`049`, `051`–`068`, `071`–`075`, `077`–`087`, `088`–`098`, `100`–`106`, `108`–`115` |
| Valid product enhancements / policy upgrades | 43 | `BUG-007`–`011`, `019`, `039`–`040`, `050`, `069`–`070`, `076`, `107`, plus OC Enhancement §§1–18, Team Management §§1–13, Shepard's Citator §§1–6 |
| Rejected / superseded | 1 | `BUG-099` (typo "Outside Console" rename of Unclassified superseded by OC Enhancement §7 `Outside Counsel – <Task>`) |

---

## Brutal Root-Cause Analysis: Where We Went Wrong (12 Systemic Failure Classes)

### 1. Mocked unit fixtures hid a live ORM-to-DTO attribute mismatch (`_attachment_record`) — caught ONLY by real Docker Playwright
- **What broke**: In `apps/api/src/caseops_api/services/matters.py`, `_attachment_record` populated `oc_task_title=getattr(attachment, "oc_task_title", None)` and `oc_counsel_name=getattr(attachment, "oc_counsel_name", None)`. `MatterAttachment` only stores the foreign keys `outside_counsel_task_id` and `outside_counsel_id` — it has NO `oc_task_title` or `oc_counsel_name` columns! Every single submitted Outside Counsel document on `GET /api/matters/{id}/workspace` returned `oc_task_title: null`, causing Matter Documents to render `"Outside Counsel – Submission"` instead of `"Outside Counsel – Draft"` (violating OC Enhancement §7).
- **Why unit tests missed it**: Frontend tests mocked `WorkspaceAttachment` with `oc_task_title: "Draft"`, and initial backend tests checked `/api/outside-counsel/matters/{id}/submissions` (which joined `OutsideCounselTask`) instead of `/api/matters/{id}/workspace`.
- **Permanent cure**: Added zero-N+1 `_load_oc_attachment_metadata(session, attachments)` in `_attachment_record_map` (and routed single-attachment responses through it), plus an API regression test in `test_bugs6_outside_counsel_and_invoices.py` asserting `GET /api/matters/{id}/workspace` hydrates both `oc_task_title` and `oc_counsel_name`, backed by Playwright E2E `bugs6-2026-12-10-oc-and-teams.spec.ts`.

### 2. Stateful React selectors froze on initial mount when live mutations added data (`DraftCompareView`) — caught ONLY by real Docker Playwright
- **What broke**: `DraftCompareView` initialized `const [prev, setPrev] = useState(defaultPrev); const [next, setNext] = useState(defaultNext);` with no synchronization when `revisions` grew from `[1]` to `[1, 2]` after in-place regeneration. Lawyers saw `From: Revision 1` and `to: Revision 1 — Pick two different revisions to see the diff` right after generating Revision 2.
- **Why unit tests missed it**: `DraftCompareView.test.tsx` mounted directly with `revisions={[1, 2]}`, never testing the real `[1] -> rerender([1, 2])` lifecycle transition.
- **Permanent cure**: Added `useEffect` synchronization in `DraftCompareView.tsx` to advance `(prev, next)` to `(defaultPrev, defaultNext)` whenever `revisions.length` changes or `prev === next`, plus a rerender regression test in `DraftCompareView.test.tsx` and full Playwright E2E coverage.

### 3. Role-gated panels hid shared metadata for workspace owners (`EditEmployeeDialog`) — caught ONLY by real Docker Playwright
- **What broke**: `EditEmployeeDialog` skipped `<EmployeeMatterAccessPanel>` when `employee.role === "owner"` because owners always hold full matter access. When Team Management §8 placed `employee-dialog-teams` inside `EmployeeMatterAccessPanel`, owners who led or belonged to teams showed their Teams badge in the directory table but NOT inside the Edit Employee dialog.
- **Permanent cure**: Rendered `employee-dialog-teams` for owners in `EditEmployeeDialog` whenever `employee.teams.length > 0`, while keeping per-matter grant toggles scoped to non-owners, and verified BOTH owner and non-owner dialogs in Playwright E2E.

### 4. Backend features were built cleanly while the UI never wired the trigger, edit control, or viewer (`BUG-045`, `056`, `060`, `063`, `081`, `092`, `096`)
- **Pattern**: Across 7 distinct modules — in-app judgment viewer (`OpenJudgmentLink` existed on Courts/Judges while Research showed a dead `Blocked` badge), Inbound Email aliases (read-only list with zero Create/Edit/Delete UI), Playbook rule editing, Obligation editing, Term Suggestion 6-field editing, Draft Invoice editing, and Predictive Intelligence Regenerate — the server API or sibling component already existed, yet the primary screen left users with no way to invoke it.
- **Permanent cure**: Every CRUD or viewer workflow now has both an API caller-inventory check (`test_api_ui_caller_inventory.py`) AND a Playwright browser journey exercising create, edit, confirm-delete, and reload persistence on the rendered page.

### 5. Unbound validation layer across forms accepted garbage (`BUG-009`, `031`, `034`, `041`, `043`, `047`, `051`–`052`, `059`, `062`, `065`, `088`, `098`, `113`)
- **Pattern**: Over 15 forms across Matters, Clients, Contracts, Playbooks, Obligations, Term Suggestions, Court Orders, Strategy, Communications, Outside Counsel, Matter Billing, Teams, and Drafting accepted digits-only names (`123456`), symbol-only strings (`@@@@####`), non-numeric ages (`abc`), future swearing/order dates (`2099-01-01`), invalid PAN/GSTIN/PIN codes, and duplicate slugs without inline client errors OR consistent server 422 checks.
- **Permanent cure**: Built shared validation libraries in both layers (`apps/api/src/caseops_api/core/field_validation.py` and `apps/web/lib/field-validation.ts`), wired both client inline validation and server 422 validation on every form, and covered invalid + valid + edit flows in unit and Playwright regression suites.

### 6. ASCII-only regexes silently erased non-Latin Indian legal scripts (`BUG-021`, `BUG-083`–`085`)
- **Pattern**: Tokenizers and OCR/search matchers using `[A-Za-z0-9]` stripped Devanagari, Tamil, Telugu, Kannada, Bengali, Gujarati, Marathi, Malayalam, Gurmukhi, Odia, and Urdu queries to empty strings, causing zero results on Hindi/regional legal searches and File Q&A.
- **Permanent cure**: Replaced ASCII-only word matching with Unicode-aware tokenization (`\w` / Unicode letter + combining-mark classes) across Research search, Matter File Q&A, and OCR/translation pipelines, added all 18 Indian languages + `All languages` selector, and locked with Hindi/regional regression tests.

### 7. Disconnected parallel tables drifted out of sync (`BUG-028`, `036`–`037`, `064`–`068`, `097`)
- **Pattern**:
  - `MatterProceedingSignal` and `MatterComplianceItem` stored parallel representations of the same court order direction without bi-directional review-status synchronization, and the `EDITED` action button was broken.
  - Outside Counsel invoices entered a dead-end `NEEDS_REVIEW` state without Issue/Approve/Reject/Void/Revise/Partial-Payment transitions, and OC dashboard counters showed hardcoded/stale numbers instead of real DB aggregates.
  - `MatterTeamPicker` mutated the server without updating React Query cache optimistically, forcing a manual browser refresh (`BUG-097`).
  - `GET /api/matters/{id}/access` crashed with HTTP 500 when a team-level grant had `membership_id = None`.
- **Permanent cure**: Implemented transactional bi-directional sync (`proceeding_intelligence.py` <-> `compliance_extraction.py`), full OC invoice state machine + `MatterInvoicePayment` ledger + PostgreSQL-safe `supersedes_invoice_id` revisions, optimistic React Query cache updates on `MatterTeamPicker`, nullable `membership_id` handling on `/api/matters/{id}/access`, and real DB-backed KPIs verified by delta assertions in Playwright.

### 8. Internal AI model identifiers and ungrounded stubs leaked into user-facing UI (`BUG-050`, `071`, `100`–`105`)
- **Pattern**: Raw vendor model names (`gpt-5.1`, `gpt-5-mini`, `claude-*`, `gemini-*`) appeared in Contracts, Ask Workspace, AI Policy, and PDF renditions; Predictive Intelligence ignored `ecourts-hc`/`ecourts-sc` judgments, failed to resolve judge aliases, reused identical risk context across unrelated matters, and returned a hardcoded Mock Hearing scorecard stub instead of aggregating persisted `MockHearingResponse` turns.
- **Permanent cure**: Stripped internal model names globally across UI & PDFs (guarded by `INTERNAL_MODEL_PATTERN` assertions in Playwright + unit tests), wired canonical court pooling + judge alias resolution + real 10-signal computation + real persisted Mock Hearing scorecard aggregation, while strictly preserving legal honesty (`insufficient_evidence`, mandatory not-legal-advice disclaimer, zero win-probability fabrication).

### 9. Inconsistent date formatting and unguarded CSS transforms (`BUG-004`, `005`, `044`, `039`)
- **Pattern**: Dates rendered in mixed `YYYY-MM-DD`, `Dec 20, 2026`, `DD/MM/YYYY`, and `DD-MM-YYYY` across tables and PDFs; `StatusBadge` applied Tailwind `.capitalize` which mangled acronyms (`KYC` -> `Kyc`, `GSTIN` -> `Gstin`, `OCR` -> `Ocr`, `OTP` -> `Otp`).
- **Permanent cure**: Standardized UI & PDF display dates to `DD-MM-YYYY` via shared `lib/dates.ts` and `core/display_dates.py`, replaced raw CSS `.capitalize` with acronym-aware `sentenceCase` helper, and asserted zero `.capitalize` on `StatusBadge` in Playwright.

### 10. High Court detail page fired duplicate unindexed queries & lacked judge search (`BUG-074`, `075`)
- **Pattern**: Court detail views ran duplicate authority scans lacking a composite `(court_name, decision_date)` index and hid the Court Context Explorer behind empty-state branches with no judge filter.
- **Permanent cure**: Added composite index `ix_authority_documents_court_name_decision_date` in migration `20261210_0002`, deduplicated queries with court-name alias expansion, made Court Context Explorer always accessible, and added live Judges search.

### 11. Unbounded vertical lists broke page ergonomics (`BUG-005`, `007`, `030`, `033`, `055`, `061`, `069`, `072`, `090`, `094`)
- **Pattern**: 10+ list/table surfaces (Hearings, Tag filters, Notices, Proceeding Intelligence, Contract Clauses, Playbook Rules, Ask Workspace Recent Conversations, Portfolio tables, Usage Report 7 sections, Draft Compare Revisions, Drive files) grew arbitrarily tall and pushed primary actions off screen.
- **Permanent cure**: Added reusable `.scrollbar-none` utility (`overscroll-contain overflow-y-auto scrollbar-none`) with exact bounded row heights (3/5/6/7 rows or fixed `max-h-*`) and sticky headers across all 10+ surfaces, verified by class & viewport assertions in unit + Playwright tests.

### 12. Seeder scripts bypassing Pydantic schemas create silent 500s on real PostgreSQL
- **What happened during local Docker seeding**: Writing raw SQLAlchemy rows with guessed string literals (`client_type="organization"`, `MatterTask.status="pending"`, `Contract.contract_type_key="msa"`, `Contract.status="active"`, `MatterAttachment.document_type="plaint"`, `order_kind="interim_direction"`, `signal_type="direction"`, `MockHearingSession.mode="bench_cross_exam"`) passed Postgres `INSERT` because those columns are `VARCHAR`, then immediately crashed `GET` endpoints with `500 Internal Server Error` (`pydantic_core.ValidationError`) when real Playwright browsed the UI.
- **Permanent cure**: Fixed every enum literal in `scripts/seed_local_docker_bugs6_test_legal.py` against the live Pydantic schema literals and made re-runs idempotently normalize existing rows; going forward, seeders should either call service/schema validators or validate seeded rows through their Pydantic response models before committing.

---

## Durable Guards Added to Prevent Recurrence

1. **Backend pytest suites (11 new files, 150+ new tests)**:
   - `test_bugs6_contracts.py`
   - `test_bugs6_research_and_shepards.py`
   - `test_bugs6_courts_causelist_assistant.py`
   - `test_bugs6_billing_mailbox_drive_otp.py`
   - `test_bugs6_predictive_intelligence.py`
   - `test_bugs6_drafting.py`
   - `test_bugs6_matters_clients_lane2a.py`
   - `test_bugs6_hearings_tasks_notices_signals.py`
   - `test_bugs6_docs_comms_strategy_dates.py`
   - `test_bugs6_outside_counsel_and_invoices.py` (including workspace `oc_task_title`/`oc_counsel_name` hydration)
   - `test_bugs6_team_management.py`
2. **Frontend Vitest & static invariant audits**:
   - `DraftCompareView.test.tsx` (rerender `[1] -> [1, 2]` live sync + fixed-height scrollbox)
   - Updated/added component & page tests across Contracts, Research/Shepard's, Cause List, Hearings, Matters, Clients, Portfolio, Notices, Documents/File Q&A, Communications, Outside Counsel, Teams, Employees, Billing Rates, Usage Report, Inbound Email, Sign-in OTP, Drafting, Predictive Intelligence, and Knowledge Graph.
   - All 9 web static invariant audits (`e2e-run-only-bodies`, `india-code-link-audit`, `stored-href-audit`, `destructive-action-audit`, `raw-code-display-audit`, `table-row-reach`, `toast-contrast`, `public-look`, `e2e-run-id-guard`).
3. **Playwright E2E regression suite (3 run-only-body spec pairs, 19 tests covering desktop 1440×900 + mobile 393×851)**:
   - `tests/e2e/bugs6-2026-12-10-core-workflows.spec.ts` + `.body.cjs` (9 tests)
   - `tests/e2e/bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts` + `.body.cjs` (5 tests)
   - `tests/e2e/bugs6-2026-12-10-oc-and-teams.spec.ts` + `.body.cjs` (5 tests)
   - Registered in `playwright.app.config.ts` (`app-chromium` + `app-mobile`) and verified against `test_prod_verification_workflow.py` + `test_deploy_prod_hardening.py` (987 passed).

---

### 13. Dated `*-prod.spec.ts` & `draft_pdf_production_policy_20261111.ts` were left behind during PR #786
- **What went wrong on live deploy (`prod-verify.yml` run `49120539732` on `f86b9b98`)**: PR #786 updated local `tests/e2e/*.spec.ts` assertions for `BUG-004` (27th `Tags` column), `BUG-005`/`007` (New Matter copy), `BUG-006` (sentence-case `Active` badge), `BUG-029` (notice type/mode/status `<select>` dropdowns), `BUG-075` (removing raw `/tokens$/`), `BUG-082` (removing `case-tracking-support-matrix`), and `BUG-112`–`BUG-114` (adding read-only `GET /api/drafting/matters/<id>/drafts/<id>/filing-checklist` and `/court-profile`), yet missed the parallel `*-prod.spec.ts` specs (`iplf-062b-workspace-assistant-2026-08-27-prod.spec.ts`, `ram-2026-07-15-prod.spec.ts`, `ram-2026-07-22-prod.spec.ts`, `ram-2026-07-23-prod.spec.ts`, `ram-2026-08-05-prod.spec.ts`, `hari-2026-07-02-prod.spec.ts`, `notice-module-prod.spec.ts`) and `allowedProductionDraftRead` in `tests/e2e/support/draft_pdf_production_policy_20261111.ts`, because PR CI does not execute `*-prod.spec.ts`.
- **Permanent cure**: Reconciled all 8 production specs + `DraftPdfProductionPolicy.test.ts` and added a permanent rule in `AGENTS.md`: every UI/template/read-endpoint change must grep and update `tests/e2e/*prod*.spec.ts` and `draft_pdf_production_policy_20261111.ts` in the same PR.

### 14. Non-retrying `evaluateAll` and unscoped `getByText` raced under live production RTT
- **What went wrong during live `https://caseops.ai` E2E**:
  - `courtSelect.locator("option").evaluateAll(...)` ran once without retry before `GET /api/drafting/court-profiles` returned over HTTPS.
  - `page.getByText(\`First logged call ${stamp}\`)` matched the `<textarea>`'s own text before `POST /communications` finished, clicking `comm-log-toggle` while the form was still open and toggling it closed.
  - Unscoped `page.getByText("Past unclosed listing")` matched both the `Completed hearings` summary card and the chronological `Matter timeline` heading.
- **Permanent cure**: Replaced one-shot `evaluateAll` with `expect.poll(...)`, waited for `comm-recipient` to hide + scoped assertions to `main ul`, scoped `Completed hearings` assertions to its card container, and waited for Next.js `<Suspense>` hydration on `/sign-in?tab=new`. Re-executed live against production `https://caseops.ai` (`f86b9b98`, API `caseops-api-00567-xgv`, Web `caseops-web-00543-ctt`): **19/19 PASS** (15/15 desktop + 4/4 mobile).
