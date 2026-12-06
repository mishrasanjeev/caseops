"""Registry sync from the public Trade Marks Journal.

IP India has no API, and its e-Register, e-Status and public search are gated
by a CAPTCHA and a one-time password, so CaseOps never queries them. What the
office does publish openly is the weekly Trade Marks Journal, which the journal
feed already downloads into a shared public store.

This stage runs after that feed, for each workspace that switched registry sync
on with the journal as its provider. It makes no external request:

1. It finds the workspace's IP India trade mark applications whose application
   number appears in a parsed journal advertisement.
2. A first match becomes a candidate registry link carrying what the journal
   printed. Nothing else happens until a member confirms or rejects the match.
3. For a confirmed link, each advertisement becomes one registry snapshot
   through the canonical writer, so every published value arrives as a
   difference a member accepts, rejects, maps or defers.

It reports only what an advertisement states: the journal number and date, and
the proprietor, classes, filing date and mark as printed. It never sets a
status, because the journal is not the register.
"""

from __future__ import annotations

import copy
import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from fastapi import HTTPException
from sqlalchemy import and_, exists, literal, or_, select
from sqlalchemy.orm import Session

from caseops_api.core.settings import Settings, get_settings
from caseops_api.db.models import (
    Company,
    CompanyMembership,
    IpIdentifier,
    IpIncidentKillSwitch,
    IpPublicJournalDocument,
    IpPublicJournalEntry,
    IpRegistryLink,
    IpRegistrySyncAttempt,
    IpWorkspaceConfiguration,
    TrademarkApplication,
)
from caseops_api.schemas.ip_registry import (
    IpRegistryLinkCreateRequest,
    IpRegistryManualSnapshotRequest,
)
from caseops_api.services.ip_capability_catalog import assert_ip_rollout_enabled
from caseops_api.services.ip_india_journal_parser import PARSER_VERSION
from caseops_api.services.ip_india_journal_source import SOURCE_KEY
from caseops_api.services.ip_journal_feed import PUBLISHER
from caseops_api.services.provider_adapter_catalog import JOURNAL_REGISTRY_PROVIDER_KEY
from caseops_api.services.session_context import SessionContext

logger = logging.getLogger(__name__)

REGISTRY_FEATURE_ID = "registry_sync"
IPINDIA_JURISDICTION = "IN"
IPINDIA_OFFICE = "IP India"
CAPTURE_METHOD = "public_journal_feed"
CAPABILITY_VERSION = "tm-journal-publication-v1"
IDEMPOTENCY_PREFIX = "tm-journal-"
# One workspace's share of one scheduled pass. The rest waits for the next pass.
MAX_PAIRS_PER_WORKSPACE = 200


@dataclass(slots=True)
class JournalRegistrySyncResult:
    status: str
    workspaces: dict[str, int] = field(default_factory=dict)
    candidate_links_created: int = 0
    snapshots_recorded: int = 0
    differences_raised: int = 0
    skipped_inaccessible: int = 0
    failed_pairs: int = 0


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def journal_registry_sync_configurations(session: Session) -> list[IpWorkspaceConfiguration]:
    """Workspaces that switched registry sync on with the journal as provider.

    The same four facts the workspace enable step required: workspace on,
    registry sync listed, this provider permitted, and its terms accepted.
    """

    rows = session.scalars(
        select(IpWorkspaceConfiguration)
        .where(IpWorkspaceConfiguration.workspace_enabled.is_(True))
        .order_by(IpWorkspaceConfiguration.company_id)
    )
    return [row for row in rows if _opted_in(row)]


def _opted_in(row: IpWorkspaceConfiguration) -> bool:
    return (
        row.workspace_enabled
        and row.provider_terms_accepted_at is not None
        and REGISTRY_FEATURE_ID in (row.enabled_automations_json or [])
        and JOURNAL_REGISTRY_PROVIDER_KEY in (row.provider_keys_json or [])
    )


def _run_as_context(
    session: Session, configuration: IpWorkspaceConfiguration
) -> SessionContext | None:
    """The member who accepted the provider terms, if still active.

    The stage acts with that member's permissions and record access, so an
    ethical wall that hides a docket from them hides it from the sync too.
    """

    membership_id = (
        configuration.provider_terms_accepted_by_membership_id
        or configuration.updated_by_membership_id
    )
    membership = session.scalar(
        select(CompanyMembership).where(
            CompanyMembership.id == membership_id,
            CompanyMembership.company_id == configuration.company_id,
        )
    )
    company = session.get(Company, configuration.company_id)
    if (
        membership is None
        or company is None
        or not membership.is_active
        or not membership.user.is_active
    ):
        return None
    return SessionContext(company=company, user=membership.user, membership=membership)


def _pending_pairs(session: Session, *, company_id: str) -> list[tuple[str, str, str, str]]:
    """(application id, docket id, application number as held, journal entry id).

    A pair is pending when the application has no journal link yet, or its link
    is confirmed and this advertisement has not been recorded against it. A
    candidate, mismatched or retired link is a member's decision to wait for.
    """

    idempotency_key = literal(IDEMPOTENCY_PREFIX) + IpPublicJournalEntry.id
    recorded = exists().where(
        IpRegistrySyncAttempt.company_id == company_id,
        IpRegistrySyncAttempt.link_id == IpRegistryLink.id,
        IpRegistrySyncAttempt.idempotency_key == idempotency_key,
    )
    statement = (
        select(
            TrademarkApplication.id,
            TrademarkApplication.docket_id,
            IpIdentifier.raw_value,
            IpPublicJournalEntry.id,
        )
        .join(
            IpIdentifier,
            and_(
                IpIdentifier.company_id == company_id,
                IpIdentifier.application_id == TrademarkApplication.id,
                IpIdentifier.identifier_kind == "application",
                IpIdentifier.effective_until.is_(None),
            ),
        )
        .join(
            IpPublicJournalEntry,
            and_(
                IpPublicJournalEntry.application_number == IpIdentifier.normalized_value,
                IpPublicJournalEntry.status == "parsed",
            ),
        )
        .join(
            IpPublicJournalDocument,
            and_(
                IpPublicJournalDocument.id == IpPublicJournalEntry.document_id,
                IpPublicJournalDocument.source_key == SOURCE_KEY,
            ),
        )
        .outerjoin(
            IpRegistryLink,
            and_(
                IpRegistryLink.company_id == company_id,
                IpRegistryLink.docket_id == TrademarkApplication.docket_id,
                IpRegistryLink.application_id == TrademarkApplication.id,
                IpRegistryLink.provider_key == JOURNAL_REGISTRY_PROVIDER_KEY,
                IpRegistryLink.identifier_kind == "application",
                IpRegistryLink.normalized_identifier == IpIdentifier.normalized_value,
            ),
        )
        .where(
            TrademarkApplication.company_id == company_id,
            TrademarkApplication.jurisdiction == IPINDIA_JURISDICTION,
            TrademarkApplication.office == IPINDIA_OFFICE,
            or_(
                IpRegistryLink.id.is_(None),
                and_(IpRegistryLink.match_status == "confirmed", ~recorded),
            ),
        )
        .order_by(
            IpPublicJournalDocument.journal_date,
            IpPublicJournalEntry.entry_index,
            TrademarkApplication.id,
        )
        .limit(MAX_PAIRS_PER_WORKSPACE)
    )
    return [tuple(row) for row in session.execute(statement).all()]


def _published_values(
    entry: IpPublicJournalEntry, document: IpPublicJournalDocument
) -> dict[str, Any]:
    """What the advertisement printed, in the journal's own wording."""

    return {
        "journal_number": document.journal_number,
        "journal_date": document.journal_date.isoformat(),
        "journal_page": entry.journal_page,
        "application_number": entry.application_number,
        "filing_date": entry.filing_date.isoformat() if entry.filing_date else None,
        "mark_text": entry.mark_text,
        "proprietor_name": entry.proprietor_name,
        "class_numbers": list(entry.class_numbers_json or []),
        "registry_office": entry.registry_office,
    }


def _register_record(accepted: dict[str, Any], published: dict[str, Any]) -> dict[str, Any]:
    """Accepted state with only the published values replaced.

    A value the advertisement did not print keeps its accepted value, so it is
    never reported as removed. No status is written: an advertisement is not a
    statement of the application's status on the register.
    """

    record = copy.deepcopy(accepted)
    record["journal_number"] = published["journal_number"]
    record["publication_date"] = published["journal_date"]
    mapping = {
        "mark_text": "mark_name",
        "proprietor_name": "proprietor_as_published",
        "filing_date": "filing_date",
    }
    for source, target in mapping.items():
        if published.get(source):
            record[target] = published[source]
    if published["class_numbers"]:
        record["classes"] = published["class_numbers"]
    return record


def _sync_pair(
    session: Session,
    *,
    context: SessionContext,
    configuration: IpWorkspaceConfiguration,
    application_id: str,
    docket_id: str,
    application_number: str,
    entry_id: str,
    result: JournalRegistrySyncResult,
) -> None:
    from caseops_api.services.ip_registry import create_registry_link, record_manual_snapshot

    entry = session.get(IpPublicJournalEntry, entry_id)
    document = session.get(IpPublicJournalDocument, entry.document_id) if entry else None
    if entry is None or document is None or document.retrieved_at is None:
        return
    published = _published_values(entry, document)
    link = session.scalar(
        select(IpRegistryLink).where(
            IpRegistryLink.company_id == context.company.id,
            IpRegistryLink.docket_id == docket_id,
            IpRegistryLink.application_id == application_id,
            IpRegistryLink.provider_key == JOURNAL_REGISTRY_PROVIDER_KEY,
            IpRegistryLink.identifier_kind == "application",
            IpRegistryLink.normalized_identifier == entry.application_number,
        )
    )
    if link is None:
        create_registry_link(
            session,
            context=context,
            docket_id=docket_id,
            payload=IpRegistryLinkCreateRequest(
                application_id=application_id,
                provider_key=JOURNAL_REGISTRY_PROVIDER_KEY,
                office=IPINDIA_OFFICE,
                jurisdiction=IPINDIA_JURISDICTION,
                identifier_kind="application",
                raw_identifier=application_number,
                source_url=document.source_url,
                # The number is identical; whether it is the right number for
                # this record is the member's decision, so the link starts as
                # a candidate whatever the confidence.
                match_confidence=Decimal("1"),
                match_evidence={
                    "matched_on": "application_number",
                    "method": "exact_identifier_in_public_journal",
                    "public_entry_id": entry.id,
                    "document_sha256": document.content_sha256,
                    "published_values": published,
                },
                terms_version=configuration.provider_terms_version,
                capability_version=CAPABILITY_VERSION,
            ),
        )
        result.candidate_links_created += 1
        return
    if link.match_status != "confirmed":
        return
    outcome = record_manual_snapshot(
        session,
        context=context,
        link_id=link.id,
        payload=IpRegistryManualSnapshotRequest(
            expected_link_version=link.version,
            idempotency_key=f"{IDEMPOTENCY_PREFIX}{entry.id}",
            source_url=document.source_url,
            source_retrieved_at=_aware(document.retrieved_at),
            parser_version=document.parser_version or PARSER_VERSION,
            schema_version=1,
            attribution={
                "publisher": PUBLISHER,
                "capture_method": CAPTURE_METHOD,
                "source_key": SOURCE_KEY,
            },
            raw_snapshot={
                "capture_method": CAPTURE_METHOD,
                "public_entry_id": entry.id,
                "document_file_name": document.file_name,
                "document_sha256": document.content_sha256,
                "entry_text_sha256": entry.text_sha256,
                "pdf_pages": [entry.page_start, entry.page_end],
                "published_values": published,
                "goods_services": entry.goods_services_json or {},
            },
            normalized_snapshot=_register_record(link.accepted_state_json or {}, published),
        ),
        operation_kind="journal_snapshot",
        capture_source=CAPTURE_METHOD,
    )
    if not outcome.idempotent_replay:
        result.snapshots_recorded += 1
        result.differences_raised += len(outcome.diffs)


def _sync_workspace(
    session: Session,
    configuration: IpWorkspaceConfiguration,
    result: JournalRegistrySyncResult,
) -> str:
    company_id = configuration.company_id
    stopped = session.scalar(
        select(IpIncidentKillSwitch.id).where(
            IpIncidentKillSwitch.company_id == company_id,
            IpIncidentKillSwitch.feature_id == REGISTRY_FEATURE_ID,
            IpIncidentKillSwitch.status == "active",
        )
    )
    if stopped is not None:
        return "incident_kill_switch"
    context = _run_as_context(session, configuration)
    if context is None:
        return "actor_unavailable"
    for application_id, docket_id, application_number, entry_id in _pending_pairs(
        session, company_id=company_id
    ):
        try:
            _sync_pair(
                session,
                context=context,
                configuration=configuration,
                application_id=application_id,
                docket_id=docket_id,
                application_number=application_number,
                entry_id=entry_id,
                result=result,
            )
        except HTTPException as exc:
            session.rollback()
            if exc.status_code == 403:
                # The acting member lost registry sync permission.
                return "actor_unavailable"
            if exc.status_code == 404:
                # A record the acting member cannot see, for example behind a wall.
                result.skipped_inaccessible += 1
            else:
                result.failed_pairs += 1
    return "completed"


def run_journal_registry_sync(
    session: Session,
    *,
    settings: Settings | None = None,
) -> JournalRegistrySyncResult:
    """One scheduled pass over every opted-in workspace. Safe to re-run."""

    try:
        assert_ip_rollout_enabled(REGISTRY_FEATURE_ID, settings=settings or get_settings())
    except HTTPException:
        return JournalRegistrySyncResult(status="disabled")
    configuration_ids = [row.id for row in journal_registry_sync_configurations(session)]
    if not configuration_ids:
        return JournalRegistrySyncResult(status="no_workspaces")
    result = JournalRegistrySyncResult(status="ran")
    for configuration_id in configuration_ids:
        # Re-read after earlier commits: the setting may have changed meanwhile.
        configuration = session.get(
            IpWorkspaceConfiguration, configuration_id, populate_existing=True
        )
        if configuration is None or not _opted_in(configuration):
            continue
        try:
            status = _sync_workspace(session, configuration, result)
        except Exception:  # noqa: BLE001 - one workspace must not stop the others
            logger.exception("journal registry sync failed for one workspace")
            session.rollback()
            status = "failed"
        result.workspaces[status] = result.workspaces.get(status, 0) + 1
    return result


__all__ = [
    "CAPABILITY_VERSION",
    "IDEMPOTENCY_PREFIX",
    "JournalRegistrySyncResult",
    "journal_registry_sync_configurations",
    "run_journal_registry_sync",
]
