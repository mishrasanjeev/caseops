# GitHub Actions Production Deployment (`deploy-prod.yml`)

CaseOps production deployments run [scripts/deploy-prod.sh](../../scripts/deploy-prod.sh) from GitHub Actions ([.github/workflows/deploy-prod.yml](../../.github/workflows/deploy-prod.yml)) using **keyless Google Cloud Workload Identity Federation (OIDC)** — no static service-account JSON keys and no expiring manual CLI tokens.

## Security Model

1. **Manual exact-SHA dispatch only**: `deploy-prod.yml` only triggers on `workflow_dispatch` and requires an exact 40-character lowercase `expected_sha`.
2. **Pre-auth canonical `main` fence**: Before requesting a GCP OIDC token, the job verifies:
   - `GITHUB_REF == refs/heads/main`
   - checked-out branch is local `main`
   - `HEAD == origin/main == expected_sha`
3. **Strict GCP WIF provider condition**: The OIDC provider `caseops-main-deploy` in pool `github-actions` rejects any token unless all three assertions match:
   - `assertion.repository == 'mishrasanjeev/caseops'`
   - `assertion.ref == 'refs/heads/main'`
   - `assertion.job_workflow_ref == 'mishrasanjeev/caseops/.github/workflows/deploy-prod.yml@refs/heads/main'`
   Pull requests, forks, feature branches, and all other workflows cannot mint GCP credentials.
4. **No cache reuse and serialized rollouts**: `cache-mode: none` disables GitHub Actions caches, and `concurrency: { group: deploy-prod, cancel-in-progress: false }` prevents overlapping production migrations or rollouts.
5. **All fail-closed gates preserved**: `deploy-prod.yml` executes the unmodified canonical `scripts/deploy-prod.sh "${EXPECTED_SHA}"`, including `release_security_gate.py`, pre-migration backup, migrations, job/scheduler reconciliation, load-balancer edge verification, portfolio export queue checks, QA bootstrap, and exact-release `prod-verify.yml` dispatch.

## One-Time Setup (Run Once in Google Cloud Shell)

With `gcloud` authenticated as an Owner / Security Admin on `perfect-period-305406` (and optionally `gh auth login` completed):

```bash
bash scripts/setup-github-wif-deploy.sh
```

If `gh` is not authenticated in Cloud Shell, the script prints the exact two `gh secret set` commands to store:
- `GCP_WORKLOAD_IDENTITY_PROVIDER`
- `GCP_DEPLOY_SERVICE_ACCOUNT`

## Triggering a Production Deployment

After merging a green PR to `main` and confirming the `push` `Security` workflow is green on the merge commit:

```bash
MAIN_SHA="$(git rev-parse origin/main)"
gh workflow run deploy-prod.yml \
  --repo mishrasanjeev/caseops \
  --ref main \
  -f "expected_sha=${MAIN_SHA}"
```

Monitor progress with `gh run list --workflow deploy-prod.yml --limit 5` or in the GitHub Actions UI.

## Revoking Access

To disable GitHub Actions production deployments immediately without deleting GCP resources:

```bash
gcloud iam workload-identity-pools providers update-oidc caseops-main-deploy \
  --project perfect-period-305406 \
  --location global \
  --workload-identity-pool github-actions \
  --disabled
```
