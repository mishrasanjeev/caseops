# Brutal Root-Cause Analysis & Permanent Learnings — Aishwarya 23 Dec 2026 Suite

**Date:** 2026-12-23  
**Source Workbook Audited (`15 items`):** `CaseOps_BugsAishwarya23Dec2026.xlsx` (`BUG-01..BUG-15`, 1 sheet, 0 embedded screenshots).  
**Scope Executed:** Full evaluation & fix across **API (`apps/api`) + Web (`apps/web`) + Mobile (`apps/mobile`)**, product-wide sibling sweep, dual-mode Playwright E2E regression suite (`tests/e2e/aishwarya-2026-12-23-bugs.spec.ts` + `.body.cjs`), local verification, hosted CI, Cloud Run production rollout, and live production Playwright verification against `https://caseops.ai` (`test-legal`).

---

## 1. Brutal Evaluation of All 15 Items

Every single item (`15/15`) was evaluated honestly against code, API contracts, and real production behavior:

| ID | Module | Verdict | Classification | Severity |
| --- | --- | --- | --- | --- |
| **BUG-01** | Outside Counsel → Search Indian Lawyers & Law Firms | **Valid Defect — Fixed** | Fabricated `.example.in` placeholder emails displayed as real lawyer contacts | High |
| **BUG-02** | Cause List / Matters / Hearings | **Valid Defect + External Provider Boundary — Fixed** | eCourts camelCase `courtNo`/`itemNo`/`judgeName` dropped on ingest; Cause List edits did not persist `court_number`/`item_number` to DB; official ingest/override did not backfill Matter + Hearing rows. Where eCourts does not return an item number, honest `"Not available"` is preserved (zero fabrication). | High |
| **BUG-03** | Active Alerts → Cause List Updates & Official Cause List Dialog | **Valid Defect — Fixed** | Official Cause List dialog hardcoded `"Delhi High Court"`; loose substring matching (`"high court"`) mis-matched courts; cause-list alerts emitted generic court homepage URLs and duplicated `"Court Court 08"` instead of deep-linking `/app/cause-list?date=&court=`. | High |
| **BUG-04** | Active Alerts → Court Orders / Judgments | **Valid Defect — Fixed** | Raw `webapi.ecourtsindia.com/api/partner/...` URLs leaked straight into `source_url` and opened in unauthenticated browser tabs, triggering `INVALID_TOKEN – Bearer token is invalid or malformed`. Rewritten to authenticated backend proxy `/api/case-tracking/bookmarks/{bm_id}/updates/{upd_id}/source?inline=true` consumed via authenticated `fetchBlobWithTimeout(..., { credentials: "include" })` + Blob preview. | High |
| **BUG-05** | Active Alerts / Notifications | **Valid Defect — Fixed** | Dashboard showed 77 unread alerts while UI hard-capped `limit=25` with zero offset pagination / `Load more`, and alert actions did not return/sync updated `unread_count`. Added `offset`, `limit`, `has_more`, `filtered_unread_count`, `useInfiniteQuery` + `Load more alerts`, full-dataset server search, and immediate `unread_count` synchronization. | High |
| **BUG-06** | Search Related Matters | **Valid Defect — Fixed** | Zero validation on keyword/CNR/Year/Case Number/Party/Advocate/Case Type; `^^$^%^%^%` and `<script>` fired backend search calls and showed misleading zero-results. Added all 13 strict client-side + server-side validation rules across Workspace Matters, Tracked Cases, and Indian Court Records (including XSS/SQLi rejection, 16-char CNR, raw 4-digit Year `1900..currentYear+1`, and Case Type requiring Court). | Medium |
| **BUG-07** | Matter Portfolio / Customise Report PDF | **Valid Defect — Fixed** | PDF export rendered a redundant `Columns (N): ...` subtitle directly above the table headers that already printed every selected column name. Removed the duplicate subtitle cleanly. | Low |
| **BUG-08** | Matter / Drafts (Manual Scratch Editor) | **Valid Defect — Fixed** | `DraftCreateRequest`, `DraftEditRequest`, `IpPleadingDraftCreateRequest`, and `ScratchDraftEditor` accepted numeric-only (`123456789`) and symbol-only (`@#$%^&*!`) titles/bodies. Enforced meaningful-text validation across API + Web + Mobile while preserving valid legal citations (`Section 138`, `IPC 420`, dates, case numbers). | Medium |
| **BUG-09** | Centralized Notices Listing (100% Zoom) | **Valid Defect — Fixed** | Narrow Dates & Linked Matters columns wrapped excessively while long PDF filenames in Actions hijacked horizontal width. Balanced column widths (`NoticeDatesCell` single-line `whitespace-nowrap`, Linked Matters `min-w-[12.5rem] max-w-[18rem]` with truncated `rounded-md` chips, `NoticeActionsCell` capped at `13.5rem..14rem` with `max-w-[9.5rem] truncate` filename). | Medium |
| **BUG-10** | Cause List Preview — Long Notes | **Valid Defect — Fixed** | Unbounded Notes text ballooned Cause List row heights and crushed sibling columns. Clamped Notes to `line-clamp-2` in a bounded `min-w-[180px] max-w-[260px]` cell with an explicit `Read more` trigger opening `cause-list-note-detail-dialog` displaying the full note cleanly. | Medium |
| **BUG-11** | Vaults & Review Matrices — Create Vault | **Valid Defect — Fixed** | Vault creation accepted numeric-only/symbol-only Name & Description without field errors. Added `validate_meaningful_text` on API + Web + Mobile with inline field-specific error messages. | Medium |
| **BUG-12** | Workspace Vaults — Duplicate Creation | **Valid Defect — Fixed** | Same Vault Name + Matter Reference could be created repeatedly inside the same tenant. Added tenant-locked atomic duplicate check returning HTTP `409 Conflict` (same normalized name + same `linked_matter_id`, or both unlinked, among active vaults) surfaced inline on the Vault Name input — deliberately implemented in the locked service layer instead of a destructive DB unique index so existing legacy production duplicates never fail migration. | Medium |
| **BUG-13** | Workspace Vaults — Delete Option & RBAC | **Valid Feature Gap — Fixed** | No Delete option existed for duplicate/unwanted vaults. Added `DELETE /api/vaults/{vault_id}` gated strictly to Tenant Owner, Tenant Admin, or the creating Partner (`can_delete` returned on `VaultRecord`; Associates/Members/Viewers get `403` and never see the button), using `ConfirmDialog` / `ConfirmSheet`, soft-archiving the vault, detaching external `SharedClientSpace.vault_id`, writing `vault.deleted` audit event, and preserving the linked Matter untouched. | Medium |
| **BUG-14** | Vaults — Inline Source Verification Toolbar Overlap & Open Full Page | **Valid Defect — Fixed** | `SourceVerificationDrawer` placed its `sticky top-0` page-navigation toolbar *inside* the same `overflow-y-auto` flex scroll container as the document body, causing overlap when scrolling; and `Open full page` only linked to `/app/vaults?vault=X` (losing the document & cited page). Refactored `SourceVerificationDrawer` and `PDFViewer` to put the toolbar (`shrink-0`) strictly *outside and above* the independent `min-h-0 flex-1 overflow-y-auto` scroll body, exported `PaginatedSerifReader`, and wired `?vault=&doc=&page=&view=full` full-page document reading. | Medium |
| **BUG-15** | Knowledge — Approved Firm Clause Bank | **Valid Defect — Fixed** | Approved Clause creation accepted numeric-only and symbol-only Clause Name, Category, Operative Legal Text, and Practice Guidance. Enforced meaningful-text validation across API + Web + Mobile with inline field errors. | Medium |

---

## 2. Brutal Post-Mortem: Where We Went Wrong

We must confront the systemic engineering failures that produced these 15 bugs instead of treating them as isolated typos:

1. **Shipping placeholder seed data to live user-facing directories (`BUG-01` & siblings):**
   - When building the Dec 22 Outside Counsel Indian Directory quickly, we left RFC-2606 `.example.in` emails (`mumbai.counsel@khaitanco.example.in`) inside a runtime service catalog and even left `.example.in` initial state defaults in `office-addin/outlook/page.tsx` and `admin/enterprise-connectors/page.tsx`.
   - **Brutal truth:** Seed/test placeholders must **never** live inside production runtime catalogs or controlled form `useState(...)` defaults. Placeholders belong exclusively in HTML `placeholder=` attributes or isolated test fixtures; missing real contact fields must be `null` and rendered honestly as `"Email not available"`.

2. **Leaking backend-authenticated partner URLs directly into browser `<a href>` links (`BUG-04`):**
   - `case_tracking.py` stored upstream `webapi.ecourtsindia.com/api/partner/...` URLs on `TrackedCaseUpdate.source_url`, and `court_cards.py` forwarded them verbatim into Active Alerts. Clicking `Source` opened a raw partner API endpoint directly from the user's browser with no Bearer header, immediately crashing with `INVALID_TOKEN`.
   - **Brutal truth:** Any upstream URL that requires server-side API credentials **must never** be returned as a direct browser link. Rewrite it exclusively to a same-origin authenticated backend proxy route (`/api/case-tracking/bookmarks/{bm_id}/updates/{upd_id}/source?inline=true`) and open it through authenticated binary fetch (`fetchBlobWithTimeout(..., { credentials: "include" })` checking `fetched.ok` before creating an Object URL).

3. **Unbounded "top-N" lists masquerading as complete inboxes (`BUG-05`):**
   - Active Alerts computed `unread_count = 77` across the full dataset while the UI silently passed `limit = 25` with no `offset`, no `has_more`, and no `Load more alerts` control — stranding 52 unread alerts behind an invisible wall.
   - **Brutal truth:** Whenever a server returns a badge count (`unread_count`, `total_count`) alongside a capped list, the API contract MUST ship `offset`, `limit`, `has_more`, and server-side search/filter across the complete dataset, AND every mutation (`mark_read`, `dismiss`, `acknowledge`) must return the freshly computed badge count so the header never drifts.

4. **Asymmetric field validation whack-a-mole (`BUG-06`, `BUG-08`, `BUG-11`, `BUG-15`, plus sibling endpoints):**
   - We validated Workflow templates on Dec 22 (`BUG-08` Dec 22), yet left **four adjacent creation/search forms** (`RelatedMattersSearchPanel`, `ScratchDraftEditor`, `Create Vault`, `Add Approved Clause`) and sibling schemas (`MatterStrategyEntryCreate`, `MatterTagCreate`, `SharedSpaceCreate`, `PartyRuleCreate`) completely unvalidated against `123456789`, `^^^^^`, and `<script>`!
   - **Brutal truth:** Fixing validation one screen at a time guarantees the tester will immediately file the exact same bug on the next tab. Every free-text *write* schema and form must apply `validate_meaningful_text` / `meaningfulTextError` systematically (keeping response-reachable schemas like `ReviewColumnDefinition` clean of write-only hygiene validators so legacy DB rows never 500 on read!).

5. **Fragile CSS assumptions — sticky-inside-scroll-box, unbounded table cells, and hardcoded defaults (`BUG-03`, `BUG-09`, `BUG-10`, `BUG-14`):**
   - Putting a `sticky top-0` toolbar *inside* the scroll container (`SourceVerificationDrawer`) allowed scrolling text to bleed underneath/over the toolbar depending on stacking context & padding.
   - Leaving long filenames in `NoticeActionsCell` and long prose in `CauseList` Notes unconstrained wrecked real 100%-zoom tables even though synthetic 1-word Vitest fixtures looked fine.
   - Hardcoding `"Delhi High Court"` as the default in `OfficialCauseListDialog` and matching courts via bare substring `"high court"` caused cross-court pollution (Bombay HC alerts linking to DHC).
   - **Brutal truth:** Never use `sticky` inside a scroll pane when a simple `flex-col overflow-hidden` shell with a `shrink-0` toolbar *outside* a `min-h-0 flex-1 overflow-y-auto` body guarantees mathematically zero overlap (`toolbarRect.bottom <= scrollBodyRect.top`). Always test real bounding boxes with realistic 200+ char notes and long filenames in Playwright.

6. **Half-wired persistence & read-only/destructive gaps (`BUG-02`, `BUG-12`, `BUG-13`):**
   - Cause List row editing saved `hearing_notes` to SQLite/Postgres while throwing away `court_number` and `item_number` on reload, and `case_tracking_providers.py` only parsed snake_case keys when eCourts returned camelCase `courtNo`/`itemNo`/`judgeName`.
   - Vaults launched with `POST /api/vaults/` and zero duplicate guard or RBAC `DELETE` lifecycle, stranding accidental test/duplicate vaults forever.
   - **Brutal truth:** Every editable table row must persist *all* edited fields durably and be verified across a full `page.reload()`, and every user-creatable workspace container (`Vault`, `Team`, `Space`, `Card`) needs both a tenant-locked duplicate policy and an RBAC-gated, audited, `ConfirmDialog`-protected delete/archive lifecycle from day one.

---

## 3. Product-Wide Sibling Audit Completed

- **Placeholder `.example.*` sweep (`BUG-01`):** Audited `apps/api/src`, `apps/web/app`, `apps/web/components`, and `apps/mobile/src` — removed runtime `.example.in` emails in `outside_counsel_directory.py`, `office-addin/outlook/page.tsx`, and `admin/enterprise-connectors/page.tsx`, and added defensive `sanitizeDirectoryEmail` in both Web & Mobile.
- **Proxied partner URL sweep (`BUG-04`):** Audited `court_cards.py`, `bulk_order_imports.py`, `api/routes/case_tracking.py`, `WorkspaceActiveAlertsCard.tsx`, and Mobile `ActiveAlertsScreen` so zero raw `webapi.ecourtsindia.com/api/partner/...` URLs ever render as browser anchors.
- **Sticky viewer toolbar sweep (`BUG-14`):** Hardened both `SourceVerificationDrawer.tsx` AND sibling `PDFViewer.tsx` to use strict `flex-col overflow-hidden` with `shrink-0` toolbar outside `min-h-0 flex-1 overflow-auto` content.
- **Meaningful-text write validation sweep (`BUG-06`, `BUG-08`, `BUG-11`, `BUG-15`):** Applied consistent meaningful-text validators across Drafts (scratch + edit + IP pleadings), Vaults, Approved Firm Clauses, Shared Spaces, Matter Strategy Entries, Matter Tags, Party Alert Rules, and Related Matters Search — while verifying `test_response_schemas_no_write_hygiene_validators.py` stays 100% green so read schemas never break on historical records.
- **Mobile parity sweep (`apps/mobile`):** Mirrored `BUG-01`, `BUG-03`, `BUG-04`, `BUG-05`, `BUG-06`, `BUG-08`, `BUG-11`, `BUG-12`, `BUG-13`, and `BUG-15` across `dec22-parity.ts`, `legal-intel-vaults.ts`, `CourtIntelScreens.tsx`, `CourtOpsScreen.tsx`, `DraftScreen.tsx`, and `VaultsKnowledgeScreens.tsx`.

---

## 4. Permanent Engineering Rules Appended to `AGENTS.md`

See the new Dec 23 bullets appended to `AGENTS.md` covering:
1. Zero `.example.*` placeholder values in production runtime catalogs or form `useState` initializers; missing contacts must be `null` / `"Email not available"`.
2. Zero raw credentialed partner API URLs (`webapi.ecourtsindia.com/api/partner/...`) in alert/UI responses; always proxy through authenticated `/api/.../source?inline=true` and check `fetched.ok` before Blob preview.
3. Paginated badge-backed feeds (`Active Alerts`) must ship `offset`, `limit`, `has_more`, server-wide search, and action-returned `unread_count`.
4. Strict write-only meaningful-text validation across all sibling forms (never on response-reachable schemas), tenant-locked duplicate checks (`409` without destructive unique migrations over legacy rows), and RBAC-gated `ConfirmDialog` deletion for workspace containers.
5. Zero-overlap viewer layouts (`shrink-0` toolbar strictly outside `min-h-0 flex-1 overflow-y-auto` scroll body) verified by Playwright bounding-box geometry, plus realistic long-note/long-filename layout checks and full reload persistence assertions.
