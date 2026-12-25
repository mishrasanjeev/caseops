"""Unified Company & Litigant Litigation Search across courts, corpus, cause-lists, and workspace.

Aggregates cases involving any company or litigant across four independent sources:
1. Live paginated eCourtsIndia Partner v4 search (cached 24h in ``external_provider_cache``
   so repeated lookups, role/facet filters, and CSV exports incur zero repeat vendor cost).
2. CaseOps 833K+ Judgments & Orders Corpus (``authority_documents``, GIN-trigram indexed,
   DPDP/RTBF active-public gated).
3. Direct Official Court & Tribunal Cause-Lists (``official_cause_list_entries``, ACL-checked).
4. Workspace Matters & Tracked Cases (strictly scoped by ``visible_matters_filter``).

Every result is classified as ``filed_against`` (respondent/defendant), ``filed_by``
(petitioner/plaintiff/appellant), ``both``, or ``mentioned``, deduplicated by normalized
CNR or ``(court, case_number)``, faceted across forum/status/role/state/court/year, and
exportable as formula-safe CSV for corporate litigation due diligence.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Literal

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, defer, raiseload

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    Matter,
    OfficialCauseListEntry,
    OfficialCauseListSnapshot,
    TrackedCase,
    TrackedCaseBookmark,
)
from caseops_api.schemas.case_tracking import (
    CompanyLitigationFacetItem,
    CompanyLitigationFacets,
    CompanyLitigationRecord,
    CompanyLitigationSearchRequest,
    CompanyLitigationSearchResponse,
    CompanyLitigationSourceKind,
    CompanyLitigationSummary,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.authorities import _indexed_search_text, _is_postgresql_session
from caseops_api.services.case_tracking import (
    _case_tracking_call_cost,
    _lock_provider_company,
    _record_case_tracking_provider_usage,
)
from caseops_api.services.case_tracking_providers import (
    CaseSearchQuery,
    CaseTrackingProvider,
    CaseTrackingProviderError,
    CaseTrackingProviderUnavailable,
    ProviderCaseSnapshot,
    ProviderPagedSearchResult,
    get_case_tracking_provider,
)
from caseops_api.services.external_provider_cache import (
    get_cached_json,
    make_cache_key,
    normalize_search_text,
    upsert_cached_json,
)
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.paid_provider_safety import assert_paid_provider_call_allowed
from caseops_api.services.provider_spend import (
    dispatch_provider_spend,
    release_provider_spend_in_session,
    reserve_provider_spend_in_session,
    settle_provider_spend,
)
from caseops_api.services.session_context import SessionContext

COMPANY_SEARCH_CACHE_RESOURCE_KIND = "company_litigation_search_v1"
COMPANY_SEARCH_CACHE_TTL_SECONDS = 24 * 60 * 60
_MAX_CORPUS_CANDIDATES = 250
_MAX_CAUSE_LIST_CANDIDATES = 250
_MAX_FACET_BUCKETS = 15

# Linear-time patterns (no overlapping whitespace quantifiers).
_PREFIX_STRIP_RE = re.compile(r"^(?:m/s\.?|messers\.?|shri|sri|smt\.?) ", re.IGNORECASE)
_VS_SPLIT_RE = re.compile(r" (?:vs\.?|v\.|versus) ", re.IGNORECASE)
_YEAR_RE = re.compile(r"\b(19[5-9]\d|20[0-4]\d)\b")

_CORPORATE_SUFFIXES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("private limited", ("Pvt Ltd", "Private Limited")),
    ("pvt. ltd.", ("Pvt Ltd", "Private Limited")),
    ("pvt ltd.", ("Pvt Ltd", "Private Limited")),
    ("pvt. ltd", ("Pvt Ltd", "Private Limited")),
    ("pvt ltd", ("Pvt Ltd", "Private Limited")),
    ("p. ltd.", ("Pvt Ltd", "Private Limited")),
    ("p ltd", ("Pvt Ltd", "Private Limited")),
    ("limited", ("Limited", "Ltd")),
    ("ltd.", ("Limited", "Ltd")),
    ("ltd", ("Limited", "Ltd")),
    ("llp", ("LLP",)),
    ("l.l.p.", ("LLP",)),
    ("inc.", ("Inc",)),
    ("inc", ("Inc",)),
    ("corporation", ("Corporation", "Corp")),
    ("corp.", ("Corporation", "Corp")),
)

_GENERIC_STEMS = frozenset(
    {
        "india",
        "indian",
        "bank",
        "state",
        "union",
        "company",
        "enterprises",
        "industries",
        "services",
        "solutions",
        "holdings",
        "group",
        "trust",
        "finance",
        "infra",
        "infra.",
        "power",
        "steel",
        "motors",
        "pharma",
        "tech",
        "technologies",
    }
)

_FORUM_LABELS: dict[str, str] = {
    "supreme_court": "Supreme Court",
    "high_court": "High Court",
    "lower_court": "District & Lower Courts",
    "tribunal": "Tribunals & Regulators",
}

_ROLE_LABELS: dict[str, str] = {
    "filed_against": "Filed Against (Respondent)",
    "filed_by": "Filed By (Petitioner)",
    "both": "Both Sides",
    "mentioned": "Mentioned / Related",
}

_STATUS_LABELS: dict[str, str] = {
    "pending": "Pending / Active",
    "disposed": "Disposed / Decided",
    "unknown": "Status Unspecified",
}

_CNR_STATE_MAP: dict[str, str] = {
    "AN": "Andaman & Nicobar",
    "AP": "Andhra Pradesh",
    "AR": "Arunachal Pradesh",
    "AS": "Assam",
    "BR": "Bihar",
    "CG": "Chhattisgarh",
    "CH": "Chandigarh",
    "DL": "Delhi",
    "DN": "Dadra & Nagar Haveli",
    "GA": "Goa",
    "GJ": "Gujarat",
    "HP": "Himachal Pradesh",
    "HR": "Haryana",
    "JH": "Jharkhand",
    "JK": "Jammu & Kashmir",
    "KA": "Karnataka",
    "KL": "Kerala",
    "LA": "Ladakh",
    "LD": "Lakshadweep",
    "MH": "Maharashtra",
    "ML": "Meghalaya",
    "MN": "Manipur",
    "MP": "Madhya Pradesh",
    "MZ": "Mizoram",
    "NL": "Nagaland",
    "OD": "Odisha",
    "OR": "Odisha",
    "PB": "Punjab",
    "PY": "Puducherry",
    "RJ": "Rajasthan",
    "SK": "Sikkim",
    "TN": "Tamil Nadu",
    "TR": "Tripura",
    "TS": "Telangana",
    "UK": "Uttarakhand",
    "UP": "Uttar Pradesh",
    "UT": "Uttarakhand",
    "WB": "West Bengal",
}

_COURT_STATE_HINTS: tuple[tuple[str, str], ...] = (
    ("delhi", "Delhi"),
    ("bombay", "Maharashtra"),
    ("mumbai", "Maharashtra"),
    ("pune", "Maharashtra"),
    ("nagpur", "Maharashtra"),
    ("maharashtra", "Maharashtra"),
    ("karnataka", "Karnataka"),
    ("bengaluru", "Karnataka"),
    ("bangalore", "Karnataka"),
    ("madras", "Tamil Nadu"),
    ("chennai", "Tamil Nadu"),
    ("tamil nadu", "Tamil Nadu"),
    ("calcutta", "West Bengal"),
    ("kolkata", "West Bengal"),
    ("west bengal", "West Bengal"),
    ("gujarat", "Gujarat"),
    ("ahmedabad", "Gujarat"),
    ("allahabad", "Uttar Pradesh"),
    ("lucknow", "Uttar Pradesh"),
    ("uttar pradesh", "Uttar Pradesh"),
    ("telangana", "Telangana"),
    ("hyderabad", "Telangana"),
    ("andhra pradesh", "Andhra Pradesh"),
    ("kerala", "Kerala"),
    ("ernakulam", "Kerala"),
    ("punjab", "Punjab"),
    ("haryana", "Haryana"),
    ("chandigarh", "Chandigarh"),
    ("rajasthan", "Rajasthan"),
    ("jaipur", "Rajasthan"),
    ("jodhpur", "Rajasthan"),
    ("madhya pradesh", "Madhya Pradesh"),
    ("indore", "Madhya Pradesh"),
    ("bhopal", "Madhya Pradesh"),
    ("patna", "Bihar"),
    ("bihar", "Bihar"),
    ("orissa", "Odisha"),
    ("odisha", "Odisha"),
    ("jharkhand", "Jharkhand"),
    ("ranchi", "Jharkhand"),
    ("chhattisgarh", "Chhattisgarh"),
    ("gauhati", "Assam"),
    ("guwahati", "Assam"),
    ("himachal", "Himachal Pradesh"),
    ("uttarakhand", "Uttarakhand"),
    ("jammu", "Jammu & Kashmir"),
    ("goa", "Goa"),
)


def _collapse(value: str | None) -> str:
    return " ".join((value or "").strip().split())


def _norm_cnr(value: str | None) -> str | None:
    cleaned = "".join(ch for ch in (value or "").upper() if ch.isalnum())
    return cleaned if len(cleaned) >= 8 else None


def _norm_token(value: str | None) -> str:
    return _collapse(value).casefold()


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def normalize_entity_variants(company_name: str, aliases: list[str] | None = None) -> list[str]:
    """Expand an Indian company/litigant name into bounded suffix variants."""
    seeds: list[str] = [_collapse(company_name)]
    for alias in aliases or []:
        cleaned = _collapse(alias)
        if len(cleaned) >= 2:
            seeds.append(cleaned)

    variants: list[str] = []
    seen: set[str] = set()

    def _add(text: str) -> None:
        cleaned = _collapse(text)
        if len(cleaned) < 2:
            return
        folded = cleaned.casefold()
        if folded in seen:
            return
        seen.add(folded)
        variants.append(cleaned)

    for seed in seeds:
        _add(seed)
        stripped_prefix = _PREFIX_STRIP_RE.sub("", seed).strip()
        if stripped_prefix and stripped_prefix.casefold() != seed.casefold():
            _add(stripped_prefix)
        working = stripped_prefix or seed
        lowered = working.casefold()
        for suffix, expansions in _CORPORATE_SUFFIXES:
            marker = f" {suffix}"
            if lowered.endswith(marker):
                stem = working[: len(working) - len(marker)].strip(" ,.-")
                if len(stem) >= 3 and stem.casefold() not in _GENERIC_STEMS:
                    _add(stem)
                    for exp in expansions:
                        _add(f"{stem} {exp}")
                break
        if len(variants) >= 8:
            break

    return variants[:8]


def _text_matches_variant(haystack: str, variant: str) -> bool:
    if not haystack or not variant:
        return False
    norm_haystack = _collapse(haystack).casefold()
    norm_variant = _collapse(variant).casefold()
    if not norm_variant:
        return False
    if len(norm_variant) <= 4 and " " not in norm_variant:
        return bool(re.search(rf"\b{re.escape(norm_variant)}\b", norm_haystack))
    return norm_variant in norm_haystack


def _matching_variants(texts: list[str], variants: list[str]) -> list[str]:
    combined = " | ".join(_collapse(t) for t in texts if t)
    if not combined:
        return []
    return [v for v in variants if _text_matches_variant(combined, v)]


def split_parties_from_title(case_title: str) -> tuple[list[str], list[str]]:
    """Split a standard 'Petitioner vs Respondent' case title linearly."""
    collapsed = _collapse(case_title)
    if not collapsed:
        return [], []
    parts = _VS_SPLIT_RE.split(collapsed, maxsplit=1)
    if len(parts) == 2:
        left = parts[0].strip(" ,;-")
        right = parts[1].strip(" ,;-")
        return ([left] if left else []), ([right] if right else [])
    return [], []


def classify_party_role(
    *,
    variants: list[str],
    petitioners: list[str],
    respondents: list[str],
    case_title: str,
    party_names: list[str] | None = None,
) -> tuple[
    Literal["filed_against", "filed_by", "both", "mentioned"], list[str], list[str], list[str]
]:
    """Classify whether the entity is Respondent (filed_against) or Petitioner (filed_by)."""
    resolved_pet = [p for p in (_collapse(x) for x in petitioners) if p]
    resolved_resp = [r for r in (_collapse(x) for x in respondents) if r]
    if not resolved_pet and not resolved_resp:
        title_pet, title_resp = split_parties_from_title(case_title)
        resolved_pet = title_pet
        resolved_resp = title_resp
    if not resolved_pet and not resolved_resp and party_names and len(party_names) >= 2:
        cleaned_parties = [_collapse(p) for p in party_names if _collapse(p)]
        if len(cleaned_parties) >= 2:
            resolved_pet = [cleaned_parties[0]]
            resolved_resp = cleaned_parties[1:]

    pet_matches = _matching_variants(resolved_pet, variants)
    resp_matches = _matching_variants(resolved_resp, variants)
    all_matches = list(dict.fromkeys(pet_matches + resp_matches))
    if not all_matches:
        all_matches = _matching_variants([case_title, *(party_names or [])], variants)

    if pet_matches and resp_matches:
        role: Literal["filed_against", "filed_by", "both", "mentioned"] = "both"
    elif resp_matches:
        role = "filed_against"
    elif pet_matches:
        role = "filed_by"
    else:
        role = "mentioned"
    return role, resolved_pet, resolved_resp, all_matches


def _infer_forum_level(
    court_name: str | None,
    explicit_forum: str | None = None,
    court_type: str | None = None,
) -> Literal["supreme_court", "high_court", "lower_court", "tribunal"]:
    raw = _norm_token(explicit_forum or court_type)
    if raw in {"supreme_court", "supreme court", "sc"}:
        return "supreme_court"
    if raw in {"high_court", "high court", "hc"}:
        return "high_court"
    if raw in {"tribunal", "tribunals", "regulator"}:
        return "tribunal"
    if raw in {"lower_court", "district_court", "district", "sessions", "subordinate"}:
        return "lower_court"

    folded = _norm_token(court_name)
    if "supreme court" in folded:
        return "supreme_court"
    if any(
        token in folded
        for token in (
            "tribunal",
            "nclt",
            "nclat",
            "itat",
            "cestat",
            "tdsat",
            "aptel",
            "drt",
            "drat",
            "sat ",
            "securities appellate",
            "national green",
            "ngt",
            "cci",
            "competition commission",
            "sebi",
            "ibbi",
            "ncdrc",
            "consumer",
            "rera",
            "cat ",
            "armed forces",
            "ipab",
        )
    ):
        return "tribunal"
    if "high court" in folded or "judicature" in folded:
        return "high_court"
    return "lower_court"


def _infer_status_bucket(
    raw_status: str | None,
    *,
    decision_date: date | None = None,
    next_hearing_on: date | None = None,
    default_bucket: Literal["pending", "disposed", "unknown"] = "unknown",
) -> Literal["pending", "disposed", "unknown"]:
    folded = _norm_token(raw_status)
    if any(
        tok in folded
        for tok in (
            "dispos",
            "decid",
            "closed",
            "dismiss",
            "allow",
            "quash",
            "withdrawn",
            "decreed",
            "settled",
            "judgment",
            "final order",
        )
    ):
        return "disposed"
    if any(
        tok in folded
        for tok in (
            "pend",
            "active",
            "open",
            "admit",
            "intake",
            "on_hold",
            "on hold",
            "listed",
            "running",
            "adjourn",
            "hearing",
        )
    ):
        return "pending"
    if decision_date is not None and next_hearing_on is None:
        return "disposed"
    if next_hearing_on is not None:
        return "pending"
    return default_bucket


def _infer_state(
    explicit_state: str | None,
    court_name: str | None,
    cnr_number: str | None,
    forum_level: str,
) -> str | None:
    cleaned = _collapse(explicit_state)
    if cleaned and len(cleaned) == 2 and cleaned.upper() in _CNR_STATE_MAP:
        return _CNR_STATE_MAP[cleaned.upper()]
    if cleaned and not cleaned.isdigit():
        return cleaned
    if cnr_number and len(cnr_number) >= 2:
        mapped = _CNR_STATE_MAP.get(cnr_number[:2].upper())
        if mapped:
            return mapped
    if forum_level == "supreme_court":
        return "All India (Supreme Court)"
    folded = _norm_token(court_name)
    for hint, state_name in _COURT_STATE_HINTS:
        if hint in folded:
            return state_name
    return None


def _extract_year(
    *,
    explicit_year: int | None = None,
    filing_date: date | None = None,
    decision_date: date | None = None,
    next_hearing_on: date | None = None,
    case_number: str | None = None,
    case_title: str | None = None,
) -> int | None:
    if explicit_year and 1947 <= explicit_year <= 2100:
        return explicit_year
    if decision_date is not None:
        return decision_date.year
    if filing_date is not None:
        return filing_date.year
    for text in (case_number, case_title):
        if not text:
            continue
        match = _YEAR_RE.search(text)
        if match:
            return int(match.group(1))
    if next_hearing_on is not None:
        return next_hearing_on.year
    return None


def _safe_json_strings(raw: object) -> list[str]:
    if not raw:
        return []
    if isinstance(raw, list):
        return [_collapse(str(item)) for item in raw if _collapse(str(item))]
    if isinstance(raw, dict):
        items: list[str] = []
        for value in raw.values():
            if isinstance(value, list):
                items.extend(_collapse(str(x)) for x in value if _collapse(str(x)))
            elif isinstance(value, str) and _collapse(value):
                items.append(_collapse(value))
        return items
    if not isinstance(raw, str):
        cleaned = _collapse(str(raw))
        return [cleaned] if cleaned else []
    try:
        parsed = json.loads(raw)
    except ValueError:
        cleaned = _collapse(raw)
        return [cleaned] if cleaned else []
    if isinstance(parsed, list):
        return [_collapse(str(item)) for item in parsed if _collapse(str(item))]
    if isinstance(parsed, dict):
        items = []
        for value in parsed.values():
            if isinstance(value, list):
                items.extend(_collapse(str(x)) for x in value if _collapse(str(x)))
            elif isinstance(value, str) and _collapse(value):
                items.append(_collapse(value))
        return items
    if isinstance(parsed, str) and _collapse(parsed):
        return [_collapse(parsed)]
    return []


def _parse_authority_parties(
    raw_parties_json: str | None, title: str
) -> tuple[list[str], list[str], list[str]]:
    if not raw_parties_json:
        pet, resp = split_parties_from_title(title)
        return pet, resp, pet + resp
    try:
        parsed = json.loads(raw_parties_json)
    except ValueError:
        pet, resp = split_parties_from_title(raw_parties_json)
        return pet, resp, pet + resp
    if isinstance(parsed, dict):
        pet = _safe_json_strings(
            json.dumps(
                parsed.get("petitioners")
                or parsed.get("petitioner")
                or parsed.get("appellants")
                or parsed.get("plaintiffs")
                or []
            )
        )
        resp = _safe_json_strings(
            json.dumps(
                parsed.get("respondents")
                or parsed.get("respondent")
                or parsed.get("defendants")
                or []
            )
        )
        if pet or resp:
            return pet, resp, pet + resp
    if isinstance(parsed, list):
        items = [_collapse(str(x)) for x in parsed if _collapse(str(x))]
        if len(items) == 1:
            pet, resp = split_parties_from_title(items[0])
            if pet or resp:
                return pet, resp, items
        elif len(items) >= 2:
            return [items[0]], items[1:], items
    pet, resp = split_parties_from_title(title)
    return pet, resp, pet + resp


def _parse_iso_date(value: object) -> date | None:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, str) and value.strip():
        try:
            return date.fromisoformat(value.strip()[:10])
        except ValueError:
            return None
    return None


@dataclass
class _CandidateRecord:
    sources: list[CompanyLitigationSourceKind] = field(default_factory=list)
    primary_source: CompanyLitigationSourceKind = "live_ecourts"
    case_title: str = ""
    cnr_number: str | None = None
    case_number: str | None = None
    case_type: str | None = None
    court_name: str = "Court not specified"
    court_code: str | None = None
    state: str | None = None
    forum_level: Literal["supreme_court", "high_court", "lower_court", "tribunal"] = "lower_court"
    petitioners: list[str] = field(default_factory=list)
    respondents: list[str] = field(default_factory=list)
    party_names: list[str] = field(default_factory=list)
    status_bucket: Literal["pending", "disposed", "unknown"] = "unknown"
    current_status: str | None = None
    current_stage: str | None = None
    filing_date: date | None = None
    decision_date: date | None = None
    next_hearing_on: date | None = None
    case_year: int | None = None
    judge_name: str | None = None
    advocates: list[str] = field(default_factory=list)
    acts: list[str] = field(default_factory=list)
    outcome_label: str | None = None
    workspace_matter_id: str | None = None
    workspace_matter_code: str | None = None
    tracked_case_id: str | None = None
    authority_document_id: str | None = None
    source_label: str = ""
    source_url: str | None = None


def _dedupe_key(rec: _CandidateRecord) -> str:
    norm_cnr = _norm_cnr(rec.cnr_number)
    if norm_cnr and len(norm_cnr) >= 10:
        return f"cnr:{norm_cnr}"
    norm_court = _norm_token(rec.court_name)
    norm_case = re.sub(r"[^a-z0-9]", "", _norm_token(rec.case_number))
    if norm_court and len(norm_case) >= 4:
        return f"case:{norm_court}:{norm_case}"
    norm_title = re.sub(r"[^a-z0-9 ]", "", _norm_token(rec.case_title))[:120]
    return f"title:{norm_court}:{norm_title}:{rec.case_year or ''}"


def _merge_candidates(existing: _CandidateRecord, incoming: _CandidateRecord) -> None:
    for src in incoming.sources:
        if src not in existing.sources:
            existing.sources.append(src)
    # Prefer workspace / live_ecourts as primary when available.
    priority: dict[CompanyLitigationSourceKind, int] = {
        "workspace_matter": 0,
        "tracked_case": 1,
        "live_ecourts": 2,
        "official_cause_list": 3,
        "judgments_corpus": 4,
    }
    if priority[incoming.primary_source] < priority[existing.primary_source]:
        existing.primary_source = incoming.primary_source
        if incoming.source_label:
            existing.source_label = incoming.source_label
    if not existing.cnr_number and incoming.cnr_number:
        existing.cnr_number = incoming.cnr_number
    if not existing.case_number and incoming.case_number:
        existing.case_number = incoming.case_number
    if not existing.case_type and incoming.case_type:
        existing.case_type = incoming.case_type
    if (
        existing.court_name == "Court not specified"
        and incoming.court_name != "Court not specified"
    ):
        existing.court_name = incoming.court_name
    if not existing.court_code and incoming.court_code:
        existing.court_code = incoming.court_code
    if not existing.state and incoming.state:
        existing.state = incoming.state
    if not existing.petitioners and incoming.petitioners:
        existing.petitioners = list(incoming.petitioners)
    if not existing.respondents and incoming.respondents:
        existing.respondents = list(incoming.respondents)
    if incoming.party_names:
        existing.party_names = list(dict.fromkeys(existing.party_names + incoming.party_names))
    if existing.status_bucket == "unknown" and incoming.status_bucket != "unknown":
        existing.status_bucket = incoming.status_bucket
    if not existing.current_status and incoming.current_status:
        existing.current_status = incoming.current_status
    if not existing.current_stage and incoming.current_stage:
        existing.current_stage = incoming.current_stage
    if existing.filing_date is None and incoming.filing_date is not None:
        existing.filing_date = incoming.filing_date
    if existing.decision_date is None and incoming.decision_date is not None:
        existing.decision_date = incoming.decision_date
    if existing.next_hearing_on is None and incoming.next_hearing_on is not None:
        existing.next_hearing_on = incoming.next_hearing_on
    if existing.case_year is None and incoming.case_year is not None:
        existing.case_year = incoming.case_year
    if not existing.judge_name and incoming.judge_name:
        existing.judge_name = incoming.judge_name
    if incoming.advocates:
        existing.advocates = list(dict.fromkeys(existing.advocates + incoming.advocates))[:12]
    if incoming.acts:
        existing.acts = list(dict.fromkeys(existing.acts + incoming.acts))[:12]
    if not existing.outcome_label and incoming.outcome_label:
        existing.outcome_label = incoming.outcome_label
    if not existing.workspace_matter_id and incoming.workspace_matter_id:
        existing.workspace_matter_id = incoming.workspace_matter_id
        existing.workspace_matter_code = incoming.workspace_matter_code
    if not existing.tracked_case_id and incoming.tracked_case_id:
        existing.tracked_case_id = incoming.tracked_case_id
    if not existing.authority_document_id and incoming.authority_document_id:
        existing.authority_document_id = incoming.authority_document_id
    if not existing.source_url and incoming.source_url:
        existing.source_url = incoming.source_url


def _serialize_snapshot_for_cache(snapshot: ProviderCaseSnapshot) -> dict[str, object]:
    return {
        "provider": snapshot.provider,
        "cnr_number": snapshot.cnr_number,
        "case_number": snapshot.case_number,
        "court_code": snapshot.court_code,
        "court_name": snapshot.court_name,
        "case_title": snapshot.case_title,
        "party_names": list(snapshot.party_names),
        "current_status": snapshot.current_status,
        "current_stage": snapshot.current_stage,
        "next_hearing_on": snapshot.next_hearing_on.isoformat()
        if snapshot.next_hearing_on
        else None,
        "metadata": dict(snapshot.metadata) if isinstance(snapshot.metadata, dict) else {},
    }


def _deserialize_snapshot_from_cache(row: dict[str, object]) -> ProviderCaseSnapshot:
    raw_parties = row.get("party_names")
    parties = [str(p) for p in raw_parties if p] if isinstance(raw_parties, list) else []
    raw_meta = row.get("metadata")
    return ProviderCaseSnapshot(
        provider=str(row.get("provider") or "ecourtsindia"),
        cnr_number=str(row["cnr_number"]) if row.get("cnr_number") else None,
        case_number=str(row["case_number"]) if row.get("case_number") else None,
        court_code=str(row["court_code"]) if row.get("court_code") else None,
        court_name=str(row["court_name"]) if row.get("court_name") else None,
        case_title=str(row.get("case_title") or "Untitled court case"),
        party_names=parties,
        current_status=str(row["current_status"]) if row.get("current_status") else None,
        current_stage=str(row["current_stage"]) if row.get("current_stage") else None,
        next_hearing_on=_parse_iso_date(row.get("next_hearing_on")),
        metadata=dict(raw_meta) if isinstance(raw_meta, dict) else {},
    )


def _query_live_ecourts_paged(
    session: Session,
    *,
    context: SessionContext,
    payload: CompanyLitigationSearchRequest,
    provider: CaseTrackingProvider | None = None,
) -> tuple[
    list[ProviderCaseSnapshot],
    int,
    bool,
    bool,
    Literal[
        "live", "cached", "disabled", "unconfigured", "blocked_by_policy", "unavailable", "skipped"
    ],
    str | None,
]:
    if not payload.include_live_ecourts:
        return [], 0, False, False, "skipped", "Live eCourts search excluded by user toggle."

    settings = get_settings()
    if provider is None and not getattr(settings, "case_tracking_enabled", False):
        return (
            [],
            0,
            False,
            False,
            "disabled",
            "Live eCourts provider is disabled; showing workspace, cause-list, and corpus records.",
        )

    try:
        active_provider = provider or get_case_tracking_provider()
    except CaseTrackingProviderUnavailable:
        return (
            [],
            0,
            False,
            False,
            "unconfigured",
            "Live eCourts provider is not configured; showing free corpus, "
            "cause-list, and workspace records.",
        )

    ecourts_status: str | None = None
    if payload.status == "pending":
        ecourts_status = "PENDING"
    elif payload.status == "disposed":
        ecourts_status = "DISPOSED"

    ecourts_court_types: str | None = None
    if payload.forum_level == "supreme_court":
        ecourts_court_types = "supreme_court"
    elif payload.forum_level == "high_court":
        ecourts_court_types = "high_court"
    elif payload.forum_level == "lower_court":
        ecourts_court_types = "district_court"
    elif payload.forum_level == "tribunal":
        ecourts_court_types = "tribunal"

    ecourts_page_size = min(50, max(payload.page_size, 25))
    filing_from = f"{payload.year_from}-01-01" if payload.year_from else None
    filing_to = f"{payload.year_to}-12-31" if payload.year_to else None

    ecourts_query = CaseSearchQuery(
        query=payload.company_name,
        state=payload.state,
        court_name=payload.court_name,
        page=payload.page,
        page_size=ecourts_page_size,
        case_status=ecourts_status,
        court_types=ecourts_court_types,
        case_type=payload.case_type,
        advocate_name=payload.advocate_name,
        judge_name=payload.judge_name,
        filing_date_from=filing_from,
        filing_date_to=filing_to,
        acts=payload.act_section,
    )

    cache_key = make_cache_key(
        active_provider.provider_key,
        COMPANY_SEARCH_CACHE_RESOURCE_KIND,
        normalize_search_text(payload.company_name),
        ecourts_status or "",
        ecourts_court_types or "",
        normalize_search_text(payload.state),
        normalize_search_text(payload.court_name),
        normalize_search_text(payload.case_type),
        str(payload.year_from or ""),
        str(payload.year_to or ""),
        normalize_search_text(payload.advocate_name),
        normalize_search_text(payload.judge_name),
        normalize_search_text(payload.act_section),
        f"p{payload.page}",
        f"s{ecourts_page_size}",
    )

    cached = get_cached_json(
        session,
        provider=active_provider.provider_key,
        resource_kind=COMPANY_SEARCH_CACHE_RESOURCE_KIND,
        cache_key=cache_key,
    )
    if cached is not None and isinstance(cached.payload, dict):
        raw_items = cached.payload.get("snapshots")
        if isinstance(raw_items, list):
            snaps = [
                _deserialize_snapshot_from_cache(item)
                for item in raw_items
                if isinstance(item, dict)
            ]
            total_hits = int(cached.payload.get("total_hits") or len(snaps))
            has_next = bool(cached.payload.get("has_next_page"))
            return (
                snaps,
                total_hits,
                has_next,
                True,
                "cached",
                f"Served from 24h shared eCourts cache ({total_hits:,} matching court hits).",
            )

    if paid_providers_blocked_for_request() and getattr(active_provider, "transport", None) is None:
        return (
            [],
            0,
            False,
            False,
            "blocked_by_policy",
            "Live paid eCourts calls are blocked for this automated request; "
            "showing free sources.",
        )

    try:
        assert_paid_provider_call_allowed(
            context=context,
            provider=active_provider.provider_key,
            base_url=getattr(active_provider, "base_url", None),
            transport_is_mocked=getattr(active_provider, "transport", None) is not None,
        )
    except HTTPException as exc:
        return (
            [],
            0,
            False,
            False,
            "blocked_by_policy",
            str(exc.detail or "Live paid eCourts call blocked by workspace policy."),
        )

    reservation_id: str | None = None
    cost_minor = 0
    try:
        cost_minor, _currency = _case_tracking_call_cost(
            session,
            provider=active_provider.provider_key,
            court_code=None,
            court_name=payload.court_name,
            operation="search",
        )
        reservation_id = reserve_provider_spend_in_session(
            session,
            company_id=context.company.id,
            actor_membership_id=context.membership.id,
            provider_key=active_provider.provider_key,
            operation_key="company_litigation_search",
            amount_minor=cost_minor,
        )
        dispatch_provider_spend(
            session, reservation_id=reservation_id, company_id=context.company.id
        )
        session.commit()

        paged_fn = getattr(active_provider, "search_cases_paged", None)
        if callable(paged_fn):
            paged_result: ProviderPagedSearchResult = paged_fn(query=ecourts_query)
            snapshots = list(paged_result.snapshots)
            total_hits = paged_result.total_hits
            has_next = paged_result.has_next_page
        else:
            snapshots = list(active_provider.search_cases(query=ecourts_query))
            total_hits = len(snapshots)
            has_next = False
    except (CaseTrackingProviderError, CaseTrackingProviderUnavailable, HTTPException) as exc:
        release_provider_spend_in_session(
            session,
            reservation_id=reservation_id,
            confirmed_no_charge=isinstance(exc, CaseTrackingProviderError)
            and exc.http_status_code is not None
            and exc.http_status_code >= 400,
        )
        session.commit()
        detail = str(exc.detail) if isinstance(exc, HTTPException) else str(exc)
        return (
            [],
            0,
            False,
            False,
            "unavailable",
            f"Live eCourts search unavailable ({detail}); showing corpus, "
            "cause-list, and workspace records.",
        )

    _lock_provider_company(session, context.company.id)
    if snapshots:
        _record_case_tracking_provider_usage(
            session,
            context=context,
            provider_key=active_provider.provider_key,
            usage_type="company_litigation_search",
            feature_key="company_litigation_search",
            display_label="Company litigation search (eCourts)",
            cost_minor=cost_minor,
            source_type="case_tracking_provider",
            source_id=active_provider.provider_key,
        )
        settle_provider_spend(session, reservation_id=reservation_id)
    else:
        release_provider_spend_in_session(
            session,
            reservation_id=reservation_id,
            confirmed_no_charge=True,
        )

    upsert_cached_json(
        session,
        provider=active_provider.provider_key,
        resource_kind=COMPANY_SEARCH_CACHE_RESOURCE_KIND,
        cache_key=cache_key,
        canonical_ref=f"company:{normalize_search_text(payload.company_name)[:120]}:p{payload.page}",
        payload={
            "total_hits": total_hits,
            "has_next_page": has_next,
            "page": payload.page,
            "page_size": ecourts_page_size,
            "snapshots": [_serialize_snapshot_for_cache(s) for s in snapshots],
        },
        ttl_seconds=COMPANY_SEARCH_CACHE_TTL_SECONDS,
    )
    session.commit()
    return (
        snapshots,
        total_hits,
        has_next,
        False,
        "live",
        f"Live eCourts returned {len(snapshots)} records on page {payload.page} "
        f"({total_hits:,} total court hits).",
    )


def _collect_workspace_matters(
    session: Session,
    *,
    context: SessionContext,
    variants: list[str],
) -> tuple[list[_CandidateRecord], set[str]]:
    matters = list(
        session.scalars(
            select(Matter)
            .where(
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                visible_matters_filter(session, context=context),
            )
            .order_by(Matter.updated_at.desc(), Matter.id.desc())
        ).all()
    )
    visible_ids = {m.id for m in matters}
    results: list[_CandidateRecord] = []
    for matter in matters:
        haystack_items = [
            matter.title,
            matter.client_name or "",
            matter.opposing_party or "",
            matter.case_number or "",
            matter.cnr_number or "",
        ]
        if not _matching_variants(haystack_items, variants):
            continue
        pet, resp = split_parties_from_title(matter.title)
        if not pet and not resp:
            if matter.client_name:
                pet = [_collapse(matter.client_name)]
            if matter.opposing_party:
                resp = [_collapse(matter.opposing_party)]
        forum = _infer_forum_level(matter.court_name, explicit_forum=matter.forum_level)
        cnr = _norm_cnr(matter.cnr_number)
        status_bucket = _infer_status_bucket(
            matter.status,
            next_hearing_on=matter.next_hearing_on,
            default_bucket="pending",
        )
        results.append(
            _CandidateRecord(
                sources=["workspace_matter"],
                primary_source="workspace_matter",
                case_title=matter.title,
                cnr_number=cnr,
                case_number=_collapse(matter.case_number) or None,
                court_name=_collapse(matter.court_name) or "Court not specified",
                state=_infer_state(None, matter.court_name, cnr, forum),
                forum_level=forum,
                petitioners=pet,
                respondents=resp,
                party_names=pet + resp,
                status_bucket=status_bucket,
                current_status=_collapse(matter.status) or None,
                current_stage=None,
                filing_date=matter.filing_date,
                next_hearing_on=matter.next_hearing_on,
                case_year=_extract_year(
                    filing_date=matter.filing_date,
                    next_hearing_on=matter.next_hearing_on,
                    case_number=matter.case_number,
                    case_title=matter.title,
                ),
                judge_name=_collapse(matter.judge_name) or None,
                workspace_matter_id=matter.id,
                workspace_matter_code=matter.matter_code,
                source_label=f"Workspace Matter ({matter.matter_code})",
                source_url=f"/app/matters/{matter.id}",
            )
        )
    return results, visible_ids


def _collect_tracked_cases(
    session: Session,
    *,
    context: SessionContext,
    variants: list[str],
    visible_matter_ids: set[str],
) -> list[_CandidateRecord]:
    rows = session.execute(
        select(TrackedCaseBookmark, TrackedCase)
        .join(
            TrackedCase,
            (TrackedCase.id == TrackedCaseBookmark.tracked_case_id)
            & (TrackedCase.company_id == TrackedCaseBookmark.company_id),
        )
        .where(
            TrackedCaseBookmark.company_id == context.company.id,
            TrackedCaseBookmark.is_archived.is_(False),
        )
        .order_by(TrackedCaseBookmark.updated_at.desc())
        .limit(500)
    ).all()
    results: list[_CandidateRecord] = []
    for bookmark, tracked in rows:
        if bookmark.matter_id is not None and bookmark.matter_id not in visible_matter_ids:
            continue
        party_names = _safe_json_strings(tracked.party_names_json)
        meta: dict[str, object] = {}
        if isinstance(tracked.metadata_json, dict):
            meta = dict(tracked.metadata_json)
        elif isinstance(tracked.metadata_json, str) and tracked.metadata_json.strip():
            try:
                loaded = json.loads(tracked.metadata_json)
                if isinstance(loaded, dict):
                    meta = loaded
            except ValueError:
                meta = {}
        haystack = [
            tracked.case_title,
            *party_names,
            tracked.case_number or "",
            tracked.cnr_number or "",
        ]
        if not _matching_variants(haystack, variants):
            continue
        pet = (
            _safe_json_strings(json.dumps(meta.get("petitioners")))
            if meta.get("petitioners")
            else []
        )
        resp = (
            _safe_json_strings(json.dumps(meta.get("respondents")))
            if meta.get("respondents")
            else []
        )
        forum = _infer_forum_level(
            tracked.court_name,
            court_type=str(meta.get("court_type") or ""),
        )
        cnr = _norm_cnr(tracked.cnr_number)
        filing_dt = _parse_iso_date(meta.get("filing_date"))
        decision_dt = _parse_iso_date(meta.get("decision_date"))
        results.append(
            _CandidateRecord(
                sources=["tracked_case"],
                primary_source="tracked_case",
                case_title=tracked.case_title,
                cnr_number=cnr,
                case_number=_collapse(tracked.case_number) or None,
                case_type=_collapse(str(meta.get("case_type") or "")) or None,
                court_name=_collapse(tracked.court_name) or "Court not specified",
                court_code=_collapse(tracked.court_code) or None,
                state=_infer_state(str(meta.get("state") or ""), tracked.court_name, cnr, forum),
                forum_level=forum,
                petitioners=pet,
                respondents=resp,
                party_names=party_names,
                status_bucket=_infer_status_bucket(
                    tracked.current_status,
                    decision_date=decision_dt,
                    next_hearing_on=tracked.next_hearing_on,
                ),
                current_status=_collapse(tracked.current_status) or None,
                current_stage=_collapse(tracked.current_stage) or None,
                filing_date=filing_dt,
                decision_date=decision_dt,
                next_hearing_on=tracked.next_hearing_on,
                case_year=_extract_year(
                    filing_date=filing_dt,
                    decision_date=decision_dt,
                    next_hearing_on=tracked.next_hearing_on,
                    case_number=tracked.case_number,
                    case_title=tracked.case_title,
                ),
                judge_name=_collapse(str(meta.get("judge_name") or "")) or None,
                advocates=_safe_json_strings(json.dumps(meta.get("advocates")))
                if meta.get("advocates")
                else [],
                acts=_safe_json_strings(json.dumps(meta.get("acts"))) if meta.get("acts") else [],
                workspace_matter_id=bookmark.matter_id,
                tracked_case_id=tracked.id,
                source_label="Tracked Case",
                source_url=f"/app/matters/{bookmark.matter_id}"
                if bookmark.matter_id
                else "/app/case-tracking",
            )
        )
    return results


def _collect_official_cause_lists(
    session: Session,
    *,
    context: SessionContext,
    variants: list[str],
    visible_matter_ids: set[str],
) -> list[_CandidateRecord]:
    like_clauses = [
        OfficialCauseListEntry.case_title.ilike(f"%{_escape_like(v)}%", escape="\\")
        for v in variants[:4]
        if len(v) >= 2
    ]
    if not like_clauses:
        return []
    rows = session.execute(
        select(OfficialCauseListEntry, OfficialCauseListSnapshot)
        .join(
            OfficialCauseListSnapshot,
            (OfficialCauseListSnapshot.id == OfficialCauseListEntry.snapshot_id)
            & (OfficialCauseListSnapshot.company_id == OfficialCauseListEntry.company_id),
        )
        .where(
            OfficialCauseListEntry.company_id == context.company.id,
            or_(*like_clauses),
        )
        .order_by(OfficialCauseListEntry.listing_date.desc(), OfficialCauseListEntry.id.desc())
        .limit(_MAX_CAUSE_LIST_CANDIDATES)
    ).all()
    results: list[_CandidateRecord] = []
    for entry, snap in rows:
        if entry.matter_id is not None and entry.matter_id not in visible_matter_ids:
            continue
        title = (
            _collapse(entry.case_title) or _collapse(entry.case_number) or "Listed Cause-List Case"
        )
        if not _matching_variants(
            [title, entry.case_number or "", entry.cnr_number or ""], variants
        ):
            continue
        pet, resp = split_parties_from_title(title)
        forum = _infer_forum_level(snap.court_name)
        cnr = _norm_cnr(entry.cnr_number)
        results.append(
            _CandidateRecord(
                sources=["official_cause_list"],
                primary_source="official_cause_list",
                case_title=title,
                cnr_number=cnr,
                case_number=_collapse(entry.case_number) or None,
                case_type=_collapse(entry.case_type) or None,
                court_name=_collapse(snap.court_name) or "Court not specified",
                state=_infer_state(None, snap.court_name, cnr, forum),
                forum_level=forum,
                petitioners=pet,
                respondents=resp,
                party_names=pet + resp,
                status_bucket="pending",
                current_status="Listed in Cause List",
                current_stage=f"Item {entry.item_number}" if entry.item_number else None,
                next_hearing_on=entry.listing_date,
                case_year=_extract_year(
                    explicit_year=entry.case_year,
                    next_hearing_on=entry.listing_date,
                    case_number=entry.case_number,
                    case_title=title,
                ),
                judge_name=_collapse(entry.judge_name) or None,
                workspace_matter_id=entry.matter_id,
                source_label=f"Official Cause-List ({snap.source_name})",
                source_url=snap.source_url
                if (snap.source_url or "").startswith("https://")
                else "/app/cause-list",
            )
        )
    return results


def _collect_judgments_corpus(
    session: Session,
    *,
    variants: list[str],
) -> list[_CandidateRecord]:
    is_pg = _is_postgresql_session(session)
    party_expr = _indexed_search_text(AuthorityDocument.parties_json, AuthorityDocument.title)
    matched_ids: list[str] = []
    seen_ids: set[str] = set()

    # Probe with the most specific variants first (never full-table scan on Postgres).
    probe_terms = [v for v in variants[:4] if len(v) >= (3 if is_pg else 2)]
    for term in probe_terms:
        remaining = _MAX_CORPUS_CANDIDATES - len(matched_ids)
        if remaining <= 0:
            break
        pattern = f"%{_escape_like(term)}%"
        batch_ids = list(
            session.scalars(
                select(AuthorityDocument.id)
                .where(
                    AuthorityDocument.source_access_state == "available",
                    AuthorityDocument.takedown_status == "active",
                    AuthorityDocument.sensitivity_status == "public",
                    party_expr.ilike(pattern, escape="\\"),
                )
                .limit(remaining)
            ).all()
        )
        for doc_id in batch_ids:
            if doc_id not in seen_ids:
                seen_ids.add(doc_id)
                matched_ids.append(doc_id)

    if not matched_ids:
        return []

    docs = list(
        session.scalars(
            select(AuthorityDocument)
            .options(
                defer(AuthorityDocument.document_text),
                raiseload(AuthorityDocument.chunks),
            )
            .where(AuthorityDocument.id.in_(matched_ids))
        ).all()
    )

    results: list[_CandidateRecord] = []
    for doc in docs:
        pet, resp, all_parties = _parse_authority_parties(doc.parties_json, doc.title)
        if not _matching_variants([doc.title, *all_parties], variants):
            continue
        forum = _infer_forum_level(doc.court_name, explicit_forum=doc.forum_level)
        cnr = _norm_cnr(doc.cnr_number)
        judges = _safe_json_strings(doc.judges_json)
        advocates = _safe_json_strings(doc.advocates_json)
        acts = _safe_json_strings(doc.sections_cited_json)
        results.append(
            _CandidateRecord(
                sources=["judgments_corpus"],
                primary_source="judgments_corpus",
                case_title=doc.title,
                cnr_number=cnr,
                case_number=_collapse(doc.case_number or doc.case_reference) or None,
                court_name=_collapse(doc.court_name) or "Court not specified",
                state=_infer_state(doc.jurisdiction, doc.court_name, cnr, forum),
                forum_level=forum,
                petitioners=pet,
                respondents=resp,
                party_names=all_parties,
                status_bucket="disposed",
                current_status=_collapse(doc.outcome_label) or "Judgment / Order",
                decision_date=doc.decision_date,
                case_year=_extract_year(
                    decision_date=doc.decision_date,
                    case_number=doc.case_number or doc.case_reference,
                    case_title=doc.title,
                ),
                judge_name=", ".join(judges[:3]) if judges else None,
                advocates=advocates[:10],
                acts=acts[:10],
                outcome_label=_collapse(doc.outcome_label) or None,
                authority_document_id=doc.id,
                source_label=f"CaseOps Judgments Corpus ({doc.document_type})",
                source_url=f"/app/research?doc={doc.id}",
            )
        )
    return results


def _candidate_from_snapshot(snapshot: ProviderCaseSnapshot) -> _CandidateRecord:
    meta = snapshot.metadata if isinstance(snapshot.metadata, dict) else {}
    pet = _safe_json_strings(json.dumps(meta.get("petitioners"))) if meta.get("petitioners") else []
    resp = (
        _safe_json_strings(json.dumps(meta.get("respondents"))) if meta.get("respondents") else []
    )
    forum = _infer_forum_level(
        snapshot.court_name,
        court_type=str(meta.get("court_type") or ""),
    )
    cnr = _norm_cnr(snapshot.cnr_number)
    filing_dt = _parse_iso_date(meta.get("filing_date"))
    decision_dt = _parse_iso_date(meta.get("decision_date"))
    return _CandidateRecord(
        sources=["live_ecourts"],
        primary_source="live_ecourts",
        case_title=snapshot.case_title,
        cnr_number=cnr,
        case_number=_collapse(snapshot.case_number) or None,
        case_type=_collapse(str(meta.get("case_type") or "")) or None,
        court_name=_collapse(snapshot.court_name) or "Court not specified",
        court_code=_collapse(snapshot.court_code) or None,
        state=_infer_state(str(meta.get("state") or ""), snapshot.court_name, cnr, forum),
        forum_level=forum,
        petitioners=pet,
        respondents=resp,
        party_names=list(snapshot.party_names),
        status_bucket=_infer_status_bucket(
            snapshot.current_status,
            decision_date=decision_dt,
            next_hearing_on=snapshot.next_hearing_on,
        ),
        current_status=_collapse(snapshot.current_status) or None,
        current_stage=_collapse(snapshot.current_stage) or None,
        filing_date=filing_dt,
        decision_date=decision_dt,
        next_hearing_on=snapshot.next_hearing_on,
        case_year=_extract_year(
            filing_date=filing_dt,
            decision_date=decision_dt,
            next_hearing_on=snapshot.next_hearing_on,
            case_number=snapshot.case_number,
            case_title=snapshot.case_title,
        ),
        judge_name=_collapse(str(meta.get("judge_name") or "")) or None,
        advocates=_safe_json_strings(json.dumps(meta.get("advocates")))
        if meta.get("advocates")
        else [],
        acts=_safe_json_strings(json.dumps(meta.get("acts"))) if meta.get("acts") else [],
        source_label="Live eCourts",
        source_url=None,
    )


def _matches_filters(
    record: CompanyLitigationRecord,
    payload: CompanyLitigationSearchRequest,
) -> bool:
    if payload.party_role != "all":
        if payload.party_role == "filed_against":
            if record.party_role not in {"filed_against", "both"}:
                return False
        elif payload.party_role == "filed_by":
            if record.party_role not in {"filed_by", "both"}:
                return False
        elif record.party_role != payload.party_role:
            return False

    if payload.status != "all" and record.status_bucket != payload.status:
        return False

    if payload.forum_level != "all" and record.forum_level != payload.forum_level:
        return False

    if payload.state:
        needle = _norm_token(payload.state)
        haystack = _norm_token(record.state) + " " + _norm_token(record.court_name)
        if needle not in haystack:
            return False

    if payload.court_name:
        if _norm_token(payload.court_name) not in _norm_token(record.court_name):
            return False

    if payload.case_type:
        needle = _norm_token(payload.case_type)
        haystack = _norm_token(record.case_type) + " " + _norm_token(record.case_number)
        if needle not in haystack:
            return False

    if payload.year_from is not None:
        if record.case_year is None or record.case_year < payload.year_from:
            return False

    if payload.year_to is not None:
        if record.case_year is None or record.case_year > payload.year_to:
            return False

    if payload.judge_name:
        if _norm_token(payload.judge_name) not in _norm_token(record.judge_name):
            return False

    if payload.advocate_name:
        needle = _norm_token(payload.advocate_name)
        if not any(needle in _norm_token(a) for a in record.advocates):
            return False

    if payload.act_section:
        needle = _norm_token(payload.act_section)
        haystack = (
            " ".join(_norm_token(a) for a in record.acts) + " " + _norm_token(record.case_title)
        )
        if needle not in haystack:
            return False

    return True


def _build_facets(records: list[CompanyLitigationRecord]) -> CompanyLitigationFacets:
    forum_counts: Counter[str] = Counter()
    status_counts: Counter[str] = Counter()
    role_counts: Counter[str] = Counter()
    state_counts: Counter[str] = Counter()
    court_counts: Counter[str] = Counter()
    year_counts: Counter[int] = Counter()

    for rec in records:
        forum_counts[rec.forum_level] += 1
        status_counts[rec.status_bucket] += 1
        role_counts[rec.party_role] += 1
        if rec.state:
            state_counts[rec.state] += 1
        if rec.court_name and rec.court_name != "Court not specified":
            court_counts[rec.court_name] += 1
        if rec.case_year is not None:
            year_counts[rec.case_year] += 1

    return CompanyLitigationFacets(
        by_forum=[
            CompanyLitigationFacetItem(key=k, label=_FORUM_LABELS.get(k, k), count=c)
            for k, c in forum_counts.most_common()
        ],
        by_status=[
            CompanyLitigationFacetItem(key=k, label=_STATUS_LABELS.get(k, k), count=c)
            for k, c in status_counts.most_common()
        ],
        by_party_role=[
            CompanyLitigationFacetItem(key=k, label=_ROLE_LABELS.get(k, k), count=c)
            for k, c in role_counts.most_common()
        ],
        by_state=[
            CompanyLitigationFacetItem(key=k, label=k, count=c)
            for k, c in state_counts.most_common(_MAX_FACET_BUCKETS)
        ],
        by_court=[
            CompanyLitigationFacetItem(key=k, label=k, count=c)
            for k, c in court_counts.most_common(_MAX_FACET_BUCKETS)
        ],
        by_year=[
            CompanyLitigationFacetItem(key=str(y), label=str(y), count=c)
            for y, c in sorted(year_counts.items(), key=lambda pair: pair[0], reverse=True)[
                :_MAX_FACET_BUCKETS
            ]
        ],
    )


def search_company_litigation(
    session: Session,
    *,
    context: SessionContext,
    payload: CompanyLitigationSearchRequest,
    provider: CaseTrackingProvider | None = None,
    record_audit: bool = True,
) -> CompanyLitigationSearchResponse:
    """Run unified, paginated, role-classified company litigation search across all sources."""
    variants = normalize_entity_variants(payload.company_name, payload.aliases)

    merged: dict[str, _CandidateRecord] = {}
    source_raw_counts: Counter[str] = Counter()

    def _ingest(candidate: _CandidateRecord) -> None:
        source_raw_counts[candidate.primary_source] += 1
        key = _dedupe_key(candidate)
        if key in merged:
            _merge_candidates(merged[key], candidate)
        else:
            merged[key] = candidate

    visible_matter_ids: set[str] = set()
    if payload.include_workspace:
        workspace_records, visible_matter_ids = _collect_workspace_matters(
            session, context=context, variants=variants
        )
        for rec in workspace_records:
            _ingest(rec)
        for rec in _collect_tracked_cases(
            session,
            context=context,
            variants=variants,
            visible_matter_ids=visible_matter_ids,
        ):
            _ingest(rec)
    else:
        visible_matter_ids = set(
            session.scalars(
                select(Matter.id).where(
                    Matter.company_id == context.company.id,
                    Matter.is_active.is_(True),
                    visible_matters_filter(session, context=context),
                )
            ).all()
        )

    if payload.include_official_cause_lists:
        for rec in _collect_official_cause_lists(
            session,
            context=context,
            variants=variants,
            visible_matter_ids=visible_matter_ids,
        ):
            _ingest(rec)

    if payload.include_judgments_corpus:
        for rec in _collect_judgments_corpus(session, variants=variants):
            _ingest(rec)

    (
        live_snapshots,
        live_total_hits,
        live_has_next,
        live_from_cache,
        live_status,
        live_message,
    ) = _query_live_ecourts_paged(
        session,
        context=context,
        payload=payload,
        provider=provider,
    )
    for snap in live_snapshots:
        _ingest(_candidate_from_snapshot(snap))

    all_records: list[CompanyLitigationRecord] = []
    for key, cand in merged.items():
        role, pet, resp, matched = classify_party_role(
            variants=variants,
            petitioners=cand.petitioners,
            respondents=cand.respondents,
            case_title=cand.case_title,
            party_names=cand.party_names,
        )
        record_id = hashlib.sha256(key.encode("utf-8")).hexdigest()[:24]
        all_records.append(
            CompanyLitigationRecord(
                record_id=record_id,
                sources=list(cand.sources),
                primary_source=cand.primary_source,
                case_title=cand.case_title,
                cnr_number=cand.cnr_number,
                case_number=cand.case_number,
                case_type=cand.case_type,
                court_name=cand.court_name,
                court_code=cand.court_code,
                state=cand.state,
                forum_level=cand.forum_level,
                party_role=role,
                matched_variants=matched,
                petitioners=pet,
                respondents=resp,
                status_bucket=cand.status_bucket,
                current_status=cand.current_status,
                current_stage=cand.current_stage,
                filing_date=cand.filing_date,
                decision_date=cand.decision_date,
                next_hearing_on=cand.next_hearing_on,
                case_year=cand.case_year,
                judge_name=cand.judge_name,
                advocates=cand.advocates,
                acts=cand.acts,
                outcome_label=cand.outcome_label,
                workspace_matter_id=cand.workspace_matter_id,
                workspace_matter_code=cand.workspace_matter_code,
                tracked_case_id=cand.tracked_case_id,
                authority_document_id=cand.authority_document_id,
                source_label=cand.source_label or cand.primary_source,
                source_url=cand.source_url,
            )
        )

    # Sort deterministically: tracked/workspace first, then live/pending, then newest date/year.
    def _sort_key(rec: CompanyLitigationRecord) -> tuple[int, int, int, str]:
        has_workspace = 0 if rec.workspace_matter_id else 1
        status_rank = (
            0 if rec.status_bucket == "pending" else (1 if rec.status_bucket == "disposed" else 2)
        )
        best_date = rec.next_hearing_on or rec.decision_date or rec.filing_date
        date_ordinal = -(best_date.toordinal() if best_date else (rec.case_year or 0) * 366)
        return (has_workspace, status_rank, date_ordinal, rec.case_title.casefold())

    filtered = [rec for rec in all_records if _matches_filters(rec, payload)]
    filtered.sort(key=_sort_key)

    facets = _build_facets(all_records)

    # Pagination: when live eCourts has additional pages beyond page 1, keep live page rows visible.
    if payload.page == 1:
        start = 0
        page_rows = filtered[start : start + payload.page_size]
    else:
        # On page > 1, live_ecourts rows were already fetched specifically for `payload.page`.
        live_rows = [r for r in filtered if "live_ecourts" in r.sources]
        local_only_rows = [r for r in filtered if "live_ecourts" not in r.sources]
        local_offset = (payload.page - 1) * payload.page_size
        local_slice = local_only_rows[local_offset : local_offset + payload.page_size]
        combined_page = live_rows + local_slice
        page_rows = combined_page[: payload.page_size]

    local_total_pages = max(1, math.ceil(len(filtered) / payload.page_size))
    live_total_pages = (
        max(1, math.ceil(live_total_hits / min(50, max(payload.page_size, 25))))
        if live_total_hits > 0
        else 1
    )
    total_pages = max(local_total_pages, live_total_pages)
    has_next_page = (payload.page < local_total_pages) or live_has_next

    summary = CompanyLitigationSummary(
        total_records_returned=len(page_rows),
        total_filtered_records=len(filtered),
        live_ecourts_total_hits=live_total_hits,
        live_ecourts_has_next_page=live_has_next,
        live_ecourts_served_from_cache=live_from_cache,
        live_ecourts_status=live_status,
        live_ecourts_message=live_message,
        filed_against_count=sum(
            1 for r in all_records if r.party_role in {"filed_against", "both"}
        ),
        filed_by_count=sum(1 for r in all_records if r.party_role in {"filed_by", "both"}),
        both_roles_count=sum(1 for r in all_records if r.party_role == "both"),
        mentioned_count=sum(1 for r in all_records if r.party_role == "mentioned"),
        pending_count=sum(1 for r in all_records if r.status_bucket == "pending"),
        disposed_count=sum(1 for r in all_records if r.status_bucket == "disposed"),
        workspace_tracked_count=sum(
            1 for r in all_records if r.workspace_matter_id or r.tracked_case_id
        ),
        source_counts=dict(source_raw_counts),
    )

    if record_audit:
        record_from_context(
            session,
            context=context,
            action="case_tracking.company_litigation_searched",
            target_type="company_litigation_search",
            target_id=hashlib.sha256(
                normalize_search_text(payload.company_name).encode("utf-8")
            ).hexdigest()[:24],
            metadata={
                "party_role": payload.party_role,
                "status": payload.status,
                "forum_level": payload.forum_level,
                "page": payload.page,
                "page_size": payload.page_size,
                "filtered_count": len(filtered),
                "live_ecourts_status": live_status,
                "live_ecourts_total_hits": live_total_hits,
            },
        )
        session.commit()

    return CompanyLitigationSearchResponse(
        company_name=payload.company_name,
        searched_variants=variants,
        page=payload.page,
        page_size=payload.page_size,
        total_pages=total_pages,
        has_next_page=has_next_page,
        summary=summary,
        facets=facets,
        results=page_rows,
        generated_at=datetime.now(UTC),
    )


def _csv_safe(value: object) -> str:
    text = str(value or "").replace("\r\n", " ").replace("\n", " ").replace("\r", " ")
    if text and text[0] in ("=", "+", "-", "@", "\t"):
        return f"'{text}"
    return text


def export_company_litigation_csv(
    session: Session,
    *,
    context: SessionContext,
    payload: CompanyLitigationSearchRequest,
    provider: CaseTrackingProvider | None = None,
) -> tuple[bytes, str]:
    """Export filtered company litigation results as formula-safe UTF-8 CSV."""
    export_payload = payload.model_copy(update={"page": 1, "page_size": 50})
    response = search_company_litigation(
        session,
        context=context,
        payload=export_payload,
        provider=provider,
        record_audit=True,
    )

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "Company Query",
            "Party Role",
            "Status",
            "Forum",
            "State",
            "Court",
            "CNR Number",
            "Case Number",
            "Case Type",
            "Case Title",
            "Petitioners",
            "Respondents",
            "Filing Date",
            "Decision Date",
            "Next Hearing",
            "Case Year",
            "Judge",
            "Advocates",
            "Acts / Sections",
            "Outcome",
            "Workspace Matter",
            "Sources",
        ]
    )
    for row in response.results:
        writer.writerow(
            [
                _csv_safe(response.company_name),
                _csv_safe(_ROLE_LABELS.get(row.party_role, row.party_role)),
                _csv_safe(
                    row.current_status or _STATUS_LABELS.get(row.status_bucket, row.status_bucket)
                ),
                _csv_safe(_FORUM_LABELS.get(row.forum_level, row.forum_level)),
                _csv_safe(row.state or ""),
                _csv_safe(row.court_name),
                _csv_safe(row.cnr_number or ""),
                _csv_safe(row.case_number or ""),
                _csv_safe(row.case_type or ""),
                _csv_safe(row.case_title),
                _csv_safe("; ".join(row.petitioners)),
                _csv_safe("; ".join(row.respondents)),
                _csv_safe(row.filing_date.isoformat() if row.filing_date else ""),
                _csv_safe(row.decision_date.isoformat() if row.decision_date else ""),
                _csv_safe(row.next_hearing_on.isoformat() if row.next_hearing_on else ""),
                _csv_safe(row.case_year or ""),
                _csv_safe(row.judge_name or ""),
                _csv_safe("; ".join(row.advocates)),
                _csv_safe("; ".join(row.acts)),
                _csv_safe(row.outcome_label or ""),
                _csv_safe(row.workspace_matter_code or ""),
                _csv_safe(", ".join(row.sources)),
            ]
        )

    slug = re.sub(r"[^a-z0-9]+", "-", payload.company_name.casefold()).strip("-")[:48] or "company"
    filename = f"caseops-litigation-{slug}.csv"
    return buffer.getvalue().encode("utf-8"), filename
