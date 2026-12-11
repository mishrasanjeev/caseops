# Release Sign-Off Evidence - main 2026-12-10 (20d75e0)

- Generated at: `2026-12-10 UTC`
- Reviewer: `Sanjeev Kumar`
- Environment: `production`
- Target commit: `20d75e0fb1cb50078fbf910b4991bf162bfcfbac`
- Deployed build fingerprint: `https://api.caseops.ai/api/build` and
  `https://caseops.ai/api/release-identity` both reported
  `20d75e0fb1cb50078fbf910b4991bf162bfcfbac` (API `caseops-api-00563-ttl`,
  web `caseops-web-00539-bc8`) from 09:12Z until `63e2c4e70` replaced it at
  09:42Z
- Verdict: `NO-GO`. The release was not certified: the deploy stopped at its
  last gate and `63e2c4e70` replaced it 30 minutes after it began serving. No
  defect was found in the change it carried. See Release Decision.

## Scope

- Release train: #777 only (`20d75e0fb`, the public pages' modern editorial
  look: PRD entry "December 10 - Public pages: a modern editorial look",
  J19/M21, US-084, FT-154, NFT-030). First parent `d0b11b43b`.
- Web only. `git diff --name-only d0b11b43b 20d75e0fb` touches no file under
  `apps/api/src/` and no file under `apps/api/alembic/versions/`. The deploy
  ran the migrate job with the head unchanged.
- The deploy ran without the `CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_*` variables.
  Credentials were supplied only at runtime and are not stored in source, logs
  or this file.

## Deploy history in this release

| Attempt | Result | Evidence |
| --- | --- | --- |
| 1 (08:44:28-09:24:08Z) | stopped at the last gate, after routing | `deploy-prod.sh 20d75e0fb1cb50078fbf910b4991bf162bfcfbac` from a clean `main` checkout: exit 1 in 39m40s with "main advanced during release at post-QA bootstrap gate" (`origin/main=63e2c4e70`). #776 had merged at 09:19:28Z. Every step before that gate completed; the one step not run is the dispatch of exact-release production verification |

The gate was not modified. The stop is the script failing closed as designed.

Sequence around it, all UTC:

- 08:06:49 production verification `48482357612` of the previous release
  (`d0b11b43b`) succeeded; 08:18 its cadence scheduler returned to ENABLED.
- 08:12 a note on #776 asked for merges to `main` to be held from the #777
  merge until this release closed.
- 08:19:10 #777 merged as `20d75e0fb`.
- 08:44:28 deploy started. 09:11:42 API revision created; 09:12:35 web
  revision created.
- 09:19:28 #776 merged as `63e2c4e70`.
- 09:24:08 deploy stopped. 09:24:09 a deploy of `63e2c4e70` started from
  another checkout; its revisions (`caseops-api-00564-hpj`,
  `caseops-web-00540-fgx`) were created at 09:41 and 09:42.

## Build Identity

- `deploy-prod.sh` identity: canonical main verified as
  `20d75e0fb1cb50078fbf910b4991bf162bfcfbac` at release preflight, post-build,
  pre- and post-backup, final pre-route, the purpose-edge and portfolio-export
  gates, post-route pre-certification, pre-provider-scheduler-resume, and pre-
  and post-QA document quiescence. It failed at post-QA bootstrap.
- API revision `caseops-api-00563-ttl`: 100% untagged traffic while it served;
  image
  `caseops-api@sha256:0f33b7bed6ef576b8166e213e009bb5bf7f173dda624d47fb5ff873bbecff6d1`.
- Web revision `caseops-web-00539-bc8`: 100% untagged traffic while it served;
  image
  `caseops-web@sha256:600ee8cb820aa628ff9c2a9f1e99cd880b5b5da79687fded1a3627a67dabdecf`.
- Pre-migration backup: operation `e33cc506-5d00-470e-a496-102d0000002f`
  (backup id `1796893113020`); migrate job `caseops-migrate-job-5h47b` (head
  unchanged).
- Pre-route jobs on the exact image:
  - `caseops-backfill-next-hearings-wbdfs`;
  - `caseops-seed-statutes-8rvjt`;
  - `caseops-seed-indian-kanoon-costs-gxtnj`;
  - `caseops-db-index-health-csln8`.
- QA gates: document quiescence `caseops-document-processing-kw5tq`
  (`qa_queues_quiescent: true`); QA bootstrap `caseops-ip-qa-bootstrap-p5g7z`,
  once for job generation 202.
- Rollback image: `caseops-api@sha256:d611ff252c8e83c70b3e28f5b55ffaebaa491a4bb61556fd0f5087cbbabf0c67`
  (`d0b11b43b`, revision `caseops-api-00562-h6r`; web `caseops-web-00538-5zv`).

## Checks

| Check | Result | Evidence |
| --- | --- | --- |
| Security gate on the release commit | pass | Security push run `48503482531` on `20d75e0fb`: success, 8 of 8 jobs. CodeQL `48503482478`, CI fast gates `48503482351` and Mobile source gates `48503482437` on the same SHA also passed |
| Complete CI suite on the exact tree | pass | CI `48487503653` on the PR head `05a4cf1c3`: success. Across all PR workflows on that head 58 checks passed and 3 were skipped by design (staging deploy, official statute evidence, review feedback post). The merge commit's tree equals the PR head's tree (`055af429a`). Scheduled CI `48508312207` on `20d75e0fb` itself: success, 39 of 40 jobs, 1 skipped |
| Canonical production deploy | fail (stopped at the last gate) | attempt 1 above. Both services were routed; verification was not dispatched |
| Exact-release production verification | not run | No `prod-verify` run exists for `20d75e0fb` |
| Private projection maintenance | not run | No maintenance pair was run for `20d75e0fb` |
| Guarded scheduler resume | not run | `caseops-private-projection-maintenance-cadence` was quiesced by this deploy and left PAUSED; the job last ran at 08:55:03Z |
| Service configuration unchanged | pass | Against `caseops-api-00562-h6r` and `caseops-web-00538-5zv`: only the image and `CASEOPS_RELEASE_SHA` differ. Scaling annotations, resources, concurrency, timeouts, container count and the other 88 API and 12 web environment names are the same |
| Public health and auth boundary | pass | on `20d75e0fb`: `/api/health` 200; `/api/auth/me` 401 |
| Public pages, read-only live check | pass | on `20d75e0fb`, 09:26-09:28Z: 15 public pages, `/sign-in` and `/app` return the statuses recorded before the release (the unknown address returns 404 as before). At 1440 and 390 px the public pages load Geist and Newsreader with no console error and no horizontal overflow; `/sign-in` loads only the product typeface |
| Same pages on the replacing release | pass | on `63e2c4e70` (`caseops-web-00540-fgx`), 12:10Z: the same 32 captures are byte-identical to those taken on `caseops-web-00539-bc8` |

## The replacing release

`63e2c4e70` contains this change and #776. Its production verification
`48519017381` (09:52-12:05Z) concluded `failure`:

- `public-pages` passed 55 of 55 (38 public content, 17 SEO); the platform
  reports passed 7 of 7.
- `test-legal-core` failed one test of invocation `test-legal-write-oct13-b`:
  `ram-2026-10-17-ip-tracker.spec.ts`, the IP18 tracker test at 393 px, at line
  154 (`toHaveCount(25)` on the family rows after "Family view"). The API
  request log shows the read behind that view,
  `GET /api/ip/portfolio/families` with the test's filters, returning 200 after
  9.18 s against a 10 s wait. The same first-page read took 3.50 s and 3.62 s
  on `43394d956`, 6.89 s and 6.52 s on `d0b11b43b`, and 7.29 s and 9.18 s on
  `63e2c4e70`. The cause of the slowdown is not established.
- `test-legal-batches` was cancelled at 11:46:09Z, at its 38-minute job limit;
  the 88 tests that had finished passed and 6 were not reached.

#777 changes no API source and the public pages do not call that read, so the
failure is not attributed to it. The triage is recorded on #776.

## Caveats

- No exact-release production verification exists for `20d75e0fb`. The
  signed-in suites did not run against it. The public surface it changes was
  verified by the read-only live check above and by the `public-pages` suite of
  the replacing release.
- `caseops-private-projection-maintenance-cadence` is PAUSED as of this record
  (12:14Z). It returns to ENABLED only through the close of a release:
  production verification success, two clean maintenance runs, then the guarded
  resume. Until then the maintenance job does not run.
- The release of `63e2c4e70` was not closed at the time of this record. Its
  sign-off, including how the scheduler returned to ENABLED at 14:40Z, is
  `release-signoff-2026-12-10-63e2c4e.md`.
- Product screens and sign-in keep the earlier look, so there is a visible
  change of typeface between the public pages and sign-in. This is the scope of
  #777, not a defect.
- No rollback was needed or run.

## Release Decision

`NO-GO` for `20d75e0fb` as a certified release. The complete CI suite on the
exact tree and the Security gate passed, both services were routed and the
change is live, but the deploy stopped before production verification was
dispatched, and the maintenance pair and guarded resume did not run. A clean
`GO` is not available without them. No defect was found in the change: its
public surface passed the read-only live check on `20d75e0fb` and the
`public-pages` suite on `63e2c4e70`.

What is still owed, by the release that closes next: a successful
exact-release production verification, the serial maintenance pair, and the
guarded resume of `caseops-private-projection-maintenance-cadence`.

## Commands

```text
scripts/deploy-prod.sh 20d75e0fb1cb50078fbf910b4991bf162bfcfbac   (attempt 1; no CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_* variables; exit 1 at post-QA bootstrap gate)
gcloud run services describe caseops-api|caseops-web --project perfect-period-305406 --region asia-south1 --format json   (before and after, compared)
gcloud logging read 'resource.labels.service_name="caseops-api" AND httpRequest.requestUrl:"/api/ip/portfolio/families" AND httpRequest.requestUrl:"query=IP18"' --project perfect-period-305406   (read-only)
gh run download 48519017381 -n prod-playwright-report-test-legal-core   (and -test-legal-batches, -public-pages)
```
