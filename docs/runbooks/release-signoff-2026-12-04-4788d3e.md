# Release Sign-Off Evidence - main 2026-12-04 (4788d3e, closes 7414aad)

- Generated at: `2026-12-04 UTC`
- Reviewer: `Sanjeev Kumar`
- Environment: `production`
- Target/deployed commit: `4788d3e623401cbed4950c84e2fd633a6f09f9c7`
- Deployed build fingerprint: `https://api.caseops.ai/api/build` and
  `https://caseops.ai/api/release-identity` both report
  `4788d3e623401cbed4950c84e2fd633a6f09f9c7` (API `caseops-api-00554-rd4`,
  web `caseops-web-00530-gpd`)
- Verdict: `GO with caveat`

## Scope

- Two releases after `9c99f650a` (production before them: API
  `caseops-api-00552-ns6`). `7414aad96` failed its exact-release prod-verify
  on a row 6 defect and was never closed; `4788d3e62` fixed it and closes both.
- `7414aad96`, first-parent:
  - #723 (`28fd6bd48`, docs: Ram 2 Dec workbook release record);
  - #727 (`b0307ca82`, docs: 9c99f65 release sign-off);
  - #721 (`7414aad96`, Aishwarya workbook "Caseops Bugs (5)" 3 Dec, six rows,
    migration `20261203_0040`).
- `4788d3e62`: #731 (row 6 document delete with queued processing; batch4
  journal-feed spec). The owner chose to ship it alone, before the IP stack
  (#724-#726).
- Migration `20261203_0040` is additive. It records a retained removal on
  matter documents (`removed_at`, `removed_by_membership_id`,
  `removal_reason`), and documents are never hard-deleted. An older API ignores
  those columns and would list removed documents again, so roll forward.
- Credentials were supplied only at runtime through workflow secrets and are
  not stored in source, logs or this file. Both deploys ran without the
  `CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_*` variables.

## Deploy history in this release

| Deploy | Result | Evidence |
| --- | --- | --- |
| `7414aad96` (11:55-12:41:42Z) | deployed; prod-verify failed | `deploy-prod.sh` exited 0 on the first attempt. Backup operation `a6525b0c-ef54-4fe5-aa8d-a7520000002f` (id `1796386126758`); `caseops-migrate-job-rg7zt` applied `20261203_0040`; API `caseops-api-00553-pvs` (`caseops-api@sha256:c007743999795a05b76da514d11ddfc39136d41febf53c2bc4b222d4ba35734a`), web `caseops-web-00529-w2c`. Prod-verify `47336609928` failed 4 of 18 suites (Checks below); the private-projection cadence stayed paused |
| `4788d3e62` (19:03-20:23:11Z) | pass | `deploy-prod.sh` exited 0 on the first attempt. Backup operation `e92bfd27-09e9-42e1-ac00-2c630000002f` (id `1796412080095`); `caseops-migrate-job-mrqrw` (head unchanged); API `caseops-api-00554-rd4`, web `caseops-web-00530-gpd` |

## Build Identity

- Commit `4788d3e62` is the #731 merge commit, with parents `7414aad96` and
  `eab8c8d0c` and tree `19c8b696e5f25ff7c4527a5860f24ebbcf758296`. That tree is
  identical to merge ref `6737118a` (`eab8c8d0c` into `7414aad96`), on which
  #731's PR CI `47383626786` passed 78 of 78 checks: 13 API shards, 32
  PostgreSQL shards, web, Windows web and the four Playwright app partitions.
  Main did not move between that run and the merge, so no separate full-CI
  dispatch was needed (owner instruction "skip the extra full CI run if the
  tree matches"; precedent `release-signoff-2026-12-03-2888590.md`).
- `deploy-prod.sh` identity: canonical main verified as `4788d3e62...` at
  every gate, from release preflight through post-build, backup, final
  pre-route, QA quiescence, post-QA bootstrap and pre-QA dispatch.
- API revision `caseops-api-00554-rd4`: 100% untagged traffic, image
  `caseops-api@sha256:efa4ab5d6f66c21f87a7aaed31baabedca215969fc49409e6e377f8bb604e69b`,
  `CASEOPS_RELEASE_SHA=4788d3e623401cbed4950c84e2fd633a6f09f9c7`.
- Web revision `caseops-web-00530-gpd`: 100% untagged traffic, image
  `caseops-web@sha256:67b69f2c3bc3faebe3cb11223b7ccb172cee6a9782f98f32a56113d65928b643`.
- Pre-route jobs on the exact image: `caseops-backfill-next-hearings-b8p5s`,
  `caseops-seed-statutes-mkqpc`, `caseops-seed-indian-kanoon-costs-bx2lv`,
  `caseops-db-index-health-jw7tj`.
- QA: document quiescence `caseops-document-processing-lp7m2`; QA bootstrap
  `caseops-ip-qa-bootstrap-49ng6`, run once for job generation 193.
- Rollback image: `caseops-api@sha256:c007743999795a05b76da514d11ddfc39136d41febf53c2bc4b222d4ba35734a`
  (`7414aad96`; row 6 delete answers 503 there). Roll forward.

## Checks

| Check | Result | Evidence |
| --- | --- | --- |
| Security gate on the release commit | pass | Security push run `47403280140` on `4788d3e62`: attempt 1 failed only because the gitleaks image pull from ghcr.io returned `EOF` (no scan ran); attempt 2 succeeded on all jobs. On `7414aad96`: `47303633925` success |
| Complete CI on the exact tree | pass | `4788d3e62`: tree identity with PR CI `47383626786`, 78/78 (Build Identity). `7414aad96`: dispatch `47303701045` succeeded on attempt 2. Attempt 1 failed one of 354 app-chromium-2 tests: bulk-update preview answered 503 under SQLite. The mechanism was reproduced before the rerun (Caveats) |
| Docker acceptance | caveat | `verify-docker.ps1` on `7414aad96` (detached worktree): all 8 native PostgreSQL children passed. Browser shard 1/2: 434 passed, 1 failed, 8 skipped. The failure was `hari-2026-06-09-bugs.spec.ts:105`, a strict-mode match on the GSTIN text that the branding preview also prints; the spec is fixed in this docs PR. Shard 2/2 did not run. There was no Docker run on `4788d3e62` |
| Canonical production deploy | pass | `deploy-prod.sh 4788d3e62...` exited 0 on the first attempt |
| Exact-release production verification | pass | prod-verify `47418038237` (`workflow_dispatch` on `4788d3e62`, 20:23-23:13Z): success on all 20 jobs and all 18 suites, each on the first attempt. `nova-dec03` passed 6/6 desktop and 6/6 phone with none skipped; exact-release evidence recorded. On `7414aad96`, prod-verify `47336609928` failed four suites: `nova-dec03` (row 6 503, the defect fixed by #731), `batch4` (stale journal-feed spec, fixed by #731), `test-legal-write-oct13-a` (journal-watch member lock and a cold start) and `patent-statute` (scanner-burst cold start). All four passed on `4788d3e62` |
| Private projection maintenance | pass | Serial, after prod-verify, on image `sha256:efa4ab5d...e69b`. `caseops-private-projection-maintenance-vszh8` (23:24:21-23:31:11Z): status `ok`, 3 rebuilds (`3af2e297`, `6d610b43`, `b9de7c48`), no blockers on any of 9 tenants, scan not truncated. Then `caseops-private-projection-maintenance-q4nz8` (23:32:18-23:32:47Z): status `ok`, 0 rebuilds, no blockers |
| Guarded scheduler resume | pass | Unmodified `scheduler_inventory.py resume` at `4788d3e62`, qa run `47418038237`: `result: pass`, exit 0. Evidence names QA API revision `caseops-api-00554-rd4`, QA completed 2026-12-04T23:13:45Z, executions [`vszh8`, `q4nz8`], rebuild counts [3, 0] |
| Recurring cadences | pass | ENABLED: private-projection maintenance, document processing, court sync, AI jobs, `case-tracking-poll-1800-ist` and IP journal watch. Workers `caseops-document-processing`, `caseops-court-sync` and `caseops-ai-jobs` run image `sha256:efa4ab5d6f66...` |
| Public health and auth boundary | pass | `/api/health` 200; `/api/auth/me` 401 |

## Bug workbook

- Caseops Bugs (5), Aishwarya (nova-legal, verified as the test-legal tester),
  3 Dec, 6 rows: all six Properly fixed on prod-verify `47418038237`
  (`docs/STRICT_BUG_TASKLIST_2026-04-22.md`). Row 6 reopened on `7414aad96`
  and was fixed in `4788d3e62`.

## Caveats

- `7414aad96` served production from 12:41Z to 20:23Z. During that window,
  deleting a document whose processing was still queued answered 503.
- Docker acceptance is partial: one pre-existing spec failure on `7414aad96`
  (fixed here), shard 2/2 not run, and no Docker run on `4788d3e62`. The six
  rows are proven on production PostgreSQL by `nova-dec03`.
- `7414aad96` full CI attempt 1 hit a SQLite-only race. Under SQLite a
  SAVEPOINT opens a DEFERRED transaction, and its write fails at once
  (SQLITE_BUSY_SNAPSHOT) when another request commits. Production PostgreSQL is
  not exposed. The fix (`BEGIN IMMEDIATE` at the engine) is draft PR #729.
- Test-legal logins can answer 503 for the length of the journal-watch run
  (:45 on even UTC hours, 19 s to 4 min today). Source fix in PR #725
  (`6203c3e85`), released in `016c57e7a` on 2026-12-06. Production verdict:
  **Inconclusive**, per the release-owner correction in #733 comment
  [7450546754](https://github.com/mishrasanjeev/caseops/pull/733#issuecomment-7450546754).
  The feed has not taken that member lock since the deploy, so faster empty
  runs and clean sign-ins in other workspaces are not acceptance. The
  PostgreSQL regression in draft #744 covers the code only; the production
  outcome is still unverified.
- Cold starts under request bursts (EH-EDGE-01, Partially implemented): a
  scanner burst and page fan-out queued requests 21-31 s on starting
  instances. The owner-approved edge policy `caseops-api-edge` has blocked
  non-`/api` paths at the edge since 2026-12-05 01:02Z; legitimate bursts
  remain.
- Main-push CI runs fast gates only (EH-CI-2026-11-26). The complete-suite
  evidence is the PR CI on the identical tree.

## Release Decision

`GO with caveat`. `4788d3e62` serves 100% of API and web traffic, proven by
the deploy gates, the `/api/build` and `/api/release-identity` readback and
the revision environment. The complete suite on the identical tree, the
Security gate, the canonical deploy, exact-release prod-verify (all six
workbook rows on desktop and phone), the serial maintenance pair and the
guarded resume all passed. The caveats are the partial Docker acceptance, the
row 6 outage window on `7414aad96`, and the open adjacent gaps above.

## Commands Run

```text
gh pr merge 721 --merge --match-head-commit c8d4312d0537c2c7025c4c967e44c78afe17deb7
gh workflow run ci.yml --ref main   (47303701045 on 7414aad96; gh run rerun --failed)
bash scripts/deploy-prod.sh 7414aad96073adba4cbc1cec699423746b6cb952
powershell.exe -File scripts/verify-docker.ps1 -ResultsDirectory <scratch>   (detached worktree at 7414aad96)
gh pr merge 731 --merge --match-head-commit eab8c8d0c1c2bc834eb5d6385d8dfecc1a6fda55
git rev-parse 4788d3e62^{tree} 6737118a^{tree}   (both 19c8b696e5f25ff7c4527a5860f24ebbcf758296)
gh run rerun 47403280140 --failed   (gitleaks image pull EOF)
bash scripts/deploy-prod.sh 4788d3e623401cbed4950c84e2fd633a6f09f9c7   (no CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_* variables)
gh run view 47418038237; gh run download 47418038237 -n prod-playwright-report-nova-dec03
gcloud run jobs execute caseops-private-projection-maintenance --project perfect-period-305406 --region asia-south1 --wait   (twice, serially)
python scripts/scheduler_inventory.py resume --scheduler caseops-private-projection-maintenance-cadence --project perfect-period-305406 --region asia-south1 --image asia-south1-docker.pkg.dev/perfect-period-305406/caseops-images/caseops-api@sha256:efa4ab5d6f66c21f87a7aaed31baabedca215969fc49409e6e377f8bb604e69b --release-sha 4788d3e623401cbed4950c84e2fd633a6f09f9c7 --qa-run-id 47418038237
gcloud scheduler jobs describe <cadence> --project perfect-period-305406 --location asia-south1
curl -s https://api.caseops.ai/api/build; curl -s https://caseops.ai/api/release-identity
```
