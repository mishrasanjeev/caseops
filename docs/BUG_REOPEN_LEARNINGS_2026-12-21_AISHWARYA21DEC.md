# Brutal Root-Cause Analysis & Permanent Learnings — Aishwarya 21 Dec 2026 Pack (`BUG-001`–`BUG-007`, `REQ-001`–`REQ-002`, `MOM-001`–`MOM-005`)

**Date:** 2026-12-21  
**Source Inputs (14 distinct items + 1 stray non-issue row):**
1. `CaseOps_Bug_List_Aishwarya21Dec2026.xlsx` (`BUG-001`–`BUG-007`; Row 15 contains stray `"zzz"`, documented as non-issue)
2. `CaseOps_Requirements.docx` (`REQ-001` Manual Draft Creation / "Create from scratch"; `REQ-002` Cause List per-hearing notes persisted & printed in PDF)
3. `Provakil_Meeting_MoM.docx` (`MOM-001` eCourts India linked court sync; `MOM-002` Custom Court-Wise Cards; `MOM-003` Workspace Active Alerts; `MOM-004` Cross-India Keyword Search for related matters; `MOM-005` Hearing Video Conferencing & Cisco Webex links)

---

## 1. Honest Evaluation & Classification Matrix

| Classification | Items | Verdict & Rationale |
|---|---|---|
| **Confirmed Software Defects (Fixed)** | `BUG-001`, `BUG-003`, `BUG-006`, `BUG-007` | Reproduced in source & tests before editing. Every root cause and its product-wide siblings were repaired end-to-end with regression tests. |
| **Valid Functional / UX Enhancements (Implemented)** | `BUG-002`, `BUG-004`, `BUG-005`, `REQ-001`, `REQ-002`, `MOM-001`, `MOM-002`, `MOM-003`, `MOM-004`, `MOM-005` | Genuine practitioner workflow gaps backed by clear product requirements and client meeting feedback. Implemented cleanly with strict tenant/RBAC/ethical-wall isolation, Smart Sentence Case UI, additive restore-forward migration (`20261221_0001`), and full regression coverage. |
| **Non-Issue / Data Artifact (Documented)** | Row 15 (`"zzz"`) in `CaseOps_Bug_List_Aishwarya21Dec2026.xlsx` | Stray placeholder text with no module, description, or defect statement; documented transparently without inventing requirements. |
| **External Portal / Legal Boundary (Disclosed Honestly)** | `BUG-003`, `BUG-005`, `MOM-001`, `MOM-004` | Official Indian court portals (eCourts India / High Court sites) enforce CAPTCHAs and rate limits and depend on configured licensed/configured provider credentials (`CASEOPS_ECOURTSINDIA_*`). CaseOps NEVER bypasses CAPTCHAs or fabricates live court records; when live eCourts is unavailable or blocked by `no-paid-providers` test isolation, lookups degrade cleanly to cached `TrackedCase` records and indexed Indian court judgments (`AuthorityDocument`) with explicit status messaging. |

---

## 2. Brutal Self-Critique: Where Engineering Went Wrong

### Pattern 1 — Conflating `ip:read` With Matter Private Retrieval & Unbounded Keyword Fallback (`BUG-001`)
- **What went wrong:**
  - `private_retrieval_activation()` gated **all** private workspace retrieval on `ip:read`, completely blocking Associates (who hold `ai:generate` and `matters:read` but not `ip:read`) from querying their own uploaded Matter PDFs in Hybrid Legal Mode!
  - Meanwhile, long legal questions (`>200` chars) truncated party/case names (`Perkins Eastman`) before authority retrieval, broad `ILIKE` token fallback matched generic words (`section`, `act`, `clause`) and flooded Arbitration Act s.12(5) answers with Bharatiya Nyaya Sanhita (BNS) criminal theft and MCD Electricity Act judgments, and clicking an abstention suggestion pasted an internal prompt directive directly into the composer.
- **Permanent rule:** Gate private retrieval activation on `ai:generate` (never `ip:read`), and enforce `ip:read` strictly per projection type (`ip_docket`, `ip_document`) inside `_authorized_projection_ids_statement` while keeping Matter/Client projections fenced by `visible_matters_filter` / `visible_clients_filter`. Preserve full named-authority/statute tokens before truncation, apply domain-specific ranking + criminal-noise suppression for civil/arbitration queries, and never inject system abstention directives into the user's message composer.

### Pattern 2 — Fragmented Billing Mutation Paths & Missing Post-Commit Client Email Lifecycle (`BUG-002`)
- **What went wrong:**
  - Invoice issuance and payment recording are spread across **six** distinct mutation entry points (`matters.py`, `invoice_workflow.py`, `payments.py`), and none dispatched automatic client emails on Invoice Issued, Partial Payment, or Full Payment.
  - Because `MatterInvoice` stores **both** Client AR invoices and Outside Counsel AP bills (`outside_counsel_id` / `submitted_by_portal_user_id`), a naive hook on `MatterInvoice` would have leaked internal outside-counsel fee notes to firm clients!
- **Permanent rule:** Route every AR invoice-issue and payment mutation path through one canonical post-commit notification service (`services/invoice_notifications.py`) that: (1) strictly excludes Outside Counsel AP bills (`is_outside_counsel_invoice`), (2) resolves all active linked `MatterClientAssignment` client emails with fallback to `Matter.client_email`, (3) checks tenant `EmailSuppression` and deduplicates on `(event_type, invoice_id, event_ref, recipient_email)`, (4) records `Communication(status=QUEUED)` + `AuditEvent` inside the transaction, and (5) renders PDF bytes and dispatches SendGrid strictly in an `after_commit` hook honoring `paid_providers_blocked_for_request()`.

### Pattern 3 — Reschedule Duplication & Single-Date Sync Blindness in eCourts Sync (`BUG-003`)
- **What went wrong:**
  - `case_tracking.py` synced only a single `next_hearing_on` date and left previously auto-synced `SCHEDULED` hearing rows orphaned when a court rescheduled the hearing, producing duplicate Cause List / Calendar rows. Additional future hearing dates in `snapshot.hearings` and `court_number`/`item_number` metadata were discarded, and unmapped court display names had no fallback lookup against `ForumCatalogEntry` / `COURT_CODE_MAP`.
- **Permanent rule:** When eCourts reschedules an auto-synced hearing, supersede/cancel the obsolete auto-synced `SCHEDULED` row (never touching manual lawyer-entered hearings), upsert all evidenced future `snapshot.hearings` rows with `court_number` and `item_number`, and resolve court codes via normalized `ForumCatalogEntry` + canonical `COURT_CODE_MAP`.

### Pattern 4 — Column Contract Churn & Ephemeral-Only Cause List Edits (`BUG-004`, `REQ-002`)
- **What went wrong:**
  - Merging `Court` and `Item` into a single `"Court / Item"` column (`BUG-002` in Bugs 6) degraded courtroom scannability and prevented separate Court Room vs Item Number sorting/editing.
  - Treating every Cause List edit as an ephemeral preview/PDF override meant lawyers could not persist per-hearing preparation notes (`"Hearing notes / What needs to be done?"`) across sessions or print them beneath each hearing in the downloaded Cause List PDF.
- **Permanent rule:** Keep `Court number` and `Item number` as distinct columns/inputs across Cause List API, preview UI, inline edit form, and the 10-column PDF (while retaining `court_item` as a backward-compatible read alias). Persist per-hearing notes directly onto `matter_hearings.cause_list_notes` / `cause_list_entries.notes` via `PATCH /api/cause-lists/rows` and render them under each row in both UI and PDF, keeping `overrides` strictly for list-only court/item/lawyer adjustments.

### Pattern 5 — Disconnected eCourts Lookup at Creation & Missing Filing/Item Fields (`BUG-005`)
- **What went wrong:**
  - CaseOps already maintained an eCourts lookup service and `TrackedCase` cache, yet manual Matter creation (`NewMatterDialog`) and Bulk Upload (`matter_imports.py`) never queried them to auto-populate Title, Court, Judge, Filing Date, or Next Hearing Date, and `Date of filing` + `Item number` were missing from manual create/detail/edit and bulk import CSV/XLSX templates.
- **Permanent rule:** Whenever a case-identity field (`cnr_number` or `case_number`) exists in manual creation or bulk upload, offer explicit/cache-backed eCourts auto-population without making silent paid calls under `no-paid-providers`, and keep `Date of filing` (`filing_date`) and `Item number` (`item_number`) consistent across Create, Detail, Edit, and Bulk CSV/XLSX Template/Preview/Commit.

### Pattern 6 — Half-Wired Schema Fields & Dual Hearing-Edit Endpoints (`MOM-005`)
- **What went wrong:**
  - `MatterHearing.meeting_url`, `hearing_mode`, and `location_text` already existed in the database model and in Calendar/IP views, yet Litigation's `MatterHearingCreateRequest`, `MatterHearingUpdateRequest`, `HearingDetailsUpdateRequest` (`extra="forbid"`), `ScheduleHearingDialog`, and `matters/[id]/hearings/page.tsx` completely omitted VC fields!
  - Worse, Litigation has **two** separate hearing-edit endpoints (`PATCH /api/matters/{id}/hearings/{hid}` in `services/matters.py` and `PATCH /api/matters/{id}/hearings/{hid}/details` in `services/matter_workflows.py`). Patching only one would leave the Edit Hearing dialog returning `422` or dropping `meeting_url`.
- **Permanent rule:** Before exposing a new or existing column on a core entity, grep EVERY route/schema/service mutation path for that model (`matters.py` AND `matter_workflows.py` for hearings; `matters.py`, `invoice_workflow.py`, AND `payments.py` for invoices), enforce strict `https://` VC URL validation across all of them, and surface the link consistently across Hearings, Cause List, and Calendar side panels.

### Pattern 7 — Header Flex Alignment, Internal `target="_blank"`, & Template-Only Drafting (`BUG-006`, `BUG-007`, `REQ-001`, `MOM-002..004`)
- **What went wrong:**
  - `ConflictCheckCard` header alignment drifted when the 5-row container was introduced (`BUG-006`).
  - `MatterDetail` added `target="_blank" rel="noreferrer"` to an internal Next.js `<Link href="/app/case-tracking...">`, causing unnecessary tab spawns (`BUG-007`).
  - Drafting forced every lawyer into a template workflow with no `"Create from scratch"` blank formatted editor and prevented editing empty-shell drafts (`REQ-001`).
  - Portfolio, Home, and Matters lacked custom court-wise monitoring cards (`MOM-002`), actor-scoped Active Alerts (`MOM-003`), and unified cross-India related-matter search (`MOM-004`).
- **Permanent rule:** Never put `target="_blank"` on internal `/app/...` Next.js `<Link>`s (product-wide audit verified 0 remaining siblings). Keep primary action buttons right-aligned inside card headers (`flex-row justify-between` + `justify-end`) and verify with browser bounding-box geometry. Provide a blank formatted scratch path alongside guided templates and gate every new dashboard/alert/search widget strictly on `visible_matters_filter` (ethical walls + tenant scope).

### Pattern 8 — Lazy-Imported Service Modules Bypassing Ruff Lint Checks & Governance/AST Invariants
- **What went wrong:**
  - Whole-API `ruff check src tests` returned `All checks passed!` even when newly created `services/invoice_notifications.py` had 3 mistyped internal module import paths (`core.date_format`, `core.email_validation`, `core.paid_providers`) because the module was lazily imported inside mutation functions.
  - Direct `AuditEvent(...)` construction in `invoice_notifications.py` bypassed `record_audit` DATA-GOV-11 sanitization (caught by `test_audit_coverage.py`); modifying `_send_via_sendgrid` broke its immutable AST hash (repaired by adding sibling `_send_via_sendgrid_with_attachments`); and `MATTER_IMPORT_TEMPLATE_HEADERS` grew to 30 columns while the sample row stayed 27 columns (repaired with a length assertion).
- **Permanent rule:** Immediately after creating any new Python service module, execute an explicit Python import smoke check (`python -c "import caseops_api.services.<module>"`) alongside `ruff check src tests`, always emit audit rows via `record_audit(...)` / `record_from_context(...)`, preserve immutable transport boundaries via additive sibling helpers, and assert header/sample row parity in import templates.

### Pattern 9 — Production 800k-Row `authority_documents` Trigram Index Discipline & Multi-Group Scan Bounds (`MOM-004`, `BUG-001`)
- **What went wrong:**
  - Live production Playwright E2E against `https://caseops.ai` (`dbad1b1`) caught two real PostgreSQL latency issues that executed in `<50ms` on local Docker and SQLite CI:
    1. `court_cards.py` (`GET /api/matters/related-search`) queried `authority_documents` with an unindexed 7-column `OR ILIKE` (including unindexed `summary` and `case_number`), `ORDER BY decision_date DESC`, and non-deferred `document_text` — causing a **20.24s** sequential scan across 800,000+ judgments.
    2. `authorities.py` (`_exact_name_match_document_ids`) did not include `"Unilateral"` in `_CASE_NAME_STOPWORDS`, emitted a redundant fallback pair (`["Unilateral", "Perkins"]`) alongside `["Perkins", "Eastman"]`, and kept scanning additional groups even after Group 1 returned a match — pushing `POST /api/authorities/search` past 15s under concurrent `prod-verify` load.
- **Permanent rule:** Bind every production query over `authority_documents` strictly to existing `pg_trgm` GIN expression indexes via `_indexed_search_text(...)` (`ix_authority_documents_party_trgm`, conditional `ix_authority_documents_citation_trgm`, conditional `ix_authority_documents_court_name_trgm`), skip `<3`-char PG trigram probes, never include unindexed `summary`/`case_number` or SQL `ORDER BY decision_date DESC` on GIN scans, always pass `defer(AuthorityDocument.document_text)`, and cap + short-circuit multi-group proper-noun GIN probes on the first match (fixed in PR #844 `14848ee` with regression tests in `test_aishwarya_21dec2026_bugs.py`).

### Pattern 10 — GST-Enabled Production Tenant Fixtures & Time-Bound Dependency Advisories (`BUG-002`, CI Security)
- **What went wrong:**
  - Test 1 (`aishwarya-2026-12-21-bugs.body.cjs`) created an invoice with `100,000` minor-unit subtotal and hardcoded a `40,000` + `60,000` payment pair, assuming 0% tax. Live production tenant `test-legal` has 18% GST enabled (`total_amount_minor = 118,000`), so our production billing notification engine *correctly* emitted a second `invoice_partial_payment` instead of `invoice_full_payment`. Reading `issuedInv.balance_due_minor ?? issuedInv.total_amount_minor` fixed Test 1 cleanly for both GST-enabled and 0%-tax tenants.
  - Across this release window (`2026-12-21`–`2026-12-22`), four time-bound upstream advisories published mid-flight:
    - `GHSA-wp8c-jm64-5g84` (`parse5 <=8.1.0`), `GHSA-rwwr-mcmf-whxp` (`plist <5.0.1`), and `GHSA-f27v-pv5m-c5g6` (`http-cache-semantics <4.3.0`) were fully remediated on `main` in PR #843 (`d73a0f7`, merged cleanly into PR #842 `9e4d154` with `Security`, `CodeQL`, and `Mobile source gates` all 100% green).
    - Separately, at `2026-12-22T00:26:04Z` (OSV indexed `00:45:13Z`), after PR #842 (`dbad1b1`) had already passed `main Security` (`50926439521`, 8/8) and deployed to production (`50928623635`), and 10 minutes after PR #844 (`14848ee`) passed `PR Security` (`50935418746`, 8/8), GitHub/OSV published `GHSA-rr9w-vmjp-9cg9` / `CVE-2026-137940` (`MODERATE`, `PIL.ImageMath` `INT32_MIN / -1` and `INT32_MIN % -1` SIGFPE crash; CaseOps has **0** `ImageMath` usages) affecting `pillow==13.0.0` (the latest PyPI release — no patched PyPI version existed yet). Per security policy, `pip-audit --strict` was **NEVER waived**.
    - **Resolved cleanly in PR #846 (`4d8c071125d7a2cd65c05682554fca9120086898`):** Built a bit-for-bit deterministic CaseOps security backport wheel (`pillow==13.0.0+caseops1`, `apps/api/vendor/pillow-13.0.0+caseops1-cp313-cp313-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl`, `sha256:06fde5e8687c2f3dc68b469ab5a699e9f3566610789f97020987516d51583303`, with provenance manifest `apps/api/vendor/pillow-13.0.0+caseops1.json`) applying exact upstream commit `f1d7ae17507a9131ee5f7599dd045a6ef4d40e08` (PR `python-pillow/Pillow#10641`) inside `quay.io/pypa/manylinux_2_28_x86_64`. During pre-commit and PR propagation, running the full security test family and hosted mobile source suite caught four critical packaging nuances: (a) keeping `PIL/_version.py` byte-identical to `"13.0.0"` so `PIL._imaging.PILLOW_VERSION` matches cleanly while distribution `METADATA` carries `13.0.0+caseops1`; (b) using a marker-scoped `[tool.uv.sources]` entry instead of `[tool.uv] environments` and relocking with CI-pinned `uv 0.13.7` while preserving all 19 pinned `uharfbuzz 0.57.0` wheels; (c) syncing local `.venv` with `UV_LINK_MODE=copy` so every installed file satisfies `st_nlink == 1` checks in `test_dnspython_security_20261028.py` and `test_otel_util_http_packaging_20261114.py`; and (d) permitting PEP 427 `+` characters in literal `Dockerfile` `COPY` path validators in both `apps/api/tests/test_deploy_prod_hardening.py` and `scripts/mobile/build-config.test.mjs`.
- **Permanent rule:** Never hardcode 0%-tax payment totals in E2E billing tests — always derive payment amounts from the server-returned `balance_due_minor` / `total_amount_minor`. Retain every pre-disclosure passing security audit, post-disclosure advisory record, and post-remediation passing audit separately without waiving `pip-audit --strict`; for deterministic Python backport wheels, keep universal lockfiles intact with marker-scoped `[tool.uv.sources]`, `UV_LINK_MODE=copy`, real `apps/api/Dockerfile` smoke builds, and cross-repo literal `COPY` path validator reconciliation.

---

## 3. Sibling Audit Summary

| Area | Sibling Surfaces Audited | Outcome |
|---|---|---|
| Internal `target="_blank"` (`BUG-007`) | Every `apps/web/app/**` and `apps/web/components/**` `<Link>` & `<a>` | **0** other internal `/app/` `target="_blank"` links found; all remaining `target="_blank"` anchors point to external portals, VC rooms, or downloads. |
| Invoice mutation hooks (`BUG-002`) | `services/matters.py` (create-issued, update-to-issued, record-payment), `services/invoice_workflow.py` (issue), `services/payments.py` (record manual + checkout webhook payment) | All 6 paths wired through one `invoice_notifications.py` service with AP invoice exclusion (`outside_counsel_id` / `submitted_by_portal_user_id`), `record_audit`, and sibling `_send_via_sendgrid_with_attachments`. |
| Hearing mutation & display (`MOM-005`) | `services/matters.py`, `services/matter_workflows.py`, `ScheduleHearingDialog.tsx`, `matters/[id]/hearings/page.tsx`, `cause-list/page.tsx`, `calendar/EventDetailSidePanel.tsx` | Both edit endpoints and all 3 UI surfaces display/edit `hearing_mode`, `location_text`, `meeting_url` (with Cisco Webex + curated Indian court VC directory + strict `https://` guard). |
| Ethical-wall, tenant & trigram fences (`MOM-002..004`, `BUG-001`) | `court_cards.py` (`list_court_cards`, `list_workspace_active_alerts`, `search_related_matters_across_india`), `private_retrieval.py`, `authorities.py` | Every query fenced on `company_id`, `visible_matters_filter`, and (`ip:read` for IP projections); PR #844 (`14848ee`, deployed live in `4d8c0711` / `9bfd2e34`) additionally binds `court_cards.py` strictly to existing `pg_trgm` GIN indexes with deferred `document_text`. |
| Smart Sentence Case & Static Web Audits | All 9 static audit suites (`date-format`, `destructive-action`, `download`, `india-code-link`, `list-cap`, `plain-language-ux`, `raw-code-display`, `stored-href`, `utc-today`) | All new UI copy written in Smart Sentence Case and verified against every automated UX gate. |
| Dependency Security & Dockerfile Closure | `apps/api/vendor/pillow-13.0.0+caseops1*`, `apps/api/Dockerfile`, `apps/api/pyproject.toml`, `apps/api/uv.lock`, `.gitattributes`, `test_deploy_prod_hardening.py`, `scripts/mobile/build-config.test.mjs` | Deterministic `pillow==13.0.0+caseops1` backport wheel verified bit-for-bit, in real `apps/api/Dockerfile` container build, across 979 local security/packaging/deploy tests, and in hosted `main Security` (`8/8` PASS without waiving `pip-audit --strict`). |

---

## 4. Verification & Production Rollout Evidence

- **Feature PR #842 (merged to `main`, deployed live):** `dbad1b1712efce0eb56a36090c4d6a750297cb8c` (`feat: Dec 21 bugs (BUG-001..007), requirements (REQ-001..002) & Provakil MoM (MOM-001..005) (#842)`)
- **Production Trigram Latency Hotfix PR #844 (merged to `main`, deployed live):** `14848eec73099c87123e8ad630cdfd74afef4954` (`fix(search): use GIN trigram indexes in related-matters search and bound proper-noun authority scans (#844)`)
- **Pillow `CVE-2026-137940` Deterministic Security Backport PR #846 (merged to `main`, deployed live):** `4d8c071125d7a2cd65c05682554fca9120086898` (`security: vendor deterministic Pillow 13.0.0+caseops1 backport for CVE-2026-137940 (#846)`)
- **Local Docker & Security Verification:**
  - `tests/e2e/aishwarya-2026-12-21-bugs.spec.ts`: **3/3 PASS (`test-legal`)**, **3/3 PASS (ephemeral CI)** (`--retries=0`)
  - `tests/e2e/bugs6-2026-12-10-core-workflows.spec.ts`: **2/2 PASS** (`--retries=0`)
  - Backend regression & complete security/packaging/deploy suites: **979 passed, 0 failed** (`test_pillow_cve_2026_137940_20261222.py`, `test_pillow_native_compat_20261021.py`, `test_fastembed_pillow_rebuild_20261021.py`, `test_api_image_tls_tools_20261021.py`, `test_dnspython_security_20261028.py`, `test_otel_util_http_packaging_20261114.py`, `test_pdf_unicode_packaging_20261104.py`, `test_deploy_prod_hardening.py`, `test_aishwarya_21dec2026_bugs.py`, etc.), `ruff check src tests vendor/rebuild_pillow.py` (**0 errors**), `uv pip check` (152 packages compatible), `pip-audit --strict --vulnerability-service osv` (**No known vulnerabilities found**), and real `apps/api/Dockerfile` build + in-container `PIL.ImageMath` `INT32_MIN / -1` & `INT32_MIN % -1` check (**PASS**, `13.0.0+caseops1`).
- **Hosted GitHub Actions CI, Security & CodeQL (PR #842, PR #844 & PR #846):**
  - **PR #842 Full CI (`50894617830` on `fbb7d83`):** `completed / success` — ALL 8/8 API coverage shards + coverage gate, ALL 16/16 Postgres + pgvector shards + validation, `Web (typecheck + vitest + build)`, `Windows web`, ALL 4/4 Playwright App shards (`app-chromium-1/2/3`, `app-mobile`, 1,017 browser tests) + union receipt, `Web Docker builder`, `Official statute evidence`.
  - **PR #842 Final Sync (`9e4d154`):** `Security` (`50924778444`, 8/8 `success`), `CodeQL Advanced` (`50924778461`, 3/3 `success`), `Mobile source gates` (`50924778501`, 7/7 `success`).
  - **`main` Pre-Deploy `Security` (`50926439521` on `dbad1b1`):** `completed / success` (8/8 jobs PASS at `2026-12-21T23:47Z`).
  - **PR #844 Hotfix Checks (`c65eb29`):** `Security` (`50935418746`, 8/8 `success` at `2026-12-22T00:35Z`), `CodeQL Advanced` (`50935418756`, 3/3 `success`), `API ruff` + `Web checks` (`50935418775`, `success`).
  - **Time-Bound Post-Merge Advisory Record (Retained Separately — `main Security` `50937141620` on `14848ee` at `2026-12-22T00:54Z`):** `pip-audit --strict` failed solely on newly published `GHSA-rr9w-vmjp-9cg9` / `CVE-2026-137940` (`MODERATE`, `pillow==13.0.0`, published `2026-12-22T00:26:04Z`, OSV `00:45:13Z`); gate intentionally NOT waived.
  - **PR #846 Pillow Backport Checks (`7a8d895`):** `Security` (`50949398318`, **8/8 `success`** including `pip-audit (high+critical)` 38s & `Secret scan (gitleaks)` 1m54s), `CodeQL Advanced` (`50949398258`, **3/3 `success`**), `Mobile source, not device acceptance` (`50949398306`, **`success`**), **8/8 API pytest coverage shards (`success`)**, **16/16 Postgres + pgvector shards (`success`)**, `API ruff`, `Web checks`, `Web Docker builder`, `Official statute evidence` (`50949398339`, **`success`**).
  - **`main` Post-Fix `Security` (`50958069477` on `4d8c0711` at `2026-12-22T03:00Z`):** `completed / success` (**8/8 jobs PASS**, including `pip-audit (high+critical)` in 40s with **0 waivers**).
- **Live Production Deployments (`deploy-prod.yml`):**
  - **Initial Dec 21 Pack Rollout (`50928623635` on `dbad1b1`):** `completed / success` (`caseops-api-00595-cdt`, `caseops-web-00571-qdh`, Alembic head `20261221_0001`, `prod-verify.yml` `50932028976` `success`).
  - **Pillow Backport + Trigram Hotfix Rollout (`50959129779` on `4d8c0711`, `2026-12-22T03:00Z–03:31Z`):** `completed / success` (`caseops-api-00596-6zb`, `caseops-web-00572-qxt`, Alembic head `20261221_0001`).
  - **Current Serving Production Release (`50966525021` on `9bfd2e34`, built cleanly on top of `4d8c0711`):** `completed / success` — live verified at `2026-12-22T04:24Z`:
    - `https://api.caseops.ai/api/health` -> `{"status":"ok"}`
    - `https://api.caseops.ai/api/build` -> `release_sha=9bfd2e34ab81788f14a39a71b21c4d9894ba39c9`, `revision=caseops-api-00597-6xq`
    - `https://caseops.ai/api/release-identity` -> `release_sha=9bfd2e34ab81788f14a39a71b21c4d9894ba39c9`, `revision=caseops-web-00573-bm7`
- **Measured Live Production Latency Benchmarks (Before vs After PR #844 + PR #846, `2026-12-22T04:25Z–04:27Z`):**
  - `GET https://api.caseops.ai/api/matters/related-search?q=NorthstarSolar8500d1&limit=10`:
    - Before (`dbad1b1`, `caseops-api-00595-cdt`): **`20.24s`**
    - After (`4d8c0711` / `9bfd2e34`, `caseops-api-00597-6xq`): **`1.337s`, `1.212s`, `1.308s`** across 3 consecutive runs (`HTTP 200`, `hits=6`) — **~16× faster (~94% latency reduction)**.
  - `POST https://api.caseops.ai/api/authorities/search`:
    - `mode=keyword`, `query="Perkins Eastman"`: **`HTTP 200`, `total_latency_ms=5748ms` (`retrieval_ms=4614ms`), `#1` hit `Perkins Eastman Architects DPC & Anr. v. HSCC (India) Ltd.` (3 hits)**.
    - `mode=keyword`, full Arbitration Act s.12(5) unilateral appointment query: **`HTTP 200`, `total_latency_ms=6370ms` (`retrieval_ms=6106ms`, 10 returned)**.
    - `mode=contextual`, full query: **`HTTP 200`, `total_latency_ms=8503ms` (`retrieval_ms=8086ms`, `#2` hit `Perkins Eastman Architects DPC & Anr. v. HSCC (India) Ltd.`)**.
- **Live Production Playwright End-to-End Re-Verification (`https://caseops.ai`, tenant `test-legal`, `--retries=0`):**
  - **Initial Rollout (`dbad1b1`, `2026-12-22T01:00Z`):** `aishwarya-2026-12-21-bugs.spec.ts` **3/3 PASSED in 2.1m** (`43.4s` / `24.2s` / `57.6s`).
  - **Post-Hotfix Re-Verification (`9bfd2e34` incl. `4d8c0711` + `14848ee`, `2026-12-22T04:28Z`):** `aishwarya-2026-12-21-bugs.spec.ts` **3/3 PASSED in 2.3m (0 retries)**:
    - Test 1 (`1.1m`): Hybrid Legal Mode grounding + Arbitration Act s.12(5)/Perkins Eastman search hygiene, automatic client billing email history (`invoice_issued`, `invoice_partial_payment`, `invoice_full_payment` on GST-enabled `test-legal` + `Email log` UI), and `"Create from scratch"` manual draft creation + reload + Rev 2 edit.
    - Test 2 (`27.9s`): Cause List separate `Court number` & `Item number` columns, persisted per-hearing notes + downloaded Cause List PDF verification, eCourts matter auto-fetch fields (`Date of filing`, `Item number`), and Hearing Video Conferencing / Cisco Webex links.
    - Test 3 (`44.6s`): Conflict Check `Run check` button right-aligned bounding box, Matter Court link same-tab navigation (`target !== "_blank"`, 0 new tabs), Custom Court-Wise Cards CRUD + reload + delete on Portfolio, Workspace Active Alerts on Home, Cross-India Related Matters Keyword Search on Matters (now **~1.2–1.3s**!), and mobile `393x851` zero horizontal overflow across 4 routes.
  - **Post-run live teardown audit (`test-legal`, `2026-12-22T04:29Z`):** `/api/matters/court-cards` -> `0` leftover synthetic custom court cards; `/api/matters?q=D21-&status=active` -> `0` leftover active synthetic `D21-*` matters.
