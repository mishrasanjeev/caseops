---
name: bug-fixing
description: Use this skill for any CaseOps bug triage, verification, reopen analysis, or review of another agent's bug-fix claim. Enforces fail-closed bug handling: reproduce, root cause, adjacent-path audit, regression coverage, strongest verification, and honest verdicts.
---

# Bug Fixing

This skill is mandatory for all CaseOps bug triage, bug fixing, verification,
reopen analysis, and reviews of another agent's claim that a bug is fixed.

## Allowed verdicts

- Properly fixed
- Partially fixed
- Not fixed
- Inconclusive

Use exactly one verdict per bug. If verification is blocked or incomplete, do
not upgrade the verdict.

## Fail-Closed Rules

- Never call a bug fixed without proof on the user-visible workflow.
- Better copy, redirects, or cleaner errors are not "Properly fixed" if the
  workflow still fails or still invites failure.
- If only the read path is fixed but create, update, parse, or mutation paths
  still drift, the bug is only partially fixed.
- Desktop-only verification is insufficient for a mobile or responsive bug.
- Reopened bugs require fresh end-user verification before closure.
- If the environment blocks the strongest verification, say so explicitly and
  lower confidence.

## Mandatory Workflow

1. Parse the reported bug precisely.
2. Reproduce it with a test or a concrete verification step.
3. Identify the root cause, not just the visible symptom.
4. Audit adjacent paths that can fail the same way.
5. Implement the smallest complete fix.
6. Add regression coverage for the original bug and the highest-risk adjacent
   path.
7. Run the strongest practical verification.
8. Classify the outcome honestly using the allowed verdicts.

## Adjacent-Path Audit Requirements

- Schema, enum, or status bugs:
  - inspect backend schema
  - inspect frontend schema
  - inspect endpoint typings
  - inspect create and update forms
  - inspect read-path parsing and fixtures
- Workflow gating bugs:
  - remove or disable impossible actions before submit, not only after failure
- AI or provider failure bugs:
  - check happy path
  - check timeout, empty response, unsupported capability, and fallback behavior
  - confirm the user-visible error remains actionable
- Mobile or responsive bugs:
  - verify on an actual mobile viewport, not desktop only
- Bulk, import, or migration bugs:
  - diff the bulk path against the interactive path that writes the same object
  - prove the bulk path accepts everything the interactive path accepts
  - check any generated template/dropdown against the validator that reads it

- Catalog-backed selector bugs:
  - assert the complete user-facing invariant, not only seeded examples
  - provide a fail-open path when catalog completeness can block workflow completion
  - audit every consumer of the shared selector or catalog endpoint
  - inspect defaulting and hydration effects that can overwrite a fallback selection
## Forbidden Closure Patterns

- "Fixed" because the copy improved.
- "Fixed" because the route redirects somewhere else.
- "Fixed" because the backend now explains the failure better, but the UI still
  invites the invalid action.
- "Fixed" after checking only one path while related read, write, or parse
  paths still drift.
- "Fixed" on desktop only for a mobile or responsive issue.
- "Fixed" without rerunning the strongest practical regression.
- "Fixed" before a Playwright probe (or equivalent end-user-visible workflow
  run) on the **deployed production surface** PASSES with real credentials.

## Brutal Honest Testing — No Manual QA Dependence (added 2026-04-26 PM)

**This rule binds every CaseOps bug fix, feature ship, refactor, and
release sign-off. It is non-negotiable.**

The repo MUST NOT depend on a human (Ram, Hari, Mishra, anyone) clicking
through a workflow to discover whether it's broken. Every shipped change
needs automated end-user-visible proof against the **deployed
production surface**, written by the agent that shipped the change,
committed to `tests/e2e/`, and runnable on demand.

### What "brutal honest testing" means

1. **End-user verification, not developer-internal verification.** A
   curl that returns 422 in 83 seconds is NOT "fixed" if a lawyer in
   the UI sees a broken page. Type-checks, vitest with mocked wrappers,
   build success, deploy-script exit 0, job-log "updated=N" lines —
   none of these are end-user proof. They are necessary but not
   sufficient.

2. **Per-deliverable verdict honesty.** Every bug-fix verdict in any
   deliverable (spreadsheet, status update, commit message, memory
   entry, release sign-off, hand-off to user) MUST be paired with the
   exact proof artifact that satisfied the verdict. Allowed phrasing:
   "Properly fixed (tests/e2e/X.spec.ts:Y PASSED on commit SHA Z)".
   Forbidden phrasing: "Properly fixed", "Looks good", "Should work
   now", "Tests pass" without naming WHICH tests against WHICH
   environment.

3. **Skipped is not verified.** A test that `test.skip()`s due to
   capability gates, missing tenant data, or environment block is at
   most `Inconclusive`. Document the skip reason and lower confidence
   IN THE DELIVERABLE. Do not silently upgrade.

4. **Sister-test attribution.** When a base-primitive fix is verified
   on a sister surface but not the originally-reported one, the verdict
   names the sister surface explicitly: "Properly fixed at the base
   primitive (verified via tests/e2e/X.spec.ts:sister-test-Y)". Do not
   imply the original surface itself was probed.

5. **No "done by user" sign-off.** It is forbidden to write "user can
   verify in UI" or "should work — please confirm" as the closure.
   The agent that shipped the change is responsible for proving it
   works before the deliverable goes to the user. If the agent cannot
   prove it (capability-blocked, env-blocked, provider-blocked), the
   verdict is `Inconclusive` and the deliverable says so.

### Mandatory pre-deliverable checklist

Before any deliverable goes to the user with a "fixed" claim, the
agent MUST be able to answer YES to all of these:

- [ ] Is there a Playwright spec in `tests/e2e/` that exercises the
      reported workflow on the deployed surface, signed in as the
      reporting tester in the tester's own tenant and role?
- [ ] Did the journey start from records it created through the UI with
      fresh identifiers, not an API-built fixture, another tenant, a
      locally enabled flag, or a shared record that later runs change?
- [ ] Did production execute every assertion the verdict relies on? A
      `test.skip`, a `[local-only]` exclusion, an `if` that guards
      assertions, or a crawl that stops before the control is a skip.
- [ ] For a document or PDF, was every page rasterized and its text
      contrast, page count and required fields asserted? A file name,
      `%PDF`, checksum or extracted text is not legibility proof.
- [ ] Does every empty state or disabled control in the fix lead, in the
      same journey, to a usable selection for the tester's role?
- [ ] Do picker options come from the write validator's own predicate,
      with a test for a record whose state changed after it was offered?
- [ ] Does every list the picker or check reads page to the end or state
      its cap with a server total, proven across two page boundaries with
      a one-page reader shown to fail?
- [ ] Did no fixture create the catalogue or configuration the journey
      tests, and did the production spec leave shared tester
      configuration unchanged and create only records it can retire, or
      ones covered by an owner-recorded residue exception?
- [ ] Has an independent adversarial review of the diff and spec reported
      no blocking or major finding?
- [ ] Did that spec PASS on the deployed commit SHA?
- [ ] Is the spec committed (not one-shot manual)?
- [ ] If the spec skipped, is the verdict downgraded to `Inconclusive`
      with the skip reason recorded?
- [ ] Is the verdict in the deliverable paired with the exact proof
      artifact (spec path + line + commit)?

If any answer is NO, the verdict is at most `Inconclusive`.

### What about new features (not bug fixes)?

The same rule binds new feature work. A shipped feature without a
prod-Playwright spec exercising the user-visible workflow is at most
`Inconclusive`, never `Done`. The feature flag, the migration, the
backend route, the frontend page — all four can be green individually
while the user-visible workflow is broken at an integration seam.

### What about backend-only / job-log-passing changes?

Backend job changes (seed jobs, migrations, ingest scripts) often
"prove themselves" via job logs (`updated=N`, exit 0). That's
necessary but NOT sufficient. The test:

- Does the change have a user-facing payoff? (e.g., seed-statutes →
  lawyers see hand-curated section text)
- If YES, the user-facing payoff MUST be probed in prod. Otherwise the
  verdict is `Inconclusive` for the user-facing payoff, even if the
  backend job ran cleanly.

### Anchor incident (2026-04-26 PM)

I shipped 7+ bug fixes today and the statute-completeness loop, then
told the user "all done". The user replied: "Have you done honestly
brutal testing?" Brutal audit:
- 3 bugs Playwright-verified on prod (PASSED): BUG-017, BUG-020, BUG-022
- 1 bug verified via sister-primitive only: BUG-018 (skipped on Ram's tenant)
- 1 bug verified by curl-not-504: BUG-015 (no end-user workflow probe)
- 3 bugs vitest-mocks-only: BUG-016, BUG-019, BUG-021
- 1 backend loop verified by job-log only: statute completeness
- 0 of these were paired with the exact proof artifact in the original
  deliverable

This rule exists because that pattern is unacceptable.

## Playwright-on-Prod Verification Rule (added 2026-04-26)

**Mandatory before marking any bug "Properly fixed" in any deliverable**
(spreadsheet, status update, commit message, memory entry, release sign-off):

1. Write a Playwright spec under `tests/e2e/` that reproduces the original
   user-visible workflow against the **deployed** caseops.ai / api.caseops.ai
   surface, signed in as the reporting user in that user's own tenant and
   role. A substitute or representative test account is not acceptance for
   a tester-reported bug.
2. Run it with the deployed commit SHA. Local-only or mocked-wrapper green
   tests do NOT satisfy this rule — they prove the fix COMPILES, not that
   it works for the user.
3. The probe MUST be committed to `tests/e2e/` so it's repeatable on the
   next reopen. One-shot manual probes are not regression coverage.
4. If the Playwright run **skips** (capability gate, missing tenant data,
   environment block) the verdict is at most `Inconclusive`, never
   `Properly fixed`. Document WHY it skipped in the deliverable.
5. If a fix lives at a base primitive shared across multiple surfaces
   (e.g., `DialogContent`) and a sister-test on a related surface PASSES,
   the verdict can be `Properly fixed at the base primitive (sister-test
   verifies)` for the un-probable surface — but the sister-test must be
   named explicitly in the verdict.
6. Code-level reasoning, TypeScript compile-success, vitest-with-mocks,
   and deploy-script-success are NOT proof. They're necessary but not
   sufficient.

Examples of canonical prod-Playwright specs:

- `tests/e2e/ram-batch-2026-04-26-prod.spec.ts` — sign in as reporting
  user, navigate to the affected page, exercise the broken workflow,
  assert the fix.
- `playwright.prod-ram.config.ts` — standalone Playwright config that
  points at the prod surface (no local webServer pre-flight) and uses a
  single chromium project. Mirror this pattern for new prod-verification
  specs.

## CaseOps Release Gate

- Keep `docs/STRICT_BUG_TASKLIST_2026-04-22.md` current for any Hari or Ram bug,
  reopen, or adjacent defect discovered from the same audit.
- If the audit exposes a broader platform, security, or scale-hardening gap,
  also update `docs/STRICT_ENTERPRISE_GAP_TASKLIST.md`.
- No agent may claim "all bugs fixed" until stop-ship items are properly fixed,
  schema drift is closed on both read and write paths, and mobile bugs have
  mobile proof.

## Operational Verification Hygiene

Use this section for release sign-off, reopen analysis after deployment, and any
claim that production now proves the fixes.

- Treat this as verification hardening, not bug reopening, unless the checks
  uncover a new real defect.
- Prove the deployed build identity when possible. Prefer an API or web build
  fingerprint that exposes commit SHA, build time, and environment.
- If commit identity cannot be proven from the deployed surface, say that
  explicitly. Do not silently upgrade confidence.
- Make verification deterministic. Use the strongest repeatable local or CI
  path, and route temp/cache artifacts into writable locations instead of
  accepting flaky permission failures as "good enough."
- Payment or provider-dependent workflows need a real verification path. A
  skipped E2E is only acceptable if there is an automated fallback or a clearly
  documented manual check with equivalent confidence.
- Use `scripts/verify-release.sh` or `scripts/verify-release.ps1` to gather
  canonical release evidence when the repo workflow fits. For manual or partial
  checks, start from `docs/runbooks/release-signoff-template.md`.
- Record release evidence durably: target commit, environment URLs, commands
  run, results, skipped checks, and explicit caveats.

## Release Verdicts

Use one of these for release sign-off:

- GO
- GO with caveat
- NO-GO

Fail closed:

- If the intended deployed commit cannot be proven and no approved fallback
  exists, do not issue a clean `GO`.
- If a required smoke test is skipped without equivalent fallback evidence, do
  not issue a clean `GO`.
- If the environment is too broken to run the strongest practical verification,
  lower confidence and downgrade the release verdict.

## Permanent Lifecycle And Feature-Boundary Rules (added 2026-07-15)

These rules were added after the July 15 Ram workbook showed that a reload-only
status test and a matter-scoped substitute can both stay green while the user's
actual contract remains broken.

### Do not silently narrow an acceptance contract

- Classify the workbook row against its exact nouns and boundaries before
  touching code. `Global`, `standalone`, `main navigation`, `independent`,
  `unlinked`, and `one or more matters` are acceptance criteria, not optional
  wording.
- A scoped subset is not a fix for the broader contract. A matter Notices tab
  does not satisfy a standalone company Notice Management module, even if its
  upload workflow is otherwise complete.
- Regression proof must exercise every boundary-changing word in the report.
  For a global optional-link feature, that means at least: create with zero
  links, link multiple records, find it from main navigation, search/filter it,
  assign it, and track both received and sent variants.

### Policy changes must retire the old invariant everywhere

- Distinguish a regression from a deliberate policy change. Record the old
  contract, the new effective contract, and the date/scope of supersession;
  do not call intentional old behavior a code defect.
- A workflow described as optional or nonblocking must be nonblocking at every
  entry point. Remove the server denial, client precondition, recovery copy,
  exact-error tests, lifecycle assumptions, public documentation, and helper
  fixtures that silently preserve the old mandatory gate.
- Prove optionality against the states most likely to retain hidden blocking:
  no record, pending, conflicted, waived/cleared, stale party scope, and a
  pre-reopen result. Separately prove that users can still run, review, and
  resolve the optional workflow.
- Historical learning documents remain history. Add an explicit supersession
  annotation and link to the new contract instead of rewriting old acceptance
  evidence as though it never existed.
- A local green test cannot close a policy change. The committed production
  Playwright spec must pass on the deployed build identity before the verdict
  becomes `Properly fixed`.

### Terminal lifecycle changes require a state machine, not a dropdown

- Maintain one explicit transition matrix. Generic metadata PATCH routes must
  not dispose, reopen, archive, restore, or mutate any terminal record.
- Every lifecycle write must compare both the observed source status and a
  concurrency token (`updated_at`, version, or ETag). A stale browser tab must
  receive `409` and must never replay an old status during an unrelated edit.
- Terminal actions require the dedicated capability, a meaningful reason, an
  audit/activity event, and an explicit confirmation surface. Reopen must return
  to a safe non-operational stage (normally Intake), never directly to Active.
- Do not keep two independently patchable lifecycle sources such as `status`
  and `is_active`. Derive or update them together inside the transition service
  and enforce the invariant in tests and, where practical, the database.
- Frontends send only dirty fields plus the concurrency token. Terminal status
  is not an option in a generic status select or record editor.
- Disposal is a product-wide operational boundary. Audit tasks, deadlines,
  hearings, reminders, calendar/today feeds, provider sync, court tracking,
  imports, workers, queued jobs, and webhook consumers. They must cancel, hide,
  or reject work for disposed matters and must not write operational state after
  disposal.
- Define operational state once and fail closed on both lifecycle status and
  the derived activity flag. Access authorization is not an operational-state
  check. Portal, integration, AI/provider, metadata, bulk, assignment, and
  linked-record writers must all call the shared fresh-parent guard.
- Upgrade-time cleanup is not enough by itself. Neutralize legacy operational
  children during migration and defensively repeat neutralization under the
  parent lock immediately before reopening a terminal row. Durable-tombstone
  any already-synced external calendar artifact tied to those children.
- Prior conflict clearance is not current evidence after a disposed matter is
  reopened. Preserve it as historical/stale evidence, but under the effective
  2026-07-22 policy neither that stale result nor the absence of a fresh check
  may block a transition to Active. A fresh check is required only before the
  product or user describes the matter as currently conflict-cleared.

### Mandatory reopen regressions

For every terminal lifecycle repair, add all of the following where applicable:

1. Two-session stale edit: session A loads Active, session B disposes, session A
   saves a title-only edit; expect `409` and a final Disposed read-back.
2. Generic PATCH attempts to dispose, reopen, change `is_active`, or edit a
   disposed record; all fail closed.
3. Explicit disposal and reopen verify capability, reason, source-status, and
   timestamp preconditions plus audit evidence.
4. A queued/background provider update after disposal cannot alter the matter or
   reintroduce it into active feeds.
5. Reopen lands in Intake, old conflict clearance is visibly historical/stale,
   and the matter can move to Active without a fresh check; running and
   resolving a fresh optional check still works.
6. The dated Playwright spec is selected by the normal local and production
   configs. A committed spec omitted by a manual `testMatch` allowlist is not
   regression coverage.
7. Seed a legacy terminal Matter with open operational children, migrate and
   reopen it, and prove those children remain cancelled/closed rather than
   becoming actionable again; an existing provider calendar sync must be queued
   for deletion and never returned to `synced`.

### Database locking and terminal-state race rules

- SQLite passing is not proof that lifecycle locking works on PostgreSQL.
  SQLite ignores `FOR UPDATE`; every new parent-row locking query must also be
  compiled or exercised with the PostgreSQL dialect.
- SQLite does not enforce declared foreign keys unless every connection enables
  `PRAGMA foreign_keys=ON`. The application connection hook and a regression
  that deliberately violates a representative foreign key are mandatory; a
  schema containing `ForeignKey` objects is not evidence that local integrity
  checks are active.
- Tenant-integrity fixes implemented with composite foreign keys must be tested
  as direct database violations on both the local SQLite path and PostgreSQL.
  Service-only rejection tests cannot prove that imports, maintenance scripts,
  or future writers are structurally tenant safe.
- Never apply an unrestricted `FOR UPDATE` to a query that eager-loads nullable
  relationships with outer joins. PostgreSQL rejects locking the nullable side.
  Lock the bare authoritative parent row (or use `FOR UPDATE OF` for that table)
  first, then load optional relationships separately.
- Every operational child writer must acquire/recheck the parent Matter lock in
  the same ordering used by Dispose. A precheck followed by an unlocked child
  insert/update can commit after disposal and resurrect work.
- A status check before provider or AI I/O is necessary but insufficient. Long
  operations require a fresh, locked post-I/O check immediately before durable
  side effects. If the terminal transition won, preserve the terminal database
  state and compensate external state (for example, delete a just-created
  calendar event) where possible.
- A transaction commit releases every row lock acquired earlier in that
  transaction. Treat any intermediate commit exactly like an external-I/O
  boundary: reacquire and refresh the authoritative parent before staging the
  next durable child, ModelRun, notification, or audit. Add a callback-driven
  regression that disposes between the commit and the final persistence.
- Multi-parent mutations lock authoritative parents in deterministic ID order
  before loading or mutating child rows. This prevents both partial bulk writes
  and opposite-order deadlocks with lifecycle transitions.
- Workers must not overwrite terminal reconciliation states such as
  `CANCELLED`, `BLOCKED`, or `DELETED` from stale ORM objects. Claim/finalize
  transitions need compare-and-set semantics or a row lock plus fresh reload.
- Add at least one forced-interleaving regression for each repaired race, not
  only sequential "dispose, then call writer" tests.

### Mutation-contract propagation and fixture-integrity rules

- A new required mutation precondition (version, timestamp, ETag, source state,
  idempotency key) is a repository-wide contract change. Inventory API, service,
  UI, worker, import, and E2E callers before closure; targeted endpoint tests do
  not prove propagation. Add a static audit that permits omissions only in
  explicit negative tests.
- Never make a test convenient by writing a dangling foreign key. Seed a valid
  parent, omit the relationship when it is truly optional, or make database
  rejection the assertion. A fixture state that production constraints reject
  cannot be used as positive-path evidence.
- When fixtures connect rows only through scalar foreign-key IDs, do not assume
  one ORM `add_all` establishes insert order. Persist the parent first (or set a
  real ORM relationship) and replay the fixture on PostgreSQL; permissive local
  ordering is not integrity evidence.
- Create, import, bulk-update, and generic metadata PATCH must not provide a
  shortcut into terminal states or their aliases. Lifecycle tests create a
  valid operational record and enter the terminal state only through the
  dedicated transition service.
- A targeted green run after changing schema constraints, lifecycle rules, or a
  shared mutation contract is provisional. Run the complete collected test
  inventory (or documented non-overlapping shards covering it), plus the real
  production database dialect where behavior differs, before calling the local
  implementation verified.

### Product-boundary and deployment-drift rules (added 2026-07-28)

- Before changing code, confirm the reported workbook's product, URL, module
  names, and data nouns exist in this repository. An external-product row is
  not a CaseOps bug; classify it as out of scope and do not implement a
  look-alike feature in the wrong system.
- A local candidate can be correct while production still reopens a case when
  the deployed build predates the candidate. A production failure of the
  exact dated spec is a release finding, not evidence to patch around in the
  local test.
- A lifecycle closure must prove the post-reopen negative boundary: the
  pre-reopen conflict clearance is rejected, the matter remains Intake, a
  fresh check is required, and only that fresh check permits Active.
- `/api/health` or an HTTP 200 response proves availability, not deployed
  commit identity. Do not issue a clean production verdict without a build
  fingerprint or an explicitly documented equivalent.

### Two-path parity and picker/validator agreement (added 2026-08-14)

These rules exist because a prevention rule I wrote on 2026-08-11 caused Ram's
2026-08-14 workbook three days later. That rule required the forum hierarchy to
have "one server-owned active master" and to "reject ambiguous/invented
values". It specified strictness in one direction only, was implemented as a
three-family allowlist, and thereby made bulk matter import **stricter** than
the manual create path it was meant to match. With four DRT entries in the
production catalog for all of India, a Mumbai DRT matter became unimportable
while the identical payload created fine by hand.

- **Parity between two write paths is a two-way property.** When two entry
  points create the same business object, the bulk/import/migration path must
  accept everything the interactive path accepts. Assert it with a test that
  drives both paths over the same inputs. Sharing a reference master does not
  mean sharing a rejection policy.
- **A picker must never offer a value its own validator rejects.** Generated
  templates, dropdowns, and reference sheets share one exported constant with
  the validator, and a test iterates that constant end to end. A dropdown of
  categories with no matching test is an open defect.
- **Measure a reference catalog before gating a workflow on it.** Record
  per-category row counts against real-world scope. If a category cannot cover
  the tenants who will file under it, enrich on match and fail open on miss.
  Failing open must never become guessing: an ambiguous match keeps the user's
  text and drops the derived lineage rather than selecting a row.
- **Never let a backend enum reach a user.** Validate before handing a value to
  a pydantic `Literal`, and emit product vocabulary. Assert the absence of the
  leaked string in the regression, not only the presence of a nicer one.
- **"Excluded" must prove the good sibling survives.** When converting a
  blocking condition into a skip, test that the non-offending row still lands.
  For in-file duplicates that means first-occurrence-wins with an explicit
  assertion that the original is created — flagging every copy silently drops
  the original too.
- **A new row state is not shipped until counters and copy follow it.** Thread
  it through job counters, terminal job status, notification text, downloadable
  reports, and the page. Otherwise the user still reads "failed" while the
  internals say "skipped".
- **Classify the report before fixing it.** A row may describe a real symptom
  at the wrong layer. Reproduce first and state which layer actually
  misbehaves, or the fix lands somewhere that changes nothing.
- **Phrase every prevention rule as a user-visible invariant.** A rule that
  describes validator behaviour cannot be falsified by a workflow test. Write
  the sentence a tester would write, then name the test that proves it.

### Why fixed bugs reopen: the November 25 analysis

Four of the six rows in the Nov 24 workbook were the same failure in a new
place or a reopen. The pattern, stated so each part can be checked:

1. **We fixed the named instance, not the mechanism.** B4-ADJ-03 recorded
   "Matter lists filtered on the client" and converted the four hubs it named.
   The shared `DataTable` that every list used stayed unsafe by default, so
   the main Matters page and Contracts kept the defect. Audit by mechanism,
   make the safe path the only one that compiles, and list every caller.
2. **The proof measured what we changed, not what the tester saw.** B5-016's
   counsel fix proved overflow, keyboard and touch; the tester complained about
   uneven size at 100% zoom, which nothing measured. Turn the tester's words
   ("uneven", "misaligned", "at 80-150%") into geometric assertions.
3. **Fixtures were too small to fail.** One- or two-row unit fixtures cannot
   cross a page boundary, reveal a client-side filter or show unequal heights.
   Size fixtures past the boundary the bug lives on.
4. **Tests were not shown to fail first.** Every new regression must be run
   against the pre-fix code and fail there before it counts as coverage.
5. **"Open" was never followed.** A link whose target is the current URL looks
   like a dead button. Click every primary action in the journey and assert
   the destination and the focused item, not only that a link renders.

### Why the November 26 research rows were missed: the brutal version

Ram's four Research Answer rows (layout, Section 138 accuracy, latency,
"no indexed source") arrived one day after the feature shipped with green
unit, Playwright and prod-verify runs. Every green run was real, and every one
measured the wrong thing:

6. **Test tenants were not production-shaped.** No test tenant had a billing
   subscription, so the AI-credit debit returned early and the released-session
   guard never saw a write. Every production tenant has one, and every
   verification retry crashed. Run AI paths as a subscribed tenant.
7. **The runtime was not production-shaped.** TestClient runs BackgroundTasks
   synchronously with full CPU; Cloud Run throttles CPU after the response. A
   job design is only proven on the runtime's billing model, so heavy work never
   goes into a post-response BackgroundTask (a structural test now enforces it).
8. **The benchmark corpus had no distractor.** One on-topic judgment cannot
   reveal that retrieval offers off-issue judgments to the model. Seed the
   neighbour the tester saw (a Section 482 quashing petition beside Section 138
   authority) and assert it is never offered.
9. **Logs were read after the fix, not before.** Production request and
   exception logs named two defects the tester could only call "slow" and
   "sometimes fails". Read them for the reported IDs before triage.
10. **An automated prod run with an offline model cannot pass an accuracy
    row.** It proves retrieval and focus; the paid model's prose needs a
    recorded signed-in human run on the deployed release before
    `Properly fixed`.
11. **The report itself was read partially.** The first workbook dump crashed
    on zero-width spaces inside BUG-005 and its traceback sat under BUG-004, so
    one of five rows was never triaged. Count the rows and reconcile every ID
    before triage; a reader error is a stop, not a shorter list.

### Why the December 2 rows were missed: the brutal version

Ram's workbook of 2 Dec (six rows) held one reopen of our own fix and five
defects that every earlier green run was structurally unable to see:

12. **We implemented a style rule instead of the complaint.** The 26 Nov
    research-layout row said the answer left empty space on the right. We
    centred a 70ch column to honour the 65-75ch measure, which moved the empty
    space to both sides, and pinned "centred" as the test contract. Translate
    the tester's words into the geometry they asked for (uses the width the
    question card uses, edges aligned) first; reconcile any house rule inside
    that geometry, never instead of it.
13. **A printed column read a different field than the screen the user
    filled.** The cause list's Lawyer read the matter owner (written only by
    import) while the overview shows and the form writes the Responsible
    lawyer; Court/Item was hard-coded to "Not available" although the matter
    records a court number. For every printed or exported value, name the form
    field that writes it, read that field, and make the fixture fill it through
    that form. A placeholder may print only when that field is empty.
14. **A server that always refuses was exposed as a normal button.** Delete
    conversation called an API that returned 409 for every request, and the page
    did nothing on success. A fail-closed boundary needs a user-facing contract
    that can succeed (delete from my workspace, retain for governance) or no
    control at all.
15. **An integration format was the user's download.** The assistant saved the
    versioned JSON export. User downloads are readable documents (PDF, text,
    CSV) through `apps/web/lib/download.ts`; JSON stays an explicit option.
16. **Rules without guards decay.** "Lists page to the end or state their cap"
    dated from 25 Nov, yet `slice(0, 8)` and a dozen other silent caps
    survived, and seventeen downloads were hand-built. Anything checkable from
    source gets a source-audit test that fails on the pre-fix commit.
17. **Cross-module features fall behind new modules.** Ask Workspace read five
    matter record types while twelve matter modules shipped later. A feature
    that claims to cover "the matter" is checked against the inventory of
    matter modules by a test, with reasoned exclusions only.
18. **Provider fakes were shaped from our reading.** The OCR fake returned plain
    paragraphs; Sarvam returns HTML tables. Fakes reproduce the documented
    provider output including markup, and a read-path normaliser cleans rows the
    defective version already stored, without re-running paid OCR.

### Why the December 3 rows were missed: the brutal version

Aishwarya's workbook of 3 Dec (six rows, nova-legal): a duplicate section we
had built ourselves, a clock that was right only in the office, a scroll
container that could never scroll, a delete with no confirmation that also
widened access on the server, a half-done domain migration, a stored file name
used as a link, and a record type with no removal path. Full analysis:
`docs/BUG_REOPEN_LEARNINGS_2026-12-03_AISHWARYA.md`.

19. **Two lists that answer one question share one predicate and one clock,
    and the page shows one of them.** "Past listing date" appeared twice (6
    and 7) because a follow-up queue (Active only, server UTC day) sat beside
    the original bucket (every open status, browser day). A September release
    run saw the duplicate heading and scoped its locator away. An ambiguous
    locator is a defect report; never scope it away.
20. **"Today" for legal work is the tenant's calendar day.** Thirty-six
    request-path sites read the server's UTC date and were a day wrong from
    00:00 to 05:30 IST. Tests passed because the workstation is in IST. Use
    `services/tenant_time.py`; the source audit fails on new server-day reads;
    freeze time-sensitive tests in the 18:30-24:00 UTC window.
21. **Layout complaints are closed by geometry with content larger than its
    container.** The conversation list had `overflow-y-auto` with no bounded
    height, so it never scrolled; no test opened a conversation taller than
    the window. Assert positions with a history taller than its panel, a queue
    longer than one page, on desktop and phone, and implement the tester's
    exact words ("independent scrolling"), not a nearby convenience.
22. **Every destructive action confirms, and its server consequences are
    inventoried first.** Eighteen destructive calls fired on click; behind
    Teams, foreign keys silently made matters firm-wide and dropped ethical
    walls, and a test pinned that as expected. Use `components/ui/ConfirmDialog`
    or a reviewed exception (`lib/destructive-action-audit.test.ts`), and list
    every CASCADE / SET NULL / access effect before writing the dialog text.
23. **A migration is done only when every stored value, seed, emitter,
    display and fixture has moved.** India Code's 22 Nov "fix" taught one
    validator the new host; 5,160 stored links still pointed at the dead one,
    handles had changed, and link health sent HEAD to PDFs instead of checking
    the pages users click. Verify destinations through the provider's API or a
    rendered page (an SPA returns 200 for everything) and add an audit that
    forbids the retired host.
24. **A stored value is never an href.** Corpus rows store a bare PDF file
    name, which resolved inside the app to "Court not found"; the fixture used
    an https URL no writer produces. Links go through the typed source action,
    an in-app route built from ids, or `ExternalSourceLink`
    (`lib/stored-href-audit.test.ts`); fixtures use the writer's real shape.
25. **A record users can create by mistake has a governed removal path,
    enforced at the mechanism.** Matter documents were append-only. Removal is
    a permission (`documents:delete`), a dependency preview, a retained,
    audited soft delete, and one ORM hook plus an inventory test, never a
    per-query filter. Capabilities must also reach open sessions (they now
    reload once a page's own reads settle, and on tab focus).
26. **Parallel lanes share one machine and are verified as one tree.** Five
    lanes running xdist starved a peer's production release; two lanes' specs
    collided and each lane's audit flagged another lane's code. Cap lane xdist
    at `-n 2`, run full suites once on the integrated tree, never junction a
    dependency folder into a harness worktree, and run the independent review
    on the integrated diff.
27. **A request added to shared code runs on every page.** The capability
    reload first read `/api/auth/me` on every page mount and broke IPLF-063B's
    first-load budget (at most two reads in flight; each API instance serves
    one request). Background reads in a shared hook, layout or provider wait
    for the page's own reads to be quiet (`lib/api/activity.ts`).
28. **A red release run is a defect until its mechanism is reproduced.** The
    7414aad96 full CI failed once: bulk-update preview returned 503
    `database_temporarily_unavailable` in 25 ms while the documents page's GETs
    committed view audits. Under SQLite a SAVEPOINT on an idle connection
    opens a DEFERRED transaction, and its later write skips `busy_timeout`
    (SQLITE_BUSY_SNAPSHOT). Its prod-verify then failed once on IPLF-080: a
    vulnerability scanner's burst forced an autoscaling cold start, and the
    preview answered 21 s later on a booting instance (request logs said
    0.69 s; the instance log said otherwise). A rerun may unblock a release
    only after the mechanism is proven from logs or a deterministic test and
    shown not to come from the release. A mechanism that reaches production
    becomes a tracked defect; the fix goes in the shared primitive (engine,
    edge), never a wait or timeout added to the spec.
29. **A write to a table guarded by a PostgreSQL trigger is tested on
    PostgreSQL, in production's queue state.** Row 6's document delete passed
    every SQLite test and the SQLite journey, then answered 503 in production:
    it wrote `document_processing_jobs.status` outside a claimed attempt and
    `caseops_document_execution_protocol` raised. Local uploads process inline,
    so no job was ever queued. List triggers with `grep "CREATE TRIGGER"
    alembic/versions` and add a `-m postgres` test of the path, with dispatch
    left queued.
