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


_SCRIPT_LANGUAGE_RANGES: tuple[tuple[tuple[tuple[int, int], ...], str], ...] = (
    (((0x0900, 0x097F),), "hin"),
    (((0x0A00, 0x0A7F),), "pun"),
    (((0x0980, 0x09FF),), "ben"),
    (((0x0B80, 0x0BFF),), "tam"),
    (((0x0A80, 0x0AFF),), "guj"),
    (((0x0D00, 0x0D7F),), "mal"),
    (((0x0C00, 0x0C7F),), "tel"),
    (((0x0C80, 0x0CFF),), "kan"),
    (((0x0B00, 0x0B7F),), "ori"),
    (
        ((0x0600, 0x06FF), (0x0750, 0x077F), (0xFB50, 0xFDFF), (0xFE70, 0xFEFF)),
        "urd",
    ),
)
_SCRIPT_DOMINANCE_THRESHOLD = 0.40


def detect_script_language(text_value: str | None) -> str | None:
    """Return a language tag when >40% of letters belong to one non-Latin Indic script."""
    if not text_value:
        return None
    total_letters = 0
    script_counts: Counter[str] = Counter()
    for ch in text_value:
        if not ch.isalpha():
            continue
        total_letters += 1
        cp = ord(ch)
        for ranges, lang in _SCRIPT_LANGUAGE_RANGES:
            if any(lo <= cp <= hi for lo, hi in ranges):
                script_counts[lang] += 1
                break
    if total_letters < 4 or not script_counts:
        return None
    top_lang, top_count = script_counts.most_common(1)[0]
    if (top_count / total_letters) > _SCRIPT_DOMINANCE_THRESHOLD:
        return top_lang
    return None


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


def _next_script_batch(
    session: Session, *, after_id: str, batch_size: int
) -> list[tuple[str, str | None, str | None, str | None]]:
    """Untagged rows with title/summary metadata for script detection fallback."""
    rows = session.execute(
        select(
            AuthorityDocument.id,
            AuthorityDocument.source_reference,
            AuthorityDocument.title,
            AuthorityDocument.summary,
        )
        .where(AuthorityDocument.language.is_(None))
        .where(AuthorityDocument.id > after_id)
        .order_by(AuthorityDocument.id)
        .limit(batch_size)
    ).all()
    return [
        (
            str(row.id),
            str(row.source_reference) if row.source_reference is not None else None,
            str(row.title) if row.title is not None else None,
            str(row.summary) if row.summary is not None else None,
        )
        for row in rows
    ]


def backfill(
    session: Session,
    *,
    apply: bool,
    batch_size: int = DEFAULT_BATCH_SIZE,
    detect_script: bool = False,
) -> Counter:
    """Tag every untagged judgment whose file name carries a known language.

    When ``detect_script`` is True, rows without a file-name tag also fall back
    to Unicode script inspection over ``title`` + ``summary`` (tagging only
    when >40% of letters belong to a single non-Latin Indic script).

    Returns the number of rows per language ("en", "hin", ...). Rows read and
    left alone are counted under ``NO_TAG``, or under ``"unrecognised tag
    <tag>"`` when the name has the dataset's shape but a tag this code does
    not know: those are reported so that a new language is added on purpose.
    """
    counts: Counter = Counter()
    after_id = ""
    while True:
        if detect_script:
            script_batch = _next_script_batch(session, after_id=after_id, batch_size=batch_size)
            if not script_batch:
                session.rollback()
                break
            after_id = script_batch[-1][0]
            updates = []
            for document_id, source_reference, title, summary in script_batch:
                tag = file_name_language_tag(source_reference)
                if tag is not None:
                    if tag not in KNOWN_LANGUAGE_TAGS:
                        counts[UNRECOGNISED_PREFIX + tag] += 1
                    else:
                        counts[tag] += 1
                        updates.append({"id": document_id, "language": tag})
                    continue
                detected = detect_script_language(f"{title or ''} {summary or ''}")
                if detected and detected in KNOWN_LANGUAGE_TAGS:
                    counts[detected] += 1
                    updates.append({"id": document_id, "language": detected})
                else:
                    counts[NO_TAG] += 1
        else:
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
    parser.add_argument(
        "--detect-script",
        action="store_true",
        help="Fallback to title/summary Unicode script detection for untagged rows.",
    )
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    args = parser.parse_args(list(argv) if argv is not None else None)
    if args.batch_size < 1:
        parser.error("--batch-size must be at least 1")
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    with get_session_factory()() as session:
        counts = backfill(
            session,
            apply=args.apply,
            batch_size=args.batch_size,
            detect_script=args.detect_script,
        )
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
