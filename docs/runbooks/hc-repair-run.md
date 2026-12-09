# Repair of the High Court judgments already held

Recorded 8 December 2026. Plan step HC-13 of
`docs/SALES_MEETING_PLAN_2026-12-07.md`, under owner decision D3 (section 12
of that plan, decided 8 December 2026). PRD: J05/M04, M15, US-010, sections
12.3 to 12.5, NFT-018A and NFT-018B.

**Status on 8 December 2026: the tooling is in the repository. The run has
not started, the ingest machine is stopped, and nothing has been spent.**
Starting the machine, and each paid run, are the owner's to approve.

## What the run does

One court at a time, in the order section 12.5 of the PRD requires:

1. **Details.** Second-layer details (case name, parties, judges, case
   number, sections, outcome, and a role for each chunk) for that court's
   judgments that lack them, are in English and have at least 3,000
   extracted characters. Model: the smaller one, `gpt-5-mini`, as set in
   `scripts/vm/run_sweep.sh`.
2. **Title chunks.** That court's title chunks are rebuilt from the titles
   the details set. A judgment whose title still is not a case name and has
   no parties gets no title chunk, and a stale one is removed. This is how
   the 96,206 Madras title chunks built from placeholder titles are cleared.
3. **Probe.** `caseops-eval-hnsw-recall` on 100 of that court's judgments:
   does a search for a judgment's own title return it in the first ten? The
   search is over the whole collection, as a lawyer's unfiltered search is.
4. **Rating.** `rating: X.Y/5 (recall@10=..., MRR=..., rank=...)`, written
   to `~/logs/ratings.repair_hc.log`. A court is marked done at 4.8 or more.

Order: Bombay, Telangana, Delhi, Madras, Calcutta, Allahabad, Karnataka.

It ingests nothing, removes no judgment and changes no search behaviour.

## What it leaves alone

| Left alone | Why | Where it is handled |
|---|---|---|
| Judgments under 3,000 characters (27.0% of the High Court rows held) | D3: hidden from the default search, not removed, and not worth a model call | The search change is pull request 767 (plan step HC-7), open and not released on 9 December 2026. Until it is released, these rows appear in search as they do today |
| Judgments not in English | The extraction is English-shaped and fails on other scripts | Plan step HC-7 |
| Judgments of 80,000 characters or more | The existing rule of the details tool: their output overruns the model's limit | Not planned yet |
| Judgments with no year in the file name and no decision date | The details tool sorts and filters by year | Plan step HC-14 gives them a date |
| The Supreme Court rows and the 18 empty High Courts | Out of HC-13 | HC-7, HC-9 |

## Money

| Limit | Value | Enforced by |
|---|---|---|
| Ceiling for the whole repair | 590 US dollars (Rs 52,000 at Rs 88) | `--ceiling-usd`: the tool adds up the recorded cost of every corpus extraction call since the repair's first run, exits before a call when the ceiling is reached, and reads the record again every tenth attempt while it runs. A run killed part-way is still counted, and so is a call whose answer could not be used |
| Daily cap on extraction | 40 dollars a day, by the database's date (UTC) | `CASEOPS_LAYER2_DAILY_CAP_USD` in `run_sweep.sh`, checked before every call |
| Daily cap on embeddings | 20 dollars a day | The default of `CASEOPS_VOYAGE_DAILY_CAP_USD` |

**The cost of one judgment is not measured.** The plan priced the repair at
0.0009 dollars a judgment. That figure is a forecast written on 4 May 2026
(`docs/GPT5_MINI_BACKLOG_VERIFY_2026-05-04.md`) and no record in this
repository checks it against spend. The extraction sends up to 1,200
characters of every chunk and asks for an annotation for every chunk, so a
judgment's cost grows with its length; read from the prompt, a five-chunk
judgment is nearer 0.002 to 0.003 dollars (an estimate, not a measurement).
At that rate 590 dollars pays for roughly 200,000 to 300,000 judgments, not
all of them. The ceiling therefore decides how far the repair gets, and steps
2 and 3 below exist to replace the estimate with a number before the long run.

What the ceiling counts is the record in `model_runs` of calls made for the
shared collection, that is, with no workspace. Calls that a workspace
feature makes under the same purpose (contract review) are not counted.
Another corpus job, for example the paused daily job
`caseops-extract-authority-metadata`, is counted if it runs after the
repair's start. The record is a lower bound on the provider's bill: an
attempt that times out and is tried again by the provider's client is billed
by the provider and is not in the record. Compare the two when the repair
ends.

## Before the first start

All four, with the machine still stopped.

1. **This change is released.** The machine runs `main`'s code against the
   production database. Start only when production runs a commit that
   contains this runbook's tooling and `main` carries no migration that
   production has not applied.
2. **Install the new boot script.** On 8 December the machine's installed
   copy was read and is the old one: it launches the two ingest sweeps on
   every boot.

   ```bash
   gcloud compute instances add-metadata caseops-ingest-vm \
     --zone=asia-south1-c --project=perfect-period-305406 \
     --metadata-from-file startup-script=scripts/vm/startup-script.sh
   ```

   Read it back; the only screen it may launch is the database proxy:

   ```bash
   gcloud compute instances describe caseops-ingest-vm \
     --zone=asia-south1-c --project=perfect-period-305406 \
     --format='value(metadata.items.startup-script)' \
     | grep -E '^ensure_screen [a-z_]+ ' | cut -d' ' -f2
   ```

   Expected output: one line, `sql_proxy`. If the old copy is still
   installed, the two sweep scripts refuse to run on their own, but only
   when the machine's pull from `main` succeeds; do not rely on it.
3. **The watchdogs stay paused.** `caseops-ingest-watchdog-15m` and
   `caseops-ingest-watchdog-trigger` were both PAUSED on 8 December. The
   watchdog resets the machine when no new judgment has been ingested for
   12 hours. The repair ingests nothing, so an enabled watchdog would reset
   it in the middle of a run.

   ```bash
   gcloud scheduler jobs list --location=asia-south1 \
     --project=perfect-period-305406 --filter="name~ingest-watchdog" \
     --format="table(name.basename(),state)"
   ```
4. **The probe's workspace exists.** The probe attaches its run to the
   workspace `aster-demo`, as the earlier sweeps did. If it no longer
   exists, set `REPAIR_TENANT` to one that does.

## Steps

### 1. Start the machine and check it

```bash
gcloud compute instances start caseops-ingest-vm \
  --zone=asia-south1-c --project=perfect-period-305406
gcloud compute ssh caseops-ingest-vm \
  --zone=asia-south1-c --project=perfect-period-305406
```

On the machine:

```bash
screen -ls                              # only sql_proxy
git -C ~/caseops log -1 --oneline       # main's head
ls ~/run_repair_hc.sh
cd ~/caseops/apps/api && ~/.local/bin/uv sync --frozen
~/.local/bin/uv run --no-sync python -m caseops_api.scripts.backfill_corpus_quality --help
```

The machine's Python environment dates from June. `uv sync --frozen` brings
it to the lock file; add the extras the machine was built with if the
`--help` line then fails on an import. The machine's environment has not
been inspected from the repository.

### 2. Count (no model, no cost)

```bash
REPAIR_COUNT_ONLY=1 ~/run_repair_hc.sh
grep COUNT ~/logs/repair_hc_state.txt
```

Each line gives `standard_candidates`, the number of judgments that court's
run would process, and how many were left out for year or language. Add the
seven. Nothing is written to the database and the ceiling's clock does not
start.

### 3. A small run for the first court

Needs the owner's word: it is the first spend. At any rate discussed above,
300 judgments cost under ten dollars.

```bash
REPAIR_LIMIT=300 ~/run_repair_hc.sh "Bombay High Court"
tail -20 ~/logs/repair_hc_state.txt
```

Read three things:

- `DETAILS ... per_judgment=$...`: the measured cost of a judgment. Multiply
  by the count of step 2 and compare with the ceiling. It is a first figure,
  not a sample of the court: the 300 are the court's newest judgments by the
  year in the file name, and a judgment's cost grows with its length.
- `failures=`: failed extractions. See "Limits" below.
- `RATING ...`: for a small run this rates only the judgments it touched.

A small run marks nothing done and starts the ceiling's clock.

**Stop here and report to the owner**: the count, the measured cost, the
forecast for all seven courts, the failure share and the first rating. The
owner then confirms the ceiling, raises it, or narrows the run (for example
`REPAIR_MIN_CHARS=10000`).

### 4. The full run

```bash
screen -dmS hc_repair bash -c '~/run_repair_hc.sh; exec bash'
tail -f ~/logs/repair_hc_state.txt
```

It stops by itself. Running it again resumes at the first court not marked
done. Judgments that already have details are not sent again, and a court
whose details are complete goes straight to its title chunks. Only one
repair run can be active: a second is refused while the first holds
`~/logs/repair_hc.lock`.

What may be set, and nothing else: `REPAIR_CEILING_USD`, `REPAIR_MIN_CHARS`,
`REPAIR_LIMIT`, `REPAIR_COUNT_ONLY` and `REPAIR_TENANT`. The gate of 4.8,
the 100 probes, the 30 usable titles and the 5% failure rule are fixed in
the script.

### 5. When it stops

| Line in `repair_hc_state.txt` | Exit | Meaning | Next |
|---|---|---|---|
| `HC REPAIR END` | 0 | Every court named is done | Record the ratings; stop the machine |
| `PAUSED <court>` | 0 | A daily cap, the budget or the provider's quota ended the run with judgments left | Run again after 00:00 UTC |
| `STOP-CEILING` | 3 | The ceiling is reached, before a run or during one | Report to the owner. Nothing more is spent until the ceiling is raised |
| `STOP-BELOW-FLOOR` | 4 | The court's rating is under 4.8. It is not marked done | Report. The owner decides whether this court needs the standard model |
| `STOP-RATING-DROP` | 5 | The court passed, but rated lower than the court before | Read both probe reports, then run again |
| `STOP-FAILURES` | 1 | More than 5% of the court's judgments tried so far failed | Find the cause in the details log before any rerun |
| A message on the terminal and nothing new in the state file | 2 | A setting is not a number, or another repair run holds the lock | Correct the setting. Remove `~/logs/repair_hc.lock` only if no run is active |
| `STOP-TITLES-FAILED` | 1 | The title-chunk rebuild failed or met the embedding cap | Read the titles log; run again the next day if it was the cap |
| `STOP-NO-RATING`, `STOP-THIN-SAMPLE` | 1 | The probe printed no report, or fewer than 30 of the court's titles were usable | Read the probe log. A thin sample means the titles are still not case names |
| `STOP-DETAILS-FAILED`, `STOP-NO-SUMMARY`, `STOP-NOTHING-DONE`, `STOP-COUNT-FAILED` | 1 | The details tool failed, was killed, or could not read the record of spend | Read the details log. `DETAILS-PARTIAL` says how many judgments a killed run was counted for |
| `SMALL-RUN-SKIP` | 0 | A small run was asked for a court whose details are complete | Nothing to do |

Logs: `~/logs/repair_hc_state.txt` (one line per event),
`~/logs/ratings.repair_hc.log` (one line per rating),
`~/logs/repair_hc/<court>.<time>.{details,titles,probe}.log`,
`~/logs/repair_hc_progress.txt` (`DETAILS-DONE-<court>` when a court's
details are complete, `DONE-<court>` when it has passed),
`~/logs/repair_hc/<court>.done_total` (judgments given details so far),
`~/logs/repair_hc_last_done_rating.txt` (the rating of the last court marked
done, which the next court is compared with), `~/logs/repair_hc_since.txt`
(the start the ceiling counts from; do not edit it).

### 6. After each court, and at the end

- Copy the court's line from `ratings.repair_hc.log` and its probe report
  into a dated benchmark note in `docs/` (NFT-018), and update step HC-13 of
  the plan with the court, the number repaired, the spend and the rating.
- A court is "covered" on the site only at 4.8 or more **and** with its
  question set passing (plan step HC-10). The repair alone does not make a
  court covered.
- Stop the machine when no run is active. It does not stop itself and it
  bills while it runs.

  ```bash
  gcloud compute instances stop caseops-ingest-vm \
    --zone=asia-south1-c --project=perfect-period-305406
  ```

## Limits

- **Failed judgments are tried again while a court's details are still
  running.** No record of failures is kept, so until a court's details are
  complete each resume pays again for the judgments that failed before.
  Once complete they are not sent again; deleting the court's `DETAILS-DONE`
  line sends them once more. The 5% rule is taken over every judgment of the
  court tried so far. If the small run shows more than about 2%, find the
  cause before the long run.
- **Database budgets.** The service gives a statement 60 seconds and an idle
  transaction 60 seconds. The script sets 10 and 15 minutes for its own
  processes, because a worker's transaction is open while it waits for the
  model (up to 180 seconds, three attempts). While a details run is active
  each of its eight workers therefore holds a read transaction on the
  judgment tables. Pause the repair for a release whose migration changes
  `authority_documents` or `authority_document_chunks`.
- **A title-chunk batch that fails is tried three more times.** An error
  that remains stops the line. The day's embedding cap is not retried.
- **The markers do not record the minimum length.** A court marked done
  under `REPAIR_MIN_CHARS=10000` is skipped by a later run at 3,000. Delete
  its `DETAILS-DONE` and `DONE` lines from the progress file to run it again
  at the lower length.
- **The rating is one measure.** It shows that a judgment can be found by
  its own title. It says little about a real question; plan step HC-10 adds
  question sets.
- **A full title rebuild re-embeds every title chunk of the court**, changed
  or not. The cost is small; the rows it replaces stay in the vector index
  as dead entries until the table is vacuumed.
- **The older sweeps stay off.** `run_sweep.sh`, `run_sweep_en.sh` and
  `run_sweep_hc_all.sh` exit at once unless `CASEOPS_LEGACY_SWEEP=run` is
  set. Do not set it: they read the first files of a court and year in key
  order, which filled Bombay from the Aurangabad bench and Karnataka from
  Dharwad. Plan step HC-9 replaces them.
- Proof so far is from tests with stand-ins for the model, the embedder and
  the cloud commands, on SQLite and on a local PostgreSQL 17 with pgvector
  (`apps/api/tests/test_hc_repair_court_scope_20261208.py`,
  `apps/api/tests/test_hc_repair_court_scope_postgres_20261208.py`,
  `apps/api/tests/test_hc_repair_run_script_20261208.py`). No part of this
  has run against the production database, and the scripts have not run on
  the ingest machine.
