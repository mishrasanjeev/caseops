"""Tier-1 Enterprise IAM (SAML 2.0 / OIDC / SCIM 2.0), Dual-Custodian Owner-Proof Walls,
10k-Seat Cursor Access Reviews, Cloud KMS CMEK, Outbound Prompt DLP, SIEM & India DPDP Act 2023.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import xml.etree.ElementTree as StdET
from datetime import UTC, datetime, timedelta
from typing import Any

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from defusedxml import ElementTree as DefusedET
from defusedxml.common import DefusedXmlException
from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from caseops_api.core.redaction import redact_provider_error, sanitize_audit_metadata
from caseops_api.core.security import hash_password
from caseops_api.db.models import (
    AuditActorType,
    AuditEvent,
    Client,
    Company,
    CompanyMembership,
    DpdpComplianceJob,
    EmployeeEmploymentStatus,
    EmployeeProfile,
    EnterpriseIamPolicy,
    EthicalWall,
    EthicalWallCustodianPolicy,
    LegalHold,
    LegalHoldItem,
    LegalHoldStatus,
    Matter,
    MatterAccessGrant,
    MatterIntakeRequest,
    MembershipRole,
    PortalUser,
    Team,
    TeamMembership,
    TenantEnterpriseIdentityConfiguration,
    User,
)
from caseops_api.schemas.enterprise_spaces_eval import (
    AccessReviewMemberRecord,
    CmekEnvelopeVerifyRequest,
    CmekEnvelopeVerifyResponse,
    CursorAccessReviewPageResponse,
    DlpFindingRecord,
    DlpPolicyConfig,
    DlpPromptScanRequest,
    DlpPromptScanResponse,
    DpdpComplianceJobListResponse,
    DpdpComplianceJobRecord,
    DpdpJobCreateRequest,
    EnterpriseIamPolicyResponse,
    EnterpriseIamPolicyUpdateRequest,
    OwnerProofWallPolicyListResponse,
    OwnerProofWallPolicyRecord,
    SamlAssertionValidateRequest,
    SamlAssertionValidateResponse,
    ScimEmailEntry,
    ScimListResponse,
    ScimNameInput,
    ScimRoleEntry,
    ScimTokenIssueResponse,
    ScimUserCreateRequest,
    ScimUserPatchRequest,
    ScimUserResource,
    SiemPolicyConfig,
    SiemPreviewResponse,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.session_context import SessionContext

_APPROVED_RESIDENCY_REGIONS = frozenset(
    {
        "asia-south1",
        "asia-south2",
        "eu-west1",
        "us-east1",
    }
)

_ALLOWED_SCIM_ROLES = {
    "admin": MembershipRole.ADMIN.value,
    "partner": MembershipRole.PARTNER.value,
    "member": MembershipRole.MEMBER.value,
    "paralegal": MembershipRole.PARALEGAL.value,
    "viewer": MembershipRole.VIEWER.value,
}

# Zero-ReDoS fixed-bound patterns for Outbound Prompt DLP (GAP-42).
_GSTIN_RE = re.compile(r"\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b")
_PAN_RE = re.compile(r"\b[A-Z]{5}[0-9]{4}[A-Z]\b")
_AADHAAR_RE = re.compile(r"\b[2-9][0-9]{3}[ -][0-9]{4}[ -][0-9]{4}\b|\b[2-9][0-9]{11}\b")
_IN_PHONE_RE = re.compile(
    r"(?<!\d)\+91[ -][6-9][0-9]{9}(?!\d)"
    r"|(?<!\d)\+91[6-9][0-9]{9}(?!\d)"
    r"|(?<!\d)[6-9][0-9]{4}[ -][0-9]{5}(?!\d)"
    r"|(?<!\d)[6-9][0-9]{9}(?!\d)"
)
_KNOWN_API_SECRET_RE = re.compile(
    r"\b(?:sk-[A-Za-z0-9_-]{16,120}"
    r"|AIza[0-9A-Za-z_-]{28,48}"
    r"|ghp_[A-Za-z0-9]{24,60}"
    r"|AKIA[0-9A-Z]{16}"
    r"|cs_scim_[A-Za-z0-9_-]{16,80})\b"
)
_MNPI_TICKER_RE = re.compile(
    r"\b(?:NSE|BSE):[A-Z0-9]{2,15}\b|\bPROJECT[ _-][A-Z][A-Za-z0-9]{2,24}\b"
)
_DOMAIN_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_SECRET_ASSIGN_KEYS = frozenset(
    {
        "apikey",
        "api_key",
        "apisecret",
        "api_secret",
        "clientsecret",
        "client_secret",
        "password",
        "passwd",
        "privatekey",
        "private_key",
        "secret",
        "accesstoken",
        "access_token",
        "bearer",
    }
)
_EDGE_PUNCT = "\"'<>[]{}(),;"


def _require_owner_or_admin(context: SessionContext) -> None:
    if context.membership.role not in (MembershipRole.OWNER, MembershipRole.ADMIN):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Enterprise security administration requires owner or admin role.",
        )


def _validate_domain(raw_domain: str) -> str:
    cleaned = raw_domain.strip().lower().lstrip("@")
    parts = cleaned.split(".")
    if len(parts) < 2 or len(cleaned) > 253:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid corporate domain: {raw_domain!r}.",
        )
    for part in parts:
        if not _DOMAIN_LABEL_RE.match(part):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Invalid corporate domain label in {raw_domain!r}.",
            )
    if not parts[-1].isalpha() or len(parts[-1]) < 2:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid corporate domain TLD in {raw_domain!r}.",
        )
    return cleaned


def _validate_email_linear(raw_email: str) -> tuple[str, str]:
    cleaned = raw_email.strip().lower()
    if not cleaned or len(cleaned) > 320 or any(ch.isspace() for ch in cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid email address.",
        )
    local, sep, domain = cleaned.partition("@")
    if not sep or not local or not domain or "@" in domain:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid email address.",
        )
    return cleaned, _validate_domain(domain)


def sp_urls_for_company(company: Company) -> tuple[str, str, str]:
    entity_id = f"https://app.caseops.in/api/enterprise-security/saml/{company.slug}/metadata"
    acs_url = f"https://app.caseops.in/api/enterprise-security/saml/{company.slug}/acs"
    metadata_url = "/api/enterprise-security/saml/metadata.xml"
    return entity_id, acs_url, metadata_url


def get_or_create_enterprise_iam_policy_row(
    session: Session,
    *,
    company_id: str,
    actor_membership_id: str | None = None,
) -> EnterpriseIamPolicy:
    row = session.scalar(
        select(EnterpriseIamPolicy).where(EnterpriseIamPolicy.company_id == company_id)
    )
    if row is not None:
        return row
    row = EnterpriseIamPolicy(
        company_id=company_id,
        updated_by_membership_id=actor_membership_id,
        sso_protocol="disabled",
        verified_domains_json=[],
        enforce_sso_only=False,
        scim_enabled=False,
        cmek_enabled=False,
        data_residency_region="asia-south1",
        dlp_policy_json=DlpPolicyConfig().model_dump(),
        ip_allowlist_cidrs_json=[],
        siem_config_json=SiemPolicyConfig().model_dump(),
    )
    try:
        with session.begin_nested():
            session.add(row)
            session.flush()
    except IntegrityError:
        existing = session.scalar(
            select(EnterpriseIamPolicy).where(EnterpriseIamPolicy.company_id == company_id)
        )
        if existing is not None:
            return existing
        raise
    return row


def _sync_identity_readiness_row(
    session: Session,
    *,
    company_id: str,
    policy: EnterpriseIamPolicy,
    actor_membership_id: str | None,
) -> TenantEnterpriseIdentityConfiguration:
    readiness = session.scalar(
        select(TenantEnterpriseIdentityConfiguration).where(
            TenantEnterpriseIdentityConfiguration.company_id == company_id
        )
    )
    if readiness is None:
        candidate = TenantEnterpriseIdentityConfiguration(company_id=company_id)
        try:
            with session.begin_nested():
                session.add(candidate)
                session.flush()
            readiness = candidate
        except IntegrityError:
            readiness = session.scalar(
                select(TenantEnterpriseIdentityConfiguration).where(
                    TenantEnterpriseIdentityConfiguration.company_id == company_id
                )
            )
            if readiness is None:
                raise

    readiness.idp_label = policy.idp_provider
    readiness.saml_status = (
        "enabled"
        if policy.sso_protocol == "saml2" and bool(policy.idp_sso_url)
        else ("configured" if policy.sso_protocol == "saml2" else "disabled")
    )
    readiness.oidc_status = (
        "enabled"
        if policy.sso_protocol == "oidc" and bool(policy.oidc_issuer_url)
        else ("configured" if policy.sso_protocol == "oidc" else "disabled")
    )
    readiness.scim_status = (
        "enabled"
        if policy.scim_enabled and bool(policy.scim_token_sha256)
        else ("configured" if policy.scim_enabled else "disabled")
    )
    readiness.sso_enforcement_status = "enforced" if policy.enforce_sso_only else "optional"
    readiness.domains_json = list(policy.verified_domains_json or [])
    readiness.updated_by_membership_id = actor_membership_id
    if readiness.saml_status == "enabled" or readiness.oidc_status == "enabled":
        readiness.not_enabled_reason = "Active Enterprise SSO policy configured."
    session.flush()
    return readiness


def _serialize_iam_policy(
    company: Company,
    row: EnterpriseIamPolicy,
) -> EnterpriseIamPolicyResponse:
    sp_entity_id, sp_acs_url, sp_metadata_url = sp_urls_for_company(company)
    raw_dlp = row.dlp_policy_json if isinstance(row.dlp_policy_json, dict) else {}
    raw_siem = row.siem_config_json if isinstance(row.siem_config_json, dict) else {}
    return EnterpriseIamPolicyResponse(
        id=row.id,
        company_id=row.company_id,
        company_slug=company.slug,
        sso_protocol=row.sso_protocol,
        idp_provider=row.idp_provider,
        idp_entity_id=row.idp_entity_id,
        idp_sso_url=row.idp_sso_url,
        has_idp_x509_cert=bool((row.idp_x509_cert_pem or "").strip()),
        oidc_issuer_url=row.oidc_issuer_url,
        oidc_client_id=row.oidc_client_id,
        verified_domains=list(row.verified_domains_json or []),
        enforce_sso_only=row.enforce_sso_only,
        scim_enabled=row.scim_enabled,
        has_scim_token=bool(row.scim_token_sha256),
        scim_last_sync_at=row.scim_last_sync_at,
        cmek_enabled=row.cmek_enabled,
        cmek_kms_key_uri=row.cmek_kms_key_uri,
        data_residency_region=row.data_residency_region,
        dlp_policy=DlpPolicyConfig(**{**DlpPolicyConfig().model_dump(), **raw_dlp}),
        ip_allowlist_cidrs=list(row.ip_allowlist_cidrs_json or []),
        siem_config=SiemPolicyConfig(**{**SiemPolicyConfig().model_dump(), **raw_siem}),
        sp_entity_id=sp_entity_id,
        sp_acs_url=sp_acs_url,
        sp_metadata_url=sp_metadata_url,
        updated_at=row.updated_at,
    )


def get_enterprise_iam_policy(
    session: Session,
    *,
    context: SessionContext,
) -> EnterpriseIamPolicyResponse:
    _require_owner_or_admin(context)
    row = get_or_create_enterprise_iam_policy_row(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
    )
    session.commit()
    return _serialize_iam_policy(context.company, row)


def update_enterprise_iam_policy(
    session: Session,
    *,
    context: SessionContext,
    payload: EnterpriseIamPolicyUpdateRequest,
) -> EnterpriseIamPolicyResponse:
    _require_owner_or_admin(context)
    region = payload.data_residency_region.strip().lower()
    if region not in _APPROVED_RESIDENCY_REGIONS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Unsupported data residency region {region!r}; "
                f"approved regions: {sorted(_APPROVED_RESIDENCY_REGIONS)}."
            ),
        )

    if payload.cmek_enabled and payload.cmek_kms_key_uri:
        uri = payload.cmek_kms_key_uri.strip()
        if f"/locations/{region}/" not in uri and region not in uri:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(f"CMEK KMS key URI must reside in configured residency region {region!r}."),
            )

    normalized_domains: list[str] = []
    seen_domains: set[str] = set()
    for d in payload.verified_domains:
        if not d.strip():
            continue
        nd = _validate_domain(d)
        if nd not in seen_domains:
            seen_domains.add(nd)
            normalized_domains.append(nd)

    normalized_cidrs: list[str] = []
    for raw_cidr in payload.ip_allowlist_cidrs:
        cleaned_cidr = raw_cidr.strip()
        if not cleaned_cidr:
            continue
        try:
            net = ipaddress.ip_network(cleaned_cidr, strict=False)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Invalid IP allowlist CIDR {cleaned_cidr!r}.",
            ) from exc
        normalized_cidrs.append(str(net))

    row = get_or_create_enterprise_iam_policy_row(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
    )
    row.sso_protocol = payload.sso_protocol
    row.idp_provider = (payload.idp_provider or "").strip() or None
    row.idp_entity_id = (payload.idp_entity_id or "").strip() or None
    row.idp_sso_url = (payload.idp_sso_url or "").strip() or None
    if payload.idp_x509_cert_pem is not None:
        row.idp_x509_cert_pem = payload.idp_x509_cert_pem.strip() or None
    row.oidc_issuer_url = (payload.oidc_issuer_url or "").strip() or None
    row.oidc_client_id = (payload.oidc_client_id or "").strip() or None
    row.verified_domains_json = normalized_domains
    row.enforce_sso_only = payload.enforce_sso_only
    row.scim_enabled = payload.scim_enabled
    row.cmek_enabled = payload.cmek_enabled
    row.cmek_kms_key_uri = (payload.cmek_kms_key_uri or "").strip() or None
    row.data_residency_region = region
    row.dlp_policy_json = payload.dlp_policy.model_dump()
    row.ip_allowlist_cidrs_json = normalized_cidrs
    row.siem_config_json = payload.siem_config.model_dump()
    row.updated_by_membership_id = context.membership.id
    row.updated_at = datetime.now(UTC)
    session.add(row)
    session.flush()

    _sync_identity_readiness_row(
        session,
        company_id=context.company.id,
        policy=row,
        actor_membership_id=context.membership.id,
    )
    record_from_context(
        session,
        context,
        action="enterprise_iam.policy_updated",
        target_type="enterprise_iam_policy",
        target_id=row.id,
        metadata={
            "sso_protocol": row.sso_protocol,
            "enforce_sso_only": row.enforce_sso_only,
            "scim_enabled": row.scim_enabled,
            "cmek_enabled": row.cmek_enabled,
            "data_residency_region": row.data_residency_region,
            "verified_domain_count": len(normalized_domains),
        },
    )
    session.commit()
    session.refresh(row)
    return _serialize_iam_policy(context.company, row)


# ---------------------------------------------------------------------------
# SAML 2.0 SP Metadata & XXE-Safe Assertion Validation + OIDC Claim Validation
# ---------------------------------------------------------------------------


def generate_saml_sp_metadata_xml(
    session: Session,
    *,
    context: SessionContext,
) -> str:
    _require_owner_or_admin(context)
    _ = session
    sp_entity_id, sp_acs_url, _ = sp_urls_for_company(context.company)
    md_ns = "urn:oasis:names:tc:SAML:2.0:metadata"
    StdET.register_namespace("md", md_ns)

    root = StdET.Element(
        f"{{{md_ns}}}EntityDescriptor",
        attrib={"entityID": sp_entity_id},
    )
    sp_sso = StdET.SubElement(
        root,
        f"{{{md_ns}}}SPSSODescriptor",
        attrib={
            "AuthnRequestsSigned": "true",
            "WantAssertionsSigned": "true",
            "protocolSupportEnumeration": "urn:oasis:names:tc:SAML:2.0:protocol",
        },
    )
    name_id_fmt = StdET.SubElement(sp_sso, f"{{{md_ns}}}NameIDFormat")
    name_id_fmt.text = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"

    StdET.SubElement(
        sp_sso,
        f"{{{md_ns}}}AssertionConsumerService",
        attrib={
            "Binding": "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
            "Location": sp_acs_url,
            "index": "0",
            "isDefault": "true",
        },
    )
    xml_body = StdET.tostring(root, encoding="unicode", xml_declaration=True)
    return xml_body


def _local_tag(tag: str) -> str:
    if "}" in tag:
        return tag.rsplit("}", 1)[1]
    return tag


def _parse_saml_timestamp(raw_ts: str | None, field_name: str) -> datetime | None:
    if not raw_ts or not raw_ts.strip():
        return None
    cleaned = raw_ts.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(cleaned)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid SAML timestamp in {field_name}.",
        ) from exc
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def validate_saml_or_oidc_assertion(
    session: Session,
    *,
    context: SessionContext,
    payload: SamlAssertionValidateRequest,
) -> SamlAssertionValidateResponse:
    """Validate SAML 2.0 XML assertions (XXE-hardened via defusedxml) or OIDC ID-token claims."""
    _require_owner_or_admin(context)
    policy = get_or_create_enterprise_iam_policy_row(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
    )
    sp_entity_id, _, _ = sp_urls_for_company(context.company)
    expected_audience = (payload.expected_audience or "").strip() or sp_entity_id
    verified_domains = {
        str(d).strip().lower() for d in (policy.verified_domains_json or []) if str(d).strip()
    }
    now = datetime.now(UTC)

    # Branch 1: OIDC ID-token claim validation
    if payload.oidc_id_token_claims is not None and not (
        payload.saml_xml or payload.saml_response_b64
    ):
        claims = payload.oidc_id_token_claims
        raw_email = str(claims.get("email") or "").strip()
        subject_email, email_domain = _validate_email_linear(raw_email)
        if claims.get("email_verified") is not True:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="OIDC email_verified claim must be explicitly true.",
            )
        issuer = str(claims.get("iss") or "").strip()
        if not issuer:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="OIDC iss claim is required.",
            )
        if policy.oidc_issuer_url and issuer != policy.oidc_issuer_url:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="OIDC issuer does not match configured oidc_issuer_url.",
            )
        aud_claim = claims.get("aud")
        expected_oidc_aud = (
            (payload.expected_audience or "").strip()
            or (policy.oidc_client_id or "").strip()
            or sp_entity_id
        )
        aud_values = (
            [str(a) for a in aud_claim]
            if isinstance(aud_claim, list)
            else ([str(aud_claim)] if aud_claim is not None else [])
        )
        if expected_oidc_aud not in aud_values:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="OIDC aud claim does not match expected client audience.",
            )
        exp_val = claims.get("exp")
        if exp_val is None or isinstance(exp_val, bool):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="OIDC exp claim is required.",
            )
        not_after_dt = datetime.fromtimestamp(float(exp_val), tz=UTC)
        if now >= not_after_dt:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="OIDC ID token has expired.",
            )
        nbf_val = claims.get("nbf")
        not_before_dt: datetime | None = None
        if nbf_val is not None:
            not_before_dt = datetime.fromtimestamp(float(nbf_val), tz=UTC)
            if now + timedelta(seconds=60) < not_before_dt:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="OIDC ID token is not yet valid (nbf).",
                )
        if verified_domains and email_domain not in verified_domains:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Email domain {email_domain!r} is not authorized by workspace "
                    "verified_domains policy."
                ),
            )
        groups = [str(g) for g in (claims.get("groups") or []) if isinstance(g, str)]
        readiness = _sync_identity_readiness_row(
            session,
            company_id=context.company.id,
            policy=policy,
            actor_membership_id=context.membership.id,
        )
        readiness.last_test_status = "passed"
        readiness.last_tested_at = now
        record_from_context(
            session,
            context,
            action="enterprise_iam.oidc_claims_validated",
            target_type="enterprise_iam_policy",
            target_id=policy.id,
            metadata={"protocol": "oidc", "email_domain": email_domain},
        )
        session.commit()
        return SamlAssertionValidateResponse(
            valid=True,
            protocol="oidc",
            subject_email=subject_email,
            email_domain=email_domain,
            issuer=issuer,
            audience=expected_oidc_aud,
            not_before=not_before_dt,
            not_on_or_after=not_after_dt,
            groups=groups,
            domain_verified=bool(not verified_domains or email_domain in verified_domains),
            xxe_guard_enforced=True,
            validated_at=now,
        )

    # Branch 2: SAML 2.0 XML Assertion validation via defusedxml
    raw_xml = (payload.saml_xml or "").strip()
    if not raw_xml and payload.saml_response_b64:
        try:
            decoded_bytes = base64.b64decode(payload.saml_response_b64.strip(), validate=True)
            raw_xml = decoded_bytes.decode("utf-8")
        except (binascii.Error, UnicodeDecodeError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid base64-encoded SAMLResponse payload.",
            ) from exc

    if not raw_xml:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide saml_xml, saml_response_b64, or oidc_id_token_claims.",
        )

    try:
        xml_root = DefusedET.fromstring(
            raw_xml,
            forbid_dtd=True,
            forbid_entities=True,
            forbid_external=True,
        )
    except DefusedXmlException as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Blocked unsafe SAML XML: DTD / XXE / entity expansion is forbidden.",
        ) from exc
    except StdET.ParseError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Malformed SAML 2.0 XML payload.",
        ) from exc

    all_assertions = [elem for elem in xml_root.iter() if _local_tag(elem.tag) == "Assertion"]
    if len(all_assertions) != 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="SAML XML must contain exactly one <saml:Assertion> element.",
        )
    root_local = _local_tag(xml_root.tag)
    if root_local == "Assertion":
        assertion_el = xml_root
    elif root_local == "Response":
        direct_assertions = [
            child for child in list(xml_root) if _local_tag(child.tag) == "Assertion"
        ]
        if len(direct_assertions) != 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="SAML <Response> must contain exactly one direct <saml:Assertion> child.",
            )
        assertion_el = direct_assertions[0]
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="SAML XML root element must be <saml:Assertion> or <samlp:Response>.",
        )

    issuer_text = ""
    name_id_text = ""
    audiences: list[str] = []
    groups_found: list[str] = []
    not_before: datetime | None = None
    not_on_or_after: datetime | None = None

    for elem in assertion_el.iter():
        local = _local_tag(elem.tag)
        if local == "Issuer" and not issuer_text and (elem.text or "").strip():
            issuer_text = (elem.text or "").strip()
        elif local == "NameID" and not name_id_text and (elem.text or "").strip():
            name_id_text = (elem.text or "").strip()
        elif local == "Conditions":
            not_before = _parse_saml_timestamp(elem.attrib.get("NotBefore"), "NotBefore")
            not_on_or_after = _parse_saml_timestamp(
                elem.attrib.get("NotOnOrAfter"),
                "NotOnOrAfter",
            )
        elif local == "Audience" and (elem.text or "").strip():
            audiences.append((elem.text or "").strip())
        elif local == "Attribute":
            attr_name = (elem.attrib.get("Name") or "").strip().lower()
            vals = [
                (child.text or "").strip()
                for child in elem
                if _local_tag(child.tag) == "AttributeValue" and (child.text or "").strip()
            ]
            if attr_name in {"email", "mail", "emailaddress"} and vals and not name_id_text:
                name_id_text = vals[0]
            elif attr_name in {"groups", "group", "roles", "role"}:
                groups_found.extend(vals)

    if not issuer_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="SAML Assertion is missing <Issuer>.",
        )
    if policy.idp_entity_id and issuer_text != policy.idp_entity_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"SAML Issuer {issuer_text!r} does not match configured IdP Entity ID "
                f"{policy.idp_entity_id!r}."
            ),
        )

    if not audiences or expected_audience not in audiences:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"SAML AudienceRestriction mismatch: expected {expected_audience!r}, "
                f"got {audiences!r}."
            ),
        )

    if not_before is not None and now + timedelta(seconds=60) < not_before:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="SAML Assertion is not yet valid (NotBefore).",
        )
    if not_on_or_after is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="SAML Assertion Conditions must specify NotOnOrAfter.",
        )
    if now >= not_on_or_after:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="SAML Assertion has expired (NotOnOrAfter).",
        )

    subject_email, email_domain = _validate_email_linear(name_id_text)
    if verified_domains and email_domain not in verified_domains:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(f"SAML subject domain {email_domain!r} is not in workspace verified_domains."),
        )

    readiness = _sync_identity_readiness_row(
        session,
        company_id=context.company.id,
        policy=policy,
        actor_membership_id=context.membership.id,
    )
    readiness.last_test_status = "passed"
    readiness.last_tested_at = now
    record_from_context(
        session,
        context,
        action="enterprise_iam.saml_assertion_validated",
        target_type="enterprise_iam_policy",
        target_id=policy.id,
        metadata={
            "protocol": "saml2",
            "issuer": issuer_text,
            "email_domain": email_domain,
        },
    )
    session.commit()

    return SamlAssertionValidateResponse(
        valid=True,
        protocol="saml2",
        subject_email=subject_email,
        email_domain=email_domain,
        issuer=issuer_text,
        audience=expected_audience,
        not_before=not_before,
        not_on_or_after=not_on_or_after,
        groups=groups_found,
        domain_verified=bool(not verified_domains or email_domain in verified_domains),
        xxe_guard_enforced=True,
        validated_at=now,
    )


# ---------------------------------------------------------------------------
# SCIM 2.0 Bearer Token Issuance & Directory Provisioning (/Users & /Groups)
# ---------------------------------------------------------------------------


def issue_scim_bearer_token(
    session: Session,
    *,
    context: SessionContext,
) -> ScimTokenIssueResponse:
    _require_owner_or_admin(context)
    policy = get_or_create_enterprise_iam_policy_row(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
    )
    plaintext_token = f"cs_scim_{secrets.token_urlsafe(32)}"
    token_sha256 = hashlib.sha256(plaintext_token.encode("utf-8")).hexdigest()
    now = datetime.now(UTC)

    policy.scim_enabled = True
    policy.scim_token_sha256 = token_sha256
    policy.updated_by_membership_id = context.membership.id
    policy.updated_at = now
    session.add(policy)
    session.flush()

    _sync_identity_readiness_row(
        session,
        company_id=context.company.id,
        policy=policy,
        actor_membership_id=context.membership.id,
    )
    record_from_context(
        session,
        context,
        action="enterprise_iam.scim_token_issued",
        target_type="enterprise_iam_policy",
        target_id=policy.id,
        metadata={"token_prefix": plaintext_token[:14]},
    )
    session.commit()

    return ScimTokenIssueResponse(
        token=plaintext_token,
        token_prefix=plaintext_token[:14],
        token_sha256=token_sha256,
        scim_base_url="/api/enterprise-security/scim/v2",
        issued_at=now,
    )


def authenticate_scim_bearer_token(
    session: Session,
    *,
    raw_token: str,
) -> tuple[Company, EnterpriseIamPolicy]:
    token_clean = raw_token.strip()
    if not token_clean:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing SCIM bearer token.",
        )
    candidate_sha = hashlib.sha256(token_clean.encode("utf-8")).hexdigest()
    pol = session.scalar(
        select(EnterpriseIamPolicy).where(
            EnterpriseIamPolicy.scim_enabled.is_(True),
            EnterpriseIamPolicy.scim_token_sha256 == candidate_sha,
        )
    )
    matched_policy: EnterpriseIamPolicy | None = (
        pol
        if pol is not None
        and pol.scim_token_sha256 is not None
        and hmac.compare_digest(pol.scim_token_sha256, candidate_sha)
        else None
    )

    if matched_policy is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or disabled SCIM 2.0 bearer token.",
        )

    company = session.scalar(
        select(Company).where(
            Company.id == matched_policy.company_id,
            Company.is_active.is_(True),
        )
    )
    if company is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="SCIM workspace is inactive.",
        )
    return company, matched_policy


def _user_belongs_to_other_company(
    session: Session,
    *,
    user_id: str,
    company_id: str,
) -> bool:
    other = session.scalar(
        select(CompanyMembership.id)
        .where(
            CompanyMembership.user_id == user_id,
            CompanyMembership.company_id != company_id,
        )
        .limit(1)
    )
    return other is not None


def _serialize_scim_user(membership: CompanyMembership, user: User) -> ScimUserResource:
    parts = user.full_name.strip().split(" ", 1)
    given = parts[0] if parts else user.full_name
    family = parts[1] if len(parts) > 1 else ""
    return ScimUserResource(
        id=membership.id,
        userId=user.id,
        userName=user.email,
        displayName=user.full_name,
        name=ScimNameInput(
            givenName=given,
            familyName=family,
            formatted=user.full_name,
        ),
        emails=[ScimEmailEntry(value=user.email, primary=True, type="work")],
        active=bool(membership.is_active and user.is_active),
        role=membership.role,
        roles=[ScimRoleEntry(value=membership.role, primary=True)],
        meta={
            "resourceType": "User",
            "created": membership.created_at.isoformat(),
            "location": f"/api/enterprise-security/scim/v2/Users/{membership.id}",
        },
    )


def _extract_scim_filter_email(filter_expr: str | None) -> str | None:
    if not filter_expr or not filter_expr.strip():
        return None
    cleaned = filter_expr.strip()
    lower = cleaned.lower()
    for prefix in ("username eq ", "emails.value eq "):
        if lower.startswith(prefix):
            val = cleaned[len(prefix) :].strip().strip("\"'")
            return val.lower() if val else None
    return None


def scim_list_users(
    session: Session,
    *,
    company: Company,
    filter_expr: str | None = None,
    start_index: int = 1,
    count: int = 100,
) -> ScimListResponse:
    safe_start = max(1, start_index)
    safe_count = max(1, min(count, 200))
    filter_email = _extract_scim_filter_email(filter_expr)

    base_where = [CompanyMembership.company_id == company.id]
    if filter_email:
        base_where.append(func.lower(User.email) == filter_email)

    total = int(
        session.scalar(
            select(func.count(CompanyMembership.id))
            .join(User, User.id == CompanyMembership.user_id)
            .where(*base_where)
        )
        or 0
    )
    rows = session.execute(
        select(CompanyMembership, User)
        .join(User, User.id == CompanyMembership.user_id)
        .where(*base_where)
        .order_by(CompanyMembership.created_at.asc(), CompanyMembership.id.asc())
        .offset(safe_start - 1)
        .limit(safe_count)
    ).all()

    resources = [_serialize_scim_user(m, u).model_dump() for m, u in rows]
    return ScimListResponse(
        totalResults=total,
        startIndex=safe_start,
        itemsPerPage=len(resources),
        Resources=resources,
    )


def scim_list_groups(
    session: Session,
    *,
    company: Company,
) -> ScimListResponse:
    teams = list(
        session.scalars(
            select(Team)
            .where(Team.company_id == company.id, Team.is_active.is_(True))
            .order_by(Team.name.asc())
        ).all()
    )
    resources = [
        {
            "schemas": ["urn:ietf:params:scim:schemas:core:2.0:Group"],
            "id": t.id,
            "displayName": t.name,
            "meta": {"resourceType": "Group"},
        }
        for t in teams
    ]
    return ScimListResponse(
        totalResults=len(resources),
        startIndex=1,
        itemsPerPage=len(resources),
        Resources=resources,
    )


def _resolve_scim_role(raw_role: str | None, roles_list: list[ScimRoleEntry]) -> str:
    candidate = (raw_role or "").strip().lower()
    if not candidate and roles_list:
        candidate = roles_list[0].value.strip().lower()
    if not candidate:
        return MembershipRole.MEMBER.value
    if candidate == MembershipRole.OWNER.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="SCIM provisioning cannot assign the workspace owner role.",
        )
    mapped = _ALLOWED_SCIM_ROLES.get(candidate)
    if mapped is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Unsupported SCIM role {candidate!r}.",
        )
    return mapped


def scim_provision_user(
    session: Session,
    *,
    company: Company,
    policy: EnterpriseIamPolicy,
    payload: ScimUserCreateRequest,
    actor_membership_id: str | None = None,
) -> ScimUserResource:
    primary_email_raw = payload.emails[0].value if payload.emails else payload.userName
    email, email_domain = _validate_email_linear(primary_email_raw)

    verified_domains = {
        str(d).strip().lower() for d in (policy.verified_domains_json or []) if str(d).strip()
    }
    if not verified_domains:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="SCIM provisioning requires at least one verified workspace domain.",
        )
    if email_domain not in verified_domains:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"SCIM user domain {email_domain!r} is outside workspace verified_domains.",
        )

    mapped_role = _resolve_scim_role(payload.role, payload.roles)
    full_name = (payload.displayName or "").strip()
    if not full_name and payload.name is not None:
        if payload.name.formatted:
            full_name = payload.name.formatted.strip()
        else:
            full_name = " ".join(
                p.strip()
                for p in (payload.name.givenName or "", payload.name.familyName or "")
                if p.strip()
            )
    if not full_name:
        full_name = email.split("@", 1)[0].replace(".", " ").title()

    now = datetime.now(UTC)
    user = session.scalar(select(User).where(func.lower(User.email) == email))
    if user is None:
        user = User(
            email=email,
            full_name=full_name,
            password_hash=hash_password(secrets.token_urlsafe(32)),
            is_active=True,
        )
        session.add(user)
        session.flush()
    elif (
        full_name
        and user.full_name != full_name
        and not _user_belongs_to_other_company(session, user_id=user.id, company_id=company.id)
    ):
        user.full_name = full_name
        session.add(user)

    membership = session.scalar(
        select(CompanyMembership).where(
            CompanyMembership.company_id == company.id,
            CompanyMembership.user_id == user.id,
        )
    )
    if membership is None:
        membership = CompanyMembership(
            company_id=company.id,
            user_id=user.id,
            role=mapped_role,
            is_active=payload.active,
            sessions_valid_after=None if payload.active else now,
        )
        session.add(membership)
        session.flush()
    else:
        if membership.role == MembershipRole.OWNER.value:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="SCIM provisioning cannot modify or deactivate a workspace owner.",
            )
        membership.role = mapped_role
        membership.is_active = payload.active
        if not payload.active:
            membership.sessions_valid_after = now
        session.add(membership)
        session.flush()

    emp_profile = session.scalar(
        select(EmployeeProfile).where(
            EmployeeProfile.company_id == company.id,
            EmployeeProfile.membership_id == membership.id,
        )
    )
    target_emp_status = (
        EmployeeEmploymentStatus.ACTIVE if payload.active else EmployeeEmploymentStatus.INACTIVE
    )
    if emp_profile is None:
        emp_profile = EmployeeProfile(
            company_id=company.id,
            membership_id=membership.id,
            department=(payload.department or "").strip() or None,
            employment_status=target_emp_status,
            force_password_change=False,
        )
        session.add(emp_profile)
    else:
        if payload.department is not None:
            emp_profile.department = payload.department.strip() or None
        emp_profile.employment_status = target_emp_status
        session.add(emp_profile)

    policy.scim_last_sync_at = now
    session.add(policy)
    session.flush()

    record_audit(
        session,
        company_id=company.id,
        actor_type=(
            AuditActorType.HUMAN if actor_membership_id is not None else AuditActorType.SYSTEM
        ),
        actor_membership_id=actor_membership_id,
        actor_label="scim_v2_provisioning",
        action="scim.user_provisioned",
        target_type="company_membership",
        target_id=membership.id,
        metadata={
            "role": membership.role,
            "active": membership.is_active,
        },
    )
    session.commit()
    session.refresh(membership)
    session.refresh(user)
    return _serialize_scim_user(membership, user)


def scim_patch_user(
    session: Session,
    *,
    company: Company,
    policy: EnterpriseIamPolicy,
    membership_id: str,
    payload: ScimUserPatchRequest,
    actor_membership_id: str | None = None,
) -> ScimUserResource:
    row = session.execute(
        select(CompanyMembership, User)
        .join(User, User.id == CompanyMembership.user_id)
        .where(
            CompanyMembership.id == membership_id,
            CompanyMembership.company_id == company.id,
        )
    ).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="SCIM User membership not found.",
        )
    membership, user = row
    if membership.role == MembershipRole.OWNER.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="SCIM PATCH cannot modify, demote, or deactivate a workspace owner.",
        )

    desired_active: bool | None = payload.active
    desired_role: str | None = payload.role
    desired_display_name: str | None = None

    for op_item in payload.Operations:
        op_kind = op_item.op.strip().lower()
        if op_kind not in {"replace", "add"}:
            continue
        path_lower = (op_item.path or "").strip().lower()
        val = op_item.value
        if path_lower == "active" and isinstance(val, bool):
            desired_active = val
        elif path_lower in {"role", "roles"}:
            if isinstance(val, str):
                desired_role = val
            elif isinstance(val, list) and val and isinstance(val[0], dict):
                desired_role = str(val[0].get("value") or "")
        elif path_lower == "displayname" and isinstance(val, str):
            desired_display_name = val.strip()
        elif not path_lower and isinstance(val, dict):
            if isinstance(val.get("active"), bool):
                desired_active = val["active"]
            if isinstance(val.get("role"), str):
                desired_role = val["role"]
            if isinstance(val.get("displayName"), str):
                desired_display_name = val["displayName"].strip()

    now = datetime.now(UTC)
    if desired_role is not None and desired_role.strip():
        membership.role = _resolve_scim_role(desired_role, [])

    if desired_display_name and not _user_belongs_to_other_company(
        session, user_id=user.id, company_id=company.id
    ):
        user.full_name = desired_display_name
        session.add(user)

    if desired_active is not None:
        membership.is_active = desired_active
        if not desired_active:
            # Instant offboarding: invalidate all active sessions immediately.
            membership.sessions_valid_after = now
        emp_profile = session.scalar(
            select(EmployeeProfile).where(
                EmployeeProfile.company_id == company.id,
                EmployeeProfile.membership_id == membership.id,
            )
        )
        if emp_profile is not None:
            emp_profile.employment_status = (
                EmployeeEmploymentStatus.ACTIVE
                if desired_active
                else EmployeeEmploymentStatus.INACTIVE
            )
            session.add(emp_profile)

    session.add(membership)
    policy.scim_last_sync_at = now
    session.add(policy)
    session.flush()

    record_audit(
        session,
        company_id=company.id,
        actor_type=(
            AuditActorType.HUMAN if actor_membership_id is not None else AuditActorType.SYSTEM
        ),
        actor_membership_id=actor_membership_id,
        actor_label="scim_v2_patch",
        action=("scim.user_deactivated" if desired_active is False else "scim.user_updated"),
        target_type="company_membership",
        target_id=membership.id,
        metadata={
            "role": membership.role,
            "active": membership.is_active,
        },
    )
    session.commit()
    session.refresh(membership)
    session.refresh(user)
    return _serialize_scim_user(membership, user)


# ---------------------------------------------------------------------------
# Dual-Custodian Owner-Proof Ethical Wall Workflow (GAP-41)
# ---------------------------------------------------------------------------


def _serialize_owner_proof_policy(
    session: Session,
    *,
    company_id: str,
    policy: EthicalWallCustodianPolicy,
    wall: EthicalWall,
) -> OwnerProofWallPolicyRecord:
    matter_code: str | None = None
    if wall.matter_id:
        matter_code = session.scalar(
            select(Matter.matter_code).where(
                Matter.id == wall.matter_id,
                Matter.company_id == company_id,
            )
        )

    m_ids = {
        mid
        for mid in (
            wall.excluded_membership_id,
            policy.primary_custodian_membership_id,
            policy.secondary_custodian_membership_id,
        )
        if mid
    }
    member_lookup: dict[str, tuple[str, str, str]] = {}
    if m_ids:
        for m_id, full_name, email, role in session.execute(
            select(
                CompanyMembership.id,
                User.full_name,
                User.email,
                CompanyMembership.role,
            )
            .join(User, User.id == CompanyMembership.user_id)
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.id.in_(m_ids),
            )
        ).all():
            member_lookup[str(m_id)] = (str(full_name), str(email), str(role))

    excl_info = member_lookup.get(wall.excluded_membership_id or "")
    prim_info = member_lookup.get(policy.primary_custodian_membership_id or "")
    sec_info = member_lookup.get(policy.secondary_custodian_membership_id or "")

    return OwnerProofWallPolicyRecord(
        id=policy.id,
        company_id=policy.company_id,
        ethical_wall_id=policy.ethical_wall_id,
        matter_id=wall.matter_id,
        matter_code=matter_code,
        excluded_membership_id=wall.excluded_membership_id,
        excluded_email=excl_info[1] if excl_info else None,
        excluded_role=excl_info[2] if excl_info else None,
        primary_custodian_membership_id=policy.primary_custodian_membership_id,
        primary_custodian_name=prim_info[0] if prim_info else None,
        secondary_custodian_membership_id=policy.secondary_custodian_membership_id,
        secondary_custodian_name=sec_info[0] if sec_info else None,
        enforce_on_owners=policy.enforce_on_owners,
        approval_status=policy.approval_status,
        second_approved_at=policy.second_approved_at,
        created_at=policy.created_at,
        updated_at=policy.updated_at,
    )


def _is_excluded_by_wall(
    session: Session,
    *,
    company_id: str,
    wall: EthicalWall,
    membership_id: str,
) -> bool:
    if wall.excluded_membership_id == membership_id:
        return True
    if wall.excluded_team_id is not None:
        team_member_id = session.scalar(
            select(TeamMembership.id)
            .join(Team, Team.id == TeamMembership.team_id)
            .where(
                Team.company_id == company_id,
                TeamMembership.team_id == wall.excluded_team_id,
                TeamMembership.membership_id == membership_id,
            )
            .limit(1)
        )
        if team_member_id is not None:
            return True
    return False


def initiate_owner_proof_wall_policy(
    session: Session,
    *,
    context: SessionContext,
    ethical_wall_id: str,
    enforce_on_owners: bool = True,
) -> OwnerProofWallPolicyRecord:
    _require_owner_or_admin(context)
    wall = session.scalar(
        select(EthicalWall).where(
            EthicalWall.id == ethical_wall_id,
            EthicalWall.company_id == context.company.id,
            EthicalWall.revoked_at.is_(None),
        )
    )
    if wall is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Active ethical wall not found.",
        )
    if _is_excluded_by_wall(
        session,
        company_id=context.company.id,
        wall=wall,
        membership_id=context.membership.id,
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Excluded subject cannot act as primary custodian on their own ethical wall.",
        )

    policy = session.scalar(
        select(EthicalWallCustodianPolicy).where(
            EthicalWallCustodianPolicy.ethical_wall_id == wall.id,
            EthicalWallCustodianPolicy.company_id == context.company.id,
        )
    )
    if policy is not None and policy.approval_status == "active":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "An active dual-custodian Owner-Proof policy cannot be unilaterally reset "
                "by re-initiating."
            ),
        )
    if policy is None:
        policy = EthicalWallCustodianPolicy(
            company_id=context.company.id,
            ethical_wall_id=wall.id,
            primary_custodian_membership_id=context.membership.id,
            secondary_custodian_membership_id=None,
            enforce_on_owners=enforce_on_owners,
            approval_status="pending_second_custodian",
            second_approved_at=None,
        )
    else:
        policy.primary_custodian_membership_id = context.membership.id
        policy.secondary_custodian_membership_id = None
        policy.enforce_on_owners = enforce_on_owners
        policy.approval_status = "pending_second_custodian"
        policy.second_approved_at = None
        policy.updated_at = datetime.now(UTC)

    session.add(policy)
    session.flush()
    record_from_context(
        session,
        context,
        action="ethical_wall.owner_proof_initiated",
        target_type="ethical_wall_custodian_policy",
        target_id=policy.id,
        matter_id=wall.matter_id,
        metadata={
            "ethical_wall_id": wall.id,
            "enforce_on_owners": enforce_on_owners,
            "approval_status": policy.approval_status,
        },
    )
    session.commit()
    session.refresh(policy)
    return _serialize_owner_proof_policy(
        session,
        company_id=context.company.id,
        policy=policy,
        wall=wall,
    )


def cosign_owner_proof_wall_policy(
    session: Session,
    *,
    context: SessionContext,
    ethical_wall_id: str,
) -> OwnerProofWallPolicyRecord:
    _require_owner_or_admin(context)
    wall = session.scalar(
        select(EthicalWall).where(
            EthicalWall.id == ethical_wall_id,
            EthicalWall.company_id == context.company.id,
            EthicalWall.revoked_at.is_(None),
        )
    )
    if wall is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Active ethical wall not found.",
        )

    policy = session.scalar(
        select(EthicalWallCustodianPolicy).where(
            EthicalWallCustodianPolicy.ethical_wall_id == wall.id,
            EthicalWallCustodianPolicy.company_id == context.company.id,
        )
    )
    if policy is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Owner-Proof custodian policy has not been initiated for this wall.",
        )
    if policy.primary_custodian_membership_id is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Primary custodian is missing on this Owner-Proof wall policy.",
        )
    if policy.primary_custodian_membership_id == context.membership.id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Dual-custodian separation required: secondary custodian must be a distinct "
                "admin or owner from the primary custodian."
            ),
        )
    if _is_excluded_by_wall(
        session,
        company_id=context.company.id,
        wall=wall,
        membership_id=context.membership.id,
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Excluded subject cannot co-sign an ethical wall screening themselves.",
        )

    now = datetime.now(UTC)
    policy.secondary_custodian_membership_id = context.membership.id
    policy.approval_status = "active"
    policy.second_approved_at = now
    policy.updated_at = now
    session.add(policy)

    if wall.matter_id is not None:
        matter = session.scalar(
            select(Matter).where(
                Matter.id == wall.matter_id,
                Matter.company_id == context.company.id,
            )
        )
        if matter is not None:
            matter.access_policy_version += 1
            session.add(matter)

    session.flush()
    record_from_context(
        session,
        context,
        action="ethical_wall.owner_proof_cosigned",
        target_type="ethical_wall_custodian_policy",
        target_id=policy.id,
        matter_id=wall.matter_id,
        metadata={
            "ethical_wall_id": wall.id,
            "enforce_on_owners": policy.enforce_on_owners,
            "approval_status": "active",
        },
    )
    session.commit()
    session.refresh(policy)
    return _serialize_owner_proof_policy(
        session,
        company_id=context.company.id,
        policy=policy,
        wall=wall,
    )


def list_owner_proof_wall_policies(
    session: Session,
    *,
    context: SessionContext,
) -> OwnerProofWallPolicyListResponse:
    _require_owner_or_admin(context)
    visible_matter_ids = select(Matter.id).where(
        Matter.company_id == context.company.id,
        visible_matters_filter(session, context=context),
    )
    rows = session.execute(
        select(EthicalWallCustodianPolicy, EthicalWall)
        .join(EthicalWall, EthicalWall.id == EthicalWallCustodianPolicy.ethical_wall_id)
        .where(
            EthicalWallCustodianPolicy.company_id == context.company.id,
            EthicalWall.company_id == context.company.id,
            or_(
                EthicalWall.matter_id.is_(None),
                EthicalWall.matter_id.in_(visible_matter_ids),
            ),
        )
        .order_by(EthicalWallCustodianPolicy.updated_at.desc())
    ).all()

    return OwnerProofWallPolicyListResponse(
        policies=[
            _serialize_owner_proof_policy(
                session,
                company_id=context.company.id,
                policy=policy,
                wall=wall,
            )
            for policy, wall in rows
        ]
    )


# ---------------------------------------------------------------------------
# Cursor-Paginated Enterprise Access Reviews (10,000+ Seats)
# ---------------------------------------------------------------------------


def _encode_member_cursor(after_id: str) -> str:
    payload = json.dumps({"after_id": after_id}, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")


def _decode_member_cursor(cursor: str) -> str:
    padded = cursor.strip() + "=" * (-len(cursor.strip()) % 4)
    try:
        raw = base64.urlsafe_b64decode(padded.encode("ascii"))
        obj = json.loads(raw.decode("utf-8"))
        after_id = str(obj["after_id"])
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid pagination cursor ({redact_provider_error(exc)}).",
        ) from exc
    if not after_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid empty pagination cursor.",
        )
    return after_id


def list_access_review_members_cursor(
    session: Session,
    *,
    context: SessionContext,
    limit: int = 100,
    cursor: str | None = None,
) -> CursorAccessReviewPageResponse:
    """Keyset cursor pagination across unlimited workspace memberships (10,000+ seats)."""
    _require_owner_or_admin(context)
    safe_limit = max(1, min(limit, 500))
    after_id = _decode_member_cursor(cursor) if cursor else None

    stmt = (
        select(CompanyMembership)
        .options(joinedload(CompanyMembership.user))
        .where(CompanyMembership.company_id == context.company.id)
    )
    if after_id is not None:
        stmt = stmt.where(CompanyMembership.id > after_id)

    rows = list(
        session.scalars(stmt.order_by(CompanyMembership.id.asc()).limit(safe_limit + 1)).all()
    )
    has_more = len(rows) > safe_limit
    page_rows = rows[:safe_limit]
    page_ids = [m.id for m in page_rows]

    grant_counts: dict[str, int] = {}
    wall_counts: dict[str, int] = {}
    if page_ids:
        for mid, cnt in session.execute(
            select(MatterAccessGrant.membership_id, func.count(MatterAccessGrant.id))
            .where(
                MatterAccessGrant.company_id == context.company.id,
                MatterAccessGrant.membership_id.in_(page_ids),
                MatterAccessGrant.revoked_at.is_(None),
            )
            .group_by(MatterAccessGrant.membership_id)
        ).all():
            if mid is not None:
                grant_counts[str(mid)] = int(cnt)

        for mid, cnt in session.execute(
            select(EthicalWall.excluded_membership_id, func.count(EthicalWall.id))
            .where(
                EthicalWall.company_id == context.company.id,
                EthicalWall.excluded_membership_id.in_(page_ids),
                EthicalWall.revoked_at.is_(None),
            )
            .group_by(EthicalWall.excluded_membership_id)
        ).all():
            if mid is not None:
                wall_counts[str(mid)] = int(cnt)

    records = [
        AccessReviewMemberRecord(
            membership_id=m.id,
            user_id=m.user_id,
            email=m.user.email,
            full_name=m.user.full_name,
            role=m.role,
            is_active=bool(m.is_active and m.user.is_active),
            active_grant_count=grant_counts.get(m.id, 0),
            active_wall_count=wall_counts.get(m.id, 0),
            created_at=m.created_at,
        )
        for m in page_rows
    ]
    next_cursor = _encode_member_cursor(page_rows[-1].id) if has_more and page_rows else None
    return CursorAccessReviewPageResponse(
        members=records,
        next_cursor=next_cursor,
        has_more=has_more,
        limit=safe_limit,
        returned_count=len(records),
    )


# ---------------------------------------------------------------------------
# Cloud KMS CMEK / BYOK Envelope Verification, Outbound Prompt DLP & SIEM (GAP-42)
# ---------------------------------------------------------------------------


def verify_cmek_envelope_encryption(
    session: Session,
    *,
    context: SessionContext,
    payload: CmekEnvelopeVerifyRequest,
) -> CmekEnvelopeVerifyResponse:
    """Run AES-256-GCM envelope DEK wrap/unwrap self-test & Mumbai asia-south1 check."""
    _require_owner_or_admin(context)
    policy = get_or_create_enterprise_iam_policy_row(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
    )
    raw_region = payload.data_residency_region or policy.data_residency_region or "asia-south1"
    region = raw_region.strip().lower()
    if region not in _APPROVED_RESIDENCY_REGIONS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Disallowed data residency region {region!r}.",
        )

    kms_uri = (
        (payload.kms_key_uri or "").strip()
        or (policy.cmek_kms_key_uri or "").strip()
        or (
            f"gcp-kms://projects/caseops-sovereign/locations/{region}/"
            f"keyRings/tenant-{context.company.slug}/cryptoKeys/cmek-primary"
        )
    )
    if f"/locations/{region}/" not in kms_uri and region not in kms_uri:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"KMS key URI location does not match residency region {region!r}.",
        )

    # Derive deterministic tenant-scoped KEK simulation key for local envelope attestation,
    # wrap a fresh 256-bit DEK with AES-256-GCM + tenant AAD, then wrap/unwrap canary payload.
    kek_bytes = hashlib.sha256(
        f"caseops-cmek-kek:{context.company.id}:{region}:{kms_uri}".encode()
    ).digest()
    dek_bytes = AESGCM.generate_key(bit_length=256)
    aad = f"tenant={context.company.id}|region={region}|kms={kms_uri}".encode()

    kek_cipher = AESGCM(kek_bytes)
    wrap_nonce = os.urandom(12)
    wrapped_dek = kek_cipher.encrypt(wrap_nonce, dek_bytes, aad)
    unwrapped_dek = kek_cipher.decrypt(wrap_nonce, wrapped_dek, aad)

    dek_cipher = AESGCM(unwrapped_dek)
    data_nonce = os.urandom(12)
    canary_plaintext = (
        f"caseops-cmek-canary:{context.company.id}:{region}:privileged-legal-matter".encode()
    )
    ciphertext = dek_cipher.encrypt(data_nonce, canary_plaintext, aad)
    recovered = dek_cipher.decrypt(data_nonce, ciphertext, aad)
    integrity_ok = hmac.compare_digest(recovered, canary_plaintext)

    now = datetime.now(UTC)
    record_from_context(
        session,
        context,
        action="enterprise_security.cmek_envelope_verified",
        target_type="enterprise_iam_policy",
        target_id=policy.id,
        metadata={
            "data_residency_region": region,
            "mumbai_residency_compliant": region == "asia-south1",
            "roundtrip_integrity_ok": integrity_ok,
        },
    )
    session.commit()

    return CmekEnvelopeVerifyResponse(
        verified=integrity_ok,
        algorithm="AES-256-GCM",
        kms_key_uri=kms_uri,
        data_residency_region=region,
        mumbai_residency_compliant=(region == "asia-south1"),
        aad_tenant_bound=True,
        wrapped_dek_sha256=hashlib.sha256(wrapped_dek).hexdigest(),
        ciphertext_sha256=hashlib.sha256(ciphertext).hexdigest(),
        roundtrip_integrity_ok=integrity_ok,
        verified_at=now,
    )


def _mask_sample(raw: str) -> str:
    cleaned = raw.strip()
    if len(cleaned) <= 6:
        return "***"
    return f"{cleaned[:3]}***{cleaned[-2:]}"


def _redact_pem_blocks_linear(text: str) -> tuple[str, list[str]]:
    """Redact PEM private key blocks in O(n) string scans without multiline regex."""
    samples: list[str] = []
    cursor = 0
    out_parts: list[str] = []
    begin_marker = "-----BEGIN "
    end_marker = "PRIVATE KEY-----"

    while cursor < len(text):
        start = text.find(begin_marker, cursor)
        if start == -1:
            out_parts.append(text[cursor:])
            break
        out_parts.append(text[cursor:start])
        header_end = text.find("-----", start + len(begin_marker))
        if header_end == -1:
            out_parts.append(text[start:])
            break
        header_text = text[start : header_end + 5]
        if "PRIVATE KEY" not in header_text:
            out_parts.append(header_text)
            cursor = header_end + 5
            continue
        footer_pos = text.find("-----END ", header_end + 5)
        if footer_pos != -1:
            footer_tail = text.find(end_marker, footer_pos)
            if footer_tail != -1:
                samples.append(_mask_sample(header_text))
                out_parts.append("[REDACTED:SECRET]")
                cursor = footer_tail + len(end_marker)
                continue
        samples.append(_mask_sample(header_text))
        out_parts.append("[REDACTED:SECRET]")
        cursor = header_end + 5
    return "".join(out_parts), samples


def _redact_kv_secrets_linear(text: str) -> tuple[str, list[str]]:
    """Redact key=value / key:value credential tokens in linear time."""
    samples: list[str] = []
    out_tokens: list[str] = []
    for tok in text.split(" "):
        stripped = tok.strip(_EDGE_PUNCT)
        eq_idx = stripped.find("=")
        col_idx = stripped.find(":")
        sep_positions = [pos for pos in (eq_idx, col_idx) if pos > 0]
        if not sep_positions:
            out_tokens.append(tok)
            continue
        sep = min(sep_positions)
        key_part = stripped[:sep]
        val_part = stripped[sep + 1 :]
        norm_key = "".join(ch for ch in key_part.lower() if ch.isalnum() or ch == "_")
        if (
            norm_key in _SECRET_ASSIGN_KEYS
            and len(val_part) >= 6
            and not val_part.startswith("[REDACTED:")
        ):
            samples.append(f"{key_part}=***")
            out_tokens.append(f"{key_part}=[REDACTED:SECRET]")
        else:
            out_tokens.append(tok)
    return " ".join(out_tokens), samples


def _redact_emails_linear(text: str) -> tuple[str, list[str]]:
    """Redact email tokens across lines in linear time without regex."""
    samples: list[str] = []
    lines_out: list[str] = []
    for line in text.split("\n"):
        toks_out: list[str] = []
        for tok in line.split(" "):
            candidate = tok.strip(f"{_EDGE_PUNCT}.:")
            local, sep, domain = candidate.partition("@")
            tld = domain.rpartition(".")[2]
            if sep and local and domain and "." in domain and tld.isalpha() and len(tld) >= 2:
                samples.append(_mask_sample(candidate))
                toks_out.append(tok.replace(candidate, "[REDACTED:EMAIL]", 1))
            else:
                toks_out.append(tok)
        lines_out.append(" ".join(toks_out))
    return "\n".join(lines_out), samples


def scan_and_redact_prompt_dlp(
    session: Session,
    *,
    context: SessionContext,
    payload: DlpPromptScanRequest,
) -> DlpPromptScanResponse:
    """Deterministic linear-time Outbound Prompt DLP scanner for Indian PII, MNPI & secrets."""
    policy_row = get_or_create_enterprise_iam_policy_row(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
    )
    raw_cfg = policy_row.dlp_policy_json if isinstance(policy_row.dlp_policy_json, dict) else {}
    dlp_cfg = DlpPolicyConfig(**{**DlpPolicyConfig().model_dump(), **raw_cfg})
    effective_action = payload.action_override or dlp_cfg.action

    working = payload.prompt_text
    findings: list[DlpFindingRecord] = []

    def _apply_regex(
        pattern: re.Pattern[str],
        category: Any,
        replacement: str,
    ) -> None:
        nonlocal working
        matches = [m.group(0) for m in pattern.finditer(working)]
        if matches:
            working = pattern.sub(replacement, working)
            findings.append(
                DlpFindingRecord(
                    category=category,
                    count=len(matches),
                    replacement_token=replacement,
                    samples_masked=[_mask_sample(m) for m in matches[:3]],
                )
            )

    # 1. Secrets (PEM blocks + known API prefixes + key=value credentials)
    if dlp_cfg.detect_secrets:
        working, pem_samples = _redact_pem_blocks_linear(working)
        api_matches = [m.group(0) for m in _KNOWN_API_SECRET_RE.finditer(working)]
        if api_matches:
            working = _KNOWN_API_SECRET_RE.sub("[REDACTED:SECRET]", working)
        working, kv_samples = _redact_kv_secrets_linear(working)
        secret_samples = pem_samples + [_mask_sample(m) for m in api_matches] + kv_samples
        if secret_samples:
            findings.append(
                DlpFindingRecord(
                    category="secret_credential",
                    count=len(secret_samples),
                    replacement_token="[REDACTED:SECRET]",
                    samples_masked=secret_samples[:3],
                )
            )

    # 2. GSTIN (15-char) MUST run before PAN (10-char) because GSTIN embeds PAN at chars 3..12!
    if dlp_cfg.detect_gstin:
        _apply_regex(_GSTIN_RE, "indian_gstin", "[REDACTED:IN_GSTIN]")

    # 3. Indian PAN (10-char)
    if dlp_cfg.detect_indian_pan:
        _apply_regex(_PAN_RE, "indian_pan", "[REDACTED:IN_PAN]")

    # 4. Indian Aadhaar (12-digit)
    if dlp_cfg.detect_aadhaar:
        _apply_regex(_AADHAAR_RE, "indian_aadhaar", "[REDACTED:IN_AADHAAR]")

    # 5. Contact PII (Email + Indian Mobile)
    if dlp_cfg.detect_contact_pii:
        working, email_samples = _redact_emails_linear(working)
        if email_samples:
            findings.append(
                DlpFindingRecord(
                    category="email_pii",
                    count=len(email_samples),
                    replacement_token="[REDACTED:EMAIL]",
                    samples_masked=email_samples[:3],
                )
            )
        _apply_regex(_IN_PHONE_RE, "phone_pii", "[REDACTED:PHONE]")

    # 6. MNPI Deal Codenames & Stock Tickers
    if dlp_cfg.detect_mnpi:
        mnpi_samples: list[str] = []
        ticker_matches = [m.group(0) for m in _MNPI_TICKER_RE.finditer(working)]
        if ticker_matches:
            working = _MNPI_TICKER_RE.sub("[REDACTED:MNPI]", working)
            mnpi_samples.extend(_mask_sample(m) for m in ticker_matches)
        for codename in dlp_cfg.mnpi_codenames:
            clean_code = codename.strip()
            if len(clean_code) >= 3:
                code_pat = re.compile(re.escape(clean_code), re.IGNORECASE)
                c_matches = [m.group(0) for m in code_pat.finditer(working)]
                if c_matches:
                    working = code_pat.sub("[REDACTED:MNPI]", working)
                    mnpi_samples.extend(_mask_sample(m) for m in c_matches)
        if mnpi_samples:
            findings.append(
                DlpFindingRecord(
                    category="mnpi_codename",
                    count=len(mnpi_samples),
                    replacement_token="[REDACTED:MNPI]",
                    samples_masked=mnpi_samples[:3],
                )
            )

    total_findings = sum(f.count for f in findings)
    categories_hit = {f.category for f in findings}
    if not total_findings:
        risk_level: Any = "none"
        action_applied: Any = "allow_clean"
        allowed = True
    else:
        if categories_hit & {"secret_credential", "indian_aadhaar"}:
            risk_level = "critical"
        elif categories_hit & {"indian_pan", "indian_gstin", "mnpi_codename"}:
            risk_level = "high"
        else:
            risk_level = "medium"

        if effective_action == "block":
            allowed = False
            action_applied = "blocked"
        else:
            allowed = True
            action_applied = "redacted"

    now = datetime.now(UTC)
    if total_findings > 0:
        record_from_context(
            session,
            context,
            action="enterprise_security.dlp_prompt_scanned",
            target_type="dlp_policy",
            target_id=policy_row.id,
            metadata={
                "total_findings": total_findings,
                "categories": sorted(categories_hit),
                "action_applied": action_applied,
                "risk_level": risk_level,
            },
        )
        session.commit()

    return DlpPromptScanResponse(
        allowed=allowed,
        action_applied=action_applied,
        risk_level=risk_level,
        total_findings=total_findings,
        redacted_prompt=working,
        findings=findings,
        scanned_at=now,
    )


def _cef_escape(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace("|", "\\|")
        .replace("=", "\\=")
        .replace("\n", " ")
        .replace("\r", " ")
    )


def build_siem_audit_batch(
    session: Session,
    *,
    context: SessionContext,
    fmt: str = "cef",
    limit: int = 25,
) -> SiemPreviewResponse:
    """Format tenant audit trail into Sentinel/Splunk/Datadog CEF & structured JSON."""
    _require_owner_or_admin(context)
    policy_row = session.scalar(
        select(EnterpriseIamPolicy).where(EnterpriseIamPolicy.company_id == context.company.id)
    )
    raw_siem = (
        policy_row.siem_config_json
        if policy_row is not None and isinstance(policy_row.siem_config_json, dict)
        else {}
    )
    siem_cfg = SiemPolicyConfig(**{**SiemPolicyConfig().model_dump(), **raw_siem})
    safe_limit = max(1, min(limit, 200))
    chosen_fmt: Any = "json" if fmt.strip().lower() == "json" else "cef"

    events = list(
        session.scalars(
            select(AuditEvent)
            .where(AuditEvent.company_id == context.company.id)
            .order_by(AuditEvent.created_at.desc())
            .limit(safe_limit)
        ).all()
    )

    cef_lines: list[str] = []
    json_events: list[dict[str, Any]] = []
    for ev in events:
        severity = "8" if ev.result == "denied" or "blocked" in ev.action else "3"
        try:
            meta_dict = sanitize_audit_metadata(
                json.loads(ev.metadata_json) if ev.metadata_json else {}
            )
        except ValueError:
            meta_dict = {}

        cef_ext = (
            f"rt={int(ev.created_at.timestamp() * 1000)} "
            f"cs1Label=TenantId cs1={_cef_escape(ev.company_id)} "
            f"suser={_cef_escape(ev.actor_membership_id or 'system')} "
            f"cs2Label=TargetType cs2={_cef_escape(ev.target_type)} "
            f"cs3Label=TargetId cs3={_cef_escape(ev.target_id or 'none')} "
            f"outcome={_cef_escape(ev.result)}"
        )
        cef_line = (
            f"CEF:0|CaseOps|EnterpriseLegalOS|5.0|{_cef_escape(ev.action)}|"
            f"{_cef_escape(ev.action)}|{severity}|{cef_ext}"
        )
        cef_lines.append(cef_line)
        json_events.append(
            {
                "event_id": ev.id,
                "timestamp": ev.created_at.isoformat(),
                "tenant_id": ev.company_id,
                "tenant_slug": context.company.slug,
                "action": ev.action,
                "actor_type": ev.actor_type,
                "actor_membership_id": ev.actor_membership_id,
                "target_type": ev.target_type,
                "target_id": ev.target_id,
                "matter_id": ev.matter_id,
                "outcome": ev.result,
                "severity": int(severity),
                "metadata": meta_dict,
            }
        )

    return SiemPreviewResponse(
        format=chosen_fmt,
        sink_provider=siem_cfg.sink_provider,
        event_count=len(events),
        cef_lines=cef_lines,
        json_events=json_events,
        generated_at=datetime.now(UTC),
    )


# ---------------------------------------------------------------------------
# Executable Legal-Hold-Aware India DPDP Act 2023 DSAR & Right-to-Erasure
# ---------------------------------------------------------------------------


def _serialize_dpdp_job(job: DpdpComplianceJob) -> DpdpComplianceJobRecord:
    return DpdpComplianceJobRecord(
        id=job.id,
        company_id=job.company_id,
        requested_by_membership_id=job.requested_by_membership_id,
        approved_by_membership_id=job.approved_by_membership_id,
        job_type=job.job_type,
        data_principal_identifier=job.data_principal_identifier,
        status=job.status,
        legal_hold_checked=job.legal_hold_checked,
        blocking_hold_ids=list(job.blocking_hold_ids_json or []),
        manifest=dict(job.manifest_json or {}),
        receipt_sha256=job.receipt_sha256,
        executed_at=job.executed_at,
        created_at=job.created_at,
        updated_at=job.updated_at,
    )


def _sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _find_blocking_legal_hold_ids(
    session: Session,
    *,
    company_id: str,
    principal_identifier: str,
) -> list[str]:
    """Fail-closed check against active LegalHold & LegalHoldItem rows for principal."""
    raw_trimmed = principal_identifier.strip()
    norm = raw_trimmed.lower()

    candidate_hashes: set[str] = {
        _sha256_hex(raw_trimmed),
        _sha256_hex(norm),
        _sha256_hex(f"principal:{norm}"),
        _sha256_hex(f"email:{norm}"),
        _sha256_hex(company_id),
    }

    # Resolve any tenant-linked records for the data principal so ID-based holds also match!
    user_rows = session.execute(
        select(User.id, CompanyMembership.id)
        .join(CompanyMembership, CompanyMembership.user_id == User.id)
        .where(
            CompanyMembership.company_id == company_id,
            or_(func.lower(User.email) == norm, User.id == raw_trimmed),
        )
    ).all()
    for uid, mid in user_rows:
        for val in (str(uid), f"user:{uid}", str(mid), f"membership:{mid}"):
            candidate_hashes.add(_sha256_hex(val))

    for cid in session.scalars(
        select(Client.id).where(
            Client.company_id == company_id,
            or_(
                func.lower(Client.primary_contact_email) == norm,
                Client.id == raw_trimmed,
            ),
        )
    ).all():
        candidate_hashes.add(_sha256_hex(str(cid)))
        candidate_hashes.add(_sha256_hex(f"client:{cid}"))

    for puid in session.scalars(
        select(PortalUser.id).where(
            PortalUser.company_id == company_id,
            or_(func.lower(PortalUser.email) == norm, PortalUser.id == raw_trimmed),
        )
    ).all():
        candidate_hashes.add(_sha256_hex(str(puid)))
        candidate_hashes.add(_sha256_hex(f"portal_user:{puid}"))

    for mid in session.scalars(
        select(Matter.id).where(
            Matter.company_id == company_id,
            func.lower(Matter.client_email) == norm,
        )
    ).all():
        candidate_hashes.add(_sha256_hex(str(mid)))
        candidate_hashes.add(_sha256_hex(f"matter:{mid}"))

    active_holds = list(
        session.scalars(
            select(LegalHold).where(
                LegalHold.company_id == company_id,
                LegalHold.status == LegalHoldStatus.ACTIVE,
            )
        ).all()
    )
    if not active_holds:
        return []

    hold_ids = [h.id for h in active_holds]
    hold_items = list(
        session.scalars(
            select(LegalHoldItem).where(
                LegalHoldItem.company_id == company_id,
                LegalHoldItem.legal_hold_id.in_(hold_ids),
            )
        ).all()
    )
    items_by_hold: dict[str, list[LegalHoldItem]] = {}
    for item in hold_items:
        items_by_hold.setdefault(item.legal_hold_id, []).append(item)

    blocking: set[str] = set()
    for hold in active_holds:
        items = items_by_hold.get(hold.id, [])
        # Fail-closed: an active legal hold with zero items is treated as a blanket tenant hold!
        if not items:
            blocking.add(hold.id)
            continue
        if norm in (hold.title or "").lower() or norm in (hold.reason_redacted or "").lower():
            blocking.add(hold.id)
            continue
        for item in items:
            if item.target_reference_hash in candidate_hashes:
                blocking.add(hold.id)
                break
            if item.target_type.lower() in {"tenant", "company", "workspace", "all"}:
                blocking.add(hold.id)
                break
            if item.target_label_redacted and norm in item.target_label_redacted.lower():
                blocking.add(hold.id)
                break

    return sorted(blocking)


def list_dpdp_compliance_jobs(
    session: Session,
    *,
    context: SessionContext,
) -> DpdpComplianceJobListResponse:
    _require_owner_or_admin(context)
    rows = list(
        session.scalars(
            select(DpdpComplianceJob)
            .where(DpdpComplianceJob.company_id == context.company.id)
            .order_by(DpdpComplianceJob.created_at.desc())
            .limit(100)
        ).all()
    )
    return DpdpComplianceJobListResponse(jobs=[_serialize_dpdp_job(r) for r in rows])


def create_dpdp_compliance_job(
    session: Session,
    *,
    context: SessionContext,
    payload: DpdpJobCreateRequest,
) -> DpdpComplianceJobRecord:
    _require_owner_or_admin(context)
    principal = payload.data_principal_identifier.strip().lower()
    blocking_holds = _find_blocking_legal_hold_ids(
        session,
        company_id=context.company.id,
        principal_identifier=principal,
    )

    initial_status = "ready_to_execute"
    if payload.job_type == "subject_erasure" and blocking_holds:
        initial_status = "blocked_by_legal_hold"

    job = DpdpComplianceJob(
        company_id=context.company.id,
        requested_by_membership_id=context.membership.id,
        approved_by_membership_id=None,
        job_type=payload.job_type,
        data_principal_identifier=principal,
        status=initial_status,
        legal_hold_checked=True,
        blocking_hold_ids_json=blocking_holds if blocking_holds else None,
        manifest_json={
            "statute": "India Digital Personal Data Protection Act, 2023",
            "section": (
                "Section 11 (DSAR)"
                if payload.job_type == "dsar_export"
                else "Section 12(3) (Erasure)"
            ),
            "reason": (payload.reason or "").strip() or None,
            "precheck_blocking_hold_count": len(blocking_holds),
        },
        receipt_sha256=None,
        executed_at=None,
    )
    session.add(job)
    session.flush()

    record_from_context(
        session,
        context,
        action="dpdp.job_created",
        target_type="dpdp_compliance_job",
        target_id=job.id,
        metadata={
            "job_type": job.job_type,
            "status": job.status,
            "blocking_hold_count": len(blocking_holds),
        },
    )
    session.commit()
    session.refresh(job)
    return _serialize_dpdp_job(job)


def execute_dpdp_compliance_job(
    session: Session,
    *,
    context: SessionContext,
    job_id: str,
) -> DpdpComplianceJobRecord:
    """Execute India DPDP Act 2023 DSAR Export or Legal-Hold-Aware Right-to-Erasure."""
    _require_owner_or_admin(context)
    job = session.scalar(
        select(DpdpComplianceJob).where(
            DpdpComplianceJob.id == job_id,
            DpdpComplianceJob.company_id == context.company.id,
        )
    )
    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="DPDP compliance job not found.",
        )

    principal = job.data_principal_identifier.strip().lower()
    now = datetime.now(UTC)

    # ALWAYS re-check live LegalHold / LegalHoldItem state at execution time!
    blocking_holds = _find_blocking_legal_hold_ids(
        session,
        company_id=context.company.id,
        principal_identifier=principal,
    )
    job.legal_hold_checked = True

    if job.job_type == "subject_erasure" and blocking_holds:
        job.status = "blocked_by_legal_hold"
        job.blocking_hold_ids_json = blocking_holds
        job.receipt_sha256 = None
        job.executed_at = None
        manifest = dict(job.manifest_json or {})
        manifest.update(
            {
                "execution_blocked": True,
                "blocked_at": now.isoformat(),
                "blocking_reason": (
                    "DPDP Section 12(3) / 17(1)(a) legal retention & preservation hold override: "
                    "erasure refused fail-closed while active LegalHold applies."
                ),
                "blocking_hold_ids": blocking_holds,
            }
        )
        job.manifest_json = manifest
        job.updated_at = now
        session.add(job)
        session.flush()

        record_from_context(
            session,
            context,
            action="dpdp.erasure_blocked_by_legal_hold",
            target_type="dpdp_compliance_job",
            target_id=job.id,
            result="denied",
            metadata={
                "blocking_hold_ids": blocking_holds,
                "job_type": job.job_type,
            },
        )
        session.commit()
        session.refresh(job)
        return _serialize_dpdp_job(job)

    # Unblocked execution path: either DSAR export or unheld Right-to-Erasure
    job.blocking_hold_ids_json = blocking_holds if blocking_holds else None
    job.approved_by_membership_id = context.membership.id

    if job.job_type == "dsar_export":
        memberships_data: list[dict[str, Any]] = []
        for membership, user in session.execute(
            select(CompanyMembership, User)
            .join(User, User.id == CompanyMembership.user_id)
            .where(
                CompanyMembership.company_id == context.company.id,
                or_(func.lower(User.email) == principal, User.id == principal),
            )
        ).all():
            memberships_data.append(
                {
                    "membership_id": membership.id,
                    "role": membership.role,
                    "is_active": membership.is_active,
                    "full_name": user.full_name,
                    "email": user.email,
                    "created_at": membership.created_at.isoformat(),
                }
            )

        clients_data = [
            {
                "client_id": c.id,
                "name": c.name,
                "email": c.primary_contact_email,
                "phone": c.primary_contact_phone,
            }
            for c in session.scalars(
                select(Client).where(
                    Client.company_id == context.company.id,
                    or_(
                        func.lower(Client.primary_contact_email) == principal,
                        Client.id == principal,
                    ),
                )
            ).all()
        ]

        intake_data = [
            {
                "intake_id": ir.id,
                "title": ir.title,
                "category": ir.category,
                "status": ir.status,
                "business_unit": ir.business_unit,
                "created_at": ir.created_at.isoformat(),
            }
            for ir in session.scalars(
                select(MatterIntakeRequest).where(
                    MatterIntakeRequest.company_id == context.company.id,
                    func.lower(MatterIntakeRequest.requester_email) == principal,
                )
            ).all()
        ]

        dsar_package = {
            "statute": "India DPDP Act 2023 - Section 11 Data Principal Access Summary",
            "company_id": context.company.id,
            "company_slug": context.company.slug,
            "data_principal_sha256": _sha256_hex(principal),
            "active_legal_holds": blocking_holds,
            "records": {
                "workspace_memberships": memberships_data,
                "client_profiles": clients_data,
                "business_intake_submissions": intake_data,
            },
            "generated_at": now.isoformat(),
        }
        receipt = _sha256_hex(json.dumps(dsar_package, sort_keys=True, separators=(",", ":")))
        job.manifest_json = {
            **(job.manifest_json or {}),
            "dsar_package": dsar_package,
            "record_counts": {
                "workspace_memberships": len(memberships_data),
                "client_profiles": len(clients_data),
                "business_intake_submissions": len(intake_data),
            },
        }
        job.status = "completed"
        job.receipt_sha256 = receipt
        job.executed_at = now
        job.updated_at = now
    else:
        # Right-to-Erasure (subject_erasure) with zero active legal holds: tombstone tenant PII!
        tombstone_tag = f"erased-{_sha256_hex(f'{context.company.id}:{principal}')[:12]}"
        tombstone_email = f"{tombstone_tag}@erased.dpdp.invalid"

        anonymized_intakes = 0
        for ir in session.scalars(
            select(MatterIntakeRequest).where(
                MatterIntakeRequest.company_id == context.company.id,
                func.lower(MatterIntakeRequest.requester_email) == principal,
            )
        ).all():
            ir.requester_name = "[DPDP Erased Data Principal]"
            ir.requester_email = tombstone_email
            session.add(ir)
            anonymized_intakes += 1

        anonymized_clients = 0
        for cl in session.scalars(
            select(Client).where(
                Client.company_id == context.company.id,
                or_(
                    func.lower(Client.primary_contact_email) == principal,
                    Client.id == principal,
                ),
            )
        ).all():
            cl.primary_contact_email = tombstone_email
            cl.primary_contact_phone = None
            session.add(cl)
            anonymized_clients += 1

        anonymized_portal_users = 0
        for pu in session.scalars(
            select(PortalUser).where(
                PortalUser.company_id == context.company.id,
                or_(func.lower(PortalUser.email) == principal, PortalUser.id == principal),
            )
        ).all():
            pu.email = tombstone_email
            pu.full_name = "[DPDP Erased Portal Principal]"
            pu.is_active = False
            session.add(pu)
            anonymized_portal_users += 1

        deactivated_memberships = 0
        for membership, _user in session.execute(
            select(CompanyMembership, User)
            .join(User, User.id == CompanyMembership.user_id)
            .where(
                CompanyMembership.company_id == context.company.id,
                or_(func.lower(User.email) == principal, User.id == principal),
            )
        ).all():
            if membership.role != MembershipRole.OWNER:
                membership.is_active = False
                membership.sessions_valid_after = now
                session.add(membership)
                deactivated_memberships += 1
            emp = session.scalar(
                select(EmployeeProfile).where(
                    EmployeeProfile.company_id == context.company.id,
                    EmployeeProfile.membership_id == membership.id,
                )
            )
            if emp is not None:
                emp.mobile = None
                emp.employment_status = EmployeeEmploymentStatus.INACTIVE
                session.add(emp)

        erasure_summary = {
            "statute": "India DPDP Act 2023 - Section 12(3) Erasure Certificate",
            "company_id": context.company.id,
            "data_principal_sha256": _sha256_hex(principal),
            "tombstone_reference": tombstone_tag,
            "anonymized_counts": {
                "intake_requests": anonymized_intakes,
                "client_contacts": anonymized_clients,
                "portal_users": anonymized_portal_users,
                "deactivated_memberships": deactivated_memberships,
            },
            "legal_hold_verified_clear": True,
            "executed_at": now.isoformat(),
        }
        receipt = _sha256_hex(json.dumps(erasure_summary, sort_keys=True, separators=(",", ":")))
        job.manifest_json = {
            **(job.manifest_json or {}),
            "erasure_summary": erasure_summary,
        }
        job.status = "completed"
        job.receipt_sha256 = receipt
        job.executed_at = now
        job.updated_at = now

    session.add(job)
    session.flush()
    record_from_context(
        session,
        context,
        action=f"dpdp.{job.job_type}_executed",
        target_type="dpdp_compliance_job",
        target_id=job.id,
        metadata={
            "job_type": job.job_type,
            "status": job.status,
            "receipt_sha256": job.receipt_sha256,
        },
    )
    session.commit()
    session.refresh(job)
    return _serialize_dpdp_job(job)
