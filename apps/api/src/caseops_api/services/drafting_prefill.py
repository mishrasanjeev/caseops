"""Dynamic context-aware template prefill and field-wise semantic validation (BUG-078, BUG-113).

Inspects any ``DraftTemplateSchema`` dynamically via field metadata
(``name``, ``label``, ``kind``, ``help_text``, ``step_group``, ``enum_options``)
rather than hardcoding per-template switch tables, so all 46 existing templates
and any newly added template receive maximum accurate auto-population from
verified Matter and Workspace records while leaving unavailable fields blank.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, joinedload

from caseops_api.db.models import (
    Client,
    CompanyMembership,
    Matter,
    MatterAttachment,
    MatterBillingProfile,
    MatterClientAssignment,
    MatterCourtOrder,
    MatterHearing,
    MatterStatuteReference,
    Statute,
    StatuteSection,
)
from caseops_api.schemas.drafting_templates import (
    DraftingFieldSpec,
    DraftTemplateSchema,
    DraftTemplateType,
    get_template_facts_model,
    get_template_schema,
)
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.drafting_data_extraction import reviewed_fields_for_prompt
from caseops_api.services.field_validation import (
    validate_address_text,
    validate_calendar_date,
    validate_case_number,
    validate_cnr_number,
    validate_ip_identifier,
    validate_meaningful_text,
    validate_person_or_org_name,
    validate_place_name,
)
from caseops_api.services.matter_access import assert_access
from caseops_api.services.record_access_policy import visible_clients_filter
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

_TOKEN_RE = re.compile(r"[a-z0-9]+")
_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_DMY_DATE_RE = re.compile(r"^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$")
_WHOLE_INT_RE = re.compile(r"^[+-]?\d+$")
_GST_STATE_PREFIX_RE = re.compile(r"^\d{2}\s*[-–:]\s*(.+)$")

# Semantic keyword sets used for dynamic field-role inference.
_DEFENSIVE_TEMPLATE_HINTS = (
    "written_statement",
    "reply_counter_affidavit",
    "legal_notice_reply",
    "bail",
    "anticipatory_bail",
    "caveat",
)
_INITIATOR_TOKENS = frozenset(
    {
        "petitioner",
        "appellant",
        "applicant",
        "plaintiff",
        "complainant",
        "sender",
        "caveator",
        "party_a",
        "drawee",
        "payee",
    }
)
_OPPOSING_TOKENS = frozenset(
    {
        "respondent",
        "defendant",
        "accused",
        "recipient",
        "addressee",
        "contemnor",
        "aggrieved_person",
        "apprehended_applicant",
        "party_b",
        "drawer",
    }
)
_NON_PARTY_SUFFIXES = frozenset(
    {
        "address",
        "age",
        "occupation",
        "designation",
        "enrollment",
        "relationship",
        "role",
        "count",
        "consent",
        "date",
        "place",
        "religion",
        "residence",
        "summary",
        "details",
        "number",
        "kind",
        "type",
        "status",
    }
)
_HISTORICAL_DATE_HINTS = (
    "incident_date",
    "custody_since",
    "marriage_date",
    "separation_date",
    "cause_of_action_date",
    "impugned_order_date",
    "impugned_action_date",
    "impugned_judgment_date",
    "review_dismissed_date",
    "underlying_order_date",
    "deceased_date_of_death",
    "will_date",
    "cheque_date",
    "bank_memo_date",
)
_NAME_VALIDATION_EXCLUDE = frozenset(
    {
        "address",
        "age",
        "occupation",
        "designation",
        "enrollment",
        "relationship",
        "role",
        "count",
        "consent",
        "date",
        "place",
        "religion",
        "residence",
        "summary",
        "details",
        "number",
        "kind",
        "type",
        "status",
        "court",
        "forum",
        "citation",
        "format",
        "title",
        "basis",
        "law",
        "terms",
        "facts",
        "grounds",
        "relief",
        "reply",
        "response",
        "objections",
        "documents",
        "schedule",
        "chronology",
        "paragraphs",
        "notes",
        "explanation",
        "narrative",
        "undertaking",
        "particulars",
        "witnesses",
    }
)
_NAME_VALIDATION_HINTS = (
    "name",
    "deponent",
    "petitioner",
    "respondent",
    "plaintiff",
    "defendant",
    "applicant",
    "appellant",
    "counsel",
    "advocate",
    "complainant",
    "accused",
    "client",
    "sender",
    "recipient",
    "drawer",
    "drawee",
    "caveator",
    "contemnor",
    "deceased",
    "aggrieved_person",
)
_IDENTIFIER_EXACT_NAMES = frozenset(
    {
        "cnr_number",
        "cheque_number",
        "fir_number",
        "case_number",
        "suit_number",
        "petition_number",
        "high_court_case_number",
        "case_number_in_transferor_court",
        "main_proceeding_number",
        "pwdva_application_number",
        "counsel_enrollment_number",
    }
)
_CROSS_FIELD_DATE_PAIRS: tuple[tuple[str, str, str], ...] = (
    ("marriage_date", "separation_date", "separation_date"),
    ("cheque_date", "bank_memo_date", "bank_memo_date"),
    ("will_date", "deceased_date_of_death", "will_date"),
    ("impugned_order_date", "review_dismissed_date", "review_dismissed_date"),
)


@dataclass(frozen=True)
class AssignedClientInfo:
    """Verified linked client record for multi-party block composition."""

    name: str
    role: str | None = None
    address: str | None = None
    phone: str | None = None
    email: str | None = None


@dataclass(frozen=True)
class OrderSummaryItem:
    """Verified MatterCourtOrder summary entry for chronology and particulars."""

    order_date: date
    title: str | None = None
    summary: str | None = None


@dataclass(frozen=True)
class HearingSummaryItem:
    """Verified MatterHearing summary entry for chronology."""

    hearing_on: date
    forum_name: str | None = None
    purpose: str | None = None
    outcome_note: str | None = None


@dataclass(frozen=True)
class MatterPrefillContext:
    """Verified facts collected from Matter, Client, Workspace, Orders, Hearings & Extractions."""

    matter: Matter
    client_name: str | None = None
    client_contact_name: str | None = None
    client_email: str | None = None
    client_phone: str | None = None
    client_address: str | None = None
    client_city: str | None = None
    client_state: str | None = None
    client_role: str | None = None
    client_is_org: bool = False
    assigned_clients: tuple[AssignedClientInfo, ...] = ()
    opposing_party: str | None = None
    opposing_counsel: str | None = None
    court_name: str | None = None
    court_forum_number: str | None = None
    forum_level: str | None = None
    forum_city: str | None = None
    forum_district: str | None = None
    forum_state: str | None = None
    judge_name: str | None = None
    case_number: str | None = None
    cnr_number: str | None = None
    filing_number: str | None = None
    filing_date: date | None = None
    next_hearing_on: date | None = None
    matter_type: str | None = None
    practice_area: str | None = None
    description: str | None = None
    claim_amount_inr: float | None = None
    counsel_name: str | None = None
    counsel_email: str | None = None
    firm_name: str | None = None
    firm_address: str | None = None
    firm_address_source: str | None = None
    billing_place_of_supply: str | None = None
    latest_order_date: date | None = None
    latest_order_title: str | None = None
    latest_order_summary: str | None = None
    recent_orders: tuple[OrderSummaryItem, ...] = ()
    latest_hearing_on: date | None = None
    latest_hearing_forum: str | None = None
    latest_hearing_purpose: str | None = None
    recent_hearings: tuple[HearingSummaryItem, ...] = ()
    statute_references: tuple[str, ...] = ()
    statute_section_refs: tuple[str, ...] = ()
    notice_filename: str | None = None
    notice_subject: str | None = None
    notice_summary: str | None = None
    notice_source: str | None = None
    notice_authority: str | None = None
    notice_received_on: date | None = None
    notice_sent_on: date | None = None
    notice_reply_due_on: date | None = None
    notice_mode: str | None = None
    extracted: dict[str, str] = field(default_factory=dict)
    attachment_names: tuple[str, ...] = ()
    tenant_today: date | None = None


@dataclass(frozen=True)
class TemplatePrefillResult:
    matter_id: str
    template_type: str
    values: dict[str, Any]
    sources: dict[str, str]
    populated_count: int
    total_fields: int


def _clean(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None


def _compose_client_address(client: Client) -> str | None:
    parts = [
        _clean(client.address_line_1),
        _clean(client.address_line_2),
        _clean(client.city),
        _clean(client.state),
        _clean(client.postal_code),
        _clean(client.country),
    ]
    non_empty = [p for p in parts if p]
    if not non_empty:
        return None
    # Avoid returning bare default "India" when no actual street/city/state exists.
    if len(non_empty) == 1 and non_empty[0].lower() == "india":
        return None
    return ", ".join(non_empty)


def _normalise_to_iso_date(raw: str | None) -> str | None:
    text = _clean(raw)
    if not text:
        return None
    if _ISO_DATE_RE.match(text):
        try:
            date.fromisoformat(text)
            return text
        except ValueError:
            return None
    dmy = _DMY_DATE_RE.match(text)
    if dmy:
        day, month, year = int(dmy.group(1)), int(dmy.group(2)), int(dmy.group(3))
        try:
            return date(year, month, day).isoformat()
        except ValueError:
            return None
    for fmt in ("%d %B %Y", "%d %b %Y", "%B %d, %Y", "%b %d, %Y"):
        try:
            return datetime.strptime(text, fmt).date().isoformat()
        except ValueError:
            continue
    return None


def _load_matter_for_prefill(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> Matter:
    matter = session.scalar(
        select(Matter)
        .options(
            joinedload(Matter.responsible_lawyer_membership).joinedload(CompanyMembership.user),
            joinedload(Matter.assignee_membership).joinedload(CompanyMembership.user),
        )
        .where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    return matter


def _clean_place_of_supply(raw: str | None) -> str | None:
    cleaned = _clean(raw)
    if not cleaned:
        return None
    match = _GST_STATE_PREFIX_RE.match(cleaned)
    if match:
        stripped = _clean(match.group(1))
        if stripped:
            return stripped
    return cleaned


def collect_matter_prefill_context(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
) -> MatterPrefillContext:
    """Gather verified Matter, Client, Workspace, Order, Hearing, Statute, and Notice facts."""
    # 1. Linked Clients (up to 10 visible assignments ordered primary-first; fallback name match).
    assignment_rows = session.execute(
        select(MatterClientAssignment, Client)
        .join(Client, Client.id == MatterClientAssignment.client_id)
        .where(
            MatterClientAssignment.matter_id == matter.id,
            Client.company_id == context.company.id,
            visible_clients_filter(session, context=context),
        )
        .order_by(
            MatterClientAssignment.is_primary.desc(),
            MatterClientAssignment.created_at.asc(),
        )
        .limit(10)
    ).all()
    linked_client: Client | None = None
    client_role: str | None = None
    assigned_clients: list[AssignedClientInfo] = []
    if assignment_rows:
        primary_assignment, linked_client = assignment_rows[0]
        client_role = _clean(primary_assignment.role)
        for row_assignment, row_client in assignment_rows:
            row_name = _clean(row_client.name)
            if not row_name:
                continue
            assigned_clients.append(
                AssignedClientInfo(
                    name=row_name,
                    role=_clean(row_assignment.role),
                    address=_compose_client_address(row_client),
                    phone=_clean(row_client.primary_contact_phone),
                    email=_clean(row_client.primary_contact_email),
                )
            )
    elif _clean(matter.client_name):
        linked_client = session.scalar(
            select(Client)
            .where(
                Client.company_id == context.company.id,
                Client.name == matter.client_name.strip(),
                visible_clients_filter(session, context=context),
            )
            .limit(1)
        )

    client_name = _clean(linked_client.name if linked_client else None) or _clean(
        matter.client_name
    )
    client_contact_name = _clean(linked_client.primary_contact_name if linked_client else None)
    client_email = _clean(linked_client.primary_contact_email if linked_client else None) or _clean(
        matter.client_email
    )
    client_phone = _clean(linked_client.primary_contact_phone if linked_client else None) or _clean(
        matter.client_contact_number
    )
    client_address = _compose_client_address(linked_client) if linked_client else None
    client_city = _clean(linked_client.city if linked_client else None)
    client_state = _clean(linked_client.state if linked_client else None)
    client_is_org = bool(linked_client and str(linked_client.client_type).lower() != "individual")

    # 2. Advocate & Workspace / Billing profile.
    lawyer_membership = matter.responsible_lawyer_membership or matter.assignee_membership
    counsel_name: str | None = None
    counsel_email: str | None = None
    if lawyer_membership is not None and lawyer_membership.company_id == matter.company_id:
        counsel_name = _clean(lawyer_membership.user.full_name)
        counsel_email = _clean(lawyer_membership.user.email)
    if not counsel_name:
        counsel_name = _clean(getattr(context.user, "full_name", None))
    if not counsel_email:
        counsel_email = _clean(getattr(context.user, "email", None))

    billing_profile: MatterBillingProfile | None = None
    if matter.billing_profile_id:
        billing_profile = session.scalar(
            select(MatterBillingProfile).where(
                MatterBillingProfile.id == matter.billing_profile_id,
                MatterBillingProfile.company_id == context.company.id,
            )
        )
    if billing_profile is None:
        billing_profile = session.scalar(
            select(MatterBillingProfile)
            .where(MatterBillingProfile.company_id == context.company.id)
            .order_by(
                MatterBillingProfile.is_default.desc(),
                MatterBillingProfile.created_at.desc(),
            )
            .limit(1)
        )
    firm_name = _clean(billing_profile.firm_legal_name if billing_profile else None) or _clean(
        getattr(context.company, "name", None)
    )
    billing_firm_address = _clean(billing_profile.firm_address if billing_profile else None)
    company_headquarters = _clean(getattr(context.company, "headquarters", None))
    firm_address = billing_firm_address or company_headquarters
    firm_address_source = (
        "billing_profile.firm_address"
        if billing_firm_address
        else ("company.headquarters" if company_headquarters else None)
    )
    billing_place_of_supply = _clean_place_of_supply(
        billing_profile.default_place_of_supply if billing_profile else None
    )

    # 3. Recent Court Orders & Recent Hearings (up to 10 each).
    orders = list(
        session.scalars(
            select(MatterCourtOrder)
            .where(MatterCourtOrder.matter_id == matter.id)
            .order_by(MatterCourtOrder.order_date.desc(), MatterCourtOrder.created_at.desc())
            .limit(10)
        ).all()
    )
    latest_order = orders[0] if orders else None
    recent_orders = tuple(
        OrderSummaryItem(
            order_date=order.order_date,
            title=_clean(order.title),
            summary=_clean(order.summary),
        )
        for order in orders
        if order.order_date is not None
    )

    hearings = list(
        session.scalars(
            select(MatterHearing)
            .where(MatterHearing.matter_id == matter.id)
            .order_by(MatterHearing.hearing_on.desc(), MatterHearing.created_at.desc())
            .limit(10)
        ).all()
    )
    latest_hearing = hearings[0] if hearings else None
    recent_hearings = tuple(
        HearingSummaryItem(
            hearing_on=hearing.hearing_on,
            forum_name=_clean(hearing.forum_name),
            purpose=_clean(hearing.purpose),
            outcome_note=_clean(hearing.outcome_note),
        )
        for hearing in hearings
        if hearing.hearing_on is not None
    )

    # 4. Confirmed / overridden DraftingDataExtractionField entries.
    extracted: dict[str, str] = {}
    for row in reviewed_fields_for_prompt(
        session,
        company_id=context.company.id,
        matter_id=matter.id,
    ):
        key = str(getattr(row, "field_key", "") or "").strip()
        if not key or key in extracted:
            continue
        status_val = str(getattr(row, "status", "") or "")
        if status_val not in {"confirmed", "overridden"}:
            continue
        val = getattr(row, "reviewed_value", None)
        if val is None and status_val == "confirmed":
            val = getattr(row, "proposed_value", None)
        cleaned = _clean(str(val)) if val is not None else None
        if cleaned:
            extracted[key] = cleaned

    # 5. Attached verified Statute References (for governing_law & section fields).
    statute_rows = session.execute(
        select(
            Statute.short_name,
            Statute.long_name,
            Statute.enacted_year,
            StatuteSection.section_number,
        )
        .select_from(MatterStatuteReference)
        .join(StatuteSection, StatuteSection.id == MatterStatuteReference.section_id)
        .join(Statute, Statute.id == StatuteSection.statute_id)
        .where(MatterStatuteReference.matter_id == matter.id)
        .order_by(MatterStatuteReference.created_at.asc())
        .limit(15)
    ).all()
    statute_references: list[str] = []
    statute_section_refs: list[str] = []
    seen_full_refs: set[str] = set()
    seen_compact_refs: set[str] = set()
    for short_name, long_name, enacted_year, section_number in statute_rows:
        act_full = _clean(long_name) or _clean(short_name)
        act_short = _clean(short_name) or act_full
        sec_clean = _clean(section_number)
        if not act_full:
            continue
        if enacted_year and str(enacted_year) not in act_full:
            act_display = f"{act_full}, {enacted_year}"
        else:
            act_display = act_full
        if sec_clean:
            sec_lower = sec_clean.lower()
            if sec_lower.startswith(("section ", "s.", "article ", "art.", "order ", "rule ")):
                sec_display = sec_clean
                sec_compact = sec_clean
            else:
                sec_display = f"Section {sec_clean}"
                sec_compact = f"s.{sec_clean}"
            full_ref = f"{act_display}, {sec_display}"
            compact_ref = f"{act_short} {sec_compact}"
        else:
            full_ref = act_display
            compact_ref = act_short or act_display
        if full_ref not in seen_full_refs:
            seen_full_refs.add(full_ref)
            statute_references.append(full_ref)
        if compact_ref not in seen_compact_refs:
            seen_compact_refs.add(compact_ref)
            statute_section_refs.append(compact_ref)

    # 6. Latest notice attachment metadata (for notice & reply templates).
    latest_notice = session.scalar(
        select(MatterAttachment)
        .where(
            MatterAttachment.matter_id == matter.id,
            MatterAttachment.removed_at.is_(None),
            or_(
                MatterAttachment.document_type == "notice",
                MatterAttachment.notice_subject.is_not(None),
                MatterAttachment.notice_summary.is_not(None),
                MatterAttachment.notice_authority.is_not(None),
                MatterAttachment.notice_source.is_not(None),
                MatterAttachment.notice_received_on.is_not(None),
                MatterAttachment.notice_sent_on.is_not(None),
                MatterAttachment.notice_reply_due_on.is_not(None),
                MatterAttachment.notice_mode.is_not(None),
            ),
        )
        .order_by(
            MatterAttachment.notice_received_on.desc().nullslast(),
            MatterAttachment.created_at.desc(),
        )
        .limit(1)
    )

    # 7. Non-removed attachments (for supporting documents / index templates).
    attachments = list(
        session.scalars(
            select(MatterAttachment.original_filename)
            .where(
                MatterAttachment.matter_id == matter.id,
                MatterAttachment.removed_at.is_(None),
            )
            .order_by(MatterAttachment.created_at.asc())
            .limit(20)
        ).all()
    )

    claim_amount_inr: float | None = None
    if matter.claim_amount_minor is not None and matter.claim_amount_minor > 0:
        claim_amount_inr = round(matter.claim_amount_minor / 100.0, 2)

    return MatterPrefillContext(
        matter=matter,
        client_name=client_name,
        client_contact_name=client_contact_name,
        client_email=client_email,
        client_phone=client_phone,
        client_address=client_address,
        client_city=client_city,
        client_state=client_state,
        client_role=client_role,
        client_is_org=client_is_org,
        assigned_clients=tuple(assigned_clients),
        opposing_party=_clean(matter.opposing_party),
        opposing_counsel=_clean(matter.opposing_counsel),
        court_name=_clean(matter.court_name)
        or _clean(latest_hearing.forum_name if latest_hearing else None),
        court_forum_number=_clean(matter.court_forum_number),
        forum_level=_clean(matter.forum_level),
        forum_city=_clean(matter.forum_city),
        forum_district=_clean(matter.forum_district),
        forum_state=_clean(matter.forum_state),
        judge_name=_clean(matter.judge_name)
        or _clean(latest_hearing.judge_name if latest_hearing else None),
        case_number=_clean(matter.case_number)
        or _clean(matter.filing_number)
        or _clean(matter.temporary_e_case_number)
        or extracted.get("case_number"),
        cnr_number=_clean(matter.cnr_number),
        filing_number=_clean(matter.filing_number),
        filing_date=matter.filing_date,
        next_hearing_on=matter.next_hearing_on,
        matter_type=_clean(matter.matter_type),
        practice_area=_clean(matter.practice_area),
        description=_clean(matter.description),
        claim_amount_inr=claim_amount_inr,
        counsel_name=counsel_name,
        counsel_email=counsel_email,
        firm_name=firm_name,
        firm_address=firm_address,
        firm_address_source=firm_address_source,
        billing_place_of_supply=billing_place_of_supply,
        latest_order_date=latest_order.order_date if latest_order else None,
        latest_order_title=_clean(latest_order.title if latest_order else None),
        latest_order_summary=_clean(latest_order.summary if latest_order else None),
        recent_orders=recent_orders,
        latest_hearing_on=latest_hearing.hearing_on if latest_hearing else None,
        latest_hearing_forum=_clean(latest_hearing.forum_name if latest_hearing else None),
        latest_hearing_purpose=_clean(latest_hearing.purpose if latest_hearing else None),
        recent_hearings=recent_hearings,
        statute_references=tuple(statute_references),
        statute_section_refs=tuple(statute_section_refs),
        notice_filename=_clean(latest_notice.original_filename if latest_notice else None),
        notice_subject=_clean(latest_notice.notice_subject if latest_notice else None),
        notice_summary=_clean(latest_notice.notice_summary if latest_notice else None),
        notice_source=_clean(latest_notice.notice_source if latest_notice else None),
        notice_authority=_clean(latest_notice.notice_authority if latest_notice else None),
        notice_received_on=latest_notice.notice_received_on if latest_notice else None,
        notice_sent_on=latest_notice.notice_sent_on if latest_notice else None,
        notice_reply_due_on=latest_notice.notice_reply_due_on if latest_notice else None,
        notice_mode=_clean(latest_notice.notice_mode if latest_notice else None),
        extracted=extracted,
        attachment_names=tuple(name for name in attachments if name and name.strip()),
        tenant_today=company_today(context.company),
    )


def _tokenize(*parts: str | None) -> set[str]:
    tokens: set[str] = set()
    for part in parts:
        if not part:
            continue
        for tok in _TOKEN_RE.findall(part.lower()):
            tokens.add(tok)
    return tokens


def _is_defensive_template(schema: DraftTemplateSchema) -> bool:
    slug = schema.template_type.lower()
    if any(hint in slug for hint in _DEFENSIVE_TEMPLATE_HINTS):
        return True
    summary_blob = f"{schema.display_name} {schema.summary}".lower()
    return any(
        phrase in summary_blob
        for phrase in (
            "defendant-side",
            "written statement",
            "reply to legal notice",
            "counter-affidavit",
        )
    )


def _client_plays_respondent_side(ctx: MatterPrefillContext, schema: DraftTemplateSchema) -> bool:
    """True when our client is the defendant/respondent/accused side for this template."""
    slug = schema.template_type.lower()
    if slug in {"written_statement", "bail", "anticipatory_bail"}:
        return True
    if ctx.client_role:
        role_lower = ctx.client_role.lower()
        if any(r in role_lower for r in ("defendant", "respondent", "accused")):
            return True
        if any(r in role_lower for r in ("plaintiff", "petitioner", "complainant", "appellant")):
            return False
    return False


def _match_enum_option(candidate: str | None, options: list[str] | None) -> str | None:
    if not candidate or not options:
        return None
    norm = candidate.strip().lower().replace(" ", "_")
    for opt in options:
        opt_norm = opt.strip().lower().replace(" ", "_")
        if norm == opt_norm or norm in opt_norm or opt_norm in norm:
            return opt
    return None


def _template_party_labels(template_slug: str, *, defensive: bool) -> tuple[str, str, bool]:
    """Return (client_side_label, opposing_side_label, override_client_role)."""
    if template_slug == "conveyancing_deed":
        return "First Party", "Second Party", True
    if template_slug == "execution_application":
        return "Decree-Holder", "Judgment-Debtor", True
    if template_slug == "mutual_consent_divorce":
        return "First Petitioner", "Second Petitioner", True
    if template_slug in {"criminal_complaint", "cheque_bounce_complaint"}:
        return "Complainant", "Accused", True
    if template_slug == "written_statement":
        return "Defendant", "Plaintiff", True
    if template_slug == "civil_suit":
        return "Plaintiff", "Defendant", True
    if defensive:
        return "Respondent", "Petitioner", False
    return "Petitioner", "Respondent", False


def _compose_parties_block(
    ctx: MatterPrefillContext,
    *,
    defensive: bool,
    template_slug: str = "",
) -> str | None:
    lines: list[str] = []
    client_base_label, opp_label, override_role = _template_party_labels(
        template_slug, defensive=defensive
    )

    clients_to_render: list[AssignedClientInfo] = list(ctx.assigned_clients)
    if not clients_to_render and ctx.client_name:
        clients_to_render.append(
            AssignedClientInfo(
                name=ctx.client_name,
                role=ctx.client_role,
                address=ctx.client_address,
                phone=ctx.client_phone,
                email=ctx.client_email,
            )
        )

    multi_clients = len(clients_to_render) > 1
    for idx, client_info in enumerate(clients_to_render, start=1):
        role_label = (
            client_base_label if override_role or not client_info.role else client_info.role.title()
        )
        numbered_label = f"{role_label} {idx}" if multi_clients else role_label
        client_bits = [f"{numbered_label}: {client_info.name}"]
        if client_info.address:
            client_bits.append(f"Address: {client_info.address}")
        contact_bits = [b for b in (client_info.phone, client_info.email) if b]
        if contact_bits:
            client_bits.append(f"Contact: {', '.join(contact_bits)}")
        lines.append(" | ".join(client_bits))

    if ctx.opposing_party:
        opp_line = f"{opp_label}: {ctx.opposing_party}"
        if ctx.opposing_counsel:
            opp_line += f" (Counsel: {ctx.opposing_counsel})"
        lines.append(opp_line)
    return "\n".join(lines) if lines else None


def _compose_sender_details(ctx: MatterPrefillContext) -> str | None:
    lines: list[str] = []
    if ctx.client_name:
        lines.append(f"Client: {ctx.client_name}")
    if ctx.client_address:
        lines.append(f"Client Address: {ctx.client_address}")
    if ctx.counsel_name:
        adv_line = f"Advocate: {ctx.counsel_name}"
        if ctx.counsel_email:
            adv_line += f" ({ctx.counsel_email})"
        lines.append(adv_line)
    if ctx.firm_name:
        lines.append(f"Law Firm: {ctx.firm_name}")
    if ctx.firm_address:
        lines.append(f"Office Address: {ctx.firm_address}")
    return "\n".join(lines) if lines else None


def _compose_notice_reference(ctx: MatterPrefillContext) -> str | None:
    has_notice_meta = any(
        (
            ctx.notice_subject,
            ctx.notice_summary,
            ctx.notice_authority,
            ctx.notice_source,
            ctx.notice_sent_on,
            ctx.notice_received_on,
        )
    )
    if not has_notice_meta:
        return None
    lines: list[str] = []
    if ctx.notice_subject:
        lines.append(f"Notice Subject: {ctx.notice_subject}")
    elif ctx.notice_filename:
        lines.append(f"Notice Document: {ctx.notice_filename}")
    issuer = ctx.notice_authority or ctx.notice_source
    if issuer:
        lines.append(f"Issued By / Authority: {issuer}")
    if ctx.notice_sent_on:
        lines.append(f"Notice Date: {format_display_date(ctx.notice_sent_on)}")
    if ctx.notice_received_on:
        lines.append(f"Received On: {format_display_date(ctx.notice_received_on)}")
    if ctx.notice_summary:
        lines.append(f"Summary: {ctx.notice_summary}")
    return "\n".join(lines) if lines else None


def _compose_notice_service(ctx: MatterPrefillContext) -> str | None:
    parts: list[str] = []
    if ctx.notice_mode:
        parts.append(f"Mode: {ctx.notice_mode}")
    if ctx.notice_sent_on:
        parts.append(f"Sent On: {format_display_date(ctx.notice_sent_on)}")
    if ctx.notice_received_on:
        parts.append(f"Received On: {format_display_date(ctx.notice_received_on)}")
    issuer = ctx.notice_authority or ctx.notice_source
    if issuer:
        parts.append(f"Authority / Source: {issuer}")
    return " | ".join(parts) if parts else None


def _compose_notice_deadline(ctx: MatterPrefillContext) -> str | None:
    if ctx.notice_reply_due_on is None:
        return None
    return f"Reply due on or before {format_display_date(ctx.notice_reply_due_on)}"


def _compose_case_particulars(ctx: MatterPrefillContext) -> str | None:
    lines: list[str] = []
    if ctx.case_number:
        lines.append(f"Case Number: {ctx.case_number}")
    if ctx.cnr_number:
        lines.append(f"CNR: {ctx.cnr_number}")
    if ctx.filing_number and ctx.filing_number != ctx.case_number:
        lines.append(f"Filing Number: {ctx.filing_number}")
    if ctx.matter_type:
        lines.append(f"Matter Type: {ctx.matter_type}")
    if ctx.court_forum_number:
        lines.append(f"Court / Bench No.: {ctx.court_forum_number}")
    if ctx.filing_date:
        lines.append(f"Filing Date: {format_display_date(ctx.filing_date)}")
    if ctx.judge_name:
        lines.append(f"Presiding Judge: {ctx.judge_name}")
    if ctx.next_hearing_on:
        lines.append(f"Next Hearing Date: {format_display_date(ctx.next_hearing_on)}")
    if ctx.recent_orders:
        for order in ctx.recent_orders[:3]:
            desc = order.title or "Order"
            if order.summary:
                desc = f"{desc} — {order.summary[:240]}"
            lines.append(f"Order ({format_display_date(order.order_date)}): {desc}")
    elif ctx.latest_order_date and ctx.latest_order_summary:
        lines.append(
            f"Latest Order ({format_display_date(ctx.latest_order_date)}): "
            f"{ctx.latest_order_summary[:240]}"
        )
    return "\n".join(lines) if lines else None


def _compose_chronology(ctx: MatterPrefillContext) -> str | None:
    entries: list[tuple[date, str]] = []
    seen: set[tuple[date, str]] = set()

    def _add(dt: date | None, text: str) -> None:
        if dt is None or not text:
            return
        key = (dt, text)
        if key not in seen:
            seen.add(key)
            entries.append(key)

    if ctx.filing_date:
        ref_code = ctx.case_number or ctx.matter.matter_code
        _add(ctx.filing_date, f"Matter filed ({ref_code})")
    if ctx.notice_sent_on:
        subj = ctx.notice_subject or "Notice issued"
        _add(ctx.notice_sent_on, f"Notice sent: {subj[:140]}")
    if ctx.notice_received_on:
        subj = ctx.notice_subject or "Notice received"
        _add(ctx.notice_received_on, f"Notice received: {subj[:140]}")

    if ctx.recent_orders:
        for order in ctx.recent_orders:
            label = order.title or "Court order passed"
            if order.summary:
                label = f"{label} — {order.summary[:140]}"
            _add(order.order_date, label)
    elif ctx.latest_order_date:
        label = ctx.latest_order_title or "Court order passed"
        if ctx.latest_order_summary:
            label = f"{label} — {ctx.latest_order_summary[:140]}"
        _add(ctx.latest_order_date, label)

    hearing_dates: set[date] = set()
    if ctx.recent_hearings:
        for hearing in ctx.recent_hearings:
            hearing_dates.add(hearing.hearing_on)
            purpose = hearing.purpose or "Hearing listed"
            desc = f"Hearing: {purpose}"
            if hearing.outcome_note:
                desc = f"{desc} ({hearing.outcome_note[:100]})"
            _add(hearing.hearing_on, desc)
    elif ctx.latest_hearing_on:
        hearing_dates.add(ctx.latest_hearing_on)
        purpose = ctx.latest_hearing_purpose or "Hearing listed"
        _add(ctx.latest_hearing_on, f"Hearing: {purpose}")

    if ctx.next_hearing_on and ctx.next_hearing_on not in hearing_dates:
        _add(ctx.next_hearing_on, "Next hearing scheduled")

    if not entries:
        return None
    entries.sort(key=lambda item: item[0])
    return "\n".join(f"{format_display_date(dt)}: {desc}" for dt, desc in entries)


def _infer_field_value(
    field_spec: DraftingFieldSpec,
    *,
    schema: DraftTemplateSchema,
    ctx: MatterPrefillContext,
) -> tuple[Any, str] | None:
    """Dynamically map a single DraftingFieldSpec to verified Matter/Workspace context."""
    name = field_spec.name.lower()
    label = (field_spec.label or "").lower()
    help_text = (field_spec.help_text or "").lower()
    kind = field_spec.kind
    name_tokens = _tokenize(name)
    all_tokens = _tokenize(name, label, help_text)
    defensive = _is_defensive_template(schema)
    client_on_defense = _client_plays_respondent_side(ctx, schema)
    template_slug = schema.template_type.lower()

    # Never prefill explicit transaction selector.
    if name == "instrument_type":
        return None

    # 1. Exact confirmed extraction match (highest precision for FIR / PS / extracted parties,
    # and allows confirmed extractions for deponent_age, deponent_occupation, and
    # counsel_enrollment_number without ever fabricating unrecorded attributes).
    if name in ctx.extracted:
        raw_val = ctx.extracted[name]
        if kind == "date":
            iso = _normalise_to_iso_date(raw_val)
            if iso:
                return iso, f"extraction.{name}"
        elif kind == "number":
            cleaned_num = str(raw_val).strip()
            if cleaned_num:
                try:
                    parsed_num: float | None = float(cleaned_num)
                except ValueError:
                    parsed_num = None
                if parsed_num is not None and math.isfinite(parsed_num):
                    return (
                        int(parsed_num) if parsed_num.is_integer() else parsed_num,
                        f"extraction.{name}",
                    )
        elif kind in {"string", "text"}:
            return raw_val, f"extraction.{name}"

    # Never fabricate unrecorded personal attributes from unrelated matter fields.
    if name in {
        "deponent_age",
        "deponent_occupation",
        "counsel_enrollment_number",
        "senior_advocate_name",
    }:
        return None

    # 2. Boolean inference from verified matter metadata.
    if kind == "boolean":
        if "commercial" in name_tokens and ctx.practice_area:
            if "commercial" in ctx.practice_area.lower():
                return True, "matter.practice_area"
        return None

    # 3. Enum inference from verified matter metadata (only when clear match exists).
    if kind == "enum":
        if "court" in name_tokens and ctx.forum_level:
            matched = _match_enum_option(ctx.forum_level, field_spec.enum_options)
            if matched:
                return matched, "matter.forum_level"
        if "role" in name_tokens and ctx.client_role:
            matched = _match_enum_option(ctx.client_role, field_spec.enum_options)
            if matched:
                return matched, "client.role"
        if name == "matter_type" and ctx.practice_area:
            pa = ctx.practice_area.lower()
            for candidate, target in (
                ("criminal", "criminal"),
                ("matrimonial", "matrimonial"),
                ("family", "matrimonial"),
                ("commercial", "civil"),
                ("civil", "civil"),
            ):
                if candidate in pa:
                    matched = _match_enum_option(target, field_spec.enum_options)
                    if matched:
                        return matched, "matter.practice_area"
        if name in {"writ_kind", "contempt_kind", "slp_kind"} and ctx.practice_area:
            pa = ctx.practice_area.lower()
            if "criminal" in pa:
                matched = _match_enum_option("criminal", field_spec.enum_options)
                if matched:
                    return matched, "matter.practice_area"
            elif "civil" in pa or "commercial" in pa:
                matched = _match_enum_option("civil", field_spec.enum_options)
                if matched:
                    return matched, "matter.practice_area"
        return None

    # 4. Number inference (only for monetary valuation/claim fields — NEVER counts/ages/days).
    if kind == "number":
        monetary_hints = {"valuation", "amount", "value", "claim", "consideration", "inr"}
        non_monetary_hints = {
            "age",
            "days",
            "count",
            "applications",
            "pages",
            "witness",
            "children",
            "deadline",
        }
        if (name_tokens & monetary_hints) and not (name_tokens & non_monetary_hints):
            if ctx.claim_amount_inr is not None:
                return ctx.claim_amount_inr, "matter.claim_amount_minor"
        return None

    # 5. Date fields.
    if kind == "date":
        if name in {"sworn_date", "execution_date"} or (
            "swearing" in all_tokens and "date" in all_tokens
        ):
            if ctx.tenant_today is not None:
                return ctx.tenant_today.isoformat(), "tenant.today"
        if (
            "impugned" in name_tokens
            or "underlying" in name_tokens
            or ("order" in name_tokens and "date" in name_tokens)
            or ("judgment" in name_tokens and "date" in name_tokens)
        ):
            if ctx.latest_order_date is not None:
                return ctx.latest_order_date.isoformat(), "court_order.latest.order_date"
        if "incident" in name_tokens and "incident_date" in ctx.extracted:
            iso = _normalise_to_iso_date(ctx.extracted["incident_date"])
            if iso:
                return iso, "extraction.incident_date"
        if "filing" in name_tokens and ctx.filing_date is not None:
            return ctx.filing_date.isoformat(), "matter.filing_date"
        return None

    # 6. Counsel / Advocate fields.
    if ("counsel" in name_tokens or "advocate" in name_tokens) and "opposing" not in name_tokens:
        if "address" in name_tokens:
            if ctx.firm_address:
                return ctx.firm_address, ctx.firm_address_source or "billing_profile.firm_address"
            return None
        if "name" in name_tokens or name in {"counsel", "advocate"}:
            if ctx.counsel_name:
                return ctx.counsel_name, "matter.responsible_lawyer"
            return None

    # 7. Structured multi-party / sender / addressee / notice metadata blocks.
    if name == "parties" or (
        "parties" in name_tokens and kind == "text" and "opposite" not in name_tokens
    ):
        composed = _compose_parties_block(
            ctx,
            defensive=defensive or client_on_defense,
            template_slug=template_slug,
        )
        if composed:
            return composed, "matter.parties"
        return None

    if name == "sender_details":
        sender = _compose_sender_details(ctx)
        if sender:
            return sender, "matter.client_and_counsel"
        return None

    if name == "addressee_details":
        if ctx.opposing_party:
            text = ctx.opposing_party
            if ctx.opposing_counsel:
                text = f"{text}\nThrough Counsel: {ctx.opposing_counsel}"
            return text, "matter.opposing_party"
        fallback_addressee = ctx.notice_authority or ctx.notice_source
        if fallback_addressee:
            return fallback_addressee, "attachment.notice_authority"
        return None

    if name == "reference_document":
        notice_ref = _compose_notice_reference(ctx)
        if notice_ref:
            return notice_ref, "attachment.notice_metadata"
        return None

    if name == "service_details":
        service = _compose_notice_service(ctx)
        if service:
            return service, "attachment.notice_service"
        return None

    if name == "deadline_terms":
        deadline = _compose_notice_deadline(ctx)
        if deadline:
            return deadline, "attachment.notice_reply_due_on"
        return None

    if name == "notice_requirements":
        req_bits = [
            bit for bit in (_compose_notice_service(ctx), _compose_notice_deadline(ctx)) if bit
        ]
        if req_bits:
            return "\n".join(req_bits), "attachment.notice_metadata"
        return None

    # 8. Address fields.
    if "address" in name_tokens:
        # Property / deceased / incident addresses are distinct from client residential address.
        excluded_addr_tokens = {
            "property",
            "deceased",
            "incident",
            "opposing",
            "respondent",
            "defendant",
        }
        if name_tokens & excluded_addr_tokens:
            return None
        if ctx.client_address:
            return ctx.client_address, "client.address"
        return None

    # 9. Case / suit / petition / FIR / reference number & particulars (BEFORE Court/Forum!).
    if name == "case_particulars":
        particulars = _compose_case_particulars(ctx)
        if particulars:
            return particulars, "matter.case_particulars"
        return None

    if "fir" in name_tokens and "number" in name_tokens:
        if "fir_number" in ctx.extracted:
            return ctx.extracted["fir_number"], "extraction.fir_number"
        return None

    if "police" in name_tokens and "station" in name_tokens:
        if "police_station" in ctx.extracted:
            return ctx.extracted["police_station"], "extraction.police_station"
        return None

    case_id_tokens = {
        "case",
        "suit",
        "petition",
        "proceeding",
        "filing",
        "matter",
        "pwdva",
        "application",
    }
    if (name_tokens & {"number", "reference"}) and (name_tokens & case_id_tokens):
        if "high" in name_tokens:
            court_lower = (ctx.court_name or "").lower()
            if ctx.case_number and (
                ctx.forum_level == "high_court"
                or "high court" in court_lower
                or bool(re.search(r"\bhc\b", court_lower))
            ):
                return ctx.case_number, "matter.case_number"
            return None
        if ctx.case_number:
            return ctx.case_number, "matter.case_number"
        return None

    # 10. Court / Forum / Bench fields.
    if ("court" in name_tokens or "forum" in name_tokens) and not (
        name_tokens & {"number", "reference"}
    ):
        court_lower = (ctx.court_name or "").lower()
        if "high" in name_tokens:
            if ctx.court_name and (
                ctx.forum_level == "high_court"
                or "high court" in court_lower
                or bool(re.search(r"\bhc\b", court_lower))
            ):
                return ctx.court_name, "matter.court_name"
            return None
        if "transferee" in name_tokens:
            return None
        if "transferor" in name_tokens:
            # Transfer petitions can originate from District Courts, High Courts, or Tribunals.
            if (
                ctx.court_name
                and ctx.forum_level != "supreme_court"
                and "supreme court" not in court_lower
            ):
                return ctx.court_name, "matter.court_name"
            return None
        if name_tokens & {"lower", "magistrate"}:
            if ctx.court_name and (
                ctx.forum_level in {"district_court", "lower_court"}
                or any(w in court_lower for w in ("magistrate", "district", "sessions"))
            ):
                return ctx.court_name, "matter.court_name"
            return None
        if ctx.court_name:
            return ctx.court_name, "matter.court_name"
        return None

    # 11. Deponent name (Affidavit / Counter-affidavit).
    if "deponent" in name_tokens and "name" in name_tokens:
        if ctx.client_is_org and ctx.client_contact_name:
            return ctx.client_contact_name, "client.primary_contact_name"
        if ctx.client_name:
            return ctx.client_name, "matter.client_name"
        return None

    # 12. Direct client name field.
    if name == "client_name":
        if ctx.client_name:
            return ctx.client_name, "matter.client_name"
        return None

    # 13. Party names — dynamically respect defensive vs initiating orientation!
    if not (name_tokens & _NON_PARTY_SUFFIXES) and (
        "name" in name_tokens or name in {"party_a", "party_b"}
    ):
        if "deceased" in name_tokens or "witness" in name_tokens or "bank" in name_tokens:
            return None
        # Check opposing-side party fields first when compound name like apprehended_applicant_name.
        if (
            name == "apprehended_applicant_name"
            or name == "aggrieved_person_name"
            or name == "party_b_name"
            or (name_tokens & _OPPOSING_TOKENS)
        ):
            # Special defensive templates where our client IS the defendant/accused!
            if template_slug in {"bail", "anticipatory_bail"} and "accused" in name_tokens:
                if ctx.client_name:
                    return ctx.client_name, "matter.client_name"
                return None
            if template_slug == "written_statement" and "defendant" in name_tokens:
                if ctx.client_name:
                    return ctx.client_name, "matter.client_name"
                return None
            if name == "drawer_name":
                # Cheque bounce notice: drawer wrote the dishonoured cheque (opposing party).
                if ctx.opposing_party:
                    return ctx.opposing_party, "matter.opposing_party"
                return None
            if ctx.opposing_party:
                return ctx.opposing_party, "matter.opposing_party"
            return None

        if name == "party_a_name" or (name_tokens & _INITIATOR_TOKENS):
            if template_slug == "written_statement" and "plaintiff" in name_tokens:
                # Written statement: plaintiff is the opposing party!
                if ctx.opposing_party:
                    return ctx.opposing_party, "matter.opposing_party"
                return None
            if ctx.client_name:
                return ctx.client_name, "matter.client_name"
            return None

    # 14. Case title / subject.
    if name == "case_title":
        if ctx.client_name and ctx.opposing_party:
            return f"{ctx.client_name} v. {ctx.opposing_party}", "matter.parties"
        if _clean(ctx.matter.title):
            return ctx.matter.title.strip(), "matter.title"
        return None
    if name == "subject":
        if ctx.notice_subject:
            return ctx.notice_subject, "attachment.notice_subject"
        if _clean(ctx.matter.title):
            return ctx.matter.title.strip(), "matter.title"
        return None

    # 15. Place / city of swearing or execution.
    if name in {"sworn_place", "execution_place"} or (
        ("place" in name_tokens or "city" in name_tokens)
        and not (name_tokens & {"marriage", "incident", "cause"})
    ):
        if ctx.forum_city:
            return ctx.forum_city, "matter.forum_city"
        if ctx.client_city:
            return ctx.client_city, "client.city"
        if ctx.forum_district:
            return ctx.forum_district, "matter.forum_location"
        if ctx.forum_state:
            return ctx.forum_state, "matter.forum_location"
        if ctx.billing_place_of_supply:
            return ctx.billing_place_of_supply, "billing_profile.default_place_of_supply"
        return None

    # 16. Facts / background / case summary / material facts / narrative (BEFORE impugned order!).
    if name in {
        "facts_brief",
        "material_facts",
        "case_summary",
        "transaction_facts",
        "main_petition_summary",
        "main_proceeding_summary",
        "underlying_cause_of_action",
        "narrative",
    } or (
        "facts" in name_tokens
        and kind == "text"
        and "additional" not in name_tokens
        and "breach" not in name_tokens
    ):
        if ctx.description:
            return ctx.description, "matter.description"
        return None

    # 17. Impugned order / proceedings summary.
    if (
        ("impugned" in name_tokens or "underlying" in name_tokens)
        and (name_tokens & {"order", "proceedings", "action", "summary"})
        and "reliefs" not in name_tokens
        and "cause" not in name_tokens
    ):
        if ctx.latest_order_summary:
            summary = (
                f"{ctx.latest_order_title}: {ctx.latest_order_summary}"
                if ctx.latest_order_title
                else ctx.latest_order_summary
            )
            return summary, "court_order.latest.summary"
        return None

    # 18. Governing law & statute sections (confirmed extractions first, then attached statutes).
    if name == "governing_law":
        if ctx.statute_references:
            return "; ".join(ctx.statute_references), "matter.statute_references"
        return None

    if name in {
        "sections_charged",
        "alleged_sections",
        "apprehended_sections",
        "statutory_offences",
        "statutory_offences_compounded",
        "statutory_violations",
    }:
        if "statute_sections" in ctx.extracted:
            return ctx.extracted["statute_sections"], "extraction.statute_sections"
        if ctx.statute_section_refs:
            return ", ".join(ctx.statute_section_refs), "matter.statute_references"
        return None

    # 19. Chronology & Supporting documents.
    if name == "chronology":
        chron = _compose_chronology(ctx)
        if chron:
            return chron, "matter.chronology"
        return None

    if name in {"supporting_documents", "documents_to_index", "documents_relied"}:
        if ctx.attachment_names:
            return "\n".join(ctx.attachment_names), "matter.attachments"
        return None

    # 20. Consideration / valuation text field.
    if name == "consideration" and ctx.claim_amount_inr is not None:
        return f"INR {ctx.claim_amount_inr:,.2f}", "matter.claim_amount_minor"

    return None


def build_template_prefill(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    template_type: str,
) -> TemplatePrefillResult:
    """Dynamically populate the maximum reliable fields for any drafting template."""
    try:
        template_enum = DraftTemplateType(template_type)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown drafting template '{template_type}'.",
        ) from exc

    matter = _load_matter_for_prefill(session, context=context, matter_id=matter_id)
    schema = get_template_schema(template_enum)
    prefill_ctx = collect_matter_prefill_context(session, context=context, matter=matter)

    values: dict[str, Any] = {}
    sources: dict[str, str] = {}
    for field_spec in schema.fields:
        inferred = _infer_field_value(field_spec, schema=schema, ctx=prefill_ctx)
        if inferred is None:
            continue
        val, source = inferred
        if val is None or val == "":
            continue
        values[field_spec.name] = val
        sources[field_spec.name] = source

    return TemplatePrefillResult(
        matter_id=matter.id,
        template_type=schema.template_type,
        values=values,
        sources=sources,
        populated_count=len(values),
        total_fields=len(schema.fields),
    )


# ---------------------------------------------------------------
# Centralized semantic field-wise validation across ALL templates
# (BUG-078, BUG-113, BUG-004).
# ---------------------------------------------------------------


def classify_field_semantic_role(
    name: str,
    *,
    label: str = "",
    kind: str = "string",
) -> str:
    """Return the universal semantic validation role for every drafting field."""
    lower = name.lower()
    label_lower = label.lower().strip()
    tokens = _tokenize(lower)

    if kind == "boolean":
        return "boolean"
    if kind == "enum":
        return "enum"
    if kind == "date" or lower.endswith("_date") or lower == "custody_since":
        return "date"
    if "age" in tokens or label_lower == "age":
        return "age"
    if kind == "number":
        return "number"
    if lower == "statement_paragraphs":
        return "statement_paragraphs"
    if "occupation" in tokens:
        return "occupation"
    if "address" in tokens or "residence" in tokens:
        return "address"
    if (tokens & {"place", "city", "jurisdiction"}) and not (tokens & {"date"}):
        return "place"
    if kind == "string" and (
        lower in _IDENTIFIER_EXACT_NAMES
        or ("number" in tokens and not (tokens & {"pages", "children", "witness", "days"}))
    ):
        return "identifier"
    if kind == "string" and (tokens & {"court", "forum"}):
        return "court_or_forum"
    if (
        kind == "string"
        and (lower.endswith("_name") or any(hint in lower for hint in _NAME_VALIDATION_HINTS))
        and not (tokens & _NAME_VALIDATION_EXCLUDE)
    ):
        return "name"
    return "meaningful_text"


def _extract_property_constraints(
    json_schema: dict[str, Any],
    field_name: str,
) -> dict[str, Any]:
    """Unwrap Pydantic v2 property metadata (including anyOf for Optional fields)."""
    props = json_schema.get("properties")
    if not isinstance(props, dict):
        return {}
    raw_prop = props.get(field_name)
    if not isinstance(raw_prop, dict):
        return {}
    effective: dict[str, Any] = dict(raw_prop)
    any_of = raw_prop.get("anyOf")
    if isinstance(any_of, list):
        for branch in any_of:
            if isinstance(branch, dict) and branch.get("type") != "null":
                effective.update(branch)
                break
    return effective


def _validate_age(value: object, *, field_label: str) -> str | None:
    if isinstance(value, bool):
        return f"{field_label} must be a whole number between 1 and 120."
    if isinstance(value, int):
        age = value
    elif isinstance(value, float):
        if not math.isfinite(value) or not value.is_integer():
            return f"{field_label} must be a whole number between 1 and 120."
        age = int(value)
    elif isinstance(value, str):
        cleaned = value.strip()
        if not cleaned:
            return f"{field_label} must be a whole number between 1 and 120."
        if not _WHOLE_INT_RE.match(cleaned):
            return f"{field_label} must be a whole number between 1 and 120."
        age = int(cleaned)
    else:
        return f"{field_label} must be a whole number between 1 and 120."
    if age < 1 or age > 120:
        return f"{field_label} must be between 1 and 120."
    return None


def _validate_number(
    value: object,
    *,
    field_label: str,
    constraints: dict[str, Any],
) -> str | None:
    if isinstance(value, bool):
        return f"{field_label} must be a valid number."
    if isinstance(value, (int, float)):
        num = float(value)
    elif isinstance(value, str):
        cleaned = value.strip()
        if not cleaned:
            return f"{field_label} must be a valid number."
        try:
            num = float(cleaned)
        except ValueError:
            return f"{field_label} must be a valid number."
    else:
        return f"{field_label} must be a valid number."

    if not math.isfinite(num):
        return f"{field_label} must be a valid number."

    if constraints.get("type") == "integer" and not num.is_integer():
        return f"{field_label} must be a whole number."

    exclusive_min = constraints.get("exclusiveMinimum")
    if isinstance(exclusive_min, (int, float)) and num <= exclusive_min:
        return f"{field_label} must be greater than {exclusive_min}."

    minimum = constraints.get("minimum")
    if isinstance(minimum, (int, float)) and num < minimum:
        return f"{field_label} must be at least {minimum}."

    exclusive_max = constraints.get("exclusiveMaximum")
    if isinstance(exclusive_max, (int, float)) and num >= exclusive_max:
        return f"{field_label} must be less than {exclusive_max}."

    maximum = constraints.get("maximum")
    if isinstance(maximum, (int, float)) and num > maximum:
        return f"{field_label} must be at most {maximum}."

    return None


def _validate_identifier(
    value: object,
    *,
    field_name: str,
    field_label: str,
    max_length: int,
    for_preview: bool,
) -> str | None:
    if not isinstance(value, str):
        return f"{field_label} must be a valid identifier."
    cleaned = value.strip()
    if not cleaned:
        return f"{field_label} cannot be blank or spaces only."
    lower = field_name.lower()
    try:
        if lower == "cnr_number":
            validate_cnr_number(cleaned)
            return None
        if lower == "cheque_number":
            validate_ip_identifier(
                cleaned,
                field_label=field_label,
                required=True,
                min_length=1 if for_preview else 2,
                max_length=min(max_length, 64),
            )
            return None
        # Permit composite "+" references (e.g. "FIR 145/2025 + Crl. M.C. 412/2026").
        segments = cleaned.split("+") if "+" in cleaned else [cleaned]
        for seg in segments:
            seg_clean = seg.strip()
            if not seg_clean:
                return (
                    f"{field_label} must contain letters or digits and permitted separators "
                    "(/, -, ., (, ))."
                )
            if for_preview and len(seg_clean) == 1 and seg_clean.isalnum():
                continue
            validate_case_number(seg_clean, field_label=field_label)
        return None
    except ValueError as exc:
        return str(exc)


def _validate_calendar_date(
    value: object,
    *,
    field_name: str,
    field_label: str,
    today: date | None,
) -> tuple[str | None, date | None]:
    if not isinstance(value, str):
        return f"{field_label} must be a valid calendar date (DD-MM-YYYY).", None
    cleaned = value.strip()
    if not cleaned:
        return f"{field_label} cannot be blank or spaces only.", None
    iso_match = _ISO_DATE_RE.match(cleaned)
    dmy_match = re.match(r"^(\d{2})-(\d{2})-(\d{4})$", cleaned) if not iso_match else None
    if iso_match:
        year, month, day = (
            int(iso_match.group(1)),
            int(iso_match.group(2)),
            int(iso_match.group(3)),
        )
    elif dmy_match:
        day, month, year = (
            int(dmy_match.group(1)),
            int(dmy_match.group(2)),
            int(dmy_match.group(3)),
        )
    else:
        return f"{field_label} must be a valid calendar date (DD-MM-YYYY).", None
    try:
        parsed = date(year, month, day)
    except ValueError:
        return f"{field_label} is not a valid calendar date.", None
    try:
        validate_calendar_date(parsed, field_label=field_label)
    except ValueError as exc:
        return str(exc), None
    if today is not None:
        if field_name in _HISTORICAL_DATE_HINTS and parsed > today:
            return f"{field_label} cannot be a future date.", parsed
        if field_name in {"sworn_date", "execution_date"}:
            if parsed < date(1950, 1, 1):
                return f"{field_label} is too far in the past.", parsed
            if parsed > today + timedelta(days=30):
                return f"{field_label} cannot be more than 30 days in the future.", parsed
    return None, parsed


def validate_draft_facts_semantics(
    template_type: str | None,
    facts: dict[str, object] | None,
    *,
    today: date | None = None,
    for_preview: bool = False,
) -> list[dict[str, object]]:
    """Validate supplied fact values across all 46 drafting templates (BUG-078, BUG-113, BUG-004).

    Validates every supplied field across all 46 templates (including whitespace-only
    strings, semantic roles, schema-driven numeric bounds, enum options, and
    cross-field chronological date ordering) while keeping shell drafts with
    ``facts={}`` and partial previews with omitted fields supported.
    """
    if not facts or not isinstance(facts, dict):
        return []

    spec_by_name: dict[str, DraftingFieldSpec] = {}
    json_schema: dict[str, Any] = {}
    if template_type:
        try:
            template_enum = DraftTemplateType(template_type)
            schema = get_template_schema(template_enum)
            spec_by_name = {f.name: f for f in schema.fields}
            json_schema = get_template_facts_model(template_enum).model_json_schema()
        except ValueError:
            spec_by_name = {}
            json_schema = {}

    min_text_len = 1 if for_preview else 2
    errors: list[dict[str, object]] = []
    parsed_dates: dict[str, date] = {}
    labels_by_name: dict[str, str] = {}

    for raw_key, raw_value in facts.items():
        field_name = str(raw_key)
        if raw_value is None:
            continue

        spec = spec_by_name.get(field_name)
        label = spec.label if spec else field_name.replace("_", " ").capitalize()
        labels_by_name[field_name] = label
        if spec is not None:
            kind = spec.kind
        elif isinstance(raw_value, bool):
            kind = "boolean"
        elif isinstance(raw_value, (int, float)):
            kind = "number"
        else:
            kind = "string"
        constraints = _extract_property_constraints(json_schema, field_name)
        prop_max_len = (
            int(constraints["maxLength"]) if isinstance(constraints.get("maxLength"), int) else None
        )
        role = classify_field_semantic_role(field_name, label=label, kind=kind)

        # Reject whitespace-only strings when explicitly supplied (preserve omitted preview fields).
        if isinstance(raw_value, str) and not raw_value.strip():
            if for_preview and raw_value == "":
                continue
            errors.append(
                {
                    "loc": ["body", "facts", field_name],
                    "msg": f"{label} cannot be blank or spaces only.",
                    "type": "value_error",
                }
            )
            continue

        message: str | None = None
        if role == "boolean":
            if not isinstance(raw_value, bool):
                message = f"{label} must be true or false."
        elif role == "enum":
            if not isinstance(raw_value, str):
                message = f"Choose a supported option for {label.lower()}."
            elif spec and spec.enum_options and raw_value.strip() not in spec.enum_options:
                message = f"Choose a supported option for {label.lower()}."
        elif role == "age":
            message = _validate_age(raw_value, field_label=label)
        elif role == "number":
            message = _validate_number(raw_value, field_label=label, constraints=constraints)
        elif role == "date":
            date_err, parsed_dt = _validate_calendar_date(
                raw_value,
                field_name=field_name,
                field_label=label,
                today=today,
            )
            message = date_err
            if parsed_dt is not None and date_err is None:
                parsed_dates[field_name] = parsed_dt
        elif role == "name":
            if isinstance(raw_value, str):
                try:
                    validate_person_or_org_name(
                        raw_value,
                        field_label=label,
                        required=True,
                        min_length=min_text_len,
                        max_length=prop_max_len or 500,
                    )
                except ValueError as exc:
                    message = str(exc)
            else:
                message = f"{label} must be valid text."
        elif role == "place":
            if isinstance(raw_value, str):
                try:
                    validate_place_name(
                        raw_value,
                        field_label=label,
                        required=True,
                        min_length=min_text_len,
                        max_length=prop_max_len or 500,
                    )
                except ValueError as exc:
                    message = str(exc)
            else:
                message = f"{label} must be valid place text."
        elif role == "address":
            if isinstance(raw_value, str):
                try:
                    validate_address_text(
                        raw_value,
                        field_label=label,
                        required=True,
                        min_length=min_text_len,
                        max_length=prop_max_len or 2000,
                    )
                except ValueError as exc:
                    message = str(exc)
            else:
                message = f"{label} must be valid address text."
        elif role == "identifier":
            message = _validate_identifier(
                raw_value,
                field_name=field_name,
                field_label=label,
                max_length=prop_max_len or 120,
                for_preview=for_preview,
            )
        elif role in {"court_or_forum", "occupation"}:
            if isinstance(raw_value, str):
                try:
                    validate_meaningful_text(
                        raw_value,
                        field_label=label,
                        required=True,
                        min_length=min_text_len,
                        max_length=prop_max_len or 500,
                        allow_multiline=False,
                    )
                except ValueError as exc:
                    message = str(exc)
            else:
                message = f"{label} must be valid text."
        elif role == "statement_paragraphs":
            if isinstance(raw_value, list):
                if not raw_value:
                    message = f"{label} must contain at least one statement paragraph."
                else:
                    for item in raw_value:
                        if not isinstance(item, str) or not item.strip():
                            message = f"{label} paragraphs cannot be blank."
                            break
                        stripped = re.sub(r"^\d+\.\s*", "", item.strip()).strip()
                        try:
                            validate_meaningful_text(
                                stripped,
                                field_label=label,
                                required=True,
                                min_length=min_text_len,
                                max_length=4000,
                                allow_multiline=True,
                            )
                        except ValueError as exc:
                            message = str(exc)
                            break
            elif isinstance(raw_value, str):
                lines = [ln.strip() for ln in raw_value.splitlines() if ln.strip()]
                if not lines:
                    message = f"{label} must contain at least one statement paragraph."
                else:
                    for line in lines:
                        stripped = re.sub(r"^\d+\.\s*", "", line).strip()
                        try:
                            validate_meaningful_text(
                                stripped,
                                field_label=label,
                                required=True,
                                min_length=min_text_len,
                                max_length=4000,
                                allow_multiline=True,
                            )
                        except ValueError as exc:
                            message = str(exc)
                            break
            else:
                message = f"{label} must contain valid statement paragraphs."
        elif role == "meaningful_text":
            if isinstance(raw_value, list):
                if not raw_value and not for_preview and spec and spec.required:
                    message = f"{label} must contain at least one entry."
                else:
                    for item in raw_value:
                        if not isinstance(item, str) or not item.strip():
                            message = f"{label} entries cannot be blank."
                            break
                        try:
                            validate_meaningful_text(
                                item,
                                field_label=label,
                                required=True,
                                min_length=min_text_len,
                                max_length=4000,
                                allow_multiline=True,
                            )
                        except ValueError as exc:
                            message = str(exc)
                            break
            elif isinstance(raw_value, str):
                field_lower = field_name.lower()
                is_multiline_field = (
                    kind == "text"
                    or constraints.get("type") == "array"
                    or "\n" in raw_value
                    or field_lower in {"research_notes", "notes", "summary", "background"}
                    or field_lower.endswith("_notes")
                    or field_lower.endswith("_summary")
                )
                default_max = 12000 if is_multiline_field else 4000
                try:
                    validate_meaningful_text(
                        raw_value,
                        field_label=label,
                        required=True,
                        min_length=min_text_len,
                        max_length=prop_max_len or default_max,
                        allow_multiline=is_multiline_field,
                    )
                except ValueError as exc:
                    message = str(exc)
            else:
                message = f"{label} must be valid text."

        if message:
            errors.append(
                {
                    "loc": ["body", "facts", field_name],
                    "msg": message,
                    "type": "value_error",
                }
            )

    # Cross-field chronological date ordering checks.
    for earlier_key, later_key, attach_key in _CROSS_FIELD_DATE_PAIRS:
        earlier_dt = parsed_dates.get(earlier_key)
        later_dt = parsed_dates.get(later_key)
        if earlier_dt is not None and later_dt is not None and later_dt < earlier_dt:
            earlier_label = labels_by_name.get(
                earlier_key,
                spec_by_name[earlier_key].label
                if earlier_key in spec_by_name
                else earlier_key.replace("_", " ").capitalize(),
            )
            later_label = labels_by_name.get(
                later_key,
                spec_by_name[later_key].label
                if later_key in spec_by_name
                else later_key.replace("_", " ").capitalize(),
            )
            errors.append(
                {
                    "loc": ["body", "facts", attach_key],
                    "msg": f"{later_label} cannot be earlier than {earlier_label}.",
                    "type": "value_error",
                }
            )

    return errors


__all__ = [
    "AssignedClientInfo",
    "HearingSummaryItem",
    "MatterPrefillContext",
    "OrderSummaryItem",
    "TemplatePrefillResult",
    "build_template_prefill",
    "classify_field_semantic_role",
    "collect_matter_prefill_context",
    "validate_draft_facts_semantics",
]
