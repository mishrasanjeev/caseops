## December 15 - specification "CaseOps_Calendar_Enhancement_1.docx" (7 areas + 8 uncovered software defects)

Reconciled before implementation: target-state specification covering `CAL-01`–`CAL-07`
on `/app/calendar/` (`sha256=d88a6edd48e9301bae5945ef95a49a40ea5982c0485a7c1dcbef3088e5fc3eab`).
Merged PRs: **#800** (`c74dc899ab4b127a8ce3208b8fc969fac11cc30d`, 61/61 CI checks green)
and **#801** (`07e7bfa0b1cd5e8d66fbdab59bd1ce40b9a9d70b`, 54/54 CI checks green). Analysis:
`docs/BUG_REOPEN_LEARNINGS_2026-12-15_CALENDAR_ENHANCEMENT.md`; summary workbook:
`outputs/CaseOps_Calendar_Enhancement_Summary_2026-12-15.xlsx`; Playwright E2E:
`tests/e2e/calendar-enhancement-2026-12-15.spec.ts` (2 desktop/mobile tests registered
across all 5 evidence/inventory guards).

- **Honest classification & scope**:
  - **7 Target-State Areas delivered (`CAL-01`–`CAL-07`)**: Agenda view, Week/Day hourly
    time slots with Business (`09:00–19:00`) / Full day (`00:00–23:00`) switch, 6 quick
    filters + 5 quick views (`Today`, `Upcoming 7 days`, `Upcoming 30 days`, `Overdue`,
    `Completed`), right-hand Event Detail Side Panel (no forced page navigation, direct
    Matter & source links, in-place canonical editing, reminders, change history),
    unified `Review required` Legal Date Suggestions queue (orders, notices, cause lists,
    emails with passage/page links), Daily Briefing, Availability/free-slot check, and
    mandatory pre-write confirmation preview before Google/Outlook create/edit/cancel.
  - **8 Real Software Defects uncovered & fixed**: `BUG-CAL-1` (authorization bypass on
    candidate reject/ignore), `BUG-CAL-2` & `BUG-CAL-3` (duplicate `"Next hearing"` rows
    reproduced live on prod `AGR-2640-2025` across `case_tracking` + `manual` sources,
    plus compliance/proceeding task+deadline dupes), `BUG-CAL-4` (IP renewals misclassified
    as `legal_deadline`), `BUG-CAL-5` (`INNER JOIN Matter` silently dropping IP-docket-only
    hearings/tasks/deadlines), `BUG-CAL-6` (unprojected `IpRenewalTerm`,
    `IpClientInstruction`, and standalone `CompanyNotice` omitted from Calendar),
    `BUG-CAL-7a/7b` (hearing reassignment + time/date preservation), and `BUG-CAL-8`
    (hearing creation/adjournment & before/after date/assignee audit trail).
  - **External dependencies honestly retained**: Live prod Outlook OAuth credentials
    (`OUTLOOK_CLIENT_ID`, `OUTLOOK_CLIENT_SECRET`, `OUTLOOK_REDIRECT_URI`) are not yet
    configured on the server (Google Calendar OAuth IS configured); live external
    free/busy overlay requires read-calendar provider scopes (availability transparently
    discloses `external_busy_checked: false`).
- **Production deployment & live verification (`https://caseops.ai` / `https://api.caseops.ai`, `test-legal`)**:
  - **Deployed live**: PR #800 deployed via `scripts/deploy-prod.sh c74dc899` (`caseops-api-00575-rmq` / `caseops-web-00551-rnd`); PR #801 (`07e7bfa0`, cross-source persisted `"Next hearing"` read dedupe) is live in serving release **`8a3c6bd06b5f665c08b3f379802e623d26baebd9`** (`caseops-api-00576-lnj` / `caseops-web-00552-r9z`).
  - **Live API dedup & endpoint proof (`8a3c6bd0`)**: `AGR-2640-2025` (`2026-12-03`) confirmed deduplicated from 2 rows to **1** (`open events=1`, `summary total=1`, `parity=True`); full-year 2026 audit across all **103** events on `test-legal` confirmed **0** duplicate `(matter, date, kind, title, time)` groups; `/api/calendar/daily-briefing`, `/api/calendar/availability`, `/api/calendar/date-suggestions` (23 live suggestions surfaced), and `/api/calendar/connections` (honestly reporting Outlook `provider_available: false`) all verified `200 OK`.
  - **Playwright E2E proof**: **15/15 PASS** locally against built app + 4/4 hosted CI Playwright shards (`app-chromium-1..3` + `app-mobile`); **2/2 PASS** live against `https://caseops.ai` (`calendar-enhancement-2026-12-15.spec.ts`, desktop 1440×900 + mobile 393×851) on both `c74dc899` (54.1s) and `8a3c6bd0` (53.4s).
- **Production verdict**: **DELIVERED & VERIFIED LIVE on `https://caseops.ai` (`8a3c6bd0` — `caseops-api-00576-lnj` / `caseops-web-00552-r9z`)**, with Outlook OAuth server credentials and read-calendar free/busy scopes retained transparently as external dependencies.

## December 14 - workbook "CaseOps_BugsRam" (Ram, test-legal, 7 rows)

Reconciled before triage: one sheet, 7 data rows (`BUG-001`–`BUG-007`,
`CaseOps_BugsRam.xlsx`). Branch `fix/bugsram-20261214`. Analysis:
`docs/BUG_REOPEN_LEARNINGS_2026-12-14_BUGSRAM.md`; summary workbook:
`outputs/CaseOps_Bug_Fix_Summary_BugsRam_2026-12-14.xlsx`; Playwright E2E:
`tests/e2e/bugsram-2026-12-14.spec.ts` (3 desktop tests registered across all
evidence/inventory guards).

- **Classification**:
  - **4 valid defects fixed end-to-end**: `BUG-001` (draft court-profile
    loading race, `lower_court`/abbreviation/template-affinity/persisted-key
    filtering), `BUG-004` (3 prefill hijack fixes + verified DB sources +
    universal 46-template validation & schema-driven numeric bounds +
    cross-date rules), `BUG-005` (mixed garbage-symbol rejection, international
    PATCH postal fix, country-change postal revalidation, KYC/link sub-forms),
    `BUG-007` (Create/Edit Matter + `ForumSelector` + API-only fields +
    product-wide sibling sweep across Intake, Billing, OC, Teams, Notices).
  - **1 valid underlying defect with misdiagnosed label rename**: `BUG-002`
    (direct OC Portal work-product upload `e201ae10-8627-42a6-a376-d9b63c2454ab`
    on matter `56264441-dd0d-48e6-9c57-691892c63912` landed under `Unclassified`;
    fixed `upload_oc_work_product` + `_attachment_record` +
    `_load_oc_attachment_metadata` strictly for `PortalUser.role == "outside_counsel"`
    so new & legacy direct OC uploads group under `Outside Counsel submissions`
    while rejecting the typo `"Outside Console"` rename per Policy A5).
  - **1 partially valid software defect + external corpus ingestion dependency**:
    `BUG-003` (expanded B-tree-safe court-name variants in `courts_analytics.py`
    and `judge_mapping.py`, added `seed_hc_judges.py --all`, clarified empty
    state; transparently documented that 828,187 / 828,210 live authorities
    belong to 8 bulk-ingested courts while 17 High Courts incl. `punjab-hc`
    await corpus ingestion).
  - **1 partially valid inconsistency (Title Case rejected; Smart Sentence case
    enforced)**: `BUG-006` (retained CaseOps's 98.6% Smart Sentence case
    standard per `display-labels.ts:sentenceCase()` and cleaned uncontested
    Title-Case outliers and conflicting Tailwind `capitalize` classes).
- **Production verdict**: **Live Production Verified on `6c3a1b5` (`caseops-api-00573-x7w` / `caseops-web-00549-2zk`)** — PR #797 passed 58/58 hosted CI checks (all 8 API shards, 16 Postgres shards, all 4 Playwright app suites = 997 E2E tests), merged at `a79c91b`, deployed cleanly at `6c3a1b5` (`https://caseops.ai/api/release-identity` + `https://api.caseops.ai/api/health` = `{"status":"ok"}`), and `tests/e2e/bugsram-2026-12-14.spec.ts` passed **3/3 desktop (0 retries)** live against `https://caseops.ai` as `test-legal` / `ram@testfirm.com` (including live verification that attachment `e201ae10-8627-42a6-a376-d9b63c2454ab` on matter `56264441-dd0d-48e6-9c57-691892c63912` now renders inside `Outside Counsel submissions`). Note: `BUG-003` code matching & empty-state clarity are verified live; bulk judgment ingestion for the 17 un-ingested High Courts remains a separate S3 corpus data-ingestion job (zero fabricated counts).

## December 10 - workbook "Caseops Bugs (6)" (115 rows) + Outside Counsel, Team Management & Shepard's Enhancement Specs

Reconciled before triage: one sheet, 115 data rows (`BUG-001`–`BUG-115`,
`sha256=f7c783ac8554ce0d7041f7058d86cb62d476fc47dafe8c54904df348eafbae2d`),
plus three Word specs (`CaseOps_Outside_Counsel_Enhancement.docx`,
`CaseOps_Team_Management_Enhancement.docx`,
`CaseOps_Shepards_Citation_Rule_Implementation.docx`). Branch
`feat/bugs6-and-enhancements-20261210`. Analysis:
`docs/BUG_REOPEN_LEARNINGS_2026-12-10_BUGS6.md`; summary workbook:
`outputs/CaseOps_Bug_Fix_Summary_Bugs6_2026-12-10.xlsx`.

- **Classification**: 71 valid defects, 43 valid enhancements (including
  Policy A1 `DD-MM-YYYY`, Policy A2 auto-conflict hold, Policy A3 KYC
  `Verification required` default & unverified-client gate, Policy A4 past
  hearings auto-completion + Edit/Complete controls, Policy A5 OC §7
  `Outside Counsel – <Task>` & Team §13 defaults & in-app viewer/ephemeral
  previews), and 1 rejected row (`BUG-099`, typo "Outside Console" rename of
  Unclassified superseded by OC Enhancement §7).
- **Real product defects caught during local Docker Playwright replay**
  (after all unit tests passed):
  1. `_attachment_record` in `services/matters.py` read non-column derived
     attributes `getattr(attachment, "oc_task_title", None)` and
     `oc_counsel_name`, returning `None` on `/api/matters/{id}/workspace` so
     Matter Documents rendered `"Outside Counsel – Submission"` instead of
     `"Outside Counsel – Draft"`. Fixed via zero-N+1 batch hydrator
     `_load_oc_attachment_metadata` + workspace API regression test.
  2. `DraftCompareView` froze `prev`/`next` at `1 -> 1` when Revision 2 was
     created in place after initial mount. Fixed via `useEffect` sync +
     `[1] -> [1, 2]` rerender unit test.
  3. `EditEmployeeDialog` hid `employee-dialog-teams` for workspace owners
     because it sat inside the non-owner-only `EmployeeMatterAccessPanel`.
     Fixed by rendering owner team badges independently in `EditEmployeeDialog`.
- **Verification**:
  - Whole-API `ruff check`: PASS (0 errors).
  - Web typecheck (`next typegen && tsc --noEmit`) + `npm run typecheck:e2e`: PASS (0 errors).
  - All 10 web static invariant audits: PASS (83/83).
  - Workflow & deploy hardening (`test_prod_verification_workflow.py` + `test_deploy_prod_hardening.py`): PASS (987 passed, 0 failed).
  - Local Docker Playwright E2E (`playwright.docker.config.ts`, `test-legal`
    on local PostgreSQL 17 / Valkey 8.1 / API / Web / Worker, `retries=0`):
    **PASS (19/19 desktop 1440×900 + mobile 393×851 Pixel 5)** across
    `bugs6-2026-12-10-core-workflows.spec.ts` (9/9),
    `bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts` (5/5), and
    `bugs6-2026-12-10-oc-and-teams.spec.ts` (5/5).
- **Production verdict**: **Local Docker Playwright Verified — Pending
  Production Deploy (Inconclusive on live production until deployed & verified)**.
  Production (`https://caseops.ai`) currently serves `e20eaeb`; deploying
  `feat/bugs6-and-enhancements-20261210` requires merge to `main` and valid
  GCP credentials for `perfect-period-305406` / `asia-south1`
  (`CLOUDSDK_AUTH_ACCESS_TOKEN` in this VM returned
  `UNAUTHENTICATED: ACCESS_TOKEN_TYPE_UNSUPPORTED` and omits
  `asia-south1-run.googleapis.com` / `cloudbuild.googleapis.com`). Every row
  remains honestly marked pending production verification until
  `scripts/deploy-prod.sh`, `scripts/verify_deployed_release.py`, and all 19
  Playwright tests pass against the deployed live release SHA.

## December 4 - adjacent defect from the 7414aad96 release CI (SQLite savepoints)

- SQLite savepoint transactions failed instead of waiting - valid bug, found
  through the release's full CI (run `47303701045` attempt 1, app-chromium-2,
  `ram-2026-09-21-bugfixes.spec.ts:129`): bulk-update preview answered 503
  `database_temporarily_unavailable` in 25 ms while the documents page's GETs
  committed view audits. pysqlite never sends BEGIN for reads, so a SAVEPOINT
  on an idle connection opened a DEFERRED transaction; the later write had to
  upgrade a pinned snapshot, and SQLite fails that upgrade at once
  (SQLITE_BUSY / SQLITE_BUSY_SNAPSHOT) without `busy_timeout`. The same
  mechanism made RELEASE of that savepoint commit a write the caller later
  rolled back. Fix at the engine: a SQLite-only `savepoint` listener sends
  `BEGIN IMMEDIATE` (`db/session.py`), covering every `begin_nested` caller.
  Production PostgreSQL is not exposed. A CI-shaped uvicorn probe returned 16
  of 200 previews as 503 before the fix and 0 of 400 after.
  `test_sqlite_savepoint_write_race_20261204.py` (3 cases, all fail on
  `7414aad96`). The SQLite branches in `idempotency.py` and `domain_outbox.py`
  that avoid a first-write savepoint are now redundant and kept unchanged.
  Inconclusive until the fix's full CI, including the SQLite Playwright app
  suite, passes on its merge commit. Recorded by Sanjeev Kumar.

## December 3 - workbook "Caseops Bugs (5)" (Aishwarya, nova-legal, 6 rows)

Reconciled before triage: one sheet, 6 data rows, IDs 1-6, no screenshots.
Production specs run as the test-legal tester (owner decision, as for the
27 Nov nova-legal rows). Every row stays Inconclusive until its `nova-dec03`
project passes on the deployed release. Analysis:
`docs/BUG_REOPEN_LEARNINGS_2026-12-03_AISHWARYA.md`; PR #721.

- Row 1 Ask Workspace question box out of reach - valid bug (J14/M14). Desktop
  history scrolls in its own window-high panel above a fixed box; phones pin
  the box to the window; opening or answering shows the latest message;
  "Load earlier messages" above the oldest message.
  `WorkspaceAssistant.test.tsx` (row 1 cases),
  `aishwarya-2026-12-03-assistant-composer.spec.ts`.
- Row 2 "Past listing date" twice - valid bug (J08/M08). One section from the
  follow-up queue with the shared operational rule and the tenant day; the
  portfolio reads upcoming only. `test_hearings_single_past_listing_20261203.py`,
  hearings `page.test.tsx`, `aishwarya-2026-12-03-hearings-past-listing.spec.ts`.
  Adjacent: tenant-day sweep (36 sites, `test_tenant_calendar_day_20261203.py`,
  audit) and calendar candidates (`test_calendar_candidate_tenant_day_20261203.py`).
- Row 3 team delete without confirmation - valid bug (J14/M13), plus a
  data-loss defect: deletion widened team-scoped matters and dropped ethical
  walls; now refused with counts. `ConfirmDialog`, 17 more destructive call
  sites confirmed, `lib/destructive-action-audit.test.ts`,
  `test_team_delete_confirmation_20261203.py`,
  `aishwarya-2026-12-03-team-delete-confirm.spec.ts`.
- Row 4 India Code Akamai error - valid bug, partial fix of 22 Nov (J05/M04).
  Verified migration map, read-time rewrite, seeds, UI label, trust policy,
  `lib/india-code-link-audit.test.ts`, `test_india_code_links_20261203.py`,
  `aishwarya-2026-12-03-india-code-link.spec.ts` (rendered Act page).
- Row 5 Source opens "Court not found" - valid bug (J05/M04, J06/M05). In-app
  judgment viewer with licence gates; 41 raw stored-value hrefs replaced;
  `lib/stored-href-audit.test.ts`, `test_authority_viewer_20261203.py`,
  `aishwarya-2026-12-03-court-source.spec.ts`.
- Row 6 document delete and `documents:delete` - valid enhancement (J04/M03,
  J14/M13). Capability, migration `20261203_0040`, ORM visibility hook with
  inventory, dependency preview, audited delete, UI; capabilities reload for
  open sessions. `test_matter_document_delete_20261203.py`,
  `test_matter_document_visibility_20261203.py`,
  `aishwarya-2026-12-03-document-delete.spec.ts`.

First production release `7414aad96` (PR #721; API `caseops-api-00553-pvs`,
web `caseops-web-00529-w2c`; prod-verify `47336609928` as the test-legal
tester): `nova-dec03` desktop passed rows 1-5. Row 6 answered 503: deleting a
just-uploaded document wrote `document_processing_jobs.status` outside a
claimed attempt, and the PostgreSQL trigger `caseops_document_execution_protocol`
raised "Document execution context is required." SQLite has no trigger and
local uploads process inline, so every local test passed. The phone project
did not run. Row 6 was Not fixed on `7414aad96`. Fixed in PR #731: the delete
leaves queued jobs to the worker, which fails them inside the protocol
because the document is hidden. `test_matter_document_delete_queued_job_20261204.py`
covers SQLite and PostgreSQL; on `7414aad96` the PostgreSQL case answers 503.

Verdicts (production release `4788d3e62`, PRs #721 and #731, API
`caseops-api-00554-rd4`, web `caseops-web-00530-gpd`; prod-verify
`47418038237` as the test-legal tester: `nova-dec03` desktop 6/6 and phone
6/6, none skipped, all on the first attempt):

- Row 1: Properly fixed (`aishwarya-2026-12-03-assistant-composer.spec.ts:157`
  desktop, `:164` phone).
- Row 2: Properly fixed (`aishwarya-2026-12-03-hearings-past-listing.spec.ts:154`,
  `:159`).
- Row 3: Properly fixed (`aishwarya-2026-12-03-team-delete-confirm.spec.ts:135`,
  `:142`).
- Row 4: Properly fixed (`aishwarya-2026-12-03-india-code-link.spec.ts:185`,
  `:192`).
- Row 5: Properly fixed (`aishwarya-2026-12-03-court-source.spec.ts:172`,
  `:181`).
- Row 6: Properly fixed (`aishwarya-2026-12-03-document-delete.spec.ts:166`,
  `:173`), on `4788d3e62` after the `7414aad96` reopen above.

Adjacent defects found through these releases:
- SQLite savepoint transactions failed instead of waiting (full CI
  `47303701045` attempt 1; bulk-update preview 503): a SAVEPOINT opened a
  DEFERRED transaction whose write skips `busy_timeout`. Not fixed; fix in
  draft PR #729 (`BEGIN IMMEDIATE` at the engine). Production PostgreSQL is not
  exposed.
- Login 503s for the journal-feed run-as member at :45 on even UTC hours
  (prod-verify `47336609928` oct13-a): `caseops-ip-journal-watch` held the
  member's `FOR UPDATE` across whole batches. Source fix in PR #725
  (`6203c3e85`), released in `016c57e7a` (2026-12-06). Production verdict:
  **Inconclusive**, per the release-owner correction in #733 comment
  [7450546754](https://github.com/mishrasanjeev/caseops/pull/733#issuecomment-7450546754).
  Since the deploy the feed has ingested nothing for the one workspace that has
  it turned on, so it never took that member lock, and none of the overlapping
  sign-ins was in that workspace. Cloud SQL logging no `company_memberships`
  lock timeout from 2026-12-05 through the 00:45Z run on 12-06 is therefore not
  acceptance. The PostgreSQL regression in draft #744 covers the code only;
  production proof waits for the next lock-taking ingest for that workspace.
- Cold starts under bursts: EH-EDGE-01 in
  `docs/STRICT_ENTERPRISE_GAP_TASKLIST.md` (Partially implemented: the
  Cloud Armor edge policy `caseops-api-edge` blocks non-`/api` scanner paths
  since 2026-12-05 01:02Z; legitimate bursts still queue behind cold starts).
- Stale specs: batch4 `ram-2026-10-31-watch.spec.ts:184` assumed the journal
  feed is off (fixed in #731, passed in `47418038237`); Docker acceptance
  `hari-2026-06-09-bugs.spec.ts:105` matched the GSTIN twice once the branding
  preview shows it (fixed in this docs PR).

Release record: `docs/runbooks/release-signoff-2026-12-04-4788d3e.md`.
Recorded by Sanjeev Kumar.

## December 2 - workbook "CaseOps_Bugs (lll)" (Ram, test-legal, 6 rows)

Branch `fix/bugs-lll-20261202` from `d0a8bd8ed`. Six rows reconciled (BUG-001
to Bug-006, six screenshots on rows 1-5). Production specs sign in only as the
test-legal tester. Every row stays Inconclusive until its `ram-dec02` project
passes on the deployed release. Analysis:
`docs/BUG_REOPEN_LEARNINGS_2026-12-02_RAM.md`.

- BUG-001 OCR shows `<table>`/`<tr>`/`<td>` - valid bug (J04/M03, J16/M17).
  Sarvam JSON blocks carry tables as HTML; it was stored raw, shown as escaped
  text, translated as plain text and printed into the translated PDF. Stdlib
  normaliser `services/ocr_markup.py` on write and on read (legacy rows clean
  without a paid re-run), tables rendered as tables, translation cell by cell
  with no markup sent or billed, PDF tables, and a pre-fix translation's
  download redrawn from stored text. Tests: `test_ocr_markup_20261202.py`,
  `test_document_renditions_tables_20261202.py`,
  `test_document_renditions_legacy_pdf_20261202.py`, renditions
  `page.tables.test.tsx` (all fail on the old code),
  `ram-2026-12-02-ocr-tables.spec.ts`.
- BUG-002 research answer too narrow - valid bug, a reopen of the 26 Nov
  layout fix (J05/M04). The centred 70ch column moved the empty space to both
  sides. The column now fills the content width aligned with the question
  card; on wide screens authorities sit in a rail beside the prose. The 26 Nov
  spec's geometry was rewritten to the tester's contract.
- BUG-003 Ask Workspace reads only hearings, tasks, documents, statutes -
  valid bug (J14/M14). Twelve more matter modules are cited, permission-gated
  sources (communications needs `communications:view`, predictive follows the
  tenant policy, notices hidden when a linked matter is invisible, no
  local-only names or extracted document text, audit excludes read/AI events
  and metadata). A tab inventory test fails when a matter tab is neither a
  source nor a reasoned exclusion (outside counsel excluded pending a product
  decision). `test_workspace_assistant_matter_modules_20261202.py` (22 fail on
  old code), `ram-2026-12-02-ask-workspace-modules.spec.ts`.
- BUG-004 cause list Court/Item and Lawyer "Not available" - valid bug plus
  the requested per-list edits (J08/M08). Hearing rows hard-coded both cells;
  Lawyer read the owner instead of the Responsible lawyer. One lawyer rule for
  row, filter and sort; court number from the matter; one server Court/Item
  label for preview and PDF; audited per-row edits that never write the
  matter; cancelled hearings excluded. `test_cause_list_matter_fields_20261202.py`,
  cause-list `page.test.tsx`, `ram-2026-12-02-cause-list.spec.ts` (incl. a
  read-only check of matter 9587 in production).
- Bug-005 invoice View - valid enhancement (J11/M10). View previews the
  server PDF in the app (canvas, CSP-safe) and Download saves the viewed bytes;
  the subscription invoice list too. `ram-2026-12-02-invoice-view.spec.ts`
  (desktop and phone).
- Bug-006 conversation delete, download, eight-row list - valid bugs
  (J14/M14). Delete now removes the conversation from its owner's workspace
  and destroys nothing (migration 20261202_0001, status `deleted`, audited);
  downloads are readable PDF/TXT transcripts of the same redacted export; the
  list pages to the end with a server total; scope search reports every
  per-type cut. `test_workspace_assistant_conversations_20261202.py`,
  `ram-2026-12-02-assistant-conversations.spec.ts`.

Adjacent defects fixed in the same change (same mechanisms, product-wide):
one download helper with a source audit (16 hand-built downloads),
`CappedList` with a list-cap audit (35 silent caps), drafting prompt facts,
follow-up and compliance task owners and the matter brief reading the
Responsible lawyer, and research-answer retrieval that lost AUTOCOMMIT when a
helper released its read transaction (found when PR #714 CI moved the 26 Nov
idle-transaction test to another shard; new test fails on the old code).
The Bug-005 View button broke the 1 Nov SaaS invoice layout spec in PR CI
(`ram-2026-11-01-adj-layout.spec.ts`, app-mobile): its role-name locator
`{ name: "Invoice" }` matches substrings, so it also matched "View invoice
<number>" (strict mode, two buttons). The local Docker acceptance ran only the
new specs. Exact names now, and both invoice journeys also keep View on
screen (reproduced locally on the old spec, 4/4 pass after).
Reported, not changed (product decisions): default hearing
reminder recipients, compliance review recipients, court number absent from
calendar/Today/mobile, matter overview missing filing number and owner.
Recorded by Sanjeev Kumar.

Verdicts (production release `ce718f420`, PR #714, API
`caseops-api-00551-8bf`, web `caseops-web-00527-t6v`; prod-verify
`47152949606` as the test-legal tester: ram-dec02 desktop 6/6 and mobile 1/1,
supporting research-answer 7/7, none skipped, all on the first attempt):

- BUG-001: Properly fixed (`ram-2026-12-02-ocr-tables.spec.ts:212`). The
  tester's own reported rendition (matter 40ca1c24, attachment 030d8659),
  whose stored rows still hold the provider HTML, now draws its OCR and
  translation tables as tables with no tags on desktop and at 375 px. Owner-only
  check: a new OCR & Translate through the paid provider and the translated PDF
  download are proven against the offline Sarvam double only (local journey and
  Docker acceptance on `1af1d4cf9`); production automation stops at the no-paid
  boundary.
- BUG-002: Properly fixed (`research-answer-layout-2026-11-26.spec.ts:254`,
  full width aligned with the question card at 1280-1920 px and 80-150% zoom;
  `:268`, 375 px phone).
- BUG-003: Properly fixed (`ram-2026-12-02-ask-workspace-modules.spec.ts:131`,
  the answer cites the recorded litigation strategy and billing from their
  Matter tabs). The answer text came from the deterministic offline model (the
  no-paid marker); source selection, permission gates and citations ran on the
  production code.
- BUG-004: Properly fixed (`ram-2026-12-02-cause-list.spec.ts:197`, a QA
  matter prints its court number and Responsible lawyer and per-list edits
  stay on the list; `:204`, the tester's own matter 9587 shows its recorded
  court number and lawyer on 01-12-2026).
- Bug-005: Properly fixed (`ram-2026-12-02-invoice-view.spec.ts:107` desktop,
  `:114` phone at 393 px).
- Bug-006: Properly fixed (`ram-2026-12-02-assistant-conversations.spec.ts:145`,
  PDF and TXT downloads open as documents, every conversation is reachable, and
  delete removes the conversation and resets the page).

Release record: `docs/runbooks/release-signoff-2026-12-03-ce718f4.md`.

## November 28 - workbooks "CaseOps_Bugs(ll) (1)" (Ram, test-legal, 4 rows) and "Caseops Bugs (4)" (nova-legal, 10 rows), 27 Nov

Branch `fix/bugs7-20261127` (seven fix lanes, an independent review of the
integrated diff, five review follow-up lanes). Production specs sign in only as
the test-legal tester (owner decision 2026-11-27). Every row stays
Inconclusive until its `nov27-*-prod-*` project passes on the deployed release.

Triage and fixes:

- Ram BUG-001 OCR fails for JPG/JPEG/PNG with page_missing - valid bug. Images
  were uploaded to Sarvam as `page-1.<ext>`; the archive's primary JSON
  `page-1.<ext>/page-1.json` matched the per-page regex, was not page-shaped,
  and was dropped. Images now use the `pages-<first>-<last>` naming that the
  2026-11-26 live PDF run proved, per-page files are read only from
  `metadata/`, and a non-page-shaped match falls back to primary parsing.
  `test_document_renditions_image_ocr_20261127.py` (25 of 27 failed on old
  code), emulator journey `ram-2026-11-27-ocr-images.spec.ts` (3/3 failed on
  old code). Production automation can only assert the no-paid block; a
  signed-in owner OCR of the reported JPG is required before closure.
- Ram BUG-002 13 OCR source languages - valid; owned by PR #676 (not in this
  branch). Provider research: Sarvam OCR supports all 13; Google
  translation-llm lacks Assamese and has Odia only as experimental.
- Ram BUG-003 KYC accepts only document names - valid bug. New
  `client_kyc_documents` (20261127_0001): typed files through the Matter upload
  checks, ClamAV, quota and a never-indexed `client-kyc` namespace. Submit,
  matter verification PATCH and portal submit require PAN plus an
  identity/address proof; approval must name every current file, refuses a
  changed pack, and (review follow-up) refuses files this reviewer has not
  opened since upload (audit-backed, every path). UNDER_REVIEW also needs the
  pack. Full Aadhaar refused in KYC text and rejection reasons, masked in
  PAN/GSTIN, legacy JSON and file names. The PDF preview had never rendered
  (app CSP blocked the iframe; the e2e only asserted visibility); it now uses
  the shared pdf.js viewer and the e2e asserts the rendered canvas and text.
  Siblings: create/PATCH can no longer set workflow statuses; the portal can
  no longer reset a verified client.
- Ram ENH-001 professional, verifiable invoices and receipts - valid
  enhancement. One `render_billing_document` layout for matter invoices,
  receipts, outside-counsel invoices and the CaseOps invoice/statement:
  letterhead, status watermark, authorised signatory, QR to `/verify/<token>`
  (20261127_0002; token SHA-256 and PDF SHA-256 only). Review follow-up: draft
  and review copies verify as "Not an issued document" (one issued-status
  set shared with the watermark and signature); counsel GSTIN/PAN validated;
  unprintable text refused at save; first branding save race-safe. Fixed-fee
  lines print type and amount; SaaS money prints as currency.
- nova row 1 bench alias picker empty - valid bug. No bench row existed in any
  environment. 20261127_0006 seeds every seat of each migrated High Court from
  the eCourts bench list (single-seat courts as one Principal Seat) and fails
  on a missing parent court; picker and validator share
  `curatable_bench_predicate`; a searched court with no catalogued seat is
  named with the next step. Allahabad, Calcutta, Gauhati court rows: owner
  decision (no migration creates them).
  Production verification on 8a8f5932d (prod-verify 46432026007, test-legal):
  `bugs7-2026-11-27-bench-statutes.spec.ts:120` failed at :172 on desktop and
  mobile - own regression, product defect. The alias forms kept a judge or
  bench picked before a new search dropped it from the list, so Add stayed
  enabled and would save the alias to an entry the curator could no longer
  see. Local runs saved the alias first (which clears it) and never reached
  that state; production skips the write. A pick now counts only while the
  current search lists it (value, Add and request, both alias forms; the merge
  form already resolved picks against the list). Two vitest regressions fail
  on 8a8f5932d; the spec refills the alias so the local path proves it too.
  Released in f43742e8e (PR #698); prod-verify 46531760492 on f43742e8e
  (test-legal) passed `bugs7-2026-11-27-bench-statutes.spec.ts:120` on
  desktop and mobile, 0 skipped, 0 flaky.
  Verdict: Properly fixed (bugs7-2026-11-27-bench-statutes.spec.ts:120
  passed on f43742e8e, desktop and mobile).
- nova row 2 Notice Received accepts incomplete details, row 3 Notice Sent
  accepts invalid inputs - valid bugs. `services/notice_rules.py` is the one
  rule set for all four notice writers (matter upload, matter PATCH, register
  create, register PATCH); typed invalid dates are refused (browsers complete
  "023020" to year 0020). Duplicates: same bytes 409; same details 409 with an
  audited override, on create and on both PATCH paths, across both stores,
  serialized on PostgreSQL. Allow-list and size cap come from one API policy.
  Siblings: reversed date ranges refused on invoice, contract, billing-rate,
  outside-counsel invoice and OC spend create.
- nova row 4 disabled Act gives no reason - valid UX defect (repeat of the
  Nov 26 data gap): the picker now says why an Act is disabled, and a verified
  provision still attaches; recommendations use the verified-section rule.
- nova row 5 court badge not clickable - valid enhancement. 20261127_0007 adds
  official website URLs (https on .gov.in/.nic.in only) from catalogue
  identity, never display text; one `CourtName` component everywhere.
- nova row 6 bookmark search misses unloaded pages - valid bug. Server-side
  q/limit/cursor search, wall-aware Matter code.
- nova row 7 Start Session fails on missing affidavit run - valid bug. Read-only
  `/mock-hearing-readiness` uses the start path's checks; Start is disabled
  until ready; review follow-up: a run predating readable or changed text is
  offered as a re-run instead of a dead-end "upload".
- nova row 8 Microsoft 365 setup lacks Tenant ID and Redirect URI details -
  valid bug, Partially fixed: server-computed Redirect URI equal to the
  Outlook flow's, GUID/domain validation, truthful copy. No Microsoft 365
  OAuth flow consumes this configuration (owner decision).
- nova row 9 sidebar scrolls with the page - valid bug. Fixed to the viewport
  with its own scroll; geometry proven at four sizes and three zoom levels.
- nova row 10 delete bookmark icon has no tooltip - valid bug. Shared
  `Tooltip`/`IconButton`, 90 icon-only sites swept, and
  `lib/icon-only-controls.test.ts` fails on any new unlabeled icon control (it
  caught two KYC buttons during integration).

PR CI app suite (first push, 16 failures, unread until 2026-11-29; fixed in
421b8b172). Four were product defects found through the same audit:

- KYC preview re-downloaded on every client refresh - adjacent defect, own
  regression. The inline file query sat under the `["clients"]` key prefix,
  so submit, contact and matter-link refreshes downloaded (and audited) the
  open file again, and one fetch cancelled another (`net::ERR_ABORTED`). The
  preview has its own key; `ClientKycPanel.test.tsx` counts one download (old
  code: three).
- Draft Save revision off a phone screen - adjacent defect, pre-existing. The
  draft page grid had no column template below lg; its implicit track grew to
  1,900 px at 393 px. `overflow-x-hidden` hid the button from the user while
  Playwright could still scroll the hidden box; the shell's `overflow-x-clip`
  (row 9) exposed it. One bounded column below lg.
- Matter Code printed twice on Matter-linked bookmarks - own regression (row
  6). Shown once; unit test fails on the old row.
- Register notice journeys on the old contract - own regression (rows 2/3).
  Rows 2/3 changed four server writers; the matter-page journeys moved, the
  register dialog, API helpers and `ram-2026-07-15-prod.spec.ts` did not.

Test integrity: six case-tracking route mocks matched the bare path and
silently stopped applying once the list request carried query parameters;
court-link locators matched the new official-website links; the bench row 1
check assumed no other local journey adds Delhi benches; the notice-date
checks depended on how a platform's date control completes typed digits; the
sidebar row 3 count ran before render; two statute-vector PostgreSQL tests
assumed an empty statute table (Docker seeds 5,578 sections). Workstation
only: the statute source-data journey fails on an IST host (naive UTC
timestamps from SQLite read as local time).

Production-only sweep (independent, all `*-prod` specs against these contract
changes): `ram-2026-08-05-prod` assumed every bookmark renders on one page;
now that the list pages by 50 it opens the list searched for the release-smoke
case. Production precondition: `ram-2026-11-27-case-tracking` needs a
Matter-linked bookmark in test-legal and fails closed with that instruction
otherwise. Pre-existing, not fixed here: `DataTable` rows that open on click
(`tr role="button"`) contain links (Next hearing, now Court), which axe reports
as nested interactive content; clicks do not reach the row (propagation is
stopped), so it is an accessibility-pattern gap in the shared primitive.

CI round on 04ac7ed05 (2026-11-29), adjacent defect, pre-existing on main and
made reachable by ENH-001: a verification link printed as gibberish. Any line
whose first fragment uses a fallback font (here an invoice signatory
designation in Devanagari) made fpdf2 select the main font inside that line's
`q ... Q`. `Q` restored the earlier font, and the next line in the main font
(the verification link) was drawn in the earlier bold face using the regular
face's glyph ids: wrong characters on paper and when copied. The same path
serves drafts, matter summaries, cause lists and renditions, and fpdf2 2.9.0
has the same code. The shared `UnicodePDF` now selects the main font again
after any line that used a fallback font. `test_pdf_font_integrity_20261104`
proves this for Helvetica, Times and Courier with `cell` and `multi_cell`
(6 failed on old code). The Indic ENH-001 journey now checks that the printed
link matches the QR code and verifies; it failed on old code. The CI symptom was
an intermittent contrast failure: overlapping wrong-face glyphs around the
random token measured 1.0 to 3.99, in 2 of 15 local PDFs. After the fix all
25 local PDFs measured at least 7.28.
The contrast helper had a second, independent weakness, found in parallel and
fixed in PR #690: a thin glyph's one-pixel background ring could fall on a
neighbouring glyph (a Latin invoice token, shard 11 on 897463bbb). #678 carries
#690's `tests/pdf_legibility.py` and `tests/test_pdf_semantic_text_20261104.py`
byte-for-byte (e525d745d), so main has one version whichever lands first.
CodeQL notes on the batch PR (#692), same audit. Function-level import cycles
between `clients`, `client_kyc_documents` and `portal_matters`, and an
"unused" `AFFIDAVIT_DOCUMENT_TYPES`. Suggested fixes committed from GitHub
were reverted: they broke `mock_hearing`'s import, left an undefined name and a
syntax error, and replaced the portal KYC client-grant check with a
firm-membership check. Nothing in the tests would have caught that last one.
Now:
- The KYC portal routes have authorization tests for an outside-counsel
  grant, a revoked grant, an expired grant and another tenant's portal user.
  Dropping the role, ignoring revocation and expiry, and the reverted
  suggestion each fail them.
- The client lookup and writer lock moved verbatim to `client_access`, and
  the grant check to `portal_grants`, so the three services no longer import
  each other.
- `AFFIDAVIT_DOCUMENT_TYPES` is exported in `__all__`; `mock_hearing` uses it.
Test-only, same audit: `test_notice_validation_20261127` fixed its dates at
collection, and a run spanning the UTC+14 day turn (10:00 UTC) failed 5
future-date cases. The server's notice day is now pinned to the test's.

Release review of #692 (two P1 findings, same audit), fixed on
`fix/branding-upload-fences-20261130` for the next release; e3615e032 ships
without it, GO with caveat by owner decision:
- The ENH-001 logo/signature upload checked admin access only before its
  virus scan and storage I/O. An admin demoted, deactivated or signed out in
  that window still published the image. The PATCH and DELETE writers had the
  same gap between the route's check and their commit. All three now fence
  the actor's Membership and User, read the workspace again, check
  `workspace:admin` and the session cutoff again, and lock the branding row
  before writing. The upload releases its read transaction before the I/O.
- When the upload's commit raised, it deleted the image it had stored. A
  commit that persisted before its acknowledgement was lost left the row
  pointing at missing bytes, and every PDF silently dropped the image. Now a
  failure before the commit deletes the object. After a commit attempt it
  first waits on the actor's Membership lock, which the publishing
  transaction held, then deletes the object only if the branding row does not
  point at it; it keeps it if that read cannot run. Independent review found
  that a read of the branding row alone cannot wait for a first upload's
  uncommitted INSERT on PostgreSQL; the Membership wait closes that.
- Proof: `tests/test_enh001_branding_writer_fences.py`, 19 tests; 17 fail on
  e3615e032 (five access changes each on upload, remove and update; the
  persisted commit; the unreadable outcome). Without the workspace re-read,
  remove and update after a workspace deactivation fail. The PostgreSQL
  replay and the in-doubt first-upload probe are in
  `tests/test_enh001_branding_writer_fences_postgres.py`. Not covered here:
  no actor fence in the repo re-checks a native device revoked mid-request.
  Verdict: Inconclusive until it is released and the ENH-001 production
  journey passes on that SHA.

Open owner decisions: global alias writes via `court_sync:run` for any
tenant's staff; portal users not bound to one client (co-client KYC); KYC files
not wall-aware; `internal_notes` Aadhaar; Allahabad/Calcutta/Gauhati court
rows; Microsoft 365 OAuth flow; GSTIN checksum; KYC required-document set.

Verdicts (recorded after production verification on f43742e8e, prod-verify
46531760492, test-legal, every Nov 27 project passed with 0 skipped and 0
flaky; API caseops-api-00544-n87, web caseops-web-00520-n28):
- Properly fixed (10): BUG-003 (`ram-2026-11-27-kyc-documents.spec.ts:282`);
  nova 1 and 4 (`bugs7-2026-11-27-bench-statutes.spec.ts:120` and `:257`,
  desktop and mobile); nova 2 and 3 (`notice-validation-2026-11-27.spec.ts:209`
  and `:294`); nova 5, 7 and 9 (`nova-2026-11-27-matter.spec.ts:129`, `:171`,
  `:195`, `:338` at six viewport and zoom cases, `:391`, mobile `:410`); nova
  6 and 10 (`ram-2026-11-27-case-tracking.spec.ts:193` and `:246`).
- Partially fixed (2): ENH-001 (`ram-2026-11-27-invoice-branding.spec.ts:302`
  and mobile `:309` passed; PR #694, which fences a stale admin before a
  branding write publishes, is not yet released); nova 8 (`nova-2026-11-27-matter.spec.ts:258`
  passed; a real Microsoft 365 tenant sign-in is not provable in automation).
- Inconclusive (2): BUG-001 (`ram-2026-11-27-ocr-images.spec.ts:158` passed
  for JPG, JPEG and PNG on the no-paid path only); BUG-002 (PR #676). Both
  need a signed-in owner OCR run.
Recorded by Sanjeev Kumar.

2026-12-03 update, ENH-001: PR #694 (merge ef80e1636) is live in 2888590b0
(API caseops-api-00549-m7p, web caseops-web-00525-vjt). prod-verify
47043109787 on 2888590b0 passed `ram-2026-11-27-invoice-branding.spec.ts:302`
and mobile `:309`, 0 skipped, 0 flaky. Verdict: Properly fixed. The #694
writer fences (stale admin, lost commit acknowledgement) are race paths a
production spec cannot drive; their proof is the PostgreSQL CI tests in
`test_enh001_branding_writer_fences_postgres.py`. Recorded by Sanjeev Kumar.

## November 26 - BUG-001 research answer layout (Ram, Medium)

Report: /app/research/answers/<id> shows the content on the left with
excessive space on the right, and spacing between headings, paragraphs and
sections is inconsistent. Valid bug, reproduced in code: the app shell `<main>`
has no width cap and each answer block set its own (`max-w-prose` = 65ch of
16px, 14px or 12px text, `max-w-3xl` on the timeline, none on authority cards
and actions), with mixed `mt-*` margins. The same view nested cards inside the
question card on /app/research.

Fix (J05/M04): one shared `components/ui/ReadingColumn.tsx` (centred, 70ch of
the 16px body face) holds the page header, document and actions; no block sets
its own width; spacing is gap-8 between parts, gap-4 between blocks, gap-2
inside a block; part headings 20px, numbered sub-sections 16px, authority
titles 14px. On /app/research the answer renders below the question card. The
pending state (BUG-003 frontend) shows the step, an mm:ss counter from
`created_at` and "usually take one to two minutes". Sweep: other inventory
items were acceptable or uncapped-line issues (not changed). The Matter File
Q&A width change was reverted after independent review: removing its cap made
lines unbounded at wide viewports, and that page was not reported.

Tests: vitest layout/pending contracts (7 failed on the old code) and
`tests/e2e/research-answer-layout-2026-11-26.spec.ts` (geometry at
1280/1440/1920, 1440 at 80-150% zoom, 375 phone), registered in the App and
research-answer production configs. Verdict: Inconclusive until that spec
passes on the deployed release as the test-legal tester.

## November 26 - workbook "Caseops Bugs (2)" (25 Nov, three rows, nova-legal)

Triage (all three reproduce on production release 1ed725ce2 and on main):

- Row 1 Act and Section options not clickable - valid bug (source data, not a
  click defect). Production on 2026-11-26: Income-tax Act 0 of 298 sections
  verified (whole Act disabled); Constitution 1 of 11 (only Article 14
  attachable; 19, 21, 32, 226, 227 disabled "verification pending"). The
  picker matched the validator (`statute_section_not_verified` 409), so
  loosening either would admit unverified legal text. Fix: the Constitution is
  compiled into the pinned official bundle from the retained 2023 edition
  (sha256 d001a5b4...; 481 attachable of 519; 35 retired; First, Third and
  Fourth Schedules quarantined). Picker groups pending and withheld entries
  apart. Adjacent: drafting and litigation strategy re-implemented a looser
  verified predicate and quoted a repealed section; both now use
  `services/statute_selection.py`. Not changed: Income-tax Act (needs an
  official consolidated edition; the 2025 Act superseded it from 2026-04-01).
- Row 2 no option to link a client with a matter - valid enhancement (PRD J12
  step 2, US-034, FT-045 were API-only). Adjacent security defect: the client
  profile and list returned every linked Matter's code, title and status with
  no visibility filter (dormant because nothing created links). Fixed before
  adding the UI; the wall test failed on the old code (3 Matters shown, 1
  allowed). Also: archived clients rejected (409), one primary per Matter,
  audited role/primary changes, unlink resolves the client in-tenant first,
  Matter create accepts `client_id` with the same validation (two-path
  parity). Known limit: renaming a client does not rename Matters that already
  copied its name.
- Row 3 Ask Workspace refuses parties, pending actions, documents and Act
  sections - valid bug. The selected Matter's evidence was a 1600-character
  summary; parties, hearings, tasks, deadlines, documents and linked statutes
  never reached the model, and the offline mock answered from any source, so
  no test could see it. Fix: cited Matter-record sources with explicit
  absence, an evidence-sensitive mock, named-Act statute questions answered as
  cited facts with a Research hand-off, and "Hindu Marriage Act, 1955" no
  longer parsed as "Section 1955". New tests: 65 failed on the old code.

Verdicts (production release e492d6472, PR #668, API caseops-api-00538-7p7,
web caseops-web-00514-k4g). The `nov25-prod-*` journeys passed 6/6 as the
nova-legal tester:

- Row 1: **Partially fixed.** Constitution Article 21 attaches on desktop and
  phone. The Income-tax Act, 1961 is still unattachable in production; its
  official 2026 consolidated edition (Income Tax Department PDF, pinned
  GitHub release asset) is compiled in PR #670, which is not yet released.
- Row 2: **Properly fixed.** A client is linked from the Matter and from the
  client profile, and the link shows on both sides.
- Row 3: **Properly fixed.** The nine workbook questions were rerun in a
  2026-11-26 session as the tester on MAT-003 with the production model
  (openai gpt-5.1). Parties, pending actions, documents, key facts and
  chronology are answered with Matter-record citations. The Hindu Marriage Act
  question gets the factual reply that no HMA section is linked to MAT-003,
  plus a hand-off to Research. Interpreting statutes from the assistant is out
  of scope by design. Tester note: the answer still calls the 2026-11-21
  hearing the "next hearing", because the record has no outcome entered.

Adjacent defect, found in prod-verify 45856740774 on the same release (it
predates #668): the Section 138 research answer phone case ended
`failed/internal_error`. The answer job runs as a BackgroundTask after the 202
response. caseops-api runs with `cpu-throttling=true` and concurrency 1, and
only 5 of the 29 polls reached the job's instance, so retrieval was starved of
CPU. PostgreSQL then killed its read transaction at the 60 s
idle-in-transaction limit. The rerun the owner approved failed the same way,
on the desktop case this time, so the owner chose to release the fix instead.
That fix is PR #675, which reads retrieval on an autocommit connection. It was
released as 53384c2ad (API `caseops-api-00539-5fm`, web `caseops-web-00515-2sx`).
prod-verify 45920226662 passed every suite. The projection executions
`-5g764` and `-vr45b` rebuilt 4 and then 0, and the guarded scheduler resume
passed. Release verdict: GO with caveat. Neither research job was starved in
that run, so the evidence that #675 works is its PostgreSQL test. CPU
allocation for background work stays open under EH-RA-01.

Observed on the e492d6472 rerun only: the BUG-012 registry journey
(`ram-2026-10-31-registry.spec.ts:404`) failed once, then passed locally and
in 45920226662. Production held the expected link (version 5, retired).
Suspected cause: after Retire the page refetches the registry list, and the
reopen goes to the same URL, so its listener can catch the older read.
Inconclusive. Proposed test fix: load `about:blank` before the reopen.
Resolved on November 28 by #677: the cause was confirmed at `:404:36`, and
the spec now waits for the post-retire read instead (see November 28 —
BUG-012 production reopen race).

Adjacent defect, found while compiling the Income-tax Act, 1961 for row 1:
retained repealed-law editions (CrPC 1973, IPC, Evidence Act, and the
Income-tax Act, 1961) are attachable by design, but the drafting and
litigation strategy prompts quoted their text with no repeal status, so a
draft could present repealed law as current. Fix: one caution in
`services/statute_selection.py` that both prompts print beside every quoted
repealed provision, and only there.
`tests/test_repealed_statute_prompt_status_20261126.py` attaches repealed
CrPC s.482 and current Article 21. Both tests failed on the old code (no
`legal_status` in drafting references, no strategy status note). Research
answers are being reworked in a parallel branch and adopt the same caution
there.

Nov 26 row 1 follow-up (Income-tax Act, 1961): the owner chose the Income Tax
Department consolidation "as amended by Finance Act, 2026" (India Code holds
only the OCR-garbled as-enacted Gazette) and pinned it as release asset
`statute-evidence-income-tax-1961-fa2026` (sha256 73d264fd...). It is compiled
as a retained repealed-law edition (Income-tax Act, 2025 from 2026-04-01, with
savings; no blanket end date, since endnotes record amendments effective from
1-4-2026 and saved law governs earlier years): 820 sections attachable of 966
identities, 133 retired, 13 quarantined with reasons (multi-column tables in
sections 40, 40A, 80-ID, 115BAC, 115VG, 115WJ, 139, 206C, 211 and the
Thirteenth and Fourteenth Schedules; stacked fraction formulas in 44DB; 282B
prints only "[***]"). Review fixes: 80VV (followed on its page by an omitted
chapter's heading) and 281A (a "[Repealed by" notice) had been admitted as
verified text; both are now retired, 80VVA is retired from its chapter note,
chapter headings outside a provision preamble fail closed unless declared, the
loader refuses any verified row that is only an omission or repeal notice, the
Act row and the Section 186 placeholder are repealed, and "Income-tax Act,
2025" no longer resolves to the 1961 Act. Section 139 therefore stays withheld; the
row 1 journey attaches Section 80C on desktop and phone. Section 186 is not in
the edition and remains a placeholder. Adjacent, not changed here: drafting,
strategy and research prompts quote any attachable repealed edition (IPC, CrPC,
IEA and now this Act) without its repeal status, and the attached-reference row
and Act option do not show it either; only the Section option and the section
page do. Verdict: Inconclusive until `nov25-prod-*` passes on a deployed release
carrying this bundle.

Row 1 closure (2026-11-29). Release 7744d2214 (main, merge of PR #670; it also
carries #672) is served by API `caseops-api-00542-8zw` and web
`caseops-web-00518-bkv`, and `/api/build` reports that SHA. Workflow-dispatch
prod-verify 46183867174 on that SHA: 15 jobs succeeded and 1 was skipped
(scheduled read-only statute verification). Projection executions `-27mwd` and
`-jg6dz`, then the guarded cadence resume, passed. prod-verify does not run the
`nov25-prod-*` projects,
so they were run separately against production as the nova-legal tester, with
the spec and `playwright.prod-ram.config.ts` byte-identical to 7744d2214. The
row 1 journeys passed 4/4: Constitution Article 21 and Income-tax Act, 1961
Section 80C, each picked in the Add Reference dialog on desktop (1365 px) and
phone (Pixel 5, 393 px). The API oracle stored `income-tax-1961` / `Section
80C` / `cited`, and the section detail returned the edition text beginning
"80C. (1) In computing the total income". Rows 2 and 3 were rerun on the same
release and passed 4/4.

- Row 1: **Properly fixed.**
- Repeal caution (PR #672): released in 7744d2214 for drafting and litigation
  strategy. Research answers adopt it via PR #674, released in f43742e8e
  (batch PR #692).
- Repeal status on the Add reference Act option and the attached-reference row
  (2026-11-29, PR #687, shipped in batch PR #692): released in f43742e8e (API
  caseops-api-00544-n87, web caseops-web-00520-n28; `/api/build` release_sha
  checked). The Act list and matter reference responses carry `legal_status`; a
  repealed Act's option reads "— repealed", selecting it shows a
  repealed-edition caution, and a repealed attached provision shows a
  "Repealed" badge and a repeal-and-savings caution. Current law shows neither.
  The same change labels the bare-acts browser: a repealed Act's tile shows a
  "Repealed" badge and its Act page the repealed-edition caution (shared text in
  `apps/web/lib/statute-status.ts`). Guards that fail on the previous code:
  `tests/test_statute_repeal_status_surfaces_20261129.py`, the new case in the
  matter statutes `page.test.tsx` and both statutes `page.test.tsx` cases.
  Production proof on 2026-12-01: `nov25-prod-*` 8/8 passed against f43742e8e
  as the nova-legal tester (row 1 Article 21 and Income-tax s.80C on desktop and
  phone, asserting the "— repealed" option text, both cautions, the row badge,
  the API `legal_status`, the tile badge, the Act page caution and no tile
  overflow at phone width; Article 21 asserted enacted with no cautions; rows 2
  and 3 also passed). Verdict: **Properly fixed.**

Adjacent defect of PR #672, found on 2026-11-29 (PR #680): two more prompts quoted
statute text with no repeal status. Research answers sent each statute
source's verbatim excerpt, and recommendations quoted the matter's linked
provisions in its context. A question on Section 482 CrPC, or a matter with
CrPC s.482 linked, reached the model with nothing saying the Code is
repealed. The parallel research branch did not adopt the caution: PR #674 at
56b00a47 does not carry it, and its fixtures mark CrPC s.482 and IPC s.420
as enacted. Fix: both prompts now carry the #672 caution beside each repealed
provision's text, and only there. Research answers add it as a `status`
field just before that source's excerpt. Recommendations put it after the
provision's name and before its note and text, outside the line's
700-character limit, so a long note cannot cut it off. Four services quote
`section_text` to a model: drafting, litigation strategy, research answers
and recommendations. Six read it without one: judgment alerts, legal
updates, statute enrichment, statute selection, source governance and
statute vectors. `test_every_service_reading_statute_text_is_accounted_for`
fails when a new service reads statute text without being listed. Three of
the four new tests failed on 3eeaa069. The fourth is the current NI Act
s.138 control, and it passes before and after. Verdict: Inconclusive. The
fix is not released, and the tests prove only the prompt each model call
receives, not that the production model then says the law is repealed.
The caution also covers the Income-tax Act, 1961 edition compiled in #670,
whose sections are repealed.
The workspace assistant's linked-section listing had the same gap. It names
each linked provision with its relevance and whether verified text exists,
but never its repeal status. That listing is both the model's Matter
evidence and the no-model answer to a question naming an Act ("Explain the
relevant sections of the Code of Criminal Procedure, 1973"), so the reader
also saw CrPC s.482 listed as an ordinary linked section. Fix: a repealed
provision's entry now reads "repealed law, retained historical edition"
before its text-availability note; current provisions are unchanged.
Saved answers are pinned by record version, not rendered text, so the new
wording does not hide existing answers. Both new tests fail on the code
before this fix.
Research source cards told only the model. A lawyer reading an answer
grounded on CrPC s.482 saw an ordinary "Statute" card. Fix: each research
source carries `repealed`, recorded in the answer's source manifest. An
answer saved before this change reads it from the catalogue. A repealed
card shows a "Repealed law" chip and a Status row, and Copy text and
Download HTML carry the same Status line. Recommendation citations need no
label. They can be only retrieved judgment-corpus authorities (judgments,
orders, practice directions, notices). A model citation of a linked statute
section matches no source and is dropped as `unknown_source`. The strategy
payload has no statute field.
`test_recommendation_citations_never_carry_a_linked_statute` pins this, so a
change that makes statutes citable must carry the repeal status first. The
new API tests fail with `KeyError:
'repealed'` on the code before this fix. The new repealed-card web test
also fails there, while the current-provision control passes before and
after.
Recorded by Sanjeev Kumar.

## November 25 - workbook "Caseops Bugs (1)" (24 Nov, six rows)

Triage (all six reproduce against `origin/main` a430c593c):

- Row 1 header group not at the right edge - valid bug. The search form is
  `flex-1 max-w-md`, so it stops growing and the workspace group sat after it.
  Fix: the group is one `ml-auto` cluster (`components/app/Topbar.tsx`).
- Row 2 Next action Open not clickable - valid bug. Task and deadline
  next-actions linked to `/app/matters/{id}`, the page rendering the card, and
  Today linked tasks/deadlines to the overview too. Fix: deep links to the
  Tasks page item (`services/today_view.py`, `app/today/page.tsx`,
  `matters/[id]/tasks/page.tsx`).
- Row 3 expandable sidebar groups - enhancement (PRD J01 updated). Groups were
  static labels.
- Rows 4-5 Next needs Load more; search misses unloaded matters - valid bugs,
  one root cause. `DataTable` paged (25) and filtered on the client over the
  50-row server batches loaded so far. This is the B4-ADJ-03 class: that entry
  fixed the four hub lists it named and never audited the shared table, so the
  main Matters page kept the defect. Same defect found and fixed on Contracts
  (API had no search parameter at all), the ethical-wall filter past 500 walls
  and the "already walled" check, and the offboarding replacement picker
  (built from the searched directory).
- Row 6 Suggested Counsel uneven at 100% - valid bug, reopen of B5-016. The
  11-22 fix used `sm:grid-cols-2 items-start` and proved overflow, keyboard
  and touch, never equal size or alignment at the tester's zoom levels.

Prevention: `DataTable` now refuses (at compile time) a caller that does not
declare `completeData` or `server`; the regression set fails on the old code
(6/6 failed against a430c593c's page and table).

Verdicts (production release 1ed725ce2, API caseops-api-00536-pc4, web
caseops-web-00512-2dq; `tests/e2e/ram-2026-11-24-bugs.spec.ts` via
`playwright.prod-ram.config.ts` projects `nov24-prod-chromium` and
`nov24-prod-mobile`, 13 passed on 2026-11-26 08:25 UTC, rows 1-3 signed in as
the nova-legal tester and rows 4-6 as the test-legal tester):

- Row 1: Properly fixed (row 1 at 1920/1536/1365/1024 px and `[mobile] row 1`).
- Row 2: Properly fixed (row 2 Today and Next action open the exact task and
  deadline).
- Row 3: Properly fixed (row 3 sidebar groups, desktop and `[mobile]`).
- Row 4: Properly fixed (row 4 Next reaches page four without Load more).
- Row 5: Properly fixed (row 5 search by title, code and client).
- Row 6: Properly fixed (row 6 Suggested Counsel cards align at 80-150% zoom).

Adjacent defect found by the exact-release prod-verify (run 45772687035): the
row 3 sidebar markup broke `ram-2026-08-16-prod.spec.ts` (heading-parent
lookup now lands on the group toggle button). Test-only; fixed in PR #667.

## A22 - clickable DataTable rows were buttons around their links (adjacent defect, Nov 27 production sweep)

Found by the production-only sweep of PR #678 and left out of it as a shared,
pre-existing defect. Valid bug (accessibility pattern, shared primitive).

- Mechanism: `DataTable` with `onRowClick` rendered `<tr role="button"
  tabIndex=0>`. The Matters list rows hold a Next hearing link, a status
  select and a lifecycle button (and, with #678, a Court website link), so axe
  reports `nested-interactive` (serious): a screen reader announces the row as
  one button and the controls inside it are hidden or confusing. The existing
  `a11y.spec.ts` gate checked `/app/matters` only on an empty tenant, so no
  row was ever analysed. A second defect of the same mechanism: on the old
  primitive any inner control without its own `stopPropagation` also opened
  the row, and so did a click inside a dialog portalled from a cell (6 stray
  navigations in the unit regression with `onRowClick`).
- Fix (primitive, every caller): `onRowClick` is removed and no longer
  compiles; `rowHref` renders the first cell as a real link marked
  `data-row-primary`, the row's only keyboard stop for opening it. Rows keep
  their table role. `lib/row-activation.ts` forwards a click anywhere else in
  the row to that link, keeping Ctrl/Cmd/Shift, and ignores clicks on other
  row controls, clicks that end a text selection and clicks from portalled
  content.
- Caller inventory: `DataTable` callers are Matters (row navigation, now
  `rowHref`), Contracts and Outside counsel (no row navigation, unchanged).
  The only other clickable row, Matters import history, had no keyboard path
  at all; it now uses the same helper with a button in its first cell.
  Case tracking does not use `DataTable`; its bookmark entries are a button
  beside separate controls, not nested, and axe now checks that page too.
- Tests: `components/ui/DataTable.row-navigation.test.tsx` (role structure,
  click-through, modifiers, inner link/select/button/portal isolation, text
  selection, tab order and Enter). Against origin/main 88604f75 it fails 5 of 8
  with `rowHref` and 6 of 8 with the old `onRowClick`. `a11y.spec.ts` adds a
  Matters journey with real rows at 393 and 1280 px (no `nested-interactive`,
  click-through, Enter on the link, dialog isolation) and axe on Case
  tracking; `hari-2026-06-27` and `ram-2026-09-04` no longer pin
  `tr[role="button"]`.

Verdict: Properly fixed locally; Inconclusive on production until the release
that ships it passes `a11y.spec.ts` and a reviewer confirms with a screen
reader. Recorded by Sanjeev Kumar.

## November24 — issue #513 public lead failure observability

**Partially fixed / Inconclusive; issue stays open.** Issue #513 exit criteria
were rechecked on main609914f5a. Unified durable, idempotent admission across
all seven public forms, worker-owned retryable notification and MFA-manager
readback were already implemented. One adjacent defect was reproduced: the
reminders worker logged only `retry_pending` (as a bare event name whose
reference was dropped by the worker's plain log format), while timeouts, 5xx,
rejections, expired claims and attempt-limit results wrote no log at all.
Each undelivered outcome now logs the lead reference, recorded status and fixed
code only, after the conditional write succeeds. RED on unchanged main: the new
module failed8/9 on SQLite (only the accepted case passed). The new
SQLite/PostgreSQL module also gives the Leads manager readback its first native
PostgreSQL coverage.

Adjacent defect, fixed in the same PR: alembic `fileConfig` disables every
already-imported logger for the rest of a native test session, so caplog
absence checks for PII and secrets passed without observing anything. The new
`live_logs` fixture in `apps/api/tests/conftest.py` re-enables them for one test
and keeps a migration during that test from disabling them again. It now guards
11 tests in 8 modules (lead admission/notification, issue 513, Gemini decoder,
corpus money stop x2, portfolio export callback/dispatch, IP upload failure,
tracestate). Proof with temporary PII log injections, SQLite: original tests
passed 29 of 30 cases while the sentinel was being logged (vacuous; the IP
upload case was already live because its route logger is created after the
migration); with `live_logs` 34 of 41 cases failed on the injected sentinel,
covering every other repaired test in at least one case, and two more failed
on the missing opentelemetry extra. The tracestate test could not run
locally (opentelemetry extra absent from the borrowed venv), so its liveness is
unproven here. Without injection the repaired tests pass on SQLite and
PostgreSQL (50 passed; the same two tracestate cases fail on the missing
extra). No product PII leak surfaced. Not changed: the LLM fallback and
private-retrieval tests already re-enable their loggers; the PostgreSQL
attachment/notice/IP upload admission tests assert log presence, so they
cannot pass vacuously; capsys-based stderr checks were not assessed.
Browser proof of a failed alert, Docker/CI and exact-production acceptance,
and the owner sender/retention/consent/attribution decisions remain open.
See `docs/public-leads-admin-2026-10-21.md`.

## November 24 — report console invitation completion returns 401

**Inconclusive (deployed 2026-11-25 in `bce18d1d2`; real invitee retry
pending).** Reported:
`POST https://api.caseops.ai/api/platform-console/auth/invitations/complete`
returns 401 from `https://caseops.ai/platform/setup`. Production request logs
for 2026-11-24 09:04–09:33 UTC show six 401s for one invitee, including one 58
seconds after a fresh invitation and others within minutes of two resends, so
the cause is not link expiry or revocation. Root cause: when the invited email
already has a CaseOps identity, the backend correctly requires that identity's
current password (`test_existing_identity_invite_never_replaces_password`).
The setup page, however, always asked the invitee to choose a password with
confirmation, and turned every 401 into "link invalid, expired or already
used". Resends could never help.

Repair: a read-only `POST /auth/invitations/inspect` tells the page whether
the link creates a new account or belongs to an existing one, without
consuming the link. Existing accounts get a single "Current CaseOps password"
field with no name or confirmation fields, plus a path to reset that password.
A wrong current password is now a distinct, audited
`console_invitation_password_invalid` failure that leaves the link usable. A new
account still needs a name, and a nameless request returns 422 without
consuming the link. Evidence:
`apps/api/tests/test_platform_console_existing_identity_invite_20261124.py`
plus the console route matrix and guard inventory, and
`components/platform/PlatformAccountLink.test.tsx` plus the setup page tests.
A verdict is due from a production invitation completed by a real invitee.

Release evidence, 2026-11-25: merged as PR #650 and released with PR #652 in
`bce18d1d2` (API `caseops-api-00535-8qh`, web `caseops-web-00511-sdl`).
Exact-release prod-verify run 45513817072 passed 15/15 jobs. The private
projection maintenance runs `55lgr` (5 rebuilds) and `8q679` (0 rebuilds)
were clean, and the guarded cadence resume passed. A production probe of
`POST /api/platform-console/auth/invitations/inspect` with an unknown token
returns 401 `console_link_invalid`, so the route is deployed. The verdict
stays Inconclusive until the reporting invitee completes setup with the
current CaseOps password on the new form.

## November24 — issue 611 Workbook 5 verdicts on main 609914f5a

Recorded by the issue 611 reconciliation. Production serves 609914f5a.
Exact-release prod-verify 45388561841 is bound to that SHA in all 22 result
files. It passed all 13 groups (483 passed, 16 skipped outside Workbook 5,
no failures).
All four November 14 failures in 43554158329 are **Properly fixed**: Teams
AI-TEAM-01, Communications BUG-003, original Contract controls and original
Draft parity. Each passed on desktop and phone in 45388561841 and in four
earlier exact-release dispatches. The team-member removal 504 is
**Partially fixed**. Unused teams are bounded and the Teams routes are sync,
but a team with any Matter, grant or wall still runs the per-docket
tenant IP role scan while it holds identity locks. The later-login 504 is
**Partially fixed**. Its inferred cause is the Teams `async def` route
blocking the container's event loop after Cloud Run's 504, and that route is
now sync. Other `async def` routes with synchronous DB work remain, tracked in
the enterprise gap list.

Report verdicts: BUG-001, 002, 003, 005, 006, 009, 013 and 014 are
**Properly fixed**. BUG-008, ENH-017 and BUG-018 are **Partially fixed**.
BUG-011 and BUG-019 are **Not fixed**. Both need enhancements that are not
built: native redline authoring, and a permitted registry channel. BUG-004,
007, 010, 012, 015, 016 and ENH-020 are **Inconclusive**. BUG-016 is
implemented and passes in the App suite on desktop and phone, but it has no
production spec. The per-row evidence, test files and the out-of-scope
tracks are in [the triage](BUGS5_TRIAGE_2026-11-11.md#november-24-verdict-reconciliation-on-main-609914f5a-issue-611).
No bounded code defect from Workbook 5 remains open on main. This entry
changes no code.

## November18 — journal availability and Docker fixture filename failures

## November19 — deployed PR624, production Batch5 acceptance still open

**Inconclusive / NO-GO for complete certification.** Main e564 is live and all70
combined-main jobs plus complete Docker07/Windows replacement gates passed.
Exact-serving QA44446805801 fails Batch5 desktop; phone is unexecuted. Its20
other native invocations independently reconcile459 passes/17 declared skips.
The bounded repair addresses a discarded CDP streamed response body and the
Draft read-only harness's omitted, ordinary tenant teams-list GET. It preserves
single-fetch byte/hash/pixel proof, whole Draft DTO equality, all write/marker
fences and original deadlines. Focused45 cases and component compilation pass;
complete replacement/source/CI/deployed desktop+phone verification remain due.
Separate candidate diagnostic44467426442 passes all14 original desktop/phone
Batch5 bodies againste564; this is not the final canonical full-release run.
The earlier team timeout remains unidentified, despite two diagnostic passes.
Projection remains paused behind complete QA and two later clean executions.
See [the dated evidence](security/production-verification-2026-11-17.md).

**Partially fixed / Inconclusive; NO-GO.** Exact7c6c Docker04 passes4202
PostgreSQL cases and12606 phases, but desktop728 has712 passes/13 skips/3
failures and mobile64 is unexecuted. Preserve all native/std reports, the
original15-second viewport rejection and both pre-UI IndexErrors.

UJ-21/IP-WATCH-01/02: the profile badge changes before the stale intake count.
The repair returns a count from the existing actor-visible intake predicate
under writer locks, resolves the response before commit, and updates profile
and count together. SQLite checks cover global counts across dockets, foreign
principals, quota-paused eligibility and fresh persisted rollback/audit reads.
Two controlled frontend cases reject the exact old page and pass the repair
while the refetch notification is held. The original browser assertions and
deadlines remain unchanged and still require a complete native replay.

IPLF-062/J14/M14: the bundled fixture's Windows __file__ is not a Linux path.
The guarded adapter now gives owned Docker execution a canonical virtual path;
host identities, exact source bytes, stdin, module fences and budgets remain.
Five actual-wrapper controls retain3 red assertions and pass after repair;
both actual retained-history browser bodies remain pending. Full affected
SQLite coverage passes68 cases/two subtests; five PostgreSQL cases remain due.
See [the evidence record](security/production-verification-2026-11-17.md).

## November17 — production reference fixture and dependency verification

**Partially fixed / Inconclusive; NO-GO for complete release certification.**
Mainacff is live and three operational schedules resumed. Production run44011493757
retains84 tester passes,13 skips and four setup failures: the new official IP
reference cases call a test-legal-only helper with the QA-bot suite's account.
The IP page assertions were not reached. Move these four cases into the
existing serialized reporting role, preserving the helper, tenant fence,
all original UI checks and complete176-case semantic union. The earlier
credential-binding alternative and its interrupted gate remain incomplete. Fresh audit also flags
Next16.4.2; the replacement pins16.4.6 and must reconcile its complete runtime,
compiler, license and TLS fixture closure. Complete CI, source/native/browser
replay and production QA remain required. Projection cadence stays held.
See [retained evidence and remaining checks](security/production-verification-2026-11-17.md).

Windows follow-up remains **Partially fixed / Inconclusive**. Head6967 hosted
CI is green; its full workstation run retains3181passes/three native failures.
Preserve that evidence. The candidate cancels and joins failed native work,
keeps all startup/TLS/browser budgets, and adds whole Windows CI coverage.
The exact approved two-view cleanup is completed and audited; other48 views
are unchanged. The IP18 journey's own cleanup is source-covered but full
deployed replay is pending. No complete release or scheduler-resume credit.

## November14 — CI optional notice audit consumer

Partially fixed / NO-GO. CI43556303195/shard4 failed the optional telemetry notice test's old --extra observability expectation after main moved to --all-extras. The complete five-case red module reproduces4pass/1failure. Update only the exact expected command; all eight related modules then pass149cases without skips, with notices, strict installed auditing and negative guards preserved. Hosted replacement and full native acceptance remain due. See the dated native V1 setup document for exact evidence.

## November14 — Inbox native identity verification pending

Partially implemented / Inconclusive; NO-GO. Actual Android setup exposed native button hosts outside their RN card's accessibility subtree. Preserve the failed setup and passive frame/tree observation. Add exact per-notification action identities and fail-closed typed/label/frame checks, with single protocol dispatch. Complete V1 replacement180/180 passes locally; native replacement and full83/platform remain unverified. See `docs/mobile/NATIVE_V1_SETUP_2026-11-14.md` for exact evidence and the earlier failed environment attempt.

## 2026-11-14 — disposable native V1 setup gateway remains unverified

J20/M22, US-MOB-01/02/08 and SOURCE-01/03/04/06: **Partially implemented**;
production verdict **Inconclusive**, complete native release **NO-GO**. Retain the
unacknowledged synthetic bootstrap attempt; separate invalid probes measure403
for its omitted setup route and501 for workspace PUT, while an independent
read-only query finds zero target-tenant rows. Add only the exact API-origin
workspace PUT handler, keeping explicit route admission, marker, normal authority,
body and query/origin guards. Real TLS red/green proof retains seven original
failures; all119 fixture cases and11 route consumers pass with pinned runtimes.
The first ambient-Node child failures remain retained. Owner bootstrap, the
canonical one-row nonbillable entitlement, normal governance and both actual
83-case suites remain due; no role SQL, direct API bypass, expiry extension or
native-pass transfer. Preserve both source4265240f builds and the77-container park.
See [dated scope and evidence](mobile/NATIVE_V1_SETUP_2026-11-14.md).

## 2026-11-14 — complete installed API audit and optional telemetry repair

QG-SEC-004 / NFT-005, J14/M14; candidate **Implemented**, production verdict
**Inconclusive**, native release **NO-GO**. After the separately retained DNS
failure and repair, the expanded152-package audit found the optional telemetry
API1.45.1 advisory GHSA-mf5v-w3w3-f6cg. Update the coherent official1.45.2/0.66b2
cohort and retain the actual nine-case parser red/green proof. Add the omitted
util-http Apache notice with tagged-source/artifact provenance and exact image,
upload-context and deployment-fence checks. Security CI now installs the optional
extra before its unchanged strict audit. Complete related coverage passes112
cases/22subtests without failures/skips; all152 installed Mac distributions pass
dependency validation and strict OSV audit, independently reconciled by unique
canonical name and exact version. No waiver, native pass transfer or production
closure. Preserve every prior failed report. New-source CI/image and both native
suites remain due. See [telemetry evidence](security/otel-security-20261114.md).

## 2026-11-14 — newly published dnspython WKS audit blocker

QG-SEC-004 / NFT-005, J14/M14; candidate **Implemented**, production bug verdict
**Inconclusive**, complete native release **NO-GO**. Exact4ca30702 Security found
CVE-2026-128089 in the locked2.9.0 dependency after a compatible138-package
installation. The official2.9.2 patch is hash/license/provenance verified; the
API floor, targeted lock, image notice and integrity consumers are updated.
Ten bounded parser regressions retain six red assertions on2.9.0 and pass on
2.9.2. Complete scoped parser/notice/shared packaging coverage passes40cases
plus17subtests with no failures/skips; the complete normal-fixture API selection
also passes53cases/17subtests in the actual152-package Mac API installation,
whose dependency validation passes. Preserve unrelated lock records, earlier
notices, the original CI failure and all prior native evidence. Fresh complete
API installed audit/image/CI and both exact-source native suites remain due;
no advisory waiver or transferred native pass. See
[dated scope and evidence](security/dnspython-security-20261114.md).

## 2026-11-13 — foreground native session-expiry recovery remains unverified

J20/M22, US-MOB-01/02/08 and NATIVE-13: **Partially implemented**; bug verdict
**Inconclusive**; complete native release **NO-GO**. The actual c77076 iOS Core
run passed12 calls, left11 unexecuted after foreground session expiry, reconciled
all69 phases and23 closed/absent sessions, and passed postflight. Read-only native
session timestamps prove expired MFA; the gateway403 body/individual timing was
not captured and remains explicitly unmeasured. The root App now receives a
completed-cleanup notification for foreground JSON/byte rejection as well as
restore; only a separate public policy read may recover sign-in. No refresh,
business mutation, MFA expiry or compatibility rule is relaxed. Focused70-case
coverage passes; rebuilt complete Android/iOS acceptance remains required. See
`docs/mobile/NATIVE_SESSION_RECOVERY_2026-11-13.md` for exact evidence, failed
fixture/isolation attempts, unchanged bounds and current publishing dependencies.

## 2026-11-13 — iOS offscreen Files measurement replacement pending

### 2026-11-13 actual iOS Queue/Privacy failures retained

J20/M22, US-MOB-01..08, QUEUE-01/PRIVACY-01: the actual source391 QP attempt
executed both calls and failed their native visibility waits; all sessions,
controls and postflight cleaned up, with0 deletion submissions. Native hierarchy
proved the tall queue wrapper invisible while its typed child controls were
visible. The candidate now checks scoped visible controls, complete ordered row
identities and measured pagination/privacy inputs. A separate read-only native
candidate reached the older second-page task, exact parent and privacy cancel;
130 adjacent regressions pass. Canonical QP credit remains0/2 until fresh full
source/binary/backend/actor/registration acceptance. Implementation Partially
implemented, bug verdict Inconclusive, full native release NO-GO. See
`docs/mobile/NATIVE_IOS_FILES_MEASUREMENT_2026-11-13.md` for exact evidence and
preserved failed attempts; no source-based assumption is reported as measured.


### 2026-11-13 native Files replacement remains incomplete

J20/M22, US-MOB-01..08, FILES-01..17: source391 passed actual iOS Core23,
but its fresh Files attempt passed5 calls, failed FILES-06 and left11 unexecuted.
All14 created sessions closed; all21 provider originals were preserved with zero
owned private copies. The aggregate lifecycle postflight correctly remained
failed. An atomic WDA fact reader now preserves the existing identity, role,
visibility, geometry and timing bounds; the clocked regression and separate
read-only native candidate pass. Implementation Partially implemented, bug
verdict Inconclusive, full native release NO-GO pending rebuilt full acceptance.
See docs/mobile/NATIVE_IOS_FILES_MEASUREMENT_2026-11-13.md for exact artifacts,
original failure retention and the distinction between measured diagnostics and
an unmeasured original transport cause. Android and iOS83-case suites remain due.


J20/M22 / US-MOB-01..08: **Partially implemented / Inconclusive; NO-GO**.
Actual9d79 iOS Core23 passed; full Files17 retained16 passed calls and one
failed FILES-11 call, with complete postflight and session cleanup. Passive
native diagnostics separately measured redundant offscreen polling and a late
read overlapping the next action. The helper now completes one measured
observation before scrolling, preserves all visibility/identity/geometry guards
and original deadlines, and passes unit and actual read-only Simulator candidate
checks. Candidate credit is zero; a new source-bound cold full17 replacement is
required. Current unique9d79 passes are39/83 iOS and36/83 Android, independently.
Google Play version3 remains submitted/In review; Apple documentation review is
pending. See [dated evidence](mobile/NATIVE_IOS_FILES_MEASUREMENT_2026-11-13.md).

## 2026-11-13 — Android Files filename positioning remains under verification

J20/M22 / US-MOB-01..08: **Partially implemented / Partially fixed; NO-GO**.
At source9d79, Android Core23 passed all69 phases, but Files17 retained13
successful calls, three failed calls and one blocked case. The failures occur
before finding the same older baseline filename. Native observation found16
files, then independently revealed that exact row with bounded UiScrollable
positioning; no pagination or network defect is claimed. The Android details
helper now positions the filename before reading it, retaining exact identity,
hash, source-expansion and lost-acknowledgement checks. A before-fix regression
failed; the complete related60-case unit selection passed. A disclosed dirty
host-candidate replay verified the exact row and hash on the unchanged APK and
closed its session, with zero canonical case credit. Fresh complete native and
store verification remains due. The earlier route-preparation failure, all
failed case reports and the incomplete pagination hypothesis are retained.
See [dated evidence and store dependencies](mobile/NATIVE_FILES_FILENAME_POSITION_2026-11-13.md).

## 2026-11-12 — hosted timeout repair and static-analysis follow-up

J20/M22 release remains **Inconclusive; NO-GO**. Hosted shard3/32 now passes
in5 minutes48 seconds under the same12-minute limit. Three CodeQL test findings
are addressed by moving the deliberate clone interruption into a helper;
all identity, absence, recovery and original-source assertions remain. The
complete10-case module passed on actual PostgreSQL in72.046 seconds/all30 phases,
with source parity and complete database cleanup verified. Fresh CodeQL analysis
and alert verdict, full CI and remaining native/store acceptance stay open.
See [dated proof](mobile/CI_DATED_PROTOCOL_SETUP_2026-11-12.md).

## 2026-11-12 — dated PostgreSQL setup verification

J20/M22 release verification remains **Inconclusive; NO-GO**. CI shard3/32
exceeded its unchanged12-minute budget;41/127 completed cases do not prove green.
The two repeated historical setup paths now clone separately built, immutable
dated templates into a fresh database per test. Historical boundaries, native
DDL and race assertions remain unchanged. All145 cases across the three changed
modules passed on actual PostgreSQL (435 passing phases,261.903 seconds), with
fixture/source database absence and original server/database inventory verified.
The first failed catalogue-ID oracle and original canceled CI artifact remain.
The separate20-command logout source gate passed. Full new CI, native suites,
distribution packages and both store submissions remain open; no native case
credit comes from these database tests. See [dated proof](mobile/CI_DATED_PROTOCOL_SETUP_2026-11-12.md).

## 2026-11-12 — native completion cleanup remains open

J20/M22, US-MOB-01 through US-MOB-08: **Partially implemented; Inconclusive;
release NO-GO**. Actual c8dd Android Queue passed all phases; Privacy setup/call
passed but final teardown exceeded the unchanged480-second suite budget.
The narrow Android sweep correction passed70 protocol cases and an actual-app
logout in6.124 seconds, with one204, private controls cleared and session deleted.
This focused proof earns no full-suite credit. Original failed reports and
unknown original cleanup acknowledgements remain preserved and independently
reconciled. Main CI was canceled at PostgreSQL shard3/32's12-minute limit:
41/127 complete cases is incomplete, despite green source/security/CodeQL gates.
Neither store is submitted. See [dated proof](mobile/NATIVE_QP_CLEANUP_2026-11-12.md).

## 2026-11-12 — native Matter marker and complete rejection diagnostics

J20/M22 and US-MOB-01 through US-MOB-08 remain **Partially implemented;
release NO-GO; unmeasured original causes Inconclusive**. Both actual407c QA
builds and its complete source gate passed. Queue advanced through detail,
filters, pagination and stale restoration, then waited for a nonexistent Matter
marker. A corrected double reproduces it and an actual native diagnostic proves
the real marker and exact Matter code. The full run still credits zero cases;
Privacy stopped at the failed gateway counter. The candidate preserves normal
auth refresh, adds bounded secret-free rejection evidence and batches the same
native row facts without weaker guards or longer budgets. See [evidence and
remaining gates](mobile/NATIVE_QUEUE_MARKER_2026-11-12.md).

## 2026-11-12 — native Queue terminal publication and auth lease preparation

J20/M22 and US-MOB-01 through US-MOB-08 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Both actual718e QA builds passed.
Android PRIVACY-01 passed completely and is independently reconciled as one
case; QUEUE-01 failed awaiting detail, with paired cleanup and passed postflight.
Later read-only geometry did not reproduce clipping. Three regressions reproduce
an independent controller publication race; the candidate releases the completed
read lease before publishing without invalidating its first callbacks or a
successor lease. Hash-bound pre-registration auth retains original observations
and verifies the exact runtime transition without extending budgets. All57
Queue/Privacy Node cases pass; full source/native replacement remains required.
See [evidence and remaining gates](mobile/NATIVE_QUEUE_PUBLICATION_2026-11-12.md).

## 2026-11-12 — disposable native attempt claim isolation

J20/M22 and US-MOB-01 through US-MOB-08 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Actual9d Android/iOS Simulator builds
passed. Both Android Queue/Privacy calls failed; all setup/teardown pairs ran,
and postflight rejected an incomplete gateway ledger. A retained older QA claim
reproduces the Privacy admission collision. Candidate run-scoped durable claims
preserve same-run replay refusal across all three profiles without deleting old
evidence. A focused unchanged-build Queue diagnostic passed but does not explain
or erase the full-run failure; opt-in rank/digest diagnostics preserve every
native assertion and deadline. See [exact evidence and open gates](mobile/NATIVE_RUN_CLAIMS_2026-11-12.md).

## 2026-11-12 — native Queue cursor evidence and restoration

J20/M22, US-MOB-07/08 and QUEUE-01/PRIVACY-01 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Actual b09f2523 Android and iOS
Simulator builds passed. Android's new initial sign-in setup passed, but the
complete Queue/Privacy run failed later: zero complete cases, Privacy suppressed
after failed cleanup. The retained journal proves one native stale409 and no
privacy POST, with closed authority. A serving-API probe reproduces why comparing
independently encrypted cursor bytes is invalid. The candidate binds the actual
native response/request digests and explicitly restores one acknowledged test
change on failure without replaying an unknown mutation. Candidate modules pass
49 Node and28 Python cases; full source/native replacement gates remain open.
See [dated evidence and limits](mobile/NATIVE_QUEUE_CURSOR_2026-11-12.md).

## 2026-11-12 — initial native consent visibility

J20/M22, US-MOB-01/02 and MOB-01/02 remain **Partially implemented; release
NO-GO**. Actual 288b2504 Android and iOS Simulator builds succeeded. The complete
replacement Queue/Privacy attempt stopped in first sign-in setup: both calls
were unexecuted, with zero native case credit. Reports remain under
`native-release-20261111-ZzEIol4V/qp-288b-android-01/` outside Git. Normal login
returned200; no privacy request or anchor PATCH was sent, and the run authority
closed. These facts do not pass either native case or verify the journal race.

A separate passive post-failure observation found the consent page with the
keyboard still open and no visible Connect control. One normal Android Back
revealed the enabled initial Connect button, without an authorization submit;
retain `post-failed-initial-connect-keyboard-01/{before,after,result}.json` in
that cache. This is the reproduced post-failure state, not an original failure
screenshot or a measured network diagnosis.

The candidate focuses the initial button only when current verified consent
renders it enabled, as well as when it remounts after MFA. The existing current
query/epoch, MFA, expiry, explicit-consent and no-replay fences remain unchanged.
The complete component module first retained34passes/1focus failure, then
passed35/35, including delayed initial identity and late-MFA focus preservation.
A prior CLI startup failure selected an absent Vitest project and executed no
cases; it remains separate. Native and deployed-production acceptance are still
open, so the bug verdict remains **Inconclusive** and no store submission is
claimed.

## 2026-11-12 — native Queue/Privacy follow-up

J20/M22, US-MOB-01/02/07/08 and QUEUE-01/PRIVACY-01 remain
**Partially implemented; release NO-GO**. Exact a82ded25 Android acceptance
completed Core23 and Files17 (40/83 cases, 120 unique passing phases). Hosted
CI completed successfully, including the canonical browser union (753 passes,
21 existing reviewed skips); browser passes are separate from native acceptance.
The complete two-case Queue/Privacy run failed both calls and privacy teardown.
Its original reports and gateway journal are retained under
`native-release-20261111-ZzEIol4V/qp-a82d-android-01/` outside Git.

Privacy actor switching and teardown looked for the account header without
scrolling after the receipt assertions had moved it offscreen. The candidate
restores that exact header with bounded upward scrolling before checking the
same principal and dispatching one acknowledged sign-out. No identity or logout
assertion is removed. A separate real-descriptor regression reproduces concurrent
append/close races in the shared native/control journal; one lease now covers
metadata validation, append, fsync, metadata reconciliation and close. The
original Queue refusal has no retained exception detail, so that race remains a
source-based hypothesis for the original dated failure, not measured causality.
Original deadlines, operation limits, unknown-outcome fences and inventories
remain unchanged. The focused scrolled-account logout also passed on the actual a82ded25 APK
(`candidate-privacy-logout-native-01/result.json` in that retained cache), with
normal logout204, no private credential read and a closed Appium session. This
one focused check does not pass the two-case inventory. Fresh complete native
replay, iOS and distribution remain open;
no release AAB, review submission or publication is established by these fixes.

# Strict Bug Task List - 2026-04-22

## November15: Installer Consumer And Original Draft Proof Follow-up

Complete331 deployment-hardening acceptance passed all397cases/1191phases,
including the strict finite builder-only closure checks. Its separate shared
fixture module retained104passes/one journal-read error: response bytes arrived
before the handler's finally block published the journal. Keep that combined
run failed. Synchronize only the test fixture with actual handler completion
inside the existing three-second budget, and regress delayed cleanup plus
missing completion with one transport attempt. Do not reorder the production
gateway, retry a mutation, or call this test race a production workflow failure.
The replacement full module, current CI/Docker and deployed proof remain open.

Candidate2a723774's fresh CI exposed two further integration omissions before
release: the new guard narrowed canonical Draft.matter_id from nullable to
non-null in TypeScript, and its VM unit read two helpers omitted from the web
builder COPY/upload closure. Web typecheck failed before Vitest/build, while
the Mobile source harness independently rejected both missing COPY inputs.
These are our verification-code defects, not new application/provider failures.
Accept the canonical input type while retaining the exact runtime identity
rejection; add both builder-only paths and their finite upload regression.
The failed2a results remain failed. Do not certify the next source from2a's
passing sibling jobs or promote a local missing-Expo-dependency refusal to a
successful native-source test.

C93's full shared105-case Python consumer exposed another exact expected-set
omission for the older AST input (104P/1F); local positive subsets did not cover
that consumer. Full21 refused before its canonical driver started, not a Docker
application failure or pass. Align that finite set and its omission negatives,
and cover all four admitted builder inputs in the deployment dirty-source fence
with native-Git regression cases. No test-tree widening or dirty build is allowed.

The completed2a-tree Linux component collected904cases with complete native
setup/call/teardown and unchanged-source seals. All11 prior failures and the
new import-isolation guard passed; the whole component still failed five cases.
One actual JS-to-Python bridge showed generic pre-disk JSON redaction dropping
the new receipt; four native privacy/config checks lacked the real Playwright
CLI in the isolated tools closure. These were separately diagnosed, not assumed
to share a cause. The strict reporter repair now passes42/42 native JS cases
and a real Playwright1.60 runtime receipt through both annotation channels,
JSON, JUnit, progress and Python validation. The actual three-package tool
closure is staged separately; no fake CLI, browser download or provider call.
Nullable repair:18pureunits/29existingDOMunits pass; Web/E2eTSC both exit0.
Parent's three finite COPY/upload regressions pass, including the older computed
AST input and its diagnostic dependency. Full native SDK working-tree check
retains two60-second SDK timeouts and one corrected bad direct-read assertion;
it is not a whole upload pass. Full final CI/Docker and deployed proof remain open.

PR621 remains unshipped. The complete offline seven-module consumer run on the
held test snapshot executed 537 cases: 526 passed and 11 failed, with no skips.
Seven failures lacked real Node in that test-only image; two namespace-negative
fixtures did not establish a distinguishable directory metadata change; two
native ASGI cases exceeded the original 45-second startup/10-second shutdown
budgets after a helper import pulled in application construction. Preserve all
structured failures and reconcile the corrected replay, not just progress text.
The successor tools image adds official pinned Node22.23.4; source repairs are
test-only and keep those budgets and the production verifier unchanged.

Fresh marked read-only production observations at12:57 and12:59UTC retain Draft
3e81e0ec-e193-4be1-9f3f-b5fee1dcb4f5, current version
cc114a40-7bb5-422d-9499-988b69c0f4d4, on API34ce599d. Independent Node and
WebCrypto UTF-8 body hashing agree at
71cf6b959c63e107c46d84b93e736ed8f98418e95fbbf892dd6614490bf1f074.
The earlier7e83 value was labelled source_fingerprint, not body_sha256. Its
derivation must be reconciled before original-record proof admission. No source
body, credential, PDF export, or original-record mutation was retained/performed.
Pending fixes also retain a typed safe original-Draft receipt and tracked-source
cleanliness checks; none of this is a production PDF or whole-release pass.

## November15: Async Fixture Consumer Verification Miss

This was our integration defect, not a product/provider outage or a reason to
raise a timeout. Candidate64432's full hosted frontend executed all310files:
3134actual=3099passed/35failed plus one unhandled asynchronous rejection.
The new142helper units passed while three existing declaration-extracting VM
harnesses still injected spawnSync. Their extracted source now needed
runLocalPythonFixture; IP13 also retained synchronous throw assertions and a
void return type. TypeScript and the new helper-only tests could not catch the
missing free binding inside transpiled VM strings. This regression entered
November15; it does not explain every earlier day of the release delay.

Repair all three harnesses under their actual async contract, preserve every
original boundary/role/identity/cleanup assertion, and cover deferred success,
rejection and nonzero runner outcomes. Independent adjacent audit inventories
seven AST/extraction files/four VM consumers/seven execution sites and finds
no additional concrete affected consumer. Agent red replay reproduced all35
failures; replacement83cases include all74originals and9new regressions,
all passed. These are component results, not full-frontend or production proof.
Complete frontend coverage/typecheck/build must run before the replacement
long Docker gate; fresh hosted/current-main/deployed acceptance remain required.

Local full18 completed naturally, exit1/source_unchanged/evidence_complete,
before application builds or PG/browser execution. Its separate blocker was
actual Docker free space61347078144bytes below68719476736required. Complete
790-case collection was not execution. A guarded attempt to stop an obsolete
installer refused after its phase advanced; no process was stopped. Keep the
storage refusal, all35CI failures and the unhandled rejection separately.
Owner-authorized cleanup removes only freshly reference-checked historical
local CaseOps web images; no containers, volumes, databases, shared build
caches, other projects or native/MacBook work may be removed.

## November14: Secondary IP References Regressed Primary Desktop Visibility

PR621 candidatecb2fb4b1's hosted desktop job132473139959 completed727cases:
705P/20explicitS/2F/0retry. The two full native errorcontexts establish Registry
layout regressions: BUG012's Madrid pointer has viewport ratio0.1875 after the
notice is scrolled, and B4ADJ12's IdentifierType has ratio0 after selecting its
legal record. Phone passes do not disprove this: that adjacent phone journey
explicitly scrolls its control. This is our placement/integration miss, not a
provider outage, authorization defect, collection615 failure or download613.

The new optional reference panel was placed above Docket scope, adding height
before the established operational controls. Move it below the entire Registry
workflow and below the patent index's primary content; retain compact header
access, internal return navigation, unsaved search/selection state, source
content/format/hash, referrer protection and read guards. Preserve the original
desktop viewport assertions, replay both complete dated files/phone counterparts,
and add boundary-width/navigation coverage. Test official external links and
internal returns as distinct contracts. No Madrid notice rewrite or viewport
threshold/timeout relaxation is the repair.

Parent preserved completed519PG cases and the incomplete next group, stopped
only its exact-owned full15 tree/containers, retained all evidence/data and
recorded full15 as INCOMPLETE. New source must receive fresh built browser
acceptance including the original failing files, complete CI/fullDocker and
production replay. Source edits or the earlier focused20/phone62P do not close
these failures or certify a production release. Verification is pending.

## November14: Native Harness Found A Missing Shared Builder Input

At b3af, hosted Mobile source43587483399/job132424989570 retains1569native
cases=1564P/3explicitS/2F. Both failures are the shared root-build closure:
canonical-api-validators.ts was transitively imported by the colocated web
assurance but absent from explicit Docker COPY. This is our propagation miss,
not a native-device defect. Add exactly that helper to builder COPY, both
finite ignore admissions and native upload inputs; keep it out of the runner.
Existing source-trigger/fingerprint scopes already cover tests/e2e/support;
no mobile/MacBook code or approval/broad allowlist change is needed. Add a
direct regression and rerun actual native upload/canaries and shared harness.
The original short CLI log lookup only returned 'run still in progress'; the
actual complete job log was subsequently retained through its exact API endpoint.
No full CI/Docker/production success is inferred from this repair.

Actual replacement component: all10native SDK upload/positive-negative canary
cases pass in49.348s, including the new builder-only helper check; required
operator/licence paths remain72 (this builder input is not a new licence).
Direct local shared-native module initialization stops before cases because
@expo/config is absent; that setup failure is not a product reproduction or
permission to edit/install into MacBook code. Hosted full harness is required.

The same b3af CI Web job132425062786 retains2991frontend cases=2990P/1F in
436.16s. The new real external-library worker failed, but its native JSON stayed
in ephemeral /tmp so the exact inner errors are unavailable here. The web job
also omitted browser provisioning needed by that new browser test. Add the
existing pinned Playwright Chromium install before coverage under unchanged
trust settings and retain complete synthetic native JSON/stderr as an exact
artifact; do not declare the missing browser to be an independently reproduced
inner error. Local final13loader assertions/three modules pass with four actual
native worker cases, and two new API workflow/retention checks pass. All
15/20second child/test limits and full coverage thresholds remain unchanged.

## November14: Integrated Collection615 Failure Retained

Worker-safe canonical/external loaders have real native validation, ZIP, QR and
axe-worker proof, but integrated App790cold collection still times out at the
unchanged15s budget. Selected production176passes its8s budget at7.519s. Source
ab9c remains unshipped. The later45s-profiled App completion is diagnostic only;
an experimental source-read/heap adjustment also fails and is not retained.
No static inventory, filtered tests, warmed-cache pass or raised deadline is
used as closure. Keep615open. Urgent production acceptance uses the complete
exact-source CI/frontend gates, fresh built20workflows and unchanged full
canonical Docker/production inventories, not a false Windows-preflight pass.

## November14: Independent Review Found Two Additional Drafting Defects

Static review of49c identified false type findings for valid section-first/
full-name citations and repeated generic findings hiding a distinct template
blocker. Actual new red41cases reproduce17failures/24passes, including HTTP
manual edit/reload; evidence draft621-review-red-execute-01 remains retained.
The bounded repair recognizes equivalent citations for all three affected
templates while retaining wrong-law/number negatives. Group repeated diagnoses
with occurrence counts and allocate bounded message space without slicing away
distinct finding codes; impossible future code inventories refuse persistence.
No legal mapping, approval, source, citation or provider fence is relaxed.
Expanded61case component passed before final strict-zip/lint formatting. Final
eight-module replacement now passes336cases/all1008phases,0fail/skip, in333.58s;
whole-API Ruff passes. Evidence draft621-final-collect/execute-01 binds exact
runtime/test bytes. The expanded existing two browser journeys remain unexecuted.
The prior274case API pass predates this review repair and is not later-source
certification. Full CI/Docker/main/deployed replay still gate PR621.

## November14: Draft Quality And Official IP Source Acceptance

The owner's resumed immediate-patch request is under active PR621 ownership.
Candidate drafting defects are concrete: first-line-only authority summaries
drop later reasoning (whitespace-only summaries can raise IndexError), existing
document-type validators were not passed the actual template on generation or
manual edit, and a full model summary can conceal deterministic findings at the
1200-character limit. Preserve the original budgets, actual validators, stable
finding codes and citation/review/ACL/source/lifecycle fences. Local deterministic
tests are component proof, not a real-model legal-quality benchmark.

Official IP India references are a bounded, dated addition under existing IP
ownership: actual Form 2 fields and Rule 13 guidance, exact official URLs and
reviewed PDF hash. Seven references do not constitute a live register adapter,
complete source corpus or completed filing. Production register CAPTCHA/OTP and
provider/licensing gates remain untouched. Both additions require discovered
desktop/phone journeys and exact-serving acceptance before a fixed claim.

Cold collection615 remains open: a worker-safe canonical schema loader removed
unnecessary eager work and preserved784App/172selected-production identities,
but its final fresh-cache15second App run still timed out. The earlier passing
quiet measurements do not erase that failure. Broader measured work reduction,
actual worker proof and unchanged15/8second constructors remain required.

## November14: PR621 Lint And Governance Consumer Repairs

The owner's immediate-patch request resumes621 and adds AI drafting-quality
and official IP India search/source-format acceptance. These do not authorize
invented legal material, paid automated probes, native/MacBook edits or waived
release gates. Draft quality is not established by font rendering alone.

At fec37f677, CI43578433184 fails15Ruff diagnostics in the new Teams PG module
and one backend shard10case: governance still asserts14reviewed fonts although
the manifest now has18. Fix fixture registration via an explicit source-module
binding (same decorated fixture), format that new module, and update the exact
governance count/name to18. All original positive/negative governance controls
remain. Whole API Ruff now passes;94focused cases pass with282phases/0F/0S;
all four intended modules were collected/executed. PG discovery remains44cases,
not execution of the reformatted file. Evidence: primary outputs/bugs5-20261111/
ci621-components-*. Prior failed hosted/local results remain retained. Fresh
complete CI and full local/release/production acceptance remain required.

## November14: Follow-Up Upload Inventory Count Reconciled

Draft PR621/3e9c15efb first failed its Native Cloud Build web-upload gate. Local
unchanged reproduction confirms all9cases stopped in setUp at72required paths
versus stale71, before traversal. The new Noto Sans public notice was already
admitted by both upload contexts; this was a missed exact-count consumer, not
a missing asset or reason to broaden either allowlist. Correct only71to72.
All9native gcloud discovery tests then pass locally, including every positive
input and secret/sibling/parent-pruning negative canary. Evidence:
outputs/bugs5-20261111/upload-context-followup-01/before.log and after.log.
Keep the hosted failed run43578082898 and require fresh green CI; no claim
that these9checks are whole release or new production acceptance.

## November14: B5-001 U+2011 Candidate, Focused Native147 Passed

**Inconclusive for the original production fix; unshipped candidate.** J07/M06,
US-017/018/021, FT-025..032, MOD-TS-008/012 own the draft-export defect;
J06/M05 are upstream bench-intelligence context, not the export owner.
The parent-provided exact34ce Linux-image diagnostic
`outputs/bugs5-20261111/prod-draft-linux-render-07.json` records U+2011 with
no fallback and422 at draft_pdf_export.py:292. Original private bytes were not
retained and this worker did not access the original draft or production.

Isolated `codex/bugs5-pdf-punctuation-20261114` adds four unmodified Noto Sans
2.008 faces from the existing official ffebf8c1 commit. Git blobs, SHA256,
static TrueType headers, U+2011 nonzero glyphs, genuine R/B/I/BI flags and
fsType=0 were inspected before asset creation. The same upstream LICENSE is
byte-identical to the retained OFL. Existing14assets remain unchanged;18total
assets and the revised manifest/NOTICE are pinned. Exact Latin style fallback
precedes only the existing Indic upright-italic exception; unsupported text
still fails closed without rewriting. Focused native/extraction/style/tamper
and synthetic finalized-two-citation draft regressions are retained.

The initial independent asset review was UNTESTED. Parent then completed a
fresh Windows native run on the exact candidate buffers:147cases/all441phases
passed,0skip/fail. Collection/execution IDs, completion and source hashes agree
in outputs/bugs5-20261111/pdf-punctuation-source-native-01. This selects four
pure modules plus named pure Draft cases, not the unexecuted HTTP Draft case,
fresh built-image proof, full Docker or production acceptance. No original
private draft bytes were retained or modified.

Parent reconciled the public NotoSans2.008 attribution with the existing exact
OFL bytes,18font metadata entries,11components/14notices, finite web upload
inventory and public Playwright assertions. The production-only Draft helper
also now admits its exact Matter drafting-data GET dependency, while blocking
all writes, missing markers and other-record reads. Both intended frontend
modules executed51/51cases,0fail/skip; web and E2E typechecks passed in the
isolated web-only install. Separate offline Linux source-overlay proof15/15
passes all core styles, two synthetic Draft profiles and unsupported emoji
refusal. Those component results are not a fresh image or browser journey.
Original-record desktop/phone replay, full required gates and a new protected
release remain open. No main advance or deployment.
Review sidecar: `outputs/bugs5-20261111/B5-PDF-FONT-REPAIR-2026-11-14.md`.

## November14: Teams Focused Proof Passed, Production Closure Still Open

The isolated candidate now has51pure/SQLite cases passed with153retained
setup/call/teardown phases and44PostgreSQL cases passed with132phases, no skips
or failures. The complete collected IDs match execution and native XML.
The PostgreSQL run retains45paired database create-intent/ack records; each
HTTP template starts from template0, never the application database. Six
10,000-docket unused-team mutations stay within40SQL statements, with no role
table reads or docket hydration. Historical/future grants and walls, all three
snapshot checkpoints, concurrent dependency writers and unfiltered global
scoping controls pass. Nonempty-team scale remains open.

Attempt06 stopped all44cases in setup at the Windows ownership-journal guard.
Its failure is preserved. Legacy named-path ctime and descriptor change time
disagreed after append; the repair compares Windows birth time while retaining
inode/size/mtime/ownership/namespace checks and POSIX ctime. Repeated durable
appends and existing hardlink/oversize/short-write/zero-write/parent-swap/lost-ACK
controls pass. Earlier owned launcher preparation failures01-05 remain retained,
not product reproductions. Evidence is in teams-native-execute-02 and
teams-postgres-focused-07 under the primary Workbook5 evidence root.

Verdict remains **Inconclusive** for the unshipped repair. Exact34ce production
removal504 remains a failed result. Fresh image/full Docker/browser/CI/protected
release and exact-production replay are still required; no timeout, retry,
provider, ACL or lifecycle fence was weakened. MacBook work is untouched.

## November14: Teams Zero-Dependency Candidate, UNTESTED

J14/M13/US-040, FT-059/061, NFT-001, SEC-002/003/004. Exact34ce API00525-x6m
had a 120-second removal504 and later recovered without restart; the supplied
10,195 visible TM count is not an operational-role count. In b5-team only,
add three tenant-qualified EXISTS probes over Matter.team_id, grant.team_id
and wall.excluded_team_id. Every historical/future row counts. Only zero
dependencies bypass the tenant IP scan; all three snapshot checkpoints
recheck, any dependency retains the original full role/parent/ACL fence,
and global scoping remains unfiltered. Eight sync-DB Teams routes now use def.

Verdict: **Inconclusive / UNTESTED**. Source-declared candidates are24 unit/
in-process HTTP, one real-app SQLite/TestClient HTTP and44 PostgreSQL cases,
including the retained15. The added SQLite case uses the same lifespan portal,
real auth/team/removal and a1-second build GET before its bounded gate releases.
No collection,
tests, DB, Docker, build, install, network, commit, push or deploy ran. New
negative-EXISTS plan assertions retain actual EXPLAIN/buffer evidence only when
executed; no zero-I/O or production latency result exists. Nonempty-team N+1,
raw role/coverage-history bounds and bulk durable ACL work remain explicitly
open, as do global-scoping scale and exact-release browser acceptance. The
frozen parent's fullDocker11 and operational evidence are not modified.

## November14: Workflow Consumer Missed; Current CI Failed

CI43527128891 at e2e0 has17512API cases:13385P/4126S/1F. The sole failure
is the October21 FastEmbed wheel test's exact Security sync-command expectation,
still core-only after the intentional all-extras audit change. Preserve every
strict installed-metadata/no-ignore assertion and add --all-extras to the exact
expected command. This is our missed adjacent consumer, not a provider outage.
Hosted4108PG/55OTEL pass separately; App artifacts absent, whole CI failed.
Full10 deliberately interrupted at195 complete-phase passes of4108, no native
session completion or browser acceptance; retain all raw evidence. Replacement
whole hosted CI must pass before the next canonical local Docker run. No deploy.
Expanded ten-module Linux focused run completed363cases/all1089phases:361P,
two environment failures (minimal API image lacks git; isolated child cannot
import the appended pytest). Both exact cases then pass on native Windows,
all six phases. Retain both environments and the earlier missing-temp-parent
setup failure separately; do not call this one all-pass363-case execution.

## November14: Complete Security-Family Repair, Replacement Still Required

PR620/f0db full preflight20 passes2954frontend/304files and14/14built-browser
journeys, but current hosted APIshard4 has1826actual=1460P/365S/1F. Its sole
failure is the adjacent October26 exact-cohort test still expecting1.45.1/
0.66b1 after the patched runtime moved to1.45.2/0.66b2. Update only that strict
expected cohort, retaining all manifest/lock/wheel/installed-version assertions.
All five security-family modules now reconcile110unique Linux cases/330passed
phases,0S/0F, on built f0db core libraries plus existing optional/dev libraries,
network disabled and source unchanged. This is focused proof, not a new image
or full release. Full09 deliberately interrupted after collection, before
native execution groups; all evidence retained, no acceptance claim. Newhead
CI/preflight/full10/exact production replay and final Excel remain required.

## November14: Workbook5 Docker Passed; New Dependency Security Stop

Full08/40b completed4108native passes/all12324phases and784browser cases:
770P/14explicitS/0F/0retry, all14new/retained target cases passed. Independent
collection, progress, XML, artifact and source checks pass. PR614 mergedf6656bc1
at the exact same tree. Old full07 failures remain retained as failures.

Main Security43504920237 now fails dnspython2.9.0/CVE-2026-128089. Its global
feed publication wasNovember13 20:19UTC during browser acceptance, but upstream
disclosure wasNovember4 and the patched package was uploadedNovember3. The
earlier passing audit did not prove maintainer advisories were absent.
Safe WKS boundary regressions establish three missing rejections (text service,
direct bitmap and wire bitmap) on2.9.0, with six positive/negative controls
passing. Repair only the official2.9.2 dependency and corresponding provenance,
notices and floors. Replacement gates/deployed bytes are still unverified.
No new bug fixed verdict or provider/legal/native-app certification is claimed.

Focused Linux replacement42cases=40P/2optional-observabilityS/0F,126phases,
with the exact official2.9.2 wheel and unchanged source; not a built image or
whole release. Windows new9WKS cases pass. Prior broader Windows35P/5F/2S
provenance-helper/platform/cache-link failures remain retained, not suppressed.
Strict core-installed metadata audit and dependency check pass. Full release gates
remain pending; neither old full08 nor these components certify production.

All-extras audit163 exposes optional opentelemetry-api1.45.1/CVE-2026-126360,
fixed1.45.2. Keep observability disabled, update its compatible cohort, extend
strict CI audit to all supported extras and regress the real traceparent parser
plus valid-context preservation. Original positive core audit and expanded
negative audit stay distinct. Safe 513-character baseline55=45P/10F on1.45.1;
patched real-parser/workflow/floor suite69P on1.45.2, complete native journals.
Fresh strict all-extras163-package audit reports0known vulnerabilities. These
are focused results, not replacement full Docker or production certification.

## November 12 Native MFA continuation focus

**Inconclusive; native replacement and production verification pending.**
J20/M22, US-MOB-01/02, MOB-01/02. Actual installed Android build b260802d
completed NATIVE-01..20; NATIVE-21 setup failed finding Connect after the
verified-code notice, NATIVE-22 setup failed, and NATIVE-23 was blocked.
The original 69-phase report is retained under
`native-release-20261111-ZzEIol4V/canonical-b260/core-full-01/current-full/core-reports/2026-11-12T02-59-30-888Z-android-2527f2a1`.
Later bounded public-landmark observations found the verified notice with no
accessible Connect button while the keyboard was reported open; one normal
Back exposed the enabled button. These are post-failure observations, not the
original failure frame or proof of its exact cause.

The candidate focuses the newly mounted Connect button only after successful
MFA and pending work have ended. It neither grants consent automatically nor
replays authorization. The existing complete 33-case NativeSignIn component
module first failed the added focus assertion (32 passed/1 failed), then passed
33/33 with the candidate. Retained logs: `native-mfa-focus-original-unit-02.log`
and `native-mfa-focus-candidate-unit-01.log` in the same private release cache.
This proves DOM focus, not Firefox keyboard behavior, native acceptance or a
store release. Preserve the original deadlines and independently replay both
platforms; the complete 83 cases per platform and distribution remain open.

## November13: Full07 Capture Refusals And Native Runtime Isolation

NFT-005 / J14-M14 release verification; product workflows keep their existing
Workbook5 ownership. Full07/48ab completed4108actual=4106P/2callF/0S/0retry,
all12324phases retained. Both failures are unchanged readthrough evidence
guards, at prewrite namespace and compound final comparison. Historical exact
metadata/predicate was not recorded; no common historical cause is invented.
All784browser cases stayed gated. NO-GO; no merge/deploy or fixed verdict.

Frozen controlled probes reproduce shared-Temp sibling mtime/ctime refusal at
both boundaries; isolated storage passes the same complete guard with unrelated
Temp/scratch activity. Earlier observer-version01 evidence is preserved with
its provenance limitation, not upgraded to frozen acceptance. Canonical source
now requires an explicit private physical runtime parent outside Temp/sync/
source/evidence. The wrapper uses the current-user LocalApplicationData default;
claims bind owner/identity/nonce, and cleanup removes only the exact owned
workspace after retention. All original evidence timestamps/identities/binary/
hash/fsync checks, SQL budgets and four-layout matrix remain unchanged.

Review corrected native OWNER RIGHTS compatibility and caller-controlled ACL
probe routing. Native Windows discovery plus minimal environment, exact current
SID/protected DACL and negative ownership/alias/cleanup tests are source-bound.
Windows focused100=93P/7explicitS; Linux standalone runner91=83P/8WindowsS.
Independent raw phase/XML reconciliation proves all91runner identities have a
pass on an applicable platform, plus9Windows wrapper passes (both shell guards).
This is complementary component evidence only, not full Docker/CI/production.
Ambient Temp/cache and offline binaries remain unchanged; app/MacBook untouched.
Require fresh complete replacement Docker, green CI/main and exact live replay.

## November13 (IST): Comparison And Tooling Evidence Correction

CF focusedPN02 passes127cases/all381phases,0F/0S, including the full61-case
migration module and original scale/successor cases. Source seals match; owned
resources retired. This supersedes the earlier SQLite fixture's unexecuted
repair status, not full Docker or production acceptance.

Hosted7b PostgreSQL4108=4107P/1F exposes an invalid missing-version historical
work lower bound. Keep all12 populated legacy10002-row witnesses and current
query budgets/ACL/source/lifecycle/404 checks; bind the3 expected-empty profiles
by stage/mode/cardinality and prove execution/results without demanding a scan.
Execute current budgets before old comparisons. This test correction is source
only until replacement execution; retain hosted failure and unreached checks.

Local Windows tooling04 remains FAILED:452=356P/95F/1skip (Ubuntu-only inventory
misapplied locally), npm57=53P/3deadlineF/1POSIXskip, both PS13-field suites pass.
Short TMP did not cure genuine npm deadlines. Retain all full errors; no budget,
permission or namespace waiver and no app/Mac source/dependency changes. The
canonical hosted Windows installed72 and Linux source gates are separate.
Local workstation performance remains open in issue619; no repair is claimed.
Independent inspection of all95 found a shared fixture cleanup contamination.
Test-only absent/present descriptor restoration now has a new regression;
fresh Windows owner/cleanup/same-inode chain3P/0F/0S, original runtime refusal
unchanged. This does not clear the wrong-platform full run or issue619.
See BUGS5 triage and the dated sidecar for exact failures and scope.

## November 12 Disclosure Hydration Reopening: Issue616

**November24, recorded by Sanjeev Kumar: Properly fixed for the reported
stale-statistics disclosure hydration on main 609914f5a; the index-after-cohort
acceptance is pending hosted CI.** The original failing scale test passes on a
local pgvector pg17. The stale53 disclosure and application tests now also build
the identity index after the 10,000-row cohort and run adverse joins. Details,
local results and the 5 s old-shape-control timing caveat are in
STRICT_ENTERPRISE_GAP_TASKLIST.md under PERF-PATENT-2026-11-12. The entries
below are historical.

Later7949 API11 fails three SQLite setup paths before chain assertions because
the reused PG fixture opens plain Session. Correct the fixture to use the
canonical CaseOpsSession plus enforced foreign keys, retain plain-Session
rejection and every original survivor/catalog/privacy check, and replay the
whole61-case module. Hosted native original rollback case already passes in
7949PG11; no full release or later-source acceptance follows from that subset.

J14/M14 shared-CI integration is also pending: owner approved repairing only
shared Windows trust/setup tooling after actual pre-audit ACL/timeout failures.
CI-only literal pinned-archive hardening and shared unchanged absolute budgets
have12declared new tests, including native Windows proof, not execution passes.
Keep default readers/owner/hash/namespace/TLS guards strict; app/MacBook source
and dependencies unchanged. Full regression/green CI/production remain required.

F8's hosted original42plan scale component now passes (six disclosure modes
501work/400blocks), but actual PG8 proves an unreleased partial-catalog rollback
defect. A deeper downgrade removes both support indexes before a historical
refusal. New source preflights the entire destination before concurrent DDL;
61declaredmigration cases/18PG include six chain-refusal controls and both
direct/relative parent rollback. Compiled projection and stale current-head
test expectations are corrected without dropping catalog/privacy assertions.
Execution/fullCI/fullDocker/production remain incomplete; Not fixed/NO-GO.

Current status remains Not fixed/NO-GO. Complete3d PG result is4078P/10callF
of4088, all12264phases; nine family physical failures and one adjacent
application scan failure. The current UNEXECUTED exact-array equality/index
candidate preserves all data/security boundaries and declares82physical plan
profiles plus migration interruption/conflict/replay/downgrade and health
coverage. The intermediate lower-only range was withdrawn before execution.
Static review/lint/governance generation is not PostgreSQL or release proof.

The complete-key two-sided candidate3d8152 is also Not fixed: hosted PG4's
original scale case fails with1000702work/59900blocks in six actual first/
cursor custom/generic/auto plans. Preserve all42plans; source/lint review did
not predict bounded executor work. The withdrawn intermediate lower-only seek
kept literal LIMIT1 plus exact outer identity/cardinality and all successor
negative cases. Its replacement must prove both rejected shapes physically red
and its own original-budget plan inventory green before any fixed claim.

**Not fixed on candidate2b7; release NO-GO.** FullDocker06's retained real
PostgreSQL call failure charges1,000,701 total work and59,900blocks on both
custom/generic first-page disclosure hydration, against unchanged50000/10000
bounds. A company-only secondary index scans10002rows for each100admitted keys
under53-row/40-tenant stale statistics. The earlier suffix-range patch did not
bound this distribution; small fresh CI shards did not exercise it. Preserve
all42plans and full SQL/bindings/catalog evidence in patent-work-failure-01.

The isolated, unexecuted repair orders and seeks the full unique tenant/family/
version key and retains exact outer identity/cardinality/ACL/lifecycle/source
checks. New deterministic stale-statistics, first/cursor and custom/generic/auto
regressions plus adjacent application-loader plan coverage are pending. Do not
analyze away the retained state, change budgets or add planner hints. Full06
continues frozen; no merge/deploy from CIgreen. Full replacement and exact
production journeys remain required. Canonical ownership is IPLF-080B/UJ-29,
PAT-01/IP-SCOPE and NFT-005/J14-M14. Prior032/UJ-02 and090A performance-note
labels are historical ownership drift, not authority to change those products.

## November 11 Workbook 5: Not Closed

The reporting tester's production2816 record confirms missing core contract
metadata editing, indexed-PDF viewing and manual term entry, plus a retained
email with literal `{[client_name]}`/`{[hearing_date]}`. These are Not fixed at
the initial live baseline. Draft parity and long statute-option layout require
their own exact browser reproduction. See [all 20 report assessments and the
reopen analysis](BUGS5_TRIAGE_2026-11-11.md), including unimplemented enhancements,
source-data gaps and exact closure criteria. Candidate patches/tests are not
production acceptance. Do not modify Matter lifecycle controls without a
persisted lifecycle/audit reproduction; this workbook supplies no such event.

November12: representative API/page red tests confirm assistant intent and
legacy-query/mode navigation gaps; the original Acts/sections question was
already in the workbook. Current components include90 intent cases within a
complete220-case API pass,32 Research page passes,27 retained-JSON/cursor controls
and1356 complete release-consumer passes. Full Docker05 failed4079P/5F before
all782 browser cases. Narrow parser and Windows evidence/byte-mode repairs have
source-bound component proof, not a replacement full gate or deployed closure.
Preserve the three original Windows platform-fixture failures separately from
the Linux81 and native Windows63 passes; no OS security policy was relaxed.

## November 8 B4-ADJ-07 Mobile Retirement Regression

CI 42457749671 on `283ee514` confirmed the retirement preview succeeded at
393px but the reason textarea remained below the viewport. The superseded
`dfd6870e` candidate passed its own hosted browser replay with an inline
reason/error reveal. Main independently merged B4-ADJ-45 in #608 with a
panel reveal and a stronger bottom-edge setup. #597 adopts that exact main
implementation and regression instead of combining two scroll effects.
The earlier candidate's green checks do not certify the reconciled tree.

## November 8 PR #597 Review Fixes

**Inconclusive; release proof pending.** An independent review of `7dfc0b29`
found four defects, now fixed in code with regression tests (details in
[the AI requirements ledger](AI_REQUIREMENTS_TRIAGE_2026-11-07.md#november-8-review-fixes)):

- Redline: Word text-box changes reported twice; moves dropped, so a move-only
  file read "Clean document"; other revision kinds never surfaced.
- Assistant: a reopened conversation showed its oldest 50 turns; a transient
  error cleared the conversation and the typed question.
- Watch: a non-array run capture would fail the PostgreSQL workspace read.
- Watch report contract changed shape under the same version (now v2).

Full Docker, hosted CI and exact-serving production acceptance on the final
head are still required before any of these is Properly fixed.

## November 8 Patent Disclosure Physical Work

**Inconclusive; deployment held.** IPLF-090A/UJ-02/NFT-005 and J14/M14.
Exact #597 Docker06 at `2f81e6be` recorded one stale mixed-tenant
statistics failure after 1,383 passing native cases. The family-page
admission/readback completed, but current disclosure hydration charged
482,401 first-page and 487,001 cursor units vs the unchanged <50,000
bound. Plans used the registry index's company prefix in 100 loops,
removing 4,819 or 4,865 rows by filter per loop. This is measured work,
not an elapsed-time or threshold issue. Keep the interrupted suffix
and full failed plans; the Docker browser stage did not run.

The candidate fixes the tenant and both bounds of the admitted
`(family_id, version)` suffix in the lateral lookup. It orders only
the suffix and uses a fixed SQL one-row limit, with all three exact
outer checks, current ACL/lifecycle/source guards and SQLite unchanged.
No index, migration, optimizer setting, plan threshold or retry change.
The existing full native patent suite must prove the observed variant,
all competing modes and successor denial. Full Docker, hosted CI,
canonical deploy and exact-serving proof remain separate.

## November 8 Portfolio Import Resume Gate

**Inconclusive; production not changed.** IPLF-032/UJ-02/NFT-005
within existing J14/M14 scope. Exact #597 `591eb82b` had a local Docker
call failure before the retained-width tracker could read: fixture import
resume took 92.761 seconds against the existing 90-second limit. The
interrupted gate retained three complete groups and a partial fourth:
1,898 passed, one failed, later native and browser cases unexecuted.
Hosted green on the earlier tree does not override that result.

IMP-REM-01 reproduces the unnecessary current-version read with no
renewal date and preserves locked write denial. The candidate moves
only the absent-date return after docket authorization. The PostgreSQL
materialization profile still proves actual import, readback, provenance
and replay and now also checks zero undated reminder-provenance reads
and no reminder intent. Dated and corrected source checks are unchanged.
The structural work reduction is not yet an elapsed-time diagnosis;
the original 1,345-record test, full replacement gate and exact-serving
browser proof remain required.

## November 7 Requirements Triage And Bounded Candidates

**Inconclusive; new production acceptance pending.** The owner-supplied v2.1
specification is a target-state baseline, not 767 bugs. AI-B01..04 identify
team-lead audit omission, table-cell redline omission, cached assistant citation
opening and first-50 history truncation; AI-E01 adds missing team membership
controls. AI-B05 connects the retained Watch report under current record access;
the pinned baseline fails the retained-summary reproduction and 19 candidate
report cases pass. AI-B06 recursively renders report cells without machine
states or internal identity/hash fields. Broader
enhancement and legal/provider dependencies stay separate. Current component
evidence is 163 API cases (8 Teams/35 contracts/17 lifecycle/19 IP reports/84
activity reports), 2,728 frontend cases at dce01cf3 and 655 evidence controls.
Browser run01 failed four;
run02 passed three/failed one; run03 passed six; run04 passed six/failed two
at nested report rendering; run05 passed eight and runs06/07 passed all ten. These
are built-app SQLite preflights. No Docker, deployed fix or complete
requirement closure is inferred.
See [the complete evaluation](AI_REQUIREMENTS_TRIAGE_2026-11-07.md). Preserve all
earlier failed UI/setup receipts and existing lifecycle fences. Two
independent reviews found open stale
membership, Assistant private-source, Watch visibility and redline boundaries
on candidate `722fe7fe`. The superseded Docker run retained 102 completed
database cases and did not run browsers. Do not treat that prefix or the
earlier focused counts as acceptance of a replacement.

## November 8 Release 9cd90aff: #599, #600 and #601 Live; B4-ADJ-42 Properly Fixed

`main` at 9cd90aff (#599 B4-ADJ-42 width proof, #600 mobile welcome and record
navigation, #601 Play-signed Android App Links) serves `caseops-api-00523-r9k`
with image tag `9cd90af`. A peer release created revisions 00522 and 00523;
this session's own deploy-prod attempts failed closed before any build or
mutation (read-only worker preflight gcloud deadline, then "main advanced
during release"), so they did not overlap the change. Security run
42466390480 succeeded; main CI 42466390396 succeeded on attempt 3, after two
attempts failed only on GitHub release 504s while installing uv.

- B4-ADJ-42 Status: Properly fixed. Prod-verify 42471824330 on the exact
  release passed every group. In `test-legal-write-oct13-b` (11 expected,
  0 skipped, 0 failed), "IP18 current-source tracker filters saved views
  export and full continuation" passed at 1280px and 393px. Both cases issue
  the three unnarrowed fact-filtered reads against the retained test-legal
  tenant and require each to finish under 15 s.
- #600 ships no web or API code; native and device acceptance remains as
  recorded in its PR.
- #601 still needs the production association and a Play-installed device
  sign-in check.

## November 8 B4-ADJ-45: Document Retire Panel Opens Off Screen

Found when hosted CI on PR #597's merge with main (run 42457749671) failed the
`app-mobile` case "B4-ADJ-07 [mobile] the retire panel, its field error and the
history card fit 393px": the "Reason for retiring" field had a viewport ratio
of 0 at 393px. PR #597 changes no IP document code; the cause is on `main`.

- Root cause: the retire panel opens under the Retire button and never brings
  itself into view. When Retire is the last thing on screen (Playwright scrolls
  only far enough to show the button; a phone user meets the same position),
  the reason field and the blockers open below the fold and the tap appears to
  do nothing. The earlier green runs depended on where the card happened to sit.
- Fix: the panel scrolls itself into view (`block: "nearest"`, no motion under
  reduced-motion) when it opens and again when the reliance check settles.
- Regression: a component test asserts both scrolls target the panel and fails
  without the fix; the B4-ADJ-07 journey now puts Retire on the bottom edge of
  the screen before tapping it, on desktop and at 393px.
- B4-ADJ-45 Status: Inconclusive until hosted `app-mobile` and
  `app-chromium` pass on the fix and a release ships it.

## November 8 Release 61aa6bbe: B4-ADJ-40 Drained, Maintenance Resumed, B4-ADJ-42 Deployed

Release 61aa6bbe (#598 fact-filter estimate, JIT comment correction) was
deployed with deploy-prod.sh from `main` without the test-legal grant input
and serves `caseops-api-00521-7qz`. Prod-verify 42364478725 succeeded in every
group.

- B4-ADJ-40 Status: Inconclusive (backlog drained; integrity endpoint read not
  recorded). With the owner's approval the per-tenant `--mode purge` drain ran
  for all 8 tenants: 172 executions blanked 8,330,496 retained payload rows.
  Exit code 2 means "more remain", so the loop continued while each run purged
  rows, capped at 40 runs per round. During the drain production showed no API
  5xx, and Cloud SQL CPU peaked at 0.74. The stock `--mode=maintain` runs after
  resuming report no blockers, and purge-after-activation blanked 6,471,
  13,885 and 5,511 rows in later rebuilds. The fix is proven in code; the
  closing proof is a recorded clean integrity response, which prod-verify does
  not keep.
- Private maintenance scheduler: ENABLED through `scheduler_inventory.py
  resume` after two clean executions on the release image
  (`caseops-private-projection-maintenance-m2fms` and `-gxg8s`, the second
  with `rebuild_count=0`). The guard could not finish on the workstation: its
  `gcloud run jobs executions list` sorts the full history client-side
  (about 2m40s) and its log read took 66 s, both over the fixed 60 s per-call
  limit. A scratch copy that raised only those two limits to 300 s, with every
  evidence check unchanged, passed. The guard itself still needs the bounded
  v2 listing and a time-bounded log filter (follow-up). Cadence runs at 03:10,
  03:15 and 03:20 UTC succeeded.
- B4-ADJ-42 Status: Inconclusive (fixed in code and deployed on 61aa6bbe;
  production width proof pending). PR #599 adds the unnarrowed tracker,
  families and date reads to `ram-2026-10-17-ip-tracker.spec.ts`; the verdict
  can become Properly fixed only after a release ships that spec and
  prod-verify runs it.
- Revision `caseops-api-00506` was deleted at the owner's request (part of the
  IPLF-027B revision cleanup; 00294 is kept).
- B4-ADJ-39: unchanged at the owner's decision; releases keep omitting the
  grant input.
- B4-ADJ-44: still Not fixed (tracked below).

## November 7 Production Run On d2a172f7: B4-ADJ-36, 41, 43 Proven; B4-ADJ-40, 42 Open

Releases since the November 5 run, all deployed with deploy-prod.sh from
`main` without the test-legal grant input (B4-ADJ-39):

- 9b48edc5 (#591 integrity tombstone index, #592 watch confirmed rows),
  `caseops-api-00518`. Prod-verify failed only test-legal-write-oct13-a/b, on
  the portfolio timeouts below; batch3 and batch4 passed.
- b876c23d (#593 retired-generation purge, migration `20261106_0002`; #594
  `jit=off`), `caseops-api-00519-sn9`. The first deploy failed at the
  monitoring alert reconcile on a Cloud Logging "Control requests per minute"
  quota error (HTTP 500), after the migration and job updates and before the
  services rolled; the idempotent rerun passed. Prod-verify 42216512296 failed
  oct13-a, oct13-b and batch4 BUG-012, all on the same portfolio 504s.
- d2a172f7 (#595 IP policy EXISTS seeks), `caseops-api-00520-csl`,
  `caseops-web-00495-qsx`. Prod-verify 42311071636 succeeded in every group
  (tester, tester-index, tester-catalog, test-legal-readonly,
  test-legal-write-oct13-a/b, batch3, batch4, public-pages, supporting,
  patent-statute, legacy) and recorded exact-release evidence.

- B4-ADJ-36 Status: Properly fixed, production-proven on 9b48edc5 and
  d2a172f7. Scan-phase timing on 00518: the first integrity call after release
  took 1.16 s (scan 1.11 s, tombstones 182 ms; 8.75 s on 00516 before), warm
  calls 0.85 to 0.89 s, tombstone count 7 ms warm (335 to 385 ms on 00517).
  On 00520 the first call took 5.67 s (scopes 3.93 s cold, tombstones 327 ms),
  inside the 10 s budget, then 0.76 to 0.89 s. The integrity state reads
  `blocked` on 00517, 00518 and 00520; it predates these releases, and on
  b876c23d onward it is expected until the B4-ADJ-40 backlog is drained.
- B4-ADJ-41 Status: Properly fixed, production-proven on d2a172f7. Since about
  08:30 UTC on 2026-11-06 every test-legal `GET /api/ip/portfolio` and
  `/api/ip/portfolio/families` hit the 60 s statement timeout (54 to 89 s or
  504), after three days at 1 to 2 s. First diagnosis was wrong: #594 turned
  JIT off on request and export connections on a local hypothesis, and the
  504s persisted on 00519. Real cause, reproduced locally:
  `visible_ip_dockets_filter` tested each per-docket wall and grant seek as
  `(scalar subquery) IS [NOT] NULL`, which PostgreSQL estimates at a fixed
  0.5%. Once `ethical_walls` and `matter_access_grants` hold rows (test-legal
  retains every run's revoked ones), the planner expects about one visible
  docket and joins `trademark_applications` and `ip_assets` by a sequential
  scan per docket: quadratic in tenant width. Fix (#595): the same seeks wrapped
  in `[NOT] EXISTS`, the form the Matter policy uses.
  `test_ip_portfolio_policy_estimate_postgres_20261106.py` seeds 1,000
  dockets and 400 revoked walls and grants, analyzes, and rejects any
  repeated sequential scan of the three tables in the page, query and
  families reads; on the old policy it found 7 rescans, on the fix none. The
  seek-successor tests in `test_ip_patent_postgres.py` still pass. Production
  on 00520: 110 portfolio reads p50 0.50 s, max 2.04 s; 12 family reads p50
  0.95 s, max 2.58 s; renewal tracker p50 0.66 s, max 3.49 s; no Cloud SQL
  statement-timeout cancellation and no API 5xx since the revision started
  (2026-11-06 23:02 UTC). `-c jit=off` stays harmless; its comment in
  `connection_safety.py` still claims the JIT cause (follow-up).
- B4-ADJ-42 Status: Fixed in code (fix/b4-adj-42-tracker-estimate, PR #598);
  production verification pending. A portfolio read filtered by
  `renewal_tracker_state` or by an application/renewal date range joined the
  MATERIALIZED fact CTEs (`ip_tracker_stopped`, `ip_date_validated`) and
  filtered their columns directly. Those columns have no statistics, so each
  `IS NULL` or date range was estimated at 0.5% and the planner expected one
  docket. At 1,000 dockets that made three reads quadratic:
  - the tracker page rescanned `trademark_applications` per docket;
  - tracker families re-read a materialized fact row set per docket (999,000
    join-filter rejections);
  - the date-only read rescanned `ip_assets` per docket.
  An independent review measured the tracker page at 25.1 s and families at
  6.3 s on main at 5,000 dockets. The same predicates are now evaluated as one
  boolean per docket in a materialized `ip_portfolio_fact_match` stage, and
  the outer read filters that boolean, which PostgreSQL estimates at 50%. NULL
  still excludes a docket exactly as the WHERE clause did. The stage must stay
  MATERIALIZED: inlined, the boolean is pushed back onto the fact columns.
  Evidence:
  - `test_fact_filtered_portfolio_reads_never_rescan_per_docket` covers the
    tracker page, tracker families and the date-only read on 1,000 dockets
    with 400 revoked walls and grants, analyzed. It fails on main and passes
    on the fix.
  - Its detector also flags any plan node doing at least WIDTH^2/4 row work,
    so a Materialize or join-filter form is caught, not only a rescanned Seq
    Scan. The first version saw only Seq Scans and missed the families form.
  - On a restored copy of the seeded database, EXPLAIN ANALYZE fell from
    776-1,475 ms to 113 ms (tracker page) and from 330-904 ms to 99 ms (date
    filter). At 5,000 dockets the review measured 0.32 s and 0.48 s on the
    branch.
  - 76 PostgreSQL and 146 SQLite portfolio/tracker tests pass.
  - The review's lenses (result equivalence including multiplicity, tenant
    and ACL isolation, SQL rendering for PostgreSQL and SQLite in every caller
    form, plan robustness) found no product defect.
  Not changed: the renewal tracker's own page read still seeks
  `ip_docket_records` by sequential scan for each of its 51 rows (linear in
  tenant width, page-bounded; production p50 0.66 s on 00520); tracked as an
  observation, not a defect.
- B4-ADJ-44 Status: Inconclusive (fixed in code, release proof pending; branch
  fix/b4-adj-44-registry-freshness-exists). Found by the B4-ADJ-42 review;
  predates it. The portfolio filter Registry freshness: Unavailable
  (`registry_sync_state=unavailable`, `ip_portfolio.py`
  `_registry_state_predicate`) tested `max(ip_docket_events.entered_at)` as
  `(scalar subquery) IS NULL`. That is the same 0.5% estimate class as
  B4-ADJ-41. On the 1,000-docket lab copy it rescanned `ip_assets` per docket;
  on a 5,000-docket copy it planned linearly, so it depends on statistics. No
  production timeout is attributed to it.
  Fix: the three states test the same confirmed `registry_sync` seek
  (company, docket, source, candidate status) with `EXISTS`: unavailable is
  no such event, current is one at or after the 24 h threshold, stale is one
  but none at or after it. `entered_at` is non-null, so this is exactly the
  old `max` comparison. Provider failures stay an empty `false()` scope, and
  the `registry_last_success_at` display column renders the same SQL as before.
  Evidence (local PostgreSQL 17, pgvector image):
  - `test_ip_portfolio_registry_freshness_estimate_postgres_20261122.py` seeds
    1,000 dockets and 400 revoked walls and grants, adds fresh, old,
    unconfirmed and non-registry events, analyzes, and runs the unavailable
    page and families reads plus stale, current and stale-or-unavailable. On
    the old predicate it failed: both unavailable reads planned a Hash Join
    estimated at 2 rows (actual 700) on `(SubPlan) IS NULL`, then a Nested
    Loop that did 354,818 rows of work against the 250,000 quadratic bound
    (linear reads: 1,000). With the fix it passes; the largest node in every
    read does at most 1,000 rows of work. The list totals (700, 150, 150,
    850) match on both versions.
  - The two B4-ADJ-41/42 tests in `test_ip_portfolio_policy_estimate_postgres_20261106.py`
    still pass with the fix (largest node 1,000 rows of work).
  - `test_ip_portfolio_registry_freshness_20261122.py` (SQLite) seeds seven
    dockets (no event; old, fresh, old and fresh confirmed syncs; old sync
    with a fresh candidate; candidate only; non-registry only) and checks all
    15 state combinations return exactly the expected dockets and row states.
    It passes on the old and the fixed predicate, and fails for each seeded
    branch mutation (current or stale widened to any sync, stale keyed on an
    old event, unavailable keyed on a fresh event, dropped source or status
    condition, a non-empty failed scope).
  Caveat: the workstation was CPU-saturated by unrelated containers, and the
  shared import seed's 90 s commit deadline failed on the first old-code run
  (118 to 172 s commits). The recorded old-code run lifted only that seed
  deadline through a scratch plugin (one commit took 106.6 s); the fixed run
  used the same plugin, but every commit took under 12 s. The plan
  assertions were unchanged. Closure needs the CI PostgreSQL shard and a
  production read of the filter after release.
- B4-ADJ-43 Status: Properly fixed, production-proven on 9b48edc5 and
  d2a172f7 (batch4 BUG-014 desktop and mobile). On 9a61cc18 the watch Pause
  badge changed about 12 s after the server paused the profile, because the
  pause refetch queued behind a 4.6 to 6.7 s workspace read; #592 applies the
  mutation's returned row to every loaded page at once. The slow read itself
  measures p50 0.33 s, max 0.51 s on 00520 (17 reads); the earlier latency is
  plausibly the B4-ADJ-41 policy estimate, which is unproven.
- B4-ADJ-40 Status: Inconclusive (deployed on b876c23d and d2a172f7; drain not
  run). The retired-generation backlog cannot drain while private maintenance
  is paused (since 2026-11-02), and the per-tenant `--mode purge` drain
  permanently blanks production payloads, so it waits for the owner. Prod-verify
  keeps no integrity response, so the exact `retained_payload_count` is not
  recorded.

Operational caveats from these runs:

- The private maintenance scheduler stays paused; deploy-prod.sh holds it
  until prod-verify succeeds, followed by one clean rebuild execution and a
  second no-rebuild execution, and B4-ADJ-40 adds the drain before
  certification.
- PR #595 Postgres shard 16 hit its 12-minute job limit once after the test
  removal moved the shard partition; the rerun passed in 9 m 43 s. That shard
  runs close to its limit.
- The Windows mobile dependency audit failed three times on 2026-11-06 with
  `NPM_TOOLING_WINDOWS_OWNER_WRITE_SCOPE_REFUSED` (runner npm cache
  permissions); reruns passed.
- B4-ADJ-39 is still open for the owner.

## November 6 Adjacent Defect: B4-ADJ-40 Retired Private Generations Kept Deleted Sources

Found while fixing B4-ADJ-36 (PR #591). Customer-data retention defect in
tenant-private retrieval, separate from that performance fix.

- B4-ADJ-40 Status: Inconclusive (deployed on b876c23d and d2a172f7; the
  drain and the clean integrity read are pending; see November 7). Each tenant rebuild retires the previous
  `private_index_generations` row and keeps its projections (about 150 per
  tenant since September). A projection event (deletion, Matter disposal,
  client archive, access change) tombstoned rows only in the generation that
  was active when it applied, so every retired generation kept the full chunk
  text and embedding of sources deleted afterwards, and every tombstone kept
  its source's label (client name, Matter code and title, filename). The
  integrity scan never looked. Reproduced on 58cec133 by
  `apps/api/tests/test_private_retired_generation_payload_20261106.py`
  (`test_deleted_source_leaves_no_text_or_vector_in_any_retained_generation`
  for a direct document tombstone and a Matter-scope tombstone, and
  `test_archived_client_text_is_gone_from_every_retained_generation` through
  the real `DELETE /api/clients/{id}` route): the retired row still held text
  and vector, `('retired', False, True, True)`.
  Fix: activation blanks label, text and vector of every row in a retired or
  failed generation (`purge_retained_private_payloads`, run under the rebuild
  lease and by each maintenance pass in SKIP LOCKED 500-row batches, at most
  50,000 rows per call); event tombstones also blank the label. Identity,
  version, hash, scope, epoch and tombstone evidence stay, because saved-output
  proofs compare only those and the event ledger still fences them; no read
  path used the removed payload. The integrity scan reports
  `retained_private_payload` with `retained_payload_count` until nothing
  remains. That count stops at 100 (`retained_payload_count_capped` marks
  "at least"), and the purge's drained check reads one row: right after
  release every retired row still holds a payload and maintenance is paused,
  so an exact count would heap-read the whole backlog inside the integrity
  request and its 10 s budget (review finding on #593). Migration `20261106_0002` adds the partial index
  `ix_private_projection_retained_payload` so the purge and the count seek
  only rows that still hold a payload.
  Local proof: the reproduction tests, saved-manifest and embedding-reuse
  preservation, per-tenant purge isolation, the pre-fix tombstone-label
  backlog, and maintenance reporting pass on SQLite and replay on
  PostgreSQL; `test_private_projection_retained_payload_index_20261106.py`
  bounds the scan's and the purge's own statements under analyzed, never
  analyzed and stale statistics with the index built before and after the
  rows, for a residual and a full pre-fix backlog (40 generations x 1,500
  rows), with the former uncapped `count(id)` as a negative control, proves SKIP LOCKED never waits on a held row, and recovers an
  interrupted concurrent build.
  Release consequence: the first maintenance runs after release report
  `retained_private_payload` (status blocked) until the pre-fix backlog
  drains, about 50,000 rows per tenant per run. Drain it with
  `python -m caseops_api.scripts.private_projection_integrity --mode purge
  --company-id <tenant>` until `retained_payload_drained` is true before
  scheduler-resume certification. Closure needs the exact-release integrity
  read returning no `retained_private_payload` blocker for every tenant.
  Retained generation metadata rows are still never deleted; how long to keep
  them is an owner decision (`PRIV-RETENTION-2026-11-06`).

## November 5 Production Run On 2aae2367: B4-ADJ-35, 37 Proven; B4-ADJ-36, 38, 39 Open

Prod-verify 41971095146 (release 2aae2367, #587 and #588) succeeded in every
role: Batch4 desktop 36/36, mobile 14/14, governance 2/2 and 2/2, no skips,
and exact-release evidence was recorded. deploy-prod.sh exited 1 at the
test-legal grant receipt (B4-ADJ-39) after every earlier gate passed and
`caseops-api-00516-hnk` was serving 2aae2367, so prod-verify was dispatched
manually for the same SHA; dispatch was the only step the failure skipped.

Ram's Batch4 rows, counting only assertions production executed:

- Properly fixed on 2aae2367, desktop and mobile: BUG-001, BUG-002, BUG-005,
  BUG-007, BUG-008, BUG-009, BUG-012, BUG-013, BUG-014, BUG-016 (including the
  `[prod-only]` reported invoices INVR-2026-028 and INVR-2026-068) and ENH-017.
- Partially fixed: BUG-015. The control crawl passed on 22 routes plus the
  Madrid and client-portal journeys; the row asks for autonomous
  full-application testing, which the crawl (FT-099) is narrower than.
- Inconclusive: BUG-003 and BUG-004 (the pickers equal the server-eligible
  lists and are never dead selects, but the run does not record whether an
  active governed rule or calendar existed, so production may only have shown
  the explained, disabled state); BUG-006 (production never submits a rule);
  BUG-010 (the Matter assignment stays disabled on the production record;
  linking and assigning is `[local-only]`); BUG-011 (test-legal has no
  accepted portal instruction, so that picker is never populated). Each
  populated path is proven only by its `[local-only]` journey.

- B4-ADJ-35 Status: Properly fixed, production-proven on 9f587392 and
  2aae2367: `BUG-002 Ram's Documents Classification is provisioned, never
  seeded, and previews a classified name` passed in both Batch4 roles.
- B4-ADJ-36 Status: Not fixed. The narrower currentness query shipped, and
  IPLF-063B passed, but the endpoint's first call after the release took
  8.75 s on 00516 (8.08 s on 00515) against the probe's 10 s budget; later
  calls took 1.1 to 1.4 s (1.3 to 1.5 s before). The instance had served many
  requests just before, so this is not container start: it is the first scan
  in about five hours against a cold database cache. The bench's dominant
  query is not production's. Cloud SQL Query Insights is off on `caseops-db`,
  so production per-query timing needs either scan-phase timing in the
  endpoint's logs or Insights enabled.
- B4-ADJ-37 Status: Properly fixed, production-proven on 2aae2367: the bounded
  read returned execution `caseops-test-legal-manual-ip-grant-2gpnn`'s receipt
  within its budget (five releases before timed out at 41 to 42 s).
- B4-ADJ-38 Status: Not fixed (Cloud Run platform start latency; tracked by
  owner decision). The same test passed on 2aae2367.
  Tester `ram-2026-10-10-prod.spec.ts` "upload and two distinct reindexes
  complete without losing bytes after reload" failed on 9f587392 (prod-verify
  41934282576, contract case) at its 90-second index budget. The upload
  returned 200 at 00:50:52 and dispatched `caseops-document-processing-4zgpx`;
  Cloud Run's `Started` condition reads "Started deployed execution in
  1m30.5s" (cadence execution `vfmdd`: 1m20.08s). Both, and the normal
  execution `f55nd`, started at 00:52:23.6-.9; the worker then ran its usual
  10-15 s and `vfmdd` indexed the file. Across 1,000 executions
  (2026-11-04 10:14 to 2026-11-05 01:30) start latency is p50 5.5 s, p90 7.3 s,
  p99 10.7 s, with four outliers: 2rd82 58.8 s, 5fwwm 74.5 s, vfmdd 80.1 s,
  4zgpx 90.5 s (0.4%), each released together with the executions waiting
  beside it. Ruled out: database locks (worker `lock_timeout` 5 s and
  `statement_timeout` 60 s would raise, and every run succeeded), connection
  stalls (`connect_timeout` 10 s), SQL Admin API throttling (all
  `GenerateEphemeralCert`/`GetConnectSettings` calls 200), and image import
  (`ContainerReady` within 1.2 s). The job runs the gen2 execution
  environment. Not a CaseOps code defect and not a Ram defect; the 90 s budget
  is not raised. A real fix removes the per-execution start from the upload
  path (for example, a continuously polling worker), which is an
  infrastructure and cost decision for the owner.
- B4-ADJ-39 Status: Not fixed. deploy-prod.sh on 2aae2367 failed closed with
  `grant_receipt_mismatch`. Every release since 2026-11-01 reused one grant
  input (operation 27b15edb). One of the earlier, timed-out runs applied the
  grant, so execution 2gpnn returned a replay receipt (`replayed: true`, after
  fingerprint 22ca52e6). The job returns a replay only when the stored audit
  event matches, test-legal still holds full_ip and the current fingerprint
  equals the recorded after fingerprint. The release script accepts only
  `replayed: false`, so a grant whose receipt was lost can never be verified
  under its own operation id. test-legal holds full_ip; later releases omit
  the grant input until the replay rule is decided.

## BUG-016 — original invoice text lost during PDF export (2026-11-04)

**Not fixed; verification and original production workflow pending.** Canonical
mapping is J11/M10 billing, US-032/033 and FT-056; the dated report's M11 label
is mapping drift (M11 is clients/KYC). Production M's first reported invoice
line failed the raw text assertion and matched only the renderer's typography
translation in diagnostic run41746670644. The second invoice was unreached.
The controlled negative baseline reached27call failures/81complete phases,
zero skips/errors; its earlier hostname setup failure remains separate.

The proposed shared renderer preserves source values, uses fourteen pinned
licensed Latin/Devanagari faces with real shaping, and refuses unsupported
glyphs without a partial PDF or data rewrite. Five existing export generators,
native font integrity, both font licences and both shaping-engine notices are
in scope. The first positive run reached20passes/seven table-call failures:
native table headings require the bold face before lazy font selection.
Registering all four genuine selected-family faces addresses that boundary;
the original27 are unchanged and12 actual-table profile/style regressions added.
That four-face replacement later passed27/81, while the adjacent54/162 run
retained13 mixed-script extraction failures (41passes/zero skips). A bounded
three-synthetic-PDF diagnostic proved an unmapped continuation CID4 became
an extra U+0004 in PDFium. The subsequent per-document ActualText
correction preserves the unchanged rendering operators and original oracles;
its initial87-case plan retained exact pixel and parser acceptance separately.
The semantic27 replay later passed; the60-case component retained55passes
and five post-output PDFContentStream instrumentation TypeErrors, all180 phases
complete/no skips. The original13 extraction failures now pass in their
unchanged45-case file. A bounded, actual-SDK stream-inspection test correction
adds three refusal cases. The replacement63/189 phases then passed under
the original120-second bound, and the same three synthetic PDFs produced
byte-identical rendered pixels. The original PDFjs decoder still fails the
Hindi/mixed samples with extra controls; its Latin punctuation/rupee sample
and all amounts pass. CaseOps-owned reader recovery is separately pending.
Full API caller/build/security and original two-invoice deployed acceptance
remain pending. Subsequent lint-only formatting preserves every assertion and
non-import AST; fresh native coverage of the final merged source is pending. No all-Unicode
or fixed claim is made. See [the bounded repair brief](bugfix-invoice-pdf-unicode-2026-11-04.md).

## November 4 candidate integration with PR580

PR580 merged as `07f56ebc61b46f30980f70930dbeeda1c2132e6b` while this
candidate was being verified. Its watched-event identity fix, regression tests,
governance projection and run-ID guard are retained. The current candidate
extends its PDF punctuation fix using source-preserving Unicode fonts; it does
not retain the Windows-1252 replacements for rupee, arrows or Indic text.
The PR580 notes below describe that merged implementation and its evidence,
not a claim that this newer candidate has been deployed or fully verified.

The later Windows diagnostic41746670644 also observed the specialist select
inside a disabled fieldset (own disabled property false, effective disabled
true). A real-browser negative/positive contract now covers the auditor repair;
the original full deployed crawl remains unverified. This new observation is
separate from the earlier inconclusive replays in B4-ADJ-32 below.

The later local repair retains native ToUnicode geometry for complete ordered
clusters and uses semantic recovery for reordered/repeated clusters and joiners.
Physical contrast now measures actual text-object ink against its surrounding
background; the4.5 threshold remains. The final28-case semantic/contrast module
passed all84 phases, including mixed Devanagari and a leading joiner. Two separate
metadata controls passed all6 phases: exact Windows metadata probes are denied
before process creation, and normal platform metadata uses its real fallback.
Unknown/subject process, network and database operations remain refused. These
are focused development results, not full frozen or deployed acceptance. The
updated PDF inventory is27 original fidelity +82 font/packaging/semantic cases,
plus2 metadata controls. Complex-script semantic selection geometry remains
limited. The separate GCS import change defers its SDK until actual GCS use;
all48 existing storage assertions are retained and2 import regressions added,
but the complete14-case storage run and41-case reader replacement are pending.

Current local verification on f204ba30 reached all90 focused API cases and
all270 phases:76 calls passed and14 failed; all setups/teardowns passed. The
native600-second acceptance also expired, so the combined gate remains failed.
Thirteen failures are PDF legibility checks and one is a new test's incorrect
expectation of application/json instead of the canonical application/problem+json.
An offline exact-renderer reproduction found whole-fragment ActualText collapsing
39 heading characters into the first glyph's rectangle. A separate tight-box
background heuristic also misclassifies narrow black I/l glyphs. Both geometry
and independent contrast acceptance remain under repair; the4.5 threshold stays.
The current five frontend modules passed76 cases, and full component/E2E
TypeScript projects compiled. The reader41 gate reached40 passes/one failed
OCR pixel fixture; that fixture now has explicit black/white pixels and closed
native bitmap evidence, but replacement41 is pending. A strict two-case diagnostic
identified a denied urllib3 IPv6 socket constructor during eager cloud-storage
SDK import; no connection was admitted. Original failures and timed-out gates
remain retained. PR577 and PR583 are now being integrated before a fresh freeze.

## November 4 local integration with PR584 (38bdc754)

The BUG-016 narrative above retains its earlier failures and incomplete
boundaries. Later local commit233293 passed176 affected cases (PDF84 and
four API files92); its production renderer is unchanged by the two-file
colon-bbox test correction. The earlier50bd targeted242 remain scoped to
that source. PDFjs compatibility and the original deployed two-invoice
workflow remain open. This local integration is unpublished and has not
yet passed fresh UI/full-suite acceptance.

The PR584 handover below records its production findings. The retained
Windows f49 tester report has83 passes, one failure and13 declared skips;
its IPLF-026A failure does not retain an HTTP status. The handover
reported504 is a separate source statement, not independently verified
response evidence from that retained Windows report. Later mobile and
governance steps were unreached.

## November 5 Production Run On 38bdc754: B4-ADJ-32, 34 Proven; B4-ADJ-35..36

Prod-verify 41891854452 (release 38bdc754, #584): every role passed except
tester (82 of 83, IPLF-063B) and Batch4 desktop (35 of 36, BUG-002), so mobile
and governance did not run. The test-legal grant job succeeded (receipt
operation 27b15edb, full_ip, audit event d108f302); only the deploy script's
receipt readback timed out, as on f49e0390.

- B4-ADJ-32 Status: Properly fixed, production-proven on 38bdc754. Every
  `BUG-015 controls on ... are usable or explain themselves` crawl case passed,
  including `/app/ip/specialist`.
- B4-ADJ-34 Status: Properly fixed, production-proven on 38bdc754. IPLF-026A
  passed in the tester role; the tester's `GET /api/ip/documents` was served in
  0.13 s (504 after 120 s on f49e0390).
- B4-ADJ-35 Status: Partially fixed. Batch4 `BUG-002 Ram's Documents
  Classification is provisioned...` failed at "Controlled name preview": the
  naming preview returned 200, but its preflight reached the API 8 ms after
  the document list GET, which was still in flight. The preview's freshness key
  includes every existing document name, so a preview computed against the
  empty, still-loading list was discarded when the list arrived, and the user
  saw nothing; the conflict check had also run against no names. Preview
  controlled name is now disabled, with a loading or retry hint, until the
  document list has loaded. vitest `B4-ADJ-35 keeps the name preview disabled
  until existing document names load` fails on the old component and passes on
  the fix. Production proof waits for the next release's Batch4 role.
- B4-ADJ-36 Status: Partially fixed (awaits production proof). Tester `IPLF-063B production proves
  the exact UJ-18 release` failed when its queue-readiness probe,
  `GET /api/private-retrieval/integrity` with a 10 s request budget, took
  9.8 s. The first call on every release since 00507 took 7.5 to 9.8 s and
  later calls 1 to 2.7 s: `inspect_private_index_integrity` counts and hashes
  every live projection and runs the orphan-scope anti-joins on each call, and
  the production QA tenant retains every run. The probe budget is not raised
  (that would hide a latency still rising); the endpoint's full scan needs a
  bounded design. Not a Ram defect; adjacent, found by this audit.
  Root cause, measured on a local PostgreSQL 17 bench (8,000 live
  projections with 1,024-dimension embeddings, 2,000 tombstones, 5 retained
  generations, 60,000 rows): the source-currentness check selected whole
  live projection rows, chunk text and embedding JSON included, to compare
  four short columns. That one query took 1.4 to 2.6 s of a 2.4 to 4.0 s
  warm scan; every other query took under 0.2 s. It now selects only source
  type, id, version and content hash: 0.035 s, whole scan 0.72 s. PostgreSQL
  17 `EXPLAIN (ANALYZE, BUFFERS, SERIALIZE)`: about 30,000 pages read (28,025
  of them TOAST) and 106 MB sent before, 2,013 pages and 1 MB after, so a
  cold first call no longer reads the embeddings from disk. Production on
  9f587392 (00515): first call 8.08 s, later calls 1.3 to 1.5 s. pytest
  `test_integrity_scan_never_selects_projection_payloads` fails on the old
  code (the full-row select) and passes on the fix. Production proof:
  IPLF-063B passes on the next release, and API request logs show the
  endpoint's first call after the release under its 10 s budget.
- B4-ADJ-37 Status: Partially fixed. Every release since 2026-11-02
  (6a7463e4, 07f56ebc, f49e0390, 38bdc754, 9f587392) exited 1 with
  `manual_ip_release_failed_closed` at `receipt_readback` after the
  test-legal grant execution succeeded. The receipt query read Cloud Logging
  `--order=asc` with no time bound, which scans the whole default window:
  timed on production at 41 to 42 s (also with `--freshness=1h`) against a
  20 s call budget; the same query with a `timestamp>=` floor returns the same
  single row in 4 s. Each receipt read is now bounded from 5 minutes before
  its own execution's dispatch. `test_receipt_reads_are_bounded_from_their_
  execution_start` fails on the old script and passes on the fix. Production
  proof waits for the next release's deploy exiting 0.

Docker acceptance on f49e0390: 3,977 tests collected, none skipped, 3,972
passed; the 5 failures are Windows host-interpreter caveats in
`test_matter_readthrough_20261028_postgres`: four `PLAN_EVIDENCE_CHANGED`
(Windows `lstat`/`fstat` ctime) and one `RecursionError` on an 8,000-deep
JSON array (Windows CPython's C recursion limit is under 3,000; a Linux
`python:3.13-slim` parses the deepest array the 16,384-character bound
allows).

## November 4 Production Run On f49e0390: B4-ADJ-32..34

Prod-verify 41813028426 (release f49e0390, #583): every role passed except
tester (82 of 83, IPLF-026A) and Batch4 desktop (35 of 36), so mobile and
governance did not run. BUG-014's capture case passed on production.

- B4-ADJ-33 Status: Properly fixed in code, production-proven on f49e0390.
  `BUG-014 journal capture: 'Class 45' with captured evidence is recorded`
  passed in the Batch4 role; the backdated 409 no longer occurs.
- B4-ADJ-32 Status: Partially fixed. The new annotation named the offender:
  `dead-select :: /app/ip/specialist [New intake] :: Client`. The API log
  shows the `/api/clients/` GET arriving 4 s after its preflight and served
  in 60 ms, so the crawl read the intake form while it was still loading.
  The select was inert (its fieldset is disabled until clients load), but its
  placeholder still said "Select a client" with no loading cue, and
  `deadSelects` read `select.disabled`, which is false inside a disabled
  fieldset. The placeholder now says "Loading clients…" while the list loads
  (vitest `BUG-015 says the client list is loading while the intake form waits
  for it`, failing on the old component), and `deadSelects` uses `:disabled`.
  Production proof waits for the next release's Batch4 role.
- B4-ADJ-34 Status: Partially fixed. IPLF-026A on production: a restricted
  member's `GET /api/ip/documents` returned 504 after 120 s (the run before
  took 112 s and passed). `list_ip_documents` ran the per-document access
  check on every document in the tenant, and each hidden one ended in
  `assert_ip_docket_access`, which audits and commits an `access_denied` row.
  test-legal retains every run's restricted canaries, so one list read wrote
  thousands of denial audits. The list now drops documents on a docket the
  viewer cannot see with `get_accessible_ip_document_ids` (the batched form of
  the same all-linked-targets rule) before the unchanged per-document check;
  a direct document read still audits its denial.
  `test_restricted_member_document_list_hides_rows_without_per_row_denials`
  fails on the old code (six denial audits from two list reads, statement
  count growing with hidden rows) and passes on the fix. Production proof
  waits for the next release's tester role.

## November 4 Batch4 Production Run On 07f56ebc: B4-ADJ-32..33

Prod-verify 41773534542 (release 07f56ebc, #580 and #577's base): every other
role passed, including legacy and batch3. Batch4 desktop passed 34 and failed 2,
so mobile and governance did not run.

- B4-ADJ-33 Status: Partially fixed. BUG-014 on production: the journal capture
  returned 409 "Backdated events require acknowledgement of the recalculation
  preview" (API request log, 06:57:05 UTC). A watch hit records its review
  candidate at the journal date; confirming any hit into the client report
  records an event dated now, so every later capture for that docket was
  "backdated", and the capture form cannot acknowledge. A backdated event now
  needs the recalculation review only when it can change something: a target
  application or proceeding phase, or a deadline. The preview and the record
  share `_backdated_needs_recalculation_review`; the row keeps `backdated`.
  `test_bug_014_capture_after_a_later_docket_event_records_a_review_candidate`
  and `test_backdated_review_candidate_without_a_target_needs_no_recalculation_review`
  reproduce the 409 on the old code. Production proof waits for the next
  release's Batch4 role.
- B4-ADJ-32 Status: Inconclusive. BUG-015 on /app/ip/specialist failed again
  at the offender assertion (5.4 s), the second release in a row, while it
  passes in isolated replays. Native evidence keeps neither the error text nor
  attachments, so the crawl now records each offender and each API 5xx as a
  bounded `control-crawl-offender` / `control-crawl-api-5xx` annotation by
  workflow label with ids removed. Fix after the next run names the offender.

## November 3 Batch4 Production Run On 9a29a74a: B4-ADJ-29..32

Prod-verify 41627245115 (release 9a29a74a, its own Batch4 job from #578):
Batch3 passed all three roles; Batch4 desktop passed 33 and failed 3, so mobile
and governance did not run. Each failure was replayed locally against
production as the tester.

- B4-ADJ-29 Status: Partially fixed. BUG-016 reopen on production data: the
  reported INVR-2026-028 line "Drafting brief — bail application" printed with
  "--". PDF text was encoded as Latin-1 although fpdf2 declares the core fonts
  WinAnsi, so dashes, curly quotes, ellipses and bullets were rewritten. All
  PDFs now use Windows-1252 through the one `pdf_text` mapping (the draft and
  matter-summary copies delegate to it).
  `test_bug016_invoice_pdf_prints_typed_punctuation_as_typed` is red on the old
  code. The earlier fixtures used ASCII-only line items. Production proof
  waits for the next release's Batch4 role.
- B4-ADJ-30 Status: Partially fixed. BUG-014 on production: a second journal
  capture for the same docket and journal date returned 409 "A matching event
  already exists". Every watch hit records a "publication" docket event on its
  journal date, and the same-day duplicate rule treated any two as one event,
  so a journal issue with two watched conflicts, or a same-day client-report
  confirmation, was refused. Each watch hit is now its own event identity
  (candidate and client-report item); preview and append share the rule.
  `test_bug_014_two_hits_from_one_journal_issue_both_record_and_report`
  reproduces the 409 on the old code.
- B4-ADJ-31 Status: Partially fixed. BUG-014's "hit screen shows no internal
  id" failed on retained docket titles such as "IP18 <uuid> missing 50": five
  journeys named retained records after a `randomUUID()` run. They now use
  `support/run-id.ts`; `apps/web/lib/e2e-run-id-guard.test.ts` refuses a UUID run
  outside two loopback-only journeys. The check still fails on a bare-id option,
  any other UUID line or this journey's own ids; it no longer fails on a typed
  record name that contains one.
- B4-ADJ-32 Status: Inconclusive. BUG-015 controls on /app/ip/specialist failed
  in CI at the offender assertion (5.5 s), but passed six isolated and one
  full-file local replays against the same release. Native evidence keeps no
  offender detail. Rerun in the next release's Batch4 role before any change.

## REL-APP-CAPACITY-2026-11-03 — Complete App CI within unchanged job bounds

**Partially fixed; final release remains NO-GO.** This is release verification
capacity under QG-REL-005/QG-REL-008. CI 41640207924 on
4dea3801e5aac5d3b4f007c502013b42f7033fc5 cancelled App job 125963634097 at its
original one-hour limit. Native discovery has 766 identities: 713 Chromium and
53 mobile. All 713 Chromium and 49 mobile rows reached a terminal receipt
(741 passed, 21 existing skips, zero observed failed cases); four mobile picker
rows lack final results. Chromium consumed 3065.762 seconds and the completed
mobile prefix consumed 378.891 seconds.
Missing terminal receipts do not prove those four bodies never started.

The isolated repair assigns the unchanged app-chromium and app-mobile projects
to two fresh hosted runners. Each retains its 60-minute bound, one worker, zero
retries and the original test/assertion deadlines, synthetic tenant setup and
no-paid marker.
Unique full-report/native artifacts prevent shared report paths from overwriting
each other. The original e2e required context now validates both successful jobs,
both complete envelopes, the exact current source/config, raw JSON/XML/progress,
the same full 766 canonical list and the ordered disjoint 713+53 execution union.
Exactly the original 21 capability/provider skips are permitted. Existing production 172,
Batch 3 and Batch 4 acceptance roles remain separate and unchanged. The new App
metadata check has a 15-second constructor and 20-second new hook/unit bounds;
the existing production metadata constructor retains its eight-second bound.

Original failed evidence is immutable at
outputs/mac-release-closure-20261103/ci-4dea-app-native-review01/MANIFEST.json
(SHA256 660c0b993a9ff979034a5147761d577b84f7c61b1e3681659b484c7b97ea0d1f).
Its server artifact 13241008455 is 52,076,745 bytes,
SHA256 f67dc7205c86473c2b590f969f95b3ee1417e95da6d0d83913886a6b1e6771c4;
all 336 ZIP members were checked. Source controls and focused verification are
recorded in the isolated repair handoff; fresh full CI/browser acceptance is
still required. The separate Windows CMD failure was traced to the external
harness's COMSPEC spelling; its corrected five-case component passed. That
component is separate from App capacity and final release acceptance.
No merge, deployment, device, store
or final release claim is made.

## November 3 Main Integration: Complete Local Replacement, Release Still Pending

**Partially implemented; final release remains NO-GO.** Main7780 introduced
protections that the native candidate must preserve. The current integration
keeps four serial bounded browser groups, adds individual timeout/cancellation
continuation only at the three new internal links, and retains whole-workflow
cancellation, exact-source checkout and manual-dispatch fences. Historical Batch4
markers require the reviewed ancestry anchor, exact HEAD/SHA and both workspace
and Git-tree source absence. They remain diagnostic: the final record job rejects
them before current-release certification. Modern five-v2-envelope,172-test union,
seven-artifact and fourteen-successful-role requirements remain unchanged.

The private resume source contract now enumerates every display-template matrix
job before requiring the exact ordered six IDs. Four controls reject repurposed
existing non-QA jobs, including duplicate legitimate roles that a set could hide.
The operational Matter fixture preserves the upstream preferred-ID/active-shortlist
reach, current tenant visibility and exact-ID revalidation within the original
20-second,three-page,six-readback/nine-GET setup bounds. Its original22 controls
remain intact with12 additions; the dated240-second test,one200-second POST,
no-paid headers and exact paid-provider409 assertion remain unchanged.

Retain the first complete local1709 run as FAILED:1705 passed,one parent fixture
count failed and the same three original POSIX-only cases skipped; all5124 phases
and1709 JUnit identities were reconciled. The actual inner Node fixture passed34;
its independent launcher/property/fake-summary contract still expected22. Exactly
five lines/six values now say34, preserving30-second admission, raw stdout/stderr,
native-exit handling and zero failure/cancellation/skip/todo requirements. The ten
launcher sidecars,all15 affected phases and128 native32 sidecars remain retained.
See main7780-local-verification01-peer-readback01,its failure supplement and the
failed gate's ROOT-RECONCILIATION.json; the failed result is not promoted to pass.

The complete changed-source replacement passed1709 cases:1706 passes,the same
three skips and5124 phases across539 evidence,231 workflow,444 resume,58 scheduler,
73 checkout,187 native-helper,119 sharding and58 finalizer cases. Exact43 frontend
inventory/worker cases and both direct and nested34-case Node fixtures passed.
Component and E2E TypeScript,type generation and Ruff13 passed. All328 deployment
identities were collected in exact order,with no deployment-test bodies executed.
Both original and durably retained native32 receipts prove32 native-zero exits,
64 disjoint cases and192 phases. All3984 source and three runtime bookends match;
Root independently reconciled phases,JUnits,receipts and original process absence.
See preparation03/main7780-local-verification02/ROOT-RECONCILIATION.json beneath the
mac-release evidence directory. The earlier Source04 Linux187 proof remains scoped
to its unchanged helper bytes; local component checks are not whole-release proof.

The real ancestry integration requires ordered parentsa2aa5810 and7780fe2,27
reviewed changed paths versusaa55 and31 versus current main; it is not an empty
substitute for upstream adaptation. Fresh final-source complete CI/Security/Mobile,
CodeQL analysis plus its separate alert verdict,current full shipping-runtime
frontend,actual328 rehearsal and exact-main canonical deployment remain required.
Whole exact-serving production QA and two later serial clean maintenance executions
(second rebuild_count0) precede guarded private-cadence resume. Privacy is live and
the signing secret exists; native activation and actual Mac APK/emulator/store
acceptance remain separate pending boundaries. M15/NFT-016;J20/M22.

## November 3 Directory Publication Ownership: Current Replacement Proof

**Partially fixed; final release acceptance remains pending.** Candidate7c6ee7c
cleared the prior14 PR CodeQL instances, but its exact mergef3a4b148 retained two
new py/multiple-definition warnings828/829 on directory descriptor/stage locals.
All three analyzer jobs succeeded; the separate check still reported two warnings.
Keep codeql-7c6ee7-review01 and the14 contextual fixed-instance records; null
global states are not a claim that every repository alert is globally closed.

The initial values are necessary when directory open raises inside the explicit
operation-outcome boundary. The repair retains descriptor/stage on the existing
publication owner, preserving the None/directory_open state, exact first cause,
already-published bytes and conditional close. No needed initial state was simply
deleted, and no scanner alias, exclusion, rule or exception registry changed.
Eight focused controls cover both publication paths and four error/control kinds.
They use a helper-local synthetic POSIX opener on Windows, actual file publication,
file fsync and stream closure; they do not claim a real Windows POSIX syscall.
All179 preceding test bytes and all original budgets/CLI/runtime behavior remain.

The first Windows516 run is retained FAILED:505 passes, eight new byte-comparison
failures and three original POSIX skips, with1545 phase reports. Its LF-only expected
literal disagreed with the existing writer's native Windows CRLF output. Later
owner/FD assertions in those eight calls were unreached. Separately, the new
controller missed two CRLF-sensitive insertions and raised NameError runtime_before;
its runtime bookends were unverified. Neither failure is erased by source or Linux
passes. See native-exit-integrated516-failed-readback01.

Source04 corrects only the fixture's independent Windows CRLF/POSIX LF expected
literals, selected by real sys.platform before the helper-local proxy. Actual bytes
are not normalized and production formatting is unchanged. The replacement stager
normalizes its own construction input, requires both runtime assignments/sidecars
before admission and preserves the old owner/budget logic. The complete replacement
ran516 cases:513 passes, the same three skips and1545 phases across187 helper,
119 sharding,58 finalizer and152 workflow cases. All328 deployment identities were
collected in exact order with zero bodies; Ruff7 passed. All3984 source and the
actual cfg/wrapper/literal-base runtime bookends matched.

Linux Source04 ran187 passes/561 phases without skips, including all eight opener
controls. Both actual32-shard fixtures prove64 disjoint cases/192 phases and32
source/PID/runtime-bound native-zero receipts, with unchanged realUV numeric139,
deliberate SIGSEGV and refused-scope controls. Root independently read499 pinned
payloads and every Windows phase/JUnit identity; all128 Windows fixture sidecars
are retained durably. See native-exit-integrated516-readback02/ROOT-RECONCILIATION.json
and native-exit-linux187-04/MANIFEST.json. One PID was legitimately reused between
sequential shard lifetimes; retain all64 bindings rather than require64 unique IDs.
Root separated later foreign PID instances using exact seven-fraction UTC strings;
they were never adopted or stopped. Original process/report failures remain retained.

The narrow owned-venv home pin separately qualified actual CPython3.13.14 and139
unchanged compatible packages,600 metadata/startup/tool inputs and3984 source files.
Only the home line changed197 to200 bytes. Native actor0 finished in2.539 seconds
under its independent120-second owner; eleven children were reaped. The earlier
prewrite allowlist refusal remains preserved. See venv-home-pin-actual03/ROOT-READBACK.json.
The global alias, packages, protected55463 and retained diagnostic PG data were not
modified. This runtime qualification does not certify a release or device sign-in.

Fresh final-source CI/Security/Mobile/CodeQL and its separate alert verdict, all328
actual rehearsal bodies, exact-main canonical deployment, whole exact-serving QA
and two later serial clean maintenance runs remain required. Private cadence stays
held. The separate public verifier's150/210 completion fence passed60 offline tests;
its live outer remains unexecuted. Actual APK/emulator/store acceptance is separate.


## November 3 Native Observer CodeQL Repair: Final Acceptance Pending

**Partially fixed; native release remains NO-GO.** The3dfa candidate's
CodeQL workflow succeeded, but independent check125846714795 retained14
actual Python findings on merge9a652/treeae8671: two implicit string-list
concatenations, eleven BaseException handlers and one empty handler. All14
remain historical evidence. No rule, exception registry or suppression changed.
The two intended shell strings now use explicit+; the complete module's
constant-folded AST and command values are identical.

The native observer now gives publication and child resources explicit owners,
classifies errors/interrupts/exits/other controls separately, and preserves the
first observer failure and any already-observed nonzero native exit. Persistent
clock errors cannot bypass stop attempts. An unavailable scheduling clock grants
zero wait allowance, and a stop alone never claims reaping. Original4-second
cleanup and12-minute CI limits, raw streams, CLI, UV activation and runtime
identity checks remain. Independent Source02 review found no remaining material
source issue; fresh native CodeQL and its separate alert verdict are still required.

Source02 retains all original59 tests byte-for-byte and adds120 controls.
Windows ran176 passes plus three original POSIX-only skips across179 cases/534
phases; Linux ran179 passes/537 phases without skips. The integrated Windows
inventory ran508 cases:505 passes, the same three skips and1521 complete phases
(179 helper,119 sharding,58 finalizer,152 workflow). Ruff on seven distinct files
passed; all3984 source byte/metadata bookends matched. All328 deployment cases
were collected in exact prior order, but their bodies have not yet run here.

The integrated controller exited1 after these native commands exited0: its new
reader confused declaration order with sorted shard membership in seven shards.
Retain that observer failure. Separate read-only reconciliation verified every
508 phase/JUnit identity and both ordering contracts without a subject replay.
Both platforms' real32 launcher fixtures prove64 disjoint cases/192 phases and
32 source/PID/runtime-bound native0 receipts. Linux's real uv0.13.7 controls
separately retain numeric139, deliberate SIGSEGV and refused-scope exits. Root
checked487 retained payload pins and current named process dispositions. See
native-exit-integrated508-readback01/ROOT-RECONCILIATION.json and
native-exit-linux179-02/MANIFEST.json.

The first Linux attempt refused before all target bodies because the retained
owned diagnostic PostgreSQL service shared its namespace. Root stopped only that
exact isolated service cleanly and retained its volume/data; protected55463 was
untouched. The fresh namespace02 replay passed with no listener, SQL, install or
external network. Keep setup-refusal01 as zero-case incomplete evidence.

Current3dfa's full frontend passed286 files/2614 tests, type checks, coverage and
production build under shipping Linux Node22.23.4. Its PG21 ran all124 cases/372
phases with native exit0, including the formerly interrupted fresh projection.
That call's79.019s includes seeding; the measured query was0.709002s under the
unchanged10-second assertion. This does not identify or erase the old exit139.
See ci-3dfa-web-review01 and pg21-3dfa-success-review01. Current3dfa Security8/8
and Mobile5/5 also passed, including the corrected18-step/171-command consumer.
These scoped passes do not clear3dfa's14 CodeQL findings or certify its successor.

Privacy9a's separate legacy job125811827031 completed41 passes, one BUG015
failure and three skips across45 cases. Its failed provider-code assertion does
not retain the actual redacted409 body/code; do not infer a particular guard.
The current operational-Matter selector remains pending exact-serving whole-file
acceptance. The three skipped UI boundaries likewise remain unverified; their
banner/trigger/snippet predicates do not establish data or capability causes.
See privacy9a-legacy-failure-review01. No old product cause is claimed from a
different local fixture pass.

Fresh final-source CI/Security/Mobile/CodeQL, all328 actual rehearsal bodies,
exact-main canonical deployment, complete exact-serving QA, and two later clean
serial maintenance executions remain required. Private cadence remains held.
The owned venv's literal-home qualification is not yet executed. Actual APK,
emulator/device sign-in and store distribution remain separate acceptance.


## November 3 Adjacent Workflow Consumers: Retain the Rejected Candidate

**Partially fixed; replacement acceptance pending.** After0fbcbe5b was frozen,
the whole-source consumer audit found three omitted adjacent updates: the
trusted-checkout consumer list still named the retired combined job; the
mobile workflow security test still expected15 setup steps/111 Node commands;
and the A2 runbook named the old governance shard. The complete checkout module
reproduced one failure and38 passes with unchanged3984 source inputs. Its
original source-bound failure remains in native-adjacent-proof01. The mobile
target was not reached: its module import failed because this clone had no
installed mobile js-yaml. Preserve that setup failure separately; do not call
it an executed failing assertion or omit it from verification history.

The checkout contract now names all eight current consumers and rejects an
unknown consumer with or without its own guard. A new negative baseline proved
the initial helper-derived oracle missed an unguarded unknown job: one failure
and one pass in native-unknown-consumer-baseline01, with unchanged source
bookends. The corrected oracle also binds the complete nine-job workflow.
Keep the intervening1261-case/43-frontend component pass scoped; it did not
cover that missing negative boundary. Independent per-consumer controls break the YAML
alias before damaging its own guard, source binding, serving recheck or order.
The mobile source contract retains all nine trust outputs and exact conditional
admission checks with independently reconciled18 setup steps/171 commands.
The runbook points to Batch4's actual governance role. The18-path review remains
valid only within its stated scope; it did not certify these adjacent files.
Complete replacement local component acceptance passed1262 Python cases and
3786 phases, including all73 checkout cases, plus43 Windows inventory/worker
cases; component/E2E TypeScript and Ruff passed. All3984 source inputs matched
before/after. See capacity-local-verification04/INDEPENDENT-RECONCILIATION.json.
These are local component results, not complete release acceptance.

Hosted Mobile run41611293614 on0fbcbe5b independently reproduced the stale
setup count (actual18, expected15) as its only native-harness failure:1523
passes, one failure and two declared skips across1526 cases. Its later171
command-count comparison and action-output assertions were unreached. The
other four jobs passed, including both installed dependency platforms and the
Windows offline job. Those passes do not diagnose the historical Windows
incident. The rejected0f CI/Security runs were cancelled and retained; no
unchanged retry was requested. The corrected mobile case, fresh current full
CI, deployment rehearsal and deployed acceptance remain required. No trust
boundary, side effect or time budget was weakened.

## November 3 Native PostgreSQL Exit Evidence and Fixture Repairs

**Partially implemented; historical CI exit139 remains Inconclusive.** The
failed aa55 PostgreSQL shard21 retained67 completed passes and the next case's
setup, without its call/teardown or a native child-exit receipt. The same uv
version maps both a numeric139 and SIGSEGV to outer139. Neither that result nor
the retained60-second stack dump proves which process failed or its cause.
The separate bounded local diagnostic stopped during retained-data seeding;
its query, plan and ten-second query budget were never reached. Keep its data,
original failure and all later unverified boundaries.

CI now retains a same-runtime native pytest child's planned, started and exited
receipt under the original uv activation. Exact source SHA, child PID, journal,
native exit and publication success must reconcile across all32 shards. The
original twelve-minute job limit, pytest arguments, shard layout and failed
outer-launcher gate remain. Normal139 and signal termination remain distinct;
cleanup exit status cannot certify native completion. M15/NFT-016; J20/M22.

The complete affected Windows component passed233 cases with three explicit
POSIX-only skips across236 collected cases (59 helper,119 sharding,58 finalizer),
705 phase reports,32 actual owned shard receipts, unchanged3984 source inputs
and Ruff. See native-exit-components-windows04/INDEPENDENT-RECONCILIATION02.json.
Earlier31-failure and two one-failure attempts are retained. They exposed a
Windows descriptor/path mode projection, the Windows venv redirector's distinct
PID, and an offline fixture inheriting the parent's SHA instead of binding its
synthetic child SHA. The repairs retain exact same-channel metadata and the
native child/journal PID assertion. The owned Windows replay uses the actual
accepted base interpreter and only the existing pytest site directory; it does
not claim uv activation coverage.

Linux ran all59 helper cases and177 phases without skips or failures, plus
actual uv0.13.7 ancestry/environment controls for numeric139, SIGSEGV and a
refused scope. Runtime, all161 installed package identities and source stayed
unchanged; no new process survived. See native-exit-linux59-01/MANIFEST.json.
This proves the observer's tested boundaries, not a repair of the old crash.
Current-source complete CI and the328-case deployment rehearsal remain pending.

The earlier full Windows frontend attempt is failed/incomplete: its600-second
outer controller stopped it, and13 shipping-trust cases had already failed
under Windows Node24.15. Those cases explicitly require shipping Node22.23.4
and POSIX trust-file controls. Preserve all13 failures and the timeout. Complete
frontend replacement acceptance must run the unchanged full suite in CI's
Linux Node22.23.4 environment, retaining its coverage/type/build gates. The
separate43 passing Windows worker/inventory controls retain their own scope.

## November 3 Release QA: Preserve Every Case Within Separate Job Budgets

**Partially fixed.** Production run41573885495, job125744538058 exceeded its
unchanged38-minute job cap. Its prelude plus completed October13 and Batch3
steps had already consumed2287seconds against2280 before Batch4. Retained
native evidence proves51 October13,3 Batch3 and2 Batch4 passes;52 later Batch4
boundaries remain unverified. No in-flight case identity or product failure is
established by the cancellation.

The release workflow now uses four serial38-minute jobs: October13A40cases,
October13B11cases, unchanged Batch3, and unchanged complete Batch4. Workers1,
retries0, test/request limits, roles, credentials and failure continuation remain.
The independent literal51-case source inventory,172-case tester union, five
version2 envelopes, seven native artifacts and14 current required job names
agree. Retired/unknown October13 names and other roles claiming its project
fail before browser/evidence admission. Historical11-job receipts cannot admit
this current layout. J20/M22 and release M15/NFT-016.

Local candidate based on aa55ebc00bfb7676a5b3c728459eef0667833b30 passed all1189
Python cases (539 evidence,152 workflow,440 resume,58 scheduler),3567 phases,
and11 frontend source-inventory cases. Component/E2E TypeScript and Ruff passed;
3982 tracked source inputs were identical before/after. Retained proof:
capacity-local-verification02/INDEPENDENT-RECONCILIATION.json. Preserve the first
Ruff failure and source-only intermediate refusals. Final frozen-source CI,
complete replacement deployment rehearsal, and every new exact-release
production job remain required; neither historical case sums nor local passes
prove the new whole jobs fit their cap. No production QA closure is claimed.

## November 3 Windows Vitest: Bind the Actual Pinned Path Producer

**Partially fixed.** The original local Vitest run exited1 with zero tests; its
JSON reporter omitted the startup error. A separate default-plus-JSON diagnostic
exposed VITEST_HOST_FORK_CONSTRUCTOR_REFUSED at selectHostForkArguments.
Hash-pinned Vitest uses pathe for its warning-preload argument, producing forward
slashes on Windows; the adapter compared that argument with native backslashes.
The old unit fixture constructed both sides with node:path and hid the mismatch.

The adapter accepts only the pinned producer's Windows slash/drive spelling.
It retains every installed-file hash, descriptor/metadata check, exact seven
arguments, warning filename and extra-preload/loader/TLS refusal. Its full32
controls retain the prior27 and cover the actual installed producer and malformed
path spellings. Actual Windows Vitest ran all32 plus all11 source-inventory
cases,43 passes with zero failure/skip/pending/todo. Both project type checks and
Ruff passed, with unchanged full source bookends in the same retained component
proof above. Other consumers were audited; vitest.config.ts owns this pool.

The separate main9a mobile CI node-trust refusal is not this Vitest defect. It
happened before dependency installation/audit and remains Inconclusive; the
candidate's clearer native refusal classification is observability, not proof
of its underlying repair. Full current-source CI and release evidence remain
pending. No historical failure is erased by these local component passes.

## November 3 BUG-015: Operational Fixture Admission, Production Proof Pending

**Inconclusive** for the historical production cause. On serving release
`6a7463e465e6af7213bd335a9991517a1677ada7`, prod-verify `41573885495`, legacy job
`125713415855` reached HTTP409 and parsed JSON, then failed the exact
`paid_provider_blocked_for_test` assertion. The actual code/reason and target
lifecycle state were redacted; neither a product-guard defect,504 nor a paid
provider call is established. Preserve its41passes,1failure and3skips.

The source-proven fixture weakness was its historical/arbitrary Matter choice
after discarding lifecycle fields. BUG-015 now selects and revalidates a current,
authorized operational Matter through marked, bounded read-only requests. The
single POST,240s test/200s POST budgets and exact409/code/detail assertions remain
unchanged. All22 offline selector controls and the complete479-case evidence
module passed on the local candidate based on `05db5c7d`; E2E TypeScript passed.
See `tests/e2e/support/operational-matter-fixture.ts`, its Node regression and
`apps/api/tests/test_prod_playwright_evidence.py`. This local component proof does
not close BUG-015: fresh complete CI and the entire exact-release deployed legacy
file remain required. The calendar, mobile-invoice and OCR skips remain unverified.

## November 2 B4-ADJ-28 Browser Selector: Focused Replay Passed

Partially fixed/NO-GO. CI41469295739 on1a4 has742browser passes,21explicit
skips and2failures, zero retries/global errors. Both failed before IR101 in the
new four-case module: an exact wrapping-label lookup missed the correctly named
combobox. Both page contexts and a native Chromium two-viewport probe preserve
the diagnosis. Use an exact named-role selector, retain all deeper assertions
and run all four actual changed journeys before full CI/Docker freeze. All four
passed actual built1a4 Docker with native JSON/XML/progress reconciliation,
zero skips/retries and unchanged timeouts. E2E typecheck also passed. Preserve
the first two infrastructure-only attempts separately (reporter binding, then
missing canonical public proxy); neither reached the selector. Full09 is
intentionally interrupted/reaped with699complete PG passes/2097passed phases,
zero failed phases and all765 full-gate browsers unexecuted. The
complete backend gates passed10997API cases/3665explicit skips and3654PG cases;
those source-bound components do not make the failed whole CI green. Preserve
the incomplete local native run, all failures and setup errors. No runtime,
permission, timeout, retry or Mac/app/0008 change is justified by this defect.

## November 2 B4-ADJ-27 Offline Governance Fixture: Acceptance Pending

Partially fixed/NO-GO. Hosted286 CI retained126 failed calls in the complete
deployment-hardening module. The fake Git commit adopted the real enabled policy
but declared none of its evidence committed, so unrelated guard tests stopped
early. Keep the original74 explicit/11 truncated evidence rejections,29 missing
fixture outputs and12 stderr mismatches; replacement must execute all siblings.
Use an explicit synthetic baseline and independently prove the real committed
state/evidence path, with all existing invalid-state and drift guards unchanged.
Docker08 stopped intentionally after62 complete PostgreSQL passes/186phases;
the rest of3654 and all765 browsers remain unexecuted, not green or skipped.
Complete network-disabled replacement passed300/300 and900phases, preserving all
298originals and126former failures with0skips/retries. Parent native XML/journal
reconciliation passed. Fresh CI/Docker/main/live and both Excel updates pending.

## November 2 B4-ADJ-26 Mandatory Public Case Identity: Acceptance Pending

Partially fixed/NO-GO. Exact00bfb QA41428563260's Oct13 role retained54actual
passes and54unexecuted Batch4 obligations, not54skips or failed assertions.
Independent reporter/checker query tokens and UUID redaction disagreed on two
route-bearing titles; discovery exited0 but mandatory inventory refused before
execution. Keep both redactors/privacy fences and all36/14/2/2 role obligations.
Use stable public workflow labels for the two reported routes without changing
their input URLs, add collection-time privacy rejection and inventory regression,
then prove real reporter discovery and all original production cases on the final
release. Do not waive missing/extra/substituted/skipped/retried evidence.

Targeted IP component01 retained126P/8F, with the entire foreign-associate module
unexecuted after a worker-start timeout. Component02 collected all five modules:
158P/1F, the unchanged instrument-payload setup exceeding15s. New pagination,
denial and parent101 assertions passed there; no full acceptance is inferred.
Correct accessible casing, fill pending options deterministically, and use real
focus/paste input for text fixture values while retaining every payload assertion
and the original deadline. Complete replacement module/Docker/live gates pending.

## November 2 B4-ADJ-25 Combined Pagination: NO-GO Until Acceptance

Partially fixed. Integrated PR572391908db locally before freezing another long
gate. Two00bfb tester failures remain source-bound historical findings, not a
proven HTTP root cause. Review reproduced an adjacent next-page503 causing the
query to report isError while retaining data; prior page-wide guards hid that
data and its retry control. The Parent IR picker also lacked continuation beyond
100. Correct both with explicit bounded read continuation and transient-only
cache retention; authorization/policy/unknown failures stay closed. New unit
and browser regressions and privacy-safe dated diagnostics are in progress.
No full-Docker, merged-main, deployed or final-workbook promotion yet.

## November 2 Independent CodeQL Alert811: Release-Gated

Partially fixed/NO-GO. Actions CI41413848035 succeeded on BEFA, but its separate
CodeQL check125173071409 failed with one complete annotation at the conditional
test target. This check was missed before the long local gate. The corrected
fixture uses one unconditional expected relative target, with original reparse
rejection and outside evidence assertions unchanged. No scanner suppression.
Retain BEFA's completed457-case native group and all partial/interrupted evidence
without treating them as acceptance of the corrected tree. Fresh native test,
all hosted checks, full Docker, merge and exact-serving replay remain required.

## November 2 Specialist Prefix And Reused-Journey Contract: NO-GO

DB092 CI41407189368 PG6/8 retained two actual global-index work failures,
11205/10680>2048; each shard151passed/1failedcall, all152setups/teardowns pass.
PG13/14 separately fail the direct stale-team journey call after its statistics
argument changed. This was missed caller propagation, not another DB defect.
Retain all four complete native artifacts and inspect the aggregate failure
separately; no blanket timeout or flaky classification. Runtime prefix fix
passes4controlled20k profiles/12phases on frozen WIP; caller matrix now4cases.
Original budgets, negative policy checks and SQLite path remain unchanged.
Final-source full Docker/CI/main/live and paired Excel publication still open.

## November 2 Disclosure Loading: Partially Fixed, NO-GO

Docker02/1c failed the fresh-mixed physical-work case after successful setup:
disclosure hydration, not outer family selection, repeatedly scans tenant
versions under custom/auto planning. Raw first/cursor plans, exact SQL/bindings
and valid-index catalogue are preserved. Runtime tenant-key reuse and a new
default-join fresh-mixed profile are candidate changes, not verified fixes.
Original bounds, complete unique predicates, negative integrity and all other
profiles remain. Require focused PostgreSQL and full replacement Docker/CI/
main/live plus actual paired Excel publication. No Mac/app/0008 work included.

November2 integration: B5 focused2+14 cases passed, but new canonical00bfb7fc
requires replacement combined-source acceptance. Earlier Docker03 stopped at a
Docker image-inspection timeout before builds/native/browser cases; discovery
alone is not a pass. No production or workbook verdict is promoted from B5.

Combined-tree review adds analyzed/unrefreshed specialist profiles rather than
warming away the prior risk, and rejects fixture-root junctions before alias
cleanup. Frozen WIP adverse20k-row hidden-next-page case1/1 passed; Windows
helper60actual=54passed/6symlink-privilege skips/0failures. The actual root
junction ordinary-entry case passed; unavailable aliases remain unverified.
Full final-source Docker/current CI/main/live proof and Excel publication remain
pending. This does not close the retained earlier-source specialist failure.

## QA30 — Native fixture host completion, November 1, 2026

Verdict: **Partially fixed**. J20/M22/US-MOB-01..08. Existing V1 and queue/privacy
producers lacked an executable Mac host bridge. The new bridges preserve normal
API authentication, source/build/device admission, finite original budgets and
uncertain-outcome refusal. Descriptor publication, retained worker execution,
cloud/nonlocal refusal, deadline expiry and emulator/host-origin mapping have
offline regression proof. Canonical private create/update remains backward
compatible; no owned root or uncertain mutation is silently replaced/replayed.
V1 Node70/Python101/inventory7 and Queue/Privacy+CX207 scoped checks pass.
Full current-source83-case Android/iOS workflows remain unexecuted, so this is
not native or production closure. Exact logs/hashes, actual historical artifacts
and remaining boundaries are in [the checkpoint](mobile/NATIVE_COMPLETION_2026-11-01.md).

The first public bridgefa8ef620 retained four actual Linux fixture-host failures.
Portable real Python/owned-venv tests preserve production refusal. Appium peer
review additionally reproduced omitted main-lock reconciliation and dot-dot-name
runtime admission; both now have fixes and regressions. Combined282/282 Mac
controls pass, with replacement hosted and native verification still required.

## October 29 PostgreSQL Provenance Work #558

Not fixed. The unchanged API reproduced
CI shard22's820-work failure: the200-record page inspected20,400 provenance
rows under both ordinary and adverse plans. Split its required import/audit
EXISTS into independently correlated lookups, preserving exact tenant/source/
docket proof and manual-date behavior. Original bounds remain unchanged;
supplemental bitmap/proof-branch work and future per-shard full-plan retention
are included. The first candidate still failed both provenance scale checks:
20,400 versus820 and1,396 versus228 (2,741 including bitmap ownership). Its
nineteen-case run completed12passes/two failures, interrupted retained-scale
and leftfour cases unreached. No complete replacement or native pass is inferred.
A second unverified candidate adds the full tenant/source/docket proof index
and scalar point lookups; actual generic plans and eight cross-dialect migration
cases join the unchanged original bounds in the replacement proof closure.
That second candidate still failed the200-row path in allthreeprofiles, while
the retained-width/date-category case passed. The later retained-scale call
timed out before its post-fixture artifact, and sourcefacts remainedunreached.
Candidate three's actual focused run failed all three profiles: 40,400 relation
work and 41,000 owning proof work versus820. Allthreecasephases and the strict
source/runtime/cleanup/output audits completed; the product remains Not fixed.
Candidate four uses a tenant-fixed ordered tuple seek with exact policy outside
the one-row barrier, retaining the unique import-row scalar without its redundant
limit. Candidate four also failed all three actual profiles: 162,400 relation /
163,000 proof work versus820; continuation812/815 stayed within820. Source,
cleanup and typed output audits passed, with33ownedgroups closed. A diagnostic
test change now captures the exact live case's index catalog and separately
estimates index eligibility with transaction-local sort disabled. That is not
a production planner change or a repair. The completed same-case diagnostic
proved the new index present and eligible, with stale estimates choosing the
old scan/sort at8.20 over the ordered index at8.29. Candidate six subsequently failed all three profiles; candidate seven remains
unverified. Two new PostgreSQL/SQLite
wrong-successor/foreign-source cases
extend the required original27identities to29cases/87phases. Actual plans and
the complete same-source replacement remain pending; no limits are increased.
See [actual diagnosis, source scope and open verification](mobile/PG22_PROVENANCE_PLAN_REPAIR_2026-10-29.md).

## October 29 iOS Autolinking Environment #558

Partially fixed; actual Pods/native replay remains pending. Real A8 Expo
prebuild succeeded, but CocoaPods-to-Node autolinking hit four unreviewed Expo
switches. A read-only actual-constructor stop captured their names; the repaired
host admits only their finite source-defined values, preserving all trust,
owner and deadline fences. Focused2/2, tooling381/381 and the full33-module
functional inventory1,264 passed/two existing Windows skips are complete, with
zero failures/cancellations/todos and owned closure. No native pass is inferred.
See [scoped evidence and remaining work](mobile/IOS_POD_ENVIRONMENT_REPAIR_2026-10-29.md).

Current `108a2215` CI separately failed PostgreSQL shard22: the minimal portfolio
export's provenance work exceeded its unchanged `4 * 201 + 16` bound. Retain
116 passes/one failure and the complete uploaded artifact; the test wrote its
EXPLAIN plans outside that artifact's paths, so its exact historical plan was
not recovered. Reproduce the original query and retain default/adverse plans
before accepting a bounded repair. No rerun, index assumption or raised budget
closes this failure.

## October 29 Native Source Observer #558

Partially fixed; measured/native acceptance remains open. The retained 1,262-case
measured run has eight failures and exceeds its raw-output limits. Actual Node24
controller defaults were absent from the exact startup allowlist. An isolated
real-CLI baseline/candidate/changed-flag reproduction passes; the repair retains
unknown-flag fallback and native entry refusal. Reconcile every dependent source
pin and regenerate the bootstrap with exact AST/byte proof. The complete updated
functional inventory passes 1,262/1,264 with exactly two existing Windows skips,
zero failures/cancellations/todos and owned closure. This is not replacement
measured or native evidence. See
[the scoped reproduction and remaining gates](mobile/SOURCE_OBSERVER_REPAIR_2026-10-29.md).

## October 31 Ram Batch 4 (CaseOps_Bugs (4).xlsx)

Source: Ram's 2026-10-30 workbook, 17 populated rows (BUG-001..BUG-016 and
ENH-017), all reported on Chrome desktop in test-legal. Integration branch
`codex/ram-bugs4-20261031` merges twelve lanes (`codex/bugs4-<lane>`) cut from
01be7b86. Production verification has not run: the deploy is pending, and
BUG-003..006 also need the IPLF-027B A1 release and the A2 governance enable.
Every row below is therefore `Inconclusive - complete local proof; production
verification as the reporting tester pending`. Local proof means the named
non-`[prod-only]` Playwright tests passed on desktop and mobile against the
lane build, plus the listed pytest/vitest; it is not a production verdict.
`[prod-only]` tests and the control crawl's locally skipped routes have not
executed anywhere yet. Merged-tree verification is also pending: no typecheck,
vitest, backend suite or batch-4 Playwright result is recorded on the
integration HEAD after the 2026-11-01 lane merges and the integration fixes
2d053832 and d1a02940, and all four must run before release. Release
dependencies: migrations `20261031_0001` (IP document taxonomy backfill,
trigger `release_backfill`, which Ram's Classification depends on) and
`20261031_0002` (IP rule-set company ownership, IPLF-027B A1) are not on main
and must deploy from main. An independent review
found blocking or major defects in every lane's first implementation, and a fix
pass closed them before merge; the reasons are recorded in
`docs/BUG_REOPEN_LEARNINGS_2026-10-31_RAM.md`. Production runs are signed in as
Ram on test-legal through the batch-4 tester projects; a `[local-only]` test
does not run there and is recorded as such, not as a pass.

- BUG-001 New trademark does nothing. Status: Inconclusive - complete local
  proof; production verification as the reporting tester pending. The panel
  renders under the page header, scrolls into view and focuses Docket title;
  the new docket is selected by server id. Evidence:
  `tests/e2e/ram-2026-10-31-ip-create.spec.ts:216` and `:228` [mobile];
  `test_ip_manual_docketing_without_plan_20261031.py` (ip:write, not a plan,
  decides access); `IpTrademarkCreatePanel.test.tsx`. Commits
  4d074179..f53b3131. The first review found two older specs still driving the
  removed form (blocking); iplf-031b, ram-2026-08-01, iplf-040b/041/042/049 now
  drive the new panel. Open: each production run leaves one stamped document
  because IP documents have no retire path (B4-ADJ-07). That breaks the new
  AGENTS.md fixture rule, so before release the owner must record a residue
  exception or the upload half moves to `[local-only]`; triage probe docket
  7ece82b7-f2fb-46db-bb09-2487ca1df185 remains for owner retirement.
  Adjacent (PR #571, 2ff7ca05): under CI timing the coverage-decision band's
  loading placeholder above the docket collapsed after the new docket had
  scrolled into view, pushing its heading off screen; the band now holds no
  place while loading unless opened through `#coverage-decisions`
  (`apps/web/app/app/ip/page.test.tsx`).
- BUG-002 Classification dropdown shows no classes. Status: Inconclusive -
  complete local proof; production verification as the reporting tester
  pending. (a) Nice class: a catalogue picker in create, opposition and
  post-registration; each class row records its edition and stays readable
  after the 2027-01-01 switch (`test_ip_nice_classes_20261031.py`,
  `test_ip_trademark_class_rows_20261031.py`, `IpDocketClassScope.test.tsx`).
  (b) Documents Classification comes from workspace provisioning, never from
  the seed endpoint: `tests/e2e/ram-2026-10-31-fixture-honesty.spec.ts:117`,
  `:131` [local-only] and `:176` [mobile]; guard
  `apps/web/lib/e2e-document-taxonomy-seed-guard.test.ts`. The production
  classified upload is `tests/e2e/ram-2026-10-31-ip-create.spec.ts:216` and
  `:228` [mobile]: `uploadClassifiedDocument` (`:172-210`) asserts at least 14
  active classifications, selects one and uploads through the UI with a 200
  `created` outcome. For test-legal the entries come from the
  `20261031_0001` backfill (`release_backfill`), proven by
  `test_ip_document_taxonomy_defaults_migration_20261031.py`; the local
  journeys used tenants provisioned at enablement. The first review rated
  BUG-002 Partially fixed (bare class inputs on opposition and
  post-registration, older specs on the removed form); fixed before merge.
  Open: Ram's Classification depends on `20261031_0001` deploying from main,
  and no browser journey ran against a backfilled tenant; the
  provisioning-audit assertion (fixture-honesty `:131` and the `if (rt.local)`
  count check at `:68`) runs locally only; opposition and post-registration
  challenged scope carry no `nice_edition` (backend contract decision).
- BUG-003 Governed rule dropdown empty; BUG-004 Working calendar dropdown
  empty; BUG-005 Propose calendar version does nothing; BUG-006 Propose rule
  does nothing. Status (each): Inconclusive - complete local proof; production
  verification as the reporting tester pending. Pickers and proposal forms read
  the server governance projection; activation previews impact and sends that
  preview's token; v2 supersedes v1 only with an explicit tick; responsible and
  backup pickers offer exactly `eligible_responsible_membership_ids`; a
  proposer can withdraw a working calendar (POST
  `/api/ip/working-calendars/{id}/withdraw`, audited). Evidence:
  `tests/e2e/ram-2026-10-31-governance-ui.spec.ts:189`, `:250` [mobile],
  `:282`, `:333` [mobile], `:357` [local-only three-person activation];
  `test_ip_rule_governance.py`, `test_ip_rule_governance_projection.py`,
  `test_ip_deadline_workflow.py`, `test_ip_opposition_opponent_workflow.py`,
  `IpDeadlineGovernanceCard.test.tsx`, `PersonPicker.test.tsx`. Commits
  758e349c..bad7af60. The first review rated BUG-003 and BUG-006 Partially
  fixed (blocking: the client acknowledged the activation impact review on the
  user's behalf; opponent Propose deadline dead-ended on a bare 409) and
  BUG-004/005 Properly fixed locally; the fix pass closed the named defects.
  Open: one skipped backend test in the lane suite was not investigated, and
  the control crawl was not run for this lane; production is reachable only
  after A2 sets
  `deploy/ip-rule-governance-state.json` enabled; Ram alone can propose but
  activation needs two other approvers, so production shows the pending or
  `no_other_approver` state and the three-person journey is local only. Owner
  decisions pending: dropping the pasted SHA-256 field, and working calendars
  staying writable while the flag is off. The rule-needs-active-calendar check
  is client-only (B4-ADJ-08). Production probe calendar
  189148f7-0b1b-4b6a-9914-fbc30b877da2 / version 02517dd9-d5d4-4ffc-a903-abbacf89fbfa
  awaits withdrawal.
- BUG-007 Select Matter dropdown overlaps and cannot be searched. Status:
  Inconclusive - complete local proof; production verification as the
  reporting tester pending. `components/app/MatterPicker` (server search,
  cursor paging, stated 50-row page) replaces the Radix list on the Access and
  links tab, portal invite and research reviews; Enter searches instead of
  submitting; a role change keeps the Matter and anchors the reason; a disposed
  Matter in the Operational role is a 409, not a 500. Evidence:
  `tests/e2e/ram-2026-10-31-matter-links.spec.ts:259`, `:318` [mobile], `:353`
  [mobile][local-only portal invite]; `IpMatterLinksPanel.test.tsx`,
  `research/reviews/page.test.tsx`, `admin/page.test.tsx`. Commits
  e3d2b5b2..625fc520. Open: the portal-invite proof is local only because
  Ram's portal:invite capability in test-legal is not established; the
  invitation API itself bypasses ethical walls (B4-ADJ-01); MatterPicker cannot
  fetch by id a Matter that a caller pre-fills from outside the loaded pages
  (no current caller does).
- BUG-008 Instrument dropdown shows only Select. Status: Inconclusive -
  complete local proof; production verification as the reporting tester
  pending. Instruments come from the validator's own predicate
  (`docket_scoped_document_links` plus batched document access before the
  bound), with in-form upload including the corrected deed and server-stamped
  transaction time. Evidence: `tests/e2e/ram-2026-10-31-recordals.spec.ts:221`,
  `:227` [mobile]; `test_ip_recordal_instruments_20261031.py` (walled colleague
  404, co-linked deed 422, deadline-linked deed 201, truncation),
  `test_ip_madrid_document_refs_20261031.py`. Commits be56d2d4..af759d9c.
  Open: each production run retains one uploaded instrument on a retired docket
  (B4-ADJ-07); the docket-scoped document list is direct-links only
  (B4-ADJ-06). Note: the reported URL is `/app/ip/records`; the fix lives on
  `/app/ip/recordals`, the post-registration recordal workflow.
- BUG-009 Approved associate empty; BUG-010 Approved Matter assignment not
  clickable; BUG-011 Accepted client instruction not clickable; BUG-013
  Estimate empty. Status (each): Inconclusive - complete local proof;
  production verification as the reporting tester pending. Options come from
  GET `/api/ip/foreign-associate-instructions/create-options`, built on the
  create validator's predicates and a canonical jurisdiction vocabulary
  (Indian state/court codes such as SC and MH no longer resolve to countries);
  blockers are role-aware and deep-link to the view that acts (`?view=access`,
  Documents tab); Assign counsel takes a budget currency. Evidence:
  `tests/e2e/ram-2026-10-31-foreign-associates.spec.ts:386`, `:391` [mobile]
  (fresh Matterless record created through New trademark, every prerequisite
  made through the form's links, instruction created then retired) and `:407`
  [local-only BUG-010 GBP assignment]; `test_ip_foreign_associate_create_options_20261031.py`,
  `test_ip_jurisdictions.py`, `foreign-associates/page.test.tsx`,
  `outside-counsel/page.test.tsx`, `lib/ip/jurisdictions.test.ts`. Commits
  abe3dd87..1edebe6a. The first review rated BUG-010 Partially fixed (blocking
  wrong-view link); fixed in bcb7d287. Open: the counsel profile is retired by
  API because no edit screen exists; no firm-side path records an offline
  client instruction for foreign filings (owner scope); see B4-ADJ-14.
- BUG-012 Registry legal record dropdown shows only Select Record. Status:
  Inconclusive - complete local proof; production verification as the
  reporting tester pending. Server-side `record_type=trademark` docket search,
  no auto-selection, `?docket=` deep link that follows navigation, honest
  application-less docket state, phone-width decision lists, field-anchored
  409/404. Evidence: `tests/e2e/ram-2026-10-31-registry.spec.ts:320`, `:327`
  [local-only application-less docket], `:349` [mobile];
  `test_ip_registry_docket_eligibility_20261031.py`, `registry/page.test.tsx`,
  `lib/ip/registry-evidence.test.ts`. Commits b13630f4..1be45481. Open:
  imported registered marks still read Draft (B4-ADJ-11); `identifier_kind` is
  not enum-validated and a cross-docket target is 404, not 422 (B4-ADJ-12);
  wide tables (B4-ADJ-13); CourtReferences still auto-selects (B4-ADJ-21);
  the lane has no base-commit reproduction: its vitest and Playwright
  failures on the old code were reasoned, not run, which the bug protocol
  requires; triage probe registry link 83b46b3c in test-legal awaits
  retirement.
- BUG-014 Journal intake list validation error. Status: Inconclusive - complete
  local proof; production verification as the reporting tester pending.
  Structured captured evidence with field-anchored 422s, `parseNiceClasses`,
  canonical profile jurisdictions, server-side correction search, 409
  `journal_entry_already_recorded` pointing at the visible entry, recorded
  entries shown outside the capture gate, and one visibility predicate that
  keeps unlinked entries behind the docket wall. Evidence:
  `tests/e2e/ram-2026-10-31-watch.spec.ts:300`, `:307` [mobile]; iplf-052
  replays the intake form's exact request; `test_ip_journal_watch.py`,
  `watch/page.test.tsx`, `lib/ip/journal-capture.test.ts`, shared fixture
  `apps/api/tests/fixtures/journal_capture_web_payloads.json`. Commits
  b3243adb..333d02a2. The first implementation added a new ethical-wall leak
  (unlinked entries visible tenant-wide) that review caught. Open: workspace
  limit 250 without a total (B4-ADJ-05); the double-call CTE 500 is fixed for
  watch only (B4-ADJ-10); "recorded by me" covers the last 500 capture runs;
  no API changelog for the stricter contract; no automated journal source
  exists, which the page now states; scheduler, entitlement and
  device-similarity items (B4-ADJ-20).
- BUG-015 Autonomous full-application testing request. Status: Inconclusive -
  complete local proof; production verification as the reporting tester
  pending. Mapped in the PRD to FT-099, the tester-tenant control crawl, and
  answered with the crawl plus the Madrid/client-portal/renewals sweep: grants
  are offered only when publish accepts them (`_grant_publication_block`), a
  fee transaction needs an active cost, renewal progression offers evidence
  selects instead of four ID inputs. Evidence:
  `tests/e2e/ram-2026-10-31-control-crawl.spec.ts:152` (skips reported-record
  routes locally at `:154`), `tests/e2e/ram-2026-10-31-madrid-portal.spec.ts:79`,
  `:144` [mobile], `:162`, `:192` [local-only publish], `:269` [mobile], `:282`;
  `test_portal_ip_shareable_documents_20261031.py`, `test_portal_ip.py`,
  `test_ip_renewal_transition_references_20261031.py`. Commits
  6144a8bd..65461d8f. Open by scope: the crawl checks controls on its route
  list and stops at record selection on per-record forms, so it is not the
  autonomous end-to-end QA the row asks for; no E2E drives renewal progression;
  shareable-document list has no ethical-wall test; Madrid designation member
  code and office are free text; Parent IR has no search beyond the latest 100;
  possibly dead opposition selects (B4-ADJ-22); the spec fails
  `tsc -p tsconfig.e2e.json` with TS2345 (B4-ADJ-24).
- BUG-016 Invoice PDF unreadable. Status: Inconclusive - complete local proof;
  production verification as the reporting tester pending. Root cause: fpdf2
  `Table.row()` copied the title bar fill into every body cell (regression from
  d57a2547, BUG-033) and a `set_y(-14)` footer forced a blank page. Fixed with
  a neutral table graphics state, a footer hook, status-aware titles, in-product
  Issue (invoices:issue) and owner-only Void (invoices:void) that zeroes the
  balance and leaves KPIs and the brief, and profile editing of GST, rates,
  terms and billing mode. Evidence:
  `tests/e2e/ram-2026-10-31-invoice-pdf.spec.ts:394`, `:401` [mobile] (stamped
  QA matter and invoice number, profile compared read-only before and after),
  `:408`/`:416` [local-only issue], `:424`/`:432` [prod-only, the reported
  INVR-2026-028 and INVR-2026-068 by server id];
  `test_bug016_invoice_pdf_legibility.py` with the raster check across all
  five PDF generators and the dark-on-dark negative control
  `test_bug016_raster_check_flags_dark_text_on_a_dark_fill` (`:429`), the
  contrast measurement living in `apps/api/tests/pdf_legibility.py`;
  `[prod-only]` `:424`/`:432` have not executed anywhere yet;
  `billing/page.test.tsx`,
  `admin/matter-billing/page.test.tsx`; hari BUG-052/BUG-055 specs now parse
  PDF content. Commits a61d68f3..bd9d8cd1. The first review rated it Partially
  fixed (two blocking: void left totals in KPIs; no issue path). Open:
  test-legal's default billing profile 255ae52a-dfb4-4ff5-bfe0-98c773190e0d
  still carries spec-written GST off and 47-day terms; it is now correctable
  in product but needs the tester or owner to correct it; the
  `ram-2026-09-05-bugs.spec.ts` billing-profile save case is `[local-only]` and
  runs in no canonical config; GST Rule 46 elements, per-line quantity/rate, a
  Unicode font (rupee sign, Devanagari) and NEEDS_REVIEW approval, manual
  payment and credit notes are not built.
- ENH-017 Calendar Year view. Status: Inconclusive - complete local proof;
  production verification as the reporting tester pending. Bounded
  `/api/calendar/summary` sharing the month list predicates; Year tab with URL
  state, legend, roving tab stop, per-quarter .ics named by range; phone Week
  stacks and phone Month shows labelled counts; month step clamped. Evidence:
  `tests/e2e/ram-2026-10-31-calendar-year.spec.ts:269`, `:273` [mobile 375px];
  `test_calendar_year_summary.py`, `calendar/page.test.tsx`. Commits
  20562025..92c9a21f. Open: Back uses `replaceState`; Year dots rely on colour
  on touch screens; no PostgreSQL EXPLAIN or index on `hearing_on`/`due_on`;
  tasks cannot be cancelled (product gap); the provider panels now render below
  the grid at every width (owner awareness); `display_type` drift (B4-ADJ-04);
  the phone header wraps Previous and the period label onto different rows;
  calendar-copy previews show undecoded HTML entities (B4-ADJ-23).
- Docket sweep (adjacent, Phase 1 audit): IP internal readers silently
  truncated at the first page. Status: Inconclusive - complete local proof;
  production verification as the reporting tester pending (the lane itself is
  Partially fixed: B4-ADJ-05 remains). Control report, review, daily docket and
  report preview read the visible population in one statement with chunked
  serialization; linked documents and Madrid designations are complete with a
  true total; calendar-copy reviews report a total; offset-list clients page
  to exhaustion and reread on a mid-read change; the recordal relationship-cycle
  check reads every docket (2d053832, found at integration). Evidence:
  `tests/e2e/ram-2026-10-31-docket-sweep.spec.ts:84`, `:94` [mobile], which
  exercise only the `total === 0` empty-state branch (`:61`) locally and almost
  certainly in production, because calendar-copy reviews cannot be created
  through the UI; the over-100 behaviour is proven only by vitest (100 of 137)
  and the pytest population tests:
  `test_ip_docket_full_population.py` (chunk 40, 154 dockets, mid-read update),
  `test_ip_detail_lists_complete_20261101.py`, `lib/api/ip-offset-lists.test.ts`,
  `lib/ip/docket-dropdowns.test.ts` (bare first-page docket reads are allowed
  only in `app/app/ip/page.tsx`; the allowlist covers the whole file, so it
  also hides the Documents Linked docket picker, B4-ADJ-18). Commits
  6f0ecd7b..2952574f, 2d053832.
- Integration fixes: e5262ef0 keeps self-addressed validator messages free of
  the field prefix (lanes re-fixed the 422 double prefix; the integration
  version is kept, `test_problem_details.py`); a duplicate TypeScript field
  produced by a merge was removed; openapi-types.ts regenerated from the merged
  schema.

Adjacent defects found by the same audit. Each carries a bug verdict; the
enterprise-ledger status is named where one exists:

- B4-ADJ-01 Portal invitation ethical-wall bypass. Status: Not fixed
  (enterprise gap EH-B4-01: Missing). POST
  `/api/admin/portal/invitations` (`api/routes/portal.py:1000`,
  `services/portal_auth.py:173`, Matter check at :237-248) validates only
  `Matter.company_id`, with no Matter access or ethical-wall check, so a walled
  admin with portal:invite can grant a client portal access to a walled Matter
  by id. The picker is wall-scoped; the API is not. Also
  `list_admin_ip_grants` shows walled docket titles to a walled manager.
- B4-ADJ-02 Status: Not fixed. Raw internal-id inputs: `drive/page.tsx:222` and
  `mailbox/page.tsx:267` ("Matter id for actions"),
  `calendar/conflicts/page.tsx:64` ("Matter id for accept"),
  `admin/notifications/page.tsx:318`, `matters/[id]/audit/page.tsx:158`,
  `IpOppositionSharedWorkflow.tsx:417` ("Target record ID"),
  `IpOppositionSpecializedPaths.tsx:304` ("Related application ID") and its
  free-text rule versions at :310-318, `IpPostRegistrationWorkspace.tsx:616`
  ("Rule version"); the client portal renders `JSON.stringify` of publication
  rows (`app/portal/ip/[id]/page.tsx:51`).
- B4-ADJ-03 Status: Not fixed (EH-B4-02). Matter lists capped at 100 and
  filtered on the client:
  `notices/page.tsx:233` feeding the unsearchable filter at :949,
  `drafting/page.tsx:27` and `recommendations/page.tsx:27` (limit 200 against a
  server cap of 100), `portfolio/page.tsx:42` (limit 500). Older Matters
  silently disappear. Convert to MatterPicker or server search.
- B4-ADJ-04 Status: Not fixed. Schema drift: web
  `calendarEventRecord.display_type` is optional
  (`apps/web/lib/api/schemas.ts:2234`) while the backend requires it.
- B4-ADJ-05 Status: Not fixed (EH-B4-02). Watch workspace truncation:
  `fetchIpWatchWorkspace` sends
  `limit=250` (`apps/web/lib/api/endpoints.ts:12520`) and
  `IpWatchWorkspaceResponse` (`schemas/ip_watch.py:463`) has no total or
  has_more, so profiles and hits past the bound are dropped silently.
- B4-ADJ-06 Status: Not fixed (EH-B4-03). Docket-scoped document list returns
  direct docket links only
  (`services/ip_document_workflow.py:390`, `event_ids=set()`), while recordal
  and Madrid validators accept event- and deadline-linked documents. Consumers
  needing a picker-equals-validator test before widening:
  PatentApplicationWorkspace, PatentParties, PatentPriorities,
  PatentProceedingsWorkspace, PatentProsecutionWorkspace, PatentFamilyWorkspace,
  SpecialistWorkflows, SpecialistWorkspace, foreign-associates. Madrid
  "Linked document" and PatentApplicationWorkspace "No source documents" have
  no in-form upload.
- B4-ADJ-07 Status: Not fixed (EH-B4-04: Missing). No document retirement
  path: IP documents cannot be retired, so every production run of the
  ip-create (`ram-2026-10-31-ip-create.spec.ts:216`, `:228`) and recordals
  (`ram-2026-10-31-recordals.spec.ts:221`, `:227`) journeys retains one
  stamped document. These batch-4 production runs break the new AGENTS.md
  rule against production specs creating a record type the product cannot
  retire. Release blocker: before release, either the owner records a residue
  exception (record type, per-run count, cleanup owner) in this ledger, or the
  upload half moves to `[local-only]`. Needs a product retire path in the
  long run.
- B4-ADJ-08 Status: Not fixed (EH-B4-03: Missing). A rule needing an active
  working calendar is enforced only in the
  browser (`IpDeadlineGovernanceCard.tsx:461`, :617, :630); the API accepts any
  embedded calendar snapshot. `propose_deadline` and the opposition proposers
  also do not check that rule/calendar jurisdiction and trigger kind match the
  proceeding.
- B4-ADJ-09 Status: Partially fixed (EH-B4-04). Production specs that change
  shared tester configuration:
  `support/notice-upload-access.ts:166`, :170, :280 (opt-in member mutation on
  test-legal), `ram-2026-08-09-prod.spec.ts:153` (`dockets[0]`, not server
  identity), and caseops-ip-qa mutations in 08-10-prod, 027b-a0, 062b, 064b,
  065b, 066b. Fixed in this batch: the 09-02 AI-policy toggle (ca8b0e4d) and
  the 09-05 billing-profile write.
- B4-ADJ-10 Status: Partially fixed (EH-B4-05; watch only).
  `visible_ip_dockets_filter` builds an anonymous
  `.cte().prefix_with("MATERIALIZED")` (`services/record_access_policy.py:316`);
  two calls in one statement can produce same-named CTEs and a 500 (probe: 596
  of 600 compilations failed). Fixed for watch (eb421f4c); the root and its
  other call sites are open.
- B4-ADJ-11 Status: Not fixed. Portfolio import hard-codes
  `filing_phase="draft"` for Registered
  sources (`services/ip_imports.py:1353`); imported registered marks read Draft
  and the first manual registry evidence queues a high-risk status change.
- B4-ADJ-12 Status: Not fixed. `RegistryIdentity.identifier_kind` is free text
  (`schemas/ip_registry.py:18`); a cross-docket registry target is 404, not the
  proposed 422 `registry_target_not_in_docket`.
- B4-ADJ-13 Status: Not fixed. Wide tables put row actions off-screen at
  393px:
  `ip/portfolio/page.tsx:937` (980px), `ip/watch/page.tsx:1317` (850px),
  `ip/portfolio/imports/page.tsx:452` (900px).
- B4-ADJ-14 Status: Not fixed. Foreign-associate siblings (the cost evidence
  card that always sent `official_fee` was fixed by the ip-create lane: it now
  offers a Category select, `app/app/ip/page.tsx:3605`, :3787); POST
  `/api/ip/dockets/{id}/cost-items`
  (`routes/ip_operations.py:3547`) does not enforce the ip_costs entitlement;
  the portal client-instruction list requires ip:write while create accepts
  ip:approve and caps at 200; `_require_client_authority` accepts renewal
  instructions; an actual filing cost offered for Link invoice can fail
  reconciliation.
- B4-ADJ-15 Status: Inconclusive (not audited; EH-B4-02). Non-IP `limit=100`
  defaults not audited: calendar_sync,
  notification_delivery, provider_operations, provider_costs, saas_billing,
  employees, hearing_reminders, matter_timeline. Unpaged `listClients` in
  PatentFamilyWorkspace and SpecialistWorkspace.
- B4-ADJ-16 Status: Not fixed. Shared e2e support:
  `tests/e2e/support/ram-bugs4.ts`
  `addLocalColleague` logs the colleague in on the caller's request context;
  the governance spec works around it with an isolated context.
- B4-ADJ-17 Status: Not fixed (EH-B4-04). Production test-record residue to
  retire before or with the release: docket
  7ece82b7-f2fb-46db-bb09-2487ca1df185, registry link 83b46b3c, probe calendar
  189148f7-0b1b-4b6a-9914-fbc30b877da2, and the billing-profile policy in
  BUG-016.
- B4-ADJ-18 Status: Not fixed (EH-B4-02). The Documents "Linked docket" picker
  on `/app/ip`, the BUG-002 upload surface, lists only the portfolio's first
  page: `IpDocumentWorkspace.tsx:515-525` renders `dockets`, which
  `app/app/ip/page.tsx:381` passes from `portfolioDockets` (`:231`), built on
  the bare `queryFn: fetchIpDockets` at `:214-216`. It has no search and states
  no cap; the "Showing the 100 most recently updated records" note at `:442`
  belongs to the home list, not this picker. `docket-dropdowns.test.ts`
  allowlists all of `page.tsx`, so the guard cannot catch it.
- B4-ADJ-19 Status: Not fixed. The IP docket reminder-offsets parser
  (`app/app/ip/page.tsx:1568-1571`) silently drops "48h" through a
  `Number.isInteger` filter.
- B4-ADJ-20 Status: Not fixed. Journal watch: the scheduler records
  "succeeded 0/0" runs for manual profiles (`services/ip_watch.py:1606`);
  the manual journal routes (`api/routes/ip_watch.py`) have no API entitlement
  gate (triage option (b) kept manual intake available); intake has no manual
  device-similarity assertion.
- B4-ADJ-21 Status: Not fixed. Registry CourtReferences still auto-selects the
  first proceeding and the first tracked case
  (`app/app/ip/registry/page.tsx:1052-1053`).
- B4-ADJ-22 Status: Inconclusive (not reproduced). Possibly dead opposition
  selects with no empty-state explanation: `IpOppositionSharedWorkflow.tsx:357`
  (Active deadline), :395 (Shared hearing), :419 (Opposition order event);
  `IpOppositionSpecializedPaths.tsx:290` (Canonical hearing), :320 (Trigger
  event). The applicant Governed rule and Working calendar selects the lane
  also listed were replaced by the governance lane in the merged tree.
- B4-ADJ-23 Status: Not fixed. Calendar-copy candidate `source_preview`
  renders undecoded HTML entities (`app/app/calendar/page.tsx:923`).
- B4-ADJ-24 Status: Not fixed. `tests/e2e/ram-2026-10-31-madrid-portal.spec.ts`
  fails `npx tsc -p tsconfig.e2e.json` with TS2345 (a page `Response` passed to
  `json()`, which expects an `APIResponse`), first at `:51-52`; Playwright runs it
  without type-checking.
- B4-ADJ-25 Status: Partially fixed. Found by the first production run of release
  00bfb7fc (prod-verify 41428563260, tester shard: IPLF-057B at :443 and
  IPLF-059B at :82). The batch made the Madrid, recordal and foreign-associate
  lists read every page before rendering; on the retained production QA tenant
  the Madrid intake and the new instruction had not rendered after 25 s. The
  lists now read one page, state "Showing N of M" and read older rows with Load
  more (`apps/web/lib/api/ip-offset-lists.test.ts`, Madrid page test). Local
  vitest passes; production proof waits for the next release's tester shard.
- B4-ADJ-26 Status: Partially fixed. The same run never executed Ram's Batch4
  production cases: the wrapper refused `batch4-desktop` with
  `mandatory_batch4_case_inventory_mismatch` before any test ran. Two control
  crawl titles carried a query string and a Matter UUID, which the browser
  reporter and the Python contract redact in different words; the local
  contract used the Python redactor on both sides and passed. The production
  routes now have word labels, and `test_mandatory_titles_survive_both_redactors_unchanged`
  requires every mandatory title to be a fixed point of both redactors (red on
  the old titles). Production proof waits for the next release's Batch4 roles.

## October 31 Historical Secret Findings: Partially Fixed

Actual scheduled Security41193137288 rejected ten historical findings outside
the green candidate PR-range scan. Independent immutable-source review proves
public file/CA hashes, SDK public-key digest report fixtures, synthetic receipt
labels and the RFC6238 public vector. The exact-origin correction and binding
regression are candidate-only; real full-history scan and whole release remain
unverified. No broad suppression, mobile change or credential activation.
Docker37 passed76fixtures but rebooted during export, so remains incomplete.

## October 31 Cold Worker Admission: Partially Fixed

AB50 Docker31 failed its disabled document-worker 30-second startup check, with
zero native/browser cases executed. Services loaded before admission. The narrow
deferred-import correction passes one isolated, network-disabled mounted-file
startup, not a fresh-image/full-regression or production verdict. Preserve the
failure and complete final-source Docker/CI/live gates before closure. Details:
`bugfix-document-worker-production-2026-10-10.md`, October 31 continuation.

## October 31 Generic Disclosure Regression Still Open

3987 CI41170834397 has four retained physical-work failures,605complete cases/
601P4F/1815phases/0S in those selections. Range plus generic unknown LIMIT
produces million-row work. All three exact unique-key predicates now live
inside the per-key barrier; original strict bounds/409/negative journeys stay.
Unverified replacement, not a fixed/deployed verdict. Require complete final
Docker/CI/main/live/cadence and paired Excel results before promotion.

## October 31 Later Disclosure Work: Partially Fixed, NO-GO

9fd9 CI41169038267 PG1/PG4 each150P/1F of151: disclosure hydration reads10001
tenant tuples and10148/10156 blocks, violating original `<10000`. Exact composite
seek and strict100-row disclosure regression are implemented but unverified.
Correct CI native-plan retention and prove missing-version successor rejection.
See the dated lifecycle-admission report. Full final-head Docker/CI/main/live
and actual paired Excel publication are still required; no app work is included.

## October 31 Disjoint CI Candidate: Partially Fixed, NO-GO

1985 CI41149650760 actually failed 14 notification cases and one family-work
case plus two aggregates. API10 is 1417 identities/1311P/14F/92S; PG24 is
150 identities/450 phases/149P/1F, with actual custom hydration 10033 rows >100.
Original-head/synthetic-merge tree25ceee9 agrees. Independent Security/Advanced
are green with17 CodeQL annotations (9warnings/8notices/0failure), not full CI.
Strict161 audit/0skips and244P/732 phases remain component evidence.

Email ordered RED48 is34P/14F; owner-lifetime replacement is107P/321 phases,
including4PG races,39files verified; pure ownership8P/24. Corrected actual SQLA
execution-map role is20P/60 phases/12verified files. Preserve initial7P/1fixtureF,
the interrupted49-role38complete/34P/4F/11unverified, and all older failures.
The frozen61 snapshot at03:44UTC is43P/0F/18unverified, not complete; later790s
fresh setup is not a body failure. No setup-cause claim follows from host180s.

Disjoint M2 adds only two unexecuted PG deleted-ID edge cases and a shared
existing409/warm-identity check. Preserve original retarget/delete/revoke and
all21PG cases; expected expanded63=23PG+20SQLite/API+20pure, original8scalar
IDs retained within20. Versionless targets are explicit negative fault injection,
not positive legal records; SQLite race parity remains unverified. Source M stays
frozen. Map IPLF-032/UJ-02/NFT-005/J14/M14 and J19/M21/US-063 mail ownership;
no product/native/App/Mac/0008 expansion. Details and retained setup/plan evidence
are in bugfix-lifecycle-admission-and-race-ownership-2026-10-31.md.

Docker28 remains3615P/2F;29 incomplete61/3619;30 incomplete18/3619;0browser,
not640executed. Require newALL-CI green/full canonicalDocker31 before guarded
main/deploy/exact-live QA, originalD29 15s, post-QA clean private maintenance,
guarded resume/distinct natural cadence and both actual Excel updates. Originals
remain interim08 (36fixed/7partial/1inconclusive); onlyD29 may promote after prod.
MainB994 is not a new-source serving API/web; no deploy occurred. External legal,
old-calendar/unknown-Matter, provider and owner-MFA holds remain. Older sections
below are retained history, not later-source acceptance.

## October 31 Remaining Admission Failures: Partially Fixed

Security continuation:75FA's pyasn1 audit and imperative test-assert CodeQL
failures are repaired in the candidate without exclusions. Whole161-package
strict audit is clean; complete244-case offline compatibility replay passes
732phases/0skips. Preserve its first243P/1fixture-comparisonF and Docker29's
owned interruption (61complete of3619intended,184phases,no session finish,
0browser). Neither is full regression. Fresh final-head Docker/hosted/live
proof is still mandatory; the dated lifecycle-admission brief retains details.

Full998A Docker28 naturally completed3615P/2F/0S across3617cases/10851phases,
with0browser execution. The two exact admission failures and their lock traces
remain retained, not waived by hosted55success/2skipped checks. Valid REDs prove
owned hook retention and12 unnecessary lifecycle history loads under real
authority locks. Narrow runtime/ownership repairs pass191/573 focused, including
all122 original races and independent persistence. Historical delay/GC causation
remains Inconclusive. See bugfix-lifecycle-admission-and-race-ownership-2026-10-31.md.
No original deadline/security/lifecycle/provider fence was relaxed. No deployed
Playwright proof yet: remain Partially fixed/NO-GO, with both workbooks interim08.

## October 30 Consolidated CI And Import: Partially Fixed

Latest complete component:135cases/405phases,132P/3physicalF/0S. The original
observer/multi-order/finalizer/successful1,000-row/workspace assertions pass;
fresh/stale/analyzed plans expose broad history scans despite correct scalar
facts. Keep every failed plan and original budget. Correlated scalar candidate
seeks,52 semantic cases including NULL receipts, and CI nested plan retention
need full replacement proof. Workbooks are interim08, not certification. Do not
read historical unexecuted claims below as the current state.

Retained-claim resume repeatedly read every pending docket. Valid SQLite/PG
RED2/6phases proves1,000scalar reads, correct409/unchanged history and no ORM
hydration. Scalar batched facts preserve exact provenance/ordered rejection and
fresh actual row recovery. IP48 and ownership27 pass in interrupted93/321
green02, not complete release. Historical UNION9/18 passes are incomplete;
original callback interruption and worker-status fixes plus three physical
plans remain unexecuted. Preserve D060's complete12failedchecks and Docker27's
three failures. Unknown historical worker/latency causes stay Inconclusive.
See bugfix-import-preflight-and-ci-observers-2026-10-30.md. Require complete
new Docker/current CI/CodeQL/main/live/D29/cadence and actual paired workbooks
before closing#561/#564/IP15-018. MacBook/native and external holds stay open.

## October 30 Compliance Continuation

Attachment/workspace corrections: **Partially fixed**, not deployed. Exact
baseline readers reproduce stale orders/assignee eligibility; clean-entry
refresh preserves pending work and caller transactions. All39new cases pass
inside the failed351-case run. Recorder ownership and notification-decision
roles pass15/45phases. GREEN03 completes392/1176phases with384P/8failures,
all eight caused by the recorder misclassifying structured recipient UNIONs;
all26SQLite/PostgreSQL parity cases and original concurrency variants passed.
Corrected GREEN05 passes41profile plus5original variants:46/138phases,0F/0S,
source unchanged. The historical inbound-peer cause remains **Inconclusive**;
neither focused acceptance nor old hosted green closes production claims.
Keep the complete Docker26 and GREEN02 failures, including the latter's
call/teardown duplicate JUnit diagnosis. Require full PostgreSQL/Docker/current
CI/main/deploy/production replay and original15second51-row export before
closing#561/#564/IP15-018 or promoting either workbook. The dated compliance
work brief records exact scope and external holds. App belongs to the MacBook.

## October 30 Scanner Fixture: Partially Fixed Pending New Gates

E968 Security's one-of75error is an actual unacknowledged Docker-create timeout,
not a secret leak or scanner fence failure. The positive known-create fixture
now separates bounded setup from its unchanged <=1s real attached transport,
and asserts exact error identity, acknowledged ID and real absence. Product,
cleanup and all negative deadline/unknown-ack controls are unchanged. Full local
Linux Docker replacement75P/0S/0F and source equality pass; old failed log and
prebuild-interrupted Docker25 remain retained. See the dated scanner fixture
brief. New full Docker/hosted gates and exact production release remain open.

## October 30 Private Invalidation: Partially Fixed, Not Deployed

Docker24 EB10 has a real6.7003345s five-second private invalidation failure;
439P/1F child02 and interrupted child03 are not full acceptance. Passive timing
records4.7826358s GC overlap, not allocation provenance or a server-wait cause.
Atomic Core updates now consume narrow metadata in bounded Row batches and
synchronize returned resident IDs with savepoint rollback tracking. No predicate,
source closure, GC policy or original bound changes. Complete fresh10-module
replacement passes275cases/825phases/0S/0F,167retained files verified; large
invalidation1.8983929s. Earlier fixture/setup errors remain retained, not product
proofs. See bugfix-private-invalidation-allocations-2026-10-30.md. Whole Docker,
new committed CI/main/live/D29/cadence and both actual workbooks remain required.
External legal/provider/consent/MFA and MacBook holds are not closed.

## October 29 Shared Writer CI: Partially Fixed, Not Deployed

Complete540E CI40897543335 is38successful/3failed/2skipped jobs. Two call-phase
source-inspection tests still examined the public inline writer; the third
failure is their prerequisite aggregate. Security8/8 and Advanced3/3 pass;
five independent reviewed annotations remain explicit, not zero findings.
Both unchanged security predicates now inspect the shared canonical writer.
A full-definition AST oracle additionally pins the public synchronous signature,
defaults, decorators and exact writer/serializer forwarding. No product code,
capability, lock order or transaction boundary changed in this correction.

Fresh affected-module Docker-PG run passes50cases/150phases with no skips or
failures,13retained files verified. The earlier pre-test connection failure
and its stopped owned database remain retained as infrastructure failure.
After static review identified a body-only guard gap, the stronger definition
guard passes both original CI identities again:2cases/6phases,6retained files.
Require new committed full CI/Docker and actual production replay; no workbook
promotion, external legal/provider/consent/MFA hold or automatic closure follows.

## October 29 Web Fixture Preflight: Partially Fixed

Docker21 on82C8 stopped before images/main native/browser execution:18process
cases16P/2F. The isolated driver probe exceeded the unchanged10s deadline and
owned oversized-line cleanup hit EBUSY. Both complete TAP failures, source
snapshots and failed scratch bytes are retained; no historical timing cause
or lock holder is established. Later driver observations do not erase them.
Awaited native bounded filesystem removal now propagates exhausted errors and
keeps one application child. New control plus all original cases passes the
complete76-case role (19process/51SQLite/6controller),0skip/retry/failure, three
owned phase trees reaped, source equality and pinned Node22.14 typecheck.
Main regression, new committed CI, guarded release and exact-live acceptance
remain pending. No product/oracle/driver/timeout or shared native tool changed.

## October 29 Bulk DTO: Partially Fixed, Not Deployed

IPLF-032/UJ-02/NFT-005: Docker20's fresh resume148.586s and stale-empty initial
commit143.540s violate unchanged90s bounds before export measurement. Its one
complete group is437P/2F/1317phases, not whole acceptance;3070native/640browser
cases were unexecuted after guarded interruption. No host/GC/planner cause is
established. A separate deterministic RED proves27discarded rich queries for
three imported rows, with all public/transaction/partial-success controls passed.
Shared writer/public serializer separation now passes all46selected cases/
138phases/0S, including the three original201-row cases and original export
and provenance modules. Bulk rich queries0/public9;37retained files verify.
Keep profile02's SQL-capture failure and process/journal mismatch preserved as
INCOMPLETE. Fresh full Docker/CI/current-main/production and unchanged15second
desktop/mobile CSV proof are still required. No external hold is promoted.

## October 29 Precommit Metadata: Inconclusive Pending Release

J04/M03/US-007..009/FT-011..015/NFT-005: Docker19's actual matter-first upload
Company timeout remains retained; three complete groups1313P/1F do not certify
the gate. PML-01..06 proves first-transaction graph work14->3 while preserving
current values, tenant/assignment/lifecycle/ACL locks, no-op/caller transaction
and later full workspace. Complete new6 plus unchanged response16/upload32/
writer122/finalizer30 pass206/206/618phases without skip/retry or deadline change.
All177retained files verify; supervisor1was a separate long-path verifier error,
not an erased result. Prior failed/incomplete attempts remain open evidence.
Require fresh whole-source Docker/CI and exact-serving browser/private cadence;
no workbook verdict, legal/provider/consent/MFA/reopening hold is promoted here.

## October 29 Provenance Seek: Partially Fixed, Not Deployed

IPLF-030B/037, UJ-04, IP15-018, NFT-005: actual13D CI PostgreSQL20 retains
144P/1F,145cases/435phases. The only assertion is81600recorded provenance
visits against820; the aggregate failure is the expected shard guard. No
browser job ran. Adding the full index and retiring one prefix did not prevent
the alternative company-only scan. Local fresh/stale RED reproduces the same
bound with successful setup/teardown and an analyzed passing control.

An ordered five-key candidate plus outside exact match preserves every source,
tenant/action/type/row/docket predicate and the unchanged Python oracle. No
index drop, planner setting, production ANALYZE or raised limit is introduced.
Full new5/parity4/export8 component passes17/17 with51phases, including SQLite,
null/missing/duplicate/mixed proofs and all original export cases. Six actual
plan receipts reconcile; fresh/stale/analyzed and the failed journey use400
visits below820. Do not mark Properly fixed until the complete new Docker/CI
and production browser workflow pass on the exact serving source. The original
15second,51-row CSV contract and all external/legal holds remain authoritative.

## October 29 Matter Response: Inconclusive Pending Release

J04/M03/US-007..009/FT-011..015/NFT-005: BFF's complete Docker17 is3482P/1F,
not acceptance. The only failed call is the metadata-IP finalizer overlap's
writer.result(timeout=5); eventual commit/return does not satisfy that oracle.
The original closed fixture and all10449phases/3483identities are retained.
No browser cases ran. Historical Docker16 invitation evidence remains separate.

MRH-01..16 adds deterministic response-query and full DTO/freshness/tenant/
transaction regressions. The valid RED observes13queries; narrow reload GREEN
observes3 and passes all46selected cases/138phases, including the complete,
byte-identical30-case original finalizer file with unchanged timing and security
assertions. Component verdict only: production remains unverified. No timeout,
GC policy, lock, schema field or lifecycle protection is weakened. No existing
legal/provider/MFA/old-calendar/unknown-reopen hold is closed. See the dated
response-hydration brief; require fresh canonical Docker, CI and exact-live proof.

## October 29 Invitation Race: Inconclusive

PRA-10..12 / J14/M14: Docker16 on `36a56e77` has one preserved accept-first
invitation/removal rendezvous failure. Six complete native groups contain
2,612 passes and one failure; the remaining groups and browser inventory did
not run. Both original orderings later passed a passive, independently migrated
PostgreSQL diagnostic. That does not establish the historical cause or a fix.

The replacement retains joined actor outcomes in both phase sections and
JUnit, with bounded timing of the unchanged real stages. It also covers the
adjacent first-invite, reinvite and revocation-reader races. No hash cache,
deadline extension, barrier relocation, service change or assertion waiver is
introduced. The 31 support cases and both affected native files (27 cases)
pass, including nine identical actual call-section/JUnit payloads. Complete
replacement acceptance and fresh hosted checks remain required.
Issues #561/#564 and IP15-018 remain open pending exact-release production
verification, including the original 15-second, 51-row export outcome.

## October 28 Fresh-Statistics Export And Plan Evidence

Still open. PR567/6cc CI40578349238 has one actual failure among3443 PG
cases: fresh-statistics provenance work exceeds228 visits. All17 additive
index migration cases and the analyzed variant pass; these do not close it.
Default-server PostgreSQL17.11 reproduces69854/69854/67218 visits with the
new index present. The selected company/action index filters1316 unrelated
rows per candidate. Keep complete failed plans, phases and the original bound.
Correlated scalar probes are a candidate, not proof of bounded scans.
Four intended cross-database parity cases cover each source/audit predicate,
duplicate matches, malformed JSON and manual overrides with the unchanged
reader oracle. Two expected old-source unit failures prove plans were outside
CI's direct native-JSONL upload glob. Correct retention without changing the
work/latency/SQL-size bounds. Docker11 is stopped and incomplete; no merge,
production routing or new acceptance is claimed. PRD EXW-PV01..05 apply.

942 confirms scalar LIMIT is insufficient (69960/69960/67269 visits). Its
complete349-case non-PG run has348P/1F; retained actual exception identifies
Windows rename from242 to265 path characters. An unchanged short-root case
passes; this does not make the failed full selection green. Full replacement
uses a short owned basetemp. The cold catalogue experiment independently
supports removal of the redundant migration-only company/action prefix,
after validating the full-key replacement, with a new reversible0002 rather
than rewriting0001. Original EXISTS semantics stay; shared audit readers,
restart/cancel/rollback and complete real work bounds remain required.
EXW-PV06/07 extend this still-open boundary.942 CI was parent-cancelled after
the actual local failure; Security/CodeQL/review success is not release proof.

## October 27 Export Release Projection Stop

Dependabot65 separately reports GHSA-xcq7-p3pf-p88h in the optional
OpenTelemetry API1.41.0 lock. The upstream first patch is1.45.1; align its SDK,
exporter and instrumentation0.66b1 dependencies rather than upgrading only
the incompatible API pin. Raise the optional manifest floors and regenerate
only that dependency closure. Keep the unrelated package graph fixed. Regress
manifest/lock floors and the actual patched parser's literal comma split with
large space/tab inputs, plus valid context preservation. Default installs may
honestly skip the optional parser; the all-extras CI run must execute it. No
provider, telemetry activation or audit waiver is involved.

CI40467206921/api7 failed one callback future-timestamp expectation after the
request crossed a second: the header made at now+301 was valid at actual
skew300. Complete native journal/JUnit and controlled two-clock reproduction
are retained. The original test rejects at301 and reaches its worker sentinel
at300; this is a test-clock race, not proof of authentication bypass. Freeze
only the route clock in this test, preserve the production300-second rule and
all seven unauthorized mutations, and cover exact inside/outside boundaries
plus deterministic elapsed-second transitions. The complete callback module
passes 42 cases; its one PostgreSQL case is explicitly skipped without the
database URL and still requires the canonical Docker gate. Docker05 is
incomplete before stack/product tests; its npm install subsequently completed
naturally. CI's complete 35-job result has this sole failed test shard, its
dependent aggregate failure and skipped downstream browser/staging jobs.

Follow-up local frontend02 completed1906 cases:1905 passed/one failed, no skips.
The intake invalid-code case was still showing the initial loading skeleton
before its first button assertion. A separate controlled diagnostic reproduces
that exact state with a successful query and one undelivered observer update;
it is fixture-delivery evidence, not an established production intake defect.
The unchanged seven-case intake module now explicitly delivers that boundary
inside act, preserves its invalid-code/no-API-call assertions, clears its client
and restores the scheduler in finally. No deadline or production code changed.
Full replacement frontend coverage remains required with unmodified thresholds.
Docker04 was deliberately interrupted before source editing; its retained
incremental PG journal has no session completion and is NOT acceptance.

PR565 merged as d1099288b7e61224aa06088437c7a4b207bb43b9 with accepted
Docker tree db59d73f0a3a5875ded6e8055cd6b99186883c1e. Local acceptance is
3425 PostgreSQL passes,1906 frontend passes and630 browser passes/10 skips.
The canonical deploy stopped before routing at the new queue helper's runtime
identity fence. Actual gcloud JSON projection omitted `spec.containers`
because its repeated traversal lacked `[]`; the fake supplied absent fields.
Cloud Tasks was still disabled and no dedicated worker secret existed in the
read-only diagnosis. The old serving f49 remains uncertified after QA40323857026.

Preserved RED: both pre-route and post-route constructor cases fail with the
same runtime-identity error after making the fake honor repeated projection.
Repair name/image/env traversal, retain all runtime/sidecar/ACL/main fences,
audit adjacent projections and replay the full offline deployment rehearsal.
Do not waive the guard or count the stopped attempt as production acceptance.
Issue561 and independent564 remain open until complete replacement release
evidence. The dated SEO log records today's incomplete GSC retry separately.

## October 26 Verification Marker #561

Partially fixed at the local verification-client boundary; production closure
pending. Original source sends Accept without the mandatory no-paid marker.
Retained actual request-construction/certificate/retry/CLI RED:5failed/4passed;
complete repaired module9passed. Local startup/Docker/cold diagnostic RED:5
missing-marker assertions, followed by complete5passed. No fixture error is
counted as a product reproduction. Adjacent independent verification clients
are included without weakening authentication, TLS, deadlines or provider fences.
Required final gates and stableVR561-01..05: bugfix-verification-markers-2026-10-26.md.

Serving29865557and its successful exact QA40256221597 supersede older pending
Batch3 checkpoints below:399passed/18explicit skips,zero failures/retries,
including all51datedIP/Calendar writes and49public cases. That is the earlier
release's evidence, not this new candidate's regression result. The interrupted
native Files0/2 evidence remains failed; its separate recovery is active and
the prior Android23/23receipt is not promoted to its newer HEAD.

## October 25 Native Browser Launch

Actual full-inventory attempts reached successful MFA and authorization but did
not reliably open the app. The fix requires a fresh Open CaseOps gesture after
the grant, with server-owned lifetime, no regrant, duplicate-launch fencing and
query/visibility/pagehide cleanup. Web79 passes; actual replacement native
acceptance is pending. Separate harness defects (ignored resource-ID capability,
disabled button lookup, pull-to-refresh while waiting, unknowable static session
ID and undersized evidence history) have retained diagnoses and regressions.

## October 25 Native Race And Identity Components

Actual device exploration additionally reproduced a signed-out privacy-cover
return defect and an unusable optional-policy/enrolled-user native MFA consent
path. The server fence worked; there was no MFA bypass. Typed recovery and the
existing step-up form now pass web44 and native-auth49 component checks, with
NATIVE-23 covering actual Home/return. Rebuilt Android acceptance is still required;
do not close these from source tests. See the dated native build checkpoint.

Malformed native identity and mutable identity snapshots reproduced in unit
tests before correction. Picker-origin login/lifecycle identity must survive the
OS round trip unchanged; native upload now checks that version under the real
server lock before and after I/O, including close/explicit-reopen races. Private
original downloads now emit no-store including one-byte range responses.
Component and PostgreSQL coverage passed; actual candidate Android journeys are
still pending, not fixed/deployed closure. No Matter-reopening or production
claim follows. See `mobile/MOBILE_BUILD_CHECKPOINT_2026-10-25.md`.

## October 23 IP18 Export Completion Contract

Serving875 is deployed but production39915271013 is NO-GO:414 actual cases,
395 passed/18 explicit skips/one failure, zero retries. Writer51 completed50P/1F.
Notes22 now has its required actual zero-retry pass; the three Batch3 cases were
not reached after the writer failure and remain unverified.

The sole failure is IP18 desktop at the asynchronous export completion check.
Nine exact-revision HTTP200 status reads identify jobdc9a59b7 in that test window.
Its retained job record completed51 rows in10.489420seconds. Mobile completed
in4.091519seconds. The local assertion default is15seconds; production's is10.
No failed export, missing rows or worker exception is established by this run.

Give this operation the existing accepted15-second bound independently of the
unchanged UI defaults, at most16 serial reads and a remaining-time-bounded
request timeout. Reject failed/unknown/wrong-identity or undownloadable results,
assert one original enqueue and retain all51 exact CSV record assertions. Add
deterministic deadline/terminal/transport/privacy coverage. This is a test-contract
repair, not an export-performance or background-worker durability fix. Fresh
Docker, CI and exact-main deployed replay remain required; do not rerun the old
failed release to conceal it. See BUGFIX_IP18_EXPORT_ACCEPTANCE_2026-10-23.md.

## October 23 Notes Production Role Correction

Production API/web now serve `44d3d0be39b8aac3dbd1294ea3927627ef4eb53d`
after PR555, with the identical accepted723 tree. This supersedes the earlier
security-replacement deployment checkpoint below, not its retained failures.
Exact production verification39881030365 is **NO-GO**: tester completed98 cases
(84 passed,13 skipped,one failed,zero retries). Notes22 correctly refused the
generic `caseops-qa` credentials before transport; its mutation guard requires
`test-legal`. No Notes UI failure was established. Other unfinished roles and
the three mandatory Batch3 production journeys remain unverified.

Move that single Notes case to the existing serialized legal-write project,
preserving its hard tenant guard and all172 semantic identities. Independent
partition counts become97/18/6/51, with exact Notes title/project membership
and mandatory positive native capture/validation. The unchanged neighboring
dated families have no additional concrete exclusive-tenant mismatch in the
bounded source audit. Interrupted component evidence is incomplete, not green.
Fresh complete candidate gates, protected merge, canonical deployment and
exact-release Notes execution at1280px/393px with reload/cleanup are required.
The current release stays deployed but uncertified; private-projection cadence
remains held until successful QA and the guarded clean-cadence recovery.

## October 23 Batch 3 Security Replacement

PR554 merged as366686f6 with the identical Docker-accepted88 tree. Full local
acceptance completed3376 PostgreSQL passes/10128 phases and640 browser cases:
630passed/10explicit skips,zero retries/errors; all seven changed journeys pass.
Fresh main Security39841340297 then found critical Next advisories published
to the advisory database during the long gates. Stop the release before routing:
both Cloud Builds are cancelled, parent reaped, API/web remain92f162b4. This
supersedes the earlier pending-candidate descriptions, not the production gaps.

Pin reviewed stable Next16.4.2 and matching Vitest/coverage4.1.12. Four lock regressions
fail on the old graph and pass on the patched graph; strict npm11 audit reports
zero findings locally. These are component results, not patched Docker/CI or
production certification. Add the exact-main required-Security release fence,
then require complete fresh candidate gates and live replay. Both workbook
issues remain Inconclusive on production. No citation block, KYC identity,
provider-cost boundary, scanner policy or audit threshold is weakened.

## October 22 Ram Batch 3

Two populated workbook issues, not an inferred summary total. B3-001 preserves
the correct zero-citation approval block while proving a usable current-version
recovery path. B3-002 restores actual authorized client contact/address editing
after KYC without rewriting verification or relationships. The dated batch brief
owns the full positive/negative/reload/responsive inventory. Both production
verdicts are Inconclusive pending reproduction and exact-serving Playwright;
neither the active administrator release nor an old mocked test closes them.

## October 22 Combined Release Gate Corrections

PRA-10..13 and LEAD-01..05 remain release-pending. Leads081e Docker06 failed
both mobile real journeys on PostgreSQL ENOSPC, with native3276 passing; this
is not completed browser acceptance or a demonstrated product auth defect.
Retain all original failures and replay the full combined candidate after
actual Docker filesystem recovery and new byte/inode admission checks. See
`runbooks/docker-acceptance-storage.md` for the fail-closed guard contract.

Initial combined-head hosted CI also found the compiled data-class projection
stale after the ORM addition. Render and validate the canonical projection,
preserve legal-hold enforcement, and replay the complete affected PostgreSQL
journey plus all current CI. The CodeQL test mutation is moved outside its
assertion; the historical scanner finding is reviewed at an exact synthetic
fixture fingerprint, never a rule-wide/path-wide exclusion. No component fix
or prior source result establishes current release or owner acceptance.

## October 22 Revoked Administrator Cannot Be Re-Invited

Adjacent enhancement PRA-13: Usage, Revenue and account-specific Overview
alerts currently expose only account IDs, unlike the already-named Activity
and Profit views. Add current authoritative names alongside IDs, retaining
legacy strict wire shapes, values, warning variants and pagination. No
production or cross-view visible acceptance is claimed yet.

PRA-10..12 / J14/M14: Not fixed. Serving92f162b4 and candidate081e005b
explicitly reject a revoked report grant with409; the directory lacks Resend
and Delete controls. The owner clarified that recipients never opened their
initial links. Do not invent a delivered-link defect from that incident.
Reproduce pending invite -> revoke -> same-email invite, then prove fresh
password/MFA admission and rejection of every obsolete token/session. Removal
must affect report access only, preserve User, tenant memberships and immutable
audit history, and permit authorized same-email re-admission. Regress active
and never-accepted accounts, expiry/cooldown, repeated commands, actor revocation,
cross-issuer/root/role denials and stale concurrent actions on PostgreSQL.
Original leads release gates remain separate; no new production verdict yet.

Local recovery and named-report code now exists. Complete frontend replacement
1835/1835 passes without skips; original failures remain retained. The selected
backend318P/954phases is qualified by one unselected emulator-test hash change,
not accepted as a clean whole-tree PG gate. Native issuer-boundary4P/12phases
has stable source and exact collection/JUnit joins. Verdict remains Not fixed
on production92f until this combined source is merged, deployed and replayed;
local or synthetic renderer proof must not stand in for real owner acceptance.

## October 22 Unordered Recent Matter Notes

Release-test follow-up: d72's independent web source inventory still expected
115 tester cases rather than the independently collected116 after NOTES22 was
added; total171 must become172 without weakening exact membership. Its complete
web run was1802P1F/1803, not a green gate. The local29-case browser preflight was
28P1F: server-uppercase Matter code made the new fixture's cleanup ownership
check reject its lowercase input. Title and four retained notes agree; the
overwritten body exception and unreached width proofs remain unverified. Correct
the canonical fixture acknowledgement and error preservation, retain both failed
packets, and require complete replacement unit/browser/CI/Docker/deployed gates.

Subsequent complete f83 scoped05 also ended28P1F/29. Its separate receipts prove
four-note admission/persistence/order and strict cleanup/disposal200, but failure
at the first1280px reload body decoder prevented responsive acceptance. The
catch discarded the underlying exception, so malformed server JSON is not
established. The missing initial-body/render barrier makes a prior-response race
plausible, not proven. Preserve all payload/UI/geometry assertions while binding
the new reload request and awaiting response completion; classify body transport
separately from JSON syntax. CodeQL598 is a distinct test-only unused initial
cleanupStage assignment, to correct without suppression. No runtime fix or clean
production claim follows from either failed test-harness run.

J04/M03/US-007..009/FT-011..015: exact f26 CI39696037419 PostgreSQL shard11
collected204 cases with203 passes and one failed call, all setup/teardown passed.
test_default_readers_keep_rich_workspace_dto differed only in notes;14 other DTO
fields agreed. The dependency guard is not a second failing testcase. Source
inspection confirms an unordered relationship feeding UI Recent notes slice(0,3),
which can omit the newest record. This predates the nullable-contact correction;
do not claim that change introduced it. Require a shared created_at DESC,id DESC
contract, preserved full DTO equality, deterministic ties/materialization tests
and actual desktop/mobile reload proof. Current verdict:Not fixed until complete
replacement native/Docker/CI and exact-serving browser acceptance pass.

## October 22 Rolling Public Admission Classification

LEAD-01/J19/M21/US-063: two valid REDs on SQLite and PostgreSQL prove that
successful old-column inserts after migration leave three public records false
and hidden, including converted proof. A second head upgrade does not backfill
them. Raw metadata/outbox bytes, unrelated commercial/malformed-shape exclusions,
current-protocol explicit false, index health and downgrade refusal hold. Earlier
extraction/overlay/database-readiness failures are retained as setup failures,
not reproductions. Correct only the atomic insertion-time compatibility boundary;
never retrofit email eligibility or resurrect later/current-policy exclusions.
Current verdict:Not fixed until the combined correction and full replacement
native/browser/Docker/CI/exact-production gates pass. No production incident or
data repair is inferred from this isolated pre-release reproduction.

## October 22 Retained Enrollment Readback

J14/M14/US-040/042 and J19/M21/US-063: a valid commercial enrollment with a
null contact name makes the founder page reject its entire HTTP200 enrollment
response, hiding a saved public enquiry. Storage and the actual API also permit
a null email; the frontend incorrectly required both fields to be strings.
The newer isolated Leads reader already models nullable contacts. Preserve the
incomplete commercial fixture instead of fabricating contact data or dropping
the row. Align only the retained read schema and show explicit missing labels;
new public submissions still require their validated name and email.

Original full81ec CI:633ended=615P17S1F at the earlier disabled-purpose assertion.
Complete abeb scoped28replay:27P1F, now at the real founder UI after normal fresh
bootstrap/login/me200 and successful pending/zero-attempt API readback. The
snapshot says Unable to load enrollments; later UI/reload/denial steps remain
unverified. Five new real-parser/component regressions reproduce the contract
and sibling loss, alongside nine existing passes. Current verdict:Inconclusive,
candidate correction only; full amended browser/Docker/CI and exact-production
acceptance remain required. No authentication, source, delivery or no-paid fence
was relaxed; original failures and the provenance-only root setup failure remain.

## October 21 Authenticator Setup QR

PRA-09: confirmed missing QR forces a long manual key. The original component
reproduction has one missing-image failure and two passing adjacent tests;
an earlier malformed test-root invocation collected nothing and is not proof.
Root cause: the UI implemented only the manual fallback, and its test explicitly
asserted that no image existed. That assertion preserved the missing phone-scan
journey instead of proving usable enrollment. Replace it with positive decoded
QR acceptance while retaining QR absence for anonymous/challenge sessions.
Fix only enrollment presentation: encode the existing canonical URL locally,
retain the key and preserve MFA. Independent pixel decoding and real local
enrollment must pass desktop/mobile, followed by complete release gates and
exact-serving production checks. Current verdict: Inconclusive, not deployed.

## October 21 Post-Commit Renewal Query

C24's required Security39506605978 fails nine Pillow12.3.0 findings; its
Docker15/CI results remain incomplete and cannot certify a replacement.
Pillow13, the labelled FastEmbed compatibility rebuild and shipped uv0.13.5
need complete fresh audits and actual image/inference regressions. No
workbook item is upgraded from source changes or a resolver-only success.

C23's certifi patch is not whole-image remediation: pinned web Node still
trusts the affected root on reachable HTTPS paths. Its Docker14 run was
deliberately stopped with the partial journals retained and all owned
resources cleaned up. A corrected candidate needs fresh complete gates.

Scoped follow-up: C22 `30d9ba70` passes all four original dated IP portfolio
journeys with a fresh standard-config build, zero skips/retries/errors and
stable source. The release remains NO-GO: Security39490391664 reports the
new critical certifi trust-root advisory GHSA-6q48-6c7w-9gw2. Preserve the
failure, patch the lock and rebuild all release images; do not relabel the
operator-failed Docker12 or superseded Docker13 as acceptance. See the same
evidence document below. No original workbook verdict is upgraded.

**Inconclusive / release NO-GO.** R21 main CI39465871860 collected 623 browser
cases: 605 passed, 17 explicitly skipped and one failed, with no retries. The
failed 393px imported-portfolio journey received 503 from a renewal correction.
Local replay proves the correction committed before a tracker SELECT failed
with SQLite circular CTE references. A five-stage-name diagnostic subsequently
completed all three corrections with HTTP200, but the complete journey then
failed on an offsetless notification timestamp across IST midnight. Neither
diagnostic is a clean full gate or production acceptance. Preserve both failure
artifacts; fix shared tracker/list/count identities and UTC receipt output,
without replaying committed writes or weakening the dated assertion. See
`docs/bugfix-renewal-cte-identity-2026-10-21.md`.

## October 20 Docker Evidence Ordering

**Inconclusive / release NO-GO at source freeze.** Docker10 on C20 `2948b3a6`
completed native 3,252/3,252 and desktop raw 608 passed/10 skipped, but exited 1
at its progress validator; mobile five did not run. The built-in JSON reporter
regroups tests with different fixture pools, while native collection/final
output retains declaration order. All 301 second-group unique identities,
outcomes and complete progress records match; 24 array positions differ.
The correction must use an exact identity join without weakening duplicate,
missing, source/config, outcome, native ordered-inventory or journal fences.
Retain the failed run and require fresh complete acceptance, not a fabricated
completion receipt. Details and scoped proof pointers are in
`docs/bugfix-docker-native-progress-order-2026-10-20.md`. This test-harness
defect neither reopens nor closes any original Ram/IP/Calendar verdict.

## October 20 Historical Worker Gate

Replacement local selections have completed without failures/skips: 330 cases
across five backend modules, 43 additional historical/migration/helper cases,
324 cases across the four CI-contract modules, and fresh whole-web coverage
of 1,740 cases in all 238 files. These inventories overlap and are not summed
as unique coverage. Historical reads retain real absent columns and reject
unexpected access; the report client shares the full-body deadline without
tenant refresh. Source pins and owned cleanup held. The release verdict stays
NO-GO pending fresh full committed CI/Docker and exact-production proof; see
the current evidence pointers in `docs/platform-report-admin-2026-10-20.md`.

**Inconclusive / release NO-GO.** C19 `d8ba7fb0` required CI exposes older-schema
fixtures loading the new User session-revocation column before the historical
worker boundary. A diagnostic replay retains the actual UndefinedColumn
exception; increasing a timeout would conceal the cause. The replacement
preserves the physical historical schema and frozen sources, scopes its read
column compatibility to that isolated engine and rejects unexpected new-field
access. Whole replacement CI/Docker and exact-serving browser proof remain
required. See `docs/platform-report-admin-2026-10-20.md`; no earlier failed
evidence or Ram/IP/Calendar verdict is erased or upgraded.

## October 20 Solo Report And Delegated Console

Local convergence checkpoint: the full dated console journeys passed on
desktop and Pixel 5 in `platform-pw-local-06` (2/2, no skips/retries). They are
host-only deterministic acceptance, not Docker or production proof. Retained
earlier failures led to complete replacement-link, UTC serialization,
invitation replay, MFA-retry and precise-money regressions. The final focused
client/session set is 188/188; backend console112 plus native invitation races2
is 114/114. See the exact scoped evidence and qualifications in
`docs/platform-report-admin-2026-10-20.md`. Fresh complete release gates and
production grant/setup remain open; no Ram historical verdict is upgraded.

**Not fixed on production.** The serving report on `9cf76f2b` explicitly restricts
CompanyType to law_firm and corporate_legal, while segment construction and
HTML/plain-text totals repeat that restriction. Solo accounts are omitted at
multiple layers; adding only a selector option would be incomplete. Dormant
account grouping and delegated report admins are valid enhancements. Parent
contract PRA-01..08 is recorded before implementation under J14/M14/US-040/042.
Require complete category and metric parity, rolling-cutoff evidence, profile-
less owner login audit, protected invitations/reset/MFA/revocation and fresh
desktop/mobile local-Docker plus exact-production browser proof. Do not close
these items from source code, email HTTP acceptance or an earlier candidate's
green checks. No original Ram/IP/Calendar row is upgraded by this extension.

## October 20 Governance Correction Checkpoint

At05:32 UTC C16 `94db8c27` is NO-GO: CI39373277832/job118465761974
failed the data-governance change gate for the new settings, report sender and
scheduler changes. No Docker09 run or production release was started. This
is not a Ruff diagnosis and no sibling outcome is inferred from it.

The local-only correction `a6659663` inventories the actual cross-account
SendGrid disclosure without inventing retention, residency, tenant ACLs or
delivery guarantees. Existing classes and disposition admission remain
unchanged; the new non-SQL inventory remains unreviewed and unadmitted. Existing
generators updated the map view and compiled metadata projection. All84 tests
and252 phases across seven complete governance modules passed, including the
explicit non-admission control. All12 actual committed-HEAD CI governance
commands plus scheduler validation passed against canonical origin/main. Parent
reviewed the full six-file diff, source/artifact pins, genuine red failure and
class-aware exact collection/JUnit identities. These are focused local results,
not replacement CI/Docker or production acceptance. Upcoming C17 requires all
fresh gates. Earlier failed, interrupted and unverified evidence is preserved.

## October 20 Combined Candidate Checkpoint

At 05:07 UTC the upcoming C16 combines Ram's retained fixes with the newly
requested activity-report correction. C15 Docker08 was deliberately stopped
for this scope change: 3226 intended native cases, group01 404 complete passes,
group02 218 passing three-phase cases without session completion, 2604 native
cases unobserved and all621 browser cases unstarted. No failed product phase
was observed. Parent67262 and observer46137 are reaped; both raw2975-file source
comparisons, physical archive and exact-project resource closure passed. The
run is incomplete, never acceptance or carry. C15 whole hosted CI was also
left unreconciled at its final browser job and is not C16 evidence.

The dashboard correction independently passed105 host tests/315 phases with
zero skips; parent reconciled exact collection, JUnit and raw phases. The owner
explicitly authorized removal of only the Gmail global unsubscribe; DELETE204
and subsequent GET200/empty object were verified at04:47:51 UTC. Other
suppression lists were untouched. Four-recipient daily configuration, fresh
combined Docker09, green CI, main merge and exact-release production acceptance
remain pending. Previously partial or inconclusive legal/Calendar rows are not
upgraded. Evidence: `outputs/bugs-l-20261019/docker08-c15-reconciliation-01/`
`final-closure-02/SOURCEHOLD-RELEASE.json` and
`outputs/bugs-l-20261019/activity-report-0730-implementation-01/FINAL-PROOF.json`.

## October 20 Activity Dashboard Email

**Inconclusive for production delivery.** Parent diagnosis identifies a Gmail
global unsubscribe on October 18-20, not a failed report-generation job.
The separate C15-based feature branch implements the requested four-recipient
07:30 IST configuration with bounded validation, private personalizations and
zero task retries. Neither a successful job nor the retained `sent` status
proves inbox delivery. Parent owns the explicitly authorized Gmail-only global
unsubscribe removal; this branch performs no provider/suppression operation.
Review local evidence and later targeted Docker/deployed acceptance separately
from frozen C15 release gates. See `docs/activity-report-0730-2026-10-20.md`.

## October 20 Drive Docker Release Blocker

Later C14 `dd2756f2` remains NO-GO: findings check118440204670 failed on an
unreachable `InterruptedError` handler beneath `OSError`, plus two CodeQL notes
for mixed ctypes imports and an unexplained expected empty-child exception.
Analyzer execution success is not findings closure. Docker08 was not launched.
Reorder the specific interruption handler, keep one lazy import style and
explain the no-descendant case without changing cleanup. New explicit exception
regressions and fresh full gates are required; do not carry C14 acceptance.

**Release NO-GO.** C13 hosted CI/security/CodeQL passed, but full Docker07
completed3226 native passes and then failed one nested Drive process timeout:
desktop603P/1F/10 explicit skips, four mobile cases unstarted. Historical timeout
cause remains unproven; the separate29.621-second cold diagnostic is not a
replacement gate. Parent99137 exited1/reaped and owned source/resources closed.
The narrow test-only replacement promotes existing route checks to real HTTP,
retains six pure security units under owned bounded supervision, and consumes
the existing native per-case reporter. Application/dependency/provider/security
budgets are unchanged. Fresh full gates and serving replay remain required.
See `docs/bugfix-drive-docker-boundary-2026-10-20.md`; do not relabel the failed
gate or Ram's unknown historical evidence as fixed.

## October 20 Dependency Security Release Blocker

**Implemented and focused-tested in replacement source, not fixed in the
serving release; full gates remain pending.** C12 `d7aec233` required Security run39298948341/job118218732094
failed strict pip-audit on locked aiohttp3.14.3. Three distinct upstream
advisories identify3.14.4 as patched. This is a real dependency finding, not
an audit outage, severity-policy exception or demonstrated production exploit.
The direct dependency and Voyage import path both retain the affected package.

The replacement is aiohttp3.14.4 and its required yarl1.25.1 companion, with
only the aiohttp declared floor raised. All other lock records are unchanged.
The complete three-module focused run passed69 cases/207 setup/call/teardown
phases, zero skips/errors, with matching ordered collection and JUnit. It proves
real native SDK/client compatibility and the genuinely shared Secure-cookie
cached-path boundary; the same test bytes retain the old-version cookie RED.
Final-source strict audits covered162 registry-lock packages and138 Windows
default/dev installed packages, zero findings/skips/missing identities. Final
proof SHA2563ead6498e6cce6b7012b70ea3a41483fa5723cea81f685b4bd1225fa6e667592.
This is source-only acceptance, not Linux CI or production acceptance. All
fresh required CI and canonical Docker07 plus exact-serving replay remain required.
No dependency exception, legal-source, provider-cost or release fence changes.
See `docs/bugfix-aiohttp-security-2026-10-20.md`.

C12 canonical Docker06 was operator-superseded after its build and canonical
native collection, before any test phase. All3226 native identities and618
browser cases remain incomplete. Canonical cleanup completed and parent91987
reaped exit1; the missing aggregate journal follows the explicit driver stop,
not a diagnosed product failure. All2970 raw source hashes matched twice and
owned resources/readers closed. Sourcehold release seal:
`362323205a68e7c3ed79cfa67695df39203c7745a6f0553a6882c25c81724dc3`.
Fresh C12 raw CodeQL0/0/0 and current-ref open0 do not clear Security failure.

## October 19 Browser Runner Compatibility

**Implemented in workflow/test source; release NO-GO pending fresh complete
gates.** C11 `a5cc8301` CI39285487552 job118189765017 failed Chromium install
on the observed ubuntu-26.04 image20261012.163.1 with locked Playwright1.60.0.
Hosted browser execution was zero. Completed sibling metadata is33 successful
jobs/one known failure/one skip, Security8/8 successful; separate CodeQL native
SARIF0/0/0 and current-PR open0 do not make the required browser gate pass.

Pin only six browser jobs in CI, production/manual/scheduled verification and
release verification to ubuntu-24.04. Preserve every other workflow field,
dependency, budget, install/runtime/no-paid/source fence and scheduled-step
digest. The guard now discovers all yml/yaml workflows, including shared-step
consumers; real filesystem controls fail under the old three-file loader.
Both complete targeted modules passed92 cases/276 phases, zero skips/errors.
A real Ubuntu24.04.4/Node22.14.0/lockedSDK1.60 Chromium smoke passed with network
none. It predates only the final test-helper delta; immutable runtime inputs
are proven equal, not relabelled as final-tree application acceptance.

The optional five-module Windows audit was deliberately narrowed, not passed:
599 collected,302 passed/one existing skip/one interrupted/295 unexecuted,
909 phases with no failed phase. Its full prefix remains retained. The complete
five-file inventory is now601 after the two filesystem controls and remains
required in fresh full CI. Full replacement canonical acceptance remains mandatory;
there is no coverage waiver or native carry. Focused receipt SHA256:
`a2ec9120655b619d1a4fb7bf7385c4bf7063b96ab8d87c2f99294a100fb2e52d`.

C11 Docker05 was separately operator-superseded:404 complete-group cases/1212
phases plus402 interrupted-group calls/1206 phases without group completion,
2420 unexecuted identities and all618 browser cases unstarted. No failed native
phase was observed. Parent60685 reaped naturally after canonical cleanup;
source/resource/reader closure seal26e82e7e2ce9934d80ce3e5de1a213a7d713399dc6539b3b16565a97649339a5
resolves the earlier pending-reap note. No production release is claimed.

## October 19 Leftover Verification Imports

**Corrected in test source; release NO-GO pending fresh complete gates.**
C10 `1610d300` has three exact-current-ref CodeQL alerts587-589 for unused
`noPaidProviderHeaders` imports after the fixture-header replacement. Actual
SARIF counts are Python0 / JavaScript-TypeScript3 / Actions0. A successful
analysis/check or an empty unscoped alert response did not clear those findings.
The earlier13-file source review missed them; its limited GO cannot override
the actual detector. No runtime exploit or credential exposure is established.

Remove only those three unused names; retain the used IP-controls import,
all five scoped transport fixtures and every no-paid marker. The independent
real TypeScript semantic comparison of C8/C10 covers all13 changed paths and
finds only those three introduced unused diagnostics. Five existing unrelated
baseline diagnostics are recorded, not suppressed or silently called clean.
After the removals,142 units/six modules, both TypeScript checks and13 real
wire cases passed;618 standard discovery identities remain unchanged.

Docker04 was operator-superseded, not passed:1211 completed-group cases/3633
phases,135 further passed calls with an interrupted group and no completion,
1879 unexecuted identities and one partial identity; all618 browser cases were
unstarted. No failed native test phases were observed. The missing aggregate
journal followed the explicit driver stop, not a product reproduction.
Retained final proof SHA256:
`cff0714c0e308f12c0828285fc37ae326a02e073313303a3cf49f0ce32d3a014`.
Focused correction receipt SHA256:
`8f3e81b391be16bddbfbaf17c36e22a99b91ec199a89b60b7980a20c4bf1c2dd`.
Require fresh exact-source CodeQL clearance and full unchanged canonical05;
there is no native carry, detector waiver, main merge or production acceptance.

## October 19 Web Builder Closure Correction

**Implemented in build/test source; release NO-GO.** C9 `862b9cee`
canonical Docker03 failed web TypeScript with TS2307 and its TS7006 cascade:
the real static unit import's public identity helper was absent from the
explicit builder/context closure. Native and browser execution were both zero.
Host typechecks and focused units had not proved the Docker input boundary.
Preserve the full failed proof; do not transfer C8 native results.

Add only the exact helper to the builder COPY and both root ignore allowlists.
The existing standard-discovered closure contract retains runner exclusion,
strict typechecking and narrow direct/transitive inputs. Two complete RED calls
identify the missing input. Replacement22 cases/66 phases, all142 units across
the intended six modules, both TypeScript checks and a real fresh web image
build passed on the captured dirty source. That image used a source fingerprint,
not an invented release SHA. No application/provider/legal behavior changed.

Focused receipt: `outputs/bugs-l-20261019/web-builder-closure-c10-01/RECONCILED.json`,
SHA256 `622c55ca80f9ec77e2206a38b269877688c46033de2e138ad044aea17e264ecc`.
Full canonical replacement, green exact-source CI, main merge, deployment and
exact-serving acceptance remain required. The abandoned alternate supplied no
accepted carry results. See the dated transport postmortem below.

## October 19 Public Identity Transport Correction

**Implemented in test source; release NO-GO pending complete replacement
gates.** C8 hosted CI passed, but local Docker02 completed native3226 cases /
9678 phases and then failed one IP15 1281px setup public-web identity GET.
Desktop results were590 passed /1 error /10 skipped;4 mobile cases did not run.
The application assertions in that failed case were not reached. Preserve the
failed run; its historical reset cause remains Inconclusive.

Actual wire tests prove that IP15's marker-only spec option replaces the
config's loopback close policy. Public identity reads now use credential-free
per-endpoint contexts, the existing origin-scoped headers and fatal exact-SHA
checks with no redirects or retries. New contexts still share a socket pool.
All five workspace consumers preserve their resolved baseURL policy; adjacent
notice/patent readers share the same public helper. No product/API/native,
legal-source, entitlement, dependency or execution-script contract changed.

Parent's final combined E2E/web typechecks passed. The full six-module unit
replacement passed142/142, including the unchanged four inventory assertions
within their existing8-second child bound. Earlier133P/four-unexecuted evidence
and the isolated ETIMEDOUT remain; the original exception was not retained and
no cache-cause conclusion is established. Thirteen real wire regressions pass;
standard collection is618 cases, retaining all original605 identities. These
are not full application or production acceptance. See
`docs/bugfix-ip15-public-identity-transport-2026-10-19.md`.

## October 19 SQL Read Oracle Correction

**Partially fixed in test source / release NO-GO.** C7 `d5ecdab2`
CI39212375169 completed with four failed cases: hydration on SQLite/PostgreSQL,
missing retained-scale initial SQL and missing dense-history category_counts.
All16 specialist plans passed; this is a confirmed SQL-observer defect, not an
established production regression. Actual retained RED proves three typed
SELECTs, the third starting WITH ... AS MATERIALIZED. C8 changes tests only:
extract the exact existing AST guard, preserve its alias, reject nested DML/text,
and repair six adjacent collectors without cap increases. 29 compiler/unit cases,72 focused PostgreSQL cases/216 phases and79
focused SQLite cases/237 phases passed in separate completed runs. These are
not full release acceptance; fresh complete gates remain pending. Keep all failed phases
and operator-superseded C7 Docker evidence. See
`docs/bugfix-sql-read-oracles-2026-10-19.md`; older entries below are history.

## October 19 BUG-008 Import Review

Release **NO-GO**: later source-identical specialist CI failed2109 >2048;
valid ordered PostgreSQL RED confirms2346 >2048. Earlier fixture failures
remain separate, not product reproductions. Candidate canonical active-team
SQL is shared per statement; full replacement gates remain pending. PR546 is
draft. See `docs/bugfix-ip-statement-team-plan-2026-10-19.md`.

**Inconclusive pending committed exact-serving production proof.** Candidate
source implements the bounded review/recovery UX. Mixed historical
missing-context report and confirmed raw-warning UX. Serving9cf already stages
135 valid/three blank rows; the retained committed job created zero and skipped
135 duplicates. Parent desktop/mobile read-only diagnostic confirms raw notes,
not a backend failure or committed acceptance. Separate notes from issues and
refresh saved originals; preserve expiry, context, draft and image fences.
Evidence and adjacent paths: `docs/bugfix-ip-import-recovery-2026-10-19.md`.

## October 19 Specialist Docket Work

**Partially fixed in source / release NO-GO.** Merged401d1615 equals C5, but
Docker15 failed the10k specialist query work390055>2048. The retained plan shows
52 tenant-index loops removing7487 rows per loop. The repair seeks one ordered
PK row before exact-identity/tenant/current policy checks. Complete native25/75
passes, four plans1000-1485, two compile guards pass; full replacement gates and
deployed list acceptance remain pending. Preserve the original failure, the
18P/1F shape baseline and the19P/6F new-test UUID expectation failure separately.
No production verdict is upgraded from scoped results. See
`docs/bugfix-specialist-docket-seek-2026-10-19.md`.

## October 19 CI Correction

C4 `ce938d24` is additionally blocked by CodeQL alert586
(`py/side-effect-in-assert`) in the compile-only history-work oracle. The call
constructs a SQLAlchemy DELETE AST; it does not execute a deletion. Capture the
statement before asserting its rejection, with the same oracle and no scanner
suppression. Docker14 was deliberately stopped after346 passed calls and1,037
passed setup/call/teardown prefix phases; no completion event or native failure
was recorded. The rest of its3,208-case inventory and all605 browser tests are
unverified. Preserve this incomplete run and its operator cancellation attempts.
The replacement candidate still requires fresh complete release gates.

**Scoped correction verified / release NO-GO.** C3ed13138d CI39173686953 failed the
compiled governance projection check and seven retained historical compliance
tail call phases while a new concurrent index waited behind a frozen legacy
transaction. Regenerate the projection and machine-check it before Docker;
install the exact historical fence during the pause, then prove the complete
captured-head upgrade after join without raw-row changes. No migration budget,
negative baseline or 55000 rejection is weakened. Docker13 was operator-stopped
after401 complete cases plus142 prefix cases; its remainder/browser inventory
is incomplete. Fresh affected-file, full Docker/CI/main/live/cadence gates are
required. Serving9cf and both workbooks56/23 remain unchanged. See
`docs/bugfix-document-workspace-snapshot-2026-10-18.md`.

Whole affected module74P/222 phases and genuine baseline02 expected RED2 now
pass their intended contracts, source/cleanup sealed26125c6550f3424c. Actual
CI preflight17/17 and adjacent Docker guard104 controls also pass. Retain the
operator-incomplete first attempt and invalid guarded baseline01; full release
gates and original legal/Calendar/history dependencies remain open.

## October 18 Document Snapshot Failure

C3's required trusted company scope precedes ranking and latest-only
materialization. Its original59 native cases/177 phases passed the assertions
executed, with15 actual plans retained, but the total-work oracle omitted Bitmap
Index Scan children and missed nested opaque TextualSelect DML. Actual typed
helper SQL is read-only; no product mutation is inferred. Reported24,580 was an
undercount, not proof of33,028. Corrected RED6 completed3P/3F across18 phases:
foreign-default work40,998/40,999>33,028. Raw Job work16,387<=16,514, rank
input8,193 and latest16 remain valid. Ordered six-key index EMPTY/RETAINED modes
each completed3P/3F and12 plans (24 plans/36 phases total), insufficient
receipt0a0e6608cf906b80; exact evidence is in the bug doc below. Both LIMIT
variants failed3P/3F. The narrow company/type index passed both six-case timings,
default16,418 and worst adverse24,612<=33,028, exact DTOs preserved. Causal
receipt087c2764140591d9 is not migration or full native acceptance. The separate
native result follows. C2 failures stay retained;
full candidate/main/deployed gates remain required; scoped proof is recorded below.
Serving P is still failed, private cadence PAUSED, manual-IP grant unreplayed
and workbooks56/23 unchanged. Original work budgets are not waived.
Actual101/303 completed82P/19F, including32 migration and10 legacy passes.
Eighteen HTTP setup paths failed under long Windows temp storage; one upload
barrier remains unclassified because its Future exception was not surfaced.
Retain7e79a3fd failed history and require full short-root replay with four
diagnostic controls, unchanged20-second barriers and all original identities.
The complete replacement now passes105/315, zero skips/retries/errors, with
all15 plans,32 migration and10 legacy cases passed. Receipt99f2c417488ae98b
retains the actual frozen source and cleanup. Old101/UNKNOWN history remains;
full Docker, green candidate/main CI and exact-live/cadence proof still gate release.

**Partially fixed in source / NO-GO.** Serving9cf production39143613520 has
385P/1F/18 unverified skips; all50 mandatory dated and47 public cases pass.
The remaining Matter393 index assertion is not a durable-loss diagnosis:
later read-only metadata is correct and its original tuple member is redacted.
Two controlled PostgreSQL HTTP REDs establish torn source/receipt reads under
READ COMMITTED; ten adjacent controls pass. The shared snapshot and IP response
correction still need full replacement native, Docker, CI and live acceptance,
then guarded maintenance/resume. Retain earlier test-assumption failures and
historical evidence; do not replay the manual-IP grant or close legal/consent/
writer/reopening dependencies. See
`docs/bugfix-document-workspace-snapshot-2026-10-18.md`.
The complete scoped replacement passes50 native cases/150 phases, with no
skip/retry/error or source drift; prior failed attempts remain retained. This
is not production closure and does not authorize private-cadence resume.

## October 18 Exact-Serving Tracker And Calendar Failure

**Partially fixed / NO-GO.** PR542 serves `ee351e0c`, but production39042539115
completed383 passed/3 failed/18 explicit skips. The dated partition was47/50
passed, with two first-page tracker failures and one mobile month-chip failure.
Tracker data is present; observed retained-volume requests exceeded the visible
budget. Native1345-record RED measured1.39MB count SQL/29.11seconds execution;
scoped GREEN stages authorized current source facts once, retaining exact counts
and50+1identities at0.63-1.67second HTTP reads. Frontend superseded reads now
receive their cancellation signal. The family API's missing five shared filters
also have seven passing route/validation/OpenAPI cases. Fullfrontend1529passes,
typechecks and build are source-only proof. A later unchanged Calendar2/2 pass does not explain
the original failure. Require complete replacement Docker/CI/live acceptance,
then guarded maintenance/cadence; keep private scheduling paused meanwhile.
Do not upgrade source, consent, verified-date writer or historical Matter gaps.
See `docs/BUGFIX_IP_TRACKER_PRODUCTION_SCALE_2026-10-17.md` for retained proof.

## October 17 IP Calendar Remaining Rows

**Partially fixed / new acceptance pending.** Current main/API/web6af has
production38989524122 and guarded maintenance acceptance; older29d recovery
entries below remain history. Ten open workbook rows overlap source-data,
external Calendar, full hearing/reminder, actual dismissal and tracker
filter/view/export/paging outcomes. New fixes require fresh Docker and deployed
Playwright proof. No genuine reviewed source, external consent or historical
Matter identity may be invented to upgrade a verdict. See
`docs/BUGFIX_IP_CALENDAR_OPEN_ITEMS_2026-10-17.md` for the exact inventory.

## October 17 Private Resume Identity

**Partially fixed / NO-GO.** Serving29d passed production38942699099:
11 required jobs,378 pass/18 skip/zero fail or retry,all42 dated. Both later
maintenance runs were clean (7 candidates;3 then0 rebuilds). Resume65074 still
failed before mutation on two doubled GitHub matrix names; private cadence
remains PAUSED. Candidate exact-role matching and matrix-derived names have
scoped regression proof only, not new whole Docker or production acceptance.
See `docs/bugfix-prod-verification-job-identity-2026-10-17.md`.

## October 16 Production Certification Budget

**Partially fixed / NO-GO.** API/web599defc3 contains merged PR539 with green
full local Docker/current-main gates. Production38888165664's tester native
inventory is complete115=102 pass/13 skip/zero fail or retry, but its whole job
was cancelled for exceeding38 minutes. The remaining production inventory is
not inferred from that pass. The replacement isolates complete catalogue cases
and bounds initial metric-maturity waiting without changing test bodies,
deadlines, retries, provider isolation, grants or stop-proof requirements.
See `docs/bugfix-prod-verification-budget-2026-10-16.md`; LIFE13-01 is unchanged.

## October 15 IP Controls And Renewal Tracker

Seven new populated bug rows and the new renewal specification are under
reproduction, not deployed closure. IP15-001..022 retain source-aware selectors,
container-responsive forms, independent persisted date edits, recurring daily
in-app delivery, idempotence, recovery and lifecycle/access negatives.
See `docs/BUGFIX_IP_RENEWAL_TRACKER_2026-10-15.md`. Earlier ecb acceptance is
baseline only. Historical unidentified Matter reopening remains Inconclusive.

## October 15 Production Replay And Candidate Recovery

**Partially fixed / NO-GO.** API/web0c82fbb0 is deployed and four dated production
document/contract cases pass. In38693611994 the tester still exhausted its budget,
six October13 cases never ran, Review met a legacy-worker epoch change, and Notice
failed after successful indexing because a received reply filter also hid Sent.
The candidate fixes coordination and the scoped filter while preserving shared
search, full inventories, deadlines, provider isolation and source/access fences.
See `docs/bugfix-qa-quiescence-2026-10-15.md`. Exact new production replay remains
required. The grant is already applied once; LIFE13-01 remains Inconclusive.

PR538 CI38716637035 subsequently fails one Calendar browser journey while its
other33 jobs and all current language scans pass. Trace data proves the test
opened all-events rather than overflow, not duplicate hearings. J08/M08 dated
keyboard acceptance now synchronizes modal removal/focus restoration and checks
exact named dialogs and subsets. Fresh joined gates and both widths remain
required; see the candidate document for the retained failure and limits.

## October 15 Worker Environment Acceptance

**Partially fixed / NO-GO.** API/web serve62243583 and the one-time test-legal
manual-IP grant is applied. Production38660900422 retains four index failures,
one Notice indexing failure and an interrupted tester invocation; the six
October13 cases did not run. Real cloud string1 is rejected by integer-Literal
worker settings before claims. The focused strict document/court parser fix
has212 passes and offline actual-image startup proof, not deployed closure.
Fresh joined gates/live replay remain; private cadence stays held. LIFE13-01
is Inconclusive. See `docs/RELEASE_RECOVERY_IP_CALENDAR_2026-10-14.md`.

## October 14 Serving Release Recovery

**Partially fixed / NO-GO.** PR535 merged and API/web serve09d79527, not a
completed certification. Native CI budget exhaustion and Windows cloud argument
transport require fresh joined proof. The grant was not attempted; the discarded
historical command's cause is unknown. LIFE13-01 stays Inconclusive. See
`docs/RELEASE_RECOVERY_IP_CALENDAR_2026-10-14.md`; older checkpoints are history.

## October 13 Canonical Release Checkpoint

October14 dfa full Docker is NO-GO: 2,996 native passes/one work-bound failure,
8,991 phases; all556 browser cases unexecuted. A separately labelled retained
plan isolates repeated global Team scans, not the bounded docket lookup. The
26f97222 shared IP membership-first correction has166 scoped native passes,
144 SQLite passes and60 exact native supplements; max page work1,279 under
unchanged2,048/128/5s bounds. All failed scopes remain retained. Fresh joined
gates, canonical merge, guarded release and live replay are pending; production
is3dbf, the QA grant is unexecuted and historical reopening is Inconclusive.
See `docs/BUGFIX_IP_CALENDAR_2026-10-13.md` for cause and proof limitations.

The new participant-observation correction has114 scoped native passes/342
phases, preserving105 original identities and111 assertions under unchanged
deadlines/GC/security. Real admission and delayed-preflight controls supplement,
not replace, the failed40e8 hosted evidence. Complete amended-source gates and
exact live acceptance remain pending; no deployed closure or QA grant is claimed.

October14 fresh40e8 CI is NO-GO despite19 prerequisite passes and clean secret
scans. The web gate fails two offline readiness fixtures after a required
timezone read; the a446 local correction has a complete204-file/1,323-pass
frontend replacement, not hosted closure. Native shard3 has373 passes and one
missed directed-wait deadline; its final snapshot contains the expected edge,
and its process-wide GC timing is retained without thread/cause overclaim.
Complete deterministic native and final-source release gates remain required.
The independent099 specialist module passes19 cases with measured executor
bounds; that scoped proof does not accept the joined release. Production is
still3dbf and the approved QA grant is unexecuted. See the October13 bug document.

October14 native gate: frozen655 has2,957 native passes and one genuine5s
specialist-list timeout; its556 browser cases did not execute. The parent join,
not its indexed grant probes, materialized the authorized docket set. The
PostgreSQL per-candidate lookup correction preserves all access/lifecycle
predicates and adds actual executor-work proof. Fresh complete native replay,
joined Docker/CI/CodeQL and deployed acceptance remain required; no old proof
transfers. Adjacent ordinary joins remain audit candidates, not demonstrated
defects. The query bound currently targets the reported alternating-visibility
first-page fixture. Production is still3dbf and the QA grant remains unexecuted.

October14 acceptance correction: J08/M08/US-022..025/FT-042..043 and
FT-078..082 retain non-hearing stable ties and actual loaded hearing navigation.
UJ-02/04/26 and IPLF-037 require recipient-readable delivered renewal content,
not only a queued/delivered status. The complete local content RED has two
failures plus two history passes on3f639af0; current read-path closure is pending.
The QA grant remains approved but unexecuted. Canonical audit ownership is
restored with219 scoped passes across seven complete modules; fresh joined
CI/CodeQL/Docker/main/deploy/live gates remain required. Production remains3dbf,
canonical main30e, historical reopening cause Inconclusive. These scoped results
do not certify the final joined release. See the October13 bug document.

The earlier four-PR batch is merged as main
`30e7229368de013123e9a48db2b19230829ddac2`, tree
`88cf5e4c9a59ea8ad721e69cf2efe7784e5081e0`, identical to accepted `51ecde9c`.
Its complete workstation Docker gate has 2,898 native passes and 540 browser
passes plus ten explicit skips, natural exit zero and sealed artifact/cleanup
reconciliation. Candidate CI/Security/CodeQL passed. Main Security and CodeQL
passed; main CI38399405530 also completed successfully. This supersedes earlier merge/local-gate
checkpoints below, not their retained failed evidence. Production is still
`3dbf364d`; no new deployed closure or scheduler resume is claimed.

The October 13 IP/Calendar scope is draft PR535, with subsequent acceptance
corrections under review and fresh whole-candidate gates required. Actual
production preview reproduces native Excel datetime upload 500 on serving
3dbf, request `ip-native-date-prod-7a0ae37155884f198720b24eda3006b8`; native
baseline establishes JSON serialization cause. Scoped corrections remain
Partially fixed pending fresh Docker/full CI and exact-production browser
replay. Historical reopening cause remains Inconclusive. See
`docs/BUGFIX_IP_CALENDAR_2026-10-13.md` and
`docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.

October14 QA readiness checkpoint: the owner approved one non-billable manual-IP
grant for test-legal only under existing M14/US-041 and IP workspace ownership.
Read-only production inspection finds one manual_active grandfathered_free
subscription with no IP override. The one-shot control preserves plan/status,
other entitlements, providers, configuration and GBA; consumed replay cannot
regrant after revocation. No production grant has executed. Scoped operator
coverage has39 SQLite and29 PostgreSQL passes, and the four governance modules
have47 passes. These do not certify the joined release. Fresh final-source
Docker/CI, canonical merge, guarded execution and exact live browser replay
remain required. The historical unidentified reopening remains Inconclusive.
See `docs/runbooks/test-legal-manual-ip-qa-grant.md` for the operator procedure.

## October 13 IP And Calendar Specifications

New owner scope is tracked separately in `docs/BUGFIX_IP_CALENDAR_2026-10-13.md`.
Calendar overflow is a confirmed dead plain-text div; prior coverage checked
presence only. Court metadata/time was omitted and title-only order ignored
the catalog. Corrections have 16 page, 13 API and two real PostgreSQL passes,
but Docker and deployed dated browser acceptance remain pending: **Partially
fixed**, not closed. IP upload's historical transport cause and historical
Matter reopening remain **Inconclusive**. A bounded production read finds seven
recent disposed records still disposed, not proof about every prior incident.
The earlier frozen #533 gate cannot certify new source bytes.

## October 12 Combined Fixes

October 13 passive evidence checkpoint: **Partially fixed / NO-GO**. faff CI's
native teardown correctly rejects a 512-cell GC-recorder overflow. The bounded
observer correction passes 37 complete affected PostgreSQL tests/111 phases,
including the original 514-phase fixture and fail-closed maximum controls.
Skipped initial setup stays incomplete; full fresh CI/Docker and deployed proof
remain required. `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md` records evidence.

October 13 PostgreSQL strategy checkpoint: BUG-004 is **Not fixed** on actual
Docker ba, despite green hosted CI and native acceptance. The request returns
500 at the read-only provider boundary after shared authority retrieval emits
unproven SQL forms. Correct those forms, keep caller writes/index bounds/source
rules protected, and replay the actual PostgreSQL and dated browser boundaries.
Three serial cases/four mobile cases remain unexecuted; no deployed closure.
Full evidence: `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.

The new structured-read correction is **Partially fixed**: 42 real PostgreSQL
and 299 adjacent unit passes cover the actual session/HTTP and protected-write
boundaries. Original dated Docker and exact-release production replay remain
required before any deployed bug closure.

October13 Windows artifact checkpoint: **Partially fixed / NO-GO**. ce hosted
CI is green and fresh Docker native has 2,854 passes, but retention failed after
272 browser passes/one skip; 277 cases remain unexecuted. The real report's
forward-slash Windows path becomes an invalid extended path, not a true reparse
point. Correct normalization and retain all safety fences; 50 offline Windows
controls pass. Complete amended-tree Docker and live replay remain required.
Evidence and preserved failures: `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.

October13 browser checkpoint: contract mobile navigation is **Not fixed**
in the accepted source/live surface. Complete6fc CI reproduced a393px Playbook
tab covered by the Obligations panel (532 pass/17 skip/one failure). Root and
stronger regression are recorded in `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.
Current source correction is not closure before full Docker/CI/live replay.

October13 final-candidate checkpoint: **Partially fixed / NO-GO**, not deployed.
The complete dd7 local native run has one global recovery assertion failure;
its full evidence is retained and product attribution is not presumed.
Prepared CI artifact and decoder clarity corrections have focused full-module
proof, not whole-release or live proof. See
`docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`; browser acceptance is still unrun.

Replacement-freeze proof: **Partially fixed**, pending full release. Current
runner has51 unit and252 native passes, covering every one of the84 prior
failed identities without shortening stored names. Full hardening scope is
341 passes/one unchanged Windows skip. Bounded future/journal evidence has24
unit and127 selected passes (103 PG-marked/24 pure); the historical blocker cause stays
Inconclusive. All failed evidence remains retained; no deployed-fix closure.

October13 IST: **Partially fixed/NO-GO**, not deployed.4eda's hosted API gates
are green, but a complete native shard has one missing-blocker failure without
its SQL/PID/future evidence; root cause is **Inconclusive**. Local Docker's
first357-case child is complete RED (273/84), with82 path failures and two
Inconclusive observer failures. The second child is interrupted; no browser
execution occurred. Short native runtime/verified long-path retention and
failure-outcome diagnostics are under correction, not accepted. Preserve all
failed/interrupted evidence and require fresh full exact-candidate gates.

Candidate-freeze note: malformed `row_number(1)` has a retained classifier RED
and a narrow zero-argument correction; the complete current four-module replay
passes175 cases/525 phases with zero skips. Both interrupted mixed inventories
(4,329 and1,749 cases) require complete exact-candidate CI/Docker replacement;
their passing prefixes are not accepted. Verdict stays **Partially fixed**.

20:20 UTC: **Partially fixed/NO-GO**, not deployed. All37 hosted failed API
calls are individually reconciled. The authenticated accounting replacement
passes its whole8-case module without weakening the unowned-call fence.
Native identity correction passes126 cases/378 phases and the original
20/500-recipient bounds; the failed observer wrapper remains failed evidence,
separately reconciled from retained COMMIT logs. Driver/deployment scope has
327 passes and one unchanged Windows POSIX-policy skip. Interrupted broad
coverage remains incomplete; fresh full exact-head CI/Docker/live Playwright
must replace it. No fixed product verdict follows from these focused proofs.

19:17 UTC: release remains **Inconclusive/NO-GO**, with no production change.
The shared provenance guard introduced strategy false positives despite561
focused passes. All35 hosted failures and a complete48 local RED are retained;
exact timeout configuration and pure row-number reads now have a narrow source
correction and48 local passes, **Partially fixed** pending all seven consumers
and fresh full gates. Current native compliance timing failure remains
**Inconclusive** for its GC allocation trigger; prompt release preceded a
measured1.8158s GC pause under the still-held transaction. Fixture email identity
is **Partially fixed** pending deterministic native persistence/500-recipient
replay; its constraint failure is not a notification-product reproduction.

18:49 UTC: contract AI remains **Partially fixed** pending full release.
Twenty current native/strict-schema/wire-cap controls and all 134 unit cases
pass; source-only review and byte-identical public OpenAPI are reconciled.
Unknown fields are rejected by all eight private models rather than silently
discarded into empty success. Full amended Docker/CI and exact-live browser
proof remain required; all earlier failures retain their original verdicts.

18:24 UTC: four contract AI actions are **Partially fixed**, not deployed.
Owned transaction-free transport and fresh source/access/policy persistence
passed the prior 474-case focused scope; the subsequent rejected-completion
accounting amendment requires its own fresh native SDK/complete-scope proof.
Two responsive dated browser journeys are standard-discovered, not executed.
Frozen3e full Docker ended with 2,631 passes/two native failures and no browser
run. The original lock-timeout and private-invalidation delay remain
**Inconclusive**; bounded passive timing retains every original assertion and
deadline. Preserve all failed evidence and require fresh exact-source Docker,
green CI, canonical merge and production Playwright before any fixed verdict.

Resumed October 12 IST: court preparation is **Partially fixed** with complete
24-case native proof and independent review; two-SQL getters, zero historical
materialization, original ACL/lifecycle/hash/replay controls, exact unlocked/
locked boundaries and unchanged rich readers pass at1/501 history. The four
tail fixture/head errors have a complete 74-case native replacement, not a
product-code waiver. Old9c local Docker ended RED (2,617 passes/six failures,
no browser execution); retain its complete evidence. Context/privacy/dirty
fences remain Partially fixed until the frozen combined candidate passes full
Docker/CI and exact-production Playwright. No deployed-fix closure yet.

03:32 UTC: context/privacy and dirty-release fencing are **Partially fixed**,
not deployed. Actual native4/static5/Node252 pass; native Git dirty guards pass
242/243 with one original Windows skip. SDK/Docker canary failures retain their
FAKE-only classification. Six frozen-9c PostgreSQL calls failed; browsers were
not run. New complete replacements are mandatory, not an old-green transfer.
Court-import preparation hydration is a real defect, **Partially fixed** by the
narrow bounded-load opt-out; no query-budget increase or historical-load waiver.
Default read contracts and fresh persistence locks must retain positive proof.
Upload admission/worker/request-principal versus system-creator evidence and
future-safe captured-head/ancestry regressions are still under final acceptance.
Guarded production/live Playwright remain required for deployed-fix closure.

02:21 UTC: license packaging remains **Partially fixed**, not deployed. Native
SDK discovery reproduces all 55 operator files missing from Cloud Build input;
the separate narrow filter correction passes three native cases (62 paths,
builder closure, secret/cache exclusions and old-glob negative control).
Git leaf-ignore success was incomplete traversal proof, not the reproduction.
Expanded-fixture count failure remains retained as setup-only evidence. 9c
hosted Security/CodeQL and its actual local image pass; full 9c Docker is still
running and cannot certify the changed child. Fresh child review/full gates,
canonical main, guarded deployment and exact-live Playwright remain required.

01:29 UTC: source-only license/public packaging remain **Partially fixed** pending
actual new image and production replay. The exact-19 managed-SaaS review and
fresh Windows/logical inventories pass without widening base14; Python 139 and
Node 252 complete controls pass. The two web observer-delivery fixtures are
**Partially fixed** for release: deterministic RED and complete final 1,279-case
GREEN retain all UI assertions/deadlines, but do not prove retrospective host
starvation or a production route defect. Thirty current public cases and full
new Docker/musl/CI/main/live acceptance remain required. No deployed-fix claim.

License admission and public notices are **Partially fixed**, source-only.
Owner selected compliance review; exact package acquisition and 128 Python/11
notice unit passes do not replace independent obligations or real musl/browser
release acceptance. Global allowlist remains unchanged. Documents-only batch
recovery is **Partially fixed** pending full release: all 99 CLI/module controls
pass, recovery caps at five and drain retains 1..100. The combined unpublished
migration fork is **Partially fixed**: single-head/lineage/SQLite checks pass,
but fresh PostgreSQL rehearsals and complete replacement acceptance are pending.
Original preflight cause remains **Inconclusive** until exact-production replay.
No deployed-fix claim, budget baseline, provider activation or model promotion.

## October 11 Court-Write Investigation

22:12 UTC: workspace/retention repairs are **Partially fixed**, not deployed.
Independent narrow workspace review verifies 117 cases/351 phases, 107 standard
units and current-guard actual musl R2. Complete 129-identity/163-copy coverage
correctly blocks eight policy entries pending owner disposition. Retention has
38 Windows passes/114 phases, with long-path and both-shell coverage; independent
review, Linux/current full amended acceptance remain required. All earlier
38 failed retention calls are classified and preserved; R11's actual missing
Drive evidence remains open. Ruff/16 static gates pass. Production still serves
3db at 22:08:49 UTC; original preflight cause stays **Inconclusive**, no live fix
or primary-promotion claim. Global processing/retention consent remains pending.

21:47 UTC: license coverage remains **Partially fixed**: the real pruned musl
step reconciles 129 identities/163 copies and exits 1 for eight policy denials;
owner review/replacement is open. A workspace link's actual target/manifest
binding is **Not fixed** in the reviewed 103-case source. R11 browser retention
is **Not fixed**: 28 cleared path attachments include actual Drive process and
seven-unit transcript evidence. All 540 browser outcomes reconcile (530 passes,
10 explicit skips/no failures or retries); 2,344 native passes and final health/
cleanup do not replace missing bytes. Narrow repairs and full amended gates
remain required. Original preflight cause stays **Inconclusive**. No merge,
production fix, Gemini activation or primary-promotion claim.

20:55 UTC license coverage: **Partially fixed**, source-only. Strict nonempty
inventory exposes existing licenses outside the unchanged policy; owner review
or replacement is pending. Host-platform proof is not Alpine/musl runtime
coverage. The CodeQL cleanup independently passes 45 cases/135 phases, but four
actual findings need a new exact-ref scan. Alert 550 is a proven dynamic-fixture
false positive, dismissed with current native evidence; the fixture is retained.
d829 hosted 540 browser identities reconcile (523 pass/17 skips/no retries),
and frozen Docker R11 passes 2,344 native cases/7,032 phases. Docker browsers,
final health and complete amended gates remain pending. Original preflight
latency cause is still **Inconclusive**. Production serves 3db at 20:55 UTC;
no deployed-fix, Gemini activation or primary-promotion claim follows.

20:27 UTC security coverage: **Not fixed**. The successful d829 license job
retained an empty report, and the unqualified alert listing missed five open
PR-ref quality instances. Four test-code findings have source-only cleanup;
the migration fixture has actual four-case hosted native use and requires
independent false-positive review, not deletion. Full license admission and
focused regression are pending in the separate child. d829 hosted native/API
acceptance cannot certify this amendment or its running full Docker/browser.
No production fix, provider activation or primary-promotion claim follows.

19:17 UTC replacement: **Partially fixed** at the test/evidence boundary only.
Complete six-module R4 reports 202 passes and the four old-lock susceptibility
cases still fail intentionally; R3's exact-receipt failure remains retained.
Twenty-eight offline browser controls persist selected sanitized files and
reject private/oversized output, with no retries/skips. Ruff/typecheck/static
gates pass. Full new Docker, hosted uploaded bytes and exact-live acceptance
remain pending; R10's original preflight cause remains **Inconclusive**.
No product closure, global Gemini activation or production deployment claim.
[Evidence](runbooks/AI_BUDGET_RELEASE_2026-10-11.md).

R10 actor-safety fixture and hosted subprocess retention: **Not fixed**.
Eight setup errors reject the independently migrated native database; no body
assertions ran. The complete hosted browser artifact omits three required
diagnostic attachments despite green CI. Guard/retention amendments preserve
security, deadlines and all failed evidence; complete replacement is required.

R10 native failures: **Inconclusive** for product closure. Auth/writer timing
coupling and upload preflight/final-admission mismatch are separately proven
fixture defects. Corrections are unverified; the original preflight latency
cause remains unknown. Retain complete native receipts and all failure phases,
preserve two-second lock/eight-second Event deadlines and require full replay.
No production fix or common-cause claim follows from a corrected fixture.

47 CI header-expression drift: **Not fixed in this release yet**. One complete
API call failed a stale literal assertion; its setup/teardown passed and hosted
browser execution skipped. Explicit helper binding/marker and inherited-config
checks plus negative controls and resolved headers need complete replacement.
No paid transport, deployment or fixed production claim follows from this.

R8's introduced wrapper image-ID defect is reproduced separately; native and
browser tests did not run. Caller controls pass, but product closure remains
Inconclusive pending the full replacement and exact-production journeys.

Latest gate: **Inconclusive** for product/root-cause closure. bf2 CI passed;
its exact Docker R7 native stage passed all 2,301 cases, but five browser cases
failed (two poll subprocesses, selection, Drive isolation, demo replay).
Desktop inventories reconcile 490 passes / five failures / 12 skips; four
mobile cases and final health are unrun. Retain failed evidence. Database
isolation and fixture/transport amendments are not production fixes until
complete amended Docker/CI and exact live journeys pass.
[Current checkpoint](runbooks/AI_BUDGET_RELEASE_2026-10-11.md).

Native CI timeout: **Inconclusive** until the complete capacity replacement
runs. On `9667ad02`, shard 1 passed 571/576 calls before its 12-minute job
timeout, with no completion/JUnit and no reported pytest failure. All other
native shards passed; exact selection covers all 2,301 identities, but the
aggregate failed and hosted browsers skipped. Reduce per-runner work with
eight shards/four-runner peak, preserve timeout/assertions and rerun completely.
Do not call a partial timed-out run a fixed bug or release acceptance.

Native Company lock timeout: **Inconclusive**; no proven deadlock/CPU cause.
Separate broad retained-history hydration under three court-write locks:
**Partially fixed**, intended three-case RED and complete 68-case PostgreSQL
GREEN independently reconciled. Neither hosted green CI nor the removed prior
temporary artifacts certifies production. Preserve the recorded failed Docker
R2 and require fresh complete replacement and dated live browser journeys.
[Investigation](runbooks/MATTER_COURT_WRITE_BOUNDS_2026-10-11.md).

## October 11 Financial Denial Regressions

Fallback amendment remains **Inconclusive / not production-certified** until
new native and end-user acceptance: exact owner-selected 3.5 Flash-Lite, native
strict schema, availability-only recovery and no third transport attempt or
financial/security/safety bypass. R3 was intentionally interrupted for this
scope; retain its incomplete evidence. Global activation and comparative legal
quality remain separate open dependencies, not a reason to call a mock correct.
Independent review additionally reproduced stale authority body/version/access
acceptance and a late credential refresh escaping the shared deadline.
Both are **Inconclusive / not production-certified** until their amendments,
complete replacement inventory and exact live user-visible proof. Local source
corrections must not supersede `67fab368`'s failed CI or interrupted R4.
The amendment captures original retrieval metadata and excerpt hashes, checks
current source bytes under bounded work, retains final-save source locks, and
bounds managed authentication/admission as well as SDK transport. Four intended
metadata RED cases also reproduced stale title/summary/citation/source labels.
These are source corrections; deployed end-user proof is still missing.
Frozen affected/adjacent proof is 762 passed/24 files, including 39 PostgreSQL
cases, zero skips and 2,286 reconciled phases. Verdict remains **Inconclusive**
for deployed end-user behavior until full current release/browser evidence.

**Partially fixed in source; not production-certified.** Independent review
reproduced continued batch submission, deletion of unprocessed ingest inputs,
false source quarantine and exhausted summary transport retries after account
money denial. Candidate amendments distinguish this operational stop from a
corrupt source or ordinary provider failure. Compliance retains deterministic
items while explicitly recording a deferred AI phase. Exploratory contract
transaction-release receipts remain historical, not
final acceptance. Additional corpus finalization retention passed all 154
affected cases; contract typed-denial handling passed all 53 cases after 24
intended RED failures. Contract transaction ownership is unchanged and its
post-provider source/access revalidation work remains a separate open gap.
Earlier harness/setup failures and incomplete Docker evidence remain retained; combined native,
clean-image Docker, amended CI and exact-serving browser acceptance precede
closure. [Evidence](runbooks/AI_BUDGET_RELEASE_2026-10-11.md).

## October 11 Browser Contract Repair

NO-GO. Full5f hosted browser evidence is490 pass/17 unverified skip/five fail,
all512 identities retained. `91486e85` corrects only two specs' exact badge
text and explicit nullable no-body diagnostics; no assertion weakening or
product-logic change. Both reindex sequences still need complete replay.
Docker307 R3's623 passed calls are an interrupted prefix without completion
or JUnit, not full PG acceptance. Fresh corrected-source Docker/CI and exact
production proof remain required; serving3db and open dependencies are
unchanged. [Evidence](bugfix-document-worker-production-2026-10-10.md).

## October 11 Container Input Regression

Candidate `19f12ec8` integrates the reviewed builder/context fix and twenty
regressions. Fresh owned-runtime Main replay completes557 passes/one known
POSIX-only skip, with stable source/dependency hashes. Earlier5f API/PG native
replacement has9,074 unique passes, two opt-in/platform skips and all six
previous PG failures passing. Do not upgrade #527: new-source full Docker/CI
and exact serving-production replay still have not completed.

#527 remains Not fixed on serving `3dbf364d`. `5f4e70a8` completes 528 local
passes/one unverified POSIX skip and fresh zero-result SARIF, but the real
Docker web build fails before PG/browser tests: two new shared helpers and
their import closure are absent from its narrow builder context. Preserve
that failure, repair builder/context admission without suppressing types,
and gate the actual web builder in CI. Require independent frozen-runtime
local replay, complete final-image Docker and exact production acceptance;
source-tree build success is not a deployed fix. See
[evidence and limits](bugfix-document-worker-production-2026-10-10.md).

## October 10 Live Certification Failure

#527 is Not fixed on deployed main `3dbf364d`: the full 341-identity production
run completes 320 passes, 18 unverified skips and three failures. All three
actual mutation responses are 503 with corroborating Company lock timeouts;
historical holder attribution is unknown. Fresh Notice 2/2 is diagnostic only.
Queue/execution repair is in progress; no production closure or cadence resume.
Clean candidate `e0fc0044` passes the complete scoped actor/compliance/governance
r18 inventory (120 cases, 360 phases, zero skips) and all 12 control-plane
commands. Retained-chunk API reindex replacement passes 19 cases; PostgreSQL
interleavings, full Docker, hosted CI/SARIF and live browser proof remain open.
Full evidence, current verdict and required replacement:
[document execution and production certification](bugfix-document-worker-production-2026-10-10.md).

Later draft `1d5eb65b` remains NO-GO: complete hosted API has 6,468 passes,
2,513 unverified skips and seven failures across 8,988 identities. All four
PostgreSQL shards are genuinely interrupted at the unchanged deadline, with
449 identities not started and no final XML/completion. Portable conditional
dependency selection, eight-shard controls and restore-forward downgrade
units pass complete local r20 (76/76); new native rollback/race fixtures,
full Docker, fresh CodeQL note 540 and exact production replay remain open at
that historical checkpoint.

Integrated checkpoint `9b524ab6` completes all 109 changed unit/SQLite cases
and 327 phases without skips/errors; refreshed control-plane commands pass.
Its actual three-language SARIF has zero findings and alert540 is fixed,
not dismissed. Fresh CI38071812851 still has PostgreSQL failures under full
native review; two legacy fixtures stop before the database guard because
their positive deadline precondition is absent. No Docker/live closure follows
unit or static proof. #527 remains Not fixed on serving `3dbf364d`.

## October 10 Summary Gate Repair

Summary browser acceptance remains Inconclusive; #527 remains not fixed in
production. Integrated `a8979a41` passes complete scoped 66-case Python/198-
phase and 42-case Node 22 regressions with exact inventories. Startup batching
and independent cleanup preserve the original workers/assertions/budgets.
Require the complete fresh Docker/browser gate and exact live replay before
closure. [Evidence](bugfix-production-acceptance-and-security-2026-10-09.md).

## October 10 E489 Release Checkpoint

#527 remains **Not fixed in production**; summary acceptance is **Inconclusive**.
Full native Docker PostgreSQL passes 2,235 cases/6,705 phases. Browser partition
one has 252 passes, one known unverified skip, one 600000-ms summary timeout
and secondary cleanup error; 254 identities remain unexecuted. Preserve the
failed reports, all 17 byte-identical media/log copies and the documented
manual owned-worker restoration. A bounded setup/readback and independent
cleanup correction still requires complete replacement and live replay.
Hosted green CI/zero PR SARIF results do not close main's 28 alerts, serving b1,
Google exclusion/Calendar consent or the user-kept dependencies. See
[complete native readback](bugfix-production-acceptance-and-security-2026-10-09.md).

## October 10 Downstream Participant Replacement

Adjacent Company-disable delivery gap: **Partially fixed / not deployed**.
Complete 42-case dual-database baseline retains 12 active passes/30 genuine
disabled-tenant product failures, 126 phases and exact JUnit. Candidate
Complete native claim/disable replacement now passes 115 cases/345 phases and
unchanged SQL caps 394/400 and 7,114/7,600. Complete Company replacement passes
260 cases/780 phases. Separate
worker baseline: 16 identities, four actual late-grant failures, 12 controls;
`20f3f72b` restores the final predicate. Complete replacement on `e1a8182c`
passes 128 cases/384 phases in eight files, zero skips/errors, exact JUnit and
unchanged source. Complete Docker/CI and the discovered Calendar browser on the
exact production revision remain pending. Prior passes are
scoped source checkpoints, not acceptance of these subsequent corrections.

**Partially fixed; not fixed in production / NO-GO.** The candidate fences
actual historical/null creators, elected audit actors, work assignees and
notification recipients before parent persistence without weaker locks or
mutation retries. Combined `ea625cac` passes 75 API cases/225 retained phases,
all 1,234 frontend cases/197 files and a fresh build. Native finalizer and
participant checkpoint passes 102 cases after preserving four SQL-receipt
assertion failures and one long-path setup error. Actual all-SQL accounting
reproduces 17,621 statements for 500 recipients, exceeding 7,600. `bcde1467`
passes 54 SQLite/53 PostgreSQL shared-policy checks with one SQL per batch;
bounded integration now passes the unchanged complete query limits: 394/400
and 7,114/7,600 statements, delivering 20/500 notifications. Separate complete
Main replays pass 69 adjacent-policy, 26 dual-database notification and 42
expanded isolation/nested-query cases. The automatic Calendar candidate's
wrong filter signature reproduces 42 TypeErrors with 14 passing explicit-path
controls, then passes all 56 replacement identities. Retain initial fixture
failures separately; no local gate establishes live OAuth or bug closure.
Complete final native races pass 108 identities/324 phases, exact JUnit and
source identity with clean owned-database teardown. Complete combined backend
integration passes 218 cases/654 phases in 12 files, zero skips.
Docker/CI/main/security/live gates remain open, as do genuine
Google/provider/privacy dependencies. Evidence:
`docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 10 Interrupted Native Evidence

**Partially fixed; not fixed in production / NO-GO.** A real killed Node
reporter now retains completed failure/error packets without writing a finish
receipt; the wrapper preserves discovery and rejects incomplete execution.
Two complete affected files pass 139 cases/417 phases with exact native/JUnit
agreement, including 27 reporter controls. The first 119-case replacement
retains 118 passes/one stale count assertion failure. A later 174-pass gate
overlaps a formatting change and is not frozen-source acceptance. Stable replay,
actual final browser execution and production acceptance remain required.
See `docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

Stable replacement `native-progress-complete-stable-r5.*` has 180 passes,
540 phases and exact JUnit/native inventory agreement; all 32 reporter controls
pass. Real installed Playwright ABI accepts four expected outcomes/two skips,
while its actual failed global setup preserves safe diagnostics and stays
incomplete. Invocation startup cannot certify early errors deferred by the
public adapter. Final Docker/CI/production proof is still pending.

## October 10 Frozen C7 Counterexamples

**Not fixed in production; NO-GO.** `c7dfdc5c` has 1999 complete PostgreSQL
passes, but first Docker browser partition completes 248 passes, one known
unverified skip and two failures out of 251. The other 254 identities did not
run. BUG-042's immediate court-order creation returns 503 from a real worker
downstream compliance versus interactive parent deadlock, independently forced
as native SQLSTATE `40P01`; green indexing-only races missed that later phase.
The FAQ failure is a stale copy contract, not an absent panel. Hosted CI
`37996598078` separately completes 489 passes, one FAQ failure and 15 unverified
skips; its missing structured browser inventory is an evidence gap, not green
coverage. Failed artifacts and the strict failed audit remain retained. Full
participant/provenance ordering repair, corrected FAQ interaction and native
CI evidence need fresh integrated replacement and exact-serving proof.
See `docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 10 Integrated Replacement Evidence

**Not fixed in production.** Integrated `e0004687` completes scoped replacement
coverage: 257 edge/admin API passes, 1,225 frontend passes and 335 native-report/
deploy passes with one explicit POSIX-only Windows skip. Failed baselines are
retained; native cloud topology inspection made no cloud mutation. PR #528
still needs fresh final-head Docker/CI/security, canonical merge, guarded
deployment and every complete formerly failed journey on the serving release.
Current production is `b1d3fb23`. Proof and separate external gaps:
`docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 10 Acceptance Follow-Up

**Not fixed in production.** Frozen `99297e17` has complete positive local
Docker proof (1992 PostgreSQL passes; 495 browser passes/eight known skips),
but CI and adjacent audit expose missing demo page coverage, inherited source
names bypassing 404 and required dependency-guard drift. Forwarded throttle
identity and production native-results retention are separate control repairs.
No source-tree result closes #527 or the five actual-serving failed journeys.
PR #528 remains draft until the repaired head completes fresh acceptance.
See `docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 9 Exact-B1 Acceptance Follow-Up

Serving API/web are `b1d3fb23` (PRs #525/#526), not older candidates below.
Issue #527 remains **Not fixed in production**: run `37909107955` fails
recordal, bulk update, two sign-in journeys and notice upload. Reproduced
auth/provenance and populated invalidation contributors have scoped candidate
repairs, not production closure. All 28 scan findings, pending PRs and external
boundaries: `docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 9 Custom Cursor Counterexample

**Not fixed in production.** PR #525 is merged as `47e3554c`, but main CI
`37889146392` catches 9803-key cursor sorting that its exact-tree Docker and
PR CI did not expose. The deterministic pre-import histogram regression fails
at 10005 family work, then passes the narrow cursor InitPlan repair. No bound,
ACL, timeout or candidate inventory is relaxed. Replacement full gates and
exact-serving Playwright proof are required before closure. Details:
`docs/bugfix-patent-cursor-plan-2026-10-09.md`. Calendar consent stays Inconclusive.

## October 9 Release Blocker

PR #525 / `82ccf412` is not deployed. Its complete Docker PostgreSQL run has
1,930 passes and one patent-list scale failure: the generic plan scans and
sorts 10,001 wide family rows, using 11,437 buffers despite bounded docket
identity work. The replacement now passes 89 complete affected-file cases,
including 48 bounded page/hydration plans, full pagination and warm-identity
races. Fresh full Docker/CI and serving-release proof remain open; green
historical CI cannot close this counterexample. Calendar BUG-003/004 stay
**Inconclusive**, not additional workbook rows or confirmed reopen defects.
See `docs/bugfix-patent-outer-pagination-2026-10-09.md` for retained evidence,
the incomplete earlier Docker runs, required regression and production gates.
The later retained-history replay supersedes that 89-pass checkpoint: global
grant work exceeds the unchanged bound, and a new independently migrated
regression also exposes global family-PK traversal. The canonical IP ACL and
tenant seek repair now passes 112 complete affected-file cases and a separate
deterministic successor case, with 60 bounded page/hydration plans. Fresh
committed-candidate Docker/CI and production replay are still required.

## October 8 Confirmed Follow-Up Causes

**Not fixed** on serving `b20f86bd`: canonical source/projection whitespace
hash disagreement is reproduced and confirmed against bounded read-only
production data. Separate same-actor Company/Membership deadlocks are proven
on real PostgreSQL for both worker and interactive patent producers versus
Matter metadata/disposal. Do not conflate these with benign concurrency or
PR #524's source-version cycle. Evidence, dependency closure and open gates:
`docs/bugfix-private-authority-followup-2026-10-08.md`.
Adjacent confirmed causes include nullable notice visibility, file deletion
after an uncertain commit response, and omitted retained IP bytes in quota.
Local replacements retain their failed baselines and full inventories. A
candidate-only old-upload admission across an explicit dispose/reopen cycle
was reproduced and repaired; this is not proof of automatic case resurrection.
PR #524 and its main CI are green; this follow-up is not yet deployed.

PR #525's shared inbound-helper change also exposed obsolete Gmail and Drive
production callers. Both require outer-owned atomic admission and fresh current
authority, not only a signature adjustment. Gmail's complete six-file 425-case
gate passes; Drive's complete 369-case corrected database replay and five
desktop/mobile browser cases pass locally. Final committed-candidate Docker/CI
and serving-release acceptance remain pending. Candidate `329175eb` additionally
fails patent scale acceptance on 1,010,427 docket rows examined despite a
252-case local pass; keep its unique-identity lookup repair open. These
overlapping scoped results do not certify production. Evidence
and retained failed fixtures are in the follow-up document above.

## October 8 Production Acceptance Follow-Up

PR #523 is deployed as `b20f86bd` on both services after full Docker and green
main CI. Production run `37716144183` exposed a real patent source-save
deadlock (393px journey), not a locator timeout. Verdict: **Not fixed** on
that serving revision. Worker autoflush and adjacent document link/state lock
ordering are under repair. Evidence and gates:
`docs/bugfix-patent-source-deadlock-2026-10-08.md`.
Calendar BUG-003/004 remain **Inconclusive** pending actual Google consent and
positive connection/reload acceptance. Earlier candidate checkpoints below
are historical, not the current deployed identity.

## October 8 Calendar OAuth Workbook In Progress

`CaseOps_Bugs(ll).xlsx` contains exactly two issues, BUG-003/004, both valid
Calendar OAuth bugs. Current production `82a6d932` reproduces the missing
identity scopes and uncaught userinfo failure; the related committed claim
causes bounded in-flight conflicts. Adjacent Outlook, Gmail and Drive paths
are included in the repair. Both verdicts remain **Inconclusive** pending
Docker and exact-release browser proof; this candidate is not yet deployed.
Root causes, prior coverage attribution errors, original failed evidence and
live Google consent boundary: `docs/bugfix-ram08oct-2026.md`.

## September 14 Release Engineering Checkpoint

Recorded 2026-09-14 by the release-engineering handover session; the
Codex-owned queue and the ownership ledger are unchanged. Release verdict for
the programme remains **NO-GO**: BUG-013 and BUG-014 stay **Inconclusive**, the
catalogue inventory is incomplete, and the 25 IP slices are unchanged. This
entry records what was proven about the current candidate, not a closure.

- Candidate `20e34129d58d4218849872cd8c22e76a5b2a631d` (`main`, PR #461) is
  validated but **not deployed**. Production still serves
  `3681517726993b7b59e2ab7bd342b86de729627f` (API `caseops-api-00451-b57`,
  web `caseops-web-00428-77v`). The delta is migration
  `20260913_0001_ip_filing_transactions` plus the IP filing-transaction slice.
- Gates passed on the candidate: CI `34766275625`, Security `34766275620`,
  CodeQL `34766275618` (all `main`, 2026-09-13); nine contract validators and
  both change gates green locally; migration graph single head. Fresh local
  Docker acceptance (`scripts/verify-docker.ps1`, detached worktree, Node
  22.14.0 hash-verified, source fingerprint unchanged across build, browser
  and certification): PostgreSQL + pgvector suite **388 passed, 0 failed**;
  Playwright against Docker + PostgreSQL **191 + 187 + 4 passed, 6 skipped**.
  The six skips are local-inapplicable by design - one provider-gated Pine
  Labs payment link and five exact-deployed-release/production-Matter
  assertions - and are covered by the recurring production workflow instead.
  Retained: `postgres.xml`, `postgres-results.jsonl`, proxy logs.
- Recurring `Prod verification (Playwright)` on the serving release passed
  three times (`34753951907`, `34766559670`, `34780794244`): ram-batch 122
  passed / 7 skipped, statute sources 113/113, patent 23/23. The seven skips
  (BUG-012 x3, BUG-016/018/019/021) and the always-skipped IPLF-037B renewal
  step (no approved fixture IDs configured) are standing `Inconclusive` items.
  The canary-survival property (retained answers, exports, search,
  autocomplete, count, scope discovery all revoked without reopening the
  terminal fixture) is exercised on every run by
  `iplf-066b-private-retrieval-2026-08-31-prod.spec.ts`.
- Every CI failure on `main` since 2026-09-12 was root-caused and is already
  repaired by a later commit: stale release-managed statute rows (`ef809f21`),
  IPLF-063B review detail (`36815177`), BUG-002 structured search latency
  (`439fa1d6`), mid-run release flip (`a710263e`), one pytest attribute
  (`0de9d641`). No recurring signature remains open on `main`.
- `scripts/deploy-prod.sh 20e34129d58d...` was prepared from the validated
  detached worktree and **not executed**: the workstation's automation policy
  refused the production mutation. It is an operator action. Merging PR #462
  first would advance `main` and invalidate this candidate's acceptance;
  deploy `20e34129` first, then merge.
- PR #462 (`claude/release-engineering-20260914`): EH-SGR-06 fail-open
  controls closed with falsified regressions; enterprise-ledger integrity
  repaired and pinned by tests; EH-SGR-05..16 re-verified (nine unchanged,
  three partially fixed, only 06 closes). Codex automated review did not run
  (reviewer usage limit). Its own Docker acceptance is still required before
  it can be a release candidate.
- Not started, with reasons: client-data catalogue acquisition for
  `constitution-india`, `income-tax-1961`, `motor-vehicles-1988` and the
  `cpc-1908` page inventory (official-source work under RAM10-S2, not code);
  BUG-014 court identity (owner clarification outstanding since Sep 10);
  EH-SGR-10 pagination (two web surfaces consume the unbounded list, so a
  server bound alone would silently truncate - a bounded UI+API slice).

## September 10 Workbook In Progress

BUG-013 and BUG-014 remain **Inconclusive** pending complete local Docker and
exact-release production Playwright acceptance. They extend the existing
catalogue and hearing work; they do not create duplicate modules. Fresh
production inspection confirms 17 of 23 Acts have zero selectable provisions,
and three screenshot Matters lack both CNR and court identity. Never enable
unverified provisions or guess a court from party names. Source reconciliation,
journey/test mappings, root causes and release gates are in
`docs/bugfix-ram10sep-2026.md`. Release remains **NO-GO**.

Local checkpoints now include 1,012 integrated frontend tests, 308 combined
hearing/provider tests, 102 catalogue API tests, 12 isolated compiler tests and
289 preservation/governance tests. These overlapping, source-pinned inventories
are not one final release gate. Hearing concurrency follow-ups and the complete
Docker browser candidate still require acceptance; neither workbook issue nor
any of the 25 IP slices is closed by these counts.

## September 09 Execution In Progress

Owner: Codex, with user-authorized parallel implementation agents. Release remains
**NO-GO**. The catalogue and 25 IP slices are not relabelled complete while their
requirements and integrated proof remain outstanding. Provider repair now includes
durable leases, post-transport authorization, conservative spend reservations,
free asynchronous refresh-status recovery and a bounded 18:00-20:00 cadence.
The first PostgreSQL provider gate passed 8 tests. A broader offline provider
run passed 68 tests and exposed one obsolete cost assertion; its correction and
new adjacent-path tests are still being verified. Cold-start changes and tests
are integrated, with three sidecar local HTTP runs below 30 seconds; this is not
production or integrated release-image certification. Exact ownership, milestones
and gates: `docs/ip-implementation/closure-execution-2026-09-09.md`.

## September 08 Workbook And Expanded Candidate (Historical Snapshot)

Owner: Codex. Release verdict: **NO-GO**. BUG-011 remains **Partially fixed**
under the existing BUG-010 catalogue scope (J05/J07, MOD-TS-017, US-046A-D,
IPLF-006). BUG-012 remains **Inconclusive** (J08, MOD-TS-006, FT-078-082).
The two workbook rows do not create duplicate programme work.

The uncommitted runtime fingerprint `f0a13e53a55d6c52d9f8530764777e1d9cadc6c3`
passed fresh Docker acceptance: all 204 PostgreSQL tests and 310 Playwright
tests, with five explicit browser skips (four production-only and one payment
provider). The hearing journeys cover CNR, case-number/court and a supported
record beyond 50 rejected records, with actual dates and reload at three widths.
All 2,941 current source records were checked; this does not prove a complete
catalogue. Source selection, attachment and reload passed at 393/768/1280px.

The full offline API run had 4,276 passes, 200 skips and ten storage-exhaustion
failures/errors. Every affected node passed with corrected executable storage.
Together with PostgreSQL, native-model, Windows and focused supplements, all
4,496 currently collected identities have passing observations. This is composed
evidence, not a clean single current-source full run or release approval.

Open: eight existing Act editions and wider source packs; provider transaction,
durable-claim and crash-recovery repair; whole-tenant nightly throughput;
party-only identity discovery; all 25 unfinished IP slices; production acceptance.
Real-scanner HTTP upload/download, rejection, outage and recovery passed locally,
but cold readiness varied from a failed 30-second gate to a 29.66-second pass.
The earlier 19.36-second result was a scanner-service check, not HTTP upload
proof. The reported 53-second production latency remains open.

Canonical detail, failed attempts, source provenance and next acceptance:
`docs/bugfix-ram08sep-2026.md`. Programme ownership and remaining work:
`docs/ip-implementation/catalogue-ip-completion-2026-09-08.md`.

## Earlier September 08 Expanded Catalogue Checkpoint

Codex owns the expanded BUG-010 / RAM05-STATUTES scope (J05/J07, MOD-TS-017,
US-046A-D, IPLF-006) and all 25 unfinished IP slices. Baseline production is
`5145fb3a4b51b26af116220ff10a7389bde6324d`; older pre-deployment notes below
are historical, not the current serving identity. This new candidate is not
committed, deployed or certified.

The source audit found a real retained-data defect: BNS section 358 omitted
subsection (4) on PDF page 111. The candidate restores it and adds a regression.
BSA's 170 sections and complete certificate Schedule, NI's 155 numbered
identities and retired Schedule, and the Limitation Act's 32 sections plus
complete Schedule are compiled from retained official bytes. Eight source
documents yield 2,049 identities (1,987 verified, 60 retired, two quarantined).
These are source-bundle counts, not fresh database or global-completeness proof.
Fifteen existing Act editions and four retained editions' wider page inventories
remain incomplete. The Income-tax Act, 2025 successor and IP source packs are
additional required scope. Incorrect, missing and incomplete publisher files
are recorded, not admitted as complete law.

A cold-start candidate removes duplicate route cloning and serial scanner/API
initialization while preserving required scanner readiness. Its OpenAPI is
byte-identical to baseline. Focused offline Docker startup/deployment checks
pass 111 tests; full integrated acceptance and production latency remain open.
All 25 IP slice statuses remain unchanged: no new IP workflow is complete in
this checkpoint. Existing family/application/party/priority work must not be
reimplemented just because older notes call it pending.

Authoritative new work map: `docs/ip-implementation/catalogue-ip-completion-2026-09-08.md`.
Source candidates and gaps: `docs/ip-implementation/catalogue-sources-2026-09-08.json`.
`python scripts/audit_statute_catalogue.py --require-complete` must fail while
this inventory is partial. BUG-010 is **Partially fixed**, not closed; the
expanded release verdict is **NO-GO** pending implementation and full acceptance.


September 08 follow-up pre-deployment checkpoint: PR #458's release
`2664ee29` is deployed, but its production certification failed on three stale
contracts and sixteen HTTPS-to-HTTP patent setup redirects. The repaired local
Docker candidate now passes 4,198 API, 192 PostgreSQL, 968 frontend and 275
browser tests. All 194 API skips have exact passing supplements; the five
browser skips remain explicit. All 1,689 statute records and 23 production-shaped
patent journeys pass locally. Committed-source, PR/main CI and exact-production
acceptance remain required before certifying the follow-up release.
See `docs/ip-implementation/evidence/bug010-production-followup-2026-09-08.md`.
Broader catalog and pending IP requirements remain open.

Historical September 08 pre-deployment checkpoint: PR #458 was open. The rebuilt
Docker runtime is `19a33de2b82f6253d42ba6ba5a7ae63dcf6a5d6e`, a source
fingerprint, not a released commit. Its complete browser suite passes 274 tests
with zero failures and five explicitly reconciled skips. All 192 PostgreSQL
tests pass across four independent fresh databases with exact collection/result
reconciliation. The 112 focused API checks and ten dated replay/history browser
journeys pass. The unchanged frontend retains its 968-test coverage proof,
verified against all 449 frontend/configuration hashes. The original 496-row
import and all 1,689 named-Act source records pass on this new runtime.
Complete API coverage passes 4,173 tests and all thresholds. Every one of its
194 skipped identities has an exact passing supplement. All 23 production-shaped
patent/domain journeys and all 43 source-data batches also pass locally.
Final PR/main CI and exact-production acceptance remain separate pending gates;
production is unchanged. The terminal replay fix is published in PR #458;
its later CI-launcher guard passes separately without changing application bytes.
See `ip-implementation/evidence/bug010-source-release-2026-09-07.md` for the
authoritative scoped checkpoint and retained failures. Older dated statuses
below are historical, not the result of this candidate. Wider catalog coverage
and all 25 unfinished IP slices remain open.

Purpose: fail-closed release gate after the Hari and Ram bug-sheet review. No
agent may claim "all bugs fixed" until every item below meets its done-when
criteria and required verification.

Current evidence from 2026-04-22 verification:

- Targeted web Vitest rerun passed: 20/20 tests.
- Targeted Playwright rerun passed: 8/9 tests.
- Remaining confirmed failure: `BUG-011`.
- Backend pytest confidence is reduced because the local API environment is not
  cleanly runnable yet.

## Allowed Closure Labels

- Properly fixed
- Partially fixed
- Not fixed
- Inconclusive

## Ram September 05 Source Reconciliation

Latest BUG-010 checkpoint: Inconclusive, not closed. A complete pinned
numbered-section bundle for the five reported Acts is implemented, with source
history and fail-closed exclusions. Complete current Docker API, PostgreSQL and
browser evidence passes; exact-production acceptance is still pending. Source truth and
scoped-release acceptance are in
`ip-implementation/evidence/bug010-source-release-2026-09-07.md`. The older
zero-verified-section results below remain historical reproduction evidence.

September 07 production-request follow-up: b525 adds bounded ancestry traversal
with local PostgreSQL/HTTP and fresh-image Playwright proof. Production has not
run, so release closure remains Inconclusive. Fresh Docker acceptance exposed a
separate missing release-seed step; the verifier now restores real seed data
after database rollback tests. Its unchanged ten-test replay has nine passes
and BUG-010 still fails: all five reported Acts are present but disabled, with
zero verified sections. Verdict for BUG-010: Not fixed. Original import replay
and all-cell/mapped-field verification pass on b525. Exact results and retained
setup failures are in `ip-implementation/evidence/local-patent-priorities-2026-09-07.md`.

September 07 priority review: three f030 Docker browser journeys passed, and
178 migration-first PostgreSQL checks passed without skips. Screenshot review
then exposed duplicate active navigation and squeezed tablet title rows.
The corrected 7ec22 runtime passes all three priority widths and four mobile
journeys, with all nine priority screenshots inspected. Formal verdict for the
adjacent navigation/title defects: Inconclusive because production acceptance
has not run. The navigation defect reproduced on 21 paths before the shared
most-specific-path correction. The complete 231-test desktop inventory has 225
passing identities, BUG-010 failed and five skipped checks after the explicit
test-only replay. Unsupported Playwright locator options exposed a missing E2E
type gate; it now passes in offline Docker and gates CI/local verification.
The provider deadline test now isolates provider timing, proves health remains
responsive while it is blocked, and rejects late projection persistence; the
complete 29-test module passes. Full evidence and retained test-harness
failures: `ip-implementation/evidence/local-patent-priorities-2026-09-07.md`.
This does not close BUG-010, historical Matter reopening or any production item.

September 07 shared-lock continuation: local PostgreSQL reproduced and fixed a
different-actor patent-party/closure deadlock without weakening lifecycle or
private-generation fences. Complete database and dated browser proof, the
retained initial failures and subsequent test-only corrections are recorded in
`ip-implementation/evidence/local-patent-parties-2026-09-07.md`. This is not
production verification or proof of the cause of the reported historical Matter
reopening. Formal workbook verdicts and the BUG-010 release blocker remain.

September 06 adjacent rollback finding: the local repeated PostgreSQL run
reproduced independently committed index removals surviving an evidence-based
downgrade refusal. Formal verdict: Partially fixed, pending full release and
exact-production verification. All 132 PostgreSQL tests passed on fresh and
retained Docker databases, with clean index health after both runs. Five
downgrade functions now remain in the
enclosing transaction; the regression asserts two consecutive refusals preserve
the exact schema, every index and retained evidence. See
`ip-implementation/codex-takeover-2026-09-06.md` for failed runs and subsequent
proof. This finding does not establish the cause of a historical Matter reopening.

Owner: Codex. Release verdict: **NO-GO**. Full source, journey and test mapping:
`docs/bugfix-ram05sep-2026.md`. One populated workbook bug, nine overlapping
bulk error categories and one E-Case enhancement were supplied. The copied
four-bug summary is not the source inventory. All 496 original import rows
were recovered with tenant-scoped read-only access; no production commit ran.

| Item | Formal verdict | Evidence / remaining work |
| --- | --- | --- |
| BUG-010 statute completeness | Not fixed | Production API and browser reproduce 22 disabled Acts; 1 of 3,393 provisions verified. Five reported Acts remain without selectable sections. Complete source data and attachment/reload acceptance before closure. |
| Bulk owner/team/lawyer sample assignments | Inconclusive | Invalid identities correctly rejected. CSV/XLSX sample assignments corrected locally; template round-trip and dated browser tests added. Exact-production proof pending. |
| Bulk duplicate code/case/title-client suppression | Inconclusive | Only admitted rows now claim identities; invalid-first, skipped-existing chain, valid sibling, commit and replay regressions pass locally. Production pending. |
| Bulk/manual catalog context and uncatalogued context retention | Inconclusive | Explicit-ID and category/name conflicts rejected; missing catalog metadata cannot accept invented manual values; uncatalogued context preserved. Expanded 90-test Docker subset and final dated browser workflows pass. Production proof pending. |
| Bulk ambiguous/unsupported original courts | Not fixed | Three official-source qualified aliases added locally and round-trip tested. Remaining ambiguous/private/city-only values still need factual context. Do not guess districts or convert a private arbitrator into a registry court. |
| Saved import original-source revalidation | Inconclusive | Confirmation and interrupted recovery now re-resolve original cells and reject withdrawn/retargeted court identities; forced-interleaving tests pass. Production pending. |
| Billing profile stale-list race | Inconclusive | Initial-load gating, server-result caching, saved-value hydration and dirty-only PATCH implemented for profiles/rates. 831 frontend tests and final held-read browser journey pass. Production proof pending. |
| Outside-counsel stale lists | Inconclusive | Upload, invoice and time-entry writes cancel older list requests and await fresh data. Forced-interleaving unit/browser workflows and persisted reload pass locally. Production proof pending. |
| Empty import admission | Inconclusive | This batch briefly bypassed the no-work guard for all-invalid/duplicate files. Corrected and caught by existing API plus new browser disabled-action/direct-400 regressions. Production proof pending. |
| Local proxy cancellation | Inconclusive | Reproduced retained upstream on browser response closure. Four Windows and four Docker transport tests pass; dated browser replay has no proxy errors. Test-harness repair, not a production API claim. |
| Temporary E-Case Number | Inconclusive | Additive model/migration/API/workspace/UI/search/bulk implementation. Mobile and desktop dated local journeys pass. PostgreSQL interrupted-index recovery and restore-forward checks pass. No deployment yet. |
| Historical Matter reopening | Inconclusive | Bounded September 1-5 tester audit returned no disposal/reopen events. Specific affected Matter/time still needed; local lifecycle guards remain intact and are browser-tested. |

The dated spec is registered in local discovery and both relevant production
config selectors. The final expanded 90-test API subset passes; complete API
closure passed 3,966 with zero failures and 140 explicitly retained skips.
Final fresh Docker acceptance passed 122 PostgreSQL
and 196 browser tests, failed only BUG-010 and skipped five. The original
496-row local Ram replay created 391 valid Matters and verified all 28
importable fields plus all 10,416 retained original cells. No item above is
production-closed. Thirteen regression lessons are persisted in both AGENTS
instruction files; full evidence is in the batch report.

## CaseOps automatic next-hearing sync - Ram 2026-09-04

Source document:
`C:\Users\mishr\Downloads\CaseOps_AI_Auto_Next_Hearing_Date_Sync.docx`.
Permanent learning record:
`docs/BUG_REOPEN_LEARNINGS_2026-09-04_AUTO_NEXT_HEARING_SYNC.md`.

| ID | Classification | Formal verdict | Evidence / action |
| --- | --- | --- | --- |
| ENH-001 | Valid CaseOps enhancement; the source contains one requirements brief, not a populated bug list | `Inconclusive` until exact-main production proof | Implements bounded 18:00 IST automatic sync for eligible old and new matters, with the existing next-hearing field as the only write target and Sync Now using the same service. Dated regression: `tests/e2e/ram-2026-09-04-bugs.spec.ts`. |
| ADJ-MATCH-001 | Valid systemic correctness defect | `Partially fixed` pending exact-main production proof | First-result acceptance is replaced by exact unique CNR or exact case-number-plus-court validation; not-found, ambiguity, mismatch, invented identifiers, and past dates cannot update a matter. |
| ADJ-STATE-001 | Valid systemic state defect | `Partially fixed` pending exact-main production proof | Provider failure now retains the last valid date; confirmed absence is distinct and may clear only an unlocked provider-managed date. Disposed matters remain excluded and lifecycle fields are unchanged. |
| ADJ-CONCURRENCY-001 | Valid systemic concurrency defect | `Partially fixed` pending exact-main production proof | Tenant/matter advisory locking plus partial unique database indexes prevent duplicate bookmarks and duplicate running operations; repeated/concurrent refresh is typed and idempotent. |
| ADJ-IDENTITY-001 | Valid PostgreSQL identity-convergence defect found by full Docker acceptance | `Partially fixed` pending exact-main production proof | A case-number row that learns an already-canonical CNR previously violated the tracked-case unique key and left the poll session rollback-only. Active references now converge onto the locked canonical row, the retired row remains hashed lineage, and a per-case savepoint prevents one constraint failure from crashing the multi-tenant run. |
| ADJ-GATE-001 | Valid unnecessary workflow gate | `Partially fixed` pending exact-main production proof | A verified authoritative provider result writes directly under machine rules. No human/Claude approval route is introduced; a manual date lock remains a fail-closed data-ownership boundary, not an approval gate. |

Reopen analysis: no evidence shows that this feature automatically reopened a
persisted Matter. The prior weakness was presentational and operational: a
loose or stale next-hearing update could make a terminal or old matter appear
current. The fix does not weaken the dedicated, audited `Disposed -> Intake`
lifecycle transition. It excludes terminal matters and asserts status,
`is_active`, lifecycle version, and final reloaded state around refreshes.

Closure requires the final commit to pass PostgreSQL migration/concurrency
tests, the complete Docker inventory, the dated local Playwright journey,
canonical CI, exact deployed API/web release identities, and the dated
production surface test. These rows deliberately remain below `Properly fixed`
until the deployed proof exists.

## Forbidden Claim Patterns

- Claiming "fixed" because copy improved.
- Claiming "fixed" because a route redirects or a dead end moved somewhere else.
- Claiming "fixed" because the backend error is clearer while the UI still
  invites the invalid action.
- Claiming "fixed" after checking only one read, write, or parse path when
  adjacent paths still drift.
- Claiming "fixed" on desktop only for a mobile or responsive bug.
- Claiming "fixed" without rerunning the strongest practical regression.

## Stop-Ship and High-Priority Items

### 0. Hari 2026-05-05 BUG-026 / BUG-027 - Client and outside-counsel portal access

Status: Properly fixed

Root cause of the reopen:

- The backend portal, portal users, magic-link auth, and matter grants existed,
  so the earlier closure treated the report as stale.
- That was too shallow. The app UI still had no obvious staff-facing place to
  invite a client or outside counsel and grant a matter, so a real user working
  only through `caseops.ai/app` could reasonably conclude that no client/OC
  login workflow existed.
- Outside-counsel magic-link verification also landed on `/portal`, the client
  portal. The OC user then saw an empty client-matter list instead of the
  assigned-matters workspace at `/portal/oc`.
- The grant flags `can_upload` and `can_invoice` were recorded but not enforced
  by the OC portal mutation services, so "scoped access" was not actually
  scoped for uploads, invoices, or time entries.

Implementation:

- `apps/web/app/app/admin/page.tsx` now includes an "External portal access"
  card gated by `portal:invite`. Owners/admins can invite a client or outside
  counsel, choose the matter grant, and set reply/upload/invoice permissions.
- `apps/web/lib/api/portal.ts` now exposes `invitePortalUser`, matching
  `/api/admin/portal/invitations`.
- `apps/web/app/portal/verify/page.tsx` redirects outside-counsel users to
  `/portal/oc` after magic-link verification; `apps/web/app/portal/page.tsx`
  also redirects already-signed-in OC users away from the client portal.
- `apps/api/src/caseops_api/services/portal_outside_counsel.py` enforces
  `can_upload` for work-product upload and `can_invoice` for invoice/time
  submission.

Adjacent-path audit:

- Verified existing client portal routes, OC portal routes, admin invitation
  API, matter assignment API, generated frontend portal helpers, and existing
  Playwright coverage.
- Added explicit denial tests for OC uploads/invoices/time entries when the
  grant flags are false so the recorded scope cannot silently drift from
  enforcement again.

Verification:

- `npm run typecheck:web` - PASS.
- `npm run build:web` - PASS.
- `npm run test:web -- --run app/app/admin/page.test.tsx app/portal/verify/page.test.tsx app/portal/page.test.tsx` - PASS 12/12.
- `uv --directory apps/api run pytest -q tests/test_portal_outside_counsel.py tests/test_code_scanning_regressions.py ...` - PASS 19/19.
- `npm run test:e2e:app -- tests/e2e/portal-invite-access.spec.ts tests/e2e/oc-portal.spec.ts` - PASS 2/2. This is the browser-level proof for BUG-026/027 and the adjacent OC portal workflow: owner invites client + OC from Admin, client signs into `/portal`, OC signs into `/portal/oc`, both see only the scoped matter, and the OC can still upload work product, submit an invoice, and log time when grant flags allow it.

Security alert addendum from the same 2026-05-05 pass:

- GitHub code scanning still showed 17 open alerts because these fixes were
  local and unpushed at the time of review. Treat the GitHub count as
  authoritative until the fixed commit reaches `main` and CodeQL reruns on that
  SHA.
- Closed the remaining alert classes locally: explicit workflow token
  permissions, demo-request email ReDoS, Python HTML/tag cleanup, whitespace
  ReDoS normalisers, matter-code trailing-number ReDoS, sensitive judge-date
  script output, and incomplete Pine Labs URL host checking in tests.
- Added source/runtime regressions in
  `apps/api/tests/test_code_scanning_regressions.py`,
  `apps/api/tests/test_retrieval_normalisers.py`,
  `apps/api/tests/test_intake.py`, `apps/api/tests/test_hari_ii_regressions.py`,
  and `tests/e2e/marketing.spec.ts`.

Final local verification before commit:

- `uv --directory apps/api run pytest -q tests/test_code_scanning_regressions.py tests/test_retrieval_normalisers.py tests/test_intake.py::test_matter_code_available_endpoint tests/test_hari_ii_regressions.py::test_pine_labs_parses_plural_v2_native_field_names ...` - PASS 25/25.
- `uv --directory apps/api run ruff check src tests` - PASS.
- `npm run typecheck:web` - PASS.
- `npm run build:web` - PASS.
- `npm run test:e2e:marketing -- tests/e2e/marketing.spec.ts` - PASS 13/13.
- `npm run test:e2e:app -- tests/e2e/portal-invite-access.spec.ts tests/e2e/oc-portal.spec.ts` - PASS 2/2.
- `git diff --check` - PASS (line-ending warnings only).

Done when:

- ✅ A staff user can create a client portal login and grant a matter from the app UI.
- ✅ A staff user can create an outside-counsel portal login and grant a matter from the app UI.
- ✅ Outside counsel magic-link sign-in lands on `/portal/oc`, not the client portal.
- ✅ OC upload/invoice/time actions honor grant flags.
- ✅ Regression coverage includes API permission tests, web unit tests, and Playwright end-user workflow proof.

### 1. BUG-011 - Fresh matter overview still shows empty-state court-order UI

Status: Properly fixed

Root cause of the "Not fixed" reading:

- The fix in `apps/web/app/app/matters/[id]/page.tsx:89` (gate the Last
  court order card on `latestOrder ?` truthy) HAD landed on `f74f7b1`.
- But Playwright's webServer in `playwright.app.config.ts` runs
  `npx next start` against the prebuilt `.next/` directory, and that
  directory was built BEFORE `f74f7b1`. The verification ran against
  stale HTML, so the test failed even though the source was correct.
- Stale-bundle false negatives like this can recur on any future fix.
  Mitigation: `scripts/verify-web.sh` now mandates `npm run build`
  before launching Playwright (see Item #10's verification recipe).

Evidence after fresh build:

```
$ npm run build && npx playwright test --config playwright.app.config.ts -g "BUG-011"
  ✓  1 BUG-011: overview hides all three empty-state cards on a fresh matter (6.4s)
  ✓  2 BUG-011 companion: a populated matter shows Upcoming hearings card (2.6s)
  2 passed (46.7s)
```

The companion test prevents a future "always hide" regression — it
seeds a hearing via the API, confirms Upcoming hearings DOES render
on the populated matter, while the other two empty cards remain
hidden.

Done when:

- ✅ A fresh matter hides Last court order + Open tasks + Upcoming hearings.
- ✅ A populated matter shows Upcoming hearings (companion regression).
- ✅ The Playwright spec passes — assertion is `toHaveCount(0)` for the
  empty case + `toBeVisible()` for the populated case (no weakening).

### 2. Outside counsel schema and status drift related to BUG-018 and BUG-023

Status: Properly fixed

Backend canonical (apps/api/src/caseops_api/db/models.py):

- OutsideCounselPanelStatus: `active | preferred | inactive` (3)
- OutsideCounselAssignmentStatus: `proposed | approved | active | closed` (4)
- OutsideCounselSpendStatus: `submitted | approved | partially_approved | disputed | paid` (5)

Drift sites closed:

- `apps/web/lib/api/schemas.ts`:
  - `panelStatus` matched on a prior pass
  - `outsideCounselAssignmentStatus`: was `proposed | approved | declined | completed` → fixed to canonical
  - `outsideCounselSpendStatus`: was `submitted | approved | rejected | paid | disputed` (missing `partially_approved`, had invalid `rejected`) → fixed
- `apps/web/lib/api/endpoints.ts`:
  - `OutsideCounselPanelStatus` write type: was `active | on_hold | preferred | archived` → fixed
  - `OutsideCounselAssignmentStatus` write type: was `proposed | approved | declined | completed` → fixed
  - Added new `OutsideCounselSpendStatus` exported type; `createOutsideCounselSpendRecord.input.status` no longer has an inline incorrect literal
- `apps/web/components/app/NewCounselDialog.tsx`:
  - Form Zod was `["active", "on_hold", "preferred", "archived"]` → fixed
  - SelectItems removed `on_hold` + `archived`, added `inactive`

Adjacent-path 404 found + fixed during audit:

- `apps/web/lib/api/endpoints.ts:277` was POSTing to
  `/api/outside-counsel/spend` but the backend route is
  `/api/outside-counsel/spend-records` — every spend record in
  production was 404'ing. Fixed.

Verification:

- `apps/web/lib/api/schemas.test.ts` now pins 18 cases (3 panel +
  4 assignment + 5 spend canonical accepts; 6 previously-incorrect
  rejects). Each enum has its own describe block so the failure
  identifies which enum drifted. PASS 24/24.
- `apps/web/components/app/NewCounselDialog.test.tsx` 2/2 still pass
  with the new enum values.
- `tests/e2e/matter-outside-counsel.spec.ts` extended with a workspace
  E2E that seeds **canonical-but-previously-rejected** values (panel
  `inactive`, assignment `active`, spend `partially_approved`), then
  loads `/app/outside-counsel` and asserts the page header + counsel
  name render — proving every read-path Zod parse succeeds. PASS 2/2.
- Backend `apps/api/tests/test_outside_counsel.py` already covers
  round-trips with `partially_approved` etc. (line 96–103).

Done when:

- ✅ Backend schema, frontend Zod, frontend TS types, NewCounselDialog
  form, NewCounselDialog SelectItems all use the same enum values.
- ✅ The UI cannot emit invalid outside counsel statuses (form Zod
  rejects them at submit).
- ✅ The UI can read every canonical backend value without parse
  failure (E2E proves panel=inactive, assignment=active,
  spend=partially_approved all render).
- ✅ Spend record POST hits the right route (`/spend-records`).

### 3. BUG-021 - Duplicate matter-code validation is still reactive, not proactive

Status: Properly fixed

Implementation:

- New backend endpoint `GET /api/matters/code-available?code=XXX`
  (apps/api/src/caseops_api/api/routes/matters.py + service helper
  `matter_code_available` in services/matters.py). Tenant-scoped via
  `context.company.id` like every other matter endpoint. Returns
  `{available, normalised, suggestion, reason}` — `suggestion` mirrors
  the frontend `suggestNextMatterCode` so client + server propose the
  same value on a dup.
- Frontend (`apps/web/app/app/intake/page.tsx::PromoteButton`):
  - 350ms debounced `checkMatterCodeAvailable` on every code change
    once the dialog is open + the code is ≥2 chars.
  - When the response says `available: false`, `aria-invalid` flips
    on the input, the warning + suggestion render, AND the Create
    button is disabled (`disabled={busy || code < 2 || codeInUse}`).
  - The post-submit error path (BUG-017's auto-suggest) stays as a
    backstop for the race between the check and the actual submit
    (e.g. two operators grabbing the same code in the 350ms window).
- Server uniqueness guard untouched — still the source of truth.

Verification:

- `apps/api/tests/test_intake.py::test_matter_code_available_endpoint`:
  asserts free + taken cases (with case-insensitive normalisation,
  proper bumped suggestion, tenant isolation). PASS.
- `tests/e2e/hari-ii-bugs.spec.ts::BUG-021`: opens the promote
  dialog, types a known-taken code, asserts the warning +
  suggestion appear AND the Create button is disabled — without any
  click on Create. Verifies the user cannot reach a failed submit.
  PASS alongside the existing BUG-017 spec (which tests the
  backstop path); 2/2 after npm run build.

Done when:

- ✅ The intake UI warns before submit AND disables Create on a
  taken code (no failed submit needed for the user to see the
  conflict).
- ✅ The server-side uniqueness guard remains in place
  (services/intake.py:244-258).
- ✅ The user can resolve the conflict by clicking the
  one-click suggestion BEFORE any failed submit.

### 4. BUG-022 - Client detail completeness is still below the reported need

Status: Properly fixed

Implementation:

- DB columns added via Alembic `20260422_0002_clients_full_address`
  (uses `op.batch_alter_table` so SQLite-backed tests + Postgres
  prod both upgrade cleanly): `address_line_1`, `address_line_2`,
  `postal_code` (all nullable, varchar 255 / 255 / 20).
- Model `Client` (apps/api/src/caseops_api/db/models.py) gains the
  three columns + a docstring noting the BUG-022 rationale.
- Pydantic schemas (`apps/api/src/caseops_api/schemas/clients.py`):
  `ClientCreateRequest`, `ClientUpdateRequest`, `ClientRecord` all
  carry the three new fields.
- Service (`apps/api/src/caseops_api/services/clients.py`):
  - `_client_record` returns the new fields
  - `create_client` strips + persists them
  - `update_client` field-list now includes the new fields so
    `PATCH` can clear them (via the existing strip-on-update path)
- Frontend types (`apps/web/lib/api/endpoints.ts`): `ClientRecord`
  + `ClientCreateInput` mirror the backend exactly (same field
  names, same nullability).
- Create form (`apps/web/app/app/clients/page.tsx`): two new
  Input rows for Address line 1 + Address line 2, plus a Postal
  code input next to State + Country. State persists via
  `useState` and is wired into the createClient mutation.
- Detail page (`apps/web/app/app/clients/[id]/page.tsx`): Contact
  card now renders Address line 1, Address line 2, City, State,
  Postal code, Country as separate dt/dd rows. Empty fields show
  "—" so the user sees exactly what's recorded vs missing.

Verification:

- `apps/api/tests/test_clients.py::test_client_full_address_round_trips`
  asserts CREATE → fetch → PATCH (with explicit clear of
  address_line_2) → re-fetch all preserve the canonical fields. PASS.
- Full `test_clients.py` suite: 15/15 still pass.
- `npx tsc --noEmit` on web: clean.

Done when:

- ✅ The client model supports the full mailing address (street +
  locality + postal code + country).
- ✅ Create form, detail view, and update path all handle the same
  field set.
- ✅ Round-trip regression pinned in the backend test suite so a
  future schema or service drift fails CI.

### 5. BUG-013 - Reminder parity is still incomplete

Status: Properly fixed

Implementation:

- Backend service helper
  `services.hearing_reminders.list_reminders_for_matter` returns
  the rows for a single matter, ordered by `scheduled_for desc`.
- New route `GET /api/matters/{matter_id}/reminders` (in
  `routes/matters.py`) — gates via the existing `get_matter` ACL
  (tenant + matter-access) so anyone with `matters:read` who can
  see the matter can see its reminders. Returns the same record
  shape as the admin notifications endpoint, scoped to one matter.
- Frontend wrapper `listMatterReminders` in
  `apps/web/lib/api/endpoints.ts` + types `MatterReminderRecord`
  and `MatterRemindersResponse`.
- Matter cockpit Hearings tab
  (`apps/web/app/app/matters/[id]/hearings/page.tsx`) gains a
  `useQuery` on a 30-second polling cadence so the user sees
  queued → sent → delivered transitions live, and a new
  `HearingReminderStrip` renders inline under each hearing
  summary — colour-coded pills (queued = neutral, sent = ink,
  delivered = brand, failed = warn) with the scheduled time.

Verification:

- `apps/api/tests/test_hearing_reminders.py::test_per_matter_reminders_endpoint_is_tenant_and_matter_scoped`
  asserts owner sees both queued reminders, an empty matter
  returns `[]`, and a cross-tenant caller 404s. PASS.
- `tests/e2e/hari-ii-bugs.spec.ts::"BUG-013 in-app"` opens
  `/app/matters/{id}/hearings` after the API has seeded a hearing
  4 days out and asserts the `hearing-reminder-strip` testid is
  visible with the queued pill. PASS.
- The original BUG-013 dialog-copy spec also still passes.

Done when:

- ✅ End-user in-app reminder surface ships (per-matter strip on
  the Hearings tab — visible to anyone who can see the matter,
  not just workspace admins).
- ✅ Email and in-app paths share the SAME row in
  `hearing_reminders` — what the admin sees, what the matter
  team sees, and what the SendGrid worker sends are all the
  same record. The webhook update flips both surfaces in lock-
  step (queued → sent → delivered).

### 6. Ram BUG-004, BUG-005, and BUG-006 - mobile and responsive fixes are under-proven

Status: Properly fixed

Implementation:

- `playwright.app.config.ts` gains a second project `app-mobile`
  using `devices['Pixel 5']` (393×851, touch, Mobile Chrome UA).
  The project is `grep`-restricted to `[mobile]`-tagged tests +
  `testMatch`-restricted to `mobile-responsive.spec.ts` so it
  doesn't double-run desktop specs on a viewport they weren't
  written for. Pixel-5 is Chromium-based — no separate browser
  binary needed; reuses the bundled Playwright Chromium.
- New `tests/e2e/mobile-responsive.spec.ts` with three tests, one
  per Ram bug:
  - **BUG-005**: bootstrap → sign in → /app → assert sidebar is
    `hidden`, `mobile-nav-trigger` is visible + tappable, drawer
    opens with the same nav body, tapping a nav link auto-closes
    the drawer + navigates.
  - **BUG-004**: open New Contract dialog on the iPhone-class
    viewport, scroll the Cancel + Submit buttons into view +
    assert visible (would fail if footer were clipped behind
    `overflow-hidden`). Also asserts the two-column field grid
    stacks vertically (Type input's y is below Code input's
    bottom — the `grid-cols-1 sm:grid-cols-2` proof).
  - **BUG-006**: same shape for New Counsel dialog on
    `/app/outside-counsel`.

Verification:

- `npx playwright test --config playwright.app.config.ts --project app-mobile`
  PASS 3/3 (~41s).
- Desktop project unaffected: re-ran 9 representative
  desktop specs (Hari II + workspace OC) PASS 9/9 (~70s).

Done when:

- ✅ Phone-sized viewport has dedicated automated coverage for the
  three flows the bug sheet referenced (Topbar nav, New Contract,
  New Counsel).
- ✅ The dialogs are usable without horizontal clipping (assertion
  that the field grid stacks) or hidden actions (scrollIntoView +
  toBeVisible on Submit + Cancel) or trapped scrolling
  (DialogContent gained `overflow-y-auto` in commit 7376873).

### 7. Contract intelligence provider-failure regressions are still not pinned down

Status: Properly fixed

Implementation (commit 4104265): added `_structured_with_retry`
helper to `services/contract_intelligence.py` that catches
`LLMProviderError` (the parent of the format-error subclass), retries
once with the same model on transient overload, and raises
`HTTPException 422` with an actionable detail naming the failure
shape if the retry also fails. All three callers
(extract_clauses, extract_obligations, compare_playbook) route
through the helper.

Regression:
`apps/api/tests/test_contract_intelligence.py::test_structured_with_retry_returns_actionable_422_when_provider_keeps_failing`
— calls the helper directly with a stub provider that raises
`LLMProviderError("503 overloaded")` on every call, asserts the
final HTTPException carries status 422 + the user-actionable
phrase ("Could not extract clauses ... LLMProviderError ... retry
in a minute"). Direct unit test covers all three call sites
uniformly without bootstrapping the contract upload pipeline. PASS.

### 8. Hearing-pack provider-failure regressions are still not pinned down

Status: Properly fixed

Implementation (commit 4104265): added Haiku fallback +
`LLMProviderError` parent-class catch in
`services/hearing_packs.py` (mirroring drafts/recommendations).
Both primary and fallback failures emit an HTTPException 422 with
an actionable detail (`Could not assemble a hearing pack: the
primary model is unavailable (LLMProviderError) ... retry in a
minute`).

Regression:
`apps/api/tests/test_hearing_packs.py::test_hearing_pack_provider_error_returns_actionable_422`
— mocks `services.hearing_packs.build_provider` to return a stub
that raises `LLMProviderError("503")` on every call AND mocks
`_haiku_fallback_provider` to return None (worst-case branch),
asserts POST `/api/matters/{id}/hearings/{id}/pack` returns 422
with the actionable detail. PASS.

### 9. Drafting provider-failure regressions still need explicit proof

Status: Properly fixed

Implementation (commit 4104265): broadened
`services/drafting.py::generate_draft_version` `except` from
`(LLMResponseFormatError, ValidationError)` to `(LLMProviderError,
ValidationError)` so 503 / httpx timeout bubbles into the Haiku
fallback branch instead of escaping as a 500. Both primary and
fallback failure paths raise HTTPException 422 with detail naming
the failure shape.

Regression:
`apps/api/tests/test_drafting_studio.py::test_generate_draft_provider_error_returns_actionable_422`
— mocks `services.drafting.build_provider` to return a stub that
raises `LLMProviderError("503")`, mocks `_haiku_fallback_provider`
to None, asserts POST `/api/matters/{id}/drafts/{id}/generate`
returns 422 with `primary model is unavailable ... LLMProviderError
... retry in a minute`. PASS.

Frontend `apps/web/app/app/matters/[id]/drafts/[draftId]/page.tsx`
already renders `ApiError.detail` verbatim (verified during the
2026-04-22 audit), so the 422 detail reaches the user as the toast.

### 10. Backend verification environment is still not trustworthy enough

Status: Properly fixed

Evidence:

- `slowapi` IS in `apps/api/pyproject.toml:22` (`slowapi>=0.1.9`) and in
  `apps/api/uv.lock` (3 entries). The earlier `ModuleNotFoundError` was a
  partial-sync artefact — the venv where pytest ran had not been refreshed
  after slowapi was added. The repo state is correct.
- New canonical recipe: `scripts/verify-backend.sh` (Bash) and
  `scripts/verify-backend.ps1` (PowerShell). Both:
  - Resolve `.venv/Scripts/python.exe` (Windows) / `.venv/bin/python` (Unix).
  - Bootstrap with `uv sync --frozen --no-install-project` if the venv is
    missing — `--no-install-project` skips rebuilding `Scripts/*.exe`
    wrappers, which is the file-lock that bites when a long-running process
    holds them.
  - Run an import sanity check that fails loudly on a partial sync, listing
    every missing module by name (catches the slowapi case before pytest's
    confusing collection-time ImportError).
  - Run ruff + targeted pytest with whatever args the caller passes.
- Documented in `CODEX.md` under "Canonical backend verification recipe".

Verification run (2026-04-22):

```
scripts/verify-backend.sh tests/test_recommendations.py tests/test_drafting_studio.py \
  tests/test_hearing_packs.py tests/test_contract_intelligence.py \
  tests/test_clients.py tests/test_intake.py tests/test_hearing_reminders.py
→ 67 passed, 1 warning in 194.52s
```

Done when:

- ✅ `uv sync --frozen --no-install-project` runs cleanly on a clean checkout.
- ✅ Targeted backend pytest runs complete for outside counsel, intake,
  clients, reminders, contract intelligence, hearing packs, and drafting.
- ✅ The recipe is in `scripts/` + documented in `CODEX.md` so any agent can
  repeat it without guessing.

## Release Gate

No agent may claim "all bugs fixed" until all of the following are true:

- ✅ `BUG-011` is properly fixed (#1 above).
- ✅ Outside counsel schema drift is closed on both read and write paths (#2).
- ✅ Any reopened bug has fresh end-user verification (BUG-011, BUG-013, BUG-018, BUG-022).
- ✅ Mobile or responsive bugs have actual mobile proof (#6 + `app-mobile` Playwright project).
- ✅ Provider-failure paths that were part of this audit have dedicated regression coverage (#7, #8, #9).
- ✅ Backend verification is runnable enough to support the claimed fix scope (#10 + `scripts/verify-backend.sh`).
- ✅ This document is updated with the final verdict and evidence for every item.

### Final verdict per item (10/10 closed, 2026-04-22)

| Item | Status | Lead commit |
|---|---|---|
| #1 BUG-011 fresh-matter overview cards | Properly fixed | 03891b3 |
| #2 Outside counsel schema drift | Properly fixed | 6af16f4 |
| #3 BUG-021 pre-submit dup-code guard | Properly fixed | c1e0997 |
| #4 BUG-022 client street-address | Properly fixed | 82ac66a |
| #5 BUG-013 in-app reminder visibility | Properly fixed | (pending commit at end of this batch) |
| #6 Mobile + responsive proof | Properly fixed | cc9a049 |
| #7 Contract intelligence provider failure | Properly fixed | 9d453de |
| #8 Hearing-pack provider failure | Properly fixed | 9d453de |
| #9 Drafting provider failure | Properly fixed | 9d453de |
| #10 Backend verification env | Properly fixed | 03891b3 |

**Codex sign-off pre-conditions:**

- `scripts/verify-backend.sh tests/test_intake.py tests/test_hearing_reminders.py tests/test_clients.py tests/test_drafting_studio.py tests/test_recommendations.py tests/test_hearing_packs.py tests/test_contract_intelligence.py` should report all green.
- `scripts/verify-web.sh --quick` (vitest + tsc) should report all green.
- `scripts/verify-web.sh -g "BUG-"` (Playwright app suite) should report all green.
- `npx playwright test --config playwright.app.config.ts --project app-mobile` should report 3/3 green.
- The release gate above is fully checked.

---

## Hari 2026-05-09 batch

Five PRs opened in response to the 2026-05-09 Hari workbook
(`C:\Users\mishr\Downloads\CaseOps Bug List_Hari9May2026 .xlsx`).
All are **Partially fixed** by the strict bug-fixing skill until the
prod-Playwright spec for each passes against `caseops.ai` on the
deployed commit SHA. Each PR body carries the full verification
matrix; this section is the durable index.

| # | Bug / Area | PR | Merge SHA | Branch | Verdict | Prod-Playwright spec |
|---|---|---|---|---|---|---|
| H-01 | BUG-034 — custom-role catalog `custom_role_delegable` flag + UI gating | [#20](https://github.com/mishrasanjeev/caseops/pull/20) | `78108e4` | `fix/bug-034-protected-capability-catalog` | **Properly fixed** | `tests/e2e/hari-2026-05-09-prod.spec.ts` (2/2 pass on prod `ec55dc2`, run 25628453223) |
| H-02 | BUG-033 — `/account/setup` + `/account/reset-password` Next.js routes | [#21](https://github.com/mishrasanjeev/caseops/pull/21) | `877c615` | `fix/bug-033-account-setup-links` | **Properly fixed** | `tests/e2e/hari-2026-05-09-bug-033-prod.spec.ts` (3/3 pass on prod `ec55dc2`, run 25628453223) |
| H-03 | BUG-038 — SendGrid webhook valid-sig test, unsubscribe handling, tenant suppression, Cloud Run wiring, runbook | [#22](https://github.com/mishrasanjeev/caseops/pull/22) | `2b571cc` | `fix/sendgrid-webhook-delivery-visibility` | **Partially fixed** — provider, runtime, and live ingestion all verified; only DB-side suppression-row proof outstanding | n/a (server-only). Runtime proof: `CASEOPS_SENDGRID_WEBHOOK_PUBLIC_KEY` wired via `secretKeyRef name=caseops-sendgrid-webhook-public-key key=latest` on `caseops-api-00132-c6n` (image `:ec55dc2`); fail-closed verified — invalid + missing signatures both return 401 at canonical URL `https://api.caseops.ai/api/webhooks/sendgrid/events`. Provider proof (2026-05-10, Codex): SendGrid Event Webhook enabled in dashboard with all 6 required event types (`delivered`, `bounce`, `dropped`, `spam_report`, `unsubscribe`, `group_unsubscribe`) + `public_key_present: true`; SendGrid official webhook test API returned **HTTP 204** (settings id `c3d614d6-40fa-4db7-b295-c3e6cf44cd92`); Cloud Run logs show real `User-Agent: SendGrid Event API` POSTs to `/api/webhooks/sendgrid/events` returning **HTTP 200** (samples: `2026-05-10T15:42:14Z` 0.162s, `2026-05-10T15:40:03Z` 0.094s, `2026-05-10T15:35:17Z` 1.738s). Remaining caveat — sole reason for not graduating to Properly fixed: a database-side query showing a tenant-scoped `EmailSuppression` row written from a real production bounce/unsubscribe event. The 200 status is strong indirect evidence (the route handler writes the row before returning), but per the bug-fixing skill we hold the conservative verdict until the row is observed. |
| H-04 | BUG-039 — Outlook bounded bulk sync endpoint + Calendar UI button | [#23](https://github.com/mishrasanjeev/caseops/pull/23) | `7761a1b` | `fix/outlook-sync-all` | **Properly fixed** | `tests/e2e/hari-2026-05-09-outlook-sync-prod.spec.ts` (2/2 pass on prod `ec55dc2`, run 25628453223) |
| H-05 | BUG-032 — manual court-order create from matter Hearings page | [#24](https://github.com/mishrasanjeev/caseops/pull/24) | `ed01fdd` | `fix/bug-032-hearing-order-upload` | **Properly fixed** | `tests/e2e/hari-2026-05-09-bug-032-prod.spec.ts` (2/2 pass on prod `ec55dc2`, run 25628453223) |

Pre-cursor merge that cleared CVE-2026-44843 (`langchain-core` 1.3.0 → 1.3.3, transitive via `voyageai`):
**[#18](https://github.com/mishrasanjeev/caseops/pull/18) → `b827efb`** (dependabot). Without this merge first, every Hari PR's `pip-audit` gate stayed red.

URL-fix follow-up that corrected stale `https://api.caseops.ai/api/sendgrid/events` references in workbook + audit docs to the canonical `https://api.caseops.ai/api/webhooks/sendgrid/events`:
**[#26](https://github.com/mishrasanjeev/caseops/pull/26) → `ec55dc2`**. Application code unchanged; runbook was already correct.

All five fix PRs + #18 + #26 merged to main on 2026-05-10. Final main SHA: `ec55dc2`. Deployed to production via `scripts/deploy-prod.sh ec55dc2` (caseops-api revision `caseops-api-00132-c6n`, caseops-web revision `caseops-web-00121-278`, ClamAV sidecar present, health 200).

### Closure pre-conditions (2026-05-10)

For each row above to graduate to **Properly fixed**:

1. The PR is merged to `main`.
2. The merged commit is deployed to `caseops.ai` via the canonical
   `scripts/deploy-prod.sh` (per the EG-002 hard rule — never
   ad-hoc `gcloud run deploy`).
3. The named prod-Playwright spec passes against the deployed
   commit SHA via the scheduled or `workflow_dispatch`
   `Prod verification (Playwright)` workflow.
4. For H-03 (SendGrid) only: provider-side SendGrid dashboard
   toggles AND the `caseops-sendgrid-webhook-public-key` Secret
   Manager value are set per the runbook. Without those two
   operator-side steps, signed events fail-closed at 503 and
   suppression rows never populate.

### testMatch overlap on `playwright.app.config.ts` and `playwright.prod-ram.config.ts`

PRs #20, #21, #23, #24 all add entries to the testMatch lines.
Whichever merges first, the others must be rebased keeping ALL
spec entries:

- `hari-2026-05-09-bugs.spec.ts` (PR #20 local)
- `hari-2026-05-09-prod.spec.ts` (PR #20 prod)
- `hari-2026-05-09-bug-033.spec.ts` (PR #21 local)
- `hari-2026-05-09-bug-033-prod.spec.ts` (PR #21 prod)
- `hari-2026-05-09-outlook-sync.spec.ts` (PR #23 local)
- `hari-2026-05-09-outlook-sync-prod.spec.ts` (PR #23 prod)
- `hari-2026-05-09-bug-032.spec.ts` (PR #24 local)
- `hari-2026-05-09-bug-032-prod.spec.ts` (PR #24 prod)

Spec files are uniquely named so no spec-content conflicts.
Dropping any entry silently disables that bug's prod regression.

### Adjacent-path audit findings

The audit ran alongside the bug fixes:

- **Generated email links must map to real frontend routes.**
  `services/employee_mailer.py` had been generating
  `/account/setup` and `/account/reset-password` URLs since the
  LegalWorkspace LW-S5 employee admin shipped, but neither route
  existed on the frontend. Closed by PR #21. Going forward, every
  email-link generator should be paired with a `tests/e2e/*` route-
  exists test.
- **Backend protected-capability rules must be reflected in UI.**
  `services/capabilities.py::_NON_DELEGABLE_CUSTOM_ROLE_CAPABILITIES`
  rejected `email_templates:manage` / `portal:invite` /
  `portal:manage_grants` for custom roles, but the
  `CapabilityRecord` schema only carried an `owner_only` boolean,
  so the frontend could only gate owner-only caps. Closed by PR #20
  via `custom_role_delegable` + `protected_reason` fields.
- **Linked-record selectors need a discoverable create path.**
  Documents-page Linked-order selector existed, but
  `MatterCourtOrder` rows could only come from court-sync. Closed
  by PR #24 with the manual create endpoint + dialog.
- **Provider integrations need code + infra + runtime + provider
  config to all agree.** SendGrid send had been working from
  imperatively-set Cloud Run env vars; the webhook side had no
  declarative wiring at all (manifest + Secret Manager + dashboard
  config all missing). PR #22 adds the manifest + runbook; the
  dashboard + Secret Manager steps remain operator work documented
  in `docs/runbooks/sendgrid-event-webhook.md`.
- **Bounded sync vs durable automation.** Outlook sync-all (PR #23)
  and SendGrid event ingestion (PR #22) both intentionally avoid
  durable background loops — the `durable_automation:
  blocked_pending_provider_approval` literal in the response is the explicit
  declaration so callers cannot mistake bounded manual sync for
  continuous automation.

## Hari 2026-05-11 batch — BUG-042 to BUG-048

Reported on `CaseOpsBugList_Hari11May2026.xlsx` (Downloads). Worktree branch
`worktree-hari-bugs-2026-05-11`, HEAD commit `91d31d1`. Local Playwright
proof in `tests/e2e/hari-2026-05-11-bugs.spec.ts` (9/9 PASSED). Prod
re-run required after `scripts/deploy-prod.sh`. Summary xlsx:
`C:\Users\mishr\Downloads\CaseOpsBugFixSummary_Hari11May2026.xlsx`.

| ID | Severity | Verdict | Spec | Notes |
|----|----------|---------|------|-------|
| BUG-042 | P2 | Properly fixed (local) | `hari-2026-05-11-bugs.spec.ts::185` | View order document button on hearings order list |
| BUG-043 | P2 | Properly fixed (local, client-side scope) | `hari-2026-05-11-bugs.spec.ts::213` | Search + hearing-filter on documents tab |
| BUG-044 | P1 | Properly fixed (local) | `hari-2026-05-11-bugs.spec.ts::245+261` | Outlook 409 → Connect Outlook pre-empt + actionable toast |
| BUG-045 | P2 | Properly fixed (local) — migration required at deploy | `hari-2026-05-11-bugs.spec.ts::286` | `matter_attachments.hearing_id` FK + UI |
| BUG-046 | P2 | Stale report | `hari-2026-05-11-bugs.spec.ts::351` | BenchStrategyPanel already mounts at `apps/web/app/app/matters/[id]/page.tsx:100` |
| BUG-047 | P1 | Stale report | `hari-2026-05-11-bugs.spec.ts::371` | Role select ships in both create + edit dialogs |
| BUG-048 | P1 | Properly fixed (local) | `hari-2026-05-11-bugs.spec.ts::387+455` | Matter access admin panel on EditEmployeeDialog |

Adjacent gaps surfaced by the audit (NOT fixed in this batch — separate
tickets to be filed):

- **Upload-but-no-view (BUG-042 class).** `contracts/[id]/page.tsx:602-650`
  only renders View redline for DOCX; PDF/TXT contract attachments have no
  View affordance. Same pattern as BUG-042.
- **Raw `apiErrorMessage` on actionable failure (BUG-044 class).** Five
  highest-value sites where the toast should pre-empt or render an actionable
  CTA: documents upload 422, contracts upload 422, draft create 429/422,
  court-sync 400 (no live adapter), calendar visible-range sync 401/403.
- **Backend exists, no admin UI (BUG-048 class).** `services/custom_roles.py`,
  `services/notification_rules.py`, `services/conflict_checks.py` all ship
  REST routes but have no admin page; admins must run SQL to use them.

## Hari 2026-05-31 batch (BUG-042 reopen, BUG-043, BUG-049)

Full writeup + runbook: `docs/BUG_FIX_HARI_2026-05-31.md`.

- **BUG-042 (P1, reopened) — Partially fixed.** Root cause is a deploy/credential
  seam, not missing code: Secret Manager has no `caseops-ecourtsindia-api-token`
  (api-service.yaml references it → deploy would fail), and the search UI failed
  silently on 0-results / provider errors. Fixed UI legibility (verbatim error +
  empty-state) and locked the adapter contract. LIVE search = Inconclusive pending
  token (Runbook A) + automation deploy (Runbook B).
- **BUG-043 (P2) — Partially fixed.** Bookmark + poll→in-app-notification already
  exist and are tested; the nightly poll Cloud Run job + scheduler were committed
  as YAML but never deployed. Automation = Inconclusive pending Runbook B (and the
  eCourts token).
- **BUG-049 (P2) — Partially fixed.** "Inputs unreliable" = silent-failing
  create/run/source-sync mutations (now render verbatim errors); create→persist
  verified. Nightly PRS sync job + scheduler committed but never deployed
  (token-free) → Inconclusive pending Runbook B.
- **Adjacent class confirmed:** only `caseops-ecourtsindia-api-token` is missing of
  all cloudrun secretKeyRefs; no app/app page-level mutation lacks an error surface
  after this batch. Proof: vitest (3 new), Playwright `hari-2026-05-31-bugs.spec.ts`
  (4, PASSED), backend test_case_tracking.py + test_statutes_routes.py (42 PASSED).

---

## Hari 2026-06-24 batch

Source workbook: `C:\Users\mishr\Downloads\CaseOps Bugs_Hari24Jun2026.xlsx`.

| ID | Severity | Verdict | Area | Notes |
|----|----------|---------|------|-------|
| BUG-001 | P1 High | Locally fixed | Matters / Add Matters / District Court forum selector | Valid reopened bug. The shallow all-state fallback was replaced with a scraped India.gov.in District Courts Contact Directory seed: 36 states/UTs, 724 scraped rows, 723 unique active district court catalog entries. The selector still provides typed uncatalogued fallback, but catalog-to-Other now clears inherited catalog metadata so district/court names are required. Strict verdict remains below `Properly fixed` until PR CI, merge, deploy, and production Playwright pass on the shipped commit. |

Regression evidence added:

- `apps/api/alembic/versions/20260624_0001_seed_india_gov_district_courts.py` - India.gov district court seed migration with scrape-count validation.
- `apps/api/src/caseops_api/scripts/seed_data/india_gov_district_courts.json` - scraped source snapshot: 36 states/UTs, 724 rows, 723 unique active courts.
- `apps/web/components/matters/ForumSelector.test.tsx` - India.gov state list, Assam fallback, and catalog-to-Other clearing behavior.
- `apps/web/components/app/NewMatterDialog.test.tsx` - New Matter creates uncatalogued Assam lower-court metadata only after district and court names are supplied.
- `apps/web/components/matters/MatterForumCard.test.tsx` - edit path preserves no-catalog/stale-catalog lower-court state/district/court metadata without resubmitting inactive catalog IDs.
- `apps/api/tests/test_legalworkspace_forum_selector.py` - backend exposes 723 active India.gov district courts and accepts uncatalogued lower-court metadata.
- `tests/e2e/hari-2026-06-24-bugs.spec.ts` - browser workflow for all India.gov jurisdictions, Assam catalog rows, and fallback-required metadata.
- `tests/e2e/hari-2026-06-23-bugs.spec.ts` - prior Delhi regression updated to India.gov Delhi directory entries.

Local verification on 2026-06-24:

- `uv --directory apps/api run ruff check alembic/versions/20260624_0001_seed_india_gov_district_courts.py tests/test_legalworkspace_forum_selector.py` - PASS.
- `uv --directory apps/api run pytest tests/test_legalworkspace_forum_selector.py` - PASS 4/4.
- `npm run test:web -- ForumSelector.test.tsx MatterForumCard.test.tsx` - PASS 9/9.
- `npm run typecheck:web` - PASS.
- `npm run build:web` - PASS.
- `npx playwright test --config playwright.app.config.ts tests/e2e/hari-2026-06-24-bugs.spec.ts --project app-chromium` - PASS 1/1.
- `npx playwright test --config playwright.app.config.ts tests/e2e/hari-2026-06-23-bugs.spec.ts --project app-chromium` - PASS 1/1.

Reopen learning: `docs/BUG_REOPEN_LEARNINGS_2026-06-24_HARI.md`.

---

## Hari 2026-06-26 batch

Source workbook: `C:\Users\mishr\Downloads\CaseOps Bugs_Hari26Jun2026.xlsx`.

| ID | Severity | Verdict | Area | Notes |
|----|----------|---------|------|-------|
| bug-001 | Medium | Locally fixed | Research / Context Research | Valid bug. Prior UI-only garbled-preview masking was shallow. Retrieval now penalizes low-quality OCR text and the authority route orders readable results ahead of garbled OCR before pagination. Production verdict remains below `Properly fixed` until committed Playwright passes against the deployed build. |
| bug-002 | Low | Locally fixed | Matters / New Matter | Valid bug. Matter Code now has a shared backend grammar and frontend grammar: uppercase letters, numbers, and hyphens only; spaces, underscores, slashes, and other special characters are rejected. Direct matter create, availability, intake promotion, and New Matter UI are covered. Production verdict remains below `Properly fixed` until committed Playwright passes against the deployed build. |

Regression evidence added:

- `apps/api/src/caseops_api/services/retrieval.py` - OCR readability classifier and rank penalty.
- `apps/api/src/caseops_api/services/authorities.py` - readable authority results are ordered ahead of low-quality OCR before pagination.
- `apps/api/src/caseops_api/schemas/matters.py` - shared backend Matter Code grammar and normalization.
- `apps/api/src/caseops_api/schemas/intake.py` - intake promotion reuses the same grammar.
- `apps/api/tests/test_authorities.py` - contextual cheque dishonour search ranks readable Section 138/142 authority ahead of a matching garbled OCR authority.
- `apps/api/tests/test_matter_code_validation.py` - invalid Matter Code rejected by create, availability, and intake promotion paths.
- `apps/web/lib/matter-code.ts` - shared frontend Matter Code grammar.
- `apps/web/components/app/NewMatterDialog.test.tsx` - New Matter rejects invalid code before submit.
- `apps/web/app/app/intake/page.test.tsx` - Intake promotion rejects invalid code before availability check or submit.
- `tests/e2e/hari-2026-06-26-bugs.spec.ts` - Playwright workflow for Context Research and New Matter validation.
- `playwright.app.config.ts` - June 26 Playwright regression registered in the normal app suite.

Reopen learning: `docs/BUG_REOPEN_LEARNINGS_2026-06-26_HARI.md`.

---

## Hari 2026-06-27 batch

Source workbook: `C:\Users\mishr\Downloads\CaseOps Bugs_Hari27Jun2026.xlsx`.

| ID | Severity | Verdict | Area | Notes |
|----|----------|---------|------|-------|
| bug-001 | Medium | Locally fixed; formal production verdict Inconclusive | Research / Context Research | Valid reopened bug. The June 26 fix still allowed a garbled OCR authority card to occupy result slots when readable authorities existed. Authority search now suppresses low-quality OCR rows whenever readable results are available, while preserving damaged OCR as a last-resort fallback when no readable source exists. |
| bug-002 | Medium | Locally fixed; formal production verdict Inconclusive | Research | Valid bug. Draft filter controls are now separated from committed search criteria. Filter edits no longer auto-fire stale searches or disable the explicit Search action; keyword and contextual modes both submit the selected filters only when Search is clicked. |
| case-reopening audit | Medium | Locally fixed; formal production verdict Inconclusive | Matters / status lifecycle | Not a workbook row, but explicitly requested. Backend already normalizes legacy `closed` to `disposed`; added reload/read-back Playwright proof that a disposed matter remains disposed and aligned portfolio terminology to `Dispose`. |

Regression evidence added:

- `apps/api/src/caseops_api/services/authorities.py` - low-quality OCR authority rows are suppressed when readable authority results exist.
- `apps/api/tests/test_authorities.py` - readable Section 138 / Section 142 authority suppresses the matching garbled OCR authority; garbled OCR remains available only when it is the only match.
- `apps/web/app/app/research/page.tsx` - draft filter state is committed into `SearchCriteria` only on submit.
- `apps/web/app/app/research/page.test.tsx` - filter edits stay staged until Search is clicked, and garbled OCR result cards are hidden when readable results exist.
- `apps/web/app/app/matters/page.tsx` and `apps/web/app/app/matters/page.test.tsx` - portfolio lifecycle label uses `Dispose`.
- `tests/e2e/hari-2026-06-27-bugs.spec.ts` - browser proof for bug-001, bug-002 in keyword and contextual modes, and disposed-status persistence after reload.
- `tests/e2e/hari-2026-06-26-bugs.spec.ts` - prior OCR regression strengthened so it no longer preserves the shallow "bad card visible with placeholder" behavior.
- `playwright.app.config.ts` - June 27 Playwright regression registered in the normal app suite.

Local verification on 2026-06-27:

- `apps\api\.venv\Scripts\pytest.exe apps/api/tests/test_authorities.py::test_contextual_search_prioritizes_readable_authority_over_garbled_ocr apps/api/tests/test_authorities.py::test_contextual_search_uses_garbled_ocr_only_when_no_readable_match_exists` - PASS, 2 tests.
- `npm --prefix apps/web test -- app/app/research/page.test.tsx app/app/matters/page.test.tsx` - PASS, 11 tests.
- `npm run typecheck:web` - PASS.
- `npm run build:web` - PASS.
- `npx playwright test --config .tmp/hari26.no-webserver.playwright.config.ts tests/e2e/hari-2026-06-27-bugs.spec.ts --project app-chromium` with manually started local e2e API/web servers - PASS, 4 tests.
- `npx playwright test --config .tmp/hari26.no-webserver.playwright.config.ts tests/e2e/hari-2026-06-26-bugs.spec.ts --project app-chromium` with manually started local e2e API/web servers - PASS, 2 tests.
- `apps\api\.venv\Scripts\pytest.exe apps/api/tests/test_gba_law_office_prd.py::test_matter_status_closed_input_normalizes_to_disposed` - PASS, 1 test.

Reopen learning: `docs/BUG_REOPEN_LEARNINGS_2026-06-27_HARI.md`.

---

## Hari 2026-06-29 batch

Source workbook: `C:\Users\mishr\Downloads\CaseOps Bugs_Hari29Jun2026.xlsx`.

| ID | Severity | Verdict | Area | Notes |
|----|----------|---------|------|-------|
| bug-001 | Medium | Already fixed in current main; revalidated locally | Research / Context Research | Valid product symptom. Current `main` already suppresses low-quality OCR authorities when readable authorities exist, preserving damaged OCR only as last-resort fallback. No new code path was needed; the existing June 27 regression remains the anchor. |
| bug-002 | Medium | Locally fixed; formal production verdict Inconclusive | Research | Valid bug. UI promised `Court name contains`, but backend authority search used exact equality across multiple retrieval branches. Search now uses case-insensitive substring court filtering in the exact-name prefilter, pgvector probe/filtered CTE, fallback scan, and boost logic. |
| case-reopening audit | Medium | Process learning updated | Cross-product regression quality | No new matter-status defect was present in the workbook. Reopen cause here was shallow proof: prior bug-002 tests proved payload submission, not backend filter semantics. |

Regression evidence added:

- `apps/api/src/caseops_api/services/authorities.py` - shared court filter normalization and contains semantics across authority retrieval paths.
- `apps/api/tests/test_authorities.py` - seeded `Madras High Court` authority returned by partial `court_name: "madras"` for the workbook bail query.
- `apps/web/app/app/research/page.test.tsx` - partial `Madras` filter is submitted and returned `Madras High Court` result renders.
- `tests/e2e/hari-2026-06-29-bugs.spec.ts` - browser proof that the Research UI submits `Madras` and renders a matching `Madras High Court` result.
- `playwright.app.config.ts` - June 29 Playwright regression registered in the normal app suite.
- `docs/BUG_REOPEN_LEARNINGS_2026-06-29_HARI.md` - root cause and permanent learning added.

Local verification on 2026-06-29:

- `apps\api\.venv\Scripts\pytest.exe apps/api/tests/test_authorities.py::test_authority_search_court_name_filter_is_case_insensitive_contains apps/api/tests/test_authorities.py::test_contextual_search_prioritizes_readable_authority_over_garbled_ocr apps/api/tests/test_authorities.py::test_contextual_search_uses_garbled_ocr_only_when_no_readable_match_exists` - PASS, 3 tests.
- `npm --prefix apps/web test -- app/app/research/page.test.tsx` - PASS, 6 tests.
- `apps\api\.venv\Scripts\ruff.exe check apps/api/src/caseops_api/services/authorities.py apps/api/tests/test_authorities.py` - PASS.
- `npm run typecheck:web` - PASS.
- `npm run build:web` - PASS.
- `npx playwright test --config .tmp\hari26.no-webserver.playwright.config.ts tests/e2e/hari-2026-06-29-bugs.spec.ts tests/e2e/hari-2026-06-27-bugs.spec.ts --project app-chromium` with manually started local e2e API/web servers - PASS, 5 tests.

Reopen learning: `docs/BUG_REOPEN_LEARNINGS_2026-06-29_HARI.md`.

---

## Hari 2026-06-30 batch

Source workbook: `C:\Users\mishr\Downloads\CaseOps Bugs_Hari30Jun2026.xlsx`.

| ID | Severity | Verdict | Area | Notes |
|----|----------|---------|------|-------|
| bug-001 | High | Locally fixed; formal production verdict Inconclusive | Matter Management / Matter Creation / eCourt Integration | Valid bug. Direct matter creation now auto-registers a matter-scoped case-tracking bookmark when case tracking is enabled/configured and the matter has a valid CNR or case number. The `/app/matters` New Matter dialog now captures and submits case number + CNR; a backend-only fix would have left the reported UI path broken. |
| case-reopening audit | High | Process learning updated | Cross-product regression quality | Reopen cause was shallow proof: prior eCourt work tested manual sync/bookmark flows, not the matter-create lifecycle invariant. |

Regression evidence added:

- `apps/api/src/caseops_api/services/case_tracking.py` - reusable bookmark upsert and matter-create auto-link helper.
- `apps/api/src/caseops_api/services/matters.py` - direct create path calls the helper and records auditable auto-link metadata.
- `apps/web/components/app/NewMatterDialog.tsx` - New Matter UI captures case number and CNR.
- `apps/api/tests/test_case_tracking.py` - configured auto-link, disabled-provider non-blocking create, support-matrix-blocked non-blocking create.
- `apps/web/components/app/NewMatterDialog.test.tsx` - UI submits case identity fields.
- `tests/e2e/hari-2026-06-30-bugs.spec.ts` - browser workflow creates the matter from `/app/matters` and verifies Case Tracking contains the linked CNR/case.
- `playwright.app.config.ts` - June 30 Playwright regression registered in the normal app suite.
- `docs/BUG_REOPEN_LEARNINGS_2026-06-30_HARI.md` - root cause and permanent learning added.

Local verification on 2026-06-30:

- `apps\api\.venv\Scripts\ruff.exe check apps/api/src/caseops_api/services/case_tracking.py apps/api/src/caseops_api/services/matters.py apps/api/tests/test_case_tracking.py` - PASS.
- `apps\api\.venv\Scripts\pytest.exe apps/api/tests/test_case_tracking.py` - PASS, 11 tests.
- `apps\api\.venv\Scripts\pytest.exe apps/api/tests/test_audit_events.py` - PASS, 6 tests.
- `npm --prefix apps/web test -- components/app/NewMatterDialog.test.tsx` - PASS, 10 tests.
- `npm run typecheck:web` - PASS.
- `npm run build:web` - PASS.
- `npx playwright test --config .tmp\hari26.no-webserver.playwright.config.ts tests/e2e/hari-2026-06-30-bugs.spec.ts --project app-chromium` with manually started local e2e API/web servers - PASS, 1 test.

Reopen learning: `docs/BUG_REOPEN_LEARNINGS_2026-06-30_HARI.md`.

---

## Hari 2026-07-02 batch

Source workbook: `C:\Users\mishr\Downloads\CaseOps Bugs_Hari02Jul2026.xlsx`.

| ID | Severity | Verdict | Area | Notes |
|----|----------|---------|------|-------|
| BUG-001 | High | Locally fixed; formal production verdict Inconclusive | Research / Context Search | Valid reopened bug. Context Research must not render corrupted authority title, summary, or snippet text. Authority search now omits unreadable preview records entirely and returns an explicit omitted-record notice when the only matches are unreadable. |
| BUG-00X | High | Locally fixed; formal production verdict Inconclusive | Matter Management / Matter Details | Valid enhancement/bug. Notice documents already existed as attachment metadata, but the matter cockpit did not expose a Notice workflow. Matter details now include a Notices tab with notice-only listing and notice-classified upload. |
| case-reopening audit | High | Process learning updated | Cross-product regression quality | Reopen cause was shallow OCR proof: previous fixes preserved a corrupted last-resort path and did not test the exact screenshot-shaped corpus path through the real API and browser route. |

Regression evidence added:

- `apps/api/src/caseops_api/services/retrieval.py` - screenshot-shaped ASCII OCR fragment detection.
- `apps/api/src/caseops_api/services/authorities.py` - unreadable authority card suppression, readable-result backfill before final limit slicing, and contextual omitted-record coverage notice.
- `apps/api/tests/test_authorities.py` - API proof that the exact July 2 corrupted cheque dishonour authority is omitted when no readable preview exists.
- `apps/web/app/app/research/page.tsx` - defense-in-depth unreadable result filter and empty-state notice.
- `apps/web/app/app/research/page.test.tsx` and `apps/web/app/app/research/isGarbledSnippet.test.ts` - UI and detector proof for the July 2 OCR shape.
- `apps/web/components/app/MatterCockpitNav.tsx` - Notices tab registered in the matter cockpit.
- `apps/web/app/app/matters/[id]/notices/page.tsx` - notice-only list, summary counters, and notice-classified upload workflow.
- `apps/web/app/app/matters/[id]/notices/page.test.tsx` - notice listing and upload metadata regression.
- `tests/e2e/hari-2026-07-02-bugs.spec.ts` - browser proof for Context Research corrupted-content omission and Matter Notices upload.
- `playwright.app.config.ts` - July 2 Playwright regression registered in the normal app suite.
- `docs/BUG_REOPEN_LEARNINGS_2026-07-02_HARI.md` - root cause and permanent learning added.

Local verification on 2026-07-02:

- `apps\api\.venv\Scripts\ruff.exe check apps/api/src/caseops_api/services/retrieval.py apps/api/src/caseops_api/services/authorities.py apps/api/tests/test_authorities.py` - PASS.
- `apps\api\.venv\Scripts\pytest.exe apps/api/tests/test_authorities.py::test_contextual_search_prioritizes_readable_authority_over_garbled_ocr apps/api/tests/test_authorities.py::test_contextual_search_omits_corrupted_authority_when_no_readable_preview_exists` - PASS, 2 tests.
- `npm --prefix apps/web test -- app/app/research/page.test.tsx app/app/research/isGarbledSnippet.test.ts "app/app/matters/[id]/notices/page.test.tsx"` - PASS, 13 tests.
- `npm run typecheck:web` - PASS.
- `npm run build:web` - PASS.
- `npx playwright test --config .tmp/hari26.no-webserver.playwright.config.ts tests/e2e/hari-2026-07-02-bugs.spec.ts --project app-chromium` with manually started local e2e API/web servers - PASS, 2 tests.
- `npx playwright test --config playwright.app.config.ts tests/e2e/hari-2026-07-02-bugs.spec.ts --project app-chromium` - both browser tests passed, then the command hit a Windows web-server teardown timeout; the no-webserver replay above is the clean exit-code evidence.

Reopen learning: `docs/BUG_REOPEN_LEARNINGS_2026-07-02_HARI.md`.

## Hari 2026-07-03 Matter Management Reopen Rules

- `BUG-003`: Matter edit is not fixed by an API route alone. The reported matter page must expose an editor, persist title/code/parties/case identifiers/status/forum/court/summary fields, reject duplicate matter codes, and show the corrected values after save.
- `BUG-004`: Multi-document download must be a selected-document ZIP workflow with tenant/matter scoping, deterministic archive names, row selection UI, selected count, browser download proof, and cross-tenant denial coverage.
- `BUG-005`: Notice upload must capture notice source, notice subject/about, date received, and reply/response as durable schema fields. The Notices page must display those facts, not only the uploaded filename.
- Every Hari workbook fix must update API schema/service tests, React UI tests, and a registered Playwright spec for the exact reported page flow.
- Do not mark a workbook item production-fixed until the deployed build has been re-tested with the supplied tester credentials or an explicitly created local equivalent when deployment has not occurred.

---

## Ram 2026-07-15 batch

Source workbook: `C:\Users\mishr\Downloads\CaseOps_Bugs_Ram15Jul2026.xlsx`.
Detailed root-cause record:
`docs/BUG_REOPEN_LEARNINGS_2026-07-15_RAM.md`.

| ID | Severity | Classification | Formal verdict | Scope |
| --- | --- | --- | --- | --- |
| BUG-001 | Medium | Valid product enhancement | `Properly fixed` for the deployed July 15 scope; reconciled 2026-07-22 | Standalone tenant-wide Notice Management from main navigation; create received/sent notices independently with zero or multiple matter links, search/filter/assign/track, and retain secure file handling plus legacy matter-notice visibility. |
| BUG-002 | Medium | Valid workflow/policy enhancement | `Properly fixed` for the deployed July 15 creation-only scope; superseded by the July 22 policy | New matters default to Active and direct Active creation is allowed without mandatory conflict clearance. The historical July 15 contract retained the explicit Intake/On-hold activation gate; that clause is no longer current. |
| Lifecycle adjacent defect | High | Valid systemic defect | `Properly fixed` for the deployed July 15 lifecycle scope; conflict-gate clause superseded July 22 | Explicit terminal state machine, optimistic concurrency, dirty metadata PATCH, reason/capability/audit, reopen to Intake with prior clearance retained as historical evidence, and post-disposal operational/background guards. |

Pre-change production reproduction on the `legal` tester tenant:

- authenticated login succeeded;
- main navigation exposed zero Notice links and `/app/notices` returned 404;
- direct Active matter create returned 409 with the mandatory
  Intake/conflict-clearance message;
- generic Disposed PATCH returned 200 and read back as Disposed, demonstrating
  persistence but not protection from stale or background writers.

Required closure evidence for this batch:

- API tests for Notice independence/multi-link/security, Active create policy,
  lifecycle transition matrix/concurrency/side effects;
- React tests for the global Notice workflow, Active default, dirty-field edits,
  and explicit Dispose/Reopen actions;
- registered `tests/e2e/ram-2026-07-15-bugs.spec.ts` local proof;
- registered `tests/e2e/ram-2026-07-15-prod.spec.ts` deployed proof;
- exact deployed commit/build identity paired with each final verdict.

The rows above were reconciled on 2026-07-22 with the deployment and production
Playwright evidence recorded in `docs/BUG_REOPEN_LEARNINGS_2026-07-15_RAM.md`.
That historical evidence does not close the newer July 22 policy.

Historical local-candidate evidence captured before the later July 15
deployment, with final regression shards completed on 2026-07-16:

- complete 2,120-test API inventory collected and covered through three
  disjoint product-final-tree shards: 2,089 passed, 31 environment-gated skips,
  and 0 outstanding failures. One exact-text PG-001 documentation assertion
  exposed by the shards passed immediately after correcting only that ledger
  line. The 13 PostgreSQL-only tests executed separately on PostgreSQL 17;
  overlapping focused and shard run counts were not summed;
- fresh PostgreSQL 17 + pgvector suite: 13/13 passed after upgrade to head,
  including prior-revision legacy-child and provider-calendar tombstone repair;
- complete web suite: 115 files / 540 tests passed;
- Ruff lint across 490 in-scope Python files, TypeScript typecheck, optimized
  production build, strict dated-spec compilation, and single-head Alembic
  verification passed;
- `tests/e2e/ram-2026-07-15-bugs.spec.ts`: 3/3 passed against fresh local
  `legal` tenant data and the exact tester identity, using the production web
  build and no mocks;
- the complete run exposed and corrected three false-green patterns: dangling
  notification/custom-role foreign-key fixtures, legacy Matter PATCH callers
  missing mandatory CAS, and a test shortcut that created a terminal alias
  instead of using the lifecycle endpoint. Permanent controls now require valid
  parent fixtures, repository-wide mutation-call-site audits, and denial of
  terminal entry through create/import/generic PATCH;
- at that checkpoint, production execution was still pending. The later
  deployed-build identity and production Playwright closure are recorded in
  `docs/BUG_REOPEN_LEARNINGS_2026-07-15_RAM.md`; they close only that dated
  scope.

---

## Ram 2026-07-22 batch

Source workbook: `C:\Users\mishr\Downloads\CaseOps_Bugs_Ram22Jul2026.xlsx`.
Detailed root-cause record:
`docs/BUG_REOPEN_LEARNINGS_2026-07-22_RAM.md`.

| ID | Severity | Classification | Formal verdict | Scope |
| --- | --- | --- | --- | --- |
| BUG-001 | Medium | Valid workflow/policy enhancement, not a regression against the July 15 creation-only contract | `Properly fixed` on deployed `34f19ad` | Conflict review remains optional and auditable. Missing, pending, conflicted, cleared, waived, invalid, stale-scope, and pre-reopen results must not block creation or an Intake/On-hold to Active transition. |

Why the bug appeared to reopen:

- July 15 exempted direct matter creation but explicitly kept the later status
  gate. July 22 expands the contract to all activation paths.
- Exact 409 tests, UI recovery copy, lifecycle documentation, public copy, and
  helper fixtures fossilized the older invariant, so changing only one service
  branch would be another shallow fix.
- Cases themselves do not reopen accidentally: the dedicated, capability- and
  CAS-gated lifecycle endpoint is still the only Disposed-to-Intake path.

Required closure evidence:

- API matrix for Intake and On hold with no check plus pending, conflicted,
  stale-party-scope, and pre-reopen results; every transition must persist and
  emit no conflict-gate denial;
- conflict scan, candidate review, clear/conflict/waive, tenant/access,
  performance, and audit behavior still works independently;
- React proof removes blocking guidance while keeping the optional card usable;
- registered local and production July 22 Playwright specs exercise final
  read-back with the tester account/local equivalent; and
- exact deployed commit/build identity is paired with the passing production
  run before changing `Inconclusive` to `Properly fixed`.

Local candidate evidence captured on 2026-07-22:

- canonical backend verification passed Ruff plus all 59 tests in the affected
  conflict, lifecycle, intake, and import files;
- three focused React files passed 19 tests, TypeScript passed, and the
  64-route production Next.js build passed;
- the combined July 15 and July 22 local Chromium run passed 5/5 in 20.5s with
  the shared exact local tester identity. The July 22 spec passed 2/2: the
  no-check Intake case in 1.3s and the controlled
  Dispose -> Reopen -> Historical-cleared -> Active case in 2.1s, including
  lifecycle-version/CAS assertions and final reload persistence; and
- before deployment, the extended production spec authenticated as the
  supplied tester and reproduced the prior build's legacy HTTP 409. The second
  serial controlled-reopen case did not run, while `afterAll` emitted no
  cleanup failure;
- exact commit `34f19ad2bc0a5b48398144998cf546cc9e7a815a` was deployed to API
  revision `caseops-api-00210-fnv` and web revision
  `caseops-web-00189-k9f`, with registry/runtime digest equality and 100%
  traffic proved independently; and
- the committed July 22 production spec passed 2/2 with the supplied `legal`
  tester account. GitHub run `29929098217` then passed both cases on the
  independent QA tenant, the RAM batch (46 passed, four expected conditional
  skips), and the notice module (2 passed).

The formal production verdict is `Properly fixed`. See
`docs/runbooks/release-signoff-2026-07-22-34f19ad.md`.

## Ram 2026-07-28 product-boundary and deployed lifecycle audit

Source workbook: `C:\Users\mishr\Downloads\Enhancements_Ram28Jul2026.xlsx`.
Permanent learning record: `docs/BUG_REOPEN_LEARNINGS_2026-07-28_RAM.md`.

| ID | Classification | Verdict | Evidence / action |
| --- | --- | --- | --- |
| Workbook rows 1-3 | Valid-looking Edumatica work items, invalid for this CaseOps repository | `Inconclusive` / out of scope | The modules and external URL are absent from this repository. No CaseOps implementation was made for an unrelated product. |
| ADJ-REOPEN-2026-07-28 | Valid deployed CaseOps lifecycle defect or deployment drift | `Inconclusive` | Local lifecycle code and local API/Playwright regressions pass; deployed `tests/e2e/ram-2026-07-15-prod.spec.ts:676` accepted pre-reopen conflict clearance with HTTP 200 and reactivated the Matter. Deploy the candidate, prove build identity, and rerun the same spec. |
| ADJ-NOTICE-FILTER-2026-07-28 | Suspected transient production filter failure | `Inconclusive` | First production replay showed an empty combined filter result; the second replay passed and a direct authenticated production API probe returned the filtered record. Keep the existing notice regression and monitor; do not claim a code fix from one flaky observation. |

Why cases were reopening: previous local evidence was allowed to stand in for
deployed-build evidence. The exact production lifecycle journey still allowed
old conflict clearance to reactivate a reopened Matter. This audit does not
upgrade the production verdict until the corrected candidate is deployed and
the dated production spec passes on a provable build.

## CaseOps BUG-001 — Ram 2026-07-28 Judge Aliases navigation

Source workbook: `C:\Users\mishr\Downloads\CaseOps_Bugs_Ram28Jul2026.xlsx`.

| ID | Classification | Formal verdict | Evidence / action |
| --- | --- | --- | --- |
| BUG-001 | Valid CaseOps UI/navigation bug | `Properly fixed` | `apps/web/components/app/Sidebar.tsx` now exposes `/app/admin/judge-aliases` with the `workspace:admin` capability gate. Local `tests/e2e/ram-2026-07-28-bugs.spec.ts` passed 1/1 and deployed `tests/e2e/ram-2026-07-28-prod.spec.ts` passed 1/1 on web candidate `7495bc6`, Cloud Run revision `caseops-web-00191-vn9`, 100% traffic. |
| DEPLOY-GATE-2026-07-28 | Valid adjacent release blocker | `Inconclusive` | `caseops-migrate-job-7mmw2` failed before API rollout because production references absent Alembic revision `20260723_0001`. The web-only fix was deployed; API traffic was not changed. |

The previous shallow failure pattern was also present in this row's shape: the
route and Admin landing-page link existed, so a direct-URL or page-only test
could pass while the actual main navigation remained broken. The regression now
starts at the shared desktop/mobile navigation primitive and proves the loaded
destination. The summary workbook records the item-level fix separately from
the release-level migration blocker.

## CaseOps BUG-001..004 — Ram 2026-08-14 Bulk Matter Upload

Source workbook: `C:\Users\mishr\Downloads\CaseOps_Bug_list_Ram14Aug2026.xlsx`.
Summary workbook: `C:\Users\mishr\Downloads\CaseOps_Bug_list_Ram14Aug2026_BugFixSummary.xlsx`.
Permanent learning record: `docs/BUG_REOPEN_LEARNINGS_2026-08-14_RAM.md`.
Fix commit: `6db34b64` (deployed) on `claude/bulk-import-ram-20260814`, PR #222.

| ID | Classification | Formal verdict | Evidence / action |
| --- | --- | --- | --- |
| BUG-001 | Valid CaseOps import/validation bug | `Properly fixed` | Forum values outside the alias tables leaked the raw pydantic Literal error to the user. Aliases expanded and unsupported values now return an actionable message. `tests/e2e/ram-2026-08-14-prod.spec.ts:286` PASSED on deployed `6db34b64` (rev `caseops-api-00289-l9g`); prod matter `RAM814-FAM` stored `forum_level=lower_court`. |
| BUG-002 | Valid CaseOps import/validation bug | `Properly fixed` | Bulk import was stricter than manual creation for the identical object; proved on production that `POST /api/matters/` accepted `tribunal` + free-text "DRT Delhi" while bulk rejected it. Categories now fail open to the canonical level, with scoped token matching retaining lineage on match. `tests/e2e/ram-2026-08-14-prod.spec.ts:286,352` PASSED on `6db34b64`. |
| BUG-003 | Valid, reported one layer off | `Properly fixed` | Duplicates were already excluded from creation; the defect was classifying them `invalid`. New `duplicate` row status is skipped and excluded from `validation_error_count`/`failed_count`, first-occurrence-wins so the original still imports. `tests/e2e/ram-2026-08-14-prod.spec.ts:409` PASSED on `6db34b64`. |
| BUG-004 | Valid in part | `Properly fixed` | Header aliases accepted a bare name column while resolution was email-only. Owner/lawyer now resolve by unique full name too; ambiguous names rejected, not guessed. `tests/e2e/ram-2026-08-14-prod.spec.ts:467` PASSED on `6db34b64`. |
| ADJ-TEAM-SCOPING-2026-08-14 | Not a defect | n/a | "Matter owner must belong to the assigned team" also fires on manual creation (`services/matters.py:1376`). It is a scoping control; only the message was made actionable. Deliberately not weakened. |
| ADJ-DEPLOY-COLLISION-2026-08-14 | Valid release-process defect (self-inflicted) | `Properly fixed` | Deploying migration-bearing `6db34b64` from an unmerged branch applied `20260814_0001` to production and failed the concurrent `f24d5aff` migrate job (`caseops-migrate-job-2kg2t`) with `Can't locate revision identified by '20260814_0001'`. Resolved by merging PR #222 so the revision rejoins the chain. `alembic_version` was never hand-edited. |

Why this case reopened: the 2026-08-11 prevention rule 5 specified strictness
in one direction only and was implemented as a three-family allowlist, making
bulk import stricter than the manual path it was meant to match. That rule is
now annotated as superseded in place. Two structural guards close the class:
`test_bulk_import_is_never_stricter_than_manual_creation` and
`test_every_forum_the_template_offers_can_actually_be_imported`.

## CaseOps BUG-007..009 - Ram 2026-09-04 providers and Bare Acts

### Alias administration discovery follow-up on 2026-09-05

The final evidence audit found that the committed forum-alias administration
spec was absent from the app config inherited by Docker acceptance. Earlier
green runs prove ordinary alias resolution, not administration CRUD. Explicit
discovery exposed an invalid reserved-domain fixture email before the browser
could reach the feature. The correction aligns the host and isolated Docker
founder identity, uses the configured browser base URL, and adds mobile
deactivation/reload plus ordinary-owner API/UI denial. A contract regression
protects discovery and Docker fixture propagation. Synthetic global catalog
writes are loopback-only; production must not acquire invented legal aliases
for test convenience. Existing API coverage independently checks audit events.
Verdict: `Inconclusive` until the corrected dated test and complete clean Docker
inventory pass. Final release evidence must distinguish local admin CRUD from
production resolution using existing reviewed catalog data.

The executed journey also found a real mobile overflow: an absolute accessible
Actions heading escaped its table's clipping ancestor (914 px document width
at a 360 px viewport). Positioning the scroller restored 360 px in a direct
Docker browser experiment. The permanent regression preserves the column's
accessible name and checks six viewport/breakpoint widths. This layout fix
remains below production closure until the exact release is verified.

Final local acceptance passed at fingerprint
`f80dc83d2c7d031ba73c91abf6356eaea01121b95806fe88ecf7f7929dff1256`:
120 PostgreSQL tests, 190 desktop journeys, four mobile journeys, 825 web unit
tests, and 67 deployment contracts. Five explicit local provider/release skips
are excluded from pass counts. Both alias-admin journeys passed, including all
six viewport widths. This append is documentation only. Production curator
CRUD is not inferred from local synthetic aliases or ordinary production
resolution; exact-main CI, deployment and production verification still gate
the final release.

### Recurring verification follow-up on 2026-09-05

Scheduled production run `33941782162` passed 108 tests but failed two private
QA journeys after the first release run had correctly disposed their shared
canary. This is a valid verification-lifecycle defect. The follow-up uses the
persistent Intelligent Review target and adds affirmative retained-revocation
proof for later runs. The initial release still exercises the complete private
answer-and-dispose workflow. Clean Docker fingerprint
`22566e7821eeecfa6cefef122a3ec2399999fca5abaf8b838329cdbcd6295441`
passed 120 PostgreSQL tests, 188 desktop journeys and four mobile journeys,
with five explicit provider/release skips. Retained revocation ran twice through
the real local endpoints. Both repaired production journeys then passed against
serving release `c0d3874e55ba00d35cf498f6eb9c9393f2e404b0`, without reopening
the terminal fixture. All 11 browser-workflow contract tests also passed.
This evidence-only addition changes no tested runtime or browser input.
Verdict remains `Inconclusive` until final PR/main CI and exact-release first-run
plus repeated-run deployment proof pass; the final release record must name both.

Source workbook: `C:\Users\mishr\Downloads\CaseOps_Bugs_Ram04Sep2026.xlsx`.
Enhancement source:
`C:\Users\mishr\Downloads\CaseOps_AI_Bulk_Upload04_Sep2026.docx`.

The populated Bug Sheet contains three authoritative rows. Its Summary tab says
four bugs with two High and two Medium; that copied summary is stale and must
not be used as the issue count.

| ID | Classification | Current verdict | Candidate correction |
| --- | --- | --- | --- |
| BUG-007 | Valid paid-provider access/accounting bug | `Properly fixed` | eCourts human search, refresh, scheduled refresh, and source download use tenant/provider budget reservations and provider-keyed billing. Exact-release production proved readiness, the explicit automation boundary, provider contribution versus shared-account spend, and unchanged spend after blocked automation calls. |
| BUG-008 | Valid Bare Act detail/coverage bug | `Partially fixed` | Every catalogued section now opens a truthful detail and Act-source surface, and verified provisions remain selectable. Exact official section text is still unavailable for unverified catalog rows; completing that governed source-verification data is not honestly a closed content-completeness claim. |
| BUG-009 | Valid paid-provider access/accounting bug | `Properly fixed` | Licensed Indian Kanoon human retrieval uses the same shared account budget and billing report. Exact-release production proved provider readiness and balance reads without an external probe, blocked automation transport, and unchanged provider and account spend. |
| ENH-FORUM-2026-09-04 | Valid court hierarchy and bulk-upload enhancement | `Partially fixed` | Manual and bulk flows now share reviewed aliases and contextual ambiguity handling for the supplied Delhi examples. All-India reviewed alias completeness remains open and is not replaced by guessed parser mappings. |
| ADJ-LIFECYCLE-2026-09-04 | Reported matter reopening risk plus valid adjacent disposal defect | `Properly fixed; no unauthorized reopen reproduced` | Production persisted disposal/reopen state and audit events prove that only the lifecycle endpoint performs `Disposed -> Intake`. The real adjacent defect was a disposal rollback during concurrent failed-shadow cleanup; generation-scoped projection mutation and the PostgreSQL race regression now prevent it. |

Required closure evidence:

- one fresh local Docker run covering migration, PostgreSQL/index checks, API,
  web, and the registered dated browser journey;
- exact-main CI, security, and production deployment;
- production nonbillable provider checks proving unchanged spend before/after;
- production verification of both named companies' two active unlimited policy
  rows; and
- persisted lifecycle state plus audit evidence, not inference from UI labels.

Follow-up release evidence on 2026-09-05:

- deployed candidate `7734ec35` passed canonical CI, security, provider-policy,
  live-provider, and persisted lifecycle audits, but exact-release production
  workflow `33923480806` remained red and therefore did not close these rows;
- the production Matter-disposal 500 was a valid adjacent defect: concurrent
  failed-shadow cleanup deleted a shadow projection already loaded by the
  lifecycle ORM session, and the resulting `StaleDataError` rolled back the
  authoritative disposal;
- the correction limits ordinary event mutation to the event's captured active
  generation, retains all-generation tenant disposition as a set-based wipe,
  fences shadows by epoch, and reconciles ambiguous mutation response loss
  without replay; and
- clean local Docker validation passed on source fingerprint
  `7711f0f2478379a69f0b48b0cbd3615bbe5bdcd9c23b5127ade88cae1ffca370`:
  120 PostgreSQL/pgvector tests, 186 desktop Playwright tests, and four mobile
  Playwright tests passed; five provider/release-gated tests were intentionally
  skipped. The complete network-independent API inventory also passed 3,923
  tests across 13 disjoint file shards with 147 explicit environment-gated
  skips, and all 824 web unit tests passed. Current exact-main CI,
  redeployment, production Playwright, and two quiescent private-projection
  maintenance cadences remain required.

Final closure evidence on 2026-09-05:

- PR #454 passed all required checks and merged as
  `c0d3874e55ba00d35cf498f6eb9c9393f2e404b0`; fresh push CI run
  `33932463982` completed with 19 successful jobs, while Security
  `33932463979` and CodeQL `33932463969` also passed;
- the canonical deploy built immutable API digest
  `sha256:2d48717660938c7e7cf17e4ce093bde10f942a549a8564a461765a7fac9f8469`,
  applied migration execution `caseops-migrate-job-5rbs6`, passed index-health
  execution `caseops-db-index-health-npz9x`, and routed API revision
  `caseops-api-00442-n4p` plus web revision `caseops-web-00419-r76` at 100%
  latest-only traffic;
- exact-release production workflow `33934998564` passed 110 canonical browser
  journeys, the dedicated cost acceptance, and two notice journeys. It included
  persisted lifecycle/audit reads, the Matter disposal path, statute trust,
  provider readiness, and foreign-associate response reconciliation;
- the separately opted-in no-paid-provider production spec passed against the
  supplied test tenant. It compared provider contribution and shared-account
  budget spend independently and proved both stayed unchanged after eCourts and
  Indian Kanoon automation calls were rejected before transport;
- read-only execution `caseops-provider-policy-audit-c0d3874-qs5mf` proved four
  active unlimited rows: both providers for GBA Law Office and both providers
  for Pinelabs Pvt. Ltd. The disposable audit job was deleted afterward; and
- quiescent maintenance execution
  `caseops-private-projection-maintenance-hjblt` rebuilt the alerted tenant with
  zero blockers and `release_blocked=false`. Execution
  `caseops-private-projection-maintenance-n8chm` and resumed scheduler executions
  `j2q6v` and `nc7fr` were clean steady-state cadences with `rebuild_count=0`,
  no pending or failed events, and `release_blocked=false` for all four tenants.

## CaseOps ECOURTS-RESP-001 - eCourtsIndia success rendered as stale data (2026-09-15)

Report: wherever CaseOps calls eCourtsIndia (reference route
`/api/partner/case/DLND020389022025`), the provider succeeds but the UI keeps
showing old case data.

Reproduction against serving release `f4f39eb257fb17b12a103e17939de72debdfd71d`:

- production logs on 2026-09-15 03:24-03:43 UTC show the provider returning
  `HTTP/1.1 200 OK` (and `404`) while CaseOps answered
  `POST /api/case-tracking/bookmarks/{id}/refresh` and
  `POST /api/case-tracking/search` with `502` in under 0.7 s; later refreshes
  returned `429` because the failure was stored as transient `provider_error`;
- the live provider now sends `Content-Encoding: br`/`gzip` behind Cloudflare
  when the client advertises it (httpx does by default);
- the adapter streamed and decoded the body, then rebuilt an `httpx.Response`
  that still carried `Content-Encoding`, so httpx decoded plain JSON a second
  time and raised `DecodingError`. The unmodified adapter reproduced this
  against the live, free refresh-status endpoint; the fixed adapter decoded it.
  The real case payload for the reference CNR parses correctly once decoded.

Root cause and scope: one buffering defect in
`apps/api/src/caseops_api/services/case_tracking_providers.py` shared by case
detail, search, manual refresh, scheduled bulk refresh/status and source
download. Every eCourts-backed surface (Case Tracking search/refresh, matter
auto-link, scheduled next-hearing sync, source download) was affected.
Adjacent UI defect: the Case Tracking page never rendered a failed refresh and
did not reload the bookmark after failure, so the row silently kept stale data
and an enabled Refresh button.

Correction:

- buffered provider responses drop `Content-Encoding`, `Content-Length` and
  `Transfer-Encoding` after decoding, for both JSON and source downloads;
- the Case Tracking page shows refresh and bookmark-update errors and reloads
  case-tracking data after a failed refresh;
- the Docker acceptance eCourts emulator now gzip-compresses for clients that
  accept it, so local acceptance exercises the live CDN contract.

Regression evidence:

- `apps/api/tests/test_20260915_ecourts_compressed_responses.py`: gzip, deflate
  and zstd detail/search/404, scheduled bulk refresh, source download, emulator
  compression, and a route-level refresh that replaces stale bookmark data. All
  8 original tests failed on the unmodified adapter (refresh returned the exact
  production 502 body) and pass with the fix;
- `apps/web/app/app/case-tracking/page.test.tsx`: failed refresh is shown and
  the bookmark reloads; fails without the page change, passes with it.

Release evidence on 2026-09-15:

- PR #463 merged as `3c23288380bbe9d9d8133ebabbd73e21685428da`; its tree is
  identical to Docker-certified candidate `da39d1f6` (tree `6ba00a0e`). CI on
  `da39d1f6` passed 33 checks after one rerun of an unrelated private-retrieval
  timing assertion that passed 3/3 locally;
- `scripts/verify-docker.ps1` printed `PASS da39d1f6`: 388 PostgreSQL tests,
  191 and 187 desktop journeys and 4 mobile journeys, with 6 explicit
  production-identity or Pine Labs provider skips;
- `scripts/deploy-prod.sh` routed API revision `caseops-api-00453-xk8` and web
  revision `caseops-web-00430-5pn` at 100% on `3c23288`, completed the migrate
  job and index-health execution `caseops-db-index-health-gnqmh`;
- the exact deployed API image
  `sha256:d25343471bc9a56e751cc0f2cbf391b29268a9309a60d46e2f8fe413a3faa51a`
  (revision label `3c23288`) decoded a live gzip reply from the free
  eCourtsIndia refresh-status endpoint; the previous source failed the same
  probe with `DecodingError`;
- exact-release prod verification run `34947405170` succeeded with 261 passed,
  0 failed and 7 pre-existing data/capability skips, including provider
  freshness, tracked-case source evidence at 360 px, transient case-tracking
  recovery and zero-spend automation. The first dispatched run `34942342996`
  was cancelled at its 55-minute limit after intermittent BUG-010 timeouts at
  two viewports (the 768 px variant passed); it is not counted as evidence.

Production end-user evidence on 2026-09-20, release `3c23288` serving since
2026-09-15 07:31 UTC:

- zero `502` responses on any `/api/case-tracking/*` route in five days. The
  reported symptom is gone from production;
- provider transport in the API service logged 65 x `200`, 10 x `404` and
  2 x `500`; the `200` bodies are compressed and now decode once;
- real browser users (non-automation source addresses) ran 37 manual refreshes:
  13 x `200` across six bookmarks, 2 x `404`, and 22 x `409` across eighteen
  bookmarks. One bookmark returned both, so the failure is per tracked case,
  not global;
- the scheduled 18:00 Asia/Kolkata poll job ran its five-minute cadence with
  `exit(0)` and no warning or error output.

Verdict for the decoding defect: `Properly fixed`. Provider success now reaches
the tenant instead of failing closed, proven by the deployed-image live probe,
the exact-release production suite, and five days of production traffic with no
`502`.

Verdict for the reported user workflow: `Partially fixed`. A distinct failure is
now visible for the same user action. On 2026-09-19 17:41 UTC two refreshes on
separate bookmarks each logged a provider `200 OK` followed by CaseOps `409`,
and eighteen bookmarks are in that state. A `409` on this route after transport
comes only from `ambiguous_match`, `concurrent_refresh` or
`match_validation_failed`, so the identity verification in
`_verified_sync_snapshot_identity` or the linked-Matter recheck in
`apply_snapshot` is rejecting a provider record the tenant expects to accept.
That guard exists to stop one case's hearing date being written onto another
matter, so it must not be loosened blindly. The 2026-09-03 registration-versus
filing-number correction is the nearest known cause family.

Next step: read the exact `response_class` and `last_error` for one affected
tracked case (both are already returned by `GET /api/case-tracking/bookmarks`
and rendered on the page after the error-surfacing change), then reproduce that
exact identity shape in a dated regression before changing any matching rule.
Do not close this row while eighteen bookmarks cannot refresh.
# 2026-09-24 — Ram workbook and lifecycle checkpoint

The 22 populated BUG-010..BUG-031 rows plus two DOCX proposals are reconciled
in `docs/bugfix-ram24sep-2026.md` and the sanitized workbook
`C:/Users/mishr/Downloads/CaseOps_Bug_Fix_Summary_2026-09-24.xlsx`. Candidate
`86886a5f` is local-only and production remains **NO-GO**. Docker evidence is
388 PostgreSQL tests passed and a separate focused Playwright run 2/2; the full
Docker harness did not pass as one invocation, and production exact-SHA browser
verification is absent. No reported Matter reopening is established without
its persisted lifecycle version and ordered audit events. Do not interpret a
hearing-date update or private-projection maintenance blocker as a lifecycle
transition. See the dated report for row-level verdicts, failed-run history,
remaining eCourts/DOCX scope, and root-cause learnings.

## 2026-09-25 — legacy hearing release-bound incident

PR #470 merged as `9835f11e` after complete Docker acceptance (389 PostgreSQL,
both desktop shards and mobile) and clean CI. The exact-image production deploy
stopped before routing at `caseops-backfill-next-hearings-ptgdk`: the 500-row
per-tenant cap was derived from a 52-row fixture, while one production tenant
had about 1,073 eligible legacy dates. The first 500 committed and the job
failed closed. A read-only diagnostic measured 940 remaining across three
tenants (573, 363, 4); no provider was called. Both schedulers were resumed
after the failed release, and serving API/web remained at the older revision.
The follow-up candidate preflights the shared eligibility predicate before any
new writes, requires a zero-remaining postflight after every tenant (including
a short SKIP LOCKED page), allows 2,500 per tenant and 10,000 release-wide,
gives the bounded job 30 minutes, and adds a 1,200-row PostgreSQL replay
regression. These are
candidate changes only until complete Docker, clean CI, canonical-main merge,
exact-image deploy, and production Playwright all pass. The partial backfill is
not a deployment claim or an end-user fix verdict.

An independent review of `57e7ee38` stopped the release despite its 390/390
PostgreSQL pass: the legacy selector ignored terminal same-date hearings while
the shared helper could rewrite one to `scheduled`; a short page could also
mask later writes, and membership-based enumeration could miss an active firm.
The candidate now excludes every existing same-date hearing from backfill,
preserves terminal rows during unchanged-date repair, uses active company IDs,
bounds actual writes, and runs a final cross-tenant recount. PostgreSQL tests
cover production volume, terminal statuses, a memberless active company and a
real new-date schedule; unit tests cover live-growth boundaries. The earlier
Docker browser shard was intentionally interrupted, not accepted. Full Docker
and CI must be rerun on the changed commit before merger or deployment.

## 2026-09-25 — BUG-006 / ENH-007 bulk update production history

`tests/e2e/ram-2026-09-21-bugfixes.spec.ts` (BUG-006 DOCX / ENH-007 bulk update)
passed in local Docker but failed on `tester-prod-chromium`. Two separate
causes, classified from the retained Playwright snapshot and Cloud Logging:

- **Release `91719e47`, run `36091367446`, line 217 (no apply toast).**
  `POST /api/matters/bulk-update/apply` and `GET .../history` returned 500 on
  `caseops-api-00463-2qp` (04:16:16 UTC): `UndefinedColumn
  matter_bulk_update_operations.row_results_json`. Revision `20260924_0001` had
  reached production before the column was added to it. Repaired by
  `20260925_0001_bulk_update_row_results_repair` (PR #475); apply and history
  have returned 200 since `caseops-api-00464-9wd`. Schema drift, now closed.
- **Release `65a9c5b0`, run `36112912771`, line 225 (row results missing).**
  Not a missing row payload. The failure snapshot shows two
  `matter-bulk-update.csv` operations in the persistent QA tenant: this run's
  (08:53:51, `BULK-UPDATE-CASEOPS-03B0EA45`) and a retained one from 07:49:13
  (`BULK-UPDATE-CASEOPS-CC8B10B4`). The spec asserted the filename cell before
  the post-apply history refresh arrived, so only the retained row matched.
  `.first()` then expanded the retained operation's results; the new row
  appeared above it afterwards. Docker never reproduced this because every
  local run bootstraps a fresh tenant with no history.

Adjacent defects fixed in the same change: operations that share a filename had
identical accessible action names (`View results for <file>`), and a slower
initial history read could overwrite the history fetched after an apply,
dropping the just-applied operation from the table (reproduced in a unit probe
against the unfixed page: 2 rows → 1). The page now applies only the most
recently issued history read, labels each action with its upload time, and
marks the row matching the apply response as `This upload` (`aria-current`).

Regression coverage: PR #478 independently gave each run a unique upload
filename, so other runs' retained history cannot collide. This change keeps that
per-run filename and seeds a retained operation with the same name through the
public API before the browser journey, in every environment. The spec then
follows the exact `operation_id` from the apply response, asserting that row's
two results, that the retained row stays collapsed, and the per-operation
download filename. Action labels include the operation ID, so two same-name
uploads in one displayed second stay distinguishable. `page.test.tsx` adds the
production-shape unit case. No assertion was relaxed; filename- and
position-based selection was replaced by identity.

Evidence, 2026-09-26:

- PR #479 (head `6d93d993`) was merged to `main` as `61de35a4`. Full Docker
  acceptance on `6d93d993` returned `PASS`: 396 PostgreSQL tests passed, and
  Playwright passed 202 + 196 desktop (1 + 7 skipped) and 4 mobile.
  `ram-2026-09-21-bugfixes.spec.ts:129` passed in `app-chromium`. The skips are
  one provider-gated payment link and seven assertions that apply only to the
  exact production release.
- Two earlier Docker attempts are retained as incomplete. Attempt 1 failed
  before any test when PostgreSQL missed its healthcheck while another
  acceptance stack was loading the host. Attempt 2 was stopped during the image
  build.
- A Docker replay of the pre-fix spec against the unfixed revision was not run.
  The original defect is evidenced by the production snapshot of run
  `36112912771` and by the unit probe against the unfixed page.
- Release `b1ffd1c7` (API `caseops-api-00467-dw6`, web `caseops-web-00444-dxr`)
  contains `61de35a4`. Exact-release prod-verify dispatch `36175978724`, job
  "Prod Playwright (tester)", passed
  `tests/e2e/ram-2026-09-21-bugfixes.spec.ts:129` in `tester-prod-chromium` on
  its first attempt (27.3 s, no retry). The job totalled 94 passed and 5
  skipped; the skips are the standing BUG-012 and 2026-09-24 production items.

Verdict: **Properly fixed**, proven by
`tests/e2e/ram-2026-09-21-bugfixes.spec.ts:129` passing on release `b1ffd1c7`
in prod-verify run `36175978724`.

## 2026-09-26 — Ram workbook (IV): BUG-032, BUG-033, BUG-034

Source `CaseOps_ai_Bugs(lV).xlsx`, three populated rows, all valid. Root-cause
report: `docs/bugfix-ram26sep-2026.md`. Permanent rules: `AGENTS.md`
(2026-09-26 entries). No credentials are reproduced in the repository.

- **BUG-032 (High):** Case Tracking called a Matter's own eCourts case "Does not
  match this Matter". Two identity policies existed for one decision: the manual
  search/resolve/link matcher rejected a CNR-identical case on free-text court or
  party wording, while refresh, polling and next-hearing sync accepted it on its
  CNR. Every path now calls `identity_matches`; the signed selection carries the
  provider's published matching identity; results list visible Matters that
  already record the CNR, and the page shows "Linked to this Matter" / "Open
  matter". Review additions: a CNR-less Matter must carry a typed case number
  before it can be linked manually (registries reuse numbers across case types),
  and the existing-Matter SQL key drops every non-alphanumeric character.
- **BUG-033 (Medium):** cause list PDF text overlapped columns. Fixed-width
  single-line fpdf2 cells summed to 199 mm on a 190 mm page, nothing wrapped,
  values were cut at 32 characters, and a non-Latin title raised
  `UnicodeEncodeError`. New `services/pdf_layout.py` (wrapping table, wrapped
  pairs, safe font class); landscape A4 with a Date column and "Page N of M".
  Audit found and fixed the same defects in the matter invoice (unwrapped line
  items; a `multi_cell` that drew the Matter line off the page). Guards reject a
  bare `FPDF` or a `multi_cell` without `new_x`.
- **BUG-034 (Medium), reopened:** Tasks & Deadlines fields collapsed. The
  2026-09-24 change used a viewport breakpoint with `minmax(0,1fr)`; at xl the
  two cards share a row and the title column shrank to about 20 px; its proof
  measured a 600 px viewport where the defect cannot occur. Forms are now sized
  by their card with container queries. A product-wide form-layout guard sweeps
  every page in the product's own navigation and every Matter tab at four widths;
  its first run found the portal invite form 397 px wide on a 390 px phone
  (fixed on the form and with a base rule `select { max-width: 100% }`).

Evidence to date (PR #487):

- Unfixed-commit reproduction in a checkout of `dd07291e`: the six identity
  tests and both cause-list layout tests failed for the reported reasons
  (missing link token for a CNR-identical case; glyphs crossing column borders;
  `UnicodeEncodeError`).
- Fixed: identity 7/7 and PDF layout 9/9 on SQLite; on Docker PostgreSQL the
  hearing-matching races 24/24, access reviews 18/18 and identity 7/7. A first
  link recheck that was stricter than search broke 16 PostgreSQL races and was
  removed before merge. Web typecheck, e2e typecheck, case-tracking and admin
  page tests, 12/12 contract validators, OpenAPI client regenerated and matching.
- Playwright against the Docker stack: the BUG-032/033/034 journeys pass; the
  layout sweep passes at 1280/1440/1920 px and, on the pre-fix image, flags only
  the portal invite form at 390 px. Full Docker acceptance on `f10faba8`: the
  PostgreSQL suite passed 403/403; desktop shard 1 failed one 2026-05-30
  case-tracking journey whose search mock omits the new optional
  `existing_matters` field and crashed the page. The row now tolerates the
  omission; the run is repeated on the corrected commit.
- Full Docker acceptance on the final commit `1a5ab9d4`: PostgreSQL 403/403;
  app-chromium 208 passed/1 skipped and 197 passed/7 skipped (standing
  provider-gated and exact-production-release skips); app-mobile 4/4; the dated
  spec 7/7, repeated signed in as the tester-supplied account recreated in local
  Docker with its password supplied only through the process environment.
- PR #487 merged to `main` as `2febd211`; CodeQL reports 0 open alerts on
  `main`. Deployed 2026-09-27: API `caseops-api-00470-msx`, web
  `caseops-web-00447-8sw`, both reporting `2febd211`.

Production run 1, 2026-09-27 (run 36276564868 on `2febd211`): **failed**, two
tester tests. Analysis in `docs/bugfix-ram26sep-2026.md` ("Production run 1").
Neither was a product regression: the BUG-032 production branch asserted the
blocked-provider body as `detail.code` (the API puts `code` at the top level;
the branch had never executed before release), and the 2026-09-24 QA journey's
fixture `WP(C) <hex>/2026` parsed only when its hex slice ended in a digit
(62.5% of runs; `public_number` was identical on both releases). Fixes: shared
`expectPaidProviderBlocked` helper plus a pytest pinning the exact request and
body; registry-shaped fixture; and, product-wide, `identity_gap` so search,
resolve and link tell the user which of invalid CNR, missing identifiers,
unreadable case number or missing case type to correct, with the recorded value,
and a parser that reads `No.`/`of`/hyphen spellings of one case identity while
rejecting compound entries. Review of that change (P1) found automatic linking,
the scheduled backfill and the refresh/polling of automatic links still accepted
a bare number; a reproduction on `452ae52d` re-pointed a `WP(C) 6209/2019`
Matter to the provider's only `CRL.A. 6209/2019` result and wrote its hearing
date. Every path that establishes or keeps a case from a Matter's identity now
calls `identity_gap` before any provider spend; existing bare-number automatic
links stop refreshing with the case-type reason (recorded contract change). New
tests: `test_20260927_case_identity_readability.py` (49 cases; the automatic-path
regressions fail on the pre-fix commit), its PostgreSQL wrapper (9 cases) and the dated journey "a Matter that
cannot be matched is told exactly what to record". Maintenance cadence remained
paused until the green production run 3 recorded below.

PR #488 merged to `main` as `1c617a31` after full Docker acceptance on
`6f04de37` (PostgreSQL 412/412 including 9 new PostgreSQL proofs; app-chromium
208 passed/1 skipped and 198 passed/7 skipped; app-mobile 4/4) and the dated spec
8/8 as the tester-supplied account. Deployed 2026-09-27: API
`caseops-api-00471-n4q`, web `caseops-web-00448-rbl`, both reporting `1c617a31`.

Production run 2, 2026-09-27 (run 36291638337 on `1c617a31`): **failed**, two
tester tests; legacy and supporting shards passed. With `--retries=0` against the
serving release, the reported rows passed: BUG-034 (`:125`), BUG-033 (`:161`) and
BUG-032 (`:225`), and the 2026-09-24 QA journey passed with its corrected fixture.

- The new identity-gap journey (`:286`) failed on its own fixture: it created a
  Matter with the fixed number `6209/2019`, the production tenant already held
  that number, and the duplicate-case rule counts disposed Matters, so cleanup
  never frees a number. BUG-033's journey drew from 9,000 values and would
  collide the same way as runs accumulate, and the Docker-only BUG-032 journey
  (fixed emulator CNR) reused one case number, which failed its second pass as
  the tester-supplied account. All three now use clock-plus-serial registry
  numbers (a CNR still decides the BUG-032 case); the unreadable entry is
  unreadable by construction. The pre-fix journey was reproduced failing with
  the same 409 on its second pass in one retained local tenant; the fixed
  journeys pass twice there and twice more as the tester-supplied account in a
  Docker tenant already holding every earlier run's Matters.
- `iplf-063b-intelligent-review-2026-08-28-prod.spec.ts:140` failed because
  `GET /api/research/reviews?limit=50` took 32.4 s. Cloud Run logs show a new API
  instance starting at that moment (ClamAV sidecar ready after 8 startup-probe
  attempts, application ready about 26 s after the request): on the
  concurrency-one service with four warm instances, the page's concurrent
  requests and CORS preflights exceeded warm capacity and the list request
  waited for the cold instance. The same endpoint took 39 s on 2026-09-25 and
  normally takes 1.5-4 s (an N+1 manifest check per review). Unrelated to the
  three reported rows; recorded as a separate capacity finding, not retried away.

PR #489 merged to `main` as `328761c5` after full Docker acceptance on
`3ca13371` (PostgreSQL 412/412; app-chromium 208 passed/1 skipped and 198
passed/7 skipped; app-mobile 4/4; the dated spec in full) and the four bug
journeys passed twice as the tester-supplied account in a Docker tenant already
holding every earlier run's Matters.

Production run 3, 2026-09-27 (run 36301223622 on `328761c54ffc9d48522aae2fe3e2865086e5ed57`): **passed**.

- `scripts/deploy-prod.sh 328761c5` from a detached worktree of `origin/main`
  (preflight: head = merge commit, no local changes, no ongoing builds, no
  active production verification): images built, migrations applied,
  exact-image legacy hearing materialization and catalog seeds executed,
  latest-only traffic routed to API revision `caseops-api-00472-5p5` and web revision
  `caseops-web-00449-lqt`. `/api/build` and `/api/release-identity` report `328761c54ffc9d48522aae2fe3e2865086e5ed57`.
- `prod-verify.yml` with `expected_release_sha` = the release succeeded in every
  shard (tester, legacy, supporting, patent-statute). The tester project ran
  with `--retries=0` against the serving release (98 passed, 9
  skipped by design): `ram-2026-09-26-bugs.spec.ts` BUG-034 (`:134`), BUG-033
  (`:170`), BUG-032 (`:234`) and the identity-gap journey (`:298`) passed; the
  layout sweep is a local Docker acceptance test and is skipped in production by
  design. The 2026-09-24 QA-owned matter journey passed. The QA tenant sends the
  no-paid-provider marker, so the BUG-032 production journey asserts the 409
  `paid_provider_blocked_for_test` rejection, not a provider search.
- Private-projection maintenance re-certified after the release-owned QA
  mutations: execution `caseops-private-projection-maintenance-pvwnm` converged and execution `caseops-private-projection-maintenance-wsksk` was a clean
  no-rebuild cadence; the maintenance scheduler was resumed on the exact API
  image for release `328761c5` (`--qa-run-id 36301223622`).

Verdicts:

- **BUG-032: Properly fixed.** Search, resolve, link, automatic linking and
  backfill, refresh, polling and next-hearing sync share one identity decision,
  proven on SQLite and PostgreSQL, including the automatic-path regressions that
  fail on the pre-fix commit, and the browser journey passed in Docker on the
  exact image and repeatedly as the tester-supplied account. Because automated
  production runs may not spend provider credits, the reported search was then
  observed directly on the deployed release on 2026-09-27, 13:30-13:32 UTC, in a
  browser session the owner signed in as the tester (`test-legal`), with the
  exact reported input. `/api/release-identity` reported `328761c5`
  (`caseops-web-00449-lqt`) and `/api/build` `caseops-api-00472-5p5`.
  - Inside Matter 5695 ("SATISH KUMAR MEHANI VS PUNJAB NATIONAL BANK", CNR
    `DLHC010317282019`, court "Delhi High Court"), a search of the CNR returned
    "Satish Kumar Mehani v Punjab National Bank & ORS. / DLHC / Pending / AFTER
    NOTICE MISC. MATTERS / Next hearing: 2026-12-01" with **Link to Matter**; the
    page contained no "Does not match this Matter", although the provider's
    court and party wording differ from the Matter's.
  - Outside the Matter, the same search showed "Existing matter: 5695 - SATISH
    KUMAR MEHANI VS PUNJAB NATIONAL BANK" with **Open matter**, which opened
    `/app/matters/02b4a35b-55c8-478b-b6ea-f1f5f9071412`.
  - The API request log records both searches: `POST /api/case-tracking/search`
    200 at 13:30:53 and 13:31:44 UTC on `caseops-api-00472-5p5`. The Matter was
    not linked during the check, so no tester data changed.
  - How the proof is split, deliberately: `AGENTS.md` forbids automated suites
    from making credit-bearing provider calls and establishes provider-paid
    operation through authenticated human use, so no committed production test
    can repeat this paid search. Repeatable regression coverage runs on every
    release instead: the identity suite on SQLite and PostgreSQL with the
    reported wording, the Docker browser journey on the exact image, and the
    production no-paid gate. This recorded human-use observation is the
    deployed-release confirmation of the paid path.
- **BUG-033: Properly fixed.** Glyph-position assertions and the pdf.js browser
  check show every value inside its own column on the deployed release.
- **BUG-034: Properly fixed.** Container-query sizing verified at seven widths
  from 390 to 1920 px, including the xl split layout where the 2026-09-24 fix
  had collapsed; the product-wide form-layout sweep is retained in Docker
  acceptance.
- Not claimed: the Intelligent Review cold-start latency recorded under
  production run 2 is a separate capacity defect with its own task.

## 2026-09-28 — Docker acceptance ran another checkout's browser suite

Docker acceptance for PR #501 was started as
`powershell.exe -File C:\Users\mishr\caseops-acceptance\docker-c4eec853\scripts\verify-docker.ps1`
from a different, older CaseOps checkout
(`C:\Projects\CaseOps\caseops\.claude\worktrees\trusting-clarke-7b3987`, `328761c5`).
The images, the stack and the complete PostgreSQL + pgvector suite came from
`c4eec853`. Every later step that resolved paths from the working directory
used the older checkout instead:

- `npm ci` reinstalled that checkout's `node_modules`, and `npm run typecheck:e2e`
  type-checked its specs.
- `npx playwright test --config playwright.docker.config.ts` loaded its config,
  specs and support helpers.
- Its helpers imported that checkout's unsynced venv
  (`ModuleNotFoundError: No module named 'sqlalchemy'`): 63 failed and 145 passed.
- `test-results` was written into that checkout.

The run failed, so nothing was certified. Had the older specs passed, the
harness would have printed `[docker-acceptance] PASS c4eec853...` for browser
evidence from another source: the candidate-source guard fingerprints only
`$RepoRoot`. The failed log and its `test-results` are retained with the run's
evidence. #501 was re-certified from inside its own acceptance worktree.

Fix (`scripts/verify-docker.ps1`):

- **Working directory:** the harness enters `$RepoRoot` before its first native
  step and leaves it in the final `finally`. That covers npm, uv, Python and
  Compose. The API proxy also starts with `-WorkingDirectory $RepoRoot`.
- **Playwright entry point:** Playwright runs only through
  `Invoke-CandidatePlaywright`, which uses the candidate's installed CLI
  (`node_modules/@playwright/test/cli.js`) with an absolute `--config`, from
  `$RepoRoot`. It never resolves through `npx`, which follows the working
  directory and can fetch an unpinned copy.
- **Suite preflight:** before the Docker stack is built,
  `Assert-CandidatePlaywrightSuite` lists the selected suite and retains the
  listing as `playwright-inventory.json`. It fails closed when:
  - the resolved config is not the candidate's;
  - the root or any project test directory lies outside `$RepoRoot`;
  - a listed spec lies outside `$RepoRoot`;
  - the listing has load errors or no specs;
  - the helpers' `CASEOPS_E2E_PYTHON` (now pinned by the harness to the
    candidate venv) lies outside `$RepoRoot`;
  - the candidate's own Playwright is missing.
- **Import check:** the host import check now requires `caseops_api` to load
  from the candidate's `apps/api`.

Verification:

- `tests/docker-acceptance-repo-root-guard.ps1` runs at the start of every
  acceptance run. It executes the harness's own launcher and preflight,
  extracted from its syntax tree, from a foreign directory holding a decoy
  `playwright.docker.config.ts` and a decoy Playwright CLI. It covers 14 cases:
  - the candidate CLI runs from `$RepoRoot` with the absolute config, and the
    caller's location is restored;
  - six listing failures are refused;
  - foreign and missing helper Python are refused;
  - a missing candidate CLI is refused without falling back to the decoy;
  - four path-containment traps are rejected.
- Mutation checks: with the launcher reverted to a relative config and no
  location change, the guard fails with "Playwright ran in ...\foreign". Without
  the resolved-config check, it fails because a foreign config is accepted.
- `apps/api/tests/test_20260928_docker_acceptance_guards.py` executes both
  guards in pytest, so CI runs them too. It fails rather than skips under `CI`
  when PowerShell or Node is missing. Both guards now take their default script
  path in the body: under `-File`, Windows PowerShell leaves `$PSScriptRoot`
  empty while evaluating parameter defaults.
- The existing candidate-source guard still passes its 4 cases.
  `test_deploy_prod_hardening.py` now pins the new launcher structure
  (103 passed, 1 pre-existing POSIX-only skip).

The complete harness at `f0ecd4b9`, which includes main `c6def4b4`, was
deliberately launched from the older checkout (`328761c5`, which holds its own
`playwright.docker.config.ts`). The preflight reported 418 specs from the
candidate's `tests/e2e`, and the run printed
`[docker-acceptance] PASS f0ecd4b9ab3aa8c52ab3f8f6707ae67e9d7cf5e6`:
PostgreSQL 440 passed; browser 208 + 198 + 4 passed, with the 8 by-design
production-only or provider-gated skips. The foreign checkout stayed clean,
with no `test-results` and an unchanged `node_modules`.
# 2026-09-30 BUG-012/014 GBA provider identity checkpoint

- **Verdict:** Not fixed end to end. Production still serves `37d54ec9`;
  the local prevention candidate is not merged or deployed.
- **Reproduction:** candidate `92eb79bf` passed 461 PostgreSQL/pgvector tests
  but its Docker Playwright selection failed the dated case-number and
  combined registration/filing hearing journeys. Only the CNR journey passed;
  three selected tests were locally inapplicable. The source requires a
  provider court code or CNR for safe exact search, while legacy Matters carry
  a human court name but no provider code.
- **Correction under test:** reject the unsafe paid search before transport and
  spend reservation, keep missing-code cases visibly blocked/backlogged, and
  disable their Refresh control. The revised browser journeys must prove the
  visible blocked state and a provider-code-backed search/link/date after
  reload. Do not call this properly fixed until fresh Docker and exact-release
  production Playwright pass.
- **Evidence:** `docs/audits/GBA_PROVIDER_READINESS_2026-09-30.md` and the
  retained Docker acceptance under
  `.tmp/docker-acceptance/b50b6f3fe8344d9393b8456061d079cb/`.
- **Second failed candidate:** `9369d6ae` ran all 461 PostgreSQL identities:
  458 calls passed and three failed because the new code hint obscured the
  existing missing-court/case-type guidance. Browser execution was withheld.
  The corrected precedence and current-Matter-CNR read check passed five
  exact PostgreSQL repros and 136 local adjacent tests; this is not closure.
  Retained run: `.tmp/docker-acceptance/58e620899c764440a37ab558846b8f00/`.
## October 10 Public-Claims Boundary

#515: residual solo/firm/guide universal legal-safety copy is
qualified and visible review limitations are added to dated mobile/desktop
browser acceptance. Reproduced failures retained. Verdict remains Inconclusive
for production until final release replay; see the dated production audit.

Adjacent shared homepage/FAQ, GC rollup and guide pack/recommendation statements
had the same unsupported guarantees. Seven expanded source failures are retained;
the complete 25-case replacement passes. Homepage browser acceptance must open
the drafting tab and safety FAQ, not inspect only default content. Live verdict
remains Inconclusive; no backend legal-safety predicate is weakened.

## October 21 Production Builder Compatibility

- **Scope:** release packaging for the existing API, IP/Calendar and reports
  journeys; no new product capability or provider entitlement.
- **Confirmed defect:** Cloud Build's legacy Docker parser rejects the API's
  inline Python heredoc (`unknown instruction: IMPORT`, build
  `0125c489-c3b8-4002-8d59-3e39158d2692`). Docker Desktop BuildKit acceptance
  did not cover this production parser. R22 stopped before migration/routing.
- **Correction:** copy and execute the unchanged certificate-removal build
  script using legacy-compatible instructions. Keep the compromised-root
  rejection, unrelated-root equality, hostname verification and frozen lock.
- **Regression:** `test_api_image_tls_tools_20261021.py` covers both production
  Dockerfiles and the complete certificate policy; `test_deploy_prod_hardening.py`
  covers inclusion in both API upload contexts. The new parser contract
  reproduced one API failure and one web pass before correction.
- **Verdict:** Inconclusive for production until the corrected candidate passes
  fresh Docker/CI, the real production builder and exact-serving Playwright.
  Full R22 evidence remains retained, not reassigned to the corrected revision.
  See `docs/bugfix-renewal-cte-identity-2026-10-21.md` for the failed release.

October28 installer follow-up: uv0.13.4 already has clean120 roots, but its
separate0.103.14 verifier is affected. The current uv0.13.5 pin uses0.103.16
without replacing Requests/HTTPX roots; Linux image acceptance stays pending.


## October 29 exact-case planner-cost diagnosis and tenant-band candidate

The expected-failing diagnostic on clean 8e78eaef retained the actual same-case
index catalog: the six-column source-proof index is valid, ready, expression-free,
full and eligible, with standard text operator classes and ordering. Audit table
estimates remained -1 rows / 0 pages. All three actual profiles still failed at
162,400 relation / 163,000 provenance work versus the unchanged 820 bound. The
ordinary old index plus sort cost 8.20 at PlanRows=1; the separate sort-disabled
estimate chose the new covering index at 8.29. That estimate did not execute
the query or prove bounded work. No production planner setting is introduced.

The original run remains failed. Its source/runtime, known owned-container
absence and command closures are separate passed components. A separately
timed post-run strict paired output audit retained every one of the 33 full
cleanup records and passed in 0.1993 seconds; it does not repair the original
clock or acceptance. Hash-bound evidence is retained in the task cache under
pg05-index-catalog-diagnostic-06/actual-diagnostic-receipt.json.

Candidate six (subsequently failed as recorded below) used a full six-key lower tuple bound and an
upper bound on company before the ordered single-candidate limit. Together
they select only the trusted tenant without an equality whose stale estimate
collapses the row count; complete exact policy stays outside the barrier.
The two cross-dialect semantic cases now establish three real tenants, sort
them by database order, select the middle owner and reject both lower and
higher foreign audit candidates. Wrong successors, foreign import ownership,
prebuilt-statement freshness and independent direct/page/staged dates remain
required. The original 29 identities / 87 phases and all 820/228, two-body,
64 KiB, query-count and timeout limits remain unchanged. Verdict: Not fixed
until actual ordinary, adverse, generic and full same-source workflows pass.


## October 29 additive type-leading candidate (private, unverified)

The six-key tenant-band candidate also failed all ordinary, adverse and generic
profiles: 162,400 relation / 163,000 provenance work versus820. Its old company
index used derived company lower/upper conditions plus an Incremental Sort;
all 811 tenant audit rows were still inspected per candidate. The sort-disabled
estimate retained that incremental sort, so it did not establish a new-index
choice. The original failed run, all33closures and a separate strict paired
post-run audit remain preserved; no failure is reclassified as acceptance.

Actual catalogs also contain the legacy target_id index. A target-first rewrite
would therefore still permit a target-prefix incremental sort over foreign
same-target history. Candidate07 instead adds revision20261029_0002 with a
full type-leading (target_type,target_id,company_id,ip_docket_id,action,id) index.
Revision0001 and its company-leading index remain unchanged. The query uses
full lower and three-column prefix upper ROW bounds before its one-candidate
limit, then retains the complete exact policy outside. No production planner
setting, ANALYZE waiver, old-index removal or larger work limit is introduced.

The intended complete inventory is38cases/114phases: all original29 identities,
eight new cross-dialect migration cases and one PostgreSQL history-work case.
The new roundtrip starts at named0001, includes a real interrupted concurrent
build/recovery on PostgreSQL, and proves downgrade preserves the old index,
raw rows, catalog and revision. Current-head0002 health and conflicting-name
downgrade refusal remain distinct from that historical boundary.

The work case seeds25,728 foreign same-target audit rows across both tenant
sides, plus12,864 owned NULL-docket and12,864 NULL-target rows and type/source
neighbors. Positive and missing-owned-proof phases each retain every actual
default/adverse/generic plan, original820relation/proof/materialized limits,
64KiB SQL, two-body and query-count assertions. NULL SQL comparison behavior
and B-tree work must be observed; no nullable key is assumed safe by sorting.
The two existing dialect semantics cases additionally retain before/after
prefix neighbors, actual selected-candidate identities, independent direct/page/
staged dates, and NULL/missing source JSON controls. Any unreached later phase
remains unverified. Six separate419+30component windows report aggregate time
separately. Verdict remains Not fixed until those actual workflows pass.


### 2026-10-29 — Source07 focused provenance result and fixture correction

The committed source07 `3b6130a5` passed the original PostgreSQL minimal-page case under default, adverse and actual generic prepared plans: date-query relation work 400 and attributable proof work 800 remained within the unchanged 820 bound; continuation work was 2/4. All five plans per profile, source/runtime stability, known container absence and all 33 owned process closures are retained. This is a scoped original-case pass, not complete release acceptance.

The independent stress case failed before history staging or query acceptance: its second fixed company bootstrap returned 409 instead of 200. Positive/missing-proof phases and their plans were unreached. Both new semantic dialect cases shared that fixture defect and remain unverified. The test-only actor helper now accepts the existing normal-API unique bootstrap for these three multi-actor cases while preserving original callers, cookie clearing, authentication, complete workspace configuration and acknowledgements. The iOS shell companion is regenerated to bind the current helper bytes. Neither correction changes product SQL, indexes, work bounds or the full 38-case/114-phase inventory. Replacement focused/full verification and both native platforms remain pending.

Evidence: `X/pg07-typed-prefix-verification-08/actual-focused-results.json` SHA256 `8ee4aa2920e85571d77ca733ca1197f1d00a6fa98f55c29df1c918039f77a20e`. The stress run and its separate audit01 stale-count refusal are preserved; audit02 reconciles all 34 actual contiguous dispatch/closure pairs under the original audit limits.


### 2026-10-29 — Source08 physical-work gap and reverse-prefix candidate09

Source08 `9505e0ea` completed the corrected stress case (99.090964s; one case, three passed phases, 16 marked HTTP requests), retaining all five plans for each default/adverse/generic profile in both positive and missing-proof phases. Positive Audit access used 1000 shared-hit blocks, while missing-proof access used 244302 despite zero returned/removed Audit rows. The original row-work checks passed (400/800 and 200/200 against 820); that pass does not establish bounded internal index work. Source/runtime/output and all 33 actual owned process groups closed cleanly.

Candidate09 is a minimal unverified reverse seek: one upper comparison over the five complete identity fields, all six index keys descending, LIMIT 1, no lower prefix and no ID sentinel; a source-NULL gate avoids an invalid comparison bound. Complete exact policy and ImportRow primary-key ownership remain outside that barrier. Existing wrong-successor policy denials stay covered, with selected wrong predecessors, lower/higher tenants, nullable histories and duplicate proof IDs added to the same cross-dialect cases. No model, migration or index changes are proposed.

The independent physical oracle counts inclusive Audit relation buffer accesses once, without multiplying counters by loops or charging bitmap children twice. Its fixed 201-seek contract is 16*201+64=3280 accesses: a conservative six-level descent plus metadata/VM, leaf/heap boundaries and slack per seek, with fixed overhead. It is a bounded-fixture contract, not a universal index-height guarantee or a value fitted to the failed measurement. The retained positive1000 baseline must pass and missing244302 baseline must fail. Original820/228 row-work, SQL/body/count/deadline bounds remain unchanged. All38caseIDs/114phases, migration journeys and native acceptance remain pending until actual complete replacement evidence.

Evidence: `X/pg08-fixture-verification-09/actual-stress-results.json` SHA256 `a148175da44fe66b83da264ebd3d943aaf3abadd579ef9fa13d63476a82f0bcc`. Successful fixture teardown normally drops the case database; no cold volume reopening or retained-data claim was made.


### 2026-10-29 — Candidate09 Result-node failure and CASE-bound candidate10

Both source09 `e819b84d` focused runs failed their unchanged supplemental820 work assertion in all three retained positive profiles. The reverse typed IndexOnlyScan was actualBackward and bounded at the relation/physical layer (relation400; MIN600 and stress1000 buffer accesses). The separate source-NULL predicate introduced an attributable Result One-TimeFilter node, adding200 work and raising the complete proof count to1000. That node remains charged; no observer, assertion or bound is relaxed. Stress missing-owned-proof remained unreached. Both source/runtime/cleanup/known-absence checks and separate complete output audits passed (MIN33, stress34 actual command groups).

Candidate10 moves only that existing source-NULL condition into a CASE expression in the first upper-row value. Valid sources retain the identical five-field reverse bound. Missing sources produce a NULL first key, retaining the no-candidate contract without a separate constant WHERE filter. All complete outside-policy, ImportRow primary-key, date, predecessor/successor, foreign-tenant, nullable and duplicate-ID checks remain unchanged. The compile contract now pins the one CASE guard, exact NULL refusal and sole upper comparison. Original820/228 row-work,3280 physical-work,64KiB/two-body/query-count/deadline bounds and all38caseIDs/114phases are unchanged. Actual replacement focused/full and native verification remain unexecuted.

Evidence: `X/pg09-reverse-prefix-verification-10/actual-focused-failure.json` SHA256 `8684f1d0e327f75d4e1861af54e18af8b82915e74c1328046c29d34793d5b250`; fullplans `ab8c0094a546f517532c67e5bdc736b257259e495f19f508a438ecbca9cf3c37`. No unchanged retry or historical failure reclassification.


### 2026-10-29 — Complete attempted38 inventory: observer failure and capacity refusal

The complete frozen source7033 replacement attempted all six admitted components, with at most two active. Thirty cases executed:29passed and one compile-only observer failed;89passed/1failed phase reports account for90of114planned phases. The eight new0002migration cases and their24phases were unreached because Docker refused network creation after all predefined address pools were allocated. No database or pytest body began for that component; it is infrastructure-incomplete, not eight migration failures or a green prefix. Aggregate observed537s is separate from each unchanged419+30window. Every component completed source/runtime postflight and strict owned command/output closure.

The sole executed failure was test_five_stage_names_preserve_pg_materialization_acl_and_current_source: its raw substring count found13 occurrences, including repeated ip_materialized_proof_seek aliases, while the preceding actual typed graph still contained exactly six unique nested CTEs. The corrected oracle retains six, requiring six PostgreSQL TextClause MATERIALIZED prefixes and six rendered AS MATERIALIZED declarations; an alias-only decoy contributes three substrings but zero declarations. All stage, ACL/source, actor/tenant parameter, warm read, category/date, postcommit and count assertions remain unchanged. No production query, model, migration or limit changes are involved.

Source7033 actualfocused plans retain the repaired missing-proof physical work1045 versus prior244302, within fixed3280, and all original row-work bounds. Both dialect semantic cases passed within the attempted inventory. Exact-owned network capacity recovery is separately planned for seven receipt-bound closed networks; no broad prune, data-volume removal, foreign/live-network cleanup or unchanged replay is authorized by this observer correction. A fresh coherent complete38/114 run and native Android/iOS acceptance remain pending.

Evidence: `X/pg10-case-upper-verification-11/full38-unarmed/actual-attempt-results.json` SHA256 `7aa737576880b7e8f3e2d92bf14ad3976b156137b10db89b07e678b8a23fc285`; all original reports and unreached phases are retained.


### QA12: interrupted typed-index catalog fixture, 2026-10-29

The complete source-bound run on `4bc5c7dc` executed all 38 cases and all 114 setup/call/teardown reports: 37 cases passed and one failed (113 passed phases, one failed phase). The original failed result remains at `pg11-materialized-observer-verification-12/full38-unarmed/actual-attempt-results.json` (SHA256 `98e80df89a38f2cc90ba2eebab647239796eabdf6a54d328798db9f708c46c34`). All six source/runtime postflights, owned process groups, container absence checks and later complete output audits closed. The aggregate observed 497 seconds is separate from each original 419-second body plus 30-second cleanup bound.

The PostgreSQL typed-index roundtrip stopped while recording its deliberately canceled concurrent index build: the ordinary catalog helper correctly rejected `ix_audit_events_typed_source_proof_seek` as invalid/unready. The repair continuation, restart, downgrade and reupgrade in that failed case remain unverified. The historical intermediate catalog/individual flags were not persisted before that assertion; a new exact expected descriptor is prospective proof, not a historical observation.

The proposed fixture uses a separate interrupted-index catalog observer with one exact key, complete six-column PostgreSQL index definition and explicit flags `(false,false,true,false,false,false)`. The ordinary `schema_catalog(engine)` remains healthy-only. Every other index must remain healthy, the expected interrupted index must exist, and the complete intermediate catalog must equal the parent plus that one index. The real fixture first proves the default helper rejects its actual invalid index. All existing repair, full-health, identity, row preservation, downgrade and reupgrade assertions remain required.

Independent observer regressions cover the exact snapshot/default rejection and wrong name, definition, flags, a healthy target, a missing target, an extra invalid index and an invalid descriptor. Eight private source controls passed with zero database/network calls. The complete adjacent unit inventory is 13 cases (the original five real SQLite DDL cases plus eight observer controls); the affected migration inventory remains eight. Neither private controls nor a future scoped eight-case pass make the failed complete-38 run green. Full native Android/iOS build and device acceptance remain open.


### C23 — offline deployment loopback marker source repair

Verdict: **Inconclusive**; the complete affected deployment rehearsal and platform release acceptance remain pending. On clean source e58130f870bfe332a04d5c79099164cc490b9373, source review found that test_uvicorn_connection_close_is_advertised_and_body_completes sent its raw loopback GET without the required X-CaseOps-Automated-Test: no-paid-providers marker. This was a verification protocol deviation against an invocation-owned temporary ASGI application, not evidence of a product or billable provider request. No actual HTTP constructor was dispatched during this source preparation.

The narrow candidate adds the marker to the existing request literal, so every existing retry carries it, and makes that actual temporary ASGI app assert the received header before responding. Method, Host, Connection behavior, exact caseops-ok body, readiness/read/cleanup deadlines and the complete 102 base-function inventory are preserved. AST comparison proves the other101 test functions and all other module statements unchanged. Six offline controls passed, including the exact request, the synthetic app marked response, and missing/wrong marker refusal before any response. These controls do not replace the complete offline rehearsal. The first malformed inline Python control invocation failed at syntax parsing before controls and remains retained separately.

Evidence: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/web-node-security-20261029-01/source-draft-01/offline-deploy-marker-proposal-01/source-controls-result-02.json SHA256 6e272f8b178e3becbfb42cfe3bd957493c195da08be949f4900514283fc84ca3 (1331bytes); writer-preflight.json SHA256972d0f654367f3fdcbdfa582ee68619cfa7a13387cd4fec902f0456b5eb8ab1c. Original failed pure invocation is in source-proposal.json SHA256242decbb79dc7d7d8f82c819ac3dd9c5532b09bc04e40172c15c53db643956ef. Full frontend coverage, deployment/upload/image gates and Android/iOS native/store acceptance remain open.


### C23 — complete253-file frontend coverage PASS on published source

Clean published source e7dc77ab6275713b3a7d74c2de63079ec1e5b7d6 / tree8ea9733519deda2eaa7c8170079edc2c25566cf5 completed the actual full253-file frontend coverage gate with all2057 collected and executed cases passed, zero failed/skipped/todo, and exact collection-to-body identities. The configured HostTrustedForks pool, maxWorkers2 and15000ms test timeout remained active. Real Node22.23.4 and the prior accepted native PowerShell7.6.9/OpenSSL3.2.1 paths were rechecked, including the actual nonzero PowerShell exit control. Coverage passed the unchanged34/32/25 floors: lines66.65%, statements63.35%, branches58.01% (functions49.29%, without an added function floor).

The credential-free1008-file stage transferred verified held buffers through exclusive writes. Five public script/data dependencies were added after the retained first run exposed2050passed/2missing-source failures/5unreached suite cases; every original253 test source and assertion stayed unchanged. That failed run remains failed. Source/runtime and installed305manifest identities reconciled before/after, complete output paired, exact Vite cache restored, and every owned process group closed. Global17484entries/701022559bytes remained below original20k/1GiB. Canonical243.7927seconds; Root observed actual exit0 at21:09:02UTC after21:04:21UTC start, within original900seconds. The child could not poll the parent-owned process namespace and reported that limitation without retry; the final outer exit evidence is Root-owned.

Evidence: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/web-node-security-20261029-01/source-draft-01/full-frontend-coverage-02/root-actual-exit-acceptance.json SHA25654aacfeb98e10c0bf3c21844515654f178541adc4246e5ca651115b03f41c214 (5120bytes), result2e9d520b4c90332b1d8f88dadae8d3bf156b9b82a2750b50ca5f87ed7e98884d, coverage1138723d0ccc817e429fb93981fdde9129e2b3f7d44db4f8fc8a64b3f610377a. This is complete scoped frontend acceptance on those selected sources/runtime inputs; current API lint, whole deployment rehearsal, shipping-image HTTPS/fetch and Android/iOS native/store acceptance remain separate open gates.


### QA14 — current CI lint repair and scoped verification, 2026-10-30

The published e7dc77ab source's API ruff job 123723579134 failed with 25 findings: 21 overlong lines and four import-order findings across five test files. The complete original CI log and the independently reproduced local 25-finding result remain retained. The repair only orders those imports and wraps the named lines. Adjacent literal concatenation preserves the exact loopback GET, TypeScript fixture input and 4429-byte provenance catalog SQL (SHA256 bb0c67e810178605398fd5df78caed49170fdbb5aee8b26a4bef1cffb15ffc24). Pure Python AST comparison proves every non-import statement, decorator, test and literal unchanged; the complete imported-name/alias footprint is identical. Actual pinned Ruff0.13.0 full src/tests check now exits0 with zero findings; no lint exclusion, line-length change or assertion relaxation was introduced. Full replacement CI remains required for the next published revision.

The source-identical9595 scoped migration replacement passed all21 cases/63 phases: the complete13-case catalog module and8-case migration component. Its actual PostgreSQL intermediate catalog preserves11330 parent objects and observes exactly the typed index's interrupted flags false,false,true,false,false,false, followed by healthy true,true,true,false,false,false. The actual default catalog refusal, repair, restart, downgrade and re-upgrade ran. Receipt pg13-api21-source-rebind-14/actual-scoped21-results.json SHA2569b36c681bc69e8a5a7712c25d9c21cc287f2f0cc90051d4bbe7384ebec53d613. The earlier full38 run remains37passed/1failed; this scoped pass does not relabel that whole run.

Independent current-e7dc Linux CI passes the entire139-case licence coverage module plus host and pruned-musl policy, and the five native Cloud Build upload-context tests with actual gcloud568.0.0 and seven scratch Docker exports. Exact44-member upload artifact SHA25634e31f00b6857e2b63c59964ae8c39f110c5543447333aebd363b3d80358392a was retained and independently reconciled. The synthetic context bytes do not prove shipped notice bytes, and these context tests do not include Docker filesystem headroom receipts. They do not establish Mac SDK, shipping-image or device acceptance. Local SDK591 acquisition was unnecessary and was not performed.

The new API formatting proof is retained at /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ruff-e7dc-source-formatting-01/actual-ast-equivalence.json; complete original CI log at web-node-security-20261029-01/source-draft-01/ci-api-ruff-inspection-01/complete-job-log.json SHA25622ffd9fdf9166b9169445e184137616e0f344b394290cc6c1f3613b84c65c0d4. Native source advancement has identified live checkout-bound API/gateway readers; no checkout mutation may race those readers. Final measured source, deployment rehearsal, current shipping images and actual Android/iOS binaries with83cases/249phases perOS remain open.


### QA15 — PostgreSQL artifact contract repair and complete deployment rehearsal, 2026-10-30

Published b1148a4b372f72c3719fa16b9a37c0d4dc2f00a8 failed API shard5 job123741319289 at the workflow artifact-path assertion in test_postgres_sharding.py. Complete XML and journal reconcile all1594 collected identities:1506passed,1failed,87explicit PostgreSQL-URL skips,4695phase reports and terminal exit1. Checkout merge f76be27728456322400b355a79033115310882f0 has the same a5b44c93dee2381d292de1a0870246d2885e31d9 tree as b114. This original failed shard remains failed. The workflow correctly retains its per-shard query-plan directory; the independent test expected only the previous five paths. The repair appends that exact -query-plans/ directory to the six-path equality. The other13 test functions and all other module statements are AST-identical; every deadline, shard count, forbidden side effect and existing artifact assertion remains. Complete14-function/82-case module verification is pending.

The same ordinary Linux CI run completed the entire102-function/287-case deployment hardening module:287setup,287call and287teardown reports passed, zero failure/skip/xfail. Exact module identities and per-function counts match the independent static catalog, including the received no-paid loopback marker regression. This closes the ordinary complete deployment rehearsal on that source. It does not claim private pre-cleanup fixture-filesystem acceptance; the proposed private two-component287 diagnostic was never executed and is no longer needed. All87 PostgreSQL skips are accounted separately and do not become passes.

Evidence: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/web-node-security-20261029-01/source-draft-01/ci-api-shard5-inspection-01/exact-case-reconciliation.json SHA256a259b1a685bdc943513a23bb358e9b44edcd1f9291ff0063d43066b8abb253f2 (51672bytes); exact4-member artifact /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ci-b114-api-shard-5.zip SHA2560ace935875d23437cbb6ecdcfe1a3c3411a06e65b899f9254c4398a8097ada99 (2353752bytes). Source controls SHA2560da5990c2385e62cb3f029aa1e2006eae6d4146412c473e4baa080bce2222976. Full replacement CI, shipping images, final measured-source integration and Android/iOS native/store acceptance remain open.

### QA16 — current-head migration refusal oracle, 2026-10-30

Verdict: **Inconclusive** pending replacement execution. Published b1148a4b failed API shard8 job123741319193 with1000passed,1failed and261explicit skips. The sole failure expected the historical Matter restore guard when downgrading current head20261029_0002 to20261027_0007 on SQLite. The newer seek-index migration correctly refuses that non-immediate SQLite destination before DDL with `SQLite seek index downgrade requires exact immediate parent.` PostgreSQL reaches the historical Matter guard within its rollback transaction. No production migration or guard changes are needed.

The current-head test now pins reviewed head20261029_0002 and requires the exact dialect-specific refusal literal. The separate complete named0007→0008 journey and every retained-row, classification, full-catalog, artifact-hash, revision and serving-read assertion remain unchanged. Pure AST controls prove every other module statement and all other current-head statements unchanged. Full API Ruff0.13.0 passes. The complete affected inventory is4cases/12phases across SQLite and PostgreSQL; neither pure controls nor an eventual SQLite-only pass establish all4cases. Original failed CI and the initial incorrectly indexed pure AST control remain retained.

Evidence: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ci-api8-current-head-refusal-repair-01/source-controls.json SHA2560e1689f781ab2fd0b8a00986edaf33fb1f9227f196dc63fa12a787c2191ee6f4 (772bytes); complete original CI log web-node-security-20261029-01/source-draft-01/ci-api-shard8-inspection-01/full-job-log.json SHA256465528f7fbfbca3533e9b3b4a523f7476e4d093e819657d6ae0947e380932b17. All32 PostgreSQL CI shards passed on b1148a4b; the failed overall CI remains failed. Final shipping-image and independent83-case Android/iOS acceptance remain open.

### QA17 — focused replacement verification, 2026-10-30

Clean source f621ebfd885a4c8169fd00e0e863d02c0ff4e346/tree4c1dac3024b2570c316a4ab78ea4fcb93321ef62 passed the complete82-case PostgreSQL sharding contract module:82registration/body identities and246setup/call/teardown reports passed with no skipped or failed case. Canonical61.2268seconds; actual outer exit0 observed22:24:06UTC after22:22:59start, within300seconds. Full source/output pairs and all7owned groups closed;18254entries/563544216bytes stayed below20k/1GiB. Receipt web-node-security-20261029-01/source-draft-01/postgres-sharding82-verification-01/actual-outer-exit-acceptance.json SHA25625584bd43c922229bd1a575abf7d261039207932c6abc56349dd6feaf69afacc (1807bytes). A bootstrap placeholder refused before any controller/application execution and is retained separately.

The affected migration module collected all4dialect cases, then executed both complete SQLite journeys with6passed phases. The historical named0007→0008 journey and current-head refusal both passed; PostgreSQL2cases were deliberately not executed in this scoped component. Canonical75.2153seconds; actual exit0 observed22:26:06UTC after22:24:50start. Source/output pairs and every owned group closed;18255entries/755978717bytes stayed within original limits. Receipt web-node-security-20261029-01/source-draft-01/sqlite-current-head2-verification-01/actual-outer-exit-acceptance.json SHA25659b751436ededff0388c7c725ef8fcafbc4bbe6946fcde7ef4cfe803d47fa9bc (2442bytes). Disk results intentionally remain provisional until the independent output audit and actual outer exit; these acceptance receipts supply that closure. Full current4-case dialect acceptance, replacement CI and native83cases perOS remain pending.


## QA18 — React Native Pod-to-child environment admission (October 30, 2026)

J20/M22 and native release remain partial/NO-GO. The user story is to prepare a standalone iOS app so the complete document/workflow acceptance inventory can execute. The e7dc engineering attempt passed Expo prebuild and the first autolink, then failed at the deeper React Native dependency/core/codegen boundary with IOS_HOST_UNREVIEWED_ENVIRONMENT. Its source fingerprint is 17193d7051a33f04a8d536bdae1de243a5837978f4c7182d82491e607367c2ea; source/runtime postflight and known foreground group closures passed. Pods completion, Ruby TLS, Xcode, Simulator trust and all83 native cases remain unverified.

The bounded diagnostic executed the exact six generated-Podfile and twelve pinned RN ENV-assignment statements in admitted Ruby, then used the unchanged I62 constructor. It proved ten rejected names: two source paths and eight flags. APP_PATH was the generated raw ios/.. form; REACT_NATIVE_PATH was canonical. It retained only fixed key names and enum/path booleans. No complete Podfile, SDK cleanup, download, codegen, Q mutation or provider action ran. Attempt01 failed before Ruby because multiline diagnostic argv violated the unchanged command-domain fence; it remains incomplete. The corrected diagnostic used a separately scoped private policy; the old expired policy and failed native attempt were not renewed or relabeled.

The repair preserves the earlier four switches and adds only the eight finite SDK flags. Hermes0 is a source-proven early generated-Podfile option; Fabric and New Architecture accept only1. The two paths require a lazily reviewed policy source root, actual owned canonical source/ios/RN directories, unchanged helper bytes and unchanged namespace. Foreign roots, aliases, symlinks and changed source refuse. The adjacent Xcode586-name inventory includes REACT_NATIVE_PATH; the second exact physical-relative spelling is admitted only after owned non-symlink Pods exists. No arbitrary path normalization or build-name bypass is allowed. The canonical shell pins the new helper bytes.

IOS-ENV-03 covers64 valid layouts across all seven composed roles; IOS-ENV-04 covers finite-value/case/build-name/trust negatives; IOS-ENV-05 covers exact path/foreign-root/alias refusals; IOS-ENV-06 composes real POSIX source/directory review with command projection and rejects symlink or changed-helper fixtures. Windows exercises the explicit POSIX refusal; this does not claim Windows iOS execution. The impacted complete subset passed44/44 and the complete tooling module passed385/385 with zero failures, skips, cancellations or todos on accepted Node24/BASE144. The prior381 module cases are retained; four new source-contract cases were added. CI and the independent build-config/source-observer inventories already select the same33 modules, including tooling; module/native83 inventories do not change. Final whole-inventory reconciliation after the separate permanent observer integration remains required.

Raw functional checks: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ios-rn-source-policy-repair-qa18-01/checks.json SHA256 34aa69836d06a3e3717e75d1e9a76e712c5e29c9a2258d6a95aa3db4422f7ff4. Original failed native receipt: 4d6fe9e980ddea2665c7eddac3fe6852154a3b7343048630f9cc786b42defabd; diagnostic02 result: 475a92e4877bdfbb3776fe21f8f53c79ad994bfea7239d5f0ffa5955a85641fd. These are scoped source/functional proofs, not complete source-observer or native acceptance. Q remains e7dc until a separately admitted complete source advance; actual repaired Pods/Xcode/device replay and independent Android acceptance are still required.

## QA19 — Preserve typed Node code operands through CocoaPods (October 30, 2026)

Status: source/functional repair verified; native/store release remains **NO-GO**. PRD J20/M22; regression IDs **IOS-ARGV-01** and **IOS-ARGV-02**. The original QA18 native prefix on local8dc02f3 (fingerprint dbfe98ce9517827acbfc664fa12f03a3e0e3c06bed0d90c8691c034db5e6a8ea) passed autolinking, React Native Codegen and the two checked core-artifact downloads, then failed ReactNativeDependencies.podspec after its Node resolver command was rejected. Retain that failed prefix cdfcf346565e30b83a6ecc81a87443dfbf805e0af9f237b7da0220611307800c and its complete source/owned cleanup proof; neither Codegen completion nor downloaded archives are Pods/Xcode/device acceptance.

Actual source-pinned Ruby production of the resolver argv confirmed a line-feed inside the Node `-p` code operand. Unchanged I63 rejected IOS_HOST_COMMAND_DOMAIN before any policy read or SDK Node dispatch; diagnostic 26d67524dca7e3900471652cab8ca99fa3a2bb1a3771349b061bcc44f9ee2f09 retained the exact argv hash and three closed owned phases. The podspec swallowed that rejection and entered its unrelated fallback, producing the missing node_modules/package.json error. Existing React Native package metadata was valid; no SDK file, package metadata or dependency was modified.

The host now admits CR/LF only in the typed CODE operand immediately after the first Node option -p/--print/-e/--eval. Original argument bytes and Promise behavior are preserved; non-code paths/flags, every other executable role, environment checks, NUL rejection, 8192-byte per-argument and 256-argument/2-MiB maximum bounds remain. Ambiguous code options before -- refuse; literal arguments after -- retain their prior meaning. Canonical shell entry was rendered from the new helper and hash.

Actual focused **46/46** and complete tooling **387/387** passed with zero failure/skip/cancellation/todo; both JavaScript syntax checks and shell syntax passed. Preserve the first focused45P/1F 7a1f1044327bae5f2fb58a47377d73f2cb7f75566f08e96deb1005aee4ffcd49: the new test initially expected a generic environment error instead of the unchanged typed rejection; only that new oracle was corrected. The exact Ruby-produced SDK program then passed the new validator unchanged and resolved the existing React Native index.js through actual Node24.15.0 with exit0, no SDK import/network/fake metadata (9064be377e19eed2d00230b8da80708e9e475813ff4875e9f93d6bf6116358d4).

Checks: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ios-rn-argv-repair-qa19-01/checks.json SHA256 eccd50f79e1a2522bdbc5d77c1407106ac7b8b83e8104d6b6a2f1b846a549b41. These are functional/source-pin proofs, not complete source-observer or native acceptance. Two new case identities bring tooling385→387; the same33 source modules and native83-per-platform inventory remain. Root's pending permanent-eight tooling integration must retain all QA18/QA19 cases and independently reconcile Python/frontend/CI counts. Q remains engineering8dc until a separately admitted complete source advance; repaired Pods, full generated audit, Xcode and Android/iOS device acceptance remain pending.


### QA20 — public notice browser inventory (2026-10-30)

PR #558 source 5cd371a738793670c79bd92852ad7038df6331ec finished CI with 67 successful checks, one failed web E2E job and two skipped checks. The failed app inventory retained 621 passed, 17 explicitly skipped and two failed cases. Both desktop/mobile public-content notice journeys failed at their exact six-heading expectation; the page correctly rendered seven components after the pinned Node 22.23.4 notice was added. The existing component unit independently expects seven components and nine full notices.

Reconcile only the two browser inventory literals (6→7 headings, 8→9 notices). Preserve every existing per-component licence/download byte assertion, keyboard, reload, viewport, metadata and zero-mutation check, their deadlines and zero retries. Source controls prove exactly those two whole-program AST literal changes. Original CI artifact 12941599717: SHA256 07e8537a928ea31c33a09dd57e235c95e3a7f9e1dd2859411c37e8c0ca39ae14, 54,647,687 bytes; independently reviewed 327 unique safe members and both exact failed contexts. Retain original failure receipt 11d0c5d21c7ee1a7294bc33b26a3c15f566fd1be5ed32bf81e64609051d8f10e and source controls 5f5bbad3e56bf82fee5d41602df231e1807948b180fee2c4aae4948456271058.

Status: source repair only; complete replacement public-content/browser acceptance pending fresh CI. The remaining notice assertions in the two original failed cases were not reached. Native Android/iOS acceptance, store archives and publication remain pending; this source change does not certify them.


### QA21 — Windows native runner command-file permissions (2026-10-30)

Fresh PUBLIC3b18 mobile CI run40979836848/job123816849704 stopped before npm installation, installed-inventory capture and dependency audit: CI_TRUST_COMMAND_OWNER_GITHUB_OUTPUT_OWNER_ADMINISTRATORS_TOKEN_CURRENT_USER_MATCH_NO_WRITE_UNSAFE. The original job log and failed/unverified boundaries are retained in /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ci-3b18-windows-command-owner-01/failure-receipt.json (SHA256 d87170ea77b5be3c39759c41b967f926ab4db989055adf6ac53a181a490c2f42). Linux installed-audit/mobile-source/Windows offline setup/browser handoff passes do not waive this Windows failure. No unchanged job rerun is used as a repair.

The CLI now hardens only the current native set_output_UUID direct child of RUNNER_TEMP/_runner_file_commands. A bounded Windows FileStream excludes concurrent writes/deletes, preserves its bytes, applies a protected current-user/SYSTEM/Administrators ACL and current-user owner, then independently repeats the unchanged strict ownership check. The Node caller reconciles its retained descriptor, complete metadata except the explicitly changed ctime, original bytes and namespace. Exported append, npm configuration, all other paths, TLS verification and trust policy remain unchanged. The CLI retains its original shared30-second preparation deadline and original5-second append deadline; the new phase is separately bounded10seconds, with two at-most4-second native calls and the existing1MiB file/4096-byte pipe limits.

CI-COMMAND-01..04 cover exact scope/constructor, independent owner/readback and original append, alias/hardlink/oversize/context refusals, timeout/unknown-output/unsafe postcondition and same-byte replacement or changed bytes, with descriptor closure. Final source controls a0e4efca94afadd0a4dc3669034b0e7151a1c91e5e13faaa5a883adcfc8f6e2c prove all original387 tooling test bodies/helpers and original CI ownership/append logic remain intact, apart from the explicitly shared original deadline. Final focused4 and full391 tooling cases pass with zero failure/skip/cancellation/todo, JavaScript syntax, actual PowerShell parse and diff checks pass; checks c48125e49c696f701c4ca591e4e3d06826fe261f784749261b9e0d751cd5f99f. These Mac contracts and parse checks are not actual Windows ACL or installed-audit acceptance. Four cases change tooling387→391; full measured source and independent registration counts must be reconciled.

A prepublication review caught a nonexistent FileStream.GetAccessControl overload that mocked controls and parse-only syntax could not detect; retain 87f5e62026d99f49ced06945dbbc5071439cd158ad6e50a6030dd539fe403de5 and the draft program. The final program uses the documented parameterless handle method. Microsoft API sources: https://learn.microsoft.com/en-us/dotnet/api/system.io.filestream.getaccesscontrol?view=netframework-4.8.1 and https://learn.microsoft.com/en-us/dotnet/api/system.io.filestream.setaccesscontrol?view=netframework-4.8.1 . Fresh Windows CI remains required; complete native83-case acceptance per platform and store archives/publication remain pending.

## QA20 — Compose OpenURI default stores with the retained Ruby trust policy (October 30, 2026)

Status: source and actual Ruby/OpenURI/TLS regression component verified; native/store release remains **NO-GO**. PRD J20/M22; Ruby OPENURI-01..25 and source/projection IOS-RUBY-01/02. Preserve failed public3b18 native prefix 32fd3a5af7fa3840b6c7bfb1e13596d7ffb93c618699384744b3ac127e41a450 (fingerprint364a90b63ad8efe72641ef6f927062918c1219d85e0b0a8bcd12253c8c735be2): Codegen, ReactNativeDependencies and Hermes downloads/checksums passed, then CocoaPods CDN detection failed IOS_PODS_NET_HTTP_STORE_REFUSED. No Pods/Xcode/device completion is inferred.

Actual source-pinned CocoaPods manager/OpenURI diagnostic a6392c74d87a308ea01444208e581d693286f5e973ba68d7138b59b0c051076d stopped before NetHTTP guard/connection. It proved a fresh non-nil store, distinct from both the policy-owned store and SSLContext default; ca_file/ca_path profiles were already acceptable and VERIFY_PEER was set. Source-pinned OpenURI87056fcf creates that store at331..343. No unknown store was admitted by the diagnostic and no HTTP request was sent.

The host now gives the unchanged OpenURI method a fiber-local per-call receipt for the pinned default-CA HTTPS/no-proxy profile. Its exact source assignment, HTTP identity, host/port, store identity, fiber, policy-owned store and live scope must match. Incoming OpenURI stores are never used for TLS: the existing descriptor-verified policy store replaces them before connection. Unknown direct stores still refuse at START (assignment outside a profile is not a global setter fence); custom CA/unsafe verification/version options, proxy/client-auth and marker overrides remain refused. Peer/hostname checks, every existing root, source/namespace checks, request payload/auth/header behavior, original return/Error identity and60-second production maxima remain. Nested and exceptional paths restore their prior receipt; closed receipts cannot authorize reuse.

New durable scripts/mobile/ios-host-pods.test.rb has an independently collected **25-case/75-phase** inventory. Actual accepted Ruby4.0.9 executed all75 phases successfully, including genuine loopback TLS, unknown CA and hostname rejection, nested success/rejection, fiber/thread separation, same-host wrong HTTP identity, same-HTTP closed receipt, client-auth refusal, original error/return identity, redirects and explicit retry. All17 received HTTPS GETs had the exact no-paid marker; both owned command groups, all TLS server threads and paired source/output inventories closed. No private key was written, no SDK or Q source changed and no external request ran. Acceptance /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ios-openuri-store-repair-qa20-01/actual-ruby25-acceptance.json SHA256 56b7e2c3d3900ec7432354a39b5bf53c6ba4717be8323408f9e3685d63a79ea2; actual result c2c29f71de152851056db8b94c34e84365941a827ef5cf436a4e024f0b817339.

Ordinary Node CI does not execute this Ruby fixture. Its two independent inventory/retained-stdin projection contracts are handed to Root for merge with the concurrent Windows repairs; complete Node verification and final source reconciliation are owned by Root after all writers close. The new Ruby source must be explicit in isolated snapshots and canonical LF attributes. Actual Appium83-per-platform inventory is unchanged. Complete source adoption, actual CocoaPods CDN/Pods replacement, generated-ios/Pods/SPM audit, Xcode and Android/iOS acceptance remain pending; the original failed native run stays failed.

## QA22 — Bind Windows ACL mutation to the original native handle (October 30, 2026)

Status: corrected source and scoped functional regressions verified; complete native/store release remains **NO-GO**. J20/M22; CI-COMMAND-01..04, IOS-RUBY-01..02 and the separate PowerShell13-case field inventory. The unpublished QA21 draft was superseded after peer review found a pre-mutation pathname race: a post-setter metadata refusal could occur after changing a replacement file. Preserve unpublished-native-handle-race-finding.json SHA256 6932f3944ca41ecd724f57b2eb02a77b8b9b7cb1d80c279b03a84ba08c5fe003 and all earlier checks; they are not acceptance of this corrected source.

Before any ACL setter the production PowerShell program now compares actual GetFileInformationByHandle volume, unsigned64-bit file identity, birth/write times, size, link count and regular/non-reparse attributes against the Node-held descriptor, plus its retained byte digest. It holds a FileShare.Read handle excluding writes/deletion, applies only the reviewed runner command ACL, then repeats native identity, byte and strict ownership proofs. Windows Node24.15.0 libuv maps its device and inode to those same volume/file-index fields. Original append/configuration/TLS guards and the shared30-second CLI/5-second append limits remain unchanged. Independent source controls1531a0ca702092819376dbecf6aa122957adfd836f526b46672bcc33d95cea41 reconstruct the entire original CI/tooling semantic AST after removing only the enumerated new code and six tests; every original387 test body/helper remains unchanged.

The combined current source passed focused6 and full393 unique Node cases with zero failure/skip/cancellation/todo. Preserve the first combined392P/1F fixture error3f79583a85a1c42de96f893c4329380b10349738a1bfe8f0d1f65fe6147e59c2: IOS-RUBY-02 had dereferenced an intentionally null BASE fixtureCA; only that new oracle changed to assert the independently known null policy values. Actual PowerShell7.6.9 executed the exact production Identity validator against13 independent ABI fixtures, including high-bit64-bit identities and wrong-volume/time/link/type/size refusals; no native Windows API or ACL setter was executed on this Mac. Final checks0990c5a41e6e7c4321625b07ef44614fedd2a5a2f6eac0cc882ba3384a474a4d bind CI2ff409ea/64731B, tooling81408748/407135B and durable PSaa3f26cc/6441B. The Windows workflow will execute that fixture under both Windows PowerShell5.1 and pwsh; actual Windows hardening, installed dependency audit and freshCI remain required. New Ruby/PowerShell fixtures have explicit LF attributes; Ruby test source is an explicit isolated-snapshot input.

Public3b18 CI has completed:64successful checks, three failures (the Windows installed audit, PostgreSQL shard9 and its aggregate), and three skips including Playwright/staging. Receipt5b5377f06e40ba6d63a2dd53d0566be9f6286e1a526803ccc8c257b3b5778ea4. The PostgreSQL writer timed out with actual SQLSTATE55P03 under its unchanged2-second limit; observer connection acquisition/cleanup inside that interval is under separately controlled regression review, and historical causation remains inconclusive. No unchanged CI rerun is authorized as repair evidence. The skipped browser suite did not verify the prior notice-count repair. Complete measured source adoption, fresh image security, actual APK/Simulator builds and83cases/249phases independently on each OS remain pending.

## QA23 — Release the auth fence before observer cleanup (October 30, 2026)

Status: PostgreSQL fixture repair verified on actual PostgreSQL17; complete CI/native/store release remains **NO-GO**. M01/J01, US-002 suspension/session provenance. Preserve public3b18 shard9 failure ef10881be3d5b0c90de6bd9231d0bc108e1912f792b9e4f17fae1a71642d4452:116passed/1failed, writer SQLSTATE55P03 after the unchanged2-second lock timeout. That historical interval cannot be assigned solely to connection acquisition versus observer rollback. Authentication locking/product behavior was not changed.

Both affected tests now open/prove the actual observer connection before the auth fence and retain it until after auth rollback and writer completion. The three membership/user/cutoff and two adjacent membership/user layouts preserve their directed pg_blocking_pids oracle, exact2-second SQL timeout,1-second start/observer bounds,3-second future bound and post-mutation authorization denials. Five new coupled regressions call the actual original bodies, return the original Future unchanged and delay only the exact observed connection rollback. They record completion at cleanup entry and always remove scoped hooks.

Actual private old-body counterfactuals failed all5calls with native55P03 at the exact original future-result line; the Future retained that same error object and cleanup entered before it finished. The repaired complete two-module inventory passed38cases/114phases with zero failure/skip/cancellation; all5 added calls proved the observer ready before the fence and the writer complete before observer cleanup. Root independently checked exact receipts, inventories and outcomes. Acceptance 95d48b47cc8e95945ddae2778e4a397322b95185a6916f043ad85ecced502017; source-bound summarybcab1d0fadd2e81e521bdd049bd73ce77851e0121e0a4a06ec2c7ec799235fce and outputauditf6b43a2f7910444355dc55f518b499a65d6b2334cc549011b0b9008899139d68. Actual component103.324s;18717source observations/674809550bytes under unchanged20k/1GiB. All65ownedcommand groups closed, exact new container/volume absence was verified, retained backend data/network remained untouched and the existing empty system bridge returned empty.

Two earlier pre-body attempts remain failed: private HOME hid Colima profile; explicit documented COLIMA_HOME fixed the actual control. The retained internal network then exposed no actual published port, so the next fresh scope used the independently empty existing default bridge with zero→exactownedCID→zero fences and both requested/actual loopback-port proofs. Its copied old audit filename was also corrected; no old receipt was overwritten. No unchanged database race was rerun to obtain green. Both repaired files pass Ruff and exact38-case collection. Fresh complete hosted CI, current APK/Simulator artifacts and full platform inventories still remain.


## QA24 — Admit the official Gradle Plugin Portal artifact redirect (October 30, 2026)

Status: actual Gradle transport repair verified; normal application configuration, APK and device acceptance remain open. PRD J20/M22; ANDROID-CDN-01/02. The current-source normal configure02 reached the real JVM and failed ANDROID_REDIRECT_OUTSIDE_REVIEWED_BASES. One bounded marked, no-follow HEAD observed the Foojay1.0.0 POM redirect to HTTPS plugins-artifacts.gradle.org; the separately retained official mirroring documentation corroborates that host. No redirected POM GET or unmarked provider request was used for diagnosis.

The production initializer preserves all eight repository literals and every existing URI, marker, private authentication-copy, original redirect-verifier, default TLS, hostname, class-origin and affected-Download fence byte. It adds only the immutable official CDN redirect root, explicitly admits nine exact authority/authentication scopes, and tightens configured URL count10 to9. Unknown authorities, malformed URLs, arbitrary ports and mixed credentials remain refused. Root independently reversed the four exact substitutions to the original482d2c65 source hash.

The complete real eight-phase Gradle fixture passed, including received GET/HEAD markers, same/changing-authority redirects, nine-authority constructor controls,12 invalid URI refusals, unknown CA/wrong hostname refusal and four pre-resolution affected-component/plugin refusals. It observed28 marked HTTP requests,11753 served bytes and30 connections. All27 owned command groups closed/reaped, all recorded PIDs were independently absent twice, server threads/descriptors closed and exact listener ports were absent. Source/output pairs passed; external-bootstrap composition7063 entries/454025975 bytes remains within the original20k/1GiB limits. Acceptance: gradle-qa118-header-fixture-01/maven-only-official-cdn-10/root-composed-actual-exit-acceptance-01.json SHA2565b30e7a089fedd470fb2a95b8fb6496e331747b7f3ad5e59815a35ddd96befcb under the native-end-to-end-20261028-01 mobile cache. This is a synthetic transport component, not application dependency-graph, APK or device proof.

The first new fixture failed before HTTP because its reachability fence retained an older source/tree. Preserve failed MF9 receipt5bfb12621a8fd08f2d8862edbd5d77129e6feb8112bc8261370aa97a7909e574. The replacement changed only its fresh namespace/derived pins, two source/tree literals and one explicit current before-dispatch source label. Root compared all24 code/template/runtime files, and32 composed producer/consumer controls passed; no unchanged failed race was rerun for green.

The original configure02 also retained five declared Gradle cache/lock timestamp changes as a failed immutable-source postflight. The replacement keeps complete public-file identities strict, permits only declared owned single-link regular generated files and charges their current sizes with the same1500-entry/512MiB derived cap.21 source-derived metadata controls passed. This private controller repair does not retrospectively accept the failed run. Two durable Node regressions were appended with every original393 tooling byte intact; their combined full execution is pending the remaining native source writers.


## QA25 — Keep Android device transport in one reviewed profile (October 30, 2026)

Status: offline producer/session/Files integration verified; actual current APK/emulator acceptance remains pending. PRD J20/M22. The previous Mac test harness fixed every consumer to emulator5584/ADB5038/Appium4725/system8202 and CaseOps_Pixel9_API36_arm64. A fresh exact listener check still found foreign adb PID96519 on5038; it was never stopped, queried as a test transport or adopted. The independently owned16KiB image/AVD had instead observed emulator5580, privateADB5040 and CaseOps_PR558_16K_20261028_03. Those historical OS observations are not current app or Appium proof.

A frozen helper now admits exactly two whole profiles. It preserves the original tuple and adds the selected owned tuple5580/5040/4727/8204/CaseOps_PR558_16K_20261028_03. The new Appium/system ports are prospective policy values, separately checked free before preparation; only actual later listeners, installed binary, fresh boot identity and returned session capabilities can prove them. The producer requires the new actual AVD name, every session/ADB constructor rejects mixed profiles and global5037, and Files attestation still independently checks actual AVD, boot UUID, package UID and owned app/provider roots. No numeric range or unknown-serial fallback was introduced.

Both complete existing unit modules passed the same63 unique cases (56 retained and7 new), zero failures/skips/cancellations/todo. They compose the real producer, exported plan/session validation and Files controller against explicit synthetic device transports; mixed ports, serials, capability aliases and absent/foreign/old AVDs refuse at the proper boundary. Original test bodies remain byte-identical; fixture defaults use independent original literals. Three new profile cases were moved verbatim into the existing selected module, preserving the canonical33-module inventory; the standalone precursor test file is not added. Source and157-file staged source pairs, owned process closure and independent PID absence passed within1253 observations/301379709 bytes. Final source handoff android-transport-profile-proposal-01/source-handoff-final-02.json SHA256b3131f5b4082922a1e817f71914a576faef3aabefa4e8a999193b1eb84021816 is beneath the source-draft-01/android-current-source-build-plan-01 mobile cache. The new colocated helper is explicit in harness/source inventories and LF checkout policy.

The earlier zero-Node private constructor refusal and three-module precursor pass remain separate. This result proves no actual ADB command, boot, Appium session, user workflow, APK or store acceptance.

## QA26 — Retain evidence before the PostgreSQL job deadline (October 30, 2026)

Publicbc834 CI ended47successful jobs, one timed-out PostgreSQL shard25, its failed aggregate and two skipped browser/staging jobs. GitHub explicitly reported the original12-minute job limit; the job produced no uploaded shard25 artifact and its log blob was unavailable. The exact117 identities were derived from the complete same-head3740-case collection in the successful shard9 artifact. All117 have prior successful exact-case timings totalling239.788seconds; that does not explain the timeout or prove load imbalance. No shard reroute, longer test/SQL/Future limit or unchanged CI retry is used as a claimed repair.

The workflow retains its12-minute job budget, adds a9-minute pytest-step cutoff so the existing always-upload step can run, and enables stack-only60-second faulthandler diagnostics. All31passing current PostgreSQL shards had pytest durations below540seconds (maximum503). The complete existing82-case sharding-contract module passed with every prior assertion retained plus the exact new timeout/argument checks. This improves diagnostic retention; it does not establish the historical incident cause or a completed replacement hosted run.

The first isolated117-case diagnostic was INTERRUPTED when its agent ended and the owned tool parent closed. It left a23-dot prefix, a pytest internal BrokenPipeError and no final command042 outcome, source summary or global audit. None is full-shard acceptance or a product regression. Exact admitted PostgreSQL CID73048ddef073895ef8daea32c501a629b4e09d2517e5d19190430faa196fed82 and its uniquely owned volume were subsequently stopped/removed and independently proved absent; all7retained resources and both networks stayed unchanged, and the system bridge returned empty. Two failed recovery scopes (a deprecated stop warning and stopped-endpoint projection) remain retained; stop was not replayed. Final recovery source pairing matched the original input snapshot, and the standalone four-scope output audit measured4574 observations/121672350bytes. A persistent owner through execution and cleanup is required for the complete replacement diagnostic. Original interrupted global counters and acceptance remain incomplete.


## QA27 — Transfer only reviewed local Expo SDK archives (October 30, 2026)

Verdict: **Inconclusive for native build and release acceptance**; the private actual host-CLI transfer component is verified. PRD J20/M22. User story: the iOS build operator can consume the exact locked Expo precompiled module bytes already installed on the workstation without admitting arbitrary file URLs, disabling TLS or changing the SDK. Tests IOS-ARCHIVE-01..04 and ARCHIVE-01..08; the native inventory remains all83 cases/249 phases per platform.

Preserve actual bc834 Pods05 failure c4820a23edc9719453e48a595bb69be5975abd9881cb9c935baf7ba5bf295eff, source fingerprint604dd9eee9007c9f1cd8c3348518b6fe81235fdb3790f755159390c7ada27d2c. Expo prebuild, Codegen, React Native/Hermes downloads/checksums and actual CocoaPods CDN/trunk addition passed. Installing ExpoFileSystem58.0.13 then reached the real precompiled-module file URI and refused IOS_HOST_HTTPS_DOWNLOAD. That failed run remains failed/incomplete; its separately scoped complete physical-output diagnostic b8bd05082473ca3a5cc97c73ac820c874f9a85a331329a93f62ac62520fdf895 does not turn the original integrated resource closure into a pass. No Xcode/Appium run or Podfile.lock completion is inferred.

The narrow host repair adds a finite local-transfer family separately from the unchanged ordinary HTTPS curl validator and transport. All10 catalog archives (45,025,306 bytes, four exact package identities) and package manifests match members of already-cached official locked npm tarballs; provenance958cf332e71cdfe620df14364687b9bc5f0cd83ac796372d42529aa2f0424f11. Existing package licenses/notices are unchanged and no dependency or installed SDK was patched. Admission binds the mobile lock, Expo producer source, manifest and exact archive through verified descriptors, rejects URI aliases/traversal/hosts/unknown archives and transfers the retained verified buffer. An absent destination uses EXCL; an existing destination must be empty, owned, regular and single-link. The same descriptor is used for write/readback, source/target replacement refuses, original Error identity survives, buffers are cleared and no curl child is spawned for this family.

Actual accepted Node24.15.0 executed the durable private CLI fixture with **8 cases/24 phases passed**,13 real iosHostCli invocations,0 actual children and0 HTTP requests. Both positive archive families, existing-empty/absent destinations, source replacement before and during write, target symlink/hardlink/replacement, unsafe URI/arguments, changed archive/manifest, Error identity and unchanged HTTPS routing passed. All3 owned groups, paired source/runtime and complete output inventories closed; composed2786 entries/467,627,064 bytes remained below20k/1GiB, canonical7.7924s and observed external16.0099s below30+30. Acceptance /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ios-local-sdk-archive-repair-01/actual-cli8-acceptance.json SHA256 7aa860ca7d300921886abc794ec7052fd18bae0e951b21155b9e743e0ef1975b.

Retain private attempts01/02 as prebody/prejournal fixture refusals (missing canonical query worker; omitted policy extent), and03 as7P/1F where the replacement fixture's write-only open was miscounted as a source read. The replacement observer counts every read-capable open including O_RDWR/r+/w+, excludes only known write-only opens, preserves the exact-one-read assertion and exercises both replacement branches. No helper or work bound was relaxed to make these controls pass.

Ordinary Node CI runs four portable catalog/projection/inventory regressions and explicitly proves the POSIX refusal on Windows; it does not certify the Mac-only transfer fixture. The new runner must be included in the actual test-source snapshot and canonical LF attributes. Root integrated the exact implementation, canonical shell and durable fixture, then the complete current399 tooling cases passed with zero failures/skips/cancellations/todo. All393 earlier actual case identities are retained plus the2 Android CDN and4 iOS archive cases; source hashes matched after execution and canonical shell render equality passed. Functional combined checks: native-followup-combined-399-01/checks.json SHA256395f8993690902f67512c2196c7cb744234966829e445bc8ad7d2cffc61a83aa. Clean source publication/adoption, complete measured source, fresh Pods replay, independent physical ios/Pods/SPM audits, Xcode build and every Android/iOS UI case remain required. Camera hardware, biometric hardware/signing and verified HTTPS domain boundaries remain separately unverified; no case is silently filtered or counted passed.


### 2026-10-30 — PR #558 PostgreSQL step-timeout regression

Status: source repair verified; replacement hosted CI remains required. On a26a4cd, PostgreSQL shard6 reported all117 cases passing in530.65seconds, but the newly added nine-minute Actions step timed out. The step took550.462seconds through its terminal summary, including launcher/teardown time outside pytest’s reported clock. Preserve that failed run (41014802180/job123928596357); it is not a product assertion failure or proof that the original12-minute job budget was exceeded.

Remove only the added step timeout and its two explanatory comments. Keep the original12-minute job, complete32-shard inventory, all assertion/query/lock/Future budgets, and faulthandler_timeout=60. The regression oracle rejects the actual nine-minute workflow (one expected failure), and the complete corrected sharding module passes82 cases with zero errors/skips. Root independently matched both exact tested candidate buffers before integrating them.

The complete a26 hosted run ended65successes, two failures (shard6 and its aggregate), and three skips, including the browser suite and staging. Shard25 passed on a26; the original bc834 timeout remains unexplained and retained. A local117-case shard25 execution also produced117passing JUnit cases and351 passing reports, but its wrapper failed by misreading the canonical reconciler journal return as a statuses map. Keep that wrapper failure separate from independent artifact reconciliation; no unchanged database rerun is authorized merely to obtain a green wrapper.

Native acceptance is still open. Actual iOS prebuild and Pods completed on a26, while its complete-output audit refused the20000-entry bound. Android configure03 refused an old private role path before the client JVM ran. These are scoped preparation results; neither is a current APK, Simulator app, full83-case device inventory or store archive.

## QA28 — Android USB transport and local Gradle resources (October 30, 2026)

Status: **source repairs verified; native acceptance remains open**. PRD J20/M22, US-MOB-01..08. Preserve the complete83-case/249-phase inventory independently for Android and iOS.

Actual Android configure04 failed when ktfmt0.22.0 read its bundled ktfmt-version.txt through Gradle's text-resource factory: Gradle eagerly constructed an empty-auth HTTP connector even for the local JAR resource. The repair returns a connector that refuses all five I/O entry points before constructing an HTTP delegate. The existing marked credentials, repository, TLS, redirect and Download guards remain unchanged. Actual MF11 passed every original eight transport phases, the unchanged official JAR resource read, five blocked-I/O controls and three malformed-auth refusals. This is configuration-component evidence, not a resolved application graph or APK.

The connected OnePlus was authorized through a separately owned ADB server. Read-only observations found Android16/API36, ARM64,4096-byte pages, an empty qemu property and a canonical USB path. No app, package, settings or data mutation was performed. Keep those observations separate from application acceptance and the required16384-byte emulator proof.

An explicit usb-reverse recipe binds ADB5042/Appium4729/system8206, distinct HTTPS127.0.0.1 API/web origins, the QA package and matching configuration, receipt, seed, binary and returned-session identities. Legacy emulator tuples and iOS defaults remain unchanged. Phone privacy observations use the exact QA package's run-as sandbox; they never enable root. Permission/I/O/ambiguous stat failures cannot become absent-copy evidence. Physical layout observations recheck getconf and boot identity and bind the current result to both retained receipts across V1, Queue/Privacy and ClientExtensions. Physical4K or16K workflows do not certify the separate16K emulator inventory.

The pinned local-transport.py helper is in the actual five-file Android admission snapshot, producer/consumer closure and Files fingerprint, with canonical LF Git attributes. Actual snapshot imports, missing/changed-helper refusals and descriptor-verified buffer staging are covered. Preserve the earlier missing-input/serializer preparation failures and the incompatible five-field physical test fixture; the final real four-field producer/consumer composition supersedes them.

The integrated27-path functional Node run passed719/719 with zero failures/skips/cancellations/todo and retained every original399 case exactly once. All12 owned groups and Git/source/runtime/output pairs closed. Acceptance: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/native-usb-gradle-functional-719-01/actual-exit-acceptance.json SHA25664621d575e636fc8a64ca6cba8f18f68029b6150fbd285462664751c85c03210. Independent complete Python components passed110 producer cases and23 admission cases; source buffers match the integration. These are source/fixture checks, not Appium passes.

Parent dc3d026b5f1eeb87c5279ec348b15b2fb24ba5b1 completed all five hosted workflows successfully:68checks passed, two intentionally skipped, zero failures, including all32 PostgreSQL shards and the browser suite. This supersedes the retained step-timeout regression for that revision; a new source revision needs its own CI.

The original configure04 cache-bound refusal and backend04 VM-bind failure remain failed. Fresh source-bound backend fixtures, actual Android configuration/APK, Simulator app, full native inventories and physical camera/biometric/signed-link checks remain required. No store archive or release-ready claim is made.

## QA29 — Isolate the SDK's empty Maven fallback (November 1, 2026)

Verdict: **Inconclusive for native build and release acceptance**. J20/M22, US-MOB-01..08. Actual MODEL14 reached Gradle configuration and failed at `expo-dev-launcher`'s `mavenLocal()` declaration; APK compilation was unreached. The original URI was not logged. A separate pinned Gradle9.4.1 locator execution proved that the same fresh-HOME recipe selects its absent `.m2/repository`, with no Maven settings or overrides. This is mechanism evidence, not an observation of the original failed URI.

The host role now captures a canonical, owned, empty0700 HOME, rejects the operating-system operator home and carries its identity and namespace in the verified role policy. Both Gradle entry points produce a bounded witness. The marker admits only that exact absent repository, rechecks the directory and namespace, and rejects settings, symlinks, overrides and foreign identities. Existing node_modules/Gradle roots, five JVM properties, HTTP marker, TLS, redirects and download guards remain unchanged.

The complete tooling inventory passed422 unique cases with zero failures/errors/skips/cancellations/todo; every earlier419 case identity remains exactly once and in order. Receipt `android-empty-maven-full-tooling-root-02-acceptance.json`, SHA256175d956c47033633d199d84e1f1303d4f8880472efdbbbdca58a33c5a5b19a0d. Retain the preceding422 run's three failed historical byte projections. The correction removes only the new hash-pinned Maven layer in those three named projections; their original digest constants and required/forbidden assertions are unchanged.

Actual pinned Node, javac and Groovy execution passed20 guard cases, including the real locator feeding the current guard, the historical guard's refusal, ownership/namespace/settings/symlink/override negatives and zero private-settings payload opens. Receipt `android-empty-maven-public-repair-01/targeted-guard02-acceptance.json`, SHA25639564799e1f4c582703daad603953bce35573312fdbd6f1c2a176bb8e573ddcc. Its source/runtime/output pairs and process closure passed; its separate footer does not establish a combined outer clock. The earlier fixture-parent source-pair failure remains retained.

These are build-tool components. Actual current APK/Simulator artifacts, all83 cases/249 phases independently per platform, hardware checks and signed store artifacts remain unverified.
# PR621 November 14 CI Follow-Up: Still Not Production Acceptance

Exact candidate291c5363f0fe30f16274bbb0c6f56674bb6c3d5b completed a fresh
build and all20 intended local Playwright workflows:20P/0F/0S/0retry,
10desktop/10phone. Evidence: outputs/bugs5-20261111/built-preflight-26.
This is the explicitly bounded UI component, not the full Docker gate,
Windows615 cold inventory acceptance, or production certification.

Its hosted CI43588886529 failed before the web coverage gate because the
pinned Playwright binary registry rejects ubuntu26.04-x64. The web job is
now pinned to ubuntu-24.04, matching the existing E2E jobs; a regression
asserts this runner and the unchanged15-minute job/coverage contract. No
browser-version override, dependency update, timeout or coverage waiver.
The shared source harness43588886526 failed one assertion because the new
trusted browser-install command makes201 Node commands, not200. Every
command must still carry all nine trust outputs and conditional admission.
The semantic API job also correctly rejected the unreviewed builder-map
change. The map now records the finite test-only helper input and synthetic
evidence boundary; canonical generated map/projection are regenerated.
Failed logs remain under ci621-291c-failures-01, not erased by later success.

All replacement hosted gates, unchanged full Docker inventory, protected
merge, guarded exact-main deployment and complete exact-production replay
remain required. Production still independently observed at34ce; no PR621
fix is claimed deployed from these local checks.

Candidate667f50cc6 repeats the fresh built20 workflows successfully with
0failures/skips/retries. Exact Security43590740545 and shared source43590740598
passed; Web43590740471 also passed, including full coverage, unchanged native
inventory budgets, fresh Next build and web Docker builder. Other API/PG and
later browser gates remain incomplete. These passes are source-bound, not
production or replacement-head certification.

The preceding291c API shard4 completed before workflow cancellation and retained
seven deploy-guard failures (1580P/776S), all explicitly naming the same missing
canonical validator helper. This was a real omission in the builder dependency
propagation, not a product API reproduction or an authorized deployment.
The repair adds that one literal helper to the actual dirty-input path array
and its shared omission/native-Git regression matrix. No whole test-tree
allowlist or dirty-source waiver is introduced. Failed evidence remains in
outputs/bugs5-20261111/ci621-291c-failures-01/api-shard4.log.

November14 follow-up226482: API shard7 retained38 failures,1350P/546S. Complete
structured results separate37 stale browser-job inventory assertions from one
release-owned CLI count mismatch97vs101. The new web browser worker is now an
explicit member of the reviewed job inventory and all three unsupported-label
negative cases. The CLI assertion includes four dated IP India tester cases.
Complete workflow plus new-worker modules:266P/0F/0S, not a changed production
test filter or weaker version guard. Earlier38failures are retained unchanged.

PG shard12 retained a nativeSIGSEGV139, not a failed SQL assertion:68fully-phased
passes, one setup-only case, no session completion/XML,129intended identities.
The active case is retained-width/date/category projection[analyzed]. Actual
merge-source60f1e609 has treec43d302d, identical to PR226482; runtime was Linux
CPython3.13.18. A partial60s faulthandler trace is inside SQLAlchemy child
traversal. The shared read-only test observer used a tree traversal over shared
CTE DAGs, which has separately reproduced bounded exponential expansion on
compiled PG and SQLite statements. Its repair retains object identities and
bounds unique nodes20000/rawedges100000/frontier, preserving opaque/DML,
cycle and overbound rejection. Pure file82P/246phases with all26other consumers
audited; original PG replay/fullCI remain required. No SQL rewrite, physical
query/latency-budget change, interpreter pin or disabled faulthandler.

Docker12/13 stopped before app tests on public-wheel download timeouts. Host
hash-verified Pillow succeeds0.49s; default container fullbody stalls while
headers succeed. The already-configured Docker Desktop proxy succeeds with
the exact wheel hash1.18s. One isolated unchanged-source API-target cache build
with predefined proxy build arguments completed315.9s/137packages and unchanged
CA/hash/license/model checks, with no runtime proxy ENV/history leakage, no
global config change and original container/volume inventories preserved.
This is acquisition/cache preparation only. Canonical fresh builds/fullDocker
and current-head hosted CI remain mandatory; no SkipBuild or timeout waiver.

The first original-case replay is deliberately retained red:84cases=82pureP/
2PGF,469.37s, complete native phase/XML evidence and unchanged source378255c6.
Both fresh/analyzed variants hit a too-narrow ClauseElement check, not a SQL
result/budget assertion. A minimal real ORM with_only_columns projection proves
SQLAlchemy retains _MemoizedSelectEntities: it is traversable/Visitable but
not ClauseElement. Six new compiledPG/SQLite plain/opaque/writable cases first
reproduced6TypeErrors. The classifier now validates the actual traversable
SQLAlchemy protocol, still rejects arbitrary objects and all DML/opaque/cycle/
overbound controls. Complete pure file88P/264phases after wholeAPI Ruff passed;
the second physical PG replay and complete hosted/fullDocker gates remain owed.
No previous red is relabelled fixed, no original elapsed/work bound changed.

### November 15: Browser Fixture Isolation And Dated Calendar Acceptance

PR621 full-docker-17 executed all4152 PostgreSQL cases successfully, with
12456 passed setup/call/teardown phases, eight reconciled groups and zero
skips/retries. Its later browser run is FAILED/INCOMPLETE, not release proof:
five actual timeouts and one worker-interruption result remain retained in
outputs/bugs5-20261111/owned-interruption-full17-04. Only157of790 browser
identities ended;150passed/1explicit skip/6nonpassing,633without terminal
results, including the interrupted in-flight workflow.
Independent full traces distinguish a209.460s pre-UI seed, a192.230s document
fixture and deadline setup plus89calendar clicks. Post-timeout assertions
cannot rehabilitate failed cases or establish sibling causes.

The test-only repair replaces all32 unbounded inline Python calls across
30dated specs with an awaited bounded helper. Local Docker fixtures use the
inspected owned API container's installed interpreter; local daemon, exact
release, loopback ports, fixture environment, output and independent child
deadline remain machine-enforced. There is no retry or silent host fallback
after Docker refusal. The adjacent audit also migrates fourteen already-bounded
inline launches and four finite file-program callers; it does not admit
arbitrary Python files. Independent review caught a renewal file being passed
to the inline-only runner and missing renewal/grace fields; the file adapter
and exact forwarding regressions address both. The
deadline journey uses the existing durable date route, verifies the event
destination and reload, and retains one adjacent-day round trip. All original
case identities, legal assertions and workflow deadlines remain unchanged.
Builder/cloud allowlists and the deploy dirty-input regression include the
new test helper; it is not admitted into the web runtime. No API application,
PG case, migration, provider policy, native/MacBook or customer data changes.

The initial helper74-case mock pass was followed by134 and142 integrated mock
cases on installed Vitest4.1.12. The latter predates the final quoted-field
renewal correction and is not final-source acceptance. Full web and E2E
TypeScript checks passed before the file-program extension; both are rerun.
A rejected/aborted fixture may leave its physical interpreter alive until its
independent30-second deadline; launcher kill is not claimed as immediate
physical-child termination. No such refusal is successful setup. These mocks
do not prove real Docker execution.
The deploy-closure component then exposed an integration defect in the new
unit's directory-only URL:16failed/7passed, all sixteen native failures name
that unresolved import. Replace it with four exact fixture file URLs, preserving
the existing fail-closed closure validator and finite COPY/ignore admission.
The failed XML remains retained. No missing-import assertion is waived.
Complete replacement790browser
acceptance, fresh exact-head CI, protected merge, exact-main deployment and
whole production replay remain required. The completed PG evidence is bound
to executed8f5, not restamped onto a changed candidate; any component reuse
requires independent source/dependency/native-evidence admission and fresh
new-head hosted PG proof where dynamic inputs are unresolved. All current
production bug verdicts remain unupgraded until their deployed journeys pass.

### November 15: Immutable API Installer Bootstrap

J14/M14 release verification remains Inconclusive. Full-docker-19 on724786
failed before API application installation, PostgreSQL or browser execution.
The fresh Python/OCR/CA layers completed; pip's initial uv0.13.5 no-candidate
message was not a reliable missing-version diagnosis. The unchanged installer
reproduction found that exact official version and then failed after six
interrupted wheel downloads. Both complete native failures remain retained.

The candidate copies the same approved uv0.13.5 binaries from the official
multi-architecture producer index pinned by SHA256, records the producer and
source commit in existing provenance, and checks the installed executable's
version before either runtime image. Exact upstream licenses, the compromised
CA removal, certificate verification and application frozen/hash-locked
installation remain unchanged. Two added contracts first failed against the
old bootstrap. That Windows red also exposed three preexisting notice-reader
fixture/platform failures; they are distinct from those two expected failures,
not discarded or relabelled as a successful red run. Component build/test
acceptance, fresh current-head CI/full Docker and deployed workflows remain
required. An upstream image/version probe is not whole-release certification.

The Windows test-reader diagnosis distinguishes named creation-time ctime from
descriptor change-time ctime. Shared identity uses the platform's real birth
time while each original before/after mutation comparison stays strict. The
replacement fixture opens a real delete-sharing Windows descriptor and proves
the old/new inode distinction before rejection, rather than accepting a sharing
exception. The original failed fixtures remain retained. No production reader,
runtime ACL, application schema or legal-source admission policy is changed.

Focused replacement on dirty724base completed54/54 cases with162 passed
setup/call/teardown reports, exact collected identities, native exit0 and
unchanged four source inputs. Both complete TLS/bootstrap and Teams-fence
modules ran. Full API Ruff passed. Real runtime-base component build and its
offline uv/uvx0.13.5, three exact notice hashes and148-root Python CA checks
also passed. Independent source review found no blocker. These are scoped
proofs only; new-head hosted/fullDocker and production certification remain owed.

The subsequent700 CI run failed API4's generic deployment-layer ordering test,
which still searched for RUN pip install. My exact-version-only consumer audit
missed that assertion. Original API4 retained1671P/265S/1F with native XML/journal
and exit123; the full20 second admission refused before any canonical Docker
process/app/PG/browser launch. Its source seal and earlier admission remain
retained as a refused attempt, not a started or interrupted full regression.
The ordering consumer now pins the same exact official COPY, asserts one
bootstrap and its ordering after copy-mode policy but before the inherited API
stage. Every existing frozen URL/hash/export/model-before-source assertion
stays. A broader generic-command/stage consumer audit and complete deployment/
packaging replacement modules are required before accepting the replacement
candidate. A pending branch/CI publication is not passing verification. No
runtime Dockerfile, app dependency, model, trust or production change is made
by this follow-up; the successful700 image is cache preparation only.


## QA30 — Canonical macOS native-gate fixture roots (November 11, 2026)

Status: **Partially fixed; complete replacement release gates remain required**. PRD J20/M22 and US-MOB-01..08. This is test infrastructure, not a new application acceptance result.

On the actual Mac, the complete 1,669-case native-harness inventory produced 1,666 passes, one failure and two declared Windows-only skips. The Expo Android mod compiler reached the QA observer with an aliased `/var/folders` fixture root; the observer correctly required its canonical `/private/var/folders` identity. A separate complete 103-case Python fixture run failed the four transport-loader producer subcases before their intended replacement assertions for the same reason. The retained original reports are `native-release-20261111-ZzEIol4V/full-harness.tap` and `local-fixture.test.py.log` under the external mobile evidence root.

Resolve only the newly created fixture roots before passing them to production code. Preserve the production namespace/descriptor guards and every changed-byte, hardlink and symlink rejection. The original complete Expo build-config module now passes 94 cases with its two unchanged Windows-only skips on this Mac's original temporary-directory configuration; the complete Python fixture module passes 103 cases, including all four producers and their original negative controls. The adjacent store-host fixture's separate setup failure came from selecting Apple's Git shim while its intentionally empty environment omitted Xcode configuration; selecting the pinned Homebrew Git yields all 33 original passes. No production authentication, permission, source-integrity check or deadline changed. Full frozen Node/Python replay, hosted CI and actual native/store gates remain open.

## QA31 — Mobile build-tool Forge advisories (November 11, 2026)

Status: **Partially fixed; final release and native gates remain open**. A fresh complete installed mobile audit found node-forge 1.4.1 affected by GHSA-6889-vf6x-f3g5, GHSA-w4xr-hqv8-ch44, GHSA-6cv4-p8m7-4r25 and GHSA-j8rw-jp99-435v. The maintainer advisories and official npm distribution identify 1.4.3 as patched. Pin the override, regenerate the one affected locked identity and independently reinstall it. Retain the upstream BSD-3-Clause selection and unchanged complete dual-license text, with the actual 1.4.3 source commit and integrity in the existing build-tool notice and lock checks. The scoped host TLS fixture must use the same version.

Six added parser cases reproduce the old identity-key forgery, unoffered TLS compression, sessionless handshake states and bounded hostile header/cookie parsing; the old-version failures remain outside Git. All 15 original-plus-added Forge checks pass on the actual installed 1.4.3 package, including real signatures, old RSA parser negatives, exact locked/installed identity and notice equality. A fresh audit with a low-severity threshold reports zero vulnerabilities. Preserve the earlier incomplete fixture candidate separately. This is dependency repair evidence, not APK/IPA or store acceptance.

The complete replacement harness also correctly refused the older whole-lock pin in the iOS local archive catalogue. Rebind that catalogue to the reviewed regenerated lock and regenerate the Simulator entry with the canonical helper renderer; preserve all ten archive identities and their unchanged package/producer/license pins. The admission regression now rejects the exact older same-size lock before opening an archive, in addition to its original growth refusal. The first 71705867 source replay remains incomplete: its separate real Calendar TLS case failed without root-cause diagnostics. An isolated synthetic diagnostic copy passed and cannot close that failure. Add failure-only fixed route/status/count diagnostics to the original case, retaining the same request promise, all assertions, no replay and all existing time bounds.

## QA32 — Preserve exact secret-scan provenance across a native test rename (November 11, 2026)

Status: **Partially fixed; complete native scanner and hosted replay remain required**. PR612's original Security job 130554980553 retained 37 redacted tree findings: 36 matched existing reviewed immutable spans; one public synthetic Calendar step lookup did not. Git attributes that unchanged line to commit 60cc453557b7fe0ab1b5dbb106997729e2402273, line 199 of `v1-counsel-prerequisite.test.mjs`, subsequently renamed to `v1-counsel-prerequisite-cases.mjs`. The old scanner constructed the origin fingerprint using the destination filename, which did not exist in the origin commit.

Review only that exact original public lookup span (SHA256 750b0f5b573323ce0208d0b132a29c1af8a79d4c3fa33a1af410ffa1bdc40e7c). Resolve the original filename from real Git attribution, validate its canonical relative path, require the complete span's identical origin/path and consecutive original lines, then compare the actual immutable original blob bytes. Keep every existing rule, selected-history fence, byte/cache bound and unknown-finding rejection. No branch, folder, rule, destination-path or value regex is excluded. The original scanner fails the new real-Git rename oracle; all nine public-vector controls pass after the repair, including changed-span refusal. The first complete local scanner attempt lacked the digest-pinned image and is incomplete, with its failed reports retained; it is not evidence of an application secret or a passing scanner. Real unmerged-secret canaries and the complete replacement scanner still must pass before closure.

After independently preparing the exact official digest, the complete replacement native scanner regression suite passes 97 cases on the private Docker engine, including the actual scheduled/manual unmerged-secret refusals and the rename/changed-span controls. The original missing-image run and the interrupted public image download remain retained. Tracked-tree plus selected-history scanning of the final candidate and the new hosted Security run remain required.

## QA33 — QA gateway permits survive unrelated directory activity (November 11, 2026)

Status: **Partially fixed; final source/native gates remain required**. Preserve both complete source failures: the Calendar producer call on 71705867 and the fast-clock TLS probe on 127fd2a6. A separate 32-process diagnostic experiment with 64 independent synthetic TLS fixtures reproduced the Calendar failure once. Its passive, fixed-label exception trace identified `runtime_source_bytes` rejecting the final ancestor namespace comparison. That reader compared directory size, link count and modification/change times, so creating an unrelated sibling could invalidate an otherwise unchanged held source. The separate fast-probe failure had no original exception trace; it uses this same reader but is not independently attributed by that trace.

A deterministic real-filesystem regression creates siblings during the held descriptor read: the original code refuses with `V1_RUNTIME_NAMESPACE_CHANGED`. Compare each directory's stable device/inode, owner/group and mode instead. Preserve complete before/after metadata for the source file itself, exact final pathname resolution, non-symlink directories, parent replacement/permission refusals, source hashes and descriptor closure. The POSIX permission-mutation control is explicitly unexecuted on Windows, where actual ACL acceptance remains separate. Rebind the canonical gateway implementation digest to the exact changed bytes.

The deterministic positive and existing replacement plus permission negatives all pass on this Mac. Repeating the diagnostic experiment after the repair yields 64 of 64 independent synthetic fixture passes under the unchanged TLS/producer limits, including all original rejection/replay assertions. This is controlled QA gateway evidence, not Android/iOS case credit. Keep the original incomplete source runs and diagnostic copies; the complete frozen source inventory and actual native suites remain open.

## QA34 — Windows Forge parser regression isolation (November 11, 2026)

Status: **Partially fixed; hosted Windows acceptance remains required**. PR612 revision d01ba99a passed Security, all three CodeQL analyses and the Ubuntu installed dependency audit. Windows job 130584046255 failed the new hostile-whitespace parser case: its synchronous Node subprocess returned ETIMEDOUT at 1,522 ms under the 1,500 ms limit. The original output does not identify whether the parser started. Preserve that failure; it is not a measured parser regression in Forge 1.4.3.

Use a terminable Node worker instead of launching a second operating-system process. Start the same 1,500 ms watchdog before worker construction and include worker startup, the unchanged 160,002-byte header/cookie input and exact decoded-value assertions. Inherit the reviewed Node bootstrap and environment without overriding execArgv or NODE_OPTIONS; retain worker errors and nonzero exits and await termination in every outcome. All 15 checks pass on this Mac. An independently staged, byte-identical copy against the actual old 1.4.1 installation still fails the watchdog and terminates; evidence is `native-release-20261111-ZzEIol4V/forge-worker-old-control`. This is local harness evidence, not actual Windows acceptance.

Two separate d01ba99a browser jobs (130584046095 and 130584046214) failed before browser tests during operating-system dependency installation. Their logs explicitly report temporary DNS resolution failures for `azure.archive.ubuntu.com`. Preserve them as infrastructure failures with the browser journeys unexecuted; do not change application assertions, omit dependencies or count them as passes. A complete fresh hosted run is required.

Actual hosted Windows acceptance on 65ce1aff succeeds: job 130593869141 passes the complete installed dependency audit, and its hostile header/cookie worker completes in 164.926 ms under the unchanged 1,500 ms startup-plus-parser watchdog. The complete local frozen source replacement also passes after explicitly activating the already reviewed Python dependency paths. Preserve its preceding operator invocation, which omitted cryptography and produced three setup errors; those are not application failures. Windows parser isolation is **Properly fixed** at this CI surface; native/store acceptance remains open.

## QA35 — Browser CI Ubuntu mirror setup (November 11, 2026)

Status: **Partially fixed; fresh hosted browser execution remains required**. The runner's upstream `configure-apt-sources.sh` installs a priority-one Azure HTTP mirror before the two official Ubuntu HTTPS archives. Both independent browser jobs failed during package installation with explicit DNS failures for that Azure hostname. The same dependency step remained pending in the next revision while Windows and Ubuntu dependency audits passed.

Before each unchanged Playwright `install --with-deps chromium` invocation, verify the exact reviewed three-line runner mirror configuration, root ownership and regular-file/non-writable metadata. Select only its existing official HTTPS archive and security mirrors, read the exact new configuration back, and retain all existing APT signature/trust settings, Node trust environments, dependency installs, test assertions and job time limits. Unknown runner configuration refuses explicitly. The existing complete build-configuration module passes 94 cases with its two unchanged Windows-only skips and verifies identical setup ordering on both browser jobs. Actual package installation and the browser journeys still need the fresh hosted run; the original failed runs remain retained.

The b36a02d3 source job 130602156440 subsequently failed with explicit DNS failures for `archive.ubuntu.com` as well. The mirror-only candidate did not repair this broader failure; retain its failed logs. Remove that speculative mirror mutation. Canonical main CI already documents this exact optional-font APT failure and instead downloads locked Chromium, then proves a native browser launch and rendered page before its application suite. Apply that existing Ubuntu 24.04 runtime contract byte-for-byte, including all nine trust outputs and its two-minute setup bound, to both mobile browser jobs. Keep every downstream renderer/browser assertion and the existing job time limits. No missing-library bypass is enabled; a broken browser launch still fails. Independently assert identical runtime steps, download-before-runtime ordering, matching runner identity, no continue-on-error and unchanged validation. Reconcile the exact cross-workflow Node inventory from 171 to 173 commands for the two added runtime probes. The complete impacted build-configuration/tooling run passes 542 cases with its two unchanged Windows-only skips. Full frozen source and actual hosted browser execution remain required.

## QA36 — Windows checkout installer archive permissions (November 11, 2026)

Status: **Partially fixed; actual Windows execution remains required**. Job 130598256967 on 748e89a9 refused before archive payload admission with `NPM_TOOLING_WINDOWS_OWNER_WRITE_SCOPE_REFUSED`. Its validated native diagnostic identifies ARCHIVE_PRE_READ, runtimeOwner=true, tokenUserPresent=true and writeScopeSafe=false (ACL SHA256 46d489c16dd3015ae56df51f72ed2758374c259d45b7e4caa9d58be0935e59fb). It does not identify the foreign writable principal; do not infer one. The following dependency tests were unexecuted and artifact retention correctly failed for their absent inventory. The preceding revision's complete Windows success remains independent evidence.

Prepare only the exact public npm archive in the ephemeral Windows checkout. Reject a reparse point or wrong extent, hold a read/permission handle that denies concurrent writes/deletion, verify the unchanged pinned digest, and apply a protected DACL through that same handle for the current user, SYSTEM and Administrators. Preserve ownership. Re-read the protected ACL and hash the same held bytes again before closing. The existing installer still performs its complete native ACL, namespace, descriptor, archive and extracted-runtime verification; none of its refusals or deadlines change. Both exact workflow inventories include this preparation before installation. Complete build-configuration checks pass 94 cases with two unchanged Windows-only skips on this Mac; PowerShell parsing and actual Windows ACL acceptance require the next hosted run. Preserve the earlier local inventory mismatch from adding the step without updating its independent expected command list.

The actual next Windows job 130602157034 passes the protected-handle preparation and completes installer execution, reaching the installed graph inventory. Its remaining audit and parser steps are not yet complete. The complete local b36a02d3 harness also exposed the existing command classifier matching the words “npm archive” in the PowerShell log message. Name that public object an “installer archive” in the diagnostic; retain the unchanged classifier, exact 171 Node command count and nine trust-output assertions. The focused classifier passes; preserve the earlier 1,672-pass/one-failure/two-skip full report until the complete replacement succeeds.

Hosted Windows job 130602157034 subsequently completes successfully, including the protected archive, full installed inventory, installer and dependency audits, and parser regressions. The complete local d3648f17 replacement passes all 686 mobile cases, mobile TypeScript, the 1,675-case harness (1,673 passed and two unchanged Windows-only skips), and all 17 Python modules. These results close that specific environment failure on the observed runner; retain the original unsafe-ACL refusal. Each subsequent revision still needs its own hosted acceptance.

## QA37 — Explicit local TLS context in the Calendar producer regression (November 11, 2026)

Status: **Partially fixed; fresh CodeQL analysis and independent alert verdict remain required**. PR612 CodeQL alert 836 (`js/file-access-to-http`) reports the generated local public certificate flowing directly into `https.request` options in `calendar-producer-gateway-cases.mjs`. The helper uses a fixed 127.0.0.1 host, a bounded ephemeral port and synthetic payloads; the original alert alone does not prove certificate exfiltration or a production disclosure.

Construct an explicit TLS 1.2 minimum secure context from that generated certificate, then pass the context as transport configuration. Keep the fixed loopback address, hostname/certificate verification, no-paid marker, authentication, exact bodies/receipts and original two-second request bound. Extend the existing real TLS case with an untrusted context that must reject the self-signed certificate before any upstream request. The complete 178-case V1 module passes with zero failures/skips/cancellations/todo, including byte-exact payload and negative permit controls. No CodeQL exclusion or alert dismissal is added. The complete frozen source replacement, new analysis and current-ref alert query remain required.

The complete local 9865fc7b frozen source passes all 686 mobile cases, TypeScript, 1,673 of 1,675 harness cases with the two unchanged Windows-only skips, and all 17 Python modules. A subsequent authenticated query of open CodeQL alerts for `refs/pull/612/merge` returns an empty inventory after the new analysis. Keep this separate from the same revision's hosted source-harness failures below; there is no alert dismissal or new suppression.

## QA38 — Provider-settling fixture mutations start after writing (November 11, 2026)

Status: **Partially fixed; hosted replacement remains required**. On 9865fc7b, browser handoff, Windows setup and both installed dependency audits pass. Hosted source job 130610915077 then executes the full native harness and fails the two provider-settling fixtures. Their child processes start a 300 ms timer before staging begins. The actual stacks show ctime changing between the writer's fstat/lstat checks, and size already becoming 74 rather than 73 before the writer's completion assertion. These mutations reached the write phase instead of the settling phase named by the tests. Preserve the original strict writer refusals; they are not evidence of a production file-corruption bug.

Schedule the fixture mutation after the first actual settling sleep. Before mutation, read and prove both completely staged public fixture payload hashes. Use the real sleep, filesystem writes and metadata observations; preserve the unchanged 1,200 ms settling window, production staging/writer code, full metadata assertions and exact size-change rejection. Prove one successful mutation and restore the scoped wait hook on both successful and rejecting paths. The complete 24-case privacy module passes with zero failures/skips/cancellations/todo. Complete frozen source and hosted replacement are still required; this gives no iOS native case credit.


## QA39 — Native Files admission retains scoped matter reads (November 12, 2026)

Status: **Partially fixed; fresh complete native replacement required**. The actual Android Files run on 40e20bff passed FILES-01 through FILES-03. FILES-04 received the native upload acknowledgement, then its isolated source-admission child rejected `Exact existing route inventory required`. The retained helper required a route object containing only `routes`; the live gateway also contains the reviewed `coreMatterReadAdmission` exact-query fence. A read-only replay of the original helper against those configuration bytes reproduces the same refusal. This is an admission-harness defect, not proof of failed upload persistence or a reader defect. FILES-05 through FILES-17 remain unexecuted; postflight proves the provider originals unchanged. Preserve the acknowledged upload and failed admission attempt without replay.

Update both Android and iOS admission adapters to accept only the legacy shape or the reviewed scoped shape. Bind the scope to the current receipt's core epoch; require the existing stage, target count, default-target digest and unique exact hashes, forbid a bare matter collection route, and preserve the entire guard when adding the single acknowledged download route. Unknown shapes, malformed/foreign scopes, wildcard routes and replay remain refused. Regress both complete container flows with immutable before/after snapshots and compare the real gateway's native-bearer/query denials before and after admission. The focused Android 27-case and iOS 16-case modules pass on this Mac. This supplies no additional native acceptance credit.

Evidence: private task root `native-release-20261111-ZzEIol4V`, `files-scoped-route-root-cause.json`, original `canonical-pinned/files-full-01/files-reports/2026-11-11T18-19-55-855Z-android-files-706f8e27`, and `files-scoped-route-original-regression.log`. The earlier canonical Core run remains separately incomplete at NATIVE-13 MFA-field visibility (12 passed, 11 unexecuted); two subsequent focused first-13 controls, including exact requested capabilities, did not reproduce that failure and do not close it. Current iOS native case credit is zero. Release verdict remains **NO-GO** pending complete replacement suites, real-device requirements, signed store artifacts and production verification.

## QA40 — Retain native CI evidence before a stalled report upload (November 12, 2026)

Status: **Partially fixed; complete replacement CI and downloaded artifacts required**. On630b81dc, job130761351165 completed browser execution successfully in51m22s and reconciliation successfully in1s. The following full-report upload ran10m31s and failed; the job exceeded its unchanged60-minute limit before the separate native-evidence upload completed. The hosted annotation confirms the job timeout. Actions job-detail requests initially returned502/read timeouts; the later job-log download returned BlobNotFound. These observations do not establish the transport root cause or supply the missing browser artifacts. Retain the original canceled job and missing evidence; its successful execution steps are not complete downloadable acceptance.

Upload the small, invocation-owned native evidence immediately after reconciliation, before the full report. Bound the native upload to2minutes and the report upload to3minutes, both fail-closed with always(), under the unchanged60-minute job limit. Preserve every existing artifact name, exact raw/native path, retention period, missing-native refusal, independent project and union consumer. Browser inventory, retries, workers, assertions and interactive deadlines remain unchanged. Add negative contract controls for reversed ordering, omitted upload bounds, omitted raw paths and ignored upload failure. Full workflow-consumer and affected harness verification plus fresh hosted success and inspection of the downloaded artifact remain required; no native app case or store acceptance follows from this repair.

The complete workflow-consumer module passes262cases, and the complete affected mobile build-configuration module passes94cases with its two unchanged Windows-only skips. Original local setup/contract failures remain retained: the offline checkout initially lacked the required origin/main witness; the first negative upload-bound controls raised KeyError rather than the required assertion; and the first Node invocation selected Apple's unavailable default command-line Git. Verify canonical main before adding its local witness, assert missing bounds through get(), and activate the pinned Git/Xcode environment. These corrections do not change application assertions. Fresh hosted upload and downloaded-artifact acceptance remain open.

## QA41 — PowerShell metadata fixture dependency readiness (November 12, 2026)

Status: **Inconclusive; environment-readiness candidate requires complete replacement verification**. Onfc4c4201, web job130876468785 executes292Vitest modules/2774cases:291modules and2773cases pass; the first PowerShell metadata-header case takes19,222ms and exceeds its unchanged15,000ms limit. Later PowerShell-backed cases take1,702ms/1,390ms. The successful40e20bff parent used the same Ubuntu26.04 image20261101.186.1 and reported5,513ms for that first case. This is not evidence of runner-image drift. The original failed report and its missing coverage artifact remain retained. Its exact slow native substage was not captured, so do not claim a measured startup, AST or network cause.

An isolated official PowerShell7.6.9 Mac ARM64 runtime executes the original fixture and all five exact header arguments successfully in0.555s. That is not a reproduction of the hosted timeout. A proposed AST-scan reduction retained payload parity but took0.637s on this Mac; preserve it separately and do not promote it as a performance repair.

Add an explicit, one-minute-bounded SDK readiness step before web coverage. It parses only a fixed synthetic assignment, executes only the fixed arithmetic literal6*7 and checks native AST callback/JSON support. It has no repository-root parameter, product-source reads or HTTP commands. The actual five Docker-source command invocations, embedded Node fetches and Python request remain in the original unchanged Vitest module, under its unchanged15-second test and30-second PowerShell child limits. No assertion, coverage threshold, test inventory, retry or job limit changes. This prepares the dependency; it does not certify cold PowerShell startup performance. Complete host frontend typechecks/coverage/build, independent workflow consumers and fresh hosted acceptance remain required. No native app or store acceptance follows.


## QA42 — Windows SDK startup before command-file hardening (November 12, 2026)

Status: **Inconclusive; release NO-GO**. On pushed c30eb82a, Mobile source run43132328078 job130899215047 failed before dependency installation with `CI_TRUST_COMMAND_HARDEN_REFUSED_TIMEOUT`; the composite trust step lasted4389ms. No Windows installed graph or audit executed, and the missing artifact remains a failure. The original decoded log is retained outside Git under `native-release-20261111-ZzEIol4V/c30-windows-installed-audit-original.log`. The exact slow subprocess stage was not measured; do not call this a proved ACL or SDK cold-start root cause.

Prepare the exact Windows PowerShell5.1 SDK in a separate Windows-only composite-action step, with one10-second-bounded, fixed synthetic parser/identity/reflection probe. It has no repository-source or runner-command-file input, ACL mutation, network request, credential inheritance or retry. Readiness cannot substitute for hardening: the actual command-file operation still owns its original4-second child,3.5-second script,10-second hardening and30-second overall preparation limits, unchanged byte/handle/namespace/owner/ACL checks and fail-closed result decoder. Complete regression coverage includes strict output, timeout, signal, exit status, context, executable and isolated-environment guards. Fresh actual Windows execution and full installed-dependency audit are required before upgrading this candidate.

Separate c30 evidence: all292 web modules/2774 cases, coverage, TypeScript and the production build passed locally; fresh hosted web coverage and Next-build steps also passed with QA41 SDK preparation. Its actual ARM64 APK built successfully in539seconds with a source-bound receipt; that is build evidence, not83-case device acceptance or a signed store artifact. The original failed host environment attempts remain retained.


### Native Queue input follow-up — 2026-11-12

J20/M22, US-MOB-01 through US-MOB-08: **Partially implemented**; release
**NO-GO**. Actual f4942cfd Android and iOS Simulator builds passed. The actual
f494 Android Queue/Privacy run completed both setups and teardowns with paired
sessions and passing postflight: Privacy passed completely, Queue failed at
its first task-detail transition. One current Privacy case is independently
reconciled; the whole suite remains failed. The ordinary native click had no
corresponding detail-read request. A separate, source-bound native diagnostic
found the exact task button fully visible and enabled; one documented Android
clickGesture opened its exact detail and produced one successful queue read.
This is measured input-path evidence, not proof of an original network cause.
The narrower idle-scope candidate alone still failed and is retained. A fresh
complete page/detail replay of the primary gesture passed, with normal logout,
session deletion and settings restoration. It has zero full-suite credit. No full-suite,
distribution-signing or store-submission completion is claimed. See
`docs/mobile/NATIVE_QUEUE_TOUCH_2026-11-12.md`.


## 2026-11-12 — exact native Matter reads and settled Queue input

J20/M22, US-MOB-01..08 and QUEUE-01/PRIVACY-01 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Both dbd2 actual QA builds and the
complete source gate passed. Its full Android QP attempt credits zero cases:
Queue failed a retained unclassified403 after Matter navigation; Privacy stopped
on the poisoned ledger. Source proves a missing exact owned drafts read, now
admitted in both registration validators with strict foreign/write refusals.
Candidate native replays preserve task/First-page input failures; one replay
proved exact task facts, and a separate gesture reached all25 first-page rows
before its collector failed. Settled-frame single primary input now covers the
four fixed Queue navigation controls and task rows, without retries or longer
bounds.70 JavaScript,30 controls and109 gateway cases pass. Replacement native
acceptance and both store submissions remain open. See
[dated evidence](mobile/NATIVE_QUEUE_WORK_READS_2026-11-12.md).

The subsequent expanded native05 replay passed both complete pages, all nine
filters, exact task facts/Matter identity and one owned drafts GET200, with
settings restoration, normal exact-member logout and session deletion. The
independent reconciliation retains the original rejection counter. This focused
dirty-harness proof earns zero full-case credit; complete replacement acceptance
and the release NO-GO remain unchanged.


### 2026-11-12 native Core rules setup

J20/M22 / US-MOB-01..08 remain Partially implemented, Inconclusive and release
NO-GO. The full c8dd iOS Core23 run had 8 passing cases, 14 failed phases and
8 unexecuted calls; all 23 sessions were closed. NATIVE-09 reached Add note, then
the missing policy GET blocked its editor. Exact read admission and synthetic
native consent setup now have focused actual Simulator proof; a complete
replacement run is still pending. See
[the dated evidence](mobile/NATIVE_CORE_CONDUCT_SETUP_2026-11-12.md).
The 300b CodeQL analyses and independent alert verdict pass without waiver;
main CI, remaining native inventories, signing and store submission are not
inferred from that result.


### 2026-11-12 replacement iOS Core and CI diagnostic evidence

J20/M22 / US-MOB-01..08 release remains Inconclusive / NO-GO. The separate full
iOS Core23 replacement now passes all 69 phases, postflight, native exit 0 and
all 23 unique session cleanups; the old failed run remains retained. See
[Core evidence](mobile/NATIVE_CORE_CONDUCT_SETUP_2026-11-12.md). The remaining
60 iOS cases are not inferred. Android's remaining native work and both store
submissions remain outstanding.

300b CI shard 9 crashed on SIGSEGV during a partial 60-second thread dump; its
127 selected cases include only 67 completed passes. The exact crash cause is
Inconclusive without a core backtrace. An equally timed Python-owned observer,
with fatal crash handling and all budgets/assertions intact, passed a physical
60-second qualification plus all 147 affected native Python/PG cases (441 phases,
native exit 0). See [diagnostic evidence](mobile/CI_THREAD_DIAGNOSTICS_2026-11-12.md).
New hosted CI is still required; no mobile/store case credit is granted by that
infrastructure replay.

## 2026-11-13 — native stored-session recovery and private Play qualification

J20/M22, US-MOB-01/02/08 remain **Partially implemented; Inconclusive; NO-GO**.
An actual iOS Files setup stopped after compatibility 200 / native refresh 403 /
logout 204 and left an idle compatibility panel. One bounded public recheck after
acknowledged authentication rejection now allows fresh secure sign-in; it never
replays the rotating token and preserves cleanup, unknown-outcome and policy
denials. The complete mobile suite passed 690 cases and type-checking passed;
rebuilt native acceptance remains pending. Google Play version2 is available only
to the owner on the internal test track, unreviewed and not publicly launched.
See [dated evidence and limits](mobile/NATIVE_SESSION_RECOVERY_2026-11-13.md).

## 2026-11-13 — Android public compatibility auth proof

J20/M22, US-MOB-01/02 and NATIVE-01 remain **Partially implemented; Inconclusive;
NO-GO**. The rebuilt Android app completed normal MFA/PKCE and native identity
checks, but its auth proof wrongly counted the credential-free compatibility GET
as prior authenticated success. The consumer now applies the existing exact-GET
public-policy exception;40 consumer/MFA/traffic checks passed, retaining every
negative guard. Fresh native acceptance remains pending. Binaries/backend stay
6fbcad12; this host-consumer revision is recorded separately, with no source
guard relaxed or older failed report upgraded. See [dated evidence](mobile/NATIVE_AUTH_PUBLIC_POLICY_PROOF_2026-11-13.md).


## 2026-11-13 — native MFA status viewport

J20/M22 / US-MOB-01..08 / Android NATIVE-13: **Partially implemented**,
bug **Partially fixed**, release **NO-GO**. The actual rebuilt Android Core run
retains 12 passed calls and 11 unexecuted calls after the MFA success status
was offscreen. Native fixed-control/frame observations revealed the exact
message after one upward scroll; the gateway acknowledged MFA and identity
reads with 200. The browser status now accompanies its connection action and
is its accessible description. The complete 35-case component suite and web
TypeScript passed; replacement native/production acceptance remains pending.
No native assertions, timeouts, MFA/PKCE or authorization rules were relaxed.
See [exact evidence and limits](mobile/NATIVE_MFA_STATUS_VIEWPORT_2026-11-13.md).


## 2026-11-14 — Android native receipt-search latency

J20/M22 / US-MOB-01/02/08 / QUEUE-01 and PRIVACY-01 remain **Partially
implemented; Inconclusive; NO-GO**. Both source5 Android QP call bodies passed,
but the original time window interrupted final cleanup; no full QP credit.
A real native comparison found three unnecessary upward searches while reading
ordered receipt fields (11.457seconds versus3.695seconds with downward search).
The narrow harness correction preserves every receipt value, negative guard,
request count, gesture limit and deadline. Two red regressions became green
in the complete77-case module; fresh full native and source gates remain open.
See [retained evidence and limits](mobile/ANDROID_RECEIPT_SEARCH_LATENCY_2026-11-14.md).


## 2026-11-14 — CI observability audit contract reconciliation

Status: Partially implemented. Release verdict: NO-GO pending complete native execution and remaining CI.

CI run 43535689936, API coverage shard 13/13 (job 132264142381), exposed the older FastEmbed workflow source assertion still requiring the base-only sync command. The security workflow intentionally installs `--extra observability` so the strict physical installed-metadata audit includes the optional telemetry packages. Reproduced against frozen revision 723552ba: 13 passed, one failed in `test_fastembed_pillow_rebuild_20261021.py`; updated only the expected exact sync command. All existing `uv pip check`, strict OSV, installed-site-package and no-ignore/no-fix guards remain intact.

Verification: complete FastEmbed module plus the unchanged explicit hearing-channel module: 48 passed, zero skips/errors (33.40 seconds), retained JUnit `/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/ci723-contract-green-01.xml`. The second module independently verifies the backend's empty-channel contract; this is not a native or deployed-production acceptance claim. Native builds and executions remain bound to the separate clean 723552ba checkout; this test/document-only follow-up does not alter application, dependency, gateway, build or native harness bytes. Current native acceptance is still incomplete; no historical case credit is transferred.


## 2026-11-14 — Native V1 raw matter DTO boundary

Bug verdict: Partially fixed; native verification remains incomplete. The actual source-723552ba V1 producer created its 26 contracts, eight matter parents, three IP families, scoped grants and three confirmed deadlines, then refused its external fixture projection because raw MatterRecord omits the invented `is_disposed` and `restricted_access` keys. Retained failed run: `/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/v1-723552ba-android-producer-01/phases`; it is incomplete, with zero native credit, and must not be resumed or renamed into a passing aggregate. A separate marked member GET returned all three exact deadline rows; that read does not complete the failed phase.

Adjacent canonical viewer and inbox producers also assumed raw `is_disposed`. A shared strict boundary now validates actual company, UUID, lifecycle version, operational status and `is_active` before producing the internal `is_disposed: false` fixture field. Missing/unknown/closed/disposed status, missing/false activity, a foreign tenant or contradictory derived state remain rejected before any child write/worker. The external base plan must derive restriction from the acknowledged access response rather than MatterRecord. Raw API acknowledgements are not rewritten.

Verification: complete 178-case V1 JavaScript module and the independent Python inventory passed at `/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/v1-matter-record-contract-fix-01/`. Existing tests now exercise raw API-shaped matter responses without the derived key; the negative inbox journeys retain zero worker/child dispatch. The first focused attempt exposed an incomplete calendar composition double missing the actual lifecycle field (177 passed, one failed); the double now models the real required field, with original assertions and counts unchanged. Stronger fresh-profile API and native acceptance is still pending.


## 2026-11-14 — Actual Android control and read-admission observations

Partially implemented / Partially fixed / NO-GO. The installed19852a38 Android
build exposed selection state on a checkable parent and uppercase native
work-leave Alert buttons. Preserve those failed observations; the repaired
canonical functions passed the exact parent and Stay/Leave boundaries on that
installed build. The real Matter/privacy repository constructors independently
reproduce missing exact read admissions; no wildcard, IP-as-Matter or deletion
write route is added. The complete changed JavaScript module passes179/179,
including the additional parent-selection regression and negative dialog guards.
See [dated evidence and remaining gates](mobile/NATIVE_V1_SETUP_2026-11-14.md#2026-11-14--actual-android-control-and-read-admission-observations).
Full current-candidate native acceptance remains0/83 per platform; no earlier
native pass is transferred, and earlier unclassified network refusals stay
incomplete. Fresh full source gates and native builds/execution remain due.

## 2026-11-14 — Native Sources Back and V1 evidence closure

**Partially fixed / NO-GO.** Actual e725017d Android Page2/detail/Back reset to
Page1. Retain only the cursor while unmounting readers, then freshly authorize
Back; preserve inactive leases and type/company/session/pop resets. Its V1 run
also filled the original2,000-event journal:5calls passed,9failed,1interrupted,
2unstarted, no summary. Original evidence is retained. Separate mandatory,
bounded, hash-bound browser/native streams and independent owned-session cleanup
now produce honest incomplete output without replaying mutations or lost acks.
Measured Calendar normalization/clipping and viewer accessibility topology are
repaired in the harness; diagnostic05 passed both exact readonly rows on M21,
with zero candidate acceptance credit. See [scope, budgets, evidence and remaining
verification](mobile/NATIVE_PAGINATION_EVIDENCE_2026-11-14.md). Fresh candidate
builds and all83 cases per platform remain required; this entry does not close
the native release gate.

## 2026-11-14 — Sources cursor belongs to its navigation instance

**Partially fixed / NO-GO.** The adjacent audit after2a053086 identified cursor
aliasing across nested Sources entries, tabs and a same-index pop/push in one
commit. The expanded harness executes the actual app JSX mapping: all3new
journeys reproduced the wrong cursor before repair. Allocate a fresh explicit
entry instance before navigation and retain one cursor-only host per entry
across all tab stacks, activating only the exact current route object. Readers
and inactive callbacks remain retired; previous results never transfer. Preserve
[the failed source reproduction and exact follow-up scope](mobile/NATIVE_SOURCE_LIST_OWNERSHIP_2026-11-14.md).
The preceding Android APK build/postflight passes remain historical source
proof, with zero acceptance credit for this follow-up. Fresh gates/builds and
complete independent83-case native suites remain required.

## 2026-11-14 — Native release integration and gate fixture repairs

**Partially fixed / NO-GO.** Preserve six concurrent Copilot Autofix commits
through20bc62bb and the navigation-instance repair. Restore acknowledged handler
completion before transport unpatch on interruption; the real new regression
reproduces the lost-cleanup wait and the complete122-case Python module passes.
Bind the real navigation helper in the two existing whole-app reader fixtures,
keeping all assertions. Retain the failed706mobile/1807harness gate and all454
Python inventories. Reduce redundant physical synchronization only in explicitly
counted offline saturation fixtures; native synchronization and every original
security/time/entry bound remain unchanged. [Exact proof and remaining gates](mobile/NATIVE_RELEASE_INTEGRATION_2026-11-14.md)
keep quiet diagnostic success distinct from a causal diagnosis or native pass.
Fresh full gates/builds/83-case suites remain required.

## 2026-11-14 — CodeQL alert verdict and test-fixture boundaries

**Partially fixed / NO-GO.** The source82f94368 CI workflow completed all53
jobs (52 successes and the expected staging skip), but the broader72-check
rollup contained a separate failing CodeQL alert verdict132480720992: a high
filesystem-race finding in `queue-privacy.test.mjs` and an uninitialized-local
finding in the optional telemetry packaging test. Analysis-workflow success
does not establish the security alert verdict. Exact annotations are retained at
`/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/codeql-82f94368-repair-01/codeql-check-and-annotations.json`.

The private-peer assertion now checks mode, bounded bytes and stable regular,
non-symlink pathname identity through one owned descriptor, closing it on every
failure. Preserve the original umask, exclusive-create and symlink refusals;
regular-file and symlink replacement regressions also prove descriptor closure.
The Python test initializes its optional distribution explicitly and refuses
fallthrough before provenance/member reads, retaining the ordinary missing-extra
skip and every installed version/member-hash assertion.

The original pathname pattern accepted a substituted file (focused2P/1F); the
complete repaired module passes78/78 with all77 earlier titles retained. The
Python fallthrough reproduces the original uninitialized local (6P/1F), then
passes7/7 with the actual installed0.66b2 cohort and zero skips. Independent
Node review and separate Python review found no blocking or major finding.
Evidence is under the same repair directory. Fresh CodeQL analysis **and its
separate alert verdict**, subsequent CI and native acceptance remain required.
No rule/path exclusion, alert dismissal, deadline increase or native case credit
is introduced. The running native source82f94368 checkout remains untouched.


### 2026-11-15 — J20/M22 production HTTPS qualification source repair

US-MOB-01/02/08; CX28-LINK-05. **Partially implemented / Inconclusive;
release NO-GO.** The common native runner admits local QA identities while its
signed HTTPS case needs the production identity; the final submission builder
previously required that native result before creating its qualification
artifact. The new explicitly non-submittable Android qualification entry keeps
all 14 shared prerequisites and all 15 final/promotion gates. A private, typed
case-only lease independently binds installed APK/source/version/signer, public
DAL, current OS verification/default resolver and exact cold/warm matter
readbacks. Metadata flags and package-forced intents grant no positive proof.
Normal disposable setup uses single acknowledged bootstrap/MFA/matter APIs, not
database or entitlement overrides. Canonical completed reports for all83/249
phases and V1's two verified streams/session absence are mandatory for unchanged
artifact promotion; failed Files journal close cannot publish a passed result.

The complete source snapshot now includes the extracted SDK parser and nine
qualification/support/policy inputs previously outside its explicit selection.
The original count1-vs11 source-closure failure and stale CI-tooling inventory
failure are retained; the new regression proves exact fingerprint, tracked
modification and untracked-index retention without increasing bounds. Pure
contract/negative tests are source verification, not native acceptance. Earlier
7247 builds and historical qualification artifacts receive zero new-source
credit. Fresh freeze/full CI and alert verdict, actual APK/Simulator builds,
all83 cases independently on each platform, hardware checks and store review
remain required. iOS HTTPS qualification is still unavailable pending
Orchestrum's Apple Team/provisioning/AASA; never substitute MU-ZERO.
See docs/mobile/NATIVE_HTTPS_QUALIFICATION_2026-11-15.md and the MacBook runbook.


### 2026-11-15 — J20/M22 normal HTTPS subject capability mismatch

US-MOB-01/02/08, CX28-LINK-05: **Partially fixed / Inconclusive; release NO-GO**.
The actual producer acknowledged bootstrap but an invented `matters:read` guard
stopped it before MFA; the normal API catalogue/current owner/read200 evidence
instead establishes `matters:create` and tenant/per-record read authorization.
Require actual creation capability both initially and on fresh identity; retain
the exact authorized status/tenant/matter readback, no entitlement changes and
no mutation retries. The complete original seven-case module with a real
create-only fixture reproduces6pass/1failure; the repair passes11/11, preserving
all seven original test bodies/titles and adding four refused identity/readback
cases. The repaired default production CLI then passed all9 marked normal-API
acknowledgements with a fresh subject, exact created-matter readback and exit0
(proof `production-subject-02-actual-default-cli-pass.json`, SHA-256
`b6fac7e942469de05f7a6d68823fb446184f9436eb8c9bd20865cdffa90b15d1`).
The original incomplete subject01 was not replayed. Native authentication and
rendered QR remain unverified. Final source/security gates, native83/platform
and store evidence remain due; old14179 native/build proof cannot transfer.
See [contract and retained proof](mobile/NATIVE_HTTPS_QUALIFICATION_2026-11-15.md).

### 2026-11-15 — iOS HTTPS qualification boundary (isolated candidate)

J20/M22, US-MOB-01/02/08, CX28-LINK-05: **Partially implemented; Inconclusive; NO-GO**.
A separate iOS/platform-facade candidate implements typed declarations and
contract-only private-lease/physical-child ownership and finite cleanup interfaces.
Default real admission still refuses before child creation: actual installed-byte
attestation, real physical adapter, Orchestrum signing/profile and public AASA
remain unavailable. Synthetic providers cannot enter the native runner or create
actual qualification/promotion evidence. Android14/final15 and all83 IDs remain
unchanged. Focused22 iOS/23 Android/36 packaging contract tests passed; complete affected
replay is incomplete because two modules need this clone's uninstalled dependencies.
Full source/native verification remains required; no new native or store credit. See `docs/mobile/NATIVE_HTTPS_QUALIFICATION_2026-11-15.md`.


### 2026-11-15 — native WebDriver constructor isolation and host-tool HOLD

J20/M22, US-MOB-01/02/08: **Partially implemented / Partially fixed; release NO-GO**.
All six native WebDriver constructors now use the existing shared no-paid marker
on their own HTTP transport. Exact other option/capability/retry/deadline bytes,
83 native IDs/roles, Android14 and final15 gates are preserved. A real pinned
WebdriverIO/owned-loopback reproduction received no marker before the patch;
the corrected 30-case receive/error/lost-acknowledgement matrix passes, as does
the complete 469-case tooling module. These are transport/source proofs, not
new-source native acceptance. Earlier fixture refusals and socket-close evidence
remain retained; final committed source/full21/CI/native/hardware gates are due.

Separate host bundletool1.18.3 qualification is HOLD: the audit owner confirmed
Guava32.0.1-jre GHSA-xxph-c9ww-hj94/CVE-2026-102554 and jose4j0.9.5
GHSA-3677-xxcr-wjqv/CVE-2024-29371; protobuf-java3.22.3
GHSA-735f-pc8j-v9w8/CVE-2024-7254 is also primary-confirmed (<3.25.5 fixed).
The selected official3.25.9 input has registry/OSV0; the host-tool repair itself
has not passed closure/smoke.
The unshipped private host-tool repair is outside this repo; actual closure/smoke
are pending, without an app-vulnerability or distribution claim. See
[dated transport proof and immutable host-tool plan](mobile/NATIVE_WEBDRIVER_ISOLATION_2026-11-15.md).


### 2026-11-15 — native Files cancellation and bounded evidence

J20/M22, US-MOB-02/03/04/08, FILES-02/05: **Partially implemented;
Inconclusive; release NO-GO**. At source9d5c3124, actual Android Core23 passed
all69 phases with acknowledged owned-session cleanup. The following Files17
run retained3 passed calls,2 failed calls and12 unexecuted calls. Cancellation
did not return from the system picker; PDF upload was acknowledged200 and its
full-source read was200 at the gateway's500th retained row, with overflow true.
The failing range response/status/timing were not retained; later bounded logs
contained no rows. Capacity is a source-supported mechanism, not a measured
503 or PDF product-defect claim. Both acknowledged uploads remain unreplayed.

The isolated successor bounds positively identified DocumentsUI Back navigation
to four single acknowledged commands sharing the original15-second return
window; it stops on QA return, foreign package, lost acknowledgement or expiry.
All27 previous Android Files unit cases and9 new composition/negative cases
passed36/36. Android/iOS source-admission units passed49/49, retaining all43
old test methods and adding6 cases. These are harness/source proofs, not
replacement native acceptance. Expensive picker/staging preparation stays in
its retained setup phase. A fresh final Files epoch must precede the final
auth/control/export binding through a reviewed phase transition, preserving
the original500-row bound and all prior evidence. The original under100-row
entry fence is restored before privacy/session work; it does not guarantee
that every permitted starting count can complete the full suite. Shared Android/iOS source-admission diagnostics retain allowlisted
status/timing without private bodies, IDs, queries or mutation replay.

Host-only SDK repair separately passed exact-schema compilation, identical
private repacks, strict negative and all17 positive compatibility checks; it
grants no app/native/store credit. Fresh final source/CI/build acceptance and
complete83 cases per platform, physical checks and signing/promotion remain
required. See [dated evidence and boundaries](mobile/NATIVE_FILES_CANCEL_CAPACITY_2026-11-15.md).

### 2026-11-18 — PR624 browser gate and independent transport repair

**Inconclusive; release NO-GO.** The complete Windows PostgreSQL inventory at
head9a89 passes4202tests/12606phases. The following browser shard records
360passes/8declared skips/one Admin navigation timeout; later desktop/mobile
shards are unverified. Preserve this failure and the unidentified historical
cause, including26 diagnostic probes that did not reproduce it.
Separately, actual loopback HTTP receipts reproduce missing no-paid headers
on original standalone app-spine API contexts. All four constructors now use
the shared marked context; two new units prove real happy/failed/retried
requests without changing authentication, payloads, assertions or deadlines.
This transport repair is not a causal claim about Admin navigation. Complete
replacement source-bound gates and deployed QA remain required; projection
maintenance stays paused. See
[dated evidence](security/production-verification-2026-11-17.md).


## 2026-11-18 — PR624 dependency security blocker

Partially implemented / Inconclusive / NO-GO. Newly reviewed picomatch
advisory data rejects b28. The private parser backport, exact installer
compatibility, native negative controls and preserved failures require fresh
complete source/platform/frontend/Docker/CI acceptance before merge. Full
exact-serving production QA and the guarded projection resume remain pending.
See [current evidence and boundaries](security/picomatch-security-2026-11-18.md).


## 2026-11-18 — PR624 pruned inventory and bounded matcher follow-up

Partially implemented / Inconclusive / NO-GO. Exact head92 source checks pass
871 cases with five declared POSIX skips; native frontend passes3203/313,
with the original stale-count wrapper refusal retained. The corrected actual
pruned musl licence audit covers127 identities/161 copies and native Sharp
pixels;151 offline regressions keep copied GPL and shared required paths
closed. Matcher startup retains inherited trust while matching keeps its
one-second bound. The successor restores unrelated native SDK identities
and rebinds canonical source bytes. Fresh final CI, full Docker, exact-serving
production QA and guarded projection recovery remain required. See the
[source-bound follow-up](security/dependency-release-followup-2026-11-18.md).

### November18 PR624: separate CodeQL verdict still NO-GO

Headcd13 passed full frontend3203/313 and Windows release harness871P/5
explicit POSIX skips, but alert879 exposes quadratic backslash removal and
note880 a duplicate unittest import. Retain the successful analysis jobs and
failed separate alert verdict. The isolated replacement has native original/
repaired controls and exact-output coverage; full current-head security,
source, Docker, production QA and guarded scheduler recovery remain pending.
See docs/security/dependency-release-followup-2026-11-18.md. No deployment,
projection resume, scanner exception or completed release is claimed.

### November18 PR624: public notice browser inventory correction

Inconclusive / NO-GO. Head6c09 CI retained706P/20 explicit skips/2 failures:
both public-content viewport journeys expected12/15 instead of the catalogue
and page units'14 components/18 notices. Only the two literal browser counts
are corrected; the full original per-notice byte/hash/keyboard/responsive
journey still requires replay. Docker03 retained1577 completed PostgreSQL
cases and an interrupted fourth group; all local browser shards remain
unverified. Complete replacement gates and exact-serving production QA are
pending. See docs/security/dependency-release-followup-2026-11-18.md.
### November18 PR624: independent P1 matcher review

Verdict: Partially fixed; NO-GO. GitHub comment4613399770 reports25ab's loss
of the old `aa|aaa` safety guard. Real native controls reproduce acknowledged
entry and the original1s deadline refusal; the isolated repair passes the
full security cases8+8 and producer12 while preserving the original controls.
Installed closure and all complete current-source release/production gates
remain unverified. Docker05's complete526 cases and partial276 bodies are
scoped history; no whole pass or deployment is claimed. See
[the overlap handoff](security/matcher-overlap-2026-11-18.md).

## November18 - bounded Windows App inventory constructor

**Partially fixed / Inconclusive; NO-GO.** Preserve native hosted cb734abf
failure ETIMEDOUT at the15-second App collector:3201 passes/seven unreached
cases/one failed suite across313 files. Local3208/313 does not supersede it.
The repair isolates the complete51-case source file before the unchanged312
ordinary files, keeps existing worker trust and every deadline, and adds two
single-attempt failure controls. Native partition and focused51 cases pass;
complete new grouped coverage, hosted Windows/Linux and production evidence
remain required. See [bounded native inventory scheduling](security/frontend-inventory-scheduling-2026-11-18.md).


## November 19 — Teams initial-list creation race

**Partially fixed; production verification pending.** J14 / M13 / US-040 /
FT-059, FT-061, AI-TEAM-01. The unchanged page reproduces a lost newly created
row when initial-list invalidation coalesces an older request. Cancel that
read after creation acknowledgement, then refresh. Focused Windows56 and
compilation pass; complete release and forced-race desktop/phone production
proof remain required. Historical120s incident cause remains unknown. See
[the evidence and remaining gates](security/teams-initial-list-race-2026-11-19.md).


## November 19 - Registry shared-version settlement

**Partially fixed; release NO-GO.** J08/M08, IP UJ-07, BUG-012. Full
production44519464549 failed at Retire. A separate deterministic regression
proves the sibling-write window while the new workspace version is pending.
The initial shared write/read fence passes19 page cases; adjacent writers,
complete browser/release/production proof remain required. Preserve backend
409 and prohibit automatic write replay. See [evidence and remaining work](security/registry-link-settlement-2026-11-19.md).


## November 19 - Windows native TLS preparation

**Partially fixed; release NO-GO.** J14/M14. Retain the77ed OpenSSL5s
preparation timeout and the578b missing-native-executable CI failure.
The repository fixture now uses pinned Node22.23.4: original21 plus one
unsupported-target case pass, with real TLS checks and unchanged deadlines.
Independent cryptography parsing/signature/extension checks also pass.
Full input closure, replacement3249-case frontend/1704 affected API
inventories, current CI/Docker and production acceptance remain pending.
See [evidence and remaining gates](security/windows-native-tls-fixture-2026-11-19.md).

## November 21 — offline accessibility worker deadline

**Inconclusive; release NO-GO.** J14/M14, PRA-09. Main `6260`'s
Windows job `136777905480` failed one of 3,249 cases when its real native
accessibility worker exceeded the unchanged five-second limit. Preserve
that failed whole run and its native artifact. A successful one-off
diagnostic is not a repair or release pass. Draft PR629 retains passive
operation timing; root cause, complete replacement coverage and current
CI/production acceptance remain open. This does not invalidate separately
passed product journeys. See
[the investigation](security/windows-offline-worker-a11y-2026-11-21.md).

The complete local replacement failed separately at App metadata discovery:
3,242 passed and seven checks unexecuted. The original failure and this
replacement both remain retained. A trace identifies eager application
schema imports; deferral and native module-load regressions are now prepared.
Expected full frontend inventory is 3,256 cases in 316 files. No new repair,
deployment or production closure is claimed before its replacement proof.


## November 22 — simpler native sign-in

**Partially implemented; Inconclusive; release NO-GO.** J20/M22,
US-MOB-01/02/08. The user requests a single explicit Verify and continue
transaction in place of verification followed by repeated Connect consent.
Keep exact-session MFA, current account/workspace identity, PKCE, grant lifetime
and the final synchronous Open CaseOps gesture. Real built-client baseline
reproduced an unfocused 40px MFA field and a below-viewport button at 360×640.
The canonical native authorization POST cannot inherit generic 401 refresh
and bearer retry. Complete UI/client79 and real built-browser14 cases pass;
current native harness647 passes with two declared Windows-only skips. The old
production flow reproduces the exact typed403 and succeeds after its extra
manual connection step. PR642 is now merged at6cdbe791, and the web login update
is serving100% traffic in revision `caseops-web-login-6cdbe791`. An actual
production browser journey with the owned disposable QA account passed login,
one MFA step-up, automatic native authorization and the ready Open CaseOps
control without another Connect. It did not open the callback or exchange a
native token and is not reporting-user or complete native acceptance. Its
retained `production-native-mfa-hotfix-20261122-01/proof-01.json` SHA256 is
`791d71f81caeb5db991ba612a56e67dff2c4c67a98320b11ee46f6f95600a62d`;
worker and actual parent exited0. The API was unchanged. Full3268-case Linux
web coverage, Windows web and all8 canonical main Security jobs passed; the
remaining canonical main CI matrix is not yet certified. Actual native
acceptance remains pending. Existing Android version 3 went live November
17; fresh signed-in Play Console confirms100% production rollout and no
unpublished changes. Managed publishing remains on for future updates. Historical private-only status
entries describe earlier dates. See [contract, evidence and remaining gates](mobile/NATIVE_LOGIN_SIMPLIFICATION_2026-11-22.md).

## November 26 - BUG-003 research answers stall after the 202

**Inconclusive** (fix on a branch, not released). J05/M04. Production logs (2026-11-26) show `POST
/api/research/answers` queued its job in API BackgroundTasks under
request-based billing: polls spread over 4 instances, answer efea077b ran 9
minutes and crashed after polling stopped, and only the 10-minute settle-on-read
recovered it. Intelligent reviews and async audit exports shared the defect.
Branch `fix/bugs6-jobs-20261126` runs all three in the `caseops-ai-jobs` Cloud
Run job (wake on create, per-minute scheduler backstop), with compare-and-set
claims, lease recovery, the requester's persisted no-paid marker (migration
`20261126_0201`) and idempotent research submission (an identical in-flight
question returns the same answer). Regressions:
`apps/api/tests/test_ai_jobs_20261126.py` and
`apps/api/tests/test_background_task_allowlist_20261126.py`, each shown failing
on `e492d6472`. Closure needs a release that creates the job and a production
answer measured completing in it.


## November 26 - BUG-002 Section 138 research drifts to Section 482 and cites unrelated judgments (Ram, Critical)

**Inconclusive** until the production journey passes on the deployed release
and a signed-in human repeats Ram's questions (the paid model's prose cannot be
proven by the offline-model automation). J05/M04, US-067..069.

Evidence read from Ram's own production history (20 answers, 26 Nov):
`a26e66ed` "explain the section 138?" named no Act, so every section the
retrieved judgments cited was admitted: CrPC s.482 was statutory source [1]
and four of five judgments were Section 482 applications. Four "Rs 5 lakh ...
Section 138" runs cited NI Act **Section 5** (the deployed section pattern read
"Rs 5" as "S 5"; main already had the word boundary). Judgments were titled
"AT HYDERABAD", "931.WP.96.17.doc", "Court No. - 25" and a bare URL. The
automated acceptance passed on all of this because it asserted structure only.

Fix (branch `fix/bugs6-research-20261126`, PR #674): the answer is scoped to
the question's focus (provisions named, implied by stated facts, or recorded
on the matter); each section binds to its own Act (following Act, else a
single unclaimed preceding Act, else placed by the facts or the judgments);
money is never a section; sub-sections reduce to their section; provisions an
Act does not have are dropped. Statute sources stay in the focus Acts;
judgments that neither cite nor name the focus are not offered (the best three
are kept and labelled context only when none does); judgments citing more of
the focus rank first, binding authority reorders the chosen set, unnamed
judgments are shown by verified party names or "Case name not recorded"; a
short answer that never reaches the focus is redrafted; uncited judgments with
no verified passage are not listed; each judgment shows whether it cites the
provision researched. Independent adversarial review ran four rounds; every
finding (wrong Act binding, matter override, slash lists, two-Act questions,
Evidence Act s.139) is a regression in
`apps/api/tests/test_research_answers_20261126.py`, each shown failing on the
code before it. Production proof: `tests/e2e/research-answer-2026-11-26.spec.ts`
and the strengthened `research-answer-2026-11-24.spec.ts` (Section 138 leads,
every judgment cites or names it, identifiable titles).

2026-11-28, adjacent defect found by Docker acceptance on 4d359eadd: the
browser journey asked Ram's "explain the section 138?" on PostgreSQL and it
abstained with `no_sources` (answer 7b3cb024, `focus_origin=none`, 0 judgments
in 20 ms). The contextual planner appends a capitalised "Section 138"; the
PostgreSQL-only exact-name prefilter took "Section" for a party name and,
with no usable query vector, its one non-qualifying title became the whole
candidate set. SQLite skips that prefilter, so the pytest and the CI journey
passed. With vectors in production the same token force-included judgments
titled with "Section" (a likely contributor to the Section 482 drift above).
Fix: provision designators (Section, Article, Rule, Order, Schedule, Chapter,
Clause, Regulation, Code, Sanhita, Adhiniyam and plurals) are never case-name
tokens. Regressions: `test_research_answer_bare_section_20261128_postgres.py`
(Ram's question on PostgreSQL without vectors) and
`test_provision_words_are_never_party_name_tokens`; both fail on the old
prefilter. Open: Act names and place names the planner adds ("Negotiable",
"Delhi") still act as name tokens; the production retrieval probe
(`caseops-eval-hnsw-recall`) has not been run for this change. Recorded by
Sanjeev Kumar.

2026-11-30, reopen found by prod-verify 46432026007 on 8a8f5932d (first
production run of the spec): the bare leg failed at
`research-answer-2026-11-26.spec.ts:150`. Answer d49258aa ("explain the
section 138? (B6 20261130-155156-5)") had `question_focus: []` and six
insurance, MACT and Telangana judgments, none citing a Section 138. A no-paid
repeat without the stamp (e73348eb) also had no focus, with six matrimonial
appeals. Cause, deterministic: automated runs have no query vector, so the
catalog ranks only its newest 96 of 828,210 judgments, and the bare-section
vote had nothing to count. The 2026-11-28 PostgreSQL regression passed on a
five-judgment corpus, a proxy for the production condition. Fix (PR #697):
when the question's own judgments leave a bare section unplaced, vote over
the indexed `act_section` metadata search (no provider call; 471 ms in
production). A tie places nothing, and a question naming any enactment is
never moved into another Act. Regressions crowd the corpus with 110 newer
off-topic judgments and fail on 8a8f5932d. Status for this leg: **Not fixed**
in production until #697 is released and prod-verify passes the bare leg; the
human path with vectors was not re-run (paid). Recorded by Sanjeev Kumar.

## November 26 - BUG-003 research answers slow, and failing (Ram, High)

**Inconclusive** until the release creates `caseops-ai-jobs` and a production
answer is measured inside the promised bound. Two defects besides the
CPU-starved BackgroundTasks entry above: every verification retry crashed with
"The caller transaction contains writes and cannot be released" for every
subscribed tenant (11 of Ram's 20 runs failed), because `generate_structured`
debited credits into the released session without committing and no test
tenant had a subscription; and one unverifiable detail paragraph cost a full
second generation. Fixed: a released LLM call commits its own debit; retries
only for headline problems or a material share of dropped paragraphs; a
running answer is judged by claim time (11-minute lease) and settling is a
compare-and-set; duplicate submissions never cross the no-paid boundary.
Docker acceptance then caught the new worker rejecting the Cloud Run string
"1" for its admission protocol (every scheduled run would have crashed);
fixed and regressed in `test_ai_jobs_20261126.py`.
Retrieval also held a transaction open while it embedded and reranked, so
PostgreSQL's 60 s idle-in-transaction limit could kill the connection
(prod-verify 45856740774 on e492d6472; PR #675 fixes it on main). In the worker
path the claim's reads have already opened a transaction, where SQLAlchemy
ignores an autocommit request with only a warning (checked on pg17); `_run`
commits, then reads on an autocommit connection, then commits before any
write. `test_research_answer_idle_transaction_20261126_postgres.py` (from #675)
fails on the branch before the port with the production `internal_error` and
passes after it. Adjacent, not changed: drafting, strategy, recommendations,
authorities and matters also rerank inside request transactions; no timeout
has been observed there (request CPU is not throttled).

## November 26 - BUG-004 "Explain about this matter/case" dead-ends (Ram, High)

**Inconclusive** until the production journey passes on the deployed release.
`7429a1af` (matter "Sh. Satish Kumar Mehani Vs Punjab National Bank", statutes
BNSS 8 and 66) abstained with "no indexed statute section or judgment" because
retrieval used only the question text; `90354019` "what is act and section
under this matter" crashed (BUG-003). Fixed: a vague question takes the
matter's recorded statutes (only same-numbered ones when it names a bare
section), else provisions its title or description names or implies, and the
matter facts steer retrieval; an unplaceable question abstains with
`needs_detail` guidance; suggestions are deterministic, name only provisions
with citable text, never repeat one that just had no sources, and never carry
the matter title. The worker rechecks matter access before using matter facts.

## November 26 - BUG-005 OCR & Translate: few languages, Translate To disabled, scanned pages unread (Ram, High)

Missed in the first triage pass (the workbook dump crashed on this row; see
the bug-fixing skill, item 11) and triaged on 27 Nov. Three claims:

1. **Translate To disabled; scanned pages may stay unread.** Valid at report
   time and operational: both providers answered `cost_not_verified` ("paused
   until its pricing is verified") until the owner recorded the provider cost
   profiles later on 26 Nov. Read live as Ram on 27 Nov (read-only readiness,
   matter 40ca1c24, courtorder.pdf): OCR provider available, translation
   available, English -> Hindi/Marathi and Hindi/Marathi -> English offered.
   **Inconclusive** until a scanned document is run end to end as Ram on the
   deployed release (paid; recorded with its result).
2. **Source languages limited.** Valid enhancement, not a defect: the shipped
   scope is English, Hindi and Marathi (PRD MOD-TS-002/003, US-066; "other
   pairs" is an open PRD item). The dialog now states the supported set and the
   translation pairs, built only from the server's readiness payload
   (`supportedLanguagesSummary`, three regressions in
   `OcrTranslateDialog.test.tsx`, shown failing on the old dialog). Adding
   further Indian languages needs pinned fonts per script, provider language
   verification, per-script digit normalisation and a paid live run per
   language; owner chose (27 Nov) to ship it as the next PR. **Partially
   fixed** until then.
3. **Original must stay unchanged.** Already true (renditions are new files;
   the dialog says so); no change.

## December 1 - workbook "CaseOps_Bugs (6)" release closure (BUG-001..005)

Release f43742e8e (main, includes #692, #697 and #698): API
caseops-api-00544-n87 and web caseops-web-00520-n28, each at 100% traffic.
Exact-release prod-verify 46531760492 (workflow_dispatch) passed all 17
suites as the test-legal tester; research-answer 7/7 passed (none skipped),
answers settled in 28-60 s against the 120 s bound. The scheduled run
46552386589 on the same SHA skipped every Playwright suite and is not
evidence. The automation runs without paid providers (no query vector,
scripted model), so the paid path Ram uses is not proven by it.

- BUG-001 layout: **Properly fixed.** The geometry spec passed on the
  deployed release at desktop widths and on a 375 px phone.
- BUG-002 Section 138 focus: **Inconclusive.** The bare leg that reopened on
  8a8f5932d now passes. Ram's question on this release (answer e6aa93f1,
  read as the tester) is focused on Section 138 NI Act, cites NI Act sections
  only and settled in 26 s. The paid path with Voyage vectors and the
  production model has not been re-run (owner-only, paid).
- BUG-003 slow and failing answers: **Inconclusive.** `caseops-ai-jobs`
  exists and its last 199 scheduled executions succeeded (one in progress).
  Every no-paid answer on this release settled inside the bound. The paid
  path (credit debit on a released LLM call, real model latency) still needs
  one measured production answer.
- BUG-004 vague matter question: **Properly fixed.** The production journey
  passed: with no matter it asks for detail, and with the Mehani matter it
  researches the recorded statutes (answer 1d4348db answered).
- BUG-005 OCR & Translate: claims 1 and 2 **Properly fixed** for the
  dialog. Read live as the tester on matter 40ca1c24 (courtorder.pdf, dialog
  closed without starting): OCR and translation are both available, Source
  language lists 13 languages, and choosing Tamil offers English under
  Translate To. The scanned-page OCR and translation run end to end is
  **Inconclusive** until a signed-in paid run is recorded.

Owner-only checks still open (paid): Ram's "explain the section 138?" and
the Rs 5 lakh question with vectors; one research answer timed on the paid
path; one scanned-document OCR plus translation. Recorded by Sanjeev Kumar.

## November 28 — BUG-012 production reopen race (test harness)

**Properly fixed.** J08/M08, BUG-012.
Exact-release prod-verify 46051558103 for 4232db62a failed batch4 BUG-012 on
both attempts, and 45856740774 (e492d6472) failed it the same way. All three
retained error locations are `tests/e2e/ram-2026-10-31-registry.spec.ts:404:36`,
the reopen's `reopened.json()`. Production API logs for both attempts show every
registry call returning 200/201 through create, confirm, manual snapshot, diff
reject and retire. The reopen listener was registered while the page's
post-retire workspace read was still in flight, so it caught that read and lost
its body to the deep-link navigation. The product path is not implicated. The
spec now waits for that post-retire read and asserts it shows the identity
retired at version 5 before reopening; any other read fails the assertion.
PR #677 merged as 48ba32355, and its exact-release prod-verify 46089627420
passed the committed BUG-012 desktop and mobile cases, with all four batch4
invocations complete. Release evidence:
[release-signoff-2026-11-28-48ba323.md](runbooks/release-signoff-2026-11-28-48ba323.md).
Recorded by Sanjeev Kumar.

## November 29 — PR691 provider deadline CI entry failure

**Inconclusive.** J03/J08/M02/M08, IPLF-056B. API shard10 of run46281163259
failed the real-loopback headers fixture's unchanged two-second TCP-entry
assertion before cancellation and starvation acceptance. Its future exception
was not retained, so no network or event-loop root cause is proved. A local
unchanged12-case replay passed; backend cold-import speculation remains
unproved. The fixture now attaches bounded, secret-free stage and completed
future exception-type diagnostics to the existing uploaded JUnit/journal on
that original failure, preserving the assertion with a bare raise. No warmup,
retry, production change or deadline relaxation is included. Complete original
module plus six controls passes18/18 locally, including one expected-red child
that proves actual failure-artifact retention and no secret sentinel leakage.
Exact CI replacement, native and store acceptance remain pending. See
[retained failure and verification](../ip-implementation/evidence/provider-deadline-ci-diagnostics-2026-11-29.md).

## November 29 — Uday workbook (5 rows) and API-only sweep

**Rows 1-4 Properly fixed; row 5 Inconclusive (see Production below).** J03/M02,
J01/M14, J19/M21. Full analysis: `docs/BUG_REOPEN_LEARNINGS_2026-11-29_UDAY.md`.

- Row 1 (User guide leaves the workspace): valid. The catalog command pointed
  to public `/guide`. Fixed with `/app/guide` rendering the shared guide body;
  public `/guide` unchanged. The production sidebar spec had pinned the bug.
- Row 2 (Promote on Rejected intake): valid, web only. The server refused
  rejected and completed requests; the row checked only the linked matter.
  Records now carry `promotable` from the endpoint's own rule.
- Row 3 (empty Tag filter): valid missing feature. Tags were API-only since
  LW-S1. Tags can now be created, attached, removed, renamed and deleted, and
  the list filters by any of several tags.
- Row 4 (no claim field): valid missing feature. Claim was API-only since
  LW-S1. New Matter and Edit Matter take amount, currency and notes.
- Adjacent (two-path parity): matter import and bulk update ignored the claim
  amount, currency and notes the forms now write. Fixed in code, awaiting
  release: both take Claim Amount/Currency/Notes with the forms' amount parser
  and the API validators, pinned by one case table in pytest and vitest.
- Row 5 (location SEO): valid enhancement. One High Court directory resource
  and a generated keyword map; demand and competition were not measured.
- Adjacent (same mechanism): responsible lawyer, client PAN/GSTIN, contract
  value/status, contract playbook dropdown, tag rename/delete were displayed
  but not writable; tag-list filter validation returned 500; claim amounts
  above 2^53 paise overflowed instead of 422. Remaining API-only routes are
  waived with reasons in `docs/quality/API_ROUTES_WITHOUT_UI_CALLER.json`.
- Independent review (same day) found nine more defects; fixed: member tag
  visibility, filter by tag id (rename/delete safe), create-then-attach error,
  Kolhapur circuit bench, staff-list error label, masked PAN/GSTIN audit, and
  a ratchet that passed on the old code. Open (Partially fixed): contract value
  above Rs 2.15 crore refused with 422 pending a BigInteger migration; the
  responsible-lawyer picker now lists only members the save accepts (server
  endpoint `responsible-lawyer-candidates`, tested in both directions).
- Contract value cap (supersedes the Partially fixed note above): Fixed in
  code, awaiting release. Migration `20261129_0001` widens
  `contracts.total_value_minor` to BIGINT (values kept, restore-forward); the
  create and PATCH API, New contract and the commercial editor accept up to
  9,007,199,254,740,991 paise, the Matter claim bound, and refuse more with
  422. The API-only-fields production spec now saves about Rs 5,000 crore.
- Production residue exception (owner instruction 2026-11-29 to verify these
  fixes end to end in test-legal): record types the product cannot retire are
  not created per run. Production reuses fixed-identity QA records, each
  created through the UI only on the first run: one intake request "QA Uday
  intake promote gate (retained)" (left Rejected, never promoted) and three
  contracts UDAY-QA-CONTRACT-VALUE, -PLAYBOOK and -PHONE. Per-run records are
  retired by the run: clients archived, playbooks archived, tags removed;
  matters UDAY-QA-TAG-A/B/C and UDAY-QA-CLAIM are persistent fixtures. Total
  unretirable residue: 4 records, once. Cleanup owner: Sanjeev Kumar.
- Evidence scope: production runs as the test-legal tester (Ram), a
  representative account, because the reporting testers' uday-legal and
  nova-legal credentials are not stored as release secrets. Rows reported in
  those tenants stay labelled representative-account evidence.
- Production (2026-12-01): released in batch #692 and live as f43742e8e (API
  `caseops-api-00544-n87`, web `caseops-web-00520-n28`). prod-verify
  46531760492 passed every suite; job uday-nov29 ran desktop 8/8 and mobile
  3/3 bound to f43742e8e (first proven on 8a8f5932d in run 46432026007, same
  11/11). Rows 1-4: Properly fixed (representative account). Row 5: the
  High Court resource is live and the public-pages suite passed 54/54, but
  search visibility is Inconclusive until Search Console data exists. The
  responsible-lawyer picker, client PAN/GSTIN, contract value/status, playbook
  and tag-management adjacents shipped in the same release. Docker acceptance
  did not reach the uday specs (shard 2 and mobile not run); full CI
  46331723177 ran them 8/8 and production covers both viewports.

Recorded by Sanjeev Kumar.

## November 29 — authority snippets drawn from catalogue metadata

**Inconclusive until released.** J05/M04 (US-010, US-067..US-069), J07, and
the authority consumers in drafting, briefing, litigation strategy and
recommendations. `search_authority_catalog` scores each candidate on content
that joins the title, case reference, citation, court, bench, `parties_json`,
`judges_json` and `sections_cited_json` with the summary and chunk text, and
`rank_candidates` picked the snippet from the best-matching line of that joined
content. A query that repeats provisions chose the metadata line. On PR #674
plus draft PR #681 the research-answer planner query ("section 138 cheque
dishonour Section 138, Negotiable Instruments Act, 1881 ...") made the snippet
of "Meters and Instruments Private Limited v. Kanchan Mehta" the JSON line
`["Section 138 NI Act", "Section 143 NI Act"]`. The shared unreadable filter
(`_filter_unreadable_authority_results`) read its brackets and quotes as dirty
OCR tokens and dropped the judgment, retrieved with score 799, from the answer.
The same joining worked the other way: a clean summary or metadata line stood
in for a judgment whose own text is OCR-damaged, and that judgment reached the
prompts.

Fix (branch `fix/authority-snippet-from-text-20261129`, draft PR into main):
`RetrievalCandidate.snippet_text` names the text the snippet is chosen from.
Authority chunk candidates pass the chunk text and summary-only candidates the
summary (or title). Lexical scoring still reads the joined content, and the
unreadable filter is unchanged: it now judges the judgment's own words. Other
`rank_candidates` callers (briefing, contract review, matter review, matter
file Q&A, statute vectors) do not set it and are unchanged.

Callers audited. Route `search_authorities` (filter, contextual relevance
reason, reranker text); research answers `_retrieve_judgments` (filter; the
excerpt reads chunks and only falls back to the snippet); drafting seed packs
and IP draft, briefing, litigation strategy and recommendations (catalogue
default `suppress_unreadable=True`; strategy and recommendations quote title,
summary and snippet in the prompt, now judgment text instead of JSON);
`eval_citations` (snippet term overlap warning). The contextual relevance
reason no longer cites a section from `sections_cited_json` alone.

Tests: `apps/api/tests/test_authority_snippet_metadata_20261129.py` (SQLite)
and `..._postgres.py` (PostgreSQL, no embeddings). On the old code 5 of 7
SQLite tests failed: the readable judgment was dropped by the route (both
modes), by the prompt-consumer catalogue search (both queries) and as a
summary-only record, and the OCR-damaged judgment with a clean summary was
kept. With the fix all 7 pass, and 965 tests pass (36 PostgreSQL-only skips, 1
opt-in native reranker skip) across the authority, retrieval, research-answer,
recommendation, drafting, briefing, strategy and matter Q&A SQLite files. On
PostgreSQL (own pgvector/pg17 container) the new test passes; on main 3cd7da02
without the fix it fails the same way (the readable judgment is dropped and the
damaged one kept). On PR #674 (56b00a47) with #681's rebase patches,
`test_authority_name_query_20261129_postgres.py::test_research_answer_offers_every_section_138_judgment`
fails without this fix (`['meters']` missing, status "answered") and the whole
module plus the research-answer idle-transaction test pass with it (7 of 7, 0
skipped). After rebasing #681, the new tests' direct
`research_answers._retrieve_judgments` calls need `name_query=`.

Not verified: production retrieval quality (`caseops-eval-hnsw-recall` needs
the owner's approval for paid calls), and the rebased #674 + #681 release.
Recorded by Sanjeev Kumar.

## November 29 — planner Act and place words read as party names (PostgreSQL retrieval)

**Inconclusive until released and rated.** J05/M04 (US-010, US-067..US-069),
J07. This is the open item of the BUG-002 Docker-acceptance entry (PR #674). On
PostgreSQL, `search_authority_catalog` read party names for its exact-name
prefilter from the query it searched. The authority search route (contextual
mode) and research answers search the contextual planner's expansion, which
appends Act long names ("Section 138 Negotiable Instruments Act") and
jurisdiction words ("Delhi", "Bombay", "Tribunal", "NCLT"). `_proper_noun_tokens`
took them for party names. Without a usable query vector, the judgments whose
parties, title or bench carried those words became the whole candidate set.
With vectors they were force-included first, and a full candidate page of them
displaced every vector hit. Drafting's fixed seed packs had the same defect
through "BNSS" and "CrPC".

Fix (branch `fix/exact-name-user-words-20261129`, draft PR #681):
`search_authority_catalog` takes `name_query`. The route and research answers
pass the question as typed; drafting's seed packs pass "" because CaseOps text
names no party. Briefing, litigation strategy, recommendations, the IP draft
query and the drafting matter query are unchanged: they search matter-record
text in keyword mode, not the planner's expansion.

Tests: `apps/api/tests/test_authority_name_query_20261129_postgres.py`
(PostgreSQL, no embeddings, mixed corpus). "section 138 cheque dishonour" now
returns all five Section 138 judgments through the route and offers all six,
with the benchmark judgment, in a research answer. On main 3eeaa069 the route
returned one of the five and the research answer said "answered" without four
of them. "anticipatory bail in delhi" returns all three anticipatory-bail
judgments; before the fix, only "Sushila Aggarwal v. State (NCT of Delhi)". The
quashing seed pack retrieves State of Haryana v. Bhajan Lal; before the fix,
only the order titled with CrPC and BNSS. "Pradeep Kumar v. State of
Chhattisgarh" still name-matches that judgment alone in contextual and keyword
modes. The four bug tests failed on main 3eeaa069 and on #674's head 56b00a47,
where both research retrievals read party names from "Negotiable Instruments
Act, 1881"; the two controls passed. All six pass with the fix.

Still open: words a person types remain candidate party names, so a typed
"Negotiable Instruments Act" or "Delhi High Court" can still narrow the
candidates; briefing reads its court and judge fields the same way. Retrieval
quality is not rated: `caseops-eval-hnsw-recall` on production needs the
owner's approval for paid Voyage calls. Recorded by Sanjeev Kumar.

November 30: merged main 7fc7c291 (#697). Its new section-citation pass calls
`_retrieve_judgments` in `act_section` mode with `name_query=""`: a section
number names no party, and structured modes skip the exact-name prefilter.
#697's two bare-section tests now pass the question as `name_query`, as the
answer path does. Recorded by Sanjeev Kumar.

## November 30 — native tooling process lifetime and replacement gate

**Partially fixed.** J20/M22, US-MOB-01 through US-MOB-08. The local observer
incorrectly treated an owned process's working directory, executable and
arguments as immutable lifetime identity. Initial exact command admission and
kernel identity/ancestry checks remain intact; lifetime comparison now uses
PID, process group, UID and creation time. Actual Mac Bash directory and
Bash-to-Node exec regressions prove the old rejection and corrected behavior.
All 38 Python cases and the complete 45-module/50-file Node inventory pass
(1,982 passed, three declared Windows-only skips), with complete source,
installed dependency graphs, runtime, descriptor and process-group final
reconciliation. Exact source and evidence, including all retained failed
attempts, are recorded in
[native run claims](mobile/NATIVE_RUN_CLAIMS_2026-11-12.md#november-30--complete-local-tooling-replacement).
This does not close the user-visible app: final Android/iOS builds and 83-case
native runs, actual maintained-SDK/Gradle consumption, distribution signing
and store submission remain unverified. Release verdict stays **NO-GO**.

## December 1 — native supervisor startup and cleanup gates

**Partially fixed.** J20/M22, US-MOB-01 through US-MOB-08. Fix the CodeQL
supervisor null-access/unused-assignment and Python cleanup/mixed-return
findings while retaining the disabled SDK boundary, exact startup receiver
and promise, source-owned flags, every owned close and original body/control
exception. Complete local replacement: Python 40 passed; Node 1,984 passed
and the same three declared Windows-only skips across all 45 requested
modules/50 files. The separate complete fixture suite passes 144/144 and
the scoped SDK public controls pass 13/13, with complete final source,
dependency/runtime, descriptor and process closure under unchanged budgets.
The original setup, launch and four-subtest fixture failures remain retained;
only the mistaken fault-injection phase/count changed in that one new test.
Exact scope and immutable evidence are in
[native run claims](mobile/NATIVE_RUN_CLAIMS_2026-11-12.md#december-1--supervisor-startup-and-cleanup-replacement-gates).
Fresh CI and its independent CodeQL alert verdict, actual SDK/Gradle execution,
same-source native builds and full Android/iOS 83-case/device acceptance,
distribution signing and store submission remain open. **NO-GO** remains.

## December 1 — seven CodeQL findings on native preparation

**Partially fixed; fresh scanner verdict pending.** J20/M22, US-MOB-01 through
US-MOB-08. Make the supervisor nullish failure explicit without changing its
AssertionError payload/getter/receiver contract; preserve live cancellation
decisions and final-ACK skip while removing the dead return; relocate only the
identical cleanup callback outside the lexical finally. Add malformed-role,
getter and pre-target cancellation vectors to the existing 30/40 cases.

The replacement focused 30 and 40, complete 144-fixture replay, and complete
40-Python/1,987-Node tooling gate all pass; Node has the same three declared
Windows-only skips and zero failures/cancellations/todos. Exact 45 requested
modules/50 files, all three physical dependency graphs and source/runtime/FD/
process finals reconcile under original budgets. No source or test assertion
was waived to obtain green. Evidence and the post-gate ledger boundary are in
[native run claims](mobile/NATIVE_RUN_CLAIMS_2026-11-12.md#december-1--explicit-codeql-guards-and-complete-tooling-replay).

The seven-alert verdict on acc1fe8d is retained; fresh CI, three analyses and
the independent alert verdict must pass before closure. SDK assembly, native
83-case acceptance on each platform, signing and store submission remain open.
No new store artifact or production update is claimed. Release stays **NO-GO**.

## December 1 — single nullish predicate follow-up (E)

**Partially fixed; fresh E CI pending.** J20/M22, US-MOB-01 through US-MOB-08. D e6fa8a22 has three successful CodeQL analyses and a successful separate verdict with one retained js/unneeded-defensive-code note, not zero alerts. E changes only the SDK supervisor nullish predicate to `role == null` and adds a no-coercion getter assertion in the existing last test. The same 30 IDs pass with zero failures, cancellations, skips or todos; source/runtime, descriptors and natural process cleanup reconcile. D's full45/40/144 evidence retains only its exact scope. See [native run claims](mobile/NATIVE_RUN_CLAIMS_2026-11-12.md#december-1--single-nullish-predicate-follow-up-e). Fresh E CI and its alert verdict remain unverified; latest-main parity is not claimed. Android and iOS remain 0/83 each, with no new store artifact or submission established. Release stays **NO-GO**.

## December 1 — null-safe capture follow-up (F)

**Partially fixed; fresh F CI pending.** J20/M22, US-MOB-01 through US-MOB-08. E's 30-case runtime pass and one CodeQL note remain retained. F restores the original supervisor assertion, removes only the explicit null-if/throw, and makes exactly three captured field reads optional; the unchanged 30-case file retains malformed-role, getter, receiver, promise and no-coercion assertions. Focused30 passes 30/30 with zero failures/cancellations/skips/todos, with source/runtime/FD finals and natural process cleanup. See [native run claims](mobile/NATIVE_RUN_CLAIMS_2026-11-12.md#december-1--null-safe-capture-follow-up-f). Earlier D full45/40/144 gates retain only their exact scope; fresh F CI and a zero-alert verdict remain unverified. No latest-main parity, native Android/iOS 83-case acceptance, signing or store result is claimed. Both platforms remain 0/83; release stays **NO-GO**.

## December 5 — default audit trail export could not be saved (adjacent to Bug-006, December 2)

**Inconclusive: fixed in code, not proven on the deployed build.** J14, Admin.
Found on 5 December 2026 while a browser test pressed "Download audit trail"
for the first time; no tester reported it.

- **What a user saw.** On Admin, "Download audit trail (JSONL)", the default
  format, sent the request, got the file, and then showed 'Download name
  "audit-export.jsonl" has no file extension.' Nothing was saved. Choosing CSV
  worked.
- **Root cause.** The shared download helper added for Bug-006
  (`apps/web/lib/download.ts`, 2 December) accepts only file names whose
  extension is on its list, so that a saved file always opens in the right
  application. ".jsonl" was not on the list. The server's name fell back to
  the page's own "audit-export.jsonl", and `saveBlob` refused that too.
- **Why nothing caught it.** The Admin page test stubbed the object URL and
  asserted only that the request was made. No browser spec pressed the button;
  the three specs that read the audit export call the API directly.
- **Fix.** ".jsonl" is a known extension, and the export's content type,
  `application/x-ndjson`, maps to it for a name that has none.
- **Adjacent paths checked.** Every other name the web app builds for a
  download ends in an extension already on the list: the import and bulk
  update templates (csv, xlsx), error and result files (csv), the portfolio
  export (csv), the title report (txt), the control review (html), pleadings
  (docx, zip) and conversation transcripts (pdf, txt). Stored documents take
  their extension from the stored name or content type and fall back to a name
  with a known extension. The matter audit export is a plain link saved by the
  browser under the server's name and never used the helper.
- **Regression.** `apps/web/lib/download.test.ts`, "line-delimited JSON
  exports": the server's `.jsonl` name is kept, a name with no extension takes
  `.jsonl` from the content type, and the file is handed to the browser. It
  fails on the list as it was.
- **Not proven.** Exporting needs `audit:export`, which only a workspace owner
  holds, and the production test accounts are not owners, so no automated run
  can press the button on the deployed build. A browser case that saves the
  file is written against the reworked Admin pages and arrives with them. The
  verdict stays Inconclusive until an owner saves a JSONL export on the
  deployed build.

## December 6 — BUG-016 typography check failed on a random verification token (Ram, test defect)

**Properly fixed (test defect; product unchanged).** J11/M10 billing, BUG-016
adjacent. CI run 47600315202 (PR #743, job 145926771132, API pytest coverage
shard 11/13) failed `test_bug016_invoice_pdf_prints_typed_punctuation_as_typed`
at `assert "--" not in rendered.text` on a correct invoice. The `--` sat inside
the verification token printed under the QR code (`Verification link:
.../verify/<token>`). `billing_document_verification.issue_verification` draws
it with `secrets.token_urlsafe(32)`: 43 base64url characters, so about one PDF
in a hundred prints `--` there. The typed line items rendered as typed.

Root cause: the absence check scanned the whole page, including random token
bytes, rather than what the document says.

Fix (tests only), in two parts. The typography test itself was repaired on
main by PR #743 (commit 4a505ca6): a fixture pins the token to a valid
43-character value that contains `--`, the test asserts that each typed line
(and a deliberately typed `A--B`) prints exactly as typed, and
`test_bug016_punctuation_oracle_rejects_a_damaged_pdf_description` damages one
description and proves that check rejects it. PR #747 adds
`tests/pdf_legibility.py::without_verification_token` for the remaining
whole-page absence checks below. It replaces exactly the one printed
43-character token and fails when the link is missing, reworded or repeated;
the negative control `test_bug016_token_scoping_still_catches_typed_double_hyphen`
proves a typed `--` outside the token is still seen. Reproduction: with the
old whole-text assertion, a token forced to hold `--` failed deterministically
on two runs. #747 first carried its own `drawn`/`double_hyphen` version of the
typography test; it was dropped when main was merged in, because #743's
fixture covers the same case.

Sweep: an AST scan of every `"<literal>" not in <expr>` under `apps/api/tests`
whose literal is at most 5 base64url or 8 hex-alphabet characters (116 hits),
then reading each one whose haystack is free text or a response body. Fixed,
same mechanism:
- Verification token in billing PDFs: `test_bug016` `"DRAFT"` twice (issued
  invoices, about 4e-8 per run), `test_enh001` `"Item"` (about 2e-6) and
  `"minor"`/`"2500000"` on the SaaS invoice (below 1e-7).
- Generated UUIDs, microsecond timestamps and hashed `id:` references in JSON:
  `test_provider_operations` `"98765"` (about 1.5e-4 per run: 3 UUIDs, 4
  timestamps and 5 references measured in the real body) and
  `test_ip_specialist_workflows` `"125000"`/`"250000"` (about 7e-6). New
  `tests/generated_values.py::without_generated_json_values` replaces only
  complete JSON string values of those shapes; free text and numbers stay, as
  the negative control
  `test_generated_value_scoping_still_catches_a_leaked_phone_fragment` proves.

Left unchanged, no generated value in the haystack: dict-key, SQL, workflow and
configuration checks; static prompts; `test_webhook_security` `"321"` (fixed
payload, also guarded by `or "[redacted]"`); `test_ip_039f_cost_linkage`
`"475000"` (the audit metadata holds only fixed fields). Literals with spaces
or punctuation outside the token alphabet cannot match a token.

Evidence: `scripts/verify-backend.sh` (ruff clean) on the four changed files:
85 passed at 1d0fa4f6. After main (with #743) was merged into #747, the same
script on the nine test files that edit or import these helpers: 160 passed,
including the typography test, the punctuation oracle and both scoping
negative controls, with source hashes unchanged during the run. No production
code changed, so no production journey applies; PR CI on the merge is pending.

---

### 2026-12-13 — Bugs (6) + Outside Counsel + Team Management + Shepard's Citation Live Production Deployment & Verification (`f86b9b98`)

- **Merged PRs on `main` (`0` open PRs prior to release):** `#786`, `#779`, `#785`, `#788`, `#790`, `#787`, `#789` (reconciled with `#788` via reviewed vendored `voyageai` wheel + explicit `httpx[zstd]==0.28.1`), `#791`, and `#774` (`feat/visual-restyle-20261210`).
- **Deployed production release (`f86b9b98a35d7845a972d477ee6495b55b8f28f0`):**
  - API: `caseops-api-00567-xgv` (`caseops-api@sha256:107b5344f590bce88063e11fe60333759be8d71ae8d3bfd9cd17b0bc56dcb62b`)
  - Web: `caseops-web-00543-ctt` (`caseops-web@sha256:67e98514e2c3aa01ca3a887a907a48872beee276473252a3b8082436784896a3`)
  - Pre-migration Cloud SQL backup `1797169022151`, Alembic migration (`caseops-migrate-job-r8xd4`), statute/cost seeds, HTTPS edge reconciliation (`reconcile_rate_identity_edge.py prepare/verify`), portfolio export queue provisioning, ClamAV sidecar check, worker activation, scheduler resume, QA quiescence, and `caseops-ip-qa-bootstrap-ttkwp` (gen 208) all succeeded.
- **Live production Playwright E2E on `https://caseops.ai` / `https://api.caseops.ai` (`test-legal` / `ram@testfirm.com`):** **19/19 PASS** (15/15 desktop `prod-bugs6-chromium` + 4/4 mobile `prod-bugs6-mobile`) after fixing 2 live-RTT test races (`comm-log-toggle` textarea match and non-retrying `courtSelect` `evaluateAll`).
- **Dispatched `prod-verify.yml` (`49120539732`):** 10/14 suites passed (`public-pages`, `test-legal-readonly`, `tester-catalog`, `test-legal-core-a`, `test-legal-core-b`, `patent-statute`, `test-legal-batches-a`, `test-legal-recent`, `nova-dec03`); the 4 failed suites exposed 8 outdated pre-Bugs (6) assertions in `*-prod.spec.ts` and `draft_pdf_production_policy_20261111.ts` (zero product regressions), all reconciled in follow-up PR alongside updated `outputs/CaseOps_Bug_Fix_Summary_Bugs6_2026-12-10.xlsx`. Note: `caseops-private-projection-maintenance-cadence` stays paused until a post-reconciliation deploy passes `prod-verify.yml` 100% green and completes its two serial maintenance executions.
