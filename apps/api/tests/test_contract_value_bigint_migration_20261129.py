"""Migration 20261129_0001 widens contracts.total_value_minor to BIGINT.

The 32-bit column capped a contract at about Rs 2.1 crore. The upgrade must keep
every retained value and every child row (SQLite rebuilds the table), accept
values up to the API bound, keep admitting a rolling old writer, and refuse a
downgrade before any DDL.
"""

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from sqlalchemy import MetaData, Table, inspect, select, text
from sqlalchemy.exc import DBAPIError

from alembic import command
from caseops_api.db.models import Contract, ContractClause
from caseops_api.db.session import CaseOpsSession
from caseops_api.schemas.contracts import MAX_CONTRACT_VALUE_MINOR
from tests.test_platform_console_migration import KINDS, fresh_engine, migration_config
from tests.test_postgres_validation import _seed_company

PREVIOUS = "20261126_0101"
REVISION = "20261129_0001"
INT32_MAX = 2_147_483_647
RS_5000_CRORE_MINOR = 5_000_000_000_000
STAMP = datetime(2026, 11, 29, tzinfo=UTC)
REFUSAL = "Contract values above the 32-bit range are retained; restore-forward only."


def _value_type(engine) -> str:
    columns = inspect(engine).get_columns("contracts")
    [column] = [c for c in columns if c["name"] == "total_value_minor"]
    assert column["nullable"] is True
    return str(column["type"]).upper()


def _shape(engine):
    schema = inspect(engine)
    return {
        "columns": [
            {**column, "type": str(column["type"])}
            for column in schema.get_columns("contracts")
            if column["name"] != "total_value_minor"
        ],
        "indexes": sorted(schema.get_indexes("contracts"), key=lambda i: i["name"]),
        "foreign_keys": sorted(
            schema.get_foreign_keys("contracts"), key=lambda f: f["constrained_columns"]
        ),
        "clause_foreign_keys": schema.get_foreign_keys("contract_clauses"),
    }


def _rows(engine):
    with engine.connect() as connection:
        contracts = Table("contracts", MetaData(), autoload_with=connection)
        clauses = Table("contract_clauses", MetaData(), autoload_with=connection)
        return {
            "contracts": connection.execute(
                select(contracts).order_by(contracts.c.contract_code)
            ).all(),
            "clauses": connection.execute(select(clauses).order_by(clauses.c.title)).all(),
        }


def test_api_bound_is_the_exact_integer_bound_and_fits_bigint() -> None:
    assert MAX_CONTRACT_VALUE_MINOR == 9_007_199_254_740_991 == 2**53 - 1
    assert MAX_CONTRACT_VALUE_MINOR < 2**63 - 1
    assert Contract.__table__.c.total_value_minor.type.__class__.__name__ == "BigInteger"


@pytest.mark.parametrize("kind", KINDS)
def test_value_widening_keeps_rows_admits_large_and_old_writes_and_refuses_downgrade(
    kind, tmp_path, monkeypatch,
):
    with fresh_engine(kind, tmp_path) as engine:
        postgres = engine.dialect.name == "postgresql"
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS)
        assert _value_type(engine) == "INTEGER"
        contracts_old = Table("contracts", MetaData(), autoload_with=engine)
        with CaseOpsSession(bind=engine) as session:
            if not postgres:
                session.serialize_sqlite_writer()
            company_id = _seed_company(session)
            retained_ids: list[str] = []
            for code, value in (("RET-MAX", INT32_MAX), ("RET-NULL", None), ("RET-ONE", 1)):
                contract_id = str(uuid4())
                retained_ids.append(contract_id)
                session.execute(
                    contracts_old.insert().values(
                        id=contract_id,
                        company_id=company_id,
                        title=f"Retained {code}",
                        contract_code=code,
                        contract_type="services",
                        status="draft",
                        auto_renewal=False,
                        currency="INR",
                        total_value_minor=value,
                        created_at=STAMP,
                        updated_at=STAMP,
                    )
                )
            session.flush()
            session.add(ContractClause(
                contract_id=retained_ids[0], title="Retained payment clause",
                clause_type="payment", clause_text="Pay the agreed sum.", risk_level="medium",
                created_at=STAMP,
            ))
            session.commit()

        def insert(code: str, value: int | None, table: Table = contracts_old) -> None:
            with engine.begin() as connection:
                connection.execute(table.insert().values(
                    id=str(uuid4()), company_id=company_id, title=f"Writer {code}",
                    contract_code=code, contract_type="services", status="draft",
                    auto_renewal=False, currency="INR", total_value_minor=value,
                    created_at=STAMP, updated_at=STAMP,
                ))

        if postgres:
            # The defect itself: the 32-bit column refuses Rs 2,14,74,836.48.
            with pytest.raises(DBAPIError, match="out of range"):
                insert("OLD-OVERFLOW", INT32_MAX + 1)

        before_rows, before_shape = _rows(engine), _shape(engine)
        assert [row.total_value_minor for row in before_rows["contracts"]] == [INT32_MAX, None, 1]
        assert len(before_rows["clauses"]) == 1

        command.upgrade(config, REVISION)
        assert _value_type(engine) == "BIGINT"
        assert _rows(engine) == before_rows
        assert _shape(engine) == before_shape

        # A rolling old writer (its 32-bit binding and API cap) and the new range
        # through the widened column both persist exactly.
        contracts_new = Table("contracts", MetaData(), autoload_with=engine)
        insert("NEW-OLD-WRITER", 25_000_050)
        insert("NEW-5000-CRORE", RS_5000_CRORE_MINOR, contracts_new)
        insert("NEW-MAX", MAX_CONTRACT_VALUE_MINOR, contracts_new)
        with engine.connect() as connection:
            stored = dict(connection.execute(text(
                "SELECT contract_code, total_value_minor FROM contracts "
                "WHERE contract_code LIKE 'NEW-%'"
            )).all())
        assert stored == {
            "NEW-OLD-WRITER": 25_000_050,
            "NEW-5000-CRORE": RS_5000_CRORE_MINOR,
            "NEW-MAX": MAX_CONTRACT_VALUE_MINOR,
        }

        after_rows, after_shape = _rows(engine), _shape(engine)
        with pytest.raises(RuntimeError) as refused:
            command.downgrade(config, PREVIOUS)
        assert str(refused.value) == REFUSAL
        assert _rows(engine) == after_rows
        assert _shape(engine) == after_shape
        assert _value_type(engine) == "BIGINT"
        with engine.connect() as connection:
            assert connection.scalar(text("SELECT version_num FROM alembic_version")) == REVISION
