# Missing 18 Indian High Courts — Vector Database Ingestion Plan & Runbook

**Audit Date:** 2026-12-16  
**Project:** `perfect-period-305406` (Cloud SQL `caseops-db`, GCE `caseops-ingest-vm`)  
**API Endpoint:** `GET /api/authorities/coverage` (authenticated; requires `authorities:search`)

## 1. Audited Production Gap (7 Covered / 18 Missing)

Live production audit via `https://api.caseops.ai/api/authorities/search` on 2026-12-16 verified that only **7 of 25** Indian High Courts currently have vector-embedded judgments in production:

| Status | High Courts |
|---|---|
| **Covered (7/25)** | Allahabad, Bombay, Calcutta, Delhi, Karnataka, Madras, Telangana |
| **Missing — 0 rows (18/25)** | **Tier 1:** Gujarat (`24_17`), Kerala (`32_4`), Punjab and Haryana (`3_22`), Rajasthan (`8_9`), Madhya Pradesh (`23_23`), Andhra Pradesh (`28_2`)<br>**Tier 2:** Patna (`10_8`), Orissa (`21_11`), Gauhati (`18_6`), Jharkhand (`20_7`), Chhattisgarh (`22_18`), Uttarakhand (`5_15`), Himachal Pradesh (`2_5`), Jammu & Kashmir (`1_12`)<br>**Tier 3:** Tripura (`16_20`), Meghalaya (`17_21`), Manipur (`14_25`), Sikkim (`11_24`) |

> **Note on Patna HC:** 20 live-scraped rows are misfiled under generic `"High Court of India"` (covered in HC-15 repair; visible under `other_courts` in `GET /api/authorities/coverage`).  
> **Catalog & Schema Prerequisites Completed in Code:**
> - `HC_COURT_CATALOG` now includes **all 25 Indian High Courts** (added Gauhati HC `18_6` / `GAHC`).
> - Migration `20261217_0001` seeds `allahabad-hc`, `calcutta-hc`, and `gauhati-hc` plus their 10 official eCourts benches (total: 25 High Courts, 44 official benches).
> - `caseops-ingest-corpus` now supports `--bench-balanced` (round-robin across bench folders / CNR establishment prefixes so multi-bench High Courts never starve their principal seat) and `--min-disk-headroom-gb` (PostgreSQL disk headroom guard).

---

## 2. Mandatory Preflight Before Starting `caseops-ingest-vm`

Cloud SQL (`caseops-db`) currently sits at **~129 / 200 GB** (~33 GB HNSW index on 3.84 GB RAM). **DO NOT** boot `caseops-ingest-vm` before completing these two safety checks:

### Step 2.1 — Replace Stale VM Startup Script Metadata
`caseops-ingest-vm` was previously stopped with an older auto-sweep startup script. Clear or replace it **while the VM is stopped**:
```bash
gcloud compute instances remove-metadata caseops-ingest-vm \
  --project=perfect-period-305406 \
  --zone=asia-south1-a \
  --keys=startup-script
```

### Step 2.2 — Check Cloud SQL Disk Size & Reclaim Legacy `embedding_json` Bloat (~28 GB)
Connect via Cloud SQL Auth Proxy (read-only audit first):
```sql
SELECT
  pg_size_pretty(pg_database_size(current_database())) AS db_size,
  pg_size_pretty(pg_total_relation_size('authority_document_chunks')) AS chunks_total,
  COUNT(*) FILTER (WHERE embedding_json IS NOT NULL AND embedding_vector IS NOT NULL) AS dual_stored_chunks
FROM authority_document_chunks;
```
If `dual_stored_chunks > 0`, null out legacy `embedding_json` where `embedding_vector` is already populated in bounded batches (reclaims ~28 GB TOAST storage on `VACUUM`):
```sql
-- Run in batches of 25,000 rows during low traffic:
UPDATE authority_document_chunks
SET embedding_json = NULL
WHERE id IN (
  SELECT id FROM authority_document_chunks
  WHERE embedding_vector IS NOT NULL AND embedding_json IS NOT NULL
  LIMIT 25000
);
```
> **Optional Disk Scale-Up:** If ingesting deep historical ranges (`2025-2015`, >50,000 new judgments), also consider bumping Cloud SQL disk from 200 GB → 300 GB and RAM to ≥8 GB so the HNSW index stays warm in shared buffers.

---

## 3. Executing the Missing-18 High Courts Ingestion Pass

### Option A (Preferred — Autonomous Cloud Run Job via `deploy-prod.yml`)
Trigger `.github/workflows/deploy-prod.yml` on `main` with `run_missing_hc_ingest=true`. `scripts/deploy-prod.sh` pins the `caseops-hc-missing-ingest` Cloud Run Job to the exact immutable `caseops-api` digest (`CASEOPS_EMBEDDING_PROVIDER=voyage`, `CASEOPS_EMBEDDING_MODEL=voyage-4-large`, `CASEOPS_EMBEDDING_DIMENSIONS=1024`, `CASEOPS_OCR_PROVIDER=none`, `CASEOPS_VOYAGE_DAILY_CAP_USD=20`, live Cloud SQL disk capacity headroom guard at `30 GB`) and executes `python -m caseops_api.scripts.ingest_missing_hcs_job` asynchronously:
- **Wave 1 (Fast 25/25 coverage):** Breadth-first across all 18 missing High Courts (`40` target docs / up to `60` fetched per court across `2025, 2024, 2023`, `--bench-balanced`, `--min-chars 2500`).
- **Wave 2 (Historical depth):** Expands all 18 High Courts across `2025–2020` (`150` per court-year) until complete or cleanly stopped by the `30 GB` disk floor, `$20/day` Voyage cap, or runtime budget.

### Option B (GCE `caseops-ingest-vm`)
1. Start `caseops-ingest-vm` and SSH in:
   ```bash
   gcloud compute instances start caseops-ingest-vm --project=perfect-period-305406 --zone=asia-south1-a
   gcloud compute ssh caseops-ingest-vm --project=perfect-period-305406 --zone=asia-south1-a
   ```
2. Pull `main` on the VM and verify the Python environment:
   ```bash
   cd ~/caseops && git fetch origin main && git checkout main && git pull --ff-only origin main
   ```
3. Launch Phase 1 (2025–2020 across all 18 missing High Courts, 400 bench-balanced judgments per court-year ≈ **43,200 judgments** max, `voyage-4-large` 1024-dim under the `$20/day` cap, `embedding_vector` only):
   ```bash
   tmux new -s hc-missing-18
   export CASEOPS_RUN_MISSING_18_HC_INGEST=run
   export CASEOPS_EMBEDDING_PROVIDER=voyage
   export CASEOPS_EMBEDDING_MODEL=voyage-4-large
   export CASEOPS_EMBEDDING_DIMENSIONS=1024
   export CASEOPS_VOYAGE_DAILY_CAP_USD=20
   export CASEOPS_HC_PER_YEAR_LIMIT=400
   export CASEOPS_MIN_DISK_HEADROOM_GB=30
   export CASEOPS_HC_YEARS="2025 2024 2023 2022 2021 2020"
   bash ~/caseops/scripts/vm/run_ingest_missing_18_hcs.sh
   ```
   - The script automatically halts cleanly with exit code `75` if PostgreSQL headroom drops below `30 GB`, or `76` if the daily Voyage cap is reached. Re-running resumes seamlessly from `~/logs/sweep_progress.missing_18_hc.txt`.
4. After Phase 1 completes, run:
   - `python -m caseops_api.scripts.backfill_title_chunks` (embeds document titles for high-precision case-name recall)
   - `python -m caseops_api.scripts.backfill_hc_judges_from_corpus` (populates `judges` & `judge_appointments` for all 25 HCs including Gauhati)
   - `GET https://api.caseops.ai/api/authorities/coverage` — confirm `covered_high_courts_count == 25` and `missing_high_courts_count == 0`!
5. Stop `caseops-ingest-vm` when complete so zero idle compute accrues:
   ```bash
   gcloud compute instances stop caseops-ingest-vm --project=perfect-period-305406 --zone=asia-south1-a
   ```
