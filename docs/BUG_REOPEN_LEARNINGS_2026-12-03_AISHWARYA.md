# Aishwarya workbook 2026-12-03: findings and why CaseOps bugs keep reopening

Workbook: `Caseops Bugs (5).xlsx` (6 rows, reported by Aishwarya in the
nova-legal workspace on 2-3 Dec 2026). Every row was reconciled before triage:
one sheet, 7 rows (header + 6), IDs 1-6, no screenshots. Branch
`fix/bugs5-aishwarya-20261203` from `ce718f420`, PR #721. The owner named the
test-legal account for production verification, as for the 27 Nov nova-legal
rows.

## Row classification

| Row | Report | Class | Layer that misbehaved | PRD |
| --- | --- | --- | --- | --- |
| 1 | Ask Workspace: must scroll the whole conversation to reach the question box | Valid bug | The turns list carried `overflow-y-auto` inside a column with no bounded height, so it never scrolled; the page grew, a reopened conversation started at its oldest message and the box sat under all of it | J14/M14 |
| 2 | Hearings: "Past listing date" shown twice (6 and 7) | Valid bug | Two lists answered one question with different rules: the follow-up queue (Active only, the server's UTC day) and a portfolio bucket (every open status, the browser's day) | J08/M08 |
| 3 | Teams: delete without confirmation | Valid bug, and a data-loss defect behind it | No shared confirmation primitive or rule; the server's delete also made the team's scoped matters firm-wide and deleted ethical walls that excluded the team | J14/M13 |
| 4 | Statutes: India Code link shows an Akamai error | Valid bug, a partial fix of 22 Nov | India Code moved to indiacode.gov.in with new handles; only a release validator had learned the new host, 5,160 stored links and the UI still used the old one | J05/M04 |
| 5 | Courts: Source opens "Court not found" | Valid bug | Corpus ingest stores a bare PDF file name; the court page rendered it as an href, which resolved inside the app to a court that does not exist, and nothing could show the stored judgment text | J05/M04, J06/M05 |
| 6 | No document delete or `documents:delete` permission | Valid enhancement | Matter documents were append-only: no permission, removal state, dependency preview or UI | J04/M03, J14/M13 |

## What was wrong, brutally

1. **We built a second answer to a question the page already answered
   (row 2), and then hid the evidence.** The 20 Sep follow-up queue added a
   "Past listing date" card next to the existing "Past listing date" bucket,
   with a different status rule and a different clock. On 24 Sep a release run
   saw the heading twice, called it "correctly displayed" and scoped the
   locator to one region. The ambiguous locator was the bug report, three
   months before the tester's. Unit fixtures filled only one of the two reads,
   so nothing could fail.
2. **The server's clock decided "today" for an Indian legal calendar.** Cloud
   Run runs in UTC; between 00:00 and 05:30 IST the server's day is yesterday.
   `tenant_today` existed since August but nothing enforced it, so 36
   request-path sites (notice days remaining, IP overdue and renewals, invoice
   and statement dates, cause list, next-hearing checks, calendar events
   accepted as hearings) were a day wrong for five and a half hours daily. Every
   test passed because the workstation is in IST and fixtures were built from
   the same wrong clock.
3. **A scroll container that could never scroll (row 1).** `overflow-y-auto`
   on a flex child without a bounded ancestor height is inert; jsdom tests
   cannot see layout, and no browser test ever opened a conversation taller
   than the window. Our first fix also answered a narrower question than the
   tester asked: a sticky box over page scroll is reachable, but the tester
   asked for history that scrolls independently. The independent review caught
   it; the desktop panel now scrolls on its own.
4. **No rule protected destructive actions, and the most dangerous consequence
   was on the server (row 3).** `.impeccable.md` says "confirm once"; nothing
   enforced it, so eighteen destructive calls fired on click. Behind the Teams
   button, foreign keys silently made team-scoped matters firm-wide and deleted
   ethical walls; four hardening rounds studied narrower races, and one
   PostgreSQL test pinned the widening as expected behaviour.
5. **A migration was declared handled when one consumer was taught (row 4).**
   The 22 Nov change taught the release validator the new host and moved no
   stored link, seed, UI label or fixture. The link-health check sent HEAD to
   PDFs (which still answered 200) and never checked the Act pages users click.
   About twenty tests used the old host as their example of an official link,
   locking it in. We also assumed handles carried over; they did not
   (123456789/1978 is now 123456789/496493, and the "obvious" search hit
   617254 is an amending Act).
6. **A stored value became a navigation target, and fixtures were idealised
   (row 5).** Corpus rows hold a bare PDF name; the court page's test fixture
   used an `https://official.example.test/...` URL that no ingest path writes.
   The typed `SourceAction` contract had replaced raw links on the judge and
   research pages, but the court page fell behind (the 2 Dec learning 17,
   again). The sweep found 41 raw stored-value hrefs.
7. **Records had no lifecycle (row 6).** A record a user can create by
   mistake needs a governed way to retract it: permission, dependency preview,
   retained removal, audit. A per-query filter would have missed derived
   tables read by matter id (OCR versions, search chunks); removal is enforced
   once, by an ORM hook plus an inventory test.
8. **Our own process failures this round.** Five parallel lanes each launched
   xdist pytest; together they starved a peer's production release of memory
   until it asked us to stop, and the killed runs left lanes with incomplete
   evidence. Two lanes' specs collided (row 3's confirmation on Revoke role
   broke row 6's journey) and each lane's new audit flagged another lane's
   code. Integration, not lane-green, is the unit of verification.
9. **A fix for the independent review broke a page budget (caught in PR CI).**
   To make granted capabilities reach open tabs, the shared session hook read
   `/api/auth/me` on every page mount. Every page then opened with one more
   concurrent read, and IPLF-063B's first-load check (at most two reads in
   flight, because each API instance serves one request) failed in PR CI.
   The reload now waits until the page's own reads have been quiet for two
   seconds; a unit test fails on the mount-time version.

## Why cases reopen: the pattern, stated so it can be checked

- **We verify our change, not the tester's journey.** Unit tests in jsdom
  cannot see layout, time zones, duplicate headings across two reads, or a
  stored value's real shape. A row is closed by a browser journey that uses
  the tester's words as assertions, on production-shaped data.
- **Fixtures are smaller and cleaner than production.** One past matter, an
  https URL where ingest stores a file name, a conversation shorter than the
  window, a queue shorter than one page, a clock that agrees with the tenant.
  Size fixtures past the boundary the bug lives on.
- **We fix the named instance.** Every row here had siblings: 36 clock sites,
  18 unconfirmed destructive calls, 41 raw hrefs, every India Code consumer.
  Sweep by mechanism and leave a source audit that fails on the pre-fix code.
- **A test that dodges an anomaly freezes the defect.** Scoping a locator to
  avoid a duplicate, pinning dangerous behaviour as expected, or using the
  defect's own value as the example of correct data are findings, not fixes.

## Permanent rules (added to the bug-fixing skills and AGENTS.md)

19. Two lists that answer the same question share one predicate and one clock,
    and the page shows one of them. An ambiguous locator (the same heading or
    label twice) is a defect report; never scope it away.
20. "Today" for legal work is the tenant's calendar day. Request code never
    reads the server's date; a source audit fails on new `date.today()` /
    `now(UTC).date()` reads; time-sensitive tests freeze a clock in the
    18:30-24:00 UTC window.
21. Layout complaints are closed by geometry with content larger than the
    container: the history taller than its panel, the queue longer than a
    page, the conversation taller than the window, on desktop and phone.
22. Every destructive action confirms through the shared `ConfirmDialog` or a
    reviewed exception, and its server-side consequences (cascades, SET NULL,
    access changes) are inventoried before the dialog's text is written.
23. A provider or domain migration is done only when every stored value, seed,
    emitter, display and fixture has moved, destinations are verified through
    the provider's own API or a rendered page (an SPA returns 200 for
    everything), and an audit forbids the retired host.
24. A stored value is never an href. Links go through the typed source action,
    an in-app route built from ids, or `ExternalSourceLink`; fixtures use the
    exact shape the writer stores.
25. A record users can create by mistake has a governed removal path, enforced
    at the mechanism (one hook plus an inventory test), never per query.
26. Parallel lanes share one machine: xdist at most `-n 2` per lane, full
    suites only by the integrator, own venvs, and a check for a peer release
    before fanning out. The integrated tree is re-verified as a whole.
27. A request added to a shared hook, layout or provider runs on every page.
    Check it against the per-page read budget (IPLF-063B: at most two reads in
    flight on first load) and keep background reads out of first-load bursts.
28. A red release run is a defect until its mechanism is reproduced. The
    7414aad96 full CI failed once on a 503 from bulk-update preview (SQLite: a
    SAVEPOINT opens a DEFERRED transaction and its write skips
    `busy_timeout`). The rerun unblocked the release only after the mechanism
    was reproduced and shown not to reach production PostgreSQL; the fix
    belongs to the engine, in its own PR (#729). Prod-verify then failed once
    on IPLF-080: a vulnerability scanner's burst kept the four warm API
    instances busy, and the preview waited 21 s on an autoscaled instance that
    was still starting (the request log reported 0.69 s). It was proven from
    the instance's own log before the job was rerun, and it is tracked as an
    operational gap, not hidden by a longer timeout.
29. A write to a table guarded by a PostgreSQL trigger is tested on
    PostgreSQL in production's queue state. Row 6 passed every SQLite test and
    the SQLite journey, then the exact-release `nova-dec03` journey got 503:
    the delete set `document_processing_jobs.status` outside a claimed attempt
    and `caseops_document_execution_protocol` raised "Document execution
    context is required." Local uploads process inline, so the job was never
    queued in any local run.

## Verification evidence

Pre-fix failures were recorded for every new test (lane reports and
`git` history). Integrated branch, local:

- API: new and affected test files pass; prod-verify wiring tests 2,748 passed.
- Web: typecheck and e2e typecheck clean; targeted suites pass; full-suite
  results recorded in the summary workbook.
- Local Playwright (app config, desktop and phone): all 12 new journeys pass,
  including a 54-row past-listing queue, independent history scrolling, and a
  rendered India Code Act page.
- Independent review of the integrated diff: no blocking finding; four major
  and three minor findings fixed on this branch (capabilities reloaded for
  open sessions, row 2 paging, rendered-page proof for India Code, desktop
  independent scrolling, billing storage parity, email-subject redaction,
  one removed-source read per matter).

Production: on `7414aad96` (prod-verify `47336609928`) rows 1-5 passed on
desktop and row 6 answered 503 (rule 29). On `4788d3e62` (PRs #721 and #731,
prod-verify `47418038237`) all six rows passed on desktop and phone, 12 of 12
on the first attempt: every row Properly fixed
(`docs/STRICT_BUG_TASKLIST_2026-04-22.md`,
`docs/runbooks/release-signoff-2026-12-04-4788d3e.md`).
