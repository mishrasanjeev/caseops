# Release Sign-Off Evidence - main 2026-11-28 (48ba323)

- Generated at: `2026-11-29 01:32 UTC`
- Reviewer: `Sanjeev Kumar`
- Environment: `production`
- Target/deployed commit: `48ba3235565e0433e28acb166152a83d4a7d2e1e`
- Verdict: `GO with caveat`
- Bug verdict: `BUG-012 production reopen race (test harness) Properly fixed`

## Scope

- Release: everything merged to `main` after `53384c2ad`, first-parent order:
  #673 (`daf095f79`, complete CI suite off main pushes), #666 (`10475dd45`,
  CI flake fixes), #671 (`ec6765212`, OCR and translation live-verification
  ledger), #669 (`4232db62a`, section-level vector retrieval over verified
  statute text, migration `20261126_0101`) and #677 (`48ba32355`, BUG-012
  reopen race test fix).
- `4232db62a` was deployed first and is recorded below as superseded: its
  exact-release prod-verify failed on the test race that #677 fixes.
- Credentials were supplied only at runtime through workflow secrets and are
  not stored in source, logs or this file.

## Build Identity

- Full commit `48ba3235565e0433e28acb166152a83d4a7d2e1e` merges #677 head
  `b5d42622ab5b038bcecf26f748145267948593a4` into `4232db62a`. Both commits
  have tree `19fa2da773d79a2d8e6670a1c6a846786e1386ee`.
- `deploy-prod.sh` identity readback: `api=48ba323
  revision=caseops-api-00541-5t6 web=48ba323 (matches HEAD 48ba323; rule
  governance explicitly true)`.
- API revision `caseops-api-00541-5t6`, 100% untagged traffic, image
  `caseops-api@sha256:37bb453c8f72a05484274efde42933ec69f0b45861a4da364086328916bc6fba`.
- Web revision `caseops-web-00517-p2t`, 100% untagged traffic, image
  `caseops-web@sha256:bc68370e7ae38f5e2631ebf630c392ce6b7c607dd1656145f2b24e048ad8bd04`.
- Migration: `caseops-migrate-job-ths9w` (the `4232db62a` deploy) ran
  `20261124_0002 -> 20261126_0101`. `caseops-migrate-job-r9ffj` (this deploy)
  found the database at head and ran no upgrade.
- The guarded scheduler resume re-read the serving API revision
  (`caseops-api-00541-5t6`, the sole 100% traffic target) and its image before
  it enabled the cadence.
- Production has since moved to `7744d2214` (API `caseops-api-00542-8zw`, web
  `caseops-web-00518-bkv`), released separately, so live `/api/build` no
  longer reports this release.

## Checks

| Check | Result | Evidence |
| --- | --- | --- |
| Security gate on the release commit | pass | Security push run `46083193099`, the only Security run on `48ba3235`; the CodeQL and fast-gate CI push runs also passed |
| Complete CI suite on the exact tree | pass | PR #677 CI on `b5d42622a` (identical tree): 66 passed, 2 skipped by design (staging deploy, review-feedback job). Nightly CI `46099154141` on `3eeaa069`, which contains this commit, succeeded with 53 jobs passed and 1 skipped |
| Canonical production deploy | pass | `deploy-prod.sh 48ba3235565e0433e28acb166152a83d4a7d2e1e` exited 0; `activate` re-enabled admission for the document and court workers |
| Exact-release production verification | pass | prod-verify `46089627420` (`workflow_dispatch` for `48ba3235`): every suite passed and the exact-release evidence job ran; the schedule-only statute check skipped by design |
| BUG-012 in production | pass | batch4 `BUG-012 Ram finds a docket beyond the first 50 ...` (desktop) and `BUG-012 [mobile] ...` passed; all four batch4 invocations completed |
| Private projection maintenance | pass | `caseops-private-projection-maintenance-z6vnl` then `-qkmjq`, serial and after prod-verify: status `ok`, `release_blocked` false, `rebuild_count` 3 then 0, 9 companies with no blockers, failed or pending events |
| Guarded scheduler resume | pass | unmodified `scheduler_inventory.py resume` at `48ba3235` returned `result: pass`; the cadence is ENABLED |
| Recurring cadences | pass | private projection, document processing, court sync and `case-tracking-poll-1800-ist` all ENABLED after the resume |
| Public health and auth boundary | pass | `/api/health` ok; `/api/auth/me` 401 against 404 for an unknown sibling route |
| Document worker binding | pass | `caseops-document-processing` on the release image with admission true; Sarvam OCR, Google Translation (`us-central1`) and the `caseops-sarvam-api-key` secret reference unchanged |

## Superseded Deploy: 4232db62a

- Attempt 1 stopped at `scheduler_inventory.py quiesce` with "gcloud
  control-plane deadline exceeded", after both `document_worker_release.py
  prepare` calls had set worker admission false. API and web were unchanged
  (`caseops-api-00539-5fm` and `caseops-web-00515-2sx` on `53384c2ad`) and no
  scheduler had been paused. Both admission flags were restored with `gcloud
  run jobs update <job> --update-env-vars <flag>=true` and read back true with
  the job image unchanged. Recorded as EH-DEPLOY-06.
- Attempt 2 exited 0: API `caseops-api-00540-ccj`, web `caseops-web-00516-z8r`,
  image
  `caseops-api@sha256:3c867dc6bb76aef224e138d1d7a40219d4465f47cf14e2212f3ac672b3a5aee7`.
- Its exact-release prod-verify `46051558103` failed batch4 BUG-012 on both
  attempts at `tests/e2e/ram-2026-10-31-registry.spec.ts:404:36`. The
  private-projection cadence stayed paused and the release was never
  certified. `48ba32355` replaced it.

## Caveats

- #669 ships disabled. `CASEOPS_STATUTE_SEMANTIC_RETRIEVAL_ENABLED` defaults
  to false, and the paid Voyage backfill and enablement are owner steps in
  `docs/runbooks/statute-vector-index-2026-11-26.md`. Only the migration and
  the disabled code path are live.
- Main-push CI runs fast gates only (EH-CI-2026-11-26). CI was not dispatched
  on the merge commit; the complete-suite evidence is #677's PR CI on the
  identical tree and the later nightly that contains the commit.
- Production automation verifies paid-provider journeys only up to the no-paid
  boundary, as in every release.
- The first `4232db62a` attempt failed on this workstation's gcloud latency
  (47-73 s per call, 26-45 s of it CLI startup). The retry used the same
  canonical script unchanged, and no limit was raised.

## Release Decision

`GO with caveat`. Exact build identity is proven by the deploy readback, the
resume guard's serving-revision check and tree equality with the fully tested
PR head. The exact-release production suite, projection maintenance and the
guarded resume all passed. BUG-012's reopen race is `Properly fixed`: the same
committed spec that failed three times at `:404:36` passed on desktop and
mobile against this build. The caveats are a deliberately disabled feature,
the standing CI and provider boundaries, and the EH-DEPLOY-06 restore gap
found during the superseded deploy.

## Commands Run

```text
gh run list --workflow security.yml --commit 48ba3235565e0433e28acb166152a83d4a7d2e1e
env -u CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_INPUT -u CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_OPERATION_ID bash scripts/deploy-prod.sh 48ba3235565e0433e28acb166152a83d4a7d2e1e
gh run watch 46089627420 --exit-status
gh run download 46089627420 -n prod-playwright-report-batch4
gcloud run jobs execute caseops-private-projection-maintenance --project perfect-period-305406 --region asia-south1 --wait   (twice, serially)
python scripts/scheduler_inventory.py resume --scheduler caseops-private-projection-maintenance-cadence --project perfect-period-305406 --region asia-south1 --image <API image above> --release-sha 48ba3235565e0433e28acb166152a83d4a7d2e1e --qa-run-id 46089627420
curl -s -o /dev/null -w '%{http_code}' https://api.caseops.ai/api/auth/me
gcloud run jobs describe caseops-document-processing --project perfect-period-305406 --region asia-south1 --format json
```
