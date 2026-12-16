# Brutal Root-Cause Analysis & Permanent Learnings — `CaseOps_Bug_List_Aishwarya16Dec2026.xlsx` (`BUG-01`–`BUG-12`)

**Date:** 2026-12-16
**Source workbook:** `CaseOps_Bug_List_Aishwarya16Dec2026.xlsx` (12 items: `BUG-01` through `BUG-12`)
**Branch / Release scope:** `fix/aishwarya-16dec2026-bugs`

---

## 1. Honest Classification Matrix (Defects vs. Enhancements vs. Design Policy vs. Data/External Boundaries)

| Classification | Items | Summary |
|---|---|---|
| **Confirmed Software Defects (Fixed)** | `BUG-01` (detection + title hygiene), `BUG-02`, `BUG-04`, `BUG-05`, `BUG-06`, `BUG-07`, `BUG-09` (+ Inbound Email sibling), `BUG-10`, `BUG-11` (visibility + manual-lock gaps) | Every defect was reproduced directly against live production data or code before editing. All 6 Research defects (`BUG-01`, `BUG-02`, `BUG-04`–`BUG-07`), Mailbox sorting (`BUG-09`), Mailbox Gmail attachmentId rotation (`BUG-10`), and Case Tracking scheduled-poll gaps (`BUG-11`) were confirmed and repaired end-to-end. |
| **Valid Product / UX Enhancements (Implemented)** | `BUG-08`, `BUG-12` | Dedicated `Active matters` / `Disposed matters` tabs backed by server-side `exclude_status=disposed` and `status=disposed` (`BUG-08`); generalized template-agnostic repeated-entity & field synchronization engine across ALL Drafting Templates (including IP Pleadings) and subsequent revisions (`BUG-12`). |
| **Design-System Policy Conflict (Honest Decline Pending Owner Decision)** | `BUG-03` | Blanket Strict Title Case across every heading, module, button, and label conflicts with CaseOps's locked Smart Sentence Case design standard (`docs/STRICT_BUG_TASKLIST_2026-04-22.md`, `display-labels.ts`, 5,000+ locked test assertions, and two frozen production journeys). Declined blanket reversal without explicit product-owner sign-off; offered a dedicated owner-approved migration PR if the policy is formally overturned. |
| **Persisted Corpus & External Provider Boundaries (Disclosed Honestly)** | `BUG-01` (historical S3 PDFs with `original_file_retained=False`), `BUG-04` (unindexed historical AIR/SCC 1973 reporter texts), `BUG-11` (paid eCourts scheduled window `18:00–20:00 IST` & `test-legal` paid-provider exclusion) | App code now flags/demotes legacy Devanagari ToUnicode font-swap corruption without mutating legal text, rejects anachronistic citation-graph edges (2012/2015 citing cases for 1973 citations), strips eCourts watermarks, and enforces Unicode script verification — while honestly disclosing that historical PDFs ingested without retained source binaries require offline upstream re-ingestion, and live eCourts scheduled polls execute on the cost-controlled daily `18:00–20:00 IST` window for non-test tenants. |

---

## 2. Brutal Self-Critique: Where Engineering Went Wrong (Why 15 Dec Fixes Reopened on 16 Dec)

### Pattern 1 — Fixing Only the Visible Symptom Instead of Inspecting Actual Persisted Prod Bytes (`BUG-01`, `BUG-05`, `BUG-06`)
- **What went wrong:**
  - On 15 Dec we detected `(cid:N)` and `[Devanagari][ASCII][Devanagari]` corruption, assuming all Marathi/Hindi OCR failures looked like `(cid:30)`. In reality, e-SCR Marathi PDFs (`2022_16_565_592_MAR.pdf`) have broken `ToUnicode` font tables that emit **valid-looking Devanagari codepoints** with impossible Unicode sequences (`के िेल्या` leading matra, `त्ांच्य` halant+matra, `मृू` double matra) and KrutiDev/Shree-Dev glyph swaps (`लदवाणी`, `न्यायलनणणय`, `परकामय धलिखलिखित`, `अधिधनयम`), plus Marathi translation-banner titles (`( इंग्रजीमध्ये टंकलिखित के िेल्या न्यायलनणणयाचा मराठी अनुवाद )`). None of those tripped our 15 Dec detector.
  - On 15 Dec we guarded Party Mode against `[1992] Supp. 3 SCC` titles, yet missed real prod rows with **OCR-mangled brackets** (`[19921 Supp. 3 SCC 210,`), **trailing commas**, and **lowercase prose lead-ins** (`already been concluded by the decision in Bachan Singh v. State of·Punjab,`), letting `G.S.I.C. Karmachari Union` leak for `Indra Sawhney` and `Deena @ Deen Dayal` leak for `Bachan Singh`.
  - On 15 Dec our Madras High Court caption extractor expected normal spaces/newlines around `Versus`, completely missing Madras HC PDFs whose text layer squashes tokens together (`T.RAJAC.M.A. No.125 of 2016...Appellant/RespondentVersusP. Ganapathi`), and never stripped repeated `https://hcservices.ecourts.gov.in/hcservices/` browser-print header/footer watermarks from snippets or viewer pages.
- **Permanent rule:** Never certify a text-hygiene or title-recovery fix using only clean synthetic fixtures. Pull the exact failing rows from live search/viewer APIs, inspect their exact Unicode codepoints and line breaks, and embed those **verbatim** prod failure shapes (paired with clean negative controls like quoted Hindi `"परक्राम्य लिखत अधिनियम"`) into both Python and TypeScript unit tests.

### Pattern 2 — Trusting Unverified Citation Graph Edges & Collapsing Case-Type Prefixes (`BUG-04`)
- **What went wrong:**
  - `authority_citations.cited_authority_document_id` contained mis-resolved edges linking `AIR 1973 SC 1461` to `State of U.P. v. Sanjay Kumar` (`[2012] 7 S.C.R. 359`) and `(1973) 4 SCC 225` to `Common Cause` (`[2015] 5 S.C.R. 29`). Our 15 Dec lookup blindly returned whatever `cited_authority_document_id` pointed to — **without even checking whether a 2012/2015 judgment could possibly be a 1973 citation** — and hardcoded the misleading explanation `"exact citation metadata match"` alongside tokenized `"indexed passage match on 1973, 225, scc"`!
  - `_parse_citation_query` stripped the full case-type prefix down to `"crl"`, making `CRL.M.C. 1272/2017` and `W.P.(CRL) 1272/2017` collide onto the exact same key `12722017crl`.
- **Permanent rule:** Every citation-graph resolution must pass chronological & court plausibility checks (decision year and printed reporter year cannot be anachronistic relative to the queried citation year, and SC citations cannot resolve to non-SC courts). Case-number parsers must preserve the **complete canonical case-type family** (`crlmc` vs `wpcrl`, `cscomm` vs `csos`, etc.) and `_explain_authority_match` must derive its label from the verified match kind (`exact case-number match`, `exact citation metadata match`, `verified parallel citation resolution match`), never emitting tokenized passage noise in `exact_citation` mode.

### Pattern 3 — Prefix Sub-Section Collisions, Uncolocated Act+Section Matches, Shallow Snippet Windows, and Unverified Language Labels (`BUG-07`)
- **What went wrong:**
  - `_provision_boundary_regex` checked only `(?![0-9A-Za-z])`, so `-A`, `-B`, `(B)`, and ` B` passed right through — matching `Section 138-A` (Customs Act) for `Section 138` and `Section 13-B` / `13(B)` / `13 B` for `Section 13`!
  - `_document_matches_act_section` checked `"Hindu Marriage Act"` anywhere in the document and `"Section 13"` anywhere in the document, letting `Section 19 Hindu Marriage Act` + `Section 13 CPC` 20 paragraphs apart match `Hindu Marriage Act Section 13`.
  - `_load_matching_chunks_for_act_section` only loaded chunks `0..5`, so `Article 21` in chunk 8 showed chunk 0's `Article 32` snippet.
  - Language filtering trusted `AuthorityDocument.language` blindly even when upstream e-SCR files (`1999_2_431_437_GUJ.pdf` = 100% English; `2005_1_710_731_MAR.pdf` = 100% Gurmukhi Punjabi) had mislabeled filenames!
- **Permanent rule:** Pure numeric provision regexes must explicitly exclude hyphenated, parenthesized, and single-spaced alphabetic sub-sections (`138-A`, `13-B`, `13(B)`, `13 B`) while admitting numeric sub-clauses (`13(1)(ia)`); Act+Section queries require co-location proximity; snippet selection must perform bounded provision-chunk lookup + window centering; and language-specific queries must verify actual Unicode script presence (`\u0A80-\u0AFF` for Gujarati, `\u0900-\u097F` for Marathi/Hindi, etc.).

### Pattern 4 — Relying on Volatile Provider Tokens & Wrong Sort Timestamps in Mailbox (`BUG-09`, `BUG-10`)
- **What went wrong:**
  - `list_message_imports` (and sibling `list_inbound_email_events`) ordered by `updated_at.desc()`, so syncing, reviewing, or touching an older email promoted it above newly received emails instead of maintaining newest-first chronological `occurred_at` / `received_at` order.
  - **Root cause of `BUG-10`:** Gmail API rotates `body.attachmentId` across `messages.get` calls! `preview_message_import` hashed `attachmentId_1` as `attachment_key`, and when the user clicked Preview or Download, `fetch_mailbox_message_attachment_content` called `fetch_message_full()` again, got `attachmentId_2`, computed a different hash, failed lookup, and returned **HTTP 404**! Furthermore, `mailbox/page.tsx` omitted `allowDownload={false}` on `<PDFViewer>` (present on sibling `drive/page.tsx`), rendering a second broken unauthenticated Download link inside the PDF toolbar.
- **Permanent rule:** Never expose volatile third-party ephemeral IDs (`body.attachmentId`) as client cache/request keys; key mailbox attachments by stable MIME identity (`partId`, filename, content-type, size, ordinal), resolve fresh provider attachment IDs on demand with stale-token retry, always pass `allowDownload={false}` when a preview panel provides its own authenticated Download button, and always sort communication/inbox queues by domain event time (`COALESCE(occurred_at, created_at) DESC`, `received_at DESC`), never `updated_at`.

### Pattern 5 — Ephemeral Component State Dropping Search Criteria on Navigation (`BUG-02`)
- **What went wrong:** `ResearchPage` kept `forumLevel`, `courtName`, `documentType`, `actSection`, `language`, `includeShort`, `page`, and `searchCriteria` purely in React `useState` and passed a hardcoded `from="/app/research"` to `authorityViewerHref`. Clicking `View full judgment` and returning via either `"Back to research"` or browser Back wiped the entire form and results.
- **Permanent rule:** Commit every non-sensitive CaseOps corpus search filter & page to URL query parameters on submit/pagination, pass the full current research URL via allowlisted `viewerBackHref` (rejecting open-redirect keys like `next=` and never encoding paid-provider state), hydrate all controls on mount/back, and retain TanStack Query `staleTime` so Back navigation restores both form values and results immediately.

### Pattern 6 — Single-User Visibility Filter & Silent Manual-Lock Drop in Background System Polls (`BUG-11`)
- **What went wrong:** Scheduled `poll_tracked_cases` picked the oldest company membership (which could be a non-admin with restricted visibility) and called `apply_snapshot` with single-user `visible_matters_filter` — silently skipping restricted matters linked to that CNR! And when a matter had `next_hearing_manual_lock=True`, `apply_next_hearing_signal` silently discarded the authoritative eCourts update instead of creating a reviewable `MatterNextHearingSuggestion`.
- **Permanent rule:** Background system jobs operating on behalf of a tenant must prefer an active admin/partner actor, pass explicit `system_poll=True` to bypass single-user visibility truncation while preserving tenant + operational-matter fences, and turn authoritative eCourts updates on manually locked matters into reviewable pending suggestions rather than dropping them silently.

### Pattern 7 — Building Single-Entity, Single-Revision Hacks Instead of Generalized Engines (`BUG-12`, `BUG-08`)
- **What went wrong:** On 15 Dec we built `syncEditedClientNameInDraftBody` seeded ONLY with `matter.client_name`. As soon as a user edited an Opposing Party, Advocate Name, Matter Number, CNR Number, Court Name, Filing Date, or edited the Client Name a **second time** in Revision 2 -> Revision 3 (when the draft no longer matched `matter.client_name`), nothing synchronized. Similarly, Matters displayed Active and Disposed records in one flat table without a dedicated Disposed view.
- **Permanent rule:** Build reusable, template-agnostic abstractions (`draft-entity-sync.ts`) that combine explicit matter/workspace/manifest seeds with body-level structural discovery (`Label: Value`, markdown tables, cause-title/signature blocks, CNR/docket/email/phone/date patterns) and legal abbreviation matching (`Pvt. Ltd.` <-> `Private Limited`, `Adv.` <-> `Advocate`), wired across **every** draft editor (both Matter Drafts and IP Pleadings), while strictly guarding against ambiguity, unrelated similar names, and Master-record mutation.

---

## 3. Production Deployment & Live Verification Evidence (2026-12-16)

- **Merged PR:** `#809` (`fix/aishwarya-16dec2026-bugs` -> `main`), canonical merge SHA `830ac51c62e60f3ed6a92c16404cf1089f026509`.
- **Hosted CI & Security Gates:** All `16/16` required checks on `main` passed (`8/8` API pytest coverage shards, `16/16` Postgres + pgvector shards, `4/4` Playwright app suite shards covering `913` desktop + `98` mobile tests, Web, Windows Web, Web Docker builder, OpenAPI diff, Secret scan, License allow-list, npm/pip high+critical audits, CodeQL), plus `main` push `Security` run `49858176967` passed.
  - *Disclosed external non-required advisory:* `Installed mobile dependency audit` (not in `main` required checks) flags newly disclosed moderate upstream advisory `GHSA-rfgr-cjwv-66j6` (`semver >=7.0.0 <7.8.6`) inside pre-existing vendored `apps/mobile/vendor/npm-11.12.1-caseops-security.tgz`; kept separate from this bugfix release.
- **Autonomous Production Rollout:** Dispatched `.github/workflows/deploy-prod.yml` (run `49858663182`, `completed/success`) and verified exact live parity via `scripts/verify_deployed_release.py`:
  - `release_sha`: `830ac51c62e60f3ed6a92c16404cf1089f026509`
  - `api_revision`: `caseops-api-00579-npp` (`https://api.caseops.ai`)
  - `web_revision`: `caseops-web-00555-nvq` (`https://caseops.ai`)
- **Live Production Playwright E2E (`test-legal`, `0` retries):**
  - `tests/e2e/aishwarya-2026-12-16-bugs.spec.ts`: **3/3 PASSED** (`2.2m`) — covering Research `BUG-01`/`02`/`04`/`05`/`06`/`07`, Matters Active/Disposed tabs `BUG-08`, Mailbox `BUG-09`/`10`, Case Tracking `BUG-11`, and Drafting multi-entity sync across Affidavit + Legal Notice templates & Revision 1→2→3 plus mobile `393×851` `BUG-12`.
  - `tests/e2e/aishwarya-2026-12-15-bugs.spec.ts`: **3/3 PASSED** (`3.3m`) — confirming zero regressions on the 15 Dec 2026 release.
- **Live Production Read-Only API Spot-Checks:** Confirmed `0` anachronistic 1973 citation leaks (`AIR 1973 SC 1461`, `(1973) 4 SCC 225`), `1` exact `CRL.M.C. 1272/2017` match with zero `W.P.(CRL)` bleed, `0` `Indra Sawhney` / `Bachan Singh` poisoned-title leaks, `0` Madras HC `DATED:` / `hcservices.ecourts.gov.in` leaks, strict `Section 138` / `Hindu Marriage Act Section 13` boundaries, `0` English-in-Gujarati (`guj`) leaks, `0` unflagged Marathi OCR banner leaks, and `Case Tracking` `18:00–20:00 Asia/Kolkata` scheduled configuration (`test-legal` excluded as `configured_test_tenant`).
  - *Observed `test-legal` mailbox OAuth state:* `test-legal`'s legacy Gmail connection (`ramnrngupta@gmail.com`) last synced on `2026-11-29` and its OAuth token is expired (`live_content_loaded=false`, `attachment_count=0`); live rotating `attachmentId` retry and attachment preview/download are locked by automated backend (`test_aishwarya_16dec2026_bugs.py`, `test_bugs8_core_workflows_20261214.py`, `test_gmail_sync.py`) and Playwright suites.

