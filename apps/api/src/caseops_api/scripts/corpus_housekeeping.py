"""Housekeeping corrections for the shared judgment collection (plan step HC-15).

The count of production on 2026-12-07 (``docs/SALES_MEETING_PLAN_2026-12-07.md``,
section 4, finding 12) found three small groups of wrong rows in
``authority_documents``. This tool corrects them, one named action each, and
does nothing else:

``refile-patna``
    Rows stored under the court name "High Court of India" whose file name is
    Patna High Court's are moved to "Patna High Court". An ingest run that
    named no court stored them under that placeholder (expected: 20 rows).

``remove-test-rows``
    Rows stored under "Synthetic QA Court" that carry the test marker are
    removed with their chunks (expected: 3 rows). The action refuses while any
    other record still points at one of them.

``clear-impossible-dates``
    A stored decision date after 2100 is cleared (expected: 0 to 5 rows). It
    is cleared, not corrected: nothing on the row says which year was meant,
    and the ingest already prefers an empty date to an invented one
    (``corpus_ingest._guess_decision_date``). The source's file name is the
    row's identity for de-duplication and is never changed; file names that
    carry a year after 2100 are listed for the operator and left as they are.

Usage::

    # Dry run of all three actions. Nothing is changed.
    python -m caseops_api.scripts.corpus_housekeeping

    # Apply one action. A receipt with the old and new values is written
    # before the change is committed.
    python -m caseops_api.scripts.corpus_housekeeping \\
        --action refile-patna --apply --receipt hc15-refile-patna.json

Rows are selected by exact predicates, and each action refuses when it would
touch more rows than its stated bound, so a wrong predicate cannot reach the
collection at large. A refusal in any selected action applies nothing at all.
Exit codes: 0 done (or nothing to do), 3 refused.

Runbook: ``docs/runbooks/corpus-ingest.md``, section 6.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path
from typing import TextIO

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.orm import Session

from caseops_api.db.models import AuthorityDocument, AuthorityDocumentChunk
from caseops_api.db.session import get_session_factory
from caseops_api.services.corpus_ingest import HC_COURT_CATALOG

EXIT_OK = 0
EXIT_REFUSED = 3

ACTION_REFILE_PATNA = "refile-patna"
ACTION_REMOVE_TEST_ROWS = "remove-test-rows"
ACTION_CLEAR_IMPOSSIBLE_DATES = "clear-impossible-dates"
ACTIONS: tuple[str, ...] = (
    ACTION_REFILE_PATNA,
    ACTION_REMOVE_TEST_ROWS,
    ACTION_CLEAR_IMPOSSIBLE_DATES,
)

# What production held on 2026-12-07. An action that would change more rows
# than this stops instead: the predicate, or the collection, is not what this
# tool was written for.
MAX_REFILE_ROWS = 20
MAX_TEST_ROWS = 3
MAX_DATE_ROWS = 5

# --- refile-patna ----------------------------------------------------------
# ``corpus_ingest._court_display_name("hc")``: what an ingest run stores when
# no court was named for it.
UNFILED_HC_COURT_NAME = "High Court of India"
HC_BULK_SOURCE = "ecourts-hc"
HC_BULK_ADAPTER = "corpus-ingest"
PATNA_CATALOG_KEY = "patna"
# Checked against the source's own listing on 2026-12-09: the folder
# ``data/pdf/year=2010/court=10_8/bench=patnahcucisdb94/`` holds files named
# ``BRHC010000012010_1_2010-09-01.pdf`` (the first 1,000 all start BRHC01),
# and ``court=10_8`` is the first court folder of a year, which is why a run
# with no court named took Patna's files.
PATNA_SOURCE_FOLDER = "10_8"
PATNA_FILE_PREFIX = "BRHC01"
_PATNA_FILE_NAME_RE = re.compile(r"BRHC01\d{10}_\d+_\d{4}-\d{2}-\d{2}\.pdf")

# --- remove-test-rows ------------------------------------------------------
# Written by ``scripts/bootstrap_ip_production_qa.py`` (the release's own
# production QA seed); ``tests/test_authority_document_writers_20261209.py``
# fails if that writer stops using these two values.
TEST_COURT_NAME = "Synthetic QA Court"
SYNTHETIC_QA_STATUS = "synthetic_qa"
# A row's own content, removed with it. Every other table that points at a
# judgment is another record's evidence and blocks the removal.
_OWN_CONTENT_TABLES = frozenset({"authority_document_chunks"})

# --- clear-impossible-dates ------------------------------------------------
LAST_POSSIBLE_DECISION_DATE = date(2100, 12, 31)
_FILE_NAME_DATE_RE = re.compile(r"_(\d{4})-\d{2}-\d{2}\.pdf$", re.IGNORECASE)
_FILE_NAME_YEAR_FROM_2100_SQL = r"_(2[1-9]|[3-9][0-9])[0-9]{2}-[0-9]{2}-[0-9]{2}[.]pdf$"
_REPORT_ROW_LIMIT = 25


@dataclass
class ActionPlan:
    """What one action would do. Built read-only; applied by :func:`apply_plan`."""

    action: str
    bound: int
    summary: str
    rows: list[dict] = field(default_factory=list)
    removed_chunks: list[dict] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    refusals: list[str] = field(default_factory=list)

    @property
    def row_ids(self) -> list[str]:
        return [row["id"] for row in self.rows]


class HousekeepingRefused(RuntimeError):
    """The database no longer matches the plan; nothing may be committed."""


def patna_court_name() -> str:
    """The stored name for Patna, from the ingest catalogue, or a refusal."""
    entry = HC_COURT_CATALOG.get(PATNA_CATALOG_KEY)
    if entry is None or entry.get("code") != PATNA_SOURCE_FOLDER:
        raise HousekeepingRefused(
            "HC_COURT_CATALOG no longer gives Patna the source folder "
            f"{PATNA_SOURCE_FOLDER}; check the file prefix against the source again "
            "before refiling."
        )
    return entry["display"]


def _iso(value: date | None) -> str | None:
    return value.isoformat() if value is not None else None


def _is_postgres(session: Session) -> bool:
    bind = session.get_bind()
    return bind is not None and bind.dialect.name == "postgresql"


def _bound_refusal(plan: ActionPlan, found: int) -> None:
    if found > plan.bound:
        plan.refusals.append(
            f"more than {plan.bound} rows match (the bound for this action); "
            "nothing is changed. Find out why before going further."
        )


def plan_refile_patna(session: Session, *, lock: bool = False) -> ActionPlan:
    target = patna_court_name()
    plan = ActionPlan(
        action=ACTION_REFILE_PATNA,
        bound=MAX_REFILE_ROWS,
        summary=f'"{UNFILED_HC_COURT_NAME}" rows with a Patna file name -> "{target}"',
    )
    stored_under_placeholder = session.scalar(
        select(func.count())
        .select_from(AuthorityDocument)
        .where(AuthorityDocument.court_name == UNFILED_HC_COURT_NAME)
    ) or 0
    statement = (
        select(
            AuthorityDocument.id,
            AuthorityDocument.source_reference,
            AuthorityDocument.decision_date,
            AuthorityDocument.title,
        )
        .where(
            AuthorityDocument.court_name == UNFILED_HC_COURT_NAME,
            AuthorityDocument.source == HC_BULK_SOURCE,
            AuthorityDocument.adapter_name == HC_BULK_ADAPTER,
            AuthorityDocument.source_reference.like(f"{PATNA_FILE_PREFIX}%"),
        )
        .order_by(AuthorityDocument.id)
        .limit(MAX_REFILE_ROWS + 1)
    )
    if lock:
        statement = statement.with_for_update()
    candidates = session.execute(statement).all()
    _bound_refusal(plan, len(candidates))
    for row in candidates[:MAX_REFILE_ROWS]:
        file_name = row.source_reference or ""
        # LIKE ignores case on SQLite; the full pattern decides on every engine.
        if not _PATNA_FILE_NAME_RE.fullmatch(file_name):
            plan.refusals.append(
                f"row {row.id} has an unexpected file name {file_name!r}; "
                "it is not refiled and nothing is changed."
            )
            continue
        plan.rows.append(
            {
                "id": row.id,
                "source_reference": file_name,
                "decision_date": _iso(row.decision_date),
                "title": row.title,
                "court_name_before": UNFILED_HC_COURT_NAME,
                "court_name_after": target,
            }
        )
    left_alone = stored_under_placeholder - len(plan.rows)
    plan.notes.append(
        f'other rows stored as "{UNFILED_HC_COURT_NAME}", left alone: {left_alone}'
    )
    if plan.rows:
        # A title chunk repeats the court name in its text and in its vector.
        chunks = session.execute(
            select(
                AuthorityDocumentChunk.id,
                AuthorityDocumentChunk.authority_document_id,
                AuthorityDocumentChunk.chunk_index,
            )
            .where(
                AuthorityDocumentChunk.authority_document_id.in_(plan.row_ids),
                AuthorityDocumentChunk.chunk_role == "metadata",
                AuthorityDocumentChunk.content.contains(UNFILED_HC_COURT_NAME, autoescape=True),
            )
            .order_by(AuthorityDocumentChunk.authority_document_id, AuthorityDocumentChunk.id)
        ).all()
        plan.removed_chunks = [
            {
                "id": chunk.id,
                "authority_document_id": chunk.authority_document_id,
                "chunk_index": chunk.chunk_index,
            }
            for chunk in chunks
        ]
    plan.notes.append(
        "title chunks that carry the old court name, removed so the next "
        f"title-chunk backfill rebuilds them: {len(plan.removed_chunks)}"
    )
    return plan


def _references_to(session: Session, document_ids: Sequence[str]) -> list[tuple[str, int]]:
    """Rows in other tables that point at these judgments, by ``table.column``."""
    found: list[tuple[str, int]] = []
    if not document_ids:
        return found
    target = AuthorityDocument.__table__
    for table in sorted(AuthorityDocument.metadata.tables.values(), key=lambda t: t.name):
        if table.name in _OWN_CONTENT_TABLES:
            continue
        for foreign_key in sorted(table.foreign_keys, key=lambda fk: fk.parent.name):
            if foreign_key.column.table is not target or foreign_key.column.name != "id":
                continue
            column = foreign_key.parent
            count = session.scalar(
                select(func.count()).select_from(table).where(column.in_(document_ids))
            ) or 0
            if count:
                found.append((f"{table.name}.{column.name}", count))
    return found


def plan_remove_test_rows(session: Session, *, lock: bool = False) -> ActionPlan:
    plan = ActionPlan(
        action=ACTION_REMOVE_TEST_ROWS,
        bound=MAX_TEST_ROWS,
        summary=f'remove "{TEST_COURT_NAME}" test rows and their chunks',
    )
    statement = (
        select(
            AuthorityDocument.id,
            AuthorityDocument.title,
            AuthorityDocument.canonical_key,
            AuthorityDocument.source,
            AuthorityDocument.adapter_name,
            AuthorityDocument.authority_status,
        )
        .where(AuthorityDocument.court_name == TEST_COURT_NAME)
        .order_by(AuthorityDocument.id)
        .limit(MAX_TEST_ROWS + 1)
    )
    if lock:
        statement = statement.with_for_update()
    candidates = session.execute(statement).all()
    _bound_refusal(plan, len(candidates))
    for row in candidates[:MAX_TEST_ROWS]:
        if row.authority_status != SYNTHETIC_QA_STATUS:
            plan.refusals.append(
                f"row {row.id} is stored under \"{TEST_COURT_NAME}\" without the "
                f"test marker (authority_status={row.authority_status!r}); "
                "nothing is removed."
            )
            continue
        plan.rows.append(
            {
                "id": row.id,
                "title": row.title,
                "canonical_key": row.canonical_key,
                "source": row.source,
                "adapter_name": row.adapter_name,
                "authority_status": row.authority_status,
                "court_name_before": TEST_COURT_NAME,
            }
        )
    if plan.rows:
        chunks = session.execute(
            select(
                AuthorityDocumentChunk.id,
                AuthorityDocumentChunk.authority_document_id,
                AuthorityDocumentChunk.chunk_index,
            )
            .where(AuthorityDocumentChunk.authority_document_id.in_(plan.row_ids))
            .order_by(AuthorityDocumentChunk.authority_document_id, AuthorityDocumentChunk.id)
        ).all()
        plan.removed_chunks = [
            {
                "id": chunk.id,
                "authority_document_id": chunk.authority_document_id,
                "chunk_index": chunk.chunk_index,
            }
            for chunk in chunks
        ]
        references = _references_to(session, plan.row_ids)
        if references:
            listed = ", ".join(f"{name} ({count})" for name, count in references)
            plan.refusals.append(
                "other records still point at these rows: "
                f"{listed}. Removing the rows would remove or blank those records, "
                "so nothing is removed. See the runbook: the release's production "
                "QA seed and its checks use these rows."
            )
    elsewhere = session.execute(
        select(AuthorityDocument.court_name, func.count())
        .where(
            AuthorityDocument.authority_status == SYNTHETIC_QA_STATUS,
            AuthorityDocument.court_name != TEST_COURT_NAME,
        )
        .group_by(AuthorityDocument.court_name)
        .order_by(AuthorityDocument.court_name)
    ).all()
    if elsewhere:
        listed = ", ".join(f"{court} {count}" for court, count in elsewhere)
        plan.notes.append(
            f"rows carrying the test marker under other court names, left alone: {listed}"
        )
    else:
        plan.notes.append("rows carrying the test marker under other court names: 0")
    return plan


def _file_names_with_a_year_after_2100(session: Session) -> list[dict]:
    columns = (
        AuthorityDocument.id,
        AuthorityDocument.court_name,
        AuthorityDocument.source_reference,
        AuthorityDocument.decision_date,
    )
    base = select(*columns).where(AuthorityDocument.source == HC_BULK_SOURCE)
    if _is_postgres(session):
        # The pattern narrows 740,000 file names to a handful inside the
        # database; the same Python check as on SQLite then decides.
        candidates = session.execute(
            base.where(text("authority_documents.source_reference ~* :year_from_2100"))
            .order_by(AuthorityDocument.id)
            .limit(_REPORT_ROW_LIMIT * 4),
            {"year_from_2100": _FILE_NAME_YEAR_FROM_2100_SQL},
        ).all()
    else:
        # SQLite has no regular expressions; the tables it serves are small.
        candidates = session.execute(base.order_by(AuthorityDocument.id)).all()
    rows = [
        row
        for row in candidates
        if (match := _FILE_NAME_DATE_RE.search(row.source_reference or ""))
        and int(match.group(1)) > LAST_POSSIBLE_DECISION_DATE.year
    ][: _REPORT_ROW_LIMIT + 1]
    return [
        {
            "id": row.id,
            "court_name": row.court_name,
            "source_reference": row.source_reference,
            "decision_date": _iso(row.decision_date),
        }
        for row in rows
    ]


def plan_clear_impossible_dates(session: Session, *, lock: bool = False) -> ActionPlan:
    plan = ActionPlan(
        action=ACTION_CLEAR_IMPOSSIBLE_DATES,
        bound=MAX_DATE_ROWS,
        summary=(
            "clear stored decision dates after "
            f"{LAST_POSSIBLE_DECISION_DATE.isoformat()}"
        ),
    )
    statement = (
        select(
            AuthorityDocument.id,
            AuthorityDocument.court_name,
            AuthorityDocument.source_reference,
            AuthorityDocument.decision_date,
            AuthorityDocument.title,
        )
        .where(AuthorityDocument.decision_date > LAST_POSSIBLE_DECISION_DATE)
        .order_by(AuthorityDocument.id)
        .limit(MAX_DATE_ROWS + 1)
    )
    if lock:
        statement = statement.with_for_update()
    candidates = session.execute(statement).all()
    _bound_refusal(plan, len(candidates))
    for row in candidates[:MAX_DATE_ROWS]:
        plan.rows.append(
            {
                "id": row.id,
                "court_name": row.court_name,
                "source_reference": row.source_reference,
                "title": row.title,
                "decision_date_before": _iso(row.decision_date),
                "decision_date_after": None,
            }
        )
    file_names = _file_names_with_a_year_after_2100(session)
    shown = file_names[:_REPORT_ROW_LIMIT]
    more = "+" if len(file_names) > _REPORT_ROW_LIMIT else ""
    without_date = sum(1 for item in shown if item["decision_date"] is None)
    plan.notes.append(
        "file names that carry a year after 2100 (the source's own names; "
        f"listed, never changed): {len(shown)}{more}, stored date empty in {without_date}"
    )
    for item in shown:
        plan.notes.append(
            f"  {item['id']}  {item['court_name']}  {item['source_reference']}  "
            f"stored date: {item['decision_date'] or 'empty'}"
        )
    return plan


_PLANNERS = {
    ACTION_REFILE_PATNA: plan_refile_patna,
    ACTION_REMOVE_TEST_ROWS: plan_remove_test_rows,
    ACTION_CLEAR_IMPOSSIBLE_DATES: plan_clear_impossible_dates,
}


def build_plans(
    session: Session, actions: Iterable[str], *, lock: bool = False
) -> list[ActionPlan]:
    return [_PLANNERS[action](session, lock=lock) for action in actions]


def _expect(changed: int, expected: int, what: str) -> None:
    if changed != expected:
        raise HousekeepingRefused(
            f"{what}: {changed} rows changed where {expected} were planned. "
            "Nothing is committed."
        )


def apply_plan(session: Session, plan: ActionPlan) -> None:
    """Make one plan's changes in the caller's transaction. Never commits."""
    if plan.refusals:
        raise HousekeepingRefused(f"{plan.action} was refused; it cannot be applied.")
    ids = plan.row_ids
    if not ids:
        return
    chunk_ids = [chunk["id"] for chunk in plan.removed_chunks]
    if plan.action == ACTION_REFILE_PATNA:
        result = session.execute(
            update(AuthorityDocument)
            .where(
                AuthorityDocument.id.in_(ids),
                AuthorityDocument.court_name == UNFILED_HC_COURT_NAME,
            )
            .values(court_name=patna_court_name())
        )
        _expect(result.rowcount, len(ids), plan.action)
        if chunk_ids:
            removed = session.execute(
                delete(AuthorityDocumentChunk).where(AuthorityDocumentChunk.id.in_(chunk_ids))
            )
            _expect(removed.rowcount, len(chunk_ids), f"{plan.action} title chunks")
    elif plan.action == ACTION_REMOVE_TEST_ROWS:
        if chunk_ids:
            removed = session.execute(
                delete(AuthorityDocumentChunk).where(
                    AuthorityDocumentChunk.authority_document_id.in_(ids)
                )
            )
            _expect(removed.rowcount, len(chunk_ids), f"{plan.action} chunks")
        result = session.execute(
            delete(AuthorityDocument).where(
                AuthorityDocument.id.in_(ids),
                AuthorityDocument.court_name == TEST_COURT_NAME,
                AuthorityDocument.authority_status == SYNTHETIC_QA_STATUS,
            )
        )
        _expect(result.rowcount, len(ids), plan.action)
    elif plan.action == ACTION_CLEAR_IMPOSSIBLE_DATES:
        result = session.execute(
            update(AuthorityDocument)
            .where(
                AuthorityDocument.id.in_(ids),
                AuthorityDocument.decision_date > LAST_POSSIBLE_DECISION_DATE,
            )
            .values(decision_date=None)
        )
        _expect(result.rowcount, len(ids), plan.action)
    else:  # pragma: no cover - the action list is closed
        raise HousekeepingRefused(f"unknown action {plan.action!r}")


def _database_label(session: Session) -> str:
    url = session.get_bind().url
    if url.host:
        port = f":{url.port}" if url.port else ""
        return f"{url.host}{port}/{url.database}"
    return Path(url.database or "").name or "(in memory)"


def _row_line(plan: ActionPlan, row: dict) -> str:
    title = " ".join((row.get("title") or "").split())[:70]
    if plan.action == ACTION_REFILE_PATNA:
        return (
            f"    {row['id']}  {row['source_reference']}  "
            f"date: {row['decision_date'] or 'empty'}  {title!r}"
        )
    if plan.action == ACTION_REMOVE_TEST_ROWS:
        return f"    {row['id']}  {row['canonical_key']}  {title!r}"
    return (
        f"    {row['id']}  {row['court_name']}  {row['source_reference']}  "
        f"{row['decision_date_before']} -> empty"
    )


def format_plans(plans: Sequence[ActionPlan], *, database: str, apply: bool) -> str:
    mode = "APPLY" if apply else "DRY RUN, nothing is changed"
    lines = [f"Corpus housekeeping (HC-15): {mode}", f"Database: {database}", ""]
    for plan in plans:
        lines.append(f"[{plan.action}] {plan.summary}")
        lines.append(f"  rows: {len(plan.rows)} (bound {plan.bound})")
        lines.extend(_row_line(plan, row) for row in plan.rows)
        if plan.action == ACTION_REMOVE_TEST_ROWS:
            lines.append(f"  chunks removed with them: {len(plan.removed_chunks)}")
        lines.extend(f"  {note}" for note in plan.notes)
        lines.extend(f"  REFUSED: {refusal}" for refusal in plan.refusals)
        lines.append("")
    return "\n".join(lines)


def _receipt(plans: Sequence[ActionPlan], *, database: str, started_at: datetime) -> dict:
    return {
        "tool": "caseops_api.scripts.corpus_housekeeping",
        "plan_step": "HC-15",
        "database": database,
        "started_at": started_at.isoformat(),
        "committed": True,
        "actions": [
            {
                "action": plan.action,
                "bound": plan.bound,
                "rows": plan.rows,
                "removed_chunks": plan.removed_chunks,
                "notes": plan.notes,
            }
            for plan in plans
        ],
    }


def run(
    session: Session,
    *,
    actions: Sequence[str],
    apply: bool = False,
    receipt_path: Path | None = None,
    out: TextIO | None = None,
) -> int:
    """Plan, print and, with ``apply``, change. Returns the process exit code."""
    out = out or sys.stdout
    started_at = datetime.now(UTC)
    database = _database_label(session)
    if apply:
        if receipt_path is None:
            raise ValueError("--apply needs --receipt")
        if receipt_path.exists():
            out.write(f"REFUSED: the receipt file {receipt_path} already exists.\n")
            return EXIT_REFUSED
    try:
        plans = build_plans(session, actions, lock=apply)
    except HousekeepingRefused as exc:
        session.rollback()
        out.write(f"REFUSED: {exc}\n")
        return EXIT_REFUSED
    out.write(format_plans(plans, database=database, apply=apply))
    if any(plan.refusals for plan in plans):
        session.rollback()
        out.write("Refused. Nothing was changed.\n")
        return EXIT_REFUSED
    if not apply:
        session.rollback()
        out.write("Dry run complete. Nothing was changed.\n")
        return EXIT_OK
    assert receipt_path is not None
    if not any(plan.rows for plan in plans):
        session.rollback()
        out.write("Nothing to change. No receipt was written.\n")
        return EXIT_OK
    # Written in full before the commit and renamed after it: a run that stops
    # in between leaves the record of a committed change under this name.
    pending = receipt_path.with_name(f"{receipt_path.name}.pending")
    try:
        for plan in plans:
            apply_plan(session, plan)
        session.flush()
        body = json.dumps(
            _receipt(plans, database=database, started_at=started_at),
            indent=2,
            sort_keys=True,
            ensure_ascii=False,
        ).encode("utf-8")
        with open(pending, "xb") as handle:
            handle.write(body)
            handle.flush()
            os.fsync(handle.fileno())
        session.commit()
    except HousekeepingRefused as exc:
        session.rollback()
        pending.unlink(missing_ok=True)
        out.write(f"REFUSED: {exc}\n")
        return EXIT_REFUSED
    except BaseException:
        session.rollback()
        pending.unlink(missing_ok=True)
        raise
    os.replace(pending, receipt_path)
    changed = sum(len(plan.rows) for plan in plans)
    out.write(
        f"Applied. Rows changed or removed: {changed}.\n"
        f"Receipt: {receipt_path} (sha256 {hashlib.sha256(body).hexdigest()})\n"
    )
    return EXIT_OK


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m caseops_api.scripts.corpus_housekeeping",
        description="HC-15 corrections for the shared judgment collection. Dry run by default.",
    )
    parser.add_argument(
        "--action",
        action="append",
        choices=ACTIONS,
        help="Action to plan or apply; repeat for more than one. Default: all, dry run only.",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Make the changes. Needs at least one --action and --receipt.",
    )
    parser.add_argument(
        "--receipt",
        type=Path,
        help="File to write the record of an applied change to. Must not exist yet.",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)
    if args.apply and not args.action:
        parser.error("--apply needs at least one --action; nothing is applied by default")
    if args.apply and args.receipt is None:
        parser.error("--apply needs --receipt <file>")
    actions = tuple(dict.fromkeys(args.action)) if args.action else ACTIONS
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            # Titles are in many scripts; a Windows console code page must not stop a run.
            reconfigure(errors="backslashreplace")
    with get_session_factory()() as session:
        return run(
            session,
            actions=actions,
            apply=args.apply,
            receipt_path=args.receipt,
        )


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
