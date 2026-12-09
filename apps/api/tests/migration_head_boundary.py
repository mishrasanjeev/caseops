"""Helpers for a migration test that runs at the current head.

A boundary test is about one dated step in the migration history (say
``20261029_0001`` to ``20261029_0002``) and also runs once at whatever the
newest migration is. It must not name the newest migration: the next
migration to land would then fail the test without having broken anything.

``capture_current_head`` returns the single canonical head and proves that the
dated step the test is about is still in that head's history, with the parent
it had when it was written. A later migration is a valid head; a fork, a
re-parented step or an empty history is not.

``refusing_revision`` says which migration script refused a downgrade, so a
test can hold "the current head refuses first" without quoting the head's
message.
"""

from __future__ import annotations

import os
import traceback
from collections.abc import Iterable

from alembic.config import Config
from alembic.script import ScriptDirectory


def capture_current_head(
    config: Config, retained_ancestry: Iterable[tuple[str, str | None]]
) -> str:
    """Return the canonical head after proving ``retained_ancestry`` under it.

    ``retained_ancestry`` is ``(revision, parent)`` pairs. More than one head
    raises alembic's own ``CommandError``; a pair that is missing, has another
    parent, or is not in the head's history fails an assertion.
    """
    pairs = tuple(retained_ancestry)
    scripts = ScriptDirectory.from_config(config)
    current_head = scripts.get_current_head()
    assert current_head is not None, "A canonical migration head is required"
    known = {script.revision: script for script in scripts.walk_revisions()}
    for revision, expected_parent in pairs:
        retained = known.get(revision)
        assert retained is not None, f"{revision} must stay in the migration history"
        assert retained.down_revision == expected_parent, (
            f"{revision} must retain parent {expected_parent}"
        )
    ancestors = {script.revision for script in scripts.iterate_revisions(current_head, "base")}
    missing = sorted({revision for revision, _ in pairs} - ancestors)
    assert not missing, f"{missing} must be ancestors of the head {current_head}"
    return current_head


def refusing_revision(config: Config, error: BaseException) -> str | None:
    """The revision whose migration script raised ``error``, or ``None``.

    The innermost traceback frame inside a migration script decides, so a
    script that raises through a shared helper is still the one named.
    """
    scripts = ScriptDirectory.from_config(config)
    by_path = {_normal(script.path): script.revision for script in scripts.walk_revisions()}
    found = None
    for frame in traceback.extract_tb(error.__traceback__):
        found = by_path.get(_normal(frame.filename), found)
    return found


def _normal(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))
