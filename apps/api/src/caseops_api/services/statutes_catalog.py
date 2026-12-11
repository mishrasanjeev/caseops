"""Statute catalog, curator verification, and matter-reference service."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, date, datetime
from hashlib import sha256
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from caseops_api.core.errors import (
    ConflictError,
    NotFoundError,
    UnprocessableDomainError,
    ValidationDomainError,
)
from caseops_api.db.models import (
    Matter,
    MatterStatuteReference,
    Statute,
    StatuteSection,
    StatuteSourceVersion,
)
from caseops_api.schemas.legal_updates import (
    LegalUpdateSourceRunRecord,
    StatuteAmendmentHistoryResponse,
)
from caseops_api.schemas.source_actions import SourceActionRecord
from caseops_api.schemas.statute_content import StatuteTable
from caseops_api.services.audit import record_from_context
from caseops_api.services.india_code_links import (
    normalise_india_code_act_url,
    normalise_india_code_text,
    normalise_india_code_url,
)
from caseops_api.services.legal_update_sources import (
    list_statute_amendment_history,
    source_run_record,
    sync_source,
)
from caseops_api.services.matter_access import assert_access
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.session_context import SessionContext
from caseops_api.services.source_actions import inspect_source_target_action
from caseops_api.services.statute_selection import (
    is_selectable_statute_section,
    selectable_statute_section_sql,
)


class StatuteRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    short_name: str
    long_name: str
    enacted_year: int | None
    jurisdiction: str
    source_url: str | None
    issuing_body: str | None = None
    source_category: str = "consolidated_statute"
    source_status: str = "unverified"
    legal_status: str = "enacted"
    verification_status: str = "unverified"
    publication_date: date | None = None
    effective_from: date | None = None
    effective_to: date | None = None
    source_retrieved_at: datetime | None = None
    source_sha256: str | None = None
    exact_source_version: str | None = None
    history_status: str = "current_text_only"
    is_active: bool

    @model_validator(mode="after")
    def current_india_code_link(self) -> StatuteRecord:
        self.source_url = normalise_india_code_act_url(self.source_url, statute_id=self.id)
        return self


class StatuteListItem(BaseModel):
    """Statute with a section_count denormalised for the list view."""

    id: str
    short_name: str
    long_name: str
    enacted_year: int | None
    jurisdiction: str
    source_url: str | None
    # "repealed" marks a retained historical edition, never current law.
    legal_status: str
    section_count: int
    catalog_section_count: int
    coverage_label: str

    @model_validator(mode="after")
    def current_india_code_link(self) -> StatuteListItem:
        self.source_url = normalise_india_code_act_url(self.source_url, statute_id=self.id)
        return self


class StatuteListResponse(BaseModel):
    statutes: list[StatuteListItem]
    total_section_count: int
    total_catalog_section_count: int
    coverage_label: str = "Verified statutory text only"


class StatuteSectionRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    statute_id: str
    section_number: str
    section_label: str | None
    section_text: str | None
    section_text_source: str | None = None
    editorial_notes: str | None = None
    case_annotations: str | None = None
    ai_explanation: str | None = None
    is_provisional: bool = False
    verification_status: str = "unverified"
    source_sha256: str | None = None
    source_publisher: str | None = None
    issuing_body: str | None = None
    source_category: str = "consolidated_statute"
    source_status: str = "unverified"
    legal_status: str = "enacted"
    publication_date: date | None = None
    effective_from: date | None = None
    effective_to: date | None = None
    amendment_metadata_json: dict = Field(default_factory=dict)
    history_status: str = "current_text_only"
    exact_source_version: str | None = None
    source_locator_type: str = "unavailable"
    source_policy_json: dict = Field(default_factory=dict, exclude=True)
    structured_tables: list[StatuteTable] = Field(default_factory=list, max_length=20)
    link_health_status: str = "not_checked"
    link_last_checked_at: datetime | None = None
    link_last_error: str | None = None
    source_retrieved_at: datetime | None = None
    section_text_fetched_at: datetime | None = Field(default=None, exclude=True)
    source_version: int = 1
    verified_at: datetime | None = None
    quarantine_reason: str | None = None
    source_action: SourceActionRecord | None = None
    section_url: str | None
    parent_section_id: str | None
    ordinal: int

    @model_validator(mode="after")
    def fail_closed_source(self) -> StatuteSectionRecord:
        self.section_url = normalise_india_code_url(self.section_url, statute_id=self.statute_id)
        self.editorial_notes = normalise_india_code_text(self.editorial_notes)
        self.source_retrieved_at = self.source_retrieved_at or getattr(
            self, "section_text_fetched_at", None
        )
        complete_provenance = bool(
            self.source_sha256
            and self.source_publisher
            and self.issuing_body
            and self.source_retrieved_at
            and self.exact_source_version
            and self.source_locator_type == "section_deep_link"
            and self.link_health_status == "available"
        )
        authoritative = complete_provenance and self.verification_status in {
            "verified_official",
            "verified_licensed",
        }
        quarantined = self.verification_status in {"quarantined", "retired"}
        if not authoritative:
            self.section_text = None
        # Only verified source-owned content can populate the public table DTO.
        tables = self.source_policy_json.get("structured_tables", []) if authoritative else []
        if not isinstance(tables, list) or len(tables) > 20:
            raise ValueError("Statutory table inventory exceeds source bound")
        self.structured_tables = [StatuteTable.model_validate(table) for table in tables]
        self.source_action = inspect_source_target_action(
            self.section_url if self.source_locator_type == "section_deep_link" else None,
            target_type="statute_section",
            target_id=self.id,
            verified=authoritative,
            quarantined=quarantined,
        )
        return self


class StatuteSectionListItem(BaseModel):
    """Lighter section row for the list endpoint.

    Drops `section_text` (the full body) to keep the list response
    fast — IPC with 511 sections × ~500 chars/section was a 250KB+
    JSON payload that took 30-90s on a cold cache and timed out
    prod-Playwright tests. Callers who need the body fetch the
    section-detail endpoint, which keeps the full StatuteSectionRecord.
    """

    model_config = ConfigDict(from_attributes=True)

    id: str
    statute_id: str
    legal_status: str = "enacted"
    section_number: str
    section_label: str | None
    section_text_source: str | None = None
    is_provisional: bool = False
    verification_status: str = "unverified"
    source_version: int = 1
    quarantine_reason: str | None = None
    source_locator_type: str = "unavailable"
    link_health_status: str = "not_checked"
    link_last_checked_at: datetime | None = None
    source_action: SourceActionRecord | None = None
    section_url: str | None
    parent_section_id: str | None
    ordinal: int

    @model_validator(mode="after")
    def source_contract(self) -> StatuteSectionListItem:
        self.section_url = normalise_india_code_url(self.section_url, statute_id=self.statute_id)
        self.source_action = inspect_source_target_action(
            self.section_url if self.source_locator_type == "section_deep_link" else None,
            target_type="statute_section",
            target_id=self.id,
            verified=(
                self.verification_status in {"verified_official", "verified_licensed"}
                and self.link_health_status == "available"
            ),
            quarantined=self.verification_status in {"quarantined", "retired"},
        )
        return self


class StatuteSectionCatalogListItem(BaseModel):
    """Safe catalog metadata, including rows that are not yet attachable."""

    id: str
    statute_id: str
    legal_status: str = "enacted"
    section_number: str
    section_label: str | None
    ordinal: int
    selection_state: Literal[
        "verified_selectable", "verification_pending", "quarantined", "retired"
    ]


class StatuteSectionsListResponse(BaseModel):
    statute: StatuteRecord
    sections: list[StatuteSectionListItem]
    catalog_sections: list[StatuteSectionCatalogListItem] = Field(default_factory=list)
    verified_section_count: int = 0
    catalog_section_count: int = 0
    coverage_label: str = "Verified statutory text only"


class StatuteSectionDetailResponse(BaseModel):
    statute: StatuteRecord
    section: StatuteSectionRecord
    parent_section: StatuteSectionRecord | None = None
    child_sections: list[StatuteSectionRecord] = Field(default_factory=list)


class StatuteVerificationAuditResponse(BaseModel):
    total: int
    verified: int
    unverified: int
    quarantined: int
    provisional: int
    ai_generated: int
    suspect_records: int


class StatuteVerificationRequest(BaseModel):
    status: Literal[
        "verified_official",
        "verified_licensed",
        "unverified",
        "quarantined",
        "retired",
    ]
    expected_source_version: int = Field(ge=1)
    reason: str | None = Field(default=None, max_length=500)


class StatuteSourceVersionProposalRequest(BaseModel):
    expected_source_version: int = Field(ge=1)
    candidate_text: str = Field(min_length=20)
    source_url: str = Field(min_length=8, max_length=500)
    source_publisher: str = Field(min_length=2, max_length=160)
    issuing_body: str = Field(min_length=2, max_length=160)
    source_category: str = "consolidated_statute"
    source_status: Literal["official", "licensed"]
    legal_status: Literal["enacted", "advisory", "draft", "repealed"] = "enacted"
    source_locator_type: Literal["section_deep_link"]
    exact_source_version: str = Field(min_length=1, max_length=160)
    retrieved_at: datetime
    publication_date: date | None = None
    effective_from: date | None = None
    effective_to: date | None = None
    amendment_metadata: dict = Field(default_factory=dict)
    source_policy: dict = Field(default_factory=dict)


class StatuteSourceVersionDecisionRequest(BaseModel):
    expected_source_version: int = Field(ge=1)
    decision: Literal["approve", "reject"]
    reason: str = Field(min_length=5, max_length=500)


class StatuteSourceVersionRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    section_id: str
    proposed_source_version: int
    candidate_text: str
    candidate_sha256: str
    source_url: str
    source_publisher: str
    issuing_body: str
    source_category: str
    source_status: str
    legal_status: str
    source_locator_type: str
    exact_source_version: str
    retrieved_at: datetime
    publication_date: date | None
    effective_from: date | None
    effective_to: date | None
    amendment_metadata_json: dict
    diff_unified: str
    status: str
    proposed_by_membership_id: str | None
    proposed_at: datetime
    reviewed_by_membership_id: str | None
    reviewed_at: datetime | None
    review_reason: str | None


class StatuteSourceVersionListResponse(BaseModel):
    versions: list[StatuteSourceVersionRecord]


class StatuteSourceConflictCreateRequest(BaseModel):
    expected_source_version: int = Field(ge=1)
    disputed_facts: dict
    source_versions: list[dict] = Field(min_length=2)
    authority_rank: dict
    affected_records: list[dict] = Field(default_factory=list)
    impact_scan: dict = Field(default_factory=dict)


class StatuteSourceConflictDecisionRequest(BaseModel):
    decision: str = Field(min_length=10, max_length=2_000)


class StatuteSourceConflictRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    section_id: str
    disputed_facts_json: dict
    source_versions_json: list
    authority_rank_json: dict
    affected_records_json: list
    impact_scan_json: dict
    status: str
    decision: str | None
    decision_by_membership_id: str | None
    decided_at: datetime | None
    created_by_membership_id: str | None
    created_at: datetime


class StatuteLinkHealthRecord(BaseModel):
    section_id: str
    source_version: int
    status: str
    checked_at: datetime
    error_class: str | None


class StatuteVerificationSectionListResponse(BaseModel):
    sections: list[StatuteSectionRecord]


class MatterStatuteReferenceRecord(BaseModel):
    id: str
    matter_id: str
    section_id: str
    statute_id: str
    statute_short_name: str
    section_number: str
    section_label: str | None
    section_url: str | None
    # The attached provision's own status; "repealed" is never current law.
    legal_status: str
    relevance: str  # 'cited' | 'opposing' | 'context'
    notes: str | None
    created_at: str


class MatterStatuteReferenceListResponse(BaseModel):
    matter_id: str
    references: list[MatterStatuteReferenceRecord]


class MatterStatuteReferenceCreateRequest(BaseModel):
    section_id: str
    relevance: str = "cited"
    notes: str | None = None


def list_active_statutes(session: Session) -> StatuteListResponse:
    rows = session.execute(
        select(
            Statute,
            func.count(StatuteSection.id).label("catalog_section_count"),
            func.count(StatuteSection.id)
            .filter(selectable_statute_section_sql())
            .label("verified_section_count"),
        )
        .outerjoin(
            StatuteSection,
            (StatuteSection.statute_id == Statute.id) & (StatuteSection.is_active.is_(True)),
        )
        .where(Statute.is_active.is_(True))
        .group_by(Statute.id)
        .order_by(Statute.short_name)
    ).all()
    items: list[StatuteListItem] = []
    total = 0
    for row in rows:
        statute: Statute = row[0]
        catalog_count = int(row[1] or 0)
        count = int(row[2] or 0)
        total += count
        items.append(
            StatuteListItem(
                id=statute.id,
                short_name=statute.short_name,
                long_name=statute.long_name,
                enacted_year=statute.enacted_year,
                jurisdiction=statute.jurisdiction,
                source_url=statute.source_url,
                legal_status=statute.legal_status,
                section_count=count,
                catalog_section_count=catalog_count,
                coverage_label=f"{count} verified of {catalog_count} catalogued sections",
            )
        )
    return StatuteListResponse(
        statutes=items,
        total_section_count=total,
        total_catalog_section_count=sum(item.catalog_section_count for item in items),
    )


def sync_legal_update_source(
    session: Session,
    *,
    source_key: str,
    limit: int,
    context: SessionContext,
    sync_fn: Callable[..., Any] = sync_source,
) -> LegalUpdateSourceRunRecord:
    run = sync_fn(
        session,
        source_key=source_key,
        limit=max(1, min(limit, 500)),
        context=context,
        run_watchlists=True,
    )
    session.commit()
    return source_run_record(run)


def build_statute_verification_audit(session: Session) -> StatuteVerificationAuditResponse:
    sections = list(session.scalars(select(StatuteSection)).all())
    suspect = 0
    for section in sections:
        body = section.section_text or ""
        if (
            section.section_text_source in {"model_generated", "haiku_generated"}
            or "\ufffd" in body
            or (body and len(body.strip()) < 20)
        ):
            suspect += 1
    return StatuteVerificationAuditResponse(
        total=len(sections),
        verified=sum(
            s.verification_status in {"verified_official", "verified_licensed"} for s in sections
        ),
        unverified=sum(s.verification_status == "unverified" for s in sections),
        quarantined=sum(s.verification_status == "quarantined" for s in sections),
        provisional=sum(bool(s.is_provisional) for s in sections),
        ai_generated=sum(
            s.section_text_source in {"model_generated", "haiku_generated"} for s in sections
        ),
        suspect_records=suspect,
    )


def apply_statute_section_verification(
    session: Session,
    *,
    context: SessionContext,
    section_id: str,
    payload: StatuteVerificationRequest,
) -> StatuteSectionRecord:
    section = session.scalar(
        select(StatuteSection).where(StatuteSection.id == section_id).with_for_update()
    )
    if section is None:
        raise NotFoundError("Statute section not found.")
    if section.source_version != payload.expected_source_version:
        raise ConflictError("Statute source version changed; reload before reviewing.")
    if payload.status in {"verified_official", "verified_licensed"}:
        raise ConflictError(
            "Direct verification is disabled. Propose an immutable source version "
            "and obtain approval from a different legal reviewer."
        )
    elif payload.status in {"quarantined", "retired"}:
        if not (payload.reason or "").strip():
            raise UnprocessableDomainError("A quarantine reason is required.")
        section.verified_at = None
        section.verified_by_membership_id = None
        section.quarantined_at = datetime.now(UTC)
        section.quarantine_reason = payload.reason.strip()
        section.is_provisional = True
    else:
        section.verified_at = None
        section.verified_by_membership_id = None
        section.quarantined_at = None
        section.quarantine_reason = payload.reason.strip() if payload.reason else None
        section.is_provisional = True
    previous_status = section.verification_status
    section.verification_status = payload.status
    section.source_version += 1
    record_from_context(
        session,
        context,
        action="statute_section.verification_changed",
        target_type="statute_section",
        target_id=section.id,
        metadata={
            "previous_verification_status": previous_status,
            "verification_status": payload.status,
            "source_version": section.source_version,
            "has_source_hash": bool(section.source_sha256),
            "reason_sha256": (
                sha256((payload.reason or "").encode("utf-8")).hexdigest()
                if payload.reason
                else None
            ),
        },
    )
    session.commit()
    session.refresh(section)
    return StatuteSectionRecord.model_validate(section)


def list_curator_statute_sections(
    session: Session,
    *,
    statute_id: str | None = None,
    verification_status: str | None = None,
    limit: int = 100,
) -> StatuteVerificationSectionListResponse:
    stmt = select(StatuteSection).order_by(
        StatuteSection.statute_id,
        StatuteSection.ordinal,
        StatuteSection.section_number,
    )
    if statute_id:
        stmt = stmt.where(StatuteSection.statute_id == statute_id)
    if verification_status:
        stmt = stmt.where(StatuteSection.verification_status == verification_status)
    rows = list(session.scalars(stmt.limit(max(1, min(limit, 500)))).all())
    return StatuteVerificationSectionListResponse(
        sections=[StatuteSectionRecord.model_validate(row) for row in rows]
    )


def list_statute_source_versions(
    session: Session,
    *,
    section_id: str,
) -> StatuteSourceVersionListResponse:
    if session.get(StatuteSection, section_id) is None:
        raise NotFoundError("Statute section not found.")
    rows = list(
        session.scalars(
            select(StatuteSourceVersion)
            .where(StatuteSourceVersion.section_id == section_id)
            .order_by(StatuteSourceVersion.proposed_at.desc())
        ).all()
    )
    return StatuteSourceVersionListResponse(
        versions=[StatuteSourceVersionRecord.model_validate(row) for row in rows]
    )


def _active_statute_or_404(session: Session, *, statute_id: str) -> Statute:
    statute = session.scalar(select(Statute).where(Statute.id == statute_id))
    if statute is None or not statute.is_active:
        raise NotFoundError(f"Statute {statute_id!r} not found.")
    return statute


def get_active_statute_amendment_history(
    session: Session,
    *,
    statute_id: str,
    limit: int = 50,
) -> StatuteAmendmentHistoryResponse:
    _active_statute_or_404(session, statute_id=statute_id)
    return list_statute_amendment_history(
        session,
        statute_id=statute_id,
        limit=limit,
    )


def get_active_statute(session: Session, *, statute_id: str) -> StatuteRecord:
    statute = _active_statute_or_404(session, statute_id=statute_id)
    return StatuteRecord.model_validate(statute)


def list_active_statute_sections(
    session: Session,
    *,
    statute_id: str,
) -> StatuteSectionsListResponse:
    statute = _active_statute_or_404(session, statute_id=statute_id)
    catalog_sections = list(
        session.scalars(
            select(StatuteSection)
            .where(
                StatuteSection.statute_id == statute_id,
                StatuteSection.is_active.is_(True),
            )
            .order_by(StatuteSection.ordinal, StatuteSection.section_number)
        ).all()
    )
    sections = [row for row in catalog_sections if is_selectable_statute_section(row)]

    def catalog_item(row: StatuteSection) -> StatuteSectionCatalogListItem:
        if is_selectable_statute_section(row):
            selection_state: Literal[
                "verified_selectable", "verification_pending", "quarantined", "retired"
            ] = "verified_selectable"
        elif row.verification_status == "quarantined":
            selection_state = "quarantined"
        elif row.verification_status == "retired":
            selection_state = "retired"
        else:
            selection_state = "verification_pending"
        return StatuteSectionCatalogListItem(
            id=row.id,
            statute_id=row.statute_id,
            section_number=row.section_number,
            section_label=row.section_label,
            ordinal=row.ordinal,
            legal_status=row.legal_status,
            selection_state=selection_state,
        )

    return StatuteSectionsListResponse(
        statute=StatuteRecord.model_validate(statute),
        sections=[StatuteSectionListItem.model_validate(s) for s in sections],
        catalog_sections=[catalog_item(s) for s in catalog_sections],
        verified_section_count=len(sections),
        catalog_section_count=len(catalog_sections),
        coverage_label=f"{len(sections)} verified of {len(catalog_sections)} catalogued sections",
    )


def get_active_statute_section(
    session: Session,
    *,
    statute_id: str,
    section_number: str,
) -> StatuteSectionDetailResponse:
    statute = _active_statute_or_404(session, statute_id=statute_id)
    section = session.scalar(
        select(StatuteSection).where(
            StatuteSection.statute_id == statute_id,
            StatuteSection.section_number == section_number,
            StatuteSection.is_active.is_(True),
        )
    )
    if section is None:
        raise NotFoundError(f"Section {section_number!r} not found in {statute.short_name}.")
    parent = None
    if section.parent_section_id:
        parent = session.scalar(
            select(StatuteSection).where(StatuteSection.id == section.parent_section_id)
        )
    children = list(
        session.scalars(
            select(StatuteSection)
            .where(
                StatuteSection.parent_section_id == section.id,
                StatuteSection.is_active.is_(True),
            )
            .order_by(StatuteSection.ordinal, StatuteSection.section_number)
        ).all()
    )
    return StatuteSectionDetailResponse(
        statute=StatuteRecord.model_validate(statute),
        section=StatuteSectionRecord.model_validate(section),
        parent_section=(StatuteSectionRecord.model_validate(parent) if parent else None),
        child_sections=[StatuteSectionRecord.model_validate(c) for c in children],
    )


def _serialise_matter_ref(
    ref: MatterStatuteReference,
    section: StatuteSection,
    statute: Statute,
) -> MatterStatuteReferenceRecord:
    return MatterStatuteReferenceRecord(
        id=ref.id,
        matter_id=ref.matter_id,
        section_id=ref.section_id,
        statute_id=statute.id,
        statute_short_name=statute.short_name,
        section_number=section.section_number,
        section_label=section.section_label,
        section_url=normalise_india_code_url(section.section_url, statute_id=statute.id),
        legal_status=section.legal_status,
        relevance=ref.relevance,
        notes=ref.notes,
        created_at=ref.created_at.isoformat(),
    )


def _scoped_matter_or_404(
    session: Session,
    *,
    matter_id: str,
    context: SessionContext,
) -> Matter:
    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id).where(Matter.company_id == context.company.id)
    )
    if matter is None:
        raise NotFoundError("Matter not found.")
    assert_access(session, context=context, matter=matter)
    return matter


def list_matter_attached_statute_references(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> MatterStatuteReferenceListResponse:
    matter = _scoped_matter_or_404(session, matter_id=matter_id, context=context)
    rows = list(
        session.execute(
            select(MatterStatuteReference, StatuteSection, Statute)
            .join(
                StatuteSection,
                StatuteSection.id == MatterStatuteReference.section_id,
            )
            .join(Statute, Statute.id == StatuteSection.statute_id)
            .where(MatterStatuteReference.matter_id == matter.id)
            .order_by(
                Statute.short_name,
                StatuteSection.ordinal,
                StatuteSection.section_number,
            )
        ).all()
    )
    return MatterStatuteReferenceListResponse(
        matter_id=matter.id,
        references=[_serialise_matter_ref(ref, section, statute) for ref, section, statute in rows],
    )


def attach_matter_statute_reference(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: MatterStatuteReferenceCreateRequest,
) -> MatterStatuteReferenceRecord:
    matter = _scoped_matter_or_404(session, matter_id=matter_id, context=context)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="add a statute reference to this matter",
    )
    section = session.scalar(
        select(StatuteSection).where(
            StatuteSection.id == payload.section_id,
            StatuteSection.is_active.is_(True),
        )
    )
    if section is None:
        raise NotFoundError(f"Statute section {payload.section_id!r} not found.")
    statute = session.scalar(select(Statute).where(Statute.id == section.statute_id))
    if statute is None or not statute.is_active:
        raise NotFoundError("Parent statute for this section is missing.")
    if not is_selectable_statute_section(section):
        raise ConflictError(
            {
                "type": "statute_section_not_verified",
                "message": (
                    "This provision is catalogued but does not yet have complete "
                    "source-verified text, lineage, and an available section-level link. "
                    "It cannot be attached to a Matter."
                ),
            }
        )

    relevance = (payload.relevance or "cited").strip().lower()
    if relevance not in {"cited", "opposing", "context"}:
        raise ValidationDomainError("relevance must be one of 'cited' | 'opposing' | 'context'.")
    existing = session.scalar(
        select(MatterStatuteReference).where(
            MatterStatuteReference.matter_id == matter.id,
            MatterStatuteReference.section_id == section.id,
            MatterStatuteReference.relevance == relevance,
        )
    )
    if existing is not None:
        return _serialise_matter_ref(existing, section, statute)

    ref = MatterStatuteReference(
        matter_id=matter.id,
        section_id=section.id,
        relevance=relevance,
        added_by_membership_id=context.membership.id,
        notes=payload.notes,
    )
    session.add(ref)
    session.commit()
    session.refresh(ref)
    return _serialise_matter_ref(ref, section, statute)


def remove_matter_statute_reference(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    reference_id: str,
) -> None:
    matter = _scoped_matter_or_404(session, matter_id=matter_id, context=context)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="remove a statute reference from this matter",
    )
    ref = session.scalar(
        select(MatterStatuteReference).where(
            MatterStatuteReference.id == reference_id,
            MatterStatuteReference.matter_id == matter.id,
        )
    )
    if ref is None:
        raise NotFoundError("Statute reference not found on this matter.")
    session.delete(ref)
    session.commit()


__all__ = [
    "MatterStatuteReferenceCreateRequest",
    "MatterStatuteReferenceListResponse",
    "MatterStatuteReferenceRecord",
    "StatuteLinkHealthRecord",
    "StatuteListItem",
    "StatuteListResponse",
    "StatuteRecord",
    "StatuteSectionCatalogListItem",
    "StatuteSectionDetailResponse",
    "StatuteSectionListItem",
    "StatuteSectionRecord",
    "StatuteSectionsListResponse",
    "StatuteSourceConflictCreateRequest",
    "StatuteSourceConflictDecisionRequest",
    "StatuteSourceConflictRecord",
    "StatuteSourceVersionDecisionRequest",
    "StatuteSourceVersionListResponse",
    "StatuteSourceVersionProposalRequest",
    "StatuteSourceVersionRecord",
    "StatuteVerificationAuditResponse",
    "StatuteVerificationRequest",
    "StatuteVerificationSectionListResponse",
    "apply_statute_section_verification",
    "attach_matter_statute_reference",
    "build_statute_verification_audit",
    "get_active_statute",
    "get_active_statute_amendment_history",
    "get_active_statute_section",
    "list_active_statute_sections",
    "list_active_statutes",
    "list_curator_statute_sections",
    "list_matter_attached_statute_references",
    "list_statute_source_versions",
    "remove_matter_statute_reference",
    "sync_legal_update_source",
]
