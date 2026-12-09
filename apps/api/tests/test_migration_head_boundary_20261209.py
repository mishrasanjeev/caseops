"""A test that runs at the current head must not name the newest migration.

Two boundary tests compared the newest migration id, and the text of its
downgrade refusal, with literals. Every new migration then failed both tests
and had to rewrite them. They now take the head from
``tests/migration_head_boundary.py``. These tests hold that helper to its
contract on made-up migration histories, and hold the real history to the two
dated steps those boundary tests are about.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from alembic.util import CommandError

from tests.migration_head_boundary import capture_current_head, refusing_revision

API_ROOT = Path(__file__).resolve().parents[1]
STEP = (("step_0002", "step_0001"),)
LANGUAGE_TAG = "20261209_0001"
LANGUAGE_TAG_REFUSAL = (
    "The judgment language tag is restore-forward only; dropping it would return "
    "translated copies to every default search."
)


def _history(tmp_path: Path, revisions: list[tuple[str, str | None, str]]) -> Config:
    """A script directory holding ``(revision, parent, downgrade body)`` scripts."""
    versions = tmp_path / "versions"
    versions.mkdir()
    for revision, parent, body in revisions:
        (versions / f"{revision}.py").write_text(
            f"revision = {revision!r}\ndown_revision = {parent!r}\n"
            "branch_labels = None\ndepends_on = None\n\n\n"
            f"def downgrade():\n    {body}\n",
            encoding="utf-8",
        )
    config = Config()
    config.set_main_option("script_location", str(tmp_path))
    return config


def _real_history() -> Config:
    config = Config(str(API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(API_ROOT / "alembic"))
    return config


BASE = [("step_0001", None, "pass"), ("step_0002", "step_0001", "pass")]


def test_the_step_itself_may_be_the_head(tmp_path: Path) -> None:
    head = capture_current_head(_history(tmp_path, BASE), STEP)
    assert head == "step_0002"


def test_a_later_migration_is_a_valid_head(tmp_path: Path) -> None:
    """The case the literals got wrong: two migrations land after the step."""
    later = [("later_0001", "step_0002", "pass"), ("later_0002", "later_0001", "pass")]
    head = capture_current_head(_history(tmp_path, BASE + later), STEP)
    assert head == "later_0002"


def test_a_fork_is_not_a_head(tmp_path: Path) -> None:
    fork = [("fork_a", "step_0002", "pass"), ("fork_b", "step_0002", "pass")]
    with pytest.raises(CommandError, match="multiple heads"):
        capture_current_head(_history(tmp_path, BASE + fork), STEP)


def test_a_step_given_another_parent_is_refused(tmp_path: Path) -> None:
    """History rewritten under the step: a migration slipped in below it."""
    rewritten = [
        ("step_0001", None, "pass"),
        ("slipped_in", "step_0001", "pass"),
        ("step_0002", "slipped_in", "pass"),
    ]
    with pytest.raises(AssertionError, match="step_0002 must retain parent step_0001"):
        capture_current_head(_history(tmp_path, rewritten), STEP)


def test_a_step_removed_from_history_is_refused(tmp_path: Path) -> None:
    without = [("step_0001", None, "pass"), ("later_0001", "step_0001", "pass")]
    with pytest.raises(AssertionError, match="step_0002 must stay in the migration history"):
        capture_current_head(_history(tmp_path, without), STEP)


def test_an_empty_history_has_no_head(tmp_path: Path) -> None:
    with pytest.raises(AssertionError, match="canonical migration head is required"):
        capture_current_head(_history(tmp_path, []), STEP)


def test_the_refusing_migration_is_named_by_its_own_script(tmp_path: Path) -> None:
    config = _history(
        tmp_path,
        [
            ("step_0001", None, "pass"),
            ("step_0002", "step_0001", "raise RuntimeError('kept forward only')"),
        ],
    )
    scripts = ScriptDirectory.from_config(config)
    with pytest.raises(RuntimeError) as refused:
        scripts.get_revision("step_0002").module.downgrade()
    assert refusing_revision(config, refused.value) == "step_0002"


def _fail_outside_every_migration() -> None:
    raise RuntimeError("not from a migration")


def test_an_error_from_outside_every_migration_names_none(tmp_path: Path) -> None:
    config = _history(tmp_path, BASE)
    with pytest.raises(RuntimeError) as refused:
        _fail_outside_every_migration()
    assert refusing_revision(config, refused.value) is None


def test_the_real_history_keeps_both_dated_steps_under_one_head() -> None:
    """Fast form of what the two boundary tests require before they upgrade."""
    head = capture_current_head(
        _real_history(),
        (("20261029_0002", "20261029_0001"), ("20261027_0008", "20261027_0007")),
    )
    assert head


def test_the_language_tag_migration_refuses_downgrade_wherever_it_sits() -> None:
    """Its refusal is its own contract, not a property of being the newest."""
    config = _real_history()
    script = ScriptDirectory.from_config(config).get_revision(LANGUAGE_TAG)
    with pytest.raises(RuntimeError) as refused:
        script.module.downgrade()
    assert str(refused.value) == LANGUAGE_TAG_REFUSAL
    assert refusing_revision(config, refused.value) == LANGUAGE_TAG
