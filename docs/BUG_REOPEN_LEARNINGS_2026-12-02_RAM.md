# Ram workbook 2026-12-02: findings and why CaseOps bugs keep reopening

Workbook: `CaseOps_Bugs (lll).xlsx` (6 rows, reported by Ram on caseops.ai in
the test-legal workspace; the "Reported On" column reads 2026-02-02, a typo
for 2026-12-02). Branch `fix/bugs-lll-20261202` from `d0a8bd8ed`.
Every row was reconciled before triage: 6 data rows, IDs BUG-001..Bug-006,
6 screenshots mapped to rows 1-5 (row 6 had none).

## Row classification

| Row | Report | Class | Layer that misbehaved | PRD |
| --- | --- | --- | --- | --- |
| BUG-001 | OCR source and translation show `<table>`, `<tr>`, `<td>` | Valid bug | Sarvam returns tables as HTML inside JSON block text; stored raw, shown as escaped text, sent to translation as plain text, printed into the translated PDF | J04/M03, J16/M17 |
| BUG-002 | Research answer too narrow, empty space both sides | Valid bug, and a reopen caused by our own fix | `ReadingColumn` capped the answer at a centred 70ch while the question card above used the full width | J05/M04 |
| BUG-003 | Ask Workspace answers only from hearings, tasks, documents, statutes | Valid bug | The assistant's matter evidence was five hand-picked sources; none of the other twelve matter modules ever reached the model | J14/M14 |
| BUG-004 | Cause list Court/Item and Lawyer "Not available" for matter 9587 | Valid bug + valid enhancement (temporary edits) | Hearing rows hard-coded court and item to "Not available"; Lawyer read the matter owner while the overview shows the Responsible lawyer (a different column the web form writes) | J08/M08 |
| Bug-005 | No View option on invoices | Valid enhancement | Invoice rows offered only a PDF download | J11/M10 |
| Bug-006 | Delete does not work; Download gives a "JSX" file; only 8 conversations | Valid bug (three defects) | Server always refused delete (409) and the page never reset; Download saved the raw JSON API object; the list rendered `slice(0, 8)` of a 25-row page and ignored `has_more` | J14/M14 |

## What was wrong, brutally

1. **We reopened our own fix (BUG-002).** On 26 Nov the tester said the answer
   sat on the left with empty space on the right. We read that through the
   house typography rule (65-75ch measure) and centred a 70ch column. The
   tester's complaint was about unused width, so the "fix" moved the empty
   space to both sides. The regression test then pinned the wrong contract
   ("the column is centred in main"), so the defect was frozen in CI. A house
   style rule never outranks the tester's stated layout complaint; reconcile
   them (we now use the full width and keep prose readable with a sources
   rail) and turn the tester's own words ("use the width", "aligned") into the
   geometry the test asserts.
2. **We built consumers on the wrong field (BUG-004).** The PRD mapping said
   Lawyer = "matter assignee"; the code followed the PRD text, the web form
   writes `responsible_lawyer_membership_id`, and the overview labels the two
   "Matter owner" and "Responsible lawyer". Court/Item was hard-coded to "Not
   available" on every hearing row on the theory that only imported court
   lists know it, although the matter records the court number. No test ever
   filled `court_forum_number` or a responsible lawyer, and the web test mocked
   the API with ready-made values, so nothing could fail. Every printed column
   must name the screen field the user fills, and the fixture must fill that
   same field through the same form.
3. **We shipped buttons whose server always refuses (Bug-006 delete).** A
   deliberate fail-closed governance boundary (no destructive deletion before
   the legal-hold workflow) was exposed as a normal Delete button that could
   only ever fail, with the error printed under the Ask box, and with no reset
   even on success. The governance rule was right; the product contract was
   never designed for the user. A user-facing control must succeed for the
   user or not be offered. We now delete from the user's workspace and destroy
   nothing.
4. **We exposed an integration format as a user download (Bug-006 download).**
   The Download button saved the versioned JSON export (schema version, hashes,
   token counts). A user download must be a readable document; machine formats
   stay behind an explicit "JSON"/API option.
5. **We repeated a known class (Bug-006 list cap).** "Lists must page to the
   end or state their cap with a server total" has been a rule since 25 Nov,
   yet `slice(0, 8)` survived because the rule had no mechanical guard and the
   fixtures held at most two sessions. A sweep found the same silent cap in
   other lists. Rules that can be checked statically must be enforced by a
   test, not by memory.
6. **Cross-module features silently fell behind new modules (BUG-003).** The
   assistant was built against five record types. Timeline, notices, drafts,
   recommendations, research, strategy, predictive intelligence, intelligence
   review, knowledge graph, communications, billing and audit all shipped later
   with no step that registered them with the assistant. A consumer that claims
   "the matter" must be checked against the inventory of matter modules by a
   test that fails when a new module is neither a source nor an explicit,
   reasoned exclusion.
7. **We shaped provider fakes from our own reading (BUG-001).** The Sarvam
   fake and emulator returned plain paragraph blocks; the real provider returns
   HTML tables. Fixtures must reproduce the provider's documented output,
   including tables and markup, and a read-path normaliser must clean data
   already stored by the defective version (re-running paid OCR is not a fix).
8. **Downloads were hand-built in 17 places.** Some never attached the anchor,
   some revoked the object URL in the same tick, some fell back to a name
   without an extension. One helper (`apps/web/lib/download.ts`) and a source
   audit now own this.

## Prevention rules (user-visible invariants and the test that proves each)

- "The answer uses the width the question card uses, at every desktop width
  and zoom, and prose stays readable": `tests/e2e/research-answer-layout-2026-11-26.spec.ts`
  (rewritten geometry), `components/ui/ReadingColumn.test.tsx`.
- "A cause list prints the court number and the lawyer the matter overview
  shows, and an edit for one list never changes the matter":
  `apps/api/tests/test_cause_list_matter_fields_20261202.py`,
  `tests/e2e/ram-2026-12-02-cause-list.spec.ts`.
- "Delete removes my conversation and resets the page; nothing is destroyed":
  `apps/api/tests/test_workspace_assistant_conversations_20261202.py`,
  `tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts`.
- "Download gives me a document I can open": same files, plus the
  `download.ts` audit.
- "Every conversation I have is reachable": same files.
- "An invoice can be viewed before it is downloaded, on desktop and phone":
  `tests/e2e/ram-2026-12-02-invoice-view.spec.ts`.
- "Ask Workspace answers from every module of the matter I may open":
  `apps/api/tests/test_workspace_assistant_matter_modules_20261202.py`,
  `tests/e2e/ram-2026-12-02-ask-workspace-modules.spec.ts`.
- "OCR and translation never show markup; tables stay tables, including in a
  translation finished before the fix": `apps/api/tests/test_ocr_markup_20261202.py`,
  `test_document_renditions_tables_20261202.py`,
  `test_document_renditions_legacy_pdf_20261202.py`, renditions
  `page.tables.test.tsx`, `tests/e2e/ram-2026-12-02-ocr-tables.spec.ts`.
- "No download is hand-built and every saved file has a real extension":
  `apps/web/lib/download-audit.test.ts` (16 offenders on the base commit),
  `lib/download.test.ts`, `lib/download-extension.test.ts`.
- "No list is cut short without saying so": `apps/web/lib/list-cap-audit.test.ts`
  (35 offenders on the base commit) and the per-page `*.list-caps.test.tsx`.
- "A new matter tab cannot ship without being an assistant source or a
  reasoned exclusion": `test_every_matter_tab_has_an_assistant_source_or_a_reviewed_exclusion`.

## The review round

An independent review of the integrated branch found 6 major and 9 minor
defects that every agent's green tests had missed, including one regression I
introduced (raising the scope-search per-type cap let 21 matching clients hide
every matching matter), two cause-list edit bugs (a second edit dropped the
first; a filter change dropped edits while the stale preview still showed
them), a compliance fallback that could assign work to a lawyer an ethical wall
had shut out, and a re-check that refused answers after an unrelated module
changed during the paid model call. All were fixed with tests that fail on the
pre-review code. Lesson: the parallel lanes each proved their own path; only a
reviewer reading the integrated diff against the tester's words found the
seams. The independent review is mandatory before release, not optional.

## What CI caught after the review

The Bug-005 View button broke an older layout spec: Playwright role names
match substrings, so `{ name: "Invoice" }` on the SaaS invoice row also matched
"View invoice <number>". Local Docker acceptance ran only the new specs, so
only PR CI saw it. Rule: when a page gains a control, run every e2e spec that
opens that route, and treat an existing name locator that is a substring of
the new control's accessible name as a collision.

## Production result

Released as `ce718f420` (PR #714). Exact-release prod-verify `47152949606`
passed as the test-legal tester: ram-dec02 desktop 6/6 and mobile 1/1, and the
rewritten BUG-002 layout spec 2/2 (desktop zoom matrix and phone), none
skipped. All six rows are Properly fixed. BUG-001 keeps an owner-only check: a
new paid OCR & Translate and the translated PDF download are proven against the
offline provider double only.

## What the release taught

1. **A silent waiter cost 90 minutes.** The background loop that waited for
   Security and the full CI dispatch hid `gh` errors and exited only on known
   states. Both runs went green and nothing fired; peers holding their merges
   noticed first. A waiter must print every unknown or empty state, keep
   stderr and carry a deadline.
2. **Host memory starved the deploy's control plane.** Deploy attempts 1 and 2
   stopped with "gcloud control-plane deadline exceeded" while peer test runs
   left 0.4 GB free and `gcloud` CLI start-up took 54-86 s. Attempt 1 had
   already routed traffic and enabled only document admission, so court and AI
   admission and four cadences stayed off until attempt 3, which passed with
   the unchanged script once memory was freed (21 GB free, `gcloud run jobs
   describe` 10.7 s). Before a deploy, check free memory and time one
   `gcloud` call; ask peers to pause heavy runs for the gcloud phases.

Verdicts and evidence are recorded in `docs/STRICT_BUG_TASKLIST_2026-04-22.md`,
`docs/runbooks/release-signoff-2026-12-03-ce718f4.md` and the fix summary
workbook beside the tester's workbook.
