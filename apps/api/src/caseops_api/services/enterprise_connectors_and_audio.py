"""Enterprise M365/DMS/eSign Connectors, Google Export & Audio Transcripts (GAP-05/35/36)."""

from __future__ import annotations

import hashlib
import json
import re
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AudioTranscriptRecord,
    EnterpriseConnectorConfig,
    EthicalWall,
    Matter,
    MatterAccessGrant,
    MatterNote,
    utcnow,
)
from caseops_api.schemas.workflows_addin_connectors import (
    AudioTranscriptContradiction,
    AudioTranscriptIngestRequest,
    AudioTranscriptListResponse,
    AudioTranscriptRecordResponse,
    AudioTranscriptSearchHit,
    AudioTranscriptSearchResponse,
    AudioTranscriptSegment,
    ConnectorSyncPreviewRequest,
    ConnectorSyncPreviewResponse,
    DmsCheckinRequest,
    DmsCheckinResponse,
    EnterpriseConnectorListResponse,
    EnterpriseConnectorRecord,
    EnterpriseConnectorUpsertRequest,
    ESignHandoffRequest,
    ESignHandoffResponse,
    EthicalWallAclPayload,
    GoogleWorkspaceExportMapItem,
    GoogleWorkspaceExportMapResponse,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.matter_access import effective_matter_access_level
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

# ---------------------------------------------------------------------------
# 1. Google Workspace Native MIME Export Converter Table & Helper (GAP-35)
# ---------------------------------------------------------------------------

GOOGLE_WORKSPACE_EXPORT_MAP: dict[str, dict[str, str]] = {
    "application/vnd.google-apps.document": {
        "target_format": "DOCX",
        "target_mime_type": (
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ),
        "file_extension": ".docx",
    },
    "application/vnd.google-apps.spreadsheet": {
        "target_format": "XLSX",
        "target_mime_type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "file_extension": ".xlsx",
    },
    "application/vnd.google-apps.presentation": {
        "target_format": "PDF",
        "target_mime_type": "application/pdf",
        "file_extension": ".pdf",
    },
}


def resolve_google_workspace_export_mime(
    source_mime_type: str,
    filename: str | None = None,
) -> dict[str, str]:
    """Resolve a native Google Workspace MIME type into its deterministic export target
    (DOCX, XLSX, or PDF) so Drive sync/import converts cleanly instead of raising 409.
    """
    normalized = source_mime_type.strip().lower()
    spec = GOOGLE_WORKSPACE_EXPORT_MAP.get(normalized)
    base_name = (filename or "document").strip() or "document"
    if spec is not None:
        ext = spec["file_extension"]
        resolved_name = base_name if base_name.lower().endswith(ext) else f"{base_name}{ext}"
        return {
            "source_mime_type": normalized,
            "mode": "native_google_export",
            "target_format": spec["target_format"],
            "target_mime_type": spec["target_mime_type"],
            "file_extension": ext,
            "resolved_filename": resolved_name,
        }
    return {
        "source_mime_type": normalized,
        "mode": "direct_binary_download",
        "target_format": "ORIGINAL",
        "target_mime_type": normalized or "application/octet-stream",
        "file_extension": "",
        "resolved_filename": base_name,
    }


def get_google_workspace_export_map() -> GoogleWorkspaceExportMapResponse:
    return GoogleWorkspaceExportMapResponse(
        exports=[
            GoogleWorkspaceExportMapItem(
                source_mime_type=src_mime,
                target_format=meta["target_format"],
                target_mime_type=meta["target_mime_type"],
                file_extension=meta["file_extension"],
            )
            for src_mime, meta in GOOGLE_WORKSPACE_EXPORT_MAP.items()
        ]
    )


# ---------------------------------------------------------------------------
# 2. Enterprise Connector Catalog & Ethical-Wall ACL Mirroring (GAP-35, GAP-36)
# ---------------------------------------------------------------------------

SUPPORTED_ENTERPRISE_PROVIDERS: dict[str, dict[str, Any]] = {
    "m365_outlook": {
        "display_name": "Microsoft 365 Graph — Outlook & Exchange Online",
        "category": "microsoft_365",
        "supports_dms_checkin": False,
        "supports_esign": False,
    },
    "m365_onedrive": {
        "display_name": "Microsoft 365 Graph — OneDrive for Business",
        "category": "microsoft_365",
        "supports_dms_checkin": True,
        "supports_esign": False,
    },
    "m365_sharepoint": {
        "display_name": "Microsoft 365 Graph — SharePoint Matter Libraries",
        "category": "microsoft_365",
        "supports_dms_checkin": True,
        "supports_esign": False,
    },
    "imanage_work": {
        "display_name": "iManage Work 10 Legal DMS",
        "category": "legal_dms",
        "supports_dms_checkin": True,
        "supports_esign": False,
    },
    "netdocuments": {
        "display_name": "NetDocuments Cloud Legal DMS",
        "category": "legal_dms",
        "supports_dms_checkin": True,
        "supports_esign": False,
    },
    "docusign": {
        "display_name": "DocuSign eSignature Enterprise",
        "category": "esignature",
        "supports_dms_checkin": False,
        "supports_esign": True,
    },
    "aadhaar_esign": {
        "display_name": "Aadhaar eSign (CCA / IT Act Schedule II) & e-Stamp",
        "category": "esignature",
        "supports_dms_checkin": False,
        "supports_esign": True,
    },
}

_DMS_CAPABLE_PROVIDERS = frozenset(
    {
        "imanage_work",
        "netdocuments",
        "m365_sharepoint",
        "m365_onedrive",
    }
)


def _assert_valid_provider_key(provider_key: str) -> str:
    clean = provider_key.strip().lower()
    if clean not in SUPPORTED_ENTERPRISE_PROVIDERS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Unsupported enterprise connector provider '{provider_key}'. "
                f"Expected one of: {', '.join(SUPPORTED_ENTERPRISE_PROVIDERS)}."
            ),
        )
    return clean


def _assert_matter_access(
    session: Session,
    context: SessionContext,
    matter_id: str,
    *,
    require_write: bool = False,
) -> Matter:
    level = effective_matter_access_level(session, context, matter_id)
    if level is None:
        record_from_context(
            session,
            context,
            action="access_denied",
            target_type="matter",
            target_id=matter_id,
            metadata={"surface": "enterprise_connectors_and_audio"},
        )
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found or restricted by ethical wall.",
        )
    if require_write and level == "view":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Read-only matter access cannot perform this mutation.",
        )
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    return matter


def compute_matter_ethical_wall_acl_payload(
    session: Session,
    *,
    company_id: str,
    matter: Matter,
) -> EthicalWallAclPayload:
    """Compute the exact ethical-wall exclusion & grant ACL payload from EthicalWall +
    MatterAccessGrant so external SharePoint / iManage / NetDocuments cabinets never drift.
    """
    now = datetime.now(UTC)

    wall_rows = session.scalars(
        select(EthicalWall).where(
            EthicalWall.matter_id == matter.id,
            or_(EthicalWall.company_id == company_id, EthicalWall.company_id.is_(None)),
            EthicalWall.revoked_at.is_(None),
            or_(EthicalWall.effective_from.is_(None), EthicalWall.effective_from <= now),
            or_(EthicalWall.expires_at.is_(None), EthicalWall.expires_at > now),
        )
    ).all()

    grant_rows = session.scalars(
        select(MatterAccessGrant).where(
            MatterAccessGrant.matter_id == matter.id,
            or_(
                MatterAccessGrant.company_id == company_id,
                MatterAccessGrant.company_id.is_(None),
            ),
            MatterAccessGrant.revoked_at.is_(None),
            or_(
                MatterAccessGrant.effective_from.is_(None),
                MatterAccessGrant.effective_from <= now,
            ),
            or_(MatterAccessGrant.expires_at.is_(None), MatterAccessGrant.expires_at > now),
        )
    ).all()

    excluded_memberships = sorted(
        {w.excluded_membership_id for w in wall_rows if w.excluded_membership_id}
    )
    excluded_teams = sorted({w.excluded_team_id for w in wall_rows if w.excluded_team_id})

    granted_memberships_set = {g.membership_id for g in grant_rows if g.membership_id}
    if getattr(matter, "assignee_membership_id", None):
        granted_memberships_set.add(matter.assignee_membership_id)
    if getattr(matter, "responsible_lawyer_membership_id", None):
        granted_memberships_set.add(matter.responsible_lawyer_membership_id)
    # Ethical wall exclusions always trump grants in mirrored DMS ACLs!
    granted_memberships = sorted(granted_memberships_set - set(excluded_memberships))

    granted_teams_set = {g.team_id for g in grant_rows if g.team_id}
    if getattr(matter, "team_id", None):
        granted_teams_set.add(matter.team_id)
    granted_teams = sorted(granted_teams_set - set(excluded_teams))

    restricted = bool(getattr(matter, "restricted_access", False))
    canonical_policy = json.dumps(
        {
            "matter_id": matter.id,
            "restricted_access": restricted,
            "excluded_membership_ids": excluded_memberships,
            "excluded_team_ids": excluded_teams,
            "granted_membership_ids": granted_memberships,
            "granted_team_ids": granted_teams,
        },
        sort_keys=True,
    )
    policy_digest = hashlib.sha256(canonical_policy.encode("utf-8")).hexdigest()

    return EthicalWallAclPayload(
        matter_id=matter.id,
        restricted_access=restricted,
        excluded_membership_ids=excluded_memberships,
        excluded_team_ids=excluded_teams,
        granted_membership_ids=granted_memberships,
        granted_team_ids=granted_teams,
        policy_digest_sha256=policy_digest,
    )


def _serialize_connector(row: EnterpriseConnectorConfig) -> EnterpriseConnectorRecord:
    meta = SUPPORTED_ENTERPRISE_PROVIDERS.get(row.provider_key, {})
    return EnterpriseConnectorRecord(
        id=row.id,
        company_id=row.company_id,
        configured_by_membership_id=row.configured_by_membership_id,
        provider_key=row.provider_key,
        provider_category=str(meta.get("category", "enterprise")),
        display_name=row.display_name,
        status=row.status,
        endpoint_url=row.endpoint_url,
        tenant_external_id=row.tenant_external_id,
        mirror_ethical_walls=row.mirror_ethical_walls,
        settings_json=dict(row.settings_json or {}),
        last_synced_at=row.last_synced_at,
        last_error=row.last_error,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def list_enterprise_connectors(
    session: Session,
    context: SessionContext,
) -> EnterpriseConnectorListResponse:
    rows = session.scalars(
        select(EnterpriseConnectorConfig)
        .where(EnterpriseConnectorConfig.company_id == context.company.id)
        .order_by(EnterpriseConnectorConfig.provider_key.asc())
    ).all()
    supported = [
        {"provider_key": key, **spec} for key, spec in SUPPORTED_ENTERPRISE_PROVIDERS.items()
    ]
    return EnterpriseConnectorListResponse(
        connectors=[_serialize_connector(row) for row in rows],
        supported_providers=supported,
    )


def upsert_enterprise_connector(
    session: Session,
    context: SessionContext,
    *,
    provider_key: str,
    payload: EnterpriseConnectorUpsertRequest,
) -> EnterpriseConnectorRecord:
    clean_key = _assert_valid_provider_key(provider_key)
    row = session.scalar(
        select(EnterpriseConnectorConfig).where(
            EnterpriseConnectorConfig.company_id == context.company.id,
            EnterpriseConnectorConfig.provider_key == clean_key,
        )
    )
    sanitized_settings = {
        k: (
            "[redacted-secret]"
            if any(s in k.lower() for s in ("secret", "token", "password", "api_key"))
            else v
        )
        for k, v in (payload.settings_json or {}).items()
    }
    if row is None:
        row = EnterpriseConnectorConfig(
            company_id=context.company.id,
            configured_by_membership_id=context.membership.id,
            provider_key=clean_key,
            display_name=payload.display_name.strip(),
            status=payload.status,
            endpoint_url=(payload.endpoint_url or "").strip() or None,
            tenant_external_id=(payload.tenant_external_id or "").strip() or None,
            mirror_ethical_walls=payload.mirror_ethical_walls,
            settings_json=sanitized_settings,
        )
        session.add(row)
    else:
        row.configured_by_membership_id = context.membership.id
        row.display_name = payload.display_name.strip()
        row.status = payload.status
        row.endpoint_url = (payload.endpoint_url or "").strip() or None
        row.tenant_external_id = (payload.tenant_external_id or "").strip() or None
        row.mirror_ethical_walls = payload.mirror_ethical_walls
        merged = dict(row.settings_json or {})
        merged.update(sanitized_settings)
        row.settings_json = merged

    session.flush()
    record_from_context(
        session,
        context,
        action="enterprise_connector.upserted",
        target_type="enterprise_connector",
        target_id=row.id,
        metadata={
            "provider_key": clean_key,
            "status": row.status,
            "mirror_ethical_walls": row.mirror_ethical_walls,
        },
    )
    session.commit()
    session.refresh(row)
    return _serialize_connector(row)


def run_connector_sync_preview(
    session: Session,
    context: SessionContext,
    *,
    provider_key: str,
    payload: ConnectorSyncPreviewRequest,
) -> ConnectorSyncPreviewResponse:
    clean_key = _assert_valid_provider_key(provider_key)
    row = session.scalar(
        select(EnterpriseConnectorConfig).where(
            EnterpriseConnectorConfig.company_id == context.company.id,
            EnterpriseConnectorConfig.provider_key == clean_key,
        )
    )
    if row is None:
        meta = SUPPORTED_ENTERPRISE_PROVIDERS[clean_key]
        row = EnterpriseConnectorConfig(
            company_id=context.company.id,
            configured_by_membership_id=context.membership.id,
            provider_key=clean_key,
            display_name=str(meta["display_name"]),
            status="configured",
            mirror_ethical_walls=True,
            settings_json={},
        )
        session.add(row)
        session.flush()

    acl_payload: EthicalWallAclPayload | None = None
    matter: Matter | None = None
    if payload.matter_id:
        matter = _assert_matter_access(session, context, payload.matter_id)
        if row.mirror_ethical_walls:
            acl_payload = compute_matter_ethical_wall_acl_payload(
                session,
                company_id=context.company.id,
                matter=matter,
            )

    mime_samples = payload.sample_mime_types or list(GOOGLE_WORKSPACE_EXPORT_MAP.keys())
    export_resolutions = [
        resolve_google_workspace_export_mime(mime, filename=f"matter_artifact_{idx}")
        for idx, mime in enumerate(mime_samples, start=1)
    ]

    now_ts = utcnow()
    row.last_synced_at = now_ts
    row.last_error = None
    workspace_target = (payload.folder_or_workspace_ref or "").strip() or (
        f"matter-cabinet-{matter.id[:8]}" if matter else f"firm-root-{clean_key}"
    )

    preview_items = [
        {
            "external_id": f"{clean_key}-ws-001",
            "title": f"{matter.title if matter else 'Firm Master'} — Synced Folder",
            "workspace_target": workspace_target,
            "acl_mirrored": acl_payload is not None,
            "synced_date_dmy": company_today(context.company).strftime("%d-%m-%Y"),
        }
    ]

    record_from_context(
        session,
        context,
        action="enterprise_connector.sync_previewed",
        target_type="enterprise_connector",
        target_id=row.id,
        metadata={
            "provider_key": clean_key,
            "matter_id": payload.matter_id,
            "acl_mirrored": acl_payload is not None,
        },
    )
    session.commit()

    return ConnectorSyncPreviewResponse(
        provider_key=clean_key,
        connector_status=row.status,
        synced_at=now_ts,
        workspace_target=workspace_target,
        ethical_wall_acl=acl_payload,
        google_export_resolutions=export_resolutions,
        preview_items=preview_items,
    )


def checkin_document_version_to_dms(
    session: Session,
    context: SessionContext,
    *,
    provider_key: str,
    payload: DmsCheckinRequest,
) -> DmsCheckinResponse:
    clean_key = _assert_valid_provider_key(provider_key)
    if clean_key not in _DMS_CAPABLE_PROVIDERS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Provider '{clean_key}' does not support DMS document version check-in.",
        )

    matter = _assert_matter_access(session, context, payload.matter_id, require_write=True)
    row = session.scalar(
        select(EnterpriseConnectorConfig).where(
            EnterpriseConnectorConfig.company_id == context.company.id,
            EnterpriseConnectorConfig.provider_key == clean_key,
        )
    )
    if row is None:
        meta = SUPPORTED_ENTERPRISE_PROVIDERS[clean_key]
        row = EnterpriseConnectorConfig(
            company_id=context.company.id,
            configured_by_membership_id=context.membership.id,
            provider_key=clean_key,
            display_name=str(meta["display_name"]),
            status="active",
            mirror_ethical_walls=True,
            settings_json={},
        )
        session.add(row)
        session.flush()

    if row.status == "disabled":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Connector '{clean_key}' is currently disabled by workspace admin.",
        )

    content_sha = hashlib.sha256(payload.content_text_or_ooxml.encode("utf-8")).hexdigest()
    doc_key = (
        hashlib.sha256(
            f"{context.company.id}:{matter.id}:{payload.filename.strip().lower()}".encode()
        )
        .hexdigest()[:10]
        .upper()
    )
    dms_doc_number = f"{clean_key.upper()}-{doc_key}"

    settings_copy = dict(row.settings_json or {})
    version_ledger = dict(settings_copy.get("version_ledger") or {})
    next_version = int(version_ledger.get(dms_doc_number, 0)) + 1
    version_ledger[dms_doc_number] = next_version
    settings_copy["version_ledger"] = version_ledger
    row.settings_json = settings_copy
    row.last_synced_at = utcnow()

    cabinet_id = (payload.cabinet_or_library_id or "").strip() or str(
        settings_copy.get("default_cabinet_id") or f"CAB-{matter.id[:8].upper()}"
    )

    acl_payload: EthicalWallAclPayload | None = None
    if row.mirror_ethical_walls:
        acl_payload = compute_matter_ethical_wall_acl_payload(
            session,
            company_id=context.company.id,
            matter=matter,
        )

    today_dmy = company_today(context.company).strftime("%d-%m-%Y")
    record_from_context(
        session,
        context,
        action="enterprise_dms.document_checked_in",
        target_type="matter",
        target_id=matter.id,
        metadata={
            "provider_key": clean_key,
            "dms_document_number": dms_doc_number,
            "version_number": next_version,
            "content_sha256": content_sha,
            "acl_mirrored": acl_payload is not None,
        },
    )
    session.commit()

    return DmsCheckinResponse(
        provider_key=clean_key,
        matter_id=matter.id,
        dms_document_number=dms_doc_number,
        version_number=next_version,
        content_sha256=content_sha,
        cabinet_or_library_id=cabinet_id,
        checked_in_at_dmy=today_dmy,
        ethical_wall_acl_mirrored=acl_payload is not None,
        ethical_wall_acl=acl_payload,
    )


def create_esign_envelope_handoff(
    session: Session,
    context: SessionContext,
    payload: ESignHandoffRequest,
) -> ESignHandoffResponse:
    clean_key = _assert_valid_provider_key(payload.provider_key)
    if clean_key not in {"docusign", "aadhaar_esign"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="eSign handoff requires provider_key 'docusign' or 'aadhaar_esign'.",
        )

    if payload.matter_id:
        _assert_matter_access(session, context, payload.matter_id, require_write=True)

    doc_hash = (payload.document_sha256 or "").strip().lower()
    if len(doc_hash) != 64:
        basis = payload.document_text or payload.document_title
        doc_hash = hashlib.sha256(basis.encode("utf-8")).hexdigest()

    envelope_id = f"env-{clean_key.replace('_', '-')}-{str(uuid4())[:12]}"
    today_dmy = company_today(context.company).strftime("%d-%m-%Y")

    signer_entries: list[dict[str, Any]] = []
    for signer in sorted(payload.signers, key=lambda s: s.routing_order):
        vid_last4 = (signer.aadhaar_virtual_id_last4 or "").strip()
        if vid_last4 and (not vid_last4.isdigit() or len(vid_last4) != 4):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "aadhaar_virtual_id_last4 must be at most 4 digits "
                    "(raw 12-digit Aadhaar is forbidden)."
                ),
            )
        signer_entries.append(
            {
                "name": signer.name.strip(),
                "role_label": signer.role_label.strip(),
                "routing_order": signer.routing_order,
                "auth_mode": (
                    "aadhaar_otp_vid_masked"
                    if clean_key == "aadhaar_esign"
                    else "docusign_email_recipient"
                ),
                "masked_vid": f"XXXX-XXXX-{vid_last4}" if vid_last4 else None,
            }
        )

    if clean_key == "aadhaar_esign":
        compliance_profile: dict[str, Any] = {
            "statutory_basis": "Information Technology Act, 2000 s.3A & Second Schedule (CCA ESP)",
            "uidai_redaction_enforced": True,
            "estamp_state_code": (payload.estamp_state_code or "MH").upper(),
            "first_schedule_exclusion_warning": (
                "Verify instrument is not excluded under IT Act First Schedule "
                "(negotiable instruments other than cheques, powers-of-attorney, "
                "trusts, wills, or immovable property conveyances)."
            ),
        }
        ceremony_url = f"https://esign-esp.caseops.invalid/ceremony/{envelope_id}"
    else:
        compliance_profile = {
            "statutory_basis": (
                "Electronic Signature Audit Trail & Certificate of Completion (ISO 27001)"
            ),
            "tamper_seal_sha256": doc_hash,
            "estamp_state_code": (payload.estamp_state_code or "MH").upper(),
        }
        ceremony_url = f"https://docusign.caseops.invalid/signing/{envelope_id}"

    record_from_context(
        session,
        context,
        action="enterprise_esign.envelope_created",
        target_type="esign_envelope",
        target_id=envelope_id,
        metadata={
            "provider_key": clean_key,
            "matter_id": payload.matter_id,
            "document_sha256": doc_hash,
            "signer_count": len(signer_entries),
        },
    )
    session.commit()

    return ESignHandoffResponse(
        provider_key=clean_key,
        envelope_id=envelope_id,
        status="handoff_ready",
        matter_id=payload.matter_id,
        document_title=payload.document_title.strip(),
        document_sha256=doc_hash,
        signing_ceremony_url=ceremony_url,
        compliance_profile=compliance_profile,
        signers=signer_entries,
        created_at_dmy=today_dmy,
    )


# ---------------------------------------------------------------------------
# 3. Audio, Hearing Recording & Deposition Transcript Intelligence (GAP-05)
# ---------------------------------------------------------------------------

SUPPORTED_TRANSCRIPT_LANGUAGES: dict[str, str] = {
    "en-IN": "English (India)",
    "hi-IN": "Hindi (हिन्दी)",
    "ta-IN": "Tamil (தமிழ்)",
    "mr-IN": "Marathi (मराठी)",
    "bn-IN": "Bengali (বাংলা)",
    "te-IN": "Telugu (తెలుగు)",
    "kn-IN": "Kannada (ಕನ್ನಡ)",
}

_CUE_TIMING_RE = re.compile(
    r"^(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})[\t ]{1,6}-->[\t ]{1,6}"
    r"(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})"
)
_SPEAKER_ALLOWED_CHARS = frozenset(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 ()./_-"
)

_NEGATION_MARKERS = frozenset(
    {
        "never",
        "not",
        "no",
        "denied",
        "deny",
        "didnt",
        "didn't",
        "wasnt",
        "wasn't",
        "cannot",
        "absent",
        "refused",
        "false",
        "nahi",
    }
)
_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "been",
        "by",
        "did",
        "for",
        "from",
        "had",
        "has",
        "have",
        "he",
        "her",
        "his",
        "i",
        "in",
        "is",
        "it",
        "its",
        "me",
        "my",
        "of",
        "on",
        "or",
        "our",
        "she",
        "that",
        "the",
        "their",
        "them",
        "there",
        "they",
        "this",
        "to",
        "was",
        "we",
        "were",
        "with",
        "you",
    }
)
_WORD_RE = re.compile(r"[A-Za-z0-9'-]+")
_DATE_OR_AMOUNT_TOKEN_RE = re.compile(
    r"\b(?:\d{2}-\d{2}-\d{4}|\d{1,2}/\d{1,2}/\d{4}|(?:INR|Rs\.?)\s*[0-9,]+)\b",
    re.IGNORECASE,
)


def _hms_to_ms(
    hours_group: str | None, minutes_str: str, seconds_str: str, ms_str: str = "0"
) -> int:
    hours = int(hours_group.rstrip(":")) if hours_group else 0
    minutes = int(minutes_str)
    seconds = int(seconds_str)
    millis = int(ms_str)
    return ((hours * 3600) + (minutes * 60) + seconds) * 1000 + millis


def _ms_to_mmss_label(ms: int) -> str:
    total_sec = max(0, ms // 1000)
    mins = total_sec // 60
    secs = total_sec % 60
    return f"[{mins:02d}:{secs:02d}]"


def _extract_speaker_and_text(raw_text: str, default_speaker: str = "Speaker 1") -> tuple[str, str]:
    cleaned = raw_text.strip()
    if cleaned.startswith("<v ") and ">" in cleaned:
        gt_idx = cleaned.find(">")
        if 3 < gt_idx <= 64:
            speaker = cleaned[3:gt_idx].strip()
            body = cleaned[gt_idx + 1 :].replace("</v>", "").strip()
            return speaker or default_speaker, body
    if ":" in cleaned:
        prefix, _, rest = cleaned.partition(":")
        if (
            2 <= len(prefix) <= 46
            and prefix[0].isalpha()
            and all(ch in _SPEAKER_ALLOWED_CHARS for ch in prefix)
            and rest
            and rest[0].isspace()
            and rest.strip()
        ):
            return prefix.strip(), rest.strip()
    return default_speaker, cleaned


def _parse_bracketed_timestamp_line(line: str) -> tuple[int, str] | None:
    if len(line) < 6 or line[0] not in "[(":
        return None
    closing = "]" if line[0] == "[" else ")"
    close_idx = line.find(closing, 1, 14)
    if close_idx == -1:
        return None
    ts_inner = line[1:close_idx].strip()
    parts = ts_inner.split(":")
    if len(parts) == 2 and all(p.isdigit() and 1 <= len(p) <= 2 for p in parts):
        start_ms = _hms_to_ms(None, parts[0], parts[1], "0")
    elif len(parts) == 3 and all(p.isdigit() and 1 <= len(p) <= 2 for p in parts):
        start_ms = _hms_to_ms(f"{parts[0]}:", parts[1], parts[2], "0")
    else:
        return None
    remainder = line[close_idx + 1 :].lstrip()
    if remainder.startswith("-"):
        remainder = remainder[1:].lstrip()
    if not remainder:
        return None
    return start_ms, remainder


def parse_diarized_transcript_segments(
    raw_payload: str,
    *,
    fallback_duration_seconds: int = 0,
) -> list[AudioTranscriptSegment]:
    """Parse WebVTT (.vtt), SRT (.srt), bracketed `[MM:SS] Speaker: ...` logs, or raw
    hearing/deposition text into normalized speaker-diarized `[MM:SS]` segments.
    """
    lines = [ln.rstrip() for ln in raw_payload.splitlines()]
    segments: list[AudioTranscriptSegment] = []

    # Check if VTT / SRT cue timing blocks exist
    idx = 0
    cue_segments: list[AudioTranscriptSegment] = []
    last_speaker = "Speaker 1"
    while idx < len(lines):
        line = lines[idx].strip()
        if not line or line.upper().startswith("WEBVTT") or line.isdigit():
            idx += 1
            continue
        cue_m = _CUE_TIMING_RE.match(line)
        if cue_m:
            start_ms = _hms_to_ms(cue_m.group(1), cue_m.group(2), cue_m.group(3), cue_m.group(4))
            end_ms = _hms_to_ms(cue_m.group(5), cue_m.group(6), cue_m.group(7), cue_m.group(8))
            idx += 1
            text_lines: list[str] = []
            while idx < len(lines) and lines[idx].strip():
                text_lines.append(lines[idx].strip())
                idx += 1
            joined = " ".join(text_lines).strip()
            if joined:
                speaker, clean_body = _extract_speaker_and_text(
                    joined, default_speaker=last_speaker
                )
                last_speaker = speaker
                cue_segments.append(
                    AudioTranscriptSegment(
                        segment_index=len(cue_segments),
                        speaker=speaker,
                        start_ms=start_ms,
                        end_ms=max(end_ms, start_ms + 1000),
                        timestamp_label=_ms_to_mmss_label(start_ms),
                        text=clean_body,
                    )
                )
            continue
        idx += 1

    if cue_segments:
        return cue_segments

    # Check bracketed [MM:SS] logs or plain dialogue lines
    non_empty = [ln.strip() for ln in lines if ln.strip()]
    step_ms = (
        max(5000, (fallback_duration_seconds * 1000) // max(1, len(non_empty)))
        if fallback_duration_seconds > 0
        else 15_000
    )
    cursor_ms = 0
    for line in non_empty:
        parsed_ts = _parse_bracketed_timestamp_line(line)
        if parsed_ts is not None:
            start_ms, raw_body = parsed_ts
            speaker, body = _extract_speaker_and_text(raw_body, default_speaker=last_speaker)
            last_speaker = speaker
            end_ms = start_ms + step_ms
            cursor_ms = end_ms
        else:
            speaker, body = _extract_speaker_and_text(line, default_speaker=last_speaker)
            last_speaker = speaker
            start_ms = cursor_ms
            end_ms = start_ms + step_ms
            cursor_ms = end_ms

        segments.append(
            AudioTranscriptSegment(
                segment_index=len(segments),
                speaker=speaker,
                start_ms=start_ms,
                end_ms=end_ms,
                timestamp_label=_ms_to_mmss_label(start_ms),
                text=body,
            )
        )

    return segments


def _detect_pleading_contradictions(
    segments: list[AudioTranscriptSegment],
    pleading_text: str,
) -> list[AudioTranscriptContradiction]:
    if not pleading_text.strip() or not segments:
        return []

    pleading_sentences: list[str] = []
    for raw_ln in pleading_text.splitlines():
        for part in raw_ln.split("."):
            cleaned = part.strip()
            if len(cleaned) >= 15:
                pleading_sentences.append(cleaned + ".")

    contradictions: list[AudioTranscriptContradiction] = []
    seen_pairs: set[str] = set()

    for seg in segments:
        seg_words_raw = [w.lower() for w in _WORD_RE.findall(seg.text)]
        seg_has_neg = any(w in _NEGATION_MARKERS for w in seg_words_raw)
        seg_content = {
            w
            for w in seg_words_raw
            if len(w) >= 4 and w not in _STOPWORDS and w not in _NEGATION_MARKERS
        }
        if len(seg_content) < 2:
            continue
        seg_dates_amounts = {
            m.group(0).lower() for m in _DATE_OR_AMOUNT_TOKEN_RE.finditer(seg.text)
        }

        for p_sent in pleading_sentences:
            p_words_raw = [w.lower() for w in _WORD_RE.findall(p_sent)]
            p_has_neg = any(w in _NEGATION_MARKERS for w in p_words_raw)
            p_content = {
                w
                for w in p_words_raw
                if len(w) >= 4 and w not in _STOPWORDS and w not in _NEGATION_MARKERS
            }
            overlap = seg_content & p_content
            if len(overlap) < 2:
                continue

            p_dates_amounts = {
                m.group(0).lower() for m in _DATE_OR_AMOUNT_TOKEN_RE.finditer(p_sent)
            }
            pair_key = f"{seg.segment_index}:{p_sent[:60]}"
            if pair_key in seen_pairs:
                continue

            if seg_has_neg != p_has_neg:
                seen_pairs.add(pair_key)
                shared_terms = ", ".join(sorted(overlap)[:4])
                contradictions.append(
                    AudioTranscriptContradiction(
                        contradiction_id=f"contra_{len(contradictions) + 1}",
                        severity="high",
                        timestamp_label=seg.timestamp_label,
                        speaker=seg.speaker,
                        oral_statement=seg.text,
                        pleading_excerpt=p_sent,
                        conflict_type="polarity_reversal",
                        explanation=(
                            f"At {seg.timestamp_label}, {seg.speaker}'s oral testimony "
                            f"reverses the affirmative/negative "
                            f"polarity of the written pleading regarding [{shared_terms}]."
                        ),
                    )
                )
            elif seg_dates_amounts and p_dates_amounts and seg_dates_amounts != p_dates_amounts:
                seen_pairs.add(pair_key)
                contradictions.append(
                    AudioTranscriptContradiction(
                        contradiction_id=f"contra_{len(contradictions) + 1}",
                        severity="medium",
                        timestamp_label=seg.timestamp_label,
                        speaker=seg.speaker,
                        oral_statement=seg.text,
                        pleading_excerpt=p_sent,
                        conflict_type="date_or_quantum_discrepancy",
                        explanation=(
                            f"At {seg.timestamp_label}, {seg.speaker} stated "
                            f"{sorted(seg_dates_amounts)} whereas the pleading records "
                            f"{sorted(p_dates_amounts)}."
                        ),
                    )
                )

    return contradictions[:20]


def _build_executive_hearing_summary(
    *,
    title: str,
    recording_kind: str,
    language_code: str,
    today_dmy: str,
    duration_seconds: int,
    segments: list[AudioTranscriptSegment],
    contradictions: list[AudioTranscriptContradiction],
) -> str:
    speakers: list[str] = []
    for seg in segments:
        if seg.speaker not in speakers:
            speakers.append(seg.speaker)
    lang_label = SUPPORTED_TRANSCRIPT_LANGUAGES.get(language_code, language_code)
    mins = duration_seconds // 60
    secs = duration_seconds % 60

    highlights = [
        f"- **{seg.timestamp_label} {seg.speaker}:** {seg.text[:180]}" for seg in segments[:5]
    ]
    contra_lines = [
        f"- **{c.timestamp_label} ({c.speaker} — `{c.conflict_type}`):** {c.explanation}"
        for c in contradictions[:5]
    ]

    return (
        f"## Executive Hearing / Deposition Summary — {title}\n\n"
        f"- **Date Indexed:** {today_dmy}\n"
        f"- **Proceeding Type:** `{recording_kind}`\n"
        f"- **Language Track:** `{language_code}` ({lang_label})\n"
        f"- **Duration:** {mins:02d}m {secs:02d}s ({len(segments)} diarized segment(s))\n"
        f"- **Identified Speakers ({len(speakers)}):** "
        f"{', '.join(speakers) if speakers else 'Unassigned'}\n\n"
        f"### Key Timestamped Statements\n"
        + ("\n".join(highlights) if highlights else "- No dialogue segments extracted.")
        + "\n\n### Pleading Contradiction Audit\n"
        + (
            "\n".join(contra_lines)
            if contra_lines
            else (
                "- Zero direct polarity or date/quantum contradictions detected "
                "against reference pleadings."
            )
        )
    )


def _serialize_transcript(row: AudioTranscriptRecord) -> AudioTranscriptRecordResponse:
    segments = [AudioTranscriptSegment.model_validate(item) for item in (row.segments_json or [])]
    contradictions = [
        AudioTranscriptContradiction.model_validate(item)
        for item in (row.contradictions_json or [])
    ]
    return AudioTranscriptRecordResponse(
        id=row.id,
        company_id=row.company_id,
        matter_id=row.matter_id,
        created_by_membership_id=row.created_by_membership_id,
        title=row.title,
        recording_kind=row.recording_kind,
        language_code=row.language_code,
        duration_seconds=row.duration_seconds,
        media_filename=row.media_filename,
        media_sha256=row.media_sha256,
        full_transcript_text=row.full_transcript_text,
        segments=segments,
        summary_markdown=row.summary_markdown,
        contradictions=contradictions,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def ingest_audio_transcript(
    session: Session,
    context: SessionContext,
    *,
    title: str,
    recording_kind: str = "court_hearing",
    language_code: str = "en-IN",
    transcript_or_caption_text: str,
    media_filename: str | None = None,
    duration_seconds: int = 0,
    matter_id: str | None = None,
    pleading_reference_text: str | None = None,
) -> AudioTranscriptRecordResponse:
    if language_code not in SUPPORTED_TRANSCRIPT_LANGUAGES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Unsupported language_code '{language_code}'. "
                f"Supported: {', '.join(SUPPORTED_TRANSCRIPT_LANGUAGES)}."
            ),
        )

    matter: Matter | None = None
    if matter_id:
        matter = _assert_matter_access(session, context, matter_id, require_write=True)

    segments = parse_diarized_transcript_segments(
        transcript_or_caption_text,
        fallback_duration_seconds=duration_seconds,
    )
    if not segments:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Transcript payload produced zero readable dialogue segments.",
        )

    computed_duration = (
        duration_seconds
        if duration_seconds > 0
        else max(1, max(seg.end_ms for seg in segments) // 1000)
    )

    reference_basis = (pleading_reference_text or "").strip()
    if not reference_basis and matter is not None:
        notes = session.scalars(
            select(MatterNote.body)
            .where(MatterNote.matter_id == matter.id)
            .order_by(MatterNote.created_at.desc())
            .limit(10)
        ).all()
        reference_basis = "\n".join(notes)

    contradictions = _detect_pleading_contradictions(segments, reference_basis)
    full_text = "\n".join(f"{seg.timestamp_label} {seg.speaker}: {seg.text}" for seg in segments)
    media_hash = hashlib.sha256(
        f"{media_filename or 'transcript'}:{transcript_or_caption_text}".encode()
    ).hexdigest()
    today_dmy = company_today(context.company).strftime("%d-%m-%Y")

    summary_md = _build_executive_hearing_summary(
        title=title.strip(),
        recording_kind=recording_kind,
        language_code=language_code,
        today_dmy=today_dmy,
        duration_seconds=computed_duration,
        segments=segments,
        contradictions=contradictions,
    )

    row = AudioTranscriptRecord(
        company_id=context.company.id,
        matter_id=matter.id if matter is not None else None,
        created_by_membership_id=context.membership.id,
        title=title.strip(),
        recording_kind=recording_kind,
        language_code=language_code,
        duration_seconds=computed_duration,
        media_filename=(media_filename or "").strip() or None,
        media_sha256=media_hash,
        full_transcript_text=full_text,
        segments_json=[seg.model_dump() for seg in segments],
        summary_markdown=summary_md,
        contradictions_json=[c.model_dump() for c in contradictions],
    )
    session.add(row)
    session.flush()

    record_from_context(
        session,
        context,
        action="audio_transcript.ingested",
        target_type="audio_transcript",
        target_id=row.id,
        metadata={
            "matter_id": row.matter_id,
            "language_code": language_code,
            "recording_kind": recording_kind,
            "segment_count": len(segments),
            "contradiction_count": len(contradictions),
        },
    )
    session.commit()
    session.refresh(row)
    return _serialize_transcript(row)


def ingest_audio_transcript_from_request(
    session: Session,
    context: SessionContext,
    payload: AudioTranscriptIngestRequest,
) -> AudioTranscriptRecordResponse:
    return ingest_audio_transcript(
        session,
        context,
        title=payload.title,
        recording_kind=payload.recording_kind,
        language_code=payload.language_code,
        transcript_or_caption_text=payload.transcript_or_caption_text,
        media_filename=payload.media_filename,
        duration_seconds=payload.duration_seconds,
        matter_id=payload.matter_id,
        pleading_reference_text=payload.pleading_reference_text,
    )


def list_audio_transcripts(
    session: Session,
    context: SessionContext,
    *,
    matter_id: str | None = None,
) -> AudioTranscriptListResponse:
    if matter_id:
        _assert_matter_access(session, context, matter_id)

    stmt = select(AudioTranscriptRecord).where(
        AudioTranscriptRecord.company_id == context.company.id
    )
    if matter_id:
        stmt = stmt.where(AudioTranscriptRecord.matter_id == matter_id)
    rows = session.scalars(stmt.order_by(AudioTranscriptRecord.created_at.desc()).limit(100)).all()

    visible: list[AudioTranscriptRecord] = []
    for row in rows:
        if row.matter_id and effective_matter_access_level(session, context, row.matter_id) is None:
            continue
        visible.append(row)

    return AudioTranscriptListResponse(transcripts=[_serialize_transcript(row) for row in visible])


def search_audio_transcripts(
    session: Session,
    context: SessionContext,
    *,
    query: str,
    matter_id: str | None = None,
) -> AudioTranscriptSearchResponse:
    clean_q = query.strip()
    if not clean_q:
        return AudioTranscriptSearchResponse(query="", total_hits=0, hits=[])

    if matter_id:
        _assert_matter_access(session, context, matter_id)

    stmt = select(AudioTranscriptRecord).where(
        AudioTranscriptRecord.company_id == context.company.id
    )
    if matter_id:
        stmt = stmt.where(AudioTranscriptRecord.matter_id == matter_id)
    rows = session.scalars(stmt.order_by(AudioTranscriptRecord.created_at.desc()).limit(100)).all()

    q_lower = clean_q.lower()
    q_tokens = [tok for tok in q_lower.split() if tok]
    hits: list[AudioTranscriptSearchHit] = []

    for row in rows:
        if row.matter_id and effective_matter_access_level(session, context, row.matter_id) is None:
            continue
        for item in row.segments_json or []:
            text_val = str(item.get("text", ""))
            speaker_val = str(item.get("speaker", "Speaker"))
            combined_lower = f"{speaker_val} {text_val}".lower()
            if q_lower in combined_lower or (
                len(q_tokens) > 1 and all(tok in combined_lower for tok in q_tokens)
            ):
                hits.append(
                    AudioTranscriptSearchHit(
                        transcript_id=row.id,
                        title=row.title,
                        matter_id=row.matter_id,
                        recording_kind=row.recording_kind,
                        language_code=row.language_code,
                        segment_index=int(item.get("segment_index", 0)),
                        timestamp_label=str(item.get("timestamp_label", "[00:00]")),
                        start_ms=int(item.get("start_ms", 0)),
                        speaker=speaker_val,
                        matched_text=text_val,
                    )
                )

    return AudioTranscriptSearchResponse(
        query=clean_q,
        total_hits=len(hits),
        hits=hits[:50],
    )
