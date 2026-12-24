"""Unified Indian Court Registry & Source-Connector Capability Layer (ENH-001..ENH-004).

Provides a single canonical registry across Supreme Court, High Courts & benches,
District/Taluka Courts, and Tribunals/Commissions so Related Matters search,
Active Alerts, Virtual Hearing (VC) link resolution, and Official Cause List sync
all share the same court hierarchy, dynamic court-specific case types, official
portal links, and honest automation/CAPTCHA capability disclosures.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import ForumCatalogEntry
from caseops_api.services.case_tracking_providers import (
    CaseTrackingProviderUnavailable,
    get_case_tracking_provider,
)

FORUM_HIERARCHIES: tuple[tuple[str, str], ...] = (
    ("supreme_court", "Supreme Court"),
    ("high_court", "High Court"),
    ("district_court", "District Court"),
    ("tribunal", "Tribunal / Commission"),
)

# Court-hierarchy & exact-court case types (reloaded dynamically whenever court changes).
CASE_TYPES_BY_HIERARCHY: dict[str, tuple[str, ...]] = {
    "supreme_court": (
        "SLP(C)",
        "SLP(Crl)",
        "W.P.(C)",
        "W.P.(Crl)",
        "C.A.",
        "Crl.A.",
        "T.P.(C)",
        "T.P.(Crl)",
        "R.P.(C)",
        "CURATIVE PET(C)",
        "CONMT.PET.(C)",
        "ARBIT.CASE(C)",
    ),
    "high_court": (
        "W.P.(C)",
        "W.P.(Crl)",
        "CS(COMM)",
        "CS(OS)",
        "OMP(COMM)",
        "OMP(I)(COMM)",
        "ARB.P.",
        "FAO(OS)",
        "FAO(OS)(COMM)",
        "RFA",
        "LPA",
        "CRL.M.C.",
        "CRL.A.",
        "BAIL APPLN.",
        "CONT.CAS(C)",
        "CM(M)",
    ),
    "district_court": (
        "CS",
        "CS DJ",
        "CS(COMM)",
        "C.C.",
        "CR CASE",
        "SC",
        "EXEC",
        "MACT",
        "HMA",
        "NI ACT",
        "RCA",
        "MCA",
        "BAIL",
        "ARB. A.",
    ),
    "tribunal": (
        "CP(IB)",
        "IA(IBC)",
        "CP",
        "CA(CAA)",
        "CP(CAA)",
        "Comp. App. (AT) (Ins.)",
        "Comp. App. (AT)",
        "CC",
        "FA",
        "RP",
        "ITA",
        "OA",
        "SA",
        "MA",
    ),
}

CASE_TYPES_BY_COURT_KEY: dict[str, tuple[str, ...]] = {
    "delhi high court": (
        "W.P.(C)",
        "W.P.(Crl)",
        "CS(COMM)",
        "CS(OS)",
        "OMP(COMM)",
        "OMP(I)(COMM)",
        "ARB.P.",
        "FAO(OS)(COMM)",
        "RFA(COMM)",
        "LPA",
        "CRL.M.C.",
        "BAIL APPLN.",
        "CONT.CAS(C)",
        "CM(M)",
    ),
    "bombay high court": (
        "WP",
        "WPL",
        "COMS",
        "COMIP",
        "CARBP",
        "CARBPL",
        "COMAP",
        "APP",
        "FA",
        "CRA",
        "APL",
        "ABA",
        "BA",
    ),
    "madras high court": (
        "W.P.",
        "W.A.",
        "C.S.(Comm.Div.)",
        "O.P.",
        "Arb.O.P.(Com.Div.)",
        "O.S.A.",
        "C.R.P.",
        "Crl.O.P.",
        "Crl.A.",
    ),
    "high court of karnataka": (
        "WP",
        "WA",
        "COMAP",
        "CMP",
        "RFA",
        "MFA",
        "CRP",
        "CRL.P",
        "CRL.A",
    ),
    "calcutta high court": (
        "WPA",
        "WPO",
        "CS-COM",
        "AP-COM",
        "APO",
        "FMA",
        "CO",
        "CRR",
        "CRA",
    ),
    "high court of gujarat": (
        "SCA",
        "LPA",
        "FA",
        "R/CR.MA",
        "R/CR.A",
        "R/IAAP",
        "COMA",
    ),
    "nclt": (
        "CP(IB)",
        "IA(IBC)",
        "CP",
        "CA",
        "CA(CAA)",
        "CP(CAA)",
        "RST.A",
        "CONT.P",
    ),
    "nclat": (
        "Comp. App. (AT) (Ins.)",
        "Comp. App. (AT)",
        "I.A.",
        "Contempt Case (AT)",
        "Review App. (AT)",
    ),
    "ncdrc": ("CC", "FA", "RP", "EA", "IA", "MA", "RA"),
    "itat": ("ITA", "CO", "MA", "SA", "WTA"),
    "drt": ("OA", "SA", "MA", "RA", "IA", "RC"),
}


@dataclass(frozen=True, slots=True)
class CourtRegistryEntry:
    court_id: str
    forum_hierarchy: str
    state: str
    court_name: str
    benches: tuple[str, ...]
    case_types: tuple[str, ...]
    connector_name: str
    automation_mode: str
    requires_captcha: bool
    official_portal_url: str
    vc_portal_url: str | None
    cause_list_portal_url: str | None
    capabilities: dict[str, bool]


CURATED_COURT_REGISTRY: tuple[CourtRegistryEntry, ...] = (
    CourtRegistryEntry(
        court_id="sci-new-delhi",
        forum_hierarchy="supreme_court",
        state="Delhi",
        court_name="Supreme Court of India",
        benches=("Principal Seat — New Delhi",),
        case_types=CASE_TYPES_BY_HIERARCHY["supreme_court"],
        connector_name="Supreme Court of India Official Portal",
        automation_mode="official_portal_manual",
        requires_captcha=True,
        official_portal_url="https://www.sci.gov.in/case-status-case-no/",
        vc_portal_url="https://vc.sci.gov.in/",
        cause_list_portal_url="https://www.sci.gov.in/cause-list/",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="hc-delhi",
        forum_hierarchy="high_court",
        state="Delhi",
        court_name="Delhi High Court",
        benches=("Principal Seat — New Delhi",),
        case_types=CASE_TYPES_BY_COURT_KEY["delhi high court"],
        connector_name="eCourts High Court Services / Delhi High Court",
        automation_mode="official_portal_captcha",
        requires_captcha=True,
        official_portal_url="https://delhihighcourt.nic.in/app/get-case-type-status",
        vc_portal_url="https://delhihighcourt.nic.in/virtual-court",
        cause_list_portal_url="https://delhihighcourt.nic.in/web/cause-lists",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="hc-bombay",
        forum_hierarchy="high_court",
        state="Maharashtra",
        court_name="Bombay High Court",
        benches=(
            "Principal Seat — Mumbai",
            "Nagpur Bench",
            "Aurangabad Bench",
            "Goa Bench (Panaji)",
        ),
        case_types=CASE_TYPES_BY_COURT_KEY["bombay high court"],
        connector_name="eCourts High Court Services / Bombay High Court",
        automation_mode="official_portal_captcha",
        requires_captcha=True,
        official_portal_url="https://bombayhighcourt.nic.in/case_query.php",
        vc_portal_url="https://bombayhighcourt.nic.in/",
        cause_list_portal_url="https://bombayhighcourt.nic.in/causelist.php",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="hc-madras",
        forum_hierarchy="high_court",
        state="Tamil Nadu",
        court_name="Madras High Court",
        benches=("Principal Seat — Chennai", "Madurai Bench"),
        case_types=CASE_TYPES_BY_COURT_KEY["madras high court"],
        connector_name="eCourts High Court Services / Madras High Court",
        automation_mode="official_portal_captcha",
        requires_captcha=True,
        official_portal_url="https://hcservices.ecourts.gov.in/hcservices/main.php",
        vc_portal_url="https://www.mhc.tn.gov.in/",
        cause_list_portal_url="https://www.mhc.tn.gov.in/judis/clists/",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="hc-karnataka",
        forum_hierarchy="high_court",
        state="Karnataka",
        court_name="High Court of Karnataka",
        benches=("Principal Bench — Bengaluru", "Dharwad Bench", "Kalaburagi Bench"),
        case_types=CASE_TYPES_BY_COURT_KEY["high court of karnataka"],
        connector_name="eCourts High Court Services / Karnataka High Court",
        automation_mode="official_portal_captcha",
        requires_captcha=True,
        official_portal_url="https://hcservices.ecourts.gov.in/hcservices/main.php",
        vc_portal_url="https://karnatakajudiciary.kar.nic.in/",
        cause_list_portal_url="https://karnatakajudiciary.kar.nic.in/causelist.php",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="hc-calcutta",
        forum_hierarchy="high_court",
        state="West Bengal",
        court_name="Calcutta High Court",
        benches=(
            "Principal Seat — Kolkata",
            "Jalpaiguri Circuit Bench",
            "Port Blair Circuit Bench",
        ),
        case_types=CASE_TYPES_BY_COURT_KEY["calcutta high court"],
        connector_name="eCourts High Court Services / Calcutta High Court",
        automation_mode="official_portal_captcha",
        requires_captcha=True,
        official_portal_url="https://hcservices.ecourts.gov.in/hcservices/main.php",
        vc_portal_url="https://www.calcuttahighcourt.gov.in/",
        cause_list_portal_url="https://www.calcuttahighcourt.gov.in/Cause-Lists",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="hc-gujarat",
        forum_hierarchy="high_court",
        state="Gujarat",
        court_name="High Court of Gujarat",
        benches=("Principal Seat — Ahmedabad",),
        case_types=CASE_TYPES_BY_COURT_KEY["high court of gujarat"],
        connector_name="eCourts High Court Services / Gujarat High Court",
        automation_mode="official_portal_captcha",
        requires_captcha=True,
        official_portal_url="https://hcservices.ecourts.gov.in/hcservices/main.php",
        vc_portal_url="https://gujarathighcourt.nic.in/",
        cause_list_portal_url="https://gujarathighcourt.nic.in/",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="dc-delhi-saket",
        forum_hierarchy="district_court",
        state="Delhi",
        court_name="District Court — Saket (South & South-East Delhi)",
        benches=(
            "Saket Court Complex",
            "Patiala House Court Complex",
            "Tis Hazari Court Complex",
            "Karkardooma Court Complex",
            "Rohini Court Complex",
            "Dwarka Court Complex",
            "Rouse Avenue Court Complex",
        ),
        case_types=CASE_TYPES_BY_HIERARCHY["district_court"],
        connector_name="eCourts District & Taluka Services",
        automation_mode="official_portal_captcha",
        requires_captcha=True,
        official_portal_url="https://services.ecourts.gov.in/ecourtindia_v6/",
        vc_portal_url="https://ecourts.gov.in/",
        cause_list_portal_url="https://services.ecourts.gov.in/ecourtindia_v6/?p=cause_list/index",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="dc-mumbai-city-civil",
        forum_hierarchy="district_court",
        state="Maharashtra",
        court_name="City Civil & Sessions Court, Mumbai",
        benches=("Fort Main Complex", "Dindoshi Branch", "Mazgaon Complex"),
        case_types=CASE_TYPES_BY_HIERARCHY["district_court"],
        connector_name="eCourts District & Taluka Services",
        automation_mode="official_portal_captcha",
        requires_captcha=True,
        official_portal_url="https://services.ecourts.gov.in/ecourtindia_v6/",
        vc_portal_url="https://ecourts.gov.in/",
        cause_list_portal_url="https://services.ecourts.gov.in/ecourtindia_v6/?p=cause_list/index",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="dc-bengaluru-urban",
        forum_hierarchy="district_court",
        state="Karnataka",
        court_name="City Civil & Sessions Court, Bengaluru",
        benches=("City Civil Court Complex", "Mayo Hall Unit", "Commercial Court Unit"),
        case_types=CASE_TYPES_BY_HIERARCHY["district_court"],
        connector_name="eCourts District & Taluka Services",
        automation_mode="official_portal_captcha",
        requires_captcha=True,
        official_portal_url="https://services.ecourts.gov.in/ecourtindia_v6/",
        vc_portal_url="https://ecourts.gov.in/",
        cause_list_portal_url="https://services.ecourts.gov.in/ecourtindia_v6/?p=cause_list/index",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="trib-nclt",
        forum_hierarchy="tribunal",
        state="All India",
        court_name="National Company Law Tribunal (NCLT)",
        benches=(
            "Principal Bench — New Delhi",
            "New Delhi Bench — Court II",
            "New Delhi Bench — Court III",
            "Mumbai Bench — Court I",
            "Mumbai Bench — Court II",
            "Bengaluru Bench",
            "Chennai Bench",
            "Hyderabad Bench",
            "Kolkata Bench",
            "Ahmedabad Bench",
            "Chandigarh Bench",
        ),
        case_types=CASE_TYPES_BY_COURT_KEY["nclt"],
        connector_name="NCLT Official Portal",
        automation_mode="official_portal_manual",
        requires_captcha=False,
        official_portal_url="https://nclt.gov.in/case-status",
        vc_portal_url="https://nclt.gov.in/vc-links",
        cause_list_portal_url="https://nclt.gov.in/all-cause-list",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="trib-nclat",
        forum_hierarchy="tribunal",
        state="All India",
        court_name="National Company Law Appellate Tribunal (NCLAT)",
        benches=("Principal Bench — New Delhi", "Chennai Bench"),
        case_types=CASE_TYPES_BY_COURT_KEY["nclat"],
        connector_name="NCLAT Official Portal",
        automation_mode="official_portal_manual",
        requires_captcha=False,
        official_portal_url="https://nclat.nic.in/",
        vc_portal_url="https://nclat.nic.in/",
        cause_list_portal_url="https://nclat.nic.in/daily-cause-list",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="trib-ncdrc",
        forum_hierarchy="tribunal",
        state="All India",
        court_name="National Consumer Disputes Redressal Commission (NCDRC)",
        benches=("New Delhi Bench",),
        case_types=CASE_TYPES_BY_COURT_KEY["ncdrc"],
        connector_name="NCDRC / Confonet Official Portal",
        automation_mode="official_portal_manual",
        requires_captcha=False,
        official_portal_url="https://ncdrc.nic.in/",
        vc_portal_url="https://ncdrc.nic.in/",
        cause_list_portal_url="https://ncdrc.nic.in/",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": True,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="trib-itat",
        forum_hierarchy="tribunal",
        state="All India",
        court_name="Income Tax Appellate Tribunal (ITAT)",
        benches=(
            "Delhi Benches",
            "Mumbai Benches",
            "Bengaluru Benches",
            "Chennai Benches",
            "Kolkata Benches",
        ),
        case_types=CASE_TYPES_BY_COURT_KEY["itat"],
        connector_name="ITAT Official Portal",
        automation_mode="official_portal_manual",
        requires_captcha=False,
        official_portal_url="https://itat.gov.in/",
        vc_portal_url="https://itat.gov.in/",
        cause_list_portal_url="https://itat.gov.in/",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": False,
            "background_refresh": False,
        },
    ),
    CourtRegistryEntry(
        court_id="trib-drt",
        forum_hierarchy="tribunal",
        state="All India",
        court_name="Debts Recovery Tribunal (DRT)",
        benches=(
            "DRT-I Delhi",
            "DRT-II Delhi",
            "DRT-I Mumbai",
            "DRT-II Mumbai",
            "DRT Bengaluru",
            "DRT Chennai",
        ),
        case_types=CASE_TYPES_BY_COURT_KEY["drt"],
        connector_name="e-DRT Official Portal",
        automation_mode="official_portal_captcha",
        requires_captcha=True,
        official_portal_url="https://drt.gov.in/",
        vc_portal_url="https://drt.gov.in/",
        cause_list_portal_url="https://drt.gov.in/",
        capabilities={
            "case_search": True,
            "case_details": True,
            "orders": True,
            "cause_lists": True,
            "vc_links": False,
            "background_refresh": False,
        },
    ),
)


def _norm(value: str | None) -> str:
    return " ".join((value or "").strip().lower().split())


def _case_types_for(court_name: str | None, hierarchy: str) -> tuple[str, ...]:
    folded = _norm(court_name)
    for key, types in CASE_TYPES_BY_COURT_KEY.items():
        if key in folded:
            return types
    return CASE_TYPES_BY_HIERARCHY.get(hierarchy, CASE_TYPES_BY_HIERARCHY["high_court"])


def _partner_api_configured() -> bool:
    settings = get_settings()
    if not getattr(settings, "case_tracking_enabled", False):
        return False
    try:
        get_case_tracking_provider()
        return True
    except CaseTrackingProviderUnavailable:
        return False
    except Exception:
        return False


def _map_forum_category_to_hierarchy(category: str | None) -> str:
    low = _norm(category)
    if "supreme" in low:
        return "supreme_court"
    if "high" in low:
        return "high_court"
    if "district" in low or "civil" in low or "sessions" in low or "subordinate" in low:
        return "district_court"
    return "tribunal"


def list_court_registry(
    session: Session,
    *,
    forum_hierarchy: str | None = None,
    state: str | None = None,
    q: str | None = None,
) -> dict[str, object]:
    """Return Indian court hierarchy, states, courts, benches, case types, and connectors."""
    partner_live = _partner_api_configured()
    by_name: dict[str, CourtRegistryEntry] = {}

    for entry in CURATED_COURT_REGISTRY:
        caps = dict(entry.capabilities)
        mode = entry.automation_mode
        if partner_live and entry.forum_hierarchy in {
            "high_court",
            "district_court",
            "supreme_court",
        }:
            caps["background_refresh"] = True
            mode = "automated_partner_api"
        by_name[_norm(entry.court_name)] = CourtRegistryEntry(
            court_id=entry.court_id,
            forum_hierarchy=entry.forum_hierarchy,
            state=entry.state,
            court_name=entry.court_name,
            benches=entry.benches,
            case_types=entry.case_types,
            connector_name=(
                "eCourtsIndia Partner API + Official Court Portal"
                if partner_live and entry.forum_hierarchy != "tribunal"
                else entry.connector_name
            ),
            automation_mode=mode,
            requires_captcha=False if mode == "automated_partner_api" else entry.requires_captcha,
            official_portal_url=entry.official_portal_url,
            vc_portal_url=entry.vc_portal_url,
            cause_list_portal_url=entry.cause_list_portal_url,
            capabilities=caps,
        )

    # Merge tenant-visible ForumCatalogEntry rows so every state/district court is reachable.
    catalog_rows = list(
        session.scalars(
            select(ForumCatalogEntry)
            .where(ForumCatalogEntry.is_active.is_(True))
            .order_by(ForumCatalogEntry.name.asc())
            .limit(400)
        ).all()
    )
    for row in catalog_rows:
        norm_name = _norm(row.name)
        if not norm_name or norm_name in by_name:
            continue
        hierarchy = _map_forum_category_to_hierarchy(row.forum_level or row.forum_type)
        st = (row.state or "").strip() or "All India"
        portal = row.official_website_url or (
            "https://www.sci.gov.in/case-status-case-no/"
            if hierarchy == "supreme_court"
            else (
                "https://hcservices.ecourts.gov.in/hcservices/main.php"
                if hierarchy == "high_court"
                else (
                    "https://services.ecourts.gov.in/ecourtindia_v6/"
                    if hierarchy == "district_court"
                    else "https://nclt.gov.in/case-status"
                )
            )
        )
        mode = (
            "automated_partner_api"
            if partner_live and hierarchy in {"supreme_court", "high_court", "district_court"}
            else "official_portal_captcha"
        )
        by_name[norm_name] = CourtRegistryEntry(
            court_id=row.id,
            forum_hierarchy=hierarchy,
            state=st,
            court_name=row.name,
            benches=(f"{row.city} Bench",) if row.city else ("Principal Seat",),
            case_types=_case_types_for(row.name, hierarchy),
            connector_name=(
                "eCourtsIndia Partner API"
                if mode == "automated_partner_api"
                else "Official eCourts / Court Portal"
            ),
            automation_mode=mode,
            requires_captcha=mode != "automated_partner_api",
            official_portal_url=portal,
            vc_portal_url="https://ecourts.gov.in/" if hierarchy == "district_court" else None,
            cause_list_portal_url=(
                "https://services.ecourts.gov.in/ecourtindia_v6/?p=cause_list/index"
                if hierarchy == "district_court"
                else (
                    "https://hcservices.ecourts.gov.in/hcservices/main.php"
                    if hierarchy == "high_court"
                    else None
                )
            ),
            capabilities={
                "case_search": True,
                "case_details": True,
                "orders": True,
                "cause_lists": True,
                "vc_links": hierarchy in {"supreme_court", "high_court", "district_court"},
                "background_refresh": mode == "automated_partner_api",
            },
        )

    entries = list(by_name.values())
    hier_filter = _norm(forum_hierarchy)
    state_filter = _norm(state)
    q_filter = _norm(q)

    if hier_filter:
        entries = [e for e in entries if e.forum_hierarchy == hier_filter]
    if state_filter:
        entries = [
            e for e in entries if _norm(e.state) == state_filter or _norm(e.state) == "all india"
        ]
    if q_filter:
        entries = [
            e
            for e in entries
            if q_filter in _norm(e.court_name)
            or q_filter in _norm(e.state)
            or any(q_filter in _norm(b) for b in e.benches)
        ]

    entries.sort(key=lambda item: (item.forum_hierarchy, item.state, item.court_name))
    states = sorted({e.state for e in entries if e.state}, key=str.casefold)

    return {
        "hierarchies": [{"value": value, "label": label} for value, label in FORUM_HIERARCHIES],
        "states": states,
        "courts": [
            {
                "court_id": e.court_id,
                "forum_hierarchy": e.forum_hierarchy,
                "state": e.state,
                "court_name": e.court_name,
                "benches": list(e.benches),
                "case_types": list(e.case_types),
                "connector_name": e.connector_name,
                "automation_mode": e.automation_mode,
                "requires_captcha": e.requires_captcha,
                "official_portal_url": e.official_portal_url,
                "vc_portal_url": e.vc_portal_url,
                "cause_list_portal_url": e.cause_list_portal_url,
                "capabilities": e.capabilities,
            }
            for e in entries
        ],
        "partner_api_configured": partner_live,
        "refresh_cycle_minutes": 30,
        "checked_at": datetime.now(UTC).isoformat(),
    }


def lookup_court_registry_entry(
    session: Session,
    *,
    court_name: str | None = None,
    forum_hierarchy: str | None = None,
) -> dict[str, object] | None:
    reg = list_court_registry(session, forum_hierarchy=forum_hierarchy)
    courts = reg["courts"]
    if not isinstance(courts, list):
        return None
    needle = _norm(court_name)
    if not needle:
        return courts[0] if courts else None
    for row in courts:
        if isinstance(row, dict) and _norm(str(row.get("court_name") or "")) == needle:
            return row
    for row in courts:
        if isinstance(row, dict) and needle in _norm(str(row.get("court_name") or "")):
            return row
    return None
