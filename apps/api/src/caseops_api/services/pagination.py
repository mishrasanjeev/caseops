"""Opaque keyset-cursor encoder for stable list pagination.

Keyset > offset at scale: offsets shift when rows are inserted between
pages and grow expensive once a table has millions of rows. A keyset
cursor points at the *last row on the previous page* and the query
fetches everything strictly after it on the sort key.

The cursor is base64-urlsafe JSON of ``{"u": updated_at_iso, "i": id}``.
Kept opaque so we can change the shape (say, to include a court code
later) without breaking callers.
"""
from __future__ import annotations

import base64
import binascii
import json
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import and_, or_
from sqlalchemy.sql.elements import ColumnElement

DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 200


@dataclass(frozen=True)
class Cursor:
    updated_at: datetime
    id: str

    def encode(self) -> str:
        payload = {"u": self.updated_at.isoformat(), "i": self.id}
        raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def encode_cursor(updated_at: datetime, row_id: str) -> str:
    return Cursor(updated_at=updated_at, id=row_id).encode()


def decode_cursor(value: str | None) -> Cursor | None:
    if not value:
        return None
    try:
        pad = "=" * (-len(value) % 4)
        raw = base64.urlsafe_b64decode(value + pad)
        payload = json.loads(raw.decode("utf-8"))
        updated_at = datetime.fromisoformat(payload["u"])
        row_id = str(payload["i"])
        return Cursor(updated_at=updated_at, id=row_id)
    except (ValueError, TypeError, KeyError):
        # Caller handles None as "ignore invalid cursor, start from top".
        return None


def encode_keyset_payload(payload: dict[str, Any]) -> str:
    """Encode an opaque keyset-pagination payload as unpadded base64url JSON."""
    raw = json.dumps(
        payload,
        separators=(",", ":"),
        sort_keys=True,
        ensure_ascii=False,
    ).encode("utf-8")
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def decode_keyset_payload(
    value: str,
    *,
    detail: str = "Invalid pagination cursor.",
) -> dict[str, Any]:
    """Strictly decode a base64url JSON cursor payload or raise HTTP 422."""
    if not isinstance(value, str) or not value or any(ch.isspace() for ch in value):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    try:
        pad = "=" * (-len(value) % 4)
        raw = base64.b64decode(
            (value + pad).encode("ascii"),
            altchars=b"-_",
            validate=True,
        )
        payload = json.loads(raw.decode("utf-8"))
    except (
        UnicodeEncodeError,
        UnicodeDecodeError,
        binascii.Error,
        json.JSONDecodeError,
        ValueError,
        TypeError,
    ) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=detail,
        ) from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    return payload


def decode_timestamp_cursor(
    value: str,
    *,
    detail: str = "Invalid pagination cursor.",
) -> Cursor:
    """Strictly decode an ``encode_cursor(ts, id)`` token or raise HTTP 422."""
    payload = decode_keyset_payload(value, detail=detail)
    if set(payload.keys()) != {"u", "i"}:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    raw_ts = payload.get("u")
    raw_id = payload.get("i")
    if type(raw_ts) is not str or not raw_ts or type(raw_id) is not str or not raw_id:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    try:
        parsed_ts = datetime.fromisoformat(raw_ts)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=detail,
        ) from exc
    return Cursor(updated_at=parsed_ts, id=raw_id)


def validate_cursor_offset_exclusivity(
    *,
    cursor: str | None,
    offset: int,
    detail: str = "Specify either cursor or offset, not both.",
) -> None:
    """Reject requests that combine a keyset cursor with a non-zero offset."""
    if cursor is not None and offset > 0:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)


def keyset_desc_desc(col1: Any, col2: Any, val1: Any, val2: Any) -> ColumnElement[bool]:
    """SQL predicate strictly after ``(val1, val2)`` under ``(col1 DESC, col2 DESC)``."""
    return or_(
        col1 < val1,
        and_(col1 == val1, col2 < val2),
    )


def keyset_desc_asc(col1: Any, col2: Any, val1: Any, val2: Any) -> ColumnElement[bool]:
    """SQL predicate strictly after ``(val1, val2)`` under ``(col1 DESC, col2 ASC)``."""
    return or_(
        col1 < val1,
        and_(col1 == val1, col2 > val2),
    )


def keyset_3_asc(
    col1: Any,
    col2: Any,
    col3: Any,
    val1: Any,
    val2: Any,
    val3: Any,
) -> ColumnElement[bool]:
    """SQL predicate after ``(val1, val2, val3)`` under ``(col1 ASC, col2 ASC, col3 ASC)``."""
    return or_(
        col1 > val1,
        and_(col1 == val1, col2 > val2),
        and_(col1 == val1, col2 == val2, col3 > val3),
    )


def keyset_3_desc(
    col1: Any,
    col2: Any,
    col3: Any,
    val1: Any,
    val2: Any,
    val3: Any,
) -> ColumnElement[bool]:
    """SQL predicate after ``(val1, val2, val3)`` under ``(col1 DESC, col2 DESC, col3 DESC)``."""
    return or_(
        col1 < val1,
        and_(col1 == val1, col2 < val2),
        and_(col1 == val1, col2 == val2, col3 < val3),
    )


def keyset_desc_asc_asc(
    col1: Any,
    col2: Any,
    col3: Any,
    val1: Any,
    val2: Any,
    val3: Any,
) -> ColumnElement[bool]:
    """SQL predicate after ``(val1, val2, val3)`` under ``(col1 DESC, col2 ASC, col3 ASC)``."""
    return or_(
        col1 < val1,
        and_(col1 == val1, col2 > val2),
        and_(col1 == val1, col2 == val2, col3 > val3),
    )


def clamp_limit(value: int | None) -> int:
    if value is None or value <= 0:
        return DEFAULT_PAGE_SIZE
    return min(value, MAX_PAGE_SIZE)


__all__ = [
    "DEFAULT_PAGE_SIZE",
    "MAX_PAGE_SIZE",
    "Cursor",
    "clamp_limit",
    "decode_cursor",
    "decode_keyset_payload",
    "decode_timestamp_cursor",
    "encode_cursor",
    "encode_keyset_payload",
    "keyset_3_asc",
    "keyset_3_desc",
    "keyset_desc_asc",
    "keyset_desc_asc_asc",
    "keyset_desc_desc",
    "validate_cursor_offset_exclusivity",
]
