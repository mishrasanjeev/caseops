"""HC-15: who may write a row into the shared judgment collection.

The three "Synthetic QA Court" rows counted in production on 2026-12-07 were
not an accident. ``scripts/bootstrap_ip_production_qa.py`` writes them (and
three more under Delhi, Bombay and Madras) on every production release, as
inputs of the release's own production checks, so that writer cannot be
closed without changing those checks. This guard covers what can be covered
today:

- no new code path writes judgments into the collection without review: the
  files that construct an ``AuthorityDocument`` are exactly the list below;
- every row the QA seed writes carries the one test marker, so test rows can
  always be told from judgments, and the housekeeping tool's report counts
  exactly what the seed writes.

It does not stop the QA seed itself, and it cannot see a writer that inserts
with SQL text or from outside ``apps/api/src``.
"""
from __future__ import annotations

import ast
from pathlib import Path

from caseops_api.scripts import corpus_housekeeping as housekeeping

SOURCE_ROOT = Path(__file__).resolve().parents[1] / "src" / "caseops_api"

# Reviewed writers of the shared judgment collection. Adding a file here is a
# decision: a seed, fixture or QA path that writes test rows does not belong.
REVIEWED_WRITERS = {
    "services/corpus_ingest.py": "the bulk ingest of court judgments",
    "services/authorities.py": "the official court-site adapters",
    "services/indian_kanoon.py": "the licensed provider adapter",
    "scripts/bootstrap_ip_production_qa.py": "the release's production QA seed (marked rows)",
}
QA_SEED = "scripts/bootstrap_ip_production_qa.py"


def _constructor_calls(source: str) -> list[ast.Call]:
    return [
        node
        for node in ast.walk(ast.parse(source))
        if isinstance(node, ast.Call)
        and (
            (isinstance(node.func, ast.Name) and node.func.id == "AuthorityDocument")
            or (isinstance(node.func, ast.Attribute) and node.func.attr == "AuthorityDocument")
        )
    ]


def _writers() -> dict[str, list[ast.Call]]:
    found: dict[str, list[ast.Call]] = {}
    for path in sorted(SOURCE_ROOT.rglob("*.py")):
        calls = _constructor_calls(path.read_text(encoding="utf-8"))
        if calls:
            found[path.relative_to(SOURCE_ROOT).as_posix()] = calls
    return found


def _keyword(call: ast.Call, name: str) -> ast.expr | None:
    return next((keyword.value for keyword in call.keywords if keyword.arg == name), None)


def test_only_reviewed_code_writes_into_the_judgment_collection() -> None:
    assert set(_writers()) == set(REVIEWED_WRITERS)


def test_the_scan_sees_a_new_writer() -> None:
    # Negative control: the scan is not satisfied by its own blindness.
    seed = "from m import AuthorityDocument\nrow = AuthorityDocument(court_name='Test Court')\n"
    qualified = "import m\nrow = m.AuthorityDocument(court_name='Test Court')\n"
    reader = "from m import AuthorityDocument\nrows = select(AuthorityDocument)\n"
    assert len(_constructor_calls(seed)) == 1
    assert len(_constructor_calls(qualified)) == 1
    assert _constructor_calls(reader) == []


def test_every_row_the_qa_seed_writes_carries_the_test_marker() -> None:
    calls = _writers()[QA_SEED]
    assert len(calls) == 2
    for call in calls:
        marker = _keyword(call, "authority_status")
        assert isinstance(marker, ast.Constant), ast.dump(call)
        assert marker.value == housekeeping.SYNTHETIC_QA_STATUS


def test_the_housekeeping_report_names_the_court_the_qa_seed_writes() -> None:
    court_names = [_keyword(call, "court_name") for call in _writers()[QA_SEED]]
    literal = [
        name.value for name in court_names if isinstance(name, ast.Constant)
    ]
    assert literal == [housekeeping.TEST_COURT_NAME]


def test_no_other_writer_can_set_the_test_marker() -> None:
    for name, calls in _writers().items():
        if name == QA_SEED:
            continue
        for call in calls:
            marker = _keyword(call, "authority_status")
            assert marker is None or not (
                isinstance(marker, ast.Constant)
                and marker.value == housekeeping.SYNTHETIC_QA_STATUS
            ), name
        source = (SOURCE_ROOT / name).read_text(encoding="utf-8")
        assert housekeeping.SYNTHETIC_QA_STATUS not in source, name
        assert housekeeping.TEST_COURT_NAME not in source, name
