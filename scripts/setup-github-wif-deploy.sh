#!/usr/bin/env bash
# One-time, idempotent bootstrap for keyless GitHub Actions production deploys
# via Google Cloud Workload Identity Federation (OIDC).
#
# Run once in Google Cloud Shell (or any machine authenticated as a GCP Owner /
# Security Admin on perfect-period-305406):
#   bash scripts/setup-github-wif-deploy.sh
#
# What this script configures (zero static service-account keys created):
#   1. Enables IAM, IAM Credentials, and STS APIs on perfect-period-305406.
#   2. Creates/verifies the Workload Identity Pool `github-actions` (global) and
#      OIDC Provider `caseops-main-deploy` locked strictly to:
#        - repository == 'mishrasanjeev/caseops'
#        - ref == 'refs/heads/main'
#        - job_workflow_ref == 'mishrasanjeev/caseops/.github/workflows/deploy-prod.yml@refs/heads/main'
#   3. Creates/verifies dedicated deployer service account
#      `github-prod-deployer@perfect-period-305406.iam.gserviceaccount.com`
#      with only the IAM roles required by `scripts/deploy-prod.sh` and its
#      release helpers.
#   4. Grants `roles/iam.workloadIdentityUser` on the deployer SA to the pool's
#      repository principalSet (still fenced by the provider attribute-condition).
#   5. If `gh` CLI is authenticated, writes `GCP_WORKLOAD_IDENTITY_PROVIDER` and
#      `GCP_DEPLOY_SERVICE_ACCOUNT` to GitHub repository Actions secrets.

set -euo pipefail

PROJECT="perfect-period-305406"
GITHUB_REPO="mishrasanjeev/caseops"
WORKFLOW_PATH=".github/workflows/deploy-prod.yml"
POOL_ID="github-actions"
PROVIDER_ID="caseops-main-deploy"
DEPLOYER_SA_ID="github-prod-deployer"
DEPLOYER_SA_EMAIL="${DEPLOYER_SA_ID}@${PROJECT}.iam.gserviceaccount.com"
RUNTIME_SA_EMAIL="caseops-runtime@${PROJECT}.iam.gserviceaccount.com"
SCHEDULER_INVOKER_SA_EMAIL="caseops-scheduler-invoker@${PROJECT}.iam.gserviceaccount.com"

ATTRIBUTE_MAPPING="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref,attribute.job_workflow_ref=assertion.job_workflow_ref,attribute.repository_owner=assertion.repository_owner"
ATTRIBUTE_CONDITION="assertion.repository == '${GITHUB_REPO}' && assertion.ref == 'refs/heads/main' && assertion.job_workflow_ref == '${GITHUB_REPO}/${WORKFLOW_PATH}@refs/heads/main'"

if ! command -v gcloud >/dev/null 2>&1; then
  echo "ERROR: gcloud CLI is required." >&2
  exit 1
fi

echo "--- 1/6 verify GCP project identity (${PROJECT}) ---"
PROJECT_NUMBER="$(gcloud projects describe "${PROJECT}" --format='value(projectNumber)' --quiet)"
if [[ ! "${PROJECT_NUMBER}" =~ ^[0-9]{6,20}$ ]]; then
  echo "ERROR: could not resolve numeric project number for ${PROJECT}." >&2
  exit 1
fi
echo "  project=${PROJECT} projectNumber=${PROJECT_NUMBER}"

echo "--- 2/6 enable WIF prerequisite APIs ---"
gcloud services enable \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  --project "${PROJECT}" \
  --quiet

echo "--- 3/6 create or verify Workload Identity Pool (${POOL_ID}) ---"
if gcloud iam workload-identity-pools describe "${POOL_ID}" \
    --project "${PROJECT}" \
    --location global \
    --format='value(state)' --quiet >/dev/null 2>&1; then
  POOL_STATE="$(gcloud iam workload-identity-pools describe "${POOL_ID}" \
    --project "${PROJECT}" --location global --format='value(state)' --quiet)"
  if [[ "${POOL_STATE}" == "DELETED" ]]; then
    echo "  undeleting previously deleted pool ${POOL_ID}"
    gcloud iam workload-identity-pools undelete "${POOL_ID}" \
      --project "${PROJECT}" --location global --quiet
  else
    echo "  pool ${POOL_ID} already active (state=${POOL_STATE})"
  fi
else
  gcloud iam workload-identity-pools create "${POOL_ID}" \
    --project "${PROJECT}" \
    --location global \
    --display-name "GitHub Actions" \
    --description "Keyless OIDC federation for mishrasanjeev/caseops production deploys" \
    --quiet
fi

echo "--- 4/6 create or update OIDC Provider (${PROVIDER_ID}) with strict main+workflow fence ---"
if gcloud iam workload-identity-pools providers describe "${PROVIDER_ID}" \
    --project "${PROJECT}" \
    --location global \
    --workload-identity-pool "${POOL_ID}" \
    --format='value(state)' --quiet >/dev/null 2>&1; then
  PROVIDER_STATE="$(gcloud iam workload-identity-pools providers describe "${PROVIDER_ID}" \
    --project "${PROJECT}" --location global \
    --workload-identity-pool "${POOL_ID}" --format='value(state)' --quiet)"
  if [[ "${PROVIDER_STATE}" == "DELETED" ]]; then
    gcloud iam workload-identity-pools providers undelete "${PROVIDER_ID}" \
      --project "${PROJECT}" --location global \
      --workload-identity-pool "${POOL_ID}" --quiet
  fi
  gcloud iam workload-identity-pools providers update-oidc "${PROVIDER_ID}" \
    --project "${PROJECT}" \
    --location global \
    --workload-identity-pool "${POOL_ID}" \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "${ATTRIBUTE_MAPPING}" \
    --attribute-condition "${ATTRIBUTE_CONDITION}" \
    --quiet
else
  gcloud iam workload-identity-pools providers create-oidc "${PROVIDER_ID}" \
    --project "${PROJECT}" \
    --location global \
    --workload-identity-pool "${POOL_ID}" \
    --display-name "CaseOps main deploy-prod" \
    --description "Allows ONLY mishrasanjeev/caseops .github/workflows/deploy-prod.yml on refs/heads/main" \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "${ATTRIBUTE_MAPPING}" \
    --attribute-condition "${ATTRIBUTE_CONDITION}" \
    --quiet
fi

PROVIDER_RESOURCE="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/providers/${PROVIDER_ID}"
echo "  provider=${PROVIDER_RESOURCE}"

echo "--- 5/6 create deployer service account and bind least-privilege IAM roles ---"
if ! gcloud iam service-accounts describe "${DEPLOYER_SA_EMAIL}" \
    --project "${PROJECT}" --quiet >/dev/null 2>&1; then
  gcloud iam service-accounts create "${DEPLOYER_SA_ID}" \
    --project "${PROJECT}" \
    --display-name "CaseOps GitHub Actions Production Deployer" \
    --description "Keyless OIDC deployer restricted to mishrasanjeev/caseops main deploy-prod.yml" \
    --quiet
  # Wait for GCP IAM eventual consistency before attaching project bindings.
  for _ in 1 2 3 4 5 6; do
    sleep 5
    if gcloud iam service-accounts describe "${DEPLOYER_SA_EMAIL}" \
        --project "${PROJECT}" --quiet >/dev/null 2>&1; then
      sleep 10
      break
    fi
  done
else
  echo "  service account ${DEPLOYER_SA_EMAIL} already exists"
fi

PROJECT_ROLES=(
  "roles/cloudbuild.builds.editor"
  "roles/storage.admin"
  "roles/artifactregistry.reader"
  "roles/run.admin"
  "roles/cloudsql.admin"
  "roles/cloudscheduler.admin"
  "roles/cloudtasks.admin"
  "roles/secretmanager.admin"
  "roles/compute.loadBalancerAdmin"
  "roles/monitoring.admin"
  "roles/logging.admin"
  "roles/serviceusage.serviceUsageAdmin"
  "roles/browser"
)

for role in "${PROJECT_ROLES[@]}"; do
  echo "  binding ${role} on ${PROJECT}"
  gcloud projects add-iam-policy-binding "${PROJECT}" \
    --member "serviceAccount:${DEPLOYER_SA_EMAIL}" \
    --role "${role}" \
    --condition=None \
    --quiet >/dev/null
done

# Grant actAs strictly on the runtime, scheduler invoker, and Cloud Build SAs.
REQUIRED_ACT_AS_SAS=(
  "${RUNTIME_SA_EMAIL}"
  "${SCHEDULER_INVOKER_SA_EMAIL}"
)
for target_sa in "${REQUIRED_ACT_AS_SAS[@]}"; do
  echo "  binding roles/iam.serviceAccountUser on ${target_sa}"
  gcloud iam service-accounts add-iam-policy-binding "${target_sa}" \
    --project "${PROJECT}" \
    --member "serviceAccount:${DEPLOYER_SA_EMAIL}" \
    --role "roles/iam.serviceAccountUser" \
    --quiet >/dev/null
done

OPTIONAL_BUILD_SAS=(
  "${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
  "${PROJECT_NUMBER}@cloudbuild.gserviceaccount.com"
)
for target_sa in "${OPTIONAL_BUILD_SAS[@]}"; do
  if gcloud iam service-accounts describe "${target_sa}" --project "${PROJECT}" --quiet >/dev/null 2>&1; then
    echo "  binding roles/iam.serviceAccountUser on ${target_sa}"
    gcloud iam service-accounts add-iam-policy-binding "${target_sa}" \
      --project "${PROJECT}" \
      --member "serviceAccount:${DEPLOYER_SA_EMAIL}" \
      --role "roles/iam.serviceAccountUser" \
      --quiet >/dev/null
  fi
done

PRINCIPAL_SET="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/attribute.repository/${GITHUB_REPO}"
echo "  binding roles/iam.workloadIdentityUser on ${DEPLOYER_SA_EMAIL}"
gcloud iam service-accounts add-iam-policy-binding "${DEPLOYER_SA_EMAIL}" \
  --project "${PROJECT}" \
  --member "${PRINCIPAL_SET}" \
  --role "roles/iam.workloadIdentityUser" \
  --quiet >/dev/null

echo "--- 6/6 configure GitHub Actions repository secrets ---"
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  gh secret set GCP_WORKLOAD_IDENTITY_PROVIDER --repo "${GITHUB_REPO}" --body "${PROVIDER_RESOURCE}"
  gh secret set GCP_DEPLOY_SERVICE_ACCOUNT --repo "${GITHUB_REPO}" --body "${DEPLOYER_SA_EMAIL}"
  echo "  GitHub repository secrets GCP_WORKLOAD_IDENTITY_PROVIDER and GCP_DEPLOY_SERVICE_ACCOUNT updated."
else
  echo "  gh CLI is not authenticated here. Set these two GitHub Actions secrets on ${GITHUB_REPO}:"
  echo "    gh secret set GCP_WORKLOAD_IDENTITY_PROVIDER --repo ${GITHUB_REPO} --body '${PROVIDER_RESOURCE}'"
  echo "    gh secret set GCP_DEPLOY_SERVICE_ACCOUNT --repo ${GITHUB_REPO} --body '${DEPLOYER_SA_EMAIL}'"
fi

echo "=== setup-github-wif-deploy.sh — DONE ==="
