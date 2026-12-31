"""Fail-closed hard-delete and AI-expense cleanup for dedicated QA bot workspaces.

Only synthetic automated QA bot accounts (``caseops-qa`` / CaseOps QA Bot and
``caseops-ip-qa`` / CaseOps IP QA LLP) are permitted targets. Customer tenants
and human-tested workspaces (including ``test-legal``) are strictly refused
before any database or object-storage read/write takes place.

By default this script runs in ``--dry-run`` mode and prints redacted JSON
counts only. Executing mutations requires BOTH ``--execute`` and
``--confirm-qa-hard-delete``.

What is hard-deleted per target QA bot workspace:
- Stored files in GCS/local document storage AND database rows for accumulated
  ``matter_attachments`` (both active and soft-deleted ``removed_at IS NOT NULL``),
  ``matter_attachment_renditions``, ``matter_attachment_chunks``,
  ``contract_attachments``, ``contracts``, ``company_notices``, ``vaults`` /
  ``vault_documents``, ``audit_export_jobs``, ``ip_portfolio_export_jobs``,
  ``client_kyc_documents``, and ``outside_counsel_task_files``.
- Accumulated synthetic ``matters`` (while preserving immutable-referenced
  matters, pinned verification-fixture matters, ``IPLF-063B-REVIEW`` on
  ``caseops-ip-qa``, and at least one clean operational baseline matter on
  ``caseops-qa`` so ``prod-verify.yml`` stays 100% green).
- Accumulated AI & provider expense/usage rows: ``billing_usage_attribution``,
  ``billing_usage_events``, ``billing_profit_rollups``,
  ``provider_spend_reservations``, and ``model_runs``.
- Stale worker/AI rows: ``document_processing_jobs`` (for deleted attachments),
  ``ai_async_jobs``, ``research_answers``, ``assistant_sessions``,
  ``matter_compliance_extraction_runs``, ``drafts``, ``recommendations``, and
  retired ``private_index_projections`` payloads.

Never touches tenant identity (``companies``, ``users``,
``company_memberships``), billing subscriptions/accounts/policies, branding,
or verified-fresh ``case_tracking`` smoke fixtures (``DLHC010317282019`` /
``release_smoke_fixture=true``).
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from collections.abc import Iterable, Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from caseops_api.core.observability import configure_logging
from caseops_api.core.settings import get_settings
from caseops_api.db.base import Base
from caseops_api.db.models import Company
from caseops_api.db.session import get_session_factory
from caseops_api.services.document_storage import delete_stored_document

logger = logging.getLogger("caseops_api.scripts.cleanup_qa_bot_data")

# Hardcoded immutable allowlist of machine-owned synthetic QA bot workspaces.
# Human-tested workspaces (e.g. ``test-legal``) and all customer tenants are
# intentionally excluded and can never be targeted by this script.
ALLOWED_QA_BOT_SLUGS: frozenset[str] = frozenset({"caseops-qa", "caseops-ip-qa"})
DEFAULT_TARGET_SLUGS: tuple[str, ...] = ("caseops-qa", "caseops-ip-qa")

_PRESERVED_SMOKE_CNRS: frozenset[str] = frozenset({"DLHC010317282019"})
_QA_PRESERVED_MATTER_CODES: frozenset[str] = frozenset({"QA-BUG015-HNSW-STRESS"})
_IP_QA_PRESERVED_MATTER_CODES: frozenset[str] = frozenset({"IPLF-063B-REVIEW"})
_BATCH_SIZE = 500
_ATTACHMENT_DELETE_BATCH_SIZE = 100
_MATTER_DELETE_BATCH_SIZE = 25
_REF_NULL_BATCH_SIZE = 50
_GCS_DELETE_WORKERS = 10
_MAX_ORPHAN_BLOB_DELETES = 50_000


def _table(name: str):
    return Base.metadata.tables[name]


def _chunked(values: Sequence[str], size: int = _BATCH_SIZE) -> Iterable[list[str]]:
    for start in range(0, len(values), size):
        yield list(values[start : start + size])


def _apply_pg_timeouts(session: Session) -> None:
    if session.get_bind().dialect.name == "postgresql":
        session.execute(text("SET LOCAL statement_timeout = '300000ms'"))
        session.execute(text("SET LOCAL lock_timeout = '15000ms'"))


def _commit_step(session: Session) -> None:
    session.commit()
    _apply_pg_timeouts(session)


def _resolve_target_companies(
    session: Session,
    *,
    slugs: Sequence[str] | None,
    company_ids: Sequence[str] | None,
) -> list[Company]:
    requested_slugs = [s.strip().lower() for s in (slugs or ()) if s and s.strip()]
    requested_ids = [cid.strip() for cid in (company_ids or ()) if cid and cid.strip()]

    for slug in requested_slugs:
        if slug not in ALLOWED_QA_BOT_SLUGS:
            raise ValueError(
                f"Refusing to clean non-QA-bot company slug {slug!r}. "
                f"Only {sorted(ALLOWED_QA_BOT_SLUGS)} are permitted."
            )

    if not requested_slugs and not requested_ids:
        requested_slugs = list(DEFAULT_TARGET_SLUGS)

    found: dict[str, Company] = {}
    if requested_slugs:
        for company in session.scalars(
            select(Company).where(func.lower(Company.slug).in_(requested_slugs))
        ):
            found[company.id] = company
    if requested_ids:
        for company_id in requested_ids:
            company = session.get(Company, company_id)
            if company is None:
                raise ValueError(f"Company ID {company_id!r} was not found.")
            slug = (company.slug or "").strip().lower()
            if slug not in ALLOWED_QA_BOT_SLUGS:
                raise ValueError(
                    f"Refusing to clean company {company_id!r} (slug={slug!r}). "
                    f"Only {sorted(ALLOWED_QA_BOT_SLUGS)} are permitted."
                )
            found[company.id] = company

    # Final belt-and-suspenders allowlist assertion across every resolved row.
    ordered = sorted(found.values(), key=lambda c: (c.slug, c.id))
    for company in ordered:
        slug = (company.slug or "").strip().lower()
        if slug not in ALLOWED_QA_BOT_SLUGS:
            raise ValueError(f"Refusing to clean non-QA-bot company slug {slug!r}.")
    return ordered


def _collect_preserved_bookmark_and_matter_ids(
    session: Session,
    company: Company,
) -> tuple[set[str], set[str]]:
    """Identify bookmarks & matters that must be retained for prod-verify/FK safety."""
    company_id = company.id
    slug = company.slug.strip().lower()

    bookmarks_t = _table("tracked_case_bookmarks")
    tracked_t = _table("tracked_cases")
    matters_t = _table("matters")

    preserved_bookmark_ids: set[str] = set()
    preserved_matter_ids: set[str] = set()

    # 1. Preserve smoke-fixture tracked cases (e.g. DLHC010317282019 / release_smoke_fixture).
    bookmark_rows = session.execute(
        select(
            bookmarks_t.c.id,
            bookmarks_t.c.matter_id,
            tracked_t.c.cnr_number,
            tracked_t.c.normalized_cnr_number,
            tracked_t.c.metadata_json,
        )
        .join(tracked_t, tracked_t.c.id == bookmarks_t.c.tracked_case_id)
        .where(bookmarks_t.c.company_id == company_id)
    ).all()
    for b_id, m_id, cnr, norm_cnr, meta in bookmark_rows:
        cnr_upper = (norm_cnr or cnr or "").strip().upper()
        is_smoke = isinstance(meta, dict) and meta.get("release_smoke_fixture") is True
        if is_smoke or cnr_upper in _PRESERVED_SMOKE_CNRS:
            preserved_bookmark_ids.add(str(b_id))
            if m_id:
                preserved_matter_ids.add(str(m_id))

    # 2. Preserve any matter referenced directly OR transitively by RESTRICT / immutable tables.
    for restrict_table_name in (
        "access_review_campaigns",
        "ip_cost_items",
        "ip_docket_records",
        "ip_matter_links",
    ):
        tbl = _table(restrict_table_name)
        rows = session.scalars(
            select(tbl.c.matter_id).where(
                tbl.c.company_id == company_id,
                tbl.c.matter_id.is_not(None),
            )
        )
        preserved_matter_ids.update(str(mid) for mid in rows if mid)

    # Transitive RESTRICT / immutable child references on matter_deadlines, matter_tasks,
    # matter_outside_counsel_assignments, outside_counsel_spend_records, communications,
    # matter_portal_grants, and notification_delivery_intents.
    md_t = _table("matter_deadlines")
    for ip_dl_tbl_name, fk_col in (
        ("ip_deadline_coverages", "matter_deadline_id"),
        ("ip_deadline_incidents", "matter_deadline_id"),
        ("ip_deadline_incidents", "correction_deadline_id"),
        ("ip_related_right_obligations", "matter_deadline_id"),
        ("ip_deadlines", "matter_deadline_id"),
    ):
        ref_t = _table(ip_dl_tbl_name)
        rows = session.scalars(
            select(md_t.c.matter_id)
            .join(ref_t, ref_t.c[fk_col] == md_t.c.id)
            .where(ref_t.c.company_id == company_id, md_t.c.matter_id.is_not(None))
        )
        preserved_matter_ids.update(str(mid) for mid in rows if mid)

    mt_t = _table("matter_tasks")
    ip_sol_t = _table("ip_specialist_obligation_links")
    preserved_matter_ids.update(
        str(mid)
        for mid in session.scalars(
            select(mt_t.c.matter_id)
            .join(ip_sol_t, ip_sol_t.c.task_id == mt_t.c.id)
            .where(ip_sol_t.c.company_id == company_id, mt_t.c.matter_id.is_not(None))
        )
        if mid
    )

    for child_tbl_name, ip_tbl_name, fk_col in (
        (
            "matter_outside_counsel_assignments",
            "ip_foreign_associate_instructions",
            "assignment_id",
        ),
        (
            "outside_counsel_spend_records",
            "ip_foreign_associate_instructions",
            "spend_record_id",
        ),
        (
            "communications",
            "ip_foreign_associate_instructions",
            "dispatch_communication_id",
        ),
        ("communications", "ip_client_instructions", "source_communication_id"),
        ("matter_portal_grants", "ip_client_instructions", "source_portal_grant_id"),
    ):
        child_t = _table(child_tbl_name)
        ref_t = _table(ip_tbl_name)
        rows = session.scalars(
            select(child_t.c.matter_id)
            .join(ref_t, ref_t.c[fk_col] == child_t.c.id)
            .where(ref_t.c.company_id == company_id, child_t.c.matter_id.is_not(None))
        )
        preserved_matter_ids.update(str(mid) for mid in rows if mid)

    ndi_t = _table("notification_delivery_intents")
    for ren_tbl_name, key_col in (
        ("ip_portfolio_renewal_series", "last_delivery_key"),
        ("ip_portfolio_renewal_occurrences", "delivery_key"),
    ):
        ren_t = _table(ren_tbl_name)
        rows = session.scalars(
            select(ndi_t.c.matter_id)
            .join(
                ren_t,
                (ren_t.c.company_id == ndi_t.c.company_id)
                & (ren_t.c[key_col] == ndi_t.c.idempotency_key),
            )
            .where(ren_t.c.company_id == company_id, ndi_t.c.matter_id.is_not(None))
        )
        preserved_matter_ids.update(str(mid) for mid in rows if mid)

    # 3. Preserve baseline IP QA review matter on caseops-ip-qa.
    if slug == "caseops-ip-qa":
        ip_baseline_ids = session.scalars(
            select(matters_t.c.id).where(
                matters_t.c.company_id == company_id,
                matters_t.c.matter_code.in_(sorted(_IP_QA_PRESERVED_MATTER_CODES)),
            )
        )
        preserved_matter_ids.update(str(mid) for mid in ip_baseline_ids if mid)

    # 4. On caseops-qa, preserve pinned probe matter codes (e.g. QA-BUG015-HNSW-STRESS)
    # and guarantee at least 1 operational matter remains so prod-verify specs
    # (selectOperationalMatterForRecommendations, firstMatterId, BUG-015)
    # stay 100% green without skipping.
    if slug == "caseops-qa":
        qa_baseline_ids = session.scalars(
            select(matters_t.c.id).where(
                matters_t.c.company_id == company_id,
                matters_t.c.matter_code.in_(sorted(_QA_PRESERVED_MATTER_CODES)),
            )
        )
        preserved_matter_ids.update(str(mid) for mid in qa_baseline_ids if mid)
        has_preserved_operational = False
        if preserved_matter_ids:
            op_count = session.scalar(
                select(func.count(matters_t.c.id)).where(
                    matters_t.c.company_id == company_id,
                    matters_t.c.id.in_(sorted(preserved_matter_ids)),
                    matters_t.c.is_active.is_(True),
                    matters_t.c.status != "disposed",
                )
            )
            has_preserved_operational = bool(op_count and int(op_count) > 0)
        if not has_preserved_operational:
            baseline_id = session.scalar(
                select(matters_t.c.id)
                .where(
                    matters_t.c.company_id == company_id,
                    matters_t.c.is_active.is_(True),
                    matters_t.c.status != "disposed",
                )
                .order_by(matters_t.c.created_at.asc(), matters_t.c.id.asc())
                .limit(1)
            )
            if baseline_id:
                preserved_matter_ids.add(str(baseline_id))

    return preserved_bookmark_ids, preserved_matter_ids


def _delete_gcs_blob_names(
    bucket: Any,
    blob_names: Sequence[str],
) -> tuple[int, int]:
    """Delete GCS blobs concurrently using direct delete() (1 RTT, ignoring NotFound)."""
    if not blob_names:
        return 0, 0
    try:
        from google.api_core.exceptions import NotFound
    except Exception:  # noqa: BLE001
        NotFound = ()  # type: ignore[assignment]

    def _delete_one(name: str) -> bool:
        try:
            bucket.blob(name).delete()
            return True
        except NotFound:
            return True
        except Exception:  # noqa: BLE001
            return False

    deleted = 0
    errors = 0
    with ThreadPoolExecutor(max_workers=_GCS_DELETE_WORKERS) as pool:
        for ok in pool.map(_delete_one, blob_names):
            if ok:
                deleted += 1
            else:
                errors += 1
    return deleted, errors


def _delete_storage_objects_batch(
    company_id: str,
    storage_keys: Sequence[str],
) -> tuple[int, int]:
    """Hard-delete collected storage keys using concurrent GCS deletes or local unlink."""
    if not storage_keys:
        return 0, 0
    settings = get_settings()
    if settings.document_storage_backend.strip().lower() != "gcs":
        deleted = 0
        errors = 0
        for key in storage_keys:
            try:
                delete_stored_document(key)
                deleted += 1
            except Exception:  # noqa: BLE001
                errors += 1
                logger.warning("Failed deleting local stored document for company=%s", company_id)
        return deleted, errors

    bucket_name = settings.document_storage_gcs_bucket
    if not bucket_name:
        return 0, 0

    from google.cloud import storage

    client = storage.Client(project=settings.gcp_project_id)
    bucket = client.bucket(bucket_name)
    raw_prefix = settings.document_storage_gcs_prefix.strip().strip("/")
    blob_names = [
        f"{raw_prefix}/{key.lstrip('/')}" if raw_prefix else key.lstrip("/")
        for key in storage_keys
    ]
    return _delete_gcs_blob_names(bucket, blob_names)


def _delete_orphan_storage_blobs(
    company_id: str,
    *,
    retained_storage_keys: set[str],
    namespaces: tuple[str, ...] = (
        "matters",
        "contracts",
        "notices",
        "exports",
        "kyc",
        "client_kyc",
        "oc_task_drafts",
    ),
) -> tuple[int, int]:
    """Delete unreferenced GCS blobs under a QA bot company's document namespaces."""
    settings = get_settings()
    if settings.document_storage_backend.strip().lower() != "gcs":
        return 0, 0
    bucket_name = settings.document_storage_gcs_bucket
    if not bucket_name:
        return 0, 0

    from google.cloud import storage

    client = storage.Client(project=settings.gcp_project_id)
    bucket = client.bucket(bucket_name)
    raw_prefix = settings.document_storage_gcs_prefix.strip().strip("/")

    prefixes = [f"{company_id}/{namespace}/" for namespace in namespaces]
    prefixes.append(f"vaults/{company_id}/")

    candidate_names: list[str] = []
    list_errors = 0
    for rel_prefix in prefixes:
        if len(candidate_names) >= _MAX_ORPHAN_BLOB_DELETES:
            break
        full_prefix = f"{raw_prefix}/{rel_prefix}" if raw_prefix else rel_prefix
        try:
            for blob in client.list_blobs(bucket, prefix=full_prefix):
                if len(candidate_names) >= _MAX_ORPHAN_BLOB_DELETES:
                    break
                rel_key = (
                    blob.name[len(raw_prefix) + 1 :]
                    if raw_prefix and blob.name.startswith(f"{raw_prefix}/")
                    else blob.name
                )
                if rel_key in retained_storage_keys:
                    continue
                candidate_names.append(blob.name)
        except Exception as exc:  # noqa: BLE001
            list_errors += 1
            logger.warning(
                "qa_cleanup_orphan_list_failed company_id=%s prefix=%s err=%s",
                company_id,
                rel_prefix,
                type(exc).__name__,
            )

    deleted, delete_errors = _delete_gcs_blob_names(bucket, candidate_names)
    return deleted, delete_errors + list_errors


def _null_matter_refs(
    session: Session,
    table_name: str,
    *,
    company_id: str,
    matter_ids: list[str],
) -> None:
    tbl = _table(table_name)
    if not matter_ids or "matter_id" not in tbl.c:
        return
    for chunk in _chunked(matter_ids, size=_REF_NULL_BATCH_SIZE):
        session.execute(
            update(tbl)
            .where(tbl.c.company_id == company_id, tbl.c.matter_id.in_(chunk))
            .values(matter_id=None)
        )
        _commit_step(session)


def _delete_by_company(session: Session, table_name: str, company_id: str) -> int:
    tbl = _table(table_name)
    result = session.execute(delete(tbl).where(tbl.c.company_id == company_id))
    return int(result.rowcount or 0)


def cleanup_qa_bot_company(
    session: Session,
    company: Company,
    *,
    execute: bool = False,
    purge_orphan_gcs_blobs: bool = True,
) -> dict[str, Any]:
    """Inspect or hard-delete accumulated QA bot documents, records, and AI spend rows."""
    slug = (company.slug or "").strip().lower()
    if slug not in ALLOWED_QA_BOT_SLUGS:
        raise ValueError(f"Refusing to clean non-QA-bot company slug {slug!r}.")

    company_id = company.id
    matters_t = _table("matters")
    ma_t = _table("matter_attachments")
    mar_t = _table("matter_attachment_renditions")
    contracts_t = _table("contracts")
    ca_t = _table("contract_attachments")
    notices_t = _table("company_notices")
    audit_exports_t = _table("audit_export_jobs")
    ip_exports_t = _table("ip_portfolio_export_jobs")
    kyc_t = _table("client_kyc_documents")
    oc_files_t = _table("outside_counsel_task_files")
    usage_events_t = _table("billing_usage_events")
    usage_attr_t = _table("billing_usage_attribution")
    profit_rollups_t = _table("billing_profit_rollups")
    reservations_t = _table("provider_spend_reservations")
    model_runs_t = _table("model_runs")
    doc_jobs_t = _table("document_processing_jobs")
    async_jobs_t = _table("ai_async_jobs")
    bookmarks_t = _table("tracked_case_bookmarks")
    drafts_t = _table("drafts")
    recs_t = _table("recommendations")
    vaults_t = _table("vaults")
    vault_docs_t = _table("vault_documents")

    preserved_bookmark_ids, preserved_matter_ids = _collect_preserved_bookmark_and_matter_ids(
        session, company
    )

    all_matter_ids = [
        str(mid)
        for mid in session.scalars(
            select(matters_t.c.id).where(matters_t.c.company_id == company_id)
        )
    ]
    deletable_matter_ids = [mid for mid in all_matter_ids if mid not in preserved_matter_ids]

    # Collect target MatterAttachments (active AND soft-deleted).
    # On caseops-qa: hard-delete 100% of MatterAttachments across ALL matters.
    # On caseops-ip-qa: hard-delete all MatterAttachments EXCEPT synthetic-qa/*
    # attachments belonging to preserved baseline matters (e.g. IPLF-063B-REVIEW).
    target_attachment_ids: list[str] = []
    retained_storage_keys: set[str] = set()
    storage_keys_to_delete: list[str] = []
    total_matter_attachments_bytes = 0
    total_matter_attachments_before = 0

    if all_matter_ids:
        for chunk in _chunked(all_matter_ids):
            rows = session.execute(
                select(
                    ma_t.c.id,
                    ma_t.c.matter_id,
                    ma_t.c.storage_key,
                    ma_t.c.size_bytes,
                ).where(ma_t.c.matter_id.in_(chunk))
            ).all()
            for att_id, mat_id, s_key, size_b in rows:
                total_matter_attachments_before += 1
                total_matter_attachments_bytes += int(size_b or 0)
                keep_attachment = (
                    slug == "caseops-ip-qa"
                    and str(mat_id) in preserved_matter_ids
                    and str(s_key or "").startswith("synthetic-qa/")
                )
                if keep_attachment:
                    if s_key:
                        retained_storage_keys.add(str(s_key))
                else:
                    target_attachment_ids.append(str(att_id))
                    if s_key and not str(s_key).startswith("synthetic-qa/"):
                        storage_keys_to_delete.append(str(s_key))

    # Collect rendition storage keys for target attachments.
    if target_attachment_ids:
        for chunk in _chunked(target_attachment_ids):
            for out_key in session.scalars(
                select(mar_t.c.output_storage_key).where(
                    mar_t.c.company_id == company_id,
                    mar_t.c.attachment_id.in_(chunk),
                    mar_t.c.output_storage_key.is_not(None),
                )
            ):
                if out_key:
                    storage_keys_to_delete.append(str(out_key))

    # Collect contract_attachments, company_notices, exports, kyc, outside_counsel_task_files keys.
    all_contract_ids = [
        str(cid)
        for cid in session.scalars(
            select(contracts_t.c.id).where(contracts_t.c.company_id == company_id)
        )
    ]
    contract_attachment_count = 0
    if all_contract_ids:
        for chunk in _chunked(all_contract_ids):
            for ca_key in session.scalars(
                select(ca_t.c.storage_key).where(ca_t.c.contract_id.in_(chunk))
            ):
                contract_attachment_count += 1
                if ca_key and not str(ca_key).startswith("synthetic-qa/"):
                    storage_keys_to_delete.append(str(ca_key))

    for tbl, col_name in (
        (notices_t, "storage_key"),
        (audit_exports_t, "storage_key"),
        (ip_exports_t, "storage_key"),
        (kyc_t, "storage_key"),
        (oc_files_t, "storage_key"),
        (vault_docs_t, "storage_object_key"),
    ):
        for s_key in session.scalars(
            select(tbl.c[col_name]).where(
                tbl.c.company_id == company_id,
                tbl.c[col_name].is_not(None),
            )
        ):
            if s_key and not str(s_key).startswith("synthetic-qa/"):
                storage_keys_to_delete.append(str(s_key))

    # Also retain any company branding or IP document version storage keys from orphan sweep.
    for keep_tbl, keep_cols in (
        (_table("company_document_brandings"), ("logo_storage_key", "signature_storage_key")),
        (_table("ip_document_versions"), ("storage_key",)),
        (_table("billing_credit_notes"), ("attachment_storage_key",)),
        (_table("billing_manual_invoices"), ("attachment_storage_key",)),
    ):
        for col in keep_cols:
            for s_key in session.scalars(
                select(keep_tbl.c[col]).where(
                    keep_tbl.c.company_id == company_id,
                    keep_tbl.c[col].is_not(None),
                )
            ):
                if s_key:
                    retained_storage_keys.add(str(s_key))

    unique_storage_keys = list(dict.fromkeys(storage_keys_to_delete))

    before_counts = {
        "matters": len(all_matter_ids),
        "matters_to_delete": len(deletable_matter_ids),
        "matters_to_preserve": len(all_matter_ids) - len(deletable_matter_ids),
        "matter_attachments": total_matter_attachments_before,
        "matter_attachments_to_delete": len(target_attachment_ids),
        "matter_attachments_bytes": total_matter_attachments_bytes,
        "contracts": len(all_contract_ids),
        "contract_attachments": contract_attachment_count,
        "company_notices": int(
            session.scalar(
                select(func.count(notices_t.c.id)).where(notices_t.c.company_id == company_id)
            )
            or 0
        ),
        "vaults": int(
            session.scalar(
                select(func.count(vaults_t.c.id)).where(vaults_t.c.company_id == company_id)
            )
            or 0
        ),
        "vault_documents": int(
            session.scalar(
                select(func.count(vault_docs_t.c.id)).where(vault_docs_t.c.company_id == company_id)
            )
            or 0
        ),
        "billing_usage_events": int(
            session.scalar(
                select(func.count(usage_events_t.c.id)).where(
                    usage_events_t.c.company_id == company_id
                )
            )
            or 0
        ),
        "billing_usage_attributions": int(
            session.scalar(
                select(func.count(usage_attr_t.c.id)).where(usage_attr_t.c.company_id == company_id)
            )
            or 0
        ),
        "billing_usage_cost_minor": int(
            session.scalar(
                select(func.coalesce(func.sum(usage_attr_t.c.estimated_internal_cost_minor), 0))
                .where(usage_attr_t.c.company_id == company_id)
            )
            or 0
        ),
        "billing_profit_rollups": int(
            session.scalar(
                select(func.count(profit_rollups_t.c.id)).where(
                    profit_rollups_t.c.company_id == company_id
                )
            )
            or 0
        ),
        "provider_spend_reservations": int(
            session.scalar(
                select(func.count(reservations_t.c.id)).where(
                    reservations_t.c.company_id == company_id
                )
            )
            or 0
        ),
        "model_runs": int(
            session.scalar(
                select(func.count(model_runs_t.c.id)).where(model_runs_t.c.company_id == company_id)
            )
            or 0
        ),
        "document_processing_jobs": int(
            session.scalar(
                select(func.count(doc_jobs_t.c.id)).where(doc_jobs_t.c.company_id == company_id)
            )
            or 0
        ),
        "ai_async_jobs": int(
            session.scalar(
                select(func.count(async_jobs_t.c.id)).where(async_jobs_t.c.company_id == company_id)
            )
            or 0
        ),
        "storage_objects_targeted": len(unique_storage_keys),
    }

    if not execute:
        return {
            "company_id": company_id,
            "slug": slug,
            "mode": "dry_run",
            "before": before_counts,
        }

    logger.info(
        "qa_cleanup_phase=before slug=%s company_id=%s matters=%s matters_to_delete=%s "
        "attachments=%s storage_objects=%s",
        slug,
        company_id,
        before_counts["matters"],
        before_counts["matters_to_delete"],
        before_counts["matter_attachments"],
        before_counts["storage_objects_targeted"],
    )

    # --- Execute hard deletes in strict trigger-safe and FK-safe order ---
    # Commit after each phase and small batch so PostgreSQL DEFERRABLE INITIALLY
    # DEFERRED triggers finalize cleanly without hitting statement_timeout.
    _apply_pg_timeouts(session)

    deleted_counts: dict[str, int] = {}

    # 1. AI/billing spend & usage clutter (safe: zero DELETE triggers).
    deleted_counts["billing_usage_attributions"] = _delete_by_company(
        session, "billing_usage_attribution", company_id
    )
    _commit_step(session)
    deleted_counts["billing_usage_events"] = _delete_by_company(
        session, "billing_usage_events", company_id
    )
    deleted_counts["billing_profit_rollups"] = _delete_by_company(
        session, "billing_profit_rollups", company_id
    )
    deleted_counts["provider_spend_reservations"] = _delete_by_company(
        session, "provider_spend_reservations", company_id
    )
    _commit_step(session)

    # 2. Compliance extraction runs MUST be deleted BEFORE matter_attachments /
    # matters because compliance_tail_provenance has a BEFORE UPDATE trigger that
    # rejects ON DELETE SET NULL updates from parent deletion on PostgreSQL.
    deleted_counts["matter_compliance_extraction_runs"] = _delete_by_company(
        session, "matter_compliance_extraction_runs", company_id
    )
    _commit_step(session)

    # 3. Document processing & async AI / assistant / research / export jobs.
    if slug == "caseops-qa":
        deleted_counts["document_processing_jobs"] = _delete_by_company(
            session, "document_processing_jobs", company_id
        )
        _commit_step(session)
    elif target_attachment_ids:
        doc_jobs_deleted = 0
        for chunk in _chunked(target_attachment_ids):
            res = session.execute(
                delete(doc_jobs_t).where(
                    doc_jobs_t.c.company_id == company_id,
                    doc_jobs_t.c.attachment_id.in_(chunk),
                )
            )
            doc_jobs_deleted += int(res.rowcount or 0)
            _commit_step(session)
        deleted_counts["document_processing_jobs"] = doc_jobs_deleted
    else:
        deleted_counts["document_processing_jobs"] = 0

    deleted_counts["ai_async_jobs"] = _delete_by_company(session, "ai_async_jobs", company_id)
    deleted_counts["research_answers"] = _delete_by_company(session, "research_answers", company_id)
    deleted_counts["assistant_sessions"] = _delete_by_company(
        session, "assistant_sessions", company_id
    )
    deleted_counts["audit_export_jobs"] = _delete_by_company(
        session, "audit_export_jobs", company_id
    )
    deleted_counts["ip_portfolio_export_jobs"] = _delete_by_company(
        session, "ip_portfolio_export_jobs", company_id
    )
    deleted_counts["client_kyc_documents"] = _delete_by_company(
        session, "client_kyc_documents", company_id
    )

    # Clear self-FK before deleting outside_counsel_task_files.
    session.execute(
        update(oc_files_t)
        .where(oc_files_t.c.company_id == company_id)
        .values(replaced_from_file_id=None)
    )
    deleted_counts["outside_counsel_task_files"] = _delete_by_company(
        session, "outside_counsel_task_files", company_id
    )
    _commit_step(session)

    # 4. Shared spaces, vaults (shared_client_spaces holds composite FK on vaults + matters).
    deleted_counts["shared_client_spaces"] = _delete_by_company(
        session, "shared_client_spaces", company_id
    )
    deleted_counts["vaults"] = _delete_by_company(session, "vaults", company_id)

    # 5. Notices (company_notice_matter_links has RESTRICT on matters, CASCADE on notices).
    deleted_counts["company_notice_matter_links"] = _delete_by_company(
        session, "company_notice_matter_links", company_id
    )
    deleted_counts["company_notice_ip_links"] = _delete_by_company(
        session, "company_notice_ip_links", company_id
    )
    deleted_counts["company_notices"] = _delete_by_company(session, "company_notices", company_id)
    _commit_step(session)

    # 6. Contracts & contract_attachments (clear self-FK first; NULL legal_update contract refs).
    for lu_tbl_name in ("legal_update_alerts", "legal_update_watchlists"):
        lu_tbl = _table(lu_tbl_name)
        session.execute(
            update(lu_tbl)
            .where(lu_tbl.c.company_id == company_id, lu_tbl.c.contract_id.is_not(None))
            .values(contract_id=None)
        )
    if all_contract_ids:
        for chunk in _chunked(all_contract_ids, size=_ATTACHMENT_DELETE_BATCH_SIZE):
            session.execute(
                update(ca_t)
                .where(ca_t.c.contract_id.in_(chunk))
                .values(parent_attachment_id=None)
            )
            session.execute(delete(ca_t).where(ca_t.c.contract_id.in_(chunk)))
            _commit_step(session)
    deleted_counts["contracts"] = _delete_by_company(session, "contracts", company_id)
    deleted_counts["contract_attachments"] = contract_attachment_count
    _commit_step(session)

    # 7. Hard-delete target MatterAttachments in small batches (clear rendition self-FK first).
    ma_deleted = 0
    if target_attachment_ids:
        for chunk in _chunked(target_attachment_ids, size=_ATTACHMENT_DELETE_BATCH_SIZE):
            session.execute(
                update(mar_t)
                .where(mar_t.c.company_id == company_id, mar_t.c.attachment_id.in_(chunk))
                .values(source_rendition_id=None)
            )
            session.execute(
                delete(mar_t).where(
                    mar_t.c.company_id == company_id, mar_t.c.attachment_id.in_(chunk)
                )
            )
            res = session.execute(delete(ma_t).where(ma_t.c.id.in_(chunk)))
            ma_deleted += int(res.rowcount or 0)
            _commit_step(session)
    deleted_counts["matter_attachments"] = ma_deleted

    # 8. Drafts & Recommendations (drafts holds RESTRICT FK on recommendations).
    strategy_t = _table("matter_strategy_entries")
    if slug == "caseops-qa":
        deleted_counts["matter_strategy_entries"] = _delete_by_company(
            session, "matter_strategy_entries", company_id
        )
        deleted_counts["drafts"] = _delete_by_company(session, "drafts", company_id)
        deleted_counts["recommendations"] = _delete_by_company(
            session, "recommendations", company_id
        )
        _commit_step(session)
    elif deletable_matter_ids:
        d_del = 0
        r_del = 0
        for chunk in _chunked(deletable_matter_ids, size=_MATTER_DELETE_BATCH_SIZE):
            rec_ids = [
                str(rid)
                for rid in session.scalars(
                    select(recs_t.c.id).where(
                        recs_t.c.company_id == company_id, recs_t.c.matter_id.in_(chunk)
                    )
                )
            ]
            session.execute(
                delete(strategy_t).where(
                    strategy_t.c.company_id == company_id,
                    strategy_t.c.matter_id.in_(chunk),
                )
            )
            if rec_ids:
                session.execute(
                    delete(strategy_t).where(
                        strategy_t.c.company_id == company_id,
                        strategy_t.c.source_recommendation_id.in_(rec_ids),
                    )
                )
                d_del += int(
                    session.execute(
                        delete(drafts_t).where(
                            drafts_t.c.company_id == company_id,
                            drafts_t.c.source_recommendation_id.in_(rec_ids),
                        )
                    ).rowcount
                    or 0
                )
            d_del += int(
                session.execute(
                    delete(drafts_t).where(
                        drafts_t.c.company_id == company_id, drafts_t.c.matter_id.in_(chunk)
                    )
                ).rowcount
                or 0
            )
            r_del += int(
                session.execute(
                    delete(recs_t).where(
                        recs_t.c.company_id == company_id, recs_t.c.matter_id.in_(chunk)
                    )
                ).rowcount
                or 0
            )
            _commit_step(session)
        deleted_counts["drafts"] = d_del
        deleted_counts["recommendations"] = r_del

    # 9. Clean auxiliary tables that hold composite NO ACTION FKs to matters.
    for aux_table in (
        "agent_workflow_runs",
        "audio_transcript_records",
        "calendar_event_candidates",
        "drive_file_candidates",
        "inbound_email_events",
        "mailbox_attachment_candidates",
        "mailbox_message_imports",
        "matter_bulk_import_rows",
        "matter_intake_requests",
        "tracked_case_bulk_import_items",
        "tracked_case_bulk_import_jobs",
        "workspace_alert_party_aliases",
        "workspace_alert_states",
    ):
        _delete_by_company(session, aux_table, company_id)
    _commit_step(session)

    # Delete non-preserved tracked_case_bookmarks before deleting matters.
    if preserved_bookmark_ids:
        session.execute(
            delete(bookmarks_t).where(
                bookmarks_t.c.company_id == company_id,
                bookmarks_t.c.id.not_in(sorted(preserved_bookmark_ids)),
            )
        )
    else:
        _delete_by_company(session, "tracked_case_bookmarks", company_id)
    _commit_step(session)

    # 10. Delete model_runs (after all referencing AI rows cleared; remaining refs are SET NULL).
    deleted_counts["model_runs"] = _delete_by_company(session, "model_runs", company_id)
    _commit_step(session)

    # 11. Null out composite NO ACTION matter_id/hearing_id references on retained tables
    # and delete non-IP portal_publication_targets attached to deletable matter portal grants.
    matters_skipped_blocked = 0
    if deletable_matter_ids:
        hearings_t = _table("matter_hearings")
        ocl_t = _table("official_cause_list_entries")
        grants_t = _table("matter_portal_grants")
        ppt_t = _table("portal_publication_targets")
        for chunk in _chunked(deletable_matter_ids, size=_REF_NULL_BATCH_SIZE):
            hearing_ids = [
                str(hid)
                for hid in session.scalars(
                    select(hearings_t.c.id).where(
                        hearings_t.c.company_id == company_id,
                        hearings_t.c.matter_id.in_(chunk),
                    )
                )
            ]
            if hearing_ids:
                for h_chunk in _chunked(hearing_ids, size=_REF_NULL_BATCH_SIZE):
                    session.execute(
                        update(ocl_t)
                        .where(
                            ocl_t.c.company_id == company_id,
                            ocl_t.c.hearing_id.in_(h_chunk),
                        )
                        .values(hearing_id=None)
                    )
            grant_ids = [
                str(gid)
                for gid in session.scalars(
                    select(grants_t.c.id).where(
                        grants_t.c.company_id == company_id,
                        grants_t.c.matter_id.in_(chunk),
                    )
                )
            ]
            if grant_ids:
                for g_chunk in _chunked(grant_ids, size=_REF_NULL_BATCH_SIZE):
                    session.execute(
                        delete(ppt_t).where(
                            ppt_t.c.company_id == company_id,
                            ppt_t.c.portal_grant_id.in_(g_chunk),
                        )
                    )
            _commit_step(session)

        for intra_tbl_name in (
            "email_calendar_candidates",
            "matter_compliance_items",
            "matter_proceeding_signals",
        ):
            intra_t = _table(intra_tbl_name)
            for chunk in _chunked(deletable_matter_ids, size=_REF_NULL_BATCH_SIZE):
                session.execute(
                    delete(intra_t).where(
                        intra_t.c.company_id == company_id,
                        intra_t.c.matter_id.in_(chunk),
                    )
                )
                _commit_step(session)

        for ref_table in (
            "audit_events",
            "billing_wallet_ledger",
            "legal_update_alerts",
            "legal_update_watchlists",
            "official_cause_list_entries",
        ):
            _null_matter_refs(
                session,
                ref_table,
                company_id=company_id,
                matter_ids=deletable_matter_ids,
            )

        # 12. Hard-delete all non-preserved matters in small batches (25/tx) so
        # PostgreSQL deferred projection triggers stay fast; if any batch hits an
        # unexpected RESTRICT/immutable FK, retry each matter individually.
        matters_deleted = 0
        for chunk in _chunked(deletable_matter_ids, size=_MATTER_DELETE_BATCH_SIZE):
            try:
                res = session.execute(
                    delete(matters_t).where(
                        matters_t.c.company_id == company_id,
                        matters_t.c.id.in_(chunk),
                    )
                )
                session.commit()
                matters_deleted += int(res.rowcount or 0)
                _apply_pg_timeouts(session)
            except DBAPIError as batch_exc:
                session.rollback()
                logger.warning(
                    "qa_cleanup_matter_batch_fallback slug=%s company_id=%s batch_size=%s err=%s",
                    slug,
                    company_id,
                    len(chunk),
                    type(batch_exc).__name__,
                )
                _apply_pg_timeouts(session)
                for mid in chunk:
                    try:
                        res = session.execute(
                            delete(matters_t).where(
                                matters_t.c.company_id == company_id,
                                matters_t.c.id == mid,
                            )
                        )
                        session.commit()
                        matters_deleted += int(res.rowcount or 0)
                        _apply_pg_timeouts(session)
                    except DBAPIError as row_exc:
                        session.rollback()
                        matters_skipped_blocked += 1
                        logger.warning(
                            "qa_cleanup_matter_skipped slug=%s company_id=%s err=%s",
                            slug,
                            company_id,
                            type(row_exc).__name__,
                        )
                        _apply_pg_timeouts(session)
        deleted_counts["matters"] = matters_deleted
        if matters_skipped_blocked:
            deleted_counts["matters_skipped_blocked"] = matters_skipped_blocked
    else:
        deleted_counts["matters"] = 0

    session.commit()
    logger.info(
        "qa_cleanup_phase=db_cleaned slug=%s company_id=%s matters_deleted=%s "
        "attachments_deleted=%s skipped_blocked=%s",
        slug,
        company_id,
        deleted_counts.get("matters", 0),
        deleted_counts.get("matter_attachments", 0),
        matters_skipped_blocked,
    )

    # 13. Purge retained retired private-index payloads & refresh clean zero-cost
    # active private generation if the tenant had an active generation.
    private_index_summary: dict[str, Any] = {}
    try:
        from caseops_api.db.models import PrivateIndexGeneration
        from caseops_api.services.private_retrieval_jobs import (
            purge_retained_private_payloads,
            rebuild_private_index,
        )

        has_active_gen = (
            session.scalar(
                select(PrivateIndexGeneration.id)
                .where(
                    PrivateIndexGeneration.company_id == company_id,
                    PrivateIndexGeneration.state == "active",
                )
                .limit(1)
            )
            is not None
        )
        if has_active_gen:
            rebuilt = rebuild_private_index(
                session,
                company_id=company_id,
                provider=None,
                activate=True,
            )
            session.commit()
            private_index_summary["rebuilt_projection_count"] = rebuilt.projection_count
        purged = purge_retained_private_payloads(session, company_id=company_id)
        session.commit()
        private_index_summary["purged_retained_payloads"] = purged.purged_count
    except Exception as exc:  # noqa: BLE001
        session.rollback()
        private_index_summary["warning"] = type(exc).__name__
        logger.warning(
            "Private index hygiene skipped for company=%s (%s)", company_id, type(exc).__name__
        )

    # Release DB connection BEFORE potentially long GCS network I/O so Cloud SQL
    # never drops an idle socket underneath an open transaction/session.
    session.close()

    # 14. Hard-delete collected storage objects concurrently AFTER DB commit.
    storage_deleted, storage_errors = _delete_storage_objects_batch(
        company_id, unique_storage_keys
    )
    orphan_deleted = 0
    orphan_errors = 0
    if purge_orphan_gcs_blobs:
        orphan_deleted, orphan_errors = _delete_orphan_storage_blobs(
            company_id,
            retained_storage_keys=retained_storage_keys,
        )
    logger.info(
        "qa_cleanup_phase=storage_cleaned slug=%s company_id=%s objects_deleted=%s "
        "object_errors=%s orphan_deleted=%s orphan_errors=%s",
        slug,
        company_id,
        storage_deleted,
        storage_errors,
        orphan_deleted,
        orphan_errors,
    )

    # 15. Verify post-cleanup counts on a fresh DB connection.
    with get_session_factory()() as verify_session:
        remaining_matter_ids = [
            str(mid)
            for mid in verify_session.scalars(
                select(matters_t.c.id).where(matters_t.c.company_id == company_id)
            )
        ]
        remaining_attachments = 0
        if remaining_matter_ids:
            for chunk in _chunked(remaining_matter_ids):
                remaining_attachments += int(
                    verify_session.scalar(
                        select(func.count(ma_t.c.id)).where(ma_t.c.matter_id.in_(chunk))
                    )
                    or 0
                )
        after_counts = {
            "matters": len(remaining_matter_ids),
            "matter_attachments": remaining_attachments,
            "contracts": int(
                verify_session.scalar(
                    select(func.count(contracts_t.c.id)).where(
                        contracts_t.c.company_id == company_id
                    )
                )
                or 0
            ),
            "company_notices": int(
                verify_session.scalar(
                    select(func.count(notices_t.c.id)).where(notices_t.c.company_id == company_id)
                )
                or 0
            ),
            "billing_usage_events": int(
                verify_session.scalar(
                    select(func.count(usage_events_t.c.id)).where(
                        usage_events_t.c.company_id == company_id
                    )
                )
                or 0
            ),
            "billing_usage_attributions": int(
                verify_session.scalar(
                    select(func.count(usage_attr_t.c.id)).where(
                        usage_attr_t.c.company_id == company_id
                    )
                )
                or 0
            ),
            "billing_usage_cost_minor": int(
                verify_session.scalar(
                    select(
                        func.coalesce(func.sum(usage_attr_t.c.estimated_internal_cost_minor), 0)
                    ).where(usage_attr_t.c.company_id == company_id)
                )
                or 0
            ),
            "billing_profit_rollups": int(
                verify_session.scalar(
                    select(func.count(profit_rollups_t.c.id)).where(
                        profit_rollups_t.c.company_id == company_id
                    )
                )
                or 0
            ),
            "model_runs": int(
                verify_session.scalar(
                    select(func.count(model_runs_t.c.id)).where(
                        model_runs_t.c.company_id == company_id
                    )
                )
                or 0
            ),
        }

    logger.info(
        "qa_cleanup_phase=after slug=%s company_id=%s matters=%s attachments=%s",
        slug,
        company_id,
        after_counts["matters"],
        after_counts["matter_attachments"],
    )

    return {
        "company_id": company_id,
        "slug": slug,
        "mode": "executed",
        "before": before_counts,
        "deleted": deleted_counts,
        "storage": {
            "objects_deleted": storage_deleted,
            "object_delete_errors": storage_errors,
            "orphan_gcs_blobs_deleted": orphan_deleted,
            "orphan_gcs_delete_errors": orphan_errors,
        },
        "private_index": private_index_summary,
        "after": after_counts,
    }


def main(argv: Sequence[str] | None = None) -> int:
    configure_logging()
    parser = argparse.ArgumentParser(
        description=(
            "Hard-delete accumulated documents, synthetic records, and AI expense rows "
            "exclusively for allowlisted automated QA bot workspaces."
        )
    )
    parser.add_argument(
        "--slug",
        action="append",
        dest="slugs",
        help="Target QA bot company slug (must be in allowlist: caseops-qa, caseops-ip-qa).",
    )
    parser.add_argument(
        "--company-id",
        action="append",
        dest="company_ids",
        help="Target QA bot company ID (resolved slug must still be in allowlist).",
    )
    parser.add_argument(
        "--execute",
        action="store_true",
        help="Execute deletions (default is dry-run). Requires --confirm-qa-hard-delete.",
    )
    parser.add_argument(
        "--confirm-qa-hard-delete",
        action="store_true",
        help="Explicit second confirmation required alongside --execute.",
    )
    parser.add_argument(
        "--skip-orphan-gcs-sweep",
        action="store_true",
        help="Skip GCS prefix sweep for unreferenced orphan blobs.",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)

    if args.execute and not args.confirm_qa_hard_delete:
        print(
            json.dumps(
                {
                    "status": "error",
                    "error": "Refusing --execute without --confirm-qa-hard-delete.",
                },
                sort_keys=True,
            ),
            file=sys.stderr,
        )
        return 2

    started_at = datetime.now(UTC)
    with get_session_factory()() as resolve_session:
        try:
            companies = _resolve_target_companies(
                resolve_session,
                slugs=args.slugs,
                company_ids=args.company_ids,
            )
        except ValueError as exc:
            print(
                json.dumps({"status": "error", "error": str(exc)}, sort_keys=True),
                file=sys.stderr,
            )
            return 2
        # Process caseops-qa first, then caseops-ip-qa, using a fresh DB session per company.
        target_ids = [
            company.id
            for company in sorted(
                companies,
                key=lambda c: (0 if (c.slug or "").strip().lower() == "caseops-qa" else 1, c.slug),
            )
        ]

    results: list[dict[str, Any]] = []
    for target_id in target_ids:
        with get_session_factory()() as company_session:
            company = company_session.get(Company, target_id)
            if company is None:
                continue
            results.append(
                cleanup_qa_bot_company(
                    company_session,
                    company,
                    execute=bool(args.execute and args.confirm_qa_hard_delete),
                    purge_orphan_gcs_blobs=not args.skip_orphan_gcs_sweep,
                )
            )

    payload = {
        "status": "ok",
        "mode": "executed" if args.execute else "dry_run",
        "started_at": started_at.isoformat(),
        "completed_at": datetime.now(UTC).isoformat(),
        "companies": results,
    }
    print("CASEOPS_QA_BOT_CLEANUP " + json.dumps(payload, sort_keys=True))
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
