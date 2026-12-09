"""What a fixture that stands for an ordinary judgment must record.

A judgment search leaves out judgments and orders whose recorded length is
under 3,000 characters (``services/authority_search_defaults.py``, owner
decision D3 of 8 December 2026). Fixture judgments are a few sentences long.
A fixture that stands for an ordinary, reasoned judgment therefore records an
ordinary length; one that stands for a short order says so in its own test.
"""
from __future__ import annotations

from caseops_api.services.authority_search_defaults import SHORT_JUDGMENT_CHARS

# What ingest records for a judgment of ordinary length.
ORDINARY_JUDGMENT_CHARS = 12_000

# Prose with no party, court, statute, section or citation in it, for the
# fixtures whose length is measured from their text by the code under test.
_PRINTING_NOTE = (
    "Typeset pagination mirrors the bound volume; marginal folio marks repeat verbatim. "
)


def as_ordinary_judgment_text(text: str) -> str:
    """``text`` followed by enough neutral prose to be an ordinary length."""
    repeats = SHORT_JUDGMENT_CHARS // len(_PRINTING_NOTE) + 1
    return f"{text}\n\n{_PRINTING_NOTE * repeats}".rstrip()
