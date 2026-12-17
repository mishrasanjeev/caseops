#!/bin/bash
# Bench-balanced, disk-guarded ingestion launcher for the 18 Indian High Courts
# currently missing from the production vector database.
#
# Live production audit (2026-12-16) confirmed only 7/25 High Courts have
# vector-embedded judgments in Cloud SQL (Allahabad, Bombay, Calcutta, Delhi,
# Karnataka, Madras, Telangana) and 18/25 High Courts have 0 rows.
#
# Safety fences (mirrors scripts/vm/run_sweep_hc_all.sh retirement guard):
# - Explicit opt-in required: CASEOPS_RUN_MISSING_18_HC_INGEST=run
# - Always uses --bench-balanced so multi-bench High Courts (Madhya Pradesh,
#   Rajasthan, Gauhati, Jammu & Kashmir) never starve their principal seat.
# - Always uses --min-disk-headroom-gb (default 30 GB of 200 GB Cloud SQL disk)
#   so ingestion halts cleanly before exhausting PostgreSQL storage.
# - Resumable per (court, year) via ~/logs/sweep_progress.missing_18_hc.txt.
# - See docs/runbooks/hc-missing-18-vector-ingest-plan.md for preflight SQL
#   reclamation (~28 GB embedding_json TOAST bloat) and VM startup-script safety.
set -euo pipefail

if [[ "${CASEOPS_RUN_MISSING_18_HC_INGEST:-}" != "run" ]]; then
  echo "$(basename "$0"): explicit opt-in required. Set CASEOPS_RUN_MISSING_18_HC_INGEST=run after completing preflight steps in docs/runbooks/hc-missing-18-vector-ingest-plan.md." >&2
  exit 64
fi

APP_DIR="${CASEOPS_VM_APP_DIR:-$HOME/caseops/apps/api}"
VENV_PYTHON="${CASEOPS_VM_PYTHON:-$APP_DIR/.venv/bin/python}"
LOG_DIR="${CASEOPS_VM_LOG_DIR:-$HOME/logs}"
mkdir -p "$LOG_DIR"

PROGRESS_FILE="$LOG_DIR/sweep_progress.missing_18_hc.txt"
ATTEMPTS_FILE="$LOG_DIR/sweep_attempts.missing_18_hc.txt"
MASTER_LOG="$LOG_DIR/missing_18_hc_master.log"
touch "$PROGRESS_FILE" "$ATTEMPTS_FILE"

export CASEOPS_EMBEDDING_PROVIDER="${CASEOPS_EMBEDDING_PROVIDER:-voyage}"
export CASEOPS_EMBEDDING_MODEL="${CASEOPS_EMBEDDING_MODEL:-voyage-4-large}"
export CASEOPS_EMBEDDING_DIMENSIONS="${CASEOPS_EMBEDDING_DIMENSIONS:-1024}"
export CASEOPS_OCR_PROVIDER="${CASEOPS_OCR_PROVIDER:-none}"
export CASEOPS_VOYAGE_DAILY_CAP_USD="${CASEOPS_VOYAGE_DAILY_CAP_USD:-20}"
MIN_CHARS="${CASEOPS_HC_MIN_CHARS:-2500}"
PER_YEAR_LIMIT="${CASEOPS_HC_PER_YEAR_LIMIT:-400}"
BATCH_SIZE="${CASEOPS_HC_BATCH_SIZE:-25}"
MIN_DISK_HEADROOM_GB="${CASEOPS_MIN_DISK_HEADROOM_GB:-30}"
DB_DISK_CAPACITY_GB="${CASEOPS_DB_DISK_CAPACITY_GB:-200}"
YEARS_SPEC="${CASEOPS_HC_YEARS:-2025 2024 2023 2022 2021 2020}"

log() {
  echo "[$(date -Iseconds)] $*" | tee -a "$MASTER_LOG"
}

bucket_done() {
  grep -qx "DONE-$1" "$PROGRESS_FILE"
}

mark_done() {
  echo "DONE-$1" >> "$PROGRESS_FILE"
}

record_attempt() {
  local label="$1"
  local current
  current=$(grep -E "^${label} [0-9]+$" "$ATTEMPTS_FILE" 2>/dev/null | awk '{print $2}' | tail -1 || true)
  current=${current:-0}
  current=$((current + 1))
  grep -vE "^${label} " "$ATTEMPTS_FILE" 2>/dev/null > "${ATTEMPTS_FILE}.tmp" || true
  echo "${label} ${current}" >> "${ATTEMPTS_FILE}.tmp"
  mv "${ATTEMPTS_FILE}.tmp" "$ATTEMPTS_FILE"
  echo "$current"
}

# Prioritized by Indian High Court litigation volume & geographic spread:
# Tier 1 (High-volume commercial/criminal/writ HCs):
#   gujarat, kerala, punjab, rajasthan, madhya-pradesh, andhra-pradesh
# Tier 2 (Major regional & multi-bench HCs):
#   patna, orissa, gauhati, jharkhand, chhattisgarh, uttarakhand, himachal, jammu-kashmir
# Tier 3 (North-East & Himalayan HCs):
#   tripura, meghalaya, manipur, sikkim
MISSING_18_HCS=(
  gujarat kerala punjab rajasthan madhya-pradesh andhra-pradesh
  patna orissa gauhati jharkhand chhattisgarh uttarakhand himachal jammu-kashmir
  tripura meghalaya manipur sikkim
)

read -r -a YEAR_LIST <<< "$YEARS_SPEC"

log "MISSING-18-HC INGEST START (courts=${#MISSING_18_HCS[@]}, years=${YEARS_SPEC}, limit=${PER_YEAR_LIMIT}/court-yr, min_chars=${MIN_CHARS}, bench_balanced=true, min_disk_headroom_gb=${MIN_DISK_HEADROOM_GB}/${DB_DISK_CAPACITY_GB}, voyage_cap_usd=${CASEOPS_VOYAGE_DAILY_CAP_USD})"

cd "$APP_DIR"

for year in "${YEAR_LIST[@]}"; do
  for court in "${MISSING_18_HCS[@]}"; do
    label="hc-${court}-${year}"
    if bucket_done "$label"; then
      log "RESUME-SKIP $label"
      continue
    fi
    attempts=$(record_attempt "$label")
    if (( attempts > 3 )); then
      log "SKIP-MAX-ATTEMPTS $label (attempts=$attempts)"
      mark_done "$label"
      continue
    fi

    log "START $label (attempt=$attempts)"
    set +e
    "$VENV_PYTHON" -m caseops_api.scripts.ingest_corpus \
      --court hc \
      --from-s3 \
      --hc-courts "$court" \
      --year "$year" \
      --limit "$PER_YEAR_LIMIT" \
      --batch-size "$BATCH_SIZE" \
      --min-chars "$MIN_CHARS" \
      --bench-balanced \
      --min-disk-headroom-gb "$MIN_DISK_HEADROOM_GB" \
      --db-disk-capacity-gb "$DB_DISK_CAPACITY_GB" \
      --verbose 2>&1 | tee -a "$MASTER_LOG"
    rc=${PIPESTATUS[0]}
    set -e

    if grep -q "db_disk_headroom_low" <(tail -n 40 "$MASTER_LOG"); then
      log "HALT-DISK-HEADROOM $label — Cloud SQL disk headroom below ${MIN_DISK_HEADROOM_GB} GB floor. Reclaim space or expand disk before resuming."
      exit 75
    fi
    if grep -q "voyage_daily_cap_exceeded\|ai_money_budget_denied" <(tail -n 40 "$MASTER_LOG"); then
      log "HALT-BUDGET $label — embedding daily budget reached; resume tomorrow."
      exit 76
    fi
    if [[ $rc -ne 0 ]]; then
      log "BUCKET-FAIL $label (rc=$rc, attempt=$attempts) — continuing to next court"
      continue
    fi

    mark_done "$label"
    log "DONE $label"
  done
done

log "MISSING-18-HC INGEST PASS COMPLETE"
