#!/bin/bash
# caseops-ingest-vm boot-time startup script.
#
# Installed via:
#   gcloud compute instances add-metadata caseops-ingest-vm \
#     --zone=asia-south1-c \
#     --metadata-from-file startup-script=scripts/vm/startup-script.sh
#
# Runs as root on every boot (manual start or reset, GCP maintenance
# event). It brings the scripts up to date and starts the database proxy.
#
# 2026-12-08: a boot starts no ingest, sweep or repair. Until this date it
# relaunched the Supreme Court and 24-court sweeps on every boot, which
# would have resumed ingest before the judgments already held were
# repaired (plan step HC-13). A run is now started by an operator, by
# hand, from docs/runbooks/hc-repair-run.md. The two sweep scripts also
# refuse to run on their own, so a machine whose installed copy of this
# script is still the old one starts nothing either, provided its pull
# from main succeeds; install this copy before the first start to remove
# that condition.
#
# Idempotent: skips if the screen is already running. Logs to syslog.
set -uo pipefail
exec > >(logger -t caseops-startup) 2>&1
echo "startup-script: begin"

USER_NAME=mishra_sanjeev_gmail_com

# Wait up to 60s for network reachability — boot-time DNS / route
# setup can take a few seconds after the kernel is up.
for i in $(seq 1 30); do
  if curl -sS -m 5 https://www.google.com > /dev/null 2>&1; then
    echo "startup-script: network up after ${i}x2s"
    break
  fi
  sleep 2
done

# Run the screen launches as the developer user (their home holds the
# scripts + cloud-sql-proxy already authenticated under their gcloud
# config). Quoted heredoc so $vars don't expand on the root side.
su - "$USER_NAME" <<'EOF'
set -uo pipefail

# 2026-04-29 — sync the canonical sweep scripts from main on every
# boot. Without this, edits in scripts/vm/* that don't get manually
# rsynced to ~/ live alongside stale ~/run_sweep_*.sh forever, and
# the watchdog-triggered reset doesn't pick up new scope. The git
# pull is best-effort — if the network or remote is flaky we keep
# whatever ~/run_sweep_*.sh already has rather than fail the boot.
if [ -d "$HOME/caseops/.git" ]; then
  ( cd "$HOME/caseops" \
    && git fetch --quiet origin main 2>/dev/null \
    && git reset --hard origin/main 2>/dev/null \
    && echo "git: $(git rev-parse --short=7 HEAD)" ) || \
    echo "git: pull failed; proceeding with on-disk ~/run_sweep_*.sh"
  for f in run_sweep.sh run_sweep_en.sh run_sweep_hc_all.sh run_repair_hc.sh; do
    if [ -f "$HOME/caseops/scripts/vm/$f" ]; then
      cp -f "$HOME/caseops/scripts/vm/$f" "$HOME/$f"
      chmod +x "$HOME/$f"
      echo "synced ~/$f from main"
    fi
  done
fi

# Quietly skip if a screen of that name is already alive (handles the
# rare case where the script gets re-invoked manually).
ensure_screen() {
  local name="$1"; shift
  local process_pattern="$1"; shift
  local cmd="$*"
  if screen -ls 2>/dev/null | grep -q "\.${name}\b"; then
    if pgrep -f "$process_pattern" >/dev/null 2>&1; then
      echo "ensure_screen: ${name} already running"
      return 0
    fi
    echo "ensure_screen: ${name} screen exists but process is gone; relaunching"
    screen -S "$name" -X quit >/dev/null 2>&1 || true
  fi
  screen -dmS "$name" bash -c "$cmd; exec bash"
  echo "ensure_screen: ${name} launched"
}

# cloud-sql-proxy: every run on this machine reaches the database on :5432.
ensure_screen sql_proxy 'cloud-sql-proxy --port 5432' 'cloud-sql-proxy --port 5432 perfect-period-305406:asia-south1:caseops-db'

# Wait up to 30s for the proxy to be listening.
for i in $(seq 1 15); do
  if ss -lnt | grep -q ':5432'; then
    echo "sql_proxy: listening after ${i}x2s"
    break
  fi
  sleep 2
done
if ! ss -lnt | grep -q ':5432'; then
  echo "ERROR sql_proxy not listening after 30s"
  exit 1
fi

# Nothing else is started here. See the note at the top.
screen -ls
EOF

echo "startup-script: end"
