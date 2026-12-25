from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.schemas.authorities import (
    AuthorityAnnotationCreateRequest,
    AuthorityAnnotationListResponse,
    AuthorityAnnotationRecord,
    AuthorityAnnotationUpdateRequest,
    AuthorityCorpusCoverageResponse,
    AuthorityCorpusStats,
    AuthorityDocumentListResponse,
    AuthorityIngestionRequest,
    AuthorityIngestionRunRecord,
    AuthorityPropositionTreatmentRecord,
    AuthorityResearchReportCreateRequest,
    AuthorityResearchReportListResponse,
    AuthorityResearchReportRecord,
    AuthoritySearchRequest,
    AuthoritySearchResponse,
    AuthoritySourceListResponse,
    AuthorityStatutoryTreatmentRecord,
    AuthorityTreatmentBucketRecord,
    AuthorityTreatmentSampleRecord,
    AuthorityTreatmentSummaryResponse,
    JudgmentAlertDigestPreviewResponse,
    JudgmentAlertListResponse,
    JudgmentAlertRecord,
    JudgmentAlertRuleCreateRequest,
    JudgmentAlertRuleListResponse,
    JudgmentAlertRuleRecord,
    JudgmentAlertRuleUpdateRequest,
    JudgmentAlertRunRequest,
    JudgmentAlertRunResponse,
    JudgmentAlertUpdateRequest,
    JudgmentCrawlerSourcesResponse,
    JudgmentCrawlerSyncRequest,
    JudgmentCrawlerSyncResponse,
    PublicCaseDocketLookupResponse,
    SavedAnnotationListResponse,
    SavedAuthorityAnnotationRecord,
)
from caseops_api.schemas.authority_viewer import AuthorityDocumentViewResponse
from caseops_api.schemas.indian_kanoon import (
    AuthorityLegalSourceReviewRequest,
    AuthorityLegalSourceReviewResponse,
    IndianKanoonDocumentResponse,
    IndianKanoonFragmentRequest,
    IndianKanoonHealthResponse,
    IndianKanoonImportRequest,
    IndianKanoonImportResponse,
    IndianKanoonMetadataResponse,
    IndianKanoonReadinessResponse,
    IndianKanoonSearchRequest,
    IndianKanoonSearchResponse,
)
from caseops_api.services.authorities import (
    get_authority_corpus_coverage,
    get_authority_corpus_stats,
    ingest_authority_source,
    list_authority_sources,
    list_recent_authority_documents,
    search_authorities,
)
from caseops_api.services.authority_annotations import (
    create_annotation,
    delete_annotation,
    list_annotations,
    list_tenant_annotations,
    update_annotation,
)
from caseops_api.services.authority_research_reports import (
    create_research_report,
    list_research_reports,
)
from caseops_api.services.authority_treatments import (
    summarize_treatments,
)
from caseops_api.services.authority_viewer import read_authority_document_view
from caseops_api.services.indian_kanoon import (
    fetch_indian_kanoon_document,
    fetch_indian_kanoon_metadata,
    import_indian_kanoon_document,
    indian_kanoon_health,
    indian_kanoon_readiness,
    review_licensed_authority_source,
    search_indian_kanoon,
)
from caseops_api.services.judgment_alerts import (
    create_judgment_alert_rule,
    list_judgment_alert_rules,
    list_judgment_alerts,
    preview_judgment_alert_digest,
    run_judgment_alert_rule,
    update_judgment_alert,
    update_judgment_alert_rule,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.source_actions import (
    authority_source_verified,
    inspect_source_target_action,
)

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
AuthorityIngester = Annotated[SessionContext, Depends(require_capability('authorities:ingest'))]
AuthoritySearcher = Annotated[SessionContext, Depends(require_capability('authorities:search'))]
AuthorityAnnotator = Annotated[SessionContext, Depends(require_capability('authorities:annotate'))]


@router.get(
    "/providers/indian-kanoon/readiness",
    response_model=IndianKanoonReadinessResponse,
    summary="Read licensed Indian Kanoon activation gates without exposing secrets",
)
def get_indian_kanoon_readiness(
    context: AuthoritySearcher,
    session: DbSession,
) -> IndianKanoonReadinessResponse:
    del context
    return indian_kanoon_readiness(session)


@router.get(
    "/providers/indian-kanoon/health",
    response_model=IndianKanoonHealthResponse,
    summary="Read non-invasive Indian Kanoon adapter health",
)
def get_indian_kanoon_health(
    context: AuthoritySearcher,
    session: DbSession,
) -> IndianKanoonHealthResponse:
    return indian_kanoon_health(session, company_id=context.company.id)


@router.post(
    "/providers/indian-kanoon/search",
    response_model=IndianKanoonSearchResponse,
    summary="Search the licensed Indian Kanoon API",
)
def post_indian_kanoon_search(
    payload: IndianKanoonSearchRequest,
    context: AuthoritySearcher,
    session: DbSession,
) -> IndianKanoonSearchResponse:
    return search_indian_kanoon(
        session,
        context=context,
        query=payload.query,
        page_number=payload.page_number,
        max_results=payload.max_results,
    )


@router.get(
    "/providers/indian-kanoon/documents/{document_id}",
    response_model=IndianKanoonDocumentResponse,
    summary="Fetch a processed licensed Indian Kanoon document",
)
def get_indian_kanoon_document(
    document_id: str,
    context: AuthoritySearcher,
    session: DbSession,
) -> IndianKanoonDocumentResponse:
    return fetch_indian_kanoon_document(
        session, context=context, document_id=document_id
    )


@router.get(
    "/providers/indian-kanoon/documents/{document_id}/original",
    response_model=IndianKanoonDocumentResponse,
    summary="Fetch an original licensed Indian Kanoon document",
)
def get_indian_kanoon_original_document(
    document_id: str,
    context: AuthoritySearcher,
    session: DbSession,
) -> IndianKanoonDocumentResponse:
    return fetch_indian_kanoon_document(
        session, context=context, document_id=document_id, variant="original"
    )


@router.post(
    "/providers/indian-kanoon/documents/{document_id}/fragment",
    response_model=IndianKanoonDocumentResponse,
    summary="Fetch an exact licensed Indian Kanoon passage",
)
def post_indian_kanoon_fragment(
    document_id: str,
    payload: IndianKanoonFragmentRequest,
    context: AuthoritySearcher,
    session: DbSession,
) -> IndianKanoonDocumentResponse:
    return fetch_indian_kanoon_document(
        session,
        context=context,
        document_id=document_id,
        variant="fragment",
        fragment_query=payload.query,
    )


@router.get(
    "/providers/indian-kanoon/documents/{document_id}/metadata",
    response_model=IndianKanoonMetadataResponse,
    summary="Fetch licensed Indian Kanoon source metadata",
)
def get_indian_kanoon_metadata(
    document_id: str,
    context: AuthoritySearcher,
    session: DbSession,
) -> IndianKanoonMetadataResponse:
    return fetch_indian_kanoon_metadata(
        session, context=context, document_id=document_id
    )


@router.post(
    "/providers/indian-kanoon/documents/{document_id}/import",
    response_model=IndianKanoonImportResponse,
    summary="Import an exact licensed source version into the authority corpus",
)
def post_indian_kanoon_import(
    document_id: str,
    payload: IndianKanoonImportRequest,
    context: AuthorityIngester,
    session: DbSession,
) -> IndianKanoonImportResponse:
    return import_indian_kanoon_document(
        session,
        context=context,
        document_id=document_id,
        expected_content_hash=payload.expected_content_hash,
    )


@router.post(
    "/documents/{authority_document_id}/legal-source-review",
    response_model=AuthorityLegalSourceReviewResponse,
    summary="Record a two-person legal-source review decision",
)
def post_authority_legal_source_review(
    authority_document_id: str,
    payload: AuthorityLegalSourceReviewRequest,
    context: AuthorityIngester,
    session: DbSession,
) -> AuthorityLegalSourceReviewResponse:
    return review_licensed_authority_source(
        session,
        context=context,
        authority_document_id=authority_document_id,
        decision=payload.decision,
        expected_content_hash=payload.expected_content_hash,
        note=payload.note,
    )


@router.get(
    "/sources",
    response_model=AuthoritySourceListResponse,
    summary="List authority sources",
)
async def get_authority_sources(
    context: CurrentContext,
) -> AuthoritySourceListResponse:
    return list_authority_sources(context=context)


@router.post(
    "/ingestions/pull",
    response_model=AuthorityIngestionRunRecord,
    summary="Pull authority documents from an official live source",
)
def pull_authority_source(
    payload: AuthorityIngestionRequest,
    context: AuthorityIngester,
    session: DbSession,
) -> AuthorityIngestionRunRecord:
    return ingest_authority_source(session, context=context, payload=payload)


@router.get(
    "/documents/recent",
    response_model=AuthorityDocumentListResponse,
    summary="List recently ingested authority documents",
)
def get_recent_authority_documents(
    context: CurrentContext,
    session: DbSession,
    limit: Annotated[int, Query(ge=1, le=20)] = 12,
) -> AuthorityDocumentListResponse:
    return list_recent_authority_documents(session, context=context, limit=limit)


# Declared after the literal /documents/recent route so "recent" is never read
# as an authority id.
@router.get(
    "/documents/{authority_document_id}",
    response_model=AuthorityDocumentViewResponse,
    summary="Read one indexed authority: case metadata, judgment text and source action",
)
def get_authority_document_view(
    authority_document_id: str,
    context: AuthoritySearcher,
    session: DbSession,
) -> AuthorityDocumentViewResponse:
    return read_authority_document_view(
        session, context=context, authority_document_id=authority_document_id
    )


@router.get(
    "/stats",
    response_model=AuthorityCorpusStats,
    summary="Aggregate counters for the authority corpus",
)
def get_authority_stats(
    context: CurrentContext,
    session: DbSession,
) -> AuthorityCorpusStats:
    return get_authority_corpus_stats(session, context=context)


@router.get(
    "/coverage",
    response_model=AuthorityCorpusCoverageResponse,
    summary="Per-High-Court and court-level vector corpus coverage audit",
)
def get_authority_coverage(
    context: AuthoritySearcher,
    session: DbSession,
) -> AuthorityCorpusCoverageResponse:
    return get_authority_corpus_coverage(session, context=context)


@router.post(
    "/search",
    response_model=AuthoritySearchResponse,
    summary="Search the authority corpus",
)
def post_authority_search(
    payload: AuthoritySearchRequest,
    context: AuthoritySearcher,
    session: DbSession,
) -> AuthoritySearchResponse:
    return search_authorities(session, context=context, payload=payload)


@router.get(
    "/research-reports",
    response_model=AuthorityResearchReportListResponse,
    summary="List immutable saved research reports",
)
def get_authority_research_reports(
    context: AuthoritySearcher,
    session: DbSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> AuthorityResearchReportListResponse:
    return list_research_reports(session, context=context, limit=limit)


@router.post(
    "/research-reports",
    response_model=AuthorityResearchReportRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Freeze a source-backed authority research report",
)
def post_authority_research_report(
    payload: AuthorityResearchReportCreateRequest,
    context: AuthoritySearcher,
    session: DbSession,
) -> AuthorityResearchReportRecord:
    return create_research_report(session, context=context, payload=payload)


@router.get(
    "/alerts/rules",
    response_model=JudgmentAlertRuleListResponse,
    summary="List saved judgment alert rules",
)
def get_judgment_alert_rules(
    context: AuthoritySearcher,
    session: DbSession,
) -> JudgmentAlertRuleListResponse:
    return list_judgment_alert_rules(session, context=context)


@router.post(
    "/alerts/rules",
    response_model=JudgmentAlertRuleRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Create a saved judgment alert rule",
)
def post_judgment_alert_rule(
    payload: JudgmentAlertRuleCreateRequest,
    context: AuthoritySearcher,
    session: DbSession,
) -> JudgmentAlertRuleRecord:
    return create_judgment_alert_rule(session, context=context, payload=payload)


@router.patch(
    "/alerts/rules/{rule_id}",
    response_model=JudgmentAlertRuleRecord,
    summary="Update or archive a saved judgment alert rule",
)
def patch_judgment_alert_rule(
    rule_id: str,
    payload: JudgmentAlertRuleUpdateRequest,
    context: AuthoritySearcher,
    session: DbSession,
) -> JudgmentAlertRuleRecord:
    return update_judgment_alert_rule(
        session,
        context=context,
        rule_id=rule_id,
        payload=payload,
    )


@router.post(
    "/alerts/rules/{rule_id}/run",
    response_model=JudgmentAlertRunResponse,
    summary="Preview or generate in-app judgment alerts from existing authorities",
)
def post_judgment_alert_rule_run(
    rule_id: str,
    payload: JudgmentAlertRunRequest,
    context: AuthoritySearcher,
    session: DbSession,
) -> JudgmentAlertRunResponse:
    return run_judgment_alert_rule(
        session,
        context=context,
        rule_id=rule_id,
        payload=payload,
    )


@router.get(
    "/alerts",
    response_model=JudgmentAlertListResponse,
    summary="List in-app judgment alerts",
)
def get_judgment_alerts(
    context: AuthoritySearcher,
    session: DbSession,
    include_dismissed: Annotated[bool, Query()] = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> JudgmentAlertListResponse:
    return list_judgment_alerts(
        session,
        context=context,
        include_dismissed=include_dismissed,
        limit=limit,
    )


@router.get(
    "/alerts/digest-preview",
    response_model=JudgmentAlertDigestPreviewResponse,
    summary="Preview an in-app-only judgment alert digest",
)
def get_judgment_alert_digest_preview(
    context: AuthoritySearcher,
    session: DbSession,
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
) -> JudgmentAlertDigestPreviewResponse:
    return preview_judgment_alert_digest(
        session,
        context=context,
        limit=limit,
    )


@router.patch(
    "/alerts/{alert_id}",
    response_model=JudgmentAlertRecord,
    summary="Mark an in-app judgment alert read or dismissed",
)
def patch_judgment_alert(
    alert_id: str,
    payload: JudgmentAlertUpdateRequest,
    context: AuthoritySearcher,
    session: DbSession,
) -> JudgmentAlertRecord:
    return update_judgment_alert(
        session,
        context=context,
        alert_id=alert_id,
        payload=payload,
    )


@router.get(
    "/{authority_document_id}/treatments",
    response_model=AuthorityTreatmentSummaryResponse,
    summary="Good-law and Shepard's-style citation treatment summary for one authority",
    tags=["authorities"],
)
def get_authority_treatment_summary(
    authority_document_id: str,
    context: AuthoritySearcher,
    session: DbSession,
) -> AuthorityTreatmentSummaryResponse:
    """Return full Shepard's-style treatment counts, signal colours, and sample evidence.

    Reads from ``authority_citations`` and returns overall signal colour/label
    (with ``mixed`` when positive and negative/caution coexist; ``grey`` when
    no citations are recorded), citing court/bench hierarchy separately from
    treatment colour, proposition-scoped treatments, and statutory provision
    outcomes.
    """
    _ = context  # suppress unused; capability check happens via the dep
    summary = summarize_treatments(session, authority_document_id)
    return AuthorityTreatmentSummaryResponse(
        authority_document_id=summary.authority_document_id,
        total_incoming=summary.total_incoming,
        adverse_count=summary.adverse_count,
        has_adverse_treatment=summary.has_adverse_treatment,
        worst_treatment=summary.worst_treatment,  # type: ignore[arg-type]
        signal_color=summary.signal_color,  # type: ignore[arg-type]
        signal_label=summary.signal_label,
        is_mixed=summary.is_mixed,
        present_colors=summary.present_colors,  # type: ignore[arg-type]
        counts_by_treatment=summary.counts_by_treatment,
        buckets=[
            AuthorityTreatmentBucketRecord(
                treatment=b.treatment,  # type: ignore[arg-type]
                signal_color=b.signal_color,  # type: ignore[arg-type]
                signal_label=b.signal_label,
                count=b.count,
                samples=[
                    AuthorityTreatmentSampleRecord(
                        citing_authority_document_id=s.citing_authority_document_id,
                        citing_title=s.citing_title,
                        citing_neutral_citation=s.citing_neutral_citation,
                        citation_text=s.citation_text,
                        treatment=s.treatment,  # type: ignore[arg-type]
                        signal_color=s.signal_color,  # type: ignore[arg-type]
                        signal_label=s.signal_label,
                        confidence=s.confidence,
                        evidence_text=s.evidence_text,
                        citing_court_name=s.citing_court_name,
                        citing_forum_level=s.citing_forum_level,
                        citing_bench_name=s.citing_bench_name,
                        citing_bench_strength=s.citing_bench_strength,
                        citing_decision_date=s.citing_decision_date,
                        proposition_text=s.proposition_text,
                        paragraph_ref=s.paragraph_ref,
                        statute_section_id=s.statute_section_id,
                        statutory_outcome=s.statutory_outcome,
                    )
                    for s in b.samples
                ],
            )
            for b in summary.buckets
        ],
        proposition_treatments=[
            AuthorityPropositionTreatmentRecord(
                proposition_text=p.proposition_text,
                paragraph_ref=p.paragraph_ref,
                signal_color=p.signal_color,  # type: ignore[arg-type]
                signal_label=p.signal_label,
                is_mixed=p.is_mixed,
                present_colors=p.present_colors,  # type: ignore[arg-type]
                treatments=p.treatments,
                citing_count=p.citing_count,
                sample_citing_authority_id=p.sample_citing_authority_id,
                sample_citing_title=p.sample_citing_title,
            )
            for p in summary.proposition_treatments
        ],
        statutory_treatments=[
            AuthorityStatutoryTreatmentRecord(
                statute_section_id=st.statute_section_id,
                statute_name=st.statute_name,
                section_number=st.section_number,
                statutory_outcome=st.statutory_outcome,
                signal_color=st.signal_color,  # type: ignore[arg-type]
                signal_label=st.signal_label,
                citing_count=st.citing_count,
                sample_citing_authority_id=st.sample_citing_authority_id,
                sample_citing_title=st.sample_citing_title,
            )
            for st in summary.statutory_treatments
        ],
    )


def _annotation_record(annotation) -> AuthorityAnnotationRecord:
    return AuthorityAnnotationRecord(
        id=annotation.id,
        company_id=annotation.company_id,
        authority_document_id=annotation.authority_document_id,
        created_by_membership_id=annotation.created_by_membership_id,
        kind=annotation.kind,
        title=annotation.title,
        body=annotation.body,
        is_archived=annotation.is_archived,
        created_at=annotation.created_at,
        updated_at=annotation.updated_at,
    )


@router.get(
    "/documents/{authority_id}/annotations",
    response_model=AuthorityAnnotationListResponse,
    summary="List this tenant's annotations on an authority document",
    tags=["authorities"],
)
def get_authority_annotations(
    authority_id: str,
    context: CurrentContext,
    session: DbSession,
    include_archived: Annotated[bool, Query()] = False,
) -> AuthorityAnnotationListResponse:
    items = list_annotations(
        session,
        context=context,
        authority_id=authority_id,
        include_archived=include_archived,
    )
    return AuthorityAnnotationListResponse(
        annotations=[_annotation_record(a) for a in items]
    )


@router.post(
    "/documents/{authority_id}/annotations",
    response_model=AuthorityAnnotationRecord,
    summary="Create a tenant-private annotation on an authority document",
    description=(
        "Attach a note, flag, or tag to a shared authority document. "
        "The authority corpus stays global; the annotation is visible "
        "only to the calling tenant. `(kind, title)` must be unique "
        "per (tenant, authority) — re-posting the same pair returns "
        "409. Each mutation is audited as `authority_annotation.created`."
    ),
    status_code=status.HTTP_201_CREATED,
    tags=["authorities"],
)
def post_authority_annotation(
    authority_id: str,
    payload: AuthorityAnnotationCreateRequest,
    context: AuthorityAnnotator,
    session: DbSession,
) -> AuthorityAnnotationRecord:
    annotation = create_annotation(
        session,
        context=context,
        authority_id=authority_id,
        kind=payload.kind,
        title=payload.title,
        body=payload.body,
    )
    return _annotation_record(annotation)


@router.patch(
    "/annotations/{annotation_id}",
    response_model=AuthorityAnnotationRecord,
    summary="Update a tenant-private authority annotation",
    tags=["authorities"],
)
def patch_authority_annotation(
    annotation_id: str,
    payload: AuthorityAnnotationUpdateRequest,
    context: AuthorityAnnotator,
    session: DbSession,
) -> AuthorityAnnotationRecord:
    annotation = update_annotation(
        session,
        context=context,
        annotation_id=annotation_id,
        title=payload.title,
        body=payload.body,
        is_archived=payload.is_archived,
    )
    return _annotation_record(annotation)


@router.delete(
    "/annotations/{annotation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a tenant-private authority annotation",
    tags=["authorities"],
    responses={204: {"description": "Annotation deleted"}},
)
def delete_authority_annotation(
    annotation_id: str,
    context: AuthorityAnnotator,
    session: DbSession,
) -> None:
    delete_annotation(session, context=context, annotation_id=annotation_id)


@router.get(
    "/annotations",
    response_model=SavedAnnotationListResponse,
    summary="List every annotation this tenant has saved across the corpus",
    description=(
        "Saved-research history (BUG-030). Returns the calling tenant's "
        "annotations joined with authority preview fields so the UI can "
        "render the history page in one round trip. Newest first, capped "
        "server-side at 500 rows."
    ),
    tags=["authorities"],
)
def get_saved_annotations(
    context: CurrentContext,
    session: DbSession,
    include_archived: Annotated[bool, Query()] = False,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
) -> SavedAnnotationListResponse:
    pairs = list_tenant_annotations(
        session,
        context=context,
        include_archived=include_archived,
        limit=limit,
    )
    return SavedAnnotationListResponse(
        annotations=[
            SavedAuthorityAnnotationRecord(
                id=ann.id,
                authority_document_id=ann.authority_document_id,
                created_by_membership_id=ann.created_by_membership_id,
                kind=ann.kind,
                title=ann.title,
                body=ann.body,
                is_archived=ann.is_archived,
                created_at=ann.created_at,
                updated_at=ann.updated_at,
                authority_court_name=auth.court_name,
                authority_forum_level=auth.forum_level,
                authority_document_type=auth.document_type,
                authority_title=auth.title,
                authority_source=auth.source,
                authority_source_reference=auth.source_reference,
                authority_source_action=inspect_source_target_action(
                    auth.source_reference,
                    target_type="authority_document",
                    target_id=auth.id,
                    # FMB-01: was auth.source == "official" (statically dead).
                    verified=authority_source_verified(auth.source, auth.source_reference),
                ),
                authority_neutral_citation=auth.neutral_citation,
                authority_case_reference=auth.case_reference,
                authority_decision_date=auth.decision_date,
                authority_summary=auth.summary,
            )
            for ann, auth in pairs
        ]
    )


@router.get(
    "/dockets/lookup",
    response_model=PublicCaseDocketLookupResponse,
    summary="Look up a public court docket, identifiers, judgments, and appeal lineage",
)
def lookup_public_case_docket(
    context: AuthoritySearcher,
    session: DbSession,
    query: str = Query(min_length=2, max_length=255),
    identifier_kind: str | None = Query(default=None, max_length=40),
) -> PublicCaseDocketLookupResponse:
    del context
    from caseops_api.services.judicial_case_graph import lookup_case_graph_by_identifier

    result = lookup_case_graph_by_identifier(
        session,
        query=query,
        identifier_kind=identifier_kind,
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Public case docket not found.",
        )
    return PublicCaseDocketLookupResponse(**result)


@router.get(
    "/crawlers/sources",
    response_model=JudgmentCrawlerSourcesResponse,
    summary="List official zero-CAPTCHA Indian judgment & order crawler portals and corpus counts",
)
def get_judgment_crawler_sources(
    context: AuthoritySearcher,
    session: DbSession,
) -> JudgmentCrawlerSourcesResponse:
    del context
    from caseops_api.services.judgment_website_crawlers import list_judgment_crawler_sources

    return list_judgment_crawler_sources(session)


@router.post(
    "/crawlers/sync",
    response_model=JudgmentCrawlerSyncResponse,
    summary="Crawl official zero-CAPTCHA tribunal, regulator, SC, and HC portals into the corpus",
)
def post_judgment_crawler_sync(
    payload: JudgmentCrawlerSyncRequest,
    context: AuthorityIngester,
    session: DbSession,
) -> JudgmentCrawlerSyncResponse:
    from caseops_api.services.audit import record_audit
    from caseops_api.services.judgment_website_crawlers import sync_official_judgment_portals

    try:
        response = sync_official_judgment_portals(
            session,
            payload=payload,
            max_wall_seconds=40.0,
            requested_by_membership_id=context.membership.id,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    record_audit(
        session,
        company_id=context.company.id,
        action="authorities.crawler_synced",
        target_type="authority_crawler",
        actor_membership_id=context.membership.id,
        actor_label=context.user.email,
        metadata={
            "sources_requested": response.sources_requested,
            "total_discovered": response.total_discovered,
            "total_ingested": response.total_ingested,
            "total_skipped_existing": response.total_skipped_existing,
            "total_deferred_ocr": response.total_deferred_ocr,
            "total_failed": response.total_failed,
            "total_chunks_created": response.total_chunks_created,
        },
        commit=True,
    )
    return response


