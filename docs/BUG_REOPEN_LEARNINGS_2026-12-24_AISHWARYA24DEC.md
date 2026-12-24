# Brutal Root-Cause Analysis & Permanent Learnings — Aishwarya 24 Dec 2026 Suite

**Date:** 2026-12-24  
**Source Workbook Audited (`6 items`):** `CaseOps_BugsAishwarya24Dec2026.xlsx` (`BUG-01..BUG-06`, 1 sheet, 0 embedded screenshots).  
**Scope Executed:** Full evaluation & fix across **API (`apps/api`) + Web (`apps/web`) + Mobile (`apps/mobile`)**, product-wide sibling sweep (all 34 web table files + Admin portal + Shared Spaces + Madrid actions + Mobile section labels), permanent static & runtime regression tests (`test_aishwarya_24dec2026_bugs.py`, Web Vitest suites, dual-mode Playwright E2E `tests/e2e/aishwarya-2026-12-24-bugs.spec.ts` + `.body.cjs`), local verification, hosted CI, Cloud Run production rollout, and live production Playwright verification against `https://caseops.ai` (`test-legal`).

---

## 1. Brutal Evaluation of All 6 Items

Every single item (`6/6`) was evaluated honestly against live code, API schemas, and rendered UI behavior:

| ID | Module | Verdict | Classification | Severity |
| --- | --- | --- | --- | --- |
| **BUG-01** | Cause List Preview (`Notes` vs `Warnings` column height) | **Valid Defect — Fixed** | Dec 23 `BUG-10` clamped Notes rigidly to `line-clamp-2` regardless of row height; when a row stacked 2–4 warnings in `Warnings`, Notes stayed at 2 lines leaving glaring vertical blank space. Added `baselineNoteLineClamp` + live `ResizeObserver` measuring `warningsContentRef` height to dynamically scale visible lines on multi-warning rows while preserving compact 2-line clamp on Ready (0–1 warning) rows and keeping `Read more` whenever text still overflows. | Medium |
| **BUG-02** | Global UI — All Modules / Table Views (`Column Header Capitalization`) | **Valid Defect — Fixed** | `DataTable.tsx` and 22 bespoke `<thead>` tables applied CSS `uppercase` (`LINKED MATTERS`, `ACTIONS`, `CASE NUMBER`), while other bespoke tables omitted `uppercase` and used Sentence case (`Next hearing`, `Court number`, `Estimated provider spend`, `Next reminder`). Removed `uppercase` from `DataTable.tsx` and every `<thead>`/`<tr>`/`<th>` across all 34 web table files, standardized all column headers and `data-label` stacked-table attributes to consistent **Title Case** (preserving legal/tech acronyms `ID`, `IP`, `CNR`, `KYC`, `WIPO`, `GST`, `GSTIN`, `SAC/HSN`, `IST`, `LLM`, `P25–P90`), and locked it with a permanent repo-wide static audit test in `test_aishwarya_24dec2026_bugs.py`. | Low |
| **BUG-03** | IP → Client Portal → Grant IP Access (`Client Name` validation) | **Valid Defect — Fixed** | `PortalInvitePayload.full_name` only enforced `min_length=2` and `ip/client-portal/page.tsx` only checked `name.trim()`, accepting `123456789`, `@@@@`, and `^^$%^`. Enforced `validate_person_or_org_name` / `personOrOrgNameError` on API (`PortalInvitePayload` + sibling `SharedClientSpaceCreateRequest.participants`) and Web (`ip/client-portal/page.tsx` + sibling `admin/page.tsx`) with inline `role="alert"` errors, `aria-invalid`, and zero API writes on invalid input. | Medium |
| **BUG-04** | International Trademarks → Madrid Portfolio → Madrid Intake (`Field-level validation`) | **Valid Defect — Fixed** | `TrademarkInternationalRecordCreateRequest` and `ip/madrid/page.tsx` only checked minimal string lengths and scheme prefix, accepting `123456789` and `@#$%^&*` in Docket Title, Mark, Holder, WIPO Reference, Source URL (`12345678` / `https://12345678`), Source Reference, and Class Goods/Services. Added linear-time `validate_http_url` / `httpUrlError`, `filingReferenceError`, `evidenceReferenceError`, and full field-level client + server validation across `TrademarkInternationalRecordCreateRequest`, sibling `TrademarkInternationalActionRequest`, and `ip/madrid/page.tsx` (preserving valid numeric `ir_number` like `"1888001"`). | Medium |
| **BUG-05** | Sidebar Navigation (`Section Headers & Subheaders Capitalization`) | **Valid Defect — Fixed** | Sidebar group headers (`Intellectual Property`, `More`, `Admin`) and `More` subheaders (`AI & Workflows`, `Contracts & Diligence`, `Court & Reference`, `Workspace & Files`) applied CSS `uppercase` plus lowercase second words, clashing with Title Case navigation items (`Home`, `Today`, `Matters`). Removed `uppercase` from both Sidebar header tiers, updated `MORE_CLUSTERS` + `PRODUCT_GUIDE_CATALOG.json` (regenerating API & Web generated catalogs) to consistent Title Case, and mirrored parity into Mobile `theme.ts` (`sectionLabel`), `BoundRegister.tsx`, and hardcoded ALL-CAPS mobile labels. | Low |
| **BUG-06** | Sidebar Navigation / User Profile (`Duplicate User Guide Option`) | **Valid Defect — Fixed** | `User guide` (`/app/guide`) appeared in both the main Sidebar (`More -> Workspace & Files`) AND the Topbar `View Profile` dropdown (`user-menu-guide`). Retained the single canonical `User guide` link in the main Sidebar and removed the redundant entry from `Topbar.tsx`. | Low |

---

## 2. Brutal Post-Mortem: Where We Went Wrong

Even after six UX rework waves and six consecutive December bug sprints, **all 6 bugs above were 100% preventable engineering misses**:

1. **Fixing a symptom with a blind constant instead of row-aware geometry (`BUG-01`):**
   - Just 24 hours earlier (Dec 23 `BUG-10`), we clamped Cause List `Notes` to a hardcoded `line-clamp-2` to stop long notes from stretching compact rows. We verified only the 2-line height (`< 64px`) and never visually inspected how a 2-line note sits beside a 4-warning stacked `Warnings` cell!
   - **Brutal truth:** A hardcoded clamp solves overflow on compact rows while creating ugly dead whitespace on tall multi-warning rows. Table cell truncation must respect sibling column height (`ResizeObserver` + deterministic baseline) AND keep an explicit overflow-driven `Read more` trigger.

2. **Treating visual polish as "best effort" instead of enforcing it via static CI invariants (`BUG-02` & `BUG-05`):**
   - We shipped a full "Modern Chambers" design refresh and 6 UX Waves, yet `DataTable.tsx` still hardcoded `uppercase tracking-[0.06em]` on every `<th>`, 22 bespoke pages copied `text-xs uppercase`, 23 other tables wrote Sentence case (`Next hearing`, `Primary contact`, `Next reminder` right next to `Application Date` in the very same table!), and `Sidebar.tsx` applied `uppercase` to every group and subheader.
   - **Brutal truth:** Visual consistency rules that live only in `.impeccable.md` or human memory decay immediately across 90+ pages. Casing and typography standards (`no uppercase on <thead>/Sidebar`, `Title Case column headers`) MUST be enforced by a zero-exception automated static audit test in CI (`test_aishwarya_24dec2026_bugs.py`), or drift is guaranteed.

3. **Incomplete form-validation sweeps leaving IP & Portal forms wide open (`BUG-03` & `BUG-04`):**
   - Across Dec 14, Dec 17, Dec 22, and Dec 23 we added meaningful-text validation to Clients, Matters, Employees, Workflows, Related Matters, Drafts, Vaults, and Clauses — yet **never audited `PortalInvitePayload` or `TrademarkInternationalRecordCreateRequest`**! Worse, `source_url` validation only checked `startswith(("http://", "https://"))`, allowing `https://12345678` or `https://@@@@` while the UI form allowed bare `12345678` until native HTML5 validation (or `noValidate` bypass) kicked in.
   - **Brutal truth:** Every time a tester finds numeric-only / symbol-only acceptance on *one* form, we must inventory **every remaining write schema and form across the entire API (`apps/api/src/caseops_api/schemas` + `api/routes`)**, especially peripheral modules like Client Portal, Shared Spaces, and International IP (Madrid).

4. **Adding convenience links in two chrome surfaces without an ownership map (`BUG-06`):**
   - During the December UX navigation rework, `User guide` was placed in `Sidebar.tsx` (`More -> Workspace & Files`) AND also duplicated inside `Topbar.tsx`'s user profile dropdown. Both pointed to the exact same `/app/guide` destination, cluttering the profile menu with redundant navigation.
   - **Brutal truth:** The Topbar profile menu owns *account & workspace identity controls* (`Notifications`, `Account security`, `Admin`, `Sign out`); primary product destinations (`User guide`) belong in exactly one canonical navigation home (`Sidebar`).

---

## 3. Product-Wide Sibling Audit Completed

- **All Web Tables (`BUG-02`):** Audited **100% of `apps/web/**/*.tsx`** (`DataTable.tsx` + 33 bespoke table files). Removed every CSS `uppercase` on `<thead>`/`<tr>`/`<th>`, normalized every multi-word Sentence-case column header AND matching mobile `data-label` attribute to Title Case, and added a permanent static CI gate (`test_bug02_all_web_table_headers_have_no_css_uppercase_and_use_title_case`) that fails CI if any future PR re-introduces `uppercase` or Sentence case in any table header.
- **External Portal & Shared Spaces Siblings (`BUG-03`):** Validated `full_name` on `PortalInvitePayload` (covering IP Client Portal, Matter Client Portal, and Outside Counsel Portal invites), `apps/web/app/app/ip/client-portal/page.tsx`, sibling `apps/web/app/app/admin/page.tsx` (`#portal-invite-name`), and sibling `SharedClientSpaceCreateRequest.participants` (kept cleanly off response-reachable `SharedSpaceParticipantRecord` to preserve `test_response_schemas_no_write_hygiene_validators.py`).
- **Madrid Intake & Actions Siblings (`BUG-04`):** Validated all text, Nice class (`1–45`), goods/services, designation, and HTTP/HTTPS URL fields on `TrademarkInternationalRecordCreateRequest`, sibling `TrademarkInternationalActionRequest`, and `apps/web/app/app/ip/madrid/page.tsx` (`MadridIntakeForm` + `MadridActionForm`), while explicitly keeping numeric `ir_number` (e.g., `"1888001"`) valid.
- **Web + Mobile Header Parity (`BUG-05` & `BUG-06`):** Standardized `Sidebar.tsx`, `PRODUCT_GUIDE_CATALOG.json` (+ regenerated API & Web catalogs), `Topbar.tsx`, Mobile `theme.ts` (`sectionLabel`), `BoundRegister.tsx`, and 8 Mobile screens with hardcoded ALL-CAPS section headers (`WorkspaceHubScreen`, `WorkspaceConductGate`, `NoteEditor`, `ContractObligations`, `LocalLockPanel`, `FilesScreen`, `MatterExtendedTabs`, `CounselScreen`).

---

## 4. Permanent Engineering Rules Appended to `AGENTS.md`

1. Multi-column table clamps (`Cause List Notes`) must dynamically adapt to taller sibling cells (`Warnings`) via `ResizeObserver` while keeping 0–1 warning rows compact (`line-clamp-2`) and surfacing `Read more` whenever text overflows.
2. Zero CSS `uppercase` / `textTransform: "uppercase"` on `DataTable`, bespoke `<thead>`, Sidebar headers/subheaders, or Mobile `sectionLabel`; enforce consistent Title Case across all table headers via static CI audit and avoid duplicating sidebar destinations (`User guide`) inside the Topbar profile dropdown.
3. Enforce strict person/organization name, meaningful-text, Nice-class (`1–45`), and HTTP/HTTPS hostname URL validation on both client and server across IP Client Portal, Admin External Portal, Shared Spaces, and Madrid Intake/Actions (preserving numeric `ir_number` and keeping response-reachable schemas free of write-only hygiene validators).
