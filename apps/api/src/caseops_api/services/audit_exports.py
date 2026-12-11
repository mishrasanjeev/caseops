"""Async audit export jobs (§10.4).

Pipeline:

1. ``enqueue_export`` creates an ``AuditExportJob`` row in the caller's
   tenant (status=pending) and returns it.
2. ``run_export_job`` is the worker body. It is callable from a
   FastAPI ``BackgroundTask`` (today), a separate ``caseops-audit-
   exporter`` CLI (for Cloud Run Jobs), or a Temporal activity
   (future §5.1). Each call looks up the job, runs the export in the
   caller-supplied format, writes the artifact via the document
   storage backend, and stamps ``completed_at`` / ``size_bytes`` /
   ``row_count`` on the row. Errors land in the ``error`` column and
   flip status to ``failed``.
3. ``read_export_bytes`` streams the artifact for the download route;
   it reuses the same storage resolution as matter attachments.

The point of holding the state in Postgres is that the worker choice
is a runtime decision — swapping BackgroundTasks for Cloud Tasks or
Temporal is not a schema migration.
"""
from __future__ import annotations

import csv
import io
import json
import logging
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.orm import Session, object_session
from sqlalchemy.sql.elements import ColumnElement

from caseops_api.core.errors import UnprocessableDomainError, ValidationDomainError
from caseops_api.core.redaction import redact_provider_error
from caseops_api.db.models import (
    AuditEvent,
    AuditExportJob,
    AuditExportJobStatus,
    AuditResult,
    Company,
    CompanyMembership,
    IpDocketRecord,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.audit import record_from_context
from caseops_api.services.csv_security import csv_safe_mapping
from caseops_api.services.document_storage import (
    persist_workspace_attachment,
    resolve_storage_path,
)
from caseops_api.services.ip_domain_policy import general_ip_disclosure_filter
from caseops_api.services.matter_access import visible_ip_dockets_filter
from caseops_api.services.session_context import SessionContext

logger = logging.getLogger(__name__)


FormatLiteral = Literal["jsonl", "csv"]


# Record-scoped IP events must carry an explicit docket correlation before
# they can enter a tenant-wide export. Historical and multi-target document
# events that cannot be correlated safely are omitted fail-closed; otherwise
# an owner excluded by an ethical wall could infer restricted record activity.
_IP_RECORD_AUDIT_TARGET_TYPES = {
    "ip_asset",
    "ip_cost_item",
    "ip_deadline_coverage",
    "ip_deadline_incident",
    "ip_docket_event",
    "ip_docket_record",
    "ip_document",
    "ip_document_bulk",
    "ip_document_version",
    "ip_evidence_candidate",
    "ip_identifier",
    "ip_proceeding",
    "ip_related_right_obligation",
    "ip_title_interest",
    "trademark_application",
}


def visible_ip_audit_events_filter(
    session: Session, *, context: SessionContext
) -> ColumnElement[bool]:
    """The one IP ethical-wall filter for every tenant audit read.

    A row tied to an IP docket is visible only when the caller can see that
    docket under the shared record-access policy. A record-scoped IP row with
    no docket correlation is omitted, fail-closed (see above).
    """
    visible_docket_ids = select(IpDocketRecord.id).where(
        IpDocketRecord.company_id == context.company.id,
        general_ip_disclosure_filter(),
        visible_ip_dockets_filter(session, context=context),
    )
    return or_(
        and_(
            AuditEvent.ip_docket_id.is_(None),
            AuditEvent.target_type.not_in(_IP_RECORD_AUDIT_TARGET_TYPES),
        ),
        and_(
            AuditEvent.ip_docket_id.is_not(None),
            AuditEvent.ip_docket_id.in_(visible_docket_ids),
        ),
    )


_CSV_COLUMNS = [
    "id",
    "created_at",
    "company_id",
    "actor_type",
    "actor_membership_id",
    "actor_label",
    "matter_id",
    "ip_docket_id",
    "action",
    "target_type",
    "target_id",
    "result",
    "metadata",
    "request_id",
]


def _event_dict(event: AuditEvent) -> dict[str, object]:
    return {
        "id": event.id,
        "created_at": event.created_at.isoformat(),
        "company_id": event.company_id,
        "actor_type": event.actor_type,
        "actor_membership_id": event.actor_membership_id,
        "actor_label": event.actor_label,
        "matter_id": event.matter_id,
        "ip_docket_id": event.ip_docket_id,
        "action": event.action,
        "target_type": event.target_type,
        "target_id": event.target_id,
        "result": event.result,
        "metadata": (
            json.loads(event.metadata_json) if event.metadata_json else None
        ),
        "request_id": event.request_id,
    }


def enqueue_export(
    session: Session,
    *,
    context: SessionContext,
    fmt: FormatLiteral = "jsonl",
    since: datetime | None = None,
    until: datetime | None = None,
    action_filter: str | None = None,
    row_limit: int | None = None,
) -> AuditExportJob:
    job = AuditExportJob(
        company_id=context.company.id,
        requested_by_membership_id=context.membership.id,
        status=AuditExportJobStatus.PENDING,
        format=fmt,
        since=since,
        until=until,
        action_filter=action_filter,
        row_limit=row_limit,
    )
    session.add(job)
    session.flush()
    record_from_context(
        session,
        context,
        action="audit.export.enqueued",
        target_type="audit_export_job",
        target_id=job.id,
        metadata={
            "format": fmt,
            "since": since.isoformat() if since else None,
            "until": until.isoformat() if until else None,
            "action_filter": action_filter,
            "row_limit": row_limit,
        },
        commit=True,
    )
    return job


def get_export_job(
    session: Session, *, context: SessionContext, job_id: str
) -> AuditExportJob:
    job = session.get(AuditExportJob, job_id)
    if job is None or job.company_id != context.company.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Audit export job not found.",
        )
    return job


def list_export_jobs(
    session: Session, *, context: SessionContext, limit: int = 25
) -> list[AuditExportJob]:
    return list(
        session.scalars(
            select(AuditExportJob)
            .where(AuditExportJob.company_id == context.company.id)
            .order_by(AuditExportJob.created_at.desc())
            .limit(max(1, min(limit, 200)))
        )
    )


def _release_read_only_tx_before_io(session: Session | None) -> None:
    checker = getattr(session, "has_read_only_unlocked_transaction", None)
    if callable(checker) and checker():
        assert session is not None
        session.rollback()


def read_export_bytes(
    job: AuditExportJob,
    *,
    session: Session | None = None,
) -> Iterator[bytes]:
    """Stream the completed artifact from storage. Caller verifies the
    job belongs to the tenant *before* calling this."""
    job_status = job.status
    storage_key = job.storage_key
    if job_status != AuditExportJobStatus.COMPLETED or not storage_key:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Audit export job is in status {job_status!r}; "
                "download is only available once status is 'completed'."
            ),
        )
    tx_session = session if session is not None else object_session(job)
    _release_read_only_tx_before_io(tx_session)
    path = resolve_storage_path(storage_key)
    if not Path(path).exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Export artifact is missing on storage.",
        )
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(64 * 1024)
            if not chunk:
                return
            yield chunk


# ---------------------------------------------------------------------------
# Worker body
# ---------------------------------------------------------------------------


def _iter_events_jsonl(events: list[AuditEvent]) -> Iterator[bytes]:
    for event in events:
        yield (json.dumps(_event_dict(event), separators=(",", ":")) + "\n").encode(
            "utf-8"
        )


def _iter_events_csv(events: list[AuditEvent]) -> Iterator[bytes]:
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=_CSV_COLUMNS)
    writer.writeheader()
    yield buffer.getvalue().encode("utf-8")
    for event in events:
        buffer.seek(0)
        buffer.truncate()
        row = _event_dict(event)
        row["metadata"] = (
            json.dumps(row["metadata"], separators=(",", ":"))
            if row["metadata"] is not None
            else ""
        )
        writer.writerow(csv_safe_mapping(row))
        yield buffer.getvalue().encode("utf-8")


class _BytesIterStream(io.RawIOBase):
    """Adapter: let ``persist_workspace_attachment`` consume a byte
    generator as if it were a stream. Writes all bytes into a
    ``BytesIO`` and exposes its interface — fine for exports up to
    tenant-reasonable sizes (MBs, not GBs) on Cloud Run. For GB-scale
    the worker CLI variant uploads a temp file directly.
    """

    def __init__(self, gen: Iterator[bytes]) -> None:
        super().__init__()
        self._buffer = io.BytesIO()
        self._bytes_written = 0
        for chunk in gen:
            self._buffer.write(chunk)
            self._bytes_written += len(chunk)
        self._buffer.seek(0)

    def read(self, size: int = -1) -> bytes:  # type: ignore[override]
        return self._buffer.read(size)

    def readable(self) -> bool:  # type: ignore[override]
        return True

    def seek(self, offset: int, whence: int = 0) -> int:  # type: ignore[override]
        return self._buffer.seek(offset, whence)

    def tell(self) -> int:  # type: ignore[override]
        return self._buffer.tell()

    @property
    def size_bytes(self) -> int:
        return self._bytes_written


def run_export_job(job_id: str) -> bool:
    """Worker body. Opens its own session so the caller can schedule
    this as a local BackgroundTask or from the independent AI job.

    The compare-and-set claim is atomic on every dialect; False means another
    executor owns the job or it is no longer runnable.
    """
    Session = get_session_factory()
    with Session() as session:
        claimed = session.execute(
            update(AuditExportJob)
            .where(
                AuditExportJob.id == job_id,
                AuditExportJob.status.in_(
                    (AuditExportJobStatus.PENDING, AuditExportJobStatus.FAILED)
                ),
            )
            .values(
                status=AuditExportJobStatus.RUNNING,
                started_at=datetime.now(UTC),
                error=None,
            )
            .execution_options(synchronize_session=False)
        ).rowcount
        session.commit()
        if claimed != 1:
            logger.info("audit export job %s is not runnable; skipping run", job_id)
            return False
        job = session.get(AuditExportJob, job_id)
        if job is None:
            return True

        try:
            membership = (
                session.get(CompanyMembership, job.requested_by_membership_id)
                if job.requested_by_membership_id
                else None
            )
            company = session.get(Company, job.company_id)
            user = (
                session.get(User, membership.user_id)
                if membership is not None
                else None
            )
            if (
                membership is None
                or company is None
                or user is None
                or membership.company_id != company.id
                or not membership.is_active
            ):
                raise RuntimeError("Audit export requester is no longer an active tenant member.")
            context = SessionContext(
                company=company,
                user=user,
                membership=membership,
            )
            stmt = (
                select(AuditEvent)
                .where(
                    AuditEvent.company_id == job.company_id,
                    visible_ip_audit_events_filter(session, context=context),
                )
                .order_by(AuditEvent.created_at.asc(), AuditEvent.id.asc())
            )
            if job.since is not None:
                stmt = stmt.where(AuditEvent.created_at >= job.since)
            if job.until is not None:
                stmt = stmt.where(AuditEvent.created_at <= job.until)
            if job.action_filter:
                stmt = stmt.where(AuditEvent.action == job.action_filter)
            if job.row_limit:
                stmt = stmt.limit(min(job.row_limit, 500_000))

            events = list(session.scalars(stmt))
            fmt = (job.format or "jsonl").lower()
            job_company_id = job.company_id
            row_count = len(events)
            if fmt == "csv":
                gen = _iter_events_csv(events)
                ext = "csv"
            else:
                gen = _iter_events_jsonl(events)
                ext = "jsonl"

            stream = _BytesIterStream(gen)
            stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
            filename = f"audit-{stamp}.{ext}"
            _release_read_only_tx_before_io(session)
            stored = persist_workspace_attachment(
                company_id=job_company_id,
                workspace_id="audit-exports",
                attachment_id=job_id,
                filename=filename,
                stream=stream,
                namespace="exports",
            )

            job = session.get(AuditExportJob, job_id)
            if job is None:
                return True
            job.storage_key = stored.storage_key
            job.size_bytes = stored.size_bytes
            job.row_count = row_count
            job.status = AuditExportJobStatus.COMPLETED
            job.completed_at = datetime.now(UTC)
            session.commit()
        except Exception as exc:  # noqa: BLE001
            logger.exception("audit export job %s failed", job_id)
            session.rollback()
            failed_job = session.get(AuditExportJob, job_id)
            if failed_job is not None:
                failed_job.status = AuditExportJobStatus.FAILED
                failed_job.error = redact_provider_error(exc)
                failed_job.completed_at = datetime.now(UTC)
                session.commit()
    return True


# The synchronous export must finish inside the 120 s request ceiling that
# Cloud Run and the web client's download both apply, so one download holds at
# most this many rows. A wider window is refused with a typed 422 before any
# byte is sent; tenants that need more use POST /api/admin/audit/export/async.
AUDIT_EXPORT_MAX_ROWS = 50_000
# Rows fetched per server-side cursor round trip while the file streams.
AUDIT_EXPORT_BATCH_SIZE = 1_000
AUDIT_EXPORT_ROW_CAP_PROBLEM = "audit_export_row_cap_exceeded"

_SYNC_AUDIT_COLUMNS = [
    "id",
    "created_at",
    "company_id",
    "actor_type",
    "actor_membership_id",
    "actor_label",
    "matter_id",
    "action",
    "target_type",
    "target_id",
    "result",
    "metadata",
    "request_id",
]


class AuditExportCapExceededDuringStream(RuntimeError):
    """More rows appeared mid-stream than the cap allows; abort, never truncate."""


def parse_iso_timestamp(value: str | None, *, field: str) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValidationDomainError(f"{field} must be an ISO-8601 timestamp.") from exc


def _event_row(event: AuditEvent) -> dict[str, object]:
    return {
        "id": event.id,
        "created_at": event.created_at.isoformat(),
        "company_id": event.company_id,
        "actor_type": event.actor_type,
        "actor_membership_id": event.actor_membership_id,
        "actor_label": event.actor_label,
        "matter_id": event.matter_id,
        "action": event.action,
        "target_type": event.target_type,
        "target_id": event.target_id,
        "result": event.result,
        "metadata": (json.loads(event.metadata_json) if event.metadata_json else None),
        "request_id": event.request_id,
    }


def _stream_audit_events(
    filters: list[Any],
    *,
    row_bound: int,
    cap_enforced: bool,
    batch_size: int = AUDIT_EXPORT_BATCH_SIZE,
) -> Iterator[AuditEvent]:
    """Yield the window's rows in (created_at, id) order from a server-side
    cursor, holding at most one batch of ORM rows in memory at a time.

    The request session is finalized when the route returns, so the stream
    reads through its own short-lived session.
    """
    stmt = (
        select(AuditEvent)
        .where(*filters)
        .order_by(AuditEvent.created_at.asc(), AuditEvent.id.asc())
        .limit(row_bound + 1 if cap_enforced else row_bound)
        .execution_options(yield_per=batch_size)
    )
    with get_session_factory()() as session:
        emitted = 0
        for event in session.scalars(stmt):
            if emitted == row_bound:
                raise AuditExportCapExceededDuringStream(
                    f"Audit export window grew past {row_bound} rows while streaming."
                )
            emitted += 1
            yield event


def prepare_sync_audit_export(
    session: Session,
    *,
    context: SessionContext,
    since: str | None = None,
    until: str | None = None,
    action: str | None = None,
    limit: int | None = None,
    fmt: FormatLiteral = "jsonl",
    max_rows: int = AUDIT_EXPORT_MAX_ROWS,
    batch_size: int = AUDIT_EXPORT_BATCH_SIZE,
    row_serializer: Callable[[AuditEvent], dict[str, object]] = _event_row,
    audit_recorder: Callable[..., Any] = record_from_context,
) -> tuple[Iterator[bytes], str, str]:
    since_dt = parse_iso_timestamp(since, field="since")
    until_dt = parse_iso_timestamp(until, field="until")
    if since_dt is None and until_dt is None:
        until_dt = datetime.now(UTC)
        since_dt = until_dt - timedelta(days=30)
    elif until_dt is None:
        until_dt = datetime.now(UTC)

    filters: list[Any] = [
        AuditEvent.company_id == context.company.id,
        visible_ip_audit_events_filter(session, context=context),
    ]
    if since_dt is not None:
        filters.append(AuditEvent.created_at >= since_dt)
    filters.append(AuditEvent.created_at <= until_dt)
    if action:
        filters.append(AuditEvent.action == action)

    explicit_limit = limit is not None and 0 < limit <= max_rows
    row_bound = limit if explicit_limit and limit is not None else max_rows
    matched = (
        session.scalar(
            select(func.count()).select_from(
                select(AuditEvent.id).where(*filters).limit(row_bound + 1).subquery()
            )
        )
        or 0
    )
    metadata: dict[str, object] = {
        "since": since_dt.isoformat() if since_dt else None,
        "until": until_dt.isoformat(),
        "action_filter": action,
        "format": fmt,
    }
    if matched > row_bound and not explicit_limit:
        audit_recorder(
            session,
            context,
            action="audit.exported",
            target_type="audit_export",
            target_id=None,
            result=AuditResult.DENIED,
            metadata={
                **metadata,
                "reason": AUDIT_EXPORT_ROW_CAP_PROBLEM,
                "row_cap": max_rows,
            },
            commit=True,
        )
        raise UnprocessableDomainError(
            (
                f"This export matches more than {max_rows:,} audit events, "
                "the most one download can hold. Narrow the Since and Until dates "
                "or add an action filter, then download again."
            ),
            problem_type=AUDIT_EXPORT_ROW_CAP_PROBLEM,
            extras={"row_cap": max_rows},
        )
    row_count = min(matched, row_bound)

    audit_recorder(
        session,
        context,
        action="audit.exported",
        target_type="audit_export",
        target_id=None,
        metadata={**metadata, "row_count": row_count},
        commit=True,
    )
    events = _stream_audit_events(
        filters,
        row_bound=row_bound,
        cap_enforced=not explicit_limit,
        batch_size=batch_size,
    )

    stamp = datetime.now(UTC).strftime("%Y%m%d")
    filename_base = f"audit-{context.company.slug}-{stamp}"

    if fmt == "csv":

        def iter_csv() -> Iterator[bytes]:
            buffer = io.StringIO()
            writer = csv.DictWriter(buffer, fieldnames=_SYNC_AUDIT_COLUMNS)
            writer.writeheader()
            pending = 0
            for event in events:
                row = row_serializer(event)
                row["metadata"] = (
                    json.dumps(row["metadata"], separators=(",", ":"))
                    if row["metadata"] is not None
                    else ""
                )
                writer.writerow(csv_safe_mapping(row))
                pending += 1
                if pending == batch_size:
                    yield buffer.getvalue().encode("utf-8")
                    buffer.seek(0)
                    buffer.truncate()
                    pending = 0
            yield buffer.getvalue().encode("utf-8")

        return iter_csv(), "text/csv", f"{filename_base}.csv"

    def iter_jsonl() -> Iterator[bytes]:
        lines: list[str] = []
        for event in events:
            lines.append(json.dumps(row_serializer(event), separators=(",", ":")) + "\n")
            if len(lines) == batch_size:
                yield "".join(lines).encode("utf-8")
                lines.clear()
        if lines:
            yield "".join(lines).encode("utf-8")

    return iter_jsonl(), "application/x-ndjson", f"{filename_base}.jsonl"


__all__ = [
    "AUDIT_EXPORT_BATCH_SIZE",
    "AUDIT_EXPORT_MAX_ROWS",
    "AUDIT_EXPORT_ROW_CAP_PROBLEM",
    "AuditExportCapExceededDuringStream",
    "FormatLiteral",
    "_event_row",
    "enqueue_export",
    "get_export_job",
    "list_export_jobs",
    "parse_iso_timestamp",
    "prepare_sync_audit_export",
    "read_export_bytes",
    "run_export_job",
    "visible_ip_audit_events_filter",
]
