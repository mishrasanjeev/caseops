from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from caseops_api.schemas.ip_lifecycle import IpDocketEventResponse
from caseops_api.schemas.ip_records import IpIdentifierResponse, IpProceedingResponse
from caseops_api.services.field_validation import (
    validate_calendar_date,
    validate_evidence_reference,
    validate_evidence_reference_list,
    validate_ip_identifier,
    validate_meaningful_text,
    validate_person_or_org_name,
    validate_trademark_class_number,
)

PostRegistrationKind = Literal["rectification", "cancellation", "non_use_removal"]


def _strip_required(value: object) -> object:
    return value.strip() if isinstance(value, str) else value


def _strip_optional(value: object) -> object:
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned or None
    return value


class IpPostRegistrationScopeRecord(BaseModel):
    class_number: int = Field(ge=1, le=45)
    goods_services_segment: str = Field(min_length=1, max_length=4000)


class IpPostRegistrationScope(IpPostRegistrationScopeRecord):
    goods_services_segment: str = Field(min_length=3, max_length=4000)

    @field_validator("class_number", mode="before")
    @classmethod
    def validate_class_number(cls, value: object) -> int:
        return validate_trademark_class_number(value, field_label="Class number")

    @field_validator("goods_services_segment", mode="before")
    @classmethod
    def strip_segment(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator("goods_services_segment")
    @classmethod
    def validate_segment(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Challenged goods and services segment",
            required=True,
            min_length=3,
            max_length=4000,
            allow_multiline=True,
        )
        assert result is not None
        return result


class IpPostRegistrationRuleMapRecord(BaseModel):
    template_key: str = Field(min_length=1, max_length=120)
    template_version: str = Field(min_length=1, max_length=80)
    authority_reference: str = Field(min_length=1, max_length=500)
    source_reference: str = Field(min_length=1, max_length=500)
    mutatis_mutandis: bool = False
    mapped_from_rule: str | None = Field(default=None, max_length=500)
    mapped_provisions: list[str] = Field(default_factory=list, max_length=100)
    excluded_provisions: list[str] = Field(default_factory=list, max_length=100)
    lawyer_confirmation: str | None = Field(default=None, max_length=1000)


class IpPostRegistrationRuleMap(IpPostRegistrationRuleMapRecord):
    template_key: str = Field(min_length=5, max_length=120)
    template_version: str = Field(min_length=1, max_length=80)
    authority_reference: str = Field(min_length=3, max_length=500)
    source_reference: str = Field(min_length=3, max_length=500)

    @field_validator(
        "template_key",
        "template_version",
        "authority_reference",
        "source_reference",
        mode="before",
    )
    @classmethod
    def strip_required_fields(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator("mapped_from_rule", "lawyer_confirmation", mode="before")
    @classmethod
    def strip_optional_fields(cls, value: object) -> object:
        return _strip_optional(value)

    @field_validator("template_key")
    @classmethod
    def validate_template_key(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Template key",
            required=True,
            min_length=5,
            max_length=120,
        )
        assert result is not None
        return result

    @field_validator("template_version")
    @classmethod
    def validate_template_version(cls, value: str) -> str:
        result = validate_evidence_reference(
            value,
            field_label="Template version",
            required=True,
            min_length=1,
            max_length=80,
            require_letter=False,
        )
        assert result is not None
        return result

    @field_validator("authority_reference")
    @classmethod
    def validate_authority_reference(cls, value: str) -> str:
        result = validate_evidence_reference(
            value,
            field_label="Authority reference",
            required=True,
            min_length=3,
            max_length=500,
            require_letter=True,
        )
        assert result is not None
        return result

    @field_validator("source_reference")
    @classmethod
    def validate_source_reference(cls, value: str) -> str:
        result = validate_evidence_reference(
            value,
            field_label="Source reference",
            required=True,
            min_length=3,
            max_length=500,
            require_letter=True,
        )
        assert result is not None
        return result

    @field_validator("mapped_from_rule")
    @classmethod
    def validate_mapped_from_rule(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Mapped from rule",
            required=False,
            min_length=2,
            max_length=500,
        )

    @field_validator("lawyer_confirmation")
    @classmethod
    def validate_lawyer_confirmation(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Lawyer confirmation",
            required=False,
            min_length=2,
            max_length=1000,
            allow_multiline=True,
        )

    @field_validator("mapped_provisions", "excluded_provisions")
    @classmethod
    def validate_provisions(cls, values: list[str]) -> list[str]:
        cleaned: list[str] = []
        for item in values:
            entry = validate_meaningful_text(
                item,
                field_label="Rule provision",
                required=True,
                min_length=2,
                max_length=500,
            )
            assert entry is not None
            cleaned.append(entry)
        return cleaned

    @model_validator(mode="after")
    def validate_mapping(self) -> IpPostRegistrationRuleMap:
        mapped = bool(
            self.mapped_from_rule
            or self.mapped_provisions
            or self.excluded_provisions
            or self.lawyer_confirmation
        )
        if self.mutatis_mutandis and not all(
            (
                (self.mapped_from_rule or "").strip(),
                self.mapped_provisions,
                self.excluded_provisions,
                (self.lawyer_confirmation or "").strip(),
            )
        ):
            raise ValueError(
                "Mutatis-mutandis use requires the source rule, mapped and excluded "
                "provisions, and lawyer confirmation."
            )
        if not self.mutatis_mutandis and mapped:
            raise ValueError(
                "Rule-mapping details require mutatis_mutandis to be explicitly enabled."
            )
        return self


class IpPostRegistrationProfileRecord(BaseModel):
    proceeding_type: PostRegistrationKind
    legal_basis: str = Field(min_length=1, max_length=2000)
    target_right_reference: str = Field(min_length=1, max_length=500)
    applicant_name: str = Field(min_length=1, max_length=500)
    respondent_name: str = Field(min_length=1, max_length=500)
    challenged_scope: list[IpPostRegistrationScopeRecord] = Field(min_length=1, max_length=45)
    grounds: list[str] = Field(min_length=1, max_length=100)
    forum: str = Field(min_length=1, max_length=500)
    form_key: str = Field(min_length=1, max_length=80)
    fee_status: Literal["required", "paid", "not_required", "manual_review"]
    fee_reference: str | None = Field(default=None, max_length=500)
    service_status: Literal["not_started", "prepared", "served", "not_required"]
    service_reference: str | None = Field(default=None, max_length=500)
    rule_map: IpPostRegistrationRuleMapRecord
    lawyer_confirmed_by_membership_id: str = ""


class IpPostRegistrationProfile(IpPostRegistrationProfileRecord):
    legal_basis: str = Field(min_length=5, max_length=2000)
    target_right_reference: str = Field(min_length=2, max_length=500)
    applicant_name: str = Field(min_length=2, max_length=500)
    respondent_name: str = Field(min_length=2, max_length=500)
    challenged_scope: list[IpPostRegistrationScope] = Field(min_length=1, max_length=45)
    grounds: list[str] = Field(min_length=1, max_length=100)
    forum: str = Field(min_length=2, max_length=500)
    form_key: str = Field(min_length=2, max_length=80)
    rule_map: IpPostRegistrationRuleMap

    @field_validator(
        "legal_basis",
        "target_right_reference",
        "applicant_name",
        "respondent_name",
        "forum",
        "form_key",
        mode="before",
    )
    @classmethod
    def strip_required_fields(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator("fee_reference", "service_reference", mode="before")
    @classmethod
    def strip_optional_fields(cls, value: object) -> object:
        return _strip_optional(value)

    @field_validator("legal_basis")
    @classmethod
    def validate_legal_basis(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Legal basis",
            required=True,
            min_length=5,
            max_length=2000,
            allow_multiline=True,
        )
        assert result is not None
        return result

    @field_validator("target_right_reference")
    @classmethod
    def validate_target_right_reference(cls, value: str) -> str:
        result = validate_evidence_reference(
            value,
            field_label="Target right reference",
            required=True,
            min_length=2,
            max_length=500,
            require_letter=True,
        )
        assert result is not None
        return result

    @field_validator("applicant_name")
    @classmethod
    def validate_applicant_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value,
            field_label="Applicant name",
            required=True,
            min_length=2,
            max_length=500,
            min_letters=2,
        )
        assert result is not None
        return result

    @field_validator("respondent_name")
    @classmethod
    def validate_respondent_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value,
            field_label="Respondent name",
            required=True,
            min_length=2,
            max_length=500,
            min_letters=2,
        )
        assert result is not None
        return result

    @field_validator("grounds")
    @classmethod
    def validate_grounds(cls, values: list[str]) -> list[str]:
        cleaned: list[str] = []
        for ground in values:
            if not isinstance(ground, str) or not ground.strip():
                raise ValueError("Grounds cannot contain blank entries.")
            entry = validate_meaningful_text(
                ground,
                field_label="Ground",
                required=True,
                min_length=2,
                max_length=2000,
                allow_multiline=True,
            )
            assert entry is not None
            cleaned.append(entry)
        return cleaned

    @field_validator("forum")
    @classmethod
    def validate_forum(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Forum",
            required=True,
            min_length=2,
            max_length=500,
        )
        assert result is not None
        return result

    @field_validator("form_key")
    @classmethod
    def validate_form_key(cls, value: str) -> str:
        result = validate_ip_identifier(
            value,
            field_label="Form key",
            required=True,
            min_length=2,
            max_length=80,
        )
        assert result is not None
        return result

    @field_validator("fee_reference")
    @classmethod
    def validate_fee_reference(cls, value: str | None) -> str | None:
        return validate_evidence_reference(
            value,
            field_label="Fee reference",
            required=False,
            min_length=2,
            max_length=500,
            require_letter=True,
        )

    @field_validator("service_reference")
    @classmethod
    def validate_service_reference(cls, value: str | None) -> str | None:
        return validate_evidence_reference(
            value,
            field_label="Service reference",
            required=False,
            min_length=2,
            max_length=500,
            require_letter=True,
        )

    @model_validator(mode="after")
    def validate_package(self) -> IpPostRegistrationProfile:
        if self.fee_status == "paid" and not (self.fee_reference or "").strip():
            raise ValueError("Paid fee status requires a fee reference.")
        if self.service_status == "served" and not (self.service_reference or "").strip():
            raise ValueError("Served status requires a service reference.")
        if any(not ground.strip() for ground in self.grounds):
            raise ValueError("Grounds cannot contain blank entries.")
        scope_keys = [
            (row.class_number, " ".join(row.goods_services_segment.strip().split()).casefold())
            for row in self.challenged_scope
        ]
        if len(scope_keys) != len(set(scope_keys)):
            raise ValueError("Duplicate challenged class segments are not allowed.")
        return self


class IpPostRegistrationWorkspaceUpsertRequest(BaseModel):
    expected_lifecycle_version: int = Field(ge=0)
    expected_proceeding_version: int = Field(ge=1)
    expected_profile_event_id: str | None = None
    effective_at: datetime
    responsible_membership_id: str
    source: Literal["manual", "registry", "integration", "system"]
    source_reference: str = Field(min_length=2, max_length=255)
    reason: str = Field(min_length=5, max_length=2000)
    evidence_refs: list[str] = Field(default_factory=list, max_length=100)
    document_refs: list[str] = Field(min_length=1, max_length=100)
    profile: IpPostRegistrationProfile

    @field_validator("source_reference", "reason", mode="before")
    @classmethod
    def strip_required_fields(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator("source_reference")
    @classmethod
    def validate_source_reference(cls, value: str) -> str:
        result = validate_evidence_reference(
            value,
            field_label="Source reference",
            required=True,
            min_length=2,
            max_length=255,
            require_letter=True,
        )
        assert result is not None
        return result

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
    def validate_time(self) -> IpPostRegistrationWorkspaceUpsertRequest:
        if self.effective_at.utcoffset() is None:
            raise ValueError("Profile effective time must include a timezone.")
        validate_calendar_date(self.effective_at.date(), field_label="Profile effective date")
        return self


class IpPostRegistrationActionRequest(BaseModel):
    expected_lifecycle_version: int = Field(ge=0)
    expected_proceeding_version: int = Field(ge=1)
    action_kind: Literal[
        "stage_update",
        "parallel_proceeding_link",
        "interim_stay",
        "stay_lifted",
        "order_recorded",
        "closure",
        "disposition_candidate",
        "disposition_review",
    ]
    effective_at: datetime
    responsible_membership_id: str
    source: Literal["manual", "registry", "integration", "system"]
    source_reference: str = Field(min_length=2, max_length=255)
    reason: str = Field(min_length=5, max_length=2000)
    evidence_refs: list[str] = Field(default_factory=list, max_length=100)
    document_refs: list[str] = Field(default_factory=list, max_length=100)
    stage: str | None = Field(default=None, max_length=64)
    authority_reference: str | None = Field(default=None, max_length=500)
    parallel_proceeding_id: str | None = None
    legal_effect: str | None = Field(default=None, max_length=2000)
    legal_effective_date: date | None = None
    candidate_disposition: (
        Literal["rectify_registration", "cancel_registration", "remove_for_non_use", "no_change"]
        | None
    ) = None
    candidate_event_id: str | None = None
    review_decision: Literal["approved", "rejected"] | None = None
    authorized_confirmation: str | None = Field(default=None, max_length=1000)

    @field_validator("source_reference", "reason", mode="before")
    @classmethod
    def strip_required_fields(cls, value: object) -> object:
        return _strip_required(value)

    @field_validator(
        "stage",
        "authority_reference",
        "legal_effect",
        "authorized_confirmation",
        mode="before",
    )
    @classmethod
    def strip_optional_fields(cls, value: object) -> object:
        return _strip_optional(value)

    @field_validator("source_reference")
    @classmethod
    def validate_source_reference(cls, value: str) -> str:
        result = validate_evidence_reference(
            value,
            field_label="Source reference",
            required=True,
            min_length=2,
            max_length=255,
            require_letter=True,
        )
        assert result is not None
        return result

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

    @field_validator("legal_effect")
    @classmethod
    def validate_legal_effect(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Legal effect",
            required=False,
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("authorized_confirmation")
    @classmethod
    def validate_authorized_confirmation(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Authorized confirmation",
            required=False,
            min_length=2,
            max_length=1000,
        )

    @field_validator("legal_effective_date")
    @classmethod
    def validate_legal_effective_date(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Legal effective date")

    @model_validator(mode="after")
    def validate_action(self) -> IpPostRegistrationActionRequest:
        if self.effective_at.utcoffset() is None:
            raise ValueError("Action effective time must include a timezone.")
        validate_calendar_date(self.effective_at.date(), field_label="Action effective date")
        source_evidence = bool(self.evidence_refs or self.document_refs)
        if self.action_kind in {"interim_stay", "stay_lifted", "order_recorded"} and not all(
            ((self.authority_reference or "").strip(), source_evidence)
        ):
            raise ValueError("Court or registry orders require authority and source evidence.")
        if self.action_kind == "stage_update" and not (self.stage or "").strip():
            raise ValueError("Stage updates require a stage.")
        if self.action_kind == "parallel_proceeding_link" and not self.parallel_proceeding_id:
            raise ValueError("Parallel proceeding links require a distinct proceeding id.")
        if self.action_kind == "closure" and not all(
            (
                self.stage in {"withdrawn", "settled", "closed"},
                (self.legal_effect or "").strip(),
                self.legal_effective_date,
                source_evidence,
                (self.authorized_confirmation or "").strip(),
            )
        ):
            raise ValueError(
                "Closure requires its type, legal effect and date, evidence, and "
                "authorized confirmation."
            )
        if self.action_kind == "disposition_candidate" and not all(
            (
                self.candidate_disposition,
                (self.legal_effect or "").strip(),
                source_evidence,
            )
        ):
            raise ValueError(
                "Disposition candidates require a proposed effect and source evidence."
            )
        if self.action_kind == "disposition_review" and not all(
            (
                self.candidate_event_id,
                self.review_decision,
                (self.authorized_confirmation or "").strip(),
            )
        ):
            raise ValueError(
                "Disposition review requires a candidate, decision, and authorized confirmation."
            )
        return self


class IpPostRegistrationWorkspaceResponse(BaseModel):
    proceeding: IpProceedingResponse
    profile: IpPostRegistrationProfileRecord | None
    profile_event: IpDocketEventResponse | None
    profile_revision_count: int
    identifiers: list[IpIdentifierResponse]
    action_events: list[IpDocketEventResponse]
    active_stay: bool
    ready_for_stage_progression: bool
    readiness_gaps: list[str]
    registration_disposition_is_automatic: Literal[False] = False
