from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from caseops_api.db.models import AuditEvent
from caseops_api.schemas.audit import IpDocketAuditListResponse
from caseops_api.services.ip_operations import _docket_or_404
from caseops_api.services.matter_audit import matter_audit_record
from caseops_api.services.pagination import (
    decode_timestamp_cursor,
    encode_cursor,
    keyset_desc_desc,
    validate_cursor_offset_exclusivity,
)
from caseops_api.services.session_context import SessionContext


def list_ip_docket_audit_events(
    session: Session,
    *,
    context: SessionContext,
    docket_id: str,
    limit: int = 50,
    offset: int = 0,
    cursor: str | None = None,
    include_total: bool = True,
) -> IpDocketAuditListResponse:
    """List only audit rows correlated to an already-authorized IP target."""

    docket = _docket_or_404(
        session,
        context=context,
        docket_id=docket_id,
    )
    safe_limit = min(max(limit, 1), 200)
    safe_offset = max(offset, 0)
    validate_cursor_offset_exclusivity(cursor=cursor, offset=safe_offset)
    decoded = (
        decode_timestamp_cursor(cursor, detail="Invalid audit pagination cursor.")
        if cursor is not None
        else None
    )
    filters = (
        AuditEvent.company_id == context.company.id,
        AuditEvent.ip_docket_id == docket.id,
    )
    total = (
        int(session.scalar(select(func.count(AuditEvent.id)).where(*filters)) or 0)
        if include_total
        else None
    )
    statement = select(AuditEvent).where(*filters)
    if decoded is not None:
        statement = statement.where(
            keyset_desc_desc(
                AuditEvent.created_at,
                AuditEvent.id,
                decoded.updated_at,
                decoded.id,
            )
        )
    statement = statement.order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc())
    if decoded is None and safe_offset > 0:
        statement = statement.offset(safe_offset)
    rows = list(session.scalars(statement.limit(safe_limit + 1)))
    has_more = len(rows) > safe_limit
    page_events = rows[:safe_limit]
    next_cursor = (
        encode_cursor(page_events[-1].created_at, page_events[-1].id)
        if has_more and page_events
        else None
    )
    return IpDocketAuditListResponse(
        ip_docket_id=docket.id,
        events=[matter_audit_record(event) for event in page_events],
        total=total,
        limit=safe_limit,
        offset=safe_offset,
        next_cursor=next_cursor,
    )


__all__ = ["list_ip_docket_audit_events"]
