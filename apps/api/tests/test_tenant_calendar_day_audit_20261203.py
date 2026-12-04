"""Source audit: request and job code never reads the server's own calendar day.

Cloud Run runs in UTC and every tenant's legal calendar is its own timezone
(``Company.timezone``). ``date.today()``, ``datetime.now(UTC).date()``,
``utcnow().date()``, ``_now().date()`` and SQL ``CURRENT_DATE`` all answer
"what day is it on the server", which is a day behind India until 05:30.
User-facing "today" (overdue, due today, days remaining, upcoming, issue and
paid dates, "law checked as of") must come from
``services.tenant_time.company_today`` / ``company_id_today`` /
``tenant_today``.

A new occurrence fails this test. A deliberate one needs an entry below with
the enclosing function, the exact count and the reason the server day is
right there.
"""

from __future__ import annotations

import ast
from collections import Counter
from pathlib import Path

SOURCE_ROOT = Path(__file__).resolve().parents[1] / "src" / "caseops_api"
# Request handlers, services, background workers, workflows and schema
# defaults. ``caseops_api/scripts`` (seed and local acceptance tooling) is
# not request or job code and is not scanned.
SCANNED = ("api", "services", "workers", "workflows", "schemas")

_CORPUS_REASON = (
    "Public authority corpus provenance: an undated public judgment or order "
    "is stamped with its ingestion day. The corpus is shared by every tenant, "
    "so no tenant calendar applies; UTC is the neutral ingestion clock."
)

# (file relative to caseops_api, enclosing function) -> (count, reason)
EXEMPTIONS: dict[tuple[str, str], tuple[int, str]] = {
    ("services/authority_sources.py", "_pull_supreme_court_latest_orders"): (1, _CORPUS_REASON),
    ("services/authority_sources.py", "_pull_delhi_high_court_recent_judgments"): (
        1,
        _CORPUS_REASON,
    ),
    ("services/authority_sources.py", "_pull_bombay_high_court_recent_orders_judgments"): (
        1,
        _CORPUS_REASON,
    ),
    ("services/authority_sources.py", "_pull_telangana_high_court_judgments"): (
        2,
        _CORPUS_REASON,
    ),
    ("services/authority_sources.py", "_pull_karnataka_high_court_latest_judgments"): (
        2,
        _CORPUS_REASON,
    ),
    ("services/authority_sources.py", "_pull_madras_high_court_operational_orders"): (
        2,
        _CORPUS_REASON,
    ),
    ("services/case_tracking_providers.py", "_refresh_cases"): (
        1,
        "Provider refresh freshness: compares the provider's own requestedAt "
        "instant (sent in UTC) with the same UTC day for a cross-tenant batch. "
        "It is not a tenant date, and another zone here would misjudge a fresh "
        "paid refresh as stale and buy it again.",
    ),
    ("services/ip_nice_classes.py", "_server_date"): (
        1,
        "The WIPO Nice edition switch is one worldwide date, and the schema "
        "validators that read it run without a tenant. Pinned in "
        "tests/conftest.py; edition-switch tests override it.",
    ),
    ("services/notice_rules.py", "notice_today"): (
        1,
        "Not the server day: the latest civil day anywhere (UTC+14), used only "
        "as a lenient 'not in the future' bound; browsers apply the local day.",
    ),
}


def _is_clock_call(node: ast.AST) -> bool:
    """``datetime.now(...)``, ``utcnow()``, ``_now()``, ``datetime.today()``."""

    if not isinstance(node, ast.Call):
        return False
    func = node.func
    if isinstance(func, ast.Name):
        return func.id in {"utcnow", "_now", "_utcnow", "now"}
    if isinstance(func, ast.Attribute):
        return func.attr in {"now", "utcnow", "_now", "today"}
    return False


def _offences(source: str, filename: str) -> list[tuple[str, int, str]]:
    """(enclosing function, line, form) for every server-day read in code.

    Parsed, not grepped: comments and docstrings that name the forms are fine.
    """

    found: list[tuple[str, int, str]] = []

    def visit(node: ast.AST, function: str) -> None:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            function = node.name
        kind: str | None = None
        if isinstance(node, ast.Attribute):
            value = node.value
            if (
                node.attr == "today"
                and isinstance(value, ast.Name)
                and value.id.lstrip("_").lower() in {"date", "datetime", "dt"}
            ):
                kind = f"{value.id}.today"
            elif (
                node.attr == "current_date"
                and isinstance(value, ast.Name)
                and value.id == "func"
            ):
                kind = "func.current_date"
        elif (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "date"
            and not node.args
            and _is_clock_call(node.func.value)
        ):
            kind = "<clock>.date()"
        if kind is not None:
            found.append((function, node.lineno, kind))
        for child in ast.iter_child_nodes(node):
            visit(child, function)

    visit(ast.parse(source, filename=filename), "<module>")
    return found


def _scan() -> dict[tuple[str, str], list[tuple[int, str]]]:
    hits: dict[tuple[str, str], list[tuple[int, str]]] = {}
    for folder in SCANNED:
        for path in sorted((SOURCE_ROOT / folder).rglob("*.py")):
            relative = path.relative_to(SOURCE_ROOT).as_posix()
            for function, line, kind in _offences(path.read_text(encoding="utf-8"), relative):
                hits.setdefault((relative, function), []).append((line, kind))
    return hits


def test_no_server_calendar_day_outside_reviewed_exemptions() -> None:
    hits = _scan()
    offenders = [
        f"{relative}:{line} in {function}(): {kind}"
        for (relative, function), rows in sorted(hits.items())
        if (relative, function) not in EXEMPTIONS
        for line, kind in rows
    ]
    assert not offenders, (
        "Server-day reads found. Use services.tenant_time.company_today(company) "
        "(or company_id_today / tenant_today) so 'today' is the workspace's "
        "calendar day:\n  " + "\n  ".join(offenders)
    )


def test_exemptions_match_the_source_exactly() -> None:
    hits = _scan()
    drift = {
        key: (len(hits.get(key, [])), expected)
        for key, (expected, _reason) in EXEMPTIONS.items()
        if len(hits.get(key, [])) != expected
    }
    assert not drift, f"Exemption counts drifted (found, expected): {drift}"


def test_the_scanner_sees_every_server_day_form() -> None:
    sample = (
        "from datetime import UTC, date, datetime\n"
        "def f(session):\n"
        "    '''A docstring may say datetime.now(UTC).date().'''\n"
        "    a = date.today()\n"
        "    b = datetime.now(UTC).date()\n"
        "    c = utcnow().date()\n"
        "    d = _now().date()\n"
        "    e = func.current_date()\n"
        "    g = Field(default_factory=date.today)\n"
        "    from datetime import date as _date\n"
        "    h = _date.today()\n"
        "    i = datetime.today().date()\n"
        "    # date.today() in a comment is fine\n"
        "    ok = instant.astimezone(zone).date()\n"
        "    ok2 = row.created_at.date()\n"
        "    ok3 = company_today(context.company)\n"
    )
    kinds = Counter(kind for _function, _line, kind in _offences(sample, "sample.py"))
    assert kinds == Counter(
        {
            "date.today": 2,
            "_date.today": 1,
            "datetime.today": 1,
            "<clock>.date()": 4,
            "func.current_date": 1,
        }
    )
