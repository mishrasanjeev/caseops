# Release Sign-Off Evidence - main 2026-12-01 (f43742e)

- Generated at: `2026-12-01 UTC`
- Reviewer: `Sanjeev Kumar`
- Environment: `production`
- Target/deployed commit: `f43742e8eb94fb87c9ea34f018aadad684a89f4c`
- Deployed build fingerprint: `https://api.caseops.ai/api/build` and
  `https://caseops.ai/api/release-identity` both report
  `f43742e8eb94fb87c9ea34f018aadad684a89f4c` (API `caseops-api-00544-n87`,
  web `caseops-web-00520-n28`)
- Verdict: `GO with caveat`

## Scope

- Release: everything merged to `main` after `7744d2214` (production before
  this release train: API `caseops-api-00542-8zw`, web `caseops-web-00518-bkv`),
  first-parent order:
  - #679 (`3cd7da027`, docs: EH-CI-2026-11-26 marked implemented);
  - #683 (`22b556488`, docs: the `48ba32355` release record, the BUG-012
    verdict and EH-DEPLOY-06);
  - #682 (`88604f759`, docs: Caseops Bugs (2) row 1 closed on the `7744d2214`
    release);
  - #692 (`e3615e032`, single-parent squash of `release/batch-20261129` head
    `6c24e9148`);
  - #695 (`8a8f5932d`, release spec races for BUG-012 and BUG-003);
  - #697 (`7fc7c2914`, bare section placed from the judgments that cite it;
    unique July 15 notice bytes; folds in the closed #696);
  - #698 (`f43742e8e`, bench and judge alias pickers add only to an entry the
    search still lists; Nov 27 nova row 1).
- #692 carries these PRs, each closed unmerged after the batch landed:

| PR | Head merged into the batch | Change |
| --- | --- | --- |
| #690 | `e525d745d` | PDF contrast helper ignores neighbouring glyphs' pixels |
| #688 | `6185827c4` | Windows mobile dependency audit inside its job budget |
| #689 | `b257878d2`, then `55fef5eb7` | DataTable rows open through a link (A22) |
| #687 | `17f8a52c6` | Repeal status on the Act option and attached references |
| #674 | `2756484e6` | Research answers: focus provision, durable AI jobs (migration `20261126_0201`) |
| #686 | `48425dbc3` | Uday workbook rows and API-only write gaps |
| #684 | `e8787c9ff` | Matter panel search kept before the first debounce |
| #680 | `be71ea1ac`, then `ce468bce5` | Repealed-law caution in research and recommendation prompts |
| #685 | `694aa9c89` | Authority snippets drawn from the judgment's own text |
| #676 | `d98d36fbf` | OCR and translation in seven more languages |
| #678 | `463d939c4`, then `bd8cb9a91` | Nov 27 workbook rows, UnicodePDF fallback-font fix (migrations `20261127_0001`, `_0002`, `_0006`, `_0007`) |

- Excluded: #681 and #691 (open drafts, held for the next release); #694
  (open draft, branding P1 fixes); #699 and #700 (opened after this release).
- Credentials were supplied only at runtime through workflow secrets and are
  not stored in source, logs or this file.

## Deploy history in this train

| Deploy | Result | Evidence |
| --- | --- | --- |
| `8a8f5932d` (#692 + #695) | deployed; prod-verify failed | API `caseops-api-00543-mpt`, web `caseops-web-00519-8dg`. prod-verify `46432026007`: three failures, all fixed before the next deploy: the July 15 sent-notice test reused fixed file bytes that the Nov 27 duplicate-file rule refuses (test data, #697); a bare "section 138" research answer had no focus on the no-vector search path (product, #697); the bench alias picker kept a stale pick after a search (product, nova row 1, #698) |
| `f43742e8e` attempt 1 | failed closed before migration | worker-drain stop proof: "instance-count API evidence is unavailable" during the document worker `preflight`; no job, scheduler or traffic change |
| `f43742e8e` attempt 2 | failed closed before migration | same error during the court worker `prepare`, after the document worker `prepare` had disabled document admission; production kept serving `8a8f5932d` |
| `f43742e8e` attempt 3 | pass | exit 0; an observe-only urllib hook logged no failed Monitoring request. Every worker admission re-enabled on the release image |

The stop-proof failure is intermittent and its cause was not logged: five
manual rounds of the same 36-revision proof (180 requests) were clean, all
under 3 s. Draft PR #700 names the cause in the error and retries only
transient failures within the existing deadline.

## Build Identity

- Tree identity: `f43742e8e^{tree}` == the #698 CI merge ref `84a54b8e2`
  tree == `ab52558b52d24d7fc7d51a0b89a12a520da39cec`, so #698 PR CI tested
  this exact tree.
- `deploy-prod.sh` identity: canonical main verified at every gate (post-build,
  post-backup, final pre-route, post-QA bootstrap, pre-QA dispatch) as
  `f43742e8eb94fb87c9ea34f018aadad684a89f4c`.
- API revision `caseops-api-00544-n87`, 100% untagged traffic, image
  `caseops-api@sha256:a5563c6a8c227d481c6d6e25c2bb3da06190040063fbcc7575ac5f09af10a8c1`,
  `CASEOPS_RELEASE_SHA=f43742e8eb94fb87c9ea34f018aadad684a89f4c`.
- Web revision `caseops-web-00520-n28`, 100% untagged traffic, image
  `caseops-web@sha256:51c49db70b7f08de1d01ef146c03d47ca3e48cc3417408e960b2854cc3130f14`.
- Migration: #695, #697 and #698 add no migrations. The `8a8f5932d` deploy
  applied the five #692 migrations
  (`20261126_0101 -> 20261127_0001 -> 20261127_0002 -> 20261127_0006 ->
  20261127_0007 -> 20261126_0201`). This deploy took pre-migration backup
  operation `e6156ca3-341e-4129-a23e-6f880000002f` and ran
  `caseops-migrate-job-hhxqx` (head unchanged).
- Pre-route jobs on the exact image: `caseops-backfill-next-hearings-nmndf`,
  `caseops-seed-statutes-dz5tl`, the Indian Kanoon price schedule seed,
  `caseops-db-index-health-cwd4x`; QA bootstrap
  `caseops-ip-qa-bootstrap-v7rt8` once for job generation 183.

## Checks

| Check | Result | Evidence |
| --- | --- | --- |
| Security gate on the release commit | pass | Security push run `46521084901` on `f43742e8e`: success. CodeQL `46521084897`, CI fast gates `46521084781` and Mobile source gates `46521084811` on the same SHA also passed |
| Complete CI suite on the exact tree | pass | #698 PR CI `46483223275` on merge ref `84a54b8e2` (tree identical to `f43742e8e`): all checks green on attempt 2. Attempt 1: app-chromium hit its 60-minute job limit after 755 of 831 tests with 0 failures, and a Windows runner readiness probe failed before its tests; only those jobs were rerun |
| Docker acceptance | caveat | One run on `6c24e9148` (the #692 tree): PostgreSQL + pgvector 8/8 groups; browser stage app-chromium shard 1/2 only (131 of 198 spec files). Shard 2/2 and app-mobile did not run in Docker. The owner accepted deploying without a second Docker run |
| Superseded PRs | pass | #674 #676 #678 #680 #684 #685 #686 #687 #688 #689 #690 #696 closed unmerged; #681 #691 #694 open and absent from the tree |
| Canonical production deploy | pass | `deploy-prod.sh f43742e8eb94fb87c9ea34f018aadad684a89f4c` attempt 3 exited 0 (attempts 1 and 2 failed closed, above) |
| Exact-release production verification | pass | prod-verify `46531760492` (`workflow_dispatch`, 2026-11-30 22:55Z to 2026-12-01 01:52Z): success on all 17 suites (tester, tester-catalog, tester-index, test-legal-readonly, legacy, supporting, patent-statute, public-pages, test-legal-write-oct13-a/b, batch3, batch4, batch5, nov27-a, nov27-b, uday-nov29) and exact-release evidence recorded. The scheduled read-only statute job is skipped by design on dispatch. Every Nov 27 and Uday test passed on its first attempt |
| Private projection maintenance | pass | `caseops-private-projection-maintenance-kvcjw` (01:54-02:00Z, clean rebuild, rebuild count 3) then `caseops-private-projection-maintenance-6vz2d` (02:00-02:00:51Z, rebuild count 0), serial and after prod-verify |
| Guarded scheduler resume | pass | unmodified `scheduler_inventory.py resume` at `f43742e8e`, image `caseops-api@sha256:a5563c6a…10a8c1`, qa run `46531760492`: `result: pass`, exit 0; evidence names QA API revision `caseops-api-00544-n87`, QA completed 2026-12-01T01:52:08Z, rebuild counts [3, 0] |
| Recurring cadences | pass | document processing, court sync, AI jobs and `case-tracking-poll-1800-ist` ENABLED after the deploy; `caseops-private-projection-maintenance-cadence` ENABLED (every 5 minutes, Asia/Kolkata) after the resume |
| Public health and auth boundary | pass | `/api/health` 200; `/api/auth/me` 401 against 404 for an unknown sibling route |
| Worker bindings | pass | `caseops-document-processing`, `caseops-court-sync` and `caseops-ai-jobs` on image `…cc7575ac5f09af10a8c1` with admission `true` |

## Bug workbooks

- Caseops Bugs 27 Nov (14 rows): 10 Properly fixed, 2 Partially fixed
  (ENH-001 until #694 ships; nova 8, no real Microsoft 365 tenant sign-in),
  2 Inconclusive (BUG-001 and BUG-002 need a signed-in owner OCR run; the
  no-paid boundary is the limit of automation).
- Uday Nov 29 (5 rows): rows 1 to 4 Properly fixed on prod-verify
  `46531760492` (desktop 8/8, mobile 3/3); row 5 (SEO) Inconclusive until
  Search Console shows indexing.

## Caveats

- Docker acceptance covered shard 1/2 only; the BUG-012 spec fix (#695) and
  the #697/#698 changes have CI and production evidence but no Docker run.
- Two accepted P1 review findings in
  `apps/api/src/caseops_api/services/document_branding.py` ship in this
  release: a revoked admin's in-flight branding upload can still publish, and
  an uncertain commit outcome can delete stored image bytes that a saved
  branding row references. The fix is draft PR #694.
- Repo-wide: no actor fence re-checks a native device revoked mid-request
  (recorded in #694).
- Owner-only checks: live OCR in the new languages and of the reported JPG
  (BUG-001, BUG-002), translation with the paid providers, and signed-in
  research questions on the Voyage vector path. Production automation verifies
  paid-provider journeys only up to the no-paid boundary.
- The worker-drain stop proof failed closed twice on an unlogged Monitoring
  transport error (draft PR #700).
- The app-chromium CI job runs close to its 60-minute limit even when every
  test passes.
- Main-push CI runs fast gates only (EH-CI-2026-11-26); complete-suite
  evidence is the #698 PR CI on the identical tree.

## Release Decision

`GO with caveat`. Exact build identity is proven by the deploy gates, the
`/api/build` and `/api/release-identity` readback, the revision environment and
tree equality with the #698 CI merge ref. Security, complete CI on the exact
tree, the exact-release prod-verify, projection maintenance and the guarded
resume passed. The caveats are the partial Docker run, the two open branding
P1s fixed in #694, the native-device revocation gap, the owner-only
paid-provider checks, and the intermittent stop-proof failure.

## Commands Run

```text
git log --first-parent --oneline 7744d2214..f43742e8e
git rev-parse f43742e8e^{tree} refs/remotes/pr698merge^{tree}
gh pr checks 698
gh run rerun 46483223275 --failed
gh pr merge 698 --merge
gh run view 46521084901
env -u CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_INPUT -u CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_OPERATION_ID bash scripts/deploy-prod.sh f43742e8eb94fb87c9ea34f018aadad684a89f4c   (three attempts)
gh run view 46531760492
gcloud run jobs execute caseops-private-projection-maintenance --project perfect-period-305406 --region asia-south1 --wait   (twice, serially)
python scripts/scheduler_inventory.py resume --scheduler caseops-private-projection-maintenance-cadence --project perfect-period-305406 --region asia-south1 --image asia-south1-docker.pkg.dev/perfect-period-305406/caseops-images/caseops-api@sha256:a5563c6a8c227d481c6d6e25c2bb3da06190040063fbcc7575ac5f09af10a8c1 --release-sha f43742e8eb94fb87c9ea34f018aadad684a89f4c --qa-run-id 46531760492
curl -s -o /dev/null -w '%{http_code}' https://api.caseops.ai/api/auth/me
gcloud run jobs describe caseops-document-processing --project perfect-period-305406 --region asia-south1 --format json
```
