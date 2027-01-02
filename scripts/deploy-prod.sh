#!/usr/bin/env bash
# CaseOps prod deploy — single source of truth.
#
# Why this script: previous deploys used ad-hoc `gcloud builds submit` +
# `gcloud run deploy` calls that skipped the migrate-job. With
# CASEOPS_AUTO_MIGRATE=false on the API service (EG-002), schema
# migrations MUST run before the new API revision starts taking
# traffic, otherwise a commit that lands a new migration would deploy
# an API binary that errors on every query.
#
# This script enforces the order:
#   1. build api + web images in parallel
#   2. update + execute caseops-migrate-job (alembic upgrade head)
#      and seed the machine-verified statute release manifest
#   3. refresh scheduled/background jobs with an immutable API image
#   4. deploy caseops-api with the new image
#   5. deploy caseops-web with the new image
#   6. quick post-deploy smoke
#
# Usage:
#   scripts/deploy-prod.sh                 # tag with current git HEAD short SHA
#   scripts/deploy-prod.sh <commit-sha>    # assert this SHA is current HEAD
#
# Pre-reqs: gcloud authenticated with access to perfect-period-305406,
# local main checked out at current origin/main, and clean API/web build
# contexts. This script selects the project and asia-south1 region. Cloud
# Build uploads current files, so dirty contexts are rejected before gcloud.

set -euo pipefail

PROJECT=perfect-period-305406
REGION=asia-south1
REPO=caseops-images
REGISTRY="${REGION}-docker.pkg.dev/${PROJECT}/${REPO}"
MACHINE_READINESS_EVIDENCE_SECRET=caseops-machine-readiness-evidence-secret
PORTFOLIO_EXPORT_WORKER_SECRET=caseops-portfolio-export-worker-secret
PORTFOLIO_EXPORT_ENV="CASEOPS_PORTFOLIO_EXPORT_DISPATCH_MODE=cloud_tasks|CASEOPS_PORTFOLIO_EXPORT_TASK_QUEUE=caseops-portfolio-exports|CASEOPS_PORTFOLIO_EXPORT_TASK_REGION=${REGION}"
RATE_IDENTITY_EDGE_SECRET=caseops-rate-identity-edge-token
LLM_PROVIDER=gemini
LLM_MODEL=gemini-3.8-flash
LLM_RECOMMENDATIONS_MODEL=gemini-3.8-flash
LLM_GEMINI_PROJECT="${PROJECT}"
LLM_GEMINI_LOCATION=global
# Primary Gemini API key (Google AI Studio Paid Tier). Auto-mounted onto
# caseops-api and every LLM Cloud Run Job whenever caseops-gemini-api-key has
# an ENABLED version in Secret Manager, also activating gemini-4-neon
# (thinking=high) for legal drafting. When not yet provisioned, Gemini
# authenticates via Vertex AI Managed ADC (perfect-period-305406/global) on
# caseops-runtime; zero OpenAI key is mounted.
GEMINI_API_KEY_SECRET=caseops-gemini-api-key
LLM_DRAFTING_GEMINI_MODEL=gemini-4-neon
DRAFT_AUTHORITY_EXCERPT_CHARS=1800
LLM_MAX_OUTPUT_TOKENS_DRAFTING=24576
INDIAN_KANOON_CACHE_TTL_SECONDS=21600
INDIAN_KANOON_DOCUMENT_CACHE_TTL_SECONDS=86400
INDIAN_KANOON_API_TOKEN_SECRET=caseops-indian-kanoon-api-token
INDIAN_KANOON_TERMS_OWNER="Orchestrum Technologies LLP"
INDIAN_KANOON_TERMS_APPROVED_AT="2026-09-03T00:00:00Z"
INDIAN_KANOON_TERMS_EXPIRES_AT="2027-09-03T00:00:00Z"
INDIAN_KANOON_PERMITTED_USES="search,document_display,research_storage"
# Provider prices are in paise. These per-tenant ceilings permit ordinary
# interactive research while bounding spend to INR 25/day and INR 500/month.
INDIAN_KANOON_DAILY_BUDGET_MINOR=2500
INDIAN_KANOON_MONTHLY_BUDGET_MINOR=50000
INDIAN_KANOON_RETENTION_DAYS=30
INDIAN_KANOON_MAX_SEARCH_PAGE=2
INDIAN_KANOON_MAX_RESULTS=10
# Matter Documents OCR (Sarvam Document AI) and legal translation (Google
# Cloud Translation LLM). Google authenticates as the runtime service account.
SARVAM_API_KEY_SECRET=caseops-sarvam-api-key
SENDGRID_API_KEY_SECRET=caseops-sendgrid-api-key
WHATSAPP_ACCESS_TOKEN_SECRET=caseops-whatsapp-access-token
WHATSAPP_APP_SECRET_NAME=caseops-whatsapp-app-secret
WHATSAPP_WEBHOOK_VERIFY_TOKEN_SECRET=caseops-whatsapp-webhook-verify-token
WHATSAPP_PHONE_NUMBER_ID_SECRET=caseops-whatsapp-phone-number-id
WHATSAPP_BUSINESS_PHONE_SECRET=caseops-whatsapp-business-phone
WHATSAPP_OTP_TEMPLATE_NAME_SECRET=caseops-whatsapp-otp-template-name
MSG91_AUTH_KEY_SECRET=caseops-msg91-auth-key
PINE_LABS_MERCHANT_ID_SECRET=caseops-pine-labs-merchant-id
PINE_LABS_CLIENT_ID_SECRET=caseops-pine-labs-client-id
PINE_LABS_CLIENT_SECRET_NAME=caseops-pine-labs-client-secret
PINE_LABS_WEBHOOK_SECRET_NAME=caseops-pine-labs-webhook-secret
GOOGLE_TRANSLATION_LOCATION=us-central1
API_CPU=2
API_MEMORY=4Gi
API_SOURCE_DIR=apps/api
WEB_SOURCE_DIR=.
API_GCLOUDIGNORE_FILE=.gcloudignore
API_GCLOUDIGNORE_PATH="${API_SOURCE_DIR}/${API_GCLOUDIGNORE_FILE}"
API_CLOUD_BUILD_CONFIG=apps/api/cloudbuild.yaml
WEB_GCLOUDIGNORE_FILE=.gcloudignore
WEB_GCLOUDIGNORE_PATH=.gcloudignore
WEB_CLOUD_BUILD_CONFIG=apps/web/cloudbuild.yaml
MIGRATION_TASK_TIMEOUT=30m
MIGRATION_DB_CONNECT_TIMEOUT_SECONDS=10
MIGRATION_DB_STATEMENT_TIMEOUT_MS=900000
MIGRATION_DB_LOCK_TIMEOUT_MS=5000
MIGRATION_DB_IDLE_TRANSACTION_TIMEOUT_MS=60000
ALERT_NOTIFICATION_EMAIL="${CASEOPS_ALERT_NOTIFICATION_EMAIL:-mishra.sanjeev@gmail.com}"
# Concurrency=4 on 2 vCPU / 4 GiB API + ClamAV sidecar (MaxThreads=10).
# Every blocking handler, PG session teardown, and export rollback runs off
# the Uvicorn event loop (enforced by AST and runtime tests), and all
# user middleware is pure ASGI. Four concurrent slots per warm instance give
# 16 warm slots at API_MIN_INSTANCES=4 (48 at API_MAX_INSTANCES=12) while
# bounding worst-case Cloud SQL connections to 12 * (3 + 3) = 72 <= 75 under
# max_connections=100 (leaving ~25-28 connections for scheduled jobs and
# Cloud SQL internals) with 1.5x per-instance dual-session pool headroom.
API_CONCURRENCY=4
# Whole seconds: the deploy passes "${API_TIMEOUT_SECONDS}s" and the post-deploy
# readback compares Cloud Run's timeoutSeconds with this value.
API_TIMEOUT_SECONDS=120
# Bounded per-instance SQLAlchemy QueuePool sizing (pool_size + max_overflow = 6
# >= API_CONCURRENCY=4, and API_MAX_INSTANCES * 6 = 72 <= 75 Cloud SQL budget).
API_DB_POOL_SIZE=3
API_DB_MAX_OVERFLOW=3
# Cloud Run has both a mutable service-wide ceiling (--max) and an immutable
# per-revision ceiling (--max-instances). Set both: the service ceiling alone
# cannot raise a historical revision cap. 12 instances x concurrency 4 = 48
# max concurrent requests (up from 20) while hard-capping Cloud SQL connections
# at 72. Override only for a deliberate incident/cost response.
API_MAX_INSTANCES="${API_MAX_INSTANCES:-12}"
# Keep four warm service-level instances (16 warm request slots at concurrency 4)
# so burst browser traffic and concurrent interactive reads never stall behind a
# ClamAV + API cold start. Production telemetry on 2026-08-28 measured a
# 49.758s queued request when a third supporting read triggered an autoscaled
# instance. This must be SERVICE-level minimum capacity (gcloud --min), not
# revision-level --min-instances. Historical tagged revisions inherited revision
# minScale=1 and kept restarting with pinned, obsolete DB secrets.
API_MIN_INSTANCES=4
# Automated suites and persistent QA/test workspaces use deterministic provider
# fixtures only. Keep this value in the canonical deploy path so an image-only
# service update cannot silently drop the production API boundary.
PAID_PROVIDER_BLOCKED_COMPANY_SLUGS="caseops-qa;caseops-ip-qa;test-legal"
# P1-2b (2026-05-15 perf review): keep one web instance warm too.
# /sign-in is `dynamic = "force-dynamic"` (SSR per request, no CDN
# cache), so with web minScale=0 the first hit after an idle window
# cold-starts the Next.js node server (~1-3s) before the login form is
# even usable — the leading cold-path login latency once the API is
# warm. caseops-web is stateless (no DB / sidecar); one cpu=1/512Mi
# warm instance is ~$10-18/mo. Override with WEB_MIN_INSTANCES=0.
WEB_MIN_INSTANCES="${WEB_MIN_INSTANCES:-1}"
# IPLF-027B A0 only: opt in to a fail-closed governance fingerprint at the
# final pre-route boundary, after migration and job reconciliation. Ordinary
# releases preserve the historical path exactly.
A0_CAPTURE_RULE_GOVERNANCE_BASELINE="${CASEOPS_A0_CAPTURE_RULE_GOVERNANCE_BASELINE:-false}"
A0_RULE_GOVERNANCE_BASELINE_OUTPUT="${CASEOPS_A0_RULE_GOVERNANCE_BASELINE_OUTPUT:-}"
# IPLF-027B: whether IP rule governance is on is checked-in release state, read
# from the exact commit this release labels; no shell variable or live value
# decides it. The A2 enable/rollback between releases is a config-only revision
# made by scripts/ip-rule-governance-a2.sh (docs/runbooks/ip-rule-governance-a2.md).
IP_RULE_GOVERNANCE_STATE_FILE=deploy/ip-rule-governance-state.json
# Governance may be enabled only by a release carrying the A1 ownership schema.
IP_RULE_GOVERNANCE_A1_REVISION=20261031_0002
# Destructive exact-release browser verification writes the two dedicated QA
# tenants for several minutes. Default to holding projection maintenance until
# that verification finishes and two operator-controlled clean cadences pass.
# Scheduled verification is read-only, so normal cadence can remain enabled
# between releases without colliding with synthetic QA mutation.
PRIVATE_PROJECTION_SCHEDULER_HOLD="${CASEOPS_PRIVATE_PROJECTION_SCHEDULER_HOLD:-true}"
PROBE_VERTEX_DRAFTING="${CASEOPS_PROBE_VERTEX_DRAFTING:-false}"
PROBE_VERTEX_FALLBACK="${CASEOPS_PROBE_VERTEX_FALLBACK:-false}"
RUN_MISSING_HC_INGEST="${CASEOPS_RUN_MISSING_HC_INGEST:-false}"
RUN_S3_METADATA_GRAPH_SYNC="${CASEOPS_RUN_S3_METADATA_GRAPH_SYNC:-false}"
RUN_JUDGMENT_CRAWLER_BACKFILL="${CASEOPS_RUN_JUDGMENT_CRAWLER_BACKFILL:-false}"
RUN_CORPUS_S3_SYNC_NOW="${CASEOPS_RUN_CORPUS_S3_SYNC_NOW:-false}"
RUN_QA_BOT_CLEANUP="${CASEOPS_RUN_QA_BOT_CLEANUP:-false}"
RUN_TEST_LEGAL_SYNTHETIC_CLEANUP="${CASEOPS_RUN_TEST_LEGAL_SYNTHETIC_CLEANUP:-false}"
# Only fresh admissions snapshot the versioned owner notification policy.
# Deployments never retrofit eligibility onto historical or replayed requests.
PUBLIC_LEAD_MAIL_ENV="CASEOPS_DEMO_NOTIFICATION_ENABLED=true|CASEOPS_DEMO_RETENTION_ENABLED=false"
TEST_LEGAL_MANUAL_IP_GRANT_INPUT="${CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_INPUT:-}"
TEST_LEGAL_MANUAL_IP_GRANT_OUTPUT="${CASEOPS_TEST_LEGAL_MANUAL_IP_GRANT_OUTPUT:-}"

if [[ "${A0_CAPTURE_RULE_GOVERNANCE_BASELINE}" != "true" && "${A0_CAPTURE_RULE_GOVERNANCE_BASELINE}" != "false" ]]; then
  echo "ERROR: CASEOPS_A0_CAPTURE_RULE_GOVERNANCE_BASELINE must be true or false."
  exit 2
fi
if [[ "${A0_CAPTURE_RULE_GOVERNANCE_BASELINE}" == "true" ]]; then
  if [[ -z "${A0_RULE_GOVERNANCE_BASELINE_OUTPUT}" ]]; then
    echo "ERROR: CASEOPS_A0_RULE_GOVERNANCE_BASELINE_OUTPUT is required for A0 capture."
    exit 2
  fi
  if [[ -e "${A0_RULE_GOVERNANCE_BASELINE_OUTPUT}" ]]; then
    echo "ERROR: refusing to overwrite existing A0 fingerprint evidence ${A0_RULE_GOVERNANCE_BASELINE_OUTPUT}."
    exit 2
  fi
  if [[ ! -d "$(dirname "${A0_RULE_GOVERNANCE_BASELINE_OUTPUT}")" ]]; then
    echo "ERROR: A0 fingerprint evidence directory does not exist."
    exit 2
  fi
fi
if [[ "${PRIVATE_PROJECTION_SCHEDULER_HOLD}" != "true" && "${PRIVATE_PROJECTION_SCHEDULER_HOLD}" != "false" ]]; then
  echo "ERROR: CASEOPS_PRIVATE_PROJECTION_SCHEDULER_HOLD must be true or false."
  exit 2
fi
if [[ "${PROBE_VERTEX_DRAFTING}" != "true" && "${PROBE_VERTEX_DRAFTING}" != "false" ]]; then
  echo "ERROR: CASEOPS_PROBE_VERTEX_DRAFTING must be true or false."
  exit 2
fi
if [[ "${PROBE_VERTEX_FALLBACK}" != "true" && "${PROBE_VERTEX_FALLBACK}" != "false" ]]; then
  echo "ERROR: CASEOPS_PROBE_VERTEX_FALLBACK must be true or false."
  exit 2
fi
if [[ "${RUN_MISSING_HC_INGEST}" != "true" && "${RUN_MISSING_HC_INGEST}" != "false" ]]; then
  echo "ERROR: CASEOPS_RUN_MISSING_HC_INGEST must be true or false."
  exit 2
fi
if [[ "${RUN_S3_METADATA_GRAPH_SYNC}" != "true" && "${RUN_S3_METADATA_GRAPH_SYNC}" != "false" ]]; then
  echo "ERROR: CASEOPS_RUN_S3_METADATA_GRAPH_SYNC must be true or false."
  exit 2
fi
if [[ "${RUN_JUDGMENT_CRAWLER_BACKFILL}" != "true" && "${RUN_JUDGMENT_CRAWLER_BACKFILL}" != "false" ]]; then
  echo "ERROR: CASEOPS_RUN_JUDGMENT_CRAWLER_BACKFILL must be true or false."
  exit 2
fi
if [[ "${RUN_CORPUS_S3_SYNC_NOW}" != "true" && "${RUN_CORPUS_S3_SYNC_NOW}" != "false" ]]; then
  echo "ERROR: CASEOPS_RUN_CORPUS_S3_SYNC_NOW must be true or false."
  exit 2
fi
if [[ "${RUN_QA_BOT_CLEANUP}" != "true" && "${RUN_QA_BOT_CLEANUP}" != "false" ]]; then
  echo "ERROR: CASEOPS_RUN_QA_BOT_CLEANUP must be true or false."
  exit 2
fi
if [[ "${RUN_TEST_LEGAL_SYNTHETIC_CLEANUP}" != "true" && "${RUN_TEST_LEGAL_SYNTHETIC_CLEANUP}" != "false" ]]; then
  echo "ERROR: CASEOPS_RUN_TEST_LEGAL_SYNTHETIC_CLEANUP must be true or false."
  exit 2
fi

if [[ "$#" -gt 1 ]]; then
  echo "Usage: scripts/deploy-prod.sh [commit-sha]"
  exit 2
fi

HEAD_SHA=$(git rev-parse --verify HEAD)
if [[ "$#" -eq 1 ]]; then
  REQUESTED_REF="$1"
  if [[ ! "${REQUESTED_REF}" =~ ^[0-9a-fA-F]{7,40}$ ]]; then
    echo "ERROR: commit-sha must be 7-40 hexadecimal characters."
    exit 2
  fi
  if ! REQUESTED_SHA=$(git rev-parse --verify "${REQUESTED_REF}^{commit}" 2>/dev/null); then
    echo "ERROR: requested commit ${REQUESTED_REF} cannot be resolved."
    exit 1
  fi
  if [[ "${REQUESTED_SHA}" != "${HEAD_SHA}" ]]; then
    echo "ERROR: requested commit ${REQUESTED_SHA} does not match current HEAD ${HEAD_SHA}."
    echo "Cloud Build uploads the current tree; refusing to mislabel it."
    exit 1
  fi
fi

# Validate the committed rule-governance state before any cloud call.
if ! IP_RULE_GOVERNANCE_STATE_JSON=$(git show "${HEAD_SHA}:${IP_RULE_GOVERNANCE_STATE_FILE}"); then
  echo "ERROR: ${IP_RULE_GOVERNANCE_STATE_FILE} is not committed at ${HEAD_SHA}; refusing release."
  exit 2
fi
if ! IP_RULE_GOVERNANCE_DECISION=$(IP_RULE_GOVERNANCE_STATE_JSON="${IP_RULE_GOVERNANCE_STATE_JSON}" \
  python - "${IP_RULE_GOVERNANCE_STATE_FILE}" <<'PY' | tr -d '\r'
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone

name = sys.argv[1]
keys = {"schema_version", "enabled", "rollout_expires_at", "approved_by", "evidence"}


def refuse(reason):
    print(f"ERROR: {name}: {reason}", file=sys.stderr)
    raise SystemExit(1)


try:
    state = json.loads(os.environ["IP_RULE_GOVERNANCE_STATE_JSON"])
except ValueError:
    refuse("is not valid JSON")
if not isinstance(state, dict) or set(state) != keys:
    refuse("must be an object with exactly the keys " + ", ".join(sorted(keys)))
if type(state["schema_version"]) is not int or state["schema_version"] != 1:
    refuse("schema_version must be 1")
if type(state["enabled"]) is not bool:
    refuse("enabled must be true or false")
if not state["enabled"]:
    if any(state[key] is not None for key in ("rollout_expires_at", "approved_by", "evidence")):
        refuse("rollout_expires_at, approved_by and evidence must be null while disabled")
    print("false||")
    raise SystemExit(0)
expires_at = state["rollout_expires_at"]
if not isinstance(expires_at, str) or not re.fullmatch(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", expires_at
):
    refuse("rollout_expires_at must be a UTC timestamp such as 2027-01-31T18:30:00Z")
try:
    expiry = datetime.strptime(expires_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
except ValueError:
    refuse(f"rollout_expires_at {expires_at} is not a calendar time")
now = datetime.now(timezone.utc)
if expiry <= now:
    refuse(f"rollout_expires_at {expires_at} has passed")
if expiry - now > timedelta(days=180):
    refuse(f"rollout_expires_at {expires_at} is more than 180 days away")
approved_by = state["approved_by"]
if (
    not isinstance(approved_by, str)
    or not approved_by.strip()
    or not approved_by.isprintable()
    or len(approved_by) > 200
):
    refuse("approved_by must name the approving owner")
evidence = state["evidence"]
if not isinstance(evidence, str) or not re.fullmatch(
    r"[A-Za-z0-9_-][A-Za-z0-9._-]*(/[A-Za-z0-9_-][A-Za-z0-9._-]*)*", evidence
):
    refuse("evidence must be a repository-relative file path")
print(f"true|{expires_at}|{evidence}")
PY
); then
  echo "ERROR: ${IP_RULE_GOVERNANCE_STATE_FILE} at ${HEAD_SHA} is invalid; refusing release."
  exit 2
fi
IFS='|' read -r IP_RULE_GOVERNANCE_ENABLED IP_RULE_GOVERNANCE_EXPIRES_AT \
  IP_RULE_GOVERNANCE_EVIDENCE <<< "${IP_RULE_GOVERNANCE_DECISION}"
IP_RULE_GOVERNANCE_ENV="CASEOPS_IP_RULE_GOVERNANCE_ENABLED=${IP_RULE_GOVERNANCE_ENABLED}"
# A disabled release also deletes any expiry an earlier A2 revision set. gcloud
# applies --remove-env-vars before --update-env-vars and ignores an absent key.
IP_RULE_GOVERNANCE_REMOVE_KEYS=CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT
if [[ "${IP_RULE_GOVERNANCE_ENABLED}" == "true" ]]; then
  IP_RULE_GOVERNANCE_EVIDENCE_TYPE=$(git cat-file -t \
    "${HEAD_SHA}:${IP_RULE_GOVERNANCE_EVIDENCE}" 2>/dev/null || true)
  if [[ "${IP_RULE_GOVERNANCE_EVIDENCE_TYPE}" != "blob" ]]; then
    echo "ERROR: rule-governance evidence ${IP_RULE_GOVERNANCE_EVIDENCE} is not a committed file at ${HEAD_SHA}; refusing release."
    exit 2
  fi
  if ! git grep --quiet -E "^revision = \"${IP_RULE_GOVERNANCE_A1_REVISION}\"[[:space:]]*\$" \
    "${HEAD_SHA}" -- apps/api/alembic/versions; then
    echo "ERROR: rule governance cannot be enabled without A1 migration ${IP_RULE_GOVERNANCE_A1_REVISION} in apps/api/alembic/versions at ${HEAD_SHA}; refusing release."
    exit 2
  fi
  IP_RULE_GOVERNANCE_ENV="${IP_RULE_GOVERNANCE_ENV}|CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT=${IP_RULE_GOVERNANCE_EXPIRES_AT}"
  IP_RULE_GOVERNANCE_REMOVE_KEYS=""
elif [[ "${IP_RULE_GOVERNANCE_ENABLED}" != "false" ]]; then
  echo "ERROR: ${IP_RULE_GOVERNANCE_STATE_FILE} produced no governance decision; refusing release."
  exit 2
fi
echo "  rule governance from ${IP_RULE_GOVERNANCE_STATE_FILE}: enabled=${IP_RULE_GOVERNANCE_ENABLED}${IP_RULE_GOVERNANCE_EXPIRES_AT:+ until ${IP_RULE_GOVERNANCE_EXPIRES_AT}}"

INITIAL_ORIGIN_MAIN_FETCHED=false

assert_current_main() {
  local phase="$1"
  local current_branch local_main_sha origin_main_sha ls_remote_out

  if ! current_branch=$(git symbolic-ref --quiet --short HEAD) || \
      [[ "${current_branch}" != "main" ]]; then
    echo "ERROR: production deploy requires checked-out local main at ${phase}."
    exit 1
  fi
  if ! local_main_sha=$(git rev-parse --verify 'refs/heads/main^{commit}' 2>/dev/null) || \
      [[ "${local_main_sha}" != "${HEAD_SHA}" ]]; then
    echo "ERROR: local main does not match candidate ${HEAD_SHA} at ${phase}."
    exit 1
  fi
  if [[ "${INITIAL_ORIGIN_MAIN_FETCHED}" != "true" ]]; then
    if ! git fetch --quiet origin main; then
      echo "ERROR: could not refresh origin/main at ${phase}; refusing production mutation."
      exit 1
    fi
    if ! origin_main_sha=$(git rev-parse --verify refs/remotes/origin/main 2>/dev/null); then
      echo "ERROR: origin/main cannot be resolved at ${phase}; refusing production mutation."
      exit 1
    fi
    INITIAL_ORIGIN_MAIN_FETCHED=true
  else
    if ! ls_remote_out=$(git ls-remote --heads origin refs/heads/main 2>/dev/null); then
      echo "ERROR: could not refresh origin/main at ${phase}; refusing production mutation."
      exit 1
    fi
    ls_remote_out="${ls_remote_out//$'\r'/}"
    if [[ ! "${ls_remote_out}" =~ ^([0-9a-f]{40})[[:space:]]+refs/heads/main$ ]]; then
      echo "ERROR: origin/main cannot be resolved at ${phase}; refusing production mutation."
      exit 1
    fi
    origin_main_sha="${BASH_REMATCH[1]}"
  fi
  if [[ "${origin_main_sha}" != "${HEAD_SHA}" ]]; then
    echo "ERROR: main advanced during release at ${phase}."
    echo "  candidate=${HEAD_SHA}"
    echo "  origin/main=${origin_main_sha}"
    echo "Revalidate and deploy the new canonical main revision instead."
    exit 1
  fi
  echo "  canonical main verified at ${phase}: ${origin_main_sha}"
}

resolve_image_digest() {
  local image="$1"
  local attempt digest
  for attempt in 1 2 3; do
    if digest=$(gcloud artifacts docker images describe "${image}" \
      --project "${PROJECT}" --format='value(image_summary.digest)'); then
      if [[ "${digest}" =~ ^sha256:[a-f0-9]{64}$ ]]; then
        printf '%s\n' "${digest}"
        return 0
      fi
    fi
    if [[ "${attempt}" == "3" ]]; then
      echo "ERROR: could not resolve immutable digest for ${image} after three bounded attempts." >&2
      return 1
    fi
    echo "  Artifact Registry digest lookup failed (attempt ${attempt}/3); retrying." >&2
    sleep $((attempt * 5))
  done
}

# A long release can otherwise route an obsolete commit after another PR lands
# on main. Refresh the remote ref before the first cloud call, then repeat at
# every mutation/activation boundary below.
TEST_LEGAL_MANUAL_IP_GRANT_SHA256=""
if [[ -n "${TEST_LEGAL_MANUAL_IP_GRANT_INPUT}" || -n "${TEST_LEGAL_MANUAL_IP_GRANT_OUTPUT}" ]]; then
  TEST_LEGAL_MANUAL_IP_GRANT_SHA256=$(python scripts/qa_manual_ip_grant_release.py validate \
    --input "${TEST_LEGAL_MANUAL_IP_GRANT_INPUT}" \
    --output "${TEST_LEGAL_MANUAL_IP_GRANT_OUTPUT}" | tr -d '\r')
fi
assert_current_main "release preflight"

# Production native sign-in is enabled only by the committed public link input
# apps/web/native-links/production.json (schema: docs/mobile/NATIVE_LINK_CONFIGURATION.md).
# Without it every release removes the native API/web configuration, so sign-in
# stays disabled; the API also refuses issuance while those settings are absent.
NATIVE_LINK_SOURCE=apps/web/native-links/production.json
NATIVE_LINK_RUNTIME_FILE=/app/apps/web/native-links/production.json
NATIVE_SIGNING_SECRET=caseops-native-signing-secret
NATIVE_LINK_ENABLED=false
NATIVE_API_ENV=""
NATIVE_API_SECRET=""
NATIVE_API_REMOVE_KEYS="CASEOPS_NATIVE_AUTH_ENABLED,CASEOPS_NATIVE_SIGNING_ENABLED,CASEOPS_NATIVE_REDIRECT_URIS"
NATIVE_WEB_ENV=""
NATIVE_WEB_REMOVE_FLAGS=(--remove-env-vars CASEOPS_NATIVE_LINK_CONFIG_FILE,CASEOPS_NATIVE_LINK_CONFIG_SHA256)
NATIVE_LINK_TYPE=$(git cat-file -t "${HEAD_SHA}:${NATIVE_LINK_SOURCE}" 2>/dev/null || true)
if [[ -n "${NATIVE_LINK_TYPE}" ]]; then
  if [[ "${NATIVE_LINK_TYPE}" != "blob" ]]; then
    echo "ERROR: ${NATIVE_LINK_SOURCE} at ${HEAD_SHA} is not a file; refusing release."
    exit 2
  fi
  if ! command -v node >/dev/null 2>&1; then
    echo "ERROR: node is required to admit ${NATIVE_LINK_SOURCE}; refusing release."
    exit 2
  fi
  # The shared reader validates the exact released bytes; only the digest and
  # the redirect registry projection leave the helper.
  if ! NATIVE_LINK_ADMISSION=$(git show "${HEAD_SHA}:${NATIVE_LINK_SOURCE}" \
    | node scripts/mobile/native-link-release.cjs); then
    echo "ERROR: ${NATIVE_LINK_SOURCE} at ${HEAD_SHA} was refused; refusing release."
    exit 2
  fi
  NATIVE_LINK_FIELDS=$(printf '%s' "${NATIVE_LINK_ADMISSION}" | python -c '
import json, re, sys
d = json.loads(sys.stdin.read())
assert set(d) == {"sha256", "redirectUris"} and re.fullmatch(r"[0-9a-f]{64}", d["sha256"])
uris = json.loads(d["redirectUris"])
assert isinstance(uris, list) and len(uris) == 1 and isinstance(uris[0], str)
assert re.fullmatch(r"https://[^|,\s\"]+", uris[0])
print(d["sha256"] + " " + d["redirectUris"])
' | tr -d '\r') || NATIVE_LINK_FIELDS=""
  read -r NATIVE_LINK_SHA256 NATIVE_REDIRECT_URIS <<< "${NATIVE_LINK_FIELDS}"
  if [[ ! "${NATIVE_LINK_SHA256:-}" =~ ^[0-9a-f]{64}$ || -z "${NATIVE_REDIRECT_URIS:-}" ]]; then
    echo "ERROR: ${NATIVE_LINK_SOURCE} admission output is invalid; refusing release."
    exit 2
  fi
  NATIVE_LINK_ENABLED=true
  NATIVE_API_ENV="|CASEOPS_NATIVE_AUTH_ENABLED=true|CASEOPS_NATIVE_SIGNING_ENABLED=true|CASEOPS_NATIVE_REDIRECT_URIS=${NATIVE_REDIRECT_URIS}"
  NATIVE_API_SECRET=",CASEOPS_NATIVE_SIGNING_SECRET=${NATIVE_SIGNING_SECRET}:latest"
  NATIVE_API_REMOVE_KEYS=""
  NATIVE_WEB_ENV=",CASEOPS_NATIVE_LINK_CONFIG_FILE=${NATIVE_LINK_RUNTIME_FILE},CASEOPS_NATIVE_LINK_CONFIG_SHA256=${NATIVE_LINK_SHA256}"
  NATIVE_WEB_REMOVE_FLAGS=()
  echo "  native sign-in enabled from ${NATIVE_LINK_SOURCE} (${NATIVE_LINK_SHA256})"
else
  echo "  native sign-in disabled: ${NATIVE_LINK_SOURCE} is not committed"
fi
# gcloud applies --remove-env-vars before --update-env-vars and ignores an
# absent key; one flag carries every key this release removes from the API.
API_REMOVE_ENV_KEYS="${IP_RULE_GOVERNANCE_REMOVE_KEYS}${IP_RULE_GOVERNANCE_REMOVE_KEYS:+${NATIVE_API_REMOVE_KEYS:+,}}${NATIVE_API_REMOVE_KEYS}"
API_REMOVE_ENV_FLAGS=()
if [[ -n "${API_REMOVE_ENV_KEYS}" ]]; then
  API_REMOVE_ENV_FLAGS=(--remove-env-vars "${API_REMOVE_ENV_KEYS}")
fi

DIRTY_BUILD_CONTEXT=$(git status --porcelain --untracked-files=all -- \
  "${API_SOURCE_DIR}" "apps/web" package.json package-lock.json \
  .dockerignore .gcloudignore "license-policy" \
  "scripts/mobile/npm-tooling.mjs" "scripts/mobile/npm-registry.mjs" \
  "apps/mobile/vendor/npm-11.12.1-caseops-security/npm-11.12.1-caseops-security.tgz" \
  "apps/mobile/vendor/picomatch-4.0.7-caseops.1/picomatch-4.0.7-caseops.1.tgz" \
  "docs/security/js-license-compliance-review-2026-10-12.md" \
  "scripts/deploy-prod.sh" "scripts/pre_migration_backup.py" "scripts/scheduler_inventory.py" \
  "scripts/qa_manual_ip_grant_release.py" "scripts/release_security_gate.py" \
  "scripts/portfolio_export_release.py" "infra/cloudrun/scheduler-inventory.json" \
  "scripts/mobile/native-link-release.cjs" \
  ".github/workflows/security.yml" \
  "tests/fixtures/statutes/structured-schedule-api.json" \
  "tests/fixtures/node-default-tls-probe.cjs" \
  "tests/fixtures/undici-loopback-redirect-probe.cjs" \
  "tests/fixtures/node-local-tls-certificates.cjs" \
  "tests/fixtures/contract-preview-probe.ts" \
  "tests/e2e/support/prod-failure-diagnostics.ts" \
  "tests/e2e/support/bounded-network-evidence.ts" \
  "tests/e2e/support/prod-api-response-evidence.ts" \
  "tests/e2e/support/cost-controls.ts" \
  "tests/e2e/support/ip-import-acknowledgements.ts" \
  "tests/e2e/support/public-release-identity.ts" \
  "tests/e2e/support/ip-portfolio-export-completion.ts" \
  "tests/e2e/support/ip18-owned-view-cleanup.ts" \
  "tests/e2e/ram-2026-11-11-bugs.spec.ts" \
  "tests/e2e/ram-2026-10-22-drafting.prod.spec.ts" \
  "tests/e2e/drafting-formats20261115.spec.ts" \
  "tests/e2e/ram-2026-12-02-assistant-conversations.spec.ts" \
  "tests/e2e/support/billing-pdf-proof.ts" \
  "tests/e2e/support/external-journey-loaders.ts" \
  "tests/e2e/support/ram-2026-12-02.ts" \
  "tests/e2e/support/env.ts" \
  "tests/e2e/support/ram-bugs4.ts" \
  "tests/e2e/support/canonical-api-validators.ts" \
  "tests/e2e/support/local-python-fixture.ts" \
  "tests/e2e/support/local-python-file-fixture.ts" \
  "tests/e2e/support/draft_pdf_fixture_20261111.py" \
  "tests/e2e/support/ram_batch3_draft_fixture.py" \
  "tests/e2e/support/assistant_history_fixture.py" \
  "tests/e2e/support/seed_iplf037b.py" \
  "tests/e2e/support/retained-assistant-evidence.ts" \
  "tests/e2e/support/draft_pdf_oracle_20261111.ts" \
  "tests/e2e/support/draft_pdf_production_policy_20261111.ts" \
  "tests/e2e/support/bugs5_contract_reported_20261111.ts" \
  "tests/e2e/support/draft_pdf_production_20261111.ts" \
  "tests/e2e/support/draft_pdf_render_proof_20261111.ts" \
  "tests/e2e/support/prod-diagnostic-test.ts" \
  "tests/e2e/support/team-initial-read.ts" \
  "tests/e2e/support/run-id.ts")
if [[ -n "${DIRTY_BUILD_CONTEXT}" ]]; then
  echo "ERROR: API/web build context is dirty; refusing to label it as ${HEAD_SHA}."
  printf '%s\n' "${DIRTY_BUILD_CONTEXT}"
  exit 1
fi

python scripts/release_security_gate.py --sha "${HEAD_SHA}" --phase pre-cloud

# A scheduled prod-verify run mutates the shared QA tenants while it exercises
# the live services. If it survives into a deploy, it can keep running tests
# from a retired checkout while the new release is routed, producing stale
# expected-SHA failures and overlapping QA writes. Stop and drain every
# non-completed verification run before the first image build; the workflow's
# cancel-in-progress policy is a second boundary for runs started concurrently.
cancel_active_prod_verification() {
  local active_runs
  local remaining_runs
  local run_id

  if ! active_runs=$(gh run list \
    --repo mishrasanjeev/caseops \
    --workflow prod-verify.yml \
    --limit 50 \
    --json databaseId,status \
    --jq '.[] | select(.status != "completed") | .databaseId'); then
    echo "ERROR: could not inspect prod-verify runs; refusing production mutation."
    return 1
  fi

  if [[ -n "${active_runs}" ]]; then
    echo "--- drain active prod-verify runs before build ---"
    while IFS= read -r run_id; do
      [[ -n "${run_id}" ]] || continue
      echo "  cancelling prod-verify run ${run_id}"
      if ! gh run cancel "${run_id}" --repo mishrasanjeev/caseops; then
        echo "ERROR: could not cancel prod-verify run ${run_id}; refusing production mutation."
        return 1
      fi
    done <<< "${active_runs}"
  fi

  for _ in {1..30}; do
    if ! remaining_runs=$(gh run list \
      --repo mishrasanjeev/caseops \
      --workflow prod-verify.yml \
      --limit 50 \
      --json databaseId,status \
      --jq '.[] | select(.status != "completed") | .databaseId'); then
      echo "ERROR: could not confirm prod-verify drain; refusing production mutation."
      return 1
    fi
    if [[ -z "${remaining_runs}" ]]; then
      echo "  prod-verify run drain complete."
      return 0
    fi
    sleep 2
  done

  echo "ERROR: prod-verify runs remained active after the bounded drain; refusing production mutation."
  return 1
}

echo "--- read-only legacy worker stop preflight ---"
python scripts/document_worker_release.py preflight \
  --project "${PROJECT}" --region "${REGION}" --release-sha "${HEAD_SHA}"
# The API service and the document-processing job both bind this secret. A
# missing or disabled version would fail the release after the migration.
echo "--- read-only OCR provider secret preflight ---"
SARVAM_SECRET_STATE=$(gcloud secrets versions describe latest --secret "${SARVAM_API_KEY_SECRET}" \
  --project "${PROJECT}" --format 'value(state)' | tr -d '\r') || SARVAM_SECRET_STATE=""
if [[ "${SARVAM_SECRET_STATE}" != "ENABLED" ]]; then
  echo "ERROR: OCR needs an enabled ${SARVAM_API_KEY_SECRET} version; refusing release."
  exit 2
fi
cancel_active_prod_verification

TAG=$(git rev-parse --short=7 "${HEAD_SHA}")
API_IMAGE="${REGISTRY}/caseops-api:${TAG}"
WEB_IMAGE="${REGISTRY}/caseops-web:${TAG}"

echo "=== deploy-prod.sh — tag ${TAG} ==="
echo "API image: ${API_IMAGE}"
echo "Web image: ${WEB_IMAGE}"

# Step 1 — build both images in parallel.
echo "--- 1/6 build images (parallel) ---"
if [[ ! -f "${API_GCLOUDIGNORE_PATH}" ]]; then
  echo "Missing ${API_GCLOUDIGNORE_PATH}; refusing API build because local secrets/caches may be uploaded."
  exit 1
fi
if [[ ! -f "${WEB_GCLOUDIGNORE_PATH}" ]]; then
  echo "Missing ${WEB_GCLOUDIGNORE_PATH}; refusing web build because local node_modules/.next may be uploaded."
  exit 1
fi

gcloud builds submit "${API_SOURCE_DIR}" \
  --region "${REGION}" \
  --default-buckets-behavior=regional-user-owned-bucket \
  --ignore-file "${API_GCLOUDIGNORE_FILE}" \
  --config "${API_CLOUD_BUILD_CONFIG}" \
  --substitutions "_API_IMAGE=${API_IMAGE},_RELEASE_SHA=${HEAD_SHA}" \
  --project "${PROJECT}" &
API_BUILD_PID=$!
# Submit a narrowly filtered repository-root context so the web Dockerfile can
# install from the committed workspace lockfile. The Cloud Build config names
# the nested Dockerfile and immutable output image explicitly.
gcloud builds submit "${WEB_SOURCE_DIR}" \
  --region "${REGION}" \
  --default-buckets-behavior=regional-user-owned-bucket \
  --ignore-file "${WEB_GCLOUDIGNORE_FILE}" \
  --config "${WEB_CLOUD_BUILD_CONFIG}" \
  --substitutions "_WEB_IMAGE=${WEB_IMAGE},_RELEASE_SHA=${HEAD_SHA}" \
  --project "${PROJECT}" &
WEB_BUILD_PID=$!
wait "${API_BUILD_PID}" || { echo "API build FAILED"; exit 1; }
wait "${WEB_BUILD_PID}" || { echo "Web build FAILED"; exit 1; }
echo "  api + web images built."

# Cloud Build is the longest release phase. A newer main commit that landed
# while images were building must stop before migration or job mutation.
assert_current_main "post-build pre-migration gate"
python scripts/release_security_gate.py --sha "${HEAD_SHA}" --phase post-build

# An image repin does not stop executions already using the previous protocol.
# Keep this paid scheduler paused on failure; never launch a paid release canary.
echo "--- drain tracked-case provider workers before migration ---"
WORKER_RELEASE_STATE=$(mktemp)
python scripts/document_worker_release.py prepare --workers document,court,ai \
  --project "${PROJECT}" --region "${REGION}" --release-sha "${HEAD_SHA}" \
  > "${WORKER_RELEASE_STATE}"
cat "${WORKER_RELEASE_STATE}"
python scripts/scheduler_inventory.py quiesce \
  --scheduler caseops-document-processing-cadence --allow-missing \
  --project "${PROJECT}" --region "${REGION}" --wait-seconds 600
python scripts/scheduler_inventory.py quiesce \
  --scheduler caseops-court-sync-cadence --allow-missing \
  --project "${PROJECT}" --region "${REGION}" --wait-seconds 600
python scripts/scheduler_inventory.py quiesce \
  --scheduler caseops-ai-jobs-cadence --allow-missing \
  --project "${PROJECT}" --region "${REGION}" --wait-seconds 600
python scripts/scheduler_inventory.py quiesce \
  --scheduler caseops-case-tracking-poll-1800-ist \
  --project "${PROJECT}" --region "${REGION}" --wait-seconds 300
if [[ "${PRIVATE_PROJECTION_SCHEDULER_HOLD}" == "true" ]]; then
  echo "--- drain private projection maintenance before release-owned QA mutation ---"
  python scripts/scheduler_inventory.py quiesce \
    --scheduler caseops-private-projection-maintenance-cadence \
    --project "${PROJECT}" --region "${REGION}" --wait-seconds 300
fi

# Resolve the API tag while it is known to exist and pin every long-lived job
# to the digest. Artifact Registry cleanup may delete tags; digest references
# keep scheduled jobs runnable and prevent a repeat of the July 2026 report outage.
API_DIGEST=$(resolve_image_digest "${API_IMAGE}")
API_IMMUTABLE_IMAGE="${REGISTRY}/caseops-api@${API_DIGEST}"
echo "  immutable api image=${API_IMMUTABLE_IMAGE}"

# A daily snapshot is not a checkpoint for this migration. Creation happens once;
# unknown/pending outcomes stop here and retain their operation/description.
assert_current_main "pre-backup mutation gate"
echo "--- require fresh pre-migration SQL backup ---"
python scripts/pre_migration_backup.py --project "${PROJECT}" --region "${REGION}" \
  --instance caseops-db --release-sha "${HEAD_SHA}"
assert_current_main "post-backup pre-migration gate"

# Step 2 — converge, read back and execute the migrate-job. Idempotent when
# alembic is already at head; mandatory when there's a pending migration.
# This block is the job's only checked-in definition: it sets every field and
# the readback compares every field before alembic runs. The retired
# infra/cloudrun/migrate-job.yaml was never applied, and its environment
# (no CASEOPS_AUTO_MIGRATE=false) fails the cloud settings validator.
echo "--- 2/6 migrate-job (alembic upgrade head) ---"
MIGRATION_JOB=caseops-migrate-job
MIGRATION_JOB_ACTION=update
if ! gcloud run jobs describe "${MIGRATION_JOB}" \
  --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
  MIGRATION_JOB_ACTION=create
fi
gcloud run jobs "${MIGRATION_JOB_ACTION}" "${MIGRATION_JOB}" \
  --image "${API_IMMUTABLE_IMAGE}" \
  --command python \
  --args "^|^-m|alembic|upgrade|head" \
  --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
  --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false,CASEOPS_MIGRATION_DB_CONNECT_TIMEOUT_SECONDS=${MIGRATION_DB_CONNECT_TIMEOUT_SECONDS},CASEOPS_MIGRATION_DB_STATEMENT_TIMEOUT_MS=${MIGRATION_DB_STATEMENT_TIMEOUT_MS},CASEOPS_MIGRATION_DB_LOCK_TIMEOUT_MS=${MIGRATION_DB_LOCK_TIMEOUT_MS},CASEOPS_MIGRATION_DB_IDLE_TRANSACTION_TIMEOUT_MS=${MIGRATION_DB_IDLE_TRANSACTION_TIMEOUT_MS}" \
  --set-secrets "CASEOPS_DATABASE_URL=caseops-database-url:latest,CASEOPS_AUTH_SECRET=caseops-auth-secret:latest" \
  --set-cloudsql-instances "${PROJECT}:${REGION}:caseops-db" \
  --cpu 1 \
  --memory 512Mi \
  --task-timeout "${MIGRATION_TASK_TIMEOUT}" \
  --tasks 1 \
  --parallelism 1 \
  --max-retries 1 \
  --region "${REGION}" --project "${PROJECT}" --quiet
MIGRATION_JOB_JSON=$(gcloud run jobs describe "${MIGRATION_JOB}" \
  --region "${REGION}" --project "${PROJECT}" --format=json)
export MIGRATION_JOB_JSON API_IMMUTABLE_IMAGE PROJECT REGION MIGRATION_TASK_TIMEOUT
export MIGRATION_DB_CONNECT_TIMEOUT_SECONDS MIGRATION_DB_STATEMENT_TIMEOUT_MS
export MIGRATION_DB_LOCK_TIMEOUT_MS MIGRATION_DB_IDLE_TRANSACTION_TIMEOUT_MS
python - <<'PY'
import json
import os

project = os.environ["PROJECT"]
region = os.environ["REGION"]
expected_environment = {
    "CASEOPS_ENV": "cloud",
    "CASEOPS_AUTO_MIGRATE": "false",
    "CASEOPS_MIGRATION_DB_CONNECT_TIMEOUT_SECONDS": os.environ[
        "MIGRATION_DB_CONNECT_TIMEOUT_SECONDS"
    ],
    "CASEOPS_MIGRATION_DB_STATEMENT_TIMEOUT_MS": os.environ[
        "MIGRATION_DB_STATEMENT_TIMEOUT_MS"
    ],
    "CASEOPS_MIGRATION_DB_LOCK_TIMEOUT_MS": os.environ[
        "MIGRATION_DB_LOCK_TIMEOUT_MS"
    ],
    "CASEOPS_MIGRATION_DB_IDLE_TRANSACTION_TIMEOUT_MS": os.environ[
        "MIGRATION_DB_IDLE_TRANSACTION_TIMEOUT_MS"
    ],
}
expected_secrets = {
    "CASEOPS_DATABASE_URL": "caseops-database-url:latest",
    "CASEOPS_AUTH_SECRET": "caseops-auth-secret:latest",
}
task_timeout = os.environ["MIGRATION_TASK_TIMEOUT"]
expected_timeout = int(task_timeout[:-1]) * {"s": 1, "m": 60, "h": 3600}[task_timeout[-1]]


def seconds(value):
    text = str(value if value is not None else "").strip().removesuffix("s")
    return int(text) if text.isdigit() else None


def cpu_millicores(value):
    text = str(value if value is not None else "").strip()
    if text.endswith("m") and text[:-1].isdigit():
        return int(text[:-1])
    try:
        return round(float(text) * 1000)
    except ValueError:
        return None


payload = json.loads(os.environ["MIGRATION_JOB_JSON"])
template = payload.get("spec", {}).get("template", {})
execution = template.get("spec", {})
task = execution.get("template", {}).get("spec", {})
containers = task.get("containers") or []
container = containers[0] if len(containers) == 1 else {}
environment = {}
secrets = {}
for entry in container.get("env") or []:
    name = str(entry.get("name", ""))
    reference = (entry.get("valueFrom") or {}).get("secretKeyRef")
    if isinstance(reference, dict):
        secrets[name] = f"{reference.get('name', '')}:{reference.get('key', '')}"
    else:
        environment[name] = str(entry.get("value", ""))
limits = (container.get("resources") or {}).get("limits") or {}
annotations = (template.get("metadata") or {}).get("annotations") or {}
checks = {
    "task_count": execution.get("taskCount") == 1,
    "parallelism": execution.get("parallelism") == 1,
    "single_container": len(containers) == 1,
    "image": container.get("image") == os.environ["API_IMMUTABLE_IMAGE"],
    "command": container.get("command") == ["python"],
    "args": container.get("args") == ["-m", "alembic", "upgrade", "head"],
    "environment": environment == expected_environment,
    "secrets": secrets == expected_secrets,
    "service_account": task.get("serviceAccountName")
    == f"caseops-runtime@{project}.iam.gserviceaccount.com",
    "cloud_sql": annotations.get("run.googleapis.com/cloudsql-instances")
    == f"{project}:{region}:caseops-db",
    "cpu": cpu_millicores(limits.get("cpu")) == 1000,
    "memory": str(limits.get("memory", "")) == "512Mi",
    "max_retries": task.get("maxRetries") == 1,
    "task_timeout": seconds(task.get("timeoutSeconds")) == expected_timeout,
}
drift = sorted(field for field, passed in checks.items() if not passed)
if drift:
    # Name the drifted fields and variables, never their values.
    names = sorted(
        {**environment, **secrets}.keys() ^ {**expected_environment, **expected_secrets}.keys()
        | {name for name, value in expected_environment.items() if environment.get(name) != value}
        | {name for name, value in expected_secrets.items() if secrets.get(name) != value}
    )
    raise SystemExit(
        "caseops-migrate-job contract drift: "
        + ", ".join(drift)
        + (f" (variables: {', '.join(names)})" if names else "")
    )
print("  migrate-job contract verified.")
PY
unset MIGRATION_JOB_JSON
gcloud run jobs execute "${MIGRATION_JOB}" \
  --region "${REGION}" --project "${PROJECT}" --wait --quiet
echo "  migrate-job completed."

# A migrated schema alone does not repair pre-feature Matters whose persisted
# next-hearing date has no scheduled hearing. This one-shot job is provider-free,
# bounded, idempotent, and pinned to the exact API image before QA reads them.
echo "--- legacy next-hearing materialization (exact candidate image) ---"
HEARING_BACKFILL_JOB=caseops-backfill-next-hearings
HEARING_BACKFILL_ACTION=update
if ! gcloud run jobs describe "${HEARING_BACKFILL_JOB}" \
  --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
  HEARING_BACKFILL_ACTION=create
fi
gcloud run jobs "${HEARING_BACKFILL_ACTION}" "${HEARING_BACKFILL_JOB}" \
  --image "${API_IMMUTABLE_IMAGE}" \
  --command python \
  --args "^|^-m|caseops_api.scripts.backfill_next_hearings" \
  --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
  --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false" \
  --set-secrets "CASEOPS_DATABASE_URL=caseops-database-url:latest,CASEOPS_AUTH_SECRET=caseops-auth-secret:latest" \
  --set-cloudsql-instances "${PROJECT}:${REGION}:caseops-db" \
  --task-timeout 30m \
  --max-retries 0 \
  --region "${REGION}" --project "${PROJECT}" --quiet
HEARING_BACKFILL_IMAGE=$(gcloud run jobs describe "${HEARING_BACKFILL_JOB}" \
  --region "${REGION}" --project "${PROJECT}" \
  --format='value(spec.template.spec.template.spec.containers[0].image)')
if [[ "${HEARING_BACKFILL_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
  echo "ERROR: ${HEARING_BACKFILL_JOB} is not pinned to the candidate API digest."
  exit 1
fi
gcloud run jobs execute "${HEARING_BACKFILL_JOB}" \
  --region "${REGION}" --project "${PROJECT}" --wait --quiet
echo "  legacy next-hearing materialization completed from ${API_IMMUTABLE_IMAGE}."

# The statute catalog is release data, not an optional operator follow-up.
# Pin the one-shot job to the exact candidate image and run it before traffic
# so a green application deploy cannot leave production with an empty verified
# Act selector or a stale seed image.
echo "--- verified statute catalog seed (exact candidate image) ---"
STATUTE_SEED_JOB=caseops-seed-statutes
STATUTE_SEED_ACTION=update
if ! gcloud run jobs describe "${STATUTE_SEED_JOB}" \
  --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
  STATUTE_SEED_ACTION=create
fi
gcloud run jobs "${STATUTE_SEED_ACTION}" "${STATUTE_SEED_JOB}" \
  --image "${API_IMMUTABLE_IMAGE}" \
  --command python \
  --args "^|^-m|caseops_api.scripts.seed_statutes" \
  --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
  --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false" \
  --set-secrets "CASEOPS_DATABASE_URL=caseops-database-url:latest,CASEOPS_AUTH_SECRET=caseops-auth-secret:latest" \
  --set-cloudsql-instances "${PROJECT}:${REGION}:caseops-db" \
  --task-timeout 10m \
  --max-retries 0 \
  --region "${REGION}" --project "${PROJECT}" --quiet
STATUTE_SEED_IMAGE=$(gcloud run jobs describe "${STATUTE_SEED_JOB}" \
  --region "${REGION}" --project "${PROJECT}" \
  --format='value(spec.template.spec.template.spec.containers[0].image)')
if [[ "${STATUTE_SEED_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
  echo "ERROR: ${STATUTE_SEED_JOB} is not pinned to the candidate API digest."
  exit 1
fi
gcloud run jobs execute "${STATUTE_SEED_JOB}" \
  --region "${REGION}" --project "${PROJECT}" --wait --quiet
echo "  verified statute catalog seeded from ${API_IMMUTABLE_IMAGE}."

# Licensed-source prices are public release configuration. Seed all five
# machine-verifiable cost categories before traffic so activation never waits
# on platform-admin data entry or a human approval record.
echo "--- verified Indian Kanoon price schedule seed (exact candidate image) ---"
INDIAN_KANOON_COST_SEED_JOB=caseops-seed-indian-kanoon-costs
INDIAN_KANOON_COST_SEED_ACTION=update
if ! gcloud run jobs describe "${INDIAN_KANOON_COST_SEED_JOB}" \
  --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
  INDIAN_KANOON_COST_SEED_ACTION=create
fi
gcloud run jobs "${INDIAN_KANOON_COST_SEED_ACTION}" "${INDIAN_KANOON_COST_SEED_JOB}" \
  --image "${API_IMMUTABLE_IMAGE}" \
  --command python \
  --args "^|^-m|caseops_api.scripts.seed_indian_kanoon_costs" \
  --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
  --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false" \
  --set-secrets "CASEOPS_DATABASE_URL=caseops-database-url:latest,CASEOPS_AUTH_SECRET=caseops-auth-secret:latest" \
  --set-cloudsql-instances "${PROJECT}:${REGION}:caseops-db" \
  --task-timeout 10m \
  --max-retries 0 \
  --region "${REGION}" --project "${PROJECT}" --quiet
INDIAN_KANOON_COST_SEED_IMAGE=$(gcloud run jobs describe "${INDIAN_KANOON_COST_SEED_JOB}" \
  --region "${REGION}" --project "${PROJECT}" \
  --format='value(spec.template.spec.template.spec.containers[0].image)')
if [[ "${INDIAN_KANOON_COST_SEED_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
  echo "ERROR: ${INDIAN_KANOON_COST_SEED_JOB} is not pinned to the candidate API digest."
  exit 1
fi
gcloud run jobs execute "${INDIAN_KANOON_COST_SEED_JOB}" \
  --region "${REGION}" --project "${PROJECT}" --wait --quiet
echo "  verified Indian Kanoon prices seeded from ${API_IMMUTABLE_IMAGE}."

# Auto-detect optional Meta WhatsApp Cloud API secrets before reconciling
# recurring jobs so both the four scheduled alert delivery jobs and caseops-api
# activate automatically once all five secrets exist in Secret Manager, while
# staying safely fail-closed (no broken mounts) until provisioned.
WA_DELIVERY_ENABLED="false"
WA_OTP_TEMPLATE_ENABLED="false"
WA_TOKEN_STATE=$(gcloud secrets versions describe latest \
  --secret "${WHATSAPP_ACCESS_TOKEN_SECRET}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || WA_TOKEN_STATE=""
WA_APP_STATE=$(gcloud secrets versions describe latest \
  --secret "${WHATSAPP_APP_SECRET_NAME}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || WA_APP_STATE=""
WA_VERIFY_STATE=$(gcloud secrets versions describe latest \
  --secret "${WHATSAPP_WEBHOOK_VERIFY_TOKEN_SECRET}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || WA_VERIFY_STATE=""
WA_PHONE_ID_STATE=$(gcloud secrets versions describe latest \
  --secret "${WHATSAPP_PHONE_NUMBER_ID_SECRET}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || WA_PHONE_ID_STATE=""
WA_BIZ_PHONE_STATE=$(gcloud secrets versions describe latest \
  --secret "${WHATSAPP_BUSINESS_PHONE_SECRET}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || WA_BIZ_PHONE_STATE=""
WA_OTP_TPL_STATE=$(gcloud secrets versions describe latest \
  --secret "${WHATSAPP_OTP_TEMPLATE_NAME_SECRET}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || WA_OTP_TPL_STATE=""
if [[ "${WA_TOKEN_STATE}" == "ENABLED" && "${WA_APP_STATE}" == "ENABLED" && \
      "${WA_VERIFY_STATE}" == "ENABLED" && "${WA_PHONE_ID_STATE}" == "ENABLED" && \
      "${WA_BIZ_PHONE_STATE}" == "ENABLED" ]]; then
  WA_DELIVERY_ENABLED="true"
  if [[ "${WA_OTP_TPL_STATE}" == "ENABLED" ]]; then
    WA_OTP_TEMPLATE_ENABLED="true"
  fi
  echo "--- verified Meta WhatsApp India INR rate schedule seed (exact candidate image) ---"
  WHATSAPP_COST_SEED_JOB=caseops-seed-whatsapp-costs
  WHATSAPP_COST_SEED_ACTION=update
  if ! gcloud run jobs describe "${WHATSAPP_COST_SEED_JOB}" \
    --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
    WHATSAPP_COST_SEED_ACTION=create
  fi
  gcloud run jobs "${WHATSAPP_COST_SEED_ACTION}" "${WHATSAPP_COST_SEED_JOB}" \
    --image "${API_IMMUTABLE_IMAGE}" \
    --command python \
    --args "^|^-m|caseops_api.scripts.seed_whatsapp_costs" \
    --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
    --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false" \
    --set-secrets "CASEOPS_DATABASE_URL=caseops-database-url:latest,CASEOPS_AUTH_SECRET=caseops-auth-secret:latest" \
    --set-cloudsql-instances "${PROJECT}:${REGION}:caseops-db" \
    --task-timeout 10m \
    --max-retries 0 \
    --region "${REGION}" --project "${PROJECT}" --quiet
  WHATSAPP_COST_SEED_IMAGE=$(gcloud run jobs describe "${WHATSAPP_COST_SEED_JOB}" \
    --region "${REGION}" --project "${PROJECT}" \
    --format='value(spec.template.spec.template.spec.containers[0].image)')
  if [[ "${WHATSAPP_COST_SEED_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
    echo "ERROR: ${WHATSAPP_COST_SEED_JOB} is not pinned to the candidate API digest."
    exit 1
  fi
  gcloud run jobs execute "${WHATSAPP_COST_SEED_JOB}" \
    --region "${REGION}" --project "${PROJECT}" --wait --quiet
  echo "  verified Meta WhatsApp India INR price seeded from ${API_IMMUTABLE_IMAGE}."
fi

# Auto-detect optional Pine Labs Online secrets before reconciling recurring
# jobs so both caseops-billing-reconcile and caseops-api activate automatically
# once all four secrets exist with an ENABLED version in Secret Manager, while
# staying safely fail-closed (no broken mounts) until provisioned.
PINE_LABS_BILLING_ENABLED="false"
PINE_LABS_ENABLED_COUNT=0
PL_MERCHANT_ID_STATE=$(gcloud secrets versions describe latest \
  --secret "${PINE_LABS_MERCHANT_ID_SECRET}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || PL_MERCHANT_ID_STATE=""
PL_CLIENT_ID_STATE=$(gcloud secrets versions describe latest \
  --secret "${PINE_LABS_CLIENT_ID_SECRET}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || PL_CLIENT_ID_STATE=""
PL_CLIENT_SECRET_STATE=$(gcloud secrets versions describe latest \
  --secret "${PINE_LABS_CLIENT_SECRET_NAME}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || PL_CLIENT_SECRET_STATE=""
PL_WEBHOOK_SECRET_STATE=$(gcloud secrets versions describe latest \
  --secret "${PINE_LABS_WEBHOOK_SECRET_NAME}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || PL_WEBHOOK_SECRET_STATE=""
for pl_state in \
  "${PL_MERCHANT_ID_STATE}" \
  "${PL_CLIENT_ID_STATE}" \
  "${PL_CLIENT_SECRET_STATE}" \
  "${PL_WEBHOOK_SECRET_STATE}"; do
  if [[ "${pl_state}" == "ENABLED" ]]; then
    PINE_LABS_ENABLED_COUNT=$((PINE_LABS_ENABLED_COUNT + 1))
  fi
done
if [[ "${PINE_LABS_ENABLED_COUNT}" -eq 4 ]]; then
  PINE_LABS_BILLING_ENABLED="true"
else
  echo "  Pine Labs secrets incomplete (${PINE_LABS_ENABLED_COUNT}/4); keeping Pine Labs disabled on this deploy"
fi

# Auto-detect the primary Gemini API key secret (Google AI Studio Paid Tier)
# before reconciling recurring jobs so both caseops-api and all six LLM Cloud
# Run Jobs switch atomically to caseops-gemini-api-key:latest once provisioned,
# while authenticating via Vertex AI Managed ADC (perfect-period-305406/global)
# with zero OpenAI key whenever the secret is not yet provisioned.
GEMINI_API_KEY_ENABLED="false"
GEMINI_SCHEDULER_ARGS=()
GEMINI_SECRET_STATE=$(gcloud secrets versions describe latest \
  --secret "${GEMINI_API_KEY_SECRET}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || GEMINI_SECRET_STATE=""
if [[ "${GEMINI_SECRET_STATE}" == "ENABLED" ]]; then
  GEMINI_API_KEY_ENABLED="true"
  GEMINI_SCHEDULER_ARGS=(--enable-gemini-api-key)
fi

# Step 3 - converge the complete recurring-job inventory. This repairs image,
# target, cadence, time-zone, desired scheduler state, inventory-owned task
# timeout, OAuth identity, and per-job invoker IAM drift from one checked-in
# source, verifies the canonical configuration, and only then pauses
# superseded scheduler names.
echo "--- 3/6 reconcile recurring-job inventory ---"
SCHEDULER_HOLD_ARGS=(--hold-scheduler-paused caseops-case-tracking-poll-1800-ist
  --hold-scheduler-paused caseops-document-processing-cadence
  --hold-scheduler-paused caseops-court-sync-cadence
  --hold-scheduler-paused caseops-ai-jobs-cadence)
if [[ "${GEMINI_API_KEY_ENABLED}" == "true" ]]; then
  SCHEDULER_HOLD_ARGS+=(--enable-gemini-api-key)
  echo "  Gemini LLM key: overlaying ${GEMINI_API_KEY_SECRET}:latest onto recurring LLM Cloud Run Jobs."
else
  echo "  Gemini LLM jobs: using Vertex AI Managed ADC (${LLM_GEMINI_PROJECT}/${LLM_GEMINI_LOCATION}; ${GEMINI_API_KEY_SECRET} not yet provisioned)."
fi
if [[ "${WA_DELIVERY_ENABLED}" == "true" ]]; then
  SCHEDULER_HOLD_ARGS+=(--enable-whatsapp-delivery)
  if [[ "${WA_OTP_TEMPLATE_ENABLED}" == "true" ]]; then
    SCHEDULER_HOLD_ARGS+=(--whatsapp-otp-template)
  fi
  echo "  WhatsApp alerts: overlaying Meta Cloud API secrets onto recurring alert delivery jobs."
fi
if [[ "${PINE_LABS_BILLING_ENABLED}" == "true" ]]; then
  SCHEDULER_HOLD_ARGS+=(--enable-pine-labs-billing)
  echo "  Pine Labs billing: overlaying Pine Labs Online secrets onto caseops-billing-reconcile."
fi
if [[ "${PRIVATE_PROJECTION_SCHEDULER_HOLD}" == "true" ]]; then
  SCHEDULER_HOLD_ARGS+=(
    --hold-scheduler-paused
    caseops-private-projection-maintenance-cadence
  )
  echo "  private projection scheduler remains paused through release certification."
fi
for reconcile_attempt in 1 2 3; do
  if python scripts/scheduler_inventory.py reconcile \
    --project "${PROJECT}" \
    --region "${REGION}" \
    --image "${API_IMMUTABLE_IMAGE}" \
    "${SCHEDULER_HOLD_ARGS[@]}"; then
    break
  fi
  if [[ "${reconcile_attempt}" == "3" ]]; then
    echo "ERROR: recurring-job inventory reconciliation failed after three bounded attempts."
    exit 1
  fi
  echo "  scheduler control plane did not converge (attempt ${reconcile_attempt}/3); retrying."
  sleep $((reconcile_attempt * 5))
done

# Private projection failures have a zero-error-budget security impact at
# hydration and a five-minute removal SLO in the derived index. Reconcile the
# log metric, real notification channel and alert policy before routing traffic.
python scripts/reconcile_monitoring_alerts.py reconcile \
  --project "${PROJECT}" \
  --notification-email "${ALERT_NOTIFICATION_EMAIL}"

# Index coverage is a release invariant. Execute the just-reconciled job from
# the immutable candidate image and abort before routing traffic on any schema,
# definition, validity, readiness, or foreign-key coverage failure.
echo "--- database index health pre-route gate ---"
gcloud run jobs execute caseops-db-index-health \
  --region "${REGION}" --project "${PROJECT}" --wait --quiet
echo "  database index health completed."

# This manually invokable release fixture is not part of recurring inventory.
# Every release pins it to the immutable candidate without execution before
# traffic moves. After exact traffic and health pass, this script executes the
# resulting job generation once so the hosted browser gate can consume the
# SHA-scoped synthetic fixtures.
echo "--- production QA bootstrap immutable repin (no execution) ---"
  A0_QA_JOB_BEFORE=""
  A0_QA_JOB_AFTER=""
  A0_QA_JOB_POST=""
  A0_QA_EXECUTION=""
  A0_BASELINE_TEMP=""
  cleanup_a0_control_files() {
    [[ -z "${A0_QA_JOB_BEFORE}" ]] || rm -f -- "${A0_QA_JOB_BEFORE}"
    [[ -z "${A0_QA_JOB_AFTER}" ]] || rm -f -- "${A0_QA_JOB_AFTER}"
    [[ -z "${A0_QA_JOB_POST}" ]] || rm -f -- "${A0_QA_JOB_POST}"
    [[ -z "${A0_QA_EXECUTION}" ]] || rm -f -- "${A0_QA_EXECUTION}"
    [[ -z "${A0_BASELINE_TEMP}" ]] || rm -f -- "${A0_BASELINE_TEMP}"
  }
  trap cleanup_a0_control_files EXIT
  A0_QA_JOB_BEFORE=$(mktemp)
  A0_QA_JOB_AFTER=$(mktemp)
  gcloud run jobs describe caseops-ip-qa-bootstrap \
    --region "${REGION}" \
    --project "${PROJECT}" \
    --format=json > "${A0_QA_JOB_BEFORE}"
  gcloud run jobs update caseops-ip-qa-bootstrap \
    --image "${API_IMMUTABLE_IMAGE}" \
    --update-env-vars "CASEOPS_QA_RELEASE_SHA=${HEAD_SHA}" \
    --region "${REGION}" \
    --project "${PROJECT}" \
    --quiet
  gcloud run jobs describe caseops-ip-qa-bootstrap \
    --region "${REGION}" \
    --project "${PROJECT}" \
    --format=json > "${A0_QA_JOB_AFTER}"
  if ! python - "${A0_QA_JOB_BEFORE}" "${A0_QA_JOB_AFTER}" \
    "${API_IMMUTABLE_IMAGE}" "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
    "${PROJECT}:${REGION}:caseops-db" "${HEAD_SHA}" <<'PY'
import json
from copy import deepcopy
import sys

before_path, after_path, image, service_account, cloud_sql, release_sha = sys.argv[1:]
before = json.load(open(before_path, encoding="utf-8"))
after = json.load(open(after_path, encoding="utf-8"))
metadata = after.get("metadata", {})
status = after.get("status", {})
before_template = before.get("spec", {}).get("template", {})
before_job_spec = before_template.get("spec", {})
before_task_spec = before_job_spec.get("template", {}).get("spec", {})
before_container = (before_task_spec.get("containers") or [{}])[0]
after_template = after.get("spec", {}).get("template", {})
job_spec = after_template.get("spec", {})
task_spec = job_spec.get("template", {}).get("spec", {})
container = (task_spec.get("containers") or [{}])[0]
before_annotations = before_template.get("metadata", {}).get("annotations", {})
annotations = after_template.get("metadata", {}).get("annotations", {})
errors = []
if str(metadata.get("generation")) != str(status.get("observedGeneration")):
    errors.append("generation")
if not any(
    item.get("type") == "Ready" and str(item.get("status")).lower() == "true"
    for item in status.get("conditions", [])
):
    errors.append("ready")
if container.get("image") != image:
    errors.append("image")
if container.get("command") != ["caseops-bootstrap-ip-production-qa"]:
    errors.append("command")
if before_container.get("args") != container.get("args"):
    errors.append("args_changed")
if container.get("args") not in (None, []):
    errors.append("args")
env_rows = container.get("env", [])
env = {item.get("name"): item for item in env_rows}
if env.get("CASEOPS_AUTO_MIGRATE", {}).get("value") != "false":
    errors.append("auto_migrate")
if env.get("CASEOPS_QA_RELEASE_SHA", {}).get("value") != release_sha:
    errors.append("release_sha")
if task_spec.get("serviceAccountName") != service_account:
    errors.append("service_account")
if annotations.get("run.googleapis.com/cloudsql-instances") != cloud_sql:
    errors.append("cloud_sql")
if job_spec.get("taskCount") != 1:
    errors.append("task_count")
if job_spec.get("parallelism") not in (None, 1):
    errors.append("parallelism")
if task_spec.get("maxRetries") != 0:
    errors.append("max_retries")
if task_spec.get("timeoutSeconds") not in (600, "600", "600s"):
    errors.append("timeout")
for field in ("taskCount", "parallelism"):
    if before_job_spec.get(field) != job_spec.get(field):
        errors.append(f"{field}_changed")
for field in ("maxRetries", "timeoutSeconds"):
    if before_task_spec.get(field) != task_spec.get(field):
        errors.append(f"{field}_changed")
normalized_before_task_spec = deepcopy(before_task_spec)
normalized_after_task_spec = deepcopy(task_spec)
before_containers = normalized_before_task_spec.get("containers", [])
after_containers = normalized_after_task_spec.get("containers", [])
if before_containers and after_containers:
    before_container_normalized = before_containers[0]
    after_container_normalized = after_containers[0]
    before_env = {
        item.get("name"): item for item in before_container_normalized.pop("env", [])
    }
    after_env = {
        item.get("name"): item for item in after_container_normalized.pop("env", [])
    }
    before_env["CASEOPS_QA_RELEASE_SHA"] = {
        "name": "CASEOPS_QA_RELEASE_SHA",
        "value": release_sha,
    }
    if before_env != after_env:
        errors.append("environment_changed")
    before_container_normalized["image"] = image
if normalized_before_task_spec != normalized_after_task_spec:
    errors.append("all_container_configuration_changed")
for annotation in (
    "run.googleapis.com/cloudsql-instances",
    "run.googleapis.com/execution-environment",
):
    if before_annotations.get(annotation) != annotations.get(annotation):
        errors.append(f"{annotation}_changed")
before_status = before.get("status", {})
if before_status.get("executionCount") != status.get("executionCount"):
    errors.append("execution_count_changed")
if before_status.get("latestCreatedExecution", {}).get("name") != status.get(
    "latestCreatedExecution", {}
).get("name"):
    errors.append("latest_execution_changed")
if errors:
    print("QA bootstrap repin verification failed: " + ",".join(errors), file=sys.stderr)
    raise SystemExit(1)
PY
  then
    rm -f -- "${A0_QA_JOB_BEFORE}" "${A0_QA_JOB_AFTER}"
    echo "ERROR: caseops-ip-qa-bootstrap repin proof failed without execution."
    exit 1
  fi
  rm -f -- "${A0_QA_JOB_BEFORE}" "${A0_QA_JOB_AFTER}"
  A0_QA_JOB_BEFORE=""
  A0_QA_JOB_AFTER=""

if [[ "${A0_CAPTURE_RULE_GOVERNANCE_BASELINE}" == "true" ]]; then
  echo "--- IPLF-027B A0 final pre-route quiescence baseline ---"
  NONTERMINAL_EXECUTIONS=$(gcloud run jobs executions list \
    --region "${REGION}" \
    --project "${PROJECT}" \
    --format=json | python -c 'import json, sys; rows=json.load(sys.stdin); print("\n".join(str(row.get("metadata", {}).get("name", "<unknown>")) for row in rows if not any(condition.get("type") == "Completed" for condition in row.get("status", {}).get("conditions", []))))')
  if [[ -n "${NONTERMINAL_EXECUTIONS}" ]]; then
    echo "ERROR: nonterminal Cloud Run Job executions remain; refusing the A0 baseline:"
    printf '%s\n' "${NONTERMINAL_EXECUTIONS}"
    exit 1
  fi

  bash scripts/ip-rule-governance-fingerprint-job.sh \
    configure "${API_IMMUTABLE_IMAGE}" "${HEAD_SHA}"
  A0_BASELINE_TEMP=$(mktemp "${A0_RULE_GOVERNANCE_BASELINE_OUTPUT}.tmp.XXXXXX")
  if ! bash scripts/ip-rule-governance-fingerprint-job.sh \
    execute "${API_IMMUTABLE_IMAGE}" > "${A0_BASELINE_TEMP}"; then
    rm -f -- "${A0_BASELINE_TEMP}"
    echo "ERROR: A0 pre-route rule-governance fingerprint failed; aborting before API routing."
    exit 1
  fi
  if ! A0_RULE_GOVERNANCE_BASELINE_SHA=$(python \
    scripts/validate_ip_rule_governance_fingerprint.py \
    --require-postgresql \
    --print-sha \
    "${A0_BASELINE_TEMP}"); then
    rm -f -- "${A0_BASELINE_TEMP}"
    echo "ERROR: A0 fingerprint output was not the complete canonical snapshot; aborting before API routing."
    exit 1
  fi
  mv -- "${A0_BASELINE_TEMP}" "${A0_RULE_GOVERNANCE_BASELINE_OUTPUT}"
  A0_BASELINE_TEMP=""
  echo "A0_RULE_GOVERNANCE_BASELINE_SHA256=${A0_RULE_GOVERNANCE_BASELINE_SHA}"
  echo "  pre-route evidence=${A0_RULE_GOVERNANCE_BASELINE_OUTPUT}"
  trap - EXIT
fi

# Migration, job reconciliation, alert/index checks and QA repinning can also
# take several minutes. Recheck immediately before creating a serving revision.
assert_current_main "final pre-route gate"
cancel_active_prod_verification

# Step 3 — deploy API. CASEOPS_AUTO_MIGRATE=false stays in the service
# env from the manifest, so the new pods will NOT try to migrate again.
echo "--- 4/6 deploy caseops-api ---"
if [[ "${NATIVE_LINK_ENABLED}" == "true" ]]; then
  assert_current_main "before-native-signing-secret"
  NATIVE_SIGNING_STATE=$(gcloud secrets versions describe latest --secret "${NATIVE_SIGNING_SECRET}" \
    --project "${PROJECT}" --format 'value(state)' | tr -d '\r') || NATIVE_SIGNING_STATE=""
  if [[ "${NATIVE_SIGNING_STATE}" != "ENABLED" ]]; then
    echo "ERROR: native sign-in needs an enabled ${NATIVE_SIGNING_SECRET} version; refusing release."
    exit 2
  fi
fi
CLAMAV_IMAGE=$(gcloud run services describe caseops-api \
  --region "${REGION}" \
  --project "${PROJECT}" \
  --format='value(spec.template.spec.containers[1].image)')
if [[ -z "${CLAMAV_IMAGE}" ]]; then
  echo "EG-003 REGRESSION: cannot resolve the deployed ClamAV image; refusing a partial multi-container deploy."
  exit 1
fi
# This image fences serving in lifespan until clamd answers PONG. Start the
# scanner and API together instead of serializing their cold initialization.
# gcloud's empty dependency update deletes a map key, so omit it on reruns
# where the canonical release already removed that key.
API_DEPENDENCY_FLAGS=()
CURRENT_CONTAINER_DEPENDENCIES=$(gcloud run services describe caseops-api \
  --region "${REGION}" --project "${PROJECT}" \
  --format="value(spec.template.metadata.annotations.'run.googleapis.com/container-dependencies')")
API_HAS_STARTUP_DEPENDENCY=$(python -c 'import json,sys; data=json.loads(sys.argv[1] or "{}"); assert isinstance(data,dict), "Invalid container dependency map"; print("yes" if "api" in data else "no")' "${CURRENT_CONTAINER_DEPENDENCIES}")
if [[ "${API_HAS_STARTUP_DEPENDENCY}" == "yes" ]]; then
  API_DEPENDENCY_FLAGS=(--depends-on '')
fi
# Prepare only on canonical main after validating the exact HTTPS ALB/NEG tree.
# Values remain inside the helper; only an immutable secret version is output.
RATE_IDENTITY_EVIDENCE_DIR=$(mktemp -d)
assert_current_main "before-purpose-edge-reconciliation"
python scripts/reconcile_rate_identity_edge.py prepare --expected-sha "${HEAD_SHA}" \
  --output "${RATE_IDENTITY_EVIDENCE_DIR}/prepared.json"
RATE_IDENTITY_SECRET_VERSION=$(python -c 'import json,sys; d=json.load(open(sys.argv[1])); v=d["secret_version"]; assert str(v).isdigit(); print(v)' "${RATE_IDENTITY_EVIDENCE_DIR}/prepared.json")
assert_current_main "after-purpose-edge-reconciliation"
PORTFOLIO_EXPORT_EVIDENCE_DIR=$(mktemp -d)
assert_current_main "before-portfolio-export-queue"
python scripts/portfolio_export_release.py provision --expected-sha "${HEAD_SHA}" \
  --project "${PROJECT}" --region "${REGION}" > "${PORTFOLIO_EXPORT_EVIDENCE_DIR}/provisioned.json"
assert_current_main "after-portfolio-export-queue"

# Configure primary Gemini credentials and optional gemini-4-neon drafting on
# caseops-api. Legacy OpenAI LLM secrets (CASEOPS_LLM_API_KEY /
# CASEOPS_OPENAI_API_KEY) are explicitly removed on every deploy.
API_REMOVE_SECRETS="CASEOPS_LLM_API_KEY,CASEOPS_OPENAI_API_KEY"
GEMINI_API_SECRET=""
GEMINI_DRAFTING_ENV="|CASEOPS_LLM_PROVIDER_DRAFTING=|CASEOPS_LLM_MODEL_DRAFTING=|CASEOPS_LLM_REASONING_EFFORT_DRAFTING="
if [[ "${GEMINI_API_KEY_ENABLED}" == "true" ]]; then
  GEMINI_API_SECRET=",CASEOPS_LLM_GEMINI_API_KEY=${GEMINI_API_KEY_SECRET}:latest"
  GEMINI_DRAFTING_ENV="|CASEOPS_LLM_PROVIDER_DRAFTING=gemini|CASEOPS_LLM_MODEL_DRAFTING=${LLM_DRAFTING_GEMINI_MODEL}|CASEOPS_LLM_REASONING_EFFORT_DRAFTING=high"
  echo "  primary LLM: gemini/${LLM_MODEL} + drafting gemini/${LLM_DRAFTING_GEMINI_MODEL} (thinking=high) via ${GEMINI_API_KEY_SECRET}"
else
  API_REMOVE_SECRETS="${API_REMOVE_SECRETS},CASEOPS_LLM_GEMINI_API_KEY"
  if [[ "${PROBE_VERTEX_DRAFTING}" == "true" ]]; then
    echo "--- zero-cost Vertex AI Gemini readiness probe (caseops-runtime) ---"
    gcloud services enable aiplatform.googleapis.com --project "${PROJECT}" --quiet || true
    VERTEX_PROBE_JOB=caseops-probe-vertex-gemini
    VERTEX_PROBE_ACTION=update
    if ! gcloud run jobs describe "${VERTEX_PROBE_JOB}" \
      --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
      VERTEX_PROBE_ACTION=create
    fi
    gcloud run jobs "${VERTEX_PROBE_ACTION}" "${VERTEX_PROBE_JOB}" \
      --image "${API_IMMUTABLE_IMAGE}" \
      --command python \
      --args "^|^-m|caseops_api.scripts.probe_vertex_gemini|--project|${PROJECT}|--location|global|--model|${LLM_DRAFTING_GEMINI_MODEL}" \
      --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
      --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false" \
      --cpu 1 \
      --memory 512Mi \
      --task-timeout 2m \
      --tasks 1 \
      --parallelism 1 \
      --max-retries 0 \
      --region "${REGION}" --project "${PROJECT}" --quiet
    VERTEX_PROBE_IMAGE=$(gcloud run jobs describe "${VERTEX_PROBE_JOB}" \
      --region "${REGION}" --project "${PROJECT}" \
      --format='value(spec.template.spec.template.spec.containers[0].image)')
    if [[ "${VERTEX_PROBE_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
      echo "ERROR: ${VERTEX_PROBE_JOB} is not pinned to the candidate API digest."
      exit 1
    fi
    set +e
    gcloud run jobs execute "${VERTEX_PROBE_JOB}" \
      --region "${REGION}" --project "${PROJECT}" --wait --quiet
    VERTEX_PROBE_RC=$?
    set -e
    echo "  vertex probe logs (content-free):"
    gcloud logging read \
      "resource.type=cloud_run_job AND resource.labels.job_name=${VERTEX_PROBE_JOB} AND (textPayload:* OR jsonPayload:*)" \
      --project "${PROJECT}" --limit 10 --freshness 10m \
      --format='json(timestamp,textPayload,jsonPayload)' 2>/dev/null || true
    if [[ "${VERTEX_PROBE_RC}" -eq 0 ]]; then
      GEMINI_DRAFTING_ENV="|CASEOPS_LLM_PROVIDER_DRAFTING=gemini|CASEOPS_LLM_MODEL_DRAFTING=${LLM_DRAFTING_GEMINI_MODEL}|CASEOPS_LLM_REASONING_EFFORT_DRAFTING=high"
      echo "  drafting LLM: gemini/${LLM_DRAFTING_GEMINI_MODEL} (thinking=high) via Vertex AI (${PROJECT}/global)"
    else
      echo "  drafting LLM: ${LLM_PROVIDER}/${LLM_MODEL} (Vertex AI probe did not admit ${LLM_DRAFTING_GEMINI_MODEL}; staying safely on ${LLM_PROVIDER}/${LLM_MODEL})"
    fi
  else
    echo "  primary LLM: ${LLM_PROVIDER}/${LLM_MODEL} via Vertex AI (${LLM_GEMINI_PROJECT}/${LLM_GEMINI_LOCATION}; ${GEMINI_API_KEY_SECRET} not yet provisioned)"
  fi
fi

# Optional zero-cost Vertex AI Gemini readiness probe for gemini-3.8-flash when
# CASEOPS_PROBE_VERTEX_FALLBACK=true is requested. Since Gemini is now the sole
# primary provider, CASEOPS_LLM_FALLBACK_ENABLED stays false.
LLM_FALLBACK_GEMINI_MODEL="gemini-3.8-flash"
if [[ "${PROBE_VERTEX_FALLBACK}" == "true" ]]; then
  echo "--- zero-cost Vertex AI Gemini readiness probe (caseops-runtime) ---"
  gcloud services enable aiplatform.googleapis.com --project "${PROJECT}" --quiet || true
  VERTEX_FALLBACK_PROBE_JOB=caseops-probe-vertex-gemini-fallback
  VERTEX_FALLBACK_PROBE_ACTION=update
  if ! gcloud run jobs describe "${VERTEX_FALLBACK_PROBE_JOB}" \
    --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
    VERTEX_FALLBACK_PROBE_ACTION=create
  fi
  gcloud run jobs "${VERTEX_FALLBACK_PROBE_ACTION}" "${VERTEX_FALLBACK_PROBE_JOB}" \
    --image "${API_IMMUTABLE_IMAGE}" \
    --command python \
    --args "^|^-m|caseops_api.scripts.probe_vertex_gemini|--project|${PROJECT}|--location|global|--model|${LLM_FALLBACK_GEMINI_MODEL}" \
    --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
    --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false" \
    --cpu 1 \
    --memory 512Mi \
    --task-timeout 2m \
    --tasks 1 \
    --parallelism 1 \
    --max-retries 0 \
    --region "${REGION}" --project "${PROJECT}" --quiet
  VERTEX_FALLBACK_PROBE_IMAGE=$(gcloud run jobs describe "${VERTEX_FALLBACK_PROBE_JOB}" \
    --region "${REGION}" --project "${PROJECT}" \
    --format='value(spec.template.spec.template.spec.containers[0].image)')
  if [[ "${VERTEX_FALLBACK_PROBE_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
    echo "ERROR: ${VERTEX_FALLBACK_PROBE_JOB} is not pinned to the candidate API digest."
    exit 1
  fi
  set +e
  gcloud run jobs execute "${VERTEX_FALLBACK_PROBE_JOB}" \
    --region "${REGION}" --project "${PROJECT}" --wait --quiet
  VERTEX_FALLBACK_PROBE_RC=$?
  set -e
  echo "  vertex readiness probe logs (content-free):"
  gcloud logging read \
    "resource.type=cloud_run_job AND resource.labels.job_name=${VERTEX_FALLBACK_PROBE_JOB} AND (textPayload:* OR jsonPayload:*)" \
    --project "${PROJECT}" --limit 10 --freshness 10m \
    --format='json(timestamp,textPayload,jsonPayload)' 2>/dev/null || true
  if [[ "${VERTEX_FALLBACK_PROBE_RC}" -eq 0 ]]; then
    echo "  Vertex AI Gemini readiness probe passed: gemini/${LLM_FALLBACK_GEMINI_MODEL} (${PROJECT}/global, INR 10,000/month cap)"
  else
    echo "  Vertex AI Gemini readiness probe did not admit ${LLM_FALLBACK_GEMINI_MODEL}"
  fi
fi

# Mount optional WhatsApp (Meta Cloud API) and SMS (MSG91 DLT) secrets onto
# caseops-api when provisioned in Secret Manager, staying fail-closed until then.
PHONE_CHANNEL_SECRETS=""
PHONE_CHANNEL_ENV=""
PHONE_CHANNEL_ANY_ENABLED="false"
if [[ "${WA_DELIVERY_ENABLED}" == "true" ]]; then
  PHONE_CHANNEL_SECRETS="${PHONE_CHANNEL_SECRETS},CASEOPS_WHATSAPP_ACCESS_TOKEN=${WHATSAPP_ACCESS_TOKEN_SECRET}:latest,CASEOPS_WHATSAPP_APP_SECRET=${WHATSAPP_APP_SECRET_NAME}:latest,CASEOPS_WHATSAPP_WEBHOOK_VERIFY_TOKEN=${WHATSAPP_WEBHOOK_VERIFY_TOKEN_SECRET}:latest,CASEOPS_WHATSAPP_PHONE_NUMBER_ID=${WHATSAPP_PHONE_NUMBER_ID_SECRET}:latest,CASEOPS_WHATSAPP_BUSINESS_PHONE_E164=${WHATSAPP_BUSINESS_PHONE_SECRET}:latest"
  PHONE_CHANNEL_ENV="${PHONE_CHANNEL_ENV}|CASEOPS_WHATSAPP_ENABLED=true|CASEOPS_WHATSAPP_TEMPLATE_LANGUAGE=en|CASEOPS_WHATSAPP_HEARING_TEMPLATE_NAME=caseops_hearing_reminder|CASEOPS_WHATSAPP_ALERT_TEMPLATE_NAME=caseops_alert"
  if [[ "${WA_OTP_TEMPLATE_ENABLED}" == "true" ]]; then
    PHONE_CHANNEL_ENV="${PHONE_CHANNEL_ENV}|CASEOPS_WHATSAPP_OTP_TEMPLATE_NAME=caseops_otp"
  fi
  PHONE_CHANNEL_ANY_ENABLED="true"
  echo "  WhatsApp alerts: Meta Cloud API secrets and templates mounted on caseops-api"
fi
MSG91_STATE=$(gcloud secrets versions describe latest \
  --secret "${MSG91_AUTH_KEY_SECRET}" \
  --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || MSG91_STATE=""
if [[ "${MSG91_STATE}" == "ENABLED" ]]; then
  PHONE_CHANNEL_SECRETS="${PHONE_CHANNEL_SECRETS},CASEOPS_MSG91_AUTH_KEY=${MSG91_AUTH_KEY_SECRET}:latest"
  PHONE_CHANNEL_ENV="${PHONE_CHANNEL_ENV}|CASEOPS_MSG91_ENABLED=true"
  PHONE_CHANNEL_ANY_ENABLED="true"
  echo "  SMS alerts: MSG91 auth key detected and mounted"
fi
if [[ "${PHONE_CHANNEL_ANY_ENABLED}" == "true" ]]; then
  PHONE_CHANNEL_ENV="${PHONE_CHANNEL_ENV}|CASEOPS_PHONE_NOTIFICATION_TRANSPORT=live|CASEOPS_PHONE_NOTIFICATIONS_KILL_SWITCH=false"
fi

# Mount optional Pine Labs Online billing secrets onto caseops-api when all
# four secrets exist with an ENABLED version in Secret Manager, staying
# fail-closed until provisioned.
PINE_LABS_API_SECRETS=""
PINE_LABS_API_ENV=""
if [[ "${PINE_LABS_BILLING_ENABLED}" == "true" ]]; then
  PINE_LABS_API_SECRETS=",CASEOPS_PINE_LABS_MERCHANT_ID=${PINE_LABS_MERCHANT_ID_SECRET}:latest,CASEOPS_PINE_LABS_CLIENT_ID=${PINE_LABS_CLIENT_ID_SECRET}:latest,CASEOPS_PINE_LABS_CLIENT_SECRET=${PINE_LABS_CLIENT_SECRET_NAME}:latest,CASEOPS_PINE_LABS_WEBHOOK_SECRET=${PINE_LABS_WEBHOOK_SECRET_NAME}:latest"
  PINE_LABS_API_ENV="|CASEOPS_PINE_LABS_ENV=production|CASEOPS_PINE_LABS_API_BASE_URL=https://api.pluralpay.in|CASEOPS_PINE_LABS_LIVE_CHECKOUT_ENABLED=true|CASEOPS_PINE_LABS_SUBSCRIPTIONS_ENABLED=true|CASEOPS_PINE_LABS_PAYMENT_LINKS_ENABLED=true|CASEOPS_PINE_LABS_PAYMENT_ORDER_PATH=/api/checkout/v1/orders|CASEOPS_PINE_LABS_PAYMENT_LINK_PATH=/api/pay/v1/paymentlink|CASEOPS_PINE_LABS_SETTLEMENT_PATH=/api/settlements/v1/list|CASEOPS_PUBLIC_API_URL=https://api.caseops.ai"
  echo "  Pine Labs billing: Pine Labs Online secrets and production config mounted on caseops-api"
fi

# The release declares request-based billing (--cpu-throttling: CPU only while
# a request is in flight) and startup CPU boost rather than inheriting them
# from live service state. Both are revision-template flags, so they precede
# the first --container: gcloud parses everything after it per container and
# rejects them there.
gcloud run deploy caseops-api \
  --region "${REGION}" \
  --project "${PROJECT}" \
  --quiet \
  --concurrency "${API_CONCURRENCY}" \
  --max "${API_MAX_INSTANCES}" \
  --max-instances "${API_MAX_INSTANCES}" \
  --timeout "${API_TIMEOUT_SECONDS}s" \
  --min "${API_MIN_INSTANCES}" \
  --min-instances default \
  --cpu-throttling \
  --cpu-boost \
  --container api \
  --port 8080 \
  --image "${API_IMAGE}" \
  ${API_DEPENDENCY_FLAGS[@]+"${API_DEPENDENCY_FLAGS[@]}"} \
  --startup-probe "tcpSocket.port=8080,initialDelaySeconds=0,periodSeconds=2,timeoutSeconds=1,failureThreshold=120" \
  --remove-secrets "${API_REMOVE_SECRETS}" \
  --update-secrets "CASEOPS_PORTFOLIO_EXPORT_WORKER_SECRET=${PORTFOLIO_EXPORT_WORKER_SECRET}:latest,CASEOPS_RATE_IDENTITY_EDGE_SECRET=${RATE_IDENTITY_EDGE_SECRET}:${RATE_IDENTITY_SECRET_VERSION},CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET=${MACHINE_READINESS_EVIDENCE_SECRET}:latest,CASEOPS_INDIAN_KANOON_API_TOKEN=${INDIAN_KANOON_API_TOKEN_SECRET}:latest,CASEOPS_SARVAM_API_KEY=${SARVAM_API_KEY_SECRET}:latest,CASEOPS_SENDGRID_API_KEY=${SENDGRID_API_KEY_SECRET}:latest${GEMINI_API_SECRET}${PHONE_CHANNEL_SECRETS}${PINE_LABS_API_SECRETS}${NATIVE_API_SECRET}" \
  --update-env-vars "^|^CASEOPS_RELEASE_SHA=${HEAD_SHA}|${PUBLIC_LEAD_MAIL_ENV}|${PORTFOLIO_EXPORT_ENV}|CASEOPS_GCP_PROJECT_ID=${PROJECT}|CASEOPS_DOCUMENT_PROCESSING_DISPATCH_MODE=cloud_run_job|CASEOPS_DOCUMENT_PROCESSING_RUN_REGION=${REGION}|CASEOPS_DOCUMENT_PROCESSING_RUN_JOB=caseops-document-processing|CASEOPS_COURT_SYNC_DISPATCH_MODE=cloud_run_job|CASEOPS_COURT_SYNC_RUN_REGION=${REGION}|CASEOPS_COURT_SYNC_RUN_JOB=caseops-court-sync|CASEOPS_AI_JOB_DISPATCH_MODE=cloud_run_job|CASEOPS_AI_JOB_RUN_REGION=${REGION}|CASEOPS_AI_JOB_RUN_JOB=caseops-ai-jobs|CASEOPS_RATE_IDENTITY_REQUIRED=true|CASEOPS_RATE_IDENTITY_EDGE_HTTPS=true|${IP_RULE_GOVERNANCE_ENV}|CASEOPS_CLAMAV_REQUIRED=true|CASEOPS_LLM_PROVIDER=${LLM_PROVIDER}|CASEOPS_LLM_MODEL=${LLM_MODEL}|CASEOPS_LLM_MODEL_RECOMMENDATIONS=${LLM_RECOMMENDATIONS_MODEL}|CASEOPS_LLM_GEMINI_PROJECT=${LLM_GEMINI_PROJECT}|CASEOPS_LLM_GEMINI_LOCATION=${LLM_GEMINI_LOCATION}|CASEOPS_LLM_FALLBACK_ENABLED=false|CASEOPS_DB_STATEMENT_TIMEOUT_MS=60000|CASEOPS_DB_LOCK_TIMEOUT_MS=5000|CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS=60000|CASEOPS_DB_POOL_SIZE=${API_DB_POOL_SIZE}|CASEOPS_DB_MAX_OVERFLOW=${API_DB_MAX_OVERFLOW}|CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS=${PAID_PROVIDER_BLOCKED_COMPANY_SLUGS}|CASEOPS_INDIAN_KANOON_ENABLED=true|CASEOPS_INDIAN_KANOON_API_BASE_URL=https://api.indiankanoon.org|CASEOPS_INDIAN_KANOON_TERMS_OWNER=${INDIAN_KANOON_TERMS_OWNER}|CASEOPS_INDIAN_KANOON_TERMS_APPROVED_AT=${INDIAN_KANOON_TERMS_APPROVED_AT}|CASEOPS_INDIAN_KANOON_TERMS_EXPIRES_AT=${INDIAN_KANOON_TERMS_EXPIRES_AT}|CASEOPS_INDIAN_KANOON_PERMITTED_USES=${INDIAN_KANOON_PERMITTED_USES}|CASEOPS_INDIAN_KANOON_DAILY_BUDGET_MINOR=${INDIAN_KANOON_DAILY_BUDGET_MINOR}|CASEOPS_INDIAN_KANOON_MONTHLY_BUDGET_MINOR=${INDIAN_KANOON_MONTHLY_BUDGET_MINOR}|CASEOPS_INDIAN_KANOON_RETENTION_DAYS=${INDIAN_KANOON_RETENTION_DAYS}|CASEOPS_INDIAN_KANOON_MAX_SEARCH_PAGE=${INDIAN_KANOON_MAX_SEARCH_PAGE}|CASEOPS_INDIAN_KANOON_MAX_RESULTS=${INDIAN_KANOON_MAX_RESULTS}|CASEOPS_SARVAM_DOCUMENT_AI_ENABLED=true|CASEOPS_GOOGLE_TRANSLATION_ENABLED=true|CASEOPS_GOOGLE_TRANSLATION_LOCATION=${GOOGLE_TRANSLATION_LOCATION}|CASEOPS_DRAFT_AUTHORITY_EXCERPT_CHARS=${DRAFT_AUTHORITY_EXCERPT_CHARS}|CASEOPS_LLM_MAX_OUTPUT_TOKENS_DRAFTING=${LLM_MAX_OUTPUT_TOKENS_DRAFTING}|CASEOPS_INDIAN_KANOON_CACHE_TTL_SECONDS=${INDIAN_KANOON_CACHE_TTL_SECONDS}|CASEOPS_INDIAN_KANOON_DOCUMENT_CACHE_TTL_SECONDS=${INDIAN_KANOON_DOCUMENT_CACHE_TTL_SECONDS}|CASEOPS_ECOURTSINDIA_SHARED_CACHE_ENABLED=true|CASEOPS_ECOURTSINDIA_ORDER_CACHE_ENABLED=true|CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED=true|CASEOPS_CAUSE_LIST_ECOURTSINDIA_BATCH_ENABLED=true|CASEOPS_CAUSE_LIST_PUBLIC_FEED_ENABLED=true|CASEOPS_CAUSE_LIST_INSTANT_NOTIFY_ENABLED=true|CASEOPS_PUBLIC_APP_URL=https://caseops.ai|CASEOPS_SENDGRID_SENDER_EMAIL=hearings@caseops.ai|CASEOPS_SENDGRID_SENDER_NAME=CaseOps|CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_ENABLED=true|CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_PROVIDER=sendgrid${GEMINI_DRAFTING_ENV}${PHONE_CHANNEL_ENV}${PINE_LABS_API_ENV}${NATIVE_API_ENV}" \
  ${API_REMOVE_ENV_FLAGS[@]+"${API_REMOVE_ENV_FLAGS[@]}"} \
  --cpu "${API_CPU}" \
  --memory "${API_MEMORY}" \
  --container clamav \
  --image "${CLAMAV_IMAGE}" \
  --startup-probe "tcpSocket.port=3310,initialDelaySeconds=0,periodSeconds=2,timeoutSeconds=1,failureThreshold=120"
echo "  caseops-api at 100% traffic on ${TAG} (${API_CPU} CPU, ${API_MEMORY}, concurrency ${API_CONCURRENCY}, db-pool ${API_DB_POOL_SIZE}+${API_DB_MAX_OVERFLOW}, service-min ${API_MIN_INSTANCES}, service-max ${API_MAX_INSTANCES})."

# Step 4 — deploy web.
echo "--- 5/6 deploy caseops-web ---"
gcloud run deploy caseops-web \
  --image "${WEB_IMAGE}" --region "${REGION}" --project "${PROJECT}" --quiet \
  --update-env-vars "CASEOPS_RELEASE_SHA=${HEAD_SHA},CASEOPS_RATE_IDENTITY_REQUIRED=true,CASEOPS_RATE_IDENTITY_EDGE_HTTPS=true,CASEOPS_API_BASE_URL=https://api.caseops.ai${NATIVE_WEB_ENV}" \
  ${NATIVE_WEB_REMOVE_FLAGS[@]+"${NATIVE_WEB_REMOVE_FLAGS[@]}"} \
  --update-secrets "CASEOPS_RATE_IDENTITY_EDGE_SECRET=${RATE_IDENTITY_EDGE_SECRET}:${RATE_IDENTITY_SECRET_VERSION}" \
  --min "${WEB_MIN_INSTANCES}" \
  --min-instances default
echo "  caseops-web at 100% traffic on ${TAG} (service-min ${WEB_MIN_INSTANCES})."

# Preview tags pin old revisions as externally routable targets. Combined with
# revision-level minScale left by historical deploys, those tags kept obsolete
# API containers alive after DB-secret rotation. They repeatedly failed startup
# and consumed Cloud Run/Cloud SQL capacity. A production release has one
# canonical target, so converge both services to latest-only routing.
gcloud run services update-traffic caseops-api \
  --region "${REGION}" --project "${PROJECT}" --to-latest --clear-tags --quiet
gcloud run services update-traffic caseops-web \
  --region "${REGION}" --project "${PROJECT}" --to-latest --clear-tags --quiet
echo "  stale API/web revision tags cleared; 100% traffic remains on latest."

# Step 5 — staleness sweep. Fails the script if the public domain
# doesn't return the new image tag, so you don't think you deployed
# when you actually didn't.
echo "--- 6/6 staleness sweep ---"
LIVE_API_TAG=$(gcloud run services describe caseops-api --project "${PROJECT}" --region "${REGION}" --format='value(spec.template.spec.containers[0].image)' | grep -oE "[a-f0-9]+$")
LIVE_WEB_TAG=$(gcloud run services describe caseops-web --project "${PROJECT}" --region "${REGION}" --format='value(spec.template.spec.containers[0].image)' | grep -oE "[a-f0-9]+$")
if [[ "${LIVE_API_TAG}" != "${TAG}" || "${LIVE_WEB_TAG}" != "${TAG}" ]]; then
  echo "STALENESS DETECTED: api=${LIVE_API_TAG} web=${LIVE_WEB_TAG} expected=${TAG}"
  exit 1
fi
LIVE_API_SERVICE_JSON=$(gcloud run services describe caseops-api \
  --region "${REGION}" \
  --project "${PROJECT}" \
  --format=json)
if ! LIVE_API_READBACK=$(python - \
  "${HEAD_SHA}" \
  "${API_MIN_INSTANCES}" \
  "${MACHINE_READINESS_EVIDENCE_SECRET}" \
  "${PAID_PROVIDER_BLOCKED_COMPANY_SLUGS}" \
  "${INDIAN_KANOON_API_TOKEN_SECRET}" \
  "${INDIAN_KANOON_TERMS_OWNER}" \
  "${INDIAN_KANOON_TERMS_APPROVED_AT}" \
  "${INDIAN_KANOON_TERMS_EXPIRES_AT}" \
  "${INDIAN_KANOON_PERMITTED_USES}" \
  "${INDIAN_KANOON_DAILY_BUDGET_MINOR}" \
  "${INDIAN_KANOON_MONTHLY_BUDGET_MINOR}" \
  "${INDIAN_KANOON_RETENTION_DAYS}" \
  "${INDIAN_KANOON_MAX_SEARCH_PAGE}" \
  "${INDIAN_KANOON_MAX_RESULTS}" \
  "${API_CONCURRENCY}" \
  "${API_TIMEOUT_SECONDS}" \
  "${API_MAX_INSTANCES}" \
  "${LIVE_API_SERVICE_JSON}" \
  "${IP_RULE_GOVERNANCE_ENABLED}" \
  "${IP_RULE_GOVERNANCE_EXPIRES_AT}" \
  "${SARVAM_API_KEY_SECRET}" \
  "${GOOGLE_TRANSLATION_LOCATION}" \
  "${API_DB_POOL_SIZE}" \
  "${API_DB_MAX_OVERFLOW}" \
  "${GEMINI_API_KEY_ENABLED}" \
  "${GEMINI_API_KEY_SECRET}" <<'PY'
import json
import sys

expected_sha = sys.argv[1]
expected_min = sys.argv[2]
expected_machine_readiness_secret = sys.argv[3]
expected_llm_env = {
    "CASEOPS_LLM_PROVIDER": "gemini",
    "CASEOPS_LLM_MODEL": "gemini-3.8-flash",
    "CASEOPS_LLM_MODEL_RECOMMENDATIONS": "gemini-3.8-flash",
    "CASEOPS_LLM_GEMINI_PROJECT": "perfect-period-305406",
    "CASEOPS_LLM_GEMINI_LOCATION": "global",
    "CASEOPS_LLM_FALLBACK_ENABLED": "false",
}
expected_paid_provider_blocked_slugs = sys.argv[4]
expected_indian_kanoon_secret = sys.argv[5]
expected_indian_kanoon_env = {
    "CASEOPS_INDIAN_KANOON_ENABLED": "true",
    "CASEOPS_INDIAN_KANOON_API_BASE_URL": "https://api.indiankanoon.org",
    "CASEOPS_INDIAN_KANOON_TERMS_OWNER": sys.argv[6],
    "CASEOPS_INDIAN_KANOON_TERMS_APPROVED_AT": sys.argv[7],
    "CASEOPS_INDIAN_KANOON_TERMS_EXPIRES_AT": sys.argv[8],
    "CASEOPS_INDIAN_KANOON_PERMITTED_USES": sys.argv[9],
    "CASEOPS_INDIAN_KANOON_DAILY_BUDGET_MINOR": sys.argv[10],
    "CASEOPS_INDIAN_KANOON_MONTHLY_BUDGET_MINOR": sys.argv[11],
    "CASEOPS_INDIAN_KANOON_RETENTION_DAYS": sys.argv[12],
    "CASEOPS_INDIAN_KANOON_MAX_SEARCH_PAGE": sys.argv[13],
    "CASEOPS_INDIAN_KANOON_MAX_RESULTS": sys.argv[14],
}
expected_concurrency = sys.argv[15]
expected_timeout_seconds = sys.argv[16]
expected_max = sys.argv[17]
service = json.loads(sys.argv[18])
expected_rule_governance = sys.argv[19]
# Empty when governance is disabled: the expiry variable must then be absent.
expected_rule_governance_expiry = sys.argv[20]
expected_sarvam_secret = sys.argv[21]
expected_document_rendition_env = {
    "CASEOPS_SARVAM_DOCUMENT_AI_ENABLED": "true",
    "CASEOPS_GOOGLE_TRANSLATION_ENABLED": "true",
    "CASEOPS_GOOGLE_TRANSLATION_LOCATION": sys.argv[22],
}
expected_db_pool_env = {
    "CASEOPS_DB_POOL_SIZE": sys.argv[23],
    "CASEOPS_DB_MAX_OVERFLOW": sys.argv[24],
}
expected_gemini_api_key_enabled = sys.argv[25]
expected_gemini_secret = sys.argv[26]
metadata = service.get("metadata") or {}
spec = service.get("spec") or {}
status = service.get("status") or {}
errors = []

annotations = metadata.get("annotations") or {}
if str(annotations.get("run.googleapis.com/minScale")) != expected_min:
    errors.append("service-level minimum capacity does not match API_MIN_INSTANCES")
if str(annotations.get("run.googleapis.com/maxScale")) != expected_max:
    errors.append("service-level maximum capacity does not match API_MAX_INSTANCES")

if str(metadata.get("generation")) != str(status.get("observedGeneration")):
    errors.append("metadata.generation does not match status.observedGeneration")

conditions = {
    str(row.get("type")): str(row.get("status"))
    for row in status.get("conditions") or []
}
for condition in ("Ready", "ConfigurationsReady", "RoutesReady"):
    if conditions.get(condition) != "True":
        errors.append(f"{condition} is not True")

latest_created = str(status.get("latestCreatedRevisionName") or "")
latest_ready = str(status.get("latestReadyRevisionName") or "")
if not latest_ready or latest_created != latest_ready:
    errors.append("latest created and ready revisions do not match")

spec_traffic = spec.get("traffic") or []
if len(spec_traffic) != 1:
    errors.append("spec.traffic must contain exactly one entry")
else:
    row = spec_traffic[0]
    if row.get("latestRevision") is not True or int(row.get("percent") or 0) != 100:
        errors.append("spec.traffic is not 100% latest")
    if row.get("tag"):
        errors.append("spec.traffic still has a tag")

status_traffic = status.get("traffic") or []
if len(status_traffic) != 1:
    errors.append("status.traffic must contain exactly one entry")
else:
    row = status_traffic[0]
    if (
        str(row.get("revisionName") or "") != latest_ready
        or row.get("latestRevision") is not True
        or int(row.get("percent") or 0) != 100
    ):
        errors.append("status.traffic is not 100% on the exact latest-ready revision")
    if row.get("tag"):
        errors.append("status.traffic still has a tag")

template = spec.get("template") or {}
template_spec = template.get("spec") or {}
containers = template_spec.get("containers") or []
template_annotations = (template.get("metadata") or {}).get("annotations") or {}
if str(template_annotations.get("autoscaling.knative.dev/maxScale")) != expected_max:
    errors.append("revision-level maximum capacity does not match API_MAX_INSTANCES")
if str(template_spec.get("containerConcurrency")) != expected_concurrency:
    errors.append("containerConcurrency does not match API_CONCURRENCY")
if str(template_spec.get("timeoutSeconds")) != expected_timeout_seconds:
    errors.append("request timeout does not match API_TIMEOUT_SECONDS")
if template_spec.get("serviceAccountName") != (
    "caseops-runtime@perfect-period-305406.iam.gserviceaccount.com"
):
    errors.append("API service identity does not match the document-job invoker")
# gcloud writes both declared flags as "True"; the live service reports
# "true". Request-based billing is also Cloud Run's default, which the service
# reported as no cpu-throttling annotation before the release declared it.
# "false" is instance-based billing, or a disabled boost.
cpu_throttling = template_annotations.get("run.googleapis.com/cpu-throttling")
if cpu_throttling is not None and str(cpu_throttling).lower() != "true":
    errors.append("request-based billing is not in effect (cpu-throttling is not true)")
if str(template_annotations.get("run.googleapis.com/startup-cpu-boost")).lower() != "true":
    errors.append("startup CPU boost is not enabled")
try:
    dependencies = json.loads(template_annotations.get("run.googleapis.com/container-dependencies") or "{}")
except (TypeError, ValueError):
    dependencies = None
if not isinstance(dependencies, dict) or dependencies.get("api"):
    errors.append("API startup is not independent of sidecar initialization")
api = next((row for row in containers if row.get("name") == "api"), None)
if api is None:
    errors.append("api container is missing")
else:
    # The image CMD is the only API entrypoint; an override bypasses it.
    if api.get("command") or api.get("args"):
        errors.append("API container overrides the image command or arguments")
    env = {str(row.get("name")): row for row in api.get("env") or []}
    if str((env.get("CASEOPS_CLAMAV_REQUIRED") or {}).get("value")) != "true":
        errors.append("required scanner lifespan readiness is not enabled")
    probe = api.get("startupProbe") or {}
    if (
        (probe.get("tcpSocket") or {}).get("port") != 8080
        or int(probe.get("initialDelaySeconds") or 0) != 0
        or probe.get("periodSeconds") != 2
        or probe.get("timeoutSeconds") != 1
        or probe.get("failureThreshold") != 120
    ):
        errors.append("API startup probe does not match the bounded readiness contract")
    if str((env.get("CASEOPS_RELEASE_SHA") or {}).get("value")) != expected_sha:
        errors.append("CASEOPS_RELEASE_SHA does not match exact HEAD")
    if (
        str((env.get("CASEOPS_IP_RULE_GOVERNANCE_ENABLED") or {}).get("value"))
        != expected_rule_governance
    ):
        errors.append(
            f"CASEOPS_IP_RULE_GOVERNANCE_ENABLED is not explicitly {expected_rule_governance}"
        )
    rule_governance_expiry = env.get("CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT")
    if not expected_rule_governance_expiry:
        if rule_governance_expiry is not None:
            errors.append(
                "CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT remains while rule "
                "governance is disabled"
            )
    elif (
        rule_governance_expiry is None
        or "valueFrom" in rule_governance_expiry
        or str(rule_governance_expiry.get("value")) != expected_rule_governance_expiry
    ):
        errors.append(
            "CASEOPS_IP_RULE_GOVERNANCE_ROLLOUT_EXPIRES_AT does not match the "
            "checked-in rollout expiry"
        )
    for name, expected_value in expected_llm_env.items():
        if str((env.get(name) or {}).get("value")) != expected_value:
            errors.append(f"{name} is missing or stale")
    if (
        str((env.get("CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS") or {}).get("value"))
        != expected_paid_provider_blocked_slugs
    ):
        errors.append("paid-provider test-tenant boundary is missing or stale")
    for name, expected_value in expected_indian_kanoon_env.items():
        if str((env.get(name) or {}).get("value")) != expected_value:
            errors.append(f"{name} is missing or stale")
    for name, expected_value in expected_document_rendition_env.items():
        if str((env.get(name) or {}).get("value")) != expected_value:
            errors.append(f"{name} is missing or stale")
    for name, expected_value in expected_db_pool_env.items():
        if str((env.get(name) or {}).get("value")) != expected_value:
            errors.append(f"{name} is missing or stale")
    for name, expected_value in {
        "CASEOPS_GCP_PROJECT_ID": "perfect-period-305406",
        "CASEOPS_DOCUMENT_PROCESSING_DISPATCH_MODE": "cloud_run_job",
        "CASEOPS_DOCUMENT_PROCESSING_RUN_REGION": "asia-south1",
        "CASEOPS_DOCUMENT_PROCESSING_RUN_JOB": "caseops-document-processing",
        "CASEOPS_COURT_SYNC_DISPATCH_MODE": "cloud_run_job",
        "CASEOPS_COURT_SYNC_RUN_REGION": "asia-south1",
        "CASEOPS_COURT_SYNC_RUN_JOB": "caseops-court-sync",
        "CASEOPS_AI_JOB_DISPATCH_MODE": "cloud_run_job",
        "CASEOPS_AI_JOB_RUN_REGION": "asia-south1",
        "CASEOPS_AI_JOB_RUN_JOB": "caseops-ai-jobs",
    }.items():
        if str((env.get(name) or {}).get("value")) != expected_value:
            errors.append(f"{name} is missing or stale")
    machine_secret_ref = (
        (env.get("CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET") or {})
        .get("valueFrom", {})
        .get("secretKeyRef", {})
    )
    if (
        str(machine_secret_ref.get("name")) != expected_machine_readiness_secret
        or str(machine_secret_ref.get("key")) != "latest"
    ):
        errors.append(
            "CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET is not bound to the "
            "dedicated latest Secret Manager version"
        )
    for legacy_llm_var in ("CASEOPS_LLM_API_KEY", "CASEOPS_OPENAI_API_KEY"):
        if env.get(legacy_llm_var) is not None:
            errors.append(
                f"legacy OpenAI LLM variable {legacy_llm_var} remains mounted on caseops-api"
            )
    for env_name, row in env.items():
        ref_name = str(
            ((row or {}).get("valueFrom") or {}).get("secretKeyRef", {}).get("name") or ""
        )
        if ref_name == "caseops-openai-api-key":
            errors.append(f"{env_name} still references retired caseops-openai-api-key")
    if expected_gemini_api_key_enabled == "true":
        gemini_secret_ref = (
            (env.get("CASEOPS_LLM_GEMINI_API_KEY") or {})
            .get("valueFrom", {})
            .get("secretKeyRef", {})
        )
        if (
            str(gemini_secret_ref.get("name")) != expected_gemini_secret
            or str(gemini_secret_ref.get("key")) != "latest"
        ):
            errors.append(
                "CASEOPS_LLM_GEMINI_API_KEY is not bound to the dedicated Gemini latest "
                "Secret Manager version"
            )
    elif env.get("CASEOPS_LLM_GEMINI_API_KEY") is not None:
        errors.append(
            "CASEOPS_LLM_GEMINI_API_KEY remains mounted while caseops-gemini-api-key is not enabled"
        )
    indian_kanoon_secret_ref = (
        (env.get("CASEOPS_INDIAN_KANOON_API_TOKEN") or {})
        .get("valueFrom", {})
        .get("secretKeyRef", {})
    )
    if (
        str(indian_kanoon_secret_ref.get("name")) != expected_indian_kanoon_secret
        or str(indian_kanoon_secret_ref.get("key")) != "latest"
    ):
        errors.append(
            "CASEOPS_INDIAN_KANOON_API_TOKEN is not bound to the dedicated "
            "latest Secret Manager version"
        )
    sarvam_secret_ref = (
        (env.get("CASEOPS_SARVAM_API_KEY") or {})
        .get("valueFrom", {})
        .get("secretKeyRef", {})
    )
    if (
        str(sarvam_secret_ref.get("name")) != expected_sarvam_secret
        or str(sarvam_secret_ref.get("key")) != "latest"
    ):
        errors.append(
            "CASEOPS_SARVAM_API_KEY is not bound to the dedicated "
            "latest Secret Manager version"
        )

if errors:
    print("; ".join(errors), file=sys.stderr)
    raise SystemExit(1)
clamav_rows = [row for row in containers if isinstance(row, dict) and row.get("name") == "clamav"]
clamav_present = len(clamav_rows)
clamav_probe = (clamav_rows[0].get("startupProbe") or {}) if clamav_present == 1 else {}
clamav_delay = "" if clamav_probe.get("initialDelaySeconds") is None else str(clamav_probe.get("initialDelaySeconds"))
clamav_period = "" if clamav_probe.get("periodSeconds") is None else str(clamav_probe.get("periodSeconds"))
clamav_timeout = "" if clamav_probe.get("timeoutSeconds") is None else str(clamav_probe.get("timeoutSeconds"))
clamav_failures = "" if clamav_probe.get("failureThreshold") is None else str(clamav_probe.get("failureThreshold"))
print(f"{latest_ready}|{clamav_present}|{clamav_delay}|{clamav_period}|{clamav_timeout}|{clamav_failures}")
PY
); then
  echo "TRAFFIC/REVISION DRIFT: caseops-api did not converge to the declared runtime contract, exact service capacity and one untagged exact-HEAD latest revision at 100%."
  exit 1
fi
LIVE_API_READBACK="${LIVE_API_READBACK//$'\r'/}"
IFS='|' read -r LIVE_API_REVISION SIDECAR_PRESENT CLAMAV_PROBE_DELAY CLAMAV_PROBE_PERIOD \
  CLAMAV_PROBE_TIMEOUT CLAMAV_PROBE_FAILURES <<< "${LIVE_API_READBACK}"
LIVE_API_REVISION_IMAGE=$(gcloud run revisions describe "${LIVE_API_REVISION}" \
  --region "${REGION}" \
  --project "${PROJECT}" \
  --format='value(spec.containers[0].image)')
if [[ "${LIVE_API_REVISION_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
  echo "REVISION IMAGE DRIFT: revision=${LIVE_API_REVISION} image=${LIVE_API_REVISION_IMAGE} expected=${API_IMMUTABLE_IMAGE}"
  exit 1
fi
if ! HEALTH=$(curl -fsS --connect-timeout 10 --max-time 30 --header 'X-CaseOps-Automated-Test:no-paid-providers' https://api.caseops.ai/api/health); then
  echo "API health request failed; refusing to certify this deploy."
  exit 1
fi
if ! python -c 'import json, sys; payload = json.loads(sys.argv[1]); raise SystemExit(0 if isinstance(payload, dict) and payload.get("status") == "ok" else 1)' "${HEALTH}"; then
  echo "API health response is not healthy: ${HEALTH}"
  exit 1
fi

assert_current_main "before-effective-purpose-edge-proof"
python scripts/reconcile_rate_identity_edge.py verify --expected-sha "${HEAD_SHA}" \
  --secret-version "${RATE_IDENTITY_SECRET_VERSION}" \
  --output "${RATE_IDENTITY_EVIDENCE_DIR}/verified.json"
python scripts/portfolio_export_release.py verify --expected-sha "${HEAD_SHA}" \
  --project "${PROJECT}" --region "${REGION}" > "${PORTFOLIO_EXPORT_EVIDENCE_DIR}/verified.json"
echo "  health=${HEALTH}"
echo "  api=${LIVE_API_TAG} revision=${LIVE_API_REVISION} web=${LIVE_WEB_TAG} (matches HEAD ${TAG}; rule governance explicitly ${IP_RULE_GOVERNANCE_ENABLED})"

# EG-003 regression guard. The clamav sidecar was wired via
# scripts/eg003-apply-clamav.sh on 2026-04-25. `gcloud run deploy
# --image` preserves multi-container shape, but a future
# `gcloud run services replace` from a stale YAML or a manual
# `gcloud run services update --remove-env-vars` could silently drop
# it. If the sidecar is missing, fail the deploy script — the operator
# must re-run scripts/eg003-apply-clamav.sh before the deploy is
# considered safe.
# EG-003 regression guard (values parsed from cached LIVE_API_SERVICE_JSON above).
if [[ "${SIDECAR_PRESENT}" != "1" ]]; then
  echo "EG-003 REGRESSION: clamav sidecar missing from caseops-api. Run scripts/eg003-apply-clamav.sh and redeploy."
  exit 1
fi
# Cloud Run omits zero-valued protobuf fields when serializing a service, so
# an empty initialDelaySeconds is the canonical representation of zero.
CLAMAV_PROBE_DELAY=${CLAMAV_PROBE_DELAY:-0}
if [[ "${CLAMAV_PROBE_DELAY}" != "0" || "${CLAMAV_PROBE_PERIOD}" != "2" || \
  "${CLAMAV_PROBE_TIMEOUT}" != "1" || "${CLAMAV_PROBE_FAILURES}" != "120" ]]; then
  echo "EG-003 REGRESSION: clamav startup probe delay=${CLAMAV_PROBE_DELAY} period=${CLAMAV_PROBE_PERIOD} timeout=${CLAMAV_PROBE_TIMEOUT} failureThreshold=${CLAMAV_PROBE_FAILURES}; expected 0/2/1/120."
  exit 1
fi
echo "  EG-003 clamav sidecar present with immediate two-second startup probing (1 s timeout, 120 attempts)."

# If main advanced during the two service deployments, keep the healthy exact
# revision serving but withhold release-owned mutations and certification. The
# next canonical-main release will supersede it.
assert_current_main "post-route pre-certification gate"

# Drain retained QA work before the canary captures its final private generation.
# Workers stay enabled for the later document-indexing acceptance journeys.
assert_current_main "pre-provider-scheduler-resume gate"
python scripts/document_worker_release.py activate --workers document,court,ai \
  --project "${PROJECT}" --region "${REGION}" --release-sha "${HEAD_SHA}" \
  --state "${WORKER_RELEASE_STATE}" --image "${API_IMMUTABLE_IMAGE}"
rm -f -- "${WORKER_RELEASE_STATE}"
python scripts/scheduler_inventory.py resume \
  --scheduler caseops-document-processing-cadence \
  --project "${PROJECT}" --region "${REGION}" --image "${API_IMMUTABLE_IMAGE}" \
  ${GEMINI_SCHEDULER_ARGS[@]+"${GEMINI_SCHEDULER_ARGS[@]}"}
python scripts/scheduler_inventory.py resume \
  --scheduler caseops-court-sync-cadence \
  --project "${PROJECT}" --region "${REGION}" --image "${API_IMMUTABLE_IMAGE}" \
  ${GEMINI_SCHEDULER_ARGS[@]+"${GEMINI_SCHEDULER_ARGS[@]}"}
python scripts/scheduler_inventory.py resume \
  --scheduler caseops-ai-jobs-cadence \
  --project "${PROJECT}" --region "${REGION}" --image "${API_IMMUTABLE_IMAGE}" \
  ${GEMINI_SCHEDULER_ARGS[@]+"${GEMINI_SCHEDULER_ARGS[@]}"}
python scripts/scheduler_inventory.py resume \
  --scheduler caseops-case-tracking-poll-1800-ist \
  --project "${PROJECT}" --region "${REGION}" --image "${API_IMMUTABLE_IMAGE}" \
  ${GEMINI_SCHEDULER_ARGS[@]+"${GEMINI_SCHEDULER_ARGS[@]}"}
assert_current_main "pre-QA document-quiescence gate"
python scripts/document_worker_release.py quiesce-qa \
  --project "${PROJECT}" --region "${REGION}" --release-sha "${HEAD_SHA}" \
  --image "${API_IMMUTABLE_IMAGE}"
assert_current_main "post-QA document-quiescence gate"

if [[ "${RUN_QA_BOT_CLEANUP}" == "true" ]]; then
  echo "--- execute fail-closed QA bot data & document hard-delete cleanup job ---"
  assert_current_main "pre-qa-bot-cleanup-job gate"
  QA_CLEANUP_JOB=caseops-qa-bot-cleanup
  QA_CLEANUP_ACTION=update
  if ! gcloud run jobs describe "${QA_CLEANUP_JOB}" \
    --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
    QA_CLEANUP_ACTION=create
  fi
  gcloud run jobs "${QA_CLEANUP_ACTION}" "${QA_CLEANUP_JOB}" \
    --image "${API_IMMUTABLE_IMAGE}" \
    --command caseops-cleanup-qa-bot-data \
    --args "^|^--execute|--confirm-qa-hard-delete" \
    --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
    --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false,CASEOPS_GCP_PROJECT_ID=${PROJECT},CASEOPS_DOCUMENT_STORAGE_BACKEND=gcs,CASEOPS_DOCUMENT_STORAGE_GCS_BUCKET=caseops-prod-documents,CASEOPS_LLM_PROVIDER=mock,CASEOPS_EMBEDDING_PROVIDER=mock,CASEOPS_DB_STATEMENT_TIMEOUT_MS=300000,CASEOPS_DB_LOCK_TIMEOUT_MS=15000,CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS=300000" \
    --set-secrets "CASEOPS_DATABASE_URL=caseops-database-url:latest,CASEOPS_AUTH_SECRET=caseops-auth-secret:latest" \
    --set-cloudsql-instances "${PROJECT}:${REGION}:caseops-db" \
    --cpu 2 \
    --memory 2Gi \
    --task-timeout 1800s \
    --tasks 1 \
    --parallelism 1 \
    --max-retries 0 \
    --region "${REGION}" --project "${PROJECT}" --quiet
  QA_CLEANUP_IMAGE=$(gcloud run jobs describe "${QA_CLEANUP_JOB}" \
    --region "${REGION}" --project "${PROJECT}" \
    --format='value(spec.template.spec.template.spec.containers[0].image)')
  if [[ "${QA_CLEANUP_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
    echo "ERROR: ${QA_CLEANUP_JOB} is not pinned to the candidate API digest."
    exit 1
  fi
  set +e
  gcloud run jobs execute "${QA_CLEANUP_JOB}" \
    --region "${REGION}" --project "${PROJECT}" --wait --quiet
  QA_CLEANUP_RC=$?
  set -e
  echo "  ${QA_CLEANUP_JOB} logs (redacted counts/errors):"
  gcloud logging read \
    "resource.type=cloud_run_job AND resource.labels.job_name=${QA_CLEANUP_JOB} AND (textPayload:* OR jsonPayload:*)" \
    --project "${PROJECT}" --limit 80 --freshness 45m \
    --format='value(timestamp,severity,textPayload,jsonPayload)' 2>/dev/null || true
  if [[ "${QA_CLEANUP_RC}" -ne 0 ]]; then
    echo "ERROR: ${QA_CLEANUP_JOB} failed with exit code ${QA_CLEANUP_RC}."
    exit "${QA_CLEANUP_RC}"
  fi
  echo "  ${QA_CLEANUP_JOB} completed synchronously from ${API_IMMUTABLE_IMAGE} (caseops-qa & caseops-ip-qa cleaned)."
  assert_current_main "post-qa-bot-cleanup-job gate"
fi

if [[ "${RUN_TEST_LEGAL_SYNTHETIC_CLEANUP}" == "true" ]]; then
  echo "--- execute fail-closed test-legal synthetic E2E leftover cleanup job ---"
  assert_current_main "pre-test-legal-synthetic-cleanup-job gate"
  TL_CLEANUP_JOB=caseops-test-legal-synthetic-cleanup
  TL_CLEANUP_ACTION=update
  if ! gcloud run jobs describe "${TL_CLEANUP_JOB}" \
    --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
    TL_CLEANUP_ACTION=create
  fi
  gcloud run jobs "${TL_CLEANUP_ACTION}" "${TL_CLEANUP_JOB}" \
    --image "${API_IMMUTABLE_IMAGE}" \
    --command caseops-cleanup-test-legal-synthetic \
    --args "^|^--slug|test-legal|--execute|--confirm-test-legal-synthetic-purge" \
    --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
    --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false,CASEOPS_GCP_PROJECT_ID=${PROJECT},CASEOPS_DOCUMENT_STORAGE_BACKEND=gcs,CASEOPS_DOCUMENT_STORAGE_GCS_BUCKET=caseops-prod-documents,CASEOPS_LLM_PROVIDER=mock,CASEOPS_EMBEDDING_PROVIDER=mock,CASEOPS_DB_STATEMENT_TIMEOUT_MS=300000,CASEOPS_DB_LOCK_TIMEOUT_MS=15000,CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS=300000" \
    --set-secrets "CASEOPS_DATABASE_URL=caseops-database-url:latest,CASEOPS_AUTH_SECRET=caseops-auth-secret:latest" \
    --set-cloudsql-instances "${PROJECT}:${REGION}:caseops-db" \
    --cpu 2 \
    --memory 2Gi \
    --task-timeout 1800s \
    --tasks 1 \
    --parallelism 1 \
    --max-retries 0 \
    --region "${REGION}" --project "${PROJECT}" --quiet
  TL_CLEANUP_IMAGE=$(gcloud run jobs describe "${TL_CLEANUP_JOB}" \
    --region "${REGION}" --project "${PROJECT}" \
    --format='value(spec.template.spec.template.spec.containers[0].image)')
  if [[ "${TL_CLEANUP_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
    echo "ERROR: ${TL_CLEANUP_JOB} is not pinned to the candidate API digest."
    exit 1
  fi
  set +e
  gcloud run jobs execute "${TL_CLEANUP_JOB}" \
    --region "${REGION}" --project "${PROJECT}" --wait --quiet
  TL_CLEANUP_RC=$?
  set -e
  echo "  ${TL_CLEANUP_JOB} logs (redacted counts/errors):"
  gcloud logging read \
    "resource.type=cloud_run_job AND resource.labels.job_name=${TL_CLEANUP_JOB} AND (textPayload:* OR jsonPayload:*)" \
    --project "${PROJECT}" --limit 80 --freshness 45m \
    --format='value(timestamp,severity,textPayload,jsonPayload)' 2>/dev/null || true
  if [[ "${TL_CLEANUP_RC}" -ne 0 ]]; then
    echo "ERROR: ${TL_CLEANUP_JOB} failed with exit code ${TL_CLEANUP_RC}."
    exit "${TL_CLEANUP_RC}"
  fi
  echo "  ${TL_CLEANUP_JOB} completed synchronously from ${API_IMMUTABLE_IMAGE} (test-legal synthetic leftovers cleaned)."
  assert_current_main "post-test-legal-synthetic-cleanup-job gate"
fi

# The release-specific production canary is a synthetic QA mutation and may run
# only after migration, exact traffic, public health, and sidecar checks pass.
# A completed execution on the current job generation is authoritative: a
# deploy retry skips it, while a failed execution remains failed closed instead
# of silently producing a second attempt for the same release.
echo "--- production QA bootstrap exact-generation execution ---"
A0_QA_JOB_POST=$(mktemp)
gcloud run jobs describe caseops-ip-qa-bootstrap \
  --region "${REGION}" \
  --project "${PROJECT}" \
  --format=json > "${A0_QA_JOB_POST}"
read -r QA_JOB_GENERATION QA_EXECUTION_COUNT QA_LATEST_EXECUTION < <(
  python - "${A0_QA_JOB_POST}" <<'PY' | tr -d '\r'
import json
import sys

payload = json.load(open(sys.argv[1], encoding="utf-8"))
metadata = payload.get("metadata", {})
status = payload.get("status", {})
print(
    metadata.get("generation", ""),
    status.get("executionCount", 0),
    status.get("latestCreatedExecution", {}).get("name", "-"),
)
PY
)
QA_JOB_GENERATION="${QA_JOB_GENERATION//$'\r'/}"
QA_EXECUTION_COUNT="${QA_EXECUTION_COUNT//$'\r'/}"
QA_LATEST_EXECUTION="${QA_LATEST_EXECUTION//$'\r'/}"
if [[ ! "${QA_JOB_GENERATION}" =~ ^[0-9]+$ ]] || \
   [[ ! "${QA_EXECUTION_COUNT}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: caseops-ip-qa-bootstrap generation/execution count is invalid."
  exit 1
fi

QA_EXECUTE_REQUIRED=true
if [[ "${QA_LATEST_EXECUTION}" != "-" ]]; then
  A0_QA_EXECUTION=$(mktemp)
  gcloud run jobs executions describe "${QA_LATEST_EXECUTION}" \
    --region "${REGION}" \
    --project "${PROJECT}" \
    --format=json > "${A0_QA_EXECUTION}"
  QA_LATEST_JOB_GENERATION=$(
    python - "${A0_QA_EXECUTION}" <<'PY' | tr -d '\r'
import json
import sys

payload = json.load(open(sys.argv[1], encoding="utf-8"))
print(payload.get("metadata", {}).get("labels", {}).get("run.googleapis.com/jobGeneration", ""))
PY
  )
  QA_LATEST_JOB_GENERATION="${QA_LATEST_JOB_GENERATION//$'\r'/}"
  if [[ "${QA_LATEST_JOB_GENERATION}" == "${QA_JOB_GENERATION}" ]]; then
    if ! python - "${A0_QA_EXECUTION}" <<'PY'
import json
import sys

payload = json.load(open(sys.argv[1], encoding="utf-8"))
completed = next(
    (
        row
        for row in payload.get("status", {}).get("conditions", [])
        if row.get("type") == "Completed"
    ),
    None,
)
if completed is None or str(completed.get("status")).lower() != "true":
    raise SystemExit(1)
PY
    then
      echo "ERROR: current-generation QA bootstrap already ran without success; refusing an automatic retry."
      exit 1
    fi
    QA_EXECUTE_REQUIRED=false
    echo "  QA bootstrap already completed once for job generation ${QA_JOB_GENERATION}; no second execution."
  fi
fi

if [[ "${QA_EXECUTE_REQUIRED}" == "true" ]]; then
  gcloud run jobs execute caseops-ip-qa-bootstrap \
    --region "${REGION}" \
    --project "${PROJECT}" \
    --wait --quiet
  gcloud run jobs describe caseops-ip-qa-bootstrap \
    --region "${REGION}" \
    --project "${PROJECT}" \
    --format=json > "${A0_QA_JOB_POST}"
  read -r QA_AFTER_GENERATION QA_AFTER_EXECUTION_COUNT QA_LATEST_EXECUTION < <(
    python - "${A0_QA_JOB_POST}" <<'PY' | tr -d '\r'
import json
import sys

payload = json.load(open(sys.argv[1], encoding="utf-8"))
metadata = payload.get("metadata", {})
status = payload.get("status", {})
print(
    metadata.get("generation", ""),
    status.get("executionCount", 0),
    status.get("latestCreatedExecution", {}).get("name", "-"),
)
PY
  )
  QA_AFTER_GENERATION="${QA_AFTER_GENERATION//$'\r'/}"
  QA_AFTER_EXECUTION_COUNT="${QA_AFTER_EXECUTION_COUNT//$'\r'/}"
  QA_LATEST_EXECUTION="${QA_LATEST_EXECUTION//$'\r'/}"
  if [[ "${QA_AFTER_GENERATION}" != "${QA_JOB_GENERATION}" ]] || \
     [[ "${QA_AFTER_EXECUTION_COUNT}" -ne $((QA_EXECUTION_COUNT + 1)) ]] || \
     [[ "${QA_LATEST_EXECUTION}" == "-" ]]; then
    echo "ERROR: QA bootstrap did not produce exactly one current-generation execution."
    exit 1
  fi
  rm -f -- "${A0_QA_EXECUTION}"
  A0_QA_EXECUTION=$(mktemp)
  gcloud run jobs executions describe "${QA_LATEST_EXECUTION}" \
    --region "${REGION}" \
    --project "${PROJECT}" \
    --format=json > "${A0_QA_EXECUTION}"
  if ! python - "${A0_QA_EXECUTION}" "${QA_JOB_GENERATION}" <<'PY'
import json
import sys

payload = json.load(open(sys.argv[1], encoding="utf-8"))
expected_generation = sys.argv[2]
labels = payload.get("metadata", {}).get("labels", {})
completed = next(
    (
        row
        for row in payload.get("status", {}).get("conditions", [])
        if row.get("type") == "Completed"
    ),
    None,
)
if labels.get("run.googleapis.com/jobGeneration") != expected_generation:
    raise SystemExit(1)
if completed is None or str(completed.get("status")).lower() != "true":
    raise SystemExit(1)
PY
  then
    echo "ERROR: exact-generation QA bootstrap execution was not successful."
    exit 1
  fi
  echo "  QA bootstrap ${QA_LATEST_EXECUTION} completed once for job generation ${QA_JOB_GENERATION}."
fi
rm -f -- "${A0_QA_JOB_POST}" "${A0_QA_EXECUTION}"
A0_QA_JOB_POST=""
A0_QA_EXECUTION=""
assert_current_main "post-QA bootstrap gate"

if [[ -n "${TEST_LEGAL_MANUAL_IP_GRANT_INPUT}" ]]; then
  assert_current_main "pre-test-legal-manual-ip-grant gate"
  python scripts/qa_manual_ip_grant_release.py execute \
    --input "${TEST_LEGAL_MANUAL_IP_GRANT_INPUT}" \
    --output "${TEST_LEGAL_MANUAL_IP_GRANT_OUTPUT}" \
    --expected-input-sha256 "${TEST_LEGAL_MANUAL_IP_GRANT_SHA256}" \
    --release-sha "${HEAD_SHA}" --image "${API_IMMUTABLE_IMAGE}"
  assert_current_main "post-test-legal-manual-ip-grant gate"
fi

# A push to main is not proof that a release started. Dispatch the exact-SHA
# browser gate only after both services pass every synchronous deploy gate.
echo "--- dispatch exact-release production verification ---"
assert_current_main "pre-QA dispatch gate"
gh workflow run prod-verify.yml \
  --repo mishrasanjeev/caseops \
  --ref main \
  -f "expected_release_sha=${HEAD_SHA}"
echo "  prod-verify.yml dispatched for exact release ${HEAD_SHA}."
if [[ "${PRIVATE_PROJECTION_SCHEDULER_HOLD}" == "true" ]]; then
  echo "  private projection cadence remains paused until prod-verify succeeds, followed by one clean rebuild execution and a second no-rebuild execution."
fi

if [[ "${RUN_MISSING_HC_INGEST}" == "true" ]]; then
  echo "--- launch missing-18 High Courts vector ingestion job (voyage-4-large, async) ---"
  assert_current_main "pre-missing-hc-ingest-job gate"
  VOYAGE_SECRET_STATE=$(gcloud secrets versions describe latest \
    --secret caseops-voyage-api-key \
    --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || VOYAGE_SECRET_STATE=""
  if [[ "${VOYAGE_SECRET_STATE}" != "ENABLED" ]]; then
    echo "ERROR: missing-HC vector ingestion needs an enabled caseops-voyage-api-key version."
    exit 2
  fi
  HC_INGEST_DISK_GB=$(gcloud sql instances describe caseops-db \
    --project "${PROJECT}" --format='value(settings.dataDiskSizeGb)' 2>/dev/null | tr -d '\r') || HC_INGEST_DISK_GB=""
  HC_INGEST_AUTORESIZE=$(gcloud sql instances describe caseops-db \
    --project "${PROJECT}" --format='value(settings.storageAutoResize)' 2>/dev/null | tr -d '\r') || HC_INGEST_AUTORESIZE=""
  if [[ ! "${HC_INGEST_DISK_GB}" =~ ^[0-9]+$ ]]; then
    HC_INGEST_DISK_GB=200
  fi
  echo "  caseops-db disk capacity=${HC_INGEST_DISK_GB}GB storageAutoResize=${HC_INGEST_AUTORESIZE:-unknown}"
  HC_INGEST_JOB=caseops-hc-missing-ingest
  HC_INGEST_ACTION=update
  if ! gcloud run jobs describe "${HC_INGEST_JOB}" \
    --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
    HC_INGEST_ACTION=create
  fi
  gcloud run jobs "${HC_INGEST_ACTION}" "${HC_INGEST_JOB}" \
    --image "${API_IMMUTABLE_IMAGE}" \
    --command python \
    --args "^|^-m|caseops_api.scripts.ingest_missing_hcs_job|--wave1-target-docs|40|--wave1-limit|60|--wave2-limit|150|--min-chars|2500|--batch-size|15|--min-disk-headroom-gb|30|--db-disk-capacity-gb|${HC_INGEST_DISK_GB}|--verbose" \
    --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
    --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false,CASEOPS_EMBEDDING_PROVIDER=voyage,CASEOPS_EMBEDDING_MODEL=voyage-4-large,CASEOPS_EMBEDDING_DIMENSIONS=1024,CASEOPS_OCR_PROVIDER=none,CASEOPS_VOYAGE_DAILY_CAP_USD=20,CASEOPS_DB_STATEMENT_TIMEOUT_MS=120000,CASEOPS_DB_LOCK_TIMEOUT_MS=10000,CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS=120000" \
    --set-secrets "CASEOPS_DATABASE_URL=caseops-database-url:latest,CASEOPS_AUTH_SECRET=caseops-auth-secret:latest,CASEOPS_EMBEDDING_API_KEY=caseops-voyage-api-key:latest" \
    --set-cloudsql-instances "${PROJECT}:${REGION}:caseops-db" \
    --cpu 2 \
    --memory 4Gi \
    --task-timeout 43200s \
    --tasks 1 \
    --parallelism 1 \
    --max-retries 0 \
    --region "${REGION}" --project "${PROJECT}" --quiet
  HC_INGEST_IMAGE=$(gcloud run jobs describe "${HC_INGEST_JOB}" \
    --region "${REGION}" --project "${PROJECT}" \
    --format='value(spec.template.spec.template.spec.containers[0].image)')
  if [[ "${HC_INGEST_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
    echo "ERROR: ${HC_INGEST_JOB} is not pinned to the candidate API digest."
    exit 1
  fi
  gcloud run jobs execute "${HC_INGEST_JOB}" \
    --region "${REGION}" --project "${PROJECT}" --async --quiet
  echo "  ${HC_INGEST_JOB} started asynchronously from ${API_IMMUTABLE_IMAGE} (voyage-4-large, 1024 dims)."
fi

if [[ "${RUN_S3_METADATA_GRAPH_SYNC}" == "true" ]]; then
  echo "--- launch zero-cost S3 metadata docket graph sync job (async) ---"
  assert_current_main "pre-s3-metadata-graph-sync-job gate"
  S3_GRAPH_JOB=caseops-s3-metadata-graph-sync
  S3_GRAPH_ACTION=update
  if ! gcloud run jobs describe "${S3_GRAPH_JOB}" \
    --region "${REGION}" --project "${PROJECT}" >/dev/null 2>&1; then
    S3_GRAPH_ACTION=create
  fi
  gcloud run jobs "${S3_GRAPH_ACTION}" "${S3_GRAPH_JOB}" \
    --image "${API_IMMUTABLE_IMAGE}" \
    --command python \
    --args "^|^-m|caseops_api.scripts.ingest_s3_metadata_graph|--years|2025,2024|--max-records-per-archive|500|--max-total-records|5000|--verbose" \
    --service-account "caseops-runtime@${PROJECT}.iam.gserviceaccount.com" \
    --set-env-vars "CASEOPS_ENV=cloud,CASEOPS_AUTO_MIGRATE=false,CASEOPS_DB_STATEMENT_TIMEOUT_MS=120000,CASEOPS_DB_LOCK_TIMEOUT_MS=10000,CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS=120000" \
    --set-secrets "CASEOPS_DATABASE_URL=caseops-database-url:latest,CASEOPS_AUTH_SECRET=caseops-auth-secret:latest" \
    --set-cloudsql-instances "${PROJECT}:${REGION}:caseops-db" \
    --cpu 1 \
    --memory 2Gi \
    --task-timeout 3600s \
    --tasks 1 \
    --parallelism 1 \
    --max-retries 0 \
    --region "${REGION}" --project "${PROJECT}" --quiet
  S3_GRAPH_IMAGE=$(gcloud run jobs describe "${S3_GRAPH_JOB}" \
    --region "${REGION}" --project "${PROJECT}" \
    --format='value(spec.template.spec.template.spec.containers[0].image)')
  if [[ "${S3_GRAPH_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
    echo "ERROR: ${S3_GRAPH_JOB} is not pinned to the candidate API digest."
    exit 1
  fi
  gcloud run jobs execute "${S3_GRAPH_JOB}" \
    --region "${REGION}" --project "${PROJECT}" --async --quiet
  echo "  ${S3_GRAPH_JOB} started asynchronously from ${API_IMMUTABLE_IMAGE} (zero-cost AWS Open Data S3 metadata)."
fi

if [[ "${RUN_JUDGMENT_CRAWLER_BACKFILL}" == "true" ]]; then
  echo "--- launch 25-portal official judgment crawler backfill job (async) ---"
  assert_current_main "pre-judgment-crawler-backfill-job gate"
  VOYAGE_SECRET_STATE=$(gcloud secrets versions describe latest \
    --secret caseops-voyage-api-key \
    --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || VOYAGE_SECRET_STATE=""
  if [[ "${VOYAGE_SECRET_STATE}" != "ENABLED" ]]; then
    echo "ERROR: judgment crawler backfill needs an enabled caseops-voyage-api-key version."
    exit 2
  fi
  CRAWLER_JOB=caseops-judgment-crawler-sync
  CRAWLER_JOB_IMAGE=$(gcloud run jobs describe "${CRAWLER_JOB}" \
    --region "${REGION}" --project "${PROJECT}" \
    --format='value(spec.template.spec.template.spec.containers[0].image)')
  if [[ "${CRAWLER_JOB_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
    echo "ERROR: ${CRAWLER_JOB} is not pinned to the candidate API digest."
    exit 1
  fi
  gcloud run jobs execute "${CRAWLER_JOB}" \
    --region "${REGION}" --project "${PROJECT}" --async --quiet
  echo "  ${CRAWLER_JOB} started asynchronously from ${API_IMMUTABLE_IMAGE} (25 official zero-CAPTCHA portals, full OCR + voyage-4-large)."
fi

if [[ "${RUN_CORPUS_S3_SYNC_NOW}" == "true" ]]; then
  echo "--- launch regular SC + 25-HC AWS Open Data S3 sync job (async) ---"
  assert_current_main "pre-corpus-s3-regular-sync-job gate"
  VOYAGE_SECRET_STATE=$(gcloud secrets versions describe latest \
    --secret caseops-voyage-api-key \
    --project "${PROJECT}" --format 'value(state)' 2>/dev/null | tr -d '\r') || VOYAGE_SECRET_STATE=""
  if [[ "${VOYAGE_SECRET_STATE}" != "ENABLED" ]]; then
    echo "ERROR: corpus S3 regular sync needs an enabled caseops-voyage-api-key version."
    exit 2
  fi
  CORPUS_S3_JOB=caseops-corpus-s3-regular-sync
  CORPUS_S3_JOB_IMAGE=$(gcloud run jobs describe "${CORPUS_S3_JOB}" \
    --region "${REGION}" --project "${PROJECT}" \
    --format='value(spec.template.spec.template.spec.containers[0].image)')
  if [[ "${CORPUS_S3_JOB_IMAGE}" != "${API_IMMUTABLE_IMAGE}" ]]; then
    echo "ERROR: ${CORPUS_S3_JOB} is not pinned to the candidate API digest."
    exit 1
  fi
  gcloud run jobs execute "${CORPUS_S3_JOB}" \
    --region "${REGION}" --project "${PROJECT}" --async --quiet
  echo "  ${CORPUS_S3_JOB} started asynchronously from ${API_IMMUTABLE_IMAGE} (SC 2026/2025 + stale/thin/Tier-1 High Courts)."
fi

echo "=== deploy-prod.sh — DONE ${TAG} ==="
