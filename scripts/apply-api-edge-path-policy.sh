#!/usr/bin/env bash
# Keep non-API probe traffic off the single-concurrency caseops-api instances.
#
# Every caseops-api route is mounted under /api (apps/api/src/caseops_api/api/router.py),
# but the caseops-lb URL map sends every path on api.caseops.ai to caseops-api-backend
# and no Cloud Armor policy is attached. caseops-api runs containerConcurrency=1 with
# four warm instances (scripts/deploy-prod.sh API_CONCURRENCY / API_MIN_INSTANCES), so a
# burst of internet probe requests (/.env, /wp-config.php, ...) can occupy all four
# warm slots and push Cloud Run to place a real user request on a cold-starting
# instance. A new instance takes about 25 s to become ready (ClamAV sidecar plus API
# startup), and the queued request waits for it.
#
# Observed on 2026-12-04: 570 probe requests from one address in 16.8 s, 569 of them
# outside /api. Instance start 13:47:50.96Z, API ready 13:48:15.65Z; a lawyer-facing
# POST /api/ip/dockets/<id>/lifecycle/preview received at 13:47:55.40Z was served at
# 13:48:16.42Z.
#
# This script attaches a Cloud Armor policy to caseops-api-backend that answers 404 at
# the edge for any path outside /api/. It does not change the URL map, so the
# rate-identity edge contract in scripts/reconcile_rate_identity_edge.py is unaffected.
#
# Dry run by default. Pass --apply to create or update the policy, then read it back.
set -euo pipefail

PROJECT="perfect-period-305406"
POLICY="caseops-api-edge"
BACKEND="caseops-api-backend"
PRIORITY="1000"
EXPRESSION="!request.path.startsWith('/api/')"
DESCRIPTION="caseops-api serves only /api/*; answer other paths at the edge."

APPLY="false"
if [[ "${1:-}" == "--apply" ]]; then
  APPLY="true"
elif [[ $# -gt 0 ]]; then
  echo "Usage: $0 [--apply]" >&2
  exit 2
fi

if [[ "${APPLY}" != "true" ]]; then
  echo "Dry run. With --apply this script will:"
  echo "  1. create Cloud Armor policy ${POLICY} in ${PROJECT} if it does not exist"
  echo "  2. set rule ${PRIORITY}: deny-404 when ${EXPRESSION}"
  echo "  3. attach ${POLICY} to backend service ${BACKEND}"
  echo "  4. read back the policy rule and the backend attachment"
  exit 0
fi

if ! gcloud compute security-policies describe "${POLICY}" --project "${PROJECT}" >/dev/null 2>&1; then
  gcloud compute security-policies create "${POLICY}" --project "${PROJECT}" \
    --type CLOUD_ARMOR --description "${DESCRIPTION}"
fi

if gcloud compute security-policies rules describe "${PRIORITY}" \
  --security-policy "${POLICY}" --project "${PROJECT}" >/dev/null 2>&1; then
  RULE_VERB="update"
else
  RULE_VERB="create"
fi
gcloud compute security-policies rules "${RULE_VERB}" "${PRIORITY}" \
  --security-policy "${POLICY}" --project "${PROJECT}" \
  --expression "${EXPRESSION}" --action deny-404 --description "${DESCRIPTION}"

gcloud compute backend-services update "${BACKEND}" --global --project "${PROJECT}" \
  --security-policy "${POLICY}"

# Readback: fail unless the live edge matches exactly what this script intends.
RULE_JSON=$(gcloud compute security-policies rules describe "${PRIORITY}" \
  --security-policy "${POLICY}" --project "${PROJECT}" --format=json)
ATTACHED=$(gcloud compute backend-services describe "${BACKEND}" --global \
  --project "${PROJECT}" --format="value(securityPolicy)")
python - "${RULE_JSON}" "${ATTACHED}" "${POLICY}" "${EXPRESSION}" <<'PY'
import json
import sys

rule, attached, policy, expression = json.loads(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
# Some gcloud releases print a one-element list for describe --format=json.
if isinstance(rule, list) and len(rule) == 1:
    rule = rule[0]
assert isinstance(rule, dict), rule
assert rule.get("action") == "deny(404)", rule.get("action")
assert not rule.get("preview"), "rule must be enforced, not preview"
assert rule.get("match", {}).get("expr", {}).get("expression") == expression, rule.get("match")
assert attached.rstrip("/").endswith(f"/securityPolicies/{policy}"), attached
print(f"Edge policy {policy} attached; non-/api paths answer 404 before caseops-api.")
PY
