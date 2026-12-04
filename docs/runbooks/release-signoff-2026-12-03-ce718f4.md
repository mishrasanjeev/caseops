# Release Sign-Off Evidence - main 2026-12-03 (ce718f4)

- Generated at: `2026-12-03 UTC`
- Reviewer: `Sanjeev Kumar`
- Environment: `production`
- Target/deployed commit: `ce718f420785254c26b267fb991d13c45d9b69a9`
- Deployed build fingerprint: `https://api.caseops.ai/api/build` and
  `https://caseops.ai/api/release-identity` both report
  `ce718f420785254c26b267fb991d13c45d9b69a9` (API `caseops-api-00551-8bf`,
  web `caseops-web-00527-t6v`)
- Verdict: `GO with caveat`

## Scope

- Release: everything merged to `main` after `2888590b0` (production before
  this release: API `caseops-api-00549-m7p`), first-parent order:
  - #713 (`bb00d6c7a`, docs: tar 8 gap marked implemented);
  - #714 (`ce718f420`, Ram workbook "CaseOps_Bugs (lll)" 2 Dec, six rows,
    migration `20261202_0001`).
- Migration `20261202_0001` adds the assistant session status `deleted`. It is
  restore-forward only: after any conversation delete, an older API rejects
  the new status in its list schema, so roll forward, never back.
- Credentials were supplied only at runtime through workflow secrets and are
  not stored in source, logs or this file.

## Deploy history in this release

| Deploy | Result | Evidence |
| --- | --- | --- |
| `ce718f420` attempt 1 (13:34-15:04Z) | failed after routing | Backup `eb4755f3-2972-4c42-a1e4-50270000002f`, `caseops-migrate-job-6s8bq` applied `20261202_0001`, API `caseops-api-00550-4t8` and web `caseops-web-00526-jdn` routed at 100% on `ce718f420`. The 6/6 activation stopped at the court worker `activate` with "gcloud control-plane deadline exceeded": document admission was back on, court and AI admission stayed off, and the document, court, AI and case-tracking cadences stayed paused |
| `ce718f420` attempt 2 (15:10-15:33Z) | failed closed | Same error at the first worker `prepare`, before the backup; no migration, traffic or scheduler change |
| `ce718f420` attempt 3 (15:40-16:38Z) | pass | Exit 0. Rebuilt images, backup `479d8d3b-75f9-4ab7-9622-e3210000002f`, `caseops-migrate-job-hqm9s` (head unchanged), API `caseops-api-00551-8bf`, web `caseops-web-00527-t6v`; every worker admission re-enabled on the release image (document 16:28:46Z, court 16:29:34Z, AI 16:30:24Z) and the four cadences resumed |

Cause of attempts 1 and 2: the release workstation had 0.4 GB free under
peer test load, and gcloud CLI start-up took 54-86 s, beyond the 90-second
per-call limit. Peers paused their runs; with 21 GB free and
`gcloud run jobs describe` at 10.7 s, attempt 3 passed with the unchanged
script. No limit was raised. Court and AI admission were off from about
15:04Z until 16:29-16:30Z. This is the second occurrence of EH-DEPLOY-06
(`docs/STRICT_ENTERPRISE_GAP_TASKLIST.md`).

## Build Identity

- Commit `ce718f420` (tree `28812c73cf33c64c7208b224de93e94b0aae2f1d`) is the
  #714 merge commit; the complete CI suite ran on this exact commit.
- `deploy-prod.sh` identity: canonical main verified at every gate
  (pre-backup, post-backup pre-migration, post-build, final pre-route,
  post-route, pre-provider-scheduler-resume, post-QA bootstrap, pre-QA
  dispatch) as `ce718f420785254c26b267fb991d13c45d9b69a9`.
- API revision `caseops-api-00551-8bf`, 100% untagged traffic, image
  `caseops-api@sha256:4b8233fe5bc4dcc93a3f4e9dbbce8bd30f05a19e863b498808022b6a9c8fcfab`,
  `CASEOPS_RELEASE_SHA=ce718f420785254c26b267fb991d13c45d9b69a9`.
- Web revision `caseops-web-00527-t6v`, 100% untagged traffic, image
  `caseops-web@sha256:6b83e9646eb359439cfd7f973fd7a3aff86d0b34de77f8c9a26d662bbddccc8f`.
- Pre-route jobs on the exact image (attempt 3):
  `caseops-backfill-next-hearings-vjvn9`, `caseops-seed-statutes-rhwhs`,
  `caseops-seed-indian-kanoon-costs-q8kl5`, `caseops-db-index-health-k8lgw`;
  QA bootstrap `caseops-ip-qa-bootstrap-bbpf5` once for job generation 190.

## Checks

| Check | Result | Evidence |
| --- | --- | --- |
| Security gate on the release commit | pass | Security push run `47069674086` on `ce718f420`: success. CodeQL `47069673671`, CI fast gates `47069673668` and Mobile source gates `47069673927` on the same SHA also passed |
| Complete CI suite on the exact commit | pass | CI `workflow_dispatch` `47069757038` on `ce718f420`: success. #714 PR checks on head `9b6104664` at merge: 74 passed, 2 skipped, none failed, after the shard-7 AUTOCOMMIT fix (`7652abe7f`), the PostgreSQL shard rebalance (`567c5a91a`) and the SaaS invoice spec fix (`5b4f86a8e`) |
| Docker acceptance | caveat | `scripts/verify-docker.ps1` PASS on `1af1d4cf9` (detached worktree): migrations to `20261202_0001` and index health ok; PostgreSQL acceptance 8/8 children (4,332 cases, 0 failures, 0 skips); Playwright limited to the new journeys, 8 passed and 1 skipped (the production-only matter 9587 check). Two local PostgreSQL sessions also passed (21/21 and 123/123). Later commits (`7652abe7f`, `65c4e5d13`, `567c5a91a`, `5b4f86a8e` and the #715 merge) have CI and production evidence but no Docker run |
| Canonical production deploy | pass | `deploy-prod.sh ce718f420785254c26b267fb991d13c45d9b69a9` attempt 3 exited 0 (attempts 1 and 2 above) |
| Exact-release production verification | pass | prod-verify `47152949606` (`workflow_dispatch`, 16:38-19:49Z): success on all 17 suites (tester, tester-catalog, tester-index, test-legal-readonly, legacy, supporting, patent-statute, public-pages, test-legal-write-oct13-a/b, batch3, batch4, batch5, nov27-a, nov27-b, uday-nov29, ram-dec02) and exact-release evidence recorded. ram-dec02 desktop 6/6 and mobile 1/1, supporting research-answer 7/7; none skipped, all on the first attempt. The scheduled read-only statute job is skipped by design on dispatch |
| Private projection maintenance | pass | `caseops-private-projection-maintenance-gs5bf` (19:52-19:58Z, clean, rebuild count 3) then `caseops-private-projection-maintenance-fnd5b` (19:59-20:00Z, clean, rebuild count 0), serial and after prod-verify; no blocker, deferred repair, pending or failed event, truncated scan or SLO breach |
| Guarded scheduler resume | pass | unmodified `scheduler_inventory.py resume` at `ce718f420`, image `caseops-api@sha256:4b8233fe…fcfab`, qa run `47152949606`: `result: pass`, exit 0; evidence names QA API revision `caseops-api-00551-8bf`, QA completed 2026-12-03T19:49:00Z, rebuild counts [3, 0] |
| Recurring cadences | pass | document processing, court sync, AI jobs and `case-tracking-poll-1800-ist` ENABLED after the deploy; `caseops-private-projection-maintenance-cadence` ENABLED (every 5 minutes, Asia/Kolkata) after the resume at 20:01Z |
| Public health and auth boundary | pass | `/api/health` 200; `/api/auth/me` 401 |
| Worker bindings | pass | `caseops-document-processing`, `caseops-court-sync` and `caseops-ai-jobs` on image `…4b8233fe5bc4…` with admission `true` |

## Bug workbook

- CaseOps_Bugs (lll), Ram, 2 Dec (6 rows): all six Properly fixed on
  prod-verify `47152949606` (`docs/STRICT_BUG_TASKLIST_2026-04-22.md`).
  BUG-001 keeps an owner-only check: a new paid OCR & Translate and the
  translated PDF download are proven against the offline provider double only.

## Caveats

- Docker acceptance ran on `1af1d4cf9` with only the new journeys; the later
  commits listed above have CI and production evidence but no Docker run.
- Two deploy attempts stopped on gcloud deadlines caused by workstation memory
  exhaustion; court and AI admission were off for about 85 minutes. There is
  still no supported restore for a stop between `prepare` and `activate`
  (EH-DEPLOY-06, Missing).
- Owner-only checks: a new OCR & Translate and the translated PDF through the
  paid provider (BUG-001); Ask Workspace answers from a paid model (the
  production journey uses the deterministic offline model).
- Product decisions reported, not changed: default hearing reminder
  recipients, compliance review recipients, the outside-counsel tab excluded
  from Ask Workspace, court number absent from calendar, Today and mobile, and
  the matter overview missing filing number and owner.
- Main-push CI runs fast gates only (EH-CI-2026-11-26); complete-suite
  evidence is the CI dispatch on the exact commit.

## Release Decision

`GO with caveat`. Exact build identity is proven by the deploy gates, the
`/api/build` and `/api/release-identity` readback and the revision environment.
Security, the complete CI suite on the exact commit, the exact-release
prod-verify, projection maintenance and the guarded resume passed. The caveats
are the partial Docker run, the admission outage between deploy attempts, and
the owner-only paid-provider checks.

## Commands Run

```text
git log --first-parent --oneline 2888590b0..ce718f420
gh pr merge 714 --merge
gh run view 47069674086
gh workflow run ci.yml --ref main   (run 47069757038 on ce718f420)
env -u CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_INPUT -u CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_OPERATION_ID bash scripts/deploy-prod.sh ce718f420785254c26b267fb991d13c45d9b69a9   (three attempts)
gh run view 47152949606
gh run download 47152949606 -n prod-playwright-report-ram-dec02
gh run download 47152949606 -n prod-playwright-report-supporting
gcloud run jobs execute caseops-private-projection-maintenance --project perfect-period-305406 --region asia-south1 --wait   (twice, serially)
python scripts/scheduler_inventory.py resume --scheduler caseops-private-projection-maintenance-cadence --project perfect-period-305406 --region asia-south1 --image asia-south1-docker.pkg.dev/perfect-period-305406/caseops-images/caseops-api@sha256:4b8233fe5bc4dcc93a3f4e9dbbce8bd30f05a19e863b498808022b6a9c8fcfab --release-sha ce718f420785254c26b267fb991d13c45d9b69a9 --qa-run-id 47152949606
gcloud scheduler jobs describe <cadence> --project perfect-period-305406 --location asia-south1
curl -s -o /dev/null -w '%{http_code}' https://api.caseops.ai/api/auth/me
gcloud run jobs describe caseops-document-processing --project perfect-period-305406 --region asia-south1 --format json
```
