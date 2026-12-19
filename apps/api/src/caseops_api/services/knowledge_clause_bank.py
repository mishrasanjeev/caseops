"""Firm Clause Bank, Deal Clause Miner, 26 Indian Corporate/Commercial Precedents Catalog,
and Market Standards Deal-Term Benchmarking Engine (Phase 3 — GAP-33, GAP-29).
"""

from __future__ import annotations

import base64
import io
import json
import math
import re
from typing import Any

from docx import Document as DocxDocument
from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from caseops_api.core.redaction import redact_provider_error
from caseops_api.db.models import (
    Draft,
    DraftStatus,
    DraftType,
    DraftVersion,
    FirmClause,
    Matter,
    Vault,
    VaultExtractionCell,
    VaultReviewTable,
)
from caseops_api.schemas.vaults_and_knowledge import (
    CategoricalBenchmark,
    CategoricalDistributionItem,
    CorporatePrecedentDetail,
    CorporatePrecedentListResponse,
    CorporatePrecedentSummary,
    FirmClauseCreateRequest,
    FirmClauseListResponse,
    FirmClauseRecord,
    InstantiatePrecedentRequest,
    InstantiatePrecedentResponse,
    MarketMetricPercentile,
    MarketStandardsResponse,
    MineClausesRequest,
    MineClausesResponse,
    PrecedentClauseSection,
    StatutoryChecklistItem,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.ooxml_redline import (
    resolve_or_create_drafting_matter,
    validate_docx_archive_bytes,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

# ReDoS-safe bounded regexes (zero leading \s*, zero nested quantifiers)
_CLAUSE_HEAD_RE = re.compile(
    r"^(?:ARTICLE|CLAUSE|SECTION)?\s*\d{1,2}(?:\.\d{1,2})?\s*[:.)-]\s*[A-Za-z]"
)
_PCT_NUM_RE = re.compile(
    r"\b(\d{1,3}(?:\.\d{1,2})?)\s*(?:%|(?:percent|per cent)\b)", re.IGNORECASE
)
_MONTHS_NUM_RE = re.compile(r"\b(\d{1,3})\s*months?\b", re.IGNORECASE)
_YEARS_NUM_RE = re.compile(r"\b(\d{1,2})\s*years?\b", re.IGNORECASE)
_DAYS_NUM_RE = re.compile(r"\b(\d{1,3})\s*(?:business\s+)?days?\b", re.IGNORECASE)
_MULT_FEES_RE = re.compile(r"\b(\d{1,2}(?:\.\d)?)\s*(?:x|times)\b", re.IGNORECASE)


# ---------------------------------------------------------------------------
# 1. Firm Clause Bank CRUD & Deal Clause Miner
# ---------------------------------------------------------------------------


def _serialize_firm_clause(row: FirmClause) -> FirmClauseRecord:
    return FirmClauseRecord(
        id=row.id,
        company_id=row.company_id,
        created_by_membership_id=row.created_by_membership_id,
        title=row.title,
        clause_category=row.clause_category,
        contract_type_key=row.contract_type_key,
        party_stance=row.party_stance,
        tier=row.tier,
        jurisdiction=row.jurisdiction,
        clause_text=row.clause_text,
        practice_note=row.practice_note,
        negotiation_rationale=row.negotiation_rationale,
        deal_metrics_json=row.deal_metrics_json,
        tags_json=row.tags_json,
        usage_count=row.usage_count,
        is_approved=row.is_approved,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def list_firm_clauses(
    session: Session,
    *,
    context: SessionContext,
    clause_category: str | None = None,
    party_stance: str | None = None,
    tier: str | None = None,
    contract_type_key: str | None = None,
    q: str | None = None,
) -> FirmClauseListResponse:
    stmt = select(FirmClause).where(FirmClause.company_id == context.company.id)
    if clause_category:
        stmt = stmt.where(FirmClause.clause_category == clause_category.strip())
    if party_stance:
        stmt = stmt.where(FirmClause.party_stance == party_stance.strip())
    if tier:
        stmt = stmt.where(FirmClause.tier == tier.strip())
    if contract_type_key:
        stmt = stmt.where(FirmClause.contract_type_key == contract_type_key.strip())

    rows = list(
        session.scalars(stmt.order_by(FirmClause.usage_count.desc(), FirmClause.created_at.desc()))
    )
    if q and q.strip():
        needle = q.strip().lower()
        rows = [
            r
            for r in rows
            if needle in r.title.lower()
            or needle in r.clause_text.lower()
            or needle in r.clause_category.lower()
            or (r.practice_note and needle in r.practice_note.lower())
        ]

    records = [_serialize_firm_clause(r) for r in rows]
    return FirmClauseListResponse(clauses=records, total_count=len(records))


def create_firm_clause(
    session: Session,
    *,
    context: SessionContext,
    payload: FirmClauseCreateRequest,
) -> FirmClauseRecord:
    clause = FirmClause(
        company_id=context.company.id,
        created_by_membership_id=context.membership.id,
        title=payload.title.strip(),
        clause_category=payload.clause_category.strip().lower(),
        contract_type_key=payload.contract_type_key.strip().lower()
        if payload.contract_type_key
        else None,
        party_stance=payload.party_stance,
        tier=payload.tier,
        jurisdiction=payload.jurisdiction.strip() or "India",
        clause_text=payload.clause_text.strip(),
        practice_note=payload.practice_note.strip() if payload.practice_note else None,
        negotiation_rationale=(
            payload.negotiation_rationale.strip() if payload.negotiation_rationale else None
        ),
        deal_metrics_json=payload.deal_metrics_json,
        tags_json=payload.tags_json,
        usage_count=0,
        is_approved=payload.is_approved,
    )
    session.add(clause)
    session.flush()
    record_from_context(
        session,
        context,
        action="knowledge.clause_created",
        target_type="firm_clause",
        target_id=clause.id,
        metadata={
            "clause_category": clause.clause_category,
            "party_stance": clause.party_stance,
            "tier": clause.tier,
        },
    )
    session.commit()
    session.refresh(clause)
    return _serialize_firm_clause(clause)


def _categorize_mined_block(heading: str, body: str) -> tuple[str, str, dict[str, Any], list[str]]:
    """Classify a mined clause block and extract quantitative deal metrics."""
    combined = f"{heading} {body}".lower()
    metrics: dict[str, Any] = {}
    tags: list[str] = []

    if any(k in combined for k in ("indemnif", "hold harmless", "de minimis", "basket")):
        category = "indemnification"
        pcts = [float(x) for x in _PCT_NUM_RE.findall(body)]
        if pcts:
            for val in pcts:
                if val >= 5.0 and "indemnity_cap_pct" not in metrics:
                    metrics["indemnity_cap_pct"] = val
                elif val < 5.0 and "basket_pct" not in metrics:
                    metrics["basket_pct"] = val
        if "tipping" in combined or "first rupee" in combined:
            metrics["basket_type"] = "Tipping / First-Rupee"
            tags.append("tipping-basket")
        elif "deductible" in combined or "excess" in combined:
            metrics["basket_type"] = "Deductible"
            tags.append("deductible-basket")
    elif any(
        k in combined for k in ("limitation of liability", "consequential", "aggregate liability")
    ):
        category = "limitation_of_liability"
        months = [int(x) for x in _MONTHS_NUM_RE.findall(body)]
        mults = [float(x) for x in _MULT_FEES_RE.findall(body)]
        if mults:
            metrics["liability_cap_multiple"] = mults[0]
        elif months:
            metrics["liability_cap_multiple"] = round(months[0] / 12.0, 2)
    elif any(k in combined for k in ("arbitrat", "governing law", "seat of", "jurisdiction")):
        category = "dispute_resolution"
        for seat in (
            "Mumbai",
            "New Delhi",
            "Delhi",
            "Bengaluru",
            "Bangalore",
            "Singapore",
            "Chennai",
            "Hyderabad",
        ):
            if seat.lower() in combined:
                norm_seat = (
                    "New Delhi"
                    if seat == "Delhi"
                    else (
                        "Bengaluru"
                        if seat == "Bangalore"
                        else ("SIAC Singapore" if seat == "Singapore" else seat)
                    )
                )
                metrics["arbitration_seat"] = norm_seat
                tags.append(norm_seat.lower().replace(" ", "-"))
                break
        if "laws of india" in combined or "indian law" in combined:
            metrics["governing_law"] = "Laws of India"
    elif any(k in combined for k in ("survival", "survive closing", "time limits")):
        category = "survival"
        months = [int(x) for x in _MONTHS_NUM_RE.findall(body)]
        years = [int(x) * 12 for x in _YEARS_NUM_RE.findall(body)]
        all_m = sorted([*months, *years])
        if all_m:
            metrics["general_survival_months"] = all_m[0]
            if len(all_m) > 1:
                metrics["fundamental_survival_months"] = all_m[-1]
    elif any(k in combined for k in ("terminat", "lock-in", "cure period")):
        category = "termination"
        days = [int(x) for x in _DAYS_NUM_RE.findall(body)]
        if days:
            metrics["cure_days"] = days[0]
    elif any(
        k in combined
        for k in ("data fiduciary", "data processor", "dpdp", "personal data", "cert-in")
    ):
        category = "data_protection"
        tags.append("dpdp-2023")
    elif any(k in combined for k in ("confidential", "non-disclosure")):
        category = "confidentiality"
    elif any(k in combined for k in ("non-compete", "non-solicitation", "restraint")):
        category = "restrictive_covenants"
    elif any(
        k in combined for k in ("intellectual property", "copyright", "royalty", "assignment")
    ):
        category = "intellectual_property"
    elif any(
        k in combined for k in ("change of control", "tag-along", "drag-along", "reserved matters")
    ):
        category = "governance_transfer"
    else:
        category = "commercial_general"

    # Determine tier recommendation from risk balance
    if any(w in combined for w in ("uncapped", "unlimited", "without cure", "sole discretion")):
        tier = "walk_away"
    elif any(w in combined for w in ("tipping", "50%", "36 months")):
        tier = "fallback_1"
    else:
        tier = "preferred"

    tags.append(category)
    return category, tier, metrics, tags


def mine_clauses_from_document(
    session: Session,
    *,
    context: SessionContext,
    payload: MineClausesRequest,
) -> MineClausesResponse:
    """Segment an approved `.docx` or contract text into categorized FirmClause records."""
    text = (payload.document_text or "").strip()
    if payload.docx_base64:
        try:
            raw = base64.b64decode(payload.docx_base64, validate=True)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid base64 encoding for docx_base64.",
            ) from exc
        validate_docx_archive_bytes(raw, filename=payload.source_filename or "mine_clauses.docx")
        try:
            doc = DocxDocument(io.BytesIO(raw))
            text = "\n\n".join(p.text.strip() for p in doc.paragraphs if p.text.strip())
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Cannot parse .docx for clause mining: {redact_provider_error(exc)}",
            ) from exc

    if not text:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide document_text or docx_base64 to mine clauses.",
        )

    low_head = text[:8000].lower()
    detected_type = payload.contract_type_key or (
        "spa"
        if "share purchase" in low_head
        else "sha"
        if "shareholders" in low_head
        else "msa"
        if "master services" in low_head or "subscription" in low_head
        else "lease"
        if "lease" in low_head or "leave and license" in low_head
        else "nda"
        if "non-disclosure" in low_head or "confidentiality" in low_head
        else "commercial"
    )

    # Split into logical clause blocks
    raw_paragraphs = [
        p.strip() for p in text.replace("\r\n", "\n").split("\n\n") if len(p.strip()) >= 35
    ]
    blocks: list[tuple[str, str]] = []
    for idx, para in enumerate(raw_paragraphs, start=1):
        lines = [ln.strip() for ln in para.splitlines() if ln.strip()]
        first = lines[0]
        if len(lines) > 1 and len(first) <= 100:
            heading = first.lstrip("#").strip()
            body = "\n".join(lines[1:]).strip()
        elif ":" in first[:75]:
            head_part, rest_part = para.split(":", 1)
            heading = head_part.lstrip("#").strip()
            body = para
        elif _CLAUSE_HEAD_RE.match(first):
            heading = first[:90]
            body = para
        else:
            heading = f"Clause {idx} — {' '.join(first.split()[:6])}"
            body = para
        if len(body) >= 35:
            blocks.append((heading[:240], body))

    mined_records: list[FirmClauseRecord] = []
    persisted_count = 0

    for heading, body in blocks[:30]:
        category, suggested_tier, metrics, tags = _categorize_mined_block(heading, body)
        if payload.persist_to_bank:
            row = FirmClause(
                company_id=context.company.id,
                created_by_membership_id=context.membership.id,
                title=heading,
                clause_category=category,
                contract_type_key=detected_type,
                party_stance=payload.party_stance,
                tier=suggested_tier,
                jurisdiction="India",
                clause_text=body,
                practice_note=f"Mined from {payload.filename} ({detected_type.upper()}).",
                negotiation_rationale=(
                    f"Extracted {suggested_tier.replace('_', ' ')} position "
                    f"for {payload.party_stance} stance."
                ),
                deal_metrics_json=metrics or None,
                tags_json=tags,
                usage_count=1,
                is_approved=True,
            )
            session.add(row)
            session.flush()
            persisted_count += 1
            mined_records.append(_serialize_firm_clause(row))
        else:
            now_dt = company_today(context.company)
            from datetime import UTC
            from datetime import datetime as _dt

            now_ts = _dt(now_dt.year, now_dt.month, now_dt.day, tzinfo=UTC)
            mined_records.append(
                FirmClauseRecord(
                    id=f"preview-{len(mined_records) + 1}",
                    company_id=context.company.id,
                    created_by_membership_id=context.membership.id,
                    title=heading,
                    clause_category=category,
                    contract_type_key=detected_type,
                    party_stance=payload.party_stance,
                    tier=suggested_tier,
                    jurisdiction="India",
                    clause_text=body,
                    practice_note=f"Preview mined from {payload.filename}.",
                    negotiation_rationale=None,
                    deal_metrics_json=metrics or None,
                    tags_json=tags,
                    usage_count=0,
                    is_approved=False,
                    created_at=now_ts,
                    updated_at=now_ts,
                )
            )

    if payload.persist_to_bank and persisted_count > 0:
        record_from_context(
            session,
            context,
            action="knowledge.clauses_mined",
            target_type="firm_clause_bank",
            target_id=context.company.id,
            metadata={
                "persisted_count": persisted_count,
                "detected_contract_type_key": detected_type,
            },
        )
        session.commit()

    return MineClausesResponse(
        detected_contract_type_key=detected_type,
        persisted_count=persisted_count,
        clauses=mined_records,
    )


# ---------------------------------------------------------------------------
# 2. 26 Attorney-Grade Indian Corporate, M&A & Commercial Precedents Catalog
# ---------------------------------------------------------------------------


def _build_precedent(
    *,
    key: str,
    title: str,
    short_code: str,
    practice_group: str,
    contract_type_key: str,
    default_party_stance: str,
    governing_statutes: list[str],
    stamp_duty_summary: str,
    summary: str,
    attorney_practice_notes: list[str],
    statutory_checklist: list[tuple[str, str]],
    core_sections: list[tuple[str, str, str, str]],
) -> dict[str, Any]:
    return {
        "precedent_key": key,
        "title": title,
        "short_code": short_code,
        "practice_group": practice_group,
        "contract_type_key": contract_type_key,
        "default_party_stance": default_party_stance,
        "governing_statutes": governing_statutes,
        "stamp_duty_summary": stamp_duty_summary,
        "summary": summary,
        "attorney_practice_notes": attorney_practice_notes,
        "statutory_checklist": [
            StatutoryChecklistItem(statute_or_regulator=st, requirement=req, mandatory=True)
            for st, req in statutory_checklist
        ],
        "sections": [
            PrecedentClauseSection(
                section_number=sec_no,
                heading=heading,
                body=body,
                practice_note=p_note,
            )
            for sec_no, heading, body, p_note in core_sections
        ],
    }


CORPORATE_PRECEDENTS_CATALOG: tuple[dict[str, Any], ...] = (
    _build_precedent(
        key="sha",
        title="Shareholders' Agreement (SHA)",
        short_code="SHA-IND",
        practice_group="M&A and Private Equity",
        contract_type_key="sha",
        default_party_stance="buyer",
        governing_statutes=[
            "Companies Act, 2013",
            "FEMA (Non-Debt Instruments) Rules, 2019",
            "Indian Contract Act, 1872",
        ],
        stamp_duty_summary=(
            "Adhesive/e-Stamp under Article 5 of applicable State Stamp "
            "Act (e.g., INR 500–0.2% in Maharashtra depending on capital "
            "commitment)."
        ),
        summary=(
            "Institutional PE/VC & strategic Shareholders' Agreement "
            "governing Board composition, Affirmative Vote Matters, ROFR, "
            "Tag/Drag-Along, Pre-emptive Rights, and Exit Waterfall."
        ),
        attorney_practice_notes=[
            (
                "Mirror all SHA share-transfer restrictions and Affirmative "
                "Vote Matters verbatim in the Amended Articles of Association "
                "(AoA) on Closing Date to ensure enforceability against the "
                "Company (V.B. Rangaraj / Vodafone International Holdings "
                "principle)."
            ),
            (
                "Ensure any Put Option in favour of a non-resident investor "
                "avoids an assured return prohibited under FEMA Non-Debt "
                "Instruments Rules, 2019 (cap at FMV determined per "
                "internationally accepted pricing methodology)."
            ),
        ],
        statutory_checklist=[
            (
                "Companies Act, 2013 Sec. 14",
                (
                    "Special Resolution & Form MGT-14 filing within 30 days to "
                    "entrench SHA provisions in Articles of Association."
                ),
            ),
            (
                "FEMA NDI Rules, 2019",
                (
                    "Verify sectoral cap, entry route, and DCF/fair-value pricing "
                    "certificate for non-resident parties."
                ),
            ),
            (
                "Indian Stamp Act / State Stamp Act",
                (
                    "Execute on adequately stamped e-Stamp paper prior to or at "
                    "signing in the state of execution."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Board Composition, Quorum & Observer Rights",
                (
                    "The Board of the Company shall comprise five (5) Directors, "
                    "of whom {{PARTY_A}} shall nominate two (2) Investor Nominee "
                    "Directors and {{PARTY_B}} (Promoters) shall nominate three "
                    "(3) Directors. No Board meeting quorum shall be valid unless "
                    "at least one (1) Investor Nominee Director is present "
                    "throughout."
                ),
                (
                    "Ensure adjourned quorum requires 7 days' notice and preserves "
                    "Reserved Matter veto even if Investor Director cannot attend."
                ),
            ),
            (
                "2",
                "Affirmative Vote / Reserved Matters",
                (
                    "Neither the Company nor any Subsidiary shall take any action "
                    "on Reserved Matters (including issuance of Securities, annual "
                    "budget variance >10%, related-party transactions, debt >INR "
                    "2,00,00,000, or key CXO changes) without the prior written "
                    "affirmative consent of {{PARTY_A}}."
                ),
                "Cross-reference Section 179 and Section 188 of the Companies Act, 2013.",
            ),
            (
                "3",
                "Lock-In, ROFR, Tag-Along & Drag-Along Rights",
                (
                    "Promoter Shares held by {{PARTY_B}} shall remain locked-in "
                    "for thirty-six (36) months. Any permitted transfer thereafter "
                    "is subject to {{PARTY_A}}'s Right of First Refusal (ROFR) and "
                    "proportional/full Tag-Along Right (100% Tag on Change of "
                    "Control)."
                ),
                "Specify 30-day ROFR acceptance window and cash-only offer equivalence.",
            ),
            (
                "4",
                "Exit Waterfall, IPO & Governing Law",
                (
                    "The Company and Promoters shall provide an Exit via Qualified "
                    "IPO within sixty (60) months, failing which {{PARTY_A}} may "
                    "exercise Strategic Sale / Drag-Along Rights. Governed by "
                    "Indian law with MCIA arbitration seated in {{CITY}}, India."
                ),
                "Avoid guaranteed IRR language for foreign investors under FEMA.",
            ),
        ],
    ),
    _build_precedent(
        key="spa",
        title="Share Purchase Agreement (SPA)",
        short_code="SPA-IND",
        practice_group="M&A and Private Equity",
        contract_type_key="spa",
        default_party_stance="buyer",
        governing_statutes=[
            "Companies Act, 2013",
            "Income-tax Act, 1961 (Sec. 281 & 56(2)(x))",
            "FEMA NDI Rules, 2019",
        ],
        stamp_duty_summary=(
            "0.015% share transfer stamp duty on consideration under "
            "amended Indian Stamp Act Section 9A (collected via depository "
            "on demat transfer) + agreement stamp duty."
        ),
        summary=(
            "Secondary acquisition Share Purchase Agreement with "
            "Conditions Precedent, Standstill Covenants, Section 281 Tax "
            "NOC / Indemnity, De Minimis & Basket, and Closing "
            "deliverables."
        ),
        attorney_practice_notes=[
            (
                "Require either a valid Section 281 Income-tax Act NOC prior "
                "to Closing OR a Chartered Accountant pending-proceedings "
                "certificate backed by specific ring-fenced Tax Indemnity & "
                "Escrow."
            ),
            (
                "Verify Rule 11UA valuation under Section 56(2)(x) of the "
                "Income-tax Act, 1961 to eliminate deemed-gift tax exposure on "
                "the Buyer."
            ),
        ],
        statutory_checklist=[
            (
                "Income-tax Act Sec. 281 & 56(2)(x)",
                (
                    "CA Rule 11UA valuation report + Seller Sec. 281 tax status "
                    "certificate + TRC/Form 10F if non-resident Seller."
                ),
            ),
            (
                "FEMA Form FC-TRS",
                (
                    "File Form FC-TRS on RBI FIRMS portal within 60 days of "
                    "remittance/transfer for cross-border leg."
                ),
            ),
            (
                "Depository / Companies Act Sec. 56",
                (
                    "Execute DIS / demat off-market transfer instruction; note "
                    "mandatory dematerialization for private companies under Rule "
                    "9B PAS Rules."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Sale and Purchase of Sale Shares & Consideration",
                (
                    "On the Closing Date, {{PARTY_B}} (Seller) shall sell and "
                    "transfer 100% legal and beneficial title to the Sale Shares "
                    "free from all Encumbrances to {{PARTY_A}} (Buyer) for the "
                    "aggregate Purchase Price wired via RTGS."
                ),
                "Hold back 10%–15% in Escrow for 18 months against warranty/tax claims.",
            ),
            (
                "2",
                "Conditions Precedent & Pre-Closing Standstill",
                (
                    "Closing is conditional upon lender/customer Change-of-Control "
                    "consents, absence of any Material Adverse Effect, and CA Rule "
                    "11UA & Sec. 281 certificates. Between Execution and Closing, "
                    "Seller shall operate strictly in the ordinary course."
                ),
                "Define quantitative MAE threshold (e.g., >15% EBITDA or revenue drop).",
            ),
            (
                "3",
                "Indemnification Cap, Basket & Survival",
                (
                    "Seller shall indemnify {{PARTY_A}} against all Losses from "
                    "Warranty/Tax breaches. General Warranties survive 24 months "
                    "(capped at 25% of Purchase Price; De Minimis 0.1%; Tipping "
                    "Basket 1%); Fundamental Title & Tax Warranties survive 84 "
                    "months capped at 100%."
                ),
                (
                    "84 months aligns with extended reassessment window under "
                    "Section 148A Income-tax Act."
                ),
            ),
            (
                "4",
                "Governing Law & Institutional Arbitration",
                (
                    "Governed by the laws of India. Disputes referred to "
                    "3-arbitrator MCIA arbitration seated in {{CITY}}, India."
                ),
                "Include interim relief preservation under Section 9 of the Arbitration Act, 1996.",
            ),
        ],
    ),
    _build_precedent(
        key="ssa",
        title="Share Subscription Agreement (SSA)",
        short_code="SSA-IND",
        practice_group="M&A and Private Equity",
        contract_type_key="spa",
        default_party_stance="buyer",
        governing_statutes=[
            "Companies Act, 2013 (Sec. 42 & 62)",
            "FEMA NDI Rules, 2019",
            "Income-tax Act, 1961",
        ],
        stamp_duty_summary=(
            "0.005% debenture/share issue stamp duty under Indian Stamp "
            "Act Sec. 9A on allotment + agreement e-Stamp."
        ),
        summary=(
            "Primary capital infusion Share Subscription Agreement for "
            "Equity / CCPS allotment under Section 42 Private Placement."
        ),
        attorney_practice_notes=[
            (
                "Subscription monies MUST land in a dedicated separate Bank "
                "Account under Section 42(6) of the Companies Act, 2013 and "
                "CANNOT be utilized until Form PAS-3 Return of Allotment is "
                "filed with the ROC."
            ),
        ],
        statutory_checklist=[
            (
                "Companies Act Sec. 42 & PAS-4",
                (
                    "Issue serially numbered Form PAS-4 Private Placement Offer "
                    "cum Application Letter after MGT-14 filing of Special "
                    "Resolution."
                ),
            ),
            (
                "Companies Act Sec. 42(6) & PAS-3",
                (
                    "Allot within 60 days in demat form and file Form PAS-3 within "
                    "15 days of allotment prior to utilizing proceeds."
                ),
            ),
            (
                "FEMA Form FC-GPR",
                (
                    "Report foreign allotment in Form FC-GPR on RBI FIRMS portal "
                    "within 30 days of allotment."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Subscription & Allotment of Subscription Securities",
                (
                    "Subject to satisfaction of CPs, {{PARTY_A}} (Investor) agrees "
                    "to subscribe to, and {{PARTY_B}} (Company) agrees to issue "
                    "and allot in dematerialized form, the Subscription CCPS free "
                    "of Encumbrances."
                ),
                "Attach CCPS Conversion & Anti-Dilution Terms as Schedule.",
            ),
            (
                "2",
                "Dedicated Section 42 Escrow Account & End-Use Covenant",
                (
                    "Subscription funds shall be remitted solely into the "
                    "designated Section 42(6) separate bank account and utilized "
                    "strictly for approved growth capex and working capital."
                ),
                "Prohibit repayment of promoter loans without explicit consent.",
            ),
            (
                "3",
                "Company & Promoter Warranties and Indemnity",
                (
                    "The Company and Promoters jointly and severally warrant "
                    "corporate authority, capitalization table accuracy, IP "
                    "ownership, and statutory compliance, indemnifying {{PARTY_A}} "
                    "up to 100% of Subscription Amount for Fundamental/Fraud "
                    "claims."
                ),
                (
                    "Include gross-up clause so Company indemnity payment does not "
                    "dilute Investor's own stake."
                ),
            ),
        ],
    ),
    _build_precedent(
        key="apa",
        title="Asset Purchase Agreement (APA)",
        short_code="APA-IND",
        practice_group="M&A and Private Equity",
        contract_type_key="spa",
        default_party_stance="buyer",
        governing_statutes=[
            "CGST Act, 2017",
            "Transfer of Property Act, 1882",
            "Industrial Disputes Act, 1947 (Sec. 25FF)",
        ],
        stamp_duty_summary=(
            "Itemized stamp duty per asset class: movable delivery assets "
            "vs conveyance duty on immovable/intangible assets in situs "
            "state."
        ),
        summary=(
            "Cherry-picked itemized Asset Purchase Agreement ring-fencing "
            "excluded historical liabilities while transferring selected "
            "equipment, IP, and contracts."
        ),
        attorney_practice_notes=[
            (
                "Unlike a slump sale, itemized asset transfers attract GST per "
                "HSN/SAC tariff rate on each asset transferred; ensure "
                "explicit GST tax invoice and ITC eligibility covenants."
            ),
        ],
        statutory_checklist=[
            (
                "CGST Act, 2017",
                (
                    "Itemized tax invoice per asset HSN/SAC code and Buyer GST ITC "
                    "reconciliation warranty."
                ),
            ),
            (
                "Companies Act Sec. 180(1)(a)",
                (
                    "Seller Shareholder Special Resolution if assets constitute an "
                    "'undertaking' (>20% net worth/income)."
                ),
            ),
            (
                "Income-tax Act Sec. 281",
                (
                    "Obtain Seller Section 281 NOC so tax authorities cannot void "
                    "transfer of capital assets."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Transfer of Acquired Assets & Ring-Fenced Excluded Liabilities",
                (
                    "{{PARTY_B}} transfers sole title in the Acquired Assets "
                    "listed in Schedule A to {{PARTY_A}}. All pre-Closing taxes, "
                    "litigation, debt, and statutory dues remain Excluded "
                    "Liabilities of {{PARTY_B}}."
                ),
                (
                    "Avoid transferring the whole undertaking for lump-sum if "
                    "itemized tax basis is intended."
                ),
            ),
            (
                "2",
                "Allocated Purchase Price & GST Invoicing",
                (
                    "Consideration is allocated asset-by-asset per Schedule B plus "
                    "applicable GST against valid e-Invoices uploaded on GSTN."
                ),
                "Hold back GST portion until reflected in Buyer's GSTR-2B.",
            ),
            (
                "3",
                "Novation of Assumed Contracts & Employee Continuity",
                (
                    "Parties shall execute tripartite novation deeds for Assumed "
                    "Contracts; transferring employees receive uninterrupted "
                    "service credit under Sec. 25FF."
                ),
                (
                    "Specify interim back-to-back pass-through arrangement for "
                    "delayed counterparty consents."
                ),
            ),
        ],
    ),
    _build_precedent(
        key="bta_slump_sale",
        title="Business Transfer Agreement (Slump Sale)",
        short_code="BTA-SLUMP",
        practice_group="M&A and Private Equity",
        contract_type_key="spa",
        default_party_stance="buyer",
        governing_statutes=[
            "Income-tax Act, 1961 Sec. 2(42C) & Sec. 50B",
            "CGST Notification 12/2017 Entry 2",
            "Companies Act Sec. 180(1)(a)",
        ],
        stamp_duty_summary=(
            "Conveyance stamp duty on lump-sum business consideration "
            "under applicable State Stamp Act."
        ),
        summary=(
            "Going-concern Business Transfer Agreement structured as a "
            "tax-neutral GST-exempt Slump Sale under Section 2(42C) and "
            "Section 50B."
        ),
        attorney_practice_notes=[
            (
                "NEVER assign individual values to separate assets in the BTA "
                "or schedules (except solely for stamp-duty adjudication with "
                "an explicit Section 2(42C) disclaimer), otherwise slump-sale "
                "characterization and GST going-concern exemption can be lost!"
            ),
        ],
        statutory_checklist=[
            (
                "Income-tax Act Sec. 2(42C) & Rule 11UAE",
                (
                    "Lump-sum consideration without individual asset valuation; "
                    "Form 3CEA Chartered Accountant net-worth report under Sec. "
                    "50B."
                ),
            ),
            (
                "CGST Notification 12/2017 (Sl. No. 2)",
                (
                    "Transfer of independent going-concern undertaking is exempt "
                    "from GST; file ITC-02 for unutilized input tax credit "
                    "transfer."
                ),
            ),
            (
                "Industrial Disputes Act Sec. 25FF",
                (
                    "Ensure terms no less favorable, continuous service "
                    "recognition, and gratuity/PF fund transfer."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Going-Concern Slump Sale of Transferred Undertaking",
                (
                    "{{PARTY_B}} sells and transfers the Business Undertaking "
                    "lock, stock, and barrel on an 'as-is going-concern' "
                    "slump-sale basis within Section 2(42C) of the Income-tax Act, "
                    "1961 to {{PARTY_A}} for a single lump-sum Consideration."
                ),
                "Include explicit Sec. 2(42C) stamp-duty-only allocation proviso.",
            ),
            (
                "2",
                "Transfer of Employees, Statutory Funds & ITC-02",
                (
                    "All Undertaking Employees transfer with continuity of service "
                    "under Section 25FF; {{PARTY_B}} shall file GST Form ITC-02 to "
                    "transfer unutilized ITC to {{PARTY_A}}."
                ),
                "Verify PF/EPFO and Gratuity trust transfer timelines.",
            ),
            (
                "3",
                "Working Capital True-Up, Indemnity & Arbitration",
                (
                    "Closing Consideration is subject to post-Closing Net Working "
                    "Capital adjustment; Seller indemnifies pre-Closing tax and "
                    "undisclosed liabilities. Seated in {{CITY}}."
                ),
                "Cap general business warranties at 25% and pre-Closing tax at 100%.",
            ),
        ],
    ),
    _build_precedent(
        key="msa",
        title="Master Services Agreement (MSA)",
        short_code="MSA-IND",
        practice_group="Technology and Commercial",
        contract_type_key="msa",
        default_party_stance="customer",
        governing_statutes=[
            "Indian Contract Act, 1872",
            "Copyright Act, 1957 (Sec. 17 & 19)",
            "CGST Act, 2017",
        ],
        stamp_duty_summary=(
            "Commercial service agreement stamp duty (typically INR "
            "200–500 or 0.1%–0.2% depending on State Stamp Act)."
        ),
        summary=(
            "Enterprise Master Services Agreement governing multi-SOW "
            "professional IT/consulting deliverables, acceptance testing, "
            "foreground IP assignment, and 12m liability cap."
        ),
        attorney_practice_notes=[
            (
                "Under Section 17 & 19(5)/(6) of the Copyright Act, 1957, "
                "independent contractor deliverables DO NOT vest automatically "
                "in the Customer unless explicitly assigned in writing stating "
                "'perpetual' and 'worldwide'."
            ),
        ],
        statutory_checklist=[
            (
                "Copyright Act Sec. 19(5) & 19(6)",
                (
                    "State 'perpetual and worldwide' assignment of deliverables "
                    "and waive Sec. 19(4) 1-year non-use lapse."
                ),
            ),
            (
                "Income-tax Act Sec. 194J / 194C",
                (
                    "Specify TDS deduction rate and MSME Udyam 45-day payment "
                    "compliance under Sec. 43B(h)."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Statements of Work, Acceptance Testing & SLA",
                (
                    "{{PARTY_B}} (Service Provider) shall deliver Services per "
                    "executed SOWs. {{PARTY_A}} (Customer) has fifteen (15) "
                    "Business Days to accept or reject Deliverables for material "
                    "non-conformity."
                ),
                "Link milestone invoices strictly to signed Acceptance Certificates.",
            ),
            (
                "2",
                "Perpetual Worldwide Deliverable IP Assignment",
                (
                    "Upon creation, all Foreground IP and Deliverables vest "
                    "exclusively in {{PARTY_A}} worldwide and in perpetuity, "
                    "waiving Section 19(4) of the Copyright Act, 1957; Background "
                    "IP receives a perpetual royalty-free embedded license."
                ),
                "Include third-party OSS compliance and IP infringement indemnity.",
            ),
            (
                "3",
                "Invoicing, GST, TDS & Limitation of Liability",
                (
                    "Undisputed GST-compliant invoices payable within 30 days net "
                    "of Sec. 194J/194C TDS. Aggregate liability capped at 12 "
                    "months' Fees, with super-cap carve-outs for IP, "
                    "Confidentiality, and DPDP breaches. Seated in {{CITY}}."
                ),
                "Withhold GST component if Vendor defaults on GSTR-1 / GSTR-3B filing.",
            ),
        ],
    ),
    _build_precedent(
        key="enterprise_saas",
        title="Enterprise SaaS Subscription Agreement",
        short_code="SAAS-IND",
        practice_group="Technology and Commercial",
        contract_type_key="msa",
        default_party_stance="customer",
        governing_statutes=[
            "Indian Contract Act, 1872",
            "Information Technology Act, 2000",
            "Digital Personal Data Protection Act, 2023",
        ],
        stamp_duty_summary=(
            "Standard commercial agreement e-Stamp (INR 200–500 across major Indian states)."
        ),
        summary=(
            "Cloud SaaS subscription contract featuring 99.9% uptime SLA, "
            "chronic-outage exit right, Customer Data ownership, CERT-In "
            "6h breach SLA, and renewal price-uplift cap."
        ),
        attorney_practice_notes=[
            (
                "Ensure SLA service credits are NOT the 'sole and exclusive "
                "remedy' when chronic downtime (e.g., <99.0% in 2 consecutive "
                "months) renders the SaaS platform unusable — preserve a "
                "penalty-free termination + pro-rata prepaid refund right!"
            ),
        ],
        statutory_checklist=[
            (
                "CERT-In Directions (April 2022)",
                "Mandatory 6-hour cyber incident reporting + 180-day ICT log retention in India.",
            ),
            (
                "DPDP Act, 2023",
                (
                    "Attach Data Processing Addendum governing personal data "
                    "hosted on cloud infrastructure."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Cloud Subscription Grant, 99.9% Uptime SLA & Chronic Failure Exit",
                (
                    "{{PARTY_B}} grants {{PARTY_A}} a subscription to access the "
                    "Platform at >=99.9% monthly uptime. Chronic failure (<99.0% "
                    "in 2 consecutive months) entitles {{PARTY_A}} to terminate "
                    "immediately with full pro-rata refund of prepaid Subscription "
                    "Fees."
                ),
                "Cap annual renewal CPI/price uplift at 5%–7%.",
            ),
            (
                "2",
                "Customer Data Ownership, AI Training Prohibition & Exit Export",
                (
                    "{{PARTY_A}} retains 100% ownership of Customer Data. "
                    "{{PARTY_B}} shall NEVER use Customer Data to train "
                    "multi-tenant foundation models and shall provide "
                    "machine-readable JSON/Parquet export within 30 days of expiry."
                ),
                "Require cryptographic erasure certificate post-export.",
            ),
            (
                "3",
                "Security, Indemnity & Super-Cap Liability",
                (
                    "ISO 27001 / SOC 2 Type II controls + 6-hour CERT-In breach "
                    "notice. General liability cap 1x annual subscription fees; 3x "
                    "super-cap for data breach/confidentiality; uncapped "
                    "third-party IP indemnity. Seated in {{CITY}}."
                ),
                "Verify cloud region residency (Mumbai / Hyderabad AWS/GCP/Azure regions).",
            ),
        ],
    ),
    _build_precedent(
        key="dpdp_dpa",
        title="DPDP Act Data Processing Addendum (DPA)",
        short_code="DPA-DPDP",
        practice_group="Privacy, AI and Cyber",
        contract_type_key="msa",
        default_party_stance="customer",
        governing_statutes=[
            "Digital Personal Data Protection Act, 2023",
            "Information Technology Act, 2000 (Sec. 43A & 70B)",
            "CERT-In Cyber Security Directions, 2022",
        ],
        stamp_duty_summary="Supplemental addendum e-Stamp (INR 100–500 per State Stamp Act).",
        summary=(
            "Statutory Data Fiduciary–Data Processor Addendum aligned with "
            "India's Digital Personal Data Protection Act, 2023 and "
            "CERT-In 6-hour reporting."
        ),
        attorney_practice_notes=[
            (
                "Under Section 8(1) of the DPDP Act, 2023, the Data Fiduciary "
                "remains strictly liable before the Data Protection Board of "
                "India (penalties up to INR 250 Crore) even when breach occurs "
                "at the Data Processor — flow down full statutory indemnity!"
            ),
        ],
        statutory_checklist=[
            (
                "DPDP Act Sec. 8(2) & 8(5)",
                (
                    "Valid contract binding Data Processor + reasonable "
                    "technical/organizational security safeguards."
                ),
            ),
            (
                "DPDP Act Sec. 8(6) & CERT-In",
                (
                    "6-hour breach notice enabling timely notification to Data "
                    "Protection Board, CERT-In, and Data Principals."
                ),
            ),
            (
                "DPDP Act Sec. 8(7) & Sec. 16",
                (
                    "Mandatory erasure upon consent withdrawal/purpose completion "
                    "+ Central Govt restricted-country transfer compliance."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Fiduciary Instructions & Purpose Limitation",
                (
                    "{{PARTY_A}} acts as Data Fiduciary and {{PARTY_B}} acts "
                    "strictly as Data Processor under Section 8(2) of the DPDP "
                    "Act, 2023, processing Digital Personal Data solely per "
                    "documented instructions."
                ),
                "Prohibit secondary monetization, profiling, or aggregation.",
            ),
            (
                "2",
                "Reasonable Security Safeguards & 6-Hour Breach Reporting",
                (
                    "{{PARTY_B}} shall enforce AES-256/TLS 1.3 encryption, RBAC, "
                    "and 180-day logs in India, and report any Personal Data "
                    "Breach or CERT-In incident within six (6) hours with forensic "
                    "IOCs."
                ),
                "Include annual SOC 2 / audit inspection rights.",
            ),
            (
                "3",
                "Sub-Processors, Cross-Border Residency & Erasure",
                (
                    "No Sub-Processor engagement or transfer outside India without "
                    "{{PARTY_A}}'s prior written consent and Section 16 "
                    "compliance. Upon termination or Data Principal erasure "
                    "request, purge all copies within 7 days."
                ),
                "Flow down statutory penalty indemnity up to super-cap.",
            ),
        ],
    ),
    _build_precedent(
        key="mutual_nda",
        title="Mutual Non-Disclosure Agreement (Mutual NDA)",
        short_code="NDA-MUT",
        practice_group="Corporate and Commercial",
        contract_type_key="nda",
        default_party_stance="neutral",
        governing_statutes=[
            "Indian Contract Act, 1872",
            "Specific Relief Act, 1963 (Sec. 37 & 38)",
        ],
        stamp_duty_summary="INR 100–500 general agreement e-Stamp.",
        summary=(
            "Balanced bilateral NDA for commercial partnerships, vendor "
            "evaluations, and joint technology explorations."
        ),
        attorney_practice_notes=[
            (
                "Explicitly exclude 'residuals / unaided memory' rights and "
                "acknowledge irreparable harm under the Specific Relief Act, "
                "1963 to support ex-parte ad-interim injunctive relief."
            ),
        ],
        statutory_checklist=[
            (
                "Specific Relief Act Sec. 37–38",
                (
                    "Express acknowledgment that monetary damages are inadequate "
                    "to support interim injunction."
                ),
            ),
            (
                "SEBI PIT Regulations, 2015",
                "Include UPSI notice if either party is a listed Indian company.",
            ),
        ],
        core_sections=[
            (
                "1",
                "Mutual Definition of Confidential Information & Exclusions",
                (
                    "Confidential Information covers all business, financial, "
                    "technical, and product disclosures between {{PARTY_A}} and "
                    "{{PARTY_B}} (oral disclosures confirmed within 15 days), "
                    "subject to standard public-domain/independent-development "
                    "exclusions."
                ),
                "No marking requirement for electronic data room files.",
            ),
            (
                "2",
                "Strict Non-Use, Need-to-Know & No Residuals",
                (
                    "Receiving Party shall restrict access to Representatives "
                    "under equivalent confidentiality solely for the Permitted "
                    "Purpose, with zero unaided-memory residuals right."
                ),
                "Require prompt notice of compelled judicial/regulatory disclosure.",
            ),
            (
                "3",
                "3-Year Survival, Return/Destruction & Injunctive Relief",
                (
                    "Obligations survive three (3) years post-expiry (perpetual "
                    "for trade secrets). Courts at {{CITY}} may grant immediate "
                    "injunctive relief pending arbitration."
                ),
                "Carve out immutable automated disaster-recovery backups.",
            ),
        ],
    ),
    _build_precedent(
        key="one_way_ma_nda",
        title="One-Way M&A Data-Room NDA",
        short_code="NDA-MA",
        practice_group="M&A and Private Equity",
        contract_type_key="nda",
        default_party_stance="seller",
        governing_statutes=[
            "Indian Contract Act, 1872",
            "SEBI (Prohibition of Insider Trading) Regulations, 2015",
        ],
        stamp_duty_summary="INR 200–500 e-Stamp in execution state.",
        summary=(
            "Sell-side M&A auction / VDR NDA including deal-team "
            "ring-fencing, financing-source restrictions, 18-month "
            "employee non-poach, and listed-target standstill."
        ),
        attorney_practice_notes=[
            (
                "Prohibit the prospective bidder from locking up debt/equity "
                "financing sources on an exclusive basis without Seller's "
                "consent, preserving competitive auction tension."
            ),
        ],
        statutory_checklist=[
            (
                "SEBI PIT Regulations Reg. 3(3)",
                (
                    "Board 'legitimate purpose' determination & Structured Digital "
                    "Database (SDD) entry before sharing UPSI."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Evaluation Material, Deal Existence & Financing Lock-Up Ban",
                (
                    "{{PARTY_B}} (Bidder) shall keep all VDR Evaluation Material "
                    "and the existence of discussions with {{PARTY_A}} "
                    "confidential, and shall not enter exclusive debt/equity "
                    "financing arrangements."
                ),
                "Include affiliate clean-team protocol for competitively sensitive pricing.",
            ),
            (
                "2",
                "18-Month Non-Solicitation & Standstill",
                (
                    "For eighteen (18) months, {{PARTY_B}} shall not solicit "
                    "senior management of {{PARTY_A}} or acquire securities "
                    "outside a Board-approved transaction."
                ),
                "Carve out bona-fide general public job advertisements.",
            ),
            (
                "3",
                "VDR Purge & Specific Enforcement",
                (
                    "Upon written notice from {{PARTY_A}}, {{PARTY_B}} shall purge "
                    "all VDR extracts within 5 Business Days and deliver a "
                    "Managing Director destruction certificate. Seated in {{CITY}}."
                ),
                "Exclude Seller accuracy warranty until definitive SPA.",
            ),
        ],
    ),
    _build_precedent(
        key="rupee_term_loan",
        title="Rupee Term Loan / Credit Facility Agreement",
        short_code="RTL-FIN",
        practice_group="Banking and Finance",
        contract_type_key="credit_facility",
        default_party_stance="neutral",
        governing_statutes=[
            "Companies Act, 2013 (Sec. 77, 179, 180(1)(c))",
            "RBI Fair Lending Practice — Penal Charges Circular 2023",
            "SARFAESI Act, 2002",
        ],
        stamp_duty_summary=(
            "Loan agreement stamp duty per State Stamp Act + separate "
            "ad-valorem duty on security/mortgage deeds."
        ),
        summary=(
            "Institutional Rupee Term Loan Facility covering MCLR/Repo "
            "benchmark interest, RBI-compliant non-compounded penal "
            "charges, financial covenants, and Events of Default."
        ),
        attorney_practice_notes=[
            (
                "Per RBI's August 2023 Fair Lending Practice circular "
                "(effective Jan/Apr 2024), defaults MUST attract "
                "non-capitalized 'Penal Charges' rather than compounded 'Penal "
                "Interest' added to the rate of interest!"
            ),
        ],
        statutory_checklist=[
            (
                "Companies Act Sec. 180(1)(c) & 180(1)(a)",
                (
                    "Special Resolution if borrowings exceed paid-up capital + "
                    "free reserves + securities premium."
                ),
            ),
            (
                "Companies Act Sec. 77 (Form CHG-1)",
                "Register security charge with ROC within 30 days of creation.",
            ),
            (
                "Information Utility (NeSL)",
                "Submit financial debt record to NeSL IU under IBC regulations.",
            ),
        ],
        core_sections=[
            (
                "1",
                "Sanctioned Facility, Drawdown CPs & Repayment Schedule",
                (
                    "{{PARTY_A}} (Lender) makes available the Rupee Term Loan "
                    "Facility to {{PARTY_B}} (Borrower) repayable in quarterly "
                    "installments after moratorium."
                ),
                "Verify Sec. 281 Income-tax NOC prior to security creation.",
            ),
            (
                "2",
                "Benchmark Interest & RBI-Compliant Non-Compounded Penal Charges",
                (
                    "Interest accrues at Lender's 6M MCLR plus agreed Spread "
                    "payable monthly. Payment/covenant defaults attract "
                    "transparent non-capitalized Penal Charges (zero compounding)."
                ),
                "Include transparent interest reset notice.",
            ),
            (
                "3",
                "Financial Covenants, Cross-Default & Events of Default",
                (
                    "Borrower shall maintain DSCR >= 1.30x and Total Debt/EBITDA "
                    "<= 3.25x. Cross-default applies above INR 2,50,00,000 with a "
                    "15-day cure window for non-payment technical defaults. "
                    "Courts/DRT at {{CITY}}."
                ),
                "Preserve statutory SARFAESI & IBC remedies alongside jurisdiction clause.",
            ),
        ],
    ),
    _build_precedent(
        key="deed_of_hypothecation",
        title="Deed of Hypothecation",
        short_code="HYP-FIN",
        practice_group="Banking and Finance",
        contract_type_key="credit_facility",
        default_party_stance="neutral",
        governing_statutes=[
            "Companies Act, 2013 (Sec. 77)",
            "SARFAESI Act, 2002 (Sec. 20 CERSAI)",
            "Indian Stamp Act / State Stamp Acts",
        ],
        stamp_duty_summary=(
            "Ad-valorem stamp duty under Article 6 / Article 40 of "
            "applicable State Stamp Act (often capped, e.g., 0.1%–0.3% up "
            "to state ceiling)."
        ),
        summary=(
            "First pari-passu / exclusive floating & fixed hypothecation "
            "over current assets, receivables, book debts, and movable "
            "plant & machinery."
        ),
        attorney_practice_notes=[
            (
                "An unregistered corporate hypothecation is VOID against a "
                "liquidator / Resolution Professional under Section 77(3) of "
                "the Companies Act, 2013 and loses secured-creditor waterfall "
                "priority under Section 53 IBC!"
            ),
        ],
        statutory_checklist=[
            (
                "ROC Form CHG-1",
                (
                    "File within 30 days of execution; obtain Certificate of "
                    "Registration of Charge (CHG-2)."
                ),
            ),
            (
                "CERSAI Registration",
                (
                    "Register movable hypothecation security interest on CERSAI "
                    "portal under SARFAESI Sec. 20."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Creation of First Charge by Way of Hypothecation",
                (
                    "{{PARTY_B}} (Borrower) hereby hypothecates by way of first "
                    "exclusive/pari-passu charge all Present and Future "
                    "Receivables, Inventory, and Movable Machinery in favour of "
                    "{{PARTY_A}} (Lender/Security Trustee)."
                ),
                "Permit ordinary-course inventory sales until Event of Default notice.",
            ),
            (
                "2",
                "Insurance, Inspection & Mandatory ROC / CERSAI Perfection",
                (
                    "Borrower shall maintain comprehensive replacement-value "
                    "insurance endorsed to {{PARTY_A}} and perfect ROC Form CHG-1 "
                    "and CERSAI filings within 15 days."
                ),
                "Make CHG-2 certificate a condition subsequent with strict default trigger.",
            ),
            (
                "3",
                "Crystallization & Enforcement Upon Event of Default",
                (
                    "Upon an uncured Event of Default, floating charge "
                    "crystallizes automatically and {{PARTY_A}} may appoint a "
                    "receiver or enforce under SARFAESI Act, 2002. Jurisdiction: "
                    "{{CITY}}."
                ),
                "Ensure Power of Attorney clause is properly stamped.",
            ),
        ],
    ),
    _build_precedent(
        key="commercial_office_lease",
        title="Commercial Office Lease Deed",
        short_code="LSE-COM",
        practice_group="Real Estate",
        contract_type_key="lease",
        default_party_stance="tenant",
        governing_statutes=[
            "Transfer of Property Act, 1882 (Sec. 105–111)",
            "Registration Act, 1908 (Sec. 17(1)(d))",
            "State Stamp Acts",
        ],
        stamp_duty_summary=(
            "Ad-valorem lease stamp duty on average annual rent + security "
            "deposit (typically 2%–5%) + compulsory Sub-Registrar "
            "registration for term >11 months."
        ),
        summary=(
            "Registered Grade-A commercial office/IT-park Lease Deed "
            "covering carpet area, fit-out rent-free window, 3-year "
            "lock-in, 15% triennial escalation, and title warranties."
        ),
        attorney_practice_notes=[
            (
                "Any lease exceeding 1 year MUST be compulsorily registered "
                "under Section 17(1)(d) of the Registration Act, 1908; an "
                "unregistered multi-year lease is inadmissible to prove lease "
                "term or lock-in (Section 49) and operates merely "
                "month-to-month!"
            ),
        ],
        statutory_checklist=[
            (
                "Registration Act Sec. 17(1)(d)",
                (
                    "Compulsory registration before Sub-Registrar of Assurances "
                    "within 4 months of execution."
                ),
            ),
            (
                "Income-tax Act Sec. 194-I & CGST",
                "10% TDS on building rent + 18% GST on commercial leasing.",
            ),
            (
                "Occupancy Certificate & Fire NOC",
                (
                    "Verify valid Municipal OC, commercial zoning, and fire safety "
                    "NOC as Schedule annexures."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Demise, 60-Day Rent-Free Fit-Out & Term",
                (
                    "{{PARTY_A}} (Lessor) demises the Commercial Premises to "
                    "{{PARTY_B}} (Lessee) for nine (9) years (3+3+3) commencing "
                    "after a 60-day rent-free fit-out period."
                ),
                "Attach RERA Carpet Area measurement sheet & sanctioned floor plan.",
            ),
            (
                "2",
                "Monthly Rent, 15% Triennial Escalation & Security Deposit",
                (
                    "Base Rent escalates by 15% every 36 months. Interest-free "
                    "Refundable Security Deposit (6 months' rent) shall be "
                    "refunded simultaneously against handover of vacant possession "
                    "(18% p.a. penal interest + retention possession right on "
                    "Lessor refund default)."
                ),
                "Simultaneous refund-for-keys protection is critical for tenants.",
            ),
            (
                "3",
                "36-Month Lock-In, Force Majeure Abatement & Stamp Duty",
                (
                    "Lessee 36-month lock-in excludes termination for Lessor title "
                    "defect, structural failure, or >30-day utility/access "
                    "deprivation. Stamp duty and registration charges shared "
                    "50:50. Courts/Arbitration at {{CITY}}."
                ),
                "Carve out government sealing/structural hazards from Lessee lock-in.",
            ),
        ],
    ),
    _build_precedent(
        key="leave_and_license",
        title="Leave and License Agreement",
        short_code="LNL-MAH",
        practice_group="Real Estate",
        contract_type_key="lease",
        default_party_stance="tenant",
        governing_statutes=[
            "Indian Easements Act, 1882 (Sec. 52)",
            "Maharashtra Rent Control Act, 1999 (Sec. 24 & 55)",
            "Maharashtra Stamp Act (Art. 36A)",
        ],
        stamp_duty_summary=(
            "0.25% of total license fee + non-refundable/notional deposit "
            "interest under Article 36A Maharashtra Stamp Act + mandatory "
            "e-Registration."
        ),
        summary=(
            "Commercial/corporate Leave and License granting permissive "
            "occupation under Section 52 Easements Act without creating "
            "leasehold tenancy interest."
        ),
        attorney_practice_notes=[
            (
                "Avoid words like 'lease', 'rent', 'demise', or 'exclusive "
                "possession creating interest in land' so courts do not "
                "re-characterize the license as a protected tenancy!"
            ),
        ],
        statutory_checklist=[
            (
                "Maharashtra Rent Control Act Sec. 55",
                (
                    "Compulsory registration (Licensor bears statutory "
                    "responsibility for registration)."
                ),
            ),
            (
                "Indian Easements Act Sec. 52",
                "Permissive use license only; legal juridical possession remains with Licensor.",
            ),
        ],
        core_sections=[
            (
                "1",
                "Grant of Permissive License (No Tenancy Interest)",
                (
                    "{{PARTY_A}} (Licensor) grants {{PARTY_B}} (Licensee) a "
                    "revocable, non-transferable permissive license under Section "
                    "52 of the Indian Easements Act, 1882 to use the Licensed "
                    "Premises for 36 months."
                ),
                "Juridical possession remains vested in Licensor.",
            ),
            (
                "2",
                "Monthly License Fee, TDS & Refundable Security Deposit",
                (
                    "Licensee shall pay monthly License Fee plus GST less 10% TDS "
                    "under Sec. 194-I. Refundable Deposit returned simultaneously "
                    "upon vacation."
                ),
                "Specify 5% annual escalation and society CAM inclusion/cap.",
            ),
            (
                "3",
                "Lock-In, Notice & Section 55 Registration",
                (
                    "12-month mutual lock-in followed by 3 months' written "
                    "termination notice. Registered per Sec. 55 with stamp duty "
                    "shared equally. Jurisdiction: {{CITY}}."
                ),
                "Include lender NOC if premises are mortgaged.",
            ),
        ],
    ),
    _build_precedent(
        key="senior_executive_employment",
        title="Senior Executive Employment Agreement",
        short_code="EMP-CXO",
        practice_group="Employment and Labour",
        contract_type_key="employment",
        default_party_stance="buyer",
        governing_statutes=[
            "Indian Contract Act, 1872 (Sec. 27)",
            "Payment of Gratuity Act, 1972",
            "POSH Act, 2013",
            "Copyright Act, 1957 (Sec. 17(c))",
        ],
        stamp_duty_summary="INR 100–500 general agreement e-Stamp.",
        summary=(
            "CXO / VP employment contract covering CTC, variable "
            "bonus/ESOPs, paid garden leave, confidential trade secrets, "
            "non-solicitation, and Sec. 27 compliant covenants."
        ),
        attorney_practice_notes=[
            (
                "Post-termination non-compete restraints on employees are VOID "
                "under Section 27 of the Indian Contract Act, 1872 (Percept "
                "D'Mark / Niranjan Shankar Golikari). Use paid Garden Leave "
                "during notice + post-exit Confidentiality & Employee/Client "
                "Non-Solicitation instead!"
            ),
        ],
        statutory_checklist=[
            (
                "Indian Contract Act Sec. 27",
                (
                    "Enforce exclusivity during employment/garden leave; avoid "
                    "relying on post-termination non-compete."
                ),
            ),
            (
                "POSH Act, 2013 & EPF/Gratuity",
                (
                    "Incorporate Internal Committee POSH policy compliance and "
                    "statutory Gratuity/PF entitlements."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Appointment, Duties, Whole-Time Exclusivity & Compensation",
                (
                    "{{PARTY_A}} (Company) appoints {{PARTY_B}} (Executive) on a "
                    "full-time exclusive basis at the Annual Fixed CTC, "
                    "performance bonus, and ESOP grant detailed in Schedule A."
                ),
                "Subject variable bonus to active employment and malus/clawback for misconduct.",
            ),
            (
                "2",
                "90-Day Notice, Pay-in-Lieu, Paid Garden Leave & Cause Termination",
                (
                    "Terminable on 90 days' written notice or base salary in lieu. "
                    "Company may place Executive on paid Garden Leave during "
                    "notice; immediate summary dismissal applies for Cause (fraud, "
                    "POSH breach, conviction)."
                ),
                (
                    "Paid Garden Leave legally prevents immediate competitor "
                    "onboarding during the 90-day window."
                ),
            ),
            (
                "3",
                "Work-for-Hire IP Vesting, Trade Secrets & 12-Month Non-Solicitation",
                (
                    "All inventions and works created in employment vest in "
                    "{{PARTY_A}} worldwide in perpetuity. Executive agrees to "
                    "12-month post-exit employee/customer non-solicitation. Seated "
                    "in {{CITY}}."
                ),
                "Include power-of-attorney by way of security to sign patent filings.",
            ),
        ],
    ),
    _build_precedent(
        key="consultancy_retainer",
        title="Consultancy / Independent Retainer Agreement",
        short_code="CON-RET",
        practice_group="Employment and Labour",
        contract_type_key="employment",
        default_party_stance="customer",
        governing_statutes=[
            "Indian Contract Act, 1872",
            "Income-tax Act, 1961 (Sec. 194J)",
            "Copyright Act, 1957 (Sec. 19)",
        ],
        stamp_duty_summary="INR 100–500 general agreement e-Stamp.",
        summary=(
            "Principal-to-principal independent consultant retainer "
            "preventing deemed-employee reclassification while securing "
            "full deliverable IP ownership."
        ),
        attorney_practice_notes=[
            (
                "Avoid fixed attendance hours, leave accrual, PF/gratuity "
                "benefits, or disciplinary subordination markers that labour "
                "tribunals treat as 'control & integration' indicia of "
                "disguised employment."
            ),
        ],
        statutory_checklist=[
            (
                "Income-tax Act Sec. 194J",
                (
                    "10% professional TDS (or 2% technical services under "
                    "194J(1)(a) where applicable)."
                ),
            ),
            (
                "Copyright Act Sec. 19",
                (
                    "Mandatory written assignment because Sec. 17(c) employer "
                    "automatic ownership does NOT apply to independent consultants."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Independent Principal-to-Principal Engagement",
                (
                    "{{PARTY_A}} engages {{PARTY_B}} as an independent Consultant "
                    "(not employee or agent) to deliver advisory milestones in "
                    "Schedule A."
                ),
                "Consultant bears own tax, GST, insurance, and statutory compliances.",
            ),
            (
                "2",
                "Retainer Fee, Sec. 194J TDS & Milestone Acceptance",
                (
                    "Monthly/milestone Retainer Fee payable within 15 days of "
                    "accepted invoice subject to Sec. 194J TDS."
                ),
                "Require valid GSTIN invoice if Consultant exceeds threshold.",
            ),
            (
                "3",
                "Perpetual Worldwide IP Assignment, Confidentiality & 15-Day Exit",
                (
                    "All work product is assigned perpetually and worldwide to "
                    "{{PARTY_A}} waiving Sec. 19(4) Copyright Act. Terminable by "
                    "either Party on 15 days' notice. Jurisdiction: {{CITY}}."
                ),
                "Include conflict-of-interest disclosure obligation.",
            ),
        ],
    ),
    _build_precedent(
        key="employee_ip_confidentiality",
        title="Employee IP Assignment & Confidentiality Deed",
        short_code="CIIA-IND",
        practice_group="IP and Technology",
        contract_type_key="ip_license",
        default_party_stance="buyer",
        governing_statutes=[
            "Copyright Act, 1957 (Sec. 17, 19, 57)",
            "Patents Act, 1970",
            "Information Technology Act, 2000",
        ],
        stamp_duty_summary=(
            "Assignment/Deed stamp duty in execution state (INR 200–500; "
            "verify Art. 23/25 if pre-existing prior inventions are "
            "assigned)."
        ),
        summary=(
            "Standalone proprietary inventions, source-code, patent, and "
            "trade-secret assignment deed essential for VC/M&A "
            "chain-of-title diligence."
        ),
        attorney_practice_notes=[
            (
                "Include a 'Schedule of Excluded Prior Inventions' — if left "
                "blank by the employee at onboarding, it estops future claims "
                "that core product code was written prior to joining!"
            ),
        ],
        statutory_checklist=[
            (
                "Copyright Act Sec. 19(4)–(6)",
                (
                    "Explicit perpetual, worldwide assignment waiving 1-year "
                    "non-utilization reversion."
                ),
            ),
            (
                "Patents Act, 1970",
                (
                    "Irrevocable covenant & POA to execute Form 1 proof-of-right "
                    "and international PCT assignments."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Present Assignment of Proprietary Developments & Prior Inventions Carve-Out",
                (
                    "{{PARTY_B}} hereby irrevocably assigns to {{PARTY_A}} all "
                    "worldwide right, title, and interest in all Company "
                    "Developments, code, algorithms, and patentable inventions, "
                    "save only Prior Inventions listed in Schedule 1."
                ),
                (
                    "Use 'hereby assigns' present-assignment language rather than "
                    "mere 'agrees to assign'."
                ),
            ),
            (
                "2",
                "Section 19 Copyright Waivers, Moral Rights & Patent Cooperation",
                (
                    "Assignment is perpetual and worldwide across all media, "
                    "waiving Section 19(4) Copyright Act reversion and Section 57 "
                    "attribution to the maximum extent permitted by law."
                ),
                "Survives termination of employment indefinitely.",
            ),
            (
                "3",
                "Open-Source Hygiene, Trade Secrets & Return of Devices",
                (
                    "{{PARTY_B}} shall not introduce copyleft GPL/AGPL code into "
                    "proprietary repositories without CTO approval and shall "
                    "preserve trade secrets perpetually. Jurisdiction: {{CITY}}."
                ),
                "Critical diligence artifact for SaaS/deep-tech M&A.",
            ),
        ],
    ),
    _build_precedent(
        key="founder_share_vesting",
        title="Founder Share Vesting & Reverse-Vesting Agreement",
        short_code="FND-VEST",
        practice_group="M&A and Private Equity",
        contract_type_key="sha",
        default_party_stance="buyer",
        governing_statutes=[
            "Companies Act, 2013 (Sec. 68 & 56)",
            "Income-tax Act, 1961 (Sec. 56(2)(x))",
            "Indian Contract Act, 1872",
        ],
        stamp_duty_summary=(
            "INR 500 e-Stamp (mirror transfer restrictions in Articles of Association)."
        ),
        summary=(
            "4-year Founder reverse-vesting schedule with 12-month cliff, "
            "Good Leaver vs Bad Leaver call-option / ESOP pool transfer "
            "mechanics, and double-trigger M&A acceleration."
        ),
        attorney_practice_notes=[
            (
                "Direct company buy-back of unvested shares at face value "
                "faces Companies Act Section 68 limits; structure unvested "
                "clawback via a pre-agreed Transfer/Call Option to an Employee "
                "Welfare Trust, co-founders, or Investor nominees at compliant "
                "Rule 11UA floor pricing!"
            ),
        ],
        statutory_checklist=[
            (
                "Companies Act Sec. 14",
                "Entrench Founder Lock-In and Leaver Call Option in Articles of Association.",
            ),
            (
                "Income-tax Act Rule 11UA",
                (
                    "Address Section 50CA / 56(2)(x) tax impact on discounted Bad "
                    "Leaver share transfers."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "48-Month Reverse Vesting Schedule & 12-Month Cliff",
                (
                    "75% of {{PARTY_B}}'s (Founder's) Equity Shares are Unvested "
                    "Shares: 25% vest on the 12-month anniversary of Closing and "
                    "the remaining 75% vest in 36 equal monthly tranches alongside "
                    "{{PARTY_A}}."
                ),
                "25% upfront release rewards pre-seed sweat equity.",
            ),
            (
                "2",
                "Good Leaver vs Bad Leaver Call Option",
                (
                    "On Bad Leaver exit (voluntary resignation within 36m or "
                    "Cause), 100% of Unvested Shares (and 50% of Vested Shares on "
                    "fraud) are subject to Call Option at lower of Cost or FMV "
                    "subject to statutory tax floor; Good Leaver retains all "
                    "Vested Shares."
                ),
                (
                    "Define Good Leaver clearly (death, permanent disability, "
                    "termination without Cause)."
                ),
            ),
            (
                "3",
                "Double-Trigger Change-of-Control Acceleration",
                (
                    "100% of Unvested Founder Shares accelerate if the Company "
                    "undergoes a Change of Control AND {{PARTY_B}} is terminated "
                    "without Cause within 12 months post-Closing. Seated in "
                    "{{CITY}}."
                ),
                "Acquirers strongly prefer double-trigger over single-trigger acceleration.",
            ),
        ],
    ),
    _build_precedent(
        key="software_technology_license",
        title="Software & Technology License Agreement",
        short_code="LIC-TECH",
        practice_group="IP and Technology",
        contract_type_key="ip_license",
        default_party_stance="licensor",
        governing_statutes=[
            "Copyright Act, 1957 (Sec. 19 & 30)",
            "Income-tax Act, 1961 (Sec. 9(1)(vi) & 194J)",
            "Indian Contract Act, 1872",
        ],
        stamp_duty_summary="Commercial license agreement e-Stamp per execution state.",
        summary=(
            "On-premise / embedded enterprise Software & SDK License "
            "covering core/seat metrics, reverse-engineering prohibitions, "
            "audit rights, and IP infringement defense."
        ),
        attorney_practice_notes=[
            (
                "Explicitly state license duration and geographic territory to "
                "override the 5-year and India-only statutory presumptions "
                "under Sections 19(5), 19(6), and 30A of the Copyright Act, "
                "1957!"
            ),
        ],
        statutory_checklist=[
            (
                "Copyright Act Sec. 30 & 30A",
                (
                    "Written signed license expressly specifying term, territory, "
                    "exclusivity, and sub-licensing scope."
                ),
            ),
            (
                "Income-tax Act Sec. 194J",
                (
                    "2% TDS on royalty for sale/distribution/exhibition or 10% "
                    "technical/royalty per applicable characterization (note "
                    "Engineering Analysis SC precedent for cross-border "
                    "shrink-wrap)."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Scoped Non-Exclusive Object-Code License & Restrictions",
                (
                    "{{PARTY_A}} (Licensor) grants {{PARTY_B}} (Licensee) a "
                    "non-exclusive, non-sublicensable license in India for the "
                    "Subscription Term up to Licensed Cores/Users; reverse "
                    "engineering and competitive benchmarking are prohibited."
                ),
                "State explicit territory and term per Sec. 30A Copyright Act.",
            ),
            (
                "2",
                "License Fees, True-Up Audit & Taxes",
                (
                    "Annual License Fees payable upfront plus 18% GST. {{PARTY_A}} "
                    "may conduct one annual license deployment audit upon 15 days' "
                    "notice; >5% over-deployment bears back-fees plus audit cost."
                ),
                "Cap audit frequency to once yearly during business hours.",
            ),
            (
                "3",
                "IP Infringement Indemnity & Cure Hierarchy",
                (
                    "{{PARTY_A}} defends third-party IP claims and shall (i) "
                    "procure continued rights, (ii) modify non-infringing "
                    "equivalent, or (iii) refund pro-rata depreciated fees. "
                    "Liability capped at 12m fees. Seated in {{CITY}}."
                ),
                "Carve out unauthorized modifications by Licensee.",
            ),
        ],
    ),
    _build_precedent(
        key="deed_of_ip_assignment",
        title="Deed of Intellectual Property Assignment",
        short_code="IPA-DEED",
        practice_group="IP and Technology",
        contract_type_key="ip_license",
        default_party_stance="buyer",
        governing_statutes=[
            "Trade Marks Act, 1999 (Sec. 38–45)",
            "Copyright Act, 1957 (Sec. 18–19)",
            "Patents Act, 1970 (Sec. 68)",
        ],
        stamp_duty_summary=(
            "Ad-valorem Conveyance / IP Assignment stamp duty (typically "
            "3%–6% of consideration under Art. 23/25 of applicable State "
            "Stamp Act) — unstamped IP deeds are impounded by "
            "Trademark/Patent Registry!"
        ),
        summary=(
            "Recordal-ready outright assignment of Registered/Pending "
            "Trademarks (with Goodwill), Copyrights, Source Code, Domains, "
            "and Patents."
        ),
        attorney_practice_notes=[
            (
                "The Trade Marks Registry (Form TM-P) and Patent Office (Form "
                "16) strictly verify ad-valorem stamp duty payment before "
                "recording title transfer; under-stamping stalls Registry "
                "recordal for years!"
            ),
        ],
        statutory_checklist=[
            (
                "Trade Marks Act Sec. 45 (Form TM-P)",
                (
                    "File Form TM-P recordal with Trade Marks Registry; confirm "
                    "whether assignment is WITH goodwill."
                ),
            ),
            (
                "Patents Act Sec. 68 (Form 16)",
                (
                    "Patent assignment is invalid unless in writing and registered "
                    "on Form 16 within statutory window."
                ),
            ),
            (
                "Copyright Act Sec. 19",
                (
                    "Identify works in Schedule, state consideration, perpetual "
                    "term, worldwide territory, and waive Sec. 19(4)."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Outright Worldwide Perpetual Assignment With Goodwill",
                (
                    "For the Assignment Consideration, {{PARTY_B}} (Assignor) "
                    "hereby conveys and assigns unto {{PARTY_A}} (Assignee) 100% "
                    "right, title, and interest worldwide and in perpetuity in the "
                    "Scheduled Trademarks TOGETHER WITH GOODWILL, Copyrights, "
                    "Code, and Patents, including past infringement claims."
                ),
                "Including right to sue for past infringement is vital for enforcement continuity.",
            ),
            (
                "2",
                "Section 19(4) Waiver & Registry Recordal Cooperation (TM-P / Form 16)",
                (
                    "Parties waive Section 19(4) of the Copyright Act, 1957. "
                    "Assignor appoints {{PARTY_A}} as attorney-in-fact to execute "
                    "Form TM-P, Form 16, and WHOIS transfers."
                ),
                "Attach notarized POA alongside Assignment Deed.",
            ),
            (
                "3",
                "Clean Chain-of-Title Warranties & Stamp Duty",
                (
                    "Assignor warrants sole unencumbered ownership, full payment "
                    "of creator/contractor consideration, and absence of "
                    "oppositions/revocations. Stamp duty borne as agreed. "
                    "Jurisdiction: {{CITY}}."
                ),
                "Adjudicate stamp duty prior to TM-P filing.",
            ),
        ],
    ),
    _build_precedent(
        key="franchise_agreement",
        title="Franchise Agreement",
        short_code="FRN-COM",
        practice_group="Corporate and Commercial",
        contract_type_key="msa",
        default_party_stance="licensor",
        governing_statutes=[
            "Indian Contract Act, 1872",
            "Trade Marks Act, 1999",
            "Competition Act, 2002 (Sec. 3(4))",
            "Consumer Protection Act, 2019",
        ],
        stamp_duty_summary="Commercial agreement e-Stamp in execution state.",
        summary=(
            "Multi-unit / single-unit retail, F&B, or education Franchise "
            "Agreement governing territory, SOP manual, royalty/ad-fund, "
            "Competition-Act safe pricing, and de-branding."
        ),
        attorney_practice_notes=[
            (
                "Under Section 3(4)(e) of the Competition Act, 2002, dictating "
                "a hard 'minimum resale price' risks CCI scrutiny — specify "
                "'Maximum Recommended Retail Price' or permitted discount "
                "guardrails with objective brand-positioning justification."
            ),
        ],
        statutory_checklist=[
            (
                "Competition Act Sec. 3(4)",
                (
                    "Frame pricing as maximum/recommended price and justify "
                    "quality-critical approved ingredient/input sourcing."
                ),
            ),
            (
                "Trade Marks Act, 1999",
                (
                    "Include quality-control inspection rights so licensed brand "
                    "use accrues exclusively to Franchisor."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Franchise Grant, Designated Outlet & Brand SOP Manual",
                (
                    "{{PARTY_A}} (Franchisor) grants {{PARTY_B}} (Franchisee) a "
                    "non-transferable right to operate the Branded Outlet in the "
                    "Designated Territory strictly per the Operating Manual."
                ),
                "Carve out Franchisor's D2C website and marketplace delivery channels.",
            ),
            (
                "2",
                "Upfront Franchise Fee, Gross-Sales Royalty & POS Audit",
                (
                    "Franchisee pays non-refundable Initial Fee plus monthly "
                    "Royalty % and National Ad-Fund % on Gross Revenue tracked via "
                    "integrated POS with audit rights."
                ),
                "Include 18% p.a. overdue interest and supply hold on royalty default.",
            ),
            (
                "3",
                "7-Day Post-Termination De-Branding & Lease Step-In Option",
                (
                    "Upon expiry or termination, {{PARTY_B}} shall cease all "
                    "trademark use and complete trade-dress de-branding within 7 "
                    "days, failing which {{PARTY_A}} may exercise Premise Lease "
                    "Step-In. Seated in {{CITY}}."
                ),
                "Pre-negotiate Landlord tripartite consent for lease step-in.",
            ),
        ],
    ),
    _build_precedent(
        key="exclusive_distribution",
        title="Exclusive Distribution Agreement",
        short_code="DST-EXC",
        practice_group="Corporate and Commercial",
        contract_type_key="msa",
        default_party_stance="neutral",
        governing_statutes=[
            "Sale of Goods Act, 1930",
            "Competition Act, 2002 (Sec. 3(4))",
            "Legal Metrology (Packaged Commodities) Rules, 2011",
        ],
        stamp_duty_summary="INR 200–500 commercial agreement e-Stamp.",
        summary=(
            "Principal-to-principal Regional Exclusive Distribution "
            "Agreement with rolling quarterly minimum offtake, automatic "
            "conversion to non-exclusive on shortfall, and recall protocol."
        ),
        attorney_practice_notes=[
            (
                "Make territorial exclusivity conditional on achieving >=85% "
                "of Quarterly Minimum Purchase Targets, giving the "
                "Manufacturer a clean remedy (stepping down to Non-Exclusive) "
                "short of full termination!"
            ),
        ],
        statutory_checklist=[
            (
                "Legal Metrology Rules, 2011",
                (
                    "Ensure MRP, manufacturer/packer declaration, and consumer "
                    "care labeling compliance on packaged goods."
                ),
            ),
            (
                "Income-tax Act Sec. 194R & 194Q",
                (
                    "Track Sec. 194Q 0.1% purchase TDS (>INR 50 Lakh) and Sec. "
                    "194R 10% TDS on distributor freebies/incentive trips."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Principal-to-Principal Exclusive Territory Appointment & Offtake Step-Down",
                (
                    "{{PARTY_A}} appoints {{PARTY_B}} as exclusive Distributor in "
                    "the Territory on a principal-to-principal basis. Shortfall "
                    "below 85% of Minimum Quarterly Purchase Target allows "
                    "{{PARTY_A}} to convert appointment to non-exclusive."
                ),
                "Eliminates agency/PE tax exposure.",
            ),
            (
                "2",
                "Title, Risk, Credit Limit & Bank Guarantee",
                (
                    "Risk passes EXW/CIF per Incoterms; title passes upon full "
                    "payment backed by an irrevocable Revolving Bank Guarantee."
                ),
                "Include Sec. 194Q / TCS coordination covenant.",
            ),
            (
                "3",
                "Batch Traceability, Statutory Recall & Inventory Buy-Back on Exit",
                (
                    "{{PARTY_B}} shall maintain batch-level FEFO traceability. On "
                    "expiry, {{PARTY_A}} holds an option (not obligation) to "
                    "repurchase undamaged stock with >6m shelf life at net landed "
                    "invoice cost. Seated in {{CITY}}."
                ),
                "Prevents distress dumping of branded stock post-termination.",
            ),
        ],
    ),
    _build_precedent(
        key="joint_venture_agreement",
        title="Joint Venture Agreement (JVA)",
        short_code="JVA-IND",
        practice_group="M&A and Private Equity",
        contract_type_key="sha",
        default_party_stance="neutral",
        governing_statutes=[
            "Companies Act, 2013",
            "FEMA NDI Rules, 2019",
            "Competition Act, 2002 (Sec. 5 & 6 Merger Control)",
        ],
        stamp_duty_summary=(
            "State Stamp Act agreement/capital contribution duty in execution state."
        ),
        summary=(
            "50:50 or majority/minority greenfield Incorporated Joint "
            "Venture Agreement covering initial capital tranches, IP/tech "
            "contribution, deadlock escalation, and FEMA-compliant "
            "buy-sell exit."
        ),
        attorney_practice_notes=[
            (
                "Check CCI Combination / Deal Value Threshold (INR 2,000 Crore "
                "DVT with substantial business operations in India under "
                "amended Competition Act) before closing "
                "brownfield/asset-backed JVs!"
            ),
        ],
        statutory_checklist=[
            (
                "Competition Act Sec. 5 & 6",
                (
                    "Assess asset/turnover and INR 2,000 Cr Deal Value Threshold "
                    "merger-control notification triggers."
                ),
            ),
            (
                "FEMA NDI Rules, 2019",
                (
                    "Verify sectoral automatic vs government approval route and "
                    "pricing guidelines on cross-border JV buy-out."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Incorporation, Equity Ratio & Capital Call Default Dilution",
                (
                    "{{PARTY_A}} (51%) and {{PARTY_B}} (49%) shall incorporate the "
                    "JV Company and fund approved Business Plan tranches. An "
                    "uncured 30-day funding default entitles the non-defaulting JV "
                    "Partner to fund as emergency debt or dilute at FMV."
                ),
                "Avoid punitive sub-FMV dilution where FEMA pricing floors apply.",
            ),
            (
                "2",
                "Rotational Chairmanship (No Casting Vote) & Reserved Vetoes",
                (
                    "Board seats reflect shareholding without Chairman casting "
                    "vote; Reserved Matters require affirmative vote of both JV "
                    "Partners."
                ),
                "Prevents stealth loss of joint control.",
            ),
            (
                "3",
                "3-Tier Deadlock Escalation & Texas Shoot-Out / Put-Call Exit",
                (
                    "Unresolved Reserved Matter deadlocks escalate to Group CEOs "
                    "for 30 days, followed by sealed-bid Texas Shoot-Out (subject "
                    "to FEMA FMV floor/cap) or voluntary liquidation. MCIA "
                    "arbitration seated in {{CITY}}."
                ),
                "Include IP license survival / transition period on JV unwind.",
            ),
        ],
    ),
    _build_precedent(
        key="escrow_agreement",
        title="M&A / Consideration Escrow Agreement",
        short_code="ESC-TRI",
        practice_group="M&A and Private Equity",
        contract_type_key="spa",
        default_party_stance="neutral",
        governing_statutes=[
            "Indian Contract Act, 1872",
            "FEMA NDI Rules, 2019 (18-Month Cross-Border Escrow Cap)",
            "PMLA, 2002",
        ],
        stamp_duty_summary=(
            "Tripartite escrow agreement + indemnity stamp duty per State Stamp Act."
        ),
        summary=(
            "Tripartite Scheduled Commercial Bank Escrow Agreement "
            "governing M&A holdback release, joint instruction notices, "
            "disputed-claim reservation, and arbitral award payout."
        ),
        attorney_practice_notes=[
            (
                "Under FEMA Non-Debt Instruments Rules, 2019, in a "
                "cross-border share purchase, deferred consideration / escrow "
                "holdback WITHOUT prior RBI approval CANNOT exceed 25% of "
                "total consideration and 18 months from the date of the "
                "transfer agreement!"
            ),
        ],
        statutory_checklist=[
            (
                "FEMA NDI Rules Rule 9(6)",
                (
                    "Cap cross-border share-purchase escrow at <=25% of total "
                    "consideration and <=18 months duration under automatic route."
                ),
            ),
            (
                "KYC / PMLA Compliance",
                (
                    "Complete Escrow Bank account-opening KYC and specimen "
                    "authorised signatory matrix pre-Closing."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Appointment of Scheduled Escrow Bank & Holdback Deposit",
                (
                    "{{PARTY_A}} (Buyer) deposits the Escrow Amount into the "
                    "non-interest/FD-linked Escrow Account maintained with the "
                    "Escrow Agent for the benefit of {{PARTY_A}} and {{PARTY_B}} "
                    "(Seller)."
                ),
                "Ensure Escrow Account is bankruptcy-remote trust/escrow ledger.",
            ),
            (
                "2",
                "Joint Release Instructions, Indemnity Claim Hold & 18-Month Automatic Release",
                (
                    "Escrow Agent releases funds within 2 Business Days of a Joint "
                    "Release Notice or final Arbitral Award. Unclaimed balance "
                    "releases automatically to {{PARTY_B}} on the 18-month Sunset "
                    "Date, less reserved pending Claim Notice amounts."
                ),
                "18-month hard sunset aligns cleanly with FEMA Rule 9(6).",
            ),
            (
                "3",
                "Escrow Agent Standard of Care & Fee Sharing",
                (
                    "Escrow Agent acts solely on documentary verification without "
                    "adjudicating underlying SPA disputes; fees shared 50:50. "
                    "Seated in {{CITY}}."
                ),
                "Cap Escrow Agent indemnity to gross negligence/fraud.",
            ),
        ],
    ),
    _build_precedent(
        key="ma_term_sheet",
        title="Non-Binding M&A Term Sheet",
        short_code="TS-MA",
        practice_group="M&A and Private Equity",
        contract_type_key="spa",
        default_party_stance="buyer",
        governing_statutes=[
            "Indian Contract Act, 1872",
            "SEBI (LODR) Regulations, 2015 (Reg. 30)",
            "Arbitration and Conciliation Act, 1996",
        ],
        stamp_duty_summary=(
            "INR 100–500 e-Stamp (mandatory so binding Exclusivity, "
            "Confidentiality & Arbitration clauses are "
            "unstamped-defect-proof!)."
        ),
        summary=(
            "M&A / PE Investment Term Sheet strictly demarcating "
            "Non-Binding Commercial Headlines from Binding Exclusivity (60 "
            "days), Confidentiality, Costs, and Dispute Resolution."
        ),
        attorney_practice_notes=[
            (
                "Clearly enumerate by clause number which sections are LEGALLY "
                "BINDING (Exclusivity, Confidentiality, Break Costs, Governing "
                "Law/Arbitration) and state that all commercial terms create "
                "zero obligation to close until definitive Board-approved "
                "agreements are executed!"
            ),
        ],
        statutory_checklist=[
            (
                "SEBI LODR Reg. 30",
                (
                    "Confirm non-binding Term Sheet does not prematurely trigger "
                    "listed-entity Reg. 30 disclosure prior to Board approval."
                ),
            ),
            (
                "Indian Stamp Act Sec. 35",
                (
                    "Stamp properly even though mostly non-binding so Section 9 "
                    "interim injunction on 60-day Exclusivity breach is never "
                    "delayed for stamp impoundment (N.N. Global / Interplay "
                    "7-Judge SC)."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                "Non-Binding Commercial Headlines (Valuation, Structure & Diligence)",
                (
                    "{{PARTY_A}} proposes to acquire/invest in {{PARTY_B}} at the "
                    "Enterprise Valuation on a cash-free, debt-free basis, subject "
                    "to satisfactory legal, financial, tax, and DPDP diligence and "
                    "Definitive Agreements."
                ),
                "Explicitly disclaim duty to negotiate or close.",
            ),
            (
                "2",
                "Binding 60-Day No-Shop Exclusivity",
                (
                    "BINDING: For sixty (60) days from execution, {{PARTY_B}} and "
                    "its Promoters shall not solicit, encourage, or share "
                    "diligence access with any competing acquirer or investor, and "
                    "shall notify {{PARTY_A}} of unsolicited approaches."
                ),
                "60 days is standard Indian M&A exclusivity.",
            ),
            (
                "3",
                "Binding Confidentiality, Transaction Costs & Arbitration",
                (
                    "BINDING: Strict confidentiality, each Party bears own advisor "
                    "costs, governed by Indian law with MCIA emergency/expedited "
                    "arbitration seated in {{CITY}}."
                ),
                "List exact binding clause numbers in bold.",
            ),
        ],
    ),
    _build_precedent(
        key="board_egm_compliance_pack",
        title="Corporate Board Resolution & EGM Compliance Pack",
        short_code="CORP-RES",
        practice_group="Corporate Governance",
        contract_type_key="other",
        default_party_stance="neutral",
        governing_statutes=[
            "Companies Act, 2013 (Sec. 42, 62, 102, 173, 179, 180, 186)",
            "ICSI Secretarial Standards SS-1 & SS-2",
        ],
        stamp_duty_summary=(
            "No stamp duty on corporate minutes/certified true copies "
            "(affix company stamp/DSC on ROC e-forms)."
        ),
        summary=(
            "Ready-to-adopt Companies Act 2013 & SS-1/SS-2 compliant Board "
            "Resolutions, Section 102 Explanatory Statement, and EGM "
            "Special Resolutions for M&A, Private Placement, and "
            "Borrowings."
        ),
        attorney_practice_notes=[
            (
                "Every Special Resolution Explanatory Statement under Section "
                "102(1) MUST disclose the nature of concern or interest "
                "(financial or otherwise) of every Director, KMP, and their "
                "relatives, plus >2% shareholding cross-interests!"
            ),
        ],
        statutory_checklist=[
            (
                "ICSI SS-1 & Sec. 173",
                (
                    "7 days' Board notice (or Urgent Shorter Notice with "
                    "Independent Director presence/ratification) + signed "
                    "Attendance & Minutes within 30 days."
                ),
            ),
            (
                "Companies Act Sec. 117 (Form MGT-14)",
                (
                    "File Form MGT-14 with ROC within 30 days of passing Special "
                    "Resolutions and Sec. 179(3) Board resolutions."
                ),
            ),
            (
                "ICSI SS-2 & Sec. 101–102",
                (
                    "21 clear days' EGM notice (or >=95% voting-power written "
                    "shorter-notice consent in Form SH-consent) + complete Sec. "
                    "102 Explanatory Statement."
                ),
            ),
        ],
        core_sections=[
            (
                "1",
                (
                    "Certified Board Resolution — Transaction Approval & Execution "
                    "Authority (Sec. 179)"
                ),
                (
                    "RESOLVED THAT pursuant to Sections 179(3), 42, and 62(1)(c) "
                    "of the Companies Act, 2013, the Board of {{PARTY_A}} hereby "
                    "approves the Transaction Documents with {{PARTY_B}} and "
                    "authorizes Named Directors/CS to execute agreements and file "
                    "ROC e-Forms."
                ),
                "Record interested-director recusal under Section 184(2).",
            ),
            (
                "2",
                "EGM Special Resolution — Private Placement / AoA Amendment (Sec. 14, 42 & 62)",
                (
                    "RESOLVED AS A SPECIAL RESOLUTION THAT consent of the Members "
                    "of {{PARTY_A}} be and is hereby accorded for offer/allotment "
                    "of Securities to {{PARTY_B}} and adoption of the Restated "
                    "Articles of Association."
                ),
                "Verify valuation report date <=30 days where required.",
            ),
            (
                "3",
                "Section 102 Explanatory Statement & Shorter-Notice Consent Checklist",
                (
                    "Material facts, Registered Valuer DCF summary, "
                    "pre/post-allotment shareholding table, and full Director/KMP "
                    "interest disclosure per Section 102(1) & SS-2 at {{CITY}}."
                ),
                "Keep signed Shorter-Notice consents in permanent Secretarial binder.",
            ),
        ],
    ),
)

_PRECEDENT_BY_KEY: dict[str, dict[str, Any]] = {
    item["precedent_key"]: item for item in CORPORATE_PRECEDENTS_CATALOG
}


def _render_precedent_markdown(
    entry: dict[str, Any],
    *,
    party_a: str = "[PARTY A / ACQUIRER / CUSTOMER]",
    party_b: str = "[PARTY B / COUNTERPARTY / COMPANY]",
    city: str = "Mumbai",
    exec_date_dmy: str = "17-12-2026",
) -> str:
    lines = [
        f"# {entry['title'].upper()}",
        "",
        f"**Execution Date:** {exec_date_dmy}  ",
        f"**Place of Execution:** {city}, India  ",
        f"**Governing Statutes:** {', '.join(entry['governing_statutes'])}  ",
        f"**Stamp Duty Note:** {entry['stamp_duty_summary']}",
        "",
        "---",
        "",
        (
            f"THIS **{entry['title'].upper()}** is executed on **{exec_date_dmy}** "
            f"at **{city}, India** BY AND BETWEEN:"
        ),
        "",
        (
            f"1. **{party_a}**, a company/entity validly existing under applicable laws "
            f'(hereinafter referred to as **"{party_a}"**); AND'
        ),
        (
            f"2. **{party_b}**, a company/entity validly existing under the Companies Act, 2013 "
            f'/ applicable Indian law (hereinafter referred to as **"{party_b}"**).'
        ),
        "",
    ]
    for sec in entry["sections"]:
        rendered_body = (
            sec.body.replace("{{PARTY_A}}", party_a)
            .replace("{{PARTY_B}}", party_b)
            .replace("{{CITY}}", city)
        )
        lines.append(f"## Clause {sec.section_number}. {sec.heading}")
        lines.append("")
        lines.append(rendered_body)
        lines.append("")
        lines.append(f"> _Attorney Practice Note:_ {sec.practice_note}")
        lines.append("")

    lines.extend(
        [
            "---",
            (
                "### IN WITNESS WHEREOF, the Parties have executed this "
                "Instrument on the date first above written:"
            ),
            "",
            (
                f"- **For and on behalf of {party_a}:** "
                "___________________________ (Authorised Signatory)"
            ),
            (
                f"- **For and on behalf of {party_b}:** "
                "___________________________ (Authorised Signatory)"
            ),
        ]
    )
    return "\n".join(lines)


def list_corporate_precedents(
    *,
    practice_group: str | None = None,
    q: str | None = None,
) -> CorporatePrecedentListResponse:
    items: list[CorporatePrecedentSummary] = []
    needle = q.strip().lower() if q and q.strip() else None

    for entry in CORPORATE_PRECEDENTS_CATALOG:
        if practice_group and entry["practice_group"].lower() != practice_group.strip().lower():
            continue
        if needle and not (
            needle in entry["title"].lower()
            or needle in entry["summary"].lower()
            or needle in entry["short_code"].lower()
            or needle in entry["practice_group"].lower()
        ):
            continue
        items.append(
            CorporatePrecedentSummary(
                precedent_key=entry["precedent_key"],
                title=entry["title"],
                short_code=entry["short_code"],
                practice_group=entry["practice_group"],
                contract_type_key=entry["contract_type_key"],
                default_party_stance=entry["default_party_stance"],
                governing_statutes=entry["governing_statutes"],
                stamp_duty_summary=entry["stamp_duty_summary"],
                section_count=len(entry["sections"]),
                summary=entry["summary"],
            )
        )
    return CorporatePrecedentListResponse(precedents=items, total_count=len(items))


def get_corporate_precedent_detail(
    precedent_key: str,
    *,
    context: SessionContext,
) -> CorporatePrecedentDetail:
    entry = _PRECEDENT_BY_KEY.get(precedent_key.strip().lower())
    if entry is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Precedent '{precedent_key}' not found in Corporate Catalog.",
        )
    today_dmy = company_today(context.company).strftime("%d-%m-%Y")
    rendered = _render_precedent_markdown(entry, exec_date_dmy=today_dmy)
    return CorporatePrecedentDetail(
        precedent_key=entry["precedent_key"],
        title=entry["title"],
        short_code=entry["short_code"],
        practice_group=entry["practice_group"],
        contract_type_key=entry["contract_type_key"],
        default_party_stance=entry["default_party_stance"],
        governing_statutes=entry["governing_statutes"],
        stamp_duty_summary=entry["stamp_duty_summary"],
        section_count=len(entry["sections"]),
        summary=entry["summary"],
        attorney_practice_notes=entry["attorney_practice_notes"],
        statutory_checklist=entry["statutory_checklist"],
        sections=entry["sections"],
        rendered_template_markdown=rendered,
    )


def instantiate_precedent_into_draft(
    session: Session,
    *,
    context: SessionContext,
    precedent_key: str,
    payload: InstantiatePrecedentRequest,
) -> InstantiatePrecedentResponse:
    """1-click instantiate any of the 26 Corporate Precedents into a
    CaseOps `Draft` + `DraftVersion`."""
    entry = _PRECEDENT_BY_KEY.get(precedent_key.strip().lower())
    if entry is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Precedent '{precedent_key}' not found in Corporate Catalog.",
        )

    matter = resolve_or_create_drafting_matter(session, context, payload.matter_id)
    today_dmy = company_today(context.company).strftime("%d-%m-%Y")
    party_a = (payload.party_a_name or "").strip() or f"{context.company.name}"
    party_b = (payload.party_b_name or "").strip() or "[Counterparty Legal Name]"
    city = (payload.governing_city or "").strip() or "Mumbai"

    rendered_md = _render_precedent_markdown(
        entry,
        party_a=party_a,
        party_b=party_b,
        city=city,
        exec_date_dmy=today_dmy,
    )
    draft_title = (payload.title or f"{entry['title']} — {party_b}").strip()[:255]

    draft = Draft(
        company_id=context.company.id,
        matter_id=matter.id,
        created_by_membership_id=context.membership.id,
        title=draft_title,
        draft_type=DraftType.OTHER,
        template_type=f"precedent:{entry['precedent_key']}",
        status=DraftStatus.DRAFT,
        review_required=True,
        facts_json=json.dumps(
            {
                "precedent_key": entry["precedent_key"],
                "short_code": entry["short_code"],
                "party_a_name": party_a,
                "party_b_name": party_b,
                "governing_city": city,
                "execution_date": today_dmy,
            },
            ensure_ascii=False,
        ),
    )
    session.add(draft)
    session.flush()

    version = DraftVersion(
        draft_id=draft.id,
        generated_by_membership_id=context.membership.id,
        revision=1,
        body=rendered_md,
        template_manifest_json=json.dumps(
            {
                "precedent_key": entry["precedent_key"],
                "governing_statutes": entry["governing_statutes"],
                "section_count": len(entry["sections"]),
            },
            ensure_ascii=False,
        ),
        summary=(
            f"Instantiated from CaseOps Corporate Precedent "
            f"'{entry['title']}' ({entry['short_code']})."
        ),
    )
    session.add(version)
    session.flush()
    draft.current_version_id = version.id

    record_from_context(
        session,
        context,
        action="knowledge.precedent_instantiated",
        target_type="draft",
        target_id=draft.id,
        matter_id=matter.id,
        metadata={
            "precedent_key": entry["precedent_key"],
            "section_count": len(entry["sections"]),
        },
    )
    session.commit()

    return InstantiatePrecedentResponse(
        draft_id=draft.id,
        version_id=version.id,
        matter_id=matter.id,
        title=draft.title,
        precedent_key=entry["precedent_key"],
        section_count=len(entry["sections"]),
        char_count=len(rendered_md),
    )


# ---------------------------------------------------------------------------
# 3. Market Standards Deal-Term Benchmarking Engine (p25 / p50 / p75 / p90)
# ---------------------------------------------------------------------------

# Anonymized Indian M&A & Enterprise Commercial Baseline Cohorts (calibrated to Indian deal studies)
_BASELINE_COHORTS: dict[str, dict[str, list[float]]] = {
    "all": {
        "indemnity_cap_pct": [
            10.0,
            12.5,
            15.0,
            15.0,
            18.0,
            20.0,
            20.0,
            22.5,
            25.0,
            25.0,
            30.0,
            35.0,
            50.0,
            100.0,
        ],
        "de_minimis_pct": [0.05, 0.08, 0.10, 0.10, 0.10, 0.12, 0.15, 0.20, 0.25, 0.30],
        "basket_pct": [0.50, 0.50, 0.75, 0.75, 1.00, 1.00, 1.00, 1.25, 1.50, 2.00],
        "general_survival_months": [12.0, 15.0, 18.0, 18.0, 18.0, 24.0, 24.0, 24.0, 30.0, 36.0],
        "fundamental_survival_months": [
            36.0,
            48.0,
            60.0,
            60.0,
            72.0,
            84.0,
            84.0,
            84.0,
            96.0,
            120.0,
        ],
        "liability_cap_multiple": [0.5, 1.0, 1.0, 1.0, 1.0, 1.0, 1.5, 2.0, 2.0, 3.0],
        "cure_days": [10.0, 15.0, 15.0, 20.0, 30.0, 30.0, 30.0, 30.0, 45.0, 60.0],
    },
    "spa": {
        "indemnity_cap_pct": [10.0, 12.0, 15.0, 17.5, 20.0, 20.0, 25.0, 25.0, 35.0, 50.0],
        "de_minimis_pct": [0.05, 0.10, 0.10, 0.10, 0.15, 0.20, 0.25],
        "basket_pct": [0.50, 0.75, 1.00, 1.00, 1.00, 1.50, 2.00],
        "general_survival_months": [15.0, 18.0, 18.0, 24.0, 24.0, 24.0, 36.0],
        "fundamental_survival_months": [60.0, 72.0, 84.0, 84.0, 84.0, 96.0],
        "liability_cap_multiple": [1.0, 1.0, 1.5, 2.0],
        "cure_days": [15.0, 15.0, 30.0, 30.0, 30.0, 45.0],
    },
    "msa": {
        "indemnity_cap_pct": [15.0, 20.0, 25.0, 50.0, 100.0],
        "de_minimis_pct": [0.05, 0.10, 0.10, 0.15],
        "basket_pct": [0.50, 0.75, 1.00, 1.00],
        "general_survival_months": [12.0, 12.0, 18.0, 24.0, 24.0],
        "fundamental_survival_months": [36.0, 48.0, 60.0, 84.0],
        "liability_cap_multiple": [0.5, 1.0, 1.0, 1.0, 1.0, 1.5, 2.0, 3.0],
        "cure_days": [15.0, 15.0, 30.0, 30.0, 30.0, 30.0, 45.0],
    },
}


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return round(sorted_vals[0], 2)
    pos = (len(sorted_vals) - 1) * (pct / 100.0)
    low_i = math.floor(pos)
    high_i = math.ceil(pos)
    if low_i == high_i:
        return round(sorted_vals[low_i], 2)
    weight = pos - low_i
    return round(sorted_vals[low_i] * (1.0 - weight) + sorted_vals[high_i] * weight, 2)


def get_market_standards_benchmarks(
    session: Session,
    *,
    context: SessionContext,
    contract_type_key: str | None = None,
) -> MarketStandardsResponse:
    """Aggregate baseline Indian market norms + tenant `FirmClause` & `VaultExtractionCell`
    telemetry to compute p25 / p50 / p75 / p90 deal-term percentiles.
    """
    norm_type = (contract_type_key or "all").strip().lower() or "all"
    base_series = _BASELINE_COHORTS.get(norm_type, _BASELINE_COHORTS["all"])
    merged: dict[str, list[float]] = {k: list(v) for k, v in base_series.items()}
    firm_only: dict[str, list[float]] = {k: [] for k in merged}

    seat_counts: dict[str, int] = {
        "Mumbai (MCIA / Ad-hoc)": 42,
        "New Delhi (DIAC / Ad-hoc)": 24,
        "Bengaluru": 19,
        "SIAC Singapore": 11,
        "Chennai / Hyderabad": 4,
    }
    basket_type_counts: dict[str, int] = {
        "Tipping / First-Rupee Basket": 58,
        "True Deductible Basket": 34,
        "No Basket": 8,
    }
    gov_law_counts: dict[str, int] = {
        "Laws of India": 89,
        "Singapore Law (Cross-Border PE)": 7,
        "English Law": 4,
    }

    clause_stmt = select(FirmClause).where(FirmClause.company_id == context.company.id)
    if norm_type != "all":
        clause_stmt = clause_stmt.where(FirmClause.contract_type_key == norm_type)
    firm_clauses = list(session.scalars(clause_stmt))

    for fc in firm_clauses:
        dm = fc.deal_metrics_json or {}
        for m_key in merged:
            raw_v = dm.get(m_key)
            if isinstance(raw_v, (int, float)) and raw_v > 0:
                val = float(raw_v)
                merged[m_key].append(val)
                firm_only[m_key].append(val)
        seat = dm.get("arbitration_seat")
        if isinstance(seat, str) and seat:
            matched_bucket = next((b for b in seat_counts if seat.lower() in b.lower()), None)
            if matched_bucket:
                seat_counts[matched_bucket] += 3
        b_type = dm.get("basket_type")
        if isinstance(b_type, str):
            if "tipping" in b_type.lower():
                basket_type_counts["Tipping / First-Rupee Basket"] += 3
            elif "deductible" in b_type.lower():
                basket_type_counts["True Deductible Basket"] += 3

    # Also harvest quantitative extraction cells from the tenant's accessible Vaults
    # (honoring Matter Ethical Walls and Owner-Proof walls via visible_matters_filter).
    visible_matter_ids = select(Matter.id).where(
        Matter.company_id == context.company.id,
        visible_matters_filter(session, context=context),
    )
    vault_cells = list(
        session.scalars(
            select(VaultExtractionCell)
            .join(
                VaultReviewTable,
                (VaultReviewTable.id == VaultExtractionCell.review_table_id)
                & (VaultReviewTable.company_id == VaultExtractionCell.company_id),
            )
            .join(
                Vault,
                (Vault.id == VaultReviewTable.vault_id)
                & (Vault.company_id == VaultReviewTable.company_id),
            )
            .where(
                VaultExtractionCell.company_id == context.company.id,
                VaultExtractionCell.column_key.in_(
                    (
                        "indemnity_cap",
                        "survival_period",
                        "liability_cap_multiple",
                        "governing_law_seat",
                        "basket_de_minimis",
                    )
                ),
                or_(
                    Vault.linked_matter_id.is_(None),
                    Vault.linked_matter_id.in_(visible_matter_ids),
                ),
            )
        )
    )
    for vc in vault_cells:
        val_txt = vc.extracted_value or ""
        if vc.column_key == "indemnity_cap":
            for m_str in _PCT_NUM_RE.findall(val_txt):
                num = float(m_str)
                if 1.0 <= num <= 100.0:
                    merged["indemnity_cap_pct"].append(num)
                    firm_only["indemnity_cap_pct"].append(num)
                    break
        elif vc.column_key == "survival_period":
            m_nums = [int(x) for x in _MONTHS_NUM_RE.findall(val_txt)]
            if m_nums:
                merged["general_survival_months"].append(float(min(m_nums)))
                firm_only["general_survival_months"].append(float(min(m_nums)))
        elif vc.column_key == "governing_law_seat":
            for bucket in list(seat_counts):
                city_word = bucket.split()[0].lower()
                if city_word in val_txt.lower():
                    seat_counts[bucket] += 2
                    break

    metric_specs: tuple[tuple[str, str, str, str, str, str], ...] = (
        (
            "indemnity_cap_pct",
            "General Warranty Indemnity Cap",
            "% of Deal Value",
            "15% – 25% of Deal Value",
            "< 10% (Buyer Risk) or > 50% / Uncapped (Seller Risk)",
            (
                "Market Standard: 20% median for Indian private M&A; "
                "Fundamental & Tax warranties carved out at 100%."
            ),
        ),
        (
            "de_minimis_pct",
            "Per-Claim De Minimis Threshold",
            "% of Deal Value",
            "0.10% – 0.15% of Deal Value",
            "> 0.30% (Off-Market High Hurdle)",
            "Market Standard: 0.10% per individual claim filters immaterial operational noise.",
        ),
        (
            "basket_pct",
            "Aggregate Indemnity Basket",
            "% of Deal Value",
            "0.75% – 1.00% of Deal Value",
            "> 2.00% (Off-Market Seller Shield)",
            (
                "Market Standard: 1.00% aggregate threshold before general "
                "warranty claims trigger payout."
            ),
        ),
        (
            "general_survival_months",
            "General Business Warranty Survival",
            "Months",
            "18 – 24 Months",
            "< 12 Months or > 36 Months",
            (
                "Market Standard: Covers at least one full statutory audit "
                "cycle post-Closing (18–24 months)."
            ),
        ),
        (
            "fundamental_survival_months",
            "Fundamental & Tax Warranty Survival",
            "Months",
            "60 – 84 Months",
            "< 36 Months (Tax Reassessment Gap)",
            (
                "Market Standard: 84 months (7 years) aligns with Income-tax "
                "Act Sec. 148A reassessment horizon."
            ),
        ),
        (
            "liability_cap_multiple",
            "Enterprise MSA / SaaS General Liability Cap",
            "x of 12M Fees",
            "1.0x – 2.0x Preceding 12M Fees",
            "< 0.5x or Uncapped General Liability",
            (
                "Market Standard: 1.0x 12-month fees for general claims + "
                "2x–3x super-cap for DPDP/Confidentiality."
            ),
        ),
        (
            "cure_days",
            "Material Breach Cure / Notice Period",
            "Days",
            "15 – 30 Days",
            "< 10 Days or Zero-Cure Termination",
            "Market Standard: 30 calendar days written cure window before termination for cause.",
        ),
    )

    numeric_benchmarks: list[MarketMetricPercentile] = []
    for m_key, m_label, unit, std_band, off_mkt, guidance in metric_specs:
        vals = sorted(merged[m_key])
        f_vals = firm_only[m_key]
        firm_avg = round(sum(f_vals) / len(f_vals), 2) if f_vals else None
        numeric_benchmarks.append(
            MarketMetricPercentile(
                metric_key=m_key,
                metric_label=m_label,
                unit=unit,
                p25=_percentile(vals, 25.0),
                p50_median=_percentile(vals, 50.0),
                p75=_percentile(vals, 75.0),
                p90=_percentile(vals, 90.0),
                sample_size=len(vals),
                firm_average=firm_avg,
                market_standard_band=std_band,
                off_market_threshold=off_mkt,
                rating_guidance=guidance,
            )
        )

    def _to_cat(key: str, label: str, counts: dict[str, int]) -> CategoricalBenchmark:
        total = max(sum(counts.values()), 1)
        top_count = max(counts.values())
        dist = [
            CategoricalDistributionItem(
                label=k,
                percentage=round((v / total) * 100.0, 1),
                is_market_standard=(v == top_count),
            )
            for k, v in sorted(counts.items(), key=lambda kv: -kv[1])
        ]
        return CategoricalBenchmark(
            metric_key=key,
            metric_label=label,
            sample_size=total,
            distribution=dist,
        )

    categorical_benchmarks = [
        _to_cat("arbitration_seat", "Seat of Arbitration (Indian M&A & Commercial)", seat_counts),
        _to_cat("basket_structure", "Indemnity Basket Recovery Mechanics", basket_type_counts),
        _to_cat("governing_law", "Governing Law Distribution", gov_law_counts),
    ]

    return MarketStandardsResponse(
        contract_type_key=norm_type,
        as_of_date=company_today(context.company),
        firm_clause_sample_count=len(firm_clauses),
        vault_cell_sample_count=len(vault_cells),
        numeric_benchmarks=numeric_benchmarks,
        categorical_benchmarks=categorical_benchmarks,
    )
