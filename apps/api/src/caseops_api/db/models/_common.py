"""Shared SQLAlchemy primitives, base class, and helpers for ``db.models`` submodules."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Any
from uuid import uuid4

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    UniqueConstraint,
    event,
    false,
    select,
    text,
    true,
)
from sqlalchemy.dialects import postgresql
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Mapped, Mapper, mapped_column, relationship
from sqlalchemy.sql.type_api import TypeEngine

from caseops_api.db.base import Base
from caseops_api.db.version_identity import version_identity_key


def utcnow() -> datetime:
    return datetime.now(UTC)


def jsonb_type() -> TypeEngine[Any]:
    """Return a portable JSON type that uses native ``JSONB`` on PostgreSQL."""
    return JSON().with_variant(postgresql.JSONB(), "postgresql")


JSONB_TYPE: TypeEngine[Any] = jsonb_type()


__all__ = [
    "JSON",
    "JSONB_TYPE",
    "Any",
    "Base",
    "BigInteger",
    "Boolean",
    "CheckConstraint",
    "Connection",
    "Date",
    "DateTime",
    "Decimal",
    "Float",
    "ForeignKey",
    "ForeignKeyConstraint",
    "Index",
    "Integer",
    "Mapped",
    "Mapper",
    "Numeric",
    "String",
    "Text",
    "Time",
    "UTC",
    "UniqueConstraint",
    "date",
    "datetime",
    "event",
    "false",
    "jsonb_type",
    "mapped_column",
    "relationship",
    "select",
    "text",
    "time",
    "timedelta",
    "true",
    "utcnow",
    "uuid4",
    "version_identity_key",
]
