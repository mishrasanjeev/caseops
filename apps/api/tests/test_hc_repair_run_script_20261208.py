"""The ingest machine starts nothing on boot, and the repair run stops itself.

Plan step HC-13 and owner decision D3 (8 December 2026). Until this change
the machine's boot relaunched two ingest sweeps from ``main``; starting it
for the repair would have resumed ingest. These tests run the real scripts
under a throwaway home directory with stand-ins for ``gcloud`` and ``uv``,
so no provider, database or cloud command is reached.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.test_deploy_prod_hardening import (
    _bash_path,
    _find_working_bash,
    _write_fake_executable,
)

REPO = Path(__file__).resolve().parents[3]
VM = REPO / "scripts" / "vm"

BOMBAY = "Bombay High Court"
TELANGANA = "Telangana High Court"

# Stand-in for ``uv run --no-sync python -m <tool> ...``. It records each
# call and answers from a per-tool file the test wrote: an exit code on the
# first line, the output after it. A missing file is a tool the test did
# not expect to be called.
FAKE_UV = r"""#!/bin/bash
shift 4
tool="${1##*.}"
shift
printf '%s' "$tool" >> "$HOME/calls.log"
for arg in "$@"; do printf '\t%s' "$arg" >> "$HOME/calls.log"; done
printf '\n' >> "$HOME/calls.log"
printf '%s %s\n' "${CASEOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS:-unset}" \
  "${CASEOPS_DB_STATEMENT_TIMEOUT_MS:-unset}" >> "$HOME/env.log"
court=""
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "--court-name" ]]; then court="$2"; fi
  shift
done
answer="$HOME/answers/$tool.$(echo "$court" | tr 'A-Z ' 'a-z-')"
[[ -f "$answer" ]] || answer="$HOME/answers/$tool"
if [[ ! -f "$answer" ]]; then
  echo "unexpected call to $tool" >&2
  exit 97
fi
tail -n +2 "$answer"
exit "$(head -1 "$answer")"
"""

FAKE_GCLOUD = """#!/bin/bash
echo "gcloud $*" >> "$HOME/cloud-calls.log"
echo "stand-in-value"
"""


def _details(done: int, candidates: int, *, failures: int = 0, cost: str = "0.03") -> str:
    return (
        "0\n"
        "ceiling: spent=$1.00 of $590.00 since 2026-12-08T00:00:00+00:00; "
        "this run may spend $589.00\n"
        f"structured-pass: premium_done=0/0 ($0.00) standard_done={done}/{candidates} "
        f"(${cost}) total=${cost} failures={failures} quality_low=0\n"
    )


TITLES_OK = (
    "0\ntitle-chunk backfill: mode=refresh scanned=10 inserted=9 refreshed_dropped=4 "
    "skipped_no_header_data=1 errors=0 stop_reason=none\n"
)


def _probe(found: int, sample: int = 100) -> str:
    return (
        "0\n# HNSW recall@10 benchmark\n\n## Aggregate\n\n"
        f"- **recall@10**: {found}/{sample} ({100 * found / sample:.1f} %)\n"
        f"- **recall@5**: {found}/{sample} ({100 * found / sample:.1f} %)\n"
        f"- **recall@10**: {found}/{sample} ({100 * found / sample:.1f} %)\n"
        "- **MRR**: 0.842\n"
        "- **mean rank (when found)**: 1.45\n"
    )


class _Machine:
    """A throwaway home directory laid out like the ingest machine's."""

    def __init__(self, home: Path) -> None:
        self.home = home
        self.bash = _find_working_bash()
        (home / ".local" / "bin").mkdir(parents=True)
        (home / "caseops" / "apps" / "api").mkdir(parents=True)
        (home / "answers").mkdir()
        (home / "fakebin").mkdir()
        (home / ".local" / "bin" / "env").write_text("", encoding="utf-8", newline="\n")
        _write_fake_executable(home / ".local" / "bin" / "uv", FAKE_UV)
        _write_fake_executable(home / "fakebin" / "gcloud", FAKE_GCLOUD)
        for name in (
            "run_sweep.sh", "run_sweep_en.sh", "run_sweep_hc_all.sh", "run_repair_hc.sh",
        ):
            shutil.copyfile(VM / name, home / name)

    def answer(self, tool: str, text: str, *, court: str | None = None) -> None:
        name = tool if court is None else f"{tool}.{court.lower().replace(' ', '-')}"
        (self.home / "answers" / name).write_text(text, encoding="utf-8", newline="\n")

    def _path(self) -> str:
        """The stand-ins, then the shell's own tools. Nothing inherited: a
        real ``gcloud`` on the developer's PATH must be unreachable."""
        fakebin = self.home / "fakebin"
        if os.name != "nt":
            return f"{fakebin}:/usr/bin:/bin"
        shell_dir = Path(self.bash).parent
        git_root = shell_dir.parents[1] if shell_dir.parent.name == "usr" else shell_dir.parent
        return os.pathsep.join(
            str(part) for part in (fakebin, git_root / "usr" / "bin", shell_dir)
        )

    def run(self, script: str, *args: str, **env: str) -> subprocess.CompletedProcess[str]:
        home = _bash_path(self.home)
        settings = {
            "HOME": home,
            "PATH": self._path(),
            "SYSTEMROOT": os.environ.get("SYSTEMROOT", ""),
            **env,
        }
        # The limit only ends a hung shell; a Windows shell forks slowly.
        return subprocess.run(
            [self.bash, f"{home}/{script}", *args],
            capture_output=True, text=True, encoding="utf-8", env=settings,
            cwd=self.home, timeout=600, check=False,
        )

    def calls(self) -> list[list[str]]:
        log = self.home / "calls.log"
        if not log.exists():
            return []
        return [line.split("\t") for line in log.read_text(encoding="utf-8").splitlines()]

    def tools_called(self) -> list[str]:
        return [call[0] for call in self.calls()]

    def cloud_calls(self) -> str:
        log = self.home / "cloud-calls.log"
        return log.read_text(encoding="utf-8") if log.exists() else ""

    def state(self) -> str:
        return (self.home / "logs" / "repair_hc_state.txt").read_text(encoding="utf-8")

    def _progress(self) -> list[str]:
        progress = self.home / "logs" / "repair_hc_progress.txt"
        return progress.read_text(encoding="utf-8").splitlines() if progress.exists() else []

    def done(self) -> list[str]:
        return [line for line in self._progress() if line.startswith("DONE-")]

    def details_done(self) -> list[str]:
        return [line for line in self._progress() if line.startswith("DETAILS-DONE-")]

    def database_budgets(self) -> set[str]:
        log = self.home / "env.log"
        return set(log.read_text(encoding="utf-8").splitlines()) if log.exists() else set()

    def forget_calls(self) -> None:
        (self.home / "calls.log").unlink(missing_ok=True)


@pytest.fixture
def machine(tmp_path: Path) -> _Machine:
    return _Machine(tmp_path / "home")


def _option(call: list[str], name: str) -> str:
    return call[call.index(name) + 1]


# -- boot starts nothing ---------------------------------------------------


def test_boot_starts_the_database_proxy_and_nothing_else() -> None:
    startup = (VM / "startup-script.sh").read_text(encoding="utf-8")
    code = [line for line in startup.splitlines() if not line.lstrip().startswith("#")]
    launched = [
        match.group(1)
        for line in code
        if (match := re.match(r"\s*ensure_screen\s+(\S+)", line))
    ]

    assert launched == ["sql_proxy"]
    # No line of code names a run script except the loop that copies them
    # from the checkout (the repair script included) and a log message.
    copy_loop = "for f in run_sweep.sh run_sweep_en.sh run_sweep_hc_all.sh run_repair_hc.sh; do"
    naming = [
        line.strip() for line in code if re.search(r"run_(sweep|repair)\w*\.sh", line)
    ]
    assert [line for line in naming if not line.startswith("echo ")] == [copy_loop]


@pytest.mark.parametrize("script", ["run_sweep.sh", "run_sweep_en.sh", "run_sweep_hc_all.sh"])
def test_an_old_sweep_refuses_to_start_by_itself(machine: _Machine, script: str) -> None:
    """The machine's installed boot script may still be the old one, which
    launches these after pulling them from main. They must do nothing."""
    result = machine.run(script)

    assert result.returncode == 64, result.stderr
    assert "retired; nothing started" in result.stderr
    assert machine.calls() == []
    if script != "run_sweep.sh":
        # These two refuse before reading any secret.
        assert machine.cloud_calls() == ""
        assert not (machine.home / "logs").exists()


def test_the_shared_settings_can_still_be_read_by_the_repair_script() -> None:
    """The repair script reads the part of run_sweep.sh above its marker.
    The old sweep's own refusal must sit below the marker, or reading the
    settings would stop the reader."""
    lines = (VM / "run_sweep.sh").read_text(encoding="utf-8").splitlines()
    marker = next(i for i, line in enumerate(lines) if "GCE SWEEP START" in line)
    refusal = next(i for i, line in enumerate(lines) if "CASEOPS_LEGACY_SWEEP" in line)
    helpers = "\n".join(lines[:marker])

    assert refusal > marker
    assert "exit 64" not in helpers
    for needed in ("parse_probe()", "PY()", "CASEOPS_LLM_MODEL_METADATA_EXTRACT=gemini-3.8-flash"):
        assert needed in helpers


# -- the repair run --------------------------------------------------------


def test_a_court_is_repaired_in_the_house_order_and_marked_done(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", _details(10, 10))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(97))

    result = machine.run("run_repair_hc.sh", BOMBAY)

    assert result.returncode == 0, result.stdout + result.stderr
    assert machine.tools_called() == [
        "backfill_corpus_quality", "backfill_title_chunks", "eval_hnsw_recall",
    ]
    details, titles, probe = machine.calls()
    assert _option(details, "--court-name") == BOMBAY
    assert _option(details, "--min-chars") == "3000"
    assert _option(details, "--force-tier") == "standard"
    assert _option(details, "--ceiling-usd") == "590"
    assert re.fullmatch(
        r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00", _option(details, "--ceiling-since")
    )
    assert "--limit" not in details
    assert "--refresh" in titles
    assert _option(titles, "--court-name") == BOMBAY
    assert _option(titles, "--embed-retries") == "3"
    assert _option(probe, "--court-name") == BOMBAY
    assert _option(probe, "--sample-size") == "100"
    assert "--updated-since" not in probe
    assert machine.done() == [f"DONE-{BOMBAY}"]
    assert machine.details_done() == [f"DETAILS-DONE-{BOMBAY}"]
    # Every tool ran with the batch budgets, not the service's 60 seconds:
    # the idle one must outlast three model attempts of 180 seconds.
    assert machine.database_budgets() == {"900000 600000"}
    # The settings were read through the stand-in, not a real cloud command.
    assert machine.cloud_calls().count("gcloud secrets versions access latest") == 3
    state = machine.state()
    rating = "rating: 4.85/5 (recall@10=0.970, MRR=0.842, rank=1.45)"
    assert f"RATING {BOMBAY} {rating} sample=100" in state
    assert (
        f"DETAILS {BOMBAY} done=10 of 10 failures=0 cost=$0.03 per_judgment=$0.0030 "
        "done_so_far=10"
    ) in state
    assert not (machine.home / "logs" / "repair_hc.lock").exists()


def test_the_ceiling_start_is_written_once_and_reused(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", _details(10, 10))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(97))
    since_file = machine.home / "logs" / "repair_hc_since.txt"
    since_file.parent.mkdir()
    since_file.write_text("2026-12-08T09:00:00+00:00\n", encoding="utf-8", newline="\n")

    assert machine.run("run_repair_hc.sh", BOMBAY).returncode == 0

    assert _option(machine.calls()[0], "--ceiling-since") == "2026-12-08T09:00:00+00:00"
    assert since_file.read_text(encoding="utf-8") == "2026-12-08T09:00:00+00:00\n"


def test_a_done_court_is_skipped_and_the_next_one_runs(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", _details(10, 10))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(97))
    assert machine.run("run_repair_hc.sh", BOMBAY).returncode == 0
    machine.forget_calls()

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA)

    assert result.returncode == 0, result.stdout + result.stderr
    assert {_option(call, "--court-name") for call in machine.calls()} == {TELANGANA}
    assert machine.done() == [f"DONE-{BOMBAY}", f"DONE-{TELANGANA}"]


def test_the_money_ceiling_stops_the_line(machine: _Machine) -> None:
    machine.answer(
        "backfill_corpus_quality",
        "3\nstructured-pass stopped: stop_reason=ceiling_reached spent=$590.02 "
        "ceiling=$590.00 since=2026-12-08T00:00:00+00:00\n",
    )

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA)

    assert result.returncode == 3
    assert machine.tools_called() == ["backfill_corpus_quality"]
    assert machine.done() == []
    assert f"STOP-CEILING {BOMBAY}" in machine.state()


def test_a_run_cut_short_by_a_cap_pauses_without_rating_or_marking(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", _details(6, 10))

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA)

    assert result.returncode == 0
    assert machine.tools_called() == ["backfill_corpus_quality"]
    assert machine.done() == []
    assert f"PAUSED {BOMBAY}: 4 judgments not reached" in machine.state()


def test_too_many_failed_extractions_stop_the_line(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", _details(9, 10, failures=1))

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA)

    assert result.returncode == 1
    assert machine.tools_called() == ["backfill_corpus_quality"]
    assert machine.done() == []
    assert machine.details_done() == []
    assert f"STOP-FAILURES {BOMBAY}: 1 of the 10 judgments tried so far failed" in (
        machine.state()
    )


def test_a_court_whose_details_are_complete_is_not_sent_for_details_again(
    machine: _Machine,
) -> None:
    """Failed judgments stay without details. If a later step stops the
    line, the rerun must not send them, and pay for them, again; and it
    must not read their repeated failure as the whole court failing."""
    machine.answer("backfill_corpus_quality", _details(98, 100, failures=2))
    machine.answer("backfill_title_chunks", TITLES_OK.replace("0\n", "1\n", 1))
    assert machine.run("run_repair_hc.sh", BOMBAY).returncode == 1
    assert machine.details_done() == [f"DETAILS-DONE-{BOMBAY}"]
    assert machine.done() == []
    machine.forget_calls()

    # A second details run would see only the two that failed, and fail.
    machine.answer("backfill_corpus_quality", _details(0, 2, failures=2))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(97))
    result = machine.run("run_repair_hc.sh", BOMBAY)

    assert result.returncode == 0, result.stdout + result.stderr
    assert machine.tools_called() == ["backfill_title_chunks", "eval_hnsw_recall"]
    assert machine.done() == [f"DONE-{BOMBAY}"]
    assert f"DETAILS-SKIP {BOMBAY}" in machine.state()


def test_the_failure_share_is_taken_over_the_court_not_over_one_run(
    machine: _Machine,
) -> None:
    """A daily cap splits a court over several runs, and each run sends the
    earlier failures again first. Twenty failures in 320 attempts is over 5%
    of this run but 1.5% of the 1,320 judgments tried so far."""
    machine.answer("backfill_corpus_quality", _details(1000, 2000, failures=20))
    assert machine.run("run_repair_hc.sh", BOMBAY).returncode == 0
    machine.answer("backfill_corpus_quality", _details(300, 1020, failures=20))

    result = machine.run("run_repair_hc.sh", BOMBAY)

    assert result.returncode == 0, result.stdout + result.stderr
    state = machine.state()
    assert "STOP-FAILURES" not in state
    assert "done_so_far=1300" in state
    assert f"PAUSED {BOMBAY}: 700 judgments not reached" in state
    assert machine.details_done() == []


def test_a_run_the_ceiling_stops_part_way_still_records_what_it_did(
    machine: _Machine,
) -> None:
    machine.answer(
        "backfill_corpus_quality",
        "3\n" + _details(40, 100, cost="0.10").split("\n", 1)[1]
        + "structured-pass stopped: stop_reason=ceiling_reached\n",
    )

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA)

    assert result.returncode == 3
    assert machine.tools_called() == ["backfill_corpus_quality"]
    state = machine.state()
    assert f"DETAILS {BOMBAY} done=40 of 100" in state and "done_so_far=40" in state
    assert f"STOP-CEILING {BOMBAY}" in state
    assert machine.details_done() == [] and machine.done() == []


def test_a_killed_run_is_counted_from_its_last_progress_line(machine: _Machine) -> None:
    """A killed run prints no result line. What it completed still belongs
    in the court's total, or the failure share of later runs is overstated."""
    machine.answer(
        "backfill_corpus_quality",
        "137\n2026-12-08 10:00:00,123 INFO caseops.backfill [standard] 110/2000 done  "
        "spent=$0.27  1.20/s  concurrency=8  last_model=gpt-5-mini\n"
        "2026-12-08 10:00:09,456 INFO caseops.backfill [standard] 120/2000 done  "
        "spent=$0.30  1.20/s  concurrency=8  last_model=gpt-5-mini\n",
    )

    result = machine.run("run_repair_hc.sh", BOMBAY)

    assert result.returncode == 1
    state = machine.state()
    assert f"DETAILS-PARTIAL {BOMBAY}: no result line; 120 judgments counted" in state
    assert f"STOP-DETAILS-FAILED {BOMBAY} (exit 137)" in state
    total = machine.home / "logs" / "repair_hc" / "bombay-high-court.done_total"
    assert total.read_text(encoding="utf-8").strip() == "120"
    assert machine.details_done() == []


def test_a_small_run_on_a_court_whose_details_are_complete_does_nothing(
    machine: _Machine,
) -> None:
    """It has no judgment left to measure. It must not go on to rebuild the
    whole court's title chunks."""
    progress = machine.home / "logs" / "repair_hc_progress.txt"
    progress.parent.mkdir(parents=True)
    progress.write_text(f"DETAILS-DONE-{BOMBAY}\n", encoding="utf-8", newline="\n")

    result = machine.run("run_repair_hc.sh", BOMBAY, REPAIR_LIMIT="300")

    assert result.returncode == 0, result.stdout + result.stderr
    assert machine.calls() == []
    assert f"SMALL-RUN-SKIP {BOMBAY}" in machine.state()
    assert machine.done() == []


def test_a_second_paying_run_is_refused_while_one_holds_the_lock(machine: _Machine) -> None:
    """Two runs at once would send the same judgments to the model twice."""
    lock = machine.home / "logs" / "repair_hc.lock"
    lock.mkdir(parents=True)

    result = machine.run("run_repair_hc.sh", BOMBAY)

    assert result.returncode == 2
    assert "another repair run holds" in result.stderr
    assert machine.calls() == [] and machine.cloud_calls() == ""
    assert lock.is_dir()

    # A count pays nothing, so it may run beside a repair.
    machine.answer("backfill_corpus_quality", COUNTED)
    counted = machine.run("run_repair_hc.sh", BOMBAY, REPAIR_COUNT_ONLY="1")
    assert counted.returncode == 0, counted.stdout + counted.stderr
    assert lock.is_dir()


@pytest.mark.parametrize(
    ("setting", "value"),
    [
        ("REPAIR_LIMIT", "2.5"),
        ("REPAIR_LIMIT", "0"),
        ("REPAIR_MIN_CHARS", "three thousand"),
        ("REPAIR_CEILING_USD", "$590"),
    ],
)
def test_a_setting_the_shell_cannot_count_with_is_refused(
    machine: _Machine, setting: str, value: str
) -> None:
    """Left alone, a non-number makes the shell's arithmetic fail quietly
    and the rule that used it stops applying."""
    result = machine.run("run_repair_hc.sh", BOMBAY, **{setting: value})

    assert result.returncode == 2
    assert setting in result.stderr
    assert machine.calls() == [] and machine.cloud_calls() == ""
    assert not (machine.home / "logs" / "repair_hc.lock").exists()


def test_the_gate_is_not_a_setting(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", _details(10, 10))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(95))

    result = machine.run(
        "run_repair_hc.sh", BOMBAY, REPAIR_FLOOR="1", REPAIR_MIN_SAMPLE="1",
        REPAIR_MAX_FAIL_PCT="100",
    )

    assert result.returncode == 4
    assert machine.done() == []


def test_a_details_run_that_fails_stops_the_line(machine: _Machine) -> None:
    machine.answer(
        "backfill_corpus_quality",
        "2\nstructured-pass stopped: stop_reason=ai_money_denied\n",
    )

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA)

    assert result.returncode == 1
    assert machine.tools_called() == ["backfill_corpus_quality"]
    assert machine.done() == []


def test_failed_title_chunks_stop_the_line_before_any_rating(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", _details(10, 10))
    machine.answer("backfill_title_chunks", TITLES_OK.replace("0\n", "1\n", 1))

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA)

    assert result.returncode == 1
    assert machine.tools_called() == ["backfill_corpus_quality", "backfill_title_chunks"]
    assert machine.done() == []
    assert f"STOP-TITLES-FAILED {BOMBAY}" in machine.state()


def test_a_rating_below_the_gate_stops_the_line_unmarked(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", _details(10, 10))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(95))

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA)

    assert result.returncode == 4
    assert {_option(call, "--court-name") for call in machine.calls()} == {BOMBAY}
    assert machine.done() == []
    assert f"STOP-BELOW-FLOOR {BOMBAY}: 4.75 is below 4.8" in machine.state()


@pytest.mark.parametrize(
    ("probe_answer", "marker"),
    [
        ("1\nno company with slug='aster-demo'; bootstrap it first\n", "STOP-NO-RATING"),
        (_probe(20, 20), "STOP-THIN-SAMPLE"),
    ],
)
def test_a_probe_without_a_usable_rating_stops_the_line_unmarked(
    machine: _Machine, probe_answer: str, marker: str
) -> None:
    machine.answer("backfill_corpus_quality", _details(10, 10))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", probe_answer)

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA)

    assert result.returncode == 1
    assert machine.done() == []
    assert f"{marker} {BOMBAY}" in machine.state()


def test_a_lower_rating_than_the_court_before_stops_the_line(machine: _Machine) -> None:
    """Both courts pass the gate, so both are marked done; the drop still
    stops the line so that someone reads the two reports."""
    machine.answer("backfill_corpus_quality", _details(10, 10))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(99), court=BOMBAY)
    machine.answer("eval_hnsw_recall", _probe(97), court=TELANGANA)

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA, "Delhi High Court")

    assert result.returncode == 5
    assert machine.done() == [f"DONE-{BOMBAY}", f"DONE-{TELANGANA}"]
    assert "Delhi High Court" not in {_option(call, "--court-name") for call in machine.calls()}
    assert f"STOP-RATING-DROP {TELANGANA}: 4.85 after 4.95" in machine.state()


def test_a_drop_is_measured_against_the_last_court_that_passed(machine: _Machine) -> None:
    """A court's own failed attempt is not "the court before": after it is
    put right, its rating is still compared with the court that passed."""
    machine.answer("backfill_corpus_quality", _details(10, 10))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(99), court=BOMBAY)
    machine.answer("eval_hnsw_recall", _probe(95), court=TELANGANA)
    assert machine.run("run_repair_hc.sh", BOMBAY, TELANGANA).returncode == 4
    assert machine.done() == [f"DONE-{BOMBAY}"]

    machine.answer("eval_hnsw_recall", _probe(97), court=TELANGANA)
    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA)

    assert result.returncode == 5
    assert machine.done() == [f"DONE-{BOMBAY}", f"DONE-{TELANGANA}"]
    assert f"STOP-RATING-DROP {TELANGANA}: 4.85 after 4.95" in machine.state()


def test_a_small_run_measures_and_marks_nothing_done(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", _details(300, 300, cost="0.75"))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(97))

    result = machine.run("run_repair_hc.sh", BOMBAY, REPAIR_LIMIT="300")

    assert result.returncode == 0, result.stdout + result.stderr
    details, _titles, probe = machine.calls()
    assert _option(details, "--limit") == "300"
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00", _option(probe, "--updated-since"))
    assert machine.done() == []
    state = machine.state()
    assert "per_judgment=$0.0025" in state
    assert f"SMALL-RUN-END {BOMBAY}" in state


COUNTED = (
    "0\ntriage-only: premium_candidates=0 standard_candidates=1234 skipped_forum=0 "
    "skipped_year=5 skipped_non_english=7 year_sources(sc=0, hc=1239, dd=0, unparseable=5)\n"
)
SELECTION = ("--stage", "--force-tier", "--court-name", "--min-chars", "--year-range")


def test_a_count_calls_no_model_and_does_not_start_the_ceiling(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", COUNTED)

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA, REPAIR_COUNT_ONLY="1")

    assert result.returncode == 0, result.stdout + result.stderr
    calls = machine.calls()
    assert [call[0] for call in calls] == ["backfill_corpus_quality"] * 2
    assert all("--triage-only" in call for call in calls)
    assert [_option(call, "--court-name") for call in calls] == [BOMBAY, TELANGANA]
    assert not (machine.home / "logs" / "repair_hc_since.txt").exists()
    assert machine.done() == []
    assert f"COUNT {BOMBAY} triage-only: premium_candidates=0 standard_candidates=1234" in (
        machine.state()
    )


def test_the_count_is_of_exactly_what_the_run_would_process(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", COUNTED)
    assert machine.run("run_repair_hc.sh", BOMBAY, REPAIR_COUNT_ONLY="1").returncode == 0
    machine.answer("backfill_corpus_quality", _details(10, 10))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(97))
    assert machine.run("run_repair_hc.sh", BOMBAY).returncode == 0

    counted, processed = machine.calls()[0], machine.calls()[1]

    assert "--triage-only" in counted and "--triage-only" not in processed
    assert {name: _option(counted, name) for name in SELECTION} == {
        name: _option(processed, name) for name in SELECTION
    }


def test_a_count_that_prints_nothing_stops(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", "1\nTraceback (most recent call last):\n")

    result = machine.run("run_repair_hc.sh", BOMBAY, TELANGANA, REPAIR_COUNT_ONLY="1")

    assert result.returncode == 1
    assert machine.tools_called() == ["backfill_corpus_quality"]
    assert f"STOP-COUNT-FAILED {BOMBAY}" in machine.state()


def test_the_default_order_is_the_seven_courts_held_bombay_first(machine: _Machine) -> None:
    machine.answer("backfill_corpus_quality", _details(1, 1))
    machine.answer("backfill_title_chunks", TITLES_OK)
    machine.answer("eval_hnsw_recall", _probe(97))

    result = machine.run("run_repair_hc.sh")

    assert result.returncode == 0, result.stdout + result.stderr
    courts = [_option(call, "--court-name") for call in machine.calls()[::3]]
    assert courts == [
        "Bombay High Court", "Telangana High Court", "Delhi High Court",
        "Madras High Court", "Calcutta High Court", "Allahabad High Court",
        "Karnataka High Court",
    ]
