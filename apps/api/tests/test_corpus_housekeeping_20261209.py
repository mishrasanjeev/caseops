"""HC-15: the audited correction tool for the shared judgment collection.

Each scenario seeds the rows production held on 2026-12-07 beside rows that
must not change, and compares every other row before and after. The scenario
functions are reused on PostgreSQL by
``test_corpus_housekeeping_postgres_20261209.py``.
"""
from __future__ import annotations

import hashlib
import io
import json
from datetime import UTC, date, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import select, update

from caseops_api.db.models import AuthorityDocument, AuthorityDocumentChunk, utcnow
from caseops_api.db.session import get_session_factory
from caseops_api.scripts import corpus_housekeeping as housekeeping
from caseops_api.scripts.backfill_title_chunks import _build_header_from_row
from caseops_api.scripts.bootstrap_ip_production_qa import (
    ensure_ip_production_qa,
    ensure_ip_production_qa_review_fixture,
)
from caseops_api.services.corpus_ingest import (
    HC_COURT_CATALOG,
    ParsedJudgment,
    _build_title_header,
)

PATNA = "Patna High Court"
PLACEHOLDER = "High Court of India"


def receipt_folder(tmp_path: Path) -> Path:
    """An empty folder of its own: the test database also lives under tmp_path."""
    folder = tmp_path / "receipts"
    folder.mkdir()
    return folder


def _document(**values) -> AuthorityDocument:
    defaults = {
        "source": "ecourts-hc",
        "adapter_name": "corpus-ingest",
        "court_name": "Delhi High Court",
        "forum_level": "high_court",
        "document_type": "judgment",
        "title": "Court No. - 66",
        "canonical_key": f"hc15-{uuid4().hex}",
        "summary": "Seeded for the housekeeping tests.",
        "document_text": "Seeded for the housekeeping tests.",
        "ingested_at": utcnow(),
    }
    return AuthorityDocument(**{**defaults, **values})


def _chunk(document: AuthorityDocument, index: int, content: str, role: str | None = None):
    return AuthorityDocumentChunk(
        authority_document_id=document.id,
        chunk_index=index,
        content=content,
        chunk_role=role,
    )


CASE_NAME = "Ram Kumar v. State of Bihar"
CASE_REFERENCE = "CRLA 12 / 2010"


def _ingest_header(row: AuthorityDocument) -> str:
    """The row's title chunk as the ingest writes it, from the row's own values."""
    header = _build_title_header(
        ParsedJudgment(
            title=row.title,
            court_name=row.court_name,
            forum_level=row.forum_level,
            document_type=row.document_type,
            decision_date=row.decision_date,
            case_reference=row.case_reference,
            canonical_key=row.canonical_key,
            source=row.source,
            adapter_name=row.adapter_name,
            source_reference=row.source_reference or "",
            summary=row.summary,
            document_text=row.document_text or "",
        )
    )
    assert row.court_name in header.splitlines()
    return header


def _backfill_header(row: AuthorityDocument) -> str:
    """The row's title chunk as the title-chunk backfill writes it."""
    header = _build_header_from_row(row)
    assert row.court_name in header.splitlines()
    return header


def _patna_file_name(serial: int, year: int = 2010) -> str:
    return f"BRHC01{serial:06d}{year}_1_{year}-0{1 + serial % 9}-1{serial % 9}.pdf"


def _snapshot(session) -> dict[str, tuple]:
    session.expire_all()
    rows = session.execute(
        select(
            AuthorityDocument.id,
            AuthorityDocument.court_name,
            AuthorityDocument.source_reference,
            AuthorityDocument.decision_date,
            AuthorityDocument.title,
            AuthorityDocument.authority_status,
            AuthorityDocument.updated_at,
        )
    ).all()
    return {row.id: tuple(row) for row in rows}


def _chunk_ids(session) -> set[str]:
    return set(session.scalars(select(AuthorityDocumentChunk.id)))


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _run(
    session,
    *actions: str,
    apply: bool = False,
    receipt: Path | None = None,
    out: io.StringIO | None = None,
):
    out = out or io.StringIO()
    code = housekeeping.run(
        session,
        actions=actions or housekeeping.ACTIONS,
        apply=apply,
        receipt_path=receipt,
        out=out,
    )
    return code, out.getvalue()


def _seed_patna_rows(session, count: int = 20) -> dict[str, list[str]]:
    """The 20 rows of 2026-04-17 and the neighbours a wrong predicate would hit."""
    refile = [
        _document(
            court_name=PLACEHOLDER,
            source_reference=_patna_file_name(serial, 2011 if serial == count else 2010),
            decision_date=date(2010, 5, 12),
        )
        for serial in range(1, count + 1)
    ]
    neighbours = [
        # Stored under the placeholder, but another court's file name.
        _document(court_name=PLACEHOLDER, source_reference="DLHC010000672024_1_2024-02-08.pdf"),
        # A Patna file name under the placeholder from another source.
        _document(
            court_name=PLACEHOLDER,
            source="manual-review",
            adapter_name="manual-review",
            source_reference=_patna_file_name(901),
        ),
        # Already filed correctly.
        _document(court_name=PATNA, source_reference=_patna_file_name(902)),
        _document(
            court_name="Delhi High Court", source_reference="DLHC010000682024_1_2024-02-09.pdf"
        ),
        _document(
            court_name="Supreme Court of India",
            source="ecourts-sc",
            forum_level="supreme_court",
            source_reference="2024_1_100_120_EN.pdf",
        ),
    ]
    # Five rows have a case name, as a row with a title chunk does; two of them
    # also have the details the title-chunk backfill builds its header from.
    for row in [*refile[:5], neighbours[0], neighbours[2]]:
        row.title, row.case_reference = CASE_NAME, CASE_REFERENCE
    for row, parties in zip(
        refile[3:5],
        (
            ["Ram Kumar", "State of Bihar"],
            {"appellant": "Ram Kumar", "respondents": ["State of Bihar"]},
        ),
        strict=False,
    ):
        row.parties_json = json.dumps(parties)
        row.neutral_citation = "2010:PHC:1234"
        row.bench_name = "Division Bench"
    session.add_all([*refile, *neighbours])
    session.flush()
    stale_title_chunks = [
        # Built by the two real writers of a title chunk, from the row itself.
        *[_chunk(row, 0, _ingest_header(row), "metadata") for row in refile[:3]],
        *[_chunk(row, 0, _backfill_header(row), "metadata") for row in refile[3:5]],
    ]
    cover_page = (
        f"IN THE\n{PLACEHOLDER}\nAT PATNA\nCRIMINAL APPELLATE JURISDICTION\n"
        "Ram Kumar ... Appellant"
    )
    kept_chunks = [
        # Body text is never touched, even when it names the placeholder.
        *[_chunk(row, 1, f"IN THE {PLACEHOLDER} at Patna. Heard counsel.") for row in refile[:5]],
        # The details pass can give a chunk of the judgment's own text the
        # ``metadata`` role. Naming the placeholder inside a sentence...
        *[
            _chunk(row, 2, f"Cover page.\nAppeal to the {PLACEHOLDER} at Patna.", "metadata")
            for row in refile[:2]
        ],
        # ...or on a line of its own, as a cover page does, it is still the
        # judgment's text and not a generated header.
        *[_chunk(row, 2, cover_page, "metadata") for row in refile[2:4]],
        # A header whose other lines the row no longer holds cannot be proved
        # to be generated, so it is left in place and counted.
        *[
            _chunk(row, 0, f"An earlier title v. Someone\n{PLACEHOLDER}\n2010-05-12", "metadata")
            for row in refile[6:7]
        ],
        # A title chunk that never named the placeholder stays.
        *[_chunk(row, 0, f"{CASE_NAME}\n{PATNA}\n2010-05-12", "metadata") for row in refile[5:6]],
        # Title chunks of rows that are not refiled stay, whatever they say.
        _chunk(neighbours[0], 0, _ingest_header(neighbours[0]), "metadata"),
        _chunk(neighbours[2], 0, _ingest_header(neighbours[2]), "metadata"),
    ]
    session.add_all([*stale_title_chunks, *kept_chunks])
    session.commit()
    return {
        "refile": [row.id for row in refile],
        "neighbours": [row.id for row in neighbours],
        "stale_title_chunks": [chunk.id for chunk in stale_title_chunks],
        "kept_chunks": [chunk.id for chunk in kept_chunks],
        # Chunks that name the placeholder on its own line and are not removed.
        "left_in_place": len(refile[2:4]) + len(refile[6:7]),
    }


def scenario_refile_patna(tmp_path: Path) -> None:
    receipt = tmp_path / "refile.json"
    with get_session_factory()() as session:
        seeded = _seed_patna_rows(session)
        before = _snapshot(session)
        chunks_before = _chunk_ids(session)

        code, printed = _run(session, housekeeping.ACTION_REFILE_PATNA)
        assert code == housekeeping.EXIT_OK
        assert "DRY RUN, nothing is changed" in printed
        assert "rows: 20 (bound 20)" in printed
        assert f'other rows stored as "{PLACEHOLDER}", left alone: 2' in printed
        assert "removed (text kept in the receipt): 5" in printed
        # Two cover pages and one header the row can no longer vouch for.
        assert seeded["left_in_place"] == 3
        assert "not proved to be generated title chunks, left in place: 3" in printed
        assert _snapshot(session) == before
        assert _chunk_ids(session) == chunks_before
        assert not receipt.exists()

        # A receipt that cannot be written is refused before any row is touched.
        code, printed = _run(
            session,
            housekeeping.ACTION_REFILE_PATNA,
            apply=True,
            receipt=tmp_path / "no-such-folder" / "refile.json",
        )
        assert code == housekeeping.EXIT_REFUSED and "does not exist" in printed
        assert _snapshot(session) == before

        code, printed = _run(
            session, housekeeping.ACTION_REFILE_PATNA, apply=True, receipt=receipt
        )
        assert code == housekeeping.EXIT_OK, printed
        after = _snapshot(session)
        record = json.loads(receipt.read_text(encoding="utf-8"))
        assert record["plan_step"] == "HC-15" and "committed" not in record
        (action,) = record["actions"]
        assert action["action"] == housekeeping.ACTION_REFILE_PATNA
        recorded = {row["id"]: row for row in action["rows"]}
        assert set(recorded) == set(seeded["refile"])
        for row_id in seeded["refile"]:
            assert after[row_id][1] == PATNA
            # Only the court name and the row's modification time changed, and
            # the receipt holds both values of each.
            assert after[row_id][2:6] == before[row_id][2:6]
            assert recorded[row_id]["court_name_before"] == PLACEHOLDER
            assert recorded[row_id]["court_name_after"] == PATNA
            assert datetime.fromisoformat(recorded[row_id]["updated_at_before"]) == _as_utc(
                before[row_id][6]
            )
            assert datetime.fromisoformat(recorded[row_id]["updated_at_after"]) == _as_utc(
                after[row_id][6]
            )
            assert after[row_id][6] != before[row_id][6]
        for row_id in seeded["neighbours"]:
            assert after[row_id] == before[row_id]
        assert set(after) == set(before)
        remaining = _chunk_ids(session)
        assert remaining == chunks_before - set(seeded["stale_title_chunks"])
        assert set(seeded["kept_chunks"]) <= remaining
        removed = {chunk["id"]: chunk for chunk in action["removed_chunks"]}
        assert set(removed) == set(seeded["stale_title_chunks"])
        for chunk in removed.values():
            # The removed text can be rebuilt from the receipt alone.
            assert PLACEHOLDER in chunk["content"].splitlines()
            assert chunk["content_sha256"] == hashlib.sha256(
                chunk["content"].encode("utf-8")
            ).hexdigest()

        # A second run finds nothing left, and an existing receipt is never overwritten.
        code, printed = _run(session, housekeeping.ACTION_REFILE_PATNA)
        assert code == housekeeping.EXIT_OK and "rows: 0 (bound 20)" in printed
        code, printed = _run(
            session, housekeeping.ACTION_REFILE_PATNA, apply=True, receipt=receipt
        )
        assert code == housekeeping.EXIT_REFUSED and "already exists" in printed
        # Applying when nothing matches changes nothing and leaves no receipt.
        again = tmp_path / "refile-again.json"
        code, printed = _run(
            session, housekeeping.ACTION_REFILE_PATNA, apply=True, receipt=again
        )
        assert code == housekeeping.EXIT_OK and "Nothing to change." in printed
        assert _snapshot(session) == after
        assert sorted(path.name for path in tmp_path.iterdir()) == ["refile.json"]


def scenario_refile_refuses_above_its_bound(tmp_path: Path) -> None:
    receipt = tmp_path / "refile.json"
    with get_session_factory()() as session:
        _seed_patna_rows(session, count=21)
        before = _snapshot(session)
        chunks_before = _chunk_ids(session)
        for apply in (False, True):
            code, printed = _run(
                session,
                housekeeping.ACTION_REFILE_PATNA,
                apply=apply,
                receipt=receipt if apply else None,
            )
            assert code == housekeeping.EXIT_REFUSED
            assert "REFUSED: more than 20 rows match" in printed
            assert "Nothing was changed." in printed
        assert _snapshot(session) == before
        assert _chunk_ids(session) == chunks_before
        assert not receipt.exists() and not list(tmp_path.iterdir())


def scenario_refile_refuses_an_unexpected_file_name(tmp_path: Path) -> None:
    with get_session_factory()() as session:
        seeded = _seed_patna_rows(session, count=3)
        odd = _document(court_name=PLACEHOLDER, source_reference="BRHC01-not-a-judgment.pdf")
        session.add(odd)
        session.commit()
        before = _snapshot(session)
        code, printed = _run(
            session,
            housekeeping.ACTION_REFILE_PATNA,
            apply=True,
            receipt=tmp_path / "refile.json",
        )
        assert code == housekeeping.EXIT_REFUSED
        assert f"row {odd.id} has an unexpected file name" in printed
        assert _snapshot(session) == before
        assert seeded["refile"] and not list(tmp_path.iterdir())


def _seed_test_rows_with_the_release_seed(session) -> list[str]:
    """The three rows, written by the writer that writes them in production."""
    tenant = ensure_ip_production_qa(
        session,
        company_name="CaseOps IP QA Housekeeping",
        company_slug=f"caseops-ip-qa-hc15-{uuid4().hex[:8]}",
        owner_full_name="CaseOps IP QA Bot",
        owner_email=f"ip-qa-hc15-{uuid4().hex[:8]}@caseops.ai",
        owner_password="ProductionQa2026!Safe",
    )
    ensure_ip_production_qa_review_fixture(
        session, company_id=tenant.company_id, membership_id=tenant.membership_id
    )
    return list(
        session.scalars(
            select(AuthorityDocument.id)
            .where(AuthorityDocument.court_name == housekeeping.TEST_COURT_NAME)
            .order_by(AuthorityDocument.id)
        )
    )


def scenario_test_rows_are_reported_and_never_changed(tmp_path: Path) -> None:
    receipt = tmp_path / "all.json"
    with get_session_factory()() as session:
        test_ids = _seed_test_rows_with_the_release_seed(session)
        assert len(test_ids) == 3
        extra = [
            # The seed's judge fixture files its test rows under real courts.
            _document(
                court_name="Delhi High Court",
                title="IPLF-060B production QA source proof - Delhi High Court",
                authority_status=housekeeping.SYNTHETIC_QA_STATUS,
            ),
            # A row a person filed under the test court's name.
            _document(court_name=housekeeping.TEST_COURT_NAME, title="Filed by hand"),
        ]
        session.add_all(extra)
        session.flush()
        test_chunk = AuthorityDocumentChunk(
            authority_document_id=test_ids[0], chunk_index=0, content="Synthetic QA."
        )
        session.add(test_chunk)
        session.commit()
        untouched = [*test_ids, *[row.id for row in extra]]
        # Real work for both actions, so the apply below is not an empty one.
        patna = _seed_patna_rows(session)
        dates = _seed_date_rows(session)
        before = _snapshot(session)

        code, printed = _run(session)
        assert code == housekeeping.EXIT_OK, printed
        assert "[test-rows] listed, never changed (no action removes them)" in printed
        assert "authority_status = 'synthetic_qa': 4" in printed
        assert "    Delhi High Court: 1" in printed
        assert f"    {housekeeping.TEST_COURT_NAME}: 3" in printed
        assert f'rows stored as "{housekeeping.TEST_COURT_NAME}" without the marker: 1' in printed
        assert _snapshot(session) == before

        code, printed = _run(session, *housekeeping.ACTIONS, apply=True, receipt=receipt)
        assert code == housekeeping.EXIT_OK, printed
        assert "Applied. Rows changed: 22." in printed
        after = _snapshot(session)
        assert {after[row_id][1] for row_id in patna["refile"]} == {PATNA}
        assert {after[row_id][3] for row_id in dates["cleared"]} == {None}
        # Every test row, marked or not, is exactly as it was, with its chunk.
        for row_id in untouched:
            assert after[row_id] == before[row_id]
        assert test_chunk.id in _chunk_ids(session)
        record = json.loads(receipt.read_text(encoding="utf-8"))
        changed = {row["id"] for action in record["actions"] for row in action["rows"]}
        assert changed == set(patna["refile"]) | set(dates["cleared"])


def _seed_date_rows(session, impossible: int = 2) -> dict[str, list[str]]:
    cleared = [
        _document(
            court_name="Madras High Court",
            source_reference=f"HCMD0100{serial:04d}2013_1_2103-02-1{serial}.pdf",
            decision_date=date(2103, 2, 10 + serial),
        )
        for serial in range(impossible)
    ]
    kept = [
        # Production on 2026-12-07: the year is in the file name, the stored date is empty.
        _document(
            court_name="Delhi High Court", source_reference="DLHC010012342019_1_2201-03-04.pdf"
        ),
        _document(
            court_name="Telangana High Court", source_reference="HBHC010045672009_1_2109-07-21.pdf"
        ),
        _document(
            court_name="Delhi High Court",
            source_reference="DLHC010000012024_1_2024-01-05.pdf",
            decision_date=date(2024, 1, 5),
        ),
        _document(court_name="Delhi High Court", decision_date=date(2100, 12, 31)),
        # The year 2100 itself is not "after 2100", in a stored date or a file name.
        _document(
            court_name="Delhi High Court", source_reference="DLHC010000022024_1_2100-06-01.pdf"
        ),
        _document(
            court_name="Supreme Court of India",
            source="ecourts-sc",
            forum_level="supreme_court",
            source_reference="2024_1_100_120_EN.pdf",
            decision_date=date(1950, 1, 26),
        ),
    ]
    for row in (cleared[0], kept[2]):
        row.title, row.case_reference = CASE_NAME, CASE_REFERENCE
    session.add_all([*cleared, *kept])
    session.flush()
    stale_title_chunks = [
        # A title chunk built while the impossible date was stored repeats it.
        _chunk(cleared[0], 0, _ingest_header(cleared[0]), "metadata")
    ]
    kept_chunks = [
        _chunk(cleared[0], 1, "Judgment delivered on 2103-02-10 as printed."),
        # The judgment's own text with the date on a line of its own, given the
        # ``metadata`` role by the details pass: not a generated header.
        *[
            _chunk(row, 2, "JUDGMENT\n2103-02-11\nDictated in open court.", "metadata")
            for row in cleared[1:2]
        ],
        _chunk(kept[2], 0, _ingest_header(kept[2]), "metadata"),
    ]
    session.add_all([*stale_title_chunks, *kept_chunks])
    session.commit()
    return {
        "cleared": [row.id for row in cleared],
        "kept": [row.id for row in kept],
        "stale_title_chunks": [chunk.id for chunk in stale_title_chunks],
        "kept_chunks": [chunk.id for chunk in kept_chunks],
    }


def scenario_clear_impossible_dates(tmp_path: Path) -> None:
    receipt = tmp_path / "dates.json"
    with get_session_factory()() as session:
        seeded = _seed_date_rows(session)
        before = _snapshot(session)
        chunks_before = _chunk_ids(session)

        code, printed = _run(session, housekeeping.ACTION_CLEAR_IMPOSSIBLE_DATES)
        assert code == housekeeping.EXIT_OK
        assert "rows: 2 (bound 5)" in printed
        assert "the cleared date on a line of its own, removed (text kept in the receipt): 1" in (
            printed
        )
        assert "not proved to be generated title chunks, left in place: 1" in printed
        # Four file names carry a year after 2100; two of them have no stored date.
        assert "listed, never changed): 4, stored date empty in 2" in printed
        assert "DLHC010012342019_1_2201-03-04.pdf  stored date: empty" in printed
        assert "DLHC010000012024_1_2024-01-05.pdf" not in printed
        assert "DLHC010000022024_1_2100-06-01.pdf" not in printed
        assert _snapshot(session) == before

        code, printed = _run(
            session, housekeeping.ACTION_CLEAR_IMPOSSIBLE_DATES, apply=True, receipt=receipt
        )
        assert code == housekeeping.EXIT_OK, printed
        after = _snapshot(session)
        for row_id in seeded["cleared"]:
            assert after[row_id][3] is None
            # The source's file name is the row's identity and is kept.
            assert after[row_id][2] == before[row_id][2]
            assert after[row_id][1] == before[row_id][1]
        for row_id in seeded["kept"]:
            assert after[row_id] == before[row_id]
        assert _chunk_ids(session) == chunks_before - set(seeded["stale_title_chunks"])
        (action,) = json.loads(receipt.read_text(encoding="utf-8"))["actions"]
        assert sorted(row["decision_date_before"] for row in action["rows"]) == [
            "2103-02-10",
            "2103-02-11",
        ]
        assert {row["decision_date_after"] for row in action["rows"]} == {None}
        assert [chunk["id"] for chunk in action["removed_chunks"]] == seeded["stale_title_chunks"]

        code, printed = _run(session, housekeeping.ACTION_CLEAR_IMPOSSIBLE_DATES)
        assert code == housekeeping.EXIT_OK and "rows: 0 (bound 5)" in printed
        assert "listed, never changed): 4, stored date empty in 4" in printed


def scenario_clear_dates_refuses_above_its_bound(tmp_path: Path) -> None:
    with get_session_factory()() as session:
        _seed_date_rows(session, impossible=6)
        before = _snapshot(session)
        code, printed = _run(
            session,
            housekeeping.ACTION_CLEAR_IMPOSSIBLE_DATES,
            apply=True,
            receipt=tmp_path / "dates.json",
        )
        assert code == housekeeping.EXIT_REFUSED
        assert "REFUSED: more than 5 rows match" in printed
        assert _snapshot(session) == before
        assert not list(tmp_path.iterdir())


def scenario_one_refusal_applies_nothing(tmp_path: Path) -> None:
    with get_session_factory()() as session:
        _seed_patna_rows(session)
        _seed_date_rows(session, impossible=6)
        before = _snapshot(session)
        chunks_before = _chunk_ids(session)
        code, printed = _run(
            session,
            housekeeping.ACTION_REFILE_PATNA,
            housekeeping.ACTION_CLEAR_IMPOSSIBLE_DATES,
            apply=True,
            receipt=tmp_path / "both.json",
        )
        assert code == housekeeping.EXIT_REFUSED
        assert "rows: 20 (bound 20)" in printed and "Nothing was changed." in printed
        assert _snapshot(session) == before
        assert _chunk_ids(session) == chunks_before
        assert not list(tmp_path.iterdir())


def _with_apply_plan(replacement):
    """Swap ``apply_plan`` for one scenario; scenarios run without fixtures."""
    original = housekeeping.apply_plan

    class _Swap:
        def __enter__(self):
            housekeeping.apply_plan = lambda session, plan, *, changed_at: replacement(
                original, session, plan, changed_at
            )

        def __exit__(self, *_exc):
            housekeeping.apply_plan = original

    return _Swap()


def scenario_a_failure_after_rows_changed_rolls_everything_back(tmp_path: Path) -> None:
    with get_session_factory()() as session:
        _seed_patna_rows(session)
        _seed_date_rows(session)
        before = _snapshot(session)
        chunks_before = _chunk_ids(session)
        applied: list[str] = []

        def fail_after_both(original, session, plan, changed_at):
            original(session, plan, changed_at=changed_at)
            applied.append(plan.action)
            if len(applied) == 2:
                raise RuntimeError("stopped after both actions had changed rows")

        with _with_apply_plan(fail_after_both), pytest.raises(RuntimeError):
            _run(session, *housekeeping.ACTIONS, apply=True, receipt=tmp_path / "both.json")
        # Both actions really ran their statements before the failure.
        assert applied == list(housekeeping.ACTIONS)
        assert _snapshot(session) == before
        assert _chunk_ids(session) == chunks_before
        assert not list(tmp_path.iterdir())


def scenario_a_row_changed_under_the_plan_refuses_everything(tmp_path: Path) -> None:
    with get_session_factory()() as session:
        seeded = _seed_patna_rows(session)
        _seed_date_rows(session)
        before = _snapshot(session)
        chunks_before = _chunk_ids(session)

        def change_one_row_first(original, session, plan, changed_at):
            if plan.action == housekeeping.ACTION_CLEAR_IMPOSSIBLE_DATES:
                # The first action has already changed its 20 rows by now.
                session.execute(
                    update(AuthorityDocument)
                    .where(AuthorityDocument.id == plan.row_ids[0])
                    .values(decision_date=date(2013, 2, 10))
                )
            original(session, plan, changed_at=changed_at)

        with _with_apply_plan(change_one_row_first):
            code, printed = _run(
                session, *housekeeping.ACTIONS, apply=True, receipt=tmp_path / "both.json"
            )
        assert code == housekeeping.EXIT_REFUSED
        assert "1 rows changed where 2 were planned" in printed
        after = _snapshot(session)
        assert after == before
        assert {after[row_id][1] for row_id in seeded["refile"]} == {PLACEHOLDER}
        assert _chunk_ids(session) == chunks_before
        assert not list(tmp_path.iterdir())


def scenario_an_unconfirmed_commit_keeps_its_record(tmp_path: Path) -> None:
    receipt = tmp_path / "refile.json"
    pending = tmp_path / "refile.json.pending"
    with get_session_factory()() as session:
        seeded = _seed_patna_rows(session)
        before = _snapshot(session)
        out = io.StringIO()
        real_commit = session.commit

        def commit_that_does_not_confirm():
            raise ConnectionError("the connection dropped while the commit was in flight")

        session.commit = commit_that_does_not_confirm
        try:
            with pytest.raises(ConnectionError):
                _run(
                    session,
                    housekeeping.ACTION_REFILE_PATNA,
                    apply=True,
                    receipt=receipt,
                    out=out,
                )
        finally:
            session.commit = real_commit
        assert "The commit was sent and did not confirm." in out.getvalue()
        # The only record of a change that may have been committed is kept.
        assert pending.exists() and not receipt.exists()
        record = json.loads(pending.read_text(encoding="utf-8"))
        assert {row["id"] for row in record["actions"][0]["rows"]} == set(seeded["refile"])
        session.rollback()
        assert _snapshot(session) == before

        # A later run never overwrites or deletes that record.
        kept = pending.read_bytes()
        code, printed = _run(
            session, housekeeping.ACTION_REFILE_PATNA, apply=True, receipt=receipt
        )
        assert code == housekeeping.EXIT_REFUSED and str(pending) in printed
        assert pending.read_bytes() == kept and not receipt.exists()
        assert _snapshot(session) == before


def scenario_a_row_in_both_actions_loses_its_title_chunk_once(tmp_path: Path) -> None:
    receipt = tmp_path / "both.json"
    with get_session_factory()() as session:
        row = _document(
            court_name=PLACEHOLDER,
            source_reference=_patna_file_name(7),
            decision_date=date(2103, 2, 10),
            title=CASE_NAME,
            case_reference=CASE_REFERENCE,
        )
        session.add(row)
        session.flush()
        # One header carries both values that are about to change.
        chunk = _chunk(row, 0, _ingest_header(row), "metadata")
        session.add(chunk)
        session.commit()
        row_id, chunk_id = row.id, chunk.id

        code, printed = _run(session, *housekeeping.ACTIONS, apply=True, receipt=receipt)
        assert code == housekeeping.EXIT_OK, printed
        after = _snapshot(session)
        assert after[row_id][1] == PATNA and after[row_id][3] is None
        assert chunk_id not in _chunk_ids(session)
        record = json.loads(receipt.read_text(encoding="utf-8"))
        removed = [
            chunk["id"] for action in record["actions"] for chunk in action["removed_chunks"]
        ]
        assert removed == [chunk_id]


def _with_os_function(name: str, replacement):
    """Swap one ``os`` function as the tool sees it, for one scenario."""
    original = getattr(housekeeping.os, name)

    class _Swap:
        def __enter__(self):
            setattr(housekeeping.os, name, replacement)

        def __exit__(self, *_exc):
            setattr(housekeeping.os, name, original)

    return _Swap()


def scenario_a_receipt_that_cannot_be_written_changes_nothing(tmp_path: Path) -> None:
    with get_session_factory()() as session:
        _seed_patna_rows(session)
        before = _snapshot(session)
        chunks_before = _chunk_ids(session)

        def disk_full(_descriptor):
            raise OSError("no space left on device")

        with _with_os_function("fsync", disk_full), pytest.raises(OSError):
            _run(
                session,
                housekeeping.ACTION_REFILE_PATNA,
                apply=True,
                receipt=tmp_path / "refile.json",
            )
        # The rows had been changed in the transaction; nothing was committed,
        # and the half-written record of this run is gone.
        assert _snapshot(session) == before
        assert _chunk_ids(session) == chunks_before
        assert not list(tmp_path.iterdir())


def scenario_a_rename_that_fails_after_the_commit_says_so(tmp_path: Path) -> None:
    receipt = tmp_path / "refile.json"
    pending = tmp_path / "refile.json.pending"
    with get_session_factory()() as session:
        seeded = _seed_patna_rows(session)

        def rename_refused(_source, _target):
            raise OSError("the file is in use")

        with _with_os_function("replace", rename_refused):
            code, printed = _run(
                session, housekeeping.ACTION_REFILE_PATNA, apply=True, receipt=receipt
            )
        assert code == housekeeping.EXIT_RECORD_NOT_RENAMED
        assert "Committed. The record could not be renamed" in printed
        assert str(pending) in printed
        after = _snapshot(session)
        assert {after[row_id][1] for row_id in seeded["refile"]} == {PATNA}
        assert pending.exists() and not receipt.exists()
        record = json.loads(pending.read_text(encoding="utf-8"))
        assert {row["id"] for row in record["actions"][0]["rows"]} == set(seeded["refile"])


SCENARIOS = [
    scenario_refile_patna,
    scenario_refile_refuses_above_its_bound,
    scenario_refile_refuses_an_unexpected_file_name,
    scenario_test_rows_are_reported_and_never_changed,
    scenario_clear_impossible_dates,
    scenario_clear_dates_refuses_above_its_bound,
    scenario_one_refusal_applies_nothing,
    scenario_a_failure_after_rows_changed_rolls_everything_back,
    scenario_a_row_changed_under_the_plan_refuses_everything,
    scenario_an_unconfirmed_commit_keeps_its_record,
    scenario_a_row_in_both_actions_loses_its_title_chunk_once,
    scenario_a_receipt_that_cannot_be_written_changes_nothing,
    scenario_a_rename_that_fails_after_the_commit_says_so,
]


@pytest.mark.parametrize("scenario", SCENARIOS, ids=lambda scenario: scenario.__name__)
def test_housekeeping_on_sqlite(client, tmp_path: Path, scenario) -> None:
    del client
    scenario(receipt_folder(tmp_path))


def test_the_stated_bounds_are_the_production_counts() -> None:
    assert (housekeeping.MAX_REFILE_ROWS, housekeeping.MAX_DATE_ROWS) == (20, 5)


def test_no_action_removes_a_judgment() -> None:
    # Test rows are an owner decision (EH-CORPUS-QA-01); the tool only reports them.
    assert housekeeping.ACTIONS == ("refile-patna", "clear-impossible-dates")
    assert not any("remove" in action or "delete" in action for action in housekeeping.ACTIONS)


def test_patna_is_read_from_the_ingest_catalogue(client, monkeypatch) -> None:
    del client
    # The file prefix was checked against this source folder; the pair is pinned.
    assert HC_COURT_CATALOG["patna"] == {"code": "10_8", "display": PATNA}
    assert housekeeping.patna_court_name() == PATNA
    assert housekeeping.PATNA_FILE_PREFIX == "BRHC01"

    monkeypatch.setitem(HC_COURT_CATALOG, "patna", {"code": "9_13", "display": PATNA})
    with get_session_factory()() as session:
        _seed_patna_rows(session, count=2)
        before = _snapshot(session)
        code, printed = _run(session, housekeeping.ACTION_REFILE_PATNA)
        assert code == housekeeping.EXIT_REFUSED
        assert "no longer gives Patna the source folder 10_8" in printed
        assert _snapshot(session) == before


def test_the_default_run_is_a_dry_run_of_every_action(client, capsys) -> None:
    del client
    with get_session_factory()() as session:
        _seed_patna_rows(session, count=2)
        _seed_date_rows(session)
        before = _snapshot(session)
    assert housekeeping.main([]) == housekeeping.EXIT_OK
    printed = capsys.readouterr().out
    assert "DRY RUN, nothing is changed" in printed
    for action in housekeeping.ACTIONS:
        assert f"[{action}]" in printed
    assert "[test-rows] listed, never changed" in printed
    with get_session_factory()() as session:
        assert _snapshot(session) == before


@pytest.mark.parametrize(
    "arguments",
    [
        pytest.param(["--apply"], id="no-action"),
        pytest.param(["--apply", "--receipt", "receipt.json"], id="receipt-without-action"),
        pytest.param(["--apply", "--action", "refile-patna"], id="no-receipt"),
        pytest.param(["--action", "remove-test-rows"], id="no-removal-action"),
        pytest.param(
            ["--action", "remove-test-rows", "--apply", "--receipt", "receipt.json"],
            id="no-removal-action-apply",
        ),
    ],
)
def test_apply_needs_a_named_action_and_a_receipt(client, capsys, arguments) -> None:
    del client
    with get_session_factory()() as session:
        _seed_patna_rows(session, count=2)
        before = _snapshot(session)
    with pytest.raises(SystemExit) as stopped:
        housekeeping.main(arguments)
    assert stopped.value.code == 2
    capsys.readouterr()
    with get_session_factory()() as session:
        assert _snapshot(session) == before


def test_the_command_line_applies_one_named_action(client, tmp_path: Path, capsys) -> None:
    del client
    receipt = receipt_folder(tmp_path) / "refile.json"
    with get_session_factory()() as session:
        seeded = _seed_patna_rows(session)
        dates = _seed_date_rows(session)
        before = _snapshot(session)
    code = housekeeping.main(
        ["--action", "refile-patna", "--apply", "--receipt", str(receipt)]
    )
    printed = capsys.readouterr().out
    assert code == housekeeping.EXIT_OK, printed
    assert "Applied. Rows changed: 20." in printed and "sha256" in printed
    with get_session_factory()() as session:
        after = _snapshot(session)
    assert {after[row_id][1] for row_id in seeded["refile"]} == {PATNA}
    # The action that was not named did not run.
    assert all(after[row_id] == before[row_id] for row_id in dates["cleared"])
    assert receipt.exists() and not receipt.with_name("refile.json.pending").exists()
