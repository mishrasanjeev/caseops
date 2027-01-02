"""Fail-closed synthetic E2E leftover cleanup for the ``test-legal`` QA workspace.

Unlike ``cleanup_qa_bot_data.py`` (which performs full hard-delete wipes on the
machine-owned ``caseops-qa`` and ``caseops-ip-qa`` bot tenants), this script is
strictly scoped to ``test-legal`` (``Test Legal LLP``) and ONLY removes provably
synthetic, timestamped E2E test leftovers that accumulated across repeated
``prod-verify.yml`` runs while 100% preserving:

- Tenant identity, users, memberships, teams, roles, branding, billing
  subscriptions/accounts/profiles/rates, and ``billing_manual_invoices``
  (including ``INVR-2026-028`` and ``INVR-2026-068``).
- Every pinned ``prod-verify.yml`` UUID (Batch3 QA client/matters/drafts,
  Batch5 reported draft & contract, and any matter holding pinned invoices or
  smoke-fixture bookmarks).
- Every real (non-synthetic) matter, IP docket (e.g. ``4009154`` / ``PINE LABS``),
  contract, notice, client, and active/non-disposed operational matter.

What is cleaned on ``test-legal`` when BOTH ``--execute`` and
``--confirm-test-legal-synthetic-purge`` are passed:
1. Synthetic timestamped IP dockets matching ``^IP18 \\d{8}-\\d{6}-[a-f0-9]+ ``
   or ``^PINE LABS foreign filing \\d{8}-\\d{6}-[a-z0-9]+$`` (skipping any docket
   holding immutable opposition/cost/filing/patent/specialist evidence) plus
   synthetic ``ip18-*.csv`` import jobs.
2. Disposed synthetic E2E matters (``status == 'disposed'`` AND
   ``is_active IS FALSE`` AND matching the allowlisted synthetic E2E
   ``matter_code`` prefix regex, excluding all pinned/referenced matters) plus
   their ``matter_attachments`` (and GCS objects), renditions, drafts,
   recommendations, and compliance extraction runs.
3. Synthetic E2E ``company_notices`` (``^N1008-[a-z0-9-]+ `` or
   ``^Nov27 (sent recovery|received demand) ``) plus their GCS objects.
4. Synthetic E2E ``contracts`` matching strict synthetic code patterns
   (``^IDX-[a-f0-9]{8}$``, ``^CAI-[a-f0-9]{8}$``,
   ``^B8(?:PB|C)-\\d{8}-\\d{6}-[a-f0-9]+$``,
   ``^B6CT-\\d{8}-\\d{6}-\\d+$``), excluding pinned contracts, plus their
   contract attachments and GCS objects.
5. Synthetic unreferenced E2E ``clients`` matching strict synthetic patterns
   (``^Nov27 KYC ``, ``^Archived U5 ``,
   ``^Billing Notify Client \\d{8}-\\d{6}-[a-f0-9]+$``,
   ``^QA Audit Client [a-z0-9]{6,}$``,
   ``^Deccan Thermal Systems \\d{8}-\\d{6}-\\d+$``,
   ``^Sahyadri Packaging \\d{8}-\\d{6}-\\d+$``) that have zero links to
   preserved matters, communications, shared spaces, or IP records, plus their
   KYC attachment GCS objects.
6. Completed/failed stale ``ai_async_jobs``, ``audit_export_jobs``, and
   ``ip_portfolio_export_jobs`` older than 24 hours.
"""

from __future__ import annotations

import argparse
import json
import logging
import re
import sys
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from caseops_api.core.observability import configure_logging
from caseops_api.db.models import Company
from caseops_api.db.session import get_session_factory
from caseops_api.scripts.cleanup_qa_bot_data import (
    _apply_pg_timeouts,
    _chunked,
    _commit_step,
    _delete_storage_objects_batch,
    _null_matter_refs,
    _table,
)

logger = logging.getLogger("caseops_api.scripts.cleanup_test_legal_synthetic_data")

# Hardcoded immutable allowlist: ONLY test-legal may ever be cleaned by this script.
ALLOWED_TEST_LEGAL_SLUGS: frozenset[str] = frozenset({"test-legal"})

# Hardcoded pinned prod-verify.yml UUIDs & invoice numbers that must NEVER be deleted.
PINNED_MATTER_IDS: frozenset[str] = frozenset(
    {
        "1795e96a-ee86-472c-b132-a605a964454f",  # Batch3 finalized draft matter
        "8c1f9af3-4ab5-4e79-8444-365512f79218",  # Batch3 mutable draft matter
        "b361c53c-22f0-4223-91a7-40809166b65c",  # Batch3 QA matter
        "7771c86f-a6d6-442f-a675-4be40622dc05",  # Batch5 reported draft matter
        "142d194a-2484-4d8c-b42b-1ff788e5d459",  # Reported counsel matter
        "43352e31-164e-4f7f-8082-d595c0c866cd",  # Reported next-action matter
        "87bd479f-78f7-4165-81e4-1d791fb98bf8",  # Reported hearings matter
        "56264441-dd0d-48e6-9c57-691892c63912",  # Reported invoice/documents matter
        "40ca1c24-2bef-4503-abc5-6a4042dc76db",  # Reported OCR tables matter
        "9fcf975a-3dbc-482d-9d4a-8f196916bcc4",  # Reported operational matter
    }
)
PINNED_IP_DOCKET_IDS: frozenset[str] = frozenset(
    {
        "2cc78d06-8fc5-535b-b21f-75da52914233",  # Reported Batch4/governance IP docket
    }
)
PINNED_DRAFT_IDS: frozenset[str] = frozenset(
    {
        "622b0404-20ff-426f-a17b-16983c9e4f47",
        "ecfe83d6-08db-4a40-996a-bfe5572eff63",
        "3e81e0ec-e193-4be1-9f3f-b5fee1dcb4f5",
    }
)
PINNED_CLIENT_IDS: frozenset[str] = frozenset(
    {
        "14ca8735-1942-47ea-90a6-95b115a6a7da",  # Batch3 QA client
    }
)
PINNED_CONTRACT_IDS: frozenset[str] = frozenset(
    {
        "a8220330-c668-4d51-b245-3468cd259cde",  # Batch5 reported contract
    }
)
PINNED_INVOICE_NUMBERS: frozenset[str] = frozenset({"INVR-2026-028", "INVR-2026-068"})

# Strict allowlisted synthetic E2E regexes — never match human/real workspace records.
SYNTHETIC_IP_DOCKET_TITLE_RE = re.compile(
    r"^(?:"
    r"IP18 \d{8}-\d{6}-[a-f0-9]+ [^\r\n]*|"
    r"IP13 batch \d{8}-\d{6}-[a-f0-9]+ \d+|"
    r"IP source \d{8}-\d{6}-[a-f0-9]+(?: optional)?|"
    r"Synthetic IP1[57] [^\r\n]* \d{8}-\d{6}-[a-f0-9]+|"
    r"PINE LABS foreign filing \d{8}-\d{6}-[a-z0-9]+"
    r")$"
)
SYNTHETIC_IP_IMPORT_FILENAME_RE = re.compile(
    r"^ip1[378](?:-[a-z0-9]+)*-\d{8}-\d{6}-[a-f0-9]+\.(?:csv|xlsx)$"
)
SYNTHETIC_DISPOSED_MATTER_CODE_RE = re.compile(
    r"^(?:QA|NOV27|N27S|N27R|OCR27|QAE001|B5|B5R|COMMS|CAL13|N1008|BUGS6|BUG003|ADJ|ML|B8M|B6)-"
)
SYNTHETIC_NOTICE_SUBJECT_RE = re.compile(
    r"^(?:N1008-[a-z0-9-]+ |Nov27 (?:sent recovery|received demand) )"
)
SYNTHETIC_CONTRACT_CODE_RE = re.compile(
    r"^(?:IDX-[a-f0-9]{8}|CAI-[a-f0-9]{8}|B8(?:PB|C)-\d{8}-\d{6}-[a-f0-9]+|B6CT-\d{8}-\d{6}-\d+)$"
)
SYNTHETIC_CLIENT_NAME_RE = re.compile(
    r"^(?:"
    r"Nov27 KYC [^\r\n]*|"
    r"Archived U5 [^\r\n]*|"
    r"Billing Notify Client \d{8}-\d{6}-[a-f0-9]+|"
    r"QA Audit Client [a-z0-9]{6,}|"
    r"Deccan Thermal Systems \d{8}-\d{6}-\d+|"
    r"Sahyadri Packaging \d{8}-\d{6}-\d+"
    r")$"
)

_IP_DOCKET_BATCH_SIZE = 250
_MATTER_BATCH_SIZE = 25
_CONTRACT_BATCH_SIZE = 50
_NOTICE_BATCH_SIZE = 100
_CLIENT_BATCH_SIZE = 100


def _resolve_test_legal_company(
    session: Session,
    *,
    slug: str | None,
    company_id: str | None,
) -> Company:
    requested_slug = (slug or "").strip().lower()
    requested_id = (company_id or "").strip()

    if requested_slug and requested_slug not in ALLOWED_TEST_LEGAL_SLUGS:
        raise ValueError(
            f"Refusing to clean company slug {requested_slug!r}. "
            f"Only {sorted(ALLOWED_TEST_LEGAL_SLUGS)} is permitted."
        )

    company: Company | None = None
    if requested_id:
        company = session.get(Company, requested_id)
        if company is None:
            raise ValueError(f"Company ID {requested_id!r} was not found.")
    else:
        company = session.scalar(
            select(Company).where(func.lower(Company.slug) == "test-legal")
        )
        if company is None:
            raise ValueError("Company with slug 'test-legal' was not found.")

    resolved_slug = (company.slug or "").strip().lower()
    if resolved_slug not in ALLOWED_TEST_LEGAL_SLUGS:
        raise ValueError(
            f"Refusing to clean company {company.id!r} (slug={resolved_slug!r}). "
            f"Only {sorted(ALLOWED_TEST_LEGAL_SLUGS)} is permitted."
        )
    if requested_slug and resolved_slug != requested_slug:
        raise ValueError("Requested slug does not match resolved company slug.")
    return company


def _collect_synthetic_ip_docket_ids(session: Session, company_id: str) -> list[str]:
    """Return synthetic E2E IP docket IDs safe to hard-delete (zero immutable children)."""
    dockets_t = _table("ip_docket_records")
    candidates: list[str] = []
    for docket_id, title, primary_identifier in session.execute(
        select(dockets_t.c.id, dockets_t.c.title, dockets_t.c.primary_identifier).where(
            dockets_t.c.company_id == company_id
        )
    ):
        docket_id_str = str(docket_id)
        if docket_id_str in PINNED_IP_DOCKET_IDS:
            continue
        title_str = str(title or "")
        # Never touch any docket with the real 4009154 identifier.
        if str(primary_identifier or "").strip() == "4009154":
            continue
        if SYNTHETIC_IP_DOCKET_TITLE_RE.match(title_str):
            candidates.append(docket_id_str)

    if not candidates:
        return []

    blocked: set[str] = set()
    # Skip any docket with immutable/RESTRICT evidence rows.
    for tbl_name, col_name in (
        ("access_review_campaigns", "ip_docket_id"),
        ("ip_cost_items", "docket_id"),
        ("ip_deadline_incidents", "docket_id"),
        ("ip_filing_transactions", "docket_id"),
        ("ip_filing_transaction_corrections", "docket_id"),
        ("ip_official_search_imports", "linked_docket_id"),
        ("ip_patent_applications", "docket_id"),
        ("ip_patent_families", "docket_id"),
        ("ip_specialist_records", "docket_id"),
    ):
        tbl = _table(tbl_name)
        for chunk in _chunked(candidates):
            for did in session.scalars(
                select(tbl.c[col_name]).where(
                    tbl.c.company_id == company_id,
                    tbl.c[col_name].in_(chunk),
                )
            ):
                if did:
                    blocked.add(str(did))

    # Skip any docket that has an append-only opposition event.
    events_t = _table("ip_docket_events")
    for chunk in _chunked(candidates):
        for did, payload in session.execute(
            select(events_t.c.docket_id, events_t.c.payload_json).where(
                events_t.c.company_id == company_id,
                events_t.c.docket_id.in_(chunk),
            )
        ):
            if isinstance(payload, dict) and (
                payload.get("opposition_stage_transition") is True
                or payload.get("opposition_profile_revision") is True
            ):
                blocked.add(str(did))

    return [did for did in candidates if did not in blocked]


def _collect_deletable_synthetic_matter_ids(
    session: Session,
    company_id: str,
    *,
    synthetic_docket_ids: set[str],
) -> list[str]:
    """Return disposed synthetic E2E matters strictly excluding all pinned/referenced records."""
    matters_t = _table("matters")
    drafts_t = _table("drafts")
    invoices_t = _table("matter_invoices")
    mca_t = _table("matter_client_assignments")
    bookmarks_t = _table("tracked_case_bookmarks")
    tracked_t = _table("tracked_cases")

    preserved: set[str] = set(PINNED_MATTER_IDS)

    # Preserve matters holding any pinned draft or pinned invoice number.
    for mid in session.scalars(
        select(drafts_t.c.matter_id).where(
            drafts_t.c.company_id == company_id,
            drafts_t.c.id.in_(sorted(PINNED_DRAFT_IDS)),
            drafts_t.c.matter_id.is_not(None),
        )
    ):
        if mid:
            preserved.add(str(mid))

    for mid in session.scalars(
        select(invoices_t.c.matter_id).where(
            invoices_t.c.company_id == company_id,
            invoices_t.c.invoice_number.in_(sorted(PINNED_INVOICE_NUMBERS)),
            invoices_t.c.matter_id.is_not(None),
        )
    ):
        if mid:
            preserved.add(str(mid))

    # Preserve matters linked to any pinned client.
    for mid in session.scalars(
        select(mca_t.c.matter_id).where(
            mca_t.c.client_id.in_(sorted(PINNED_CLIENT_IDS)),
            mca_t.c.matter_id.is_not(None),
        )
    ):
        if mid:
            preserved.add(str(mid))

    # Preserve matters linked to smoke-fixture bookmarks.
    for m_id, meta in session.execute(
        select(bookmarks_t.c.matter_id, tracked_t.c.metadata_json)
        .join(tracked_t, tracked_t.c.id == bookmarks_t.c.tracked_case_id)
        .where(bookmarks_t.c.company_id == company_id, bookmarks_t.c.matter_id.is_not(None))
    ):
        if isinstance(meta, dict) and meta.get("release_smoke_fixture") is True and m_id:
            preserved.add(str(m_id))

    # Preserve matters referenced by RESTRICT tables or non-synthetic IP dockets.
    for tbl_name in ("access_review_campaigns", "ip_cost_items"):
        tbl = _table(tbl_name)
        for mid in session.scalars(
            select(tbl.c.matter_id).where(
                tbl.c.company_id == company_id,
                tbl.c.matter_id.is_not(None),
            )
        ):
            if mid:
                preserved.add(str(mid))

    dockets_t = _table("ip_docket_records")
    for did, mid in session.execute(
        select(dockets_t.c.id, dockets_t.c.matter_id).where(
            dockets_t.c.company_id == company_id,
            dockets_t.c.matter_id.is_not(None),
        )
    ):
        if str(did) not in synthetic_docket_ids and mid:
            preserved.add(str(mid))

    links_t = _table("ip_matter_links")
    for did, mid in session.execute(
        select(links_t.c.docket_id, links_t.c.matter_id).where(
            links_t.c.company_id == company_id,
            links_t.c.matter_id.is_not(None),
        )
    ):
        if str(did) not in synthetic_docket_ids and mid:
            preserved.add(str(mid))

    # Preserve matters linked to contracts that will NOT be deleted.
    contracts_t = _table("contracts")
    for cid, code, mid in session.execute(
        select(contracts_t.c.id, contracts_t.c.contract_code, contracts_t.c.linked_matter_id).where(
            contracts_t.c.company_id == company_id,
            contracts_t.c.linked_matter_id.is_not(None),
        )
    ):
        is_synth_contract = (
            str(cid) not in PINNED_CONTRACT_IDS
            and bool(SYNTHETIC_CONTRACT_CODE_RE.match(str(code or "")))
        )
        if not is_synth_contract and mid:
            preserved.add(str(mid))

    # Transitive RESTRICT child references from IP tables.
    md_t = _table("matter_deadlines")
    for ip_dl_tbl_name, fk_col in (
        ("ip_deadline_coverages", "matter_deadline_id"),
        ("ip_deadline_incidents", "matter_deadline_id"),
        ("ip_deadline_incidents", "correction_deadline_id"),
        ("ip_related_right_obligations", "matter_deadline_id"),
        ("ip_deadlines", "matter_deadline_id"),
    ):
        ref_t = _table(ip_dl_tbl_name)
        for mid in session.scalars(
            select(md_t.c.matter_id)
            .join(ref_t, ref_t.c[fk_col] == md_t.c.id)
            .where(ref_t.c.company_id == company_id, md_t.c.matter_id.is_not(None))
        ):
            if mid:
                preserved.add(str(mid))

    deletable: list[str] = []
    for mid, code, m_status, is_active in session.execute(
        select(
            matters_t.c.id,
            matters_t.c.matter_code,
            matters_t.c.status,
            matters_t.c.is_active,
        ).where(matters_t.c.company_id == company_id)
    ):
        mid_str = str(mid)
        if mid_str in preserved:
            continue
        if str(m_status or "") != "disposed" or bool(is_active):
            continue
        if SYNTHETIC_DISPOSED_MATTER_CODE_RE.match(str(code or "")):
            deletable.append(mid_str)

    return deletable


def _delete_synthetic_ip_dockets(
    session: Session,
    company_id: str,
    docket_ids: Sequence[str],
) -> tuple[int, int]:
    """Hard-delete synthetic IP dockets in FK-safe batches; returns (deleted, skipped)."""
    if not docket_ids:
        return 0, 0

    dockets_t = _table("ip_docket_records")
    ren_occ_t = _table("ip_portfolio_renewal_occurrences")
    ren_ser_t = _table("ip_portfolio_renewal_series")
    doc_links_t = _table("ip_document_links")
    ppt_t = _table("portal_publication_targets")
    ndi_t = _table("notification_delivery_intents")
    model_runs_t = _table("model_runs")
    audit_t = _table("audit_events")
    import_rows_t = _table("ip_import_rows")

    def _purge_subset(subset: list[str]) -> int:
        # 1. Clear RESTRICT renewal series & occurrences for these synthetic dockets.
        series_ids = [
            str(sid)
            for sid in session.scalars(
                select(ren_ser_t.c.id).where(
                    ren_ser_t.c.company_id == company_id,
                    ren_ser_t.c.docket_id.in_(subset),
                )
            )
        ]
        if series_ids:
            for s_chunk in _chunked(series_ids):
                session.execute(
                    delete(ren_occ_t).where(
                        ren_occ_t.c.company_id == company_id,
                        ren_occ_t.c.series_id.in_(s_chunk),
                    )
                )
                session.execute(
                    delete(ren_ser_t).where(
                        ren_ser_t.c.company_id == company_id,
                        ren_ser_t.c.id.in_(s_chunk),
                    )
                )
        # 2. Clear other RESTRICT / NO ACTION children scoped strictly to these dockets.
        session.execute(
            delete(doc_links_t).where(
                doc_links_t.c.company_id == company_id,
                doc_links_t.c.docket_id.in_(subset),
            )
        )
        session.execute(
            delete(ppt_t).where(
                ppt_t.c.company_id == company_id,
                ppt_t.c.ip_docket_record_id.in_(subset),
            )
        )
        session.execute(
            delete(ndi_t).where(
                ndi_t.c.company_id == company_id,
                ndi_t.c.ip_docket_id.in_(subset),
            )
        )
        session.execute(
            delete(model_runs_t).where(
                model_runs_t.c.company_id == company_id,
                model_runs_t.c.ip_docket_id.in_(subset),
            )
        )
        session.execute(
            update(audit_t)
            .where(audit_t.c.company_id == company_id, audit_t.c.ip_docket_id.in_(subset))
            .values(ip_docket_id=None)
        )
        session.execute(
            update(import_rows_t)
            .where(
                import_rows_t.c.company_id == company_id,
                import_rows_t.c.created_docket_id.in_(subset),
            )
            .values(created_docket_id=None)
        )
        session.execute(
            update(import_rows_t)
            .where(
                import_rows_t.c.company_id == company_id,
                import_rows_t.c.reconciled_target_docket_id.in_(subset),
            )
            .values(reconciled_target_docket_id=None)
        )
        session.execute(
            update(dockets_t)
            .where(
                dockets_t.c.company_id == company_id,
                dockets_t.c.successor_docket_id.in_(subset),
            )
            .values(successor_docket_id=None)
        )
        res = session.execute(
            delete(dockets_t).where(
                dockets_t.c.company_id == company_id,
                dockets_t.c.id.in_(subset),
            )
        )
        _commit_step(session)
        return int(res.rowcount or 0)

    deleted = 0
    skipped = 0
    for chunk in _chunked(docket_ids, size=_IP_DOCKET_BATCH_SIZE):
        try:
            deleted += _purge_subset(chunk)
        except DBAPIError:
            session.rollback()
            _apply_pg_timeouts(session)
            for single_id in chunk:
                try:
                    deleted += _purge_subset([single_id])
                except DBAPIError:
                    session.rollback()
                    _apply_pg_timeouts(session)
                    skipped += 1
    return deleted, skipped


def cleanup_test_legal_synthetic(
    session: Session,
    company: Company,
    *,
    execute: bool = False,
) -> dict[str, Any]:
    """Inspect or remove strictly allowlisted synthetic E2E leftovers on ``test-legal``."""
    slug = (company.slug or "").strip().lower()
    if slug not in ALLOWED_TEST_LEGAL_SLUGS:
        raise ValueError(f"Refusing to clean non-test-legal company slug {slug!r}.")

    company_id = company.id
    dockets_t = _table("ip_docket_records")
    import_jobs_t = _table("bulk_import_jobs")
    matters_t = _table("matters")
    ma_t = _table("matter_attachments")
    mar_t = _table("matter_attachment_renditions")
    notices_t = _table("company_notices")
    notice_matter_links_t = _table("company_notice_matter_links")
    notice_ip_links_t = _table("company_notice_ip_links")
    contracts_t = _table("contracts")
    ca_t = _table("contract_attachments")
    clients_t = _table("clients")
    kyc_t = _table("client_kyc_documents")
    async_jobs_t = _table("ai_async_jobs")
    audit_exports_t = _table("audit_export_jobs")
    ip_exports_t = _table("ip_portfolio_export_jobs")
    drafts_t = _table("drafts")
    recs_t = _table("recommendations")
    strategy_t = _table("matter_strategy_entries")
    comp_runs_t = _table("matter_compliance_extraction_runs")
    doc_jobs_t = _table("document_processing_jobs")

    synthetic_docket_ids = _collect_synthetic_ip_docket_ids(session, company_id)
    synthetic_docket_set = set(synthetic_docket_ids)

    synthetic_import_job_ids = [
        str(jid)
        for jid, fname in session.execute(
            select(import_jobs_t.c.id, import_jobs_t.c.filename).where(
                import_jobs_t.c.company_id == company_id,
                import_jobs_t.c.domain.like("ip%"),
            )
        )
        if SYNTHETIC_IP_IMPORT_FILENAME_RE.match(str(fname or ""))
    ]

    synthetic_matter_ids = _collect_deletable_synthetic_matter_ids(
        session,
        company_id,
        synthetic_docket_ids=synthetic_docket_set,
    )
    synthetic_matter_set = set(synthetic_matter_ids)

    synthetic_notice_rows = [
        (str(nid), skey)
        for nid, subj, skey in session.execute(
            select(notices_t.c.id, notices_t.c.subject, notices_t.c.storage_key).where(
                notices_t.c.company_id == company_id
            )
        )
        if SYNTHETIC_NOTICE_SUBJECT_RE.match(str(subj or ""))
    ]
    synthetic_notice_ids = [nid for nid, _ in synthetic_notice_rows]

    synthetic_contract_ids = [
        str(cid)
        for cid, code in session.execute(
            select(contracts_t.c.id, contracts_t.c.contract_code).where(
                contracts_t.c.company_id == company_id
            )
        )
        if str(cid) not in PINNED_CONTRACT_IDS
        and SYNTHETIC_CONTRACT_CODE_RE.match(str(code or ""))
    ]

    # Candidate synthetic clients: match strict regex, not pinned, and have zero
    # links to non-deleted matters / communications / shared spaces / IP records.
    candidate_client_ids = [
        str(cid)
        for cid, name in session.execute(
            select(clients_t.c.id, clients_t.c.name).where(clients_t.c.company_id == company_id)
        )
        if str(cid) not in PINNED_CLIENT_IDS and SYNTHETIC_CLIENT_NAME_RE.match(str(name or ""))
    ]
    blocked_clients: set[str] = set()
    if candidate_client_ids:
        mca_t = _table("matter_client_assignments")
        for chunk in _chunked(candidate_client_ids):
            for cid, mid in session.execute(
                select(mca_t.c.client_id, mca_t.c.matter_id).where(mca_t.c.client_id.in_(chunk))
            ):
                if mid and str(mid) not in synthetic_matter_set:
                    blocked_clients.add(str(cid))
        for tbl_name, col_name in (
            ("communications", "client_id"),
            ("shared_client_spaces", "client_id"),
            ("ip_patent_families", "client_id"),
            ("ip_patent_family_versions", "client_id"),
            ("ip_specialist_records", "client_id"),
        ):
            tbl = _table(tbl_name)
            for chunk in _chunked(candidate_client_ids):
                for cid in session.scalars(
                    select(tbl.c[col_name]).where(
                        tbl.c.company_id == company_id,
                        tbl.c[col_name].in_(chunk),
                    )
                ):
                    if cid:
                        blocked_clients.add(str(cid))
        parties_t = _table("ip_parties_and_roles")
        for chunk in _chunked(candidate_client_ids):
            for cid, did in session.execute(
                select(parties_t.c.client_id, parties_t.c.docket_id).where(
                    parties_t.c.company_id == company_id,
                    parties_t.c.client_id.in_(chunk),
                )
            ):
                if did and str(did) not in synthetic_docket_set:
                    blocked_clients.add(str(cid))
    synthetic_client_ids = [cid for cid in candidate_client_ids if cid not in blocked_clients]

    stale_cutoff = datetime.now(UTC) - timedelta(hours=24)
    stale_async_jobs = int(
        session.scalar(
            select(func.count(async_jobs_t.c.id)).where(
                async_jobs_t.c.company_id == company_id,
                async_jobs_t.c.status.in_(("completed", "failed", "cancelled")),
                async_jobs_t.c.created_at < stale_cutoff,
            )
        )
        or 0
    )

    # Collect storage keys owned ONLY by the synthetic targets being deleted.
    storage_keys_to_delete: list[str] = []
    synthetic_attachment_ids: list[str] = []
    if synthetic_matter_ids:
        for chunk in _chunked(synthetic_matter_ids):
            for att_id, s_key in session.execute(
                select(ma_t.c.id, ma_t.c.storage_key).where(ma_t.c.matter_id.in_(chunk))
            ):
                synthetic_attachment_ids.append(str(att_id))
                if s_key and not str(s_key).startswith("synthetic-qa/"):
                    storage_keys_to_delete.append(str(s_key))
        if synthetic_attachment_ids:
            for chunk in _chunked(synthetic_attachment_ids):
                for out_key in session.scalars(
                    select(mar_t.c.output_storage_key).where(
                        mar_t.c.company_id == company_id,
                        mar_t.c.attachment_id.in_(chunk),
                        mar_t.c.output_storage_key.is_not(None),
                    )
                ):
                    if out_key:
                        storage_keys_to_delete.append(str(out_key))
    for _, skey in synthetic_notice_rows:
        if skey and not str(skey).startswith("synthetic-qa/"):
            storage_keys_to_delete.append(str(skey))
    if synthetic_contract_ids:
        for chunk in _chunked(synthetic_contract_ids):
            for ca_key in session.scalars(
                select(ca_t.c.storage_key).where(ca_t.c.contract_id.in_(chunk))
            ):
                if ca_key and not str(ca_key).startswith("synthetic-qa/"):
                    storage_keys_to_delete.append(str(ca_key))
    if synthetic_client_ids:
        for chunk in _chunked(synthetic_client_ids):
            for kyc_key in session.scalars(
                select(kyc_t.c.storage_key).where(
                    kyc_t.c.company_id == company_id,
                    kyc_t.c.client_id.in_(chunk),
                    kyc_t.c.storage_key.is_not(None),
                )
            ):
                if kyc_key and not str(kyc_key).startswith("synthetic-qa/"):
                    storage_keys_to_delete.append(str(kyc_key))

    stale_export_keys: list[str] = []
    for exp_t in (audit_exports_t, ip_exports_t):
        for skey in session.scalars(
            select(exp_t.c.storage_key).where(
                exp_t.c.company_id == company_id,
                exp_t.c.created_at < stale_cutoff,
                exp_t.c.storage_key.is_not(None),
            )
        ):
            if skey and not str(skey).startswith("synthetic-qa/"):
                stale_export_keys.append(str(skey))
    storage_keys_to_delete.extend(stale_export_keys)
    unique_storage_keys = list(dict.fromkeys(storage_keys_to_delete))

    before_counts = {
        "ip_dockets_total": int(
            session.scalar(
                select(func.count(dockets_t.c.id)).where(dockets_t.c.company_id == company_id)
            )
            or 0
        ),
        "synthetic_ip_dockets_targeted": len(synthetic_docket_ids),
        "synthetic_ip_import_jobs_targeted": len(synthetic_import_job_ids),
        "matters_total": int(
            session.scalar(
                select(func.count(matters_t.c.id)).where(matters_t.c.company_id == company_id)
            )
            or 0
        ),
        "synthetic_disposed_matters_targeted": len(synthetic_matter_ids),
        "synthetic_matter_attachments_targeted": len(synthetic_attachment_ids),
        "notices_total": int(
            session.scalar(
                select(func.count(notices_t.c.id)).where(notices_t.c.company_id == company_id)
            )
            or 0
        ),
        "synthetic_notices_targeted": len(synthetic_notice_ids),
        "contracts_total": int(
            session.scalar(
                select(func.count(contracts_t.c.id)).where(contracts_t.c.company_id == company_id)
            )
            or 0
        ),
        "synthetic_contracts_targeted": len(synthetic_contract_ids),
        "clients_total": int(
            session.scalar(
                select(func.count(clients_t.c.id)).where(clients_t.c.company_id == company_id)
            )
            or 0
        ),
        "synthetic_clients_targeted": len(synthetic_client_ids),
        "stale_ai_async_jobs_targeted": stale_async_jobs,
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
        "test_legal_cleanup_phase=before company_id=%s ip_dockets=%s/%s matters=%s/%s "
        "notices=%s/%s contracts=%s/%s clients=%s/%s",
        company_id,
        before_counts["synthetic_ip_dockets_targeted"],
        before_counts["ip_dockets_total"],
        before_counts["synthetic_disposed_matters_targeted"],
        before_counts["matters_total"],
        before_counts["synthetic_notices_targeted"],
        before_counts["notices_total"],
        before_counts["synthetic_contracts_targeted"],
        before_counts["contracts_total"],
        before_counts["synthetic_clients_targeted"],
        before_counts["clients_total"],
    )

    _apply_pg_timeouts(session)
    deleted_counts: dict[str, int] = {}

    # 1. Synthetic IP dockets & synthetic ip18-*.csv import jobs.
    ip_del, ip_skip = _delete_synthetic_ip_dockets(session, company_id, synthetic_docket_ids)
    deleted_counts["synthetic_ip_dockets"] = ip_del
    deleted_counts["synthetic_ip_dockets_skipped"] = ip_skip

    import_jobs_del = 0
    if synthetic_import_job_ids:
        for chunk in _chunked(synthetic_import_job_ids, size=100):
            try:
                res = session.execute(
                    delete(import_jobs_t).where(
                        import_jobs_t.c.company_id == company_id,
                        import_jobs_t.c.id.in_(chunk),
                    )
                )
                import_jobs_del += int(res.rowcount or 0)
                _commit_step(session)
            except DBAPIError:
                session.rollback()
                _apply_pg_timeouts(session)
    deleted_counts["synthetic_ip_import_jobs"] = import_jobs_del

    # 2. Synthetic notices.
    notices_del = 0
    if synthetic_notice_ids:
        for chunk in _chunked(synthetic_notice_ids, size=_NOTICE_BATCH_SIZE):
            session.execute(
                delete(notice_matter_links_t).where(
                    notice_matter_links_t.c.company_id == company_id,
                    notice_matter_links_t.c.notice_id.in_(chunk),
                )
            )
            session.execute(
                delete(notice_ip_links_t).where(
                    notice_ip_links_t.c.company_id == company_id,
                    notice_ip_links_t.c.notice_id.in_(chunk),
                )
            )
            res = session.execute(
                delete(notices_t).where(
                    notices_t.c.company_id == company_id,
                    notices_t.c.id.in_(chunk),
                )
            )
            notices_del += int(res.rowcount or 0)
            _commit_step(session)
    deleted_counts["synthetic_notices"] = notices_del

    # 3. Synthetic contracts.
    contracts_del = 0
    if synthetic_contract_ids:
        for lu_tbl_name in ("legal_update_alerts", "legal_update_watchlists"):
            lu_tbl = _table(lu_tbl_name)
            for chunk in _chunked(synthetic_contract_ids, size=_CONTRACT_BATCH_SIZE):
                session.execute(
                    update(lu_tbl)
                    .where(lu_tbl.c.company_id == company_id, lu_tbl.c.contract_id.in_(chunk))
                    .values(contract_id=None)
                )
            _commit_step(session)
        for chunk in _chunked(synthetic_contract_ids, size=_CONTRACT_BATCH_SIZE):
            session.execute(
                update(ca_t)
                .where(ca_t.c.contract_id.in_(chunk))
                .values(parent_attachment_id=None)
            )
            session.execute(delete(ca_t).where(ca_t.c.contract_id.in_(chunk)))
            res = session.execute(
                delete(contracts_t).where(
                    contracts_t.c.company_id == company_id,
                    contracts_t.c.id.in_(chunk),
                )
            )
            contracts_del += int(res.rowcount or 0)
            _commit_step(session)
    deleted_counts["synthetic_contracts"] = contracts_del

    # 4. Disposed synthetic matters (with attachments, compliance runs, drafts, recs, FK nulls).
    matters_del = 0
    matters_skip = 0
    attachments_del = 0
    if synthetic_matter_ids:
        for chunk in _chunked(synthetic_matter_ids, size=_MATTER_BATCH_SIZE):
            session.execute(
                delete(comp_runs_t).where(
                    comp_runs_t.c.company_id == company_id,
                    comp_runs_t.c.matter_id.in_(chunk),
                )
            )
            _commit_step(session)

        if synthetic_attachment_ids:
            for chunk in _chunked(synthetic_attachment_ids, size=100):
                session.execute(
                    delete(doc_jobs_t).where(
                        doc_jobs_t.c.company_id == company_id,
                        doc_jobs_t.c.attachment_id.in_(chunk),
                    )
                )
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
                attachments_del += int(res.rowcount or 0)
                _commit_step(session)

        for chunk in _chunked(synthetic_matter_ids, size=_MATTER_BATCH_SIZE):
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
                session.execute(
                    delete(drafts_t).where(
                        drafts_t.c.company_id == company_id,
                        drafts_t.c.source_recommendation_id.in_(rec_ids),
                        drafts_t.c.id.not_in(sorted(PINNED_DRAFT_IDS)),
                    )
                )
            session.execute(
                delete(drafts_t).where(
                    drafts_t.c.company_id == company_id,
                    drafts_t.c.matter_id.in_(chunk),
                    drafts_t.c.id.not_in(sorted(PINNED_DRAFT_IDS)),
                )
            )
            session.execute(
                delete(recs_t).where(
                    recs_t.c.company_id == company_id, recs_t.c.matter_id.in_(chunk)
                )
            )
            session.execute(
                delete(notice_matter_links_t).where(
                    notice_matter_links_t.c.company_id == company_id,
                    notice_matter_links_t.c.matter_id.in_(chunk),
                )
            )
            for aux_tbl_name in (
                "email_calendar_candidates",
                "matter_compliance_items",
                "matter_proceeding_signals",
                "tracked_case_bookmarks",
                "workspace_alert_party_aliases",
                "workspace_alert_states",
                "matter_bulk_import_rows",
                "matter_intake_requests",
                "calendar_event_candidates",
                "drive_file_candidates",
                "inbound_email_events",
                "mailbox_attachment_candidates",
                "mailbox_message_imports",
                "tracked_case_bulk_import_items",
                "tracked_case_bulk_import_jobs",
                "agent_workflow_runs",
                "audio_transcript_records",
            ):
                aux_t = _table(aux_tbl_name)
                if "matter_id" in aux_t.c and "company_id" in aux_t.c:
                    session.execute(
                        delete(aux_t).where(
                            aux_t.c.company_id == company_id,
                            aux_t.c.matter_id.in_(chunk),
                        )
                    )
            _commit_step(session)

        hearings_t = _table("matter_hearings")
        ocl_t = _table("official_cause_list_entries")
        grants_t = _table("matter_portal_grants")
        ppt_t = _table("portal_publication_targets")
        for chunk in _chunked(synthetic_matter_ids, size=_MATTER_BATCH_SIZE):
            h_ids = [
                str(hid)
                for hid in session.scalars(
                    select(hearings_t.c.id).where(
                        hearings_t.c.company_id == company_id,
                        hearings_t.c.matter_id.in_(chunk),
                    )
                )
            ]
            if h_ids:
                session.execute(
                    update(ocl_t)
                    .where(ocl_t.c.company_id == company_id, ocl_t.c.hearing_id.in_(h_ids))
                    .values(hearing_id=None)
                )
            g_ids = [
                str(gid)
                for gid in session.scalars(
                    select(grants_t.c.id).where(
                        grants_t.c.company_id == company_id,
                        grants_t.c.matter_id.in_(chunk),
                    )
                )
            ]
            if g_ids:
                session.execute(
                    delete(ppt_t).where(
                        ppt_t.c.company_id == company_id,
                        ppt_t.c.portal_grant_id.in_(g_ids),
                    )
                )
            _commit_step(session)

        for ref_table in (
            "audit_events",
            "billing_wallet_ledger",
            "legal_update_alerts",
            "legal_update_watchlists",
            "official_cause_list_entries",
            "model_runs",
            "research_answers",
            "ai_async_jobs",
        ):
            _null_matter_refs(
                session,
                ref_table,
                company_id=company_id,
                matter_ids=synthetic_matter_ids,
            )

        for chunk in _chunked(synthetic_matter_ids, size=_MATTER_BATCH_SIZE):
            try:
                res = session.execute(
                    delete(matters_t).where(
                        matters_t.c.company_id == company_id,
                        matters_t.c.id.in_(chunk),
                    )
                )
                matters_del += int(res.rowcount or 0)
                _commit_step(session)
            except DBAPIError:
                session.rollback()
                _apply_pg_timeouts(session)
                for single_mid in chunk:
                    try:
                        res = session.execute(
                            delete(matters_t).where(
                                matters_t.c.company_id == company_id,
                                matters_t.c.id == single_mid,
                            )
                        )
                        matters_del += int(res.rowcount or 0)
                        _commit_step(session)
                    except DBAPIError:
                        session.rollback()
                        _apply_pg_timeouts(session)
                        matters_skip += 1
    deleted_counts["synthetic_disposed_matters"] = matters_del
    deleted_counts["synthetic_disposed_matters_skipped"] = matters_skip
    deleted_counts["synthetic_matter_attachments"] = attachments_del

    # 5. Synthetic unreferenced clients.
    clients_del = 0
    clients_skip = 0
    if synthetic_client_ids:
        for chunk in _chunked(synthetic_client_ids, size=_CLIENT_BATCH_SIZE):
            try:
                res = session.execute(
                    delete(clients_t).where(
                        clients_t.c.company_id == company_id,
                        clients_t.c.id.in_(chunk),
                    )
                )
                clients_del += int(res.rowcount or 0)
                _commit_step(session)
            except DBAPIError:
                session.rollback()
                _apply_pg_timeouts(session)
                for single_cid in chunk:
                    try:
                        res = session.execute(
                            delete(clients_t).where(
                                clients_t.c.company_id == company_id,
                                clients_t.c.id == single_cid,
                            )
                        )
                        clients_del += int(res.rowcount or 0)
                        _commit_step(session)
                    except DBAPIError:
                        session.rollback()
                        _apply_pg_timeouts(session)
                        clients_skip += 1
    deleted_counts["synthetic_clients"] = clients_del
    deleted_counts["synthetic_clients_skipped"] = clients_skip

    # 6. Stale completed/failed async AI jobs & export jobs older than 24 hours.
    deleted_counts["stale_ai_async_jobs"] = int(
        session.execute(
            delete(async_jobs_t).where(
                async_jobs_t.c.company_id == company_id,
                async_jobs_t.c.status.in_(("completed", "failed", "cancelled")),
                async_jobs_t.c.created_at < stale_cutoff,
            )
        ).rowcount
        or 0
    )
    deleted_counts["stale_audit_export_jobs"] = int(
        session.execute(
            delete(audit_exports_t).where(
                audit_exports_t.c.company_id == company_id,
                audit_exports_t.c.created_at < stale_cutoff,
            )
        ).rowcount
        or 0
    )
    deleted_counts["stale_ip_portfolio_export_jobs"] = int(
        session.execute(
            delete(ip_exports_t).where(
                ip_exports_t.c.company_id == company_id,
                ip_exports_t.c.created_at < stale_cutoff,
            )
        ).rowcount
        or 0
    )
    _commit_step(session)

    # 7. Delete GCS/local storage objects owned ONLY by deleted synthetic rows.
    storage_deleted, storage_errors = _delete_storage_objects_batch(
        company_id,
        unique_storage_keys,
    )

    after_counts = {
        "ip_dockets_total": int(
            session.scalar(
                select(func.count(dockets_t.c.id)).where(dockets_t.c.company_id == company_id)
            )
            or 0
        ),
        "matters_total": int(
            session.scalar(
                select(func.count(matters_t.c.id)).where(matters_t.c.company_id == company_id)
            )
            or 0
        ),
        "notices_total": int(
            session.scalar(
                select(func.count(notices_t.c.id)).where(notices_t.c.company_id == company_id)
            )
            or 0
        ),
        "contracts_total": int(
            session.scalar(
                select(func.count(contracts_t.c.id)).where(contracts_t.c.company_id == company_id)
            )
            or 0
        ),
        "clients_total": int(
            session.scalar(
                select(func.count(clients_t.c.id)).where(clients_t.c.company_id == company_id)
            )
            or 0
        ),
    }

    logger.info(
        "test_legal_cleanup_phase=after company_id=%s ip_dockets=%s matters=%s "
        "notices=%s contracts=%s clients=%s",
        company_id,
        after_counts["ip_dockets_total"],
        after_counts["matters_total"],
        after_counts["notices_total"],
        after_counts["contracts_total"],
        after_counts["clients_total"],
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
        },
        "after": after_counts,
    }


def main(argv: Sequence[str] | None = None) -> int:
    configure_logging()
    parser = argparse.ArgumentParser(
        description=(
            "Remove strictly allowlisted synthetic E2E leftovers from the test-legal "
            "workspace while preserving all pinned prod-verify fixtures and real records."
        )
    )
    parser.add_argument(
        "--slug",
        default="test-legal",
        help="Target company slug (must be 'test-legal').",
    )
    parser.add_argument(
        "--company-id",
        default=None,
        help="Optional target company ID (resolved slug must still be 'test-legal').",
    )
    parser.add_argument(
        "--execute",
        action="store_true",
        help=(
            "Execute deletions (default is dry-run). "
            "Requires --confirm-test-legal-synthetic-purge."
        ),
    )
    parser.add_argument(
        "--confirm-test-legal-synthetic-purge",
        action="store_true",
        help="Explicit second confirmation required alongside --execute.",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)

    if args.execute and not args.confirm_test_legal_synthetic_purge:
        print(
            json.dumps(
                {
                    "status": "error",
                    "error": "Refusing --execute without --confirm-test-legal-synthetic-purge.",
                },
                sort_keys=True,
            ),
            file=sys.stderr,
        )
        return 2

    started_at = datetime.now(UTC)
    with get_session_factory()() as session:
        try:
            company = _resolve_test_legal_company(
                session,
                slug=args.slug,
                company_id=args.company_id,
            )
        except ValueError as exc:
            print(
                json.dumps({"status": "error", "error": str(exc)}, sort_keys=True),
                file=sys.stderr,
            )
            return 2

        report = cleanup_test_legal_synthetic(
            session,
            company,
            execute=bool(args.execute and args.confirm_test_legal_synthetic_purge),
        )

    payload = {
        "status": "ok",
        "mode": "executed" if args.execute else "dry_run",
        "started_at": started_at.isoformat(),
        "completed_at": datetime.now(UTC).isoformat(),
        "company": report,
    }
    print("CASEOPS_TEST_LEGAL_SYNTHETIC_CLEANUP " + json.dumps(payload, sort_keys=True))
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
