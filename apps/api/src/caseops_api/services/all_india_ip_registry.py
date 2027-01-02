"""Unified All-India IP Registry Engine (Trademarks, Patents, Designs, Copyrights).

Combines all three lawful, CAPTCHA-free Indian IP data layers:
1. CaseOps Free Official IP India Weekly Journals Archive (``ipindia_public_journal``)
   — searches ``IpPublicJournalEntry`` (Trade Marks Journal) and
   ``IpPublicJournalNotice`` (Patent & Design Journal) already populated every 2h
   by ``caseops-ip-journal-watch`` at INR 0 cost.
2. Licensed IndiaCos API (``indiacos_api``) — Trademarks (34.9L), Patents (10.9L),
   Designs (2.04L), Copyrights (2.78L), cached 24h in ``external_provider_cache``.
3. Free Official EPO Open Patent Services (``epo_ops``) — Indian (``IN``) published
   patent bibliographic data, INPADOC legal status events, and patent families,
   cached 24h in ``external_provider_cache``.

CAPTCHA-gated IP India portals (e-Register, e-Status, Public Search) are never
automated or bypassed; they remain honestly reported as manual assisted-import
sources.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime

import httpx
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    IpPublicJournalDocument,
    IpPublicJournalEntry,
    IpPublicJournalNotice,
)
from caseops_api.schemas.ip_registry import (
    IpLiveRegistryHitRecord,
    IpLiveRegistryProviderRecord,
    IpLiveRegistryProvidersResponse,
    IpLiveRegistrySearchRequest,
    IpLiveRegistrySearchResponse,
    IpOfficialFeedsSyncRequest,
    IpOfficialFeedsSyncResponse,
    IpOfficialFeedSyncItemRecord,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.epo_ops_patent_provider import (
    EpoOpsProviderError,
    EpoOpsSearchResult,
    epo_ops_provider_readiness,
    search_epo_indian_patents,
)
from caseops_api.services.global_ip_providers import (
    GlobalIpProviderError,
    GlobalIpSearchResult,
    euipo_provider_readiness,
    search_euipo_trademarks,
    search_tmsearch_ai,
    search_trademark_search_pro,
    tmsearch_ai_provider_readiness,
    trademark_search_pro_provider_readiness,
)
from caseops_api.services.indiacos_ip_provider import (
    IndiaCosProviderError,
    IndiaCosSearchResult,
    IpRegistryProviderReadiness,
    LiveIpRegistryHit,
    indiacos_provider_readiness,
    search_indiacos_ip,
)
from caseops_api.services.ip_india_journal_source import (
    GI_SOURCE_KEY,
    PATENT_SOURCE_KEY,
    SOURCE_KEY,
    IpIndiaJournalClient,
)
from caseops_api.services.ip_india_official_registers import (
    GI_REGISTER_SOURCE_KEY,
    WELL_KNOWN_TM_SOURCE_KEY,
    run_gi_journal_archive,
    sync_registered_gi_register,
    sync_well_known_trademarks_register,
)
from caseops_api.services.ip_india_realtime_utilities import (
    ipindia_gir_live_provider_readiness,
    ipindia_tmr_hearings_provider_readiness,
    search_ipindia_gir_live,
    search_ipindia_tmr_hearings,
)
from caseops_api.services.session_context import SessionContext


def _count_notices_for_source(session: Session, source_key: str) -> int:
    return int(
        session.scalar(
            select(func.count(IpPublicJournalNotice.id))
            .join(
                IpPublicJournalDocument,
                IpPublicJournalDocument.id == IpPublicJournalNotice.document_id,
            )
            .where(IpPublicJournalDocument.source_key == source_key)
        )
        or 0
    )


def _count_docs_for_source(session: Session, source_key: str) -> int:
    return int(
        session.scalar(
            select(func.count(IpPublicJournalDocument.id)).where(
                IpPublicJournalDocument.source_key == source_key
            )
        )
        or 0
    )


def _journal_archive_stats(session: Session) -> dict[str, int]:
    tm_docs = _count_docs_for_source(session, SOURCE_KEY)
    tm_entries = int(session.scalar(select(func.count(IpPublicJournalEntry.id))) or 0)
    patent_docs = _count_docs_for_source(session, PATENT_SOURCE_KEY)
    patent_notices = _count_notices_for_source(session, PATENT_SOURCE_KEY)
    well_known_tm = _count_notices_for_source(session, WELL_KNOWN_TM_SOURCE_KEY)
    registered_gi = _count_notices_for_source(session, GI_REGISTER_SOURCE_KEY)
    gi_journal_docs = _count_docs_for_source(session, GI_SOURCE_KEY)
    gi_journal_notices = _count_notices_for_source(session, GI_SOURCE_KEY)
    return {
        "tm_documents": tm_docs,
        "tm_entries": tm_entries,
        "patent_design_documents": patent_docs,
        "patent_design_notices": patent_notices,
        "well_known_tm_count": well_known_tm,
        "registered_gi_count": registered_gi,
        "gi_journal_documents": gi_journal_docs,
        "gi_journal_notices": gi_journal_notices,
    }


def list_all_india_ip_registry_providers(session: Session) -> IpLiveRegistryProvidersResponse:
    """Return readiness & live coverage for all lawful All-India IP sources."""
    settings = get_settings()
    stats = _journal_archive_stats(session)

    tm_journal_provider = IpRegistryProviderReadiness(
        provider_key="ipindia_tm_journal_archive",
        display_name="IP India Official Trade Marks Journal (Weekly PDF Feed)",
        asset_scope=["trademark"],
        automation_mode="public_pdf_feed",
        requires_captcha=False,
        configured=True,
        enabled=bool(settings.ip_journal_feed_enabled),
        cost_note="Free official CGPDTM weekly journal (INR 0, robots.txt & fail-closed).",
        coverage_summary=(
            f"{stats['tm_documents']} journal PDF(s) · {stats['tm_entries']} advertised mark(s)"
        ),
        reason=(
            None
            if settings.ip_journal_feed_enabled
            else "Trade Marks Journal feed kill switch is off."
        ),
    )
    well_known_provider = IpRegistryProviderReadiness(
        provider_key="ipindia_well_known_tm",
        display_name="IP India Official Well-Known Trade Marks Register (CGPDTM)",
        asset_scope=["trademark"],
        automation_mode="public_pdf_feed",
        requires_captcha=False,
        configured=True,
        enabled=bool(settings.ip_official_registers_enabled),
        cost_note="Free official CGPDTM statutory list (INR 0, robots.txt & fail-closed).",
        coverage_summary=(
            f"{stats['well_known_tm_count']} statutory well-known trademark(s) indexed"
        ),
        reason=(
            None
            if settings.ip_official_registers_enabled
            else "Official IP India registers kill switch is off."
        ),
    )
    patent_journal_provider = IpRegistryProviderReadiness(
        provider_key="ipindia_patent_design_journal_archive",
        display_name="IP India Official Patent & Design Journal (Weekly PDF Archive)",
        asset_scope=["patent", "design"],
        automation_mode="public_pdf_feed",
        requires_captcha=False,
        configured=True,
        enabled=bool(settings.ip_patent_journal_archive_enabled),
        cost_note="Free official CGPDTM weekly journal (INR 0, scheduled every 2h IST).",
        coverage_summary=(
            f"{stats['patent_design_documents']} journal PDF(s) · "
            f"{stats['patent_design_notices']} patent/design notice(s)"
        ),
        reason=(
            None
            if settings.ip_patent_journal_archive_enabled
            else "Patent & Design Journal archive kill switch is off."
        ),
    )
    gi_register_provider = IpRegistryProviderReadiness(
        provider_key="ipindia_gi_register",
        display_name="IP India Official Registered Geographical Indications (Part A)",
        asset_scope=["geographical_indication"],
        automation_mode="public_pdf_feed",
        requires_captcha=False,
        configured=True,
        enabled=bool(settings.ip_official_registers_enabled),
        cost_note="Free official CGPDTM GI Part A register (INR 0, robots.txt & fail-closed).",
        coverage_summary=(
            f"{stats['registered_gi_count']} registered Geographical Indication(s) indexed"
        ),
        reason=(
            None
            if settings.ip_official_registers_enabled
            else "Official IP India registers kill switch is off."
        ),
    )
    gi_journal_provider = IpRegistryProviderReadiness(
        provider_key="ipindia_gi_journal_archive",
        display_name="IP India Official Geographical Indications Journal (GIR)",
        asset_scope=["geographical_indication"],
        automation_mode="public_pdf_feed",
        requires_captcha=False,
        configured=True,
        enabled=bool(settings.ip_gi_journal_archive_enabled),
        cost_note="Free official CGPDTM GI Journal archive (INR 0, scheduled every 2h IST).",
        coverage_summary=(
            f"{stats['gi_journal_documents']} GI journal PDF(s) · "
            f"{stats['gi_journal_notices']} GI notice(s)"
        ),
        reason=(
            None
            if settings.ip_gi_journal_archive_enabled
            else "GI Journal archive kill switch is off."
        ),
    )
    captcha_manual_provider = IpRegistryProviderReadiness(
        provider_key="ipindia_captcha_manual",
        display_name="IP India e-Register / e-Status / Public Search",
        asset_scope=["trademark", "patent", "design", "copyright", "geographical_indication"],
        automation_mode="assisted_manual_import",
        requires_captcha=True,
        configured=True,
        enabled=False,
        cost_note=(
            "CAPTCHA-gated portals are never bypassed; use Assisted Official Search upload "
            "for live register proof."
        ),
        coverage_summary="Interactive official portal (manual verification & page upload)",
        reason="Portal requires interactive CAPTCHA verification.",
    )

    items = [
        tm_journal_provider,
        well_known_provider,
        patent_journal_provider,
        gi_register_provider,
        gi_journal_provider,
        ipindia_tmr_hearings_provider_readiness(),
        ipindia_gir_live_provider_readiness(),
        epo_ops_provider_readiness(),
        euipo_provider_readiness(),
        indiacos_provider_readiness(),
        trademark_search_pro_provider_readiness(),
        tmsearch_ai_provider_readiness(),
        captcha_manual_provider,
    ]
    return IpLiveRegistryProvidersResponse(
        journal_watch_schedule_ist="Every 2 hours at :15 IST (caseops-ip-journal-watch)",
        tm_journal_documents=stats["tm_documents"],
        tm_journal_entries=stats["tm_entries"],
        patent_design_journal_documents=stats["patent_design_documents"],
        patent_design_journal_notices=stats["patent_design_notices"],
        well_known_tm_count=stats["well_known_tm_count"],
        registered_gi_count=stats["registered_gi_count"],
        gi_journal_documents=stats["gi_journal_documents"],
        gi_journal_notices=stats["gi_journal_notices"],
        providers=[
            IpLiveRegistryProviderRecord(
                provider_key=p.provider_key,
                display_name=p.display_name,
                asset_scope=p.asset_scope,
                automation_mode=p.automation_mode,
                requires_captcha=p.requires_captcha,
                configured=p.configured,
                enabled=p.enabled,
                cost_note=p.cost_note,
                coverage_summary=p.coverage_summary,
                reason=p.reason,
            )
            for p in items
        ],
    )


def _search_public_journal_archive(
    session: Session,
    *,
    asset_type: str,
    query: str | None,
    application_number: str | None,
    class_number: int | None,
    limit: int,
) -> list[LiveIpRegistryHit]:
    hits: list[LiveIpRegistryHit] = []
    app_clean = (application_number or "").strip()
    q_clean = (query or "").strip().lower()
    if not app_clean and not q_clean:
        return hits

    if asset_type == "trademark":
        stmt = (
            select(IpPublicJournalEntry, IpPublicJournalDocument)
            .join(
                IpPublicJournalDocument,
                IpPublicJournalDocument.id == IpPublicJournalEntry.document_id,
            )
            .where(IpPublicJournalEntry.status == "parsed")
            .order_by(IpPublicJournalDocument.journal_date.desc())
            .limit(limit * 3)
        )
        if app_clean:
            stmt = stmt.where(IpPublicJournalEntry.application_number == app_clean)
        elif q_clean:
            escaped = q_clean.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            needle = f"%{escaped}%"
            stmt = stmt.where(
                or_(
                    func.lower(func.coalesce(IpPublicJournalEntry.mark_text, "")).like(
                        needle, escape="\\"
                    ),
                    func.lower(func.coalesce(IpPublicJournalEntry.proprietor_name, "")).like(
                        needle, escape="\\"
                    ),
                )
            )

        for entry, doc in session.execute(stmt).all():
            raw_classes = (
                entry.class_numbers_json if isinstance(entry.class_numbers_json, list) else []
            )
            if class_number is not None and class_number not in {
                int(c) for c in raw_classes if str(c).isdigit()
            }:
                continue
            hits.append(
                LiveIpRegistryHit(
                    source_kind="ipindia_public_journal",
                    source_label="IP India Official Trade Marks Journal Archive",
                    asset_type="trademark",
                    application_number=entry.application_number,
                    title=entry.mark_text or f"Application {entry.application_number}",
                    applicant_or_proprietor=entry.proprietor_name,
                    status="Advertised in Trade Marks Journal",
                    filing_date=entry.filing_date.isoformat() if entry.filing_date else None,
                    publication_date=doc.journal_date.isoformat() if doc.journal_date else None,
                    classes_or_ipc=[str(c) for c in raw_classes if c is not None],
                    journal_number=doc.journal_number,
                    source_url=doc.source_url,
                    from_cache=True,
                )
            )
            if len(hits) >= limit:
                break
    elif asset_type in {"patent", "design"}:
        allowed_kinds = (
            ("design_registration",)
            if asset_type == "design"
            else ("patent_publication", "patent_examination_report", "patent_grant")
        )
        stmt = (
            select(IpPublicJournalNotice, IpPublicJournalDocument)
            .join(
                IpPublicJournalDocument,
                IpPublicJournalDocument.id == IpPublicJournalNotice.document_id,
            )
            .where(
                IpPublicJournalDocument.source_key == PATENT_SOURCE_KEY,
                IpPublicJournalNotice.status == "parsed",
                IpPublicJournalNotice.notice_kind.in_(allowed_kinds),
            )
            .order_by(IpPublicJournalDocument.journal_date.desc())
            .limit(limit)
        )
        if app_clean:
            app_upper = app_clean.upper()
            candidates: list[str] = [app_clean]
            if app_upper not in candidates:
                candidates.append(app_upper)
            if asset_type == "patent" and len(app_upper) <= 64:
                compact_in = "".join(app_upper.split())
                m_in = re.fullmatch(r"IN([0-9]{4,15})(?:[A-Z][0-9]?)?", compact_in)
                if m_in and m_in.group(1) not in candidates:
                    candidates.append(m_in.group(1))
            stmt = stmt.where(
                or_(
                    IpPublicJournalNotice.application_number.in_(candidates),
                    IpPublicJournalNotice.application_key.in_(candidates),
                    IpPublicJournalNotice.patent_number.in_(candidates),
                    IpPublicJournalNotice.design_number.in_(candidates),
                )
            )
        elif q_clean:
            escaped = q_clean.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            needle = f"%{escaped}%"
            stmt = stmt.where(
                or_(
                    func.lower(func.coalesce(IpPublicJournalNotice.title, "")).like(
                        needle, escape="\\"
                    ),
                    func.lower(func.coalesce(IpPublicJournalNotice.search_text, "")).like(
                        needle, escape="\\"
                    ),
                )
            )

        for notice, doc in session.execute(stmt).all():
            parties = notice.party_names_json if isinstance(notice.party_names_json, list) else []
            resolved_id = (
                notice.design_number
                if asset_type == "design"
                else notice.patent_number or notice.application_number
            )
            hits.append(
                LiveIpRegistryHit(
                    source_kind="ipindia_public_journal",
                    source_label="IP India Official Patent & Design Journal Archive",
                    asset_type=asset_type,
                    application_number=resolved_id,
                    title=notice.title or f"{asset_type.title()} {resolved_id or ''}".strip(),
                    applicant_or_proprietor="; ".join(str(p) for p in parties[:4]) or None,
                    status=notice.notice_kind or "Published in Official Journal",
                    publication_date=doc.journal_date.isoformat() if doc.journal_date else None,
                    journal_number=doc.journal_number,
                    source_url=doc.source_url,
                    from_cache=True,
                )
            )
    return hits


def _search_official_register_notices(
    session: Session,
    *,
    source_key: str,
    source_kind: str,
    source_label: str,
    asset_type: str,
    default_status: str,
    query: str | None,
    application_number: str | None,
    limit: int,
) -> list[LiveIpRegistryHit]:
    app_clean = (application_number or "").strip()
    q_clean = (query or "").strip().lower()
    if not app_clean and not q_clean:
        return []

    stmt = (
        select(IpPublicJournalNotice, IpPublicJournalDocument)
        .join(
            IpPublicJournalDocument,
            IpPublicJournalDocument.id == IpPublicJournalNotice.document_id,
        )
        .where(
            IpPublicJournalDocument.source_key == source_key,
            IpPublicJournalNotice.status == "parsed",
        )
        .order_by(
            IpPublicJournalDocument.journal_date.desc(),
            IpPublicJournalNotice.notice_index.asc(),
        )
        .limit(limit)
    )
    if app_clean:
        upper = app_clean.upper()
        candidates = [app_clean, upper]
        if asset_type == "geographical_indication" and not upper.startswith("GI-"):
            candidates.append(f"GI-{app_clean}")
            candidates.append(f"GI{upper}")
        if asset_type == "trademark" and not upper.startswith("WKTM-"):
            candidates.append(f"WKTM-{app_clean}")
        stmt = stmt.where(
            or_(
                IpPublicJournalNotice.application_number.in_(candidates),
                IpPublicJournalNotice.application_key.in_(candidates),
            )
        )
    elif q_clean:
        escaped = q_clean.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        needle = f"%{escaped}%"
        stmt = stmt.where(
            or_(
                func.lower(func.coalesce(IpPublicJournalNotice.title, "")).like(
                    needle, escape="\\"
                ),
                func.lower(func.coalesce(IpPublicJournalNotice.search_text, "")).like(
                    needle, escape="\\"
                ),
            )
        )

    hits: list[LiveIpRegistryHit] = []
    for notice, doc in session.execute(stmt).all():
        parties = notice.party_names_json if isinstance(notice.party_names_json, list) else []
        fields = notice.fields_json if isinstance(notice.fields_json, dict) else {}
        classes: list[str] = []
        if fields.get("goods_category"):
            classes.append(str(fields["goods_category"]))
        legal_events: list[str] = []
        if fields.get("determining_authority"):
            ref = f" ({fields['case_reference']})" if fields.get("case_reference") else ""
            legal_events.append(f"Determined by {fields['determining_authority']}{ref}")
        fallback_title = f"{asset_type.title()} {notice.application_number or ''}".strip()
        hits.append(
            LiveIpRegistryHit(
                source_kind=source_kind,
                source_label=source_label,
                asset_type=asset_type,
                application_number=notice.application_number,
                title=notice.title or fallback_title,
                applicant_or_proprietor="; ".join(str(p) for p in parties[:4]) or None,
                status=default_status,
                publication_date=doc.journal_date.isoformat() if doc.journal_date else None,
                classes_or_ipc=classes,
                journal_number=doc.journal_number,
                legal_status_events=legal_events,
                source_url=doc.source_url,
                from_cache=True,
                raw_fields=fields,
            )
        )
    return hits


def _to_record(hit: LiveIpRegistryHit) -> IpLiveRegistryHitRecord:
    return IpLiveRegistryHitRecord(
        source_kind=hit.source_kind,
        source_label=hit.source_label,
        asset_type=hit.asset_type,
        application_number=hit.application_number,
        title=hit.title,
        applicant_or_proprietor=hit.applicant_or_proprietor,
        status=hit.status,
        filing_date=hit.filing_date,
        publication_date=hit.publication_date,
        classes_or_ipc=hit.classes_or_ipc,
        journal_number=hit.journal_number,
        legal_status_events=hit.legal_status_events,
        family_members=hit.family_members,
        source_url=hit.source_url,
        from_cache=hit.from_cache,
        raw_fields=hit.raw_fields,
    )


def _interleave_deduped_buckets(
    buckets: list[list[LiveIpRegistryHit]],
) -> list[LiveIpRegistryHit]:
    """Deduplicate hits per source and round-robin interleave non-empty buckets."""
    seen: set[tuple[str, str, str, str]] = set()
    clean_buckets: list[list[LiveIpRegistryHit]] = []
    for bucket in buckets:
        deduped_bucket: list[LiveIpRegistryHit] = []
        for hit in bucket:
            key = (
                hit.source_kind,
                hit.asset_type,
                (hit.application_number or "").strip().upper(),
                hit.title.strip().lower(),
            )
            if key in seen:
                continue
            seen.add(key)
            deduped_bucket.append(hit)
        if deduped_bucket:
            clean_buckets.append(deduped_bucket)

    interleaved: list[LiveIpRegistryHit] = []
    max_len = max((len(b) for b in clean_buckets), default=0)
    for idx in range(max_len):
        for bucket in clean_buckets:
            if idx < len(bucket):
                interleaved.append(bucket[idx])
    return interleaved


def live_search_all_india_ip_registry(
    session: Session,
    *,
    context: SessionContext,
    payload: IpLiveRegistrySearchRequest,
    indiacos_transport: httpx.BaseTransport | None = None,
    epo_transport: httpx.BaseTransport | None = None,
    utilities_transport: httpx.BaseTransport | None = None,
    tm_pro_transport: httpx.BaseTransport | None = None,
    tmsearch_transport: httpx.BaseTransport | None = None,
    euipo_transport: httpx.BaseTransport | None = None,
) -> IpLiveRegistrySearchResponse:
    """Search across lawful India & Global IP sources with shared caching & audit trail."""
    settings = get_settings()
    source_buckets: list[list[LiveIpRegistryHit]] = []
    sources_consulted: list[str] = []
    sources_skipped: dict[str, str] = {}
    provider_calls_by_source: dict[str, int] = {}
    indiacos_calls = 0
    indiacos_cached = False
    epo_calls = 0
    epo_cached = False
    live_refresh_pending = False
    retry_after_seconds: int | None = None

    include_india_local = payload.jurisdiction in {"IN", "ALL"}

    if payload.include_journal_archive and include_india_local:
        if payload.asset_type in {"trademark", "patent", "design"}:
            sources_consulted.append("ipindia_public_journal")
            source_buckets.append(
                _search_public_journal_archive(
                    session,
                    asset_type=payload.asset_type,
                    query=payload.query,
                    application_number=payload.application_number,
                    class_number=payload.class_number,
                    limit=payload.limit,
                )
            )
        if payload.asset_type == "trademark":
            sources_consulted.append("ipindia_well_known_tm")
            source_buckets.append(
                _search_official_register_notices(
                    session,
                    source_key=WELL_KNOWN_TM_SOURCE_KEY,
                    source_kind="ipindia_well_known_tm",
                    source_label="IP India Official Well-Known Trade Marks Register",
                    asset_type="trademark",
                    default_status="Official Well-Known Trade Mark (CGPDTM)",
                    query=payload.query,
                    application_number=payload.application_number,
                    limit=payload.limit,
                )
            )
        elif payload.asset_type == "geographical_indication":
            sources_consulted.append("ipindia_gi_register")
            source_buckets.append(
                _search_official_register_notices(
                    session,
                    source_key=GI_REGISTER_SOURCE_KEY,
                    source_kind="ipindia_gi_register",
                    source_label="IP India Official Registered Geographical Indications (Part A)",
                    asset_type="geographical_indication",
                    default_status="Registered Geographical Indication (Part A)",
                    query=payload.query,
                    application_number=payload.application_number,
                    limit=payload.limit,
                )
            )
            sources_consulted.append("ipindia_gi_journal_archive")
            source_buckets.append(
                _search_official_register_notices(
                    session,
                    source_key=GI_SOURCE_KEY,
                    source_kind="ipindia_gi_journal_archive",
                    source_label="IP India Official Geographical Indications Journal",
                    asset_type="geographical_indication",
                    default_status="Published in GI Journal",
                    query=payload.query,
                    application_number=payload.application_number,
                    limit=payload.limit,
                )
            )

    # Free official CAPTCHA-free real-time CGPDTM utilities (opt-in via include_live_utilities).
    if payload.include_live_utilities and include_india_local:
        if payload.asset_type == "trademark":
            tmr_res = search_ipindia_tmr_hearings(
                session,
                query=payload.query,
                application_number=payload.application_number,
                limit=min(payload.limit, 20),
                live_refresh=payload.live_refresh,
                transport=utilities_transport,
            )
            if tmr_res.skipped_reason:
                sources_skipped["ipindia_tmr_hearings"] = tmr_res.skipped_reason
            else:
                sources_consulted.append("ipindia_tmr_hearings")
                if tmr_res.provider_calls > 0:
                    provider_calls_by_source["ipindia_tmr_hearings"] = tmr_res.provider_calls
                source_buckets.append(tmr_res.hits)
        elif payload.asset_type == "geographical_indication":
            gir_res = search_ipindia_gir_live(
                session,
                query=payload.query,
                application_number=payload.application_number,
                limit=min(payload.limit, 20),
                live_refresh=payload.live_refresh,
                transport=utilities_transport,
            )
            if gir_res.skipped_reason:
                sources_skipped["ipindia_gir_live"] = gir_res.skipped_reason
            else:
                sources_consulted.append("ipindia_gir_live")
                if gir_res.provider_calls > 0:
                    provider_calls_by_source["ipindia_gir_live"] = gir_res.provider_calls
                source_buckets.append(gir_res.hits)

    # Run free official EPO OPS (Indian IN + Global patents) BEFORE paid vendors.
    if payload.include_epo_ops and payload.asset_type == "patent":
        epo_result = EpoOpsSearchResult()
        try:
            epo_result = search_epo_indian_patents(
                session,
                query=payload.query,
                application_number=payload.application_number,
                jurisdiction=payload.jurisdiction,
                live_refresh=payload.live_refresh,
                limit=min(payload.limit, 25),
                transport=epo_transport,
            )
        except EpoOpsProviderError as exc:
            epo_result.skipped_reason = (
                f"provider_http_{exc.http_status_code}"
                if exc.http_status_code
                else "provider_unavailable"
            )
        if epo_result.skipped_reason:
            sources_skipped["epo_ops"] = epo_result.skipped_reason
        else:
            sources_consulted.append("epo_ops")
            epo_calls = epo_result.provider_calls
            epo_cached = epo_result.from_cache
            if epo_calls > 0:
                provider_calls_by_source["epo_ops"] = epo_calls
            source_buckets.append(epo_result.hits)

    # Run free official EUIPO Trademark / TMview API (INR 0) when targeting EU or Global.
    if (
        payload.include_global_providers
        and payload.asset_type == "trademark"
        and payload.jurisdiction in {"ALL", "EU", "EP"}
        and (settings.euipo_api_enabled or payload.jurisdiction in {"EU", "EP"})
    ):
        eu_result = GlobalIpSearchResult()
        try:
            eu_result = search_euipo_trademarks(
                session,
                query=payload.query,
                application_number=payload.application_number,
                class_number=payload.class_number,
                limit=min(payload.limit, 25),
                live_refresh=payload.live_refresh,
                transport=euipo_transport,
            )
        except GlobalIpProviderError as exc:
            eu_result.skipped_reason = (
                f"provider_http_{exc.http_status_code}"
                if exc.http_status_code
                else "provider_unavailable"
            )
        if eu_result.skipped_reason:
            sources_skipped["euipo_trademarks"] = eu_result.skipped_reason
        else:
            sources_consulted.append("euipo_trademarks")
            if eu_result.provider_calls > 0:
                provider_calls_by_source["euipo_trademarks"] = eu_result.provider_calls
            source_buckets.append(eu_result.hits)

    direct_hit_count = sum(len(bucket) for bucket in source_buckets)
    vendor_fallback_used = False
    skip_paid_due_to_direct_hits = (
        payload.routing_mode == "direct_first" and direct_hit_count > 0 and not payload.live_refresh
    )

    if (
        payload.include_indiacos
        and include_india_local
        and payload.asset_type in {"trademark", "patent", "design", "copyright"}
    ):
        if skip_paid_due_to_direct_hits:
            sources_skipped["indiacos_api"] = "satisfied_by_direct_official_sources"
        else:
            ic_result = IndiaCosSearchResult()
            try:
                ic_result = search_indiacos_ip(
                    session,
                    asset_type=payload.asset_type,
                    query=payload.query,
                    application_number=payload.application_number,
                    class_number=payload.class_number,
                    company_slug=context.company.slug,
                    limit=payload.limit,
                    live_refresh=payload.live_refresh,
                    include_litigation=payload.include_litigation,
                    transport=indiacos_transport,
                )
            except IndiaCosProviderError as exc:
                ic_result.skipped_reason = (
                    f"provider_http_{exc.http_status_code}"
                    if exc.http_status_code
                    else "provider_unavailable"
                )
            if ic_result.skipped_reason:
                sources_skipped["indiacos_api"] = ic_result.skipped_reason
            else:
                vendor_fallback_used = True
                sources_consulted.append("indiacos_api")
                indiacos_calls = ic_result.provider_calls
                indiacos_cached = ic_result.from_cache
                if indiacos_calls > 0:
                    provider_calls_by_source["indiacos_api"] = indiacos_calls
                if ic_result.live_refresh_pending:
                    live_refresh_pending = True
                    retry_after_seconds = ic_result.retry_after_seconds
                source_buckets.append(ic_result.hits)

    # Optional plug-and-play paid commercial real-time trademark APIs (active only when enabled).
    if (
        payload.include_global_providers
        and payload.asset_type == "trademark"
        and include_india_local
        and settings.trademark_search_pro_enabled
    ):
        if skip_paid_due_to_direct_hits:
            sources_skipped["trademark_search_pro"] = "satisfied_by_direct_official_sources"
        else:
            tm_pro_res = GlobalIpSearchResult()
            try:
                tm_pro_res = search_trademark_search_pro(
                    session,
                    query=payload.query,
                    application_number=payload.application_number,
                    class_number=payload.class_number,
                    company_slug=context.company.slug,
                    limit=payload.limit,
                    live_refresh=payload.live_refresh,
                    transport=tm_pro_transport,
                )
            except GlobalIpProviderError as exc:
                tm_pro_res.skipped_reason = (
                    f"provider_http_{exc.http_status_code}"
                    if exc.http_status_code
                    else "provider_unavailable"
                )
            if tm_pro_res.skipped_reason:
                sources_skipped["trademark_search_pro"] = tm_pro_res.skipped_reason
            else:
                vendor_fallback_used = True
                sources_consulted.append("trademark_search_pro")
                if tm_pro_res.provider_calls > 0:
                    provider_calls_by_source["trademark_search_pro"] = tm_pro_res.provider_calls
                source_buckets.append(tm_pro_res.hits)

    if (
        payload.include_global_providers
        and payload.asset_type == "trademark"
        and settings.tmsearch_ai_enabled
    ):
        if skip_paid_due_to_direct_hits:
            sources_skipped["tmsearch_ai"] = "satisfied_by_direct_official_sources"
        else:
            tms_res = GlobalIpSearchResult()
            try:
                tms_res = search_tmsearch_ai(
                    session,
                    query=payload.query,
                    application_number=payload.application_number,
                    jurisdiction=payload.jurisdiction,
                    class_number=payload.class_number,
                    company_slug=context.company.slug,
                    limit=payload.limit,
                    live_refresh=payload.live_refresh,
                    transport=tmsearch_transport,
                )
            except GlobalIpProviderError as exc:
                tms_res.skipped_reason = (
                    f"provider_http_{exc.http_status_code}"
                    if exc.http_status_code
                    else "provider_unavailable"
                )
            if tms_res.skipped_reason:
                sources_skipped["tmsearch_ai"] = tms_res.skipped_reason
            else:
                vendor_fallback_used = True
                sources_consulted.append("tmsearch_ai")
                if tms_res.provider_calls > 0:
                    provider_calls_by_source["tmsearch_ai"] = tms_res.provider_calls
                source_buckets.append(tms_res.hits)

    deduped = _interleave_deduped_buckets(source_buckets)

    record_from_context(
        session,
        context,
        action="ip_registry.live_searched",
        target_type="company",
        target_id=context.company.id,
        metadata={
            "asset_type": payload.asset_type,
            "jurisdiction": payload.jurisdiction,
            "routing_mode": payload.routing_mode,
            "live_refresh": payload.live_refresh,
            "live_refresh_pending": live_refresh_pending,
            "vendor_fallback_used": vendor_fallback_used,
            "sources_consulted": sources_consulted,
            "sources_skipped": sources_skipped,
            "provider_calls_by_source": provider_calls_by_source,
            "result_count": len(deduped),
            "indiacos_provider_calls": indiacos_calls,
            "indiacos_from_cache": indiacos_cached,
            "epo_ops_provider_calls": epo_calls,
            "epo_ops_from_cache": epo_cached,
        },
    )
    session.commit()

    return IpLiveRegistrySearchResponse(
        asset_type=payload.asset_type,
        jurisdiction=payload.jurisdiction,
        routing_mode=payload.routing_mode,
        live_refresh=payload.live_refresh,
        live_refresh_pending=live_refresh_pending,
        retry_after_seconds=retry_after_seconds,
        vendor_fallback_used=vendor_fallback_used,
        sources_consulted=sources_consulted,
        sources_skipped=sources_skipped,
        provider_calls_by_source=provider_calls_by_source,
        indiacos_provider_calls=indiacos_calls,
        indiacos_from_cache=indiacos_cached,
        epo_ops_provider_calls=epo_calls,
        epo_ops_from_cache=epo_cached,
        total_results=len(deduped),
        results=[_to_record(h) for h in deduped[: payload.limit]],
        checked_at=datetime.now(UTC),
    )


def sync_official_ip_india_feeds(
    session: Session,
    *,
    context: SessionContext,
    payload: IpOfficialFeedsSyncRequest,
    register_transport: httpx.BaseTransport | None = None,
    gi_journal_client_factory: type[IpIndiaJournalClient] | None = None,
) -> IpOfficialFeedsSyncResponse:
    """On-demand polite sync of CGPDTM public registers & GI Journal (zero CAPTCHA)."""
    items: list[IpOfficialFeedSyncItemRecord] = []
    if payload.include_well_known_tm:
        res = sync_well_known_trademarks_register(
            session,
            force=payload.force,
            transport=register_transport,
        )
        items.append(
            IpOfficialFeedSyncItemRecord(
                source_key=res.source_key,
                status=res.status,
                records_stored=res.records_stored,
                unchanged=res.unchanged,
                document_url=res.document_url,
                content_sha256=res.content_sha256,
                reason=res.reason,
                external_requests=res.external_requests,
            )
        )
    if payload.include_gi_register:
        res = sync_registered_gi_register(
            session,
            force=payload.force,
            transport=register_transport,
        )
        items.append(
            IpOfficialFeedSyncItemRecord(
                source_key=res.source_key,
                status=res.status,
                records_stored=res.records_stored,
                unchanged=res.unchanged,
                document_url=res.document_url,
                content_sha256=res.content_sha256,
                reason=res.reason,
                external_requests=res.external_requests,
            )
        )
    if payload.include_gi_journal:
        factory = gi_journal_client_factory or IpIndiaJournalClient
        gi_res = run_gi_journal_archive(
            session,
            client_factory=factory,
            force=payload.force,
        )
        items.append(
            IpOfficialFeedSyncItemRecord(
                source_key=GI_SOURCE_KEY,
                status=gi_res.status,
                records_stored=gi_res.notices_stored,
                unchanged=gi_res.documents_fetched == 0 and gi_res.documents_discovered == 0,
                reason=gi_res.check_reason,
                external_requests=gi_res.external_requests,
            )
        )

    record_from_context(
        session,
        context,
        action="ip_registry.official_feeds_synced",
        target_type="company",
        target_id=context.company.id,
        metadata={
            "sources": [i.source_key for i in items],
            "statuses": {i.source_key: i.status for i in items},
            "records_stored": {i.source_key: i.records_stored for i in items},
        },
    )
    session.commit()
    return IpOfficialFeedsSyncResponse(results=items, synced_at=datetime.now(UTC))
