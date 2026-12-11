# Release Sign-Off Evidence - main 2026-12-10 (63e2c4e)

- Generated at: `2026-12-10 UTC`
- Reviewer: `Sanjeev Kumar`
- Environment: `production`
- Target commit: `63e2c4e706022c66ab63cbd743db7a7a52113d6c`
- Deployed build fingerprint: `https://api.caseops.ai/api/build` and
  `https://caseops.ai/api/release-identity` both reported
  `63e2c4e706022c66ab63cbd743db7a7a52113d6c` (API `caseops-api-00564-hpj`,
  web `caseops-web-00540-fgx`) at 14:41Z
- Verdict: `NO-GO`. The release is serving and its maintenance pair is clean,
  but it was not certified: exact-release production verification
  `48519017381` did not conclude `success` in either attempt, and the
  maintenance scheduler was resumed directly in Cloud Scheduler, not through
  the guarded resume. See Release Decision.

All times are UTC on 10 December 2026.

## Scope

- Release train: #777 (`20d75e0fb`, the public pages' modern editorial look)
  and #776 (`63e2c4e70`: ORM N+1 and whole-tenant read fixes, transaction-free
  I/O, worker reliability, logging and roles, frontend request waterfalls; 95
  files, 60 of them under `apps/api/src`). First parent `20d75e0fb`, second
  parent `0043f6ea3`.
- No migration. `git diff --name-only 20d75e0fb 63e2c4e70` touches no file
  under `apps/api/alembic/versions/`.
- `20d75e0fb` has its own record,
  `release-signoff-2026-12-10-20d75e0.md`. It served for 30 minutes and was
  not certified.

## Deploy history in this release

| Attempt | Result | Evidence |
| --- | --- | --- |
| 1 (from 09:24:09Z) | both services routed; verification dispatched | Run from another checkout; its log is not part of this record. Read from Cloud Run and Cloud Scheduler: migrate job `caseops-migrate-job-5ng79` 09:34:04-09:34:31, index health `caseops-db-index-health-pvgs8` 09:37:38-09:38:10, API revision 09:41:22, web revision 09:42:17, QA bootstrap `caseops-ip-qa-bootstrap-qh824` 09:48:04-09:51:59, all on the release image; verification dispatched 09:52:11 |

## Build Identity

- API revision `caseops-api-00564-hpj`: 100% untagged traffic; image
  `caseops-api@sha256:0cb778e311639fb7183787f79251b384717e75ced298f434fd7c5874bdfdc559`.
- Web revision `caseops-web-00540-fgx`: 100% untagged traffic; image
  `caseops-web@sha256:5f3e00b1eda1ce0721570e562c851a120e680b67410d9fd8bbb99ae3c127c29d`.
- Maintenance job `caseops-private-projection-maintenance` runs the same API
  image digest.
- Previous serving revisions: `caseops-api-00563-ttl`, `caseops-web-00539-bc8`
  (`20d75e0fb`). Last certified release: `d0b11b43b`
  (`caseops-api-00562-h6r`, `caseops-web-00538-5zv`).

## Checks

| Check | Result | Evidence |
| --- | --- | --- |
| Security gate on the release commit | pass | Security push run `48513351878` on `63e2c4e70`: success, 8 of 8 jobs, finished 09:23:14, before the deploy started. CodeQL `48513351688`, CI fast gates `48513351728` and Mobile source gates `48513351742` on the same SHA also passed |
| Complete CI suite on the exact tree | not run | The complete suite ran on the two pull request heads separately (`05a4cf1c3` for #777, CI `48487503653`; `0043f6ea3` for #776, CI `48499684850`). `0043f6ea3` does not contain `20d75e0fb`, and the merge commit's tree (`10f71945c`) differs from that head's tree (`d3dbfd100`). No complete CI run exists on `63e2c4e70`; the push run on `main` is the fast gates only |
| Canonical production deploy | pass (as read from the platform) | attempt 1 above |
| Exact-release production verification | fail | `48519017381`: attempt 1 concluded `failure`, attempt 2 `cancelled`. Detail below |
| Scheduled read-only verification | pass | `48556584561` on `63e2c4e70`, 13:28-13:37: success |
| Private projection maintenance | pass | `caseops-private-projection-maintenance-j6427` (14:31:03-14:39:35): status `ok`, `release_blocked` false, 9 candidates, 5 rebuilds, no blocker, deferral, pending or failed event, or lag breach. `caseops-private-projection-maintenance-rlktz` (14:39:38-14:40:21): status `ok`, 9 candidates, `rebuild_count` 0, clean. Serial, on the release image |
| Guarded scheduler resume | not run | `scripts/scheduler_inventory.py resume` was not used. It requires the latest exact-release dispatch to be `completed` and `success` and would have refused |
| Scheduler state | ENABLED outside the guard | Cloud Scheduler admin log: `ResumeJob` on `caseops-private-projection-maintenance-cadence` at 14:40:26 by `gcloud scheduler jobs resume`. The scheduler had been paused since 08:57:40 (the `20d75e0fb` deploy) and again from 09:31:14 (this deploy). Its first scheduled run after the resume, `caseops-private-projection-maintenance-rrmjk` (14:45:00-14:45:25), was clean: status `ok`, 9 candidates, `rebuild_count` 0 |
| Public health and auth boundary | pass | 14:41: `/api/health` 200; `/api/auth/me` 401 |
| Public pages, read-only live check | pass | 12:10 on `caseops-web-00540-fgx`: 15 public pages, `/sign-in` and `/app` at 1440 and 390 px; the 32 captures are byte-identical to those taken on `20d75e0fb` |

## Exact-release verification `48519017381`

| Suite | Attempt 1 (09:52-12:05) | Attempt 2 (13:44-14:31) |
| --- | --- | --- |
| public-pages | success, 62 of 62 | carried |
| test-legal-readonly | success | carried |
| tester | success | carried |
| tester-catalog | success | carried |
| legacy | success | carried |
| supporting | success | carried |
| patent-statute | success | carried |
| test-legal-core | failure: 63 of 64 passed | cancelled at the job's 38-minute limit; all 64 tests had passed |
| test-legal-batches | cancelled at the job's 38-minute limit; 88 of 94 passed, 6 not reached | not started; cancelled while queued |
| test-legal-recent | success | not started |
| nova-dec03 | success | not started |
| Record exact-release evidence | skipped | cancelled |

Attempt 2 was a rerun of the unfinished jobs. It was cancelled at 14:31:00
with `gh run cancel`, from the checkout that then ran the maintenance pair and
the scheduler resume.

Taken across both attempts, every test of every suite passed on `63e2c4e70`
at least once, except six tests of the November 27 step that neither attempt
reached:

- `ram-2026-11-27-kyc-documents.spec.ts`: BUG-003, upload PAN and masked
  Aadhaar, re-submit, open each document and approve.
- `nova-2026-11-27-matter.spec.ts`, row 9: full-height pages keep the sidebar
  fixed without horizontal overflow; sidebar fixed and independently scrolling
  at 1366 px at 80%, 125% and 150%; and the phone navigation drawer.

A union of two attempts is not a successful run. It is recorded so the gap is
exact.

### The one failed test

`ram-2026-10-17-ip-tracker.spec.ts`, the IP18 tracker test at 393 px, failed in
attempt 1 at line 154 (`toHaveCount(25)` on the family rows after "Family
view") and passed in attempt 2. The read behind that view,
`GET /api/ip/portfolio/families` with the test's filters and `limit=25`, is
close to the test's 10 s wait every time on this release:

| Release | First-page read |
| --- | --- |
| `43394d956` (9 December) | 3.50 s, 3.62 s |
| `d0b11b43b` | 6.89 s, 6.52 s |
| `63e2c4e70` attempt 1 | 7.29 s (passed), 9.18 s (failed) |
| `63e2c4e70` attempt 2 | 8.14 s, 7.34 s (both passed) |

Continuation pages on `63e2c4e70` took 6.5 to 7.7 s. The cause is not
established. Other reads measured over the same windows did not move between
the three releases: `/api/auth/me` median 30 to 37 ms, the IP portfolio first
page (`limit=50`) median 2.24 to 2.45 s.

### The job time limit

Two verification jobs now run at their 38-minute (2280 s) limit:

| Release | test-legal-core | test-legal-batches |
| --- | --- | --- |
| `43394d956` | 1946 s | 2193 s |
| `d0b11b43b` | 2083 s | 2102 s |
| `63e2c4e70` attempt 1 | 1990 s | cancelled at the limit |
| `63e2c4e70` attempt 2 | cancelled at the limit | not started |

In attempt 2 the core job was cancelled 95 s into its last step, after that
step's three invocations had finished. The limit was not raised. One of the
last four core runs and one of the last three batches runs reached it; until
these two jobs are split, a rerun or the next release's verification can end
the same way.

## Close sequence

- 14:30:55 from another checkout: `gh run cancel 48519017381`, then two serial
  `gcloud run jobs execute caseops-private-projection-maintenance --wait`.
- 14:40:26 `gcloud scheduler jobs resume
  caseops-private-projection-maintenance-cadence`; state `ENABLED` at
  14:40:27.

`docs/runbooks/private-projection-maintenance.md` allows the resume only after
the dispatched workflow succeeds, through the guard, and asks that direct
resume calls be audited. This section is that audit entry. The previous
release (`d0b11b43b`) was also resumed with a direct `ResumeJob` at 08:16:52,
after its verification `48482357612` had succeeded.

## Caveats

- Exact-release verification did not succeed. Six tests were never run against
  `63e2c4e70`, and the evidence record job did not run.
- The scheduler was resumed outside the guard. Production maintenance itself
  is healthy: the pair above is clean and the five-minute cadence is running.
- The complete CI suite did not run on the merged tree.
- The IP family view read takes 6.5 to 9.2 s on this release against a 10 s
  wait in its test. It has more than doubled since 9 December. Not fixed.
- `test-legal-core` and `test-legal-batches` exceed or sit within minutes of
  their job limit. Not fixed.
- A further mutation-capable verification run must not start while the
  scheduler is enabled. On 2026-09-25 that combination breached the 300-second
  lag limit (369 s, then 701 s). A rerun needs `scheduler_inventory.py quiesce`
  first and the full guarded close after it.
- No rollback was needed or run.

## Release Decision

`NO-GO` for `63e2c4e70` as a certified release. It is serving, the Security
gate passed on the commit, its maintenance pair is clean, and no test failed
twice. But the verification run did not conclude `success`, six of its tests
never ran, the complete CI suite did not run on the merged tree, and the
scheduler was resumed by a direct call that the guard would have refused. A
`GO`, with or without caveat, is not available on that evidence.

What is still owed, by this release or the one that replaces it: a
verification run that concludes `success` for the serving SHA, which first
needs the two long jobs split so they fit their limit; and a close that goes
through `scheduler_inventory.py resume`.

## Commands

```text
gh api repos/mishrasanjeev/caseops/actions/runs/48519017381/attempts/1/jobs   (and attempts/2)
gh run download 48519017381 -n prod-playwright-report-test-legal-core   (both attempts; and -test-legal-batches, -public-pages)
gcloud run revisions describe caseops-api-00564-hpj|caseops-web-00540-fgx --project perfect-period-305406 --region asia-south1
gcloud logging read 'resource.type="cloud_run_job" AND resource.labels.job_name="caseops-private-projection-maintenance" AND textPayload:"CASEOPS_PRIVATE_PROJECTION"' --project perfect-period-305406   (read-only)
gcloud logging read 'protoPayload.serviceName="cloudscheduler.googleapis.com" AND protoPayload.resourceName:"caseops-private-projection-maintenance-cadence"' --project perfect-period-305406   (read-only)
gcloud logging read 'resource.labels.service_name="caseops-api" AND httpRequest.requestUrl:"/api/ip/portfolio/families" AND httpRequest.requestUrl:"query=IP18"' --project perfect-period-305406   (read-only)
```
