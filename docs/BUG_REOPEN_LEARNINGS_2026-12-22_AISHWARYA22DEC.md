# Brutal Root-Cause Analysis & Permanent Learnings — Aishwarya 22 Dec 2026 Suite

**Date:** 2026-12-22  
**Release Commit (`main`):** `295cc98c24b15fa791e18ee2fe02396283a3141a` (PR #852)  
**Deployed Production Revisions:** `caseops-api-00601-cv4` / `caseops-web-00577-46s` (Deploy Run `51134144491`, Alembic head `20261222_0001`)  
**Source Documents Audited (15 distinct items across 4 files):**
1. `CaseOps_Bugs_Asihwarya22Dec2026.xlsx` (SHA-256 `72b18205…`): 7 items (`BUG-01`, `BUG-02`, `BUG-03`, `BUG-04`, `BUG-06`, `BUG-07`, `BUG-08`; `BUG-05` omitted in source sheet).
2. `CaseOps_Import_Order_Enhancement.docx` (SHA-256 `267efa52…`): `IMP-001` (Case Tracking Bulk Order & Judgment Import — "Download All Files").
3. `CaseOps_Enhancements.docx` (SHA-256 `9c3bc343…`): `ENH-001..ENH-004` (Shared Court Registry & Related Matters Across India, Active Alerts Centre, Courtroom VC Links, Official Cause List Sync).
4. `Player2_MoM.docx` (SHA-256 `08408f18…`): `P2-001..P2-003` (eCourts Automatic Matter Status Sync, Outside Counsel Indian Lawyers Directory Search, Matter Portfolio Report Customisable ON/OFF Columns).

---

## 1. Brutal Post-Mortem: Where We Went Wrong

### A. Product Defects Caught by Testers (`BUG-01..BUG-08`)

1. **Inline stacking instead of proper table columns (`BUG-01`, `BUG-02`)**:
   - When adding per-hearing notes on Dec 21, we rendered `Action` with an empty `<th>` and stuffed hearing notes under the `Matter Title` cell instead of giving `Notes` its own dedicated column in both the preview table and the landscape PDF (`write_wrapped_table`).
   - **Why it happened:** We bolted a field onto an existing row cell instead of updating the column schema (`11` columns in preview & PDF) and checking header visibility.
2. **Flat sidebar sprawl + visible scrollbar (`BUG-03`)**:
   - Clicking `More` dumped every subgroup and submodule into one long scrolling list with a visible OS scrollbar, crowding the navigation rail.
   - **Why it happened:** We treated `More` as a single disclosure toggle rather than an accordion of collapsible category groups (`Court & Reference`, `AI & Workflows`, `Contracts & Diligence`, `Workspace & Files`, `Admin`) with auto-collapse and hidden scrollbars while retaining wheel/touch scrolling.
3. **Inconsistent filter-label alignment (`BUG-04`)**:
   - On `Matters -> Bulk Upload Matters -> Import History`, `Search` stacked its label vertically above the input while `Status` rendered horizontally beside its `<select>`.
   - **Why it happened:** One filter used `<Field>` and the adjacent sibling used an ad-hoc `flex-row items-center` wrapper without checking visual label alignment across the bar.
4. **Over-broad special-character validator blocking legitimate Markdown handoffs while workflows lacked input validation (`BUG-06`, `BUG-08`)**:
   - `field_validation.py` rejected valid Markdown headings (`###`), bold (`**`), horizontal rules (`---`), and backticks (` ``` `) inside `Facts -> Research notes` when handed off from `Workflows -> Open in Drafting -> Create Matter Draft`.
   - Simultaneously, `Firm Workflows -> Compose Custom Firm Workflow` accepted pure special-character (`@@@@@`) and numeric-only (`123456789`) template names, descriptions, and step titles with zero validation — letting garbage propagate through execution and only failing downstream at draft creation.
   - **Why it happened:** Input validation was applied asymmetrically (too strict on structured legal/Markdown notes, completely absent on workflow builder text fields) and never tested end-to-end across the Workflow -> HITL Approval -> Open in Drafting -> Create Matter Draft handoff.
5. **Missing automatic assignee email notification on Matter Tasks (`BUG-07`)**:
   - Creating or reassigning a Matter Task persisted the assignee membership in SQL without notifying the assigned employee via email from their existing employee record.
   - **Why it happened:** Notification plumbing had been implemented for invoices and hearing reminders but never extended to Matter Task assignment/reassignment via a canonical post-commit hook (`services/task_notifications.py`).

### B. Engineering Mistakes Caught During Implementation & Hosted CI (PR #852)

We refused to paper over a single failure and audited every mistake we made before merging:

1. **Unverified ORM column/enum/helper kwargs (`4 real runtime bugs`)**:
   - `court_cards.py` passed nonexistent `Matter.created_by_membership_id` and mismatched `TrackedCase.identity_key` / `TrackedCaseBookmark.scope_key`.
   - `case_tracking.py` referenced nonexistent `MatterStatus.CLOSED.value`.
   - `task_notifications.py` called `is_suppressed(..., email=...)` instead of `recipient_email=...`.
   - `bulk_order_imports.py` filtered `MatterAttachment.deleted_at` instead of `MatterAttachment.removed_at`.
   - **Brutal truth:** Static typing and `ruff` did not catch SQLAlchemy kwargs or dynamic calls. Only real SQLite/Postgres service execution caught all 4 immediately.
2. **PostgreSQL index hygiene & column-type drift (`5 missing FK indexes`, `1 redundant prefix index`, `1 column-length mismatch`)**:
   - `tracked_case_bulk_import_jobs` lacked covering indexes leading with `bookmark_id` and `matter_id` (having `(company_id, matter_id)` does NOT cover `matter_id` FK deletes!).
   - `tracked_case_bulk_import_items` lacked covering indexes on `tracked_case_update_id`, `attachment_id`, and `linked_court_order_id`.
   - `official_cause_list_entries` created `ix_official_cl_entries_snapshot(snapshot_id)`, a strict left-prefix duplicate of `ix_fk_official_cl_entries_snapshot_company(snapshot_id, company_id)`.
   - `court_vc_endpoints.forum_catalog_entry_id` was declared `String(36)` in migration `20261222_0001` even though `forum_catalog_entries.id` is `String(120)`, triggering Alembic `compare_metadata` drift (`modify_type`) across SQLite and Postgres.
   - Then after fixing the indexes, we pushed before regenerating `DATA_GOVERNANCE_MAP.yaml` and `generated_data_class_projection.py`, failing `API ruff`'s `ip_data_governance_map.py validate` index fingerprint check.
3. **Cold-start, tenant-clock, role-guard, document-removal, and circular-import regressions**:
   - Importing `openpyxl` at module top level in `matter_portfolio_report.py` regressed `test_wave2_cold_start_20261211.py` (`openpyxl_loaded: True`).
   - Calling `_now().date()` in `bulk_order_imports.py` and `matter_portfolio_report.py` violated the tenant calendar-day invariant (`services.tenant_time.company_today(company)`).
   - Using `CurrentContext` instead of `AnyRoleContext` (`require_role(*MembershipRole)`) on 4 new mutating routes violated `test_role_guards.py`.
   - Adding a `SET NULL` FK `tracked_case_bulk_import_items.attachment_id -> matter_attachments.id` without registering it in `matter_document_removal.CITING_FOREIGN_KEYS` violated `test_matter_document_removal_inventory_20261203.py`.
   - Importing `_neutralize_disposed_matter_operations` from `services.matters` inside `services.case_tracking` created an AST import cycle caught by `test_code_scanning_regressions_20261205.py`; resolved cleanly by extracting leaf module `services/matter_disposal_cleanup.py`.
4. **CodeQL, Gitleaks, OpenAPI flag ordering, and Vitest static audits**:
   - `court_vc_links.py` used `host.endswith("webex.com")` instead of exact-or-subdomain matching (`host == domain or host.endswith(f".{domain}")`), triggering 5 High CodeQL `py/incomplete-url-substring-sanitization` alerts.
   - `test_aishwarya_22dec2026_bugs_and_enhancements.py` used a high-entropy-looking hyphenated fixture key that tripped Gitleaks `generic-api-key`, requiring commit amend + force-push to keep PR history clean.
   - Passing `--alphabetize` *after* `-o` to `openapi-typescript@7.13.0` produced a 1-line union order mismatch vs CI's `--alphabetize <input> --output <output>`.
   - Two icon-only controls in `WorkspaceActiveAlertsCard.tsx`, one unacknowledged read-only table in `MatterPortfolioReportDialog.tsx`, and a shortened field label in `cause-list/page.tsx` tripped Vitest static/accessibility guards; and regrouping `More` into nested accordions required updating 3 sibling E2E specs (`app-spine.spec.ts`, `uday-2026-11-29-guide.spec.ts`, `ux-rework-2026-12-05-navigation.spec.ts`).
5. **Reconciling new PO contract (`P2-001`) with historical tests**:
   - `P2-001` explicitly requires eCourts `Pending -> Active` and `Disposed -> Disposed`. Four Sept 2026 hearing-backfill tests fed `current_status="Pending"` to `intake` matters expecting `intake` to stay unchanged. We updated those assertions to enforce the Dec 22 `P2-001` contract (`Pending -> Active`, `lifecycle_version == 1`, idempotent on replay) while keeping unpolled matters in `intake`, failed polls untouched, and disposed matters never reopened.
6. **Missed production-only sidebar drawer walk (`ram-2026-08-16-prod.spec.ts`) caught by hosted `prod-verify.yml`**:
   - Even after updating `tests/e2e/support/sidebar.ts` and all 5 local App CI specs (`1,020/1,020 PASS` in PR #852), hosted `prod-verify.yml` run `51141307074` (`Prod Playwright (tester)`) failed on 1/84 tests: `tests/e2e/ram-2026-08-16-prod.spec.ts:671` (`every capability-visible grouped action remains reachable and clickable at 360px`).
   - **Why it happened:** `ram-2026-08-16-prod.spec.ts` is a **production-only** spec (never executed in PR App CI) that maintains its own manual `More` toggle loop instead of calling `revealSidebarLink`. When `BUG-03` nested `More` items under collapsible `li[data-more-cluster-item]` accordions, `actualGroups` still read the links from DOM, but `link.scrollIntoViewIfNeeded()` hung for 360s because its parent `sidebar-more-cluster-*` button was never expanded — the **third time** in CaseOps history a sidebar refactor broke `ram-2026-08-16-prod.spec.ts`.
   - **Fix & verification:** Patched `tests/e2e/ram-2026-08-16-prod.spec.ts` to expand each item's `sidebar-more-cluster-<id>` toggle inside `More` (matching real user interaction at 360px) and verified `1/1 PASS (1.4m, --retries=0)` directly against live `https://caseops.ai` (`295cc98`), confirming zero horizontal overflow, >= 32px targets, and clean navigation across every Daily, IP, nested More, and Admin link.

---

## 2. Product-Wide Sibling Audit Performed

- **Table headers & dedicated columns (`BUG-01`, `BUG-02`):** Audited Cause List preview, Cause List 11-column PDF, Matter Portfolio Report preview/PDF/XLSX/CSV, and Official Cause List dialog tables — zero blank action headers and clean column separation.
- **Sidebar & E2E navigation consumers (`BUG-03`):** Updated `Sidebar.tsx`, `Sidebar.test.tsx`, `tests/e2e/support/sidebar.ts`, `app-spine.spec.ts`, `uday-2026-11-29-guide.spec.ts`, `ux-rework-2026-12-05-navigation.spec.ts`, and production-only `ram-2026-08-16-prod.spec.ts` (desktop + 360px/393px mobile) so every nested `More` accordion expands cleanly and preserves active-route highlighting and scrollability.
- **Filter label stacking (`BUG-04`):** Audited filter bars across `matters/imports`, `cause-list`, `matters`, `outside-counsel`, and `workflows` so every filter label stacks cleanly above its control.
- **Markdown vs garbage text validation (`BUG-06`, `BUG-08`):** Audited `field_validation.py`, `lib/field-validation.ts`, `drafting_prefill.py`, `workflows/page.tsx`, and `schemas/workflows_addin_connectors.py` so structured legal Markdown (headings, bold, bullets, fenced code/backticks) is preserved end-to-end while pure special-char and numeric-only workflow names/descriptions/step titles are rejected at both UI and API layers.
- **Post-commit email notifications (`BUG-07`):** Wired `services/task_notifications.py` with `after_commit` SendGrid dispatch, `paid_providers_blocked_for_request()` gate, `EmailSuppression` check (`recipient_email=`), `Communication` + `AuditEvent` logging, and employee profile email lookup on both task creation and reassignment.
- **External portal & scraping boundaries (`ENH-001`, `ENH-003`, `ENH-004`, `P2-002`):** Zero CAPTCHA/Cloudflare bypasses or unauthorized scraping anywhere. Official court portals (cause lists, VC links) and LawRato (`https://lawrato.com/lawyers`) remain honest, clearly attributed official/external links paired with structured curated directories and explicit manual/provider-gated ingest.

---

## 3. Permanent Engineering Rules Added to `AGENTS.md`

1. Run local PostgreSQL 17 `compare_metadata` + `build_index_health_report` + all 12 CI contract validators (`ip_data_governance_map.py generate/render/validate`, `ip_data_class_projection.py render/validate`, `migration_preflight.py`) before pushing any new migration.
2. Always use exact-or-subdomain host checks (`host == d or host.endswith(f".{d}")`), lazy heavy library imports (`openpyxl`), `company_today(company)` instead of server `.date()`, explicit role/capability dependencies (`AnyRoleContext` / `MatterWriter`) on every mutating route, `matter_document_removal.CITING_FOREIGN_KEYS` for every new `matter_attachments.id` FK, and leaf modules to prevent service import cycles.
3. Run the exact CI `openapi-typescript@7.13.0 --alphabetize <json> --output <ts>` flag order, verify real ORM persistence/calls, and run Vitest icon-only / table-row-reach / E2E sidebar sweeps covering **both App CI and production-only specs (`tests/e2e/*-prod.spec.ts`, especially `ram-2026-08-16-prod.spec.ts`)** before merging.
