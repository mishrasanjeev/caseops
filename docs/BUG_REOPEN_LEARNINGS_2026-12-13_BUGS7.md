# Bugs (7) Workbook (2026-12-13): Brutal Root-Cause Analysis & Permanent Learnings

- **Source input**: `CaseOps Bugs (7).xlsx` (1 sheet, 26 rows: `BUG-001`–`BUG-026`; reported in `nova-legal` & `test-legal` workspaces across Trademark Dockets, Portfolio, Documents, Lifecycle, Filing Transactions, Evidence Intake, Hearings, Access & Ethical Walls, Deadline Incident Review, Navigation, and Patent Intake).
- **Branch**: `fix/bugs7-ip-validation-and-ux-20261213`

---

## Classification Summary (26 Workbook Rows)

| Category | Count | Key IDs |
| --- | ---: | --- |
| Valid software defects (validation, UI state, scrollbar, navigation, backend 409/500, missing detail rendering) | 20 | `BUG-001`, `BUG-003`, `BUG-004` *(partial/domain-nuanced)*, `BUG-005`, `BUG-006`, `BUG-007`, `BUG-009`, `BUG-010`, `BUG-011`, `BUG-012`, `BUG-013`, `BUG-014`, `BUG-015`, `BUG-019`, `BUG-021`, `BUG-022`, `BUG-023`, `BUG-024`, `BUG-025`, `BUG-026` |
| Valid product enhancements & workflow completions (UX/CRUD/import-export) | 6 | `BUG-002`, `BUG-008` *(bug + enhancement)*, `BUG-016`, `BUG-017`, `BUG-018`, `BUG-020` |
| Rejected / invalid | 0 | *(Note on `BUG-004`: pure numeric TM application numbers like `5432109` / `123456789` are legally valid IP India / EUIPO / USPTO / WIPO formats and remain accepted, while symbol-only `@@@@####`, mixed garbage `@@@123###`, and whitespace-only are strictly rejected.)* |

---

## Brutal Root-Cause Analysis: Where We Went Wrong (9 Systemic Failure Classes)

### 1. Incomplete Horizontal Sweep After Bugs (6) Built Shared Validation (`BUG-004`, `006`, `007`, `008`, `013`, `014`, `015`, `022`, `023`, `024`, `025`, `026` — 12 of 26 bugs)
- **What went wrong**: During Bugs (6), we created `apps/api/src/caseops_api/services/field_validation.py` and `apps/web/lib/field-validation.ts` and documented them as "centralized across every form." In reality, **zero** files under `apps/api/src/caseops_api/schemas/ip_*.py` imported `field_validation.py`! We stopped at the IP module border, leaving every Trademark, Document, Lifecycle, Filing, Chain-of-Title, Obligation, Cost, and Patent form accepting `@@@@####`, `123456789` in text fields, and malformed identifiers/dates.
- **Why tests missed it**: Existing IP unit tests only verified happy-path inputs and domain state machines (immutability, locks, version conflicts), never negative fuzzing (`@@@@####`, `"   "`, `123456789`, inverted dates) on every form field.
- **Permanent cure**: Extended `field_validation.py` and `field-validation.ts` with `validate_ip_identifier` / `ipIdentifierError`, `validate_evidence_reference` / `evidenceReferenceError`, and ISO-3166/WIPO ST.3 2-letter jurisdiction validation; wired BOTH client inline errors and server 422 checks across every IP and Patent schema/component (`ManualTrademarkApplicationCreateRequest`, `IpDocketCreateRequest`, `IpDocumentUploadMetadata`, `IpDocumentNewVersionMetadata`, `IpDocumentNamingPreviewRequest`, `IpDocumentAliasImportRequest`, `IpLifecycleTransitionRequest`, `_IpFilingTransactionRequest`, `IpTitleInterestCreateRequest`, `IpRelatedRightObligation*`, `IpCostItem*`, `PatentFamilyFacts`, `PatentApplicationFacts`, `PatentPartyFact`, plus sibling `CostCorrectionEditor`, `SpecialistLifecycle`, `CoverageCard`, `IncidentCard`, `TrademarkInternationalRecordCreateRequest`, and `ip_imports`).

### 2. Pre-Strip `min_length` + Post-Validation `.strip()` Persisted Empty Strings into Immutable DB Rows (`BUG-006`, `007`, `008`, `013`, `014`, `015`, `024`, `025`, `026`)
- **What went wrong**: Pydantic `Field(min_length=3)` ran on raw strings BEFORE service `.strip()` calls. Submitting `"   "` passed Pydantic, bypassed HTML5 `minLength={3}` / untrimmed JS `value.length < 3`, and persisted `""` into immutable `ip_cost_items`, `ip_title_interests`, `ip_related_right_obligations`, `ip_documents.title` (where `("   " or stem).strip()` evaluated to `""`), and `ip_lifecycle` records.
- **Permanent cure**: Strip every string in `mode="before"` Pydantic validators (or shared `field_validation.py` helpers) BEFORE length/meaningful-text validation, and trim in frontend validators before enabling submit or sending payloads.

### 3. Raw `ZodError` JSON Arrays Leaked Directly into User Alerts (`BUG-022`, `023`, `024`)
- **What went wrong**: `apps/web/lib/api/ip-patents.ts` called Zod `.parse()` inside API mutation functions without field-level validation beforehand, and `apiErrorMessage` (`apps/web/lib/api/config.ts`) rendered raw `ZodError.message` JSON (`[{"code":"too_small",...}]`) verbatim into `<p role="alert">` whenever users entered whitespace, trailing newlines in address lines, lowercase country codes, or inverted dates.
- **Permanent cure**: Detect and format `ZodError` cleanly into human-readable messages inside `apiErrorMessage`, trim/normalize inputs (strip blank address lines, auto-uppercase 2-letter jurisdiction/country codes), and validate inline beside every Patent form field before submitting.

### 4. Read-Only UI Ignored Persisted Child Collections & Unkeyed Sub-Cards Leaked State (`BUG-019` + sibling IP Overview cards)
- **What went wrong**: The backend already persisted and serialized every incident's `summary`, `severity`, `defect_scope`, `containment`, `impacts`, `actions`, `notification_decisions`, `kill_switches`, and resolution fields. Yet `IncidentCard` rendered only 4 count badges, left `selected.actions` completely unused in JSX, never reset form inputs when switching incidents, hid all details on terminal incidents, and mounted without `key={docket.id}` (same keyless bug on `LifecycleCard`, `TitleCard`, `ObligationCard`, `CoverageCard`, `CostCard`).
- **Why tests missed it**: `apps/web/app/app/ip/page.test.tsx` only mounted 1 incident and asserted button existence — never creating 3 incidents, recording actions on each, and verifying clicking Incident 1 -> 2 -> 3 switches the displayed saved details and actions.
- **Permanent cure**: Render selectable incident items + full persisted details & saved lists (`Actions`, `Affected records`, `Recipient decisions`, `Automation stops`, `Resolution`), reset draft inputs on `selectedId` change, key all docket sub-cards by `key={docket.id}`, and assert 3-incident switching in unit + Playwright E2E suites.

### 5. Silent Disabled Buttons & Enabled Blank `<select>` Controls Without Guidance (`BUG-011`, `021`, `023`, `024`, `025`)
- **What went wrong**: `Button.tsx` applies `disabled:pointer-events-none`, so `"Preview rename and classification"` silently ignored clicks when `selectedIds.length === 0` (even when the user had just opened a document!) with zero helper text, zero count, and zero `"Select all"` control, while also allowing locked versions to be selected (causing 409) and retaining stale `bulkPreview` after selection changes. Similarly, `ApplicationForm`, `PatentParties`, and `PatentPriorities` rendered enabled empty `<select>` controls when no documents were linked yet (violating the `B4-ADJ-22` pattern already implemented in `PatentProsecutionWorkspace` and `PatentProceedingsWorkspace`).
- **Permanent cure**: Never leave a disabled primary action without visible inline prerequisite copy; auto-select/target the opened editable document or checked rows in Bulk Classification, disable locked-version checkboxes, clear stale previews on selection/classification change, show `namePreview.warnings` and exact `aliasPreview.conflicts[]`, fix normalized intra-request alias 500 `IntegrityError` + 160-char cap, and apply the `B4-ADJ-22` disabled + `aria-describedby` + `"Open documents"` pattern across `PatentApplicationWorkspace`, `PatentParties`, and `PatentPriorities` (plus merge family + application documents when editing an application).

### 6. Precondition Ordering Created Permanently Undismissable Zombie Candidates (`BUG-009`)
- **What went wrong**: `review_ip_evidence_candidate` ran `if not _candidate_source_still_linked(...): raise 409` BEFORE checking `if payload.action == "reject":`. Because `matter_document_removal.py` intentionally leaves `IpEvidenceCandidate` rows behind when a Matter attachment is removed, every orphaned candidate threw 409 on **both** Accept and Reject — permanently trapping it in the UI. Meanwhile, all 4 sibling candidate reviewers (calendar, drive, email, gmail) checked `reject` first.
- **Permanent cure**: Branch on `reject` BEFORE asserting live upstream source linkage, expose batch-computed `source_still_linked` on `IpEvidenceCandidateRecord`, and disable `Accept and link` (with a clear `"Source unlinked"` badge) while keeping `Reject` enabled in `EvidenceCard`.

### 7. Custom Dropdown `onBlur` / `preventDefault` Broke Native Scrollbar Dragging Inside `<main tabIndex={-1}>` (`BUG-005` + `WorkspaceSearch.tsx`)
- **What went wrong**: `NiceClassPicker` closed on container `onBlur` whenever `!currentTarget.contains(relatedTarget)`. Clicking the native scrollbar of `<ul role="listbox">` produced `relatedTarget === null` in isolated jsdom tests — **and even worse, in real Chromium inside `AppShell`'s skip-link landmark `<main id="main" tabIndex={-1}>`, clicking a native scrollbar moved focus to `<main>` so `relatedTarget` was `<main>` (non-null and outside `containerRef`)!** That live-browser interaction would have reopened `BUG-005` immediately if we had relied only on jsdom unit tests. Product-wide inspection also caught the exact sibling bug in `WorkspaceSearch.tsx`, which put `onMouseDown={(e) => e.preventDefault()}` directly on its scrollable results container.
- **Permanent cure**: Give custom scrollable popup containers (`<ul role="listbox">` / results panel) `tabIndex={-1}` + `focus:outline-none` so scrollbar focus stays inside `containerRef`, guard container `onBlur` with an active `pointerInsideRef` flag (`onPointerDownCapture` cleared on `window` `pointerup`/`pointercancel`) plus `relatedTarget !== null && !currentTarget.contains(relatedTarget)`, close via `document` `pointerdown` outside `containerRef` and `Escape` on the container, never attach `onMouseDown={preventDefault}` to a scrollable container, and test BOTH jsdom inside `<main tabIndex={-1}>` and live Chromium Playwright scrollbar dragging!

### 8. Marketing `<Logo />` Mounted Inside Authenticated App Shell (`BUG-012` + `NativeSignIn.tsx`)
- **What went wrong**: `Sidebar.tsx` (used in both desktop sidebar and mobile `Topbar` drawer) and `NativeSignIn.tsx` mounted marketing `<Logo />` with hardcoded `<Link href="/">`, kicking signed-in users out of `/app` to the public homepage when they clicked the header brand mark.
- **Permanent cure**: Add `interactive?: boolean` (default `true`) to `Logo.tsx`, rendering a non-navigating `<div>` when `interactive={false}` in `Sidebar.tsx` and `NativeSignIn.tsx`, while keeping `interactive={true}` on marketing/demo pages.

### 9. Backend Features Built Without Closing the Frontend UX Loop (`BUG-001`, `002`, `003`, `008`, `010`, `016`, `017`, `018`, `020`)
- **What went wrong**:
  - `create_manual_trademark_application` passed `primary_identifier=None` and skipped duplicate checks for unnumbered/pre-filing dockets (`BUG-001`); `create_patent_family` skipped duplicate checks (`BUG-022`).
  - `GET /api/ip/dockets?query=` existed without a Portfolio search input (`BUG-002`) and only exact-matched `IpIdentifier.normalized_value`.
  - `PortfolioDateEditor` + `update_portfolio_dates` omitted cross-field `renewal_due_date >= application_date` validation across full and partial updates (`BUG-003`).
  - `IpFilingRecord` used free-text Evidence despite `fetchIpDocumentsForDocket` existing, omitted reference/future-date/fee-chain checks, hid time-of-day, and had no append-only Edit (pencil) correction workflow (`BUG-008`).
  - `HearingWorkflowCard` unconditionally rendered `"Virtual hearing link"` for `physical` mode (`BUG-010`).
  - `IpDeadlineGovernanceCard` omitted the repo's `.scrollbar-none` bounded-scroll pattern on `Calendar versions` and `Rule versions` (`BUG-016`).
  - `/app/ip/portfolio/imports` hid dual `.xlsx`/`.csv` backend support behind one combined picker (`BUG-017`).
  - `/app/ip/portfolio` discarded `job.id` on `Queue export` and never auto-downloaded completed exports (`BUG-018`).
  - `IpAccessWorkspace` lacked an Edit (pencil) action (`update_grant`) while preserving preview -> HMAC token -> step-up MFA -> audit trail, and Matter `add_access_grant` skipped audit logging on updates (`BUG-020`).
- **Permanent cure**: Completed every backend + frontend loop end-to-end (including append-only `ip_filing_transaction_corrections` preserving the immutable `ip_filing_transactions` DB triggers, `update_grant` preserving live-role/anti-lockout/MFA invariants, and full Playwright verification against both local Docker and live production).
