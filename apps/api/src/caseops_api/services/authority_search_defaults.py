"""What a judgment search leaves out unless the caller asks for it.

Owner decision D3 of ``docs/SALES_MEETING_PLAN_2026-12-07.md`` (8 December
2026): judgments under 3,000 extracted characters, and copies of a judgment
in a language other than English, are kept in the collection and are not
returned by a default search. Nothing is removed.

This module is the one definition of both rules. ``search_authority_catalog``
applies it in each of its reads, so the Research search and every feature
that grounds a model on judgments retrieved through that function share it;
the quality probe samples by it; ingest and the backfill record the language
with it.

It is a rule about searching. Opening a judgment by its id does not use it,
and neither do the checks that look a citation up inside a draft or a
hearing pack: a hidden judgment still opens and still verifies. A citation
typed into the Research search is a search and follows the rule. Lists that
are not built by ``search_authority_catalog`` (court and judge profiles,
judgment alerts, the bench context given to drafting) do not use it either.
"""
from __future__ import annotations

import re
from typing import Any

from sqlalchemy import ColumnElement, or_

__all__ = [
    "ENGLISH",
    "JUDGMENT_DOCUMENT_TYPES",
    "KNOWN_LANGUAGE_TAGS",
    "LANGUAGE_LABELS",
    "SHORT_JUDGMENT_CHARS",
    "default_search_clauses",
    "file_name_language_tag",
    "language_from_source_reference",
]

# Plan step HC-13 leaves judgments under the same length out of the repair
# of held judgments, measured on the same column.
SHORT_JUDGMENT_CHARS = 3000

# The length rule is about judgments and orders. A notice, a practice
# direction or a statute is short by nature and is never hidden for it.
JUDGMENT_DOCUMENT_TYPES = ("judgment", "order")

ENGLISH = "en"

# The tags the Supreme Court judgments dataset used in production on
# 7 December 2026: English and seventeen other languages. A tag outside this
# set is not recorded: an unrelated code in the same position ("WP", "IB")
# must not hide a judgment, and a new language is added here on purpose.
KNOWN_LANGUAGE_TAGS = frozenset(
    {
        "en", "hin", "pun", "ben", "tam", "guj", "mal", "mar", "tel",
        "ori", "kan", "asm", "urd", "nep", "san", "kok", "kha", "gar",
    }
)

LANGUAGE_LABELS: dict[str, str] = {
    "any": "All languages",
    "en": "English",
    "hin": "Hindi",
    "mar": "Marathi",
    "guj": "Gujarati",
    "tam": "Tamil",
    "tel": "Telugu",
    "kan": "Kannada",
    "ben": "Bengali",
    "pun": "Punjabi",
    "mal": "Malayalam",
    "ori": "Odia",
    "asm": "Assamese",
    "urd": "Urdu",
    "nep": "Nepali",
    "san": "Sanskrit",
    "kok": "Konkani",
    "kha": "Khasi",
    "gar": "Garo",
}

# The dataset names a file
# ``<year>_<volume>_<first page>_<last page>_<LANGUAGE>.pdf``, sometimes with
# a leading ``S_``. Every Supreme Court row held on 7 December 2026 had this
# shape. High Court file names end in a date and carry no language tag. The
# four numbers are required so that an unrelated name ending in ``_ABC.pdf``
# is not read as a language.
_LANGUAGE_FILE_NAME_RE = re.compile(
    r"(?:^|[/\\_])[0-9]{4}_[0-9]+_[0-9]+_[0-9]+_([A-Za-z]{2,4})\.pdf$",
    re.IGNORECASE,
)


def file_name_language_tag(source_reference: str | None) -> str | None:
    """The tag in the language position of a dataset file name, lower-cased,
    whether or not it is a language this module knows."""
    if not source_reference:
        return None
    match = _LANGUAGE_FILE_NAME_RE.search(source_reference)
    return match.group(1).lower() if match else None


def language_from_source_reference(source_reference: str | None) -> str | None:
    """The language the source tagged the file with, or ``None``.

    ``None`` means "not recorded", not "English": the name carries no tag, or
    a tag that is not a known language. Such a judgment is not hidden by the
    language rule.
    """
    tag = file_name_language_tag(source_reference)
    return tag if tag in KNOWN_LANGUAGE_TAGS else None


def default_search_clauses(
    document: Any,
    *,
    include_short: bool = False,
    include_other_languages: bool = False,
    language_filter: str | None = None,
) -> list[ColumnElement[bool]]:
    """SQL conditions a judgment must meet to be returned by a search.

    ``document`` is anything that exposes the ``authority_documents`` columns
    by name: the ORM class, or the ``.c`` of a table alias.

    A recorded length of zero means the length was never measured (a row
    written before the column was filled, or a source that keeps no text).
    Such a row is not known to be short and is not hidden.
    """
    clauses: list[ColumnElement[bool]] = []
    takedown_col = getattr(document, "takedown_status", None)
    if takedown_col is not None:
        clauses.append(takedown_col == "active")
    sensitivity_col = getattr(document, "sensitivity_status", None)
    if sensitivity_col is not None:
        clauses.append(sensitivity_col == "public")
    if not include_short:
        clauses.append(
            or_(
                document.document_type.not_in(JUDGMENT_DOCUMENT_TYPES),
                document.extracted_char_count <= 0,
                document.extracted_char_count >= SHORT_JUDGMENT_CHARS,
            )
        )
    normalized_lang = (language_filter or "").strip().lower() or None
    if normalized_lang == "any":
        pass
    elif normalized_lang == ENGLISH:
        clauses.append(or_(document.language.is_(None), document.language == ENGLISH))
    elif normalized_lang is not None and normalized_lang in KNOWN_LANGUAGE_TAGS:
        clauses.append(document.language == normalized_lang)
    elif not include_other_languages:
        clauses.append(or_(document.language.is_(None), document.language == ENGLISH))
    return clauses
