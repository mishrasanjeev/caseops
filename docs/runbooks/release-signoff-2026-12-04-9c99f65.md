# Release Sign-Off Evidence - main 2026-12-04 (9c99f65)

- Generated at: `2026-12-04 UTC`
- Reviewer: `Sanjeev Kumar`
- Environment: `production`
- Target/deployed commit: `9c99f650a4a7c86d08728e09cc6d61aef50795ca`
- Deployed build fingerprint: `https://api.caseops.ai/api/build` and
  `https://caseops.ai/api/release-identity` both report
  `9c99f650a4a7c86d08728e09cc6d61aef50795ca` (API `caseops-api-00552-ns6`,
  web `caseops-web-00528-2zx`)
- Verdict: `GO with caveat`

## Scope

- Release train: everything merged to `main` after `ce718f420`, first-parent
  order:
  - #717 (`6b4c0ada1`, docs: ENH-001 verdict in the strict bug ledger);
  - #718 (`a7ffa1b53`, docs: sign-off for `2888590b0`);
  - #719 (`d934645c1`, test: the actor-lock observer reads a fresh activity
    snapshot once the blocker is live);
  - #711 (`3b68dd0c4`, ci: the app Chromium suite split into three
    partitions; the "Playwright app suite" aggregate is unchanged);
  - #716 (`3e8529c58`, IP workspace included in every plan, every IP feature
    on by default);
  - #720 (`7951ae6fc`, the upload preflight no longer hydrates workspace
    children under the Company fence);
  - #722 (`9c99f650a`, the IP docket's filing record; filing operations on by
    default).
- No migrations: `git diff --name-only ce718f420 9c99f650a` touches no file
  under `apps/api/alembic/versions/`. The deploy ran the migrate job with the
  head unchanged.
- Credentials were supplied only at runtime through workflow secrets and are
  not stored in source, logs or this file. The deploy ran without the
  `CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_*` variables.

## Deploy history in this release

| Attempt | Result | Evidence |
| --- | --- | --- |
| 1 (00:55-01:02Z) | stopped before any mutation | Both images built. `release_security_gate.py --phase post-build` failed closed with `github_metadata_unavailable`: a `gh api` read failed during GitHub's "Incident with Actions" (degraded performance, opened 01:00:28Z). No backup, migration, job refresh, routing or cadence pause happened |
| 2 (01:03Z) | stopped before any cloud work | The same gate failed at `--phase pre-cloud`. Read-only probes passed it 2 of 5 times; one jobs read returned HTTP 502 after 11 s |
| 3 (01:49-02:51Z) | pass | Started after GitHub reported Actions operational (incident monitoring) and the gate passed 6 of 6. `deploy-prod.sh 9c99f650a4a7c86d08728e09cc6d61aef50795ca`: exit 0 in 62m06s |

The gate was not modified and has no retry; each stop was the gate failing
closed as designed.

## Build Identity

- `deploy-prod.sh` identity: canonical main verified as
  `9c99f650a4a7c86d08728e09cc6d61aef50795ca` at every gate, from release
  preflight through post-build, pre- and post-backup, final pre-route, QA
  quiescence, post-QA bootstrap and pre-QA dispatch.
- API revision `caseops-api-00552-ns6`:
  - 100% untagged traffic;
  - image
    `caseops-api@sha256:8b1aa63a7adc8a72a37dc096136c4a3d1726e2520d33c3b59b51fd9c9553be1d`;
  - `CASEOPS_RELEASE_SHA=9c99f650a4a7c86d08728e09cc6d61aef50795ca`.
- Web revision `caseops-web-00528-2zx`:
  - 100% untagged traffic;
  - image
    `caseops-web@sha256:14652fca9203c8f1dbe8e9457fa38166185abca307bfacbc2ece524bf22c54fa`;
  - same release SHA.
- Pre-migration backup:
  - operation `44aaad35-b5b2-4590-850e-c98b0000002f` (backup id
    `1796349692531`);
  - migrate job `caseops-migrate-job-cmqsb` (head unchanged).
- Pre-route jobs on the exact image:
  - `caseops-backfill-next-hearings-gp6px`;
  - `caseops-seed-statutes-lvhmp`;
  - `caseops-seed-indian-kanoon-costs-jt57t`;
  - `caseops-db-index-health-f9khc`.
- QA gates:
  - document quiescence `caseops-document-processing-d7jwt`
    (`qa_queues_quiescent: true`);
  - QA bootstrap `caseops-ip-qa-bootstrap-bs5g9`, once for job generation 191.
- Rollback image: `caseops-api@sha256:4b8233fe5bc4dcc93a3f4e9dbbce8bd30f05a19e863b498808022b6a9c8fcfab`
  (`ce718f420`).

## Checks

| Check | Result | Evidence |
| --- | --- | --- |
| Security gate on the release commit | pass | Security push run `47215392974` on `9c99f650a`: success, 8 of 8 jobs. CodeQL `47215393117`, CI fast gates `47215392775` and Mobile source gates `47215393282` on the same SHA also passed |
| Complete CI suite on the exact tree | pass | Full CI `47221798094` (`workflow_dispatch` on `9c99f650a`, 22:52Z-00:50Z): 56 of 57 jobs succeeded and the staging deploy job was skipped by design. That covers the 13 API coverage shards, 33 PostgreSQL jobs, Windows web, the three app Chromium partitions from #711, app-mobile and the "Playwright app suite" aggregate |
| Canonical production deploy | pass | attempt 3 above |
| Exact-release production verification | pass | prod-verify `47254814597` (`workflow_dispatch` on `9c99f650a`, 02:51-06:01Z): success on all 18 suites (tester, tester-catalog, test-legal-readonly, legacy, supporting, patent-statute, public-pages, tester-index, test-legal-write-oct13-a/b, batch3, batch4, batch5, nov27-a, nov27-b, uday-nov29, ram-dec02) and exact-release evidence recorded. The native reports hold 574 passed, 17 skipped and 0 failed or flaky tests. Every skip is an explicit environment gate with its reason (Docker-emulator-only proofs, live Google Workspace or Calendar OAuth acceptance, legacy tenant credentials, data-absent probes in `ram-batch-2026-04-26-prod`); none is in an IP or filing spec. `ram-2026-08-01-prod` (1 test) and `ram-2026-08-09-prod` (3 tests) ran in the tester suite and passed. The scheduled read-only statute job is skipped by design on dispatch |
| Private projection maintenance | pass | Serial, after prod-verify, on the release image `sha256:8b1aa63a...53be1d`. `caseops-private-projection-maintenance-2bk5t` (06:04:13-06:11:15Z): status `ok`, rebuild count 3 (`3af2e297`, `6d610b43`, `b9de7c48`), no blockers, pending or failed events on any of 9 tenants. The verification tenant `b9de7c48` retired 20,801 projections from its previous generation (19,751 live on 2026-12-03), still under the 50,000-row bound. Then `caseops-private-projection-maintenance-4stml` (06:12:01-06:12:43Z): status `ok`, rebuild count 0, no blockers, pending or failed events on any tenant |
| Guarded scheduler resume | pass | unmodified `scheduler_inventory.py resume` at `9c99f650a`, image `caseops-api@sha256:8b1aa63a...53be1d`, qa run `47254814597`: `result: pass`, exit 0. Evidence names QA API revision `caseops-api-00552-ns6`, QA completed 2026-12-04T06:01:45Z, executions [`2bk5t`, `4stml`], rebuild counts [3, 0] |
| Recurring cadences | pass | document processing, court sync, AI jobs, reminders, portfolio export recovery, IP journal watch, legal update sync, the 08:00 IST activity report, weekly index health and `case-tracking-poll-1800-ist` ENABLED; `caseops-private-projection-maintenance-cadence` ENABLED (every 5 minutes, Asia/Kolkata, 900 s task timeout) after the resume; its first scheduled execution `c8gl4` (06:15:02-06:15:37Z) returned status `ok`, rebuild count 0. The paused schedules are the retired ones (ingest watchdogs, the 16:30 and midnight case-tracking polls, authority metadata extraction, judge mapping refresh) |
| Public health and auth boundary | pass | `/api/health` 200; `/api/auth/me` 401 |

## Caveats

- The compliance fence race (#720) is narrowed, not closed. The upload
  preflight no longer hydrates workspace children while it holds the Company
  fence, which removes the work that made the observed 1.93 s pause so long.
  A garbage-collection pause while the fence is held can still delay a
  competing writer.
- `ram-2026-08-01-prod` and `ram-2026-08-09-prod` run in production
  verification for the first time in this release; they are production-only
  specs.
- External notification email stays off (owner decision). IP notification
  automation is in-app only.
- Registry sync shows "Waiting on a provider" (`provider_not_configured`). The
  `ipindia-registry` adapter waits for an approved IP India provider contract
  and licence.
- Filing operations are on in this release behind the filing record (#722).
  Creating or importing an application already Filed is not gated by the
  filing switch.
- Tenants still opt in to IP deadline and notification automation in their own
  workspace setup. Draft #724 makes both available in every enabled IP
  workspace; it is not in this release.
- A production readiness readback by a signed-in member of a tenant that never
  held the retired add-on is still to be done; production verification
  exercises the IP surfaces with the dedicated QA tenants.
- Main-push CI runs fast gates only. The complete-suite evidence is the full CI
  dispatch on the exact release commit.

## Release Decision

`GO with caveat`. `9c99f650a` is serving 100% of API and web traffic. The
complete CI suite on the exact tree, the Security gate, the canonical deploy,
exact-release production verification, the serial maintenance pair and the
guarded resume all passed. The caveats above stay open; none blocks this
release.

## Commands

```text
scripts/deploy-prod.sh 9c99f650a4a7c86d08728e09cc6d61aef50795ca   (attempt 3; no CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_* variables)
gcloud run jobs execute caseops-private-projection-maintenance --project perfect-period-305406 --region asia-south1 --wait   (twice, serially)
python scripts/scheduler_inventory.py resume --scheduler caseops-private-projection-maintenance-cadence --project perfect-period-305406 --region asia-south1 --image asia-south1-docker.pkg.dev/perfect-period-305406/caseops-images/caseops-api@sha256:8b1aa63a7adc8a72a37dc096136c4a3d1726e2520d33c3b59b51fd9c9553be1d --release-sha 9c99f650a4a7c86d08728e09cc6d61aef50795ca --qa-run-id 47254814597
```
