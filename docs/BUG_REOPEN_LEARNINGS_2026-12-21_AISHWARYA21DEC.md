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

### Pattern 8 — Lazy-Imported Service Modules Bypassing Ruff Lint Checks
- **What went wrong:**
  - Whole-API `ruff check src tests` returned `All checks passed!` even when newly created `services/invoice_notifications.py` had 3 mistyped internal module import paths (`core.date_format`, `core.email_validation`, `core.paid_providers`) because the module was lazily imported inside mutation functions.
- **Permanent rule:** Immediately after creating any new Python service module, execute an explicit Python import smoke check (`python -c "import caseops_api.services.<module>"`) alongside `ruff check src tests` before launching long test runs.

---

## 3. Sibling Audit Summary

| Area | Sibling Surfaces Audited | Outcome |
|---|---|---|
| Internal `target="_blank"` (`BUG-007`) | Every `apps/web/app/**` and `apps/web/components/**` `<Link>` & `<a>` | **0** other internal `/app/` `target="_blank"` links found; all remaining `target="_blank"` anchors point to external portals, VC rooms, or downloads. |
| Invoice mutation hooks (`BUG-002`) | `services/matters.py` (create-issued, update-to-issued, record-payment), `services/invoice_workflow.py` (issue), `services/payments.py` (record manual + checkout webhook payment) | All 6 paths wired through one `invoice_notifications.py` service with AP invoice exclusion (`outside_counsel_id` / `submitted_by_portal_user_id`). |
| Hearing mutation & display (`MOM-005`) | `services/matters.py`, `services/matter_workflows.py`, `ScheduleHearingDialog.tsx`, `matters/[id]/hearings/page.tsx`, `cause-list/page.tsx`, `calendar/EventDetailSidePanel.tsx` | Both edit endpoints and all 3 UI surfaces display/edit `hearing_mode`, `location_text`, `meeting_url` (with Cisco Webex + curated Indian court VC directory + strict `https://` guard). |
| Ethical-wall & tenant fences (`MOM-002..004`, `BUG-001`) | `court_cards.py` (`list_court_cards`, `list_workspace_active_alerts`, `search_related_matters_across_india`), `private_retrieval.py` | Every query fenced on `company_id`, `visible_matters_filter`, and (`ip:read` for IP projections); verified with explicit ethical-wall negative tests. |
| Smart Sentence Case & Static Web Audits | All 9 static audit suites (`date-format`, `destructive-action`, `download`, `india-code-link`, `list-cap`, `plain-language-ux`, `raw-code-display`, `stored-href`, `utc-today`) | All new UI copy written in Smart Sentence Case and verified against every automated UX gate. |

---

## 4. Verification & Production Rollout Evidence

*(Updated with final merged SHA, hosted CI runs, Cloud Run revisions, and local Docker + live Prod Playwright pass results after rollout completes.)*
