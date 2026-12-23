"""One current-particular date reader and its equivalent bounded SQL predicates."""

from datetime import date

from sqlalchemy import Date, Integer, and_, case, cast, func, literal, select, tuple_
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.sql.functions import FunctionElement

from caseops_api.db.models import (
    AuditEvent,
    IpDocketRecord,
    IpImportRow,
    IpTrademarkParticularVersion,
)
from caseops_api.services.ip_coverage_read import _TERMINAL_DOCKET_STATUSES
from caseops_api.services.ip_import_source_status import (
    SOURCE_STATUS_ALIASES,
    source_status_key,
)
from caseops_api.services.ip_portfolio_source import _imported_source_row


def docket_date_edit_operational(docket):
    return bool(
        docket.is_active
        and not docket.archived_by_matter_disposal
        and docket.status not in _TERMINAL_DOCKET_STATUSES
    )


def _date(value):
    try:
        return (
            date.fromisoformat(value)
            if isinstance(value, str) and len(value) == 10 and value[4] == "-" and value[7] == "-"
            else None
        )
    except ValueError:
        return None


def current_dates(session, *, version, docket_id, imported_proven=None):
    representation = version.representation_json or {}
    imported = representation.get("portfolio_import")
    imported = imported if isinstance(imported, dict) else {}
    manual = representation.get("portfolio_dates")
    manual = manual if isinstance(manual, dict) else {}
    if imported_proven is None:
        imported_proven = bool(
            _imported_source_row(
                session, company_id=version.company_id, docket_id=docket_id, source=imported
            )
        )
    result = {"docket_id": docket_id, "current_version": version.version}
    for field, target, state in (
        ("application_date", "source_application_on", "source_application_state"),
        ("renewal_due_date", "source_renewal_due_on", "source_renewal_state"),
    ):
        correction = manual.get(field)
        if isinstance(correction, dict) and correction.get("origin") == "manual":
            value, origin = _date(correction.get("value")), "manual"
        else:
            value, origin = (
                _date(imported.get(field)) if imported_proven else None,
                "imported_unverified",
            )
            if field == "renewal_due_date" and isinstance(imported.get("date_correction"), dict):
                origin = "manual"
        result[target], result[state] = value, origin if value is not None else "missing"
    return result


def imported_proof_expression(*, company_id=None):
    source_id = IpTrademarkParticularVersion.representation_json["portfolio_import"][
        "source_row_id"
    ].as_string()
    tenant_id = IpDocketRecord.company_id if company_id is None else company_id
    # The import ID is a primary key, so its scalar read already selects at
    # most one row. Keep this a scalar rather than a hashable EXISTS.
    source_row = (
        select(IpImportRow.id)
        .where(IpImportRow.id == source_id, IpImportRow.company_id == tenant_id)
        .correlate(IpDocketRecord, IpTrademarkParticularVersion)
        .scalar_subquery()
        .is_not(None)
    )
    seek_keys = (
        AuditEvent.target_type,
        AuditEvent.target_id,
        AuditEvent.company_id,
        AuditEvent.ip_docket_id,
        AuditEvent.action,
        AuditEvent.id,
    )
    # Position at the upper edge of the full five-field proof identity, then take
    # one predecessor. Omitting the ID from the bound includes every duplicate
    # proof ID without a UUID sentinel. A forward miss can walk a high NULL
    # suffix; the reverse start stays below it. Reject every wrong predecessor
    # through the complete identity policy outside the LIMIT.
    candidate = (
        select(
            AuditEvent.id,
            AuditEvent.company_id,
            AuditEvent.target_id,
            AuditEvent.ip_docket_id,
            AuditEvent.action,
            AuditEvent.target_type,
        )
        .where(
            tuple_(*seek_keys[:5]) <= tuple_(
                case((source_id.is_not(None), "ip_import_row"), else_=None),
                source_id,
                tenant_id,
                IpDocketRecord.id,
                "ip_docket.source_materialized",
            ),
        )
        .correlate(IpDocketRecord, IpTrademarkParticularVersion)
        .order_by(*(column.desc() for column in seek_keys))
        .limit(1)
        .subquery("ip_materialized_proof_seek")
    )
    materialized = (
        select(candidate.c.id)
        .where(
            candidate.c.company_id == tenant_id,
            candidate.c.target_id == source_id,
            candidate.c.ip_docket_id == IpDocketRecord.id,
            candidate.c.action == "ip_docket.source_materialized",
            candidate.c.target_type == "ip_import_row",
        )
        .correlate(IpDocketRecord, IpTrademarkParticularVersion)
        .scalar_subquery()
        .is_not(None)
    )
    return and_(func.length(source_id) == 36, source_row, materialized)


def valid_iso_date_expression(raw):
    # Nested CASE prevents PostgreSQL casts from seeing malformed legacy JSON.
    digits = tuple("0123456789")
    shape = and_(
        func.length(raw) == 10,
        func.substr(raw, 5, 1) == "-",
        func.substr(raw, 8, 1) == "-",
        *(func.substr(raw, position, 1).in_(digits) for position in (1, 2, 3, 4, 6, 7, 9, 10)),
    )
    year, month, day = (
        cast(func.substr(raw, start, count), Integer) for start, count in ((1, 4), (6, 2), (9, 2))
    )
    leap = and_(year % 4 == 0, (year % 100 != 0) | (year % 400 == 0))
    last = case((month == 2, case((leap, 29), else_=28)), (month.in_((4, 6, 9, 11)), 30), else_=31)
    return case(
        (
            shape,
            case((and_(year.between(1, 9999), month.between(1, 12), day.between(1, last)), raw)),
        ),
        else_=None,
    )


def raw_date_expression(field, *, data=None, imported_proven=None):
    if data is None:
        data = IpTrademarkParticularVersion.representation_json
    if imported_proven is None:
        imported_proven = imported_proof_expression()
    manual = data["portfolio_dates"][field]
    return case(
        (manual["origin"].as_string() == "manual", manual["value"].as_string()),
        (imported_proven, data["portfolio_import"][field].as_string()),
        else_=literal(None),
    )


def date_expression(field):
    return valid_iso_date_expression(raw_date_expression(field))


class iso_text_as_date(FunctionElement):
    """Compare a DATE column against a validated ISO-8601 date text expression.

    On PostgreSQL this compiles to ``CAST(<expr> AS DATE)`` so the DATE column
    stays unwrapped and index-eligible. On SQLite, DATE columns store ISO-8601
    text and ``CAST('2026-01-15' AS DATE)`` evaluates to integer ``2026`` under
    NUMERIC affinity, so this compiles to the bare expression.
    """

    type = Date()
    name = "iso_text_as_date"
    inherit_cache = True


@compiles(iso_text_as_date, "postgresql")
def _compile_iso_text_as_date_postgresql(element, compiler, **kw):
    arg = list(element.clauses)[0]
    return f"CAST({compiler.process(arg, **kw)} AS DATE)"


@compiles(iso_text_as_date)
def _compile_iso_text_as_date_default(element, compiler, **kw):
    arg = list(element.clauses)[0]
    return compiler.process(arg, **kw)


def _source_fact_stage(statement, *, name):
    # Distinct stage identities prevent nested CTE references from shadowing.
    return statement.cte(name=name, nesting=True).prefix_with("MATERIALIZED", dialect="postgresql")


def current_date_facts(candidates, *, company_id):
    """Resolve proof and safe current dates once for the already authorized scope."""
    if (
        hasattr(candidates, "selected_columns")
        and list(candidates.selected_columns.keys()) == ["docket_id"]
    ):
        scoped_query = candidates.order_by(None).distinct()
    else:
        scoped_query = (
            candidates.with_only_columns(
                IpDocketRecord.id.label("docket_id"), maintain_column_froms=True
            )
            .order_by(None)
            .distinct()
        )
    scoped = _source_fact_stage(scoped_query, name="ip_date_scoped")
    proof = _source_fact_stage(
        select(
            IpDocketRecord.id.label("docket_id"),
            IpTrademarkParticularVersion.id.label("version_id"),
            IpTrademarkParticularVersion.representation_json.label("data"),
            imported_proof_expression(company_id=company_id).label("import_proven"),
        )
        .select_from(IpDocketRecord)
        .join(scoped, scoped.c.docket_id == IpDocketRecord.id)
        .join(
            IpTrademarkParticularVersion,
            and_(
                IpTrademarkParticularVersion.company_id == IpDocketRecord.company_id,
                IpTrademarkParticularVersion.docket_id == IpDocketRecord.id,
                IpTrademarkParticularVersion.version == IpDocketRecord.current_version,
            ),
        )
        .where(IpDocketRecord.company_id == company_id),
        name="ip_date_proof",
    )
    raw = _source_fact_stage(
        select(
            proof.c.docket_id,
            proof.c.version_id,
            proof.c.import_proven,
            raw_date_expression(
                "application_date", data=proof.c.data, imported_proven=proof.c.import_proven
            ).label("application_raw"),
            raw_date_expression(
                "renewal_due_date", data=proof.c.data, imported_proven=proof.c.import_proven
            ).label("renewal_raw"),
        ),
        name="ip_date_raw",
    )
    return _source_fact_stage(
        select(
            raw.c.docket_id,
            raw.c.version_id,
            raw.c.import_proven,
            valid_iso_date_expression(raw.c.application_raw).label("application_on"),
            valid_iso_date_expression(raw.c.renewal_raw).label("renewal_due_on"),
        ),
        name="ip_date_validated",
    )


def page_date_details(session, *, company_id, docket_ids):
    """The canonical ``current_dates`` record for each docket on a page."""

    return page_source_details(session, company_id=company_id, docket_ids=docket_ids)[0]


def page_source_details(session, *, company_id, docket_ids):
    """One whole-proof read per page: canonical dates and declared source status.

    The date record is exactly ``current_dates`` under the SQL proof. The
    declared source Status (B4-ADJ-11) is not a date fact, so it is returned
    beside the record, gated by the same proof, instead of inside it.
    """

    if not docket_ids:
        return {}, {}
    rows = session.execute(
        select(IpTrademarkParticularVersion, imported_proof_expression(company_id=company_id))
        .join(
            IpDocketRecord,
            and_(
                IpDocketRecord.id == IpTrademarkParticularVersion.docket_id,
                IpDocketRecord.company_id == IpTrademarkParticularVersion.company_id,
                IpDocketRecord.current_version == IpTrademarkParticularVersion.version,
            ),
        )
        .where(IpDocketRecord.company_id == company_id, IpDocketRecord.id.in_(docket_ids))
    ).all()
    dates = {
        version.docket_id: current_dates(
            session, version=version, docket_id=version.docket_id, imported_proven=proven
        )
        for version, proven in rows
    }
    statuses = {version.docket_id: _declared_status(version, proven) for version, proven in rows}
    return dates, statuses


# Longest source Status wording shown back to the lawyer.
SOURCE_STATUS_TEXT_MAX = 120


def _declared_status(version, proven):
    """The import's declared source status (B4-ADJ-11), unverified legal state.

    ``source_status_text`` is the wording the source used; ``source_declared_status``
    is its recognised key, or None when the wording is not recognised. Imports
    made before the mapping kept only the wording, so the key is derived from it.
    """

    imported = (version.representation_json or {}).get("portfolio_import")
    if not proven or not isinstance(imported, dict):
        return {"source_declared_status": None, "source_status_text": None}
    raw = imported.get("source_status")
    text = " ".join(raw.split())[:SOURCE_STATUS_TEXT_MAX] if isinstance(raw, str) else ""
    declared = imported.get("declared_status")
    if declared not in set(SOURCE_STATUS_ALIASES.values()):
        declared = source_status_key(text) if text else None
    return {"source_declared_status": declared, "source_status_text": text or None}
