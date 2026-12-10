"""Wave 3A.1 regression tests for the ``db/models/`` package split and cycle-breaking FKs."""

from __future__ import annotations

import ast
import warnings
from pathlib import Path
from uuid import uuid4

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import SAWarning
from sqlalchemy.orm import Session, configure_mappers
from sqlalchemy.schema import AddConstraint, DropConstraint

from caseops_api.db import models
from caseops_api.db.base import Base
from caseops_api.governance import generated_data_class_projection as compiled
from caseops_api.governance.schema_fingerprint import orm_schema_fingerprint

MODELS_DIR = Path(__file__).resolve().parents[1] / "src" / "caseops_api" / "db" / "models"
EXPECTED_DOMAIN_MODULES = frozenset(
    {
        "ai_assistant",
        "billing_finance",
        "comms_integrations",
        "contracts",
        "core_tenant_iam",
        "ip_portfolio",
        "legal_research",
        "matters_litigation",
        "platform_admin",
    }
)
EXPECTED_ALL_FILES = frozenset(
    {"__init__.py", "_common.py", "_enums.py", "_hooks.py"}
    | {f"{name}.py" for name in EXPECTED_DOMAIN_MODULES}
)
CYCLE_BREAKING_FKS = (
    (
        "company_memberships",
        ("custom_role_id",),
        "company_memberships_custom_role_id_fkey",
        "SET NULL",
    ),
    (
        "matters",
        ("executive_summary_model_run_id",),
        "matters_executive_summary_model_run_id_fkey",
        "SET NULL",
    ),
    (
        "ip_docket_events",
        ("foreign_associate_instruction_id", "company_id"),
        "fk_ip_docket_event_foreign_associate_instruction_company",
        "RESTRICT",
    ),
    (
        "matter_attachments",
        ("linked_court_order_id",),
        "matter_attachments_linked_court_order_id_fkey",
        "SET NULL",
    ),
)


def test_sorted_tables_emits_zero_sa_warnings() -> None:
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always", SAWarning)
        sorted_tables = Base.metadata.sorted_tables
    assert [str(item.message) for item in caught] == []
    assert len(sorted_tables) == len(Base.metadata.tables)
    assert len(sorted_tables) == 377


def test_four_cycle_breaking_fks_have_explicit_names_and_use_alter() -> None:
    pg_dialect = postgresql.dialect()
    for table_name, columns, expected_name, expected_ondelete in CYCLE_BREAKING_FKS:
        table = Base.metadata.tables[table_name]
        matches = [
            fk
            for fk in table.foreign_key_constraints
            if tuple(el.parent.name for el in fk.elements) == columns
        ]
        assert len(matches) == 1, f"{table_name}.{columns}: {matches}"
        fk = matches[0]
        assert fk.name == expected_name
        assert fk.ondelete == expected_ondelete
        assert fk.use_alter is True
        # Named use_alter FKs must compile cleanly for PostgreSQL create/drop_all
        # without mutating the shared Base.metadata constraint create rules.
        add_sql = str(AddConstraint(fk, isolate_from_table=False).compile(dialect=pg_dialect))
        drop_sql = str(DropConstraint(fk, isolate_from_table=False).compile(dialect=pg_dialect))
        assert expected_name in add_sql
        assert expected_name in drop_sql


def test_models_package_layout_and_strict_dag_import_hygiene() -> None:
    legacy_single_file = MODELS_DIR.parent / "models.py"
    assert not legacy_single_file.exists(), "Legacy single-file db/models.py must be removed"
    assert MODELS_DIR.is_dir()

    actual_files = {p.name for p in MODELS_DIR.glob("*.py")}
    assert actual_files == EXPECTED_ALL_FILES

    domain_module_paths = {f"caseops_api.db.models.{name}" for name in EXPECTED_DOMAIN_MODULES}

    for path in sorted(MODELS_DIR.glob("*.py")):
        if path.name == "__init__.py":
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom):
                assert node.level == 0, f"Relative import forbidden in {path.name}: L{node.lineno}"
                assert node.module != "caseops_api.db.models", (
                    f"Submodule {path.name} must never import barrel caseops_api.db.models"
                )
                if path.stem in EXPECTED_DOMAIN_MODULES:
                    assert node.module not in domain_module_paths, (
                        f"Domain module {path.name} must not import sibling {node.module}"
                    )
                    assert node.module != "caseops_api.db.models._hooks", (
                        f"Domain module {path.name} must not import _hooks"
                    )
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name != "caseops_api.db.models", (
                        f"Submodule {path.name} must never import barrel caseops_api.db.models"
                    )


def test_schema_inventory_exports_and_orm_fingerprint_preserved() -> None:
    configure_mappers()
    assert len(Base.metadata.tables) == 377
    total_columns = sum(len(table.columns) for table in Base.metadata.tables.values())
    assert total_columns == 6061

    live_fp = orm_schema_fingerprint()
    assert live_fp == compiled.ORM_SCHEMA_FINGERPRINT
    assert live_fp == "71d516cb0c0f014e5d3639fb7c3194fe0e36d461e988be4251386c7a2e74bb4d"

    assert len(models.__all__) == len(set(models.__all__))
    for symbol in models.__all__:
        assert hasattr(models, symbol), f"Missing exported symbol {symbol}"

    assert models.Base is Base
    assert callable(models.utcnow)
    assert models.DEFAULT_MATTER_STATUS == models.MatterStatus.ACTIVE


def test_sqlite_create_all_and_drop_all_emit_zero_warnings_and_reflect_cycle_fks() -> None:
    engine = sa.create_engine("sqlite+pysqlite:///:memory:")
    try:
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always", SAWarning)
            Base.metadata.create_all(engine)
        assert [str(item.message) for item in caught] == []

        inspector = sa.inspect(engine)
        for table_name, columns, _expected_name, expected_ondelete in CYCLE_BREAKING_FKS:
            reflected = inspector.get_foreign_keys(table_name)
            matched = [fk for fk in reflected if tuple(fk["constrained_columns"]) == columns]
            assert len(matched) == 1, f"{table_name}.{columns} missing after SQLite create_all"
            assert (matched[0].get("options") or {}).get("ondelete") == expected_ondelete

        with warnings.catch_warnings(record=True) as drop_caught:
            warnings.simplefilter("always", SAWarning)
            Base.metadata.drop_all(engine)
        assert [str(item.message) for item in drop_caught] == []
    finally:
        engine.dispose()


def test_legacy_draft_company_before_insert_hook_populates_missing_company_id() -> None:
    engine = sa.create_engine("sqlite+pysqlite:///:memory:")
    try:
        Base.metadata.create_all(engine)
        with Session(engine) as session:
            company = models.Company(
                id=str(uuid4()),
                name="Hook Test LLP",
                slug=f"hook-test-{uuid4().hex[:8]}",
                tenant_key=f"hook-tenant-{uuid4().hex[:8]}",
                company_type="law_firm",
            )
            matter = models.Matter(
                id=str(uuid4()),
                company_id=company.id,
                matter_code=f"M-{uuid4().hex[:6]}",
                title="Legacy Draft Company Hook Matter",
                practice_area="Commercial Litigation",
                forum_level="high_court",
            )
            session.add_all([company, matter])
            session.flush()

            draft_without_company = models.Draft(
                matter_id=matter.id,
                draft_type=models.DraftType.NOTICE,
                title="Backfilled Draft",
            )
            draft_with_company = models.Draft(
                company_id=company.id,
                matter_id=matter.id,
                draft_type=models.DraftType.NOTICE,
                title="Explicit Company Draft",
            )
            session.add_all([draft_without_company, draft_with_company])
            session.flush()

            assert draft_without_company.company_id == company.id
            assert draft_with_company.company_id == company.id
    finally:
        engine.dispose()
