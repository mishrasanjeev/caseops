"""HC-15 on PostgreSQL: the paths SQLite cannot prove.

- The title detector's SQL runs only on PostgreSQL (SQLite filters in Python),
  so its character class is proved here against the three scripts it lacked.
- The correction tool's row locks, its case-sensitive ``LIKE`` and its
  regular expression for file-name years behave differently, or not at all, on
  SQLite. The same scenarios as the SQLite module run here on a database of
  their own, so exact counts are not disturbed by other tests.
"""
from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from caseops_api.db.models import AuthorityDocument, utcnow
from caseops_api.db.session import get_session_factory
from caseops_api.scripts import corpus_housekeeping as housekeeping
from caseops_api.services import corpus_title_reextract
from caseops_api.services.corpus_title_reextract import find_placeholder_title_docs
from tests import test_corpus_housekeeping_20261209 as sqlite_module
from tests.test_corpus_non_latin_detector_20261209 import (
    BENGALI_TITLE,
    GUJARATI_TITLE,
    URDU_PRESENTATION_FORMS_TITLE,
    URDU_TITLE,
)
from tests.test_postgres_validation import _ensure_migrations  # noqa: F401

pytestmark = pytest.mark.postgres


@pytest.mark.parametrize(
    "scenario", sqlite_module.SCENARIOS, ids=lambda scenario: scenario.__name__
)
def test_housekeeping_on_postgres(isolated_postgres_client, tmp_path: Path, scenario) -> None:
    del isolated_postgres_client
    with get_session_factory()() as session:
        assert session.get_bind().dialect.name == "postgresql"
    scenario(sqlite_module.receipt_folder(tmp_path))


def test_the_sql_title_detector_flags_bengali_gujarati_and_urdu_on_postgres(
    isolated_postgres_client,
) -> None:
    del isolated_postgres_client
    titles = {
        "bengali": BENGALI_TITLE,
        "gujarati": GUJARATI_TITLE,
        "urdu": URDU_TITLE,
        "urdu-presentation-forms": URDU_PRESENTATION_FORMS_TITLE,
        # Latin letters with accents and a byte-order mark are not another script.
        "english": "Kesavananda Bharati v. State of Kerala",
        "latin-accents": "Nestlé India Limited v. Food Safety Authority",
        "byte-order-mark": "\ufeffKesavananda Bharati v. State of Kerala",
    }
    with get_session_factory()() as session:
        ids = {}
        for name, title in titles.items():
            row = AuthorityDocument(
                source="ecourts-sc",
                adapter_name="corpus-ingest",
                court_name="Supreme Court of India",
                forum_level="supreme_court",
                document_type="judgment",
                title=title,
                canonical_key=f"hc15-pg-detector-{name}",
                summary="Seeded for the detector test.",
                document_text="Seeded for the detector test.",
                ingested_at=utcnow(),
            )
            session.add(row)
            session.flush()
            ids[name] = row.id
        session.commit()
        flagged = {row[0] for row in find_placeholder_title_docs(session, limit=100)}
        # The SQL alone, without the Python predicate that re-checks its rows.
        selected_by_sql = {
            row.id
            for row in session.execute(
                corpus_title_reextract._DETECTOR_SQL,
                {"lim": 100, **corpus_title_reextract._DETECTOR_SQL_PARAMS},
            )
        }
    for name in ("bengali", "gujarati", "urdu", "urdu-presentation-forms"):
        assert ids[name] in selected_by_sql, name
        assert ids[name] in flagged, name
    for name in ("english", "latin-accents", "byte-order-mark"):
        assert ids[name] not in selected_by_sql, name
        assert ids[name] not in flagged, name


def test_like_is_case_sensitive_on_postgres_so_a_lower_case_name_is_left_alone(
    isolated_postgres_client, tmp_path: Path
) -> None:
    del isolated_postgres_client
    with get_session_factory()() as session:
        seeded = sqlite_module._seed_patna_rows(session, count=2)
        lower = sqlite_module._document(
            court_name=sqlite_module.PLACEHOLDER,
            source_reference="brhc010000012010_1_2010-09-01.pdf",
        )
        session.add(lower)
        session.commit()
        lower_id = lower.id
        code, printed = sqlite_module._run(
            session,
            housekeeping.ACTION_REFILE_PATNA,
            apply=True,
            receipt=sqlite_module.receipt_folder(tmp_path) / "refile.json",
        )
        assert code == housekeeping.EXIT_OK, printed
        assert "rows: 2 (bound 20)" in printed
        session.expire_all()
        courts = dict(
            session.execute(select(AuthorityDocument.id, AuthorityDocument.court_name)).all()
        )
    assert {courts[row_id] for row_id in seeded["refile"]} == {sqlite_module.PATNA}
    assert courts[lower_id] == sqlite_module.PLACEHOLDER


@pytest.mark.parametrize(
    ("action", "seed", "seeded_key", "expected_rows"),
    [
        pytest.param(
            housekeeping.ACTION_REFILE_PATNA,
            lambda session: sqlite_module._seed_patna_rows(session, count=3),
            "refile",
            3,
            id="refile-patna",
        ),
        pytest.param(
            housekeeping.ACTION_CLEAR_IMPOSSIBLE_DATES,
            sqlite_module._seed_date_rows,
            "cleared",
            2,
            id="clear-impossible-dates",
        ),
    ],
)
def test_an_apply_locks_the_rows_it_changes_and_a_dry_run_does_not(
    isolated_postgres_client, tmp_path: Path, action, seed, seeded_key, expected_rows
) -> None:
    del isolated_postgres_client
    lock_row = text("SELECT id FROM authority_documents WHERE id = :id FOR UPDATE NOWAIT")
    with get_session_factory()() as session:
        seeded = seed(session)
        engine = session.get_bind()

        # Control: planning a dry run leaves the row free for another connection.
        (plan,) = housekeeping.build_plans(session, [action], lock=False)
        assert sorted(plan.row_ids) == sorted(seeded[seeded_key])
        assert len(plan.row_ids) == expected_rows
        with engine.connect() as other:
            assert other.execute(lock_row, {"id": plan.row_ids[0]}).scalar_one() == plan.row_ids[0]
            other.rollback()
        session.rollback()

        refused: list[str] = []

        def another_connection_cannot_lock(original, session, plan, changed_at):
            for row_id in plan.row_ids:
                with engine.connect() as other:
                    with pytest.raises(DBAPIError) as blocked:
                        other.execute(lock_row, {"id": row_id})
                    refused.append(blocked.value.orig.sqlstate)
                    other.rollback()
            original(session, plan, changed_at=changed_at)

        with sqlite_module._with_apply_plan(another_connection_cannot_lock):
            code, printed = sqlite_module._run(
                session,
                action,
                apply=True,
                receipt=sqlite_module.receipt_folder(tmp_path) / "locked.json",
            )
        assert code == housekeeping.EXIT_OK, printed
        # lock_not_available for every planned row, before any of them changed.
        assert refused == ["55P03"] * expected_rows
