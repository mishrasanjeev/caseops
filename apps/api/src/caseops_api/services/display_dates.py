"""Centralized DD-MM-YYYY display date formatting for PDFs, emails, and exports (BUG-044).

Database columns and JSON API payloads continue to store and exchange ISO-8601
calendar dates (``YYYY-MM-DD``) and UTC timestamps so sorting, filtering, and
timezone math stay exact. All user-facing documents, PDFs, email notifications,
and human-readable exports format dates through this module as ``DD-MM-YYYY``.
"""

from __future__ import annotations

import re
from datetime import date, datetime

_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")


def format_display_date(value: date | datetime | str | None, *, fallback: str = "—") -> str:
    """Return ``DD-MM-YYYY`` for a date, datetime, or ISO date string."""

    if value is None:
        return fallback
    if isinstance(value, datetime):
        return value.strftime("%d-%m-%Y")
    if isinstance(value, date):
        return value.strftime("%d-%m-%Y")
    text = str(value).strip()
    if not text:
        return fallback
    match = _ISO_DATE_RE.match(text)
    if match:
        return f"{match.group(3)}-{match.group(2)}-{match.group(1)}"
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        return parsed.strftime("%d-%m-%Y")
    except ValueError:
        return text


def format_display_datetime(
    value: datetime | date | str | None,
    *,
    fallback: str = "—",
    include_time: bool = True,
) -> str:
    """Return ``DD-MM-YYYY HH:MM`` (or ``DD-MM-YYYY`` for bare dates)."""

    if value is None:
        return fallback
    if isinstance(value, datetime):
        return value.strftime("%d-%m-%Y %H:%M") if include_time else value.strftime("%d-%m-%Y")
    if isinstance(value, date):
        return value.strftime("%d-%m-%Y")
    text = str(value).strip()
    if not text:
        return fallback
    if _ISO_DATE_RE.match(text):
        return format_display_date(text, fallback=fallback)
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        return parsed.strftime("%d-%m-%Y %H:%M") if include_time else parsed.strftime("%d-%m-%Y")
    except ValueError:
        return text
