from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from caseops_api.services.field_validation import (
    validate_calendar_date,
    validate_email_address,
    validate_ip_identifier,
    validate_iso_currency_code,
    validate_jurisdiction_list,
    validate_meaningful_text,
    validate_person_or_org_name,
    validate_phone,
    validate_place_name,
    validate_practice_area_list,
)

OutsideCounselPanelStatusLiteral = Literal["active", "preferred", "inactive"]
OutsideCounselAssignmentStatusLiteral = Literal["proposed", "approved", "active", "closed"]
OutsideCounselSpendStatusLiteral = Literal[
    "submitted",
    "approved",
    "partially_approved",
    "disputed",
    "paid",
]
OutsideCounselPaymentTrackingStatusLiteral = Literal[
    "unpaid",
    "partially_paid",
    "paid",
]
OutsideCounselTaskStatusLiteral = Literal[
    "pending",
    "in_progress",
    "submitted_for_review",
    "changes_requested",
    "completed",
    "cancelled",
    "reassigned",
]
OutsideCounselTaskPriorityLiteral = Literal["normal", "high", "urgent"]
OutsideCounselFileStageLiteral = Literal["staged", "replaced", "submitted", "superseded"]
OutsideCounselFileReviewStatusLiteral = Literal[
    "pending_submission",
    "submitted_for_review",
    "changes_requested",
    "approved",
    "rejected",
]


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned or None
    return value


class OutsideCounselCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=255)
    primary_contact_name: str | None = Field(default=None, max_length=255)
    primary_contact_email: str | None = Field(default=None, max_length=320)
    primary_contact_phone: str | None = Field(default=None, max_length=40)
    firm_city: str | None = Field(default=None, max_length=255)
    jurisdictions: list[str] = Field(default_factory=list, max_length=12)
    practice_areas: list[str] = Field(default_factory=list, max_length=12)
    panel_status: OutsideCounselPanelStatusLiteral = "active"
    internal_notes: str | None = Field(default=None, max_length=4000)

    @field_validator(
        "primary_contact_name",
        "primary_contact_email",
        "primary_contact_phone",
        "firm_city",
        "internal_notes",
        mode="before",
    )
    @classmethod
    def _coerce_blank(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value, field_label="Firm or individual name", required=True
        )
        assert result is not None
        return result

    @field_validator("primary_contact_name")
    @classmethod
    def _validate_contact_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(value, field_label="Primary contact", required=False)

    @field_validator("primary_contact_email")
    @classmethod
    def _validate_contact_email(cls, value: str | None) -> str | None:
        return validate_email_address(value, field_label="Email", required=False)

    @field_validator("primary_contact_phone")
    @classmethod
    def _validate_contact_phone(cls, value: str | None) -> str | None:
        return validate_phone(value, field_label="Phone", required=False)

    @field_validator("firm_city")
    @classmethod
    def _validate_firm_city(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="City", required=False, min_length=2, max_length=255
        )

    @field_validator("internal_notes")
    @classmethod
    def _validate_internal_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Internal notes",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("jurisdictions")
    @classmethod
    def _validate_jurisdictions(cls, value: list[str]) -> list[str]:
        return validate_jurisdiction_list(value)

    @field_validator("practice_areas")
    @classmethod
    def _validate_practice_areas(cls, value: list[str]) -> list[str]:
        return validate_practice_area_list(value)


class OutsideCounselUpdateRequest(BaseModel):
    name: str | None = Field(default=None, max_length=255)
    primary_contact_name: str | None = Field(default=None, max_length=255)
    primary_contact_email: str | None = Field(default=None, max_length=320)
    primary_contact_phone: str | None = Field(default=None, max_length=40)
    firm_city: str | None = Field(default=None, max_length=255)
    jurisdictions: list[str] | None = Field(default=None, max_length=12)
    practice_areas: list[str] | None = Field(default=None, max_length=12)
    panel_status: OutsideCounselPanelStatusLiteral | None = None
    internal_notes: str | None = Field(default=None, max_length=4000)

    @field_validator(
        "primary_contact_name",
        "primary_contact_email",
        "primary_contact_phone",
        "firm_city",
        "internal_notes",
        mode="before",
    )
    @classmethod
    def _coerce_blank(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_person_or_org_name(
            value, field_label="Firm or individual name", required=True
        )

    @field_validator("primary_contact_name")
    @classmethod
    def _validate_contact_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(value, field_label="Primary contact", required=False)

    @field_validator("primary_contact_email")
    @classmethod
    def _validate_contact_email(cls, value: str | None) -> str | None:
        return validate_email_address(value, field_label="Email", required=False)

    @field_validator("primary_contact_phone")
    @classmethod
    def _validate_contact_phone(cls, value: str | None) -> str | None:
        return validate_phone(value, field_label="Phone", required=False)

    @field_validator("firm_city")
    @classmethod
    def _validate_firm_city(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="City", required=False, min_length=2, max_length=255
        )

    @field_validator("internal_notes")
    @classmethod
    def _validate_internal_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Internal notes",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("jurisdictions")
    @classmethod
    def _validate_jurisdictions(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return validate_jurisdiction_list(value)

    @field_validator("practice_areas")
    @classmethod
    def _validate_practice_areas(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return validate_practice_area_list(value)


class OutsideCounselAssignmentCreateRequest(BaseModel):
    matter_id: str
    counsel_id: str
    role_summary: str | None = Field(default=None, min_length=2, max_length=255)
    budget_amount_minor: int | None = Field(default=None, ge=0)
    currency: str = Field(default="INR", min_length=3, max_length=8)
    status: OutsideCounselAssignmentStatusLiteral = "approved"
    internal_notes: str | None = Field(default=None, max_length=4000)

    @field_validator("role_summary", "internal_notes", mode="before")
    @classmethod
    def _coerce_blank(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("role_summary")
    @classmethod
    def _validate_role_summary(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Role summary", required=False, min_length=2, max_length=255
        )

    @field_validator("currency")
    @classmethod
    def _validate_currency(cls, value: str) -> str:
        result = validate_iso_currency_code(value, field_label="Currency", required=True)
        assert result is not None
        return result

    @field_validator("internal_notes")
    @classmethod
    def _validate_internal_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Internal notes",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )


class OutsideCounselSpendRecordCreateRequest(BaseModel):
    matter_id: str
    counsel_id: str
    assignment_id: str | None = None
    invoice_reference: str | None = Field(default=None, min_length=2, max_length=120)
    stage_label: str | None = Field(default=None, min_length=2, max_length=120)
    description: str = Field(min_length=2, max_length=500)
    currency: str = Field(default="INR", min_length=3, max_length=8)
    amount_minor: int = Field(ge=0)
    approved_amount_minor: int | None = Field(default=None, ge=0)
    status: OutsideCounselSpendStatusLiteral = "submitted"
    billed_on: date | None = None
    due_on: date | None = None
    paid_on: date | None = None
    notes: str | None = Field(default=None, max_length=4000)

    @field_validator("invoice_reference", "stage_label", "notes", mode="before")
    @classmethod
    def _coerce_blank(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("description", mode="before")
    @classmethod
    def _strip_description(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("invoice_reference")
    @classmethod
    def _validate_invoice_reference(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value,
            field_label="Invoice reference",
            required=False,
            min_length=2,
            max_length=120,
        )

    @field_validator("stage_label")
    @classmethod
    def _validate_stage_label(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Stage label", required=False, min_length=2, max_length=120
        )

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Description", required=True, min_length=2, max_length=500
        )
        assert result is not None
        return result

    @field_validator("currency")
    @classmethod
    def _validate_currency(cls, value: str) -> str:
        result = validate_iso_currency_code(value, field_label="Currency", required=True)
        assert result is not None
        return result

    @field_validator("notes")
    @classmethod
    def _validate_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Notes",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("billed_on", "due_on", "paid_on")
    @classmethod
    def _validate_dates(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Date")

    @model_validator(mode="after")
    def due_not_before_billed(self) -> OutsideCounselSpendRecordCreateRequest:
        # Same rule and wording as InvoiceCreateRequest; the update service
        # applies it to the merged record.
        if self.billed_on and self.due_on and self.due_on < self.billed_on:
            raise ValueError("Due date cannot be earlier than the issue date.")
        return self


class OutsideCounselSpendRecordUpdateRequest(BaseModel):
    assignment_id: str | None = None
    invoice_reference: str | None = Field(default=None, min_length=2, max_length=120)
    stage_label: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, min_length=2, max_length=500)
    currency: str | None = Field(default=None, min_length=3, max_length=8)
    amount_minor: int | None = Field(default=None, ge=0)
    approved_amount_minor: int | None = Field(default=None, ge=0)
    status: OutsideCounselSpendStatusLiteral | None = None
    billed_on: date | None = None
    due_on: date | None = None
    paid_on: date | None = None
    notes: str | None = Field(default=None, max_length=4000)

    @field_validator("invoice_reference", "stage_label", "notes", mode="before")
    @classmethod
    def _coerce_blank(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("description", mode="before")
    @classmethod
    def _strip_description(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("invoice_reference")
    @classmethod
    def _validate_invoice_reference(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value,
            field_label="Invoice reference",
            required=False,
            min_length=2,
            max_length=120,
        )

    @field_validator("stage_label")
    @classmethod
    def _validate_stage_label(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Stage label", required=False, min_length=2, max_length=120
        )

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value, field_label="Description", required=True, min_length=2, max_length=500
        )

    @field_validator("currency")
    @classmethod
    def _validate_currency(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_iso_currency_code(value, field_label="Currency", required=True)

    @field_validator("notes")
    @classmethod
    def _validate_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Notes",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("billed_on", "due_on", "paid_on")
    @classmethod
    def _validate_dates(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Date")


class OutsideCounselRecord(BaseModel):
    id: str
    company_id: str
    name: str
    primary_contact_name: str | None
    primary_contact_email: str | None
    primary_contact_phone: str | None
    firm_city: str | None
    jurisdictions: list[str]
    practice_areas: list[str]
    panel_status: OutsideCounselPanelStatusLiteral
    internal_notes: str | None
    total_matters_count: int
    active_matters_count: int
    total_spend_minor: int
    approved_spend_minor: int
    active_tasks_count: int = 0
    submitted_tasks_count: int = 0
    created_at: datetime
    updated_at: datetime


class OutsideCounselAssignmentRecord(BaseModel):
    id: str
    company_id: str
    matter_id: str
    matter_title: str
    matter_code: str
    counsel_id: str
    counsel_name: str
    assigned_by_membership_id: str | None
    assigned_by_name: str | None
    role_summary: str | None
    budget_amount_minor: int | None
    fee_agreed_minor: int | None
    currency: str
    status: OutsideCounselAssignmentStatusLiteral
    internal_notes: str | None
    created_at: datetime
    updated_at: datetime


class OutsideCounselSpendRecord(BaseModel):
    id: str
    company_id: str
    matter_id: str
    matter_title: str
    matter_code: str
    counsel_id: str
    counsel_name: str
    assignment_id: str | None
    recorded_by_membership_id: str | None
    recorded_by_name: str | None
    invoice_reference: str | None
    stage_label: str | None
    description: str
    currency: str
    amount_minor: int
    approved_amount_minor: int
    paid_amount_minor: int
    pending_amount_minor: int
    status: OutsideCounselSpendStatusLiteral
    payment_status: OutsideCounselSpendStatusLiteral
    payment_tracking_status: OutsideCounselPaymentTrackingStatusLiteral
    billed_on: date | None
    due_on: date | None
    paid_on: date | None
    notes: str | None
    created_at: datetime
    updated_at: datetime


class OutsideCounselTaskReferenceDocRecord(BaseModel):
    id: str
    matter_attachment_id: str
    original_filename: str
    content_type: str | None = None
    size_bytes: int = 0


class OutsideCounselTaskFileRecord(BaseModel):
    id: str
    task_id: str
    portal_user_id: str | None = None
    submission_version: int
    original_filename: str
    content_type: str | None = None
    size_bytes: int
    sha256_hex: str
    stage_status: OutsideCounselFileStageLiteral
    replace_count: int
    can_replace: bool
    replaced_from_file_id: str | None = None
    replaced_at: datetime | None = None
    submitted_at: datetime | None = None
    matter_attachment_id: str | None = None
    review_status: OutsideCounselFileReviewStatusLiteral
    review_comment: str | None = None
    reviewed_by_membership_id: str | None = None
    reviewed_by_name: str | None = None
    reviewed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class OutsideCounselTaskRecord(BaseModel):
    id: str
    company_id: str
    matter_id: str
    matter_title: str | None = None
    matter_code: str | None = None
    assignment_id: str | None = None
    outside_counsel_id: str | None = None
    counsel_name: str | None = None
    portal_user_id: str
    portal_user_name: str | None = None
    portal_user_email: str | None = None
    internal_contact_membership_id: str | None = None
    internal_contact_name: str | None = None
    created_by_membership_id: str | None = None
    title: str
    instructions: str | None = None
    expected_deliverables: list[str] = Field(default_factory=list)
    priority: OutsideCounselTaskPriorityLiteral
    assigned_on: date
    due_on: date | None = None
    requires_document: bool = True
    status: OutsideCounselTaskStatusLiteral
    is_overdue: bool = False
    counsel_status_label: str
    firm_status_label: str
    completion_note: str | None = None
    review_comment: str | None = None
    reviewed_by_membership_id: str | None = None
    reviewed_by_name: str | None = None
    reviewed_at: datetime | None = None
    submitted_at: datetime | None = None
    submission_version: int = 0
    reassigned_from_portal_user_id: str | None = None
    reference_documents: list[OutsideCounselTaskReferenceDocRecord] = Field(default_factory=list)
    files: list[OutsideCounselTaskFileRecord] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class OutsideCounselTaskCreateRequest(BaseModel):
    portal_user_id: str
    title: str = Field(min_length=2, max_length=255)
    instructions: str | None = Field(default=None, max_length=8000)
    expected_deliverables: list[str] = Field(default_factory=list, max_length=20)
    priority: OutsideCounselTaskPriorityLiteral = "normal"
    assigned_on: date | None = None
    due_on: date | None = None
    internal_contact_membership_id: str | None = None
    reference_document_ids: list[str] = Field(default_factory=list, max_length=25)
    requires_document: bool = True

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        res = validate_meaningful_text(
            value, field_label="Task title", required=True, min_length=2, max_length=255
        )
        assert res is not None
        return res

    @model_validator(mode="after")
    def _due_not_before_assigned(self) -> OutsideCounselTaskCreateRequest:
        if self.assigned_on and self.due_on and self.due_on < self.assigned_on:
            raise ValueError("Due date cannot be earlier than the assigned date.")
        return self


class OutsideCounselTaskFileDecisionInput(BaseModel):
    file_id: str
    review_status: Literal["approved", "changes_requested", "rejected"]
    comment: str | None = Field(default=None, max_length=2000)


class OutsideCounselTaskReviewRequest(BaseModel):
    decision: Literal["approve", "request_changes", "reject"]
    comment: str | None = Field(default=None, max_length=4000)
    file_decisions: list[OutsideCounselTaskFileDecisionInput] = Field(default_factory=list)


class OutsideCounselTaskReassignRequest(BaseModel):
    new_portal_user_id: str
    reason: str | None = Field(default=None, max_length=2000)


class OutsideCounselTaskCancelRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=2000)

    @field_validator("reason")
    @classmethod
    def _validate_reason(cls, value: str) -> str:
        res = validate_meaningful_text(
            value, field_label="Cancellation reason", required=True, min_length=3, max_length=2000
        )
        assert res is not None
        return res


class OutsideCounselTaskListResponse(BaseModel):
    tasks: list[OutsideCounselTaskRecord]
    permissions: dict[str, bool] | None = None


class OutsideCounselSubmissionRecord(BaseModel):
    attachment_id: str
    matter_id: str
    matter_title: str | None = None
    matter_code: str | None = None
    original_filename: str
    content_type: str | None = None
    size_bytes: int
    document_type: str | None = None
    document_category: str = "Outside Counsel Submission"
    category_label: str
    outside_counsel_task_id: str | None = None
    task_title: str | None = None
    outside_counsel_id: str | None = None
    counsel_name: str | None = None
    submitted_by_portal_user_id: str | None = None
    submitted_by_name: str | None = None
    submitted_by_email: str | None = None
    submitted_at: datetime | None = None
    review_status: str | None = None
    version: int = 1
    file_versions: list[OutsideCounselTaskFileRecord] = Field(default_factory=list)


class OutsideCounselSubmissionListResponse(BaseModel):
    submissions: list[OutsideCounselSubmissionRecord]


class OutsideCounselOverdueCheckResponse(BaseModel):
    checked_count: int
    overdue_count: int
    notified_count: int


class OutsideCounselPortfolioSummary(BaseModel):
    company_id: str
    currency: str = "INR"
    currency_codes: list[str]
    currency_count: int
    multi_currency: bool
    total_counsel_count: int
    profile_count: int
    active_counsel_count: int = 0
    inactive_counsel_count: int = 0
    preferred_panel_count: int
    active_assignment_count: int
    active_task_count: int = 0
    submitted_for_review_count: int = 0
    completed_task_count: int = 0
    overdue_task_count: int = 0
    total_agreed_minor: int
    total_budget_minor: int
    total_spend_minor: int
    pending_claims_minor: int = 0
    approved_spend_minor: int
    total_paid_minor: int
    total_pending_minor: int
    outstanding_minor: int = 0
    disputed_spend_minor: int
    pending_invoice_count: int
    overdue_invoice_count: int
    collected_invoice_minor: int
    outstanding_invoice_minor: int
    profitability_signal_minor: int
    payment_status_counts: dict[str, int]


class OutsideCounselMatterSpendSummary(BaseModel):
    matter_id: str
    matter_title: str
    matter_code: str
    currency: str = "INR"
    currency_codes: list[str]
    currency_count: int
    multi_currency: bool
    assigned_counsel_count: int
    invoice_count: int
    pending_invoice_count: int
    overdue_invoice_count: int
    total_agreed_minor: int
    total_spend_minor: int
    pending_claims_minor: int = 0
    approved_spend_minor: int
    total_paid_minor: int
    total_pending_minor: int
    outstanding_minor: int = 0
    payment_status_counts: dict[str, int]


class OutsideCounselWorkspaceResponse(BaseModel):
    summary: OutsideCounselPortfolioSummary
    profiles: list[OutsideCounselRecord]
    assignments: list[OutsideCounselAssignmentRecord]
    spend_records: list[OutsideCounselSpendRecord]
    matter_summaries: list[OutsideCounselMatterSpendSummary]


class OutsideCounselProfileInvoiceSummary(BaseModel):
    id: str
    matter_id: str
    matter_title: str | None = None
    matter_code: str | None = None
    invoice_number: str
    status: str
    currency: str
    total_amount_minor: int
    amount_received_minor: int
    balance_due_minor: int
    issued_on: date
    due_on: date | None = None
    is_superseded: bool = False


class OutsideCounselDetailResponse(BaseModel):
    profile: OutsideCounselRecord
    assignments: list[OutsideCounselAssignmentRecord]
    spend_records: list[OutsideCounselSpendRecord]
    tasks: list[OutsideCounselTaskRecord]
    invoices: list[OutsideCounselProfileInvoiceSummary]


class MatterCounselPageCurrency(BaseModel):
    currency: str
    recorded_budget_minor: int
    unpriced_assignment_count: int
    amount_minor: int
    approved_amount_minor: int
    paid_amount_minor: int
    pending_amount_minor: int


class MatterCounselContextResponse(BaseModel):
    """Two independent bounded pages; monetary totals describe only these pages."""

    matter_id: str
    matter_title: str
    matter_code: str
    matter_status: str
    matter_is_active: bool
    lifecycle_version: int
    totals_scope: Literal["page"] = "page"
    assignments: list[OutsideCounselAssignmentRecord]
    spend_records: list[OutsideCounselSpendRecord]
    assignment_limit: int
    spend_limit: int
    assignment_next_after: str | None
    spend_next_after: str | None
    currencies: list[MatterCounselPageCurrency]


class OutsideCounselRecommendationRequest(BaseModel):
    matter_id: str
    limit: int = Field(default=5, ge=1, le=10)


class OutsideCounselRecommendationSpend(BaseModel):
    currency: str
    approved_spend_minor: int


class OutsideCounselRecommendationRecord(BaseModel):
    counsel_id: str
    counsel_name: str
    panel_status: OutsideCounselPanelStatusLiteral
    score: float
    total_matters_count: int
    active_matters_count: int
    approved_spend_minor: int = Field(
        deprecated=True,
        description=(
            "INR subtotal for earlier clients. Use approved_spend_by_currency for all subtotals."
        ),
    )
    approved_spend_by_currency: list[OutsideCounselRecommendationSpend]
    evidence: list[str]


class OutsideCounselRecommendationResponse(BaseModel):
    matter_id: str
    matter_title: str
    matter_code: str
    generated_at: datetime
    results: list[OutsideCounselRecommendationRecord]


class WorkspaceCounselSearchHit(BaseModel):
    id: str
    name: str
    firm_name: str | None = None
    primary_contact_name: str | None = None
    city: str | None = None
    state: str | None = None
    courts: list[str] = Field(default_factory=list)
    practice_areas: list[str] = Field(default_factory=list)
    email: str | None = None
    phone: str | None = None
    status: str = "active"
    source: Literal["workspace"] = "workspace"


class ExternalCounselSuggestionRecord(BaseModel):
    directory_id: str
    name: str
    firm_name: str
    city: str
    state: str
    courts: list[str] = Field(default_factory=list)
    practice_areas: list[str] = Field(default_factory=list)
    contact_email: str | None = None
    contact_phone: str | None = None
    website_url: str
    source_name: str
    source_url: str
    experience_summary: str
    already_in_workspace: bool = False
    existing_counsel_id: str | None = None


class OutsideCounselDirectorySearchResponse(BaseModel):
    query: str = ""
    workspace_results: list[WorkspaceCounselSearchHit] = Field(default_factory=list)
    external_suggestions: list[ExternalCounselSuggestionRecord] = Field(default_factory=list)
    external_directory_url: str
    external_source_note: str


class ExternalCounselImportRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=255)
    firm_name: str | None = Field(default=None, max_length=255)
    city: str | None = Field(default=None, max_length=120)
    state: str | None = Field(default=None, max_length=120)
    courts: list[str] = Field(default_factory=list, max_length=20)
    practice_areas: list[str] = Field(default_factory=list, max_length=20)
    email: str | None = Field(default=None, max_length=320)
    phone: str | None = Field(default=None, max_length=40)
    source_name: str | None = Field(default=None, max_length=160)
    source_url: str | None = Field(default=None, max_length=2048)
    matter_id: str | None = Field(default=None, max_length=36)
    role_summary: str = Field(default="Outside Counsel", max_length=255)


class ExternalCounselImportResponse(BaseModel):
    counsel_id: str
    name: str
    firm_name: str | None = None
    created_new: bool = False
    assigned_to_matter: bool = False
    assignment_id: str | None = None
