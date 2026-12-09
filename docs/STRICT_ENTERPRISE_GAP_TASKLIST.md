## December 8 - the ingest machine relaunched two ingest sweeps on every boot (EH-INGEST-01)

**Partially implemented.** J05/M04, M15. `caseops-ingest-vm` has been stopped
since 25 June 2026. Its boot script pulled `main` and launched the Supreme
Court sweep and the 24-court High Court sweep, all languages, with the quality
floor reduced to a warning. Any start of the machine, for any purpose, would
have resumed ingest into production before the judgments already held were
repaired (owner decision D3 of `docs/SALES_MEETING_PLAN_2026-12-07.md`).
Found while preparing the repair run of plan step HC-13.

Landed in code: `scripts/vm/startup-script.sh` starts the database proxy and
nothing else, and `run_sweep.sh`, `run_sweep_en.sh` and `run_sweep_hc_all.sh`
exit at once unless `CASEOPS_LEGACY_SWEEP=run` is set, so a boot from a stale
installed script also starts nothing once its pull from `main` succeeds
(`apps/api/tests/test_hc_repair_run_script_20261208.py`, which runs the real
scripts under a throwaway home with stand-ins for the cloud commands).

Not yet deployed or enforced: on 8 December the machine's installed boot
script was read back and is still the old one. It must be replaced and read
back while the machine is stopped (`docs/runbooks/hc-repair-run.md`, "Before
the first start"); until then a start with a failed pull would run the old
sweep copies on the machine's disk. The two watchdog schedulers
(`caseops-ingest-watchdog-15m`, `caseops-ingest-watchdog-trigger`) and the
daily metadata job's scheduler were PAUSED on 8 December and must stay paused
for the repair: the watchdog judges the machine by new ingest and would reset
it. No start of the machine has been made, so there is no runtime proof.

Adjacent, not fixed here: the machine runs `main`'s code against the
production database, so a migration on `main` that production has not applied
can break any run there; and the sweeps' first-files-in-key-order reading,
which filled Bombay from the Aurangabad bench, is replaced by plan step HC-9.

## December 7 - cold App metadata collection outgrows its Windows bound (#729)

**Partially implemented.** The foundation and the first 2 of 209 App specs are
converted on `fix/app-list-run-only-bodies-20261207`, proven locally. What
remains:
- 207 specs to convert (57 more specs outside the App project are also
  pending: 55 at the top level and 2 under `smoke/`);
- a hosted cold-collection timing proof;
- the release owner's review of the plan's decisions 2-4 and of the
  report-only hosted timing step, in #733 comments 7477019262 and
  7477574441.

The gate is the Windows web job's `collectAppProject()` in
`apps/web/lib/prod-tester-source-inventory.test.ts`. It spawns a cold
`playwright test --list` of the App project under a 15 s bound. On a fresh
hosted runner that is Playwright's first Babel compile of every App spec. #729
attempt 1 hit `ETIMEDOUT` there. Measured on this workstation:
- a cold `--list` takes 10.3 s median and a warm one about 2.6 s;
- Babel accounts for 42% of a cold run;
- the cost scales with spec bytes (2.99 MB across 209 specs).

The bound, the retries, the prewarming policy and the eager-schema check stay
unchanged. The repair is in the sources: a converted spec keeps only
declarations, and its test and hook bodies live in a sibling `// @ts-check`
CommonJS `<spec>.body.cjs` that loads when a test runs.

The bodies are kept out of Playwright's transform (`build.external`). That is
deliberate: Playwright never registers a source map for a module first
compiled inside a worker, so lazily loaded TypeScript reports compiled failure
lines. A lazily loaded body was reported at 24:29 for an assertion at 14:18.

Guards (`apps/web/lib/e2e-run-only-bodies.test.ts`, G1-G5):
- forwarding-only callbacks;
- checked CommonJS bodies with exact exports;
- `build.external` on every root config under `tests/e2e`;
- spec-side loading of every TypeScript helper a body requires;
- an exact pending list (`tests/e2e/run-only-bodies-pending.txt`) that new
  specs may not join.

Each guard has planted-violation cases. Author rules are in
`tests/e2e/README.md`.

Evidence (`C:\cw\diag729-evidence`, each folder with `SHA256SUMS`):
- Upper bound (`lazy-body-prototype`): stubbing every body cut the cold
  `--list` from 10.3 s to 3.7 s. Converting the top 100 specs by bytes gives
  6.1 s. The 931-row listing was identical in every sample.
- Mechanism (`external-cjs-proof`): a failure in an external body reports its
  exact line and column, with a code frame. A TypeScript helper required lazily
  from a body still misreports (9:29 against the real 4:18).
- Conversion pilot (`conversion-pilot`):
  - The codemod and the structural-equivalence checker convert real specs with
    no manual items. Planted logic changes are each detected.
  - Running against unreachable servers gives the same statuses and the same
    helper failure locations as the original. Without the spec-side helper
    import, a helper failure is reported at 24:14 against the real 40:14.
- This branch, against main `662e6d67a`: the native listing keeps 931 rows with
  identical identities in order. Only the 11 converted declarations move line.
  No body loads during `--list`, `typecheck:e2e` passes with `checkJs`, and the
  equivalence checker finds 15 of 15 items identical.
- The guard reads repository files at run time and imports nothing outside
  `apps/web`, so the web image's builder inputs are unchanged. The Python
  contracts that read the changed files pass. On Windows, three that read
  `ci.yml` need UTF-8 mode; they fail the same way on main.

## December 7 - conversation pagination CI render boundary

**Partially implemented** in the isolated Codex test-only candidate. J14/M14,
US-040..042: PR735 run47783950882, job146616624769, exact merge441ba360,
retains217 browser identities (212passed/4explicit skips/1failed). The original
conversation journey clicked Show more again after its final HTTP response but
before React rendered the31rows and removed that control. Native error context
retains both15-second wait/click failures; no unchanged rerun qualifies it.

The loop now waits for a larger rendered row count after each successful page,
following the existing PR739 render-wait approach without taking its UX changes
or editing its branch. All total/count/delete/download assertions, original
budgets, zero retries and the200-page guard remain. The source-bound unit
regression executes that actual loop and its response-only counterfactual.
Focused proof: four cases passed on Vitest4.1.12/TypeScript6.0.3, with no install,
and the changed spec plus regression passed a no-emit semantic typecheck using
the existing pinned tools. The same four-case loop proof also passed against
PR739's frozen source. Earlier retained4.1.6 tool checks and its missing-jsqr/
jszip type-resolution failure are not frozen-candidate qualification.
Complete CI and exact deployed workflow proof remain due; this is not a
production bug closure or whole-release acceptance.

December 8 review found a separate P1 in PR755: the new source-reading unit
added a dated browser journey and three transitive helpers to the Web builder
without admitting them to every finite build-input guard. The candidate now
uses the existing literal Node URL fixture pattern and declares exactly those
four builder-only files in Docker COPY, local/cloud upload allowlists, the
deployment dirty fence, native source fingerprint and CI path filters. Focused
omission and static dirty-input checks passed in a 101-case focused inventory;
four fingerprint, three static upload and four actual-loop cases plus semantic
types passed. Native modified/untracked Git, Docker context, full Mobile source
and complete replacement CI remain due; the earlier green head did not prove
this closure. Deployed journey proof remains due. No broad tests directory, runtime
image test files, timeout increase or retry was introduced.

On head84d7d3cc, the actual Docker builder and Mobile source gate passed, but
Linux Web job147151813979/run47969528064 failed: jsdom rewrote this new unit's
source URL to HTTP, which Node's file reader rejected before its four cases
were collected. The earlier Node-only component config missed that mismatch.
The same failure was reproduced locally under a jsdom-default config. This
filesystem/AST/VM-only unit now declares the existing Node test environment,
as the communications source-reader already does; no DOM or browser journey
changes environment. Both source contracts pin that declaration. Replacement
component/full-CI proof remains due, and the failed whole head stays failed.

## December 7 - three more lock-wait observers could stop on a torn activity row

**Partially implemented** (in code on `fix/pg-activity-torn-observers-20261207`,
stacked on #750's branch, proven locally; Implemented once both merge and the
PostgreSQL shards pass on main). The IP authority entry below fixed that
module's observers and named three more with the same flaw. Each stopped on
the first pg_stat_activity row with a live blocker and then asserted that
row's `query`. `state` and `query` come from the backend-status snapshot fixed
at the statement's first pg_stat_activity access; `wait_event_type` and
`pg_blocking_pids()` read live. A waiter that enters its lock wait during the
read can show its previous statement beside the live wait, and the assertion
then fails although both writers behave correctly. No CI failure has been
traced to these three yet; they were found by reading the code.

- `test_client_private_authority_postgres.py`, offboarding overlap (20
  cases): stopped on the waiter's pid with the first writer among its
  blockers, then asserted `FROM company_memberships`. Its query now also
  reads `state`.
- `test_matter_writer_admission_postgres.py`, `_Race.blocked()`: stopped on a
  live blocker, then asserted the fragment. Seven PostgreSQL modules call it
  (matter writer, matter outer, communication upload boundaries, Drive, Gmail,
  IP upload and notice upload admission).
  `test_matter_worker_historical_actor_precedes_parent` called it with no
  fragment and then asserted `FROM company_memberships`.
- `test_ip_renewal_tracker_migration_20261015.py`, downgrade race (3 cases):
  stopped on a live blocker, then asserted the query starts with
  `LOCK TABLE `. This observer is not autocommit; its rollback before each
  poll already gives every read its own snapshot, and a comment now says so.

Fix: #750's predicate moved to `tests/postgres_lock_wait.py` as
`shows_lock_wait` and is the stop condition of all of these and of #750's
three IP observers. A loop stops only on a row that is `active`, waits on
`Lock`, lists the expected holder among its blockers and shows the expected
statement. `blocked()` now requires the waiting statement; the
historical-actor test names the repaired membership wait and the retained
pre-repair Matter wait, so its cycle record still runs. If no whole wait
appears, the client test still releases the first writer and looks for a
cycle, then fails with the last rows read, which it also writes to its
evidence JSON. Deadlines, assertions and journal records are otherwise
unchanged.

Evidence (local PostgreSQL 17.12, pgvector image):
- Forced interleaving: a scratch plugin (generalised from #750's) made each
  test's first three observer reads that found a blocked backend return that
  backend's earlier `SELECT pg_backend_pid()` with the live wait. It ran
  twice: once with state `idle in transaction` (the CI shape) and once with
  `active` (the snapshot caught the earlier statement still running). It
  covered 123 cases: 20 client offboarding, 100 `blocked()` and 3 renewal
  cases. Main's observers failed all 119 idle-state cases that received a
  torn read, and 117 of 120 active-state ones. The other 3 had already
  stopped on a whole membership row, as their journals show. One more main
  case, which received no torn read, timed out at `race.paused.wait(10)`
  before any observer read; it passed in every later run. The fixed observers
  passed 123 of 123 in both runs; 120 of them skipped two or three torn
  reads each. #750's three IP cases also passed with the shared predicate.
- Negative control: with every read torn, the client case fails at its 5 s
  deadline with the last rows in the message and the JSON, and both writers
  still commit.
- `tests/test_postgres_lock_wait_observers.py` (10 cases, no database): 6 of
  its 7 `_Race.blocked()` checks fail on main's helper (torn rows, named
  statements, missing statement, timeout). The seventh, the one-way-wait
  check, passes on both, as it should. The three checks of the client and
  renewal rows exercise the shared predicate only, so they cannot fail on the
  old inline loops; the forced runs cover those loops.
- Every module that imports a changed file, directly or through another
  test module (26 test modules), at the original lock and deadline budgets
  on commit `dffc6062`: `-m postgres` 1557 passed, 0 failed, 0 skipped in
  one session; the same files' database-free nodes 95 passed. JUnit
  identities match the phase journal one to one, with setup, call and
  teardown passed for every case.
- The new check lives outside the PostgreSQL modules and the probe plugin
  stays scratch evidence, so the PostgreSQL collection and its shard
  assignment are unchanged.

Open: a row read while the waiter's previous statement was still running is
`active`. If that statement also contains the expected fragment, the
predicate can accept it. The old loops had the same gap. Requiring the same
whole wait on a second read in a new transaction would close it.

## December 7 - IP authority overlap observer stopped on a torn activity row

**Partially implemented** (landed in code on
`fix/ip-authority-torn-activity-20261207`, proven locally; Implemented once it
merges and the PostgreSQL shards pass on main). On PR #734's CI (run
47705067908, job 146257620560, head `e534a725`), "Postgres + pgvector shard
29/32" failed once:
`test_ip_private_authority_overlap[import-ip-same-actor-production]` found no
observed row for the patent waiter with `FROM companies` in its query. #734
does not touch this test or IP code; the test bytes equal main `0203f9c8e`.

Cause: the test's observer, not product lock order. This is the December 3
actor-lock class inside one statement. pg_stat_activity takes `state` and
`query` from the backend-status snapshot fixed at the statement's first
pg_stat_activity access; `wait_event_type` and `pg_blocking_pids()` read live.
The journal of attempt 1 (artifact `postgres-shard-29`,
`ip-authority-0ab770047d3ab00a061b.jsonl`) has the patent writer's
`held_boundary` row as `idle in transaction`, `wait_event_type` `Lock`, the IP
writer as blocker and the earlier `SELECT ... FROM users`, although the writer
had already sent its `FROM companies ... FOR NO KEY UPDATE`. An idle backend
cannot be in a lock wait, so that row mixes two moments. The poll stopped on
the first row with any blocker. Both writers then finished correctly. The
rerun attempt 2 is not evidence either way.

Fix: `_shows_lock_wait` (moved by the entry above to
`tests/postgres_lock_wait.py` as `shows_lock_wait`) is now the stop condition
of the module's three observers (`_overlap`, the offboarding test and the import advisory waiter).
They poll until the waiter's row is `active`, waits on `Lock`, lists the
expected holder among its blockers and shows the expected statement. The 10 s
deadlines, every assertion and the journal events are unchanged. Two observer
queries also read `state` and `wait_event_type`, so the offboarding journal
rows now carry those columns too.

Evidence (local PostgreSQL 17.12, pgvector image):
- Mechanism, deterministic: one AUTOCOMMIT statement (a plpgsql function)
  read pg_stat_activity once, then held on an advisory gate until the waiter
  was seen in a real row-lock wait, then read the waiter again. 20 of 20
  rounds returned the CI shape: `idle in transaction`, the previous query,
  `Lock`, the holder as blocker. Control: the same gate without the first
  read returned `active` with the waiting `FOR NO KEY UPDATE` in 20 of 20.
  The old stop condition accepted all 20 torn rows; `_shows_lock_wait`
  rejected all 20 and accepted all 20 live rows.
- Forced interleaving in the real tests: a scratch plugin made each test's
  first three blocked observer reads return that torn shape. Over 5 sessions
  of the CI overlap case, `close-production` offboarding and the
  `same-actor-production` advisory waiter, the original observers failed all
  13 tests that received a torn read, with the CI assertion. The 2 that
  received none passed. The fixed observers passed 15 of 15, each after 3
  torn reads.
- `tests/test_ip_private_authority_lock_wait_observer.py` (8 cases, no
  database) feeds the CI rows: the torn row keeps polling, the whole wait
  stops it, and any one disagreeing field keeps polling. With either old stop
  condition swapped in, 7 of 8 fail, including the CI row.
- The whole module, `-m postgres`, original lock and deadline budgets, twice:
  149 passed, 0 failed, 0 skipped each; all 120 `held_boundary` rows per run
  show a whole waiter row.
- The check lives outside the PostgreSQL module, so the PostgreSQL collection
  and its shard assignment are unchanged. The mechanism probe and plugin stay
  scratch evidence for the same reason: a new PostgreSQL node moves every
  later node to another shard.

Open, same class, not changed here: these stop on a live blocker and then
assert snapshot query text: `test_client_private_authority_postgres.py`
(loop near line 370, asserted near 429), `test_matter_writer_admission_postgres.py`
(`blocked()` near line 227, and near 868) and
`test_ip_renewal_tracker_migration_20261015.py` (loop near line 255, asserted
near 299). The entry above fixes all three.

## December 6 - mobile installer audit red on a new minimatch advisory

**Partially implemented** (in code on `fix/mobile-minimatch-advisory-20261206`,
not yet proven on hosted CI). Both "Installed mobile dependency audit" jobs of
"Mobile source gates" fail at `npm-tooling.mjs --audit-cli` on main
`016c57e7a` (run 47526319753) and on open PRs. The only finding is
GHSA-3924-r96c-gp9w (low): minimatch `>=11.0.6 <=11.0.9`.

Cause: the vendored npm 11.12.1 installer carries minimatch 11.0.8 twice:
the installed `node_modules/minimatch` and the copy esbuild compiled into the
default bundles of private glob 14.0.6-caseops.2. The advisory inventory reads
both, so replacing only the installed copy leaves the gate red.

Fix:
- `scripts/mobile/rebuild-glob-default-bundle.py` rebuilds glob
  14.0.6-caseops.3 from caseops.2 with official esbuild 0.28.2 and official
  minimatch 11.0.10. Before building, a minimatch 11.0.8 control build must
  reproduce the caseops.2 bundles exactly; two fresh builds must be equal; every
  bundled source must equal its official package source. Only the four bundle
  leaves, `package.json` version and the three CaseOps records change.
- `npm-11.12.1-caseops-security.tgz` December 6 layer
  (`3cd38bc311b2075d416326a99d6845b8ee1aa46201d0cd01a3c643a971fbd1d8`):
  official minimatch 11.0.10 and private glob 14.0.6-caseops.3 replace their
  predecessors; only ten parent ranges change. npm's and its dependents'
  JavaScript is unchanged. The builder refuses any other change.
- The retained build-tool licence material moves to
  `license-policy/upstream/minimatch_11.0.10`; its LICENSE.md bytes are
  unchanged.

Evidence:
- `npm-tooling.mjs --audit-cli` on Node 24.22.3 (Linux container) returns 0
  advisories for the new artifact; on the base commit's artifact it fails with
  GHSA-3924-r96c-gp9w exactly as hosted CI did.
- Mobile `npm ci` with the old and new installer gives identical trees: 26,721
  files by SHA-256, identical modes and identical `npm ls --all --json`. The
  web workspace gives identical trees after `ci --include=dev` (23,825 files)
  and `prune --omit=dev` (19,236). The installer's own `npm ls` health reports
  no problems.
- `tooling.test.mjs` pinned the bytes read while verifying the installed npm
  root; the new value is exactly 2 x (payload 17,171,932 + 8,542 + 113 + 113).
- The original caseops.2 compiler (`10b6243d...`) is the official
  `@esbuild/darwin-arm64` 0.28.2 binary. The Windows (`win32-x64`) and Linux
  container (`linux-x64`, no network) factory runs produce the same glob
  (`5276e0b1...`) and provenance (`b16868a8...`), and the installer builder
  reproduces all 16 vendor files byte-for-byte on both.
- Builders need standard zlib. CPython 3.14 on Windows links zlib-ng, whose
  deflate output differs; the existing builder test fails there on the base
  commit too. The glob factory refuses zlib-ng explicitly.

Out of scope (the low advisory does not fail these `--audit-level=high`
audits): the mobile app graph and the Appium tooling still use minimatch
11.0.8 and glob 14.0.6-caseops.2.

## December 4 - external scan bursts force API cold starts (EH-EDGE-01)

**Partially implemented** (2026-12-05: the scanner trigger is blocked at the
edge; cold starts under legitimate bursts remain). Found through release
`7414aad96`'s exact-release prod-verify
(run `47336609928`, suite patent-statute): one of 23 patent tests,
`iplf-080a-patent-family-2026-09-06.spec.ts:177` at 768px, did not see the
reopen preview within its 10 s expect window. The release did not cause it;
it exposed an operational gap.

Evidence (Cloud Run logs, UTC 2026-12-04):
- A vulnerability scanner sent 570 requests in 16.8 s (13:47:48.3 to
  13:48:05.1), 569 of them for paths outside `/api` (`/.env`, `/.git` and
  similar), all answered 404 by caseops-api itself.
- caseops-api runs `containerConcurrency=1` with `minScale=4`. The burst kept
  the four warm instances busy, so Cloud Run started more ("Starting new
  instance. Reason: AUTOSCALING" at 13:47:50.964).
- The test's `POST /api/ip/dockets/<id>/lifecycle/preview` (13:47:55.403)
  was queued on that new instance. Its ClamAV sidecar passed its probe at
  13:48:09.65 and the API container at 13:48:15.65; the instance's own log
  shows `lifecycle/preview 200 OK` at 13:48:16.42, about 21 s after the
  request arrived and 11 s after the test's window closed.
- The request log reported a latency of 0.69 s: Cloud Run's request latency
  excludes time queued for a starting instance. Read the instance's own log.
- There is no Cloud Armor policy on `caseops-api-backend`, and the URL map
  sends every path on api.caseops.ai to caseops-api. caseops-api started 432
  instances by autoscaling in the 7 days before.

Second occurrence, same run, no scanner involved: in test-legal-write-oct13-a
(`ram-2026-10-15-ip-controls.spec.ts:515`) the suite's own traffic (107 API
requests in 50 s) started a new instance at 15:06:25.3, and the reload's
`GET /api/ip/hearings` received at 15:06:25.27 answered after 30.85 s while
that instance's ClamAV sidecar was still loading at 15:06:43. With one request
per instance and four warm instances, any burst above four concurrent requests
can queue a user behind a cold start.

Impact: any user request that lands on a starting instance waits about
20-50 s (the UI keeps the form disabled and completes; past 90 s it shows a
timeout). Earlier evidence: `scripts/deploy-prod.sh` records a 49.758 s queued
request on 2026-08-28. Pre-existing; not a regression of `7414aad96`.

Edge policy (owner-approved, applied 2026-12-05 01:02Z with
`scripts/apply-api-edge-path-policy.sh --apply`):
- Cloud Armor policy `caseops-api-edge` is attached to `caseops-api-backend`.
  Rule 1000 is `deny(404)` when `!request.path.startsWith('/api/')`, enforced;
  the default rule is allow. Cost is about USD 5 per policy, USD 1 per rule and
  USD 0.75 per million requests a month.
- Before applying: the API serves no route outside `/api/` in production
  (`/docs`, `/redoc` and `/openapi.json` are off and already answered 404), the
  URL map sends only api.caseops.ai to this backend, the project has no uptime
  checks, and `reconcile_rate_identity_edge.py` patches only
  `customRequestHeaders`, so deploys keep the policy.
- After applying: the script's readback passes. `/.env` and similar paths
  answer 404 from Google Frontend, and six probes (01:05-01:10Z) never reached
  caseops-api. The same Cloud Run log query found the pre-propagation probes at
  01:03:41Z, the positive control. `/api/health` still reaches caseops-api
  (200, 01:11:18Z), `/api/auth/me` answers 401 and the CORS preflight on
  `/api/auth/login` answers 200.

Still open:
- the cold start itself: the ClamAV sidecar's signature load is about 17 s of
  the 25 s;
- burst capacity for legitimate traffic: page fan-out above four concurrent
  requests, as in the second occurrence;
- whether to add a per-IP throttle, given firms behind shared NAT.

The prod-verify job was rerun only after this mechanism was proven; its
timeout was not raised. Recorded by Sanjeev Kumar.

## December 3 - actor-lock race test read a stale waiter query

**Implemented** (merged in #719 as `d934645c1`; the full CI dispatch
47221798094 on main `9c99f650a` passed all 32 PostgreSQL shards and their
aggregate "Postgres + pgvector validation"; the change is test-only).
History: on PR #718's CI (run 47070113981, job 144127068178, merge ref on
`ce718f420`), "Postgres + pgvector shard 11/32" failed once:
`test_private_event_actor_overlap[matter-patent-correction-dispose-same-actor-autoflush]`
asserted `'FROM companies' in waiter["query"]` but the waiter's query was the
`SELECT users ... WHERE users.id = $1` it ran just before. The same shard
passed on `ce718f420` in full CI 47069757038 (job 144125848184).

Cause: the test harness, not product lock order. A plain `SELECT` cannot wait
on a row lock. The observer reads `pg_stat_activity` and
`pg_blocking_pids(pid)` in one statement. PostgreSQL caches `query` and
`state` once per observer transaction, while `pg_blocking_pids()` and
`wait_event_type` read live. So a poll that straddles the waiter's next
statement pairs the old query text with the new blocker. Checking
`wait_event_type` would not catch it, because that column is live too.

Evidence (local PostgreSQL 17):
- A direct demo in one observer transaction showed the waiter as
  `idle in transaction` with its previous statement, `wait_event_type`
  `Lock`, and the holder in `pg_blocking_pids`, while a fresh statement
  showed the `FOR NO KEY UPDATE` query as `active`.
- Forcing that interleaving in the real services (the waiter paused just
  before its `FROM companies ... FOR NO KEY UPDATE`; the observer cached
  activity there and polled in the same transaction) failed the old observer
  in 20 of 20 runs with exactly the CI message, and passed the fixed
  observer in 20 of 20.
- Without forcing: 50 of 50 old and 50 of 50 fixed runs of the failing
  variants passed, and the whole file passed (33 tests).

Fix: once `await_graph` sees the first service in the waiter's live blockers,
it takes a fresh snapshot and asserts on that. The paused first service keeps
the waiter blocked, so the fresh row names the statement that is waiting. It
still asserts the blocker, `state == "active"`, the `FROM companies ... FOR NO
KEY UPDATE` query and the NOWAIT probes. A new deterministic test,
`test_activity_query_snapshot_can_predate_a_live_blocker`, pins the
PostgreSQL behaviour the observer relies on.

## December 3 - private projection rebuild outgrew its 20,000-row bound

**Implemented** (deployed in `2888590b0`, #715, and verified in production on
2026-12-03; evidence in `docs/runbooks/release-signoff-2026-12-03-2888590.md`).
prod-verify 47043109787 passed all 17 suites. Maintenance `7n78n` rebuilt four
tenants, including `b9de7c48`, in 6m26s with no blockers; `6j5z4` then rebuilt
none. The unmodified `scheduler_inventory.py resume` passed and the cadence is
ENABLED.

History: after release `78d8b50` passed prod-verify 46956815667, the
first serial maintenance execution `caseops-private-projection-maintenance-hcm9p`
(2026-12-02 22:39-22:43 UTC) exited 2. Tenant `b9de7c48` failed with
`PrivateRetrievalInvariantError` ("Private rebuild exceeded its bounded
projection limit") while two other tenants rebuilt. The guarded scheduler
resume needs two clean executions, so the five-minute cadence stayed paused and
the release could not close. No API source changed between `a4c8b87` and
`78d8b50`; this is data growth.

Cause: `MAX_PRIVATE_REBUILD_PROJECTIONS = 20_000` was sized on 2026-09-01 from
9,820 rows. A read-only integrity execution (`d5nrr`) showed 19,751 live
projections and the blocker `active_generation_manifest_mismatch`; the rebuild
found more than 20,000 eligible rows. Maintenance logs show the tenant's
retired generation growing from 5,511 rows (2026-11-08) to 19,051
(2026-12-02 12:04 UTC), about 350-700 rows per post-verification rebuild, while
the other rebuilt tenants grow about 30. The tenant is rebuilt after every
production verification run, which writes into it and keeps its history. The
same bound also caps the embedding-reuse read and the tombstone ledger, so the
next rebuild of a generation above 20,000 rows would have failed again.

Fix: the bound is 50,000 (at least twice the observed 20,001), sized against the
maintenance job's 4 GiB and its 900 s deadline for a whole run of up to five
rebuilds:
- Local PostgreSQL 17 measurement, 49,990 matters with 4,000-character
  descriptions (the API maximum): a first full build took 240 s, a rebuild
  reusing that 49,990-row generation 234 s, and a traced third rebuild peaked
  at 586.5 MiB of Python allocations. The OS working-set probe returned zero
  and is not used as evidence.
- Production Monitoring (read-only, 2026-11-24 to 12-02): p99 memory
  utilization peaked at 24% of 4 GiB on every rebuild of this tenant at about
  18-19.7k rows. A linear extrapolation gives about 61% at 50,000 rows.
- Production time: single rebuilds of this tenant took 2m32s to 3m16s at about
  18-19.7k rows (about 110 rows/s), and the longest run (`ds2lz`, four
  rebuilds) took 6m32s. At 50,000 rows this tenant alone needs about 7.5 min,
  and a run that also rebuilds the other verification tenants about 11 min,
  inside 900 s.

Regression coverage (`apps/api/tests/test_private_retrieval_workflow.py`):
- `test_maintenance_rebuilds_a_tenant_beyond_the_previous_20000_row_bound`
  runs `_maintain` on a tenant with 20,002 matters and the production blocker,
  then rebuilds again so the reuse read also exceeds 20,000. On `78d8b50` it
  returns `blocked` with `PrivateRetrievalInvariantError`.
- `test_rebuild_above_the_bound_fails_closed_and_keeps_the_active_generation`
  proves a tenant over the bound still raises the safe detail, keeps the
  previous generation active and leaves no rows in the failed shadow.
- The capacity pin now records the 2026-12-02 observation.

Known effects of the larger bound:
- `GET /api/private-retrieval/integrity` runs the same integrity scan
  synchronously, and its live-source read is capped by the same constant. It
  used to stop at 20,001 rows; it now reads a tenant fully up to 50,001.
  Production `integrity_http_timing` scan_ms over 120 calls since 2026-11-20
  had a median of 967 ms and a maximum of 2,366 ms at about 20k rows, so expect
  several seconds near 50,000. The prod specs iplf-063b and
  saved-manifest-document-proof call this route.
- The integrity currentness reads bind every live source id of a type in one
  IN list. 50,000 is under PostgreSQL's 65,535-parameter limit; a bound above
  about 65,000 must batch those reads first.

Open: the bound buys time, not a cure. At the observed growth the tenant
reaches 50,000 rows in roughly two months, and a run that rebuilds it with the
other verification tenants approaches the 900 s deadline before then. Retire
production verification data from that tenant, or make the rebuild stream
instead of holding the tenant in memory, before that point. That follow-up is
**Missing**; this entry's status covers the bound fix only.

## December 2 - gaps found while fixing the Ram 2 Dec workbook

Recorded from the `fix/bugs-lll-20261202` audit.

- **Implemented (pending release)** - source audits for two mechanisms that
  let tester rows recur: object-URL downloads outside `apps/web/lib/download.ts`
  (`lib/download-audit.test.ts`, 16 offenders on the base commit) and silent
  render-time list caps outside `CappedList` (`lib/list-cap-audit.test.ts`, 35
  offenders on the base commit). Both carry reviewed allowlists with reasons.
- **Implemented (pending release)** - Workspace Assistant matter-module
  inventory test: a new matter tab must be an assistant source or a reasoned
  exclusion.
- **Partially implemented** - six lists are bounded by server limits with no
  total (credit ledger 500, IP imports 50, IP exports 25, hearing history 100,
  compliance runs 50, employee audit 100); the UI now states the limit, but the
  APIs do not page. The credit-ledger CSV export reuses the 500-row query.
- **Missing** - drafting MATTER RECORD lines for matter title, court, judge,
  client, opposing party and background are written raw into the prompt; the
  new fact lines are JSON-quoted. Quote the rest under prompt-injection tests.
- **Missing** - matter access gives the owner automatic visibility of
  restricted and team-scoped matters but not the Responsible lawyer; employee
  deactivation reassigns owners only. Product decision.
- **Missing** - legacy translated PDFs are redrawn on every download (no paid
  call); persisting the redrawn file would avoid repeated rendering.
- **Implemented (pending release)** - research answers could still idle in a
  transaction during retrieval. `test_research_answer_idle_transaction_20261126_postgres.py`
  failed twice in PR #714 CI (runs 46956737021 and 46977942631, shard 7/32,
  real `terminating connection due to idle-in-transaction timeout`) after the
  new tests moved it from shard 32 to shard 7; it passed locally, including an
  exact replica of shard 7. Mechanism, reproduced deterministically: the job
  pinned AUTOCOMMIT on one pooled connection, and any helper that ends its read
  transaction (statute retrieval before it embeds the query, an authority read
  after an error) returned that connection, so later corpus reads opened
  ordinary transactions that idled through embedding and reranking. Retrieval
  now reads through its own session bound to an AUTOCOMMIT engine view. New
  test `test_a_helper_that_releases_its_read_keeps_retrieval_out_of_transactions`
  calls the real `_release_read_transaction` and fails on the old code. Only
  `research_answers.py` used the pinned-connection pattern. Which helper rolled
  back on the CI runner is not proven.
- **Missing** - the Workspace Assistant documents source (since 25 Nov) loads
  every `MatterAttachment` row with all columns, including extracted text, on
  each render; an ask renders twice. Load only the listed columns.
- **Missing** - the "Web (typecheck + vitest + build)" job has almost no
  margin under its pinned 15-minute limit
  (`test_web_native_worker_ci_20261114.py`). Hosted ubuntu-24.04 runners fall
  into two speed classes: vitest takes 6.0-7.6 min on the fast one and
  9.3-10.2 min on the slow one, where every vitest phase (environment, setup,
  import, tests) is about 1.3x slower. On the slow class the job took 14.1 min
  on main (run 46899880717) and 13.8-14.1 min on two other branches (runs
  46928480955, 46907092994). PR #714
  (395 files against 370) took 14.8 min, and one attempt was cancelled 3 s
  past the limit (run 47005505274). Split or shard vitest so the job fits the
  slow class with margin; do not raise the limit.
  Partial relief on 6 Dec, which does not close this entry: the image build
  moved to its own job, and the required check of the same name became a gate
  that needs that job and the web job (now shown as "Web checks (typecheck +
  vitest + Next build)", still limited to 15 minutes). Over 109 jobs from 1 to
  6 Dec, 25 ran on the slow class and 5 of those were cancelled at the limit.
  Without the image build the slow-class job takes 758 s at the median and
  793 s at worst, 107 s under the limit. Its vitest step grew from 527 s to
  624 s at the median in those six days, so that margin lasts one to two
  weeks. A further split joins the gate's `needs`; the required check name
  does not move.

## December 2 - mobile source gate red on new tar advisories

**Implemented** (PR #710, merged to main as `d0a8bd8e` on 2026-12-02 14:12
UTC, proven on hosted CI on the PR and on main). "Mobile source gates" failed
on every main push from `0f5c32034` (2026-12-01 22:45 UTC) to `a4c8b872`.
Both "Installed mobile dependency audit" jobs stopped at
`npm-tooling.mjs --audit-cli`. The check is not required, so releases
continued, but main showed red.

Cause: 18 advisories published 2026-12-01 19:27 to 2026-12-02 01:45 UTC
(17 high, 1 moderate) affect tar below 8.0.0 (GHSA-7c32-79xj-j3jp: below
8.0.2). The npm 11.12.1 CLI vendored for mobile builds bundles tar 7.5.22.
No npm release ships tar 8; npm 11.21.3 and 12.2.3 still pin tar ^7.5.22.
tar 8 is a new API (promises and web streams), so it is not a drop-in.

Second defect: the gate printed `NPM_TOOLING_REFUSED`, not
`NPM_TOOLING_ADVISORIES_FOUND`. Node 24 appends the assertion diff to a
labelled `assert.deepEqual`/`assert.equal` message, and the label check
required the whole message to be the label. Every diff-carrying tooling
label became the generic refusal.

Fix:
- `npm-11.12.1-caseops-security.tgz` December 2 layer
  (`92580c9ba2c0d29f87ce4f23d8a420a9e33a75962c808d5a0c1301cf3feab1d4`):
  official tar 8.0.5, every file byte-identical, as private
  `tar@8.0.5-caseops.1`. An added `caseops-v7-compat.cjs` entry gives npm's
  unchanged callers (pacote, node-gyp, libnpmdiff, npm `lib/utils/tar.js`) the
  tar 7 stream forms. Orphaned `@isaacs/fs-minipass`, `chownr` and `yallist`
  are removed. Only four parent `tar` ranges change. The builder refuses any
  other change, and the layer reproduces byte-for-byte on Ubuntu 24.04.
- The advisory inventory maps the private version to upstream tar 8.0.5, so
  tar 8 advisories still fail the gate.
- The gate reports `NPM_TOOLING_ADVISORIES_FOUND` with each package, GHSA id,
  severity and range. Labels are read from the first message line only.

Evidence:
- The real bulk-advisory audit of the new artifact returns 0 advisories.
- On Linux (`node:24`) and Windows, the old and new bundles give identical
  results for every tar path npm uses: pacote extraction of 11 tarballs, a
  directory pack, `npm pack --json`, `npm diff`, and both node-gyp forms.
- Full mobile `npm ci` trees are identical by path, mode and SHA-256 (Linux
  31,639 entries, Windows 31,720), with identical hidden lockfiles. `npm ls`
  reports no problems.
- The first shim hung when the input continued after the archive end; a
  regression check now covers that case.
- `rebuild-picomatch-compat.test.py`: 17/17 on Ubuntu, including the new
  scope tests.
- `npm-tooling.test.mjs`: the new tests pass. The remaining local failures
  are this workstation's Windows ACL and deadline refusals, which unchanged
  main reproduces.
- Hosted CI on the PR head `c4576d2c`: 74 checks passed and 2 were skipped,
  including "Mobile source gates" run 46879629430.
- Hosted CI on main `d0a8bd8e`: "Mobile source gates" run 46899880352 passed
  all 7 jobs, including both "Installed mobile dependency audit" jobs. CI
  46899880717, Security 46899880607 and CodeQL Advanced 46899880462 passed.
- The web image's build stages run `npm ci`, `prune --omit=dev` and
  `run build` through this bundle. On Linux the old and new bundles give
  identical web trees (25,958 entries after `npm ci`, 20,701 after the
  prune). The runner stage does not copy the vendored npm; web releases from
  `d0a8bd8e` onward build with the new bundle.

Re-audit when npm ships tar 8 or a patched tar 7, and replace this layer with
the official npm release then.

## December 1 - secret-scan gate failed every deletion-only change

**Partially implemented** (landed in code on
`fix/secret-scan-deletion-only-20261201`, not yet proven on hosted CI). The
required "Secret scan (gitleaks)" check failed PR #693, a three-line import
deletion, with `Scanner did not attest nonzero scanned bytes` (Security run
46335570155). The tree scan was clean at 114.6 MB. Gitleaks reads only added
lines, so the history walk honestly reported 1 commit and 0 bytes, and the gate
rejected every 0-byte receipt. Any change that only deletes, renames or cleanly
merges was blocked.

`scripts/security_secret_scan.py` now accepts 0 history bytes only when all
of these hold:
- the scanner attests at least one commit;
- `git log --numstat` over the same walk and remerge diffs shows no added line,
  no binary change and no unparsable row.

The receipt records the proof as `zero_bytes_proof`. A 0-byte tree scan, a
0-commit history and a 0-byte walk that Git shows adding content all still fail
closed, and the empty-commit canary is unchanged.

Evidence: 10 new tests in `scripts/tests/test_secret_scan_gate.py`, including
real-gitleaks deletion-only push and pull-request merge canaries. The new tests
fail on the old code, and the suite passes 107/107 locally. The fixed script
completes on the real #693 merge `2766761c`, where the old script fails. Close
after the hosted Security run on the PR and on main passes.

## November28 - gaps found while fixing the Nov 27 workbooks

Recorded from the `fix/bugs7-20261127` audit and its independent review. Code
fixes for the reported rows are in that branch; these remain open.

- **Missing** - global judge and bench alias writes are gated by
  `court_sync:run` (`api/routes/judge_mapping.py:40`), which
  `services/capability_catalog.py:13,85` grants to owner, admin and partner of
  every tenant. Any tenant's staff can write cross-tenant reference aliases.
  Owner decision: restrict to platform administrators.
- **Missing** - portal users are not bound to one client (`PortalUser`,
  `db/models.py`; `services/client_kyc_documents.py` `_portal_client`,
  `services/portal_matters.py` `submit_matter_kyc`). A portal user with a client
  grant can list, upload and submit KYC for every client on that matter.
- **Missing** - KYC documents are company-scoped, not wall-aware
  (`services/clients.py` `_get_client_model`). A wall-aware rule would refuse
  KYC list, open, upload and review when a linked matter walls the member out.
- **Missing** - `clients.internal_notes` accepts and returns a full Aadhaar
  number; every other KYC text field refuses or masks it.
- **Missing** - update endpoints turn `null` on a required field into a 500,
  not a 422: matter title, practice area and forum level
  (`schemas/matters.py:254,276,277`), task title/status/priority (`:663,666,667`),
  deadline due date and title (`:723,725`), billing profile
  (`schemas/matter_billing.py:86-101`), outside-counsel spend description
  (`schemas/outside_counsel.py:79`).
- **Missing** - date pairs still unchecked: calendar provider event candidates
  (`schemas/calendar.py:345`), court order stay date (`schemas/matters.py:947,978`),
  async audit export range (`schemas/audit.py:13`), settlement import period
  (`schemas/production_safety.py:320`), contract term suggestions
  (`schemas/contracts.py:405,432`), contract renewal date, IP renewal due date,
  matter filing date against next hearing.
- **Missing** - no Microsoft 365 OAuth flow consumes
  `TenantMicrosoft365Configuration`; it feeds readiness only, and
  `connector_health.py:643-650` reports Outlook Calendar health from it rather
  than from the Outlook configuration the sign-in uses.
- **Partially implemented** - court catalogue: no migration creates
  Allahabad, Calcutta or Gauhati High Court rows, so their benches are not
  seeded; Allahabad's official site is not on a government domain and is not
  linked.
- **Partially implemented** - the case-tracking bookmark list stays unbounded
  for callers that send no `limit`; its keyset cursor orders by `updated_at`,
  so a refresh while paging can skip or repeat rows.
- **Partially implemented** - Radix tooltips do not open on touch, so phones
  still get no visible explanation for icon-only buttons (accessible names are
  present).
- **Missing** - retired KYC files are kept indefinitely; no retention policy.
- **Missing** - invoice `payment_adjustment_minor` is unbounded and can produce
  a negative balance on the path without a billing profile
  (`schemas/billing.py:87`, `services/matters.py:7229`); owner decision on
  whether negative adjustments are allowed.

## November30 — maintained Android SDK consumer source remains disabled

**Partially implemented** at the canonical Mac consumer boundary (J20/M22,
US-MOB-01/02/08); bug **Not fixed**, release **NO-GO**. A task-owned checkout
adds a descriptor-held input lease through the existing strict target-group
cleanup, final whole namespaces, finite own-Maven fencing and source/fixture
inventories. Default wrapper, dual-JDK, private-empty-Maven, no-paid and TLS
guards remain. The source-owned generation registry is EMPTY and the separate
Python supervisor role is UNBOUND; unknown mode cannot fall back to upstream.
No active iOS source or already-built iOS artifact is relabeled.

The new lease has an explicit source-derived22000-observation/512MiB-read/
864-descriptor scope conditional on745 installed nodes. The legacy20-second/
5000 inspector and all producer limits remain unchanged. Public Node fixture
success is not adapter, Groovy, Gradle or installed-layout acceptance.
Complete producer attempt09 failed the unchanged RSS guard at67.283s; its
numeric RSS/stage were unobserved. All six groups and descriptors closed, but
successful final source/input/compiled/output checks were unreached. Failed
outputs cannot be consumed. Fresh runtime qualification, complete SDK,
installed manifest, exact57 resolution views, APK/native83 and store proofs
remain open. See the [source boundary and controls](mobile/ANDROID_MAINTAINED_SDK_CONSUMPTION_2026-11-30.md).

## November26 - statute vector index is an operator-run, unscheduled job

**Partially implemented** (J05/M04, MOD-TS-017, FT-117..FT-122, NFT-026,
SEC-034). Migration `20261126_0101` and `services/statute_vectors.py` add
section-level vector retrieval over verified statute text; landed in code on
`feat/statute-vector-retrieval-20261126`, not deployed. Open operations gaps:

- The index is built by `python -m caseops_api.scripts.embed_statute_sections`
  run by an operator (`docs/runbooks/statute-vector-index-2026-11-26.md`). It is
  not in `infra/cloudrun/scheduler-inventory.json` and does not run after
  `caseops-seed-statutes` in `scripts/deploy-prod.sh`, so a seed that changes
  verified text leaves the changed sections out of semantic retrieval until the
  job runs. Fail-closed: the read path re-checks selectability and the source
  hash and version, so stale text is never returned.
- Live use is gated by `CASEOPS_STATUTE_SEMANTIC_RETRIEVAL_ENABLED` (default
  off), so building the index cannot change answers before the benchmark gate.
  The `voyage-4-large` similarity floor (0.30) is provisional until the
  production benchmark's calibration confirms it; no production rating exists.
- HNSW uses `m=16, ef_construction=64` and the default `hnsw.ef_search=40`
  (candidate pool 40 chunks), measured locally at 7,198 chunks (2 ms, index
  chosen without hints). Not measured on Cloud SQL.

## November25 - DataTable data contract (EH-B4-02 progress)

**Partially implemented.** The shared web `DataTable` filtered, paged and
sorted only the rows it was given, so every caller that passed one server page
showed a partial list as the whole (Matters and Contracts, Nov 24 workbook).
Callers must now declare `completeData` or `server` (type-checked, with a
`@ts-expect-error` test); Matters and Contracts use server search, paging and
totals. EH-B4-02 stays open for non-DataTable list reads (watch workspace,
`/app/ip` linked-docket picker) - no repository-wide guard for those yet.

## November24 — populated-team removal ran a per-docket IP role fence

**Partially implemented** (J14/M13/US-040, NFT-001, SEC-002/003/004). Removing
a member from a team, deactivating it or deleting it, when the team has any
Matter, grant or ethical wall, ran the tenant-wide IP role fence one docket at
a time: about a dozen queries per active docket, three passes per change, two
of them while the actor's and target's Membership/User rows were locked. Cloud
Run returned 120-second 504s at production docket counts. The November14
unused-team shortcut (PR #621) did not cover populated teams.

Fix (`services/matter_access.py`, `services/teams.py`):
`operational_ip_role_membership_ids_by_docket` returns every docket's live role
memberships in a fixed number of queries. Each query reads one table filtered
by tenant and rows are matched to dockets in Python: an `IN (subquery)` version
was planned as a nested loop on freshly loaded tables and took 56 s for one
query on the 10,000-docket fixture, so no query joins the docket set.
`stably_accessible_ip_docket_ids` replaces the per-docket
`can_stably_access_ip_docket` loop with one set of queries per role membership.
Decisions are unchanged: the same three fence passes, the same 409 codes,
blocked ids, audit rows, lock order and wall/grant/restriction/team-scoping
rules. The per-docket functions stay for other callers and serve as the
reference in tests. Identity locks are still held for the two revalidation
passes, which are now a constant number of tenant-wide reads.

Tests:
- `tests/test_teams_populated_fence_equivalence_20261124.py` (SQLite and
  PostgreSQL): one tenant with linked and unlinked dockets, every role source
  (Matter roles, tasks, deadlines, coverage with pending and emergency cover,
  IP deadlines and assignments, obligations, JSON hearing attendee, reminder
  and escalation lists), walls (active, scheduled, expired, revoked, team),
  grants (unbounded, bounded, future, revoked, team), restriction, inactive
  identities and a second tenant. The set-based role map and access set equal
  the per-docket functions for every membership and docket, before and after a
  removal, deactivation and deletion, with team scoping on and off. Thirteen
  Teams changes return the same 409 detail or success and audit row as the
  per-docket fence, and fail if a per-docket helper is called.
- `tests/test_teams_populated_work_bound_20261124_postgres.py`: 10,000 active
  dockets, 200 Matters, about 6,400 live role rows, three target roles
  including JSON attendee and reminder entries. Measured locally on PostgreSQL
  17: the previous code issued 269,983 statements for one unscoped removal,
  179,976 of them while identity rows were locked, loaded 30,000 docket and
  14,951 Matter entities and read 92,983 rows (about 70 minutes on a loaded
  workstation). The new code issues 57 or 58 statements, 41 or 42 while
  locked, loads the 3 affected dockets and 1 Matter, and reads about 49,840
  rows, for removal, deactivation and deletion with team scoping on and off.
  The test asserts at most 80 statements, 60 while locked, entity loads
  bounded by the affected dockets, and rows read linear in dockets plus live
  role rows. It does not run ANALYZE, so it also covers stale statistics.
- Updated `test_teams_zero_dependency_fence.py` and
  `test_teams_work_bound_20261114_postgres.py`, which named the per-docket
  helper; the zero-dependency and full-fence assertions are unchanged.

Open: hosted CI, a release, and a production measurement of a populated-team
change. Global scoping enablement uses the same fence and is now set-based too,
but it was not separately measured. The other per-docket callers in
`matter_access.py` and `matters.py` are bounded by one Matter's dockets and
were not changed.

## November24 — Teams removal scale and event-loop class after issue 611

**Partially implemented.** J14/M13/US-040, NFT-001, SEC-002/003/004.
Recorded by the issue 611 reconciliation. The unused-team bound and the sync
Teams routes from `1bc2ed101` are deployed in 609914f5a. AI-TEAM-01 passed on
desktop and phone in exact-release prod-verify 45388561841. Open:

- A team with any Matter, grant or wall still runs
  `_operational_ip_role_fence_snapshot` over every active IP docket in the
  tenant. It runs at least six role queries per docket, plus the Matter
  role queries for linked dockets. It does this three times per mutation, and
  two of those passes run while the actor's and the target's Membership and
  User rows are locked. For a populated team in a tenant with about 10,000
  dockets, that is at least 180,000 queries per removal. It has not
  been measured, but it can exceed the 120 s request timeout. While it runs,
  logins for those identities wait on the same rows and fail at the 5 s lock
  timeout. Batching the role sources, including the JSON hearing attendee and
  reminder lists, needs its own PostgreSQL-proven design.
- The November 22 entry below still applies: other `async def` routes run
  synchronous DB work on the event loop. A long request on one of them can
  freeze its container after Cloud Run returns 504, so the next request sent to
  that container hangs. That is the inferred cause of the November 14
  later-login 504s.

## November24 — bounded synchronous audit export and IP filing bundle cap

**Partially implemented: landed in code with tests; not merged, deployed or
verified in production.** These are the two server-side follow-ups that the
issue613 download-body candidate (PR #655) recorded as open.

- `GET /api/admin/audit/export` loaded every row of the window into memory, and
  a `since` without `until` had no upper bound. It now counts the window with a
  bounded `COUNT(... LIMIT cap+1)` and streams rows in (created_at, id) order
  through a server-side cursor (`yield_per` 1,000), so at most one batch of rows
  is held at a time, and sends one response chunk per batch instead of one per
  row. One download holds at most `AUDIT_EXPORT_MAX_ROWS` = 50,000 rows, about
  24 MB of JSONL or 15 MB of CSV at ~480 bytes a row. Measured locally on
  SQLite through the test client, 50,000 rows took 6.1 s (JSONL) and 11.5 s
  (CSV); with one chunk per row they took 51 s and 56 s. On local PostgreSQL
  17 through the server-side cursor they took 11.5 s and 17.0 s. That leaves the
  120 s Cloud Run and browser deadlines room for network transfer; no timeout
  was raised. A wider window gets a typed 422 problem
  (`audit_export_row_cap_exceeded`, `row_cap`) before any byte is sent, and the
  refusal is audited as `audit.exported` with result `denied`. An open `until`
  is pinned to the request time. If rows committed late push the counted window
  past the cap while it streams, the stream aborts instead of ending as a
  complete-looking file. An explicit `limit` at or under the cap still returns
  the first rows; a larger `limit` no longer bypasses the cap (it used to be
  clamped silently to 100,000). CSV/JSONL format, tenant scoping, the
  `audit:export` gate, export auditing and the 30-day default are unchanged.
  The admin page already shows the problem's `detail`, so no web change.
- The IP pleading filing bundle (`/api/ip/.../filing-bundle.zip`) is built into
  a buffer that refuses any write past `max_attachment_size_bytes` (25 MiB), the
  limit for any single file. An oversized bundle stops while it is built and
  returns a typed 422 (`ip_filing_bundle_too_large`, `max_bundle_bytes`).
- The Matter court-filing bundle (`services/filing_bundle.py`) read every
  selected exhibit into memory and zipped them with no total cap. It now stops
  reading exhibits once their stored size passes `max_attachment_size_bytes`,
  builds into the same capped buffer, and returns a typed 422
  (`matter_filing_bundle_too_large`, `max_bundle_bytes`).
- Security: the synchronous export did not apply the IP ethical-wall audit
  filter that the async job applies, so an admin walled off an IP docket could
  read that docket's audit rows, or infer them from the row count. The filter
  is now one shared function (`visible_ip_audit_events_filter` in
  `services/audit_exports.py`) used by the async job, by both the cap count and
  the streamed rows of the synchronous export, and by the Matter audit list,
  count and export. The Matter audit path had the same gap: a Matter-IP link
  event names the docket, and a member who can see the Matter but is walled
  off the docket saw it. Other audit reads were checked: the IP docket audit
  list is scoped to an already-authorized docket, employee audit reads only
  employee and membership targets, and activity reports read only a per-tenant
  latest timestamp.
- Evidence: `apps/api/tests/test_audit_export_bounded_20261124.py` (with a
  `_postgres` replay that also asserts the server-side cursor),
  `apps/api/tests/test_ip_filing_bundle_size_cap_20261124.py` and
  `apps/api/tests/test_matter_filing_bundle_size_cap_20261124.py`. Every test
  fails on the previous code.
- Still open, recorded follow-up: the async worker (`run_export_job`) still
  loads up to 500,000 rows and the whole artifact into memory before storing
  it.

## November25 — hollow caplog PII/secret assertions in native tests

**Partially implemented.** Alembic's `fileConfig` (default
`disable_existing_loggers=True`) silences every logger imported before the
session's first migration, so `secret not in caplog.text` checks were vacuous
in normal ordering. A shared `live_logs` fixture (`apps/api/tests/conftest.py`)
now guards 11 tests in 8 modules; injected-sentinel runs proved them live,
except the tracestate test, which needs the opentelemetry extra (CI only).
Remaining: new absence checks must opt in to `live_logs`; capsys-based stderr
checks were not assessed. Evidence: `docs/STRICT_BUG_TASKLIST_2026-04-22.md`,
section "November24 — issue #513 public lead failure observability".

## November24 — async routes ran synchronous database work on the event loop

**Partially implemented.** Code and a CI-enforced check are on branch
`fix/async-routes-blocking-db-20261124` (PR #656). Not merged, released
or verified on a deployed revision.

FastAPI runs an `async def` route on the event loop and a `def` route in its
worker threadpool. A synchronous SQLAlchemy call made directly in an `async def`
route freezes every request on that instance until it returns. On 2026-11-14 a
slow async Teams route blocked the loop; after Cloud Run returned a 504, the next
request routed to that container (a login) also hung and returned a 504. PR #644
fixed the same shape for the Admin ethical walls read (November22 entry).

Inventory on origin/main 609914f5a: 555 `async def` routes under
`caseops_api/api`, of which 515 used the request `DbSession` on the loop.

- 501 awaited nothing and are now `def`: `ip_operations` 168, `matters` 109,
  `companies` 23, `calendar` 22, `notifications` 19, `authorities` 17, `portal`
  16, `mailbox` 15, `clients` 13, `portal_ip` 13, and 86 in 21 smaller modules.
- 14 must stay async (they read an upload or raw body) and now run their
  synchronous work through `run_in_threadpool`: employee import preview; IP
  document upload and new version; IP import file upload (error-path rollback);
  IP portfolio export and retry (admission write); inbound email webhook;
  matter court-sync pull; matter attachment retry and reindex; SendGrid and
  WhatsApp webhooks; Pine Labs webhook (`handle_pine_labs_webhook` is now
  synchronous and takes the raw body and headers); the recommendation
  strategy capability check.
- Unchanged: 15 async routes that already offloaded all session work, and 25
  async routes with no session that do only in-memory work (health, build,
  metadata, templates, static catalogues).

One reviewed exemption: the two portfolio export routes pass the session to
`dispatch_portfolio_export` on the loop. It awaits the async Cloud Tasks client;
its only session work ends the already-committed admission transaction.

Proof:

- `apps/api/tests/test_async_routes_event_loop_20261124.py` scans every route
  under `caseops_api/api`. It fails when an async route takes a `DbSession` and
  awaits nothing, uses its session outside `run_in_threadpool`/`to_thread`/
  `run_sync` arguments, or calls a listed blocking primitive. It has a
  positive-control sample and fails on stale exemptions. Run against origin/main
  it reports 519 violations across 515 routes; it passes on the branch.
- `apps/api/tests/test_async_route_loop_responsiveness_20261124.py` holds the
  dashboard summary (converted to `def`) and the employee import preview
  (offloaded) inside their database service and requires a concurrent
  `/api/build` to answer within 1 s. Both cases fail with `TimeoutError` on the
  origin/main route modules and pass on the branch.

Still open:

- Merge, release, and a deployed check: hold a slow request on one instance and
  confirm a concurrent health check and login still answer.
- The check reads route bodies only. Async dependencies and middleware are not
  scanned (none does database work today; `get_db_session` closes the session
  on the loop by design), and a service that opens its own session is caught
  only when the route calls a listed primitive directly.
- `dry_run_current_company_matter_import` still parses the document manifest
  and ZIP entry names on the loop (CPU only, bounded by upload limits).
- About 500 handlers now run in the threadpool (AnyIO default: 40 threads), so
  they run concurrently wherever an instance serves more than one request.
  Production runs at concurrency 1.

## November24 — Android compiler classpath gap

**Not fixed; replacement release remains NO-GO.** The actual `a782b66d`
Android QA build failed before native compilation because the retained Expo
compiler plug-ins do not publish their current base versions for Kotlin
2.4.21. The earlier successful dependency inventory covered compile/runtime
and buildscript views, omitting compiler plug-in classpaths. Its QA-scoped
supplier closure does not establish full SDK or APK acceptance. A plug-in-only
V2 upgrade also changes generated runtime APIs and is incompatible with the
retained runtime. Preserve the failed build, repair the supported version
combination, extend the actual task-input inventory, then complete the actual
APK/AAB and unchanged native acceptance. See
[the exact failure and retained evidence](security/ANDROID_SUPPLIER_REPAIR_2026-11-23.md#24-november-actual-compiler-dependency-failure).

The isolated source repair selects the published Kotlin 2.4.20 intersection
without changing the Expo runtime or plug-in base versions. The maintainer's
fixed boundary, immutable fix ancestry and 19 fresh zero-finding candidate
queries support that deliberate pin supersession. Complete affected Node
modules report 638 passes and two existing Windows-only skips. Native-build
verification remains **Inconclusive**; full selected compiler/task supplier
capture, Groovy controls and actual APK/AAB acceptance are still required.

## November23 — Android release supplier closure

**Partially implemented; replacement release remains NO-GO.** Actual native
Gradle resolution and fresh advisory queries found affected app runtime and
build suppliers, including an obsolete WebView AGP classpath and suppliers
bundled in Gradle itself. A scoped minimum-version repair is being verified;
the supporting Maven/local plugin outputs and bundled tools also require
complete supplier and licence reconciliation. Candidate metadata is not proof
of resolved, rebuilt or tested Android bytes. Full 83-case native acceptance,
the replacement signed AAB and submission remain open. See
[the measured finding and acceptance requirements](security/ANDROID_SUPPLIER_REPAIR_2026-11-23.md).

## November23 — targeted root dependency security repair

Partially implemented. The new candidate replaces affected Vite/Undici and the
associated Rolldown supplier, with actual local ci, strict audits, complete
parser/notice regressions and web/E2E typing. Full current-source CI, normal CSS
build, public-content browser replay and all14 qualification gates remain open;
no native, signing or deployment credit transfers from FDD. See
[the dated evidence record](security/ROOT_DEPENDENCY_SECURITY_2026-11-23.md).

## November22 — intermittent Admin API stall under SQLite release CI

**Implemented.** Released 2026-11-23 in e3e40fc38 (PR #644): API revision
caseops-api-00532-zm4 and web revision caseops-web-00508-b67 serve 100%,
exact-release prod-verify dispatch 45254312649 passed, and the private
projection cadence resumed through its guard after clean executions drc56 and
56cqz. The two Admin ethical walls journeys run in the app suite, not in
prod-verify; both passed in main CI run 45191342078 on the merge commit. Root cause found 2026-11-23. In
release CI run 45000524482 the Admin page's API calls stayed pending for more than
15 s on desktop and 30 s at 393px, so the Admin ethical walls card was held from
the 2026-11-22 release. Two Admin reads formed a deadlock in the single API process:

- `GET /api/matters/ethical-walls` was `async def`. Its audit write waited for
  SQLite's write lock on the event loop, freezing every request teardown.
- `GET /api/admin/tenant-ai-policy` flushed a default policy row and never
  committed. It held the write lock until its teardown, which needed that loop.

While the loop was frozen, finished requests could not return their connections,
so the rest of the burst failed with `database_capacity_exhausted` and
`database_temporarily_unavailable` 503s after 30 s. A concurrent burst of the
Admin page's 17 reads reproduced it on every run (60 of 153 requests were 503s).
Each fix alone removes it. Both ship: the walls read is now sync, and the policy
read rolls back its unsaved default row before returning, so it no longer holds
the write lock. `apps/api/tests/test_admin_concurrent_reads_20261123.py` fails on
the old routes and passes on the fix. The walls card is mounted again. Production
is not exposed: the API runs at Cloud Run concurrency 1, so one instance never
serves the concurrent reads the deadlock needs. Open, not fixed: other `async def`
routes still write synchronously on the event loop, and a read that leaves an
uncommitted write holds SQLite's lock until teardown. Both remain possible
CI-only stall sources. The first is addressed in code by the November24
async-route entry above.

## November22 — walled admins could change walls and grants on their Matter

**Implemented in code; release proof pending.** Found while building the Admin
ethical walls screen (J14/M13, SEC-004). The Matter access writers in
`services/matter_access.py` checked only the owner/admin role and loaded the
Matter by id, so an admin walled from a Matter could lift its own wall, add
walls, grant itself or others access, or read the access panel by id.

Policy: **an ethical wall overrides the admin role; restriction does not.**
Admins remain the access managers of restricted Matters and IP dockets they
cannot read, but never of a record that walls them out. Owners are exempt.

Fix (PR #634, narrowed on the release integration branch):
`_lock_matter_access_responsibility_fence`, the shared fence of
`add_ethical_wall`, `remove_ethical_wall`, `add_access_grant`,
`remove_access_grant` and `set_restricted_access`, and the `list_access_panel`
read call `_refuse_walled_matter_access_manager`. It uses
`walled_access_manager_target_ids`, which applies the wall test every read uses
(`_wall_subject_filter` with `_active_wall_window`: an active, unrevoked wall on
the membership or one of its active teams). A walled actor gets the audited
`access_denied` row and the read's "Matter not found." 404, with
`commit_denial` respected for access-review finalization. The check runs under
the Company lock the Matter access writers take. The admin wall directory read
lists only Matters the actor may open.

The first version used the full read rule (`assert_access`), which also refused
an admin on a restricted Matter it had no grant on. PostgreSQL CI caught it
(`test_postgres_matter_counsel_current_acl[wall]`: an admin restricts a Matter,
then grants). Narrowed to walls only.

Tests: `tests/test_ethical_walls.py` (a walled admin gets an audited 404 on all
seven access calls with the ACL unchanged; an unwalled admin and a self-walled
owner still manage; cross-tenant 404) and
`tests/test_20261122_walled_admin_access_management.py` (an unwalled admin
restricts a Matter, cannot read it, and still reads the panel, grants, revokes,
walls and lifts the restriction). Mutation probe: removing the wall check fails
the walled-admin tests.

Inventory: `services/access_reviews.py` (finalize resolves its target through
the read rule, then the fence applies), `services/teams.py` (dependency probe
only), `services/ip_operations.py` (initial IP creator grants),
`scripts/bootstrap_ip_production_qa.py` (owner context). IP docket access
management and off-boarding are covered by the next entry.

Release proof still needed: hosted CI, PostgreSQL CI and a deployed check.

## November22 — walled admins and IP docket access, off-boarding grants

**Implemented in code; release proof pending.** The same walls-only policy for
the two remaining paths (PR #640, narrowed on the release integration branch).

- IP docket access management: `get_ip_access_panel`,
  `preview_ip_access_change` and `apply_ip_access_change` (through
  `_lock_ip_access_responsibility_fence`) call
  `_assert_ip_access_manager_can_open`. An admin walled from the docket gets
  the audited "IP docket record not found." 404; an admin without a grant on
  a restricted docket still manages its access. Owners are exempt; the IP read
  rule itself still does not exempt owners. Access-review finalization passes
  `commit_denial=False`. The existing expectation that an ungranted admin
  applying someone else's preview token gets 409 is unchanged.
- Employee off-boarding: `_build_offboarding_preview`, used by preview and
  commit, refuses with a name-free count when the acting admin is walled from
  some affected Matters (grants, assignee or other moved work). Refusing,
  rather than skipping, avoids leaving the leaver's grants on an inactive
  membership and a replacement without the expected access. An owner or an
  unwalled admin completes it. Restricted-but-unwalled Matters off-board as
  before.
- Off-boarding preview disclosure: rows on Matters the acting admin is walled
  from appear only in the per-type counts and the blocker's count, never with
  their Matter code, title or id. Other rows, including restricted Matters, are
  listed as before; owners see every row.

Tests: `tests/test_20261122_walled_admin_access_management.py` (walled admin
refused and audited for IP access and off-boarding; the walled admin's preview
carries neither the walled Matter's code, title nor id; an unwalled admin
manages a restricted IP docket it cannot read and off-boards grants on a
restricted, unwalled Matter; owner works; other tenant 404). Mutation probes:
removing the wall check fails its tests.

## November18 — a green CI does not supersede failed local acceptance

## November 22 — outside-counsel recommendation access

**Partially implemented.** J13/M12 recommendation history reproduced a matter
access leak in an isolated HTTP fixture. An administrator lost direct access
to one of two matters but the recommendation still returned both assignments
and 90,016 paise. The viewer's remaining visible matter accounted for 15 paise.
The candidate applies the canonical matter visibility predicate to each source
association before ranking or grouping spend. The regression checks direct
denial, grant restoration, an ethical wall overriding the grant, and the
owner's separate authorized view. The same regression is registered for
SQLite and PostgreSQL. Browser and production verification remain pending.

## November19 — deployed PR624, production Batch5 acceptance still open

**Inconclusive / NO-GO for complete certification.** Main e564 is live and all70
combined-main jobs plus complete Docker07/Windows replacement gates passed.
Exact-serving QA44446805801 fails Batch5 desktop; phone is unexecuted. Its20
other native invocations independently reconcile459 passes/17 declared skips.
The bounded repair addresses a discarded CDP streamed response body and the
Draft read-only harness's omitted, ordinary tenant teams-list GET. It preserves
single-fetch byte/hash/pixel proof, whole Draft DTO equality, all write/marker
fences and original deadlines. Focused45 cases and component compilation pass;
complete replacement/source/CI/deployed desktop+phone verification remain due.
Separate candidate diagnostic44467426442 passes all14 original desktop/phone
Batch5 bodies againste564; this is not the final canonical full-release run.
The earlier team timeout remains unidentified, despite two diagnostic passes.
Projection remains paused behind complete QA and two later clean executions.
See [the dated evidence](security/production-verification-2026-11-17.md).

**Partially implemented / Inconclusive; NO-GO.** Docker04 at7c6c retains a
complete4202-case PostgreSQL pass, but712/728 desktop passes with13 skips and
three failures. Mobile64 is unexecuted. All retained artifacts remain intact;
exact-project container/volume/network absence is independently checked.

Existing J08/M08 and J14/M14 own the repair: a current actor-visible intake
count must accompany the confirmed profile change, and bundled host filenames
must be translated only after owned-interpreter admission. Counts use the same
server predicate before commit, not partial loaded-row arithmetic. The failed
count-read control proves unchanged persisted profile and audit before retry.
Complete source, compilation, fresh security/CI, PostgreSQL and browser replay,
independent review and exact-serving production QA are still required. Private
projection cadence remains behind successful QA and two later clean executions.
See [the dated record](security/production-verification-2026-11-17.md).

## November17 — live release verification follow-up

**Partially implemented; NO-GO for complete certification.** Canonical retry
deployed mainacff with exact public identity, health and runtime checks; three
operational schedules resumed. Production44011493757 exposes four official IP
reference setup failures from a QA-bot/test-legal helper mismatch. Preserve that
failed partition and all still-pending roles. Route the four references
to the existing serialized reporting role without changing tenant guards. A fresh moderate Next16.4.2 advisory
also requires the16.4.6 runtime/compiler/license/TLS closure and new security,
Docker and deployed evidence. Private projection cadence remains held until
successful exact QA and two later clean executions meet the existing guard.
See [the dated release record](security/production-verification-2026-11-17.md).

Windows native follow-up: **Partially implemented; NO-GO** for complete
certification. Source6967 hosted CI passes, but the complete workstation
frontend retains three failures. Add independent whole Windows coverage and
physical native-child cancellation/closure fences without deadline waivers.
The approved two synthetic-view removal has exact backup/audit/readback proof;
48other preferences remain unchanged. Future IP18 cleanup uses only its own
acknowledged ID and separately records failures. Complete final source gates,
Docker inventory and exact-serving production QA remain required.

## November16 — PR621 integration verification

Partially implemented / Inconclusive; NO-GO. PR612 is merged at main736c15d3;
PR621 integrates its independently qualified safe timed observer without
removing fatal reporting, workloads or budgets. Its original hosted crash root
remains unproven. Native Windows controls exposed text-mode JSONL writes and
different descriptor/pathname ctime semantics; binary output and shared creation
identity are corrected with strict mutation/replacement regressions. Six native
identity controls pass; complete replacement diagnostic/launcher and Linux helper
modules, fresh hosted CI, canonical Docker and deployed workflows remain due.
See [dated evidence](mobile/CI_THREAD_DIAGNOSTICS_2026-11-12.md).

## November14 — settled native Firefox Connect readiness

Partially fixed / NO-GO. Source db725c01's full Android V1 attempt fails after
exact identity reads;0/17 native calls, independently closed session/control run.
Retain its journal and the candidate replay failures. Keep initial asynchronous
Connect wait-only; after PKCE/identity proof, handle a late IME once and seek the
settled control downward under the unchanged10-second budget. Fence late async
reads/geometry and retain the exact element for one protocol click, including
after MFA.60 focused Firefox regressions pass. The corrected canonical harness
completes primary/viewer/primary authentication and logout against the actual
M20 APK/backend; this earns no new-source build or83-case credit. New-source
platform builds, full native inventories and store readiness remain required.
See [dated evidence](mobile/NATIVE_V1_SETUP_2026-11-14.md).

## November14 — canonical native installed receipt compatibility

Candidate Implemented; native verification Inconclusive; NO-GO. Actual source6b
public native admission rejects the raw installed observation already accepted
by the canonical producer, because the runner requires a redundant nested build
reference. Preserve immutable receipts. Admit absent optional metadata, reject
conflicting copies, and compare every real native identity field while keeping
all independent build/source/hash/device/serving/viewer checks before credentials.
Complete original-runner regression188pass/2fail; corrected190/190, zero skips.
New source gates/builds/native suites remain required. Android source6b primary
and viewer native auth/selectors pass; formal83/platform counts remain0. See
[dated proof and retained failures](mobile/NATIVE_V1_SETUP_2026-11-14.md).

## November14 — retain intrinsic Node24 child failure output

Partially implemented / Inconclusive; NO-GO. Hosted672b2ed3 Mobile source child
exit1 has no retained TAP in its assertion. Add only bounded captured child
stdout/stderr/signal/overflow after completion; preserve all existing budgets,
counts and guards. Full Mac tooling456/456 and both real intrinsic CLI siblings
on official Linux Node24 pass, so root cause remains unmeasured. Fresh6b native
builds pass and Android APK is installed; its first current browser attempt
failed TLS before private admission and is retained with actual session absence.
Current formal83/platform acceptance remains due. See the dated native setup doc.

## November14 — CI optional notice audit consumer

Partially fixed / NO-GO. CI43556303195/shard4 failed the optional telemetry notice test's old --extra observability expectation after main moved to --all-extras. The complete five-case red module reproduces4pass/1failure. Update only the exact expected command; all eight related modules then pass149cases without skips, with notices, strict installed auditing and negative guards preserved. Hosted replacement and full native acceptance remain due. See the dated native V1 setup document for exact evidence.

## November14 — Disposable native workspace restoration admission

Partially implemented / Inconclusive; NO-GO. A pre-execution contract check found the exact normal manual-workspace restoration POST missing from QA owner-route admission. Permit only SOURCE-04/applyIpPolicy with an immediately observed configuration version and no automations or extra body fields; enforce before private admission and HTTP. Complete45-case Python module passes after original43pass/2failure. Actual API/native restoration remains due. See the dated native V1 setup document.

## November14 — Inbox native identity verification pending

Partially implemented / Inconclusive; NO-GO. Actual Android setup exposed native button hosts outside their RN card's accessibility subtree. Preserve the failed setup and passive frame/tree observation. Add exact per-notification action identities and fail-closed typed/label/frame checks, with single protocol dispatch. Complete V1 replacement180/180 passes locally; native replacement and full83/platform remain unverified. See `docs/mobile/NATIVE_V1_SETUP_2026-11-14.md` for exact evidence and the earlier failed environment attempt.

## 2026-11-14 — disposable native V1 setup gateway remains unverified

J20/M22, US-MOB-01/02/08 and SOURCE-01/03/04/06: **Partially implemented**;
production verdict **Inconclusive**, complete native release **NO-GO**. Retain the
unacknowledged synthetic bootstrap attempt; separate invalid probes measure403
for its omitted setup route and501 for workspace PUT, while an independent
read-only query finds zero target-tenant rows. Add only the exact API-origin
workspace PUT handler, keeping explicit route admission, marker, normal authority,
body and query/origin guards. Real TLS red/green proof retains seven original
failures; all119 fixture cases and11 route consumers pass with pinned runtimes.
The first ambient-Node child failures remain retained. Owner bootstrap, the
canonical one-row nonbillable entitlement, normal governance and both actual
83-case suites remain due; no role SQL, direct API bypass, expiry extension or
native-pass transfer. Preserve both source4265240f builds and the77-container park.
See [dated scope and evidence](mobile/NATIVE_V1_SETUP_2026-11-14.md).

## 2026-11-14 — complete installed API audit and optional telemetry repair

QG-SEC-004 / NFT-005, J14/M14; candidate **Implemented**, production verdict
**Inconclusive**, native release **NO-GO**. After the separately retained DNS
failure and repair, the expanded152-package audit found the optional telemetry
API1.45.1 advisory GHSA-mf5v-w3w3-f6cg. Update the coherent official1.45.2/0.66b2
cohort and retain the actual nine-case parser red/green proof. Add the omitted
util-http Apache notice with tagged-source/artifact provenance and exact image,
upload-context and deployment-fence checks. Security CI now installs the optional
extra before its unchanged strict audit. Complete related coverage passes112
cases/22subtests without failures/skips; all152 installed Mac distributions pass
dependency validation and strict OSV audit, independently reconciled by unique
canonical name and exact version. No waiver, native pass transfer or production
closure. Preserve every prior failed report. New-source CI/image and both native
suites remain due. See [telemetry evidence](security/otel-security-20261114.md).

## 2026-11-14 — newly published dnspython WKS audit blocker

QG-SEC-004 / NFT-005, J14/M14; candidate **Implemented**, production bug verdict
**Inconclusive**, complete native release **NO-GO**. Exact4ca30702 Security found
CVE-2026-128089 in the locked2.9.0 dependency after a compatible138-package
installation. The official2.9.2 patch is hash/license/provenance verified; the
API floor, targeted lock, image notice and integrity consumers are updated.
Ten bounded parser regressions retain six red assertions on2.9.0 and pass on
2.9.2. Complete scoped parser/notice/shared packaging coverage passes40cases
plus17subtests with no failures/skips; the complete normal-fixture API selection
also passes53cases/17subtests in the actual152-package Mac API installation,
whose dependency validation passes. Preserve unrelated lock records, earlier
notices, the original CI failure and all prior native evidence. Fresh complete
API installed audit/image/CI and both exact-source native suites remain due;
no advisory waiver or transferred native pass. See
[dated scope and evidence](security/dnspython-security-20261114.md).

## 2026-11-13 — foreground native session-expiry recovery remains unverified

J20/M22, US-MOB-01/02/08 and NATIVE-13: **Partially implemented**; bug verdict
**Inconclusive**; complete native release **NO-GO**. The actual c77076 iOS Core
run passed12 calls, left11 unexecuted after foreground session expiry, reconciled
all69 phases and23 closed/absent sessions, and passed postflight. Read-only native
session timestamps prove expired MFA; the gateway403 body/individual timing was
not captured and remains explicitly unmeasured. The root App now receives a
completed-cleanup notification for foreground JSON/byte rejection as well as
restore; only a separate public policy read may recover sign-in. No refresh,
business mutation, MFA expiry or compatibility rule is relaxed. Focused70-case
coverage passes; rebuilt complete Android/iOS acceptance remains required. See
`docs/mobile/NATIVE_SESSION_RECOVERY_2026-11-13.md` for exact evidence, failed
fixture/isolation attempts, unchanged bounds and current publishing dependencies.

## 2026-11-13 — iOS offscreen Files measurement replacement pending

### 2026-11-13 actual iOS Queue/Privacy failures retained

J20/M22, US-MOB-01..08, QUEUE-01/PRIVACY-01: the actual source391 QP attempt
executed both calls and failed their native visibility waits; all sessions,
controls and postflight cleaned up, with0 deletion submissions. Native hierarchy
proved the tall queue wrapper invisible while its typed child controls were
visible. The candidate now checks scoped visible controls, complete ordered row
identities and measured pagination/privacy inputs. A separate read-only native
candidate reached the older second-page task, exact parent and privacy cancel;
130 adjacent regressions pass. Canonical QP credit remains0/2 until fresh full
source/binary/backend/actor/registration acceptance. Implementation Partially
implemented, bug verdict Inconclusive, full native release NO-GO. See
`docs/mobile/NATIVE_IOS_FILES_MEASUREMENT_2026-11-13.md` for exact evidence and
preserved failed attempts; no source-based assumption is reported as measured.


### 2026-11-13 native Files replacement remains incomplete

J20/M22, US-MOB-01..08, FILES-01..17: source391 passed actual iOS Core23,
but its fresh Files attempt passed5 calls, failed FILES-06 and left11 unexecuted.
All14 created sessions closed; all21 provider originals were preserved with zero
owned private copies. The aggregate lifecycle postflight correctly remained
failed. An atomic WDA fact reader now preserves the existing identity, role,
visibility, geometry and timing bounds; the clocked regression and separate
read-only native candidate pass. Implementation Partially implemented, bug
verdict Inconclusive, full native release NO-GO pending rebuilt full acceptance.
See docs/mobile/NATIVE_IOS_FILES_MEASUREMENT_2026-11-13.md for exact artifacts,
original failure retention and the distinction between measured diagnostics and
an unmeasured original transport cause. Android and iOS83-case suites remain due.


J20/M22 / US-MOB-01..08: **Partially implemented / Inconclusive; NO-GO**.
Actual9d79 iOS Core23 passed; full Files17 retained16 passed calls and one
failed FILES-11 call, with complete postflight and session cleanup. Passive
native diagnostics separately measured redundant offscreen polling and a late
read overlapping the next action. The helper now completes one measured
observation before scrolling, preserves all visibility/identity/geometry guards
and original deadlines, and passes unit and actual read-only Simulator candidate
checks. Candidate credit is zero; a new source-bound cold full17 replacement is
required. Current unique9d79 passes are39/83 iOS and36/83 Android, independently.
Google Play version3 remains submitted/In review; Apple documentation review is
pending. See [dated evidence](mobile/NATIVE_IOS_FILES_MEASUREMENT_2026-11-13.md).

## 2026-11-13 — Android Files filename positioning remains under verification

J20/M22 / US-MOB-01..08: **Partially implemented / Partially fixed; NO-GO**.
At source9d79, Android Core23 passed all69 phases, but Files17 retained13
successful calls, three failed calls and one blocked case. The failures occur
before finding the same older baseline filename. Native observation found16
files, then independently revealed that exact row with bounded UiScrollable
positioning; no pagination or network defect is claimed. The Android details
helper now positions the filename before reading it, retaining exact identity,
hash, source-expansion and lost-acknowledgement checks. A before-fix regression
failed; the complete related60-case unit selection passed. A disclosed dirty
host-candidate replay verified the exact row and hash on the unchanged APK and
closed its session, with zero canonical case credit. Fresh complete native and
store verification remains due. The earlier route-preparation failure, all
failed case reports and the incomplete pagination hypothesis are retained.
See [dated evidence and store dependencies](mobile/NATIVE_FILES_FILENAME_POSITION_2026-11-13.md).

## 2026-11-12 — hosted timeout repair and static-analysis follow-up

J20/M22 release remains **Inconclusive; NO-GO**. Hosted shard3/32 now passes
in5 minutes48 seconds under the same12-minute limit. Three CodeQL test findings
are addressed by moving the deliberate clone interruption into a helper;
all identity, absence, recovery and original-source assertions remain. The
complete10-case module passed on actual PostgreSQL in72.046 seconds/all30 phases,
with source parity and complete database cleanup verified. Fresh CodeQL analysis
and alert verdict, full CI and remaining native/store acceptance stay open.
See [dated proof](mobile/CI_DATED_PROTOCOL_SETUP_2026-11-12.md).

## 2026-11-12 — dated PostgreSQL setup verification

J20/M22 release verification remains **Inconclusive; NO-GO**. CI shard3/32
exceeded its unchanged12-minute budget;41/127 completed cases do not prove green.
The two repeated historical setup paths now clone separately built, immutable
dated templates into a fresh database per test. Historical boundaries, native
DDL and race assertions remain unchanged. All145 cases across the three changed
modules passed on actual PostgreSQL (435 passing phases,261.903 seconds), with
fixture/source database absence and original server/database inventory verified.
The first failed catalogue-ID oracle and original canceled CI artifact remain.
The separate20-command logout source gate passed. Full new CI, native suites,
distribution packages and both store submissions remain open; no native case
credit comes from these database tests. See [dated proof](mobile/CI_DATED_PROTOCOL_SETUP_2026-11-12.md).

## 2026-11-12 — native completion cleanup remains open

J20/M22, US-MOB-01 through US-MOB-08: **Partially implemented; Inconclusive;
release NO-GO**. Actual c8dd Android Queue passed all phases; Privacy setup/call
passed but final teardown exceeded the unchanged480-second suite budget.
The narrow Android sweep correction passed70 protocol cases and an actual-app
logout in6.124 seconds, with one204, private controls cleared and session deleted.
This focused proof earns no full-suite credit. Original failed reports and
unknown original cleanup acknowledgements remain preserved and independently
reconciled. Main CI was canceled at PostgreSQL shard3/32's12-minute limit:
41/127 complete cases is incomplete, despite green source/security/CodeQL gates.
Neither store is submitted. See [dated proof](mobile/NATIVE_QP_CLEANUP_2026-11-12.md).

## 2026-11-12 — native Matter marker and complete rejection diagnostics

J20/M22 and US-MOB-01 through US-MOB-08 remain **Partially implemented;
release NO-GO; unmeasured original causes Inconclusive**. Both actual407c QA
builds and its complete source gate passed. Queue advanced through detail,
filters, pagination and stale restoration, then waited for a nonexistent Matter
marker. A corrected double reproduces it and an actual native diagnostic proves
the real marker and exact Matter code. The full run still credits zero cases;
Privacy stopped at the failed gateway counter. The candidate preserves normal
auth refresh, adds bounded secret-free rejection evidence and batches the same
native row facts without weaker guards or longer budgets. See [evidence and
remaining gates](mobile/NATIVE_QUEUE_MARKER_2026-11-12.md).

## 2026-11-12 — native Queue terminal publication and auth lease preparation

J20/M22 and US-MOB-01 through US-MOB-08 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Both actual718e QA builds passed.
Android PRIVACY-01 passed completely and is independently reconciled as one
case; QUEUE-01 failed awaiting detail, with paired cleanup and passed postflight.
Later read-only geometry did not reproduce clipping. Three regressions reproduce
an independent controller publication race; the candidate releases the completed
read lease before publishing without invalidating its first callbacks or a
successor lease. Hash-bound pre-registration auth retains original observations
and verifies the exact runtime transition without extending budgets. All57
Queue/Privacy Node cases pass; full source/native replacement remains required.
See [evidence and remaining gates](mobile/NATIVE_QUEUE_PUBLICATION_2026-11-12.md).

## 2026-11-12 — disposable native attempt claim isolation

J20/M22 and US-MOB-01 through US-MOB-08 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Actual9d Android/iOS Simulator builds
passed. Both Android Queue/Privacy calls failed; all setup/teardown pairs ran,
and postflight rejected an incomplete gateway ledger. A retained older QA claim
reproduces the Privacy admission collision. Candidate run-scoped durable claims
preserve same-run replay refusal across all three profiles without deleting old
evidence. A focused unchanged-build Queue diagnostic passed but does not explain
or erase the full-run failure; opt-in rank/digest diagnostics preserve every
native assertion and deadline. See [exact evidence and open gates](mobile/NATIVE_RUN_CLAIMS_2026-11-12.md).

# Strict Enterprise Gap Tasklist

## November15: API Bootstrap Producer Must Be Immutable

J14/M14 release verification remains NO-GO pending full replacement gates.
Full-docker-19 completed its Python/OCR/CA layers but failed the live pip
installer bootstrap before application/PG/browser execution. The unchanged
reproduction resolved the approved uv0.13.5 and then exhausted interrupted
downloads; the original no-candidate message is not missing-version proof.
Use that same tool version from the official digest-pinned multi-architecture
producer, retain exact license/source provenance and verify the installed
binary version. Application locks, trust roots, CA remediation and secure
transport remain unchanged. A successful bootstrap component cannot replace
fresh current-head CI, full Docker or exact-serving production acceptance.
## November15 - Source-attributed legal document formats

Owner-authorized J07/M06 format work is in progress in a separate PR branch.
The supplied manual is a presentation reference with a pinned identity, not
verified current court rules or a source of transaction facts. Reconcile all
guided/generic/preview/regeneration/IP/output consumers, including six selectable
deed families and14 applicable missing forms (46 prospective guided types),
without weakening legal validation, source/tenant fences or
approval. Word/PDF rendering and complete desktop/phone acceptance remain owed;
prompt-only checks do not close the work. The two new browser identities are
reconciled in both source inventories (intended792), not executed. See the dated
format-reference brief. Retain the initial cache and hardlink setup failures.
Historical 19-file syntax/Ruff passed in a narrow preparation exception; later
edited inputs remain unverified. Node installation and the aggregate timed-slot
contract remain incomplete. Application/schema/type/browser/full-suite holds
remain in force. The owner subsequently requested draft PR publication before
the test-window handoff; it must remain explicitly unverified.

## November14: Windows Collection Is Not A Passing Local Component

Issue615 remains Not fixed. On integrated790-case source, fresh-cache baseline
App collection takes21.216s under a45s diagnostic ceiling; baseline selected
production176takes9.642s. The worker-safe loader candidate still fails the
original15second App constructor, while its8second production constructor
passes7.519s. A profiled App diagnostic takes16.427s, not admission. Additional
CPU profiling attributes7.864s to Babel,2.601s to file reading and1.068s to GC;
the separate loader thread is mostly idle. Do not confuse that idle thread with
the main thread's work. An experimental19MB read deferral plus bounded Node heap
flags also misses15seconds; no heap flag or read deferral is retained in source.

This Windows test-startup defect remains visible and must not be labelled fixed
or a passing full Windows preflight. The urgent production repair instead
requires exact-candidate complete hosted CI (including its unchanged full
frontend coverage and native15/8second inventory checks), fresh local built
20-case workflow acceptance, and the unchanged canonical full Docker verifier
with all native PG/browser identities. This is not permission to omit or weaken
repository tests, source binding, provider/security fences or deploy guards.
Retain failed Windows evidence separately and require exact-serving production
replay; no certification is inferred from this admission plan.

## November14: Structural Draft Quality Is Not Legal Accuracy Certification

Partially implemented / NO-GO for the new candidate until release acceptance.
J07/M06 structural validators and bounded multiline authority context are being
connected to the existing generation/edit paths. Preserve all source, citation,
review, lifecycle and no-paid gates. Deterministic fixtures cannot establish
substantive legal accuracy, citation relevance or suitability for filing.
Existing IP ownership adds dated official reference content and Form 2 field
guidance without enabling automated register access. Full India source coverage,
live registry adapter terms/capabilities and separately reviewed legal/form
benchmarks remain open. All new tests must enter the real App/production native
inventory; a new spec or a source link alone is not coverage or certification.

## November14: PR621 Propagation Still Requires Whole Gates

QG verification remains NO-GO, not production-certified. New Teams regressions
had15lint findings despite earlier focused PG passes, and the governance test
retained the old14-font count. Explicit same-fixture binding, normal formatting
and strict18-font acceptance repair those consumers. Whole-API Ruff and94focused
cases now pass;44PG cases are collected, not replayed by that collection. No
allowlist, lifecycle/access fence, model/provider isolation or deadline changes.
The owner's drafting quality and official IP India content/format requirements
are separately under review; schema validity, links and pinned fonts cannot
establish legal suitability, searchable official content or a completed filing.

## November14: Upload Required-Set Consumer Was Missed

PR621/3e9c15efb's native upload gate failed the stale71-path cardinality after
the Noto Sans public notice made72required paths. Both contexts already admit
the asset. The strict cardinality is updated to72without changing allowlists;
all9local native discovery/canary cases pass. Hosted replacement and all full
candidate/production gates remain open. Preserve the original9setup failures
and failed hosted job rather than attributing either to missing licensed bytes.

## November14: B5-001 Additive PDF Font Candidate, Native147 Passed

**Inconclusive / NO-GO for this candidate.** Existing J07/M06,
US-017/018/021, FT-025..032 own the draft export; no new workflow or legal-rule
certification is introduced. The exact34ce retained Linux diagnostic identifies
U+2011 as unsupported. Four genuine styled Noto Sans faces from the already
pinned official commit are added without changing original14font bytes,
source text, unsupported-script rejection or Devanagari's upright-only policy.
Provenance records actual cmap/style/header/embedding and shared OFL inspection;
that inspection does not establish shaping, PDF extraction or visible output.
Runtime/packaging asset inventory moves14to18 and pins are updated together.
The initial asset inspection was UNTESTED; parent later executed147focused
Windows cases/all441phases with0fail/skip and unchanged source buffers. That
pure-module/named-Draft selection is not HTTP, built-image, full Docker or
production proof. Public attribution now includes NotoSans2.008 with the same
exact OFL bytes,18font entries and11components/14notices. Both intended
frontend modules pass51/51cases and both typechecks pass;15offline Linux
overlay checks pass separately. Fresh built-image and original-record browser
acceptance remain open. The exact reported drafting-data GET dependency is
admitted without broadening target or mutation access. No new deployment,
commit or main advance; frozen Docker11 and the original private draft remain
untouched. See the November14 strict-bug entry and the parent
evidence sidecar `outputs/bugs5-20261111/B5-PDF-FONT-REPAIR-2026-11-14.md`.

## November14: Bounded Unused-Team Component Verified, Whole Scale Gap Open

J14/M13/US-040, NFT-001 and SEC-002/003/004 remain partially implemented,
not production-certified. Focused51pure/SQLite and44PostgreSQL cases pass,
including the10,000-unrelated-docket work bound and dependency-writer races.
All45database intent/ack pairs and complete phase/native XML inventories are
retained. The Windows journal metadata repair preserves fail-closed controls;
its original44setup errors and all launcher failures remain separate evidence.
Populated-team N+1/raw-history/bulk-ACL work, global-enablement scale, cold
collection615 and full candidate/production acceptance remain open. Neither
these components nor deployed34ce's partial production passes certify the
release. No native device/store or paid-provider acceptance is implied.

## November14: Teams Unused-Scope Optimization Does Not Close Bulk Work Gap

J14/M13/US-040, NFT-001 and SEC-002/003/004 remain **Inconclusive / UNTESTED**.
The isolated b5-team candidate adds indexed tenant-qualified dependency EXISTS
checks and synchronous Teams endpoint bodies. Only teams with no Matter,
grant or wall references can avoid the IP fence scan. Historical/future ACL
rows conservatively preserve the original full pipeline, checked at discovery
and both locked revalidation stages. Global scoping enablement is unchanged.

The24 unit/in-process HTTP, one real-app SQLite/TestClient HTTP and44 PG cases
are authored expectations, not
collected/executed evidence. Full nonempty-team role/ACL batching, raw history/
pair/query bounds, global-enablement scaling and exact-release responsiveness
are still open. Negative-index plan and Team-FK interleaving tests are authored
but unrun. No timeout/retry, lifecycle, ACL, dependency, deployment or native
surface was weakened; no main/HEAD/production mutation or certification occurred.

## November14: Audit-Command Contract Propagation Still Incomplete

QG-SEC-004/NFT-005 remains NO-GO. Current e2e0 CI43527128891 failed one dated
FastEmbed security-workflow consumer: exact sync expected core-only rather than
the intentionally required --all-extras. Update that expected command, retain
all strict audit/path/installed-metadata/no-ignore checks. Package-name and pin
search missed this workflow dependency; inventory workflow/step-name references
as well. Hosted17512API=13385P/4126S/1F,4108PGP/55OTELP are not whole acceptance;
App artifacts unpublished. Own full10 interrupted at195 complete-phase passes,
not a completed group/run. Preserve journals and failed evidence, no production
claim. Require whole green hosted CI before starting another long Docker gate.
Focused ten-module Linux replay363cases/1089phases retains361P/two environment
failures: missing git and child pytest import. Both unchanged cases pass on
native Windows, six phases. Initial missing-temp-parent setup failure retained;
no source guard changes, no aggregate single-environment passing claim.

## November14: Adjacent Cohort Assertion Missed, Gates Remain Closed

QG-SEC-004/NFT-005: targeted71P was insufficient propagation inventory. Hosted
f0db APIshard4 proves one stale October26 exact-cohort assertion, not an outage
or new provider failure (1460P/365S/1F). Correct exact1.45.2/0.66b2 expectations
without loosening the fourteen-package, direct-manifest, artifact-hash or actual
installed-version checks. Broad code/config search has no old tracing pins.
The complete five-module Linux security family110P/330phases/0S/0F is retained;
network disabled, built f0db core runtime, existing optional/dev packages, not a
new full image/canonical suite. Full09 interrupted with source unchanged and
all capture bytes retained, after collection/before execution groups. No GO
from that prefix, older full08 or passing preflight20. Replacement gates owed.

## November14: Fresh Advisory Blocks Workbook5 Production

**Partially implemented / NO-GO.** QG-SEC-004/NFT-005. Full Docker08 at40b/c67
completed4108PostgreSQL passes and784browsers=770P/14explicitS/0F/0retries;
independent raw inventories/phase/XML/artifact hashes reconcile. PR614 merged
asf6656bc1 with the identical tree. This supersedes the older pending full08
status, not the retained failed full07 evidence or any production acceptance.

Main Security43504920237/job132159937452 now fails dnspython2.9.0 for
CVE-2026-128089/GHSA-vvf4-9x63-8xvv (global feed publishedNovember13 20:19UTC
during the browser gate). Upstream disclosure wasNovember4; the2.9.2 package
was uploadedNovember3. Earlier40b Security passed before global publication,
not before upstream disclosure. Feed success did not replace maintainer review.
Safe offline65536-service/8193-byte tests reproduce3failures,
6passes on2.9.0 without abusive allocations or network. Targeted manifest,
lock, installed-byte/provenance/notice and boundary regression repair is under
acceptance; no source/advisory suppression or paid-provider probe. Current-main
green gates, repaired-image Docker and exact production replay remain owed.
Production is not certified from the merged PR or earlier source-bound run.

Focused replacement proof: exact official2.9.2 wheel overlay on isolated,
network-disabled Linux has42collected=40P/2explicit optional-observabilityS,
126phases/0failure, complete unchanged-source receipts. Nine new WKS cases
also pass on Windows. The core140-package strict audit reports0known
vulnerabilities and pipcheck is compatible. The broader Windows42case attempt
is retained35P/5F/2S: old provenance-helper ctime/owner assumptions and default
cache hardlinks, not waived or called native acceptance. No guard is relaxed.
This focused overlay is not the new release image/full Docker or production.

Expanded163-package all-extras audit then finds opentelemetry-api1.45.1 /
CVE-2026-126360 (moderate; fixed1.45.2). The core-only CI installation omitted
this optional parser. Repair the compatible1.45.2/0.66b2 cohort and require
--all-extras in the existing strict installed-metadata audit. Observability
remains disabled; no telemetry is enabled. Add bounded traceparent/valid-context
and workflow-scope regressions, retain the original audit, and complete new
candidate gates. No unqualified 'all dependencies clear' claim from core140.
Actual bounded baseline55=45P/10F; patched69/69 real-parser, exact-context,
workflow and version-floor cases pass. Strict all-extras audit163/0known
vulnerabilities is separate from core140. No replacement full-release claim.

## November13: Native Evidence Namespace Isolation

**Partially implemented / NO-GO.** NFT-005/J14-M14. Complete full07/48ab has
4106P/2capture-guard call failures, all4108identities/12324phases retained;
all784browser cases unexecuted. Exact historical changed fields were not
recorded. Frozen controlled probes establish a shared-Temp metadata failure
class and isolated-storage success, not proof of the historical final operand.

The canonical explicit runtime-parent repair preserves every capture security
check and ambient Temp/cache/Temporal asset location. Current-user private
physical admission, exact owner/claim cleanup, protected Windows OWNER RIGHTS
and native-directory/minimal-environment ACL verification now have focused
Windows93P/7S and isolated Linux83P/8S. All91runner identities have at least one
applicable-platform pass;9wrapper cases pass on Windows. Review-only discovery
of the caller-controlled probe host is corrected with regression, not waived.
Source-bound components do not clear the failed full gate or certify a deploy.
Retain both original failures/partial plans, observer provenance correction and
all replacement inventories. No app/MacBook or provider/security fence change.

## November13 (IST): Unreached Assertions And Wrong-Platform Evidence

PN02 atCF passes127cases/381phases with complete native inventory/origin/XML
and owned cleanup. Full Docker06 remains4083P/1F and all784browsers unexecuted.
Hosted7b native4108 has one missing-version legacy comparison failure, with
the later current-budget assertion loop UNREACHED, not passed. Candidate
measurements alone do not execute assertions. Keep current bounds unchanged
and check them before historical comparisons; an executed empty index seek
may charge0rows. The narrow test correction still requires replacement proof.

Shared local04 has complete failed evidence, not certification. Full tooling452
belongs to Ubuntu source CI; Windows execution without its graph/POSIX context
has95 failures that must not be relabelled as95product bugs or silently dropped.
Whole npm57 retains3 genuine deadlines in short TMP, with changed failing case
identities versus03. Keep original30sec budget and all trust fences; no full
local Windows repair claim. Hosted Windows installed72 and both PS field suites
are distinct components. Issue619 tracks the open local performance failure.
Do not modify Mac/app code to green a server harness.
All95 full errors were inspected, not discarded. An absent getuid descriptor
caused cleanup to leave SystemRoot contaminated. Test-only restoration and
CI-PLATFORM-01 now prove a fresh3-case Windows owner/cleanup/tamper chain;
the unchanged runtime guard refuses the injected same-inode byte edit. Full
canonical gates are still owed; no app or security-boundary weakening.

## November12 Shared CI Follow-Up Evidence

At7949d13a, Security43249131963 and matched CodeQL43249131982 pass.
Windows installed job131289812798 passes72actual=71passed/1POSIXskip,
including the new actual Windows retained-handle/ACL/CLI test. The separate
Linux source harness is1568=1564passed/1stale-source-pin failure/3explicit
skips. Update only the shared launcher hash/size reference to reviewed npm
tooling bytes; keep exact-source and tamper checks unchanged. Later-source
whole CI/local Docker/deployed acceptance remain required, not certified.

Open [native issue618](https://github.com/mishrasanjeev/caseops/issues/618)
records one moderate node-forge package finding (four component advisories)
in the physical native graph. The configured high/critical gate passes, not
an advisory-free verdict or evidence of server reachability. Preserve this
for separate MacBook/native release review; do not alter app archives/locks,
native source or MacBook execution under the server/shared-CI task.
2026-11-29 lock readback: `main` (`3cd7da027`) pins `node-forge` 1.4.3
through the `apps/mobile/package.json` override and its single lock entry,
and `npm audit --package-lock-only` in `apps/mobile` reports zero advisories
at every severity. That proves the lock, not the installed native graph on
the MacBook, so issue618 stays open for that review.

## PERF-PATENT-2026-11-12: Imported Disclosure Hydration

**November24 (issue616), recorded by Sanjeev Kumar: Implemented in code on
main; the reopened index-after-cohort acceptance now has tests, pending hosted
CI.** The exact-identity disclosure seek and the two expression indexes (main
since 34ce599d) still hold on main 609914f5a, the release production runs.
`test_patent_family_list_10000_rows_has_bounded_queries_and_acl_on_postgres`
passes on a local pgvector pg17 (1 passed, 777 s). No product source changes.

The November14 reopening asked for plans with the identity index built after
the 10,000-row cohort, under default and adverse joins. Both stale53 tests
(disclosure and the adjacent application loader) are now parametrized over
`index_before_cohort`/`index_after_cohort` x `default`/`adverse` (hash and
merge joins off). The after-cohort layout drops the indexes with the released
migration before training and rebuilds them with the same migration after the
import. Its catalog is asserted, not assumed: reltuples becomes 10,055, while
column statistics stay stale (40 tenants of 53 rows) and the new expression
index has no statistics. Budgets (<50,000 work, <10,000 root blocks, at most
one version row per admitted key), ACL, exact versions and both red old-shape
controls are unchanged.

Local results: application before-cohort default/adverse and after-cohort
default/adverse all pass. In all four disclosure layouts, every current-shape
plan meets the unchanged budgets: each disclosure plan charges 501 work/400
blocks and the worst admission plan 3,521/2,237. Both old-shape controls still
reproduce 1,000,701-1,000,702 work/59,900 blocks. Caveat: on this shared
Windows host that deliberately expensive control runs 2.4-6.3 s. So all four
disclosure cases, and main's unmodified test, stopped at the test's 5 s
statement timeout inside the control, after the current-shape plans had been
retained. A local diagnostic with the timeout removed passed every assertion in
both after-cohort cases. The timeout was not raised; hosted CI is the gate.

Shared-CI readiness is separately source-only: actual Windows preparation
refusals prevented audit, not evidence of vulnerable installed dependencies.
Owner authorized one literal pinned-artifact DACL hardening path, preserving
strict default readers and original total deadlines across startup/postchecks.
No native/app/lock edits or relaxed trust. Twelve new declared controls need
standard Linux/Windows discovery and actual Windows permission acceptance.

Actual f8 scale component passes501/400, not whole-release acceptance. Hosted
PG8 confirms concurrent downgrade dropped both new indexes before a deeper
restore-forward refusal. New source must refuse that entire chain before DDL,
retain original rows/catalog/revision/privacy, permit exact/relative parent
rollback, and ship the matching compiled governance projection. All new repair
execution and complete release evidence remain due; no production claim.

Current equality/index candidate is UNEXECUTED: structured Text[] identity,
two nonunique concurrent expression indexes, strict index-health and recovery
guards, no row rewrite or new retention/provider authority. Rejected3d complete
PG inventory4088=4078P/10callF retains the adjacent application scan finding.
All82physical profiles and fresh complete regression/release proof remain due.
Lower-only range was withdrawn without execution. Full06 stays frozen on2b7.

Actual follow-up3d8152 hosted PG4 also fails: complete tuple bounds still admit
a company-prefix incremental sort,1000702work/59900blocks on six first/cursor
plan modes. The intermediate lower-only/full-order/literal-one was withdrawn;
neither a unique constraint nor a LIMIT proves its physical lookup bounded.
Retain both failed shapes, actual source-bound plans and all original fences.

**Partially implemented; release NO-GO.** Issue616/fullDocker06 at2b7 retains
the original disclosure work-bound failure despite all52hosted CI jobs green.
A bounded authorized parent page still triggers100tenant-wide version scans
when pre-import statistics reflect53versions/40tenants. Actual totalwork1000701
and59900blocks exceed the original50000/10000 limits, not just elapsed time.
The draft full composite-key seek is isolated and unexecuted; require retained
stale-statistics red/green, all actual hydration-plan modes, missing-version and
ACL/source controls, complete replacement Docker/CI and exact-production proof.
Adjacent application hydration is an exposure, not yet a reproduced defect.
No schema, planner, security or threshold relaxation. Existing canonical owner
IPLF-080B/UJ-29/PAT-01/IP-SCOPE/NFT-005/J14-M14; prior032/090A note labels do
not transfer ownership. Frozen full06 is continuing to retain all failures.

## QA-B5-2026-11-11: Workflow And Claim Coverage

**Partially implemented; release NO-GO.** Source and component tests did not
prevent missing user-visible contract Edit/View/Add paths or retained unresolved
email placeholders. Candidate fixes must add original-record-shaped regression,
permissions/stale-write/negative evidence and discovered desktop/phone journeys.
[The source-bound assessment](BUGS5_TRIAGE_2026-11-11.md) also distinguishes
verified legal-source completion, legal/model quality, actual recipient delivery
and complete deployed certification. A current merged release has failed
production verification; old stale checkpoints and green components cannot close
that gate. Native/MacBook and other projects are outside this task.
Open adjacent boundaries: eight legacy authenticated binary-success consumers
finished body reads outside `apiBlobRequest`'s deadline; the November24
[issue613](https://github.com/mishrasanjeev/caseops/issues/613) candidate moves
them (and the later rendition download) onto the whole-body helper with no
client byte cap, and bounds the sibling status-handling downloads (import
templates and errors, cause-list PDF, `downloadApiFile`, audit export) the same
way, under a 120-second download deadline equal to the API's server request
ceiling. Separate open server-side follow-ups: the synchronous audit export has
no size bound, and the IP filing bundle has no explicit size cap. Partially implemented until merged, deployed and verified in a
browser; see the triage. Matter email
transport still owns its parent lock during external I/O. The new private
draft/contract helper and template shared-reader fence do not close those
larger contracts. Their explicit inventories and acceptance are retained in the
triage rather than silently waived.

## PRIV-RETENTION-2026-11-06 — Retired private-index generations retain customer data

**Partially implemented.** B4-ADJ-40 in the strict bug list. Retired
generations and tombstones no longer keep label, text or embedding after the
fix (blanked at activation and by bounded maintenance, enforced by the
`retained_private_payload` integrity blocker, migration `20261106_0002`). Still
open: not deployed; the pre-fix backlog must drain before the integrity scan is
clean; retired generation and projection metadata rows (identity, version,
hash, scopes) are kept indefinitely, about 150 generations per tenant since
September, with no approved retention period or purge of whole generations.
Deleting them would also unlock saved outputs whose proofs read those rows, so
the retention length is an owner decision, not an implementation default.

## BILL-PLAN-ENFORCEMENT-2026-11-04 — Plan entitlements versus pricing claims

**Partially implemented.** Recorded during the 2026-11-04 pricing review
(`docs/PRICING_COMPETITIVE_REVIEW_2026-11-04.md`, sections 4, 8 and 9). Catalog
`2026.11.v1` now publishes only enforced limits, grants included credits monthly on
annual periods, funds provider budgets per plan, and makes an ended trial block new
work; web sign-up starts the trial. Still open, each a fail-open billing control:
`POST /api/bootstrap/company` yields an unlimited grandfathered workspace; gates pass
when no subscription row exists and ignore suspended/cancelled status; employee
creation, user reactivation, intake promotion and matter reopen bypass limits;
included-credit expiry can consume purchased top-ups; coupons and overage policies are
never applied; `billing_limit.*` denial audit rows roll back with the refused request.
Not deployed; no production verification yet.

## REL-APP-CAPACITY-2026-11-03 — Source-bound App project capacity

**Partially implemented; release NO-GO.** QG-REL-005/QG-REL-008. The original
4dea App CI exceeded its 60-minute job bound after 762/766 terminal rows. Preserve
the full failed packet and the four unverified mobile picker boundaries; the
complete 713 Chromium rows and 49 mobile rows are scoped evidence, not a full pass.
See the matching strict bug entry and
ci-4dea-app-native-review01/MANIFEST.json
(SHA256 660c0b993a9ff979034a5147761d577b84f7c61b1e3681659b484c7b97ea0d1f).

The replacement uses two isolated fixed App projects with the same 60-minute
per-job bound, one worker, zero retries, all source test/assertion timeouts and
the existing 21 skips. Both independently retain full canonical 766 metadata,
selected native results, JUnit, progress, completion/native-exit envelopes and
unique raw artifacts. The e2e required-context aggregate fails closed unless
both uploads/jobs succeeded and
raw native/current-config/normalized inventories prove an exact ordered disjoint
713+53 union for the same release. Independent Python and frontend source
contracts cover both project selection and complete inventory; production 172,
Batch 3 and Batch 4 certification is unchanged. The new App metadata constructor
has a 15-second bound and new hooks/units have 20-second bounds. Existing
production metadata calls retain eight seconds; browser budgets are unchanged.

Focused source verification remains distinct from a fresh hosted whole-browser
replacement. The failed old run, earlier dependency-install protocol deviation
and separate Windows CMD failures remain retained. Final CI, shipping-image,
production and native/store acceptance are not certified by this source patch.

The pre-integration repair now has 1,041 source-test passes and 3,123 passing
phases; final-head verification is still required. Earlier frozen 4dea evidence
also includes the complete deployment rehearsal (327 passes, one unchanged
POSIX-only skip, 983 phases). The retained Windows CMD failures were isolated
to the external harness's COMSPEC path spelling: the corrected five cases and
all 167 cases in the related module passed with unchanged product assertions.
These later results supersede only their recorded local acceptance scopes;
retain every earlier failed or incomplete run and each original source binding.

## November 3 Current-Main Integration and Complete Local Replacement

**Partially implemented; final release remains NO-GO.** The native integration
retains main7780's individual-timeout continuation,historical Batch4 diagnostics,
complete QA display-template inventory and preferred/active operational Matter
lookup. Whole-run cancellation,source/authority fences,the original20-second
setup/240-second test/200-second POST and modern five-v2/172-test/seven-artifact/
fourteen-successful-role certification stay strict. A historical marker deliberately
fails the record job before publication; it cannot authorize cadence resume.

The first complete1709-case local run remains1705 passed/one stale22-count failure/
three original skips,with all5124 phases retained. Its actual inner fixture passed34.
The repair updates exactly five lines/six count values,including launcher-property
and fake-summary consumers,without changing30-second bounds,native handling or
zero-failure/skip/cancellation/todo checks. All raw failure evidence is preserved.

The complete replacement passed1706 plus the same three skips across1709 cases/
5124 phases. Exact43 frontend and direct+nested34 Node cases,component/E2E TypeScript,
type generation and Ruff13 passed. Native32 proof retains128 sidecars,32 native0,
64 disjoint cases and192 phases. All3984 source and cfg/wrapper/literal-base runtime
bookends match,and Root independently checked outcomes and owned process absence.
All328 deployment identities are still collection-only. See the matching strict
bug-ledger entry and preparation03/main7780-local-verification02/ROOT-RECONCILIATION.json
under mac-release-closure-20261103; preserve the failed01 readback and supplement.

The intended merge requires ordered a2+778 parents,27 paths versusaa55 and31 versus
current main. Full final-source CI/scanners plus independent CodeQL verdict,current
full frontend,actual328 rehearsal,exact-main canonical deploy and whole serving QA
remain pending. Private cadence stays held until two later serial exact-image clean
maintenance executions,second rebuild_count0,and guarded resume. Secret/privacy
prerequisites are complete; actual APK/device/store and the separate Source42 gap
programme are not certified by these local checks. Protected55463/retained PG data
and foreign resources remain untouched. M15/NFT-016;J20/M22.

## November 3 Directory Owner Repair: Preserve Failed and Replacement Evidence

**Partially fixed; final release remains NO-GO pending complete acceptance.**
7c6ee7c's three CodeQL jobs succeeded, but the separate check retained warnings
828/829. Prior14 PR instances are fixed contextually, not globally declared closed.
Directory descriptor/stage now belong to the existing publication owner; None and
directory_open remain available when opening fails. No needed failure state,
scanner rule or original time/retry/CLI/runtime boundary was removed.

Eight new controls exposed a Windows fixture error: the first516 run retained
505 passes/eight LF-versus-CRLF failures/three old POSIX skips. Later assertions
in those eight calls remained unverified. Its independent controller also missed
CRLF-sensitive runtime insertions, so runtime bookends were unverified. Both
failures remain preserved. The corrected fixture uses explicit native byte
literals without normalizing actual bytes or changing the writer; the corrected
stager requires both runtime capture sites before admission.

Complete replacement proof now covers516 cases/1545 phases:513 Windows passes
and three unchanged skips, plus187 Linux passes/561 phases. Both real32 fixtures
retain64 cases/192 phases/32 native-zero receipts, and realUV controls preserve
numeric139/signal/refused-scope distinctions. Ruff7, all3984 source and three
runtime bookends match; Root independently read499 payload pins. All328 cases
remain collected-only. Per-shard identity survives legitimate PID reuse, and
later foreign process instances were never adopted or stopped. See the matching
strict bug-ledger entry and native-exit-integrated516-readback02/ROOT-RECONCILIATION.json.

Owned runtime qualification separately proves unchanged CPython3.13.14/139
compatible packages and a home-only197-to200-byte cfg pin; it is not source or
release acceptance. Fresh current full CI/scanners and separate CodeQL verdict,
actual328 rehearsal, canonical exact-main deploy, whole serving QA and two later
serial clean maintenance executions remain pending. Private cadence stays held;
protected55463 and retained PG data remain preserved. Actual APK/device/store
acceptance remains separate. M15/NFT-016;J20/M22.


## November 3 Native CodeQL Findings and Replacement Component Proof

**Partially fixed; native release remains NO-GO.** Successful3dfa workflow jobs
did not clear independent CodeQL's14 actual findings. The repair makes two
intentional strings explicit without changing their complete values/AST, and
uses typed failure outcomes plus explicit publication/child owners. No broad
catch alias, suppression, rule waiver, production budget or retry change was
introduced. Earliest observer failure, nonzero native-exit priority, original
runtime/UV/CLI contracts and four-second cleanup remain. Unknown clock budget
is zero; uncertain reaping remains honestly unavailable.

Complete replacement component proof: integrated508 cases/1521 phases equals
505 Windows passes plus three original POSIX skips; separate179-case Linux
module passed all537 phases. Both actual32-launcher fixtures prove64 cases/192
phases/32 native0 receipts; real LinuxUV numeric139/SIGSEGV/refused-scope controls
retain distinct native statuses. All3984 source bookends and Ruff7 matched.
Root independently read487 pinned payloads. Retain the integrated controller's
postprocessing exit1 separately: corrected read-only evidence proves native
results and declaration order/membership without rerunning subjects. Retain the
Linux initial zero-body listener refusal and its separately isolated replacement.
The owned diagnostic PG volume/data and protected55463 remain preserved.

Current3dfa frontend286/2614, PG21 complete124/372/native0, Security8/8 and
Mobile5/5 are scoped passes. The fresh projection's0.709002s measured query is
separate from79.019s including seeding; the historical139 cause is unidentified.
Privacy9a legacy's41pass/1fail/3skip result still needs exact-serving BUG015
replacement acceptance. Redacted provider-code failure and skipped UI predicates
do not establish their underlying product/data/capability causes.

See the matching November3 strict bug-ledger entry,
native-exit-integrated508-readback01/ROOT-RECONCILIATION.json,
native-exit-linux179-02/MANIFEST.json and pg21-3dfa-success-review01. Current328
collection is not body execution. Final-source complete gates, fresh CodeQL
analysis and separate alert verdict, actual328 rehearsal, exact-main deploy,
whole serving QA and two later serial clean maintenance runs remain pending;
private cadence stays held. Venv home pin, actual APK/device and store readiness
are not certified. M15/NFT-016;J20/M22.


## November 3 Workflow Consumer Reconciliation Still Requires Acceptance

**Partially implemented; native release NO-GO.** The0fbcbe5b candidate omitted
three adjacent consumers of the new job layout. The retained complete checkout
module result is one failure/38 passes; the separate mobile target was never
reached because its dependency import failed. Neither result is erased by the
earlier1189/43 component passes or the scoped18-path review.

The replacement binds all eight trusted-checkout consumers, independently
rejects each damaged admission and unknown consumers with or without a guard,
binds the complete nine-job source inventory, and retains the mobile
contract's nine trust outputs with exact18 setup steps/171 Node commands. The
A2 runbook identifies Batch4's real governance role. See the matching strict
bug-ledger entry and native-adjacent-proof01. Source and installed dependency
verification, fresh complete gates and exact-serving acceptance remain pending.
The additional unguarded-job negative baseline is retained as one failure/one
pass; the earlier1261-case component pass did not cover this missing boundary.
The complete replacement local gate passed1262 Python cases/3786 phases,
including73 checkout controls, and43 Windows source/worker cases, with zero
failure/skip/pending/todo, unchanged3984 source inputs, TypeScript and Ruff.
See capacity-local-verification04/INDEPENDENT-RECONCILIATION.json. Hosted0f
Mobile reproduced only the stale count:1523pass/1fail/2declaredskips; its other
four jobs passed. Corrected complete hosted gates, current328 rehearsal and
deployed acceptance remain required; the superseded CI/Security cancellations
are preserved and cannot be treated as completed scans.

## November 3 Native Exit Evidence: Complete Acceptance Still Required

**Partially implemented; native release NO-GO.** Native pytest exit receipts
now bind all32 PostgreSQL shards to exact source, child PID, complete journal
and successful receipt publication under the existing uv activation. Failed
outer launchers still fail the release. Normal numeric139 differs from a
signal-terminated child; cleanup cannot replace original native evidence.
No job, query, request, UI, worker or retry budget was relaxed.

Current local evidence:233 Windows passes and three declared POSIX-only skips
across236 cases,705 phase reports,32 real owned shard receipts and unchanged
3984 tracked inputs; Linux59/59 helper cases and177 phases plus real uv0.13.7
ancestry/environment/exit controls. Retain all earlier failures, including the
offline fixture's source-SHA mismatch. Detailed proof and scope are in the
November3 strict bug-ledger entry, native-exit-components-windows04 and
native-exit-linux59-01. The native CI139 cause remains unidentified; a bounded
local seeding timeout does not establish a production query or plan defect.

The complete Windows frontend attempt also remains failed/incomplete, with13
shipping-trust failures under Windows Node24.15 and a600-second controller
timeout. Its required replacement is the unchanged complete CI frontend suite
under Linux Node22.23.4, including coverage, type checks and build. Windows
worker/inventory component passes do not replace that suite. Fresh exact-source
CI, all328 deployment-rehearsal cases and exact-serving production acceptance
remain required before release closure or maintenance/cadence resumption.

## November 3 Release QA Capacity and Windows Worker Admission

**Partially implemented; native release NO-GO pending complete acceptance.**
The confirmed38-minute production-job capacity failure is preserved with its
51+3+2 completed cases and52 unverified later Batch4 boundaries. Four serial
jobs preserve every case, role, worker/retry/test/request budget and required
failure behavior. Independent Python/frontend source contracts bind October13's
40/11 partition and complete51 order; version2 requires all five tester
envelopes, all seven native artifacts and14 exact current regular QA jobs.
Legacy job receipts and unreviewed invocation/project claims cannot substitute.

The Windows Vitest worker also now binds its hash-pinned producer's exact
forward-slash argument while retaining native file/descriptor/hash and complete
argument checks. A diagnostic reproduced the former zero-test startup refusal.
Local candidate based on aa55ebc passed1189 Python cases/3567 phases and43 actual
Windows frontend cases (11 inventory+32 pool), with zero failure/skip/pending/
todo; component/E2E TypeScript, Ruff and3982 tracked-input bookends passed.
See capacity-local-verification02/INDEPENDENT-RECONCILIATION.json and the
November3 strict bug-ledger entries. The first failed local run stays retained.

This is component evidence. Current frozen-source full CI, complete replacement
Windows deployment rehearsal, new whole-job production completion/headroom,
exact-serving workflow acceptance and guarded maintenance/cadence resumption
remain required. The old325-pass/one-POSIX-skip rehearsal at05db does not certify
these changed inputs. The unidentified native CI139 and separate Windows
node-trust failure remain Inconclusive, not repaired by different local passes.
No native, all-product or store-readiness claim is made. M15/NFT-016;J20/M22.

## November 3 Release QA Operational Fixture Admission

**Partially implemented; release NO-GO pending deployed acceptance.** The legacy
BUG-015 provider-boundary probe now admits a currently authorized operational
Matter with bounded marked list/readback requests. It adds no skip, lifecycle
promotion, provider retry or broader tenant authority. Original240s/200s budgets
and exact paid-refusal assertions remain. The22 offline controls, full479-case
native-evidence module and E2E TypeScript passed locally on the candidate based
on `05db5c7d`; final-source CI and whole-file production proof remain required.
Historical prod-verify `41573885495` / job `125713415855` retained HTTP409 with an
unidentified redacted reason,41passes,1failure and3skips. A safer fixture does not
identify that old response or certify the skipped workflows. See the November3
BUG-015 entry in the strict bug ledger and the committed fixture regressions.

## November 3 Scheduled All-Refs Secret Scan Timeout

Partially implemented. Scheduled Security 41634007029 on main 7780fe2e passed
the tree (0 findings after 36 reviewed translations), but its all-refs history
(3337 commits) hit the 240 s boundary with TimeoutExpired. Root cause: first-
parent merge diffs re-scanned everything main gained at each "merge main into
branch" commit, which stays reachable through retained branch refs. The three
largest such merges carry 640k lines. CI-shaped local measurement: 248 MB,
172 s, 67 merge-copy findings needing a second pass, versus remerge diffs:
124 MB, 116 s, one clean pass. Every non-merge commit is still scanned against
its parent; a merge now adds only text its resolution introduced (new canary
for a secret added inside a conflict-free merge). Timeout and refs unchanged.
Close only after a hosted all-refs dispatch on main and the next schedule pass.
The history boundary scales with retained branch content; record its timing.

## November 2 Offline Release Policy Boundary

Partially implemented/NO-GO. Synthetic deployment commits must not silently
inherit mutable rollout policy. Preserve the enabled production configuration,
prove its committed evidence separately, and make unrelated offline fixtures
explicit. Retain all126 hosted failures and interrupted Docker08 as incomplete;
the full unchanged-guard offline rehearsal passed300/300,900phases,0skips/retries.
A fresh full source-bound CI/Docker/main/live release remains required.

## November 2 Mandatory Case Identity Before Execution

Partially implemented/NO-GO. Stable public titles replace two private route
inputs in Batch4 discovery; actual routes and exact role counts are retained.
Source redaction stays strict and a private unlabelled route rejects collection.
Actual00bfb Oct13 role has54passes/54unexecuted, not complete verification.
Require actual reporter/checker discovery agreement and fresh complete final
Docker/current CI/exact-serving replay, with every native identity and retry
reconciled. No redactor removal, skipped-case waiver or private input retention.

## November 2 Tenant-History List Admission

Partially implemented/NO-GO. Eager complete-history reads have been replaced in
the combined candidate by explicit100-row continuation, including the older
Parent IR options. Known transient next-page failures preserve loaded rows and
offer read retry, while denied/unknown states still hide cached private data.
Original production errors were fully redacted without network observations;
add only allowlisted route/status/timing diagnostics, never private bodies or
identifiers. Complete local/native/browser/current-main and serving-release
proof remains required; source work and review probes are not certification.

## November 2 Independent Code-Scanning Admission

Partially implemented/NO-GO until the corrected candidate is fully accepted.
CodeQL Actions success did not override the exact head's independent failed
check125173071409/alert811. Its complete single test-code annotation is retained.
Use a fixture expectation initialized on every path, keep test-code scanning,
and inspect all separate check-runs before long freeze. No production-path
defect, suppression, new security exemption or completed release is inferred.

## November 2 Specialist Prefix Planning: Release-Gated

Partially implemented/NO-GO. Fresh analyzed statistics do not prevent a global
specialist primary-key walk over earlier foreign rows. Runtime-bound exact
tenant/domain ranges and composite cursor order preserve existing semantics;
4controlled20k-row profiles passed/12phases, no enlarged2048/5s budget. Direct
stale-team caller propagation is repaired across both statistics states, but
complete final-source Docker/CI/main/live proof and actual Excel publication
remain required. Preserve all earlier same-tree failures and owned interruption.

## November 2 Fresh Disclosure Statistics: NO-GO

Partially implemented. Exact1c Docker02 exposed later disclosure hydration:
first/cursor custom and automatic plans charge482800/492800 total work and
29022/29616 blocks versus unchanged<50000/<10000. The unique composite index
is present/valid/ready; a company-only index is selected100 times. Candidate
reuses the page's runtime tenant key inside the exact version lookup and adds
controlled fresh-mixed/default-join regression. No schema, planner override,
budget or security relaxation. Full source-specific replacement/live evidence
remains required; interrupted baseline cannot certify release or Excel verdicts.

B5's focused2+14 PostgreSQL passes are source-bound, not current combined-tree
acceptance after PR569 advanced canonical main00bfb7fc. The next launch refused
that drift before execution. Preserve all preceding failed/incomplete receipts;
fresh combined-source full Docker/current CI/main/live proof remains required.

Adjacent native evidence cleanup now rejects reparse roots before scanning;
one actual Windows junction control and metadata controls passed in54P/6S
helper acceptance. Privilege-blocked alias cases stay unverified. Specialist
performance retains both controlled statistics states and foreign-ID noise;
one20k-row adverse profile passed with unchanged limits. Neither component
certifies the final combined source or production. Release verdict stays NO-GO.

## November 1 Scheduled All-Refs Findings: Release-Gated

Partially implemented/NO-GO for the new candidate. Security41301909540 failed
27 unreviewed history instances from14 immutable deterministic fixture origins;
the serving02d0 tree passed. Exact original bytes, classification and14-entry
policy binding are documented in security/history-finding-review-2026-11-01.md.
New native cases preserve rejection on unmerged refs; no all-refs/path/rule
fence is weakened. Require complete Docker/current CI/main/guarded deploy/live
QA and truthful original Excel publication. Existing external holds remain.

## November 1 PR558 Native Completion

J20/M22 status: **Partially implemented; release NO-GO**. Actual Android and
Simulator artifacts supersede stale missing-artifact descriptions. Installed
dependency/lock drift and Appium bundled advisories require fresh dependency
and native acceptance. Current17113fbc CI has68successes/two skips; V1 and
queue/privacy host components have complete offline controls. All83cases/
249phases per OS, hardware/signing and organization submission gates remain
explicit in [the checkpoint](mobile/NATIVE_COMPLETION_2026-11-01.md).

## October 29 PostgreSQL Source-Proof Plan #558

Release remains NO-GO; repair verdict Not fixed. A fresh
source-identical PostgreSQL baseline reproduced20,400 provenance work against
the unchanged820 bound, with every ordinary/adverse plan and actual index
catalog retained. The focused independent-proof query and stronger scoped
observer were attempted; the first candidate still failed both scale paths.
Only12of19cases passed, two failed, retained-scale was interrupted andfour
later cases were unreached. Future CI retains every plan profile.
The next candidate's full proof index/scalar lookups and actual generic-plan
regression remain unverified; canonical-main migration preflight, governance
projection and populated cross-dialect index roundtrip/health are required.
Candidate two's minimal page still failed allthreeplanprofiles; retained-width
passed, and the later timed-out source-scale case/sourcefacts are incomplete.
Candidate three's completed focused run failed all profiles at40,400relation/
41,000proof work versus820; complete harness closure does not repair that result.
Candidate four's ordered tuple candidate failed allthreeactualprofiles at
162,400relation/163,000proof work versus820. Its complete harness closure does
not close the product gap. The completed exact-case catalog proves the new index present and eligible;
stale estimates choose the old scan/sort at8.20 over the ordered index at8.29.
Candidate six changed the logical tenant band and subsequently failed all profiles. The required inventory preserves
all27cases and adds two actual
cross-dialect wrong-successor/foreign-source cases:29cases/87phases in total.
Unrelated whole-query join work remains explicitly outside this provenance claim. Full
adjacent PostgreSQL/SQLite coverage, green current CI and coherent native
source/backend acceptance remain open. See
[the bounded query repair evidence](mobile/PG22_PROVENANCE_PLAN_REPAIR_2026-10-29.md).

## October 29 Native Host And Current CI #558

Release remains NO-GO. The actual iOS Podfile exposes four finite Expo switches
that the native host previously rejected. Their named-value repair has complete
functional tooling evidence (1,264 passes/two existing Windows skips), but fresh
Pods, Xcode and native acceptance remain unverified. The A8 API image's actual
139-package compatibility check and current OSV query of all138 external
installed identities passed with zero advisories; OS packages, inference, web
image and native artifacts remain separate scopes.

New-head CI `108a2215` has a real PostgreSQL shard22 provenance-work failure;
the earlier green4e CI does not waive it. Keep the820-work bound, source proof,
tenant policy and every actual plan. See
[the iOS repair scope](mobile/IOS_POD_ENVIRONMENT_REPAIR_2026-10-29.md).

## October 29 Mobile Source Instrumentation #558

J20/M22 remains partially implemented and release NO-GO. Published 4e021605 has
green CI, Security, CodeQL and mobile source workflows; this does not certify
native execution. A local exact-default observer repair has 1,262 functional
passes/two existing Windows skips and actual CLI regressions, with regenerated
source pins. Its retained eight measured failures and output-budget refusal
still require complete replacement evidence. Android prebuild is verified on
A8; fresh APK, Simulator builds, both complete 83-case native inventories,
image/runtime security, signed distribution and organization enrollment remain
open. See [scoped observer evidence](mobile/SOURCE_OBSERVER_REPAIR_2026-10-29.md).

## October 31 Ram Batch 4 Enterprise Gaps

Surfaced by the batch-4 lanes on `codex/ram-bugs4-20261031` (bug detail in
`STRICT_BUG_TASKLIST_2026-04-22.md`, October 31 Ram Batch 4). Nothing below
has production runtime proof yet, so nothing is `Implemented`.

- EH-B4-01 Portal invitation ethical-wall bypass. Status: Missing. POST
  `/api/admin/portal/invitations` (`api/routes/portal.py:1000`,
  `services/portal_auth.py:173`, Matter check at :237-248) checks only
  `Matter.company_id`; a walled admin with portal:invite can grant external
  portal access to a walled Matter by id. Matter-level permissions and ethical
  walls must override role access on every write, not only in the picker.
  Required: the shared Matter access predicate in the service, a walled-admin
  403/404 regression and an audit assertion; `list_admin_ip_grants` must stop
  showing walled docket titles.
- EH-B4-02 Truncation at the first page (100-row class). Status: Partially
  implemented. Landed in code, not deployed: IP reports, control reviews, the
  daily docket, linked documents, Madrid designations, the recordal
  relationship-cycle check and offset-list clients read their complete
  population (`test_ip_docket_full_population.py`,
  `test_ip_detail_lists_complete_20261101.py`,
  `apps/web/lib/api/ip-offset-lists.test.ts`); bare first-page docket
  dropdowns are pinned by `apps/web/lib/ip/docket-dropdowns.test.ts`, which
  allowlists whole files. Open: the Documents "Linked docket" picker on
  `/app/ip` (first 100 dockets, no search, no cap statement; B4-ADJ-18), the
  watch workspace (`limit=250`, no total), Matter lists on notices, drafting,
  recommendations and portfolio, and unaudited non-IP `limit=100` defaults. No
  repository-wide guard exists for a list read that neither pages to the end
  nor reports a total.
- EH-B4-03 Client-only policy enforcement. Status: Missing. A rule needing an
  active working calendar is enforced only in `IpDeadlineGovernanceCard.tsx`;
  `propose_deadline` and the opposition proposers do not check rule/calendar
  jurisdiction and trigger kind against the proceeding; the docket-scoped
  document list and the recordal/Madrid validators use different predicates.
  Each policy must live in one server predicate that both the picker and the
  write path read, with a direct-API negative test.
- EH-B4-04 Production test-data retirement. Status: Missing. Production
  acceptance journeys create records the product cannot retire: IP documents
  have no retire path, counsel profiles are deactivated through the API because
  no edit screen exists, and triage probes (docket 7ece82b7, registry link
  83b46b3c, calendar 189148f7) remain in test-legal. Earlier specs also wrote
  shared tester configuration (AI policy, default billing profile); the batch
  removed those two, but `support/notice-upload-access.ts` and caseops-ip-qa
  specs still mutate shared configuration. Required: a retire path or an
  owner-recorded residue budget per record type before a production spec may
  create it, and a static guard against configuration writes in production
  specs (only the IP document taxonomy has one:
  `apps/web/lib/e2e-document-taxonomy-seed-guard.test.ts`). The batch-4
  production ip-create and recordals journeys already upload one unretirable
  IP document per run; the release needs the owner's residue exception or a
  `[local-only]` split first (B4-ADJ-07).
- EH-B4-05 Repeated record-access CTE. Status: Partially implemented.
  `visible_ip_dockets_filter` (`services/record_access_policy.py:316`) emits an
  anonymous materialized CTE; two calls in one statement produced a 500 on
  journal watch (fixed there in eb421f4c). The root fix (named CTE or one shared
  visible-docket subquery) and a PostgreSQL double-call regression across its
  call sites are open.

## October 31 All-Refs Security Review: Release-Gated

Partially implemented/NO-GO. Main's actual scheduled secret-scan failure was
ten unreviewed historical spans, not infrastructure. All ten were inspected
and identified as public checksums, test-report labels or the published OTP
test seed; the dated security ledger pins each immutable blob/span. Candidate
policy changes only exact origins and adds standard regression coverage.
Require unchanged negative canaries, actual all-refs scan and fresh whole
Docker/main/live evidence. Docker37 lacks completion after a workstation
reboot; no Excel promotion or native-app acceptance follows from its76passes.

## October 31 Cold Admission Remains Release-Gated

**Partially implemented / NO-GO.** AB50 Docker31 stopped before product tests:
document-worker imports exceeded the original offline 30-second startup bound.
Move database/queue/provider imports behind validated admission. A mounted-file
startup exits zero; fresh-process negative/enabled regressions and a complete
fresh-image Docker/CI/live release are still required. No policy/budget waiver.
See `bugfix-document-worker-production-2026-10-10.md` for retained evidence.

## October 31 Generic LIMIT Is Not A Physical Bound

**Partially implemented / NO-GO.** Four3987 PostgreSQL failures independently
show million-version generic work despite LIMIT1. Raw query/catalogue/settings
now uploaded, not inferred. Exact complete unique-key predicates replace the
range inside the correlated lookup. Keep original tuple/buffer budgets and
all planner/profile/security assertions. Replacement/full release unverified.

## October 31 Later Hydration And Missing Raw Plans

**Partially implemented / NO-GO.** 9fd9 PG1/PG4 disclose actual10001-row history
scans and original block-bound failures. Replacing only family hydration was
insufficient. Composite disclosure seeks retain exact tenant/version integrity;
strict page work and four negative successor cases remain to be executed.
Corrected raw-plan path uses the configured uploaded native directory. Require
positive artifact presence and actual-bind/settings proof, not stdout alone.
Full final-head Docker/CI/main/live/cadence/paired Excel gates remain separate.

## October 31 Actual CI And Disjoint Candidate Boundaries

**Partially implemented / NO-GO.** Actual1985 CI41149650760 has14notification
and1family-work root failures plus2aggregates; API10=1311P/14F/92S of1417,
PG24=149P/1F of150. The actual custom hydration reads10033family rows >100.
Head/merge tree25ceee9 agrees. Independent Security41149650788/Advanced41149650680
green retain17CodeQL annotations (9warnings/8notices/0failure), not zero findings
or full-CI acceptance. Strict161audit/0skips and244P/732 remain offline components.

Mail patch/cleanup ownership now has ordered48-case RED34P/14F and complete
107P/321 phases including4PG mail races/39verified files, plus pure-owner8P/24.
Pinned post-expanded execution-map recording has20P/60/12verified files. Keep
the initial fixture/actual-map failures and interrupted49-role34P/4F/11unverified.
The source-frozen61 gate is only43P/0F at03:44UTC, with18unverified. Long fresh
setup is not a failed call or a proved cause. The parent retains gate ownership.

M2's two new unexecuted PG deleted-key cases preserve original3identities and
all21existingPG tests: expected63=23PG+20SQLite/API+20pure, not a verified run.
Versionless targets are explicit negative fault injection, not legal-record
acceptance; survivor evidence, exact tenant/ID,409, lifecycle and ACL fences stay.
The 37-line runtime unique-key barrier was already projected; this sidecar adds
no runtime/dependency change. Static no-findings is not physical-work proof.
Ownership remains IPLF-032/UJ-02/NFT-005/J14/M14 and J19/M21/US-063 mail fixtures.
See the dated lifecycle-admission brief; source M and native/App/Mac/0008 stay out.

Docker28 failed3615P/2F;29 incomplete61/3619;30 incomplete18/3619;0browser.
NewALL-CI green/full canonicalDocker31, guarded current-main/exact deployment,
production originalD29 15s, post-QA clean private maintenance, guarded resume and
distinct natural cadence plus both original Excel updates remain mandatory.
Interim08 remains36fixed/7partial/1inconclusive; onlyD29 may promote after prod.
MainB994 is not a new-source API/web release; no new deployment. External legal,
old-calendar/unknown-Matter, provider/MFA holds and ACTIVE deferred SEO remain.
Earlier evidence below is history, not a superseded failure erased by green.

## October 31 Admission Lock Work And Diagnostic Ownership

Security continuation remains Partially implemented/NO-GO until full release:
targeted pyasn1 .6.4->.6.5, all other resolved versions unchanged, official wheel
hash verified and161/161 strict OSV packages clean with zero skips. Imperative
test work now lives outside assertions;244 offline cases/732phases pass. No
audit/CodeQL rule waiver. Docker29 is explicitly interrupted61/3619complete,
0browser, not a completed replacement; preserve both this and full Docker28.

**Partially implemented / NO-GO.** Fresh998A Docker28 retained complete3617cases,
3615P/2F/0S and10851phases; no browser gate ran. Hosted55success/2skipped checks
does not override it. Separate lifecycle history hydration and sibling recorder/
session ownership had been missed. Valid REDs and191/573 complete replacement
component cover both fixes, original races and persistence with unchanged
deadlines. No historical GC causal claim follows. Full final-head Docker/CI/
security/main/live/D29/cadence and both original workbook publications remain
required. See the October31 lifecycle-admission brief; no App/Mac/0008,
legal-source, provider-consent, unknown-Matter or owner-MFA acceptance is implied.

## October 30 Remaining Work And Test Boundaries

Latest component completes135/405 at132P/3physical-planF/0S. One-query/no-ORM
facts did not bound physical history work. Preserve the measured broad scans,
original budgets and old failures; prove correlated scalar lookup replacement
under all three statistics states and52 semantic cases. Retain nested plan
artifacts in hosted CI. All original focused roles pass, but complete Docker,
current CI/main/deploy/live/cadence remain required. Both original summaries are
verified interim08. Earlier partial/unexecuted text below remains history.

**Partially implemented / NO-GO.** Full D060 CI evidence is57terminalchecks,
42success/12failure/3skips, with one independent product CodeQL error. New scalar
import preflight removes an independently reproduced1,000reads/resume boundary
without caching facts across row commits. Physical raw work still needs three
default-statistics plans. Historical SELECT traversal and exact callback
registration repair missed test consumers; worker failures now retain persisted
outcome before downstream counts. Partial93/321 component is not replacement
acceptance. See the dated import/CI observer brief. Full current Docker/hosted
checks/main/exact production/private cadence and actual workbooks stay required;
no blanket legal/provider/native/MFA acceptance follows.

## October 30 Compliance Critical Work

**Partially implemented / NO-GO pending complete replacement release.** A
safe parent/participant fence still needs bounded work while held. Preserve
two actual Company2s failures with83/104mutation-labelled SELECTs and no
generation2GC; do not invent a GC/allocation cause. A separate stopped test
recorder self-cycle has deterministic RED/9-case GREEN ownership proof.
One fresh notification fence returns context and recipients, and the bounded
recipient UNION preserves inactive/raw-union caps and duplicates. Full pure
15/45 and all26dual-database recipient cases pass. GREEN03 remains failed
384P/8recorder failures over392cases/1176phases. Its structured UNION observer
is corrected without weakening budgets; GREEN05 passes41profile+5exact
original variants,46cases/138phases,0F/0S/source unchanged. These are focused
components, not complete Docker or production proof.
All authorization, lifecycle, source, delivery and original timing checks
remain. Complete Docker/current hosted security/main/exact-serving QA/cadence
and actual workbook publication are open. See the dated compliance work brief;
no blanket enterprise or App/Mac acceptance follows.

## October 30 Security Fixture Stage Separation

**Partially fixed / NO-GO pending new committed release gates.** E968's real
unknown-create cleanup rejection is correct, while its positive one-second
fixture failed before acknowledged creation. Bounded setup plus <=1s real
attached-client transport now retains exact timeout/ID/absence assertions;
all75local native Docker cases pass. No product/security deadline or unknown-
ack fence changed. See bugfix-scanner-timeout-fixture-2026-10-30.md; full new
Docker/CI/tree-history scanner/main/live acceptance remains mandatory.

## October 30 Private Invalidation Allocations

**Partially fixed / NO-GO pending full release.** A set-based UPDATE still
buffered per-chunk ORM/source identities and failed its5s Docker24 lock budget.
Narrow Core updates/batched metadata preserve atomic scope and output closure.
Returned resident objects retain exact values plus nested rollback tracking;
global database/driver memory is not claimed bounded. Full10-module mixed-
dialect component passes275/275,825phases,167retained files; large invalidation
1.8983929s. See bugfix-private-invalidation-allocations-2026-10-30.md. Preserve
all RED/interrupted evidence; whole Docker/new CI/main/live/cadence gates and
external holds remain unclosed.

## October 29 Import Writer Work

**Partially fixed / NO-GO pending full replacement release.** Reusing the
canonical import writer also built a rich response discarded by its ID-only
caller: controlled3row RED records27SELECTs. Shared private write logic now
returns the ORM record; the public wrapper retains the original full response,
authorization, locks, source events and commit behavior. All46affected cases/
138phases pass, including public/caller-transaction/recovery controls and the
unchanged201-row deadline cases. Full37file retention verifies. Docker20's
actual437P/2F is not erased; its historical timing cause remains unproven.
Diagnostic profile02 is explicitly INCOMPLETE, not green SQL evidence. Require
complete new Docker/CI/main/exact-live/cadence and actual workbook publication.

## October 29 Tenant Lock Work

**Partially implemented / NO-GO pending replacement release.** Postcommit-only
hydration did not bound the first transaction. Preserve Docker19's Company-wait
failure and missing historical timings. Metadata alone now omits ten unrelated
workspace collections under admission locks; the required fresh graph14->3 is
measured by six bounded receipts. All206affected native cases/618phases pass,
including unchanged original races, without weaker locks or larger budgets.
Retained177files/17long paths reconcile independently after a preserved verifier
failure. Complete fresh Docker/CI/main/exact-live/cadence evidence is still open;
native MacBook, legal/provider and owner-consent dependencies remain separate.

## October 29 Alternative Prefix Plan

**Partially implemented / NO-GO pending full replacement release.** The earlier
index repair covered the company/action competitor, not every physical path.
13D CI selected the still-valid company-only index and repeatedly filtered406
unrelated rows per candidate. Complete shard/native plans preserve81600>820;
no timing, legal-data or host/GC explanation substitutes for that measurement.

The exact-key seek retains both indexes and rechecks all five fields outside
the bounded candidate. Local controlled fresh/stale RED and independently
migrated full17-case cross-dialect GREEN establish400recorded visits for the
same200-row proof, not a production latency guarantee. Existing semantic and
export modules remain unchanged. Full current-source CI, Docker and guarded
exact-serving production/cadence acceptance remain open. Preserve all prior
failed/interrupted evidence and legal/provider/owner-consent gaps.

## October 29 Committed Response Hydration

**Partially implemented / NO-GO pending replacement release.** Complete BFF
Docker17 contains3483nativecases/10449phases and one actual5second response
completion failure; its640browsercases were not executed. Transaction evidence
shows a successful write before slow postcommit work, not a proved deadlock.
An explicit workspace loader profile is reapplied by refresh although both
factories disable commit expiry. Ten queried collections are unused by this DTO.

A tenant/ID-scoped, populate-existing response reload keeps only scalars,
tags/tag and court orders. A valid13-query RED and fresh3-query GREEN retain
complete structured evidence; all16new plus30unchanged original cases pass,
including current-data replacement, full DTO parity, cross-tenant denial and
caller-owned commitFalse work and a later complete same-session workspace read.
Product/Oracle hashes and limitations are in
the dated response-hydration brief. Do not shrink shared workspace/lifecycle
contracts or cache mutable ACLs. Fresh whole-source Docker/CI, main routing,
exact-serving browser and private cadence gates are still required. Existing
provider, legal and owner-consent gaps remain open; no blanket enterprise GO.

## October 29 Hosted Green Is Not Local Acceptance

**NO-GO.** The historical `36a56e77` hosted CI, Security and independent
CodeQL results are green, but Docker16 retains an unresolved invitation-race
failure and an incomplete full inventory. The original failure is not erased
by the later two-case diagnostic pass. Test-only joined-worker diagnostics now
cover the affected administrator races without changing their security or
deadline oracles. Focused support31/native27 pass with complete phase/JUnit
evidence; these are not whole-release acceptance. Fresh current-source CI/results and complete canonical Docker
remain required before merge and guarded production deployment. Read-only
Cloud Run metadata at October 28 20:52 UTC still identifies API/web `f49b274e`.

## October 28 Unsettled Scanner Creation Is Not Proven Cleanup

**NO-GO pending joined-source gates.** Security40729502028 fails the real
timeout cleanup test despite a positive cleanup receipt. A deterministic late
create reproduces the false absence claim. Acknowledged create followed by
immutable-ID start shares the existing deadline and cannot recreate a removed
container; missing acknowledgement remains explicitly unconfirmed. Isolated
proposal75/75 preserves all67 prior identities and adds8 regressions, including
three actual Docker timeout/interruption/lost-ack boundaries. Source/head CI,
independent CodeQL results, full Docker and exact production acceptance are
still required. No waived audit, raised deadline or broader cleanup is allowed.
Both real Excel summaries now carry INTERIM05/NO-GO, not a certified release.

## October 28 Scan Workflow Success Is Not Results Acceptance

**NO-GO.** 68C's CI/Security/CodeQL Advanced workflows succeeded, but independent
CodeQL results122895415429 failed with two driver-initialization errors and four
notes. Reporting workflow success as full security clearance was incomplete.
The replacement makes initialization explicit, preserves uncaught interruption
propagation plus incomplete evidence, and includes six new controller cases.
All75 local standard fixture tests passed with matching inventories and phases;
fresh independent results, full Docker, main and production gates remain open.
Docker15's interrupted1887-call progress is retained, never a whole-release pass.
No alert dismissal, policy waiver, timeout increase or mobile-owner edit occurred.

## October 28 Outer CI Deadline Is Not Accepted Coverage

**NO-GO.** DE333's16 PostgreSQL shards retain3483 passing cases/10449 phases,
but shard15 was cancelled at12minutes and its aggregate failed closed. Keep
that job outcome distinct from its successful pytest/upload steps. The proposed
24-shard complete selection lowers per-job work without changing12minutes,
concurrency4, exact-once inventory, phase/JUnit proof or product deadlines.
Current-cost forecast384.334s maximum is not a new wall-clock measurement.
Complete focused guards/launcher, fresh CI and full Docker replacement remain
required. Docker14 was intentionally interrupted before source edits and retains
its incomplete phases/fixtures; zero outer-shell exit is not release acceptance.

## October 28 Completed Native Gate, Failed Browser Gate

**NO-GO; browser replacement and production verification remain open.** The
5df10f35 migration/index replacement now passes the full3483-case PostgreSQL
inventory,10449phases,0failures/skips/retries, with complete source/identity
reconciliation. CI40606343710, Security40606343777 and CodeQL40606343729 pass.
Docker13 nevertheless ended after desktop shard1/2:308P/4F/5configured skips/
2unexecuted of319;321other browser cases not run. These facts supersede the
older8f8b/6cc/942 statuses below without erasing their original failures.

Three patent journeys consumed substantial time in an unbounded synchronous
entitlement fixture. Its scoped asynchronous replacement has18process and
51SQLite/51PostgreSQL component cases passed. The actual integrated18/51gate
also passes with source and owned-tree reconciliation; default CI/full Docker
and application replay remain pending. Keep the separate module-loading
failure open: neither the natural38.8s pass nor controlled directed-lock
cancellation checks reproduce it. Reference
`bugfix-ip-fixture-budget-2026-10-28.md` for ownership and closure boundaries.
No shared authentication/session/lifecycle fence, legal record or paid-provider
policy is weakened. MainB994 and routedF49 remain unchanged at12:21UTC.

## October 28 Provenance Index Replacement

**NO-GO; replacement unverified.** Current8f8b65d7 frontend05 passes1907/1907,
Security40558115629 and CodeQL40558115576 pass, but CI40558115542 fails PG14:
213passes/1failure,642 reconciled phases. The retained-width export returns
the correct51 records using five reads, then fails its228-row provenance cap.
The original CI plans are missing. A complete unchanged-source controlled
fresh-statistics PostgreSQL17.11 reproduction has1484/1484/1377 visits in its
three source-bearing plans, using company/action scans with25/26 filtered
events per loop, not the hypothesized hashed alternative. The ten-second
query assertion was not reached;554.414seconds includes fixture work and is
not export latency. Docker09 was interrupted before stack/product tests.

Add the exact provenance support index with restart-safe concurrent migration;
retain every existing authorization/source predicate. Regress late target
imports under fresh and analyzed statistics, unchanged query/SQL/work/latency
bounds and independently retained plan journals. Full replacement gates,
protected main/deployment, IP18 desktop/mobile acceptance and later cadence
remain required. No workbook verdict or deployed SHA is upgraded here.

## October 27 Exact Export Resource Readiness

Additional current boundary: PR567 Security40548963348 failed only pip-audit
for newly published dnspython CVE-2026-114605 and fpdf2 CVE-2026-114609/114610.
Docker08 remains incomplete, cancelled before stack/product tests. Only the
two dependency resolutions change to dnspython2.9.0/fpdf2 2.8.9, with patched
manifest floors and offline regression; a fresh candidate must pass security
and all release gates. Other successful jobs cannot override this failure.

**Partially implemented; production release NO-GO.** IPLF-030B/037, UJ-04,
J08/M08, NFT-005 and SEC-003/004 map to EXW-MD01..07 in the
[metadata-readiness brief](bugfix-export-resource-readiness-2026-10-27.md).
gcloud list filter+limit2 falsely reported the enabled Cloud Tasks API absent;
the secret-list lookup had the adjacent risk. The local helper now uses exact
owned ServiceUsage GET and Secret Manager name-only GET, verifies project and
resource identity/state, and accepts secret absence only from bounded typed
HTTP404/NOT_FOUND. Denials/malformed metadata remain fail-closed. Canonical-main,
runtime, resource IAM/etag preservation and no-rotation/no-secret-payload fences
remain; diagnostics expose only allowlisted phases, not cloud exception text.

Evidence directory: `outputs/fix-561-20261026/portfolio-export-worker` under the
primary workspace (called E2 below). Retained `E2/serviceusage-red-01.jsonl`
has2 failed cases/6 phases/exit1;
`serviceusage-green-03.jsonl` has142 passed cases/426 phases/exit0, including the
earlier missing identity, typed404/denial and scope negatives. Green02's Windows
PYTEST_CURRENT_TEST oversized-ID setup/teardown failure and complete receipts
remain preserved. Bounded replacement IDs do not reduce the payload test size.
These are local uncommitted-helper results, not new full-source or deployed proof.

B994 built/migrated/seeded and reconciled12 runtime jobs, then stopped16:06UTC
before API routing at API-enablement readback. Cloud Tasks was actually ENABLED;
no owned queue or dedicated worker secret was created. F49 still serves and b994
is uncertified. The canonical three business cadences were restored17:09UTC in
`E2/business-cadences-restore-b994-stop-02/completion.json`; private cadence and
unreleased export recovery remain held. Future closure must bind the actual new
accepted main/tree and canonical Docker/CI/deploy/production/cadence receipts,
not assume old tree89e or add an ad-hoc closure helper as a release gate.

Adjacent static risks remain separate follow-ups: the optional QA manual-grant
helper's filtered job-list limit2 can skip its existing-execution inventory on
an empty result; deploy-prod's latest50 run list filters active status afterward
and can miss an older unfinished run. Cloud Run CLI ordering/current overlap
were not reproduced by this read-only audit. Neither is proof those paths ran
in the stopped deploy. No original workbook or unrelated verdict is upgraded;
legal/source, owner MFA, Ram external cleanup, native, unidentified reopening
and provider/mail UNKNOWN holds remain unchanged.

## October 26 Portfolio Export Execution #564

NO-GO for whole-release closure at f49b274e. Exact QA40323857026's IP18 1280px
export exceeded its15-second bound with an actual16.502-second completion;
50other write cases passed, but3later cases never ran. All earlier validated
component/CI results remain retained, not converted into whole certification.
EXW-01..08 in `bugfix-portfolio-export-worker-2026-10-26.md` require durable
warm execution and recovery without weakening provider, source, ownership,
rolling-worker or request-billing controls. New source is implementation, not
a deployed repair until complete Docker/CI/main/deploy/exact-QA/cadence proof.

## October 26 Verification Request Marker #561

ARCH-OPS-23/QG-SEC-004/SEC-031: Partially implemented; new-candidate release
NO-GO until full acceptance. Independent urllib/curl/PowerShell/Node clients
did not inherit browser fixture headers. Add the authoritative marker on actual
requests while preserving credentials/HMAC/body, TLS and original deadlines.
Five actual Request/CLI regressions fail on old code; complete module9/9 passes
locally. Five native/local-harness header cases also fail then pass5/5. These
component results do not replace full Docker, green current CI/Security, protected
main merge, guarded deployment or exact-serving QA. See the dated issue561brief.

The prior559dependency release is now certified on29865557, QA40256221597,
with399passes/18explicit skips and clean guarded/natural projection cadence.
Keep its original failed attempts and remaining consent/provider/MFA caveats.
Mobile558remains independently NO-GO; its resumed Files work cannot be summed
with the earlier23-case core receipt or labelled production from this fix.

## October 26 Mobile Distribution Gate

J20/M22 remains **Partially implemented; release NO-GO**. Organization-first
publication under Orchestrum Technologies LLP is selected, with enrollment,
D-U-N-S, final identifiers and signing still absent. Current local custom-scheme
sign-in is incompatible with production's registered HTTPS callback policy;
verified Universal Links/App Links and actual native production handoff are
required, not a policy relaxation. Preserve the strict unpatched Expo/forge
audit failure. Patched Python dependencies and local API/web source gates do
not certify the full native matrix, physical devices, store declarations,
signed beta, current main/CI or deployed release. See
[store preparation and scoped evidence](mobile/STORE_RELEASE_2026-10-26.md).

## October 25 Native Runtime Replacement

Release remains **NO-GO**. Standalone Android startup and manual native/browser
sign-in were observed, but the full inventory found an unreliable asynchronous
browser-to-app launch. Explicit launch, one-use grant expiry and private callback
cleanup have web79 component evidence; fresh exact-source API/web/APK and native
replay remain required. No native, signing, iOS, advisory or full-matrix gate is
waived by the portable Mac fixture preparation or Windows Hermes export.

## October 25 Native Gate

J20/M22 remains **Partially implemented; release NO-GO**. Integrated file/session/
date/source/private-reader components pass 295 mobile tests and strict TypeScript;
native 23-case collection is not execution. Exact candidate Docker/APK acceptance,
MacBook iOS, complete MOB-01..40, signed distribution, shared regression and
dependency/privacy/security gates remain open. Do not suppress the four existing
node-forge findings. See `mobile/MOBILE_BUILD_CHECKPOINT_2026-10-25.md`.

## October 24 Native Development Gate

J20/M22: **Partially implemented; release NO-GO**. Expo58 app, Compose Expressive/
SwiftUI adapters and separate native device sessions are source components, not
two-platform acceptance. Native internals include Material3-beta; the Expo CLI
node-forge advisory has no patched release and is not waived. Web/root lock audit
findings are separate. Android debug build/install/launcher are now verified,
but CaseOps screens, Xcode/native E2E, complete core workflows,
MFA/session/source/lifecycle proof, registered HTTPS links, full shared Docker
regression, privacy/signing review and signed beta remain required. Evidence and
explicit open features: `mobile/MOBILE_BUILD_CHECKPOINT_2026-10-24.md`.
Owner-authorized Android tool installation and accelerated AOSP emulator boot
are verified separately in `mobile/NATIVE_TOOLING_EVIDENCE_2026-10-24.md`.
They do not close APK, native workflow, iOS or release gates.

## October 23 Native Client Readiness

**Missing; native release readiness NO-GO.** J20/M22 has a five-round planning
specification, not an app. Browser bearer compatibility does not prove native
refresh/device revocation or handoff: current refresh expects unexpired access,
logout clears browser cookies and step-up is user/membership-scoped. Define and
test the separate native contract without weakening cookie/CSRF or realm fences.

Today scope/GC streams and native viewer integration are **Partially implemented**
as reusable server primitives, not complete phone surfaces. Global inbox/device
registration/APNs-FCM transport and persistent private offline policy are
**Missing** for the proposed client. V1 intentionally excludes persistent private
offline content and external native sharing; audit viewer temp/cache/download
headers before release. These are mobile-readiness findings, not an assertion
that the existing browser release failed or that a Matter automatically reopened.

Require the forty planned native scenario groups, OWASP MASVS-aligned review,
actual Android and iOS evidence, compatible full local Docker/backend regression,
green protected-main gates and signed-beta/store review. macOS/Xcode/Apple and
Play ownership, privacy/retention and approved spend remain explicit dependencies.
See `mobile/MOBILE_APP_PLAN_2026-10-23.md`; no infrastructure, provider or legal
data was changed during planning and no native pass is claimed.

## October 25 Dependency Security #559

QG-SEC-001/002/004 and ARCH-OPS-23: Partially implemented; release NO-GO
until new exact-source acceptance. Current-main E3B Security40180159530
reports Filelock, Undici, Zod and Nodemailer advisories. The focused candidate
pins stable patched releases4.2.4/7.30.1/4.6.7/10.2.1, retains exact upstream
licence material, and adds real parser/cache-lock plus all-copy lock regressions.
The old parser reproduces an incorrect example-domain recipient without sending
mail. No breach is established, and no audit threshold or fence is waived.
Full Docker, hosted CI/Security, protected main merge, guarded deployment and
the exact-serving browser replay remain mandatory. Mobile PR558 is separate.
See `security/dependency-security-559-2026-10-25.md`.

## October 23 Async Export Acceptance Drift

Partially implemented under existing IP15-018/IPLF-030/037 and J08/M08 ownership.
API/web875 is deployed; QA39915271013 is NO-GO395P/18S/1F. The failed desktop
export actually completed51 rows in10.49seconds, after an inherited10-second
production assertion but inside the existing15-second local bound. Preserve
that failed evidence and keep the unrelated interactive10-second budget.

A dedicated finite operation wait and metadata-only export route diagnostics
are implemented locally. Completion, failure, deadline, identity, readiness and
transport behavior must remain under regression with one original enqueue and
byte-exact CSV content. No application runtime, source eligibility or worker
durability guarantee changes. Notes now has actual production acceptance, but
the three Batch3 checks remain unverified until a complete replacement release.
Private cadence stays paused until the successful exact-SHA QA and guarded
later clean-maintenance resume. No policy, provider-cost or legal-source waiver.

## October 23 Production Credential-To-Inventory Contract

**Partially implemented; release certification NO-GO.** PR555 is deployed as
44d3d0be, but exact QA39881030365 exposed Notes22 assigned to generic tester
credentials instead of its required legal tenant. The guard worked before
that case's transport. Cancelled remaining roles are incomplete. Correct the
project assignment without broadening access, preserve the172-case semantic
union and bind the positive zero-retry Notes receipt to its exact legal role.
Independent real collection, complete affected contracts, fresh canonical
Docker and hosted gates plus a new exact-release production run are required;
old723 component receipts cannot be relabelled as a new candidate's full gate.
Keep the maintenance resume guard closed until actual successful QA and two
later clean same-image reports. This is a verification configuration defect,
not proof that Notes is corrupt or that a disposed Matter reopened.

## October 23 Security Freshness At Release Boundaries

NO-GO for production release366686f6. Candidate88's full Docker3376P and
630P/10browser skips, frontend1875P and earlier hosted CI remain valid historical
proof, but main Security39841340297 now detects a critical Next dependency.
The deploy script previously refreshed canonical main without requiring that
revision's current required security outcomes. Parent stopped only the owned
build processes and cancelled both Cloud Builds before migrations/routing;
production remains92f162b4. No physical-instance or all-history scan claim.

Replace the vulnerable graph with stable Next16.4.2 and Vitest/coverage4.1.12 and prove
their complete runtime/compiler/tool closure, not merely the manifest string.
Four actual RED assertions become GREEN and local strict audit reports zero
findings. Required exact-main Security admission must fail closed at pre-cloud
and post-build boundaries, preserving all existing current-main/QA gates.
Patch, full affected contracts, fresh canonical Docker/CI, protected merge and
deployed replay are still required. This gap is not closed by cancelling a
release or by accepting a prior green scan. See the dated Batch3 task brief.

## October 22 Named Workflow Coverage Gap

Fresh e01 CI exposed another test-only clock defect: the names fixture minted
report cursors at a fixed timestamp, but PyJWT validated against real time.
All four pagination kinds failed after13:34:56UTC; the earlier native pass ran
before expiry and does not close this time-dependent gap. The correction scopes
the same clock to actual report-token validation without changing authentication
or production TTL/signature/audience/expiry checks. Seven new boundary cases
run on SQLite and canonical PostgreSQL. Preserve both failed native shard
envelopes and the local four-case RED; replacement gates remain required.

The actual six new Docker journeys now pass on dabd6704, including current
revision approval/edit invalidation/finalization and contact preservation.
Complete frontend coverage03 is1864P with whole-input stability. Keep release
NO-GO: full exact-candidate canonical Docker and production proof remain open,
and Security39782850145 failed its real-client cleanup harness case before
scanning. The scanner/helper correction must prove actual owned-container
absence rather than trusting a removal command's exit code. Do not classify
this infrastructure failure as a detected secret or a successful scan.

Partially implemented: the old drafting browser title claimed regeneration,
approval and finalization but stopped after requesting changes. This was a
verification gap, not proof those later boundaries worked. Preserve that limit,
correct the title and add an actual dated zero-citation -> recovery -> current
revision review -> edit invalidation -> re-review -> finalization journey with
reloads. Independently reconcile the mobile project's allowlist; the generic
dated-file pattern alone does not select its mobile cases. No legal-safety,
provider-cost or private-source fence may be weakened to manufacture a pass.
Batch3 Docker, exact-source CI and deployed browser acceptance remain pending.

## October 22 Real Workflow Test Dependency

CI39759376390 / candidate24be failed only the notification runtime workflow's
implicit default test-server download with503, before its application assertions.
The candidate correction provisions the official pinned v1.40.0 fixture before
the exact selected shard, verifies archive/executable integrity on cache hits
too, and keeps the real workflow and no-paid isolation. Full offline component
proof is59P/177phases/0skips plus12 acquisition cases. Hosted new-head CI and the
combined exact-candidate Docker/release gates remain pending; no production GO
or owner acceptance follows from this component result. See the offline-tools
runbook for bounds, provenance and replacement instructions.
Follow-up CI-marker fencing refuses absent explicit provisioning before any
implicit SDK acquisition; ordinary developer behavior remains unchanged.
Complete replacement offline proof is62P/186phases/0skips plus12 acquisition
cases with `CI=true`. Hosted new-head and full release gates remain pending.

## October 22 Docker Filesystem Admission

Confirmed release-infrastructure NO-GO: the Leads081e whole Docker gate passed
its native suite but both real mobile enquiry/admin journeys received503 when
PostgreSQL could not extend files on Docker's full Linux filesystem. Windows
host capacity was not the relevant capacity. Preserve that failed evidence;
neither the product journeys nor an earlier green native run certify release.
The replacement gate must measure actual bytes and inodes at every expensive
boundary, record owned network-disabled probe cleanup, and refuse missing or
insufficient measurements without pruning or weakening any assertion. The
runbook is `runbooks/docker-acceptance-storage.md`; full replacement acceptance
remains required after recovery of reviewed unused local build images.

The same schema change also exposed a stale compiled governance projection.
Regeneration must preserve the reviewed classification and preservation fences,
with complete PostgreSQL legal-hold replay and new-head CI. Do not treat the
stale-projection503 as an exception to legal-hold enforcement.

## October 22 Isolated Administrator Grant Recovery

PRA-13 report-name extension is locally implemented but release-pending: enrich only selected-page IDs
or the bounded Overview alert set with current authoritative Company names.
Do not copy the complete account directory into a DTO or add browser lookups.
Keep legacy strict clients working while opting new clients into named rows;
missing name evidence must remain explicit.

Partially implemented / release NO-GO for PRA-10..12 recovery scope. An explicit report-grant
revocation is not shared-account deletion and cannot justify deleting a User or
tenant data to release an email address. Add audited, root/issuer-scoped resend,
directory removal and fresh re-admission while preserving password/MFA proof,
obsolete-link/session fences and transport uncertainty. Reproduce and test the
actual unopened-invitation sequence on both supported databases and at desktop
and mobile widths. No provider send or real account mutation is acceptance setup.

Current local checkpoint:1835/1835 full frontend, zero skips; nine-module native
selection318P/954phases with an explicit unselected-test source-drift caveat;
stable native issuer supplement4P/12phases. The database admits only one active
root and one pending/active manager per root. Preserve those native constraints,
not a fictitious concurrent two-manager fixture. Full committed Docker, current
CI/main and exact-serving combined release remain pending.

## October 22 Recent-Collection Determinism

Partially implemented / release NO-GO. The complete f26 PostgreSQL failure proves
equivalent workspace DTOs disagree only in notes. Unordered Matter.notes directly
feeds the first-three Recent notes surface, so this is a user-visible source
defect, not an excuse to weaken equality. Require a shared timestamp-descending,
unique-ID tie-break contract at database and materialized read boundaries, full
record retention and native/browser reload proof. Audit sister chronological
collections without imposing note ordering on unrelated business sequences.
No global chronology or data migration is inferred or authorized by this fix.

The bounded sister audit identifies timestamp-only SQL ordering before existing
communications/notes/attachment source limits. The final merged timeline already
sorts by time and ID but cannot recover unstable capped membership. Preserve
current ascending/descending directions,500-row caps and visibility filters;
append unique source IDs before limits and prove exact tied-boundary subsets.
The ordinary matter timeline already has stable composite ordering and remains
unchanged. This sister risk is source-backed, not another observed hosted failure.

## October 21 Public Enquiry Operations

Partially implemented. Existing public form admission is already durable, but
isolated manager readback and a persistently wired, new-only notification cohort
need focused and release proof. Preserve historical/unknown attempt states and
original idempotency snapshots; never drain legacy pending rows or put submitted
PII into notification mail. Test claim expiry/concurrency with no transaction
during transport, no-paid persistence, MFA/realm/revocation fences, bounded
pagination and data-preserving SQLite/PostgreSQL migration health. The90-day
purge remains disabled and unapproved. See
`docs/public-leads-admin-2026-10-21.md`. No production readiness claim yet.

Mail activation must not depend on post-response CPU. Admission and founder
retry are queue-only; the existing scheduled reminder job owns the actual
claim/transport. Retain its unknown-outcome and no-paid fences without a billing
change. A deterministic RED proved the old HTTP send; the combined worker-only
replacement and complete gates remain required, separately from the149 passed
historical migration/index controls.

## October 21 Cross-Dialect Renewal Responses

C24 is NO-GO after nine Pillow findings. The subsequent installed-set audit
also identifies vulnerable uv outside the app lock. Require Pillow13, uv0.13.5
and an auditable FastEmbed metadata-only compatibility rebuild with ordinary
installed-dependency validation, not an incompatible overridden environment.
Debian and pip trust selection must exclude G3 while preserving other roots,
including when an upstream image already excludes it. Full gates are pending.

C23's adjacent audit finds the same compromised root in Node22.14.0's
bundled and image system stores, with reachable web-to-API HTTPS fetches.
The Python fix does not remove that trust. Require a reviewed replacement
default store and actual offline HTTPS/fetch positive/negative checks;
certificate/hostname verification and the existing audit policy stay enabled.

The complete C22 focused browser replay now passes4/4, but its security scan
fails newly published critical GHSA-6q48-6c7w-9gw2. Frozen certifi2026.2.25
must be replaced by patched2026.10.19 and all shipping images rebuilt, with
fresh audit/full gates. No TLS bypass or audit exclusion is authorized.
Docker12/13 remain incomplete for the retained operator/supersession reasons.

**Partially implemented / release NO-GO.** R21's main browser failure is not a
SQLite lock diagnosis: local evidence proves a committed write followed by a
circular-reference failure in the shared tracker query. Distinct staged CTE
identities must preserve tenant/ACL/current-source fences and PostgreSQL work
bounds. The subsequent full-journey failure also requires explicit UTC offsets
on known persisted notification timestamps, not a timezone-specific browser
exception. Fresh complete gates and exact-serving replay are still required;
production remains `9cf76f2b`. Evidence and regression scope are recorded in
`docs/bugfix-renewal-cte-identity-2026-10-21.md`.

## October 20 Delegated Report Security Boundary

The local implementation now passes both complete dated desktop/mobile
journeys (`platform-pw-local-06`, 2/2 without skips/retries), including live
local realm denials, one-use setup/reset, used-factor rejection and revocation.
Pending invitation replay preserves its delivery and cannot reactivate a
revoked grant; two PostgreSQL overlaps prove one admitted send. A real-client
session regression distinguishes the exact typed MFA factor refusal from
revoked/expired/unverifiable 401 responses. These are scoped local results,
not a deployed authority grant or final release certificate. Full current
CI/coverage, Docker and production acceptance remain required; the initial
manager must choose their own credential and MFA after the explicit bootstrap.

**Partially implemented / release NO-GO.** The existing founder-only console
does not implement invited reports-only administrators or independent global
report login. The owner authorizes `sanjeev@orchestrum.in` as the initial
manager, not a tenant permission bypass. PRA-01..08 requires separate live
delegation, token/cookie realm, mandatory MFA, one-use invitation/reset,
revocation and audit, bounded account/report reads and no paid-provider or
founder-write capabilities. Preserve existing founder seeding and tenant
session fences. No production grant, new initial-password email or release
acceptance has occurred. Map every new security class before CI and retain
fresh migration, PostgreSQL race, browser and exact-release evidence.

## October 20 Activity Report Governance Admission

**Partially implemented / release NO-GO.** C16 `94db8c27` failed the required
data-governance change gate: recipient settings, the SendGrid sender and scheduler
cadence changed without a canonical map update. Docker09 was not launched.
J14/M14/US-040/042 now records the existing confidential cross-account report,
operator-only recipient configuration (not tenant ACL/consent), SQL aggregate
provenance, external SendGrid/mailbox disclosure, private personalizations and
zero task retries. No retention duration, deletion, residency or inbox-delivery
guarantee is added. The generated view and metadata regression must agree;
the exact HEAD-only change CLI requires a fresh post-commit rerun. Focused local
checks do not replace candidate CI, Docker, deployment or delivery acceptance.

## October 19 SQL Observation Integrity

**Partially implemented / release NO-GO.** C7 complete CI failed four SQL
observation cases despite all16 specialist plans passing. We missed adjacent
SELECT-prefix collectors during the CTE change; targeted plan/ACL proof did not
certify their measurement integrity. C8 is test-only: exact shared AST guard,
nested DML/TextClause/TextualSelect rejection, retained raw events and unchanged
or stronger all-statement budgets. Separate completed runs passed29 unit cases,72 PostgreSQL cases/216 phases
in six files and79 SQLite cases/237 phases in five files. Their inventories and
source checks agree; operator-superseded C7 Docker remains incomplete.
The corrected candidate still requires fresh complete release gates. Serving P9cf,
private Scheduler hold, no QA-grant replay and user-deferred external cleanup
remain unchanged. See `docs/bugfix-sql-read-oracles-2026-10-19.md`.

## October 19 Import Review Recovery

Canonical IP read-policy work remains release-blocking. Repeated actor-team
eligibility made continuation acceptance order-sensitive (CI2109, ordered2346,
cap2048). Candidate anonymous statement-local CTE preserves the existing ACL;
shared-consumer and exact-serving proof are required before release. See
`docs/bugfix-ip-statement-team-plan-2026-10-19.md`.

**Inconclusive / candidate implementation pending exact-serving proof.** BUG-008's UI now
distinguishes non-blocking source notes from errors and exposes existing saved
preview refresh. No backend context/legal policy or schema changed. Current
read-only production diagnosis cannot certify mutation/reload/replay; neither
valid counts nor duplicate skips are created records. Preserve existing C6 gate
ownership. See `docs/bugfix-ip-import-recovery-2026-10-19.md`.

## October 19 Specialist Read Recovery

**Partially implemented / release NO-GO.** Docker15 exposed390055 units of
specialist docket work against2048 despite green hosted same-source CI. A
tenant/status scan repeated52 times. One ordered PK candidate must precede
exact identity/tenant/current policy checks; a LIMIT alone was insufficient.
Full scoped25/75 native and two SQL-composition guards pass, unchanged budget,
four plans1000-1485. Full Docker/CI/main/live/cadence gates remain outstanding.
See `docs/bugfix-specialist-docket-seek-2026-10-19.md`; no broader readiness claim.

## October 19 CI Correction

**Partially implemented / NO-GO.** C3ed13138d required CI failed a stale compiled
governance projection and historical frozen-worker migration calls. Regenerate
and validate before Docker; retain the exact historical fence during the pause
and prove the full captured-head upgrade after join, raw rows unchanged. Do not
raise the concurrent-index lock budget or weaken legacy rejection. Docker13's
operator-stopped prefix is incomplete, not current candidate acceptance.
Fresh complete gates, canonical main, exact-live QA and private cadence remain
required. Serving9cf and the two workbook56/23 checkpoints are unchanged.

Scoped proof now passes74/222 plus two genuine expected baseline failures,
sealed26125c6550f3424c; all17 CI preflight commands and104 isolated Docker
guard controls pass. Preserve the invalid guarded baseline and incomplete
runner attempt. This does not certify full Docker/hosted/main/production.

## October 18 Processing Read Consistency

C3 strengthens the internal company contract, but full release acceptance remains
blocked. Its original59 native cases/177 phases passed the assertions executed;
all15 plans remain retained. The oracle omitted Bitmap Index Scan work and
missed nested opaque TextualSelect DML, not an observed product mutation: actual
helper SQL is typed/read-only. Reported24,580 total was undercounted. Corrected
RED6 completed3P/3F across18 phases; foreign-default40,998/40,999 exceeds the
unchanged33,028 bound. Raw Job work16,387<=16,514, rank input8,193 and latest16
remain valid, including the8,192-job foreign cohort. Ordered six-key index
EMPTY/RETAINED modes each yielded3P/3F and12 plans (24 plans/36 phases total),
insufficient receipt0a0e6608cf906b80; exact evidence is in the bug doc below.
C2 failures remain preserved. Both LIMIT variants completed3P/3F; the narrow
company/type index passed both six-case timings with default16,418 and adverse
maximum24,612<=33,028, exact DTOs retained. Causal receipt087c2764140591d9 is not
migration or full native acceptance. Full release acceptance remains outstanding.
Serving P remains
failed, private cadence PAUSED, manual-IP grant unreplayed, workbooks56/23
unchanged. Partially implemented / NO-GO until complete
Docker/CI/live/cadence proof, without weakening original work limits.
Actual101/303 is82P/19F:32 migration and10 legacy passes are scoped proof, not
full acceptance. Eighteen HTTP setup paths hit long Windows temp storage; one
upload barrier's original Future exception remains unclassified. Retain7e79a3fd
and rerun the entire inventory on short owned storage plus diagnostic controls.
The complete replacement is105P/315 phases, zero skips/retries/errors, all15
plans and32+10 migration cases passed. Receipt99f2c417488ae98b proves frozen
native scope and source/execution-chain/cleanup integrity only. Preserve failed101
and UNKNOWN history; full Docker, candidate/main CI and exact-live/cadence remain gates.

**Partially implemented / NO-GO.** Worker atomicity exists, but separate source
and job SELECTs can produce an internally inconsistent workspace. Controlled
native Matter/Contract HTTP REDs establish this gap. Repair includes all shared
readers, IP OCR eligibility and deriving top-level IP receipts from the frozen
matching version, without autoflush, source-body/history materialization or
weakening access/lifecycle/claim fences. Serving9cf failed one of404 production
cases, despite50/50 dated and47/47 public passes. Full replacement release and
clean guarded cadence are pending; no broader product/provider certification.
See `docs/bugfix-document-workspace-snapshot-2026-10-18.md`.
Scoped combined-02 passes50 native cases/150 phases, including OCR denial,
tenant/type binding, dirty-state preservation and retained-history plans. Its
local fixture measurements do not establish production plan performance.

## October 18 Retained-Volume Acceptance Gap

**Partially implemented / NO-GO.** Serving `ee351e0c` passed local Docker and
actual-main gates but failed production39042539115 (383P/3F/18 explicit skips).
The tracker API returns correct50+1 fixture identities yet incurs excessive
latency at1345 retained current records. Compiled SQL expands shared date and
provenance predicates. The isolated1345-record native RED now measures the actual
29.11second plan,28.18seconds JIT and1.39MB SQL; staged source-fact GREEN retains
exact identities/counts with29KB SQL and12.027ms count execution. This is not a
production EXPLAIN or whole-release proof. The family route additionally dropped
five shared filters; its seven route/validation/OpenAPI cases now pass.
Acceptance must cover realistic current-record width and immutable provenance,
measure actual PostgreSQL plans/work/runtime, and preserve exact category totals,
access rechecks and signed continuation semantics. Calendar's separate failure
remains unexplained despite a scoped2/2 replay. Final release evidence was skipped;
private cadence stays paused until fresh full certification and guarded resume.
See `docs/BUGFIX_IP_TRACKER_PRODUCTION_SCALE_2026-10-17.md`.

## October 17 IP Calendar Acceptance Boundaries

**Partially implemented.** The serving6af baseline passed production38989524122
and canonical guarded private-cadence resume. Do not repeat the older29d blocker.
Remaining user outcomes require complete recipient dismissal/receipt/recurrence,
hearing/reminder persistence and authorized bounded tracker filters, views,
exports and continuation. Positive source verification and external consent are
separate from UI empty-state correctness; neither may be invented. New source
changes remain NO-GO until fresh Docker/CI/exact-production evidence. See
`docs/BUGFIX_IP_CALENDAR_OPEN_ITEMS_2026-10-17.md`.

## October 17 Private Resume Identity

**Partially implemented / NO-GO.** Production38942699099 on29d completed all11
required jobs and396 native cases (378 pass/18 skip), with two later clean
maintenance runs. Canonical resume65074 rejected actual doubled matrix names
before mutation. Candidate role matching rejects duplicate aliases, incomplete
jobs, invalid IDs/times and resolver drift; all preexisting resume fences remain.
Scoped offline Docker is not a new whole-release gate. Fresh PR/main CI and
production replay remain required. See
`docs/bugfix-prod-verification-job-identity-2026-10-17.md`.

## October 16 Production Certification Budget

**NO-GO for certification, not a rollback claim.** PR539 is merged and serving
as599defc3. Complete local Docker and main CI/Security/CodeQL passed, while
prod38888165664's tester job exceeded38 minutes despite complete102-pass/
13-skip native evidence. Require the full partition union, retained cancellation,
unchanged serial mutation/deadlines, successful replacement jobs and later
clean projection cadences. Initial monitoring maturity may wait only within the
existing bounded deadline; authentication/transport and positive-zero fences
remain unchanged. See `docs/bugfix-prod-verification-budget-2026-10-16.md`.

## October 15 Persistent Renewal And Responsive Control Gap

Partially implemented. Existing versioned IP records and delivery intents do
not prove daily recurring source-date reminders. IP15-001..022 require bounded
persistent discovery, one unique occurrence, downtime catch-up without bursts,
current tenant/ACL/lifecycle/source checks and truthful delivery state. The
shared narrow-pane layouts also need actual usable-field geometry. Fresh
PostgreSQL, full Docker and exact-serving browser evidence remain mandatory.
See `docs/BUGFIX_IP_RENEWAL_TRACKER_2026-10-15.md`.

## October 15 Production Replay And Candidate Recovery

**NO-GO.** PR537 is serving0c82fbb0 after green Docker/current-main gates. The
worker startup repair is positively verified by four production indexing cases,
but38693611994 exhausted tester admission and retained Review/Notice failures.
An old queued IP document advanced the Review epoch during QA. The replacement
adds bounded read-only pre-QA queue coordination and complete serialized case
partitions without weakening the private fence or increasing test deadlines.
See `docs/bugfix-qa-quiescence-2026-10-15.md`. Full replacement live acceptance
and two post-QA clean maintenance runs remain open; the QA grant is consumed.

PR538 CI38716637035 adds one Calendar browser acceptance failure, not a new
demonstrated product or data-integrity defect. Its all-events modal reopened
instead of overflow; preserve the trace and exact subsets while synchronizing
the test's actual close/focus lifecycle. All three current scans are clear on
15458561 only. Fresh amended-source CI/Docker/live evidence remains mandatory.

## October 15 Worker Environment Acceptance

**NO-GO.** Release62243583 is serving and the approved QA grant is consumed,
but Ready/config-matching document jobs crash on real cloud protocol string1.
The court Settings boundary shares the defect. Preserve four live index failures,
the Notice indexing failure and tester interruption in38660900422. Strict parsing
and both real-image offline startup controls now have scoped proof; replacement
full Docker/CI/release/live acceptance is outstanding. No admission, tenant,
provider-cost or private-cadence fence is weakened. See
`docs/RELEASE_RECOVERY_IP_CALENDAR_2026-10-14.md`; prior statuses remain history.

## October 14 Serving Release Recovery

**NO-GO / Partially implemented.** PR535 merged and API/web serve09d79527,
but native CI exceeded its job budget and guarded release failed before the
approved manual-IP grant. Fresh source-bound CI/Docker/CodeQL, exact-SHA
release, actual test-legal acceptance and post-QA cadence remain required.
See `docs/RELEASE_RECOVERY_IP_CALENDAR_2026-10-14.md`. Older checkpoints are history.

## October 13 Canonical Release Checkpoint

October14 dfa full Docker is NO-GO: 2,996 native passes/one work-bound failure,
8,991 phases; all556 browser cases unexecuted. A separately labelled retained
plan isolates repeated global Team scans, not the bounded docket lookup. The
26f97222 shared IP membership-first correction has166 scoped native passes,
144 SQLite passes and60 exact native supplements; max page work1,279 under
unchanged2,048/128/5s bounds. All failed scopes remain retained. Fresh joined
gates, canonical merge, guarded release and live replay are pending; production
is3dbf, the QA grant is unexecuted and historical reopening is Inconclusive.
See `docs/BUGFIX_IP_CALENDAR_2026-10-13.md` for cause and proof limitations.

The new participant-observation correction has114 scoped native passes/342
phases, preserving105 original identities and111 assertions under unchanged
deadlines/GC/security. Real admission and delayed-preflight controls supplement,
not replace, the failed40e8 hosted evidence. Complete amended-source gates and
exact live acceptance remain pending; no deployed closure or QA grant is claimed.

October14 fresh40e8 CI is NO-GO despite19 prerequisite passes and clean secret
scans. The web gate fails two offline readiness fixtures after a required
timezone read; the a446 local correction has a complete204-file/1,323-pass
frontend replacement, not hosted closure. Native shard3 has373 passes and one
missed directed-wait deadline; its final snapshot contains the expected edge,
and its process-wide GC timing is retained without thread/cause overclaim.
Complete deterministic native and final-source release gates remain required.
The independent099 specialist module passes19 cases with measured executor
bounds; that scoped proof does not accept the joined release. Production is
still3dbf and the approved QA grant is unexecuted. See the October13 bug document.

October14 native gate: frozen655 has2,957 native passes and one genuine5s
specialist-list timeout; its556 browser cases did not execute. The parent join,
not its indexed grant probes, materialized the authorized docket set. The
PostgreSQL per-candidate lookup correction preserves all access/lifecycle
predicates and adds actual executor-work proof. Fresh complete native replay,
joined Docker/CI/CodeQL and deployed acceptance remain required; no old proof
transfers. Adjacent ordinary joins remain audit candidates, not demonstrated
defects. The query bound currently targets the reported alternating-visibility
first-page fixture. Production is still3dbf and the QA grant remains unexecuted.

October14 acceptance correction: J08/M08/US-022..025/FT-042..043 and
FT-078..082 retain non-hearing stable ties and actual loaded hearing navigation.
UJ-02/04/26 and IPLF-037 require recipient-readable delivered renewal content,
not only a queued/delivered status. The complete local content RED has two
failures plus two history passes on3f639af0; current read-path closure is pending.
The QA grant remains approved but unexecuted. Canonical audit ownership is
restored with219 scoped passes across seven complete modules; fresh joined
CI/CodeQL/Docker/main/deploy/live gates remain required. Production remains3dbf,
canonical main30e, historical reopening cause Inconclusive. These scoped results
do not certify the final joined release. See the October13 bug document.

The earlier four-PR batch is merged as main
`30e7229368de013123e9a48db2b19230829ddac2`, tree
`88cf5e4c9a59ea8ad721e69cf2efe7784e5081e0`, identical to accepted `51ecde9c`.
Its complete workstation Docker gate has 2,898 native passes and 540 browser
passes plus ten explicit skips, natural exit zero and sealed artifact/cleanup
reconciliation. Candidate CI/Security/CodeQL passed. Main Security and CodeQL
passed; main CI38399405530 also completed successfully. This supersedes earlier merge/local-gate
checkpoints below, not their retained failed evidence. Production is still
`3dbf364d`; no new deployed closure or scheduler resume is claimed.

The October 13 IP/Calendar scope is draft PR535, with subsequent acceptance
corrections under review and fresh whole-candidate gates required. Actual
production preview reproduces native Excel datetime upload 500 on serving
3dbf, request `ip-native-date-prod-7a0ae37155884f198720b24eda3006b8`; native
baseline establishes JSON serialization cause. Scoped corrections remain
Partially fixed pending fresh Docker/full CI and exact-production browser
replay. Historical reopening cause remains Inconclusive. See
`docs/BUGFIX_IP_CALENDAR_2026-10-13.md` and
`docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.

October14 QA readiness checkpoint: the owner approved one non-billable manual-IP
grant for test-legal only under existing M14/US-041 and IP workspace ownership.
Read-only production inspection finds one manual_active grandfathered_free
subscription with no IP override. The one-shot control preserves plan/status,
other entitlements, providers, configuration and GBA; consumed replay cannot
regrant after revocation. No production grant has executed. Scoped operator
coverage has39 SQLite and29 PostgreSQL passes, and the four governance modules
have47 passes. These do not certify the joined release. Fresh final-source
Docker/CI, canonical merge, guarded execution and exact live browser replay
remain required. The historical unidentified reopening remains Inconclusive.
See `docs/runbooks/test-legal-manual-ip-qa-grant.md` for the operator procedure.

## October 13 Import And Calendar Acceptance Gap

**Partially implemented / NO-GO**: Calendar presence-only tests missed a dead
overflow div, and API omission prevented source-backed court/time rendering.
The new joined read and accessible hidden-event list have scoped local proof,
not new-image or deployed proof. IP optional-column/partial-import/renewal scope
must preserve canonical identity, permissions, bounded work and delivery truth.
Historical reopening cause remains Inconclusive without identifying the
reported persisted record. `docs/BUGFIX_IP_CALENDAR_2026-10-13.md` owns evidence;
no prior frozen-candidate acceptance is transferred to this scope.

## October 12 Integration Checkpoint

October 13 passive evidence checkpoint: **NO-GO**. faff hosted native has one
observer-overflow teardown error after 362 passing calls in that shard. The
finite evidence-buffer correction has 37 native passes/111 phases and strict
over-bound rejection, with production GC/locking/deadlines unchanged. Full
fresh release/live gates remain; no backup/provider/latency closure follows.
Evidence: `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.

October 13 PostgreSQL strategy checkpoint: **Partially implemented / NO-GO**.
The ba full Docker browser gate exposes a strategy 500 from shared authority
read provenance, despite green hosted/native companions. Real unchanged-image
reproduction confirms indexed literal columns and a raw vector probe; preserve
the transaction fence, index semantics and bounded vector work while correcting
construction. Three serial/four mobile cases did not execute. Fresh complete
and live gates remain; `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md` records proof.

The structured-query correction has 42 native PostgreSQL and 299 adjacent unit
passes with fully reconciled phases and inventories. Complete amended-source
release and live gates remain; backup/restore and provider gaps are not closed.

October13 Windows artifact checkpoint: release is **Partially implemented /
NO-GO**. ce hosted CI and fresh 2,854-case native acceptance pass, but artifact
retention stopped Docker after 272 browser passes/one skip, leaving 277 unexecuted.
Normalize real forward-slash Windows report paths and reject unavailable
metadata separately; retain junction, containment, complete-tree and hash
controls. 50 offline Windows tests pass; fresh amended-tree full gates and live
release proof remain. See `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.

October13 browser checkpoint: responsive contract navigation is **Partially
implemented / NO-GO** after a real393px tab/panel overlap. Complete6fc browser
evidence has one failure among550; all non-browser CI jobs passed. Current
CodeQL SARIF clears552 without a waiver. Whole-source/mobile/live replay is
still mandatory. See `docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`.

October13 final-candidate checkpoint: release remains **NO-GO / Partially
implemented**. Complete dd7 Docker native gate has2,852 passes/one failed
global recovery assertion; browsers are unexecuted. Hosted CI artifact drift
and CodeQL552 require fresh amended-head proof. Scope/receipts and the exact
127-case mixed observability clarification are in
`docs/RELEASE_PR533_ACCEPTANCE_2026-10-13.md`. No production control waiver.

Replacement-freeze proof: retention is **Implemented** at the focused native
boundary (51 controls,252 real PG cases, complete long-path binary receipts).
Failure observability is **Implemented** in source with24 unit and127 selected
passes (103 PG-marked/24 pure) and bounded hash-bound journals.
Full hardening has341 passes and one
original Windows POSIX-policy skip. Release is still **NO-GO** until fresh
complete CI/Docker/main/live gates; historical hosted cause is not inferred.

October13 IST: **NO-GO.**4eda's API coverage, Security,16 static gates and actual
musl package bindings pass, but CI native3 failed a directed-blocker assertion.
Missing retained native/future evidence prevents product attribution. Native
runner retention is **Partially implemented** after82 actual Windows path
failures in its complete first child; two other observer failures remain
Inconclusive. The remainder was interrupted and browsers never executed.
Diagnostics and short-runtime/long-evidence correction need actual native
replay and complete replacement acceptance. Production remains unchanged.

Candidate-freeze note: independent review tightens the new window allowance
to zero arguments, with retained RED and current175-case/525-phase replay proof.
Both interrupted broad/finite scopes
stay incomplete pending fresh exact-head full CI and Docker reconciliation.
Shared provenance remains **Partially implemented** for release; **NO-GO**.

20:20 UTC: **NO-GO.** Whole-file native process isolation is **Implemented**
at the runner/control level (37 driver tests and all27 original wrapper cases
on both shells); full real native acceptance is still pending. The complete
328-case offline release scope has327 passes and one original POSIX-only skip.
Shared provenance and authenticated accounting remain **Partially implemented**
for release: 7cb CI has37 failures across three fully inspected shards, and
the mixed broad run was explicitly interrupted, not accepted. Native fixture
correction has126 complete passes; its observer-only failure remains preserved
beside independent reconciliation. No cloud backup, restore, deployment,
financial-baseline or provider-activation claim is made.

19:17 UTC: **NO-GO.** Whole hosted coverage found a shared-provenance regression
outside the561-case contract scope. Narrow safe-setting/window-read correction
is **Partially implemented**, with48 local passes but seven-consumer/current
full gates pending. Superseded7cb Docker is Incomplete with two failed native
calls, no browsers and cleanup complete. Process-GC overlap explains the current
long post-release interval but not its allocation trigger or old3e timing.
Runner-only process isolation and exact phase/identity reconciliation are under
implementation review, not a timeout/GC waiver. Full-UUID fixture correction
needs native committed reload and unchanged500-recipient acceptance. No merge,
deployment, financial baseline, provider activation or recovery-drill claim.

18:49 UTC: **NO-GO for production until full amended gates complete.**
Current contract transport/accounting/strict-response enforcement remains
**Partially implemented**: all 20 selected native/new strict/wire-cap controls
and 134 full unit identities pass, but fresh complete affected scope, Docker,
hosted security/CI, canonical main and live acceptance remain pending. Backup
and deployment controls pass 281/282 with one unchanged Windows mount skip;
actual checkpoint/restore/PITR guarantees are not inferred from offline tests.

18:24 UTC: **NO-GO.** Frozen3e Docker completed with 2,631 native passes/two
failures, all 7,899 phases and no browsers. Contract AI transport/finalization
and durable rejected-response accounting are **Partially implemented** pending
the current complete native SDK inventory and full Docker/CI/live replay. Prior
474 focused passes do not certify the new accounting amendment. Original
native timeout/performance causes remain Inconclusive; passive timing does not
raise deadlines or waive work bounds. Exact-release pre-migration backup is
**Partially implemented**: SDK568 bounded unfiltered compatibility is proven,
but actual guarded creation/readback and recovery drill are not. PITR remains
OFF. Route OpenAPI is byte-identical; no production/provider/budget mutation.

Resumed October 12 IST: old9c Docker is completed RED, not merely a prefix:
2,617 passes/six failures among2,623, no native skips/errors, no browser execution.
Full current narrow replacements are 74 tail +24 court native passes, 294
phases, zero failures/skips, independently reviewed and cleanup-complete.
The court-import preparation hydration defect is repaired without raising
budgets or changing default-rich readers; full fresh candidate acceptance is
still NO-GO. Native context/dirty/licensing gates retain their earlier scoped
proof and caveats. Combine all four PRs, then require green exact-head CI,
complete local Docker browser/native inventories, current-main guarded release,
exact live verification and serial quiescent projection cadences before closure.

03:32 UTC: NO-GO for release. Final scoped context/wiring proof is 252 Node,
four native and five static passes; exact63 safe synthetic files exclude SDK17/
Docker18 private canaries. Native dirty-release fencing passes 242/243 with one
original Windows-only skip, all231 original controls retained. No global license
waiver or actual-secret-exposure claim. Frozen 9c CI failed six of2,623 native
cases and never ran browsers; complete amended acceptance cannot inherit it.
The corrected preparation lock probe exposed real 501-row historical hydration.
Minimal bounded-read source repair preserves rich defaults/final locks and needs
complete fresh replacements/source review/full Docker/main/live proof. Retain
all stale-head/upload/keyword/observer failures and superseded source evidence.
No deployment, model/provider activation or financial initialization.

02:21 UTC: NO-GO for release. 9c hosted Security/CodeQL, actual host/musl and
logical inventories pass with exact tree binding and unchanged base14; full
Docker acceptance remains running. Its local image carries the original public
notices/nonpublic materials, but native gcloud prunes all 55 operator files.
The separate single-star context correction has three full SDK passes with
62 required paths, builder closure and secret/cache/old-glob controls. Direct
Git leaf checks had missed this traversal defect; the failed expanded-fixture
setup is preserved separately. Pinned unauthenticated native CI evidence is now
required. Review and complete new exact gates/main/live remain mandatory; no
production, financial, model or provider mutation.

01:29 UTC: exact-19 managed-SaaS engineering review is GO with caveats; actual
Windows and logical admission pass with 61 material bindings and unchanged
base14. Python 139/417 phases and Node 252 cases pass. Final web R3 passes all
1,279 identities/200 files, with original assertions/deadlines retained. Earlier
full failures, annotation failure and incomplete source-drift wrapper remain
preserved. Thirty current public browser cases, actual final image/musl and full
combined Docker/CI/main/live acceptance still hold release NO-GO. No live change.

NO-GO. Owner licensing choice is now documented review, not unresolved approval
and not an allowlist waiver. Nineteen package archives are SRI-verified; independent
managed-SaaS obligations, scoped admission and real musl replay are pending. Python
guard/wiring has 128 complete passes; public notice units have 11 passes and need
image-served browser proof. Combined unpublished migration heads are linearized;
native rehearsals and the complete failed five-module replacement are still due.
Documents-only recovery/drain boundaries have 99 complete passes. Complete amended
Docker/CI/main/live proof remains required. No deployment, financial baseline,
model promotion or provider activation; earlier failures remain preserved.

## October 11 Exact-Release Checkpoint

22:12 UTC: NO-GO. Independent narrow workspace review verifies 117 focused
passes/351 phases and current-guard actual musl R2 positive binding: 129
identities/163 copies/eight unchanged policy denials. Standard 107 units pass.
Retention's 38 Windows cases/114 phases and Ruff/16 static gates pass; independent
retention review, Linux and full amended release proof remain required. R11's
missing actual attachments remain open, not replaced by fake transcripts.
Owner licensing disposition remains pending; no blanket policy exception.
Both serving identities still report 3db at 22:08:49 UTC, with no primary,
provider, financial baseline, canonical merge or deployment changes.

21:47 UTC: NO-GO remains. Frozen d829 R11 results reconcile 2,344 native passes
and 540 browser identities (530 passes/10 explicit skips/no retries). Controller,
final API health/worker and owned cleanup complete, but 28 declared path
attachments are missing, including actual Drive receipt/transcript bytes.
Per-invocation retention is required. Actual pruned musl licensing covers
129 identities/163 copies and correctly blocks eight out-of-policy identities;
the owner decision is pending. The new physical workspace-target exemption
needs independent RED/GREEN repair beyond the existing 103 focused positives.
No complete amended release proof, canonical merge, deploy, activation,
financial baseline or primary change. Keep October behavior unchanged.

20:55 UTC: NO-GO. d829 hosted evidence is reconciled through its 540 browser
identities (523 pass/17 explicit skips/no retries). Docker R11 independently
passes all 2,344 native cases/7,032 phases; browsers/final health remain pending.
Separate source cleanup passes 45 cases/135 phases. Alert 550 is a proven
dynamic-fixture false positive, now dismissed without deleting the fixture;
four actual cleanup alerts await a fresh exact-ref analysis. License admission
is Partially implemented: nonempty coverage exposes existing licenses outside
the unchanged allowlist. Owner review/replacement is pending, and an audit of
the host install does not certify the Alpine/musl runtime tree. Full amended
Docker/CI/main/live remains mandatory. Production still serves 3db at 20:55 UTC;
no provider activation, financial baseline, primary switch, merge or deployment.

20:27 UTC: NO-GO. d829 hosted native/API/coverage evidence is complete, not its
running browser/Docker or the amended child. Security's empty license report
does not cover the shipped workspace. Exact PR-ref review finds five open
quality instances, missed by the unqualified endpoint; one is a dynamically
used pytest migration fixture, not unused runtime code. Preserve independent
proof, correct actual cleanup findings and add strict license-inventory coverage.
Full amended acceptance and exact production release remain required; no
provider activation, financial initialization, primary switch or deployment.

19:17 UTC: NO-GO remains. R10 completed failed with a complete native journal
and no browser execution; its owned resources are absent. Six-module R4
reports 202 passes and four former-lock controls fail as intended; R3 and
pre-test R1/R2 failures remain retained. Twenty-eight offline receipt controls,
Ruff/typecheck and sixteen static gates pass. This test/evidence-only amendment
does not inherit a770's hosted acceptance or waive the full new exact Docker/
CI/main/live release. Retention/privacy checks do not certify legal quality.
No provider activation, financial initialization, primary switch or deploy.

NO-GO: eight additional R10 setup errors reject the new native database name.
Correct the exact bounded local guard without sharing browser data or removing
safety checks. Hosted a770 CI is green, but selected process/transcript body
attachments were omitted from its complete artifact. Persistent sanitized
file evidence and full amended acceptance are still required.

NO-GO: R10 has two inspected native failures. Separate fixture boundary and
budget-coupling corrections are being prepared without runtime/security or
deadline changes. Original upload preflight latency remains Inconclusive;
passive timing and complete replacement inventories are required. Green hosted
checks cannot override failed exact-candidate Docker or certify production.

NO-GO: 47 CI failed the old direct-header source assertion after the loopback
helper adoption. It is a test-contract defect, not proof of paid transport.
Retain explicit no-paid/config binding and negative controls plus resolved
Playwright-header proof. Hosted browser execution skipped; complete amended
Docker/CI and live replay remain required, independent of frozen R9.

R8's canonical-image caller defect stopped acceptance before native/browser
tests. Failed source/logs remain retained; inspected caller proof is not the
complete amended Docker/CI or exact-live release certification.

NO-GO: bf2 hosted CI is green, while exact Docker R7 browser acceptance failed
five cases after all 2,301 native passes. Four mobile cases and final health
remain unrun. Independently migrated native/browser databases and structured
fixture/transport evidence are candidate controls, not certified product fixes.
Production serves 3db at 15:38 UTC. Global Gemini processing/retention, paid
quality and November financial reconciliation remain open; no paid fallback
can bypass the shared cap. [Evidence](runbooks/AI_BUDGET_RELEASE_2026-10-11.md).

## October 11 Court-Write Release Recovery

Native CI capacity remains **Partially fixed / NO-GO** pending current hosted
proof: `9667ad02` shard 1 timed out with 571/576 passing calls and no completion
or JUnit. Preserve its failed aggregate and skipped hosted browser gate. Use
eight shards, bounded four-runner peak and the unchanged 12-minute timeout,
with exact all-node reconciliation; no selective pass certifies this release.
Frozen full Docker R5 on `9667ad02` is still in progress in a separate checkout.

Partially implemented / NO-GO: a shared workspace reader loads unrelated
retained history under court-write authority locks. Bound SQL and ORM work while
preserving default reads, lifecycle/ACL checks and real downstream effects.
The narrow source bound now has three intended RED cases and complete 68-case
native PostgreSQL GREEN. Corpus finalization retention passed all 154 affected
cases; complete combined release acceptance remains required.
The recorded Docker R2 failed one of 2,262 PostgreSQL cases; its original cause
remains Inconclusive and browser phases did not run. Removed temporary evidence
requires fresh acceptance, not reconstructed success. Hosted CI is scoped proof.
[Investigation](runbooks/MATTER_COURT_WRITE_BOUNDS_2026-10-11.md).

## October 11 Shared AI Money Boundary

Selected fallback amendment: exactly `gemini-3.5-flash-lite`, recommendations
only, opt-in disabled pending managed global processing/runtime review.
Financial/quota/policy/refusal/schema/safety fences cannot trigger a switch.
Current ACL/lifecycle/source state and the actual fallback model policy must
be rechecked with no transaction retained across transport. Compare legal
evidence before any primary promotion; replace intentionally interrupted R3
with full amended acceptance. No live activation is claimed.
Fresh-source validation includes authority body/excerpt bytes and retained
source versions, not just Matter facts or stale retrieved objects. The original
retrieval-time metadata/excerpt snapshot must agree with the current edition;
source parent/child locks must survive through final persistence without
covering transport. Missing source lineage is a denial, not an empty success.
The complete deadline must also bound managed authentication, admission and final return,
not only the model HTTP timeout. Reviewer reproductions remain open until
combined replacement proof. CI `67fab368` failed its PostgreSQL aggregate;
R4 was deliberately interrupted without a completion event, not passed.
Frozen affected/adjacent replacement: 762 passes in all 24 requested files,
including 39 native PostgreSQL cases, no skips and exact collection/phase/JUnit/
source-hash agreement. Full current release proof is still required.

Partially implemented / NO-GO until native acceptance and release: tenant
credits and provider daily caps do not establish a shared money ceiling.
New account-period admission retains conservative liability before transport,
requires explicit baseline/pricing/FX evidence and preserves October behavior.
The revised owner ceiling is INR 10,000, not INR 5,000. Unknown balance and a
paid fallback cannot be treated as free usage. All-Gemini quality, region,
privacy, provider readiness and exact-release proof remain open.
[Assessment](AI_PROVIDER_BUDGET_GEMINI_ASSESSMENT_2026-10-11.md).

The denial boundary includes operational callers, not only SDK admission:
candidate corpus workers stop without source deletion or false corruption;
predictive/statute handlers preserve prior evidence; summaries retain a bounded
cooldown and owned claim fences; compliance records its deferred optional phase.
Stopped legacy executors must be upgraded before resumption. Complete amended
release evidence is still required; no provider migration or November billing
baseline is fabricated. [Evidence](runbooks/AI_BUDGET_RELEASE_2026-10-11.md).

## October 11 Browser Contract Repair

Partially implemented / NO-GO: native5f browser completion reconciles490
passes,17 unverified skips and five contract-drift failures across512 IDs.
Reviewed `91486e85` changes only the exact badge and nullable no-body
diagnostic expectations. Unexecuted two-reindex/download tails are not
certified. Docker307 R3 is explicitly superseded/incomplete at623 calls;
owned cleanup is verified. Require fresh full corrected-image Docker/CI and
serving-release browser/cadence proof before upgrading #527 or readiness.
[Evidence and limits](bugfix-document-worker-production-2026-10-10.md).

## October 11 Container Input Regression

Reviewed implementation is now integrated at `19f12ec8`, with all twenty
packaging controls and independent review. Main's independently owned frozen
Python replay passes557/558, with one known unverified POSIX-only skip and
stable source/dependency hashes. The earlier5f backend replacement reconciles
9,074 unique native API/PG passes, two remaining opt-in/platform skips and all
six prior PG failures corrected. These are not final-image or serving-release
acceptance. Require the new real builder/full CI and fresh Docker/production
gates; keep NO-GO until actual completion. Evidence is linked below.

Partially implemented / NO-GO: reviewed test corrections at `5f4e70a8` pass
528/529 local cases with one unverified POSIX-only skip, and actual fresh
three-language SARIF is clean. That local source-stable run shares an
environment modified by Docker dependency setup and is not frozen-runtime
final certification. The actual Docker web build fails on missing external
test-helper inputs before any PG/browser execution, despite a green CI
source-tree web build. Repair the narrow builder dependency closure and both
ignore policies; add the actual web builder to CI. Complete new-source Docker,
native CI and serving-release browser proof. Production is unchanged at
`3dbf364d`; license and owner-kept dependencies remain open. See the
[retained evidence](bugfix-document-worker-production-2026-10-10.md).

## October 10 Live Certification Failure

Partially implemented / NO-GO: main `3dbf364d` is deployed, yet three complete
production journeys fail with corroborating Company lock timeouts. A fresh
read-only observer finds post-response idle finalization and months-old queue
claims. Durable worker execution, attempt fences and nonempty CI secret scans
need complete final-source and exact-production proof. PR529's nonempty secret
scan is merged onto main `dfda0eb3` with green actual hosted proof; the serving
release remains `3dbf364d`. Fresh license enumeration covers 200 runtime
locations and fails 19 under the unchanged policy; it is not merged or approved.
Zero open main-ref code-scanning alerts does not close the inherited license
or external-consent gaps. PR531 corrects SPDX OR and descriptor-bound file
reading; 140 native/hosted controls and three zero-result SARIF reports pass.
Alert 534 is fixed, not dismissed; actual policy rejections keep that PR draft.
Complete scoped worker controls reconcile 415 passes/one unverified POSIX
skip; later runtime controls pass 221 cases/663 phases. The separate post-index
compliance tail still needs its root-run persistence fence. Historical autoscale
retirement is operational inference, not native zeros or physical-stop proof.
These are not full-image/live proof.
Complete first-checkpoint native CI readback retains 80 API failures and 15
PostgreSQL failures; cancelled job metadata on two PG shards still contains
complete failing native results. Local whole-module r16 on `fa300d36` passes
222/223, with one confirmed Contract retained-chunk reindex collision. Its
Matter sibling and atomic replacement regressions are under repair. Complete
scoped retained-chunk API replacement passes 19 cases; clean `e0fc0044` r18
passes 120 actor/compliance/governance cases, and all 12 control-plane commands
pass. New desktop/mobile browser collection is not execution or production
proof; native PostgreSQL, full Docker and hosted CI/SARIF remain open.
Full evidence, current verdict and required replacement:
[document execution and production certification](bugfix-document-worker-production-2026-10-10.md).

Integrated checkpoint `9b524ab6`: complete changed unit/SQLite replay passes
109 cases/327 phases, with exact native inventory and unchanged source pins.
Refreshed control-plane commands pass, and all three actual SARIF analyses
contain zero findings/errors/warnings; alert540 is fixed without dismissal.
This closes the static PR-ref finding only. CI38071812851 has native PostgreSQL
failures, including incomplete positive legacy fixture setup, and is not a
release pass. Full Docker, exact deployed browser replay, 19 actual license
policy rejections and owner-kept external dependencies remain open.

The later draft `1d5eb65b` is not release-ready: seven actual API failures,
an interrupted complete PostgreSQL plan and fresh CodeQL note 540 remain open.
Local r20 proves 76 portable dependency, eight-shard and downgrade controls,
not full native migration or final-image acceptance. Preserve restore-forward
guards and the existing job/lock budgets; require root-only retained receipts,
concurrent-index interruption recovery, independent dated migration fixtures
and complete final-source replacement before production certification.

## October 10 Summary Gate Repair

Partially implemented / NO-GO: bounded fresh-session fixture batching and
independent, actual-state-verified cleanup on `a8979a41` pass all 66 Python
cases/198 phases and 42 Node 22 cases. Standard CI selects the new controls.
Fresh full Docker/CI/main/live certification remains required; no inherited
license or external consent gap is closed. [Evidence](bugfix-production-acceptance-and-security-2026-10-09.md).

## October 10 E489 Release Checkpoint

**NO-GO / Partially implemented.** Native Docker PostgreSQL reconciles all
2,235 passes/6,705 phases. Browser partition one retains 252 passes, one known
unverified skip and a summary timeout plus cleanup error; 254 identities do
not execute. Full hosted CI and three zero-result actual PR CodeQL analyses
are scoped exact-tree proof, not main-alert or production closure. The empty
license artifact supplies no license coverage; its inherited enumeration and
owner-policy review remains open. Production is b1; main still has 28 alerts.
Complete replacement/live gates, actual main scans and post-QA maintenance
remain required. [Evidence and learning](bugfix-production-acceptance-and-security-2026-10-09.md).

## October 10 Participant And Query Accounting

Tenant-activity delivery is **Partially implemented / NO-GO**. The complete
dual-database baseline retains 12 active controls/30 product failures among
42 identities, all 126 phases. New/fallback and retained internal/IP/portal/
external delivery require current tenant activity. Updated native claim/disable
replacement passes 115 cases/345 phases and unchanged total-SQL limits 394/400
and 7,114/7,600. Earlier
scoped checkpoints below do not certify this later source correction. Company
replacement passes 260 combined cases/780 phases. A separate 16-case worker
baseline has four late-grant failures; `20f3f72b` restores its final predicate.
Complete replacement on `e1a8182c` passes 128 cases/384 phases in eight files,
zero skips/errors, exact JUnit and unchanged source. Complete Docker/CI and
the discovered Calendar browser on the exact production revision remain required.

**Partially implemented / NO-GO.** The downstream fence covers bounded
historical creator, current audit/recipient and assignee foreign keys before
parent writes; fresh source/lifecycle/authority checks survive commit boundaries.
Combined proof: 75 API passes/225 phases and 1,234 frontend passes/197 files,
zero skips, exact inventories and fresh build. Native 102-case checkpoint
passes, but filtered lock/write SQL cannot establish total work. Actual complete
accounting finds 17,621 statements for 500 recipients against 7,600. Shared
live batch predicate `bcde1467` passes 107 dual-database cases/321 phases,
including current policy changes, grants, walls and tenant exclusion, one SQL
per batch. Integrated complete SQL counters pass the unchanged 20/500 limits:
394/400 and 7,114/7,600, with all notifications delivered. Complete Main gates
pass 69 adjacent-policy, 26 dual-database notification and 42 expanded
recipient/nested-query cases. The adjacent automatic Calendar policy-call defect
has 56 SQLite/PostgreSQL replacement passes, not provider-consent acceptance.
Complete final native races pass 108 identities/324 phases with exact JUnit,
source identity and clean owned-database teardown. Complete combined backend
integration passes 218 cases/654 phases in 12 files, zero skips. Final full Docker,
current CI/actual scans, canonical merge and exact-serving acceptance remain
required. Preserve failed long-path setup and SQL-receipt assertions separately
from product defects. Evidence:
`docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 10 Incremental Browser Receipts

**Partially implemented / NO-GO.** Final-only reporting loses completed
outcomes when the process is killed even though certification correctly fails.
The candidate retains bounded, fsynced, privacy-selected collection and native
attempt/error events, checks exact release/inventory/final JSON/XML agreement
and rejects missing completion, duplicate/tampered results and oversized writes.
139 local contract tests/417 reconciled phases and 27 reporter controls pass;
an actual killed process proves retained failure plus incomplete wrapper state.
The later 174-pass run overlaps formatting and is not frozen-source proof.
Fresh complete release/browser/production verification remains pending.
Evidence: `docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

The stable follow-up passes 180 cases/540 phases and 32 reporter controls;
actual installed browser-free Playwright reconciles six cases, with two explicit
skips. The writer now reserves bytes before I/O and closes permanently after
write/fsync failure. Startup is retained in the constructor using reviewed
invocation environment, while the public adapter's deferred early-error
delivery stays explicit. No private API or complete release proof is claimed.

## October 10 C7 Downstream And Evidence Gaps

**NO-GO / partially implemented.** Full frozen `c7dfdc5c` PostgreSQL acceptance
passes, but real Docker BUG-042 court-order creation deadlocks against the
document worker's later compliance audit phase. The indexing commit and its
historical-member race tests do not certify later audit/recipient foreign-key
locks. A forced independently migrated PostgreSQL counterexample retains
SQLSTATE `40P01`. Hosted CI also lacks the complete structured App browser
inventory despite retaining failure media; add exact-checkout privacy-safe
collection/outcomes/skip/completion evidence and preserve failure exits.
The stale FAQ assertion is separately corrected and added to nonmutating live
acceptance. These repairs require fresh complete gates, not a broad actor-lock
weakening, changed provenance or mutation retry. Details and retained failed
receipts: `docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 10 Integrated Control Replacement

**Partially implemented / NO-GO.** Integrated `e0004687` has complete scoped
edge/admin (257), frontend (1,225) and native-report/deploy (335 plus one
POSIX-only Windows skip) replacement proof. The guarded purpose-only edge
chain, strict readiness, native executable resolution and exact per-case
evidence address reproduced controls without expanding auth authority or
relaxing privacy. Default-main security closure and final Docker/CI/deployed
acceptance remain open on serving `b1d3fb23`. See the preserved baselines and
remaining external boundaries in `docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 10 Positive Docker, Remaining Control Gaps

**Partially implemented / NO-GO.** Frozen `99297e17` passes complete Docker
PostgreSQL and browser acceptance (1992/495 passes, eight explicit known skips).
All three actual PR CodeQL analyses now have zero findings on the exact accepted
tree, including the follow-up unused imports; default-main closure is unproved.
Current CI catches missing page contracts and two inline admin mutation guards.
New page tests reproduce prototype-name admission, and read-only deployed edge
configuration confirms unauthenticated forwarded-IP trust. Successful production
runs lack complete retained runtime skip evidence. Independent repairs retain
privacy/security fences and require full final-head and deployed acceptance.
Evidence: `docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

## October 10 Purpose-Only Edge Rate Identity

**Partially implemented**; production bug verdict **Inconclusive**. Raw XFF
trust has three deterministic local failed calls. The independent repair
uses dedicated verified edge claims, narrowly signed Web-to-API rate identity,
verified HTTPS scheme authority and guarded canonical reconciliation. It does
not grant auth/capability authority or certify global rate limits. Compute
configuration readers are privileged purpose-key principals. Production
installation, exact-serving readiness and fresh full acceptance remain open;
no cloud mutation or release closure occurred here. Scoped evidence and tests:
`docs/bugfix-edge-rate-identity-2026-10-10.md`.

Primary contract: [Google Cloud custom backend headers](https://docs.cloud.google.com/load-balancing/docs/https/custom-headers-global),
last updated **2026-10-06 UTC**, rechecked 2026-10-10: `client_ip_address`,
case-insensitive overwrite, URL-map precedence and 8 KB/16-header limits.
Actual controlled GET overwrite/readiness proof remains pending deployment.

## October 9 Acceptance And Security NO-GO

PRs #525/#526 are deployed as `b1d3fb23`, but production run `37909107955`
has five failures. Certification is **NO-GO**; private cadence stays paused
until replacement QA and two clean quiescent runs. Six high path alerts,
eighteen cycles and four test-quality findings require fresh main analysis,
not a green job or dismissals. Evidence:
`docs/bugfix-production-acceptance-and-security-2026-10-09.md`.

Fresh PR analysis clears the original assigned findings but introduces five
unused-import findings; actual main closure is still unproved. Hosted CI also
catches an older aggregate-condition assertion missed by focused coverage.
Exact historical non-secret fixture fingerprints require strict native replay
and a positive secret-scan canary. Full final-head Docker, CI and deployment
remain required; interrupted inventories are not acceptance.

## October 9 Custom Cursor Release Blocker

**NO-GO** for deployment of merged `47e3554c`: main CI catches a stale-ID
histogram making a custom cursor scan/sort 9803 keys. Passing first-page and
generic plans were insufficient. A deterministic baseline reproduces the same
10005-work failure and the cursor InitPlan repair passes that case without
changing admission or bounds. Fresh complete acceptance remains required.
The separate Windows discovery console-codec defect also requires lossless
native UTF-8 reporter-file coverage. Evidence and scope:
`docs/bugfix-patent-cursor-plan-2026-10-09.md`.

## October 9 Outer Pagination Blocker

The later retained-history replay supersedes the scoped 89-pass checkpoint:
canonical IP ACL work scans global active grants repeatedly, and an isolated
fresh regression exposes global family-PK traversal. Shared ACL/tenant-seek
repair now passes 112 affected-file cases plus a deterministic successor case
and 60 bounded plans. Complete replacement release acceptance remains open.

PR #525 candidate `82ccf412` remains **NO-GO**, not deployed, despite green CI.
Complete Docker PostgreSQL acceptance has 1,930 passes and one scale failure:
generic outer-family scanning/sorting consumes 11,437 buffers for a 101-row
page. The inner docket repair alone is insufficient. Preserve the original
limits and require actual outer/inner work bounds under mixed-tenant stale
statistics, fresh full Docker/browser execution, new CI and deployed replay.
Evidence: `docs/bugfix-patent-outer-pagination-2026-10-09.md`.
The byte-bound local replacement passes 89 complete affected-file cases and
48 bounded page/hydration plans (maximum page buffers 2,330). This is scoped
implementation evidence, not full committed-candidate or deployed acceptance.

## October 8 Release Evidence Follow-Up

The bounded docket-identity replacement in `888a2c92` passes all four hosted
PostgreSQL shards; full CI and production acceptance are not yet complete.
Independent review finds Docker browser execution lacked structured reports.
Unique JSON/JUnit/completion retention and inherited discovery-output isolation
are under regression before the final clean candidate. No test selection,
deadline, retry, ACL or lifecycle fence is relaxed. PR #525 is not deployed.
See `docs/bugfix-private-authority-followup-2026-10-08.md` for scoped evidence.

## October 8 Private Integrity And Actor Ordering

The actor-FK risk below is now **confirmed**, not merely a source-audit
suspicion: real PostgreSQL same-actor races deadlock on both prior and current
candidate code. Private-source text/hash normalization also disagrees between
writer and verifier; read-only production evidence confirms the immediate
post-rebuild failure. Both remain **Not fixed** on serving `b20f86bd` while
repairs and regression/release gates run. Keep older epoch/manifest blockers
distinct. `docs/bugfix-private-authority-followup-2026-10-08.md` records proof.
Upload authority and byte-retention hardening is **Partially implemented**:
local complete-file PostgreSQL/HTTP gates and the notice browser journey pass
in their recorded scopes, while combined Docker, CI and serving-release proof
remain outstanding. Runtime repairs retain scanner, current-actor, lifecycle,
quota and uncertain-commit safety boundaries; failed historical evidence remains.
PR #525's combined CI also found the Gmail reviewed-attachment caller still
using the prior helper contract (HTTP 502). Its complete outer admission and
post-I/O authority repair is **Partially implemented**: 425 complete affected-file
tests pass, including 138 Gmail PostgreSQL cases and thirteen existing Gmail
tests, with independent source review. Passing the inbound-email helper alone
did not establish caller compatibility. The 531-case replacement upload/authority
gate and separate 120-case external-transaction ownership proof also pass, but
these overlapping scopes are not full committed-candidate release proof.
Drive content import is also confirmed broken by the staging-helper contract
change. Its existing metadata-only tests did not exercise content admission.
Keep the caller repair, source/control checks and import/reload/download browser
proof open; do not classify that known regression as out of scope.
The complete corrected Drive local gate subsequently passes 369 tests and its
five browser cases pass at desktop/mobile widths. Production closure remains
open. Candidate `2d52545f` CI independently exposes a patent-list scale failure:
the five-second deadline expires, and a deterministic plan-work regression
rejects 10,001 docket checks for a 101-row page. Preserve the deadline and current
ACL/lifecycle gates while repairing query work. API coverage shards previously
omitted structured phase evidence; the existing journal is now enabled with
unique XML/file inventories in committed candidate `329175eb`; complete hosted
artifact reconciliation verifies all thirteen API sessions and their 7,289
identities (5,358 passed, 1,931 classified skips) without missing phases or XML
disagreements. That candidate's PostgreSQL shard 2
also rejects 1,010,427 docket rows examined for the same 101-row page: the
ordered outer barrier leaves a repeated company-only inner scan. The 252-case
local pass does not close this counterexample. Keep the query repair and full
Docker/CI/deployed acceptance open, with no budget or assertion relaxation.

## October 8 Document Worker Lock-Order Gap

Production `b20f86bd` passed local Docker and main CI but its exact-release
patent acceptance found a background indexing/source-correction deadlock.
The worker flushed a source-version update before tenant authority (the earlier
SELECT also triggers it when autoflush is enabled).
Adjacent link/state writers require the same audit. **Not fixed** on the
serving release; no green certification or private-cadence resume is claimed.
See `docs/bugfix-patent-source-deadlock-2026-10-08.md` for Cloud SQL evidence,
forced-overlap regression requirements and release gates. OAuth is now
deployed, but its real Google consent acceptance remains **Inconclusive**.

Independent review separately leaves the existing Company/event actor-FK
versus Matter Membership/Company ordering risk **open and unverified by a
forced-overlap regression**. The source-version repair does not certify that
actor cycle or authorize dropping provenance or weakening lifecycle fencing.

## October 8 OAuth Finalization Audit

**Partially implemented**: Google Calendar/Outlook durable exchange claims
lack complete failure, expiry and replay handling; Gmail/Drive finalization
can ignore a concurrent disconnect and retains provider-I/O transactions.
These are active control gaps under repair, not closures from the October 7
safe-read refresh tests. Browser callbacks also omit the return journey.
Exact production evidence, isolated regressions and outstanding release proof:
`docs/bugfix-ram08oct-2026.md`. This candidate remains **NO-GO** until its gates
complete; unrelated provider/legal-data programme gaps remain unchanged.

## September 14 Release Engineering Checkpoint

Recorded 2026-09-14 by the release-engineering handover session; the
Codex-owned queue and the ownership ledger are unchanged. Release verdict for
the programme remains **NO-GO**: BUG-013 and BUG-014 stay **Inconclusive**, the
catalogue inventory is incomplete, and the 25 IP slices are unchanged. This
entry records what was proven about the current candidate, not a closure.

- Candidate `20e34129d58d4218849872cd8c22e76a5b2a631d` (`main`, PR #461) is
  validated but **not deployed**. Production still serves
  `3681517726993b7b59e2ab7bd342b86de729627f` (API `caseops-api-00451-b57`,
  web `caseops-web-00428-77v`). The delta is migration
  `20260913_0001_ip_filing_transactions` plus the IP filing-transaction slice.
- Gates passed on the candidate: CI `34766275625`, Security `34766275620`,
  CodeQL `34766275618` (all `main`, 2026-09-13); nine contract validators and
  both change gates green locally; migration graph single head. Fresh local
  Docker acceptance (`scripts/verify-docker.ps1`, detached worktree, Node
  22.14.0 hash-verified, source fingerprint unchanged across build, browser
  and certification): PostgreSQL + pgvector suite **388 passed, 0 failed**;
  Playwright against Docker + PostgreSQL **191 + 187 + 4 passed, 6 skipped**.
  The six skips are local-inapplicable by design - one provider-gated Pine
  Labs payment link and five exact-deployed-release/production-Matter
  assertions - and are covered by the recurring production workflow instead.
  Retained: `postgres.xml`, `postgres-results.jsonl`, proxy logs.
- Recurring `Prod verification (Playwright)` on the serving release passed
  three times (`34753951907`, `34766559670`, `34780794244`): ram-batch 122
  passed / 7 skipped, statute sources 113/113, patent 23/23. The seven skips
  (BUG-012 x3, BUG-016/018/019/021) and the always-skipped IPLF-037B renewal
  step (no approved fixture IDs configured) are standing `Inconclusive` items.
  The canary-survival property (retained answers, exports, search,
  autocomplete, count, scope discovery all revoked without reopening the
  terminal fixture) is exercised on every run by
  `iplf-066b-private-retrieval-2026-08-31-prod.spec.ts`.
- Every CI failure on `main` since 2026-09-12 was root-caused and is already
  repaired by a later commit: stale release-managed statute rows (`ef809f21`),
  IPLF-063B review detail (`36815177`), BUG-002 structured search latency
  (`439fa1d6`), mid-run release flip (`a710263e`), one pytest attribute
  (`0de9d641`). No recurring signature remains open on `main`.
- `scripts/deploy-prod.sh 20e34129d58d...` was prepared from the validated
  detached worktree and **not executed**: the workstation's automation policy
  refused the production mutation. It is an operator action. Merging PR #462
  first would advance `main` and invalidate this candidate's acceptance;
  deploy `20e34129` first, then merge.
- PR #462 (`claude/release-engineering-20260914`): EH-SGR-06 fail-open
  controls closed with falsified regressions; enterprise-ledger integrity
  repaired and pinned by tests; EH-SGR-05..16 re-verified (nine unchanged,
  three partially fixed, only 06 closes). Codex automated review did not run
  (reviewer usage limit). Its own Docker acceptance is still required before
  it can be a release candidate.
- Not started, with reasons: client-data catalogue acquisition for
  `constitution-india`, `income-tax-1961`, `motor-vehicles-1988` and the
  `cpc-1908` page inventory (official-source work under RAM10-S2, not code);
  BUG-014 court identity (owner clarification outstanding since Sep 10);
  EH-SGR-10 pagination (two web surfaces consume the unbounded list, so a
  server bound alone would silently truncate - a bounded UI+API slice).

## September 10 Workbook In Progress

BUG-013 and BUG-014 remain **Inconclusive** pending complete local Docker and
exact-release production Playwright acceptance. They extend the existing
catalogue and hearing work; they do not create duplicate modules. Fresh
production inspection confirms 17 of 23 Acts have zero selectable provisions,
and three screenshot Matters lack both CNR and court identity. Never enable
unverified provisions or guess a court from party names. Source reconciliation,
journey/test mappings, root causes and release gates are in
`docs/bugfix-ram10sep-2026.md`. Release remains **NO-GO**.

Local checkpoints now include 1,012 integrated frontend tests, 308 combined
hearing/provider tests, 102 catalogue API tests, 12 isolated compiler tests and
289 preservation/governance tests. These overlapping, source-pinned inventories
are not one final release gate. Hearing concurrency follow-ups and the complete
Docker browser candidate still require acceptance; neither workbook issue nor
any of the 25 IP slices is closed by these counts.

## September 09 Execution In Progress

Owner: Codex, with user-authorized parallel implementation agents. Release remains
**NO-GO**. The catalogue and 25 IP slices are not relabelled complete while their
requirements and integrated proof remain outstanding. Provider repair now includes
durable leases, post-transport authorization, conservative spend reservations,
free asynchronous refresh-status recovery and a bounded 18:00-20:00 cadence.
The first PostgreSQL provider gate passed 8 tests. A broader offline provider
run passed 68 tests and exposed one obsolete cost assertion; its correction and
new adjacent-path tests are still being verified. Cold-start changes and tests
are integrated, with three sidecar local HTTP runs below 30 seconds; this is not
production or integrated release-image certification. Exact ownership, milestones
and gates: `docs/ip-implementation/closure-execution-2026-09-09.md`.

## September 08 Workbook And Expanded Candidate (Historical Snapshot)

Owner: Codex. Release verdict: **NO-GO**. BUG-011 remains **Partially fixed**
under the existing BUG-010 catalogue scope (J05/J07, MOD-TS-017, US-046A-D,
IPLF-006). BUG-012 remains **Inconclusive** (J08, MOD-TS-006, FT-078-082).
The two workbook rows do not create duplicate programme work.

The uncommitted runtime fingerprint `f0a13e53a55d6c52d9f8530764777e1d9cadc6c3`
passed fresh Docker acceptance: all 204 PostgreSQL tests and 310 Playwright
tests, with five explicit browser skips (four production-only and one payment
provider). The hearing journeys cover CNR, case-number/court and a supported
record beyond 50 rejected records, with actual dates and reload at three widths.
All 2,941 current source records were checked; this does not prove a complete
catalogue. Source selection, attachment and reload passed at 393/768/1280px.

The full offline API run had 4,276 passes, 200 skips and ten storage-exhaustion
failures/errors. Every affected node passed with corrected executable storage.
Together with PostgreSQL, native-model, Windows and focused supplements, all
4,496 currently collected identities have passing observations. This is composed
evidence, not a clean single current-source full run or release approval.

Open: eight existing Act editions and wider source packs; provider transaction,
durable-claim and crash-recovery repair; whole-tenant nightly throughput;
party-only identity discovery; all 25 unfinished IP slices; production acceptance.
Real-scanner HTTP upload/download, rejection, outage and recovery passed locally,
but cold readiness varied from a failed 30-second gate to a 29.66-second pass.
The earlier 19.36-second result was a scanner-service check, not HTTP upload
proof. The reported 53-second production latency remains open.

Canonical detail, failed attempts, source provenance and next acceptance:
`docs/bugfix-ram08sep-2026.md`. Programme ownership and remaining work:
`docs/ip-implementation/catalogue-ip-completion-2026-09-08.md`.

## Earlier September 08 Expanded Catalogue Checkpoint

Codex owns the expanded BUG-010 / RAM05-STATUTES scope (J05/J07, MOD-TS-017,
US-046A-D, IPLF-006) and all 25 unfinished IP slices. Baseline production is
`5145fb3a4b51b26af116220ff10a7389bde6324d`; older pre-deployment notes below
are historical, not the current serving identity. This new candidate is not
committed, deployed or certified.

The source audit found a real retained-data defect: BNS section 358 omitted
subsection (4) on PDF page 111. The candidate restores it and adds a regression.
BSA's 170 sections and complete certificate Schedule, NI's 155 numbered
identities and retired Schedule, and the Limitation Act's 32 sections plus
complete Schedule are compiled from retained official bytes. Eight source
documents yield 2,049 identities (1,987 verified, 60 retired, two quarantined).
These are source-bundle counts, not fresh database or global-completeness proof.
Fifteen existing Act editions and four retained editions' wider page inventories
remain incomplete. The Income-tax Act, 2025 successor and IP source packs are
additional required scope. Incorrect, missing and incomplete publisher files
are recorded, not admitted as complete law.

A cold-start candidate removes duplicate route cloning and serial scanner/API
initialization while preserving required scanner readiness. Its OpenAPI is
byte-identical to baseline. Focused offline Docker startup/deployment checks
pass 111 tests; full integrated acceptance and production latency remain open.
All 25 IP slice statuses remain unchanged: no new IP workflow is complete in
this checkpoint. Existing family/application/party/priority work must not be
reimplemented just because older notes call it pending.

Authoritative new work map: `docs/ip-implementation/catalogue-ip-completion-2026-09-08.md`.
Source candidates and gaps: `docs/ip-implementation/catalogue-sources-2026-09-08.json`.
`python scripts/audit_statute_catalogue.py --require-complete` must fail while
this inventory is partial. BUG-010 is **Partially fixed**, not closed; the
expanded release verdict is **NO-GO** pending implementation and full acceptance.


September 08 follow-up pre-deployment checkpoint: PR #458's release
`2664ee29` is deployed, but its production certification failed on three stale
contracts and sixteen HTTPS-to-HTTP patent setup redirects. The repaired local
Docker candidate now passes 4,198 API, 192 PostgreSQL, 968 frontend and 275
browser tests. All 194 API skips have exact passing supplements; the five
browser skips remain explicit. All 1,689 statute records and 23 production-shaped
patent journeys pass locally. Committed-source, PR/main CI and exact-production
acceptance remain required before certifying the follow-up release.
See `docs/ip-implementation/evidence/bug010-production-followup-2026-09-08.md`.
Broader catalog and pending IP requirements remain open.

Historical September 08 pre-deployment checkpoint: PR #458 was open. The rebuilt
Docker runtime is `19a33de2b82f6253d42ba6ba5a7ae63dcf6a5d6e`, a source
fingerprint, not a released commit. Its complete browser suite passes 274 tests
with zero failures and five explicitly reconciled skips. All 192 PostgreSQL
tests pass across four independent fresh databases with exact collection/result
reconciliation. The 112 focused API checks and ten dated replay/history browser
journeys pass. The unchanged frontend retains its 968-test coverage proof,
verified against all 449 frontend/configuration hashes. The original 496-row
import and all 1,689 named-Act source records pass on this new runtime.
Complete API coverage passes 4,173 tests and all thresholds. Every one of its
194 skipped identities has an exact passing supplement. All 23 production-shaped
patent/domain journeys and all 43 source-data batches also pass locally.
Final PR/main CI and exact-production acceptance remain separate pending gates;
production is unchanged. The terminal replay fix is published in PR #458;
its later CI-launcher guard passes separately without changing application bytes.
See `ip-implementation/evidence/bug010-source-release-2026-09-07.md` for the
authoritative scoped checkpoint and retained failures. Older dated statuses
below are historical, not the result of this candidate. Wider catalog coverage
and all 25 unfinished IP slices remain open.

September 07 scoped-release checkpoint: BUG-010 source admission and history
are implemented, not yet deployment-verified. Complete official inventories,
withheld provisions, source hashes and actual Docker results are recorded in
`ip-implementation/evidence/bug010-source-release-2026-09-07.md`. Keep the 25
unfinished IP slices open; the user's narrower release request still requires
all applicable regression, security, compatibility and deployment gates.

This is the fail-closed enterprise hardening ledger for CaseOps.
`docs/WORK_TO_BE_DONE.md` is planning input only. Codex must cross-check
backlog claims against code, tests, and deploy manifests before changing any
status here.

Status legend:

- `Implemented`
- `Partially implemented`
- `Missing`
- `Stale-doc`

## 2026-09-07 Runtime License Inventory Recheck

`Partially implemented`, baseline tooling gap, not a BUG-010 dependency waiver.
The root-workspace `license-checker@25.0.1 --production` command returned an
empty object while a fresh isolated lockfile install exposed 151 metadata rows
(including two private roots). It therefore cannot prove transitive license
coverage. Unchanged fontsource OFL-1.1, nodemailer MIT-0 and sharp/libvips
LGPL-containing metadata also require an explicit reviewed policy, not silent
addition to the old allowlist. Repair workspace enumeration, require a nonempty
inventory reconciled to installed packages, and regress omitted workspaces and
unknown licenses before calling this gate complete. Evidence and unchanged
dependency boundaries are in `ip-implementation/evidence/bug010-source-release-2026-09-07.md`.
The initially proposed AGPL PDF build tool was rejected and replaced with the
MIT compiler before publication; application dependency locks did not change.

## 2026-09-06 IP Domain And Disclosure Controls

Production-request follow-up: Partially implemented. Real PostgreSQL tests
reproduce missing dense-edge, retained-history and traversal-depth budgets in
the original ancestry query. The source now charges raw versions before
current-edge filtering and caps both rows and query count. Six corrected
PostgreSQL/HTTP boundaries, 145 affected API checks and the fresh b525 priority
journeys pass. Exact-identity reconciliation yields 16 unique PostgreSQL passes
across the affected reports, not an inflated sum of replays. The local verifier
now restores the exact release statute seed after database rehearsals. Its
seeded browser replay remains nine passed / one BUG-010 failure. The 7ec22
runtime is historical evidence, not proof for this newer service. No production
change has run; BUG-010 and whole-program acceptance remain open.

September 07 priority checkpoint is Partially implemented: canonical sourced
relationships, immutable correction/withdrawal history and bounded family graph
now have three passing fresh-Docker browser journeys and 178 passing PostgreSQL
checks. The corrected 7ec22 runtime also passes 968 frontend checks and four
mobile journeys; responsive title/navigation acceptance passed in the guarded
replay. E2E specs/configurations now have an offline-Docker type gate before
builds and in CI. The exact desktop inventory retains BUG-010 and five skips;
the full API report retains its original deadline failure with a 29-test passing
correction and exact source reconciliation. The 10,000-edge star fixture alone
did not prove the ancestry-work bound; the newer PRIO-15 proof above closes that
specific local gap. Do not describe either
partial evidence or the zero-approved legal fixtures as full acceptance. See
`ip-implementation/evidence/local-patent-priorities-2026-09-07.md`.
P2-P6 and the whole-program release remain incomplete; no production change ran.

September 07 continuation: applications passed 155 PostgreSQL checks and seven
dated family/application/source journeys against freshly built images; the
takeover record preserves the original locator failure and replay-wrapper caveat.
The next sourced-party vertical extends the existing party owner and has 62 API,
48 frontend, 14 corrected PostgreSQL and two dedicated tenant-fence passing
checks. The current complete PostgreSQL selection passes all 168 tests and the
corrected complete patent browser selection passes all 13 journeys. Full
frontend 899 and corrected API replay 121 pass; the 4,286-node API evidence
reconciliation retains the original failed inventory check and supplements.
The whole desktop browser regression finished at 222 passed, one BUG-010
failure and five skips. The separate mobile project passed four tests; exact evidence
and limitations are in `ip-implementation/evidence/local-patent-parties-2026-09-07.md`.
A real different-actor
closure deadlock was corrected by allowing implicit tenant FK checks through
the exclusive private-authority fence. Authority serialization, deletion blocking,
terminal immutability and epoch/tombstone fences remain enforced. Priorities,
graph and P2-P6 are incomplete. No production verification or release is claimed.

Latest continuation remains NO-GO. Shared same-day close/reopen/reclose and
backdate controls passed 106 focused offline Docker tests; a new PostgreSQL
wrapper's duplicate bootstrap setup failed and is corrected with independent
fixtures. All 145 PostgreSQL tests now pass inside Docker with clean post-test
index health. Image 2b53 passed 12 identity-checked family/source/domain/Madrid
journeys and six qualified-marketing checks; the original-input replay again
verified 391 Matters, all 28 fields each and 10,416 retained source cells.
The offline full API run recorded 4,076
passes, 145 skips and two failures. Bounded immutable guide-search indexing and
an explicit environment test fixed those findings in an 82-test focused run;
the next run retained 4,085 passes, 146 skips and one Temporal cache failure.
The corrected test-only tools layer retains and verifies its binary outside
/tmp. The complete offline rerun now passes 4,093 tests with zero failures and
147 skips, all matched by exact node identity to separate passing PostgreSQL,
native-reranker and Windows evidence. The real Temporal workflow and adjacent
gates passed in a 106-test offline run. Fresh image f2f21af176f9 includes the
guide optimization and passed all 145 PostgreSQL tests and index health.
Its full desktop Playwright result is 213 passed, one failed (BUG-010), five
skipped; all four mobile tests passed separately. The original 496-row import
again preserved all 10,416 cells and every mapped field on 391 created Matters.
Deployment fakes now fail before shell
launch on noexec storage, which previously allowed PATH fallback to real git;
network-disabled Docker prevented external calls. No production mutation or
whole-program completion is implied. The five browser skips remain unverified,
and 25 program slices remain incomplete. See the takeover record for every run.

Status: Partially implemented. Owner: Codex. No production closure.
IPLF-079/080 now shares a fail-closed server domain catalogue, exact-release
machine-evidence validation and public/workspace availability views. Unsupported
domain records cannot be interpreted or mutated as trademarks. All current
document links govern AI, portal, export and notification-content disclosure;
saved publications and queued delivery revalidate those links. Authorized
internal downloads and existing Madrid subtypes remain supported.

Fresh Docker evidence now includes 135 PostgreSQL tests and 15 domain/patent/
source-scope/Madrid/mobile
browser journeys. Restricted family disclosure has canonical persistence,
versioned corrections, document pins and dedicated pages. The 10,000-family
listing admits the authorized page before loading exact current versions and
has a five-second query bound. Shared access controls reject publication by
removing the patent restriction; migration-installed append-only guards protect
historical versions. See `ip-implementation/codex-takeover-2026-09-06.md` for
exact candidate identities and the final rerun after those last guards. The
full 216-test browser run was not green: 209 passed, two failed and five skipped.
The corrected 15-test slice passes; BUG-010 remains open. The complete API
baseline passed 4,076 tests with 144 skips, followed by separate final query,
index and governance delta runs. These overlapping counts are not additive.
Application acceptance, party/priority persistence and full P1-P6 workflows remain incomplete.
The public status is limited to intake, never beta/GA. Catalogue evidence collection,
complete cross-surface claims and exact-production acceptance remain pending.
There is no separate former-executor backlog; Codex owns all 25 incomplete
program slices without treating their counts as effort estimates.

September 06 follow-up: the complete Docker frontend run passed 856 tests.
The API run exposed a bypass of the shared HTTP helper; the public catalogue
now retains the shared JSON deadline through body consumption with timeout,
cancellation and explicit-retry regressions. Local Docker and CI PostgreSQL
selection now includes every marked module instead of omitting nine nodes.
Original failed runs, corrected focused proof and unverified skips are retained
in the takeover record. Broader release readiness remains NO-GO.

Rollback acceptance also exposed a stop-ship defect: independent index-drop
commits survived a later retained-evidence refusal. Five downgrade paths are
corrected locally to remain transactional; upgrades still use concurrent builds.
The regression now requires two refused downgrades to preserve exact head,
columns, indexes and evidence, and local acceptance checks index health after
rehearsals. Fresh and retained-state full marked PostgreSQL runs passed; release
verification remains pending and no production cause is inferred.

Further source-scope review found that a patent document-version pin must also
create the canonical restricted document link. Both family writers now reuse
the existing document capability, locking, audit and private-invalidation owners;
historical links survive later corrections. Permission denial rolls back the
entire creation rather than leaving a partial family. Exact Docker acceptance
is recorded in the takeover evidence, not inferred from the foreign key alone.

Migration rehearsal isolation is also part of release integrity. A previous
shared `TRUNCATE ... CASCADE` erased reviewed global court aliases and caused
two later browser import failures despite green schema/index checks. Destructive
probes now own disposable databases and assert exact shared-catalogue retention.
FK inventory now inspects complete constraint prefixes in the actual migrated
schema, with a deliberately removed-index negative test. No production closure
or complete Bare Acts catalogue is claimed by these verification repairs.

The initial page-before-history query still timed out under a fresh 10,000-row
PostgreSQL workload. The final tenant cursor index and correlated bounded ACL
lookup pass with hash/merge joins disabled and the original five-second budget.
The failed run and later fast EXPLAIN remain separate evidence; no timeout was
raised. Final governance fingerprints were regenerated before image builds.
All 496 original import identities, 10,416 original cells and 391 records with
28 mapped fields passed another local browser/API replay on final images.
The expanded PostgreSQL inventory now passes all 142 nodes, including seven
formerly SQLite-skipped bench checks. Global-worker and fixed-tenant API
fixtures run in disposable databases to make retained-state repetition valid.
Exact-image post-test index health passes at 512 MiB; all original import data
was freshly re-exported and verified again. These are local verification
repairs, not a production-complete or all-feature-complete claim.

## 2026-09-05 Matter Import And Identifier Controls

Status: Partially implemented. Owner: Codex. Release: NO-GO.
See `bugfix-ram05sep-2026.md` for the row-level evidence and remaining gates.
Local corrections preserve invalid-row isolation, canonical court lineage,
temporary/final identifier coexistence, tenant ACLs and terminal-state fences.
90 focused Docker API, 122 Docker PostgreSQL and 831 Docker frontend tests
passed. Final fresh browser run: 196 passed, BUG-010 failed, five skipped.
Full API closure: 3,966 passed, zero failed, 140 skipped. The separate 122-test
PostgreSQL run does not imply every dialect/native skipped node executed.
All 391 valid original-source
Matters and all 10,416 raw source cells passed local retention checks. No production fix
is claimed. Statute completeness remains Missing:
production API and Playwright show only one selectable Act of 23. Exact
official section text/version evidence is required, not a verification toggle.

## 2026-09-04 Automatic Next-Hearing Hardening

### EH-HEARING-01 - Verified bounded provider refresh

- **Status:** Implemented in the release candidate; exact-main production
  verification remains the closure condition.
- **Gap found:** the prior case-tracking path depended on explicit bookmarks,
  trusted the first provider result, treated provider failure like confirmed
  absence, permitted weak non-CNR identity collisions, and ran at a schedule
  different from the requested 18:00 IST contract. The authoritative provider
  result could also be diverted into an unnecessary human suggestion gate.
- **Control:** bounded backfill now covers eligible old and new matters; CNR is
  preferred and the fallback is exact case-number-plus-court; one active
  approved support-matrix row and one exact provider match are mandatory; only
  the nearest non-past date is written. Failure retains the prior valid date,
  confirmed absence has separate semantics, manual locks remain machine-owned,
  and terminal lifecycle state is never changed. PostgreSQL advisory locking
  and partial unique indexes prevent duplicate same-matter running work.
  Case-number identities that learn an existing canonical CNR converge their
  active references automatically, retain a retired lineage row, and isolate
  each mutation in a savepoint so one constraint failure cannot poison a
  tenant or global poll.
- **Scale/cost boundary:** provider batches, candidates, retries, deadlines, and
  cooldowns are bounded. Automated and persistent QA paths use an emulator or
  `X-CaseOps-Automated-Test: no-paid-providers`; a live paid probe is separate,
  opt-in, and one-case budget capped.
- **Evidence required for closure:** migration/index health, PostgreSQL
  concurrency coverage, dated Docker Playwright, all-module regression,
  canonical CI, exact deployed release identities, and the production dated
  surface test. No local-only result upgrades the production verdict.

## Current Provider And Billing Ledger - 2026-06-02

- Billing/pricing/platform-admin code is `Implemented` and deployed. Manual
  production billing signoff is still pending; use
  `docs/runbooks/production-billing-signoff-2026-06-02.md`.
- Pine Labs production payments are `Missing/UAT blocked` for live enablement.
  Production must remain `CASEOPS_PINE_LABS_ENV=disabled` until UAT credentials,
  webhook registration, product enablement, endpoint schemas, MDR/settlement
  details, test scenarios, and founder go/no-go are complete.
- ADP-20 is `Partially implemented`: readiness-gated CaseOps-to-Outlook hearing
  sync only. Broad two-way Outlook/mailbox/provider webhook automation is not
  included.
- ADP-21 is `Partially implemented`: Google Drive readiness status exists under
  provider operations; durable Drive sync is pending.
- ADP-22 is `Partially implemented`: mailbox connector readiness status exists
  under provider operations; durable mailbox ingestion is pending.
- ADP-23 is `Partially implemented`: in-app digest previews and readiness status
  exist; external digest delivery remains provider-gated and disabled.
- ADP-24 is `Implemented foundation`: tenant admins can list failed/blocked
  provider jobs, see redacted errors, and request audited replay/ignore/resolve
  actions through `/app/admin/provider-operations`.

Superseded overall verdict (2026-04-25, historical): **`GO`**.
**Superseded** - later dated entries in this file record `NO-GO`
(2026-07-10 July controls, 2026-09-05, 2026-09-08 and the September 10
block at the top of this file); the current verdict is always the newest
dated entry, never this line. Retained because it records what EG-001
through EG-007 closed. Every stop-ship control gap (EG-001 through
EG-007) is closed and live in prod with evidence. EG-001 (HttpOnly
cookies + double-submit CSRF), EG-002 (auto-migrate off + canonical
deploy-prod.sh with migrate-job gate), EG-003 (clamav sidecar wired +
fail-closed default + EICAR rejection prod smoke), EG-004 (per-route AI
rate limits), EG-005 (matter summary cache + ModelRun audit +
cross-provider cutover), EG-006 (draft preview tenant policy gate +
redacted 502 + ModelRun audit on both success + failure), EG-007 (every
sensitive env in Secret Manager + 90-day rotation runbook + drill
executed in `caseops-api-00052-5w2`), P1-009 (backup/restore drill).
Structural hardening gaps EG-008 (hotspot decomposition) + EG-009
(exception discipline) remain `Partially implemented` but are not
stop-ship.

## 2026-07-10 Whole-Repository Audit Addendum

Current audit: docs/STRICT_REPO_QUALITY_AUDIT_2026-07-10.md.

Release-evidence verdict for the affected July controls: **NO-GO until their
listed production proof is complete; GO for continued repository
implementation.** The critical code defects below have local regression fixes,
but the affected build has not been deployed and the canonical monolithic
backend verification process exited -1 before completion. Do not treat local
green tests as production enforcement.

- JUL10-EG-001 **Partially implemented** Portal authentication boundary.
  Local code now hides debug tokens and sends magic links for cloud, staging,
  and unknown managed environment names; invitation matter IDs are
  tenant-validated, re-invite scopes are replaced, and magic-link consumption
  uses a conditional single-use claim. Remaining: deploy and run authenticated
  production portal Playwright against the exact revision.
- JUL10-EG-002 **Partially implemented** Browser session/error boundary.
  Local code parses RFC 7807 media types, sends CSRF on logout and cause-list
  generation, sanitizes post-login redirects, and keeps portal 401 handling
  separate from employee refresh. Remaining: deployed cookie invalidation,
  password/MFA redirect, and portal-expiry browser proof.
- JUL10-EG-003 **Partially implemented** Build provenance and source secrecy.
  API build contexts now ignore local secret/cache files and deploy-prod
  rejects mismatched refs and dirty API/web source before gcloud. Remaining:
  a controlled production deploy proving the exact full SHA/image digest.
- JUL10-EG-004 **Partially implemented** Cloud Run manifest secret gate.
  The ineffective grep check is replaced by a YAML-aware scanner with local
  tests. Remaining: GitHub Security workflow proof and conversion of the
  document-worker deployment path away from plaintext database substitution.
- JUL10-EG-005 **Partially implemented** Deployment health certification.
  Local fake-command tests prove network/degraded health fails closed.
  Remaining: add a true readiness endpoint covering database and critical
  dependencies, then prove Cloud Run probes and post-deploy readiness.
- JUL10-EG-006 **Partially implemented** Legal calendar-date consistency.
  Audited portal, dashboard, portfolio, hearing, matter, notice, Today,
  document, predictive-intelligence, and litigation-review paths now use local
  calendar semantics and pass UTC-negative tests. Remaining: deployed
  multi-timezone browser proof and a schema-driven guard for future date fields.
- JUL10-EG-007 **Partially implemented** Test-gate reliability. Twenty stale
  page-test waivers were removed and future stale waivers fail. Remaining:
  complete deterministic backend shard evidence, page.tsx numeric coverage,
  route-wide axe, and provider-gated release proof.
- JUL10-EG-008 **Missing** Atomic worker claiming/leases. Document and court
  sync workers can select queued work before claiming it, while schedules may
  overlap the allowed execution window. Add PostgreSQL concurrency tests and
  lease ownership/heartbeat semantics.
- JUL10-EG-009 **Partially implemented** Production test artifact secrecy.
  Live-tenant Playwright configs now disable traces, screenshots, and videos,
  with a regression guard. Remaining: audit uploaded text reports and local
  release/provider artifacts, and use short-lived least-privilege QA sessions.
- JUL10-EG-010 **Partially implemented** Reproducible containers. API and web
  image builds still do not install exclusively from committed lockfiles, and
  some runtime commands can resolve dependencies. Move builds to frozen
  lockfiles and prove network-disabled startup.
- JUL10-EG-011 **Partially implemented** Pine Labs callback routing. Local code
  now returns customers to the existing matter-billing page and derives the
  webhook from the named API route rather than the frontend origin. Remaining:
  Pine UAT and deployed signed-webhook/return-navigation proof.

## Strict Repo Quality Audit (2026-04-24)  - P0 status

All five P0 findings from `docs/STRICT_REPO_QUALITY_AUDIT_2026-04-24.md`
closed in commit `161c384`:

- `P0-001` `Implemented` Admin audit export uses cookie auth.
  Anchor: `apps/web/app/app/admin/page.tsx:50-103`,
  `apps/web/app/app/admin/page.test.tsx`. 4 vitest cases including a
  static QG-AUTH-004 guard against re-importing `getStoredToken`.
- `P0-002` `Implemented` `scripts/verify-backend.ps1` runs cleanly on
  Windows. Sanity check extracted to `scripts/_backend_sanity_check.py`
  shared between `.ps1` and `.sh`. Each stage logs `STAGE=` line.
- `P0-003` `Implemented` Calendar ICS declares `text/calendar` in
  OpenAPI; new QG-CAL-002 schema-vs-runtime test added.
  Anchor: `apps/api/src/caseops_api/api/routes/calendar.py:18-31`,
  `apps/api/tests/test_calendar.py::test_ics_openapi_media_type_matches_runtime_header`.
- `P0-004` `Implemented` SendGrid webhook fail-closed outside local.
  `WebhookConfigError` + 503 in non-local env when key missing OR
  `cryptography` unavailable. `cryptography>=42.0.0` is now an
  explicit dep. 9 new tests in
  `apps/api/tests/test_sendgrid_webhook_security.py`.
- `P0-005` `Implemented` Billing E2E split. Invoice-only path runs
  on every E2E pass; Pine Labs payment-link path is provider-gated
  for UAT/release sign-off only.

P1 status after commit `8466911`:

- `P1-001` `Implemented` Per-area coverage gate is wired into CI through
  `scripts/coverage_gate.py`.
- `P1-002` `Partially implemented` API route coverage matrix is enforced for
  new routes, with 16 dated baseline waivers in
  `apps/api/tests/test_route_coverage_matrix.py`.
- `P1-003` `Partially implemented` Frontend page coverage matrix is enforced
  for new pages, with 20 dated baseline waivers in
  `apps/web/app/__page-coverage-matrix.test.ts`.
- `P1-004` `Implemented` Mobile and axe sweeps cover the smoke surfaces.
- `P1-005` `Implemented` Security CI gates cover dependency advisories,
  gitleaks, license allow-list, and Cloud Run secret-reference checks.
- `P1-006` `Implemented` Postgres-backed DB validation tests are live through
  `AQ-005`: CI has a `pgvector/pgvector:pg17` service container and runs the
  Postgres validation marker suite. The broader all-DB-sensitive-test expansion
  remains a separate `AQ-005` follow-on gap.
- `P1-007` `Implemented` AI route governance gate enforces rate limits for
  `/api/ai/*` and `/api/recommendations/*` mutations.
- `P1-008` `Implemented` Upload size cap and abuse tests landed.
- `P1-009` `Implemented` Backup/restore drill executed end-to-end against a
  throwaway clone in `asia-south1` on 2026-04-24. RTO 7 min for the 200 GB
  corpus; row counts, alembic version, pgvector + HNSW indexes all parity with
  prod. Evidence: `docs/RESTORE_DRILL_2026-04-24.md`. Follow-on gaps tracked:
  cross-region backup export and application-level cutover drill.
- `P1-010` `Implemented` OpenAPI client drift gate is wired into CI.

The original `QG-*` entries below are retained as audit history; this section
is the current closure status.

## Phase C-2 (2026-04-24, MOD-TS-015)  - client portal matter surface

`Implemented` in commit `b0965e9`:

- Six new endpoints under `/api/portal/*` gated by a live
  `MatterPortalGrant` (role='client') scope check + cookie-based
  `get_current_portal_user` dependency.
- Web pages `/portal` (matter list) + `/portal/matters/[id]`
  (Overview / Comms / Hearings / KYC tabs).
- 14 backend tests in `apps/api/tests/test_portal_matters.py` cover
  tenant isolation, no-grant 404, cross-tenant 404, can_reply gate
  (403), audit row written on reply + KYC submit, hearings list,
  outside-counsel role denied, unauthenticated 401.
- 5 web vitest cases on the matter detail + 4 updated on the
  landing page.
- Role-guards sweep + route coverage matrix updated to whitelist
  the new portal-cookie-auth pattern.
- AutoMail magic-link send (Phase C-1) already routes invitations
  to real email; portal users sign in, see their matters, click
  in, reply, submit KYC end-to-end.

Phase C-3 (outside-counsel portal  - work-product upload, invoice
submission, time entries) intentionally next; not landed today.

## Automated QA And Coverage Audit (2026-04-25)

Current verdict: `NO-GO` for eliminating manual testers today.

Evidence: `docs/AUTOMATED_QA_COVERAGE_AUDIT_2026-04-25.md`.

- `AQ-001` `Partially implemented` Backend coverage runs reliably, uploads an
  artifact, and enforces regression floors (revisited 2026-08-16). Direct
  per-file floors remain selective even though bucket and total floors cover the
  broader surface.
  Two corrections vs the original audit:
  1. The "41.54% line / 9.99% branch" figure was a stale per-area
     `coverage.json` artifact, not the full coverage run. Actual
     full-suite **TOTAL coverage is 81%** (line) per a fresh local
     run on 2026-04-25  - `779 passed, 11 skipped, 1643.85s` on
     Windows; CI Linux baseline is `665.26s` (11m 5s) per the green
     run on 6af7560.
  2. The "904 s timeout" was an audit-script wrapper budget, not a
     real hang. Nothing in the suite is wedged. Codex's wrapper
     just needs a more generous timeout (1500 s for Linux CI parity,
     1800-2400 s for Windows local).
  Slowest 20 cases are all SETUP time (5-11 s each), driven by
  conftest fixture cost re-running per test. Per-session or
  per-class fixture scope would shave ~120-200 s  - flagged for
  follow-on but not stop-ship.
  Current gate scope is exact: `scripts/coverage_gate.py` enforces 9 direct
  per-file floors; line floors across every file grouped into the 5
  `api`/`core`/`db`/`schemas`/`services` buckets; branch floors for
  `api`/`core`/`db`/`services` (not `schemas`); and overall line/branch floors.
  A file outside the 9-file list is indirectly covered by its bucket and the
  totals but has no individual floor, so aggregate headroom can absorb some
  file-level regression. Close the remaining sub-item by adding direct floors
  for other high-risk modules when aggregate gates are too coarse.

- `AQ-002` `Implemented` Frontend coverage gate is reliable + wired
  end-to-end into CI (closed 2026-04-25).
  Reliability fix: form/dialog tests that type ~30+ characters with
  `userEvent` finished under 2 s on a bare run but crossed the
  5000 ms default under v8 coverage on Linux. `apps/web/vitest.config.ts`
  `testTimeout: 15_000` leaves headroom without hiding real flakes.
  Reporters: added `json-summary` so CI can upload a stable shape
  alongside `text`, `html`, `lcov`.
  Thresholds: `lines: 31`, `statements: 30`, `branches: 22`  -
  rounded down from today's baseline (31.83 / 30.31 / 22.89 / 25.28).
  Updated only when real tests lift coverage; never ratcheted down
  to make CI green.
  CI: `.github/workflows/ci.yml` `web` job now runs
  `npm run test:coverage` instead of `npm run test:web` and uploads
  `apps/web/coverage/{coverage-summary.json,lcov.info}` as a
  `web-coverage` artifact (retention 14 days).
  Verified: full `npm run test:coverage --workspace @caseops/web`
  passes 142/142, summary file produced, thresholds clear.

- `AQ-003` `Partially implemented` Page-level UI coverage is not exhaustive.
  Evidence: 46 frontend pages, 16 sibling `page.test.tsx` files, 30 pages
  without direct page tests. `apps/web/app/__page-coverage-matrix.test.ts`
  blocks new unclassified pages but leaves baseline waivers.
  Close when: app pages have sibling page tests and marketing pages have SEO,
  CTA, mobile, keyboard, and no-404 automation.

- `AQ-004` `Partially implemented` API route matrix is too shallow.
  Evidence: route/OpenAPI gates pass, but 16 `ALLOWED_UNTESTED` backend route
  waivers remain and the current matrix proves route references, not every
  required happy/negative/auth/authz/tenant/audit/rate-limit category.
  Close when: operation-level coverage ledger is enforced and all baseline
  waivers are burned down or expiring with owner approval.

- `AQ-005` `Implemented` Postgres-backed validation suite live + wired
  into CI (closed 2026-04-25).
  CI: new job `postgres-validation` in `.github/workflows/ci.yml`
  spins up a `pgvector/pgvector:pg17` service container (same backend
  version as prod Cloud SQL), enables the `vector` extension, runs
  `pytest -q -m postgres tests/test_postgres_validation.py` against
  it. Total job time ~3-5 min.
  Marker: `pytest.mark.postgres` registered in `pyproject.toml`;
  `tests/conftest.py::pytest_collection_modifyitems` auto-skips
  postgres tests when `CASEOPS_TEST_POSTGRES_URL` is not set, so
  developer laptops + the existing api job are unaffected.
  Test surface (12 cases, anchor coverage for the gaps SQLite cannot
  prove):
  - alembic upgrade head runs cleanly on PG (catches batch-mode
    migrations that secretly assume SQLite)
  - every declared foreign-key inventory column has a leading index
  - conflict-check trigram indexes exist with the expected PostgreSQL shape
  - authority exact-name prefilter matches party tokens on PostgreSQL
  - pgvector extension + HNSW index + cosine `<=>` operator end-to-end
    (the only place the corpus-retrieval shape is proven on prod
    semantics)
  - portal_user FK `ON DELETE SET NULL` actually nulls the FK on
    parent delete (SQLite previously ignored ON DELETE because its connection
    setup did not enable foreign keys; every current SQLite connection now
    enables `PRAGMA foreign_keys=ON`)
  - JSONB column roundtrip preserves nested dict (vs SQLite's
    text-encoded JSON path)
  - UniqueConstraint on `matter_invoice_line_items.time_entry_id`
    raises IntegrityError on duplicate insert
  - unique tenant keys block cross-tenant identity collisions
  - C-3c `oc_cross_visibility_enabled` `server_default=false()`
    actually inserts False on bare INSERT (proves migration server
    default applied)
  - standalone Notice composite tenant constraints and Matter delete policy
    reject cross-tenant links and destructive parent deletion
  - Notice direction/reply-state database checks reject invalid combinations
  Verified locally on 2026-07-16 against a fresh isolated PostgreSQL 17 +
  pgvector database: 13/13 passed after `alembic upgrade head`, including the
  prior-revision lifecycle migration repair and durable provider-calendar
  deletion test. The normal
  SQLite suite continues to auto-skip this marked module without a PG URL.
  Per-area test-matrix expansion + Postgres CI for ALL DB-sensitive
  tests (not just the validation file) remains a separate gap  -
  this commit lays the foundation.

- `AQ-006` `Partially implemented` Provider-skip-on-release loophole
  closed (2026-04-25); the broader "every PRD journey has full
  matrix coverage" sub-item remains.
  Provider-skip fix: new helper
  `tests/e2e/support/provider-gating.ts` exports
  `requireProviderCredentialOrSkip(test, { provider, envVar,
  alsoRequire? })`. Default mode (laptop, normal PR CI) keeps the
  existing `test.skip` behavior. Under `CASEOPS_RELEASE_MODE=true`
  the same helper throws at describe-load with a loud
  `[CASEOPS_RELEASE_MODE=true] <Provider> credential(s) missing: ...`
  message  - the spec fails instead of silently skipping. Applied to
  Pine Labs in `billing-payment.spec.ts`. Verified both branches
  locally on 2026-04-25 (default = 1 passed + 1 skipped; release-no-key
  = throws with the documented message).
  Browser diversity + every-PRD-journey full matrix coverage are
  separate sub-items that keep this `Partially implemented`. Wire
  `CASEOPS_RELEASE_MODE=true` in a release-only CI job (or release
  runbook step) to actually exercise the gate; the gate exists but
  no automation sets the flag yet.

## Stop-Ship Control Gaps

- `EG-001` `Implemented` Browser bearer-token hardening (closed
  2026-04-24, deployed in revision `caseops-api-00042-zlj` on commit
  `fbb6a29`).
  Evidence: `apps/web/lib/session.ts:35-37`  - `getStoredToken()`
  always returns `null`; HttpOnly `caseops_session` + JS-readable
  `caseops_csrf` cookies issued by `apps/api/src/caseops_api/core/cookies.py`
  with `Domain=.caseops.ai` (BUG-011 fix) and matching CSRF
  middleware in `apps/api/src/caseops_api/core/csrf.py`. Phase C-2
  (commit `65e8873`) extended the same double-submit pattern to
  the portal surface (`PORTAL_CSRF_COOKIE` + `X-Portal-CSRF-Token`).
  Live prod smoke 2026-04-24: `POST /api/portal/matters/.../communications`
  without `X-Portal-CSRF-Token` returned 403 "Missing CSRF token.";
  `POST /api/portal/auth/request-link` returned 200 (auth path
  exempt as designed).

- `EG-002` `Implemented` Deploy-time migration safety
  (closed 2026-04-24).
  Evidence: live `caseops-api` service has `CASEOPS_AUTO_MIGRATE=false`
  (verified via `gcloud run services describe`; re-verified 2026-09-27); manifest
  `infra/cloudrun/api-service.yaml:48-55` declares the policy with the
  EG-002 anchor comment (that manifest was never applied to production and was
  retired on 2026-09-27, see EH-DEPLOY-02; the live readback is the evidence);
  separate `caseops-migrate-job` Cloud Run Job
  runs `python -m alembic upgrade head` on the same image as the API;
  `scripts/deploy-prod.sh` (added 2026-04-24) is the canonical deploy
  path and enforces order: build -> migrate-job -> api -> web ->
  staleness sweep. Migrate-job re-bumped to `caseops-api:fbb6a29` and
  executed cleanly (`caseops-migrate-job-nxbkc`, no-op since alembic
  already at `20260424_0001`).

  **2026-07-28 release-lineage regression discovered:** the same gate
  correctly stopped candidate `7495bc6` because production's
  `alembic_version` referenced `20260723_0001`, which was absent from the
  candidate API image. The web-only navigation fix was deployed safely; the
  API image was not promoted. Keep this follow-up open until a migration
  inventory/CI check proves every production-referenced revision is present in
  the candidate image before the next API rollout.

- `EG-003` `Implemented` Malware scanning enforcement (closed
  2026-04-25, deployed in revision `caseops-api-00049-m6c`).
  Evidence: `scripts/eg003-apply-clamav.sh` wires
  `clamav/clamav:1.4` as a Cloud Run multi-container sidecar
  (1 CPU / 1.5 GiB), adds `CASEOPS_CLAMAV_HOST=127.0.0.1` +
  `CASEOPS_CLAMAV_PORT=3310` env vars to the API container, removes
  the prior `CASEOPS_CLAMAV_REQUIRED=false` override (env-aware
  default = `true` in cloud env now wins), and adds the
  `run.googleapis.com/container-dependencies={"api":["clamav"]}`
  annotation so the API waits for clamd startup probe to pass.
  `scripts/deploy-prod.sh` now fails the deploy if the sidecar is
  missing post-deploy (regression guard).
  Live prod smoke 2026-04-25: an EICAR test-file upload to
  `POST /api/matters/{matter_id}/attachments` returned HTTP 400 with
  `"Upload 'eicar.txt' matched virus signature 'Eicar-Test-Signature'.
  Refusing to store the file."`  - proves real clamd in the sidecar +
  signature DB + `reject_if_infected` wired end to end.
  Cost: idle stays $0 (`minScale=0`); per-request adds ~$0.00007/sec
  while clamav shares the request lifecycle. First upload after a
  cold start incurs ~30-60s while clamd loads signatures; if that
  becomes a UX complaint, flip `minScale=1` (~$30-50/mo).

- `EG-004` `Implemented` Authenticated abuse controls for expensive AI routes
  (closed 2026-04-24 via P1-007).
  Evidence: `ai_route_rate_limit` + `tenant_aware_key` from
  `apps/api/src/caseops_api/core/rate_limit.py` are wired on every
  AI-mutating endpoint:
  `apps/api/src/caseops_api/api/routes/matters.py:329,860,1015`,
  `apps/api/src/caseops_api/api/routes/drafting.py:180`,
  `apps/api/src/caseops_api/api/routes/ai.py:69,90,111,132,156,179,202,221`,
  `apps/api/src/caseops_api/api/routes/recommendations.py:13`.
  Closure was tracked separately as P1-007 in this same ledger.
  Tenant-budget caps (cost-aware, not just request-rate) remain
  open as a follow-on under EG-005 / EG-006 model-run governance.

- `EG-005` `Implemented` Matter summary governance (closed
  2026-04-25 via stale-doc re-look  - code shipped earlier; ledger had
  not been re-graded).
  Evidence:
  - **Cache:** `Matter.executive_summary_json` column added in
    migration `20260423_0001`; `services/matter_summary.py:306-309`
    short-circuits and returns the cached payload unless the caller
    passes `force_refresh=True`. The POST `.../regenerate` route is the
    only caller that invalidates; GET / DOCX / PDF use the cache.
  - **ModelRun audit:** `_on_model_run` callback at
    `services/matter_summary.py:329-344` writes a `ModelRun` row per
    successful LLM call (provider, model, prompt+completion tokens,
    latency, tenant, matter, actor membership, status='ok'). Wired
    via `generate_structured(..., on_model_run=_on_model_run)`.
  - **Provider-failure handling:** broadened to catch
    `LLMQuotaExhaustedError` (Anthropic 402 -> straight to OpenAI),
    `LLMResponseFormatError` (malformed JSON -> Haiku retry -> OpenAI),
    and the parent `LLMProviderError` (503/overload/timeouts -> OpenAI
    cutover)  - `services/matter_summary.py:360-398`.
  - **Test coverage:** `test_matter_summary_export.py
    ::test_summary_caches_after_first_call_and_skips_llm_on_second`
    proves the second GET hits the cache and never invokes the LLM
    stub; companion tests verify POST regenerate forces a fresh call
    and writes a ModelRun audit row each time.

- `EG-006` `Implemented` Draft preview governance (closed
  2026-04-25 via stale-doc re-look  - code shipped earlier; ledger had
  not been re-graded).
  Evidence:
  - **Tenant AI policy gate:** `services/drafting_preview.py:151-166`
    calls `is_model_allowed(policy, purpose='drafting_preview',
    model=llm.model)` and raises HTTP 403 with an actionable message
    when the tenant's `tenant_ai_policy` blocks the model.
  - **ModelRun audit:** `_write_model_run` is invoked on BOTH the
    success path (`services/drafting_preview.py:187-198`, status='ok')
    AND the failure path (`drafting_preview.py:173-184`, status='error',
    error='preview_provider_failed')  - preview failures are now
    visible in the audit dashboard.
  - **Provider-failure handling:** `_invoke_with_cutover`
    (`drafting_preview.py:210-251`) is the same Haiku -> OpenAI
    cutover ladder used by the structured AI services
    (recommendations / matter_summary). `LLMQuotaExhaustedError` cuts
    straight to OpenAI; `LLMProviderError` tries Haiku first.
  - **Redacted 502:** `_preview_via_openai` (`drafting_preview.py:254-274`)
    logs the raw exception at WARN with full repr but returns an
    actionable, redacted user-visible detail ("Drafting preview is
    temporarily unavailable. Please retry in a minute, or contact
    support if this persists.")  - no provider name, no exception
    class, no internal trace markers leak.
  - **Test coverage:** `test_drafting_preview.py
    ::test_preview_redacts_provider_error_in_502` asserts the user-
    visible detail does NOT contain `LLMProviderError`, provider internals,
    or a planted `SECRET_INTERNAL_TRACE_xyz` substring;
    `test_preview_persists_error_model_run_when_provider_fails`
    asserts the failure-path ModelRun row is persisted.

- `EG-007` `Implemented` Secret-management and runtime control wiring
  (closed 2026-04-25 with the rotation drill in revision
  `caseops-api-00052-5w2`).
  Every sensitive env on the API service flows through Secret Manager:
  `caseops-auth-secret`,
  `caseops-voyage-api-key`, `caseops-sendgrid-api-key`,
  `caseops-database-url`, `caseops-openai-api-key`,
  `caseops-pine-labs-api-key`, `caseops-pine-labs-api-secret`. Web
  service: `caseops-smtp-password` is the only sensitive env and is
  also Secret-Managed.
  Rotation procedure documented end-to-end in
  `docs/runbooks/secret-rotation.md` (10 secrets in scope, provider-
  specific verification recipe per secret, emergency-rotation path,
  90-day cadence, ownership). Drill executed 2026-04-25 against
  `caseops-pine-labs-api-key`: added v2, redeployed, `/api/health`
  green throughout. 4 orphaned `caseops-pinelabs-*` (no-dash)
  secrets deleted in the same task  - `gcloud secrets list` is now
  the single source of truth.
  Cross-region replication remains `automatic` (Google-managed); a
  multi-region replication policy is a follow-on when the
  multi-region prod story lands.
  Pine Labs key rotation with the provider (the 04-19 raw value was
  visible in `gcloud run describe` output before today's swap): not
  yet executed; tracked as a low-priority follow-on since UAT
  credentials. Production credentials when issued will rotate
  through this runbook.

## Structural Code Risks

- `EG-008` `Partially implemented` Backend and web hotspot decomposition.
  Evidence: `apps/api/src/caseops_api/db/models.py` (3205 lines),
  `apps/api/src/caseops_api/services/matters.py` (1622 lines),
  `apps/api/src/caseops_api/api/routes/matters.py` (1263 lines),
  `apps/api/src/caseops_api/services/court_sync_sources.py` (1276 lines),
  `apps/web/lib/api/endpoints.ts` (1728 lines).
  Gap: critical change surfaces are still concentrated in a few oversized files,
  raising regression risk and review difficulty.
  Close when: the biggest hotspots are split into coherent modules with narrower
  responsibilities and the manual API client is retired route by route.

- `EG-009` `Partially implemented` Exception-handling discipline.
  Evidence: raw or broad exception paths exist in
  `apps/api/src/caseops_api/services/drafting_preview.py:97-118`,
  `apps/api/src/caseops_api/services/contracts.py:835-868`,
  `apps/api/src/caseops_api/services/matters.py:1309-1339`.
  Gap: critical surfaces still swallow or flatten too many failures, making
  support and incident triage weaker than an enterprise system should allow.
  Close when: critical-path exceptions are narrowed, user-visible errors remain
  actionable without leaking internals, and logging captures the real failure.

## Extracted Remaining Gaps From docs/WORK_TO_BE_DONE.md

- `WTD-4.2` `Partially implemented` Proper RAG.
  Remaining scope: full corpus ingestion, reranker, live Postgres integration
  tests, matter-attachment embeddings, and scoring calibration.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 4.2 (Proper RAG).

- `WTD-4.5` `Partially implemented` Hearing-pack automation and export.
  Remaining scope: scheduled auto-trigger, authority matching, DOCX/PDF export.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 4.5 (Hearing preparation).

- `WTD-5.1` `Partially implemented` Durable workflow foundation.
  `WTD-5.1a` adds disabled-by-default notification workflow config health,
  a safe worker check entrypoint, and a deterministic no-op notification-intent
  probe with redacted audit metadata. It adds no notification delivery,
  reminder scheduling, external provider calls, staging/prod deploy changes, or
  autonomous scans.
  `WTD-5.1b` adds the real Temporal SDK dependency, redacted Temporal client
  and worker config construction, a guarded worker runtime entrypoint, and a
  deterministic no-op notification-intent workflow/activity with explicit retry
  policy, timeouts, task queue, and version metadata. It still adds no
  notification delivery, reminder scheduling, external provider calls,
  staging/prod deploy changes, corpus jobs, or autonomous scans.
  Evidence: `apps/api/src/caseops_api/services/durable_workflows.py`,
  `apps/api/src/caseops_api/workers/notification_workflows.py`,
  `apps/api/src/caseops_api/workflows/notification_intents.py`,
  `apps/api/tests/test_durable_workflows.py`.
  `WTD-5.1c` operator runtime proof is complete against the operator-owned
  Mumbai Temporal backend. The proof preserved redacted config/status output
  and did not run notification delivery, reminder scheduling, external provider
  calls, or feature workflows.
  Remaining: porting/retiring non-notification polling workers where applicable.

- `WTD-5.2` `Missing` Agent identity, scoped grants, approval gates, and
  budgets.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 5.2 (Grantex agent identity).

- `WTD-5.3` `Partially implemented` Notification service with durable delivery
  and retry. The foundation persists tenant-scoped delivery intents, processes
  in-app notifications idempotently, records bounded retry/dead-letter state,
  and blocks email/SMS/WhatsApp without provider calls. Remaining scope:
  provider-specific policy, credential, and runbook approval before external
  delivery or ADP-20 automation.
  Evidence: `apps/api/src/caseops_api/services/notification_delivery.py`,
  `apps/api/src/caseops_api/services/notification_rules.py`,
  `apps/api/tests/test_durable_workflows.py`.

- `WTD-6.5` `Partially implemented` OpenAPI maturity and generated web client
  rollout.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 6.5 (OpenAPI quality),
  `apps/web/package.json:13`,
  `apps/web/lib/api/openapi-types.ts:1`.

- `WTD-7.2` `Partially implemented` Generic task and deadline model beyond
  contract-only obligations (updated 2026-05-16). Tasks/Deadlines Cockpit
  foundation is implemented for matter-scoped create/list/update/complete/
  reopen using existing task/deadline records; generated proceeding
  intelligence lineage is preserved.
  Evidence: `apps/api/src/caseops_api/db/models.py` (`MatterTask` and
  `MatterDeadline`),
  `apps/api/src/caseops_api/api/routes/matters.py` (matter task/deadline
  cockpit endpoints), `apps/web/app/app/matters/[id]/tasks/page.tsx`
  (matter cockpit task/deadline page), and
  `apps/api/src/caseops_api/services/calendar_service.py` (unified feed
  across hearings, tasks, deadlines).
  Remaining: admin task templates per practice-area remain missing.

- `WTD-7.3` `Partially implemented` Model-evaluation admin gate and cost rollup.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 7.3 (Model runs and evaluation),
  `apps/api/src/caseops_api/db/models.py:2704`,
  `apps/api/src/caseops_api/services/evaluation.py:12-137`.

- `WTD-7.4` `Implemented` Statute, Section, Issue, and Relief model
  (closed 2026-04-25 via MOD-TS-017 Slices S1+S2+S3+S4).
  Evidence: `apps/api/alembic/versions/20260425_0004_statute_model.py`
  (4 tables: statutes / statute_sections / matter_statute_references
  / authority_statute_references), `apps/api/src/caseops_api/scripts/
  seed_data/statutes.json` (7 central acts, 91 sections, indiacode.
  nic.in source URLs), `services/statute_resolver.py` (tolerant
  parser handling BNSS-vs-BNS substring trap, 'Section ', 'S.', 'Article'
  variants), 23 backend tests + 5 vitest cases. Drafting prompt
  receives bare section text for verbatim quoting on appeal-
  memorandum drafts. Live in prod; 7 acts / 91 sections seeded
  via `caseops-seed-statutes` Cloud Run Job. Remaining (out of
  v1 scope): bare-text enrichment for the long-tail sections,
  amendment history, cross-act mapping (CrPC -> BNSS), state acts.

- `WTD-8.3` `Partially implemented` Backup + restore drill closed
  2026-04-24 (see P1-009 above and `docs/RESTORE_DRILL_2026-04-24.md`).
  Remaining sub-items: cross-region backup export, per-tenant export
  drill (right-to-erasure / portability), application-level cutover
  drill (Cloud Run flip onto a restored instance).
  Evidence: `docs/WORK_TO_BE_DONE.md` section 8.3 (Backups and restore).

- `WTD-8.4` `Partially implemented` Full CI/CD.
  Remaining scope: image build and push, staged deploy, branch protection.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 8.4 (CI/CD).

- `WTD-8.5` `Partially implemented` Secret-management completion.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 8.5 (Secret management) and a
  2026-09-27 read-only readback of the live `caseops-api`: every sensitive
  environment value (auth secret, database URL, OpenAI, Voyage, SendGrid API and
  webhook keys, eCourts, machine readiness, Indian Kanoon) is a Secret Manager
  `secretKeyRef`, and `scripts/deploy-prod.sh` binds and reads back three of
  them. The former `infra/cloudrun/api-service.yaml:14-66` evidence was a
  never-applied template, retired on 2026-09-27 (EH-DEPLOY-02).

- `WTD-9.1` `Partially implemented` Broader parsing stack.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 9.1 (Broader parsers).

- `WTD-9.2` `Partially implemented` Structural extraction replacing heuristics.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 9.2 (Structural extraction).

- `WTD-9.3` `Partially implemented` Enterprise virus-scanning step.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 9.3 (Virus scanning),
  `apps/api/src/caseops_api/services/virus_scan.py:80-82`,
  `apps/api/src/caseops_api/services/virus_scan.py:153-169`.

- `WTD-10.1` `Missing` Company and tenant management console.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 10.1 (Company / tenant management).

- `WTD-10.2` `Missing` OIDC and SAML SSO.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 10.2 (SSO).

- `WTD-10.3` `Partially implemented` AI policy controls.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 10.3 (AI policy controls),
  `apps/api/src/caseops_api/services/tenant_ai_policy.py:9-11`,
  `apps/api/src/caseops_api/services/llm.py:636-663`.

- `WTD-10.5` `Implemented foundation` Plan entitlements and enforcement.
  Evidence: pricing/billing/platform-admin rollout, tenant billing APIs,
  plan catalog, entitlement gating, usage/spend reports, and platform-admin
  profit/provider-event surfaces. Manual production signoff remains pending.

- `WTD-11.2` `Missing` Authorization matrix tests.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 11.2 (Authorization matrix tests).

- `WTD-11.4` `Implemented` AI safety benchmark automation.
  Evidence: `apps/api/src/caseops_api/scripts/eval_ai_safety.py` supplies the
  deterministic release gate; `apps/api/tests/fixtures/ai_safety_eval/` covers
  all eight required AI surfaces plus explicit detector failures;
  `apps/api/tests/test_eval_ai_safety.py` proves all eleven required safety
  rules, incomplete-suite rejection, redacted output, CLI behavior, and
  canonical `EvaluationRun`/`EvaluationCase` persistence; and
  `.github/workflows/ci.yml` runs the release gate. Runbook:
  `docs/runbooks/ai-safety-eval-harness.md`. Live-provider benchmarking and
  independent legal/UAT approval remain separate release controls.

- `WTD-11.5` `Partially implemented` Payment verification depth.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 11.5 (Payment tests),
  `tests/e2e/billing-payment.spec.ts:39-46`.

- `WTD-11.6` `Partially implemented` PRD-complete E2E coverage.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 11.6 (E2E coverage).

- `WTD-11.7` `Missing` Route-wide accessibility automation.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 11.7 (Accessibility).

- `WTD-12.1` `Missing` Broader jurisdiction adapters and per-tenant connector
  credentials.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 12.1 (Jurisdiction coverage).

- `WTD-12.2` `Missing` Connector health UI.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 12.2 (Connector health UI).

- `WTD-12.3a` `Implemented` Calendar sync.
  Evidence: bounded manual Outlook bulk sync is tracked as `EH-PROV-02` below;
  durable always-on automation remains gated on `WTD-5.1` Temporal.

- `WTD-12.3b` `Partially implemented` Inbound email ingest foundation for
  matter communications.
  Evidence: manual explicit matter selection endpoint
  `POST /api/matters/{matter_id}/communications/import-email`, provider/message
  idempotency on `(company_id, matter_id, external_message_id)`, tenant +
  restricted matter + ethical wall + team scoping via the existing matter access
  gate, full body/attachments routed through matter attachment storage, and
  redacted `inbound_email.imported` audit metadata.
  Remaining: provider/webhook or admin-triggered mailbox connector, thread
  grouping, intake routing, and runtime proof. Autonomous mailbox sweep remains
  out of scope unless explicitly approved.

## Stale-Doc Items To Correct In docs/WORK_TO_BE_DONE.md

- `DRIFT-001` `Stale-doc` Teams are no longer absent.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 5.7 (Teams),
  `apps/api/src/caseops_api/db/models.py:3147-3204`,
  `apps/api/src/caseops_api/api/routes/teams.py:1-154`,
  `apps/web/app/app/admin/teams/page.tsx:67-188`,
  `apps/api/src/caseops_api/services/matter_access.py:190-192`.

- `DRIFT-002` `Stale-doc` `EvaluationRun` is no longer a pending table.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 7.3 (Model runs and evaluation),
  `apps/api/src/caseops_api/db/models.py:2704`,
  `apps/api/src/caseops_api/services/evaluation.py:12-137`.

- `DRIFT-003` `Stale-doc` OpenTelemetry and structured JSON logging are no
  longer absent in code.
  Evidence: `docs/WORK_TO_BE_DONE.md` sections 8.1-8.2 (OpenTelemetry, structured logging),
  `apps/api/src/caseops_api/core/observability.py:1-277`.

- `DRIFT-004` `Stale-doc` Generated OpenAPI TypeScript output already exists,
  even though rollout is still incomplete.
  Evidence: `docs/WORK_TO_BE_DONE.md` section 6.5 (OpenAPI quality),
  `apps/web/package.json:13`,
  `apps/web/lib/api/openapi-types.ts:1`.

## 2026-04-24 Strict Repo Quality Audit Additions

QG-P0-001 through QG-P0-005 historical entries removed 2026-04-26  -
all five duplicated the `P0-001` ... `P0-005` entries earlier in this
file (closed in commit `161c384`). The active per-area coverage
ledger is `P1-002` / `P1-003` / `AQ-003` / `AQ-004` above.

- `QG-P1-002` `Implemented` Security scanning and dependency/license gates are
  wired into CI.
  Evidence: `.github/workflows/security.yml`,
  `docs/CODEX_REVIEW_PACK_2026-04-24.md`.

## 2026-04-24 Product-Scope Queue Additions

- `MOD-TS-001-A` `Implemented` Appeal Strength Analyzer (closed
  2026-04-25). Per-ground argument-completeness analysis on an
  appeal_memorandum draft. Pure-read; no LLM call; deterministic.
  Frame is **argument completeness, NOT outcome prediction**  - the
  no-favorability rule from the bench-aware drafting skill is enforced
  structurally:
  - `_FORBIDDEN_PATTERN` (word-boundary regex) gates EVERY string the
    analyzer emits in `suggestions`, `weak_evidence_paths`,
    `recommended_edits`. Forbidden tokens: win, lose, loss, winnable,
    winnability, favourable, favorable, favour, favor, tendency,
    tends to, usually grants, usually rules, probability, chance of
    success, likely to succeed, predict, prediction, outcome.
  - In-service `_check_phrase` raises AssertionError on any leak;
    the structural unit test in `tests/test_appeal_strength.py
    ::test_no_favorability_language_anywhere_in_output` scans the
    full surface independently.
  Service: `services/appeal_strength.py`
    - parses numbered grounds from the draft body via regex
    - per-ground citation coverage: supported / partial / uncited
    - resolves inline citations against bench_strategy_context
      authorities first, then a wider DB lookup
    - tags authority strength: binding (SC) / peer (HC) /
      persuasive (lower / tribunal / arbitration / advisory) / unknown
    - rolls up to overall_strength: strong / moderate / weak
    - emits actionable suggestions per ground ("add SC authority",
      "drop the unsupported sub-proposition")
  Route: `GET /api/matters/{matter_id}/appeal-strength?draft_id=...`
  with cross-tenant 404; auth gated by the matters router.
  Web: `AppealStrengthPanel` rendered alongside `BenchContextCard` on
  the appeal-memorandum drafting flow. Per-ground rows with green/
  amber/red tone, weak-evidence-paths section, recommended-edits list.
  Tests: 8 backend unit + route + structural-no-favorability + 2
  vitest cases (no-draft note + per-ground rendering with the same
  no-favorability sweep at the rendered surface).
  PRD: `MOD-TS-001-A` row added with journey/module/US/FT mapping;
  US-018A added; FT-024B + FT-031B added.

- `BAAD-001` `Implemented` Bench-aware appeal drafting wired end to end
  (closed 2026-04-25 across 4 commits + 1 doc closure).
  Slices shipped:
  1. **Template** (`2b72b0c`)  - `DraftTemplateType.APPEAL_MEMORANDUM`,
     `AppealMemorandumFacts`, `_APPEAL_FIELDS`, `_APPEAL_MEMORANDUM`
     prompt + golden fixture.
  2. **Bench strategy context service** (`708587f`)  - pure-read
     `services/bench_strategy_context.py` with structured judges_json
     match + bench_name fallback, citable-authorities preference,
     practice-area pattern derivation suppressed below 3-supporting-
     authority floor, drafting cautions, unsupported gaps, 4-level
     `context_quality` scoring.
  3. **Drafting integration + per-template prompt wiring** (`4a2191d`)
      - `_build_messages` now appends per-template prompt addendum
     for ALL nine templates (turning on the Sprint R2 prompts that
     were registered but never imported); `generate_draft_version`
     calls `build_bench_strategy_context` for `appeal_memorandum`
     and injects a `BENCH HISTORY CONTEXT` block; explicit positive
     evidence-phrasing anchor + enumerated negative instruction
     against favorability phrases; falls back gracefully to plain
     appeal draft if context build raises.
  4. **API endpoint + UI** (this commit)  - new
     `GET /api/matters/{matter_id}/bench-strategy-context` route
     (auth + tenancy gated, 404 on cross-tenant); new
     `BenchContextCard` component in
     `apps/web/components/drafting/BenchContextCard.tsx` rendered
     by `DraftingStepper` only when template is appeal_memorandum;
     pattern detail hidden + amber limitation note shown when
     quality is low/none.
  Bench-aware drafting hard rules verified:
  - No favorability copy in service surface, prompt, or UI (4
    structural tests across both layers).
  - REQUIRED PHRASING anchor present in prompt; enumerated NEVER
    WRITE list of forbidden phrases verified by
    `test_build_messages_has_no_favorability_phrasing`.
  - Weak-evidence path (low/none quality) emits limitation note and
    suppresses pattern claims at both prompt and UI layers.
  - Tenant-isolation: cross-tenant matter returns 404 (route test
    `test_bench_strategy_context_route_404_on_cross_tenant`).
  Test surface: 14 backend tests in
  `apps/api/tests/test_bench_strategy_context.py` (service + route +
  drafting integration); 3 vitest cases in
  `apps/web/components/drafting/BenchContextCard.test.tsx`. Plus
  73-test drafting-suite green after the per-template prompt wiring.

## Codex Discipline

- Codex must read `.codex/skills/enterprise-hardening/SKILL.md` before any
  enterprise-readiness, scale-hardening, or `WORK_TO_BE_DONE.md` audit.
- Codex must update this file in the same task as the audit.
- Codex must not close a hardening item without evidence from code, tests, and
  deploy or runtime state where relevant.
- Codex must call out doc drift explicitly instead of silently trusting or
  rewriting old backlog text.

---

## Provider/runtime drift  - Hari 2026-05-09 sweep findings

The 2026-05-09 multi-PR sweep surfaced two enterprise hardening gaps
that span code, infrastructure manifest, runtime env, and provider-side
config. Both are tracked here so future enterprise audits stop
re-discovering them as new findings.

### EH-PROV-01  - SendGrid Event Webhook end-to-end wiring (PR #22)

- **Status:** Partially implemented (code complete, infrastructure
  manifest landed, **provider-side config + Secret Manager value
  pending operator action**).
- **Code (in `fix/sendgrid-webhook-delivery-visibility`):**
  - `apps/api/src/caseops_api/api/routes/sendgrid_webhook.py`  -
    ECDSA P-256 signed-event verification with explicit fail-closed
    on missing/invalid signature.
  - `apps/api/src/caseops_api/db/models/email_suppression.py` +
    Alembic migration  - tenant-scoped suppression table,
    `(company_id, recipient_email)` unique constraint.
  - `apps/api/src/caseops_api/services/email_suppression.py`  -
    `is_suppressed`, `record_suppression`, idempotent on duplicate
    events. `services/email_send.py` calls `is_suppressed` before
    every business mailer; `services/employee_mailer.py` and
    `services/portal_mailer.py` are intentional bypasses (auth
    flow can never be silently suppressed).
  - Test coverage: 12 backend tests including
    `test_auth_flow_mailers_bypass_suppression` (regression lock).
- **Infrastructure manifest:**
  - `infra/cloud-run/api.yaml` (or equivalent service.yaml)  -
    references `caseops-sendgrid-webhook-public-key` Secret
    Manager value via `valueFrom.secretKeyRef`.
  - Runbook: `docs/runbooks/sendgrid-event-webhook.md`.
- **Pending operator steps (gating Properly Implemented):**
  1. Create the `caseops-sendgrid-webhook-public-key` Secret
     Manager secret with the SendGrid-provided P-256 public key.
  2. In SendGrid dashboard:
     Settings -> Mail Settings -> Event Webhook -> enable Signed
     Event Webhook, set HTTPS POST URL to
     `https://api.caseops.ai/api/webhooks/sendgrid/events`, enable
     `bounce`, `dropped`, `spam_report`, `unsubscribe`,
     `group_unsubscribe` events.
  3. Verify the webhook end-to-end via the runbook's curl probe.
- **Why this is enterprise hardening, not a bug fix:** SendGrid
  send had been working from imperatively-set Cloud Run env vars
  for months while the webhook side had no declarative wiring at
  all. This is the classic "deploy manifest drift" failure mode
  the enterprise-hardening skill flags as `Stale-doc` /
  `Partially implemented`.

### EH-PROV-02  - Outlook bounded bulk sync vs durable automation (PR #23)

- **Status:** Implemented (bounded manual sync); durable automation
  is explicitly deferred to Temporal.
- **Code (in `fix/outlook-sync-all`):**
  - `apps/api/src/caseops_api/api/routes/calendar.py::sync_all_outlook`  -
    bounded endpoint that returns
    `durable_automation: "blocked_pending_provider_approval"` literal so
    callers cannot mistake it for continuous sync.
  - `apps/web/components/matters/MatterCalendarSyncCard.tsx`  - UI
    button with disabled state + connection-required messaging.
- **Why tracked here:** any future "always-on Outlook sync" claim
  is a roadmap item gated on Temporal landing, NOT on this PR.
  The literal `blocked_pending_provider_approval` is the enterprise-readable
  source of truth now that Temporal operator proof and WTD-5.3 foundation are
  complete.

### Closure pre-conditions

`EH-PROV-01` remains open in this ledger until the merged commit is
deployed to `caseops.ai` via `scripts/deploy-prod.sh`, the
`Prod verification (Playwright)` workflow has run against the
deployed SHA, and the operator-side SendGrid dashboard + Secret Manager
steps in `docs/runbooks/sendgrid-event-webhook.md` are complete.

`EH-PROV-02` is closed for bounded manual calendar sync. Durable
always-on calendar automation is not closed by that work and remains
tracked under `WTD-5.1` / `WTD-5.3`.

---

## 2026-07-15 Lifecycle And Regression-Discovery Hardening

### EH-LC-01 - Matter terminal-state concurrency and operational boundary

- **Status:** Locally implemented; production verification pending.
- **Gap found:** matter status and `is_active` were patchable through a broad
  metadata route; the UI replayed full stale snapshots; disposal did not
  consistently govern operational children or background provider writers.
- **Required invariant:** generic PATCH cannot dispose/reopen or edit a disposed
  matter; lifecycle changes use capability + reason + source status + timestamp;
  stale writes return 409; reopen lands in Intake; old conflict clearance is
  retained only as historical/stale evidence and does not block a later Active
  transition; post-disposal tasks/deadlines/hearings/jobs cannot make the matter
  operational again. Legacy terminal rows and already-synced provider calendar
  artifacts are neutralized/tombstoned on migration and again before reopen.
  Every operational portal, integration, AI/provider,
  metadata, bulk, assignment, and linked-record writer uses the shared fresh-
  parent guard; provider paths recheck after I/O or an intermediate commit.
- **Closure evidence required:** backend transition/concurrency/side-effect tests,
  a repository-wide inventory proving every generic Matter PATCH caller sends
  mandatory CAS, forced provider/matching interleavings with no durable output,
  legacy migration/reopen child-neutralization proof, React dirty-payload and
  explicit lifecycle tests, two-session Playwright with final read-back, and the
  same committed production spec passing on the deployed commit.
- **Learning:** a one-session `disposed` reload assertion proves persistence at
  one instant; it does not prove terminality across concurrent writers or jobs.
  A lock acquired before a commit or provider call also proves nothing about
  the final persistence boundary because a commit releases that lock.

### EH-LC-04 - Conflict review/status decoupling (2026-07-22)

- **Status:** `Properly fixed` on exact deployed commit
  `34f19ad2bc0a5b48398144998cf546cc9e7a815a` on 2026-07-22.
- **Policy:** conflict review is optional and auditable. Missing, pending,
  conflicted, cleared, waived, invalid, stale-scope, and pre-reopen results must
  not block creation or an Intake/On-hold to Active transition. A stale result
  must not be presented as current clearance.
- **Adjacent invariants retained:** conflict scanning/resolution, tenant and
  matter access, terminal lifecycle, optimistic concurrency, audit provenance,
  and party-scope/lifecycle versioning remain enforced independently.
- **Local evidence:** canonical backend verification passed Ruff plus 59
  affected conflict/lifecycle/intake/import tests; three focused React files
  passed 19 tests, TypeScript passed, and the 64-route production build passed.
  The combined July 15 and July 22 local Chromium run passed 5/5 in 20.5s with
  the shared exact local tester identity. July 22 passed 2/2: no-check Intake
  activation in 1.3s and controlled Dispose -> Reopen -> Historical-cleared
  -> Active in 2.1s with lifecycle-version/CAS and reload persistence proof.
- **Current-claim audit:** current product records describe scanner scope as
  clients plus matters only; broader contacts remain an explicit follow-on gap.
- **Production evidence:** the earlier authenticated run retained the prior
  build's legacy HTTP 409 as the pre-deploy reproduction. Exact commit
  `34f19ad2bc0a5b48398144998cf546cc9e7a815a` was then deployed to API revision
  `caseops-api-00210-fnv` and web revision `caseops-web-00189-k9f`, with 100%
  traffic and exact registry/runtime digests. The committed July 22 spec passed
  2/2 with the supplied `legal` tester and again on the independent QA tenant
  in GitHub run `29929098217`; the broader RAM and notice suites also passed.
- **Closure evidence:** satisfied. Persistent release proof is in
  `docs/runbooks/release-signoff-2026-07-22-34f19ad.md`.

### EH-DB-02 - Database-test fixture integrity

- **Status:** Implemented for the July 15 batch; retained as a permanent review
  control.
- **Gap found:** permissive SQLite execution allowed positive-path tests to use
  nonexistent notification-rule and custom-role parents, creating impossible
  production states and hiding missing constraint enforcement.
- **Control:** all SQLite connections enable foreign keys; positive fixtures
  seed valid parents or omit truly optional relationships; negative tests assert
  dangling/cross-tenant rejection; PostgreSQL remains mandatory for dialect,
  migration, lock, and constraint proof.

### EH-QA-05 - Automatic discovery of dated bug regressions

- **Status:** Implemented in repository; production suite run pending this batch's
  deployment.
- **Gap found:** local and production Playwright configs manually enumerated dated
  bug specs, so a committed test could silently be absent from routine runs.
- **Control:** canonical `hari|ram-YYYY-MM-DD-bugs.spec.ts` and
  `hari|ram-YYYY-MM-DD-prod.spec.ts` patterns are selected automatically; the
  functional-QA process test locks both patterns.
- **Evidence:** `playwright.app.config.ts`, `playwright.prod-ram.config.ts`, and
  `scripts/functional-qa-process.test.mjs`.

## 2026-08-16 Strategic Gap Review — verified control gaps

Source: `docs/STRATEGIC_GAP_REVIEW_2026-08-16.md`, verified against `ba869fa2`
by direct code inspection (243 findings). An external strategy review triggered
this pass; 35 of its 111 checkable claims were wrong or overstated and were not
carried forward. The dated April/May benchmark analyses retain the named sources
and URLs that support their comparisons.

Two methodology rules established by this pass and binding on future audits:

1. Confirm `git rev-parse --short HEAD` before measuring. A first pass measured a
   tree 391 commits behind `main` and produced figures wrong by 3-6x.
2. `infra/cloudrun/api-service.yaml` is a reference template, not production
   truth: `scripts/deploy-prod.sh:364-389` deploys via
   `gcloud run deploy --update-env-vars` and never applies it, and
   `infra/cloudrun/deploy.ps1:234` warns against replacing it. Cloud Run *job*
   manifests are applied and may be relied on.
   **Amended 2026-09-27 (EH-DEPLOY-02):** both files were retired, and the
   job-manifest half of this rule does not hold. No tool applies the job YAMLs;
   the recurring jobs are defined by the `bootstrap` contracts in
   `infra/cloudrun/scheduler-inventory.json`, which every release verifies
   against the live jobs.

**Scope of severity:** "stop-ship" in `EH-SGR-*` blocks activation, a release
claim, or pilot use of the named surface until that control passes. It does not
block unrelated repository implementation, testing, documentation, or parallel
work listed in `docs/EXECUTION_BACKLOG.md`.

### EH-SGR-01 - Intra-state invoices issued with the wrong GST head

- **Status:** Implemented. Landed in PR #240 (merged 2026-08-17).
- **Evidence:** `services/matter_billing.py` gains `_GST_STATE_CODES` (38
  statutory codes), `gst_state_code_for_place` and
  `resolve_place_of_supply_state_code`, which resolves in precedence order:
  explicit place of supply, client GSTIN, profile default, supplier state.
  Regression: `tests/test_20260816_gst_place_of_supply.py`.
- **Was:** Missing. This entry was stale for three days — PR #240 shipped the
  fix and touched no ledger file. Corrected 2026-08-20 after verifying the
  symbols on `origin/main`, not from the PR description.
- **Gap found:** intra-state B2C invoices are issued with IGST instead of
  CGST+SGST, and a malformed client GSTIN silently produces the same wrong head.
  Place of supply is a free-text display field that never reaches the tax engine,
  which infers jurisdiction from GSTIN digits alone.
- **Control required:** make place of supply a structured input to the tax-head
  decision. For ordinary domestic services under IGST Act 2017 §12(2), use the
  registered recipient's location; for an unregistered recipient use the
  recipient's address on record when it exists, and the supplier's location only
  when no such address exists. Validate the applicable rule and fail closed on
  ambiguous or malformed inputs. Regress registered/unregistered x
  address-present/address-absent x intra/inter-state.
- **Severity:** blocks GST invoice activation/pilot use. Filing-level defect on
  invoices issued through the affected path; unrelated implementation proceeds.

### EH-SGR-02 - A matter can be made permanently unopenable

- **Status:** Implemented. Landed in PR #240 (merged 2026-08-17).
- **Evidence:** the OC-portal and refund-webhook writers no longer emit a
  status the read schema rejects, so `GET /api/matters/{id}` cannot be
  permanently 500ed by a write. Regression:
  `tests/test_20260816_invoice_status_enum_drift.py`, with
  `tests/test_20260816_legacy_invoice_data_safety.py` covering rows already
  written in the bad state.
- **Was:** Missing. Stale for three days; corrected 2026-08-20.
- **Gap found:** an outside-counsel portal invoice submission writes
  `needs_review`, and a refund webhook writes an out-of-enum status; both are
  valid DB states the read schema rejects, so `GET /api/matters/{id}` 500s on
  every subsequent load with no in-product remedy.
- **Control required:** one status enum reconciled across DB, write path and read
  schema; the create/update/read-parse audit mandated for enum drift; backfill of
  rows already in the bad state.
- **Severity:** stop-ship. Repeats the failure class recorded in
  `docs/BUG_REOPEN_LEARNINGS_2026-08-14_RAM.md`.

### EH-SGR-03 - Client payments under-credited

- **Status:** Implemented. Landed in PR #240 (merged 2026-08-17).
- **Evidence:** `services/payments.py` gains `_attempt_collected_minor` and
  `recalculate_invoice_collection`, which sums credited attempts instead of
  taking the largest, and returns early when an invoice has no attempts so a
  receipt recorded outside the attempt flow is never zeroed. Regression:
  `tests/test_20260816_invoice_collection_sum.py`.
- **Was:** Missing. Stale for three days; corrected 2026-08-20.
- **Gap found:** an invoice settled across several attempts credits only the
  largest attempt; the webhook cannot read the amount from the provider's
  documented nested payload and yields 0, so partial payments record as zero
  collected; the flat `amount` key is read as paisa or rupees depending on JSON
  type; the matter-invoice webhook path has no out-of-order guard.
- **Control required:** sum attempts; parse the documented envelope with an
  explicit unit contract; port the subscription path's out-of-order guard.
- **Severity:** stop-ship. Clients are chased for money already paid.

### EH-SGR-04 - Invoice numbering not gapless, not concurrency-safe, not immutable

- **Status:** Implemented. Sequence half in PR #240 (2026-08-17), immutability
  half in migration `20260820_0002`.
- **Gap found:** arbitrary invoice numbers may be supplied by an admin or an
  outside-counsel portal user; the sequence is read unlocked so concurrent
  creation raises an uncaught IntegrityError (500, not retry); a tenant without a
  billing profile can auto-number exactly one invoice ever; immutability exists
  only because no edit endpoint was written - no CHECK, trigger or revision table.
- **Closed by:**
  - Gapless and concurrency-safe: `invoice_number_sequence_query` takes the
    profile row with `FOR UPDATE` before the read-modify-write, and
    `next_invoice_number` no longer returns a constant when a tenant has no
    billing profile. Regression:
    `tests/test_20260816_invoice_number_allocation.py`, whose locking assertion
    compiles against the PostgreSQL dialect because SQLite ignores `FOR UPDATE`.
  - Immutable: `20260820_0002` adds a BEFORE UPDATE trigger rejecting any change
    to `invoice_number`, plus a non-blank CHECK declared on the model and applied
    on every dialect. Regression:
    `tests/test_20260820_invoice_number_immutable.py`.
- **Corrected in the gap text above:** the "arbitrary numbers from an admin"
  half was already wrong when written. The firm-issued create path exposes
  `invoice_number` only on `InvoiceNumberPreviewResponse`, a response model; no
  request schema accepts it. The outside-counsel portal does take a number
  (`portal_outside_counsel.py`), but that is the OC firm's own invoice number on
  a `NEEDS_REVIEW` submission, not an allocation from the firm's GST sequence —
  correct data, not a defect.
- **Deliberately not added:** a revision table. The ledger listed it as one of
  three absent mechanisms, but a revision history records permitted changes;
  once the column cannot change there is nothing to record, and adding one would
  imply a mutation path that must not exist.
- **Verification caveat:** the trigger assertions are `@pytest.mark.postgres`
  and SKIP on the default suite (4 skipped locally). They run in the
  `postgres-validation` CI job. Local evidence covers the CHECK, the model
  declaration and the migration replay only.
- **Severity:** was stop-ship for GST invoicing.

### 2026-09-14 re-verification of EH-SGR-05 through EH-SGR-16

Every finding below was re-read against `main` at `20e34129` before any
status was changed. Nine are byte-for-byte the code the 2026-08-16 entries
describe (only line numbers moved); three moved partway; none had closed.
Only EH-SGR-06 changes status in this pass, because only it was fixed.

| ID | 2026-09-14 finding | Status |
| --- | --- | --- |
| EH-SGR-05 | `core/rate_limit.py:44-48` still has no `storage_uri`; 8 of 60 route modules carry `limiter.limit`, 24 of 857 decorators (2.8%, down from 3.7% as routes were added). Default limit and shared storage are a policy + infrastructure decision. | Partially implemented |
| EH-SGR-06 | Mock-mode signature bypass and `/webhook` suffix exemption removed in commit `9d1023bc` (2026-09-14) with falsified regressions; sink redaction had landed earlier in `fad8d68e`. Not yet deployed. | Partially implemented until the fix is serving in production |
| EH-SGR-07 | `scripts/replay_citation_gate.py` has still never been run; no results artifact exists. | Partially implemented |
| EH-SGR-08 | `Security.tsx:83` still sells "Prompt-injection tests"; `addon_api_access` still seeded active with no API-key auth anywhere. Claims-vs-roadmap call. | Missing |
| EH-SGR-09 | `observability` extra still not installed (`apps/api/Dockerfile:37`); `/api/health` still DB-free; log shape still `level` not `severity`. One alert policy now exists (`scripts/reconcile_monitoring_alerts.py`, private-projection failures only). | Partially implemented |
| EH-SGR-10 | `services/ip_document_workflow.py:534-550` still loads every tenant document then loops an access check per row; no limit/offset. | Missing |
| EH-SGR-11 | Advisory `_duplicate_identifiers` vs hard `uq_ip_docket_company_identifier` still disagree. Founder decision. | Partially implemented |
| EH-SGR-12 | `ip_records.py:187-188` still keys on raw `office`. | Missing |
| EH-SGR-13 | `ip_operations.py:894-895` still `.strip().upper()`; no derivation from the primary ledger row. | Partially implemented |
| EH-SGR-14 | `ip_records.py:995` and `ip_lifecycle.py:76-81` still differ. Re-read: `TERMINAL_DOCKET_STATES` governs merge-blocking (a `registered` docket must not be auto-superseded), `TERMINAL_IP_DOCKET_STATUSES` governs lifecycle writes - different questions, so unifying them is a product decision, not a patch. Left unchanged. | Partially implemented |
| EH-SGR-15 | `court_sync_sources.py:35-41` still presents a Chrome user-agent; no robots.txt consultation. Changing the UA can break the nightly legal-update sync, so it stays an operator-scheduled change with a rollback plan. | Missing |
| EH-SGR-16 | `notification-preferences/page.tsx:21` still lists `sms`/`whatsapp` as togglable; badges show "disabled" but the checkbox is enabled; no `roadmap` marker in `schemas/notification_preferences.py`. | Partially implemented |

### EH-SGR-05 - Rate limiting covers 3.7% of the API and is per-instance

- **Status:** Partially implemented.
- **Gap found:** slowapi with process-local in-memory storage, no `storage_uri`
  and no Redis anywhere, so limits are per container instance;
  `scripts/deploy-prod.sh:58` pins max 20 instances at concurrency 1, making the
  effective limit up to 20x documented. 7 of 40 route modules apply any limit,
  covering 23 of 622 endpoint decorators. `test_ai_route_governance.py:32`
  inspects only `/api/ai/*` and `/api/recommendations/*`.
- **Severity:** stop-ship for abuse and cost control.

### EH-SGR-06 - Two security controls fail open by construction

- **Status:** Partially implemented. **2026-09-14:** both fail-open paths
  are closed in repository commit `9d1023bc` - `_verify_signature` verifies
  in every provider mode (a mode with no secret is 503, not open) and CSRF
  exemption is granted per exact webhook route instead of any `/webhook`
  suffix. Regressions: `tests/test_inbound_email_webhook_signature.py`,
  `tests/test_auth_cookies.py` (falsified against the previous sources).
  Sink redaction landed earlier (`fad8d68e`, `core/redaction.py`). Moves to
  `Implemented` when the fix is the serving production release.
- **Gap found (2026-08-16):** `services/inbound_email.py:224-225` bare-returns from
  `_verify_signature` in mock mode before the HMAC comparison;
  `core/csrf.py:72-80` exempts any path ending `/webhook` via
  `_EXEMPT_SUFFIXES`, by design. Separately there is no log redaction, so any
  `extra={...}` carrying client names, emails or payment payloads reaches Cloud
  Logging in the clear.
- **Severity:** stop-ship. Privilege exposure in a legal product.

### EH-SGR-07 - Citation verifier does not check the proposition on production paths

- **Status:** Partially implemented. The code control is in place and tested;
  the missing layer is verification — no measurement of the change against
  production data, so the size of the correction is unknown. Per this skill's
  own rule, mixed evidence stays at `Partially implemented` rather than
  upgrading early. It moves to `Implemented` when the replay below has run.
- **Gap found:** of three `verified=True` paths in `services/citations.py`, the
  bracket-tag short-circuit read neither `source.text` nor `claim.proposition`,
  and both production prompts (`recommendations.py`, `litigation_strategy.py`,
  in the citation-format instruction) hard-require that tag. Any citation the
  model emitted in the required format therefore bypassed verification
  entirely: "citation verified" meant "the model emitted an in-range list
  index". How often production actually emitted the tag is not measured — the
  prompts require it, which is a strong reason to expect near-total coverage,
  but that is an inference, not a count. Drafting passes `proposition=None`.
  `tests/test_citations.py` asserted the bypass as intended behaviour.
- **Fix landed:** three changes, in the order that made each one safe.
  1. Gate hardened - distinct non-stopword token counting, `_STOPWORDS` added
     (the docstring had promised a stopword list that never existed, and the
     overlap set was a list, so one repeated token satisfied the two-token rule).
  2. Callers given real propositions - `litigation_strategy.item_proposition()`
     composes description/rationale/label/stage_label/mitigation/action at all
     four call sites, replacing the literal `"strategy item citation"`.
  3. Bracket tag demoted to a resolver: it now answers "which source is this?"
     and the resolved source clears the same gate as any other match.
  The two tests that pinned the bypass are inverted, not deleted, and carry the
  supersession note. `source_text_unavailable` was added so a retrieval gap is
  not misreported as an ungrounded claim.
- **Deliberately unchanged:** a claim with no proposition is still
  `bare_citation`. That is drafting's contract - "we hold this authority", not
  "it supports this sentence". Forcing a proposition there would feed a whole
  draft body to a bag-of-words check, which passes trivially and proves nothing.
- **Known limit, recorded not implied:** the gate is a *topicality filter*, not
  an entailment check. It is bag-of-words and polarity-blind, so a negated
  proposition shares every content word with the holding it contradicts. Closing
  that needs entailment or quoted-span verification. Do not describe a pass as
  "the source supports the claim".
- **Still open:** the production re-baseline. `scripts/replay_citation_gate.py`
  measures how many currently-"verified" citations the real gate rejects; it
  needs production data and has not been run. Expect recommendation and strategy
  confidence to drop (`_cap_confidence`) and some citations to stop rendering -
  that is the gate working, but the magnitude is unmeasured. Any published
  quality number that predates this change is stale.
- **Severity:** was stop-ship. Reliance on fabricated precedent is judicially
  treated as misconduct.
- **Adjacent, noted not fixed:** refusal ordering in `litigation_strategy`.
  Citation verification runs before the forbidden-phrase check, so a payload
  that both contains disallowed language ("will win") and fails the gate is
  refused as "primary route has no verified authority". Both are 422 and the
  user is protected either way, but the message names the wrong reason, which
  will mislead whoever debugs it. Surfaced because a fixture with an ungrounded
  rationale made the forbidden-phrase test pass for the wrong reason once the
  gate went live. Out of scope for this change; ordering is pre-existing.
- **Evidence:** `tests/test_20260816_bracket_tag_is_a_resolver.py`,
  `tests/test_20260816_proposition_gate_hardening.py`.

### EH-SGR-08 - Customer-facing claims not backed by running code

- **Status:** Missing.
- **Gap found:** `apps/web/components/marketing/Security.tsx:83` sells
  "Prompt-injection tests" while the stripper is unreachable from
  the hosted provider adapters, with `conftest.py:106` pinning the suite to mock. A
  billable "API access - API keys and dashboard" SKU is seeded active while no
  API-key authentication exists.
- **Control required:** a test that asserts each marketing claim against code.
  The honesty framework is currently prose-enforced, not test-enforced.
- **Severity:** stop-ship for commercial and revenue-recognition reasons.

### EH-SGR-09 - Observability and DR are configured but not operative

- **Status:** Partially implemented.
- **Gap found:** OTel is broken at three independent layers - the `observability`
  extra is never installed (`apps/api/Dockerfile:39-40`), no artifact sets the
  flag for the production API, and the exporter default is `localhost:4318` with
  no collector target. Staging sets `CASEOPS_OTEL_ENABLED=true` (`ci.yml:509`)
  against an image without the SDK, so it emits no traces while reading as
  working evidence. `matter_id` is plumbed but never called from any route,
  service or worker. Logs are JSON but not Cloud Logging-shaped (`level`, not
  `severity`; no trace field). There is no alert policy, uptime check, SLO, log
  metric or paging integration anywhere. `/api/health` returns 200 with an
  unreachable database. One restore rehearsal has ever occurred (2026-04-24),
  51 days past the missed quarterly slot; no IaC artifact configures Cloud SQL
  backups, GCS versioning or lifecycle.
- **Severity:** scale-hardening, blocking for any monitored pilot.

### EH-SGR-10 - IP documents endpoint returns every tenant document unpaginated

- **Status:** Missing.
- **Gap found:** surfaced while mapping the 2026-08-16 feedback document
  (`docs/FEEDBACK_MERGE_BACKLOG_2026-08-16.md`, DOC-IP-03). `GET /api/ip/documents`
  returns EVERY document in the tenant with no pagination and an N+1 per-row
  access check (`_assert_document_targets_accessible`). There is no
  taxonomy/type/state filter, so the caller cannot narrow the set either.
- **Control required:** taxonomy_key / query / state filters plus pagination
  applied in SQL *before* the per-row access loop, so restricted documents leak
  no count and the row scan is bounded.
- **Severity:** scale-hardening. Degrades with tenant size and duplicates the
  unbounded-scan class already recorded against `/api/health/ingest` in
  EH-SGR-09.

### EH-SGR-11 - IP identifier uniqueness has two conflicting rules

- **Status:** Partially implemented.
- **Gap found:** `ip_identifiers` has no unique constraint and instead flags
  duplicates via `_duplicate_identifiers` (`services/ip_records.py:80-104`) with
  `reconciliation_status='needs_review'`, while `docket.primary_identifier` is
  hard-unique per company (`uq_ip_docket_company_identifier`,
  `db/models.py:14012-14016`) and returns HTTP 409. The same user-facing concept
  ("application number already exists") therefore behaves two different ways
  depending on which field it lands in.
- **Control required:** one decided rule (per company? per registry+kind? are
  legitimate re-filings allowed?), encoded once. The 2026-08-16 feedback document
  lists this as an open requirement, so the decision is a founder input.
- **Severity:** scale-hardening, blocking for IP identifier UI work.

### EH-SGR-12 - IP duplicate detection silently misses matches (office not normalised)

- **Status:** Missing.
- **Gap found:** `_duplicate_identifiers` (`services/ip_records.py:95-96`) keys on
  the raw `office` value, so "Delhi" and "delhi" occupy different namespaces and
  the duplicate check fails to detect real duplicates. A duplicate-detection
  routine that silently under-detects is worse than none, because downstream
  reconciliation treats its output as authoritative.
- **Control required:** normalise `office` (and `jurisdiction`) before use as a
  duplicate-detection key, and seed the registry-office master so the value comes
  from a controlled list rather than free text.
- **Severity:** stop-ship for IP identifier work. Surfaced by
  `docs/OPEN_ITEM_RESOLUTIONS_2026-08-16.md` D-1.

### EH-SGR-13 - Two disagreeing identifier normalisations

- **Status:** Partially implemented.
- **Gap found:** `normalize_ip_identifier` (`services/ip_identifier_rules.py:14-18`)
  applies NFKC + casefold + alphanumeric-only, while the docket create path
  applies only `.strip().upper()` (`services/ip_operations.py:313`). `TM-1234`
  and `TM 1234` therefore collide in the ledger but not on the docket - the same
  pair of strings is one number in one layer and two in the other.
- **Control required:** one normalisation. Resolved by deriving
  `docket.primary_identifier` from the confirmed current `is_primary` ledger row
  so it inherits the ledger normalisation (see OPEN_ITEM_RESOLUTIONS §3).
- **Severity:** scale-hardening; becomes stop-ship once identifier UI ships.

### EH-SGR-14 - Terminal-status constants disagree between IP modules

- **Status:** Partially implemented.
- **Gap found:** `services/ip_lifecycle.py:40-42` and `services/ip_records.py:708`
  define different terminal sets. The latter mixes application phases
  (`refused`/`withdrawn`/`registered`) into a docket-status test and omits
  `archived`/`transferred`/`retired`. It is not fail-open today only because an
  adjacent `docket_is_active` check at `ip_records.py:721` happens to cover the
  gap - correct by luck, not by construction.
- **Control required:** one shared terminal constant, asserted by a test that
  fails if the two modules diverge again.
- **Severity:** scale-hardening. Same class as the lifecycle rules already
  recorded under EH-LC-01.

### EH-SGR-15 - Ingest fetcher sends a spoofed browser user-agent

- **Status:** Missing.
- **Gap found:** the authority ingest fetcher presents a spoofed Chrome
  user-agent and does not consult `robots.txt` or apply a per-host minimum
  interval. This is the clearest terms-of-use exposure in the ingest path and it
  sits badly against the repository rule that public legal data needs source,
  lineage and access-boundary checks.
- **Control required:** identifying user-agent
  (`CaseOps-AuthorityIngest/1.0 (+https://<domain>/crawler; contact <ops-email>)`),
  `robots.txt` fetched and honoured once per host per run, and a per-host minimum
  request interval.
- **Severity:** stop-ship before any expanded ingest run. Surfaced by
  `docs/OPEN_ITEM_RESOLUTIONS_2026-08-16.md` §9.

### EH-SGR-16 - Dead notification channels are user-selectable

- **Status:** Partially implemented (2026-11-22, branch
  `feat/sms-whatsapp-alerts`, not merged or deployed). The generic preference
  toggle no longer offers `sms`/`whatsapp` and refuses an opt-in through it
  (422); a verified-number flow (`notification_phone_contacts`), MSG91 and Meta
  adapters and per-channel consent now exist; the hearing dialog offers a phone
  channel only when the workspace enabled it and the provider is ready. Still
  open: no live provider result (DLT/Meta approvals and Secret Manager keys are
  owner-pending), MSG91 delivery reports are not consumed, and rule-driven
  channels stay in-app only.
- **Original status (2026-08-20):** Missing.
- **Gap found:** `SMS` and `WHATSAPP` are selectable notification channels with
  no way to reach a recipient - there is no verified phone number on `User` or
  `CompanyMembership`, and WhatsApp has no adapter. Selecting `sms` on a hearing
  produces reminder rows that can only ever reach `FAILED`, while the UI presents
  the choice as valid.
- **Control required:** remove both from every user-facing selector and mark them
  `roadmap` in the API response until a verified-phone slice and an adapter
  exist. Keep the enum members for forward compatibility.
- **Severity:** stop-ship for the hearing-reminder workflow (F-03): it is the
  product inviting a failure it cannot fulfil.

## 2026-08-20 Parallel-lane deploy control gap

### EH-DEPLOY-01 - A split alembic revision graph reaches the trunk unchecked

- **Status:** Partially implemented — control written and unit-proven in
  `fix/alembic-single-head-gate-20260820` (PR #284), **not yet merged**. It is
  not `Implemented` until it is on `main` and has demonstrably failed a real
  offending pull request.
- **Gap found:** two lanes each added a migration whose `down_revision` was
  `20260820_0002` — `20260821_0001` (calendar reconciliation, PR #282) and
  `20260821_0002` (IP cost items, PR #283). That is two alembic heads, and
  `alembic upgrade head` refuses to run with more than one, so the deploy fails
  at the migration step.
- **Why nothing caught it:** `scripts/migration_preflight.py` checked lock risk
  (UJ-67-EXC-01) and destructive downgrades (UJ-67-EXC-06) but never the shape
  of the revision graph. The `postgres-validation` job does run `alembic upgrade
  head`, yet **neither pull request's branch contains both migrations** — each
  holds only its own file — so neither branch can fail. The collision first
  appears on the trunk, after both have merged.
- **Why this is a fail-open control, not bad luck:** nothing about the two lanes
  was irregular. Any two parallel branches adding a migration from the same
  parent produce this, and the repository runs many concurrent lanes by design.
  The default outcome of ordinary work was a broken trunk.
- **A blind spot in the first version of this control, found in review.**
  Checking `len(heads) > 1` misses a cycle entirely. A graph that is *only* a
  cycle has **zero** heads, and — the harder case — a sound chain beside a
  disconnected cycle has **exactly one**, so neither "more than one head" nor
  "exactly one head" sees it. `MIGRATION-REVISION-CYCLE` therefore walks
  `down_revision` to a base independently of the head count, and a merge
  revision counts as grounded only when *every* parent is: one poisoned branch
  makes the merge unreachable.
- **Control required:** evaluate the revision graph over every migration present
  rather than only the changed one, so the pull-request merge commit — which is
  what CI builds — sees both files and fails before merge. Report the heads and
  their paths, and name the resolution (re-chain, or an explicit merge revision);
  a gate that only refuses gets deleted rather than satisfied.
- **Severity:** stop-ship for any release train carrying two concurrent
  migration lanes. Not stop-ship for a single-lane release.
- **Residual risk after PR #284:** the gate fires on the *second* lane's CI run
  after the first merges. It does not resolve an existing collision — #282 and
  #283 still need a re-chain or merge revision, whichever lands second. It also
  cannot see a migration that exists only in an unmerged sibling branch, which
  is correct: that is not yet a property of the trunk.
- **Verification:** with both lanes' real migration files present,
  `python scripts/migration_preflight.py validate` exits 1 and names both heads;
  with either alone, and on current `main`, it exits 0 reporting the single
  head. Unit coverage in
  `apps/api/tests/test_uj67_migration_preflight.py::TestRevisionGraphShape`
  (linear chain, the exact collision shape, merge-revision resolution, duplicate
  revision ids, and an assertion that the committed graph has one head).
- **Three real occurrences in two days, none caught by anything but a manual
  check.** The gap was recorded from a predicted collision. It has since
  happened three times for real, and the *predicted* failure mode was the least
  dangerous of them:
  1. **2026-08-20, two heads.** `20260821_0001` (calendar) and the IP-cost
     migration both chained from `20260820_0002`. Predicted; resolved by
     re-chaining.
  2. **2026-08-21, duplicate id.** PR #282 carried a *second* migration,
     `20260821_0002`, colliding with the IP-cost migration's id.
  3. **2026-08-21, duplicate id again.** PR #285 claimed `20260821_0003`,
     colliding with the same branch a second time.
  A duplicate id is worse than a split head and was the case nobody predicted.
  Two heads make `alembic upgrade head` refuse to run — loud, and it stops. A
  duplicate id makes alembic emit a warning and then resolve it silently,
  leaving one migration unreachable: no error, no failed deploy, columns that
  never appear.
  Demonstrated against the real files rather than a reconstruction: restoring
  the pre-renumber IP-cost migration beside `20260821_0003_ip_deadline_incident_lifecycle.py`
  makes `validate` exit 1 with `MIGRATION-DUPLICATE-REVISION` naming both files;
  removing it returns exit 0 and `single head 20260821_0003`.
  This raises the severity: the gap is not an occasional hazard of unusual
  scheduling, it is the ordinary outcome whenever two lanes touch migrations in
  the same week, and it recurs every time main moves.

## 2026-08-22 Step-up second-factor audit

### EH-SEC-01 - Step-up is conditional on MFA enrolment, and enrolment defaults to none

- **Status:** Partially implemented. The control exists, is correct once a
  tenant enables it, and five of the highest-consequence call sites are now
  unconditional. The remaining ~45 keep the conditional default.
- **Gap found:** `services/security.py::require_recent_step_up` requires a
  step-up only when the caller **already has MFA enrolled**, or when tenant
  policy mandates MFA:

  ```python
  should_require = require_if_mfa_enrolled and setting is not None and setting.status == "enrolled"
  ```

  `TenantSecurityPolicy.tenant_admin_mfa_required` and `all_users_mfa_required`
  both default to `False`, and a tenant with no policy row has no requirement at
  all. So for a new tenant the resolved rule is **"an actor with no MFA
  enrolment satisfies the second factor by not having one"** — the default
  posture, not an edge case.
- **Why this is not simply a bug:** the conditional shape is a deliberate
  progressive-adoption stance and it is right for most actions. A hard
  requirement everywhere would lock a tenant out of its own product before it
  has adopted MFA. The gap is not that the rule is conditional; it is that the
  conditional rule is applied *uniformly*, including to actions that are
  irreversible or that grant authority, where proceeding with no second factor
  is worse than refusing.
- **Closed here (unconditional via the new `require_step_up_always`):**
  | Purpose | Why it cannot be conditional |
  |---|---|
  | `data_operation_execution` | Authorises an export, purge or offboarding (closed earlier, PR #296) |
  | `retention_policy_activation` × 2 | Approving and activating a schedule authorises **every future purge** under it — upstream of the gate closed in #296, which is why leaving it conditional was an inconsistency |
  | `legal_hold_change` × 2 | Activating and, critically, **releasing** a hold lifts preservation and makes held evidence deletable |
- **Recorded, deliberately NOT changed here:** each of these is outside the
  records-governance lane, and hardening them has real lockout consequences
  that are a product decision rather than a defect fix. Listed by the strength
  of the case for making them unconditional:
  | Purpose | Sites | Consequence if performed without a second factor |
  |---|---|---|
  | `role_capability_change` | 1 | Privilege escalation from a compromised session |
  | `destructive_action` | 2 | Named as destructive |
  | `payment_activation_change` | 3 | Enables live payment capture |
  | `billing_export` | 13 | Bulk financial data egress |
  | `connector_credential_change` / `connector_disconnect` | 8 | Provider credential and integration control |
  | `record_access_change` | 1 | Alters who can see restricted records |
  | `platform_admin_access` | 1 | Cross-tenant administrative reach |
- **Severity:** not stop-ship on its own — a tenant that enables the MFA policy
  is protected on every one of these paths, and the product decision to allow
  progressive adoption is legitimate. It is a fail-open **default** on
  irreversible actions, which the hardening protocol counts as a gap whether or
  not a bug has been reported.
- **Decision needed from the product/security owner:** whether the
  `role_capability_change` and `destructive_action` purposes should join the
  unconditional set, accepting that a tenant with no MFA enrolment could not
  perform them at all.
- **A hollow test found and replaced:**
  `test_both_lifecycle_paths_demand_step_up` asserted
  `'require_recent_step_up' in inspect.getsource(...)`. A source-text grep
  cannot distinguish a conditional gate from an unconditional one, so it passed
  throughout the period the gate was open for un-enrolled actors. It now deletes
  the step-up row and asserts a real 403. Verified by falsification: restoring
  the conditional helper fails the new test and passed the old one.
- **Verification:** `verify-backend.sh` across the data-governance, retention,
  approval, review-contract and hold suites — 81 passed. Every test that had to
  change was green *because* of the hole, which is the clearest evidence that
  the hole was load-bearing.

### EH-SEC-02 - Step-up purposes are audit labels, not enforcement boundaries

- **Status:** Partially implemented. True for the five `require_step_up_always`
  sites, which match the purpose exactly. Not true for the ~45 sites on
  `require_recent_step_up`.
- **Gap found:** `require_recent_step_up` falls back to *any* purpose:

  ```python
  if recent_step_up_expires_at(session, context=context, purpose=purpose):
      return
  if purpose != "step_up" and recent_step_up_expires_at(session, context=context):
      return
  ```

  The second call passes no purpose, so it matches any unexpired step-up row.
  **Verified empirically**, not read off the source: a step-up completed for
  `matter_summary` satisfies a later requirement for `legal_hold_change`
  (`conditional=True`), while `require_step_up_always` refuses it
  (`always=False`).
- **Why it matters:** `STEP_UP_PURPOSES` reads as a set of separately-governed
  controls, and its own comment says purposes are named apart "so the two can be
  governed independently later". At enforcement time they are interchangeable
  for the whole TTL — `mfa_step_up_ttl_minutes`, default **15**. So one MFA
  prompt accepted for the mildest reason currently authorises the strongest one
  within that window, on every conditional site.
- **Not changed here, deliberately.** Removing the fallback re-prompts users on
  every distinct purpose within a working session, which has a real usability
  cost and reaches ~45 call sites outside the records-governance lane. That is a
  product decision. What is not acceptable is for the current behaviour to be
  true *by accident*, so it is now pinned by
  `apps/api/tests/test_step_up_purpose_semantics.py`, whose failure message says
  to update this entry deliberately rather than let code and ledger diverge.
- **Interaction with EH-SEC-01:** the five hardened sites gain a second property
  beyond unconditionality — a cross-purpose step-up cannot authorise them
  either. That was a consequence of matching the purpose exactly rather than a
  separately argued decision, and it is asserted so it cannot regress silently.
- **A related sharp edge, safe but undiagnosable:** `complete_step_up` records
  `purpose if purpose in STEP_UP_PURPOSES else "step_up"`. A typo in a caller's
  purpose string therefore produces a row labelled `step_up`, which
  `require_step_up_always` would never accept — the control would refuse
  *forever* rather than fail open. That is the safe direction, but the 403 says
  nothing about the cause. The test asserts every purpose used with the
  unconditional gate is registered.
- **Severity:** not stop-ship. It narrows, but does not remove, the value of a
  second factor, and the strongest actions are already exempt.
- **Decision needed from the product/security owner:** whether the conditional
  gate should stop accepting cross-purpose step-ups, accepting the extra prompts.

### Owner decisions on EH-SEC-01 and EH-SEC-02 — 2026-08-22

Both open questions were put to the repository owner and both were answered.
Recorded here because a security posture chosen deliberately and a security gap
left by accident look identical in the code six months later.

**EH-SEC-01 — do not extend the unconditional set.** Asked whether
`role_capability_change` and `destructive_action` should require a second factor
unconditionally. Answer: **no — avoid MFA.** The conditional,
progressive-adoption rule stands for those and for the rest of the ~45 sites.

**EH-SEC-02 — keep the cross-purpose fallback.** Asked whether the conditional
gate should stop accepting a step-up completed for a different purpose. Answer:
**no — no frequent prompts.** One step-up continues to satisfy any purpose for
the TTL.

Consequences, stated plainly so nobody has to re-derive them:

- On the ~45 conditional sites, an actor with **no MFA enrolment** has no second
  factor at all, and an actor with one enrolled needs only a single step-up per
  15-minute window to authorise anything. That is now a **chosen posture**, not
  an oversight. Tenants that want more can still set
  `TenantSecurityPolicy.all_users_mfa_required`, which is the intended lever.
- The five `require_step_up_always` sites are **out of scope of both answers**
  and keep their stronger behaviour. The questions asked whether to *extend*
  hardening to more purposes and whether to *remove* the fallback from the
  conditional gate; neither asked to weaken protection already shipped for
  irreversible acts, and reading them that way would silently reverse a merged,
  owner-accepted control (#296). Those five are: authorising an export/purge
  execution, approving and activating a retention schedule, and activating and
  releasing a legal hold.
- The practical cost of that exemption is **one extra MFA prompt per irreversible
  act** — releasing a hold or authorising a purge needs a step-up for that exact
  purpose. If the owner intends "no frequent prompts" to cover these five as
  well, say so and they revert to the conditional gate; this note exists so that
  is a decision rather than a discovery.

Status of both entries stays `Partially implemented`: the control is now
deliberately partial rather than accidentally so, and the tests pin which half
is which.

## EH-PROVIDER-2026-09-04 - Per-account paid-provider access and publication

- **Status:** Implementation candidate complete; exact-release verification
  pending.
- **PRD owners:** `J05`, `J08`, `J11`, `J14`, `M04`, `M08`, `M10`, `M14`,
  `IPLF-054`, and `IPLF-056B`.
- **Gap:** Provider readiness and global cost controls did not provide one
  atomic account-wide monthly limit across the paid-provider scope. A
  test-looking company slug also blocked authenticated human calls, while
  successful eCourts calls were not consistently provider-attributed in the
  tenant billing report.
- **Control:** `company_provider_spend_policies` stores explicit provider policy;
  when neither provider has an explicit policy, both share one INR 1,000 limit
  per calendar month per account. Unexpired reservations and settled usage for
  every provider in the effective scope are counted under the tenant lock
  before transport. `billing_usage_events` and tenant-visible attribution carry
  the provider key. The existing billing usage page publishes provider
  contribution, total budget use, limit, remaining amount, currency, unlimited
  state, and policy source.
- **Exceptions:** GBA Law Office and Pinelabs Pvt. Ltd. receive persisted active
  unlimited rows for Indian Kanoon and eCourts. Runtime name matching is not an
  entitlement boundary; production migration evidence must show two policy rows
  for each existing company ID.
- **Automation boundary:** The explicit no-paid-provider request marker wins in
  every runtime. Readiness and CaseOps-recorded balance reads make no external
  call. Scheduled polling excludes configured test tenants; pytest may use only
  an injected deterministic provider transport.
- **Fail-closed conditions:** missing credentials, licensing/terms, support
  scope, positive verified INR price, provider authentication, provider billing,
  monthly budget, or source-access checks block before or safely around the
  external request and do not create false spend.
- **Evidence:** `apps/api/tests/test_20260904_provider_spend.py`, provider cases
  in `test_case_tracking.py` and `test_indian_kanoon.py`, and
  `tests/e2e/provider-spend-forum-statute-2026-09-04.spec.ts`.
- **Residual risk:** Production provider account state can still be unavailable
  even when CaseOps configuration is valid. A live paid result is a separate
  authenticated human operational check, never an automated release test.

## EH-CATALOG-2026-09-04 - Court alias and Bare Act truthfulness

- **Status:** Partial product coverage, by design.
- **PRD owners:** `J02`, `J05`, `J06`, `M02`, `M05`, Legal Workspace S4,
  `MOD-TS-017`, and `IPLF-006B/006C`.
- **Implemented:** Manual and bulk matter entry share the active forum catalog
  and reviewed aliases. A capability- and step-up-protected platform registry
  manages alias type, source evidence, review state, activity, actor attribution,
  optimistic version, and audit history without code changes. Ambiguous import
  rows expose bounded canonical candidates with lineage. Delhi complex aliases
  are sourced and multi-district names require context. Act details show every
  catalogued section with source and trust state; unverified sections remain
  unavailable for legal selection.
- **Not claimed:** reviewed aliases for every All-India local spelling or
  verified official text for every catalogued provision. Those are controlled
  data operations with source and collision review, not parser or UI defaults.
- **Evidence:** `apps/api/tests/test_20260904_forum_alias_resolution.py`,
  `apps/api/tests/test_20260904_forum_alias_admin.py`,
  `apps/api/tests/test_20260903_bulk_matter_exact_court_forum.py`, statute page
  tests, `tests/e2e/provider-spend-forum-statute-2026-09-04.spec.ts`, and
  `tests/e2e/forum-alias-admin-2026-09-04.spec.ts`.

## EH-ARCH-2026-09-26 - Service import tangle and CodeQL triage

- **Status:** Open architecture debt; the code-scanning triage is closed.
- **Context:** The 2026-09-26 CodeQL review reported 96 open alerts on `main`
  (`dd07291e`). The security findings (clear-text logging of the scheduler
  invoker identity, a polynomial ReDoS in the Docker acceptance provider
  emulator, log injection of the authority search mode), every warning and the
  code-hygiene notes were fixed in code. Three small import cycles
  (`drafting`/`draft_compare`, `ip_patent_applications`/`ip_patent_priorities`,
  `production_safety`/`ip_domain_catalog`) were broken, and
  `redact_provider_error` is now imported from `core.redaction`. Each change
  kept the application at 908 routes with a byte-identical OpenAPI document.
- **Remaining tangle:** 29 service modules still form one strongly connected
  import component (82 internal edges measured with function-level imports
  included). It is held together by deliberate lazy back-edges, including
  `matter_access` -> `private_retrieval.propagate_private_projection_change`,
  `notification_delivery` -> `portal_ip`/`communications`, `shared_work` ->
  `calendar_sync`/`deadlines`/`hearing_reminders`, `ip_lifecycle` ->
  `ip_oppositions`/`private_retrieval`, and `deadlines` ->
  `ip_coverage_projection`. The CodeQL cyclic-import alerts on those edges were
  dismissed with this entry as the justification; they are not false positives.
- **Required design:** Decompose deliberately rather than per alert. Candidate
  seams are an access-change event boundary for private projection propagation,
  a notification delivery adapter registry, and lifecycle hooks for IP
  oppositions. Any registration-based inversion must fail closed when a hook is
  missing, especially for access and tombstone propagation, and be proven on
  PostgreSQL plus the dated browser journeys.
- **Other dismissals, with reasons:**
  - `branch_labels`/`depends_on` in ten applied Alembic revisions: false
    positives, because Alembic reads both through `getattr`.
  - Documentation-only `FK_INDEXES` in three applied revisions: won't fix,
    because applied migrations are not edited.
  - Three model re-exports in `db/models.py`: false positives, because the
    names are consumed through `caseops_api.db.models` and the imports register
    the tables on `Base.metadata`.
  - The `BaseException` forwarder in `core/startup.py`: won't fix, because it
    carries every warm-up failure from its daemon thread to the awaiting
    startup; narrowing it would hang readiness.
  - Two awaited-task statements inside `pytest.raises`: false positives,
    because awaiting the task re-raises its exception and is the assertion.

## 2026-09-27 Cloud Run service ownership

Recorded 2026-09-27 by the release-engineering session; the Codex-owned queue
and the ownership ledger are unchanged. The programme release verdict remains
**NO-GO**, unchanged from the September 14 checkpoint. Evidence came from
read-only `gcloud` describe, list and audit-log queries; no production service,
job or scheduler was changed.

### EH-DEPLOY-02 - A never-applied API manifest could replace the live two-container service

- **Status:** Partially implemented. The control is written and falsified on
  `fix/cloudrun-api-manifest-20260927` and is **not yet merged**. It becomes
  `Implemented` once it is on `main` with CI green; production needs no change
  because it never used the retired path.
- **Gap found:** `infra/cloudrun/api-service.yaml` disagreed with the live
  `caseops-api` on the command (`uv run uvicorn` against the image `CMD`),
  billing mode (`cpu-throttling: "false"` against request-based billing), the
  `clamav` sidecar, both TCP startup probes, startup CPU boost, the timeout
  (300 s against 120 s), `CASEOPS_ENV` (`cloud` against `production`) and every
  live-only environment value, including CORS, the embedding provider and the
  scanner host. `infra/cloudrun/deploy.ps1` still rendered it "for reference /
  manual inspection" and printed the directory. A `gcloud run services replace`
  of that output drops ClamAV; the replacement revision could not pass the
  required-scanner fence, and the next `scripts/deploy-prod.sh` would stop on
  the missing ClamAV container until EG-003 was repaired by hand.
- **Evidence that neither file was a live path:** all 472 `caseops-api`
  revisions (configuration generations 1-472, 2026-04-19 to 2026-09-27,
  contiguous, with no `DeleteRevision` in 400 days of admin audit logs) lack
  every manifest fingerprint: the `uv run` command, `cpu-throttling: "false"`,
  the execution-environment and secrets annotations, and `CASEOPS_API_PORT`,
  `CASEOPS_API_DOCS_ENABLED`, `CASEOPS_TESSERACT_COMMAND` and
  `CASEOPS_DOCUMENT_STORAGE_CACHE_PATH`. `deploy.ps1` stopped applying the
  manifest in PR #94 (2026-05-31). Its job and scheduler sections, each of
  which began with the document worker, never ran against production: the audit
  logs hold no entry for `caseops-document-worker` or its trigger. The same
  query shows `caseops-legal-update-sync` and `caseops-case-tracking-poll`
  created on 2026-05-31 by a manual `gcloud run jobs replace` of their job
  YAMLs; the first attempts at 17:33 UTC failed with `INVALID_ARGUMENT` (the
  manifest defects PR #94 fixed) and the 17:39 attempts succeeded. IPLF-001B
  made `infra/cloudrun/scheduler-inventory.json` the only scheduler and job
  owner on 2026-08-01.
- **Control:** both files were retired rather than aligned: a second full
  specification would need every live-only value copied into a file that
  nothing applies. `scripts/deploy-prod.sh` is the only writer of
  `caseops-api`. `apps/api/tests/test_cloudrun_service_ownership.py` fails on
  any checked-in Cloud Run `Service` manifest and on any `services replace` or
  `jobs replace` other than the live-export repair in
  `scripts/eg003-apply-clamav.sh`. `test_deploy_prod_hardening.py` pins the
  executed two-container command (image `CMD`, no billing, CPU-boost or
  environment-replacing flags, both probes, concurrency 1, minimum 4, maximum
  20, timeout 120 s) and proves that the release refuses a single-container
  service before routing and withholds certification when the sidecar
  disappears after routing. `test_scheduler_inventory.py` proves each job's
  invoker grant precedes its trigger and that a failed grant stops before any
  scheduler write. The fresh-project bootstrap in `docs/GCP_DEPLOY.md`
  section 6 previously created a single-container service that could not
  start: production settings reject it without `CASEOPS_AUTO_MIGRATE=false`,
  and with no scanner host the readiness fence refuses to serve. It also put
  the password-bearing database URL in a plain environment variable. It now
  creates the same two-container contract, declares
  request-based billing and startup CPU boost, and binds the database URL as a
  secret; the same test module compares it with the release command and loads
  its environment through the production validators. Each new test failed
  against a deliberately broken source before it was accepted. The
  data-governance map, the program manifest, its generated views and the
  retained Phase 0 reconciler now cite the real owners.
- **Severity:** control gap, not stop-ship. Only a manual replace could have
  used the manifest, and the canonical release never did.

### EH-DEPLOY-03 - The canonical API deploy inherits billing, CPU boost and most environment

- **Status:** Partially implemented. Declared billing and CPU boost, with the
  runtime readback below, are written and falsified on
  `fix/cloudrun-api-billing-boost-20260927` and are **not yet merged**. That
  part becomes `Implemented` once it is on `main` with CI green and a
  production release has passed the new readback. The live-only environment
  and the ClamAV image and resources are still inherited from the service.
- **Gap:** `scripts/deploy-prod.sh` sets the containers, probes, capacity and
  the environment and secrets it owns, but carries forward request-based
  billing, startup CPU boost, the ClamAV resources and every other environment
  value from the live service. Its readback checks the sidecar, the API probe,
  the ClamAV probe delay and period, the scanner requirement, startup
  independence and the service minimum. It does not check billing mode, CPU
  boost, concurrency, timeout or maximum instances, so drift made outside a
  release would persist unnoticed.
- **Control (billing, CPU boost and runtime readback):** the `caseops-api`
  deploy in `scripts/deploy-prod.sh` passes `--cpu-throttling` (request-based
  billing) and `--cpu-boost` with the other service-level flags, before the
  first `--container`. After routing, and before the QA bootstrap or
  prod-verify dispatch, the readback also fails closed on instance-based
  billing (a `cpu-throttling` annotation other than true), a startup CPU boost
  that is not true, concurrency other than 1, a timeout other than 120 s, a
  service or revision maximum other than 20, an API `command` or `args`
  override, and a ClamAV probe timeout or failure threshold other than 1 s and
  120. A missing `cpu-throttling` annotation passes, because request-based
  billing is Cloud Run's default and was the live state before the release
  declared it; gcloud's `True` and the service's `true` both pass.
- **Evidence (offline; no production API was called):** the installed gcloud
  568.0.0, the client version recorded on the live service, lists
  `--[no-]cpu-throttling` and `--[no-]cpu-boost` among the flags that must
  precede `--container`, and its GA parser hands every later argument to a
  container-only parser. With an empty gcloud configuration, a fake project
  and a dead loopback proxy, the script's exact 44-argument command passed
  parsing and container validation and stopped only at the missing
  credential; the same flags after `--container clamav`, or a misspelled
  `--cpu-bost`, were rejected as unrecognized arguments. Against a loopback
  fake of the Run API seeded from the read-only 2026-09-27 export, gcloud sent
  one `PUT` that differs from the current command's request only in
  `cpu-throttling` (absent to `True`), `startup-cpu-boost` (`true` to `True`)
  and the per-deploy nonce. The unchanged readback accepted that request, its
  lower-case and annotation-dropped forms and the live export itself. All 472
  retained revisions carry `startup-cpu-boost: 'true'` and none carries
  `cpu-throttling`.
- **Tests:** `test_deploy_prod_hardening.py` pins both flags in the service
  section of the executed command and adds one drift mode per new check. Each
  fails with exactly its own readback error and withholds the QA bootstrap and
  prod-verify; the live, gcloud and service spellings pass. All 16 source
  mutations were caught by an assertion in the test that claims them: either
  flag removed, the billing flag negated, both flags moved after
  `--container`, each readback check disabled, the billing check made
  presence-only, the boost comparison made case-sensitive and the override
  check narrowed to `command`.
- **Missing layer:** declare startup CPU boost and request-based billing in the
  release and read them back with concurrency, timeout and maximum instances
  (the control above, not yet merged; the revision minimum is still unread).
  Give the live-only environment a checked-in owner, or record why it has none.
  The data-governance change gate never watched the release script's
  environment declarations; it watched the unapplied manifest instead.
- **Stale references:** see EH-DEPLOY-04; the five unapplied job manifests and
  `document-worker-job.yaml` were retired on 2026-09-27.

### EH-DEPLOY-04 - Six unapplied job manifests disagreed with the jobs they described

- **Status:** Partially implemented. The control is written and falsified on
  `fix/cloudrun-job-manifests-20260927`, stacked on EH-DEPLOY-02, and is
  **not yet merged**. It becomes `Implemented` once it is on `main` with CI
  green; the migration-job contract first executes in the next release.
- **Gap found:** no tool applied `infra/cloudrun/activity-report-job.yaml`,
  `case-tracking-poll-job.yaml`, `ip-journal-watch-job.yaml`,
  `legal-update-sync-job.yaml`, `migrate-job.yaml` or
  `document-worker-job.yaml`, and each disagreed with production.
  - The four recurring-job files ran `uv run <entrypoint>`, which
    `scheduler_inventory.py validate` forbids, and pinned the auth secret to
    the unrendered `__AUTH_SECRET_VERSION__`. The live jobs equal their
    inventory `bootstrap` contracts on command, arguments, environment,
    secrets, identity, Cloud SQL, CPU, memory, retries and task timeout (read
    back on 2026-09-27).
  - `migrate-job.yaml` put the command and its arguments in one list, set a
    `workingDir`, put the Cloud SQL annotation on the job instead of its
    execution template and omitted `CASEOPS_AUTO_MIGRATE=false`. With
    `CASEOPS_ENV=cloud` the settings validator rejects the default
    `auto_migrate=true`, so alembic could not have started; the live job's
    environment passes the same validator. `deploy-prod.sh` updated only the
    image, the task timeout and four database timeouts, so the job's command,
    identity, secrets and database binding had no checked-in owner.
  - `document-worker-job.yaml` described a job that was never provisioned. It
    set no `CASEOPS_AUTH_SECRET`, which the validator requires in cloud, put
    the database URL in a plain environment placeholder and used `uv run`.
  - The QG-OPS-006 secret gate scanned only these YAML files. It never read
    the applied definitions: the inventory's bootstrap environment, which
    `scheduler_inventory.py` passes to `--set-env-vars` verbatim.
- **Evidence that none was a live path:** 400 days of admin audit logs hold 70
  Cloud Run job create, replace, deploy and delete events other than
  `gcloud run jobs update`; the oldest is the 2026-04-22 creation of the first
  job, `caseops-reminders-job`. `caseops-migrate-job` was created with
  `gcloud run jobs create` on 2026-04-23, `caseops-activity-report` with
  `gcloud run jobs deploy` on 2026-07-10 and `caseops-ip-journal-watch` with
  `gcloud run jobs create` on 2026-08-24. Only `caseops-legal-update-sync` and
  `caseops-case-tracking-poll` were created from these files, by the manual
  `gcloud run jobs replace` on 2026-05-31 recorded under EH-DEPLOY-02, and
  neither has been replaced since. No `caseops-document-worker` event exists.
- **Decision:** retire all six rather than regenerate them. The inventory is
  already each recurring job's declarative contract, applied and verified on
  every release. A generated YAML would be a second copy with no consumer, and
  its only use, a manual `jobs replace`, is forbidden because it bypasses the
  reconciler's invoker-before-trigger ordering. The migration job is not
  recurring and has no inventory contract to regenerate from.
- **Control:**
  - `scripts/deploy-prod.sh` step 2 declares the migration job's complete
    contract (created when missing, otherwise updated, with command,
    arguments, environment, secrets, identity, Cloud SQL, CPU, memory, retries
    and task timeout) and reads every field back before alembic runs. The
    readback names drifted fields and variables but never prints their
    values. The declared contract equals the live job read on 2026-09-27.
  - `apps/api/tests/test_deploy_prod_hardening.py` executes that readback
    against the live-shaped job, the whole-number CPU form and twelve drifts,
    including the retired manifest's command and its missing
    `CASEOPS_AUTO_MIGRATE`. Fake-`gcloud` releases prove the full converge
    command, the create path, and that drift stops the release before
    `jobs execute`.
  - `apps/api/tests/test_cloudrun_service_ownership.py` fails on any
    checked-in Cloud Run `Job` manifest.
  - `scripts/check_cloudrun_manifest_secrets.py` (QG-OPS-006) checks every
    inventory bootstrap contract. A secret-like name in `environment`, a name
    in both maps or a `secrets` value other than `<secret>:<version>` fails
    without echoing the value, and a target with no definitions still fails
    closed.
  - The data-governance map, its rendered view, the compiled projection, the
    program manifest, the settings error text, `docs/architecture.md` and
    `infra/cloudrun/README.md` cite the real owners. Each new test failed
    against a deliberately broken source before it was accepted.
- **2026-09-29 migration execution-bound correction:** the original readback
  accepted an execution template with `taskCount=8` and `parallelism=8`.
  Step 2 now declares `--tasks 1 --parallelism 1` on both create and update
  and checks both execution-template fields before `jobs execute`. Missing
  fields, changed task count, unset parallelism and concurrent migration tasks
  fail closed. The live-shaped fake includes these fields at the execution
  level, separately from the nested task specification; direct readback and
  fake-release tests cover each drift and both create/update rejection paths.
  Production verification remains pending; this correction changes no cloud
  resources and does not close the other EH-DEPLOY-04 items.
- **Open, not decided here:** production has never run the document worker,
  so its queue drains have no production consumer: stale document-job
  recovery, scheduled reprocessing, queued inbound-email attachments, stale
  court-sync recovery and tracked-case update summaries. Whether production
  needs a scheduled worker is a product decision that needs the production
  job and outbox backlog; a worker would be a `scheduler-inventory.json` entry.
- **Severity:** control gap, not stop-ship. Nothing applied the files; the
  release-owned migration job gains a checked-in, verified contract.
# EH-GBA-PROVIDERS-2026-09-30 - GBA provider end-to-end readiness

- **Status:** Partially implemented. Prevention code for unsafe eCourts exact
  search is locally tested but not merged/deployed; GBA data and provider-side
  evidence are still missing. Overall all-provider verdict: **NO-GO**.
- **Stop-ship for the requested claim:** GBA connector health reports case
  tracking degraded/failed. The latest five poll runs are partial; 535 eligible
  rows lack court code, and the latest run left 538 backlogged. The job exiting
  zero is not proof of a successful tenant refresh. External email remains
  disabled with four GBA intents blocked and no delivered evidence.
- **Control in progress:** Exact automatic eCourts case-number search rejects
  a missing code before adapter transport; service preflight avoids spend
  reservation, and scheduled selection leaves those rows visible as identity
  blocked/backlogged. Local regression inventory: provider refresh protocol,
  hearing matching, auto next-hearing sync and GBA PRD (63 passed on 2026-09-30).
- **Missing providers:** GBA Google and Microsoft user connections, SMS,
  WhatsApp, Pine Labs merchant activation and lawful IP-registry access are
  absent. Indian Kanoon, OpenAI and Voyage have configuration but no complete
  GBA outcome proof. API enablement, secrets, unlimited spend policy and an
  HTTP 200 are not meaningful-result evidence.
- **Decision:** User confirmed 18:00-20:00 Asia/Kolkata for all tenants,
  superseding the original GBA 16:00-18:00 requirement. No automated paid
  calls; GBA audit was enforced read-only. Full evidence and closure gates:
  `docs/audits/GBA_PROVIDER_READINESS_2026-09-30.md`.
- **Retained failed gate:** candidate `92eb79bf` passed 461 PostgreSQL tests
  but failed two of six selected Docker Playwright hearing tests (one passed,
  three local-inapplicable skips). BUG-012/014 remain open. The corrected
  browser journey is pending a fresh exact-image Docker run.
- **Second failed gate:** candidate `9369d6ae` completed all 461 PostgreSQL
  identities with 458 call passes and three specific-message failures; the
  harness withheld Playwright. The corrected code now passes those five
  selected PostgreSQL cases and 136 local hearing/provider tests. A full
  replacement Docker inventory and production proof are still pending.
## October 10 Public-Claims Boundary

Public-review attestation now requires release-owned native
23+16 public-page acceptance; missing config/native capture and wrapper failure
fail closed. Local implementation only, not a production GO. Dated audit:
bugfix-production-acceptance-and-security-2026-10-09.md.

The same bounded-claims audit includes shared homepage components/FAQ, GC rollup
and guide pack/recommendation statements. Twenty-five source cases pass after
seven reproduced claim failures. The visible browser checks include nondefault
drafting/FAQ states. Exact-release production proof and CI image-pull recovery
remain required; no public registry or IAM change is authorized by these tests.

October28 installer follow-up: uv0.13.4 already has clean120 roots, but its
separate0.103.14 verifier is affected. The current uv0.13.5 pin uses0.103.16
without replacing Requests/HTTPX roots; Linux image acceptance stays pending.

## October 29 web Node security replacement checkpoint

Partially implemented / NO-GO for QG-SEC-004/C23. The active shipping and CI Node 22 runtime is updated to 22.23.4 with its exact 116-root set. Canonical H/A/B commitments and the required fixture COPY, context and dirty-input closure are integrated and source-checked. The actual selected macOS arm64 executable passed version/default-store metadata and exact-source/owned-child closure. HTTPS/fetch handshakes, the shipping image and musl acceptance remain unverified. Historical 22.14 receipts, the scoped Host 24.15 binding and all 19 npm exceptions remain retained. Expanded 33-case real-runtime trust/notices coverage, canonical Next type generation and complete web compilation/coverage, impacted deployment and deadline regressions, fresh shipping-image/license/TLS evidence, and required CI/joined-release proof remain open. See [runtime repair and exact receipts](security/web-node-22.23.4-2026-10-29.md).


## October 29 exact-case planner-cost diagnosis and tenant-band candidate

The expected-failing diagnostic on clean 8e78eaef retained the actual same-case
index catalog: the six-column source-proof index is valid, ready, expression-free,
full and eligible, with standard text operator classes and ordering. Audit table
estimates remained -1 rows / 0 pages. All three actual profiles still failed at
162,400 relation / 163,000 provenance work versus the unchanged 820 bound. The
ordinary old index plus sort cost 8.20 at PlanRows=1; the separate sort-disabled
estimate chose the new covering index at 8.29. That estimate did not execute
the query or prove bounded work. No production planner setting is introduced.

The original run remains failed. Its source/runtime, known owned-container
absence and command closures are separate passed components. A separately
timed post-run strict paired output audit retained every one of the 33 full
cleanup records and passed in 0.1993 seconds; it does not repair the original
clock or acceptance. Hash-bound evidence is retained in the task cache under
pg05-index-catalog-diagnostic-06/actual-diagnostic-receipt.json.

Candidate six (subsequently failed as recorded below) used a full six-key lower tuple bound and an
upper bound on company before the ordered single-candidate limit. Together
they select only the trusted tenant without an equality whose stale estimate
collapses the row count; complete exact policy stays outside the barrier.
The two cross-dialect semantic cases now establish three real tenants, sort
them by database order, select the middle owner and reject both lower and
higher foreign audit candidates. Wrong successors, foreign import ownership,
prebuilt-statement freshness and independent direct/page/staged dates remain
required. The original 29 identities / 87 phases and all 820/228, two-body,
64 KiB, query-count and timeout limits remain unchanged. Verdict: Not fixed
until actual ordinary, adverse, generic and full same-source workflows pass.


## October 29 additive type-leading candidate (private, unverified)

The six-key tenant-band candidate also failed all ordinary, adverse and generic
profiles: 162,400 relation / 163,000 provenance work versus820. Its old company
index used derived company lower/upper conditions plus an Incremental Sort;
all 811 tenant audit rows were still inspected per candidate. The sort-disabled
estimate retained that incremental sort, so it did not establish a new-index
choice. The original failed run, all33closures and a separate strict paired
post-run audit remain preserved; no failure is reclassified as acceptance.

Actual catalogs also contain the legacy target_id index. A target-first rewrite
would therefore still permit a target-prefix incremental sort over foreign
same-target history. Candidate07 instead adds revision20261029_0002 with a
full type-leading (target_type,target_id,company_id,ip_docket_id,action,id) index.
Revision0001 and its company-leading index remain unchanged. The query uses
full lower and three-column prefix upper ROW bounds before its one-candidate
limit, then retains the complete exact policy outside. No production planner
setting, ANALYZE waiver, old-index removal or larger work limit is introduced.

The intended complete inventory is38cases/114phases: all original29 identities,
eight new cross-dialect migration cases and one PostgreSQL history-work case.
The new roundtrip starts at named0001, includes a real interrupted concurrent
build/recovery on PostgreSQL, and proves downgrade preserves the old index,
raw rows, catalog and revision. Current-head0002 health and conflicting-name
downgrade refusal remain distinct from that historical boundary.

The work case seeds25,728 foreign same-target audit rows across both tenant
sides, plus12,864 owned NULL-docket and12,864 NULL-target rows and type/source
neighbors. Positive and missing-owned-proof phases each retain every actual
default/adverse/generic plan, original820relation/proof/materialized limits,
64KiB SQL, two-body and query-count assertions. NULL SQL comparison behavior
and B-tree work must be observed; no nullable key is assumed safe by sorting.
The two existing dialect semantics cases additionally retain before/after
prefix neighbors, actual selected-candidate identities, independent direct/page/
staged dates, and NULL/missing source JSON controls. Any unreached later phase
remains unverified. Six separate419+30component windows report aggregate time
separately. Verdict remains Not fixed until those actual workflows pass.

#### C23 — scoped Web Node22 verification update (2026-10-29)

- **Status: Partially implemented; release remains NO-GO.** On source `de990e16e8087bec5026f870ee911ba620c10fd1` (tree `7d1137960b9e321ae66a8299a5f526e01a33bf1f`), the actual isolated Node `22.23.4` runtime passed the complete focused **33-case** web trust/public-notice component: **17 trust +16 notice cases**, exact file/suite/title equality, zero failures/skips/cancellations/todo. The configured HostTrustedForks initializer, two-worker bound and original test/TLS deadlines were retained.
- The component proved actual offline default HTTPS/fetch certificate and hostname controls, the exact upstream116-root policy with the compromised root absent, immutable notice attribution, paired source/output closure, all six owned process groups closed, and exact invocation-owned Vite temporary-cache restoration. Canonical elapsed time **43.72872s**; Root observed exit0 within the original300-second deadline. Charged source/runtime accounting: **19,233 entries /538,428,681B** (limits20,000/1GiB); output census **52 files /4,440,760B across both observations** (limits128/64MiB).
- Evidence: `web-node-security-20261029-01/source-draft-01/web-node22-verification-03/root-actual-exit-acceptance.json`, SHA256 `d9538589b49e48c242bc39b33b0db366ccfd5d80051ed04eb3c76b3ee0122f13`,1156B; canonical result SHA256 `5175b2e7394665ebf412f1cf6b4dc15740586dc430bc54275e6efb5c8ddfb482`,34414B. Original Web01 pool-shape wrapper failure and Web02 exact-cache wrapper failure remain retained separately; their33-case product passes do not replace those failed acceptance records.
- **Still open:** complete253-file coverage, canonical Next type generation plus full web TypeScript checking, impacted API/license/upload/deployment/deadline contracts, fresh shipping-image trust/TLS/security acceptance, and independent Android/iOS release acceptance. This scoped web pass does not establish an image, native build, store archive or overall release approval.


### 2026-10-29 — Source07 focused provenance result and fixture correction

The committed source07 `3b6130a5` passed the original PostgreSQL minimal-page case under default, adverse and actual generic prepared plans: date-query relation work 400 and attributable proof work 800 remained within the unchanged 820 bound; continuation work was 2/4. All five plans per profile, source/runtime stability, known container absence and all 33 owned process closures are retained. This is a scoped original-case pass, not complete release acceptance.

The independent stress case failed before history staging or query acceptance: its second fixed company bootstrap returned 409 instead of 200. Positive/missing-proof phases and their plans were unreached. Both new semantic dialect cases shared that fixture defect and remain unverified. The test-only actor helper now accepts the existing normal-API unique bootstrap for these three multi-actor cases while preserving original callers, cookie clearing, authentication, complete workspace configuration and acknowledgements. The iOS shell companion is regenerated to bind the current helper bytes. Neither correction changes product SQL, indexes, work bounds or the full 38-case/114-phase inventory. Replacement focused/full verification and both native platforms remain pending.

Evidence: `X/pg07-typed-prefix-verification-08/actual-focused-results.json` SHA256 `8ee4aa2920e85571d77ca733ca1197f1d00a6fa98f55c29df1c918039f77a20e`. The stress run and its separate audit01 stale-count refusal are preserved; audit02 reconciles all 34 actual contiguous dispatch/closure pairs under the original audit limits.


### 2026-10-29 — Source08 physical-work gap and reverse-prefix candidate09

Source08 `9505e0ea` completed the corrected stress case (99.090964s; one case, three passed phases, 16 marked HTTP requests), retaining all five plans for each default/adverse/generic profile in both positive and missing-proof phases. Positive Audit access used 1000 shared-hit blocks, while missing-proof access used 244302 despite zero returned/removed Audit rows. The original row-work checks passed (400/800 and 200/200 against 820); that pass does not establish bounded internal index work. Source/runtime/output and all 33 actual owned process groups closed cleanly.

Candidate09 is a minimal unverified reverse seek: one upper comparison over the five complete identity fields, all six index keys descending, LIMIT 1, no lower prefix and no ID sentinel; a source-NULL gate avoids an invalid comparison bound. Complete exact policy and ImportRow primary-key ownership remain outside that barrier. Existing wrong-successor policy denials stay covered, with selected wrong predecessors, lower/higher tenants, nullable histories and duplicate proof IDs added to the same cross-dialect cases. No model, migration or index changes are proposed.

The independent physical oracle counts inclusive Audit relation buffer accesses once, without multiplying counters by loops or charging bitmap children twice. Its fixed 201-seek contract is 16*201+64=3280 accesses: a conservative six-level descent plus metadata/VM, leaf/heap boundaries and slack per seek, with fixed overhead. It is a bounded-fixture contract, not a universal index-height guarantee or a value fitted to the failed measurement. The retained positive1000 baseline must pass and missing244302 baseline must fail. Original820/228 row-work, SQL/body/count/deadline bounds remain unchanged. All38caseIDs/114phases, migration journeys and native acceptance remain pending until actual complete replacement evidence.

Evidence: `X/pg08-fixture-verification-09/actual-stress-results.json` SHA256 `a148175da44fe66b83da264ebd3d943aaf3abadd579ef9fa13d63476a82f0bcc`. Successful fixture teardown normally drops the case database; no cold volume reopening or retained-data claim was made.

### C23 — actual Node security companion contracts PASS (2026-10-29)

On clean source `9505e0eaf15b3ed3257a706c3c3d989d37ee39fb` / tree `355b7d6345eff621910acfef1c59cb905a5669f1`, the four complete API contract modules (`test_timeout_boundary_inventory.py`, `test_license_notice_image_contract_20261012.py`, `test_retained_results.py`, and `test_prod_verification_workflow.py`) passed all 106 expanded cases and 318 setup/call/teardown reports with zero failures, skips or xfails. Normal conftest and plugin autoload remained active under accepted Python 3.13.17 in Q APIvenv with actual current-R application origins and an owned empty source-authoritative pycache prefix.

The reviewed scheduled-readonly-job projection changes only its setup-node version22.14.0→22.23.4; its expected digest was corrected to9cb14295…. The earlier actual105P/1F run and its incomplete output/failed-phase accounting remain retained separately. Replacement controls consumed that actual failed report without reclassifying it, then the fresh complete run passed.

Observed exit0:18:12:56UTC, ≤60seconds after dispatch and within the unchanged300-second limit; canonical59.060792seconds. All7owned command groups closed. Source pair and complete typed output pair passed, including72regular files and10internal aliases retained without following. Both actual2235-origin /76,412,159-byte phase audits were charged. Global18404entries /564,857,625bytes remained below20000 /1GiB; original runtime18files /9,311,700pairedbytes and typed-output258entries /19,720,536pairedbytes remained below their unchanged limits.

Evidence: `/Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/web-node-security-20261029-01/source-draft-01/api-companion4-verification-04/actual-exit-acceptance.json` SHA256 `29c0e29309a84bf05e22338e88f9023c383c7115447d3cdddda3f803657afad9` (3827bytes); result `9fe77d4c…` and typed output audit `3f499392…` are pinned inside it. This is a scoped functional/source-contract PASS, with the installed-payload qualification retained. Full frontend coverage, canonical Next typegen/full web TypeScript, shipping-image trust/default HTTPS/fetch acceptance, Android/iOS native acceptance and store release remain OPEN.


### 2026-10-29 — Candidate09 Result-node failure and CASE-bound candidate10

Both source09 `e819b84d` focused runs failed their unchanged supplemental820 work assertion in all three retained positive profiles. The reverse typed IndexOnlyScan was actualBackward and bounded at the relation/physical layer (relation400; MIN600 and stress1000 buffer accesses). The separate source-NULL predicate introduced an attributable Result One-TimeFilter node, adding200 work and raising the complete proof count to1000. That node remains charged; no observer, assertion or bound is relaxed. Stress missing-owned-proof remained unreached. Both source/runtime/cleanup/known-absence checks and separate complete output audits passed (MIN33, stress34 actual command groups).

Candidate10 moves only that existing source-NULL condition into a CASE expression in the first upper-row value. Valid sources retain the identical five-field reverse bound. Missing sources produce a NULL first key, retaining the no-candidate contract without a separate constant WHERE filter. All complete outside-policy, ImportRow primary-key, date, predecessor/successor, foreign-tenant, nullable and duplicate-ID checks remain unchanged. The compile contract now pins the one CASE guard, exact NULL refusal and sole upper comparison. Original820/228 row-work,3280 physical-work,64KiB/two-body/query-count/deadline bounds and all38caseIDs/114phases are unchanged. Actual replacement focused/full and native verification remain unexecuted.

Evidence: `X/pg09-reverse-prefix-verification-10/actual-focused-failure.json` SHA256 `8684f1d0e327f75d4e1861af54e18af8b82915e74c1328046c29d34793d5b250`; fullplans `ab8c0094a546f517532c67e5bdc736b257259e495f19f508a438ecbca9cf3c37`. No unchanged retry or historical failure reclassification.

### C23 — canonical web type generation and complete TypeScript PASS (2026-10-29 UTC)

On clean source e819b84d6ceed9ef8c8e85ab72f47fba077d6285 / tree e80e68879205e3025fd23c330fcba1350284a2e9, actual Node22.23.4 completed canonical Next typegen and full web tsc --noEmit --incremental false --listFiles with both exit0. The unchanged strict web configuration included all593 web TypeScript sources and253 component test files; an independent source catalogue also counted253. The real compiler listed1652 physical source/type origins (25,221,794bytes), retained and hashed after execution. This establishes type compilation; full Vitest coverage remains OPEN.

The owned759-file byte-exact stage and actual selected source inputs reconciled before/after, generated writes stayed in stage .next and next-env.d.ts, complete typed output reconciled, and all8owned command groups closed. Canonical32.814423seconds; conservative recorded outer exit0 at18:49:58UTC was within the original420-second budget from18:48:10UTC. Global16151entries/747,515,833bytes and shared typed5056entries/80,468,497bytes stayed below original limits. No installation or R/SDK write occurred.

Evidence: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/web-node-security-20261029-01/source-draft-01/canonical-web-types-verification-02/root-actual-exit-acceptance.json SHA256 a411c25119b890ed867316183027e91918cf98bec56772d2a7300ff8933216c9 (2981bytes), binding result603151a6… and output auditb6a2d275…. The selected-runtime and post-execution origin qualifications remain explicit; shipping-image, complete source gates, full frontend coverage and Android/iOS native acceptance remain OPEN.


### 2026-10-29 — Complete attempted38 inventory: observer failure and capacity refusal

The complete frozen source7033 replacement attempted all six admitted components, with at most two active. Thirty cases executed:29passed and one compile-only observer failed;89passed/1failed phase reports account for90of114planned phases. The eight new0002migration cases and their24phases were unreached because Docker refused network creation after all predefined address pools were allocated. No database or pytest body began for that component; it is infrastructure-incomplete, not eight migration failures or a green prefix. Aggregate observed537s is separate from each unchanged419+30window. Every component completed source/runtime postflight and strict owned command/output closure.

The sole executed failure was test_five_stage_names_preserve_pg_materialization_acl_and_current_source: its raw substring count found13 occurrences, including repeated ip_materialized_proof_seek aliases, while the preceding actual typed graph still contained exactly six unique nested CTEs. The corrected oracle retains six, requiring six PostgreSQL TextClause MATERIALIZED prefixes and six rendered AS MATERIALIZED declarations; an alias-only decoy contributes three substrings but zero declarations. All stage, ACL/source, actor/tenant parameter, warm read, category/date, postcommit and count assertions remain unchanged. No production query, model, migration or limit changes are involved.

Source7033 actualfocused plans retain the repaired missing-proof physical work1045 versus prior244302, within fixed3280, and all original row-work bounds. Both dialect semantic cases passed within the attempted inventory. Exact-owned network capacity recovery is separately planned for seven receipt-bound closed networks; no broad prune, data-volume removal, foreign/live-network cleanup or unchanged replay is authorized by this observer correction. A fresh coherent complete38/114 run and native Android/iOS acceptance remain pending.

Evidence: `X/pg10-case-upper-verification-11/full38-unarmed/actual-attempt-results.json` SHA256 `7aa737576880b7e8f3e2d92bf14ad3976b156137b10db89b07e678b8a23fc285`; all original reports and unreached phases are retained.


### QA12: interrupted typed-index catalog fixture, 2026-10-29

The complete source-bound run on `4bc5c7dc` executed all 38 cases and all 114 setup/call/teardown reports: 37 cases passed and one failed (113 passed phases, one failed phase). The original failed result remains at `pg11-materialized-observer-verification-12/full38-unarmed/actual-attempt-results.json` (SHA256 `98e80df89a38f2cc90ba2eebab647239796eabdf6a54d328798db9f708c46c34`). All six source/runtime postflights, owned process groups, container absence checks and later complete output audits closed. The aggregate observed 497 seconds is separate from each original 419-second body plus 30-second cleanup bound.

The PostgreSQL typed-index roundtrip stopped while recording its deliberately canceled concurrent index build: the ordinary catalog helper correctly rejected `ix_audit_events_typed_source_proof_seek` as invalid/unready. The repair continuation, restart, downgrade and reupgrade in that failed case remain unverified. The historical intermediate catalog/individual flags were not persisted before that assertion; a new exact expected descriptor is prospective proof, not a historical observation.

The proposed fixture uses a separate interrupted-index catalog observer with one exact key, complete six-column PostgreSQL index definition and explicit flags `(false,false,true,false,false,false)`. The ordinary `schema_catalog(engine)` remains healthy-only. Every other index must remain healthy, the expected interrupted index must exist, and the complete intermediate catalog must equal the parent plus that one index. The real fixture first proves the default helper rejects its actual invalid index. All existing repair, full-health, identity, row preservation, downgrade and reupgrade assertions remain required.

Independent observer regressions cover the exact snapshot/default rejection and wrong name, definition, flags, a healthy target, a missing target, an extra invalid index and an invalid descriptor. Eight private source controls passed with zero database/network calls. The complete adjacent unit inventory is 13 cases (the original five real SQLite DDL cases plus eight observer controls); the affected migration inventory remains eight. Neither private controls nor a future scoped eight-case pass make the failed complete-38 run green. Full native Android/iOS build and device acceptance remain open.


### C23 — offline deployment loopback marker source repair

Verdict: **Inconclusive**; the complete affected deployment rehearsal and platform release acceptance remain pending. On clean source e58130f870bfe332a04d5c79099164cc490b9373, source review found that test_uvicorn_connection_close_is_advertised_and_body_completes sent its raw loopback GET without the required X-CaseOps-Automated-Test: no-paid-providers marker. This was a verification protocol deviation against an invocation-owned temporary ASGI application, not evidence of a product or billable provider request. No actual HTTP constructor was dispatched during this source preparation.

The narrow candidate adds the marker to the existing request literal, so every existing retry carries it, and makes that actual temporary ASGI app assert the received header before responding. Method, Host, Connection behavior, exact caseops-ok body, readiness/read/cleanup deadlines and the complete 102 base-function inventory are preserved. AST comparison proves the other101 test functions and all other module statements unchanged. Six offline controls passed, including the exact request, the synthetic app marked response, and missing/wrong marker refusal before any response. These controls do not replace the complete offline rehearsal. The first malformed inline Python control invocation failed at syntax parsing before controls and remains retained separately.

Evidence: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/web-node-security-20261029-01/source-draft-01/offline-deploy-marker-proposal-01/source-controls-result-02.json SHA256 6e272f8b178e3becbfb42cfe3bd957493c195da08be949f4900514283fc84ca3 (1331bytes); writer-preflight.json SHA256972d0f654367f3fdcbdfa582ee68619cfa7a13387cd4fec902f0456b5eb8ab1c. Original failed pure invocation is in source-proposal.json SHA256242decbb79dc7d7d8f82c819ac3dd9c5532b09bc04e40172c15c53db643956ef. Full frontend coverage, deployment/upload/image gates and Android/iOS native/store acceptance remain open.


### C23 — complete253-file frontend coverage PASS on published source

Clean published source e7dc77ab6275713b3a7d74c2de63079ec1e5b7d6 / tree8ea9733519deda2eaa7c8170079edc2c25566cf5 completed the actual full253-file frontend coverage gate with all2057 collected and executed cases passed, zero failed/skipped/todo, and exact collection-to-body identities. The configured HostTrustedForks pool, maxWorkers2 and15000ms test timeout remained active. Real Node22.23.4 and the prior accepted native PowerShell7.6.9/OpenSSL3.2.1 paths were rechecked, including the actual nonzero PowerShell exit control. Coverage passed the unchanged34/32/25 floors: lines66.65%, statements63.35%, branches58.01% (functions49.29%, without an added function floor).

The credential-free1008-file stage transferred verified held buffers through exclusive writes. Five public script/data dependencies were added after the retained first run exposed2050passed/2missing-source failures/5unreached suite cases; every original253 test source and assertion stayed unchanged. That failed run remains failed. Source/runtime and installed305manifest identities reconciled before/after, complete output paired, exact Vite cache restored, and every owned process group closed. Global17484entries/701022559bytes remained below original20k/1GiB. Canonical243.7927seconds; Root observed actual exit0 at21:09:02UTC after21:04:21UTC start, within original900seconds. The child could not poll the parent-owned process namespace and reported that limitation without retry; the final outer exit evidence is Root-owned.

Evidence: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/web-node-security-20261029-01/source-draft-01/full-frontend-coverage-02/root-actual-exit-acceptance.json SHA25654aacfeb98e10c0bf3c21844515654f178541adc4246e5ca651115b03f41c214 (5120bytes), result2e9d520b4c90332b1d8f88dadae8d3bf156b9b82a2750b50ca5f87ed7e98884d, coverage1138723d0ccc817e429fb93981fdde9129e2b3f7d44db4f8fc8a64b3f610377a. This is complete scoped frontend acceptance on those selected sources/runtime inputs; current API lint, whole deployment rehearsal, shipping-image HTTPS/fetch and Android/iOS native/store acceptance remain separate open gates.


### QA14 — current CI lint repair and scoped verification, 2026-10-30

The published e7dc77ab source's API ruff job 123723579134 failed with 25 findings: 21 overlong lines and four import-order findings across five test files. The complete original CI log and the independently reproduced local 25-finding result remain retained. The repair only orders those imports and wraps the named lines. Adjacent literal concatenation preserves the exact loopback GET, TypeScript fixture input and 4429-byte provenance catalog SQL (SHA256 bb0c67e810178605398fd5df78caed49170fdbb5aee8b26a4bef1cffb15ffc24). Pure Python AST comparison proves every non-import statement, decorator, test and literal unchanged; the complete imported-name/alias footprint is identical. Actual pinned Ruff0.13.0 full src/tests check now exits0 with zero findings; no lint exclusion, line-length change or assertion relaxation was introduced. Full replacement CI remains required for the next published revision.

The source-identical9595 scoped migration replacement passed all21 cases/63 phases: the complete13-case catalog module and8-case migration component. Its actual PostgreSQL intermediate catalog preserves11330 parent objects and observes exactly the typed index's interrupted flags false,false,true,false,false,false, followed by healthy true,true,true,false,false,false. The actual default catalog refusal, repair, restart, downgrade and re-upgrade ran. Receipt pg13-api21-source-rebind-14/actual-scoped21-results.json SHA2569b36c681bc69e8a5a7712c25d9c21cc287f2f0cc90051d4bbe7384ebec53d613. The earlier full38 run remains37passed/1failed; this scoped pass does not relabel that whole run.

Independent current-e7dc Linux CI passes the entire139-case licence coverage module plus host and pruned-musl policy, and the five native Cloud Build upload-context tests with actual gcloud568.0.0 and seven scratch Docker exports. Exact44-member upload artifact SHA25634e31f00b6857e2b63c59964ae8c39f110c5543447333aebd363b3d80358392a was retained and independently reconciled. The synthetic context bytes do not prove shipped notice bytes, and these context tests do not include Docker filesystem headroom receipts. They do not establish Mac SDK, shipping-image or device acceptance. Local SDK591 acquisition was unnecessary and was not performed.

The new API formatting proof is retained at /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ruff-e7dc-source-formatting-01/actual-ast-equivalence.json; complete original CI log at web-node-security-20261029-01/source-draft-01/ci-api-ruff-inspection-01/complete-job-log.json SHA25622ffd9fdf9166b9169445e184137616e0f344b394290cc6c1f3613b84c65c0d4. Native source advancement has identified live checkout-bound API/gateway readers; no checkout mutation may race those readers. Final measured source, deployment rehearsal, current shipping images and actual Android/iOS binaries with83cases/249phases perOS remain open.


### QA15 — PostgreSQL artifact contract repair and complete deployment rehearsal, 2026-10-30

Published b1148a4b372f72c3719fa16b9a37c0d4dc2f00a8 failed API shard5 job123741319289 at the workflow artifact-path assertion in test_postgres_sharding.py. Complete XML and journal reconcile all1594 collected identities:1506passed,1failed,87explicit PostgreSQL-URL skips,4695phase reports and terminal exit1. Checkout merge f76be27728456322400b355a79033115310882f0 has the same a5b44c93dee2381d292de1a0870246d2885e31d9 tree as b114. This original failed shard remains failed. The workflow correctly retains its per-shard query-plan directory; the independent test expected only the previous five paths. The repair appends that exact -query-plans/ directory to the six-path equality. The other13 test functions and all other module statements are AST-identical; every deadline, shard count, forbidden side effect and existing artifact assertion remains. Complete14-function/82-case module verification is pending.

The same ordinary Linux CI run completed the entire102-function/287-case deployment hardening module:287setup,287call and287teardown reports passed, zero failure/skip/xfail. Exact module identities and per-function counts match the independent static catalog, including the received no-paid loopback marker regression. This closes the ordinary complete deployment rehearsal on that source. It does not claim private pre-cleanup fixture-filesystem acceptance; the proposed private two-component287 diagnostic was never executed and is no longer needed. All87 PostgreSQL skips are accounted separately and do not become passes.

Evidence: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/web-node-security-20261029-01/source-draft-01/ci-api-shard5-inspection-01/exact-case-reconciliation.json SHA256a259b1a685bdc943513a23bb358e9b44edcd1f9291ff0063d43066b8abb253f2 (51672bytes); exact4-member artifact /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ci-b114-api-shard-5.zip SHA2560ace935875d23437cbb6ecdcfe1a3c3411a06e65b899f9254c4398a8097ada99 (2353752bytes). Source controls SHA2560da5990c2385e62cb3f029aa1e2006eae6d4146412c473e4baa080bce2222976. Full replacement CI, shipping images, final measured-source integration and Android/iOS native/store acceptance remain open.

### QA16 — current-head migration refusal oracle, 2026-10-30

Verdict: **Inconclusive** pending replacement execution. Published b1148a4b failed API shard8 job123741319193 with1000passed,1failed and261explicit skips. The sole failure expected the historical Matter restore guard when downgrading current head20261029_0002 to20261027_0007 on SQLite. The newer seek-index migration correctly refuses that non-immediate SQLite destination before DDL with `SQLite seek index downgrade requires exact immediate parent.` PostgreSQL reaches the historical Matter guard within its rollback transaction. No production migration or guard changes are needed.

The current-head test now pins reviewed head20261029_0002 and requires the exact dialect-specific refusal literal. The separate complete named0007→0008 journey and every retained-row, classification, full-catalog, artifact-hash, revision and serving-read assertion remain unchanged. Pure AST controls prove every other module statement and all other current-head statements unchanged. Full API Ruff0.13.0 passes. The complete affected inventory is4cases/12phases across SQLite and PostgreSQL; neither pure controls nor an eventual SQLite-only pass establish all4cases. Original failed CI and the initial incorrectly indexed pure AST control remain retained.

Evidence: /Users/sanjeevkumar/.cache/caseops-mobile/native-end-to-end-20261028-01/ci-api8-current-head-refusal-repair-01/source-controls.json SHA2560e1689f781ab2fd0b8a00986edaf33fb1f9227f196dc63fa12a787c2191ee6f4 (772bytes); complete original CI log web-node-security-20261029-01/source-draft-01/ci-api-shard8-inspection-01/full-job-log.json SHA256465528f7fbfbca3533e9b3b4a523f7476e4d093e819657d6ae0947e380932b17. All32 PostgreSQL CI shards passed on b1148a4b; the failed overall CI remains failed. Final shipping-image and independent83-case Android/iOS acceptance remain open.

### QA17 — focused replacement verification, 2026-10-30

Clean source f621ebfd885a4c8169fd00e0e863d02c0ff4e346/tree4c1dac3024b2570c316a4ab78ea4fcb93321ef62 passed the complete82-case PostgreSQL sharding contract module:82registration/body identities and246setup/call/teardown reports passed with no skipped or failed case. Canonical61.2268seconds; actual outer exit0 observed22:24:06UTC after22:22:59start, within300seconds. Full source/output pairs and all7owned groups closed;18254entries/563544216bytes stayed below20k/1GiB. Receipt web-node-security-20261029-01/source-draft-01/postgres-sharding82-verification-01/actual-outer-exit-acceptance.json SHA25625584bd43c922229bd1a575abf7d261039207932c6abc56349dd6feaf69afacc (1807bytes). A bootstrap placeholder refused before any controller/application execution and is retained separately.

The affected migration module collected all4dialect cases, then executed both complete SQLite journeys with6passed phases. The historical named0007→0008 journey and current-head refusal both passed; PostgreSQL2cases were deliberately not executed in this scoped component. Canonical75.2153seconds; actual exit0 observed22:26:06UTC after22:24:50start. Source/output pairs and every owned group closed;18255entries/755978717bytes stayed within original limits. Receipt web-node-security-20261029-01/source-draft-01/sqlite-current-head2-verification-01/actual-outer-exit-acceptance.json SHA25659b751436ededff0388c7c725ef8fcafbc4bbe6946fcde7ef4cfe803d47fa9bc (2442bytes). Disk results intentionally remain provisional until the independent output audit and actual outer exit; these acceptance receipts supply that closure. Full current4-case dialect acceptance, replacement CI and native83cases perOS remain pending.


### QA18 — mobile bundle and scoped installer advisory repair, 2026-10-31

Status: **Partially implemented; release NO-GO**. Scope J20/M22, US-MOB-01/03/04/08; final acceptance remains the independently bound Android and iOS83-case inventories, native builds and store gates. Current public head bcf881a8 completed68successful/2skipped CI checks, but newly affected build-tool dependencies invalidate older dependency acceptance for this scope.

The official glob14.0.2 package still embeds older matcher code in its minified default CJS/ESM bundles. The local14.0.2-caseops.1 artifact pins minimatch11.0.1 and its complete seven-library bundle closure; two independently rebuilt archives are byte-identical (SHA2566a1eb71056c3c6138d30c06c4c9e0877b4a9bf79ee66c684a9405c6c4442ae25), all other raw dist/types remain unchanged, and16 ordinary API/Expo-consumer tests passed. The freshly regenerated mobile lock contains543rows with only the intended glob/minimatch/path-scurry/new-matcher changes; ordinary clean npm ci passed. Physical inventory reconciles511packages plus31typed optional absences and every75local glob member payload. These are source/tooling proofs, not native app acceptance.

The isolated npm11.12.1 dependency-only artifact is SHA256fcfa9290ee0acca362be71768de3dcc591f6af00622270529e70fbb25b831052 (4,043,346bytes). Its own CLI source remains official;13dependency roots,10range fields and the previously accepted LF node-gyp launcher are explicit deltas. All2149regular members/149notice files are retained, all146logical package identities and42owned module markers are classified, and the fresh154-row/142-name physical+embedded advisory query returned no advisories. Real CLI version, full dependency health and offline install passed. No new exception or global npm mutation was used.

The portable helper accepts exact Node22.23.4/24.15.0 and has24passing Mac controls plus24 actual Linux22 controls (linux-marker04-exec-06/linux-result.json, SHA2561169bff6e100c4b61da4ec21837e348b8e9e7d310ff0404658139b67f3b19ce2); independent noexec refusal is retained separately. It transfers descriptor-verified kept archive bytes into a new owned runtime, admits regular USTAR entries only, verifies all2600prepared root-present objects twice with final reconciliation, and binds ordinary and nested npm/npx to the held marked entry and exact Node/CLI. POSIX executable-access denial refuses before any global fallback. The original18-control Mac receipt remains historical and its version-only nested result did not independently prove CLI identity. Windows CI must independently prove ACL handling, extraction, dependency health and fresh advisory results. This does not certify an instrumented V8 SourceGate replay, global toolchains or a shipping image.

Appium driver dependency rebundles preserve exact UIAutomator2 8.7.3/XCUITest12.22.2 driver code and native payloads; their actual installed core/home graphs, advisories and server status remain separate required checks. Android/iOS current APK/Simulator builds, all device workflows,16KiB emulator acceptance, physical camera/biometric checks and signed store artifacts remain open. Failed private harness/build attempts are retained with their original scopes; a source control or later scoped pass does not relabel them.

### QA19 — native build guard verification, 2026-11-01

Status: **Partially implemented; release NO-GO**. J20/M22. The exact empty-Maven fallback repair has422 passing tooling cases and20 actual pinned Groovy guard cases, with the original failures retained; see QA29 in the bug ledger. These checks do not certify an APK, Simulator app or device workflow.

Parent490da1cd completed68 successful CI checks and two explicit skips, including all13 API shards, all32 PostgreSQL shards and the Playwright app suite. The skips were staging deployment and post-Codex feedback; no staging deployment is inferred. The next published source needs fresh CI. Native acceptance remains independently83 cases/249 phases per platform, plus16KiB Android and physical/signing boundaries. Current shipping images, APK/Simulator artifacts, signed IPA/AAB, organization account verification and store submission remain open.


### Native release follow-up — scoped Files source admission (November 12, 2026)

Status: **Partially implemented; release NO-GO**. QA39 in `docs/STRICT_BUG_TASKLIST_2026-04-22.md` records the actual 40e20bff Android Files failure and the shared Android/iOS adapter repair. The adapters must preserve the current epoch's exact-query matter-read fence while admitting only the already acknowledged private download. Focused adapter/container-flow and real gateway denial regressions pass; complete fresh Android/iOS native suites, physical hardware requirements, current signed store artifacts and production verification remain open. CI success on 40e20bff is separate evidence (52 successful CI jobs plus the expected skipped staging deploy; all five mobile-source jobs and security/CodeQL successful). No native case or store submission is inferred from those gates.

### Native release follow-up — CI artifact timeout isolation (November 12, 2026)

Status: **Partially implemented; release NO-GO**. QA40 records a successful630b81dc browser execution/reconciliation followed by a stalled full-report upload and missing native artifact. Retain invocation-owned native evidence before the large report and bound both uploads without extending the job or weakening failure propagation. Exact artifact paths and all existing consumers remain mandatory. A fresh hosted run and actual downloaded artifact inspection are required; step-success metadata alone does not replace missing native/browser evidence or independently bound Android/iOS83-case acceptance.

### Native release follow-up — metadata fixture runtime readiness (November 12, 2026)

Status: **Inconclusive; release NO-GO**. QA41 retains the exact fc4c4201 hosted PowerShell-backed Vitest timeout and the unsuccessful Mac AST optimization experiment. An explicit dependency readiness step exercises only synthetic SDK operations before the unchanged real-source metadata tests. It supplies no cold-start performance, native app or store verdict. Complete replacement frontend coverage and hosted verification remain required; do not rerun the unchanged timing race and relabel its earlier failure as passed.


### November 12: Windows trust preparation remains an explicit release blocker

**Inconclusive; release NO-GO.** QA42 retains c30eb82a's Windows installed-audit setup timeout and unexecuted inventory. A separate fixed SDK readiness step prepares only Windows PowerShell5.1; it neither handles the GitHub command file nor relaxes the existing hardening/overall deadlines or security predicates. Fresh native Windows setup plus its complete installed graph/audit must pass. c30's full local web coverage/build and actual Android APK build do not provide native-suite, Windows or store acceptance.


### Native Queue input follow-up — 2026-11-12

J20/M22, US-MOB-01 through US-MOB-08: **Partially implemented**; release
**NO-GO**. Actual f4942cfd Android and iOS Simulator builds passed. The actual
f494 Android Queue/Privacy run completed both setups and teardowns with paired
sessions and passing postflight: Privacy passed completely, Queue failed at
its first task-detail transition. One current Privacy case is independently
reconciled; the whole suite remains failed. The ordinary native click had no
corresponding detail-read request. A separate, source-bound native diagnostic
found the exact task button fully visible and enabled; one documented Android
clickGesture opened its exact detail and produced one successful queue read.
This is measured input-path evidence, not proof of an original network cause.
The narrower idle-scope candidate alone still failed and is retained. A fresh
complete page/detail replay of the primary gesture passed, with normal logout,
session deletion and settings restoration. It has zero full-suite credit. No full-suite,
distribution-signing or store-submission completion is claimed. See
`docs/mobile/NATIVE_QUEUE_TOUCH_2026-11-12.md`.


## 2026-11-12 — exact native Matter reads and settled Queue input

J20/M22, US-MOB-01..08 and QUEUE-01/PRIVACY-01 remain **Partially implemented;
release NO-GO; bug verdict Inconclusive**. Both dbd2 actual QA builds and the
complete source gate passed. Its full Android QP attempt credits zero cases:
Queue failed a retained unclassified403 after Matter navigation; Privacy stopped
on the poisoned ledger. Source proves a missing exact owned drafts read, now
admitted in both registration validators with strict foreign/write refusals.
Candidate native replays preserve task/First-page input failures; one replay
proved exact task facts, and a separate gesture reached all25 first-page rows
before its collector failed. Settled-frame single primary input now covers the
four fixed Queue navigation controls and task rows, without retries or longer
bounds.70 JavaScript,30 controls and109 gateway cases pass. Replacement native
acceptance and both store submissions remain open. See
[dated evidence](mobile/NATIVE_QUEUE_WORK_READS_2026-11-12.md).

The subsequent expanded native05 replay passed both complete pages, all nine
filters, exact task facts/Matter identity and one owned drafts GET200, with
settings restoration, normal exact-member logout and session deletion. The
independent reconciliation retains the original rejection counter. This focused
dirty-harness proof earns zero full-case credit; complete replacement acceptance
and the release NO-GO remain unchanged.


### 2026-11-12 native Core rules setup

J20/M22 / US-MOB-01..08 remain Partially implemented, Inconclusive and release
NO-GO. The full c8dd iOS Core23 run had 8 passing cases, 14 failed phases and
8 unexecuted calls; all 23 sessions were closed. NATIVE-09 reached Add note, then
the missing policy GET blocked its editor. Exact read admission and synthetic
native consent setup now have focused actual Simulator proof; a complete
replacement run is still pending. See
[the dated evidence](mobile/NATIVE_CORE_CONDUCT_SETUP_2026-11-12.md).
The 300b CodeQL analyses and independent alert verdict pass without waiver;
main CI, remaining native inventories, signing and store submission are not
inferred from that result.


### 2026-11-12 Android-first packaging scope

J20/M22 remains Partially implemented / Inconclusive / NO-GO. Schema-v2 reviewed
store gates now bind the exact shipping platform, preserving all 14 common gates
and its own native acceptance; the other platform is independent. Complete
32-case executor contracts pass, with no actual distribution acceptance or
submission inferred. The LINK-05 qualification/build cycle remains open. See
[the platform gate record](mobile/STORE_PLATFORM_GATES_2026-11-12.md).


### 2026-11-12 replacement iOS Core and CI diagnostic evidence

J20/M22 / US-MOB-01..08 release remains Inconclusive / NO-GO. The separate full
iOS Core23 replacement now passes all 69 phases, postflight, native exit 0 and
all 23 unique session cleanups; the old failed run remains retained. See
[Core evidence](mobile/NATIVE_CORE_CONDUCT_SETUP_2026-11-12.md). The remaining
60 iOS cases are not inferred. Android's remaining native work and both store
submissions remain outstanding.

300b CI shard 9 crashed on SIGSEGV during a partial 60-second thread dump; its
127 selected cases include only 67 completed passes. The exact crash cause is
Inconclusive without a core backtrace. An equally timed Python-owned observer,
with fatal crash handling and all budgets/assertions intact, passed a physical
60-second qualification plus all 147 affected native Python/PG cases (441 phases,
native exit 0). See [diagnostic evidence](mobile/CI_THREAD_DIAGNOSTICS_2026-11-12.md).
New hosted CI is still required; no mobile/store case credit is granted by that
infrastructure replay.


### 2026-11-13 — native V1 fixture foundations (partial)

See [V1 fixture foundations](mobile/V1_FIXTURE_FOUNDATIONS_2026-11-13.md).
Explicit local rollout and nonbillable entitlement contracts are implemented;
actual PostgreSQL and remaining V1/CX native acceptance are unverified. NO-GO;
no store submission or native case credit.

### 2026-11-13 — diagnostic review follow-up

Hosted ea68f74b PostgreSQL shard 9 passed. CodeQL findings 845/846 required a
separate frame-release and thread-control-flow repair; complete 140 host
diagnostic/launcher cases passed. Fresh hosted alert verdicts are still pending.
See [diagnostic evidence](mobile/CI_THREAD_DIAGNOSTICS_2026-11-12.md). Native
platform completion and store submission remain unverified; release NO-GO.


### 2026-11-13 — V1 Calendar producer host integration (native acceptance pending)

J20/M22 US-MOB-01..08: normal MFA/private ACL bridge, typed three-family
Calendar catalogue and complete base-producer integration retain the original
request/write/deadline limits. Full V1 module:178/178 offline/real-loopback-TLS
checks; no native case credit. See
`docs/mobile/V1_CALENDAR_PRODUCER_INTEGRATION_2026-11-13.md`. Fresh governed
PostgreSQL fixture production, native V1/CX/QP inventories, reviewer readiness and
production store submission remain open. Release verdict:NO-GO.

### 2026-11-13 — API coverage shard 13 cleanup-double regression

The hosted shard failed two offline journal tests because their database
double omitted the canonical post-DROP absence read. The complete original
25-case module reproduced both failures; the complete replacement passes
27 cases, including retained-database and lost-observation refusal controls.
Canonical fixture behavior is unchanged. Verdict: Partially fixed; fresh
full hosted CI remains required. See [journal evidence](mobile/CI_DATABASE_JOURNAL_2026-11-13.md).

## 2026-11-13 — native stored-session recovery and private Play qualification

J20/M22, US-MOB-01/02/08 remain **Partially implemented; Inconclusive; NO-GO**.
An actual iOS Files setup stopped after compatibility 200 / native refresh 403 /
logout 204 and left an idle compatibility panel. One bounded public recheck after
acknowledged authentication rejection now allows fresh secure sign-in; it never
replays the rotating token and preserves cleanup, unknown-outcome and policy
denials. The complete mobile suite passed 690 cases and type-checking passed;
rebuilt native acceptance remains pending. Google Play version2 is available only
to the owner on the internal test track, unreviewed and not publicly launched.
See [dated evidence and limits](mobile/NATIVE_SESSION_RECOVERY_2026-11-13.md).

## 2026-11-13 — Android public compatibility auth proof

J20/M22, US-MOB-01/02 and NATIVE-01 remain **Partially implemented; Inconclusive;
NO-GO**. The rebuilt Android app completed normal MFA/PKCE and native identity
checks, but its auth proof wrongly counted the credential-free compatibility GET
as prior authenticated success. The consumer now applies the existing exact-GET
public-policy exception;40 consumer/MFA/traffic checks passed, retaining every
negative guard. Fresh native acceptance remains pending. Binaries/backend stay
6fbcad12; this host-consumer revision is recorded separately, with no source
guard relaxed or older failed report upgraded. See [dated evidence](mobile/NATIVE_AUTH_PUBLIC_POLICY_PROOF_2026-11-13.md).


## 2026-11-13 — native MFA status viewport

J20/M22 / US-MOB-01..08 / Android NATIVE-13: **Partially implemented**,
bug **Partially fixed**, release **NO-GO**. The actual rebuilt Android Core run
retains 12 passed calls and 11 unexecuted calls after the MFA success status
was offscreen. Native fixed-control/frame observations revealed the exact
message after one upward scroll; the gateway acknowledged MFA and identity
reads with 200. The browser status now accompanies its connection action and
is its accessible description. The complete 35-case component suite and web
TypeScript passed; replacement native/production acceptance remains pending.
No native assertions, timeouts, MFA/PKCE or authorization rules were relaxed.
See [exact evidence and limits](mobile/NATIVE_MFA_STATUS_VIEWPORT_2026-11-13.md).


## 2026-11-14 — Android native receipt-search latency

J20/M22 / US-MOB-01/02/08 / QUEUE-01 and PRIVACY-01 remain **Partially
implemented; Inconclusive; NO-GO**. Both source5 Android QP call bodies passed,
but the original time window interrupted final cleanup; no full QP credit.
A real native comparison found three unnecessary upward searches while reading
ordered receipt fields (11.457seconds versus3.695seconds with downward search).
The narrow harness correction preserves every receipt value, negative guard,
request count, gesture limit and deadline. Two red regressions became green
in the complete77-case module; fresh full native and source gates remain open.
See [retained evidence and limits](mobile/ANDROID_RECEIPT_SEARCH_LATENCY_2026-11-14.md).


## 2026-11-14 — CI observability audit contract reconciliation

Status: Partially implemented. Release verdict: NO-GO pending complete native execution and remaining CI.

CI run 43535689936, API coverage shard 13/13 (job 132264142381), exposed the older FastEmbed workflow source assertion still requiring the base-only sync command. The security workflow intentionally installs `--extra observability` so the strict physical installed-metadata audit includes the optional telemetry packages. Reproduced against frozen revision 723552ba: 13 passed, one failed in `test_fastembed_pillow_rebuild_20261021.py`; updated only the expected exact sync command. All existing `uv pip check`, strict OSV, installed-site-package and no-ignore/no-fix guards remain intact.

Verification: complete FastEmbed module plus the unchanged explicit hearing-channel module: 48 passed, zero skips/errors (33.40 seconds), retained JUnit `/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/ci723-contract-green-01.xml`. The second module independently verifies the backend's empty-channel contract; this is not a native or deployed-production acceptance claim. Native builds and executions remain bound to the separate clean 723552ba checkout; this test/document-only follow-up does not alter application, dependency, gateway, build or native harness bytes. Current native acceptance is still incomplete; no historical case credit is transferred.


## 2026-11-14 — Native V1 raw matter DTO boundary

Bug verdict: Partially fixed; native verification remains incomplete. The actual source-723552ba V1 producer created its 26 contracts, eight matter parents, three IP families, scoped grants and three confirmed deadlines, then refused its external fixture projection because raw MatterRecord omits the invented `is_disposed` and `restricted_access` keys. Retained failed run: `/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/v1-723552ba-android-producer-01/phases`; it is incomplete, with zero native credit, and must not be resumed or renamed into a passing aggregate. A separate marked member GET returned all three exact deadline rows; that read does not complete the failed phase.

Adjacent canonical viewer and inbox producers also assumed raw `is_disposed`. A shared strict boundary now validates actual company, UUID, lifecycle version, operational status and `is_active` before producing the internal `is_disposed: false` fixture field. Missing/unknown/closed/disposed status, missing/false activity, a foreign tenant or contradictory derived state remain rejected before any child write/worker. The external base plan must derive restriction from the acknowledged access response rather than MatterRecord. Raw API acknowledgements are not rewritten.

Verification: complete 178-case V1 JavaScript module and the independent Python inventory passed at `/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/v1-matter-record-contract-fix-01/`. Existing tests now exercise raw API-shaped matter responses without the derived key; the negative inbox journeys retain zero worker/child dispatch. The first focused attempt exposed an incomplete calendar composition double missing the actual lifecycle field (177 passed, one failed); the double now models the real required field, with original assertions and counts unchanged. Stronger fresh-profile API and native acceptance is still pending.


## 2026-11-14 — Actual Android control and read-admission observations

Partially implemented / Partially fixed / NO-GO. The installed19852a38 Android
build exposed selection state on a checkable parent and uppercase native
work-leave Alert buttons. Preserve those failed observations; the repaired
canonical functions passed the exact parent and Stay/Leave boundaries on that
installed build. The real Matter/privacy repository constructors independently
reproduce missing exact read admissions; no wildcard, IP-as-Matter or deletion
write route is added. The complete changed JavaScript module passes179/179,
including the additional parent-selection regression and negative dialog guards.
See [dated evidence and remaining gates](mobile/NATIVE_V1_SETUP_2026-11-14.md#2026-11-14--actual-android-control-and-read-admission-observations).
Full current-candidate native acceptance remains0/83 per platform; no earlier
native pass is transferred, and earlier unclassified network refusals stay
incomplete. Fresh full source gates and native builds/execution remain due.


## 2026-11-14 — Native host/container credential provenance

J20/M22 / US-MOB-01/02/08 remains Partially implemented / Partially fixed /
NO-GO. The immutable native viewer credential reference cannot simultaneously
name a host file and the gateway's direct-child mounted runtime file. A separate
optional runtime reference preserves original producer/native equality, requires
identical SHA and the admitted namespace, then retains all actual descriptor
ownership and content guards. Python48/48 and JavaScript181/181 regressions
pass after preserving both original red reports; mounted-runtime and full
native acceptance remain open. Exact drafts supporting reads are added through
actual repository-constructor tests; no additional native writes are granted.
The original unlogged route refusal remains Inconclusive. See
[dated evidence and remaining gates](mobile/NATIVE_V1_SETUP_2026-11-14.md#2026-11-14--host-and-mounted-credential-identity).


## 2026-11-14 — V1 authentication admission depends on unrelated Core seed

J20/M22 / US-MOB-01/02/08 remains Partially implemented / Partially fixed /
NO-GO. Both real public V1 member fixtures reproduce the complete Core validator's
`SEEDED_MATTER_ID_REQUIRED` after their shared authentication/isolation checks.
The V1 runner now selects an extracted, unchanged common authentication validator;
Core still retains every original seed/record check. The focused638-case run and
two actual public fixture contract replays pass, including eight negative guards.
Independent review found no blocking or major issue. Frozen gates and fresh full
native acceptance remain open. See
[dated evidence and limits](mobile/NATIVE_V1_SETUP_2026-11-14.md#2026-11-14--v1-member-authentication-and-core-seed-boundaries).


## 2026-11-14 — Gateway CI observations race handler completion

J20/M22 / US-MOB-01/02/08 remains Partially implemented / Partially fixed /
NO-GO. Hosted source6b44841b failed an unchanged traffic-class assertion after
reading the response before the ordinary gateway handler's final journal entry.
Two deterministic real-socket regressions reproduce the race and missing finite
completion timeout. The test now observes exact owned-handler completion within
the existing deadline and preserves payloads, markers, route checks and single
HTTP dispatch. The complete pinned-runtime module passes121/121; original CI,
red regressions and the ambient-Node failed run remain retained. Production
code and native execution inputs remain frozen separately. See
[dated evidence and limits](mobile/NATIVE_V1_SETUP_2026-11-14.md#2026-11-14--complete-owned-gateway-handler-observation-in-ci-tests).


## 2026-11-14 — V1 grant fixture server-clock validation

J20/M22 / US-MOB-01/02/08 remains Partially implemented / Inconclusive / NO-GO.
The source6721039b producer stopped after design access apply200 without its
exact exception. A read-only actual-panel replay proves its valid grant can be
rejected against the Mac clock, but does not establish the entire original
stop's root cause. Bind each grant check to its own canonical received server
Date, preserve all lineage/expiry/deadline guards and record only finite public
failure codes. Complete changed V1 coverage passes202/202 with actual marked
TLS, independent clocks, exact boundaries, malformed-header/no-replay and
secret/getter guards. Independent review found no blocking or major issue.
Fresh full gates and native acceptance remain open; both actual source6721039b
builds passed, but formal counts remain0/83 per platform. See
[dated evidence and limits](mobile/NATIVE_V1_SETUP_2026-11-14.md#2026-11-14--bind-v1-access-timestamps-to-the-actual-server-response-clock).

## 2026-11-14 — J20/M22 cursor retention and bounded native evidence

**Partially implemented / Partially fixed / NO-GO.** Repair the observed Sources
Page2/detail/Back reset while retaining only navigation cursor state, never old
reader results. Preserve authorization, inactive callbacks and all reset scopes.
Repair the independently measured Calendar/viewer harness assumptions and V1
journal-overflow cleanup. The two mandatory streams explicitly increase the
aggregate evidence budget to4,000events/2MiB, with original per-stream2,000entry
caps, unchanged30-minute acceptance deadline, fail-closed hashes/order and
bounded cleanup. [Dated proof and exact remaining gates](mobile/NATIVE_PAGINATION_EVIDENCE_2026-11-14.md)
retain the failed full Android run and all preparatory diagnostics separately.
Fresh candidate builds and complete independent83-case inventories remain due.

## 2026-11-14 — J20/M22 per-entry Sources ownership

**Partially implemented / Partially fixed / NO-GO.** Replace the single
company/type cursor host with independently keyed navigation-instance hosts
across retained tab stacks. A synchronous entry ID prevents same-index batched
replacement from adopting an old cursor. Actual app Sources JSX source tests
reproduce and cover nested/tab/replacement ownership, inactive-reader disposal,
late results and exact fresh authorization. See [dated remaining native gates](mobile/NATIVE_SOURCE_LIST_OWNERSHIP_2026-11-14.md).
No old build or native case credit transfers; both platforms still require the
final frozen source, actual artifacts and complete83-case native inventories.

## 2026-11-14 — Integrated PR/native gate ownership

**Partially implemented / Partially fixed / NO-GO.** Preserve concurrent PR612
Autofix commits and repair their exceptional cleanup-order regression. Restore
real navigation-module binding in whole-app reader fixtures; retain the failed
complete source reports. Explicit offline saturation fixtures preserve2000real
writes/API charges and final byte identity while avoiding redundant physical
flushes; production/native synchronization and original deadlines stay intact.
See [integration evidence and external/hardware prerequisites](mobile/NATIVE_RELEASE_INTEGRATION_2026-11-14.md).
Final frozen gates, both actual builds and all83native cases per platform remain
required. Play review and Apple organization review are external pending states,
not passed release or hardware gates.

## 2026-11-14 — Analysis completion is not a security-alert pass

**Partially implemented / Partially fixed / NO-GO.** Inventory the complete PR
check rollup as well as workflow runs. At82f94368 the53-job CI and five analysis
workflows succeeded, while the independent CodeQL alert check reported one high
filesystem-race alert and one uninitialized-local error. Preserve that failed
verdict and exact annotations; neither a successful analysis job nor a green
test module closes an alert.

The two test-fixture repairs retain strict pathname/descriptor ownership,
bounded reads, exclusive-create negatives and optional-distribution identity,
license and member-hash checks. Actual module results are78 Node passes and7
Python passes with zero failures/skips, including real pathname replacements
and missing-cohort/fallthrough regressions. Evidence and independent reviews:
`/Users/sanjeevkumar/.cache/caseops-mobile/native-release-20261111-ZzEIol4V/codeql-82f94368-repair-01/`.
Fresh analysis plus the alert verdict and the remaining native gates are still
pending; no exclusion, dismissal, source-identity relaxation or native-result
transfer is permitted.


### 2026-11-15 — J20/M22 production HTTPS qualification source repair

US-MOB-01/02/08; CX28-LINK-05. **Partially implemented / Inconclusive;
release NO-GO.** The common native runner admits local QA identities while its
signed HTTPS case needs the production identity; the final submission builder
previously required that native result before creating its qualification
artifact. The new explicitly non-submittable Android qualification entry keeps
all 14 shared prerequisites and all 15 final/promotion gates. A private, typed
case-only lease independently binds installed APK/source/version/signer, public
DAL, current OS verification/default resolver and exact cold/warm matter
readbacks. Metadata flags and package-forced intents grant no positive proof.
Normal disposable setup uses single acknowledged bootstrap/MFA/matter APIs, not
database or entitlement overrides. Canonical completed reports for all83/249
phases and V1's two verified streams/session absence are mandatory for unchanged
artifact promotion; failed Files journal close cannot publish a passed result.

The complete source snapshot now includes the extracted SDK parser and nine
qualification/support/policy inputs previously outside its explicit selection.
The original count1-vs11 source-closure failure and stale CI-tooling inventory
failure are retained; the new regression proves exact fingerprint, tracked
modification and untracked-index retention without increasing bounds. Pure
contract/negative tests are source verification, not native acceptance. Earlier
7247 builds and historical qualification artifacts receive zero new-source
credit. Fresh freeze/full CI and alert verdict, actual APK/Simulator builds,
all83 cases independently on each platform, hardware checks and store review
remain required. iOS HTTPS qualification is still unavailable pending
Orchestrum's Apple Team/provisioning/AASA; never substitute MU-ZERO.
See docs/mobile/NATIVE_HTTPS_QUALIFICATION_2026-11-15.md and the MacBook runbook.


### 2026-11-15 — J20/M22 normal HTTPS subject capability mismatch

US-MOB-01/02/08, CX28-LINK-05: **Partially fixed / Inconclusive; release NO-GO**.
The actual producer acknowledged bootstrap but an invented `matters:read` guard
stopped it before MFA; the normal API catalogue/current owner/read200 evidence
instead establishes `matters:create` and tenant/per-record read authorization.
Require actual creation capability both initially and on fresh identity; retain
the exact authorized status/tenant/matter readback, no entitlement changes and
no mutation retries. The complete original seven-case module with a real
create-only fixture reproduces6pass/1failure; the repair passes11/11, preserving
all seven original test bodies/titles and adding four refused identity/readback
cases. The repaired default production CLI then passed all9 marked normal-API
acknowledgements with a fresh subject, exact created-matter readback and exit0
(proof `production-subject-02-actual-default-cli-pass.json`, SHA-256
`b6fac7e942469de05f7a6d68823fb446184f9436eb8c9bd20865cdffa90b15d1`).
The original incomplete subject01 was not replayed. Native authentication and
rendered QR remain unverified. Final source/security gates, native83/platform
and store evidence remain due; old14179 native/build proof cannot transfer.
See [contract and retained proof](mobile/NATIVE_HTTPS_QUALIFICATION_2026-11-15.md).

### 2026-11-15 — iOS HTTPS qualification boundary (isolated candidate)

J20/M22, US-MOB-01/02/08, CX28-LINK-05: **Partially implemented; Inconclusive; NO-GO**.
A separate iOS/platform-facade candidate implements typed declarations and
contract-only private-lease/physical-child ownership and finite cleanup interfaces.
Default real admission still refuses before child creation: actual installed-byte
attestation, real physical adapter, Orchestrum signing/profile and public AASA
remain unavailable. Synthetic providers cannot enter the native runner or create
actual qualification/promotion evidence. Android14/final15 and all83 IDs remain
unchanged. Focused22 iOS/23 Android/36 packaging contract tests passed; complete affected
replay is incomplete because two modules need this clone's uninstalled dependencies.
Full source/native verification remains required; no new native or store credit. See `docs/mobile/NATIVE_HTTPS_QUALIFICATION_2026-11-15.md`.


### 2026-11-15 — native WebDriver constructor isolation and host-tool HOLD

J20/M22, US-MOB-01/02/08: **Partially implemented / Partially fixed; release NO-GO**.
All six native WebDriver constructors now use the existing shared no-paid marker
on their own HTTP transport. Exact other option/capability/retry/deadline bytes,
83 native IDs/roles, Android14 and final15 gates are preserved. A real pinned
WebdriverIO/owned-loopback reproduction received no marker before the patch;
the corrected 30-case receive/error/lost-acknowledgement matrix passes, as does
the complete 469-case tooling module. These are transport/source proofs, not
new-source native acceptance. Earlier fixture refusals and socket-close evidence
remain retained; final committed source/full21/CI/native/hardware gates are due.

Separate host bundletool1.18.3 qualification is HOLD: the audit owner confirmed
Guava32.0.1-jre GHSA-xxph-c9ww-hj94/CVE-2026-102554 and jose4j0.9.5
GHSA-3677-xxcr-wjqv/CVE-2024-29371; protobuf-java3.22.3
GHSA-735f-pc8j-v9w8/CVE-2024-7254 is also primary-confirmed (<3.25.5 fixed).
The selected official3.25.9 input has registry/OSV0; the host-tool repair itself
has not passed closure/smoke.
The unshipped private host-tool repair is outside this repo; actual closure/smoke
are pending, without an app-vulnerability or distribution claim. See
[dated transport proof and immutable host-tool plan](mobile/NATIVE_WEBDRIVER_ISOLATION_2026-11-15.md).


### 2026-11-15 — native Files cancellation and bounded evidence

J20/M22, US-MOB-02/03/04/08, FILES-02/05: **Partially implemented;
Inconclusive; release NO-GO**. At source9d5c3124, actual Android Core23 passed
all69 phases with acknowledged owned-session cleanup. The following Files17
run retained3 passed calls,2 failed calls and12 unexecuted calls. Cancellation
did not return from the system picker; PDF upload was acknowledged200 and its
full-source read was200 at the gateway's500th retained row, with overflow true.
The failing range response/status/timing were not retained; later bounded logs
contained no rows. Capacity is a source-supported mechanism, not a measured
503 or PDF product-defect claim. Both acknowledged uploads remain unreplayed.

The isolated successor bounds positively identified DocumentsUI Back navigation
to four single acknowledged commands sharing the original15-second return
window; it stops on QA return, foreign package, lost acknowledgement or expiry.
All27 previous Android Files unit cases and9 new composition/negative cases
passed36/36. Android/iOS source-admission units passed49/49, retaining all43
old test methods and adding6 cases. These are harness/source proofs, not
replacement native acceptance. Expensive picker/staging preparation stays in
its retained setup phase. A fresh final Files epoch must precede the final
auth/control/export binding through a reviewed phase transition, preserving
the original500-row bound and all prior evidence. The original under100-row
entry fence is restored before privacy/session work; it does not guarantee
that every permitted starting count can complete the full suite. Shared Android/iOS source-admission diagnostics retain allowlisted
status/timing without private bodies, IDs, queries or mutation replay.

Host-only SDK repair separately passed exact-schema compilation, identical
private repacks, strict negative and all17 positive compatibility checks; it
grants no app/native/store credit. Fresh final source/CI/build acceptance and
complete83 cases per platform, physical checks and signing/promotion remain
required. See [dated evidence and boundaries](mobile/NATIVE_FILES_CANCEL_CAPACITY_2026-11-15.md).


### 2026-11-17 — PR624 Windows and production release verification

Release **NO-GO; Inconclusive** until the complete replacement gates finish.
The original Windows/native and exact-serving production failures remain
retained. PR624 repairs native child cancellation/closure, preserves original
per-test budgets, adds complete Windows coverage, reconciles the exact browser
runner inventory and prepares its stdlib-only metadata fixture. A Windows
process-initialization failure cannot certify a security refusal. UTF-8 source
reads must not depend on Windows locale. The complete295-case workflow replay
passes; this does not certify the remaining frontend, Docker or production
inventories. Owner-approved removal of exactly two old test preferences has
independent unchanged-sibling proof. Future IP18 cleanup is confined to the
current invocation's acknowledged preference. The projection scheduler remains
paused until exact-serving full QA and the guarded maintenance resume fences
pass. See [dated evidence](security/production-verification-2026-11-17.md).

### 2026-11-18 — PR624 current verification and standalone API isolation

J01/M01, J14/M13; FT001–002 and NFT001: **Partially implemented;
Inconclusive; release NO-GO**. Head9a89 has complete hosted CI and a complete
4202-test local Windows PostgreSQL pass. Its next desktop shard fails one
Admin navigation assertion; later desktop/mobile shards remain unverified.
Twenty-six controlled probes do not establish its historical cause. Preserve
that failed gate separately from any future current-workflow acceptance.
An independent actual-HTTP negative control proves the four standalone
app-spine API constructors lacked their own no-paid marker. The shared
constructor repair has two real-receiver unit passes, including failed and
explicitly retried reads. It does not explain the navigation timeout. Final
3200-case frontend coverage, complete Docker/CI, exact-serving full production
QA and guarded projection recovery remain required. See the
[dated evidence and release boundaries](security/production-verification-2026-11-17.md).

PR624's next b28 head is rejected by newly reviewed picomatch advisory data.
The private source backport and installer compatibility changes remain
**Partially implemented / Inconclusive / NO-GO** until complete final-head
source, installed-platform, frontend, Docker and CI gates pass. Preserve the
old failed runs and the unexplained local Admin failure. See the
[November18 source-bound security handoff](security/picomatch-security-2026-11-18.md).


## 2026-11-18 — PR624 pruned inventory and bounded matcher follow-up

Partially implemented / Inconclusive / NO-GO. Exact head92 source checks pass
871 cases with five declared POSIX skips; native frontend passes3203/313,
with the original stale-count wrapper refusal retained. The corrected actual
pruned musl licence audit covers127 identities/161 copies and native Sharp
pixels;151 offline regressions keep copied GPL and shared required paths
closed. Matcher startup retains inherited trust while matching keeps its
one-second bound. The successor restores unrelated native SDK identities
and rebinds canonical source bytes. Fresh final CI, full Docker, exact-serving
production QA and guarded projection recovery remain required. See the
[source-bound follow-up](security/dependency-release-followup-2026-11-18.md).

### November18 PR624: separate CodeQL verdict still NO-GO

Headcd13 passed full frontend3203/313 and Windows release harness871P/5
explicit POSIX skips, but alert879 exposes quadratic backslash removal and
note880 a duplicate unittest import. Retain the successful analysis jobs and
failed separate alert verdict. The isolated replacement has native original/
repaired controls and exact-output coverage; full current-head security,
source, Docker, production QA and guarded scheduler recovery remain pending.
See docs/security/dependency-release-followup-2026-11-18.md. No deployment,
projection resume, scanner exception or completed release is claimed.

### November18 PR624: public notice browser inventory correction

Partially implemented / NO-GO. Head6c09 has two source-bound public-content
failures: stale independent component/notice counts12/15, corrected to14/18
without weakening later licence byte, public download, keyboard or viewport
checks. Complete-file browser replay precedes the next expensive release
gate. Docker03 is interrupted after1577 PostgreSQL passes; partial native
evidence and strict owned cleanup are retained, not full acceptance. All
fresh final gates, production QA and guarded projection recovery remain open.
See docs/security/dependency-release-followup-2026-11-18.md.
### November18 PR624: stop-ship repeated-alternative regression

QG-SEC-001, Partially implemented / NO-GO. Independent review of25ab finds
an entered1s matcher hang for a pattern the pinned original already refused
safely. Restore the original repeated-character policy while covering
non-divisible repeated words; keep ordinary semantics and every original
deadline. Native security8+8 and producer12 development cases pass, but
installed dependency closure, complete fresh release gates, independent review
and deployed QA still gate release. Earlier Docker05/CI prefixes are retained,
not transferred. [Evidence and acceptance](security/matcher-overlap-2026-11-18.md).

## November18 - native collection resource ownership

**Partially implemented; NO-GO.** QG-REL-003/005/008: a passing local frontend
does not clear the same source's hosted native collection timeout. Preserve
the failed cb734abf run and all seven unexecuted cases. Use ordered projects
to keep the bounded source oracle exclusive, prove actual file/identity union
and native temporal separation, retain global coverage and every original
deadline, and replay complete current-head/platform gates before release.
The rejected inherited-glob development layout remains incomplete evidence.
See [bounded native inventory scheduling](security/frontend-inventory-scheduling-2026-11-18.md).


## November 19 — Teams initial-list creation race

**Partially fixed; production verification pending.** J14 / M13 / US-040 /
FT-059, FT-061, AI-TEAM-01. The unchanged page reproduces a lost newly created
row when initial-list invalidation coalesces an older request. Cancel that
read after creation acknowledgement, then refresh. Focused Windows56 and
compilation pass; complete release and forced-race desktop/phone production
proof remain required. Historical120s incident cause remains unknown. See
[the evidence and remaining gates](security/teams-initial-list-race-2026-11-19.md).


## November 19 - Registry shared-version settlement

**Partially fixed; release NO-GO.** J08/M08, IP UJ-07, BUG-012. Full
production44519464549 failed at Retire. A separate deterministic regression
proves the sibling-write window while the new workspace version is pending.
The initial shared write/read fence passes19 page cases; adjacent writers,
complete browser/release/production proof remain required. Preserve backend
409 and prohibit automatic write replay. See [evidence and remaining work](security/registry-link-settlement-2026-11-19.md).


## November 19 - Windows native TLS preparation

**Partially fixed; release NO-GO.** J14/M14. Retain the77ed OpenSSL5s
preparation timeout and the578b missing-native-executable CI failure.
The repository fixture now uses pinned Node22.23.4: original21 plus one
unsupported-target case pass, with real TLS checks and unchanged deadlines.
Independent cryptography parsing/signature/extension checks also pass.
Full input closure, replacement3249-case frontend/1704 affected API
inventories, current CI/Docker and production acceptance remain pending.
See [evidence and remaining gates](security/windows-native-tls-fixture-2026-11-19.md).

## November 21 — offline accessibility worker deadline

**Inconclusive; release NO-GO.** QG-REL-003/005/008, J14/M14,
PRA-09. Main `6260`'s Windows job `136777905480` retains 3,248 passes and
one native accessibility timeout at the unchanged five-second limit.
The terminal closed-page stack does not establish the underlying cause.
One coordinated diagnostic passed; it neither reproduces nor repairs the
failure. Draft PR629 adds passive operation timing without changing rules,
libraries, mode, retries or deadlines. Root-cause proof, complete replacement
coverage, green current-main CI, deployment, full production QA and guarded
projection recovery remain required. See
[the investigation](security/windows-offline-worker-a11y-2026-11-21.md).

The local replacement retained 3,242 passes and seven unreached App-inventory
checks after a separate 15-second discovery timeout. Native-library and
scheduling proofs passed; the whole release remains NO-GO. The follow-up
defers real application schema imports and adds native module-load guards
plus real validator proof. Complete replacement coverage now expects 3,256
cases in 316 files, with the same 792 browser metadata identities. All new
compile, CI, production and recovery evidence remains pending.

## November 23 - assisted official trade mark search and TMview pre-search (IPLF-052D)

**Partially implemented.** UJ-07/UJ-31, IP-REG-02/03, IP-CLR-02/03. Code,
migration `20261123_0001` (down_revision `20261122_0631`), governance
map/projection, OpenAPI types and tests merged in PR #641 (fa4ad2e4e; main CI
run 45322921246 passed). Released 2026-11-24: the pre-migration backup and
migrate job caseops-migrate-job-7cxzc applied `20261123_0001`; API revision
caseops-api-00533-88f and web revision caseops-web-00509-ksn serve 100%;
exact-release prod-verify dispatch 45332944119 passed; the private projection
cadence resumed through its guard after clean executions zcj6j (3 rebuilds)
and jxcrc (0). No prod-verify journey covers this page yet, so production
proof of the feature itself is limited to an unauthenticated probe: the
imports route answers 401 (a sibling unknown path answers 404) and the page
serves 200.

- **Implemented in code:** assisted IP India search links and entry steps; saved
  page upload with extension/content-type/signature checks, a 5 MB cap, the
  existing ClamAV path (fail-closed where scanning is required) and HTML read as
  untrusted visible text; review-first parsing; tenant-scoped lineage rows with
  composite company foreign keys and wall-aware reads; audit rows for import,
  link, staging and dismissal; linking through the canonical IPLF-051 registry
  writers and staging through the canonical portfolio import owner.
- **Review fixes (2026-11-24, PR #641):** matches and links are limited to
  IP India applications (`IN`/`IP India`), so a same-numbered foreign
  application is never offered, linked or allowed to block staging. Linking
  and staging now commit the registry link, match decision, snapshot or
  preview job together with the import's resolution while the import row stays
  locked; a failure leaves no registry evidence or orphan job. The downgrade
  takes an `ACCESS EXCLUSIVE` lock on PostgreSQL before its emptiness check, and
  a local PostgreSQL test proves an upload committed while the downgrade waits
  is kept (it is dropped without the lock). The page shows link controls for a
  staged page and reads older imports with Load more and the server total.
  Tests: `test_ip_official_search_20261123` (four new cases),
  `test_ip_official_search_migration_20261123`, `page.test.tsx` (two new cases).
- **Partially implemented:** the parser is validated only against synthetic
  pages shaped from IP India's published field labels. No real saved e-status,
  e-register or public-search page was available (the pages are CAPTCHA/OTP
  gated and were not automated), so real-page label coverage is unverified and
  the first real uploads should be reviewed field by field. The uploaded bytes
  are not retained; the lawyer keeps the saved file, and CaseOps keeps its
  SHA-256 and the values as published.
- **Missing by design:** automated IP India status, register or public search,
  and automated TMview querying. TMview's governing EUIPO legal notice opts out
  of bot and scraper use and forbids substantial extraction, the site runs bot
  defences, and EUIPO's sanctioned search API covers EU and WO marks only. There
  is therefore no feature flag or kill switch: no automated path exists. The
  TMview deep-link query parameters are taken from TMview's own route and are
  unverified against the live site; the entry steps repeat the values.

## November 22 — private resume guard bounded control-plane reads

### EH-DEPLOY-05 - The private resume guard's execution and log reads exceeded their per-call deadline

- **Status:** Implemented. The fix is on `main` (`8814ae924`, 2026-11-22),
  and the complete nightly CI `46099154141` on `3eeaa069` passed with it.
  The unmodified guard resumed `caseops-private-projection-maintenance-cadence`
  from the release workstation with no raised timeout for release
  `48ba32355` on 2026-11-28 (prod-verify `46089627420`, executions `-z6vnl`
  and `-qkmjq`, `result: pass`).
- **Gap found:** on 2026-11-08 the resume failed with "gcloud control-plane
  deadline exceeded". `_private_resume_evidence` listed executions with
  `gcloud run jobs executions list --sort-by=~metadata.creationTimestamp
  --limit=3`, which sorts client-side over the whole retained history (about
  2,100 executions, about 2m40s), and `_maintenance_execution` read the
  execution log without a time bound (gcloud's default one-day freshness,
  66 s). Both ran under `run_gcloud`'s fixed 60 s limit. That release resumed
  through a disclosed scratch copy with only the two limits raised to 300 s.
- **Fix:** the newest executions now come from one Cloud Run v2
  `executions.list` page (`pageSize=3`,
  `fields=executions(name,job,createTime),nextPageToken`), which the API
  documents as "sorted by creation time, descending". Later pages are never
  followed and a page longer than three rows is refused. Each row must carry
  the job's resource parent, the job name and a creation time. The existing
  checks are unchanged: two or three rows, the reviewed name pattern, no
  duplicates, strictly descending creation times, and the newest row equal to
  the job's `latestCreatedExecution`. The log filter now carries
  `timestamp>=` (execution start minus 5 minutes) and `timestamp<=`
  (completion plus 5 minutes) beside the execution-name label, with
  `--order=desc --limit=3`, and still requires exactly one record. A window
  that misses the record returns zero rows and refuses. The v2 request
  transport is shared with the quiesce drain; no timeout was raised.
- **Tests:** `apps/api/tests/test_private_projection_resume_guard.py` pins
  the exact v2 URL, page size, fields, bearer token and per-request timeout,
  the absence of any gcloud `executions list` or `--sort-by` call, newest-first
  selection with an unfollowed `nextPageToken`, and each log filter's exact
  window, clauses and limit. Twenty malformed-page cases refuse before any log
  read or resume: empty, one row, an extra row, out of order, oldest first,
  duplicate name or time, newest omitted, wrong job or parent, unprefixed or
  unreviewed name, missing or timezone-free creation time, non-object rows or
  pages, request failure, invalid JSON and an empty token. Records outside the
  window, or duplicated, also refuse. Every earlier refusal case still
  refuses. The new tests fail against `origin/main`'s script.
- **Live read-only proof (2026-11-22):** a scratch harness imported the
  worktree script and called `_private_resume_evidence` against
  `perfect-period-305406`/`asia-south1` for prod-verify `44919885553`
  (`1b6ba0f6`, serving `caseops-api-00529-bwf`), with an allowlist that
  refused any gcloud or gh command other than describe, list, view, log read
  or token print. No scheduler, job or other production resource was changed.
  The evidence passed twice: 123 s under parallel test load and 66 s quiet.
  The v2 page took 0.27-0.57 s, and each bounded log read took 4.9-12.7 s
  (every gcloud call here, including token print, takes 3-15 s). The v2 page
  and gcloud's sorted listing returned the same three names in the same order.
  2,012 executions are retained. The old reads did not reproduce the
  2026-11-08 slowness today: the sorted gcloud listing took 13 s and the
  unbounded log read 6.6 s. The fix removes the dependence on history size; it
  does not by itself establish the cause of the 2026-11-08 latency.
- **Adjacent, not changed:** `inspect_live(..., audit_attempts=True)` (the
  `audit` command) still lists executions with `--sort-by ... --limit=1`
  through gcloud and can hit the same client-side sort cost.

## November 22 — public Trade Marks Journal feed (IPLF-052C)

**Partially implemented.** UJ-33/UJ-21, IP-WATCH-01..05. Code, migration
`20261122_0001`, governance map/projection and tests land on branch
`feat/ip-india-journal-feed`; nothing is deployed or switched on. The feed runs
inside the existing `caseops-ip-journal-watch` job, so the job inventory, image
and schedule are unchanged; the platform kill switch
`CASEOPS_IP_JOURNAL_FEED_ENABLED` defaults off and is not in the job's checked-in
environment. Activation needs a reviewed inventory change that adds it (with
`CASEOPS_IP_WATCH_ENABLED`) to the job, a first production run observed against
the live public listing, and owner sign-off of the source-terms reading recorded
in the PR. Remaining hardening gaps: the parser is validated against journal
2287 only (two real PDFs, 1,319 entries, one flagged for review); a republished
PDF under the same listed file name is not re-fetched; profiles created after a
document was compared are not compared with it; an entry linked to the tenant's
own application is recorded without `application_id`. Trade mark e-status,
e-register and public search are CAPTCHA/OTP-gated and remain **Missing** by
design for automation.


## November 22 — simpler native sign-in

**Partially implemented; Inconclusive; release NO-GO.** J20/M22,
US-MOB-01/02/08. The user requests a single explicit Verify and continue
transaction in place of verification followed by repeated Connect consent.
Keep exact-session MFA, current account/workspace identity, PKCE, grant lifetime
and the final synchronous Open CaseOps gesture. Real built-client baseline
reproduced an unfocused 40px MFA field and a below-viewport button at 360×640.
The canonical native authorization POST cannot inherit generic 401 refresh
and bearer retry. Complete UI/client79 and real built-browser14 cases pass;
current native harness647 passes with two declared Windows-only skips. The old
production flow reproduces the exact typed403 and succeeds after its extra
manual connection step. The new flow is not yet deployed; actual native and
production acceptance remain pending. Existing Android version 3 went live November
17; Managed publishing now holds future updates. Historical private-only status
entries describe earlier dates. See [contract, evidence and remaining gates](mobile/NATIVE_LOGIN_SIMPLIFICATION_2026-11-22.md).


2026-12-08 Android store-toolchain follow-up: J20/M22, US-MOB-01/02/08 remain
**Partially implemented; Inconclusive; release NO-GO**. An isolated candidate
adds the exact offline release bundle purpose to the existing maintained SDK
lease and canonical protected store transport. It preserves all release gates,
signing admission, source/signer/version bindings, nine Node trust outputs and
the original work/cleanup ends. Complete component checks cover 72 Node and
42 protected-host Python cases; they do not establish an actual SDK build,
signed AAB, complete native acceptance or store submission. See
[scope, retained failures and remaining acceptance](mobile/ANDROID_STORE_PURPOSE_2026-12-08.md).

2026-12-08 CI follow-up: J20/M22, US-MOB-01/02/08 remain **Partially
implemented; Inconclusive; release NO-GO**. The actual PR761 Mobile failure
and separate 22-annotation CodeQL failure are retained. Repairs cover stale
owner-protocol fixtures, descriptor registration/cleanup failure paths and the
complete shared-host source-pin chain. All original caps, negative guards and
release gates stay required. A harmless actual store transport check passed
at its dated candidate; it provides no APK/AAB, native83 or submission credit.
Complete replacement gates, actual native builds/tests and store receipts are
still required.

## November 23 - Matter Documents OCR & Translate (EH-OCRT-01..04)

New paid-provider surface. Statuses are separate for what is in code and what is
deployed and verified.

Released 2026-11-24 in 609914f5a (PR #648 merge 1eeb75c04 plus docs PR #649),
with the providers off. PR CI run 45329312890 and main CI run 45373936726
passed. The pre-migration backup and migrate job caseops-migrate-job-jhh4v
applied `20261124_0001` (one new empty `matter_attachment_renditions` table).
API revision caseops-api-00534-477 and web revision caseops-web-00510-pff
serve 100%. Exact-release prod-verify dispatch 45388561841 passed, and the
private projection cadence resumed through its guard after clean executions
2hqxp (3 rebuilds) and sflpt (0). Both kill switches are off and no Sarvam or
Google Translation secret or setting is bound, so no provider call is possible.
No prod-verify journey covers OCR & Translate. Production proof of the surface
is an unauthenticated probe: `/api/matters/{id}/document-renditions` answers
401, and a sibling unknown path answers 404. The statuses below are unchanged
until the owner-run enablement in
`docs/runbooks/ocr-translation-enablement-2026-11-23.md` and a live call.

Enabled and live-verified 2026-11-26. Release 133f2f74d (PR #651 binding, merge
a430c593c, shipped with integration PR #661) is served by API revision
caseops-api-00537-77k, whose `CASEOPS_RELEASE_SHA` is 133f2f74d. A read-only
readback of both the `caseops-api` service and the
`caseops-document-processing` job showed `CASEOPS_SARVAM_DOCUMENT_AI_ENABLED=true`,
`CASEOPS_GOOGLE_TRANSLATION_ENABLED=true`,
`CASEOPS_GOOGLE_TRANSLATION_LOCATION=us-central1` and
`CASEOPS_SARVAM_API_KEY` bound to `caseops-sarvam-api-key:latest`.
Exact-release prod-verify 45804566044 passed. The owner then recorded the
`ocr_page`/`sarvam` and `translation_characters`/`google-translation` cost
profiles (actual, high confidence, source and evidence) and, signed in to a
real workspace, ran OCR & Translate on a fictional two-page Hindi rental
agreement with no text layer. Sarvam OCR read both pages (OCR version
`review_required`). Google `general/translation-llm` in `us-central1` produced a
complete English PDF; every clause, party, amount, date and term matched the
source. The `caseops-document-processing` cadence picked the work up within a
minute: executions f4jbx and 94655 (14:15 UTC) each completed one job, ldblp
(14:22) and wmwld (14:23) recorded failed jobs while the translation profile
carried a mistyped provider (`cost_not_verified`, no provider call), and k9xlv
(14:28) completed the translation after the provider was corrected. Not read
from production: the Sarvam job id in `provider_jobs_json`, the settled spend
rows and the `matter_attachment.*` audit events, because production database
reads are not available to the verifier.

### EH-OCRT-01 - Paid OCR/translation providers are fenced and fail closed

- **Status:** Partially implemented (2026-11-23, branch
  `feat/ocr-translation-20261123`, not merged or deployed). Sarvam
  (`api.sarvam.ai`) and Google Translation (`translate.googleapis.com`,
  `translation.googleapis.com`) are in `_PAID_PROVIDER_HOSTS`. Calls need the
  kill switch on (`CASEOPS_SARVAM_DOCUMENT_AI_ENABLED`,
  `CASEOPS_GOOGLE_TRANSLATION_ENABLED`, both default off), credentials, a
  verified actual cost profile (`ocr_page`/`sarvam`,
  `translation_characters`/`google-translation`) and a spend reservation in the
  shared provider budget (`sarvam`, `google-translation` added to
  `PROVIDER_KEYS`). Documents with `native_local_processing_only` are never sent.
  Tests prove each refusal makes no provider request
  (`apps/api/tests/test_document_renditions_20261123.py`).
- **Open:** since 2026-11-26 the binding is deployed and one live OCR and one
  live translation call succeeded (see the section note). The fence also held
  in production: translation stayed refused as `cost_not_verified` while the
  cost profile's provider did not match. Settled spend rows for the live run
  have not been read. Sarvam's per-page output schema is unpublished and
  parsed defensively; the live run read both pages without
  `provider_page_missing`. A
  tenant-level OCR/translation model allowlist (SEC-025 depth) is not in
  `tenant_ai_policy` yet; only the per-document on-device flag and global
  switches restrict it.

### EH-OCRT-02 - Provider work holds no transaction and resumes instead of re-paying

- **Status:** Partially implemented (same branch). Work runs as
  `matter_attachment_ocr`/`matter_attachment_translation` jobs on the existing
  claimed and fenced document queue, with no transaction open during provider
  I/O. Sarvam job ids and spend holds are committed before polling. A run that
  outlasts the lease queues a `resume` job that polls the saved ids. A
  translation request with an unknown outcome keeps its hold and is not
  re-sent automatically. The partial unique index `uq_matter_attachment_rendition_active`
  blocks duplicate open runs.
- **Proof (2026-11-24):** `apps/api/tests/test_document_renditions_20261123_postgres.py`
  passes on pgvector/pg17 (3 passed, 0 skipped): OCR then chained translation and
  a `resume` job both complete under the execution-protocol trigger, and the
  partial unique index rejects a second open run. A local browser run against
  PostgreSQL (providers off) showed a mixed PDF reaching `review_required` with
  the scanned page listed as unread, and a review that required a note and
  wrote `ocr_requested`, `ocr_completed` and `rendition_reviewed` audit events.
- **Open:** production cadence pickup of `resume` jobs is unverified. Pickup of
  ordinary OCR and translation jobs was seen in production on 2026-11-26
  (within one minute).

### EH-OCRT-03 - Derived legal text is versioned, reviewable and never presented as certified

- **Status:** Partially implemented (same branch).
  `matter_attachment_renditions` links every OCR/translation version to its
  company, matter and attachment, with page-level provenance, provider/model,
  requester and review status. Review is `documents:manage` only and audited.
  A version with unreadable pages needs a reviewer note. Generated PDFs use the
  existing storage namespace, private download headers and the storage quota.
- **Open:** derived text is deliberately not indexed for retrieval. Glossary
  control, in-place edit and a legal-term benchmark are missing, so no
  language pair may be called production-ready (PRD J16). Observed in the
  2026-11-26 live run: both OCR pages of a clean, printed sample were flagged
  for review, so every translated segment carried `source_needs_review`, and
  clause 4 was flagged `number_added` although the English adds no number. The
  page-level review reasons were not captured; tune the OCR review rule or the
  number check only after reading them.

### EH-OCRT-04 - Credentials and deploy wiring

- **Status:** Implemented (2026-11-26). `scripts/deploy-prod.sh` binds
  `caseops-sarvam-api-key` and the OCR/translation settings on `caseops-api`
  with service readback, and `infra/cloudrun/scheduler-inventory.json` binds
  them on the `caseops-document-processing` job contract (PR #651, merge
  a430c593c). A read-only preflight refuses any release before build or
  migration unless the secret has an enabled latest version. Covered by
  `tests/test_deploy_prod_hardening.py` (binding pins, preflight refusal,
  readback drift for secret, flag and location). Setup confirmed by read-only
  checks on 2026-11-24: an enabled secret version without a trailing newline,
  secret access for the runtime service account, `translate.googleapis.com`
  enabled and `roles/cloudtranslate.user` granted. The owner accepted
  `us-central1` (United States) translation processing on 2026-11-24. Runtime
  proof: release 133f2f74d carried the binding, the readback of service and
  job matched, prod-verify 45804566044 passed, and a live OCR call and a live
  translation call succeeded on 2026-11-26 (see the section note).
- **Caveat:** the Sarvam job id, settled spend rows and audit events of the
  live run were not read from production. The cost page's "Unit minor" field
  is parsed with `parseInt`: a leading currency sign fails with a server error
  naming `unit_amount_minor or unit_amount_bps`, and a decimal is silently cut
  to its whole part, so operators must enter whole paise and check the saved
  amount.


## November 24 - Research three-part answer (EH-RA-01..02)

### EH-RA-01 - Research answers run as in-process background work

- **Status:** Partially implemented. `POST /api/research/answers` returns 202
  and runs retrieval, the model call and verification in a FastAPI
  BackgroundTask, the same pattern as intelligent reviews. Production Cloud Run
  has `cpu-throttling=true`, so work after the response can be slowed. If the
  instance is recycled, a run cannot resume. A read settles any run still
  pending after 10 minutes as `failed/timed_out`, so the page never polls
  forever. Durable orchestration (Temporal) is not used. Measure completion
  time on the production provider before any claim of reliability.
  Deployed 2026-11-25 in `bce18d1d2` (API `caseops-api-00535-8qh`,
  prod-verify 45513817072 passed); no production completion time has been
  measured yet.
- **First production failure (2026-11-26):** this happened in prod-verify
  45856740774 on release e492d6472 (API `caseops-api-00538-7p7`).
  - Desktop: answer `6878684f` was answered in 44 s.
  - Phone: answer `bce768a9` started at 17:17:53Z and ended
    `failed/internal_error` at 17:18:57Z. PostgreSQL killed its connection
    mid-retrieval at the 60 s idle-in-transaction limit; the error is in
    `_build_sources`.
  - Why: the job's instance received only 5 of the 29 polls for that answer,
    and the rest went to three other instances. Under request-based billing
    and concurrency 1, the instance therefore had almost no CPU after the 202
    response.
  - Fix: PR #675 reads retrieval on an autocommit connection, so a starved
    job finishes slowly instead of failing. It does not give background work
    CPU. Until that is decided (instance-based billing, or a worker or durable
    workflow), a starved run can still reach the 10-minute `timed_out`
    settle.
  - Status stays Partially implemented.
- **2026-11-26 (BUG-003):** production logs confirmed the risk: polls spread
  over 4 instances, answer efea077b ran 9 minutes and crashed, typical answers
  took 50-105 s. Branch `fix/bugs6-jobs-20261126` moves research answers,
  intelligent reviews and async audit exports to a new `caseops-ai-jobs` Cloud
  Run job (woken on create, per-minute `caseops-ai-jobs-cadence` backstop,
  600 s task timeout, 240 s claim window). Claims are compare-and-set on
  every dialect, stale work settles by lease, and migration `20261126_0201`
  persists the requester's no-paid marker for the worker to restore. A
  structural test (`test_background_task_allowlist_20261126.py`) rejects any
  new non-trivial `BackgroundTasks.add_task`. Status stays **Partially
  implemented** until a release creates the job and a production answer is
  measured completing in the job.

### EH-RA-02 - Model output cannot introduce an authority

- **Status:** Partially implemented. Deployed 2026-11-25 in `bce18d1d2`
  (prod-verify 45513817072 passed), but no production answer has yet been
  run through the verifier, so runtime proof is pending. Titles, citations, courts,
  dates, weight labels, links and paragraph numbers come from CaseOps records
  or the source text. Unknown markers, untraceable names, citations,
  quotations and links are removed after one retry and counted. Tests:
  `apps/api/tests/test_research_answers_20261124.py`.

## November 26 - CodeQL and Dependabot triage (EH-SEC-2026-11-26)

- **Status:** Implemented for the code-scanning and Dependabot alerts open on
  `main` at `083d27402` (59 code scanning: 1 high, 16 warnings, 42 notes; 3
  Dependabot: 1 high, 1 medium, 1 low). The architecture debt in
  EH-ARCH-2026-09-26 stays open.
- **Fixed in code (38):** implicit string concatenations in test lists are now
  parenthesised (788-792, 893); a `raise` inside `pytest.raises` now runs
  through a helper, so the assertions after it are reachable and checked (728-732,
  744-746, 831); the no-op recorder in a `finally` is a named function (760); test
  helpers return one tuple or list shape (753, 754); an always-true chained
  bound was removed (752); `assertTrue(a in b)` became `assertIn` (772-780); fake
  HTTP clients name their receiver `self` (762-765, 782-785); `ctypes` is
  imported one way only (868); `_write_private` returns explicitly on every
  path (781).
- **Dismissed with reasons (21):**
  - 867 `js/insufficient-password-hash` in
    `scripts/mobile/native-producer-host.mjs`: false positive. `producerHash`
    is a SHA-256 content digest. The only body it hashes is an exact calendar
    or IP docket write, admitted by route in
    `scripts/mobile/native-producer-route-file.mjs`. The login body that
    carries the synthetic password goes straight to `send()` and is never
    hashed or written.
  - 793 `py/unnecessary-lambda` in `services/ip_portfolio_workflow.py`: false
    positive. `EXPORT_COLUMNS` is a module-level table built before
    `portfolio_status_text` is defined, so the lambda is a required forward
    reference.
  - 809 `py/unused-import` in `db/models.py`: false positive, same as 543.
    The AI spend models are re-exported through `caseops_api.db.models` and
    the import registers their tables on `Base.metadata`.
  - 881-883 `py/cyclic-import` between `notification_delivery` and
    `phone_notifications`: won't fix here. Lazy function-level back-edges
    inside the service tangle recorded in EH-ARCH-2026-09-26, to be
    decomposed with that work.
  - 712-716, 747-750, 755-759 `py/catch-base-exception` in PostgreSQL race
    and evidence tests: used in tests, same as 546. Each harness catches
    every terminal exception, including pytest's `BaseException` outcomes,
    so it can release workers and write evidence before re-raising the
    original or asserting it is absent.
  - 735 `py/catch-base-exception` in `scripts/mobile/ios-git-readonly.py`:
    won't fix. `main` turns every failure, including an interrupt, into the
    fail-closed `IOS_GIT_READONLY_REFUSED` exit.
- **Dependabot 84, 86, 87** (`@fastify/busboy` 3.2.0 and `esbuild` ^0.27.3):
  dismissed as not used. The manifest is
  `license-policy/upstream/undici_7.30.2/package.json`, a byte-pinned copy of
  the published undici package kept as licence evidence. These packages are
  undici's own development dependencies. No CaseOps lockfile installs either
  package, and the file's SHA-256 is pinned in
  `apps/api/tests/test_license_notice_image_contract_20261012.py`, so editing
  it would falsify the evidence. Any future advisory on a retained upstream
  manifest needs the same check.
- **Verification:** see the PR for command evidence. CodeQL on the PR head is
  the proof that the 38 code fixes close their alerts.

## November 26 - Complete CI suite off main pushes (EH-CI-2026-11-26)

- **Status:** Implemented. Landed in `.github/workflows/ci.yml` (PR #673,
  merge commit `daf095f7`) and proven on `main` by a push run and a nightly
  run.
- **Measured cost (7 days to 2026-11-26, runner time only):** about 88,000
  billable Actions minutes. CI on pull requests was 72% and CI re-run on the
  25 merges to `main` was 17% (about 15,100 minutes). The release tooling does
  not read CI results on `main`; it requires only the Security workflow on the
  merge commit.
- **Change:** pull requests, a nightly run on `main` (20:17 UTC, 01:47 IST)
  and `workflow_dispatch` run the complete suite. A push to `main` runs only
  API ruff and the web typecheck, vitest, build and Docker builder job. The
  API, PostgreSQL, Windows web and Playwright suites skip there; their
  aggregators still require every shard to succeed whenever they run. Each
  event has its own concurrency group, so a merge cannot cancel a nightly or
  dispatched run. Expected saving is about 10,000 minutes a week (12%).
- **Accepted risk:** branch protection does not require branches to be up to
  date, so two separately green pull requests can break `main` together. That
  is now caught by the nightly run, up to a day later. Before a release,
  dispatch CI on `main` to run the complete suite on the exact release commit.
- **Staging:** `deploy-staging` needs `api` and `e2e`, so it no longer runs on
  a push. It is already fail-closed and skips without its configuration; move
  it to the nightly or dispatched run before enabling staging deploys.
- **Proof:** `apps/api/tests/test_ci_main_push_trim_20261126.py` fails on the
  previous workflow and passes on this one. The three aggregator condition
  pins were updated.
- **Push proof (CI run 45925688831, push of `daf095f7`, 2026-11-27):**
  succeeded. Only API ruff and the web job ran. Every API pytest and
  PostgreSQL shard, both aggregators, Windows web, both Playwright app suite
  jobs and the staging deploy were skipped.
- **Nightly proof (CI run 46099154141, schedule on `main` at `3eeaa069`, which
  contains `daf095f7`, 2026-11-28):** succeeded with 53 jobs passing: all 13
  API pytest shards, all 32 PostgreSQL shards, both aggregators, Windows web,
  web, API ruff and both Playwright projects with their aggregate. Only the
  staging deploy was skipped, since it runs only on a push. The run was
  created at 02:39 UTC, about 6 hours after its 20:17 UTC cron time, because
  GitHub delays scheduled runs under load, so treat the nightly time as
  approximate.

## November 27 - release worker admission after a failed drain (EH-DEPLOY-06)

### EH-DEPLOY-06 - A release that stops between worker prepare and activate leaves worker admission off

- **Status:** Missing. There is no supported restore command or runbook step.
- **Gap found:** on 2026-11-27 the first `deploy-prod.sh` run for
  `4232db62a` stopped at `scheduler_inventory.py quiesce` with "gcloud
  control-plane deadline exceeded". The two `document_worker_release.py
  prepare` calls before it had already set
  `CASEOPS_DOCUMENT_WORKER_ADMISSION_ENABLED` and
  `CASEOPS_COURT_SYNC_WORKER_ADMISSION_ENABLED` to false. Only `activate`,
  near the end of the script, turns admission back on, and no exit path
  restores it. `document_worker_release.py` offers only `preflight`,
  `prepare`, `activate` and `quiesce-qa`. While the flags stayed off,
  document processing and court sync admitted no new work, although API,
  web, migration and schedulers were all unchanged.
- **Recovery used:** both flags were set back with `gcloud run jobs update
  <job> --update-env-vars <flag>=true` and read back true with the job image
  unchanged. The retry then released normally. Evidence:
  [release-signoff-2026-11-28-48ba323.md](runbooks/release-signoff-2026-11-28-48ba323.md).
- **Proposed fix:** keep admission fail-closed whenever a migration may be
  in flight. For a stop before the pre-migration backup, add a reviewed
  restore driven by the state JSON that `prepare` already prints, and
  document the manual recovery for a stop after it.
- **Cause of this stop:** gcloud calls from the release workstation took
  47-73 s each, 26-45 s of it CLI startup. The quiesce path still makes
  gcloud CLI calls (token print, scheduler pause and scheduler describe),
  each limited to `min(90, remaining)` seconds. Which call exceeded its
  limit was not captured; the document-processing scheduler stayed
  ENABLED, so the stop came before any pause took effect. No limit was
  raised.
- **Second occurrence (2026-12-03, release `ce718f420`):** attempt 1 stopped
  later, inside the 6/6 activation sequence, at the court worker `activate`
  ("gcloud control-plane deadline exceeded"). API and web already served the
  release, migration `20261202_0001` was applied and document admission was
  back on, but court and AI admission stayed false and the document, court,
  AI and case-tracking cadences stayed paused. Attempt 2 stopped at the first
  `prepare`. The workstation had 0.4 GB free under peer test load and gcloud
  CLI start-up took 54-86 s. Attempt 3, with the unchanged script after
  memory was freed (21 GB free, `gcloud run jobs describe` 10.7 s), passed
  and restored every flag and cadence. The gap therefore covers a stop
  partway through activation as well as before it. Status stays Missing.
  Evidence: [release-signoff-2026-12-03-ce718f4.md](runbooks/release-signoff-2026-12-03-ce718f4.md).

## EH-UI-PARITY-01 — mutating API routes with no screen (2026-11-29)

**Partially implemented.** The Uday workbook found Matter tags and claim
amounts writable only through the API for six months while screens displayed
and filtered on them. A static sweep of every mutating route found about 70
user-facing routes without a web or mobile caller.

- **Gate (Implemented in code):** `scripts/api_ui_caller_inventory.py --check`
  via `apps/api/tests/test_api_ui_caller_inventory.py` fails on a new
  uncalled route without a reviewed waiver, and on a stale waiver.
- **Fixed in this change:** tag create/attach/remove/rename/delete, claim
  edit, responsible lawyer, and the client and contract fields listed in the
  Nov 29 bug ledger entry.
- **Fixed 2026-12-03:** IP filing-transaction preparation and confirmation
  now have a web caller (the filing record on the IP docket overview,
  `components/ip/IpFilingRecord.tsx`); both waivers were removed.
- **Open:** every `user-facing-gap` entry in
  `docs/quality/API_ROUTES_WITHOUT_UI_CALLER.json` (contract clause and
  playbook-rule manual create, judgment alerts, court-order corrections, IP
  operational deadlines and tasks, firm profile, MFA policy, inbound email
  actions and others). Each needs a screen or a product decision that it is
  API-only. Bulk import and bulk update lack claim and tag columns.

Recorded by Sanjeev Kumar.

## EH-TENANT-FK-01 — a communication's client was not checked against the firm (2026-12-05)

**Partially implemented.** Found by code review on 5 December 2026, not by a
tester. Logging a communication and sending a Matter email stored `client_id`
from the request as sent. `communications.client_id` is a plain foreign key to
`clients.id`, so a user of one firm could save a row pointing at another
firm's client, and a saved row against a foreign-key failure showed whether a
client id existed in any firm. Send-email also delivered the message before
the row was written, so an unknown id sent an email and then failed without a
log row.

- **Writer check (Implemented in code, not deployed):** log, preview-email and
  send-email resolve the id through `client_access.get_client_model` before
  any side effect. A client outside the firm answers 404 "Client not found.",
  the same as an unknown id, and nothing is written or sent. Any client of the
  firm may be named, linked to the Matter or not.
  `apps/api/tests/test_communication_client_tenant_scope_20261205.py` covers
  it and audits every `Communication(...)` constructor from source. Not
  verified on a deployed build.
- **Read paths (reviewed, no change needed):** no reader resolves `client_id`
  to a client record. The Matter communications list returns the id only; the
  timeline, client portal, workspace assistant and IP modules do not read the
  column.
- **Existing rows (audit run, none found):** the read-only audit query in that
  test module (`CROSS_FIRM_COMMUNICATION_CLIENTS_SQL`) was run on production
  on 6 December 2026 at 01:29Z: 0 cross-firm rows, 0 rows with any client.
  The migration below has nothing to refuse today; it still refuses, with
  their ids, any such row written before the release that ships it, and the
  owner must then decide on each one. The audit cannot find emails sent with
  an unknown id (no row was written; look for 5xx on
  `POST /api/matters/{id}/communications/send-email` in request logs, which
  have not been checked) or rows already cleared by `ON DELETE SET NULL`.
- **Database backstop (Implemented in code, not deployed):** migration
  `20261205_0001` replaces the single-column key with
  `fk_communications_client_company`, `(client_id, company_id)` referencing
  `clients (id, company_id)`, and adds the support index
  `ix_communications_company_client`. The database now refuses a
  communication that names another firm's client whoever writes the row
  (import, script, future service or hand-run SQL), and refuses moving the
  row or the client to another firm.
  - The migration first finds every row the new key would reject (a client
    of another firm, or on SQLite one that no longer exists) and fails with
    their ids if any exist. It writes, moves and clears no row. Downgrade
    refuses (restore-forward).
  - **Locks (PostgreSQL):** `clients` and `communications` are locked
    ACCESS EXCLUSIVE before any other statement, `clients` first. Reads and
    writes of both tables wait for one index build and one key validation,
    bounded by the 5 s lock and 60 s statement budgets. Locking
    `communications` first and `clients` only later, to drop the old key,
    deadlocked with a request that reads a client and then writes a
    communication; a forced-interleaving test reproduced that deadlock and
    now passes.
  - **Old code during the release window:** code released before the
    migration runs against it unchanged, but it stores `client_id`
    unchecked, so a request naming another firm's client now fails at the
    insert instead of being stored; on send-email the message has already
    gone out.
  - **Delete behaviour changed from SET NULL to NO ACTION**: deleting a
    client that a communication names is refused, where the old key silently
    cleared the link. A composite key with plain SET NULL would also clear
    `company_id` (NOT NULL). PostgreSQL 15+ has `SET NULL (client_id)`, and
    CI, compose and Cloud SQL all run PostgreSQL 17, but SQLite rejects that
    form and SQLAlchemy cannot compile it for SQLite, so the local schema and
    every `create_all` would need a second, dialect-specific shape. NO
    ACTION rather than RESTRICT (which `ip_patent_families` and `ip_parties`
    use): both refuse that delete, but RESTRICT checks immediately, so on
    SQLite a SQL delete of a whole firm fails whenever `communications` was
    created before `clients`; NO ACTION checks at the end of the statement
    and the firm delete cascades in either order. No application path
    hard-deletes a client (removal is an archive) or a firm. An ORM
    `session.delete(company)` would delete its clients one by one before the
    company and is refused while a communication names one. A future
    hard-delete of clients must decide what happens to their communications
    first.
  - Proof, as direct database statements:
    `apps/api/tests/test_communication_client_firm_key_migration_20261205.py`
    (SQLite and PostgreSQL 17: refusal while a cross-firm row exists, insert
    and update rejected, both sides pinned to their firm, client delete
    refused, firm delete cascades, columns, defaults, indexes and a
    referencing row kept, downgrade refused; PostgreSQL: the lock
    interleaving; SQLite: the table rebuild refuses to run with foreign keys
    enforced; the current application on the schema before the key, where
    the audit finds a stored cross-firm row, the readers show nothing of the
    other firm and the migration refuses) and the last test of
    `test_communication_client_tenant_scope_20261205.py` (the application's
    own SQLite engine; it fails on the commit before the key). Not run on a
    deployed build.

Recorded by Sanjeev Kumar.

## EH-TENANT-FK-02 — request ids stored in plain firm foreign keys: audit and fixes (2026-12-05, updated 2026-12-06)

**Partially implemented.** Follow-up to `EH-TENANT-FK-01`. The audit ran
read-only on commit `b247c470`. Both of its findings are now fixed in code on
branch `audit/cross-firm-reference-20261205` (draft PR #737), and their tests
pass on SQLite and on PostgreSQL. Neither fix is deployed, and no query has
looked for rows already stored across firms.

Method: `caseops_api.db` declares 456 single-column foreign keys to firm-owned
tables (a table that carries `company_id`, or whose rows hang from one through
a NOT NULL foreign key). 36 of them also sit under a composite
`(id, company_id)` key, so the database refuses another firm's row. The other
420 columns (80 referenced tables; 161 point at `company_memberships`, 65 at
`matters`) depend on the writer alone. Every write of those columns in
`services` and `api/routes` was located from source (constructors, attribute
assignments, generic update loops, `values(...)`) and its value traced back
through helper calls to where it came from: 712 write sites in 118 files. The
same scan flags the `EH-TENANT-FK-01` writer when it is run against the pre-fix
file.

- **Firm-checked or server-set (Implemented in code, not database-enforced):**
  701 write sites. 454 are set by the server (the session's own membership, a
  row created in the same request, a value copied from a stored row). 247 take
  the id from a firm-scoped lookup. The 53 sites whose value starts at a
  request field were each read by hand, as were about 45 lookups that scope
  through a parent record instead of `company_id`; the remaining lookups rest
  on an automatic check that their code filters by firm.
- **Finding, firm user (Implemented in code, not deployed):**
  `POST /api/admin/matter-billing/{profile_id}/rates`
  (`services/matter_billing.py`, `add_billing_rate`) stored `membership_id`
  from the request as sent. A workspace admin of one firm could save a billing
  rate that names a member of another firm, and an id that does not exist
  raised an unhandled foreign-key error, so the two answers showed whether a
  membership id exists in any firm. The writer now resolves the id through a
  company-scoped select (`_rate_membership_id`) before the insert; a member of
  another firm and an unknown id (a uuid, an empty string, a malformed value,
  an id holding a NUL character) all answer 404 "Company membership not
  found." and nothing is stored. Any member of the firm may be named; the web
  form never sends the field.
- **Finding, platform operator (Implemented in code, not deployed):** five
  finance writers stored the firm and the record ids from the request without
  checking that the records belong to that firm: refunds (`subscription_id`,
  `payment_order_id`) and chargebacks (`payment_order_id`), credit notes
  (`subscription_id`, `payment_order_id`, `refund_record_id`) and TDS rows
  (`subscription_id`, `invoice_id`, `credit_note_id`) in
  `services/production_safety.py`, and manual invoices (`subscription_id`) in
  `services/saas_billing.py`. Only a platform operator can call them, so this
  was a record consistency gap, not a way for one firm to reach another. Every
  writer now passes its ids through one resolver,
  `resolve_finance_references` (`services/production_safety.py`):
  - a record of another firm, an unknown id (an empty string and an id holding
    a NUL character included) and a record that belongs to no firm get the same
    404 for that kind of record ("Subscription not found.", "Payment order not
    found.", "Refund record not found.", "Invoice not found.", "Credit note not
    found."), and nothing is written, no platform audit event either;
  - a firm that does not exist gets 404 "Company not found.";
  - a row that names no firm takes the firm of its records (a payment order
    first) and is refused when its records belong to two firms;
  - a payment order named by provider reference is held to the firm like one
    named by id. The provider columns are not unique across firms: the named
    firm's own matching order wins, another firm's order is refused, a
    reference two firms share is refused with 409 when no firm is named, and a
    reference that matches nothing is stored unmatched as before.

  Changes an operator can see: TDS rows that name records now store their
  firm instead of none (refunds and chargebacks already took the order's
  firm); an empty `company_id`, `subscription_id` or `payment_order_id` on a
  refund is now a 404 where it used to fall back to the order's values; and a
  refund stored without a firm (no firm named, no order matched) cannot be
  named by a credit note, and no writer can give it a firm later. No web screen
  calls these routes.
- **Tests:** `apps/api/tests/test_cross_firm_reference_audit_20261205.py`
  (SQLite) and `apps/api/tests/test_tenant_finance_references_20261206_postgres.py`,
  which collects the same 36 tests over HTTP against an isolated PostgreSQL
  clone of the migrated template. With the fixes: SQLite 36 passed; PostgreSQL
  36 passed, 0 skipped, identities equal to the SQLite collection. Against the
  pre-fix finance writers (`9feb2265`) the same 21 finance findings fail on
  SQLite and on PostgreSQL and the other 15 tests pass; the billing-rate
  finding and its source audit failed on the unfixed writer (`b247c470`). Each tightened or added
  finding fails there with the other firm's id stored or an unhandled
  foreign-key error; the controls pass on both. Two source audits pin every
  constructor of `MatterBillingRate` and of the five finance models to the
  resolved ids; the finance audit also rejects `insert`/`update` statements,
  `setattr`, attribute writes of those columns and constructors outside a
  function, and caught each of ten seeded regressions. The suites that import
  or read the changed modules ran in one SQLite process, 42 files:
  872 passed, 0 failed, 406 skipped (every skip a PostgreSQL-only test with no
  database URL).
- **Existing rows (Missing):** no production query has been run for billing
  rates or finance records that cross firms.
- **Database backstop (Missing):** the 420 columns have no firm-scoped foreign
  key, so the writer is the only check for each of them.
- **Not covered:** the resolvers do not lock the rows they find, so a record
  deleted between the check and the insert still raises a foreign-key error;
  a NUL character in other text fields still raises a database error on
  PostgreSQL across the API; the finance source audit cannot see raw SQL or an
  assignment in a function that never names the model, and does not read
  `scripts/`. From the audit: columns that hold ids without a foreign key
  (JSON lists, plain strings); `scripts/`; raw SQL; whether the 36
  composite-protected columns answer another firm's id the same way as an
  unknown one; read paths that take an id without storing it. 16 of the 420
  columns have no writer in `services` or `api/routes`, and 69 are written only
  through attribute assignments that the scan matched by column name.

Recorded by Sanjeev Kumar.

## EH-CORPUS-QA-01 — the production QA seed writes test rows into the shared judgment collection (2026-12-09)

**Open.** Found on 9 December 2026 while building plan step HC-15
(`docs/SALES_MEETING_PLAN_2026-12-07.md`). The count of 7 December reported
three test rows named "Synthetic QA Court" in `authority_documents`.

- **Cause:** `caseops-bootstrap-ip-production-qa`
  (`apps/api/src/caseops_api/scripts/bootstrap_ip_production_qa.py`), which
  `scripts/deploy-prod.sh` runs on every production release, writes six rows
  into the shared collection: three under "Synthetic QA Court" for the
  production check IPLF-063B (intelligent review) and three under Delhi,
  Bombay and Madras High Court for IPLF-060B (judge workflow). All six carry
  `authority_status = 'synthetic_qa'`. The collection has no firm column, so
  the rows are visible to every firm; the IPLF-063B check itself finds them
  through the ordinary research search. The seed also creates three judges
  named "Justice CaseOps QA Pilot" under those courts.
- **Why it is not closed with HC-15:** both checks are part of release
  verification and read these rows; each release's check saves research
  reports that point at them (`authority_research_report_sources`, deleted
  with the row). Stopping the seed or removing the rows fails the next
  release's verification, and a removal alone is undone by the next release.
- **In code (2026-12-09):**
  `apps/api/tests/test_authority_document_writers_20261209.py` fails when a
  new code path constructs a row of the collection, or when a seeded row lacks
  the test marker. `caseops_api.scripts.corpus_housekeeping` lists the marked
  rows in its dry run and has no action that removes them. Neither stops the
  seed.
- **Open, needs an owner decision:** keep the rows, clearly marked and kept
  out of lawyer-facing search and counts (about forty code paths read the
  collection, and the rows stay in the table); or move the checks' sources out
  of the shared collection, which needs the seed and both checks redesigned.
  Until then a count of the collection should exclude the marker. The three
  test judges need the same decision.

Recorded by Sanjeev Kumar.

### EH-NATIVE-RELEASE-REGISTRATION-01 — SDK descriptor handoffs and scan findings

- **Status:** Partially implemented. **Release verdict:** NO-GO until the
  successor's hosted analyses and independent alert verdict pass, and native
  Android qualification, production packaging and submission finish.
- **Finding:** CodeQL run `48285124816` analyzed app revision
  `b6b78deaee70585fe385a2e56acf69552bc2cc66` and reported 40 open Python
  findings (16 warnings, 24 notes). All three analysis jobs succeeded;
  successful execution did not clear those findings. The existing 48
  dismissals were preserved.
- **Reproduction and repair:** a refused descriptor-registration append left
  a real SDK producer input descriptor open before the outer owner could
  register it. The narrow handoff contexts now close an unregistered
  descriptor on every exception, while retaining ownership when a callback
  inserts it and then raises. Input/output validation, deadlines, source
  bounds, and final ownership checks remain. The entry cleanup recorder was
  moved outside the lexical `finally` without changing its exception-selection
  contract; the provider still refuses a suppressed failed body. Immutable
  deletion now also follows Python's attribute-error protocol, preserving the
  original refusal catches and labels. PostgreSQL's imported pytest cases are
  explicitly exported, rather than removed as apparently unused imports.
- **Focused proof:** `scripts/mobile/verify-maintained-sdk-cleanup.py` ran the
  complete ten-case matrix and all 18 selected/compiled sources, with zero
  failures, skips, cancellations or publication errors. The affected
  `android-maintained-sdk.test.mjs` module passed all 34 cases. The complete
  `store-packaging-host.test.py` module passed all 44 cases with pinned
  Python 3.13.18, Node 24.22.3 and Git 2.39.0. Earlier mixed-runtime failures
  remain retained. The original descriptor-leak reproduction and the closed
  source packet are retained under
  `codeql-frozen-b6-actionlint-20261209-01/remaining-fixes01/` (packet SHA-256
  `38b2aabd60be65185665211c2441baa0c66c0102cb900d167e2122e435602134`).
- **Scope boundary:** current producer-source hashes and notice inventories
  were reconciled separately from historical producer qualification. Installed
  SDK16, historical accepted receipts, all original resource budgets, and the
  frozen B6 checkout used by the active native app run remain unchanged.
  These focused results are not a new producer-generation qualification,
  full 57-view SDK acceptance, native app-suite completion, signed AAB,
  Google Play upload, or production login verdict.
- **Follow-up scan:** run `48295043036` processed all three languages against
  `12be4bab04134d218144b1c1dd50377fdecd05f0`. The release-ref census confirms
  all 40 original findings fixed and the 48 historical dismissals unchanged.
  One new finding, `1060`, identifies the existing `pytestmark` omitted from
  the PostgreSQL shim's explicit export list. Exporting that existing marker
  preserves its value and pytest discovery; the follow-up scanner verdict is
  still pending. No optional producer-fixture changes were added in response
  to an unmeasured unused-binding hypothesis.
