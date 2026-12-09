"""Housekeeping corrections for the shared judgment collection (plan step HC-15).

The count of production on 2026-12-07 (``docs/SALES_MEETING_PLAN_2026-12-07.md``,
section 4, finding 12) found three small groups of odd rows in
``authority_documents``. This tool corrects two of them, one named action
each, reports the third, and does nothing else:

``refile-patna``
    Rows stored under the court name "High Court of India" whose file name is
    Patna High Court's are moved to "Patna High Court". An ingest run that
    named no court stored them under that placeholder (expected: 20 rows).

``clear-impossible-dates``
    A stored decision date after 2100 is cleared (expected: 0 to 5 rows). It
    is cleared, not corrected: nothing on the row says which year was meant,
    and the ingest already prefers an empty date to an invented one
    (``corpus_ingest._guess_decision_date``). The source's file name is the
    row's identity for de-duplication and is never changed; file names that
    carry a year after 2100 are listed for the operator and left as they are.

Test rows are listed and never changed. The rows named "Synthetic QA Court"
are written on purpose at every release by the production QA seed
(``scripts/bootstrap_ip_production_qa.py``) and a required production check
reads them, so this tool has no action that removes them; what happens to
them is an owner decision (EH-CORPUS-QA-01).

Usage::

    # Dry run of both actions, with the report on test rows. Nothing is changed.
    python -m caseops_api.scripts.corpus_housekeeping

    # Apply one action. A receipt with the old and new values is written
    # before the change is committed.
    python -m caseops_api.scripts.corpus_housekeeping \\
        --action refile-patna --apply --receipt hc15-refile-patna.json

Rows are selected by exact predicates, and each action refuses when it would
touch more rows than its stated bound, so a wrong predicate cannot reach the
collection at large. A refusal in any selected action applies nothing at all.
Exit codes: 0 done (or nothing to do), 3 refused, 4 committed but the receipt
could not be renamed from ``<receipt>.pending``.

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
# The change is committed but its record could not be given its final name.
EXIT_RECORD_NOT_RENAMED = 4

ACTION_REFILE_PATNA = "refile-patna"
ACTION_CLEAR_IMPOSSIBLE_DATES = "clear-impossible-dates"
ACTIONS: tuple[str, ...] = (ACTION_REFILE_PATNA, ACTION_CLEAR_IMPOSSIBLE_DATES)

# What production held on 2026-12-07. An action that would change more rows
# than this stops instead: the predicate, or the collection, is not what this
# tool was written for.
MAX_REFILE_ROWS = 20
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

# --- test rows (reported, never changed) -----------------------------------
# Written by ``scripts/bootstrap_ip_production_qa.py`` (the release's own
# production QA seed); ``tests/test_authority_document_writers_20261209.py``
# fails if that writer stops using these two values.
TEST_COURT_NAME = "Synthetic QA Court"
SYNTHETIC_QA_STATUS = "synthetic_qa"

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


def _stamp(value: datetime | None) -> str | None:
    """A stored timestamp as UTC text; SQLite hands back naive UTC values."""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat()


def _is_postgres(session: Session) -> bool:
    bind = session.get_bind()
    return bind is not None and bind.dialect.name == "postgresql"


def _bound_refusal(plan: ActionPlan, found: int) -> None:
    if found > plan.bound:
        plan.refusals.append(
            f"more than {plan.bound} rows match (the bound for this action); "
            "nothing is changed. Find out why before going further."
        )


def _party_names(parties_json: str | None) -> list[str]:
    """Party names as the title-chunk backfill reads them from ``parties_json``."""
    if not parties_json:
        return []
    try:
        parsed = json.loads(parties_json)
    except (TypeError, ValueError):
        return []
    names: list[str] = []
    if isinstance(parsed, list):
        names.extend(item for item in parsed if isinstance(item, str))
    elif isinstance(parsed, dict):
        for value in parsed.values():
            if isinstance(value, str):
                names.append(value)
            elif isinstance(value, list):
                names.extend(item for item in value if isinstance(item, str))
    return [name.strip() for name in names if name.strip()]


def _header_values_by_document(
    session: Session, document_ids: Sequence[str]
) -> dict[str, set[str]]:
    """Every value a generated title header of each judgment can carry as a line."""
    rows = session.execute(
        select(
            AuthorityDocument.id,
            AuthorityDocument.title,
            AuthorityDocument.case_reference,
            AuthorityDocument.neutral_citation,
            AuthorityDocument.court_name,
            AuthorityDocument.bench_name,
            AuthorityDocument.decision_date,
            AuthorityDocument.parties_json,
        ).where(AuthorityDocument.id.in_(list(document_ids)))
    ).all()
    values: dict[str, set[str]] = {}
    for row in rows:
        candidates = [
            row.title,
            row.case_reference,
            row.neutral_citation,
            row.court_name,
            row.bench_name,
            _iso(row.decision_date),
            *_party_names(row.parties_json),
        ]
        values[row.id] = {value.strip() for value in candidates if value and value.strip()}
    return values


def _stale_title_chunks(
    session: Session, old_line_by_document: dict[str, str]
) -> tuple[list[dict], int]:
    """Generated title headers that carry a value about to change, and how many
    look-alikes were left in place.

    The details pass can give a chunk of the judgment's own text the same
    ``metadata`` role, and a cover page can carry the court's name on a line of
    its own, so neither the role nor a matching line proves a chunk is a
    generated header. Both writers of a title chunk (the ingest and the
    title-chunk backfill) build it as one stored value per line: title, case
    reference, citation, court, bench, date, party names. A chunk is removed
    only when the old value is one of its lines AND every one of its lines is
    such a stored value of its own judgment. Anything else that names the old
    value on a line is counted and left alone. The title-chunk backfill skips a
    judgment that still has a ``metadata`` chunk, so a stale header would never
    be rebuilt; the removed text is kept in the receipt.
    """
    if not old_line_by_document:
        return [], 0
    header_values = _header_values_by_document(session, list(old_line_by_document))
    chunks = session.execute(
        select(
            AuthorityDocumentChunk.id,
            AuthorityDocumentChunk.authority_document_id,
            AuthorityDocumentChunk.chunk_index,
            AuthorityDocumentChunk.content,
        )
        .where(
            AuthorityDocumentChunk.authority_document_id.in_(list(old_line_by_document)),
            AuthorityDocumentChunk.chunk_role == "metadata",
        )
        .order_by(AuthorityDocumentChunk.authority_document_id, AuthorityDocumentChunk.id)
    ).all()
    stale: list[dict] = []
    left_in_place = 0
    for chunk in chunks:
        content = chunk.content or ""
        lines = {line.strip() for line in content.splitlines() if line.strip()}
        if old_line_by_document[chunk.authority_document_id] not in lines:
            continue
        if not lines <= header_values.get(chunk.authority_document_id, set()):
            # Text of the judgment, or a header built from values the row no
            # longer holds: not proved to be a generated header.
            left_in_place += 1
            continue
        stale.append(
            {
                "id": chunk.id,
                "authority_document_id": chunk.authority_document_id,
                "chunk_index": chunk.chunk_index,
                "content": content,
                "content_sha256": hashlib.sha256(content.encode("utf-8")).hexdigest(),
            }
        )
    return stale, left_in_place


def _title_chunk_notes(what: str, removed: int, left_in_place: int) -> list[str]:
    return [
        f"generated title chunks with {what} on a line of its own, removed "
        f"(text kept in the receipt): {removed}",
        f"other chunks with {what} on a line of its own, not proved to be "
        f"generated title chunks, left in place: {left_in_place}",
    ]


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
            AuthorityDocument.updated_at,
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
                "updated_at_before": _stamp(row.updated_at),
            }
        )
    left_alone = stored_under_placeholder - len(plan.rows)
    plan.notes.append(
        f'other rows stored as "{UNFILED_HC_COURT_NAME}", left alone: {left_alone}'
    )
    # A title chunk repeats the court name in its text and in its vector.
    plan.removed_chunks, left_in_place = _stale_title_chunks(
        session, {row_id: UNFILED_HC_COURT_NAME for row_id in plan.row_ids}
    )
    plan.notes.extend(
        _title_chunk_notes("the old court name", len(plan.removed_chunks), left_in_place)
    )
    return plan


def report_test_rows(session: Session) -> list[str]:
    """Lines about test rows in the collection. Read-only; nothing here is an action."""
    marked = session.execute(
        select(AuthorityDocument.court_name, func.count())
        .where(AuthorityDocument.authority_status == SYNTHETIC_QA_STATUS)
        .group_by(AuthorityDocument.court_name)
        .order_by(AuthorityDocument.court_name)
    ).all()
    unmarked = session.scalar(
        select(func.count())
        .select_from(AuthorityDocument)
        .where(
            AuthorityDocument.court_name == TEST_COURT_NAME,
            AuthorityDocument.authority_status.is_distinct_from(SYNTHETIC_QA_STATUS),
        )
    ) or 0
    total = sum(count for _court, count in marked)
    lines = [
        "[test-rows] listed, never changed (no action removes them)",
        f"  rows carrying the test marker authority_status = '{SYNTHETIC_QA_STATUS}': {total}",
    ]
    lines.extend(f"    {court}: {count}" for court, count in marked)
    lines.append(
        f'  rows stored as "{TEST_COURT_NAME}" without the marker: {unmarked}'
    )
    lines.append(
        "  The production QA seed writes these at every release and a required "
        "production check reads them (EH-CORPUS-QA-01)."
    )
    return lines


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
            AuthorityDocument.updated_at,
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
                "updated_at_before": _stamp(row.updated_at),
            }
        )
    # A title chunk built while the date was stored repeats it on its own line.
    plan.removed_chunks, left_in_place = _stale_title_chunks(
        session, {row["id"]: row["decision_date_before"] for row in plan.rows}
    )
    plan.notes.extend(
        _title_chunk_notes("the cleared date", len(plan.removed_chunks), left_in_place)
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
    ACTION_CLEAR_IMPOSSIBLE_DATES: plan_clear_impossible_dates,
}


def build_plans(
    session: Session, actions: Iterable[str], *, lock: bool = False
) -> list[ActionPlan]:
    plans = [_PLANNERS[action](session, lock=lock) for action in actions]
    # A row can be in both actions; its title chunk is then removed once, by
    # the first action that claims it.
    claimed: set[str] = set()
    for plan in plans:
        plan.removed_chunks = [
            chunk for chunk in plan.removed_chunks if chunk["id"] not in claimed
        ]
        claimed.update(chunk["id"] for chunk in plan.removed_chunks)
    return plans


def _expect(changed: int, expected: int, what: str) -> None:
    if changed != expected:
        raise HousekeepingRefused(
            f"{what}: {changed} rows changed where {expected} were planned. "
            "Nothing is committed."
        )


def apply_plan(session: Session, plan: ActionPlan, *, changed_at: datetime) -> None:
    """Make one plan's changes in the caller's transaction. Never commits.

    ``changed_at`` becomes each changed row's ``updated_at`` and is recorded in
    the plan, so the receipt shows the row's old and new modification time.
    """
    if plan.refusals:
        raise HousekeepingRefused(f"{plan.action} was refused; it cannot be applied.")
    ids = plan.row_ids
    if not ids:
        return
    if plan.action == ACTION_REFILE_PATNA:
        result = session.execute(
            update(AuthorityDocument)
            .where(
                AuthorityDocument.id.in_(ids),
                AuthorityDocument.court_name == UNFILED_HC_COURT_NAME,
            )
            .values(court_name=patna_court_name(), updated_at=changed_at)
        )
    elif plan.action == ACTION_CLEAR_IMPOSSIBLE_DATES:
        result = session.execute(
            update(AuthorityDocument)
            .where(
                AuthorityDocument.id.in_(ids),
                AuthorityDocument.decision_date > LAST_POSSIBLE_DECISION_DATE,
            )
            .values(decision_date=None, updated_at=changed_at)
        )
    else:  # pragma: no cover - the action list is closed
        raise HousekeepingRefused(f"unknown action {plan.action!r}")
    _expect(result.rowcount, len(ids), plan.action)
    chunk_ids = [chunk["id"] for chunk in plan.removed_chunks]
    if chunk_ids:
        removed = session.execute(
            delete(AuthorityDocumentChunk).where(
                AuthorityDocumentChunk.id.in_(chunk_ids),
                AuthorityDocumentChunk.authority_document_id.in_(ids),
                AuthorityDocumentChunk.chunk_role == "metadata",
            )
        )
        _expect(removed.rowcount, len(chunk_ids), f"{plan.action} title chunks")
    for row in plan.rows:
        row["updated_at_after"] = _stamp(changed_at)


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
    return (
        f"    {row['id']}  {row['court_name']}  {row['source_reference']}  "
        f"{row['decision_date_before']} -> empty"
    )


def format_plans(
    plans: Sequence[ActionPlan],
    *,
    database: str,
    apply: bool,
    test_rows: Sequence[str] = (),
) -> str:
    mode = "APPLY" if apply else "DRY RUN, nothing is changed"
    lines = [f"Corpus housekeeping (HC-15): {mode}", f"Database: {database}", ""]
    for plan in plans:
        lines.append(f"[{plan.action}] {plan.summary}")
        lines.append(f"  rows: {len(plan.rows)} (bound {plan.bound})")
        lines.extend(_row_line(plan, row) for row in plan.rows)
        lines.extend(f"  {note}" for note in plan.notes)
        lines.extend(f"  REFUSED: {refusal}" for refusal in plan.refusals)
        lines.append("")
    if test_rows:
        lines.extend(test_rows)
        lines.append("")
    return "\n".join(lines)


def _receipt(plans: Sequence[ActionPlan], *, database: str, started_at: datetime) -> dict:
    return {
        "tool": "caseops_api.scripts.corpus_housekeeping",
        "plan_step": "HC-15",
        "database": database,
        "started_at": started_at.isoformat(),
        "note": (
            "Written before the commit under the name <receipt>.pending and renamed "
            "to <receipt> only after the commit was confirmed. A file still named "
            ".pending records an intended change whose commit must be checked."
        ),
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
    pending: Path | None = None
    if apply:
        if receipt_path is None:
            raise ValueError("--apply needs --receipt")
        pending = receipt_path.with_name(f"{receipt_path.name}.pending")
        if not receipt_path.parent.is_dir():
            out.write(f"REFUSED: the receipt folder {receipt_path.parent} does not exist.\n")
            return EXIT_REFUSED
        for existing in (receipt_path, pending):
            if existing.exists():
                # Either file may be the only record of an earlier change.
                out.write(f"REFUSED: the receipt file {existing} already exists.\n")
                return EXIT_REFUSED
    try:
        plans = build_plans(session, actions, lock=apply)
    except HousekeepingRefused as exc:
        session.rollback()
        out.write(f"REFUSED: {exc}\n")
        return EXIT_REFUSED
    # The report belongs to the dry run; an apply holds row locks and skips it.
    test_rows = () if apply else report_test_rows(session)
    out.write(format_plans(plans, database=database, apply=apply, test_rows=test_rows))
    if any(plan.refusals for plan in plans):
        session.rollback()
        out.write("Refused. Nothing was changed.\n")
        return EXIT_REFUSED
    if not apply:
        session.rollback()
        out.write("Dry run complete. Nothing was changed.\n")
        return EXIT_OK
    assert receipt_path is not None and pending is not None
    if not any(plan.rows for plan in plans):
        session.rollback()
        out.write("Nothing to change. No receipt was written.\n")
        return EXIT_OK
    # The record is written in full before the commit and renamed after it.
    # From the moment the commit is sent it is never deleted: a commit that
    # raised may still have reached the database.
    pending_is_ours = False
    commit_sent = False
    committed = False
    refusal: HousekeepingRefused | None = None
    # Taken after the rows are locked, so it is never earlier than a row's
    # current modification time.
    changed_at = datetime.now(UTC)
    try:
        for plan in plans:
            apply_plan(session, plan, changed_at=changed_at)
        session.flush()
        body = json.dumps(
            _receipt(plans, database=database, started_at=started_at),
            indent=2,
            sort_keys=True,
            ensure_ascii=False,
        ).encode("utf-8")
        with open(pending, "xb") as handle:
            pending_is_ours = True
            handle.write(body)
            handle.flush()
            os.fsync(handle.fileno())
        commit_sent = True
        session.commit()
        committed = True
    except HousekeepingRefused as exc:
        # Raised only while the changes are being made, before any commit.
        refusal = exc
    finally:
        # Runs for every way out, an interrupt included; whatever was raised
        # (other than a refusal) continues after it.
        if commit_sent and not committed:
            out.write(
                "The commit was sent and did not confirm. The change may or may not "
                f"be in the database. Its record is kept at {pending}; run the "
                "checks of the runbook (section 6.3) before doing anything else.\n"
            )
        elif not committed:
            session.rollback()
            if pending_is_ours:
                pending.unlink(missing_ok=True)
    if refusal is not None:
        out.write(f"REFUSED: {refusal}\n")
        return EXIT_REFUSED
    try:
        os.replace(pending, receipt_path)
    except OSError as exc:
        out.write(
            f"Committed. The record could not be renamed ({exc}); it is at {pending}. "
            "Keep that file with the release sign-off.\n"
        )
        return EXIT_RECORD_NOT_RENAMED
    changed = sum(len(plan.rows) for plan in plans)
    out.write(
        f"Applied. Rows changed: {changed}.\n"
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
        help="Action to plan or apply; repeat for more than one. Default: both, dry run only.",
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
