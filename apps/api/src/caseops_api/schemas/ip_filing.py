from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from caseops_api.schemas.ip_lifecycle import IpDocketEventResponse
from caseops_api.schemas.ip_records import TrademarkApplicationResponse
from caseops_api.services.field_validation import (
    validate_evidence_reference,
    validate_filing_reference,
    validate_meaningful_text,
)

_MAX_FUTURE_CLOCK_SKEW = timedelta(minutes=5)


def _validate_filing_timestamp(value: datetime) -> None:
    if value.utcoffset() is None:
        raise ValueError("Filing transaction time must include a timezone.")
    if value.astimezone(UTC) > datetime.now(UTC) + _MAX_FUTURE_CLOCK_SKEW:
        raise ValueError("Filing transaction time cannot be in the future.")


class _IpFilingTransactionRequest(BaseModel):
    expected_lifecycle_version: int = Field(ge=0)
    expected_application_version: int = Field(ge=1)
    attempt_key: str = Field(min_length=3, max_length=120)
    idempotency_key: str = Field(min_length=8, max_length=120)
    related_transaction_id: str | None = None
    external_reference: str = Field(min_length=3, max_length=255)
    evidence_reference: str = Field(min_length=3, max_length=500)
    occurred_at: datetime
    details: dict[str, object] = Field(default_factory=dict)

    @field_validator(
        "attempt_key",
        "idempotency_key",
        "external_reference",
        "evidence_reference",
        mode="before",
    )
    @classmethod
    def strip_reference_fields(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("attempt_key", "idempotency_key")
    @classmethod
    def validate_non_blank_key(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Filing identifiers and evidence references cannot be blank.")
        return value.strip()

    @field_validator("external_reference")
    @classmethod
    def validate_external_reference(cls, value: str) -> str:
        result = validate_filing_reference(
            value,
            field_label="External reference",
            required=True,
            min_length=3,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("evidence_reference")
    @classmethod
    def validate_evidence_ref(cls, value: str) -> str:
        result = validate_evidence_reference(
            value,
            field_label="Evidence reference",
            required=True,
            min_length=3,
            max_length=500,
        )
        assert result is not None
        return result

    @model_validator(mode="after")
    def validate_common_contract(self) -> _IpFilingTransactionRequest:
        _validate_filing_timestamp(self.occurred_at)
        return self


class IpFilingPreparationTransactionRequest(_IpFilingTransactionRequest):
    transaction_kind: Literal["submitted", "fee_paid", "resubmitted"]

    @model_validator(mode="after")
    def validate_preparation_contract(self) -> IpFilingPreparationTransactionRequest:
        if self.transaction_kind == "submitted" and self.related_transaction_id is not None:
            raise ValueError("An initial submission cannot supersede another transaction.")
        if self.transaction_kind == "resubmitted" and self.related_transaction_id is None:
            raise ValueError("A resubmission must identify the defect or rejection it corrects.")
        return self


class IpFilingConfirmationTransactionRequest(_IpFilingTransactionRequest):
    transaction_kind: Literal[
        "acknowledgement_received",
        "defect_recorded",
        "rejected",
        "accepted",
    ]
    authorized_confirmation: str | None = Field(default=None, min_length=5, max_length=500)
    document_refs: list[str] = Field(default_factory=list, max_length=100)
    form_refs: list[str] = Field(default_factory=list, max_length=100)
    fee_evidence_refs: list[str] = Field(default_factory=list, max_length=100)
    approval_reference: str | None = Field(default=None, max_length=500)

    @field_validator("authorized_confirmation", "approval_reference", mode="before")
    @classmethod
    def strip_optional_evidence(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("document_refs", "form_refs", "fee_evidence_refs")
    @classmethod
    def validate_evidence_refs(cls, value: list[str]) -> list[str]:
        normalized: list[str] = []
        for item in value:
            cleaned = item.strip()
            if not cleaned or len(cleaned) > 500:
                raise ValueError(
                    "Filing evidence references must be non-blank and at most 500 characters."
                )
            validated = validate_evidence_reference(
                cleaned,
                field_label="Filing evidence reference",
                required=True,
                min_length=1,
                max_length=500,
            )
            assert validated is not None
            normalized.append(validated)
        return normalized

    @field_validator("authorized_confirmation")
    @classmethod
    def validate_authorized_confirmation(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Authorized confirmation",
            required=True,
            min_length=5,
            max_length=500,
        )

    @field_validator("approval_reference")
    @classmethod
    def validate_approval_reference(cls, value: str | None) -> str | None:
        if value is None or not value:
            return value
        return validate_evidence_reference(
            value,
            field_label="Approval reference",
            required=False,
            min_length=2,
            max_length=500,
        )

    @model_validator(mode="after")
    def validate_confirmation_contract(self) -> IpFilingConfirmationTransactionRequest:
        if self.related_transaction_id is None:
            raise ValueError("A filing confirmation must identify its related transaction.")
        if self.transaction_kind == "accepted":
            if not (self.authorized_confirmation or "").strip():
                raise ValueError("Acceptance requires an authorized confirmation.")
            if not self.document_refs:
                raise ValueError("Acceptance requires immutable filing evidence.")
            if not self.form_refs:
                raise ValueError("Acceptance requires the approved form version.")
            if not self.fee_evidence_refs:
                raise ValueError("Acceptance requires fee evidence or an explicit no-fee basis.")
            if not (self.approval_reference or "").strip():
                raise ValueError("Acceptance requires an approval evidence reference.")
        elif self.authorized_confirmation is not None:
            raise ValueError("Authorized confirmation is reserved for an accepted filing.")
        return self


class IpFilingTransactionCorrectionRequest(BaseModel):
    expected_lifecycle_version: int = Field(ge=0)
    expected_application_version: int = Field(ge=1)
    external_reference: str = Field(min_length=3, max_length=255)
    evidence_reference: str = Field(min_length=3, max_length=500)
    occurred_at: datetime
    correction_reason: str = Field(min_length=5, max_length=500)
    details: dict[str, object] | None = None

    @field_validator(
        "external_reference",
        "evidence_reference",
        "correction_reason",
        mode="before",
    )
    @classmethod
    def strip_correction_fields(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("external_reference")
    @classmethod
    def validate_external_reference(cls, value: str) -> str:
        result = validate_filing_reference(
            value,
            field_label="External reference",
            required=True,
            min_length=3,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("evidence_reference")
    @classmethod
    def validate_evidence_ref(cls, value: str) -> str:
        result = validate_evidence_reference(
            value,
            field_label="Evidence reference",
            required=True,
            min_length=3,
            max_length=500,
        )
        assert result is not None
        return result

    @field_validator("correction_reason")
    @classmethod
    def validate_correction_reason(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Correction reason",
            required=True,
            min_length=5,
            max_length=500,
            allow_multiline=True,
        )
        assert result is not None
        return result

    @model_validator(mode="after")
    def validate_timestamp(self) -> IpFilingTransactionCorrectionRequest:
        _validate_filing_timestamp(self.occurred_at)
        return self


class IpFilingTransactionRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    docket_id: str
    application_id: str
    transaction_kind: str
    attempt_key: str
    idempotency_key: str
    related_transaction_id: str | None
    filing_event_id: str | None
    external_reference: str
    evidence_reference: str
    occurred_at: datetime
    authorized_confirmation: str | None
    details_json: dict[str, object]
    recorded_by_membership_id: str
    created_at: datetime
    correction_count: int = 0
    last_corrected_at: datetime | None = None
    correction_reason: str | None = None


class IpFilingTransactionMutationResponse(BaseModel):
    application: TrademarkApplicationResponse
    transaction: IpFilingTransactionRecord
    event: IpDocketEventResponse | None = None
    idempotent_replay: bool = False


class IpFilingTransactionListResponse(BaseModel):
    application_id: str
    transactions: list[IpFilingTransactionRecord]
