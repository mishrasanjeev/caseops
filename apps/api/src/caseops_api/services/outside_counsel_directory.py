"""Outside Counsel Search combining workspace profiles and Indian advocate suggestions (P2-002).

Honest external-source boundary:
- ``https://lawrato.com/lawyers`` is protected by Cloudflare and does not publish an open
  public REST API. CaseOps NEVER scrapes or bypasses Cloudflare/bot controls.
- Instead, this service provides:
  1. Full-field search across the workspace's own ``OutsideCounsel`` directory (name, firm,
     city, state, courts, practice areas, email, phone, notes).
  2. Curated Indian external advocate & law-firm directory suggestions with location, courts,
     practice areas, contact details, and source attribution.
  3. A direct, filter-aware external browse link to ``https://lawrato.com/lawyers`` so lawyers
     can inspect additional advocates on LawRato and add them with one click.
  4. Audited one-click ``import_and_assign_external_counsel`` that deduplicates before creating
     an ``OutsideCounsel`` profile and optionally links it to a visible Matter.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from urllib.parse import quote_plus

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    Matter,
    MatterOutsideCounselAssignment,
    OutsideCounsel,
    OutsideCounselAssignmentStatus,
    OutsideCounselPanelStatus,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.session_context import SessionContext


def _parse_json_str_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(item) for item in parsed if item]
    except (ValueError, TypeError):
        return []
    return []


@dataclass(frozen=True, slots=True)
class ExternalCounselSuggestion:
    directory_id: str
    name: str
    firm_name: str
    city: str
    state: str
    courts: tuple[str, ...]
    practice_areas: tuple[str, ...]
    contact_email: str | None
    contact_phone: str | None
    website_url: str
    source_name: str
    source_url: str
    experience_summary: str


_PLACEHOLDER_EMAIL_DOMAINS: frozenset[str] = frozenset(
    {
        "example.com",
        "example.org",
        "example.net",
        "example.in",
        "example.co.in",
        "example.edu",
        "invalid",
        "test",
        "localhost",
    }
)


def is_placeholder_or_unverified_email(email: str | None) -> bool:
    """Return True for RFC-2606 / synthetic example-style email addresses (BUG-01 2026-12-23)."""
    if not email:
        return False
    cleaned = email.strip().lower()
    if "@" not in cleaned:
        return True
    domain = cleaned.rsplit("@", 1)[1].strip(".")
    if not domain or "." not in domain:
        return True
    if domain in _PLACEHOLDER_EMAIL_DOMAINS:
        return True
    labels = domain.split(".")
    if "example" in labels or labels[-1] in {"example", "invalid", "test", "localhost"}:
        return True
    return False


def _sanitize_verified_email(email: str | None) -> str | None:
    if not email:
        return None
    cleaned = email.strip()
    if not cleaned or is_placeholder_or_unverified_email(cleaned):
        return None
    return cleaned


EXTERNAL_INDIAN_COUNSEL_DIRECTORY: tuple[ExternalCounselSuggestion, ...] = (
    ExternalCounselSuggestion(
        directory_id="ext-in-del-01",
        name="Luthra & Luthra Law Offices India (Litigation Desk)",
        firm_name="Luthra & Luthra Law Offices India",
        city="New Delhi",
        state="Delhi",
        courts=("Supreme Court of India", "Delhi High Court", "NCLT"),
        practice_areas=(
            "Commercial Litigation",
            "White Collar & Criminal",
            "Constitutional & Writ",
            "Arbitration",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/lawyers/delhi",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/lawyers/delhi",
        experience_summary=(
            "Supreme Court and Delhi High Court commercial, writ, and arbitration counsel."
        ),
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-del-02",
        name="Shardul Amarchand Mangaldas & Co. (Delhi Disputes Desk)",
        firm_name="Shardul Amarchand Mangaldas & Co.",
        city="New Delhi",
        state="Delhi",
        courts=("Supreme Court of India", "Delhi High Court", "NCLAT", "NCLT"),
        practice_areas=(
            "Corporate & M&A",
            "Insolvency & Bankruptcy",
            "Commercial Litigation",
            "Competition Law",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/corporate-lawyers/delhi",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/corporate-lawyers/delhi",
        experience_summary=(
            "Full-service national dispute resolution, IBC insolvency, and corporate advisory."
        ),
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-del-03",
        name="Anand and Anand (IP Litigation Desk)",
        firm_name="Anand and Anand",
        city="New Delhi",
        state="Delhi",
        courts=("Delhi High Court", "Supreme Court of India", "IPD"),
        practice_areas=(
            "Intellectual Property",
            "Patent Litigation",
            "Trademark & Copyright",
            "Technology Law",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/intellectual-property-lawyers/delhi",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/intellectual-property-lawyers/delhi",
        experience_summary=(
            "Specialist IP litigation and prosecution before Delhi High Court IP Division."
        ),
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-bom-01",
        name="Cyril Amarchand Mangaldas (Mumbai Disputes Desk)",
        firm_name="Cyril Amarchand Mangaldas",
        city="Mumbai",
        state="Maharashtra",
        courts=("Bombay High Court", "Supreme Court of India", "NCLT Mumbai", "SAT"),
        practice_areas=(
            "Commercial Litigation",
            "Banking & Finance",
            "Securities & Regulatory",
            "Arbitration",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/lawyers/mumbai",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/lawyers/mumbai",
        experience_summary=(
            "Bombay High Court commercial division, securities appellate, and arbitration practice."
        ),
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-bom-02",
        name="Khaitan & Co (Mumbai Commercial & IBC Desk)",
        firm_name="Khaitan & Co",
        city="Mumbai",
        state="Maharashtra",
        courts=("Bombay High Court", "NCLT Mumbai", "NCLAT"),
        practice_areas=(
            "Insolvency & Bankruptcy",
            "Commercial Litigation",
            "Real Estate",
            "Taxation",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/commercial-lawyers/mumbai",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/commercial-lawyers/mumbai",
        experience_summary=(
            "Commercial suits, IBC restructuring, and Bombay High Court original side matters."
        ),
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-blr-01",
        name="Trilegal Bengaluru (Dispute Resolution Desk)",
        firm_name="Trilegal Bengaluru",
        city="Bengaluru",
        state="Karnataka",
        courts=(
            "High Court of Karnataka",
            "NCLT Bengaluru",
            "City Civil & Sessions Court, Bengaluru",
        ),
        practice_areas=(
            "Technology & Startups",
            "Commercial Litigation",
            "Arbitration",
            "Employment Law",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/lawyers/bangalore",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/lawyers/bangalore",
        experience_summary="Karnataka High Court writ, commercial arbitration, and tech disputes.",
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-che-01",
        name="Lakshmikumaran & Sridharan (Chennai Tax & Litigation Desk)",
        firm_name="Lakshmikumaran & Sridharan",
        city="Chennai",
        state="Tamil Nadu",
        courts=("Madras High Court", "NCLT Chennai", "CESTAT", "ITAT"),
        practice_areas=(
            "Taxation",
            "Indirect Tax & GST",
            "Commercial Litigation",
            "Intellectual Property",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/lawyers/chennai",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/lawyers/chennai",
        experience_summary=(
            "Madras High Court tax writs, customs/GST tribunals, and commercial disputes."
        ),
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-kol-01",
        name="Fox & Mandal (Kolkata Litigation Desk)",
        firm_name="Fox & Mandal",
        city="Kolkata",
        state="West Bengal",
        courts=("Calcutta High Court", "NCLT Kolkata", "DRT"),
        practice_areas=(
            "Commercial Litigation",
            "Banking & Finance",
            "Insolvency & Bankruptcy",
            "Arbitration",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/lawyers/kolkata",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/lawyers/kolkata",
        experience_summary=(
            "Calcutta High Court original side, Admiralty, IBC, and banking recovery counsel."
        ),
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-hyd-01",
        name="AZB & Partners Hyderabad (Disputes & Corporate Desk)",
        firm_name="AZB & Partners Hyderabad",
        city="Hyderabad",
        state="Telangana",
        courts=("High Court for the State of Telangana", "NCLT Hyderabad"),
        practice_areas=(
            "Corporate & M&A",
            "Commercial Litigation",
            "Real Estate",
            "Infrastructure",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/lawyers/hyderabad",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/lawyers/hyderabad",
        experience_summary=(
            "Telangana High Court commercial, infrastructure, and NCLT restructuring practice."
        ),
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-ahm-01",
        name="Nanavati Associates (Ahmedabad Litigation Desk)",
        firm_name="Nanavati Associates",
        city="Ahmedabad",
        state="Gujarat",
        courts=("High Court of Gujarat", "NCLT Ahmedabad", "DRT"),
        practice_areas=(
            "Commercial Litigation",
            "Maritime & Shipping",
            "Constitutional & Writ",
            "Labour & Employment",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/lawyers/ahmedabad",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/lawyers/ahmedabad",
        experience_summary=(
            "Gujarat High Court writs, admiralty, commercial, and labour litigation."
        ),
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-pun-01",
        name="DSK Legal Pune (Real Estate & Civil Desk)",
        firm_name="DSK Legal Pune",
        city="Pune",
        state="Maharashtra",
        courts=("District & Sessions Court Pune", "Bombay High Court", "RERA"),
        practice_areas=("Real Estate", "Consumer Disputes", "Civil Litigation", "Family Law"),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/lawyers/pune",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/lawyers/pune",
        experience_summary="Pune real estate, RERA, civil, and consumer dispute representation.",
    ),
    ExternalCounselSuggestion(
        directory_id="ext-in-del-04",
        name="IndusLaw Dispute Resolution (New Delhi)",
        firm_name="IndusLaw Dispute Resolution",
        city="New Delhi",
        state="Delhi",
        courts=("Supreme Court of India", "Delhi High Court", "District Court — Saket"),
        practice_areas=(
            "Criminal Defense",
            "White Collar & Criminal",
            "Constitutional & Writ",
            "Family Law",
        ),
        contact_email=None,
        contact_phone=None,
        website_url="https://lawrato.com/criminal-lawyers/delhi",
        source_name="Indian Advocates & Law Firms Directory (LawRato Reference)",
        source_url="https://lawrato.com/criminal-lawyers/delhi",
        experience_summary=(
            "Criminal trials, quashing petitions, bail, and economic offences across Delhi courts."
        ),
    ),
)


def _norm(value: str | None) -> str:
    return " ".join((value or "").strip().lower().split())


def _lawrato_directory_url(q: str | None, city: str | None, practice_area: str | None) -> str:
    city_slug = _norm(city).replace(" ", "-")
    if city_slug:
        return f"https://lawrato.com/lawyers/{quote_plus(city_slug)}"
    if practice_area and practice_area.strip():
        return f"https://lawrato.com/lawyers?q={quote_plus(practice_area.strip())}"
    if q and q.strip():
        return f"https://lawrato.com/lawyers?q={quote_plus(q.strip())}"
    return "https://lawrato.com/lawyers"


def search_outside_counsel_directory(
    session: Session,
    *,
    context: SessionContext,
    q: str | None = None,
    city: str | None = None,
    practice_area: str | None = None,
    court: str | None = None,
    limit: int = 25,
) -> dict[str, object]:
    """Search workspace OutsideCounsel profiles and Indian external counsel suggestions."""
    q_norm = _norm(q)
    city_norm = _norm(city)
    area_norm = _norm(practice_area)
    court_norm = _norm(court)

    all_workspace = list(
        session.scalars(
            select(OutsideCounsel)
            .where(OutsideCounsel.company_id == context.company.id)
            .order_by(OutsideCounsel.name.asc())
        ).all()
    )

    workspace_by_name: dict[str, OutsideCounsel] = {}
    workspace_by_email: dict[str, OutsideCounsel] = {}
    workspace_matches: list[dict[str, object]] = []

    for row in all_workspace:
        workspace_by_name[_norm(row.name)] = row
        if row.primary_contact_email:
            workspace_by_email[_norm(row.primary_contact_email)] = row

        courts_list = _parse_json_str_list(row.jurisdictions_json)
        areas_list = _parse_json_str_list(row.practice_areas_json)
        haystack = _norm(
            " ".join(
                [
                    row.name or "",
                    row.primary_contact_name or "",
                    row.firm_city or "",
                    row.primary_contact_email or "",
                    row.primary_contact_phone or "",
                    row.internal_notes or "",
                    " ".join(courts_list),
                    " ".join(areas_list),
                ]
            )
        )
        if q_norm and q_norm not in haystack:
            continue
        if city_norm and city_norm not in _norm(row.firm_city):
            continue
        if area_norm and not any(area_norm in _norm(a) for a in areas_list):
            continue
        if court_norm and not any(court_norm in _norm(c) for c in courts_list):
            continue
        workspace_matches.append(
            {
                "id": row.id,
                "name": row.name,
                "firm_name": row.name,
                "primary_contact_name": row.primary_contact_name,
                "city": row.firm_city,
                "state": None,
                "courts": courts_list,
                "practice_areas": areas_list,
                "email": row.primary_contact_email,
                "phone": row.primary_contact_phone,
                "status": str(row.panel_status),
                "source": "workspace",
            }
        )

    external_matches: list[dict[str, object]] = []
    for entry in EXTERNAL_INDIAN_COUNSEL_DIRECTORY:
        haystack = _norm(
            " ".join(
                [
                    entry.name,
                    entry.firm_name,
                    entry.city,
                    entry.state,
                    " ".join(entry.courts),
                    " ".join(entry.practice_areas),
                    entry.experience_summary,
                ]
            )
        )
        if q_norm and q_norm not in haystack:
            continue
        if city_norm and city_norm not in _norm(f"{entry.city} {entry.state}"):
            continue
        if area_norm and not any(area_norm in _norm(a) for a in entry.practice_areas):
            continue
        if court_norm and not any(court_norm in _norm(c) for c in entry.courts):
            continue

        existing = workspace_by_name.get(_norm(entry.firm_name)) or workspace_by_name.get(
            _norm(entry.name)
        )
        verified_email = _sanitize_verified_email(entry.contact_email)
        if existing is None and verified_email:
            existing = workspace_by_email.get(_norm(verified_email))

        external_matches.append(
            {
                "directory_id": entry.directory_id,
                "name": entry.name,
                "firm_name": entry.firm_name,
                "city": entry.city,
                "state": entry.state,
                "courts": list(entry.courts),
                "practice_areas": list(entry.practice_areas),
                "contact_email": verified_email,
                "contact_phone": entry.contact_phone,
                "website_url": entry.website_url,
                "source_name": entry.source_name,
                "source_url": entry.source_url,
                "experience_summary": entry.experience_summary,
                "already_in_workspace": existing is not None,
                "existing_counsel_id": existing.id if existing is not None else None,
            }
        )

    return {
        "query": (q or "").strip(),
        "workspace_results": workspace_matches[:limit],
        "external_suggestions": external_matches[:limit],
        "external_directory_url": _lawrato_directory_url(q, city, practice_area),
        "external_source_note": (
            "Showing matching workspace counsel and curated Indian law-firm directory references. "
            "Only verified contact emails backed by a reliable source are shown; when no verified "
            "email is available, CaseOps displays 'Email not available' rather than placeholder "
            "addresses. Automated scraping of lawrato.com is not performed because LawRato uses "
            "Cloudflare protection without a public API; open the listed source link or LawRato "
            "directly to verify counsel contact details."
        ),
    }


def import_and_assign_external_counsel(
    session: Session,
    *,
    context: SessionContext,
    name: str,
    firm_name: str | None = None,
    city: str | None = None,
    state: str | None = None,
    courts: list[str] | None = None,
    practice_areas: list[str] | None = None,
    email: str | None = None,
    phone: str | None = None,
    source_name: str | None = None,
    source_url: str | None = None,
    matter_id: str | None = None,
    role_summary: str = "Outside Counsel",
) -> dict[str, object]:
    """Import an external advocate/law firm (deduplicated) and optionally assign to a Matter."""
    display_name = (firm_name or "").strip() or name.strip()
    contact_person = name.strip() if firm_name and firm_name.strip() else None
    sanitized_email = _sanitize_verified_email(email)
    clean_email = sanitized_email.lower() if sanitized_email else None
    city_label = ", ".join(part for part in ((city or "").strip(), (state or "").strip()) if part)

    existing_rows = list(
        session.scalars(
            select(OutsideCounsel).where(OutsideCounsel.company_id == context.company.id)
        ).all()
    )
    counsel: OutsideCounsel | None = None
    for row in existing_rows:
        if _norm(row.name) in {_norm(display_name), _norm(name)}:
            counsel = row
            break
        if (
            clean_email
            and row.primary_contact_email
            and _norm(row.primary_contact_email) == clean_email
        ):
            counsel = row
            break

    created_new = False
    if counsel is None:
        note_parts = []
        if source_name:
            note_parts.append(f"Source: {source_name.strip()}")
        if source_url:
            note_parts.append(f"Reference: {source_url.strip()}")
        counsel = OutsideCounsel(
            company_id=context.company.id,
            name=display_name[:255],
            primary_contact_name=contact_person[:255] if contact_person else None,
            primary_contact_email=clean_email[:320] if clean_email else None,
            primary_contact_phone=phone.strip()[:40] if phone and phone.strip() else None,
            firm_city=city_label[:255] if city_label else None,
            jurisdictions_json=json.dumps(
                [c.strip() for c in (courts or []) if c and c.strip()][:20]
            ),
            practice_areas_json=json.dumps(
                [a.strip() for a in (practice_areas or []) if a and a.strip()][:20]
            ),
            panel_status=OutsideCounselPanelStatus.ACTIVE,
            internal_notes=" | ".join(note_parts) if note_parts else None,
        )
        session.add(counsel)
        session.flush()
        created_new = True

    assignment_id: str | None = None
    assigned_to_matter = False
    if matter_id:
        matter = session.scalar(
            select(Matter).where(
                Matter.id == matter_id,
                Matter.company_id == context.company.id,
                visible_matters_filter(session, context=context),
            )
        )
        if matter is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Matter not found or not accessible.",
            )
        existing_assignment = session.scalar(
            select(MatterOutsideCounselAssignment).where(
                MatterOutsideCounselAssignment.company_id == context.company.id,
                MatterOutsideCounselAssignment.matter_id == matter.id,
                MatterOutsideCounselAssignment.counsel_id == counsel.id,
            )
        )
        if existing_assignment is None:
            assignment = MatterOutsideCounselAssignment(
                company_id=context.company.id,
                matter_id=matter.id,
                counsel_id=counsel.id,
                assigned_by_membership_id=context.membership.id,
                role_summary=(role_summary or "Outside Counsel").strip()[:255],
                status=OutsideCounselAssignmentStatus.APPROVED,
            )
            session.add(assignment)
            session.flush()
            assignment_id = assignment.id
            assigned_to_matter = True
        else:
            assignment_id = existing_assignment.id
            assigned_to_matter = True

    record_from_context(
        session,
        context,
        action="outside_counsel.external_imported",
        target_type="outside_counsel",
        target_id=counsel.id,
        matter_id=matter_id,
        metadata={
            "created_new": created_new,
            "assigned_to_matter": assigned_to_matter,
            "assignment_id": assignment_id,
            "source_name": source_name,
        },
    )
    session.commit()
    return {
        "counsel_id": counsel.id,
        "name": counsel.name,
        "firm_name": counsel.name,
        "created_new": created_new,
        "assigned_to_matter": assigned_to_matter,
        "assignment_id": assignment_id,
    }
