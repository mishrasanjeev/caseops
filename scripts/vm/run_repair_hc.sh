#!/bin/bash
# Repair of the High Court judgments already held, court by court.
# Plan step HC-13 (docs/SALES_MEETING_PLAN_2026-12-07.md), owner decision
# D3 of 8 December 2026. Runbook: docs/runbooks/hc-repair-run.md.
#
# For each court, in the house order:
#   1. second-layer details for the English judgments of at least
#      REPAIR_MIN_CHARS characters that lack them, on the smaller model,
#      under one money ceiling for the whole repair;
#   2. that court's title chunks rebuilt from the real titles;
#   3. the quality probe on that court's judgments;
#   4. rating: X.Y/5 (recall@10=..., MRR=..., rank=...).
#
# The line stops, with the court not marked done, when the ceiling is
# reached, when a daily cap or budget leaves judgments unprocessed, when
# too many extractions fail, when the probe gives no usable rating, or
# when the rating is below 4.8. A court at or above 4.8 is marked done; if
# its rating is lower than the last done court's the line still stops
# there, so that someone reads it before the next court starts. Running
# the script again resumes: a court whose details are complete goes
# straight to its title chunks, and a done court is skipped.
#
# Nothing starts this script. An operator runs it in a screen:
#   screen -dmS hc_repair bash -c '~/run_repair_hc.sh; exec bash'
# Before any spend, a count of what each court's run would take. It calls
# no model, writes nothing to the database and does not start the ceiling:
#   REPAIR_COUNT_ONLY=1 ~/run_repair_hc.sh
# A first, small run for one court measures the cost of a judgment and a
# first rating, and marks nothing done:
#   REPAIR_LIMIT=300 ~/run_repair_hc.sh "Bombay High Court"
set -u

refuse() { echo "$(basename "$0"): $*" >&2; exit 2; }

# What an operator may set. Rs 52,000 at Rs 88 to the dollar is the
# ceiling the owner approved.
CEILING_USD="${REPAIR_CEILING_USD:-590}"
MIN_CHARS="${REPAIR_MIN_CHARS:-3000}"
LIMIT="${REPAIR_LIMIT:-}"
COUNT_ONLY="${REPAIR_COUNT_ONLY:-}"
TENANT="${REPAIR_TENANT:-aster-demo}"

# A value the shell cannot do arithmetic on would switch a rule off
# without a word, so each is checked before anything runs.
dollars_re='^[0-9]+([.][0-9]+)?$'
whole_re='^[1-9][0-9]*$'
[[ "$CEILING_USD" =~ $dollars_re ]] || refuse "REPAIR_CEILING_USD must be a number of dollars, not '$CEILING_USD'"
[[ "$MIN_CHARS" =~ $whole_re ]] || refuse "REPAIR_MIN_CHARS must be a whole number, not '$MIN_CHARS'"
[[ -z "$LIMIT" || "$LIMIT" =~ $whole_re ]] || refuse "REPAIR_LIMIT must be a whole number, not '$LIMIT'"

# One paying run at a time: two would send the same judgments to the model
# twice. A count pays nothing and may run beside a repair.
mkdir -p ~/logs/repair_hc
LOCK_DIR=~/logs/repair_hc.lock
if [[ -z "$COUNT_ONLY" ]]; then
  if ! mkdir "$LOCK_DIR" 2>/dev/null; then
    refuse "another repair run holds $LOCK_DIR. If none is running, remove that directory and start again."
  fi
  trap 'rmdir "$LOCK_DIR" 2>/dev/null' EXIT
fi

# Settings and helpers (database and provider settings, PY, parse_probe)
# come from the part of run_sweep.sh above its marker line.
END_LINE=$(grep -n "GCE SWEEP START" ~/run_sweep.sh | head -1 | cut -d: -f1)
END_LINE=$((END_LINE - 1))
. <(head -n "$END_LINE" ~/run_sweep.sh)

# Database budgets for these runs only. The service allows a statement 60
# seconds and an idle transaction 60 seconds. A worker's transaction is
# open while it waits for the model, which may take 180 seconds and be
# tried three times; ended there, the call is paid for and its result
# lost. Reading one court's rows for the title chunks is one statement
# over up to 200,000 rows.
export CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS=900000
export CASEOPS_DB_STATEMENT_TIMEOUT_MS=600000

# The rules of the run. They are not settings.
FLOOR="4.8"
CONCURRENCY=8
SAMPLE=100
MIN_SAMPLE=30
MAX_FAIL_PCT=5
EMBED_RETRIES=3

STATE=~/logs/repair_hc_state.txt
RATINGS=~/logs/ratings.repair_hc.log
PROGRESS_FILE=~/logs/repair_hc_progress.txt
SINCE_FILE=~/logs/repair_hc_since.txt
LAST_DONE_RATING_FILE=~/logs/repair_hc_last_done_rating.txt
touch "$PROGRESS_FILE"

log() { echo "[$(date -Iseconds)] $*" | tee -a "$STATE"; }

# The ceiling counts every corpus extraction call recorded since the
# repair first began, whichever run made it. The start is written once
# and kept. A count spends nothing, so it does not start it.
SINCE="not-started"
if [[ -z "$COUNT_ONLY" && ! -s "$SINCE_FILE" ]]; then
  date -u +%Y-%m-%dT%H:%M:%S+00:00 > "$SINCE_FILE"
fi
if [[ -s "$SINCE_FILE" ]]; then
  SINCE=$(head -1 "$SINCE_FILE")
fi

# Stored court names, in the order of the plan (Bombay and Telangana first).
if [[ $# -gt 0 ]]; then
  COURTS=("$@")
else
  COURTS=(
    "Bombay High Court"
    "Telangana High Court"
    "Delhi High Court"
    "Madras High Court"
    "Calcutta High Court"
    "Allahabad High Court"
    "Karnataka High Court"
  )
fi

court_done() { grep -qxF "DONE-$1" "$PROGRESS_FILE"; }
details_done() { grep -qxF "DETAILS-DONE-$1" "$PROGRESS_FILE"; }

log "HC REPAIR START (ceiling=\$$CEILING_USD since=$SINCE min_chars=$MIN_CHARS floor=$FLOOR limit=${LIMIT:-none} courts=${#COURTS[@]})"

for court in "${COURTS[@]}"; do
  slug=$(printf '%s' "$court" | tr 'A-Z ' 'a-z-' | tr -cd 'a-z0-9-')
  [[ -n "$slug" ]] || refuse "invalid court name '$court' produced empty slug"
  if court_done "$court"; then
    log "RESUME-SKIP $court (marked done in $PROGRESS_FILE)"
    continue
  fi
  run_started=$(date -u +%Y-%m-%dT%H:%M:%S+00:00)
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  details_log="$HOME/logs/repair_hc/$slug.$stamp.details.log"
  titles_log="$HOME/logs/repair_hc/$slug.$stamp.titles.log"
  probe_log="$HOME/logs/repair_hc/$slug.$stamp.probe.log"
  done_total_file="$HOME/logs/repair_hc/$slug.done_total"

  # Which judgments a run takes. The count and the run share this, so the
  # count is of exactly what the run would process. The year range is
  # given so that the tool's default (1990 to 2025) does not leave out
  # this year's judgments; rows whose file name carries an impossible
  # year stay out.
  select_args=(
    --stage structured --force-tier standard
    --court-name "$court" --min-chars "$MIN_CHARS"
    --year-range "1900-$(date -u +%Y)"
  )
  if [[ -n "$COUNT_ONLY" ]]; then
    PY caseops_api.scripts.backfill_corpus_quality "${select_args[@]}" --triage-only \
        > "$details_log" 2>&1
    counted=$(grep -E '^triage-only: ' "$details_log" | tail -1)
    if [[ -z "$counted" ]]; then
      log "STOP-COUNT-FAILED $court: see $details_log"
      exit 1
    fi
    log "COUNT $court $counted"
    continue
  fi
  log "START $court"

  # 1. DETAILS. Skipped once complete for this court: a judgment that
  # failed stays without details and would otherwise be sent, and paid
  # for, again on every later run.
  if details_done "$court"; then
    if [[ -n "$LIMIT" ]]; then
      log "SMALL-RUN-SKIP $court: its details are already complete, so a small run has nothing to measure."
      continue
    fi
    log "DETAILS-SKIP $court (complete; delete the DETAILS-DONE line in $PROGRESS_FILE to send its failed judgments again)"
  else
    details_args=(
      "${select_args[@]}"
      --concurrency "$CONCURRENCY"
      --budget-usd "$CEILING_USD"
      --ceiling-usd "$CEILING_USD" --ceiling-since "$SINCE"
    )
    if [[ -n "$LIMIT" ]]; then
      details_args+=(--limit "$LIMIT")
    fi
    PY caseops_api.scripts.backfill_corpus_quality "${details_args[@]}" > "$details_log" 2>&1
    rc=$?
    ceiling_line=$(grep -E '^(ceiling: |structured-pass stopped: )' "$details_log" | tail -1)
    [[ -n "$ceiling_line" ]] && log "MONEY $court $ceiling_line"

    # What the run did is recorded before its exit code is acted on: a
    # run the ceiling stopped part-way has still processed judgments.
    summary=$(grep -E '^structured-pass: ' "$details_log" | tail -1)
    summary_re='standard_done=([0-9]+)/([0-9]+) \(\$([0-9.]+)\)'
    failures_re='failures=([0-9]+)'
    have_summary=""
    prior_done=0
    [[ -s "$done_total_file" ]] && prior_done=$(head -1 "$done_total_file")
    [[ "$prior_done" =~ ^[0-9]+$ ]] || prior_done=0
    if [[ "$summary" =~ $summary_re ]]; then
      have_summary=1
      done_count=${BASH_REMATCH[1]}
      candidates=${BASH_REMATCH[2]}
      cost=${BASH_REMATCH[3]}
      failures=0
      [[ "$summary" =~ $failures_re ]] && failures=${BASH_REMATCH[1]}
      done_total=$((prior_done + done_count))
      echo "$done_total" > "$done_total_file"
      per_judgment=$(awk -v c="$cost" -v d="$done_count" 'BEGIN{ if (d > 0) printf "%.4f", c / d; else print "NA" }')
      log "DETAILS $court done=$done_count of $candidates failures=$failures cost=\$$cost per_judgment=\$$per_judgment done_so_far=$done_total"
    else
      # A run that was killed prints no result line. Its last progress
      # line, written every ten judgments, still says how far it got; left
      # out, the failure share of later runs would be overstated.
      progress_re='\[standard\] ([0-9]+)/[0-9]+ done'
      last_progress=$(grep -E "$progress_re" "$details_log" | tail -1)
      if [[ "$last_progress" =~ $progress_re ]]; then
        done_total=$((prior_done + BASH_REMATCH[1]))
        echo "$done_total" > "$done_total_file"
        log "DETAILS-PARTIAL $court: no result line; ${BASH_REMATCH[1]} judgments counted from the last progress line, done_so_far=$done_total"
      fi
    fi

    if [[ $rc -eq 3 ]]; then
      log "STOP-CEILING $court: the repair's money ceiling is reached. Nothing more is spent."
      exit 3
    fi
    if [[ $rc -ne 0 ]]; then
      log "STOP-DETAILS-FAILED $court (exit $rc): see $details_log"
      exit 1
    fi
    if [[ -z "$have_summary" ]]; then
      log "STOP-NO-SUMMARY $court: the details run printed no result line; see $details_log"
      exit 1
    fi

    # Failed judgments are sent again by every run until the court's
    # details are complete, so one run's own share overstates them. The
    # share is taken over every judgment of this court tried so far.
    tried=$((done_total + failures))
    if (( failures > 0 && failures * 100 > MAX_FAIL_PCT * tried )); then
      log "STOP-FAILURES $court: $failures of the $tried judgments tried so far failed (more than $MAX_FAIL_PCT%). Find the cause first; see $details_log"
      exit 1
    fi
    if (( done_count + failures < candidates )); then
      log "PAUSED $court: $((candidates - done_count - failures)) judgments not reached (daily cap, budget or provider quota). Run again to resume."
      exit 0
    fi
    if [[ -n "$LIMIT" ]]; then
      if (( done_count == 0 )); then
        log "STOP-NOTHING-DONE $court: the small run processed no judgment; see $details_log"
        exit 1
      fi
    else
      echo "DETAILS-DONE-$court" >> "$PROGRESS_FILE"
    fi
  fi

  # 2. TITLE CHUNKS for this court, from the titles the details set. A
  # failed batch is tried again; an error that remains stops the line: a
  # rating taken over half-rebuilt chunks would describe neither the old
  # state nor the new.
  if ! PY caseops_api.scripts.backfill_title_chunks --refresh --batch-size 32 \
      --embed-retries "$EMBED_RETRIES" --court-name "$court" > "$titles_log" 2>&1; then
    log "STOP-TITLES-FAILED $court: see $titles_log"
    exit 1
  fi
  log "TITLES $court $(grep -E '^title-chunk backfill: ' "$titles_log" | tail -1)"

  # 3. PROBE on this court's judgments. A small run rates only the
  # judgments it touched. The exit code is ignored; the report decides.
  probe_args=(--tenant "$TENANT" --sample-size "$SAMPLE" --k 10 --seed 42 --court-name "$court")
  if [[ -n "$LIMIT" ]]; then
    probe_args+=(--updated-since "$run_started")
  fi
  PY caseops_api.scripts.eval_hnsw_recall "${probe_args[@]}" > "$probe_log" 2>&1 || true
  sample=$(grep -E '\*\*recall@10\*\*:' "$probe_log" | head -1 \
           | awk '{ for (i = 1; i <= NF; i++) if ($i ~ /^[0-9]+\/[0-9]+$/) { split($i, p, "/"); print p[2]; exit } }')
  if [[ -z "$sample" ]]; then
    log "STOP-NO-RATING $court: the probe printed no report; see $probe_log"
    exit 1
  fi

  # 4. RATING
  metrics=$(parse_probe "$probe_log")
  rating=$(echo "$metrics" | grep -oE 'rating=[0-9.]+' | cut -d= -f2)
  recall=$(echo "$metrics" | grep -oE 'recall@10=[^ ]+' | cut -d= -f2)
  mrr=$(echo "$metrics" | grep -oE 'MRR=[^ ]+' | cut -d= -f2)
  rank=$(echo "$metrics" | grep -oE 'rank=[^ ]+' | cut -d= -f2)
  rating_line="rating: $rating/5 (recall@10=$recall, MRR=$mrr, rank=$rank)"
  echo "[$(date -Iseconds)] court=$court $rating_line sample=$sample limit=${LIMIT:-none}" >> "$RATINGS"
  log "RATING $court $rating_line sample=$sample"

  if (( sample < MIN_SAMPLE )); then
    log "STOP-THIN-SAMPLE $court: only $sample judgments had a title the probe could use (fewer than $MIN_SAMPLE), so the rating is not evidence; see $probe_log"
    exit 1
  fi
  if [[ "$(awk -v r="$rating" -v f="$FLOOR" 'BEGIN{ print (r + 0 < f + 0) ? 1 : 0 }')" = "1" ]]; then
    log "STOP-BELOW-FLOOR $court: $rating is below $FLOOR. Not marked done. The owner decides whether this court needs the standard model."
    exit 4
  fi
  if [[ -n "$LIMIT" ]]; then
    log "SMALL-RUN-END $court: not marked done (REPAIR_LIMIT=$LIMIT)."
    continue
  fi
  # The rating of the court marked done before this one, whichever run
  # marked it. A rating that did not pass is not a court to compare with.
  previous_rating=""
  [[ -s "$LAST_DONE_RATING_FILE" ]] && previous_rating=$(head -1 "$LAST_DONE_RATING_FILE")
  echo "DONE-$court" >> "$PROGRESS_FILE"
  echo "$rating" > "$LAST_DONE_RATING_FILE"
  log "DONE $court"
  if [[ -n "$previous_rating" && "$(awk -v r="$rating" -v p="$previous_rating" 'BEGIN{ print (r + 0 < p + 0) ? 1 : 0 }')" = "1" ]]; then
    log "STOP-RATING-DROP $court: $rating after $previous_rating for the court before. Read both reports, then run again to continue."
    exit 5
  fi
done

log "HC REPAIR END"
