from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from caseops_api.services.field_validation import (
    validate_calendar_date,
    validate_evidence_reference,
    validate_evidence_reference_list,
    validate_meaningful_text,
)

IpEventKind = Literal[
    "filing",
    "formalities",
    "examination_report",
    "response",
    "show_cause_hearing",
    "acceptance",
    "publication",
    "registration",
    "renewal",
    "refusal",
    "abandonment",
    "restoration",
    "lifecycle_transition",
    "opposition_profile",
    "opposition_applicant_action",
    "opposition_opponent_action",
    "opposition_shared_action",
    "post_registration_profile",
    "post_registration_action",
    "post_registration_recordal_transaction",
    "foreign_associate_instruction_transaction",
    "madrid_action",
    "registry_change",
]
IpEventSource = Literal["manual", "registry", "integration", "system"]
IpCandidateStatus = Literal["candidate", "confirmed", "reconciled", "rejected"]


class IpCorrespondenceMilestones(BaseModel):
    direction: Literal["inward", "outward"]
    received_at: datetime | None = None
    due_at: datetime | None = None
    prepared_at: datetime | None = None
    approved_at: datetime | None = None
    filed_at: datetime | None = None
    accepted_at: datetime | None = None

    @model_validator(mode="after")
    def validate_milestones(self) -> IpCorrespondenceMilestones:
        milestones = [
            self.received_at,
            self.due_at,
            self.prepared_at,
            self.approved_at,
            self.filed_at,
            self.accepted_at,
        ]
        if not any(milestones):
            raise ValueError("Correspondence requires at least one milestone timestamp.")
        if any(value is not None and value.utcoffset() is None for value in milestones):
            raise ValueError("Correspondence milestone timestamps must include a timezone.")
        for value in milestones:
            if value is not None:
                validate_calendar_date(value.date(), field_label="Correspondence milestone date")
        if self.received_at and self.due_at and self.due_at < self.received_at:
            raise ValueError("Correspondence due time cannot precede receipt.")
        outward = [
            value
            for value in (self.prepared_at, self.approved_at, self.filed_at, self.accepted_at)
            if value is not None
        ]
        if any(later < earlier for earlier, later in zip(outward, outward[1:], strict=False)):
            raise ValueError("Outward correspondence milestones must remain chronological.")
        return self


class IpDocketEventCreateRequest(BaseModel):
    expected_lifecycle_version: int = Field(ge=0)
    expected_application_version: int | None = Field(default=None, ge=1)
    application_id: str | None = None
    proceeding_id: str | None = None
    event_kind: IpEventKind
    source: IpEventSource
    source_reference: str | None = Field(default=None, max_length=255)
    effective_at: datetime
    responsible_membership_id: str
    reason: str | None = Field(default=None, max_length=2000)
    evidence_refs: list[str] = Field(default_factory=list, max_length=100)
    document_refs: list[str] = Field(default_factory=list, max_length=100)
    resulting_stage: str | None = Field(default=None, max_length=64)
    resulting_deadline_refs: list[str] = Field(default_factory=list, max_length=100)
    before_phase: str | None = Field(default=None, max_length=64)
    after_phase: str | None = Field(default=None, max_length=64)
    candidate_status: IpCandidateStatus = "confirmed"
    supersedes_event_id: str | None = None
    correction_reason: str | None = Field(default=None, max_length=2000)
    reconciles_event_id: str | None = None
    reconciliation_decision: Literal["same_fact", "keep_separate", "reject_candidate"] | None = None
    acknowledged_exception_codes: list[str] = Field(default_factory=list, max_length=100)
    correspondence: IpCorrespondenceMilestones | None = None
    payload: dict[str, object] = Field(default_factory=dict)

    @field_validator("source_reference", "reason", "correction_reason", mode="before")
    @classmethod
    def strip_optional_text_fields(cls, value: object) -> object:
        if isinstance(value, str):
            cleaned = value.strip()
            return cleaned or None
        return value

    @field_validator("effective_at")
    @classmethod
    def validate_effective_at_range(cls, value: datetime) -> datetime:
        validate_calendar_date(value.date(), field_label="Effective date")
        return value

    @field_validator("source_reference")
    @classmethod
    def validate_source_reference_field(cls, value: str | None) -> str | None:
        return validate_evidence_reference(
            value,
            field_label="Source reference",
            required=False,
            min_length=2,
            max_length=255,
            require_letter=True,
        )

    @field_validator("reason")
    @classmethod
    def validate_reason_field(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Reason",
            required=False,
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("correction_reason")
    @classmethod
    def validate_correction_reason_field(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Correction reason",
            required=False,
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("evidence_refs")
    @classmethod
    def validate_evidence_refs_field(cls, value: list[str]) -> list[str]:
        return validate_evidence_reference_list(
            value,
            field_label="Evidence reference",
            min_length=2,
            max_length=500,
            require_letter=True,
        )

    @field_validator("document_refs")
    @classmethod
    def validate_document_refs_field(cls, value: list[str]) -> list[str]:
        return validate_evidence_reference_list(
            value,
            field_label="Document reference",
            min_length=2,
            max_length=500,
            require_letter=True,
        )

    @field_validator("resulting_deadline_refs")
    @classmethod
    def validate_deadline_refs_field(cls, value: list[str]) -> list[str]:
        return validate_evidence_reference_list(
            value,
            field_label="Deadline reference",
            min_length=2,
            max_length=500,
            require_letter=False,
        )

    @model_validator(mode="after")
    def validate_event_contract(self) -> IpDocketEventCreateRequest:
        if self.application_id and self.proceeding_id:
            raise ValueError("An event can target an application or proceeding, not both.")
        if self.source == "manual" and not (self.reason or "").strip():
            raise ValueError("Manual events require a reason.")
        if self.source == "registry" and not (self.source_reference or "").strip():
            raise ValueError("Registry events require a source reference.")
        if self.supersedes_event_id and not (self.correction_reason or "").strip():
            raise ValueError("Corrected events require a correction reason.")
        if self.reconciles_event_id and self.reconciliation_decision is None:
            raise ValueError("Reconciled events require an explicit decision.")
        if self.reconciliation_decision and not self.reconciles_event_id:
            raise ValueError("A reconciliation decision requires a candidate event.")
        if self.application_id and self.expected_application_version is None:
            raise ValueError("Application events require the expected application version.")
        if not self.application_id and self.expected_application_version is not None:
            raise ValueError("Application version is only valid for an application event.")
        return self


class IpChecklistItem(BaseModel):
    category: Literal["fact", "form", "fee", "document", "approval", "exception"]
    key: str
    label: str
    required: bool
    satisfied: bool
    evidence_refs: list[str] = Field(default_factory=list)


class IpDocketEventPreviewResponse(BaseModel):
    docket_id: str
    lifecycle_version: int
    current_phase: str
    proposed_phase: str | None
    backdated: bool
    recalculation_required: bool
    duplicate_candidate_ids: list[str]
    checklist: list[IpChecklistItem]
    unresolved_exception_codes: list[str]
    operational_effects_are_proposals: Literal[True] = True
    filing_claimed: Literal[False] = False


class IpDocketEventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    docket_id: str
    sequence: int
    application_id: str | None
    proceeding_id: str | None
    recordal_id: str | None
    foreign_associate_instruction_id: str | None
    event_kind: str
    source: str
    source_reference: str | None
    effective_at: datetime
    entered_at: datetime
    responsible_membership_id: str
    entered_by_membership_id: str
    reason: str | None
    evidence_refs_json: list[str]
    document_refs_json: list[str]
    resulting_stage: str | None
    resulting_deadline_refs_json: list[str]
    before_phase: str | None
    after_phase: str | None
    candidate_status: str
    supersedes_event_id: str | None
    correction_reason: str | None
    reconciles_event_id: str | None
    reconciliation_decision: str | None
    payload_json: dict[str, object]
    created_at: datetime


class IpLifecycleTransitionRequest(BaseModel):
    expected_lifecycle_version: int = Field(ge=0)
    to_status: Literal["ready", "abandoned", "transferred", "retired", "closed"]
    effective_at: datetime
    reason: str = Field(min_length=5, max_length=2000)
    outcome: str = Field(min_length=2, max_length=120)
    source: str = Field(min_length=2, max_length=80)
    evidence_ref: str = Field(min_length=2, max_length=512)
    successor_docket_id: str | None = None
    acknowledged_exception_codes: list[str] = Field(default_factory=list, max_length=100)
    second_approver_membership_id: str | None = None
    client_report_handling: Literal["retain", "exclude", "successor"] = "retain"
    linked_matter_handling: Literal["retain", "reviewed", "not_linked"] = "retain"

    @field_validator("reason", "outcome", "source", "evidence_ref", mode="before")
    @classmethod
    def strip_text_fields(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Reason",
            required=True,
            min_length=5,
            max_length=2000,
            allow_multiline=True,
        )
        assert result is not None
        return result

    @field_validator("outcome")
    @classmethod
    def validate_outcome(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Outcome",
            required=True,
            min_length=2,
            max_length=120,
        )
        assert result is not None
        return result

    @field_validator("source")
    @classmethod
    def validate_source(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Source",
            required=True,
            min_length=2,
            max_length=80,
        )
        assert result is not None
        return result

    @field_validator("evidence_ref")
    @classmethod
    def validate_evidence_ref(cls, value: str) -> str:
        result = validate_evidence_reference(
            value,
            field_label="Evidence reference",
            required=True,
            min_length=2,
            max_length=512,
            require_letter=True,
        )
        assert result is not None
        return result

    @model_validator(mode="after")
    def validate_transition_contract(self) -> IpLifecycleTransitionRequest:
        if self.effective_at.utcoffset() is None:
            raise ValueError("Lifecycle transition time must include a timezone.")
        validate_calendar_date(self.effective_at.date(), field_label="Lifecycle effective date")
        if self.to_status == "transferred" and self.successor_docket_id is None:
            raise ValueError("A transferred docket requires a successor docket.")
        if self.to_status != "transferred" and self.successor_docket_id is not None:
            raise ValueError("A successor docket is only valid for transfer.")
        return self


class IpLifecycleImpactRow(BaseModel):
    impact_kind: Literal[
        "coverage",
        "obligation",
        "deadline",
        "incident",
        "proceeding",
        "recordal",
        "matter",
        "successor",
        "lifecycle_event",
    ]
    record_id: str
    current_state: str
    proposed_outcome: str
    blocking: bool = False
    blocker_code: str | None = None


class IpLifecyclePreviewResponse(BaseModel):
    docket_id: str
    from_status: str
    to_status: str
    expected_lifecycle_version: int
    impacts: list[IpLifecycleImpactRow]
    blocker_codes: list[str]
    requires_exception_acknowledgement: bool
    reopen_without_child_resurrection: bool


class IpLifecycleTransitionResponse(BaseModel):
    docket_id: str
    status: str
    is_active: bool
    lifecycle_version: int
    successor_docket_id: str | None
    event: IpDocketEventResponse


class IpProsecutionWorkspaceResponse(BaseModel):
    docket_id: str
    lifecycle_status: str
    lifecycle_version: int
    current_phase: str
    registry_freshness: Literal["not_configured", "candidate_pending", "current"]
    data_quality_gaps: list[str]
    unconfirmed_deadline_refs: list[str]
    conflicting_event_ids: list[str]
    events: list[IpDocketEventResponse]
    operational_completion_count: int
    filing_evidence_count: int
    registry_acceptance_count: int
    final_disposition_count: int
