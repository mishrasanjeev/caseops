# CaseOps — GCP Production Deployment Runbook

**Target**: Single-region prod stack on GCP, region `asia-south1` (Mumbai), in a fresh project (`caseops-prod` or your chosen name). For the "v1 demo" footprint — not the multi-region HA build.

**Audience**: You (sole operator). Every step is gcloud CLI; no Console clicking required.

> For an existing CaseOps production deployment, use `scripts/deploy-prod.sh <full-main-sha>`.
> It is the release authority for migration-first ordering, immutable images,
> recurring jobs, service capacity, latest-only traffic, and exact identity.
> The script refreshes `origin/main` throughout the release and stops when a
> newer main commit lands, including after image builds and before routing or
> release-owned QA. Revalidate and deploy that newer canonical revision; do
> not bypass the staleness gate or certify the older candidate.
> The scheduled production-verification workflow is evaluated from the current
> default branch, then checks out the exact API/web serving SHA. Optional gates
> added after that serving SHA must first prove their release-owned config exists
> in the checkout; absence is recorded as "serving release predates gate", not
> executed with the newer control-plane path. A deployment-triggered verifier is
> valid only when the canonical deploy's final current-main checkpoint passed.
> The commands below are bootstrap examples for a new project.

---

## Portfolio Export Execution

`scripts/deploy-prod.sh` owns the export queue setup and readback through
`scripts/portfolio_export_release.py provision|verify --expected-sha <full-main-sha>`.
It uses only the existing production project/region and API runtime identity.
No manual console or account setup is required unless Google reports an actual
missing prerequisite. The helper does not create App Engine or accept terms.
Its output contains verification booleans and non-credential release/queue
identity only; key references, payloads and raw exception text are not emitted.

The `caseops-portfolio-exports` Cloud Tasks queue dispatches at most two requests
concurrently to the exact-body, dedicated-HMAC `/api/internal/portfolio-exports/run`
boundary. Only the runtime service account receives the queue-scoped enqueuer
grant and access to `caseops-portfolio-export-worker-secret`; never log its value
or reuse browser JWT/readiness keys. The worker request remains active until its
durable result, preserving request-based billing rather than post-response CPU.
No browser or reports-admin JWT can authorize that internal callback.

The release-pinned `caseops-portfolio-export-recovery` job runs every five minutes
and considers at most five new-protocol pending/expired records. It has no model
provider credentials. Protocol0 legacy rows are diagnosed, not automatically
claimed; new recovery must not race an unfenced old API background writer.
Existing failed jobs still require the existing explicit retry command.

Queue acknowledgment is not artifact completion. Retain the unchanged15-second
IP18 desktop/mobile gate, exact51-row CSV output and duplicate/source/ACL races.
Queue outages use durable bounded recovery; the cadence is not a guaranteed
15-second outage-recovery promise. A failed release stays uncertified and must
not resume private maintenance outside its canonical post-successful-QA guard.

---

## 0. Prerequisites

- `gcloud` CLI installed + authenticated: `gcloud auth login`
- Billing account ready to attach to the new project
- A working local DB with the corpus already ingested (the whole point of waiting — see `tmp/structured_budget.json` for completion)

---

## 1. Create the project + enable APIs

```bash
export GCP_PROJECT=caseops-prod
export GCP_REGION=asia-south1

# Create + link billing
gcloud projects create $GCP_PROJECT
gcloud billing projects link $GCP_PROJECT \
  --billing-account=$(gcloud billing accounts list --format='value(ACCOUNT_ID)' | head -1)

gcloud config set project $GCP_PROJECT
gcloud config set run/region $GCP_REGION

# APIs
gcloud services enable \
  run.googleapis.com \
  sqladmin.googleapis.com \
  artifactregistry.googleapis.com \
  cloudbuild.googleapis.com \
  secretmanager.googleapis.com \
  storage.googleapis.com \
  compute.googleapis.com
```

---

## 2. Cloud SQL Postgres 17 + pgvector

```bash
export DB_INSTANCE=caseops-db
export DB_NAME=caseops
export DB_USER=caseops
# Hex keeps the password URL-safe inside the database URL secret (section 6).
export DB_PASSWORD=$(openssl rand -hex 32)

# db-custom-2-7680: 2 vCPU, 7.68 GB RAM. ~$80/mo committed-use, ~$110/mo on-demand.
gcloud sql instances create $DB_INSTANCE \
  --database-version=POSTGRES_17 \
  --region=$GCP_REGION \
  --tier=db-custom-2-7680 \
  --storage-type=SSD \
  --storage-size=50GB \
  --storage-auto-increase \
  --backup-start-time=03:00 \
  --enable-point-in-time-recovery

# DB + user
gcloud sql databases create $DB_NAME --instance=$DB_INSTANCE
gcloud sql users create $DB_USER --instance=$DB_INSTANCE --password=$DB_PASSWORD

# Stash creds in Secret Manager
echo -n "$DB_PASSWORD" | gcloud secrets create caseops-db-password --data-file=-

# Enable pgvector. Cloud SQL Postgres 17 supports v0.6+ out of the box.
gcloud sql connect $DB_INSTANCE --user=$DB_USER --database=$DB_NAME <<SQL
CREATE EXTENSION IF NOT EXISTS vector;
SELECT extversion FROM pg_extension WHERE extname='vector';
SQL
# Expect: extversion >= 0.6.0
```

---

## 3. Cloud Storage bucket for documents

```bash
export DOC_BUCKET=caseops-prod-documents
gcloud storage buckets create gs://$DOC_BUCKET \
  --location=$GCP_REGION \
  --uniform-bucket-level-access
```

---

## 4. Secret Manager — every credential

```bash
# Google Gemini (Google AI Studio Paid Tier API key, restricted to generativelanguage.googleapis.com)
gcloud secrets create caseops-gemini-api-key --replication-policy=automatic
echo -n "YOUR-GEMINI-KEY" | gcloud secrets versions add caseops-gemini-api-key --data-file=-

# Voyage
gcloud secrets create caseops-voyage-api-key --replication-policy=automatic
echo -n "pa-…YOUR-VOYAGE-KEY…" | gcloud secrets versions add caseops-voyage-api-key --data-file=-

# Pine Labs (if you'll demo billing)
echo -n "merchant-id-here" | gcloud secrets create caseops-pinelabs-merchant-id --data-file=-
echo -n "api-key-here"     | gcloud secrets create caseops-pinelabs-api-key --data-file=-
echo -n "api-secret-here"  | gcloud secrets create caseops-pinelabs-api-secret --data-file=-
echo -n "webhook-secret"   | gcloud secrets create caseops-pinelabs-webhook-secret --data-file=-

# JWT signing key (32+ bytes — generate fresh; do NOT reuse local one)
echo -n "$(openssl rand -base64 48)" | gcloud secrets create caseops-auth-secret --data-file=-

# Machine-only readiness evidence key (32+ bytes; never reuse the JWT key)
echo -n "$(openssl rand -base64 48)" | gcloud secrets create caseops-machine-readiness-evidence-secret --data-file=-
```

---

## 5. Artifact Registry + image build

```bash
export REPO=caseops-images
gcloud artifacts repositories create $REPO \
  --repository-format=docker \
  --location=$GCP_REGION

gcloud auth configure-docker $GCP_REGION-docker.pkg.dev

# Build + push the API image (built from the apps/api context).
# The repo's .dockerignore keeps the layer slim.
gcloud builds submit apps/api \
  --tag $GCP_REGION-docker.pkg.dev/$GCP_PROJECT/$REPO/caseops-api:v1

# Same for the web image.
gcloud builds submit apps/web \
  --tag $GCP_REGION-docker.pkg.dev/$GCP_PROJECT/$REPO/caseops-web:v1
```

---

## 6. Cloud Run — API service

```bash
export RUNTIME_SA=caseops-runtime
gcloud iam service-accounts create $RUNTIME_SA

# Roles the runtime SA actually needs (least privilege)
for ROLE in \
  roles/cloudsql.client \
  roles/secretmanager.secretAccessor \
  roles/storage.objectAdmin; do
  gcloud projects add-iam-policy-binding $GCP_PROJECT \
    --member="serviceAccount:$RUNTIME_SA@$GCP_PROJECT.iam.gserviceaccount.com" \
    --role=$ROLE
done

# Bucket-scoped grant for the document bucket only
gcloud storage buckets add-iam-policy-binding gs://$DOC_BUCKET \
  --member="serviceAccount:$RUNTIME_SA@$GCP_PROJECT.iam.gserviceaccount.com" \
  --role=roles/storage.objectAdmin

# Deploy. --add-cloudsql-instances enables the Cloud SQL proxy
# socket, which the database URL reaches via host=/cloudsql/<conn-name>.
export SQL_CONN=$GCP_PROJECT:$GCP_REGION:$DB_INSTANCE

# Like every credential, the database URL reaches the service only as a
# Secret Manager reference.
echo -n "postgresql+psycopg://$DB_USER:$DB_PASSWORD@/$DB_NAME?host=/cloudsql/$SQL_CONN" \
  | gcloud secrets create caseops-database-url --data-file=-

# Two containers from the first revision: the API and its ClamAV sidecar. The
# API refuses to serve until clamd answers, so the service is never up without
# malware scanning. Production settings also reject startup migration, so
# CASEOPS_AUTO_MIGRATE=false is required.
gcloud run deploy caseops-api \
  --service-account=$RUNTIME_SA@$GCP_PROJECT.iam.gserviceaccount.com \
  --add-cloudsql-instances=$SQL_CONN \
  --allow-unauthenticated \
  --concurrency=4 \
  --max=12 \
  --max-instances=12 \
  --min=4 \
  --min-instances=default \
  --timeout=120 \
  --cpu-throttling \
  --cpu-boost \
  --container api \
  --image=$GCP_REGION-docker.pkg.dev/$GCP_PROJECT/$REPO/caseops-api:v1 \
  --port=8080 \
  --cpu=2 \
  --memory=4Gi \
  --startup-probe=tcpSocket.port=8080,initialDelaySeconds=0,periodSeconds=2,timeoutSeconds=1,failureThreshold=120 \
  --set-env-vars=\
"CASEOPS_ENV=production,\
CASEOPS_AUTO_MIGRATE=false,\
CASEOPS_CLAMAV_HOST=127.0.0.1,\
CASEOPS_CLAMAV_PORT=3310,\
CASEOPS_CLAMAV_TIMEOUT_S=60,\
CASEOPS_CLAMAV_REQUIRED=true,\
CASEOPS_DB_POOL_SIZE=3,\
CASEOPS_DB_MAX_OVERFLOW=3,\
CASEOPS_DOCUMENT_STORAGE_BACKEND=gcs,\
CASEOPS_DOCUMENT_STORAGE_GCS_BUCKET=$DOC_BUCKET,\
CASEOPS_LLM_PROVIDER=gemini,\
CASEOPS_LLM_MODEL=gemini-3.8-flash,\
CASEOPS_LLM_MODEL_DRAFTING=gemini-4-neon,\
CASEOPS_LLM_MODEL_RECOMMENDATIONS=gemini-3.8-flash,\
CASEOPS_LLM_MODEL_HEARING_PACK=gemini-3.8-flash,\
CASEOPS_LLM_GEMINI_PROJECT=your-gcp-project,\
CASEOPS_LLM_GEMINI_LOCATION=global,\
CASEOPS_EMBEDDING_PROVIDER=voyage,\
CASEOPS_EMBEDDING_MODEL=voyage-4-large,\
CASEOPS_EMBEDDING_DIMENSIONS=1024,\
CASEOPS_PUBLIC_APP_URL=https://app.your-domain.example,\
CASEOPS_CORS_ORIGINS=[\"https://app.your-domain.example\"]" \
  --set-secrets=\
"CASEOPS_DATABASE_URL=caseops-database-url:latest,\
CASEOPS_AUTH_SECRET=caseops-auth-secret:latest,\
CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET=caseops-machine-readiness-evidence-secret:latest,\
CASEOPS_LLM_GEMINI_API_KEY=caseops-gemini-api-key:latest,\
CASEOPS_EMBEDDING_API_KEY=caseops-voyage-api-key:latest" \
  --container clamav \
  --image=clamav/clamav:1.4 \
  --cpu=1 \
  --memory=1500Mi \
  --startup-probe=tcpSocket.port=3310,initialDelaySeconds=0,periodSeconds=2,timeoutSeconds=1,failureThreshold=120
```

This creates the same service contract that `scripts/deploy-prod.sh` redeploys
on every release: request-based billing, startup CPU boost, both TCP startup
probes, concurrency 4 with bounded DB pooling (`CASEOPS_DB_POOL_SIZE=3`,
`CASEOPS_DB_MAX_OVERFLOW=3`, hard-capping API connections at `12 × 6 = 72`),
and the service-level capacity below.
`apps/api/tests/test_cloudrun_service_ownership.py` compares this command with
the release script and loads its environment through the production settings
validators. The release script, the scheduler inventory and
`scripts/eg003-apply-clamav.sh` are pinned to the production project; point
their project constants at a new project before using them there.

**Note on `--allow-unauthenticated`**: this is ingress-public + app-level auth (Option B from the design call). CaseOps' own login layer protects every route past `/api/auth/*`.

The API minimum is service-level capacity that follows traffic. Keep
`--min-instances=default`; setting a revision-level minimum can leave obsolete
tagged revisions running after secret rotation. Four warm API instances at
concurrency 4 provide 16 warm request slots (48 at `--max=12`), covering burst
interactive reads without triggering a ClamAV + API cold start while keeping
per-instance DB pool headroom (`3 + 3 = 6 >= 4`) and total Cloud SQL demand
(`12 × 6 = 72`) safely within `max_connections=100`. Production telemetry on
28 August 2026 measured a 49.758-second queued request when a third read had
to cold-start the API and ClamAV sidecar.

---

## 7. Cloud Run — web service

```bash
gcloud run deploy caseops-web \
  --image=$GCP_REGION-docker.pkg.dev/$GCP_PROJECT/$REPO/caseops-web:v1 \
  --allow-unauthenticated \
  --memory=512Mi \
  --cpu=1 \
  --max-instances=5 \
  --set-env-vars="NEXT_PUBLIC_API_BASE_URL=https://caseops-api-…asia-south1.run.app"

# After both deploy, capture URLs
gcloud run services describe caseops-api --format='value(status.url)'
gcloud run services describe caseops-web --format='value(status.url)'
```

---

## 8. Migrate the populated local DB → Cloud SQL

This is the step that earns the local-first ingest. Don't re-run extraction in the cloud.

```bash
# From the local repo root, dump the populated DB. --no-owner avoids
# role-mismatch errors on restore. --no-acl keeps grants out (Cloud
# SQL manages them differently).
pg_dump \
  --host=127.0.0.1 --port=15432 \
  --username=caseops --dbname=caseops \
  --format=custom \
  --no-owner --no-acl \
  --file=tmp/caseops_local.dump

# Upload to a transfer bucket
gcloud storage cp tmp/caseops_local.dump gs://$DOC_BUCKET/_transfer/caseops_local.dump

# Cloud SQL has a managed import for SQL files but NOT for custom-
# format dumps. Use the Cloud SQL Auth proxy + pg_restore from your
# workstation:
gcloud sql instances describe $DB_INSTANCE --format='value(connectionName)'
# Run the proxy in another terminal:
#   cloud-sql-proxy $SQL_CONN
# Then:
PGPASSWORD=$DB_PASSWORD pg_restore \
  --host=127.0.0.1 --port=5432 \
  --username=$DB_USER --dbname=$DB_NAME \
  --no-owner --no-acl \
  --jobs=4 \
  tmp/caseops_local.dump

# Verify
gcloud sql connect $DB_INSTANCE --user=$DB_USER --database=$DB_NAME <<SQL
SELECT count(*) AS docs FROM authority_documents;
SELECT count(*) AS chunks FROM authority_document_chunks;
SELECT count(*) AS structured FROM authority_documents WHERE structured_version IS NOT NULL;
SELECT extversion FROM pg_extension WHERE extname='vector';
SQL
```

**Critical check**: pgvector indexes don't carry over cleanly through `pg_dump` of `vector` columns in some versions. If retrieval is slow post-restore, drop and rebuild the HNSW index:

```sql
DROP INDEX IF EXISTS idx_authority_chunks_embedding_vector;
CREATE INDEX idx_authority_chunks_embedding_vector
ON authority_document_chunks USING hnsw (embedding_vector vector_cosine_ops);
```

---

## 9. Migrate documents (storage_keys reference local files)

The DB references documents via `storage_key` strings. Local files in `apps/api/storage/documents/` need to land at `gs://$DOC_BUCKET/documents/<storage_key>`.

```bash
gcloud storage rsync -r \
  apps/api/storage/documents/ \
  gs://$DOC_BUCKET/documents/
```

---

## 10. Smoke test

```bash
export API=https://$(gcloud run services describe caseops-api --format='value(status.url)' | sed 's|https://||')

# Bootstrap your demo workspace
curl -sf "$API/api/health" | head
curl -sf -X POST "$API/api/bootstrap/company" \
  -H 'Content-Type: application/json' \
  -d '{"company_name":"Demo Firm","company_slug":"demo","company_type":"law_firm",
       "owner_full_name":"You","owner_email":"you@example.com","owner_password":"…"}'

# Authority search — confirms pgvector is working
TOKEN=…  # from bootstrap response
curl -sf -X POST "$API/api/authorities/search" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"query":"anticipatory bail triple test","limit":5}' | jq '.results | length'
```

If the search returns 5 results in <500ms, pgvector + HNSW are healthy on Cloud SQL.

---

## 11. Cloud Armor (optional belt-and-suspenders)

```bash
# Rate-limit /api/auth/* to mitigate credential-stuffing.
# 60 req / minute / IP; deny excess with 429.
gcloud compute security-policies create caseops-edge-policy
gcloud compute security-policies rules create 1000 \
  --security-policy=caseops-edge-policy \
  --expression="request.path.matches('/api/auth/.*')" \
  --action=rate-based-ban \
  --rate-limit-threshold-count=60 \
  --rate-limit-threshold-interval-sec=60 \
  --conform-action=allow \
  --exceed-action=deny-429 \
  --enforce-on-key=IP \
  --ban-duration-sec=300
# Attach to a Load Balancer in front of Cloud Run if you set one up;
# direct Cloud Run URLs don't go through Cloud Armor.
```

For the v1 demo, **skip this**. Add later when you put a custom domain + LB in front.

---

## Cost expectation (v1, low load)

| Item | Monthly |
|---|---|
| Cloud SQL `db-custom-2-7680` + 50GB SSD + backups | ~$110 |
| Cloud Run API (idle most hours, 2GB / 2vCPU) | ~$15 |
| Cloud Run web (idle most hours, 512MB) | ~$5 |
| Cloud Storage (1-2 GB documents) | <$1 |
| OpenAI + Voyage (demo usage) | ~$10-30 |
| **Total** | **~$140-160/mo** |

Drops by ~$30 if you commit Cloud SQL for 1 year.

---

## Things this runbook deliberately does NOT cover

- Custom domain + SSL — set up via `gcloud run domain-mappings` once you have a domain
- CDN / Cloud Armor LB — not needed for the demo
- Temporal (Sprint I) — durable workflow engine; current FastAPI BackgroundTasks works for demos
- OTel / structured logs (Sprint K) — not customer-visible
- OIDC / SAML SSO (Sprint M) — email/password works for the demo
- Multi-region failover — single Mumbai region is the v1 footprint
