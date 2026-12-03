"""Cloning helpers for tests that rewrite captured ORM statements.

The matter document removal hook (US-075, ``db/matter_document_visibility.py``)
adds ``with_loader_criteria`` options to every ORM read. SQLAlchemy cannot clone
those options through ``.params()`` or ``visitors.replacement_traverse``. Tests
that rewrite a captured statement drop them first, but only when the statement's
SQL is identical without them (asserted); executing the rewritten statement
through a Session applies the criteria again.
"""

from sqlalchemy.dialects import postgresql
from sqlalchemy.orm.util import LoaderCriteriaOption


def without_loader_criteria(statement):
    options = tuple(getattr(statement, "_with_options", ()))
    if not any(isinstance(option, LoaderCriteriaOption) for option in options):
        return statement
    clean = statement._generate()
    clean._with_options = tuple(
        option for option in options if not isinstance(option, LoaderCriteriaOption)
    )
    dialect = postgresql.dialect()
    assert str(clean.compile(dialect=dialect)) == str(statement.compile(dialect=dialect))
    return clean
