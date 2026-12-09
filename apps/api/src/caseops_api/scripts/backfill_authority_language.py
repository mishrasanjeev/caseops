"""CLI: record the language of the judgments already held.

``authority_documents.language`` is filled at ingest from the tag in the
source's file name (``..._HIN.pdf``). Judgments ingested before the column
existed have it empty. This fills them, from the same file name and by the
same rule (``services/authority_search_defaults.language_from_source_reference``),
so that a default search leaves the translated Supreme Court copies out.

It calls no model and no provider. It reads ``id`` and ``source_reference``
in batches by id, and writes only ``language`` on rows where it is empty and
the name carries a known tag. Each batch is its own short transaction, so a
search never waits on it. It does not touch ``updated_at``: a judgment's
content has not changed, and recency ordering must not move.

Usage::

    python -m caseops_api.scripts.backfill_authority_language            # report only
    python -m caseops_api.scripts.backfill_authority_language --apply    # write

Safe to run again: a row already tagged is not read as a candidate.
"""
from __future__ import annotations

import argparse
import logging
import sys
from collections import Counter
from collections.abc import Iterable

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from caseops_api.db.models import AuthorityDocument
from caseops_api.db.session import get_session_factory
from caseops_api.services.authority_search_defaults import (
    KNOWN_LANGUAGE_TAGS,
    file_name_language_tag,
)

logger = logging.getLogger("caseops.backfill_authority_language")

DEFAULT_BATCH_SIZE = 5000
NO_TAG = "no tag in the file name"
UNRECOGNISED_PREFIX = "unrecognised tag "

_SET_LANGUAGE = text(
    "UPDATE authority_documents SET language = :language "
    "WHERE id = :id AND language IS NULL"
)


def _next_batch(session: Session, *, after_id: str, batch_size: int) -> list[tuple[str, str]]:
    """Untagged rows with a stored source reference, in id order after ``after_id``."""
    rows = session.execute(
        select(AuthorityDocument.id, AuthorityDocument.source_reference)
        .where(AuthorityDocument.language.is_(None))
        .where(AuthorityDocument.source_reference.is_not(None))
        .where(AuthorityDocument.id > after_id)
        .order_by(AuthorityDocument.id)
        .limit(batch_size)
    ).all()
    return [(str(row.id), str(row.source_reference)) for row in rows]


def backfill(session: Session, *, apply: bool, batch_size: int = DEFAULT_BATCH_SIZE) -> Counter:
    """Tag every untagged judgment whose file name carries a known language.

    Returns the number of rows per language ("en", "hin", ...). Rows read and
    left alone are counted under ``NO_TAG``, or under ``"unrecognised tag
    <tag>"`` when the name has the dataset's shape but a tag this code does
    not know: those are reported so that a new language is added on purpose.
    """
    counts: Counter = Counter()
    after_id = ""
    while True:
        batch = _next_batch(session, after_id=after_id, batch_size=batch_size)
        if not batch:
            session.rollback()
            break
        after_id = batch[-1][0]
        updates = []
        for document_id, source_reference in batch:
            tag = file_name_language_tag(source_reference)
            if tag is None:
                counts[NO_TAG] += 1
            elif tag not in KNOWN_LANGUAGE_TAGS:
                counts[UNRECOGNISED_PREFIX + tag] += 1
            else:
                counts[tag] += 1
                updates.append({"id": document_id, "language": tag})
        if apply and updates:
            session.execute(_SET_LANGUAGE, updates)
            session.commit()
        else:
            session.rollback()
        logger.info("read through id %s: %d rows tagged so far", after_id, _tagged(counts))
    return counts


def _is_language(key: str) -> bool:
    return key != NO_TAG and not key.startswith(UNRECOGNISED_PREFIX)


def _tagged(counts: Counter) -> int:
    return sum(count for key, count in counts.items() if _is_language(key))


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="backfill_authority_language", description=__doc__)
    parser.add_argument(
        "--apply", action="store_true",
        help="Write the tags. Without it, the run only reports what it would write.",
    )
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    args = parser.parse_args(list(argv) if argv is not None else None)
    if args.batch_size < 1:
        parser.error("--batch-size must be at least 1")
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    with get_session_factory()() as session:
        counts = backfill(session, apply=args.apply, batch_size=args.batch_size)
    languages = {key: count for key, count in counts.items() if _is_language(key)}
    unrecognised = {
        key.removeprefix(UNRECOGNISED_PREFIX): count
        for key, count in counts.items()
        if key.startswith(UNRECOGNISED_PREFIX)
    }
    by_language = " ".join(f"{tag}={count}" for tag, count in sorted(languages.items()))
    line = (
        f"authority-language backfill: mode={'apply' if args.apply else 'report'} "
        f"tagged={sum(languages.values())} left_untagged={counts[NO_TAG]} "
        f"unrecognised={sum(unrecognised.values())} {by_language}"
    ).rstrip()
    sys.stdout.write(line + "\n")
    if unrecognised:
        listed = " ".join(f"{tag}={count}" for tag, count in sorted(unrecognised.items()))
        sys.stdout.write(
            "unrecognised tags, left untagged and still shown in a default search: "
            f"{listed}\n"
        )
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
