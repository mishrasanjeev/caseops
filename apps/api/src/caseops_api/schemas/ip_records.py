from __future__ import annotations

from datetime import date, datetime
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from caseops_api.schemas.ip_lifecycle import IpDocketEventResponse
from caseops_api.schemas.provider_operations import ProviderAdapterContractRecord
from caseops_api.services.field_validation import (
    validate_calendar_date,
    validate_evidence_reference,
    validate_evidence_reference_list,
    validate_ip_identifier,
    validate_jurisdiction_code,
    validate_meaningful_text,
)
from caseops_api.services.ip_identifier_rules import (
    normalize_ip_identifier,
    validate_identifier_owner,
)


def _strip_required(value: object) -> object:
    return value.strip() if isinstance(value, str) else value


def _strip_optional(value: object) -> object:
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned or None
    return value


class IpIdentifierCreate(BaseModel):
    identifier_kind: Literal[
        "application",
        "registration",
        "opposition",
        "rectification",
        "cancellation",
        "non_use_removal",
        "appeal",
        "court",
    ]
    raw_value: str = Field(min_length=1, max_length=160)
    office: str = Field(min_length=1, max_length=80)
    jurisdiction: str = Field(min_length=2, max_length=40)
    source: str = Field(min_length=2, max_length=120)
    effective_from: date
    effective_until: date | None = None
    is_primary: bool = False
    application_id: str | None = None
    proceeding_id: str | None = None

    @field_validator("office", "jurisdiction", "source", mode="before")
    @classmethod
    def strip_metadata_fields(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator("office")
    @classmethod
    def validate_office(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Registry office",
            required=True,
            min_length=1,
            max_length=80,
        )
        assert result is not None
        return result

    @field_validator("jurisdiction")
    @classmethod
    def validate_jurisdiction(cls, value: str) -> str:
        result = validate_jurisdiction_code(value, field_label="Jurisdiction", required=True)
        assert result is not None
        return result

    @field_validator("source")
    @classmethod
    def validate_source(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Identifier source",
            required=True,
            min_length=2,
            max_length=120,
        )
        assert result is not None
        return result

    @field_validator("effective_from")
    @classmethod
    def validate_effective_from(cls, value: date) -> date:
        result = validate_calendar_date(value, field_label="Effective from date")
        assert result is not None
        return result

    @field_validator("effective_until")
    @classmethod
    def validate_effective_until(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Effective until date")

    @model_validator(mode="after")
    def validate_contract(self) -> IpIdentifierCreate:
        validate_identifier_owner(
            identifier_kind=self.identifier_kind,
            application_id=self.application_id,
            proceeding_id=self.proceeding_id,
        )
        if self.effective_until is not None and self.effective_until < self.effective_from:
            raise ValueError("effective_until cannot precede effective_from")
        validate_ip_identifier(
            self.raw_value,
            field_label="Identifier",
            required=True,
            min_length=1,
            max_length=160,
            preserve_raw=True,
        )
        if not normalize_ip_identifier(self.raw_value):
            raise ValueError("identifier must contain at least one Unicode letter or number")
        return self

    @property
    def normalized_value(self) -> str:
        return normalize_ip_identifier(self.raw_value)


class IpIdentifierCorrectionCreate(IpIdentifierCreate):
    supersedes_identifier_id: str
    correction_reason: str = Field(min_length=5, max_length=500)

    @field_validator("correction_reason", mode="before")
    @classmethod
    def strip_correction_reason(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator("correction_reason")
    @classmethod
    def validate_correction_reason(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Correction reason",
            required=True,
            min_length=5,
            max_length=500,
        )
        assert result is not None
        return result


class IpAssetCreateRequest(BaseModel):
    asset_kind: Literal["trademark"] = "trademark"
    jurisdiction: str = Field(min_length=2, max_length=40)
    title: str = Field(min_length=2, max_length=255)

    @field_validator("jurisdiction", "title", mode="before")
    @classmethod
    def strip_text_fields(cls, value: object) -> object:
        return _strip_required(value)


class IpApplicationNumberCreate(BaseModel):
    raw_value: str = Field(min_length=1, max_length=160)
    source: str = Field(min_length=2, max_length=120)
    effective_from: date
    is_primary: bool = True

    @field_validator("source", mode="before")
    @classmethod
    def strip_source(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator("source")
    @classmethod
    def validate_source(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Number source",
            required=True,
            min_length=2,
            max_length=120,
        )
        assert result is not None
        return result

    @field_validator("effective_from")
    @classmethod
    def validate_effective_from(cls, value: date) -> date:
        result = validate_calendar_date(value, field_label="Effective date")
        assert result is not None
        return result

    @model_validator(mode="after")
    def validate_value(self) -> IpApplicationNumberCreate:
        validate_ip_identifier(
            self.raw_value,
            field_label="Application number",
            required=True,
            min_length=1,
            max_length=160,
            preserve_raw=True,
        )
        if not normalize_ip_identifier(self.raw_value):
            raise ValueError("identifier must contain at least one Unicode letter or number")
        return self


class IpOppositionNumberCreate(IpApplicationNumberCreate):
    pass


class IpProceedingNumberCreate(IpApplicationNumberCreate):
    pass


class TrademarkApplicationCreateRequest(BaseModel):
    asset_id: str
    office: str = Field(min_length=2, max_length=80)
    jurisdiction: str = Field(min_length=2, max_length=40)
    filing_phase: Literal["draft", "pre_filing", "filed"] = "draft"
    source_pending_identifier_allocation: bool = False
    application_number: IpApplicationNumberCreate | None = None

    @field_validator("office", "jurisdiction", mode="before")
    @classmethod
    def strip_text_fields(cls, value: object) -> object:
        return _strip_required(value)


class IpProceedingCreateRequest(BaseModel):
    application_id: str | None = None
    proceeding_kind: Literal[
        "opposition",
        "rectification",
        "cancellation",
        "non_use_removal",
        "appeal",
        "court",
    ]
    side: Literal["applicant", "opponent", "claimant", "respondent", "other"]
    office: str = Field(min_length=2, max_length=80)
    jurisdiction: str = Field(min_length=2, max_length=40)
    stage: str = Field(default="draft", min_length=2, max_length=40)
    origin_kind: Literal["linked_application", "registry_event", "watch_hit", "manual_intake"] = (
        "manual_intake"
    )
    stage_template_version: str | None = Field(default=None, min_length=2, max_length=80)
    source_pending_identifier_allocation: bool = False
    opposition_number: IpOppositionNumberCreate | None = None
    proceeding_number: IpProceedingNumberCreate | None = None

    @field_validator("office", "jurisdiction", "stage", mode="before")
    @classmethod
    def strip_required_fields(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator("stage_template_version", mode="before")
    @classmethod
    def strip_optional_template(cls, value: object) -> object:
        return _strip_optional(value)

    @field_validator("office")
    @classmethod
    def validate_office(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Registry office",
            required=True,
            min_length=2,
            max_length=80,
        )
        assert result is not None
        return result

    @field_validator("jurisdiction")
    @classmethod
    def validate_jurisdiction(cls, value: str) -> str:
        result = validate_jurisdiction_code(value, field_label="Jurisdiction", required=True)
        assert result is not None
        return result

    @field_validator("stage")
    @classmethod
    def validate_stage(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Stage",
            required=True,
            min_length=2,
            max_length=40,
        )
        assert result is not None
        return result

    @model_validator(mode="after")
    def validate_opposition_contract(self) -> IpProceedingCreateRequest:
        if self.proceeding_kind != "opposition":
            if self.opposition_number is not None:
                raise ValueError("Opposition numbers can only belong to opposition proceedings.")
        else:
            if self.proceeding_number is not None:
                raise ValueError("Opposition proceedings must use an opposition number.")
            if self.side not in {"applicant", "opponent"}:
                raise ValueError("Opposition represented side must be applicant or opponent.")
            if self.stage != "draft":
                raise ValueError("Opposition proceedings must be created in draft stage.")
            expected_template = f"opposition-{self.side}-v1"
            if self.stage_template_version not in {None, expected_template}:
                raise ValueError(f"Opposition represented side requires {expected_template!r}.")
            if self.application_id is None and self.origin_kind == "linked_application":
                raise ValueError("Linked-application opposition intake requires an application.")
            if self.opposition_number is not None and self.source_pending_identifier_allocation:
                raise ValueError(
                    "A supplied opposition number cannot also be marked pending allocation."
                )
            return self

        if self.proceeding_kind in {
            "rectification",
            "cancellation",
            "non_use_removal",
        }:
            if self.application_id is None:
                raise ValueError("Post-registration proceedings require a target application.")
            if self.side not in {"claimant", "respondent"}:
                raise ValueError(
                    "Post-registration represented side must be claimant or respondent."
                )
            if self.stage != "draft":
                raise ValueError("Post-registration proceedings must be created in draft stage.")
            expected_template = f"post-registration-{self.proceeding_kind}-v1"
            if self.stage_template_version not in {None, expected_template}:
                raise ValueError(
                    f"{self.proceeding_kind} proceedings require {expected_template!r}."
                )
            if self.proceeding_number is not None and self.source_pending_identifier_allocation:
                raise ValueError(
                    "A supplied proceeding number cannot also be marked pending allocation."
                )
            return self

        if self.proceeding_number is not None:
            raise ValueError(
                "Proceeding-number intake is currently limited to post-registration proceedings."
            )
        return self


class IpOppositionStageTransitionRequest(BaseModel):
    expected_lifecycle_version: int = Field(ge=0)
    expected_proceeding_version: int = Field(ge=1)
    to_stage: Literal[
        "draft",
        "notice_filed",
        "service_pending",
        "counterstatement_due",
        "counterstatement_filed",
        "opponent_evidence_due",
        "opponent_evidence_filed",
        "applicant_evidence_due",
        "applicant_evidence_filed",
        "reply_evidence_due",
        "reply_evidence_filed",
        "hearing_pending",
        "hearing_scheduled",
        "reserved_for_order",
        "decided",
        "appeal_pending",
        "appealed",
        "withdrawn",
        "closed",
    ]
    transition_kind: Literal["normal", "skipped", "waived", "extended", "superseded"] = "normal"
    source: Literal["manual", "registry", "integration", "system"]
    source_reference: str | None = Field(default=None, max_length=255)
    effective_at: datetime
    responsible_membership_id: str
    reason: str = Field(min_length=5, max_length=2000)
    authority_reference: str | None = Field(default=None, max_length=500)
    evidence_refs: list[str] = Field(default_factory=list, max_length=100)
    document_refs: list[str] = Field(default_factory=list, max_length=100)
    outcome: str | None = Field(default=None, max_length=120)
    outcome_effective_date: date | None = None
    authorized_confirmation: str | None = Field(default=None, max_length=500)

    @field_validator("reason", mode="before")
    @classmethod
    def strip_reason(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator(
        "source_reference",
        "authority_reference",
        "outcome",
        "authorized_confirmation",
        mode="before",
    )
    @classmethod
    def strip_optional_fields(cls, value: object) -> object:
        return _strip_optional(value)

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

    @field_validator("source_reference")
    @classmethod
    def validate_source_reference(cls, value: str | None) -> str | None:
        return validate_evidence_reference(
            value,
            field_label="Source reference",
            required=False,
            min_length=2,
            max_length=255,
            require_letter=True,
        )

    @field_validator("authority_reference")
    @classmethod
    def validate_authority_reference(cls, value: str | None) -> str | None:
        return validate_evidence_reference(
            value,
            field_label="Authority reference",
            required=False,
            min_length=2,
            max_length=500,
            require_letter=True,
        )

    @field_validator("outcome")
    @classmethod
    def validate_outcome(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Outcome",
            required=False,
            min_length=2,
            max_length=120,
        )

    @field_validator("authorized_confirmation")
    @classmethod
    def validate_authorized_confirmation(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Authorized confirmation",
            required=False,
            min_length=2,
            max_length=500,
        )

    @field_validator("outcome_effective_date")
    @classmethod
    def validate_outcome_date(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Outcome effective date")

    @field_validator("evidence_refs")
    @classmethod
    def validate_evidence_refs(cls, value: list[str]) -> list[str]:
        return validate_evidence_reference_list(
            value,
            field_label="Evidence reference",
            min_length=2,
            max_length=500,
            require_letter=True,
        )

    @field_validator("document_refs")
    @classmethod
    def validate_document_refs(cls, value: list[str]) -> list[str]:
        return validate_evidence_reference_list(
            value,
            field_label="Document reference",
            min_length=2,
            max_length=500,
            require_letter=True,
        )

    @model_validator(mode="after")
    def validate_transition_evidence(self) -> IpOppositionStageTransitionRequest:
        if self.effective_at.utcoffset() is None:
            raise ValueError("Opposition transition time must include a timezone.")
        validate_calendar_date(self.effective_at.date(), field_label="Opposition transition date")
        if self.source == "registry" and not (self.source_reference or "").strip():
            raise ValueError("Registry transitions require a source reference.")
        if self.transition_kind != "normal" and not (
            self.authority_reference or ""
        ).strip():
            raise ValueError(
                "Skipped, waived, extended, or superseded stages require authority."
            )
        if self.transition_kind != "normal":
            if not (self.source_reference or "").strip():
                raise ValueError("Exceptional opposition stages require a source reference.")
            if not (self.evidence_refs or self.document_refs):
                raise ValueError("Exceptional opposition stages require source evidence.")
            if not (self.authorized_confirmation or "").strip():
                raise ValueError("Exceptional opposition stages require authorized confirmation.")
        if self.to_stage == "closed":
            if not all(
                (
                    (self.outcome or "").strip(),
                    self.outcome_effective_date,
                    (self.source_reference or "").strip(),
                    self.evidence_refs or self.document_refs,
                    (self.authorized_confirmation or "").strip(),
                )
            ):
                raise ValueError(
                    "Closure requires outcome, effective date, source, evidence, and "
                    "authorized confirmation."
                )
        return self


class TrademarkApplicationPhaseUpdateRequest(BaseModel):
    expected_version: int = Field(ge=1)
    filing_phase: Literal["draft", "pre_filing", "filed"]
    source_pending_identifier_allocation: bool = False


class IpIdentifierResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    docket_id: str
    application_id: str | None
    proceeding_id: str | None
    identifier_kind: str
    raw_value: str
    normalized_value: str
    office: str
    jurisdiction: str
    source: str
    effective_from: date
    effective_until: date | None
    is_primary: bool
    reconciliation_status: str
    supersedes_identifier_id: str | None
    superseded_by_identifier_id: str | None
    correction_reason: str | None
    created_at: datetime


class IpIdentifierMutationResponse(BaseModel):
    identifier: IpIdentifierResponse
    duplicate_candidates: list[IpIdentifierResponse] = Field(default_factory=list)


class IpAssetResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    docket_id: str
    asset_kind: str
    jurisdiction: str
    title: str
    version: int
    created_at: datetime
    updated_at: datetime


class TrademarkApplicationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    docket_id: str
    asset_id: str
    office: str
    jurisdiction: str
    filing_phase: str
    is_active: bool
    lifecycle_version: int
    source_pending_identifier_allocation: bool
    version: int
    created_at: datetime
    updated_at: datetime


class TrademarkApplicationMutationResponse(BaseModel):
    application: TrademarkApplicationResponse
    identifier: IpIdentifierResponse | None
    duplicate_candidates: list[IpIdentifierResponse] = Field(default_factory=list)


class IpProceedingResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    docket_id: str
    application_id: str | None
    proceeding_kind: str
    side: str
    office: str
    jurisdiction: str
    stage: str
    origin_kind: str
    stage_template_version: str
    source_pending_identifier_allocation: bool
    version: int
    created_at: datetime
    updated_at: datetime


class IpOppositionStageTransitionResponse(BaseModel):
    proceeding: IpProceedingResponse
    event: IpDocketEventResponse


class IpCoreRecordResponse(BaseModel):
    assets: list[IpAssetResponse]
    applications: list[TrademarkApplicationResponse]
    proceedings: list[IpProceedingResponse]
    identifiers: list[IpIdentifierResponse]


IpWorkspaceTestKind = Literal[
    "connection",
    "notification",
    "source_open",
    "deadline_calculation",
]
IpAutomationFeature = Literal[
    "registry_sync",
    "deadline_automation",
    "notification_automation",
]


class IpWorkspaceConfigurationUpsertRequest(BaseModel):
    expected_version: int | None = Field(default=None, ge=1)
    enabled_asset_types: list[Literal["trademark"]] = Field(min_length=1, max_length=8)
    jurisdictions: list[str] = Field(min_length=1, max_length=40)
    offices: list[str] = Field(min_length=1, max_length=80)
    timezone: str = Field(min_length=3, max_length=64)
    holiday_calendar_key: str = Field(min_length=2, max_length=120)
    working_day_policy: dict
    # Omitted means the server's document taxonomy version
    # (services.ip_documents.TAXONOMY_VERSION) is recorded.
    document_taxonomy_version: str | None = Field(default=None, min_length=1, max_length=80)
    event_catalog_version: str = Field(min_length=1, max_length=80)
    deadline_rule_versions: dict[str, str]
    notification_channels: list[Literal["in_app", "email"]] = Field(min_length=1)
    renewal_reminder_cadence_days: int = Field(default=1, ge=1, le=31, strict=True)
    renewal_reminder_delivery_time: str = Field(
        default="09:00", pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"
    )
    critical_event_policy: dict
    escalation_owner_membership_id: str
    provider_keys: list[str] = Field(default_factory=list, max_length=20)
    provider_terms_version: str | None = Field(default=None, max_length=80)
    accept_provider_terms: bool = False

    @model_validator(mode="after")
    def validate_workspace_configuration(self) -> IpWorkspaceConfigurationUpsertRequest:
        for field_name in ("jurisdictions", "offices", "provider_keys"):
            values = getattr(self, field_name)
            if any(not value.strip() for value in values):
                raise ValueError(f"{field_name} cannot contain blank values")
            if len(values) != len(set(values)):
                raise ValueError(f"{field_name} cannot contain duplicates")
        try:
            ZoneInfo(self.timezone)
        except ZoneInfoNotFoundError as exc:
            raise ValueError("timezone must be a valid IANA timezone") from exc
        weekdays = self.working_day_policy.get("working_weekdays")
        if not isinstance(weekdays, list) or not weekdays:
            raise ValueError("working_day_policy.working_weekdays is required")
        if any(not isinstance(day, int) or day < 0 or day > 6 for day in weekdays):
            raise ValueError("working weekdays must be integers from 0 through 6")
        if not self.critical_event_policy.get("escalation_after_minutes"):
            raise ValueError("critical_event_policy.escalation_after_minutes is required")
        if self.provider_keys and not self.provider_terms_version:
            raise ValueError("provider terms version is required for configured providers")
        return self


class IpWorkspaceConfigurationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    version: int
    enabled_asset_types_json: list[str]
    jurisdictions_json: list[str]
    offices_json: list[str]
    timezone: str
    holiday_calendar_key: str
    working_day_policy_json: dict
    document_taxonomy_version: str
    event_catalog_version: str
    deadline_rule_versions_json: dict[str, str]
    notification_channels_json: list[str]
    renewal_reminder_cadence_days: int = 1
    renewal_reminder_delivery_time: str = "09:00"
    critical_event_policy_json: dict
    escalation_owner_membership_id: str
    provider_keys_json: list[str]
    provider_terms_version: str | None
    provider_terms_accepted_by_membership_id: str | None
    provider_terms_accepted_at: datetime | None
    enabled_automations_json: list[str]
    workspace_enabled: bool
    updated_by_membership_id: str
    created_at: datetime
    updated_at: datetime


class IpWorkspaceTestRunRequest(BaseModel):
    expected_config_version: int = Field(ge=1)
    test_kind: IpWorkspaceTestKind
    feature_id: IpAutomationFeature | None = None
    provider_key: str | None = Field(default=None, max_length=80)


class IpWorkspaceTestResultResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    configuration_id: str
    config_version: int
    test_kind: str
    feature_id: str | None
    provider_key: str | None
    status: str
    failure_code: str | None
    details_json: dict
    performed_by_membership_id: str
    performed_at: datetime


class IpWorkspaceEnableRequest(BaseModel):
    expected_config_version: int = Field(ge=1)
    enabled_automations: list[IpAutomationFeature] = Field(default_factory=list)


class IpDocumentTaxonomyReadiness(BaseModel):
    """Whether IP documents can be classified, so an empty taxonomy is visible."""

    taxonomy_version: str
    total_entry_count: int
    active_entry_count: int
    ready: bool


class IpWorkspaceConfigurationStatusResponse(BaseModel):
    configuration: IpWorkspaceConfigurationResponse | None
    tests: list[IpWorkspaceTestResultResponse]
    ready_for_manual_docketing: bool
    enablement_blockers: list[str]
    provider_adapters: list[ProviderAdapterContractRecord] = Field(default_factory=list)
    document_taxonomy: IpDocumentTaxonomyReadiness


class IpDuplicateCandidate(BaseModel):
    """One competing identifier that blocks reconciliation."""

    identifier_id: str
    docket_id: str
    application_id: str | None
    proceeding_id: str | None
    matter_id: str | None
    raw_value: str
    normalized_value: str
    source: str
    is_primary: bool
    reconciliation_status: str
    docket_title: str
    docket_status: str
    docket_restricted: bool
    docket_is_active: bool


class IpDuplicatePreviewResponse(BaseModel):
    """IP-ID-07 reconciliation preview; never merges anything by itself."""

    identifier_id: str
    identifier: IpDuplicateCandidate
    candidates: list[IpDuplicateCandidate]
    decision_token: str
    automatic_merge_blocked: bool
    blocking_reasons: list[str] = Field(default_factory=list)
    allowed_decisions: list[str] = Field(default_factory=list)


class IpDuplicateResolutionRequest(BaseModel):
    """Explicit operator decision on a flagged duplicate identifier."""

    decision: Literal["distinct", "supersede"]
    decision_token: str
    reason: str = Field(min_length=5, max_length=500)
    superseded_by_identifier_id: str | None = None

    @field_validator("reason", mode="before")
    @classmethod
    def strip_reason(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Reason",
            required=True,
            min_length=5,
            max_length=500,
        )
        assert result is not None
        return result


class IpDuplicateResolutionResponse(BaseModel):
    identifier: IpIdentifierResponse
    decision: str
    resolved_candidate_ids: list[str] = Field(default_factory=list)
