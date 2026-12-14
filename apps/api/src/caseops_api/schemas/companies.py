from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, HttpUrl, field_validator

from caseops_api.services.field_validation import (
    validate_person_or_org_name,
    validate_workspace_slug,
)

CompanyTypeLiteral = Literal["law_firm", "corporate_legal", "solo"]
MembershipRoleLiteral = Literal[
    "owner", "admin", "partner", "member", "paralegal", "viewer"
]
# Admins can create or update any role below owner. Owners are the
# root of trust and are created only by the bootstrap flow; demoting
# the last owner is blocked by the companies service.
AssignableRoleLiteral = Literal["admin", "partner", "member", "paralegal", "viewer"]


class BootstrapCompanyRequest(BaseModel):
    company_name: str = Field(min_length=2, max_length=255)
    company_slug: str = Field(min_length=2, max_length=80)
    company_type: CompanyTypeLiteral
    owner_full_name: str = Field(min_length=2, max_length=255)
    owner_email: EmailStr
    owner_password: str = Field(min_length=12, max_length=128)

    @field_validator("company_name")
    @classmethod
    def check_company_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value,
            field_label="Firm / organisation name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("company_slug")
    @classmethod
    def check_company_slug(cls, value: str) -> str:
        return validate_workspace_slug(value)

    @field_validator("owner_full_name")
    @classmethod
    def check_owner_full_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value,
            field_label="Full name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result


class CompanyUserCreateRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=255)
    email: EmailStr
    password: str = Field(min_length=12, max_length=128)
    role: AssignableRoleLiteral = "member"

    @field_validator("full_name")
    @classmethod
    def check_full_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value,
            field_label="Full name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result


class CompanyUserUpdateRequest(BaseModel):
    role: AssignableRoleLiteral | None = None
    is_active: bool | None = None


class CompanyUserRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    membership_id: str
    role: MembershipRoleLiteral
    membership_active: bool
    user_id: str
    email: EmailStr
    full_name: str
    user_active: bool
    created_at: datetime


class CompanyUsersResponse(BaseModel):
    company_id: str
    company_slug: str
    users: list[CompanyUserRecord]


class CompanyProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    slug: str
    company_type: CompanyTypeLiteral
    tenant_key: str
    primary_contact_email: EmailStr | None
    billing_contact_name: str | None
    billing_contact_email: EmailStr | None
    headquarters: str | None
    timezone: str
    website_url: HttpUrl | None
    practice_summary: str | None
    is_active: bool
    created_at: datetime


class CompanyProfileUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=255)
    primary_contact_email: EmailStr | None = None
    billing_contact_name: str | None = Field(default=None, min_length=2, max_length=255)
    billing_contact_email: EmailStr | None = None
    headquarters: str | None = Field(default=None, min_length=2, max_length=255)
    timezone: str | None = Field(default=None, min_length=2, max_length=64)
    website_url: HttpUrl | None = None
    practice_summary: str | None = Field(default=None, max_length=4000)

    @field_validator("name")
    @classmethod
    def check_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_person_or_org_name(
            value,
            field_label="Firm / organisation name",
            required=True,
            min_length=2,
            max_length=255,
        )

    @field_validator("billing_contact_name")
    @classmethod
    def check_billing_contact_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_person_or_org_name(
            value,
            field_label="Billing contact name",
            required=True,
            min_length=2,
            max_length=255,
        )
