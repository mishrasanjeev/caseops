"""The default-search rule on PostgreSQL: the vector read and the name read.

J05/M04, M15 (US-010, FT-020B, FT-020C). On SQLite a search never takes the
pgvector read or the indexed name read, so
``test_authority_default_search_20261209.py`` cannot show that either one
leaves out a short judgment or a copy in another language. These do, on
PostgreSQL with pgvector, through the same session class production uses.
"""
from __future__ import annotations

import json
from uuid import uuid4

import pytest
import sqlalchemy as sa
from sqlalchemy import select

from caseops_api.db.models import AuthorityDocument, AuthorityDocumentChunk
from caseops_api.db.session import CaseOpsSession, get_session_factory
from caseops_api.scripts import backfill_authority_language as backfill
from caseops_api.services import authorities
from caseops_api.services.embeddings import MockProvider
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_postgres_validation import _ensure_migrations  # noqa: F401

pytestmark = pytest.mark.postgres

ORDINARY = 12_000
MERITS = (
    "The offence of cheque dishonour under Section 138 is primarily compensatory. "
    "Once the cheque amount with interest and costs is paid, the court may close the "
    "proceedings and discharge the accused."
)
QUERY = "cheque dishonour compensatory Section 138"


def _judgment(
    session,  # noqa: ANN001 - a CaseOpsSession or an ordinary Session
    *,
    vector: list[float],
    chars: int = ORDINARY,
    language: str | None = None,
    title: str = "Meters and Instruments Private Limited v. Kanchan Mehta",
    source_reference: str | None = None,
) -> str:
    """Store a judgment with one embedded chunk and return its id."""
    document = AuthorityDocument(
        id=str(uuid4()), source="ecourts-sc", adapter_name="corpus-ingest",
        court_name="Supreme Court of India", forum_level="supreme_court",
        document_type="judgment", title=title,
        parties_json=json.dumps(["Meters and Instruments Private Limited", "Kanchan Mehta"]),
        canonical_key=str(uuid4()), summary=MERITS.split(". ")[0] + ".",
        document_text=MERITS, extracted_char_count=chars, language=language,
        source_reference=source_reference,
    )
    session.add(document)
    session.flush()
    chunk = AuthorityDocumentChunk(
        id=str(uuid4()), authority_document_id=document.id, chunk_index=0,
        content=MERITS, token_count=40,
    )
    session.add(chunk)
    session.flush()
    session.execute(
        sa.update(authorities._PG_AUTHORITY_CHUNKS)
        .where(authorities._PG_AUTHORITY_CHUNKS.c.id == chunk.id)
        .values(embedding_vector=sa.cast(
            sa.literal(json.dumps(vector)), authorities._PostgresVector(),
        ))
    )
    return document.id


def _near(rank: int) -> list[float]:
    """A unit vector a little further from the query the higher ``rank`` is."""
    import math

    angle = 0.1 * rank
    return [math.cos(angle), math.sin(angle)] + [0.0] * 1022


QUERY_VECTOR = [1.0] + [0.0] * 1023


def _seed_four(engine) -> dict[str, str]:  # noqa: ANN001
    """Nearest first: a short judgment, a Hindi copy, then two ordinary ones."""
    with CaseOpsSession(engine) as session:
        ids = {
            "short": _judgment(session, vector=_near(0), chars=1_200),
            "hindi": _judgment(session, vector=_near(1), language="hin"),
            "ordinary": _judgment(session, vector=_near(2), language="en"),
            "untagged": _judgment(session, vector=_near(3)),
        }
        session.commit()
    return ids


@pytest.mark.parametrize(
    ("include_short", "include_other_languages", "expected"),
    [
        (False, False, ["ordinary", "untagged"]),
        (True, False, ["short", "ordinary", "untagged"]),
        (False, True, ["hindi", "ordinary", "untagged"]),
        (True, True, ["short", "hindi", "ordinary", "untagged"]),
    ],
)
def test_the_vector_read_leaves_out_hidden_judgments(
    http_pg_engine, include_short: bool, include_other_languages: bool, expected: list[str]
) -> None:
    ids = _seed_four(http_pg_engine)
    with CaseOpsSession(http_pg_engine) as session:
        assert session.get_bind().dialect.name == "postgresql"
        hits = authorities._pg_prefilter_document_hits(
            session, query_vector=QUERY_VECTOR, forum_level=None, court_name=None,
            document_type=None, limit=10, include_short=include_short,
            include_other_languages=include_other_languages,
        )
        assert hits is not None
        assert [hit.document_id for hit in hits] == [ids[name] for name in expected]
        # Still a read the session can prove and release before a provider call.
        session.require_read_only_transaction()


@pytest.mark.parametrize(
    ("include_short", "include_other_languages", "expected"),
    [
        (False, False, {"ordinary", "untagged"}),
        (True, True, {"short", "hindi", "ordinary", "untagged"}),
    ],
)
def test_the_name_read_leaves_out_hidden_judgments(
    http_pg_engine, include_short: bool, include_other_languages: bool, expected: set[str]
) -> None:
    ids = _seed_four(http_pg_engine)
    with CaseOpsSession(http_pg_engine) as session:
        found = authorities._exact_name_match_document_ids(
            session, query="Kanchan Mehta", forum_level=None, court_name=None,
            document_type=None, limit=24, include_short=include_short,
            include_other_languages=include_other_languages,
        )
        assert set(found) == {ids[name] for name in expected}
        session.require_read_only_transaction()


def test_hidden_copies_do_not_use_up_the_ids_the_name_read_may_return(http_pg_engine) -> None:
    """Three copies in other languages share the name. With room for one id,
    the read must still return the judgment a lawyer can be shown."""
    with CaseOpsSession(http_pg_engine) as session:
        for tag in ("hin", "pun", "ben"):
            _judgment(session, vector=_near(1), language=tag)
        english = _judgment(session, vector=_near(2), language="en")
        session.commit()
    with CaseOpsSession(http_pg_engine) as session:
        found = authorities._exact_name_match_document_ids(
            session, query="Kanchan Mehta", forum_level=None, court_name=None,
            document_type=None, limit=1,
        )
    assert found == [english]


def test_a_research_search_over_http_returns_only_what_the_rule_allows(
    isolated_postgres_client,
) -> None:
    """The whole path on PostgreSQL: the name read, the vector read with the
    test embedder's own vector for the text, and the final read."""
    client = isolated_postgres_client
    token = str(bootstrap_company(client)["access_token"])
    vector = MockProvider(dimensions=1024).embed([MERITS]).vectors[0]
    with get_session_factory()() as session:
        ordinary = _judgment(session, vector=vector)
        short = _judgment(session, vector=vector, chars=1_200)
        hindi = _judgment(session, vector=vector, language="hin")
        session.commit()

    def search(**body) -> list[str]:
        response = client.post(
            "/api/authorities/search", headers=auth_headers(token),
            json={"query": QUERY, "limit": 20, **body},
        )
        assert response.status_code == 200, response.text
        return [result["authority_document_id"] for result in response.json()["results"]]

    assert search() == [ordinary]
    assert sorted(search(include_short=True)) == sorted([ordinary, short])
    assert sorted(search(language="any")) == sorted([ordinary, hindi])
    assert sorted(search(include_short=True, language="any")) == sorted(
        [ordinary, short, hindi]
    )


def test_the_backfill_tags_held_judgments_on_postgres(isolated_postgres_client) -> None:
    _ = isolated_postgres_client
    with get_session_factory()() as session:
        hindi = _judgment(session, vector=_near(1), source_reference="2024_2_231_238_HIN.pdf")
        english = _judgment(session, vector=_near(2), source_reference="S_2004_6_866_868_EN.pdf")
        high_court = _judgment(
            session, vector=_near(3), source_reference="DLHC010333202014_1_2014-03-12.pdf"
        )
        session.commit()
        before = dict(
            session.execute(select(AuthorityDocument.id, AuthorityDocument.updated_at)).all()
        )
        session.rollback()

    with get_session_factory()() as session:
        counts = backfill.backfill(session, apply=True, batch_size=2)

    assert dict(counts) == {"hin": 1, "en": 1, backfill.NO_TAG: 1}
    with get_session_factory()() as session:
        rows = session.execute(
            select(AuthorityDocument.id, AuthorityDocument.language, AuthorityDocument.updated_at)
        ).all()
    assert {row.id: row.language for row in rows} == {
        hindi: "hin", english: "en", high_court: None,
    }
    assert {row.id: row.updated_at for row in rows} == before
