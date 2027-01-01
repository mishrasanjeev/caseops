"""Official Indian court cause-list sync, versioned snapshots, matching, and overrides (ENH-004).

Design guarantees:
- Fetches or ingests official cause lists by exact court + date + list_type (never by judge alone,
  so bench transfers never drop a matter).
- Retains every prior version in ``official_cause_list_snapshots`` while marking the latest
  revision ``is_latest = True``.
- Strict matching hierarchy:
  1. Same court + exact CNR -> ``matched``.
  2. Exact court + case type + case number + year matching ONE unique visible Matter -> ``matched``.
  3. Multiple candidates or conflicting parties -> ``needs_review`` (never silently overwrites).
  4. Unmatched -> ``no_match``.
- Never bypasses official court CAPTCHAs: when a portal requires interactive CAPTCHA verification,
  returns ``connector_status = "manual_step_required"`` alongside the official court URL so users
  can open the official portal or ingest structured entries manually.
- Manual overrides store original court-published values in ``manual_override_json`` alongside the
  edited values and record an audit trail.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, date, datetime
from urllib.parse import urlparse

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    Matter,
    MatterHearing,
    MatterHearingStatus,
    OfficialCauseListEntry,
    OfficialCauseListSnapshot,
    WorkspaceAlertPartyAlias,
    WorkspaceAlertState,
)
from caseops_api.schemas.cause_lists import (
    CauseListWatchlistItemRecord,
    CauseListWatchlistResponse,
    CauseListWatchlistUpdateRequest,
    OfficialCauseListEntryOverrideRequest,
    OfficialCauseListEntryRecord,
    OfficialCauseListIngestRequest,
    OfficialCauseListSnapshotListResponse,
    OfficialCauseListSnapshotRecord,
    OfficialCauseListSyncRequest,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.session_context import SessionContext

_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
CAUSELIST_WATCHLIST_RULE_KIND = "causelist_watchlist"

# Official Indian court cause-list portals and access posture (never bypasses CAPTCHA).
_OFFICIAL_PORTAL_CATALOG: tuple[dict[str, str | bool], ...] = (
    {
        "needle": "supreme court",
        "source_name": "Supreme Court of India — Official Cause List",
        "source_url": "https://www.sci.gov.in/cause-list/",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "Supreme Court of India publishes daily, supplementary, and revised cause lists at "
            "sci.gov.in/cause-list/ (live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "delhi high court",
        "source_name": "High Court of Delhi — Official Cause List",
        "source_url": "https://delhihighcourt.nic.in/web/cause-lists/cause-list",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "High Court of Delhi publishes daily and supplementary PDF cause lists at "
            "delhihighcourt.nic.in/web/cause-lists/cause-list "
            "(live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "bombay high court",
        "source_name": "High Court of Bombay — Official Cause List",
        "source_url": "https://www.bombayhighcourt.nic.in/causelist.php",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "High Court of Bombay publishes bench cause lists at "
            "bombayhighcourt.nic.in/causelist.php (live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "telangana high court",
        "source_name": "High Court for the State of Telangana — Official Cause List",
        "source_url": "https://causelist.tshc.gov.in/live-status",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "Telangana High Court publishes daily live cause lists at "
            "causelist.tshc.gov.in/live-status (live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "karnataka high court",
        "source_name": "High Court of Karnataka — Official Cause List",
        "source_url": "https://judiciary.karnataka.gov.in/entire_causelist.php",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "Karnataka High Court publishes daily PDF cause lists at judiciary.karnataka.gov.in "
            "(live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "orissa high court",
        "source_name": "High Court of Orissa — Official Cause List",
        "source_url": "https://www.orissahighcourt.nic.in/cause-list/",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "Orissa High Court publishes public PDF cause lists at "
            "orissahighcourt.nic.in/cause-list/ (live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "allahabad high court",
        "source_name": "High Court of Judicature at Allahabad — Official Cause List",
        "source_url": "https://www.allahabadhighcourt.in/causelist/indexA.html",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "Allahabad High Court Principal Seat publishes public PDF cause lists at "
            "allahabadhighcourt.in/causelist/indexA.html (live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "high court",
        "source_name": "High Court Services (eCourts) — Official Cause List",
        "source_url": "https://hcservices.ecourts.gov.in/hcservices/main.php",
        "requires_captcha": True,
        "automated_status": "manual_step_required",
        "detail": (
            "The eCourts High Court Services cause-list flow includes a CAPTCHA. CaseOps does not "
            "bypass CAPTCHAs — open the official portal or ingest official cause-list entries."
        ),
    },
    {
        "needle": "nclat",
        "source_name": "National Company Law Appellate Tribunal — Official Cause List",
        "source_url": "https://nclat.nic.in/daily-cause-list",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "NCLAT publishes daily and supplementary cause lists at nclat.nic.in/daily-cause-list "
            "(live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "nclt",
        "source_name": "National Company Law Tribunal — Official Cause List",
        "source_url": "https://nclt.gov.in/all-cause-list",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "NCLT publishes bench-wise daily cause lists at nclt.gov.in/all-cause-list "
            "(live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "green tribunal",
        "source_name": "National Green Tribunal — Official Cause List",
        "source_url": "https://www.greentribunal.gov.in/principal-court-II-cause-list",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "NGT publishes Principal and Zonal Bench cause-list PDFs on greentribunal.gov.in "
            "(live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "tdsat",
        "source_name": "Telecom Disputes Settlement and Appellate Tribunal — Official Cause List",
        "source_url": "https://tdsat.gov.in/Delhi/services/causelistent.php?chek=1234",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "TDSAT publishes daily PDF cause lists on tdsat.gov.in "
            "(live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "cestat",
        "source_name": "Customs, Excise and Service Tax Appellate Tribunal — Official Cause List",
        "source_url": "https://cestat.gov.in/viewcauselist",
        "requires_captcha": False,
        "automated_status": "manual_step_required",
        "detail": (
            "CESTAT publishes bench cause lists at cestat.gov.in/viewcauselist "
            "(live public feed auto-sync supported)."
        ),
    },
    {
        "needle": "district",
        "source_name": "eCourts District & Taluka Services — Official Cause List",
        "source_url": "https://services.ecourts.gov.in/ecourtindia_v6/?p=cause_list/index",
        "requires_captcha": True,
        "automated_status": "manual_step_required",
        "detail": (
            "District & Taluka eCourts cause-list lookup requires interactive CAPTCHA checks. "
            "CaseOps never bypasses CAPTCHAs — open the official link or ingest official entries."
        ),
    },
)


def _now() -> datetime:
    return datetime.now(UTC)


def _norm_court(value: str | None) -> str:
    return " ".join((value or "").strip().lower().split())


def _norm_token(value: str | None) -> str:
    return _NON_ALNUM_RE.sub("", (value or "").strip().lower())


def _validate_https_url(url: str | None) -> str | None:
    if not url:
        return None
    cleaned = url.strip()
    if not cleaned:
        return None
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() != "https" or not parsed.hostname or "." not in parsed.hostname:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Official cause-list source URL must be a valid https:// URL.",
        )
    return cleaned


def _lookup_official_portal(court_name: str) -> dict[str, str | bool]:
    folded = _norm_court(court_name)
    for row in _OFFICIAL_PORTAL_CATALOG:
        if str(row["needle"]) in folded:
            return row
    return {
        "needle": "default",
        "source_name": "eCourts Services — Official Cause List",
        "source_url": "https://services.ecourts.gov.in/ecourtindia_v6/?p=cause_list/index",
        "requires_captcha": True,
        "automated_status": "manual_step_required",
        "detail": (
            "Automated cause-list sync is not available for this court without interactive portal "
            "verification. Open the official eCourts portal or ingest structured entries."
        ),
    }


def _parse_override_blob(
    raw: str | None,
) -> tuple[list[str], dict[str, str | None], dict[str, str | None]]:
    if not raw:
        return [], {}, {}
    try:
        parsed = json.loads(raw)
    except Exception:
        return [], {}, {}
    if not isinstance(parsed, dict):
        return [], {}, {}
    fields = [str(f) for f in parsed.get("overridden_fields", []) if isinstance(f, str)]
    original = parsed.get("original") if isinstance(parsed.get("original"), dict) else {}
    overrides = parsed.get("overrides") if isinstance(parsed.get("overrides"), dict) else {}
    return fields, original, overrides


def _serialize_entry(entry: OfficialCauseListEntry) -> OfficialCauseListEntryRecord:
    fields, original, overrides = _parse_override_blob(entry.manual_override_json)
    return OfficialCauseListEntryRecord(
        id=entry.id,
        snapshot_id=entry.snapshot_id,
        matter_id=entry.matter_id,
        hearing_id=entry.hearing_id,
        listing_date=entry.listing_date,
        cnr_number=entry.cnr_number,
        case_type=entry.case_type,
        case_number=entry.case_number,
        case_year=entry.case_year,
        case_title=entry.case_title,
        item_number=overrides.get("item_number", entry.item_number),
        court_number=overrides.get("court_number", entry.court_number),
        judge_name=overrides.get("judge_name", entry.judge_name),
        match_status=entry.match_status,
        match_reason=entry.match_reason,
        manual_override_fields=fields,
        original_values=original,
        updated_at=entry.updated_at
        if entry.updated_at.tzinfo
        else entry.updated_at.replace(tzinfo=UTC),
    )


def _serialize_snapshot(
    snapshot: OfficialCauseListSnapshot,
    entries: list[OfficialCauseListEntry],
) -> OfficialCauseListSnapshotRecord:
    matched = sum(1 for e in entries if e.match_status == "matched")
    needs_review = sum(1 for e in entries if e.match_status == "needs_review")
    no_match = sum(1 for e in entries if e.match_status == "no_match")
    return OfficialCauseListSnapshotRecord(
        id=snapshot.id,
        court_name=snapshot.court_name,
        bench_name=snapshot.bench_name,
        listing_date=snapshot.listing_date,
        list_type=snapshot.list_type,
        version_number=snapshot.version_number,
        is_latest=snapshot.is_latest,
        source_name=snapshot.source_name,
        source_url=snapshot.source_url,
        source_title=snapshot.source_title,
        published_at=snapshot.published_at,
        retrieved_at=snapshot.retrieved_at,
        connector_status=snapshot.connector_status,
        status_detail=snapshot.status_detail,
        matched_count=matched,
        needs_review_count=needs_review,
        no_match_count=no_match,
        entries=[_serialize_entry(e) for e in entries],
    )


_GENERIC_COURT_STOPWORDS: frozenset[str] = frozenset(
    {
        "high",
        "court",
        "courts",
        "district",
        "sessions",
        "session",
        "bench",
        "principal",
        "seat",
        "judicature",
        "of",
        "at",
        "the",
        "and",
        "for",
        "state",
        "tribunal",
        "india",
        "national",
        "company",
        "law",
        "appellate",
        "civil",
        "criminal",
        "honble",
    }
)

_GENERIC_PORTAL_URLS: frozenset[str] = frozenset(
    {
        str(row["source_url"]).rstrip("/").lower()
        for row in _OFFICIAL_PORTAL_CATALOG
        if row.get("source_url")
    }
    | {
        "https://services.ecourts.gov.in/ecourtindia_v6/?p=cause_list/index",
        "https://services.ecourts.gov.in",
        "https://delhihighcourt.nic.in",
        "https://delhihighcourt.nic.in/web/cause-lists",
        "https://bombayhighcourt.nic.in/causelist.php",
        "https://hcservices.ecourts.gov.in/hcservices/main.php",
        "https://www.sci.gov.in/cause-list",
        "https://nclt.gov.in/all-couse-list",
        "https://nclat.nic.in",
    }
)


def is_generic_court_portal_url(url: str | None) -> bool:
    """Return True when a URL is only a generic court portal landing page, not a specific record."""
    if not url:
        return False
    cleaned = url.strip().rstrip("/").lower()
    if not cleaned:
        return False
    if cleaned in _GENERIC_PORTAL_URLS:
        return True
    parsed = urlparse(cleaned)
    path_only = (parsed.path or "").rstrip("/")
    if not path_only and not parsed.query:
        return True
    return False


def _courts_compatible(matter_court: str | None, snapshot_court: str) -> bool:
    """Ensure matters only match snapshots from the same court (never High+Court overlap)."""
    m_norm = _norm_court(matter_court)
    s_norm = _norm_court(snapshot_court)
    if not m_norm or not s_norm:
        return False
    if m_norm == s_norm or m_norm in s_norm or s_norm in m_norm:
        return True
    m_tokens = {
        w
        for w in re.findall(r"[a-z0-9]+", m_norm)
        if len(w) > 2 and w not in _GENERIC_COURT_STOPWORDS
    }
    s_tokens = {
        w
        for w in re.findall(r"[a-z0-9]+", s_norm)
        if len(w) > 2 and w not in _GENERIC_COURT_STOPWORDS
    }
    if not m_tokens or not s_tokens:
        return False
    return bool(m_tokens & s_tokens)


def _format_court_number_label(court_number: str) -> str:
    cleaned = court_number.strip()
    if cleaned.lower().startswith("court"):
        return cleaned
    return f"Court {cleaned}"


def _sync_official_values_to_matter_and_hearing(
    session: Session,
    *,
    matter: Matter,
    hearing: MatterHearing | None,
    listing_date: date,
    item_number: str | None,
    court_number: str | None,
    judge_name: str | None,
) -> None:
    """Backfill verified official item/court/judge values onto Matter & MatterHearing (BUG-02)."""
    if hearing is not None:
        if item_number:
            hearing.item_number = item_number[:80]
        if court_number:
            hearing.court_number = court_number[:120]
        if judge_name and not hearing.judge_name:
            hearing.judge_name = judge_name[:255]
        session.add(hearing)

    # Update Matter summary fields when this listing matches its next hearing or fields are empty.
    is_current_hearing = matter.next_hearing_on is None or matter.next_hearing_on == listing_date
    matter_dirty = False
    if item_number and (is_current_hearing or not matter.item_number):
        matter.item_number = item_number[:64]
        matter_dirty = True
    if court_number and (is_current_hearing or not matter.court_forum_number):
        matter.court_forum_number = court_number[:64]
        matter_dirty = True
    if judge_name and not matter.judge_name:
        matter.judge_name = judge_name[:255]
        matter_dirty = True
    if matter_dirty:
        session.add(matter)


def _extract_case_components(raw: str | None) -> tuple[str, list[str]]:
    """Extract normalized alpha case-type prefix and numeric tokens from a case number."""
    text = (raw or "").strip()
    if not text:
        return "", []
    numbers = [tok.lstrip("0") or "0" for tok in re.findall(r"\d+", text)]
    prefix_match = re.match(
        r"^\s*([A-Za-z][A-Za-z0-9()./\s-]{0,24}?)(?=\s*(?:no\.?|#)?\s*\d)",
        text,
        flags=re.IGNORECASE,
    )
    prefix = _norm_token(prefix_match.group(1)) if prefix_match else ""
    if prefix.endswith("no") and len(prefix) > 2:
        prefix = prefix[:-2]
    return prefix, numbers


def _case_number_matches(
    matter: Matter,
    *,
    case_type: str | None,
    case_number: str | None,
    case_year: int | None,
) -> bool:
    m_num = _norm_token(matter.case_number)
    if not m_num:
        return False
    e_num = _norm_token(case_number)
    e_type = _norm_token(case_type)
    e_year = str(case_year) if case_year else ""
    if e_num and e_num == m_num:
        return True
    if e_type and e_num and e_year and f"{e_type}{e_num}{e_year}" == m_num:
        return True

    m_type, m_digits = _extract_case_components(matter.case_number)
    e_digits = [tok.lstrip("0") or "0" for tok in re.findall(r"\d+", case_number or "")]
    if not m_digits or not e_digits:
        return False
    # If both carry a case-type prefix, they must agree (prevents WP(C) matching CS(COMM)).
    if e_type and m_type and e_type != m_type:
        return False

    # Match exact numeric case-number token + year token (never raw substring like '12' in '412').
    target_num = e_digits[0]
    if e_year:
        if e_year not in m_digits:
            return False
        m_non_year = [d for d in m_digits if d != e_year]
        return target_num in m_non_year
    return len(e_digits) >= 2 and e_digits == m_digits[: len(e_digits)]


def _match_entry_to_matter(
    *,
    visible_matters: list[Matter],
    snapshot_court: str,
    cnr_number: str | None,
    case_type: str | None,
    case_number: str | None,
    case_year: int | None,
    case_title: str | None,
) -> tuple[Matter | None, str, str]:
    """Apply strict ENH-004 matching rules (CNR first, then unique court+type+number+year)."""
    norm_cnr = _norm_token(cnr_number)
    if norm_cnr:
        cnr_hits = [
            m
            for m in visible_matters
            if _norm_token(m.cnr_number) == norm_cnr
            and _courts_compatible(m.court_name, snapshot_court)
        ]
        # A 16-character Indian CNR uniquely identifies a case across India.
        # When eCourtsIndia omits court_name and falls back to its generic label
        # ("District & Taluka Court (eCourtsIndia)"), never reject an exact CNR hit.
        if not cnr_hits and len(norm_cnr) == 16:
            generic_snapshot_court = (
                not (snapshot_court or "").strip()
                or "ecourtsindia" in (snapshot_court or "").lower()
            )
            if generic_snapshot_court:
                cnr_hits = [m for m in visible_matters if _norm_token(m.cnr_number) == norm_cnr]
        if len(cnr_hits) == 1:
            return cnr_hits[0], "matched", f"Exact CNR match ({cnr_number}) on {snapshot_court}"
        if len(cnr_hits) > 1:
            return (
                None,
                "needs_review",
                f"Multiple workspace matters share CNR {cnr_number}; manual review required.",
            )

    if case_number:
        num_hits = [
            m
            for m in visible_matters
            if _courts_compatible(m.court_name, snapshot_court)
            and _case_number_matches(
                m,
                case_type=case_type,
                case_number=case_number,
                case_year=case_year,
            )
        ]
        if len(num_hits) == 1:
            candidate = num_hits[0]
            # Confirm title/party alignment if both carry substantial party words.
            if case_title and candidate.title:
                e_words = {w for w in _norm_court(case_title).split() if len(w) >= 4}
                m_text = (
                    f"{candidate.title} {candidate.client_name or ''} "
                    f"{candidate.opposing_party or ''}"
                )
                m_words = {w for w in _norm_court(m_text).split() if len(w) >= 4}
                if e_words and m_words and not (e_words & m_words):
                    return (
                        None,
                        "needs_review",
                        (
                            f"Case number matched {candidate.matter_code}, but party/title "
                            f"('{case_title}') differs — review before applying."
                        ),
                    )
            return (
                candidate,
                "matched",
                f"Unique court + case number match ({candidate.matter_code})",
            )
        if len(num_hits) > 1:
            codes = ", ".join(m.matter_code for m in num_hits[:4])
            return (
                None,
                "needs_review",
                (
                    f"Ambiguous match across {len(num_hits)} matters ({codes}); "
                    "manual review required."
                ),
            )

    return None, "no_match", "Official entry did not uniquely match an active workspace matter."


def _emit_cause_list_alert(
    session: Session,
    *,
    company_id: str,
    matter: Matter,
    snapshot: OfficialCauseListSnapshot,
    entry: OfficialCauseListEntry,
    explicit_source_url: str | None = None,
) -> None:
    alert_key = (
        f"cause_list:{matter.id}:{snapshot.listing_date.isoformat()}:"
        f"{snapshot.list_type}:v{snapshot.version_number}:{entry.item_number or 'na'}"
    )[:240]
    existing = session.scalar(
        select(WorkspaceAlertState).where(
            WorkspaceAlertState.company_id == company_id,
            WorkspaceAlertState.alert_key == alert_key,
        )
    )
    if existing is not None:
        return
    parts = []
    if entry.item_number:
        parts.append(f"Item {entry.item_number}")
    if entry.court_number:
        parts.append(_format_court_number_label(entry.court_number))
    if entry.judge_name:
        parts.append(entry.judge_name)
    detail = " · ".join(parts) if parts else "Official listing updated"
    # BUG-03 (2026-12-23): Never attach a generic court homepage (like Delhi HC landing
    # page) as an alert's direct Source link; only attach a specific cause-list record URL.
    direct_source_url = (
        explicit_source_url
        if explicit_source_url and not is_generic_court_portal_url(explicit_source_url)
        else (
            snapshot.source_url
            if snapshot.source_url and not is_generic_court_portal_url(snapshot.source_url)
            else None
        )
    )
    session.add(
        WorkspaceAlertState(
            company_id=company_id,
            alert_key=alert_key,
            event_type="cause_list_update",
            matter_id=matter.id,
            title=(
                f"Cause list ({snapshot.list_type} v{snapshot.version_number}): "
                f"{matter.matter_code}"
            ),
            summary=f"{snapshot.court_name} ({snapshot.listing_date.isoformat()}): {detail}",
            matched_party=matter.client_name or matter.opposing_party,
            match_confidence="confirmed",
            match_reason=entry.match_reason,
            court_name=snapshot.court_name,
            case_number=entry.case_number or matter.case_number,
            cnr_number=entry.cnr_number or matter.cnr_number,
            source_name=snapshot.source_name[:120],
            source_url=direct_source_url,
            event_date=snapshot.listing_date,
            last_checked_at=snapshot.retrieved_at,
        )
    )


def _create_versioned_snapshot(
    session: Session,
    *,
    context: SessionContext,
    court_name: str,
    bench_name: str | None,
    listing_date: date,
    list_type: str,
    source_name: str,
    source_url: str | None,
    source_title: str | None,
    published_at: datetime | None,
    connector_status: str,
    status_detail: str | None,
) -> OfficialCauseListSnapshot:
    norm_court = _norm_court(court_name)
    prior_snapshots = list(
        session.scalars(
            select(OfficialCauseListSnapshot).where(
                OfficialCauseListSnapshot.company_id == context.company.id,
                OfficialCauseListSnapshot.normalized_court_name == norm_court,
                OfficialCauseListSnapshot.listing_date == listing_date,
                OfficialCauseListSnapshot.list_type == list_type,
            )
        ).all()
    )
    max_version = 0
    for old in prior_snapshots:
        max_version = max(max_version, int(old.version_number or 0))
        if old.is_latest:
            old.is_latest = False
            session.add(old)
    snapshot = OfficialCauseListSnapshot(
        company_id=context.company.id,
        court_name=court_name.strip(),
        normalized_court_name=norm_court,
        bench_name=bench_name.strip() if bench_name else None,
        listing_date=listing_date,
        list_type=list_type,
        version_number=max_version + 1,
        is_latest=True,
        source_name=source_name.strip()[:160],
        source_url=source_url,
        source_title=source_title.strip()[:300] if source_title else None,
        published_at=published_at,
        retrieved_at=_now(),
        connector_status=connector_status,
        status_detail=status_detail,
    )
    session.add(snapshot)
    session.flush()
    return snapshot


def sync_official_cause_list(
    session: Session,
    *,
    context: SessionContext,
    payload: OfficialCauseListSyncRequest,
) -> OfficialCauseListSnapshotRecord:
    """Check official cause-list connector posture for a court + date (never bypasses CAPTCHA)."""
    portal = _lookup_official_portal(payload.court_name)
    default_title = (
        f"{payload.court_name.strip()} — {payload.list_type.title()} Cause List "
        f"({payload.listing_date.isoformat()})"
    )
    snapshot = _create_versioned_snapshot(
        session,
        context=context,
        court_name=payload.court_name,
        bench_name=payload.bench_name,
        listing_date=payload.listing_date,
        list_type=payload.list_type,
        source_name=str(portal["source_name"]),
        source_url=str(portal["source_url"]),
        source_title=default_title,
        published_at=None,
        connector_status=str(portal["automated_status"]),
        status_detail=str(portal["detail"]),
    )
    record_from_context(
        session,
        context,
        action="official_cause_list.sync_checked",
        target_type="official_cause_list_snapshot",
        target_id=snapshot.id,
        metadata={
            "court_name": snapshot.court_name,
            "listing_date": snapshot.listing_date.isoformat(),
            "list_type": snapshot.list_type,
            "version_number": snapshot.version_number,
            "connector_status": snapshot.connector_status,
        },
    )
    session.commit()
    return _serialize_snapshot(snapshot, [])


def ingest_official_cause_list(
    session: Session,
    *,
    context: SessionContext,
    payload: OfficialCauseListIngestRequest,
) -> OfficialCauseListSnapshotRecord:
    """Ingest official cause list, preserve version history, and match visible matters."""
    source_url = _validate_https_url(payload.source_url)
    portal = _lookup_official_portal(payload.court_name)
    resolved_url = source_url or str(portal["source_url"])

    visible_matters = list(
        session.scalars(
            select(Matter).where(
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                visible_matters_filter(session, context=context),
            )
        ).all()
    )
    visible_ids = [m.id for m in visible_matters]
    hearing_by_matter_id: dict[str, MatterHearing] = {}
    if visible_ids:
        hearings = list(
            session.scalars(
                select(MatterHearing).where(
                    MatterHearing.company_id == context.company.id,
                    MatterHearing.matter_id.in_(visible_ids),
                    MatterHearing.hearing_on == payload.listing_date,
                    MatterHearing.status != MatterHearingStatus.CANCELLED.value,
                )
            ).all()
        )
        for h in hearings:
            hearing_by_matter_id.setdefault(h.matter_id, h)

    default_title = (
        f"{payload.court_name.strip()} — {payload.list_type.title()} Cause List "
        f"({payload.listing_date.isoformat()})"
    )
    snapshot = _create_versioned_snapshot(
        session,
        context=context,
        court_name=payload.court_name,
        bench_name=payload.bench_name,
        listing_date=payload.listing_date,
        list_type=payload.list_type,
        source_name=payload.source_name,
        source_url=resolved_url,
        source_title=payload.source_title or default_title,
        published_at=payload.published_at,
        connector_status="matched" if payload.entries else "no_match",
        status_detail=f"Ingested {len(payload.entries)} official cause-list item(s).",
    )

    watchlist_terms = _load_watchlist_terms(session, company_id=context.company.id)
    entries: list[OfficialCauseListEntry] = []
    for raw in payload.entries:
        matched_matter, match_status, match_reason = _match_entry_to_matter(
            visible_matters=visible_matters,
            snapshot_court=snapshot.court_name,
            cnr_number=raw.cnr_number,
            case_type=raw.case_type,
            case_number=raw.case_number,
            case_year=raw.case_year,
            case_title=raw.case_title,
        )
        if matched_matter is None and match_status == "no_match" and watchlist_terms:
            hit = _match_watchlist_term(raw.case_title, raw.judge_name, watchlist_terms)
            if hit is not None:
                match_status = "needs_review"
                match_reason = f"Watchlist match ('{hit}') — confirm & link to a Matter."
        matched_hearing = (
            hearing_by_matter_id.get(matched_matter.id) if matched_matter is not None else None
        )
        entry = OfficialCauseListEntry(
            company_id=context.company.id,
            snapshot_id=snapshot.id,
            matter_id=matched_matter.id if matched_matter is not None else None,
            hearing_id=matched_hearing.id if matched_hearing is not None else None,
            listing_date=payload.listing_date,
            cnr_number=raw.cnr_number.strip() if raw.cnr_number else None,
            case_type=raw.case_type.strip() if raw.case_type else None,
            case_number=raw.case_number.strip() if raw.case_number else None,
            case_year=raw.case_year,
            case_title=raw.case_title.strip() if raw.case_title else None,
            item_number=raw.item_number.strip() if raw.item_number else None,
            court_number=raw.court_number.strip() if raw.court_number else None,
            judge_name=raw.judge_name.strip() if raw.judge_name else None,
            match_status=match_status,
            match_reason=match_reason[:400],
        )
        session.add(entry)
        session.flush()
        entries.append(entry)
        if matched_matter is not None and match_status == "matched":
            _sync_official_values_to_matter_and_hearing(
                session,
                matter=matched_matter,
                hearing=matched_hearing,
                listing_date=payload.listing_date,
                item_number=entry.item_number,
                court_number=entry.court_number,
                judge_name=entry.judge_name,
            )
            _emit_cause_list_alert(
                session,
                company_id=context.company.id,
                matter=matched_matter,
                snapshot=snapshot,
                entry=entry,
                explicit_source_url=source_url,
            )

    matched_cnt = sum(1 for e in entries if e.match_status == "matched")
    review_cnt = sum(1 for e in entries if e.match_status == "needs_review")
    if entries and matched_cnt == 0 and review_cnt > 0:
        snapshot.connector_status = "needs_review"
    elif entries and matched_cnt == 0:
        snapshot.connector_status = "no_match"
    else:
        snapshot.connector_status = "matched" if matched_cnt > 0 else "no_match"
    session.add(snapshot)

    from caseops_api.core.settings import get_settings
    from caseops_api.services.cause_list_notifications import (
        CauseListNotificationSummary,
        dispatch_queued_cause_list_intents,
        enqueue_instant_cause_list_notifications,
        enqueue_watchlist_hit_notifications,
    )

    notify_summary = CauseListNotificationSummary()
    should_notify = bool(
        get_settings().cause_list_instant_notify_enabled
        and (matched_cnt > 0 or review_cnt > 0 or (snapshot.version_number > 1 and entries))
    )
    if should_notify:
        try:
            with session.begin_nested():
                notify_summary = enqueue_instant_cause_list_notifications(
                    session,
                    context=context,
                    snapshot=snapshot,
                    entries=entries,
                    notify_portal_clients=False,
                )
                if review_cnt > 0:
                    wl_summary = enqueue_watchlist_hit_notifications(
                        session,
                        context=context,
                        snapshot=snapshot,
                        entries=entries,
                    )
                    _merge_notification_summaries(notify_summary, wl_summary)
        except Exception:
            notify_summary = CauseListNotificationSummary()

    record_from_context(
        session,
        context,
        action="official_cause_list.ingested",
        target_type="official_cause_list_snapshot",
        target_id=snapshot.id,
        metadata={
            "court_name": snapshot.court_name,
            "listing_date": snapshot.listing_date.isoformat(),
            "list_type": snapshot.list_type,
            "version_number": snapshot.version_number,
            "entry_count": len(entries),
            "matched_count": matched_cnt,
            "needs_review_count": review_cnt,
            "changes_detected": notify_summary.changes_detected,
            "intents_enqueued": notify_summary.intents_enqueued,
        },
    )
    session.commit()
    if notify_summary.queued_intent_ids:
        dispatch_queued_cause_list_intents(
            company_id=context.company.id,
            summary=notify_summary,
            session=session,
        )
    return _serialize_snapshot(snapshot, entries)


def override_official_cause_list_entry(
    session: Session,
    *,
    context: SessionContext,
    entry_id: str,
    payload: OfficialCauseListEntryOverrideRequest,
) -> OfficialCauseListEntryRecord:
    """Manually override parsed official cause-list fields while retaining original court values."""
    entry = session.scalar(
        select(OfficialCauseListEntry).where(
            OfficialCauseListEntry.id == entry_id,
            OfficialCauseListEntry.company_id == context.company.id,
        )
    )
    if entry is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Official cause-list entry not found.",
        )

    existing_linked_matter: Matter | None = None
    if entry.matter_id:
        existing_linked_matter = session.scalar(
            select(Matter).where(
                Matter.id == entry.matter_id,
                Matter.company_id == context.company.id,
                visible_matters_filter(session, context=context),
            )
        )
        if existing_linked_matter is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Official cause-list entry not found.",
            )

    fields_set = payload.model_fields_set
    existing_fields, original, overrides = _parse_override_blob(entry.manual_override_json)
    updated_fields = list(existing_fields)

    for key in ("item_number", "court_number", "judge_name"):
        if key in fields_set:
            if key not in original:
                original[key] = getattr(entry, key)
            new_val = getattr(payload, key)
            cleaned = new_val.strip() if isinstance(new_val, str) and new_val.strip() else None
            overrides[key] = cleaned
            if key not in updated_fields:
                updated_fields.append(key)

    linked_matter: Matter | None = None
    if "matter_id" in fields_set and payload.matter_id:
        matter = session.scalar(
            select(Matter).where(
                Matter.id == payload.matter_id,
                Matter.company_id == context.company.id,
                visible_matters_filter(session, context=context),
            )
        )
        if matter is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Target matter not found or inaccessible.",
            )
        entry.matter_id = matter.id
        entry.match_status = "matched"
        entry.match_reason = f"Manually linked to {matter.matter_code}"
        linked_matter = matter
        if "matter_id" not in updated_fields:
            updated_fields.append("matter_id")
    elif existing_linked_matter is not None:
        linked_matter = existing_linked_matter

    if linked_matter is not None and entry.match_status == "matched":
        from caseops_api.services.matter_operational_guard import require_operational_matter

        linked_matter = require_operational_matter(
            session,
            matter=linked_matter,
            operation="apply official cause-list overrides",
        )

    entry.manual_override_json = json.dumps(
        {
            "overridden_fields": updated_fields,
            "original": original,
            "overrides": overrides,
        },
        sort_keys=True,
    )
    session.add(entry)
    if linked_matter is not None and entry.match_status == "matched":
        eff_item, eff_court, eff_judge, _, _ = official_entry_effective_values(entry)
        linked_hearing = (
            session.get(MatterHearing, entry.hearing_id)
            if entry.hearing_id
            else session.scalar(
                select(MatterHearing).where(
                    MatterHearing.company_id == context.company.id,
                    MatterHearing.matter_id == linked_matter.id,
                    MatterHearing.hearing_on == entry.listing_date,
                    MatterHearing.status != MatterHearingStatus.CANCELLED.value,
                )
            )
        )
        if linked_hearing is not None and entry.hearing_id is None:
            entry.hearing_id = linked_hearing.id
            session.add(entry)
        _sync_official_values_to_matter_and_hearing(
            session,
            matter=linked_matter,
            hearing=linked_hearing,
            listing_date=entry.listing_date,
            item_number=eff_item,
            court_number=eff_court,
            judge_name=eff_judge,
        )
    record_from_context(
        session,
        context,
        action="official_cause_list.entry_overridden",
        target_type="official_cause_list_entry",
        target_id=entry.id,
        matter_id=entry.matter_id,
        metadata={
            "overridden_fields": updated_fields,
            "original": original,
            "overrides": overrides,
        },
    )
    session.commit()
    session.refresh(entry)
    return _serialize_entry(entry)


def list_official_cause_list_snapshots(
    session: Session,
    *,
    context: SessionContext,
    date_from: date | None = None,
    date_to: date | None = None,
    court_name: str | None = None,
    include_history: bool = True,
    limit: int = 30,
) -> OfficialCauseListSnapshotListResponse:
    stmt = select(OfficialCauseListSnapshot).where(
        OfficialCauseListSnapshot.company_id == context.company.id
    )
    if date_from is not None:
        stmt = stmt.where(OfficialCauseListSnapshot.listing_date >= date_from)
    if date_to is not None:
        stmt = stmt.where(OfficialCauseListSnapshot.listing_date <= date_to)
    if court_name and court_name.strip():
        needle = f"%{_norm_court(court_name)}%"
        stmt = stmt.where(OfficialCauseListSnapshot.normalized_court_name.like(needle))
    if not include_history:
        stmt = stmt.where(OfficialCauseListSnapshot.is_latest.is_(True))

    snapshots = list(
        session.scalars(
            stmt.order_by(
                OfficialCauseListSnapshot.listing_date.desc(),
                OfficialCauseListSnapshot.version_number.desc(),
                OfficialCauseListSnapshot.created_at.desc(),
            ).limit(limit)
        ).all()
    )
    if not snapshots:
        return OfficialCauseListSnapshotListResponse(snapshots=[])

    snap_ids = [s.id for s in snapshots]
    visible_matter_ids = set(
        session.scalars(
            select(Matter.id).where(
                Matter.company_id == context.company.id,
                visible_matters_filter(session, context=context),
            )
        ).all()
    )
    all_entries = list(
        session.scalars(
            select(OfficialCauseListEntry)
            .where(
                OfficialCauseListEntry.company_id == context.company.id,
                OfficialCauseListEntry.snapshot_id.in_(snap_ids),
            )
            .order_by(OfficialCauseListEntry.created_at.asc())
        ).all()
    )
    entries_by_snap: dict[str, list[OfficialCauseListEntry]] = {}
    for e in all_entries:
        # Never disclose entries linked exclusively to hidden/ethical-walled matters.
        if e.matter_id is not None and e.matter_id not in visible_matter_ids:
            continue
        entries_by_snap.setdefault(e.snapshot_id, []).append(e)

    return OfficialCauseListSnapshotListResponse(
        snapshots=[_serialize_snapshot(s, entries_by_snap.get(s.id, [])) for s in snapshots]
    )


def load_latest_official_matches_for_rows(
    session: Session,
    *,
    company_id: str,
    matter_ids: set[str],
    date_from: date,
    date_to: date,
) -> dict[tuple[str, date], tuple[OfficialCauseListSnapshot, OfficialCauseListEntry]]:
    """Return latest matched ``(snapshot, entry)`` keyed by ``(matter_id, listing_date)``."""
    if not matter_ids:
        return {}
    rows = list(
        session.execute(
            select(OfficialCauseListSnapshot, OfficialCauseListEntry)
            .join(
                OfficialCauseListEntry,
                OfficialCauseListEntry.snapshot_id == OfficialCauseListSnapshot.id,
            )
            .where(
                OfficialCauseListSnapshot.company_id == company_id,
                OfficialCauseListSnapshot.is_latest.is_(True),
                OfficialCauseListEntry.company_id == company_id,
                OfficialCauseListEntry.matter_id.in_(matter_ids),
                OfficialCauseListEntry.listing_date >= date_from,
                OfficialCauseListEntry.listing_date <= date_to,
                OfficialCauseListEntry.match_status == "matched",
            )
            .order_by(
                OfficialCauseListSnapshot.version_number.desc(),
                OfficialCauseListSnapshot.retrieved_at.desc(),
            )
        ).all()
    )
    result: dict[tuple[str, date], tuple[OfficialCauseListSnapshot, OfficialCauseListEntry]] = {}
    for snap, entry in rows:
        if entry.matter_id is None:
            continue
        key = (entry.matter_id, entry.listing_date)
        result.setdefault(key, (snap, entry))
    return result


def official_entry_effective_values(
    entry: OfficialCauseListEntry,
) -> tuple[str | None, str | None, str | None, list[str], dict[str, str | None]]:
    fields, original, overrides = _parse_override_blob(entry.manual_override_json)
    return (
        overrides.get("item_number", entry.item_number),
        overrides.get("court_number", entry.court_number),
        overrides.get("judge_name", entry.judge_name),
        fields,
        original,
    )


def default_ist_listing_date(now: datetime | None = None) -> date:
    """Target tomorrow IST from 15:00 IST onward (when courts publish next-day lists)."""
    from datetime import timedelta, timezone

    ist = timezone(timedelta(hours=5, minutes=30))
    local_now = (now or _now()).astimezone(ist)
    if local_now.hour >= 15:
        return local_now.date() + timedelta(days=1)
    return local_now.date()


def _merge_notification_summaries(target, part) -> None:
    target.changes_detected += part.changes_detected
    target.intents_enqueued += part.intents_enqueued
    target.portal_intents_enqueued += part.portal_intents_enqueued
    for k, v in part.change_kinds.items():
        target.change_kinds[k] = target.change_kinds.get(k, 0) + v
    for k, v in part.channel_counts.items():
        target.channel_counts[k] = target.channel_counts.get(k, 0) + v
    for iid in part.queued_intent_ids:
        if iid not in target.queued_intent_ids:
            target.queued_intent_ids.append(iid)


def _load_watchlist_terms(session: Session, *, company_id: str) -> list[str]:
    rows = list(
        session.scalars(
            select(WorkspaceAlertPartyAlias)
            .where(
                WorkspaceAlertPartyAlias.company_id == company_id,
                WorkspaceAlertPartyAlias.rule_kind == CAUSELIST_WATCHLIST_RULE_KIND,
            )
            .order_by(WorkspaceAlertPartyAlias.created_at.asc())
        ).all()
    )
    return [row.alias_name for row in rows if (row.alias_name or "").strip()]


def _match_watchlist_term(
    case_title: str | None,
    judge_name: str | None,
    watchlist_terms: list[str],
) -> str | None:
    haystack = f" {_norm_court(case_title)} {_norm_court(judge_name)} "
    if len(haystack.strip()) < 3:
        return None
    for term in watchlist_terms:
        norm = _norm_court(term)
        if len(norm) < 3:
            continue
        if f" {norm} " in haystack or norm in haystack:
            return term
    return None


def list_cause_list_watchlist(
    session: Session,
    *,
    context: SessionContext,
) -> CauseListWatchlistResponse:
    rows = list(
        session.scalars(
            select(WorkspaceAlertPartyAlias)
            .where(
                WorkspaceAlertPartyAlias.company_id == context.company.id,
                WorkspaceAlertPartyAlias.rule_kind == CAUSELIST_WATCHLIST_RULE_KIND,
            )
            .order_by(WorkspaceAlertPartyAlias.created_at.desc())
        ).all()
    )
    items: list[CauseListWatchlistItemRecord] = []
    for row in rows:
        kind = (
            row.canonical_party
            if row.canonical_party in {"advocate", "firm", "party"}
            else "advocate"
        )
        created = (
            row.created_at
            if row.created_at.tzinfo is not None
            else row.created_at.replace(tzinfo=UTC)
        )
        items.append(
            CauseListWatchlistItemRecord(
                id=row.id,
                watch_kind=kind,
                term=row.alias_name,
                created_at=created,
            )
        )
    return CauseListWatchlistResponse(items=items)


def replace_cause_list_watchlist(
    session: Session,
    *,
    context: SessionContext,
    payload: CauseListWatchlistUpdateRequest,
) -> CauseListWatchlistResponse:
    existing = list(
        session.scalars(
            select(WorkspaceAlertPartyAlias).where(
                WorkspaceAlertPartyAlias.company_id == context.company.id,
                WorkspaceAlertPartyAlias.rule_kind == CAUSELIST_WATCHLIST_RULE_KIND,
            )
        ).all()
    )
    for row in existing:
        session.delete(row)
    session.flush()

    seen_norm: set[str] = set()
    created_terms: list[str] = []
    for item in payload.items:
        norm = _norm_token(item.term)[:255]
        if not norm or norm in seen_norm:
            continue
        seen_norm.add(norm)
        created_terms.append(item.term)
        session.add(
            WorkspaceAlertPartyAlias(
                company_id=context.company.id,
                matter_id=None,
                rule_kind=CAUSELIST_WATCHLIST_RULE_KIND,
                canonical_party=item.watch_kind,
                alias_name=item.term[:255],
                normalized_alias=norm,
                created_by_membership_id=context.membership.id,
            )
        )
    record_from_context(
        session,
        context,
        action="official_cause_list.watchlist_updated",
        target_type="company",
        target_id=context.company.id,
        metadata={"watchlist_count": len(created_terms)},
    )
    session.commit()
    return list_cause_list_watchlist(session, context=context)


def list_official_cause_list_providers():
    """Return lawful cause-list connector readiness (never bypasses CAPTCHAs)."""
    from caseops_api.core.settings import get_settings
    from caseops_api.schemas.cause_lists import (
        OfficialCauseListProviderRecord,
        OfficialCauseListProvidersResponse,
    )
    from caseops_api.services.causelist_official_fetchers import (
        public_causelist_provider_readiness,
    )
    from caseops_api.services.causelist_providers import ecourtsindia_causelist_readiness

    settings = get_settings()
    items = [ecourtsindia_causelist_readiness(), *public_causelist_provider_readiness()]
    return OfficialCauseListProvidersResponse(
        live_sync_enabled=bool(settings.cause_list_live_sync_enabled),
        instant_notify_enabled=bool(settings.cause_list_instant_notify_enabled),
        default_listing_date=default_ist_listing_date(),
        peak_schedule_ist=(
            "Every 5 min during 07:00-10:59 & 17:00-23:59 IST; "
            "every 10 min during 11:00-16:59 IST (Mon-Sat)"
        ),
        providers=[
            OfficialCauseListProviderRecord(
                provider_key=p.provider_key,
                display_name=p.display_name,
                forum_scope=p.forum_scope,
                automation_mode=p.automation_mode,
                requires_captcha=p.requires_captcha,
                configured=p.configured,
                enabled=p.enabled,
                cost_note=p.cost_note,
                reason=p.reason,
            )
            for p in items
        ],
    )


def _persist_synced_entries(
    session: Session,
    *,
    context: SessionContext,
    visible_matters: list[Matter],
    hearing_by_matter_id: dict[str, MatterHearing],
    court_name: str,
    bench_name: str | None,
    listing_date: date,
    list_type: str,
    source_name: str,
    source_url: str,
    raw_entries: list[object],
    notify_portal_clients: bool,
    watchlist_terms: list[str] | None = None,
) -> tuple[OfficialCauseListSnapshotRecord, object]:
    from caseops_api.core.settings import get_settings
    from caseops_api.services.cause_list_notifications import (
        CauseListNotificationSummary,
        enqueue_instant_cause_list_notifications,
        enqueue_watchlist_hit_notifications,
    )

    default_title = (
        f"{court_name.strip()} — {list_type.title()} Cause List ({listing_date.isoformat()})"
    )
    snapshot = _create_versioned_snapshot(
        session,
        context=context,
        court_name=court_name,
        bench_name=bench_name,
        listing_date=listing_date,
        list_type=list_type,
        source_name=source_name,
        source_url=source_url,
        source_title=default_title,
        published_at=None,
        connector_status="matched" if raw_entries else "no_match",
        status_detail=f"Synced {len(raw_entries)} official cause-list item(s).",
    )
    active_watchlist = (
        watchlist_terms
        if watchlist_terms is not None
        else _load_watchlist_terms(session, company_id=context.company.id)
    )
    entries: list[OfficialCauseListEntry] = []
    for raw in raw_entries:
        matched_matter, match_status, match_reason = _match_entry_to_matter(
            visible_matters=visible_matters,
            snapshot_court=snapshot.court_name,
            cnr_number=getattr(raw, "cnr_number", None),
            case_type=getattr(raw, "case_type", None),
            case_number=getattr(raw, "case_number", None),
            case_year=getattr(raw, "case_year", None),
            case_title=getattr(raw, "case_title", None),
        )
        if matched_matter is None and match_status == "no_match" and active_watchlist:
            hit = _match_watchlist_term(
                getattr(raw, "case_title", None),
                getattr(raw, "judge_name", None),
                active_watchlist,
            )
            if hit is not None:
                match_status = "needs_review"
                match_reason = f"Watchlist match ('{hit}') — confirm & link to a Matter."
        matched_hearing = (
            hearing_by_matter_id.get(matched_matter.id) if matched_matter is not None else None
        )
        entry = OfficialCauseListEntry(
            company_id=context.company.id,
            snapshot_id=snapshot.id,
            matter_id=matched_matter.id if matched_matter is not None else None,
            hearing_id=matched_hearing.id if matched_hearing is not None else None,
            listing_date=listing_date,
            cnr_number=(getattr(raw, "cnr_number", None) or "").strip() or None,
            case_type=(getattr(raw, "case_type", None) or "").strip() or None,
            case_number=(getattr(raw, "case_number", None) or "").strip() or None,
            case_year=getattr(raw, "case_year", None),
            case_title=(getattr(raw, "case_title", None) or "").strip() or None,
            item_number=(getattr(raw, "item_number", None) or "").strip() or None,
            court_number=(getattr(raw, "court_number", None) or "").strip() or None,
            judge_name=(getattr(raw, "judge_name", None) or "").strip() or None,
            match_status=match_status,
            match_reason=match_reason[:400],
        )
        session.add(entry)
        session.flush()
        entries.append(entry)
        if matched_matter is not None and match_status == "matched":
            _sync_official_values_to_matter_and_hearing(
                session,
                matter=matched_matter,
                hearing=matched_hearing,
                listing_date=listing_date,
                item_number=entry.item_number,
                court_number=entry.court_number,
                judge_name=entry.judge_name,
            )
            _emit_cause_list_alert(
                session,
                company_id=context.company.id,
                matter=matched_matter,
                snapshot=snapshot,
                entry=entry,
            )

    matched_cnt = sum(1 for e in entries if e.match_status == "matched")
    review_cnt = sum(1 for e in entries if e.match_status == "needs_review")
    if entries and matched_cnt == 0 and review_cnt > 0:
        snapshot.connector_status = "needs_review"
    elif entries and matched_cnt == 0:
        snapshot.connector_status = "no_match"
    else:
        snapshot.connector_status = "matched" if matched_cnt > 0 else "no_match"
    session.add(snapshot)

    notify_summary = CauseListNotificationSummary()
    should_notify = bool(
        get_settings().cause_list_instant_notify_enabled
        and (matched_cnt > 0 or review_cnt > 0 or (snapshot.version_number > 1 and entries))
    )
    if should_notify:
        try:
            with session.begin_nested():
                notify_summary = enqueue_instant_cause_list_notifications(
                    session,
                    context=context,
                    snapshot=snapshot,
                    entries=entries,
                    notify_portal_clients=notify_portal_clients,
                )
                if review_cnt > 0:
                    wl_summary = enqueue_watchlist_hit_notifications(
                        session,
                        context=context,
                        snapshot=snapshot,
                        entries=entries,
                    )
                    _merge_notification_summaries(notify_summary, wl_summary)
        except Exception:
            notify_summary = CauseListNotificationSummary()

    return _serialize_snapshot(snapshot, entries), notify_summary


def auto_sync_official_cause_lists(
    session: Session,
    *,
    context: SessionContext,
    payload,
    ecourts_transport=None,
    public_transport=None,
    dispatch_now: bool = True,
    wall_budget_seconds: float | None = None,
    interactive: bool = False,
):
    """Run lawful automated cause-list sync (concurrent public portals + eCourtsIndia batch)."""
    from caseops_api.schemas.cause_lists import (
        OfficialCauseListAutoSyncResponse,
        OfficialCauseListIngestEntryInput,
        OfficialCauseListNotificationSummaryRecord,
    )
    from caseops_api.services.cause_list_notifications import (
        CauseListNotificationSummary,
        dispatch_queued_cause_list_intents,
    )
    from caseops_api.services.causelist_official_fetchers import (
        PORTAL_WALL_BUDGET_SECONDS,
        PUBLIC_CAUSELIST_PORTALS,
        fetch_public_portals_concurrently,
        resolve_public_portal,
    )
    from caseops_api.services.causelist_providers import (
        CauseListBatchCheckResult,
        CauseListProviderError,
        batch_check_causelist_by_cnrs,
        fetch_causelist_available_dates,
        search_causelist,
    )

    listing_date = payload.listing_date or default_ist_listing_date()
    visible_matters = list(
        session.scalars(
            select(Matter).where(
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                visible_matters_filter(session, context=context),
            )
        ).all()
    )
    watchlist_terms = _load_watchlist_terms(session, company_id=context.company.id)
    visible_ids = [m.id for m in visible_matters]
    hearing_by_matter_id: dict[str, MatterHearing] = {}
    if visible_ids:
        hearings = list(
            session.scalars(
                select(MatterHearing).where(
                    MatterHearing.company_id == context.company.id,
                    MatterHearing.matter_id.in_(visible_ids),
                    MatterHearing.hearing_on == listing_date,
                    MatterHearing.status != MatterHearingStatus.CANCELLED.value,
                )
            ).all()
        )
        for h in hearings:
            hearing_by_matter_id.setdefault(h.matter_id, h)

    merged_notify = CauseListNotificationSummary()
    snapshots_out: list[OfficialCauseListSnapshotRecord] = []

    list_types: list[str] = [payload.list_type]
    if getattr(payload, "include_supplementary", False):
        for extra_lt in ("supplementary", "revised", "urgent"):
            if extra_lt not in list_types:
                list_types.append(extra_lt)

    # 1. Direct-First: concurrent polite CAPTCHA-free public official cause-list feeds.
    public_checked: list[str] = []
    public_refused: dict[str, str] = {}
    covered_portal_keys: set[str] = set()
    matched_matter_ids: set[str] = set()
    if payload.include_public_feeds:
        target_portals = []
        seen_portal_keys: set[str] = set()
        if payload.court_name:
            direct = resolve_public_portal(payload.court_name)
            if direct is not None:
                target_portals.append(direct)
                seen_portal_keys.add(direct.portal_key)
        else:
            for matter in visible_matters:
                portal = resolve_public_portal(matter.court_name or "")
                if portal is not None and portal.portal_key not in seen_portal_keys:
                    target_portals.append(portal)
                    seen_portal_keys.add(portal.portal_key)
            if not target_portals and watchlist_terms:
                # Watchlist-only firms still sweep high-reliability national portals.
                default_keys = {
                    "sci_public_pdf",
                    "delhi_hc_public_pdf",
                    "nclt_public_pdf",
                    "nclat_public_pdf",
                    "ngt_public_pdf",
                    "tdsat_public_pdf",
                }
                for portal in PUBLIC_CAUSELIST_PORTALS:
                    if portal.portal_key in default_keys:
                        target_portals.append(portal)
                        seen_portal_keys.add(portal.portal_key)

        effective_budget = (
            wall_budget_seconds
            if wall_budget_seconds is not None
            else PORTAL_WALL_BUDGET_SECONDS
        )
        for portal in target_portals:
            public_checked.append(portal.portal_key)

        for active_list_type in list_types:
            fetched_map, refused_map = fetch_public_portals_concurrently(
                session,
                portals=target_portals,
                listing_date=listing_date,
                list_type=active_list_type,
                transport=public_transport,
                wall_budget_seconds=effective_budget,
            )
            for pkey, reason in refused_map.items():
                if pkey not in covered_portal_keys:
                    public_refused[pkey] = reason

            for portal in target_portals:
                fetched = fetched_map.get(portal.portal_key)
                if fetched is None:
                    continue
                if fetched.status == "disabled":
                    public_refused[portal.portal_key] = "live_sync_disabled"
                    continue
                if not fetched.entries:
                    continue
                covered_portal_keys.add(portal.portal_key)
                public_refused.pop(portal.portal_key, None)

                snap_rec, part_notify = _persist_synced_entries(
                    session,
                    context=context,
                    visible_matters=visible_matters,
                    hearing_by_matter_id=hearing_by_matter_id,
                    court_name=fetched.court_name,
                    bench_name=None,
                    listing_date=listing_date,
                    list_type=active_list_type,
                    source_name=fetched.source_name,
                    source_url=fetched.source_url,
                    raw_entries=fetched.entries,
                    notify_portal_clients=payload.notify_portal_clients,
                    watchlist_terms=watchlist_terms,
                )
                snapshots_out.append(snap_rec)
                _merge_notification_summaries(merged_notify, part_notify)
                for entry_rec in snap_rec.entries:
                    if entry_rec.matter_id:
                        matched_matter_ids.add(entry_rec.matter_id)

    # 2. Optional paid fallback: eCourtsIndia Cause-List Batch API ONLY for CNRs NOT already
    # covered by CaseOps's own direct official public crawlers.
    batch_result = CauseListBatchCheckResult()
    direct_covered_cnrs = 0
    if payload.include_ecourtsindia_batch:
        all_cnr_matters = [m for m in visible_matters if m.cnr_number]
        uncovered_cnrs: list[str] = []
        for matter in all_cnr_matters:
            if matter.id in matched_matter_ids:
                direct_covered_cnrs += 1
                continue
            portal = resolve_public_portal(matter.court_name or "")
            if (
                payload.include_public_feeds
                and portal is not None
                and portal.portal_key in covered_portal_keys
            ):
                direct_covered_cnrs += 1
                continue
            uncovered_cnrs.append(str(matter.cnr_number))

        date_published = True
        if all_cnr_matters and not uncovered_cnrs:
            batch_result.skipped_reason = "covered_by_direct_official_feeds"
        else:
            if uncovered_cnrs:
                try:
                    avail = fetch_causelist_available_dates(
                        session, transport=ecourts_transport
                    )
                    if avail.dates and listing_date not in avail.dates:
                        date_published = False
                        batch_result.skipped_reason = "date_not_in_available_dates"
                except CauseListProviderError:
                    date_published = True

            if date_published:
                try:
                    batch_result = batch_check_causelist_by_cnrs(
                        session,
                        cnrs=uncovered_cnrs,
                        listing_date=listing_date,
                        company_slug=context.company.slug,
                        transport=ecourts_transport,
                        interactive=interactive,
                    )
                except CauseListProviderError as exc:
                    batch_result.skipped_reason = f"provider_error:{exc}"[:160]

        # Bounded case-number fallback via cached GET /causelist/search for scheduled matters
        # that do not have a 16-char CNR recorded and were not matched by public feeds.
        extra_search_items = []
        if date_published and hearing_by_matter_id:
            non_cnr_candidates = [
                m
                for m in visible_matters
                if m.id in hearing_by_matter_id
                and m.id not in matched_matter_ids
                and not (m.cnr_number or "").strip()
                and (m.case_number or "").strip()
            ]
            seen_queries: set[str] = set()
            for m in non_cnr_candidates[:5]:
                q = (m.case_number or "").strip()
                q_key = q.casefold()
                if not q or q_key in seen_queries:
                    continue
                seen_queries.add(q_key)
                try:
                    found_items, _from_cache = search_causelist(
                        session,
                        listing_date=listing_date,
                        query=q,
                        company_slug=context.company.slug,
                        transport=ecourts_transport,
                        interactive=interactive,
                    )
                    extra_search_items.extend(found_items)
                except CauseListProviderError:
                    continue

        grouped: dict[tuple[str, str], list[OfficialCauseListIngestEntryInput]] = {}
        source_urls: dict[tuple[str, str], str] = {}
        for item in [*batch_result.items, *extra_search_items]:
            key = (item.court_name, item.list_type)
            grouped.setdefault(key, []).append(
                OfficialCauseListIngestEntryInput(
                    cnr_number=item.cnr_number,
                    case_type=item.case_type,
                    case_number=item.case_number,
                    case_year=item.case_year,
                    case_title=item.case_title,
                    item_number=item.item_number,
                    court_number=item.court_number,
                    judge_name=item.judge_name,
                )
            )
            if item.source_url and key not in source_urls:
                source_urls[key] = item.source_url

        for (cname, ltype), raw_entries in grouped.items():
            snap_rec, part_notify = _persist_synced_entries(
                session,
                context=context,
                visible_matters=visible_matters,
                hearing_by_matter_id=hearing_by_matter_id,
                court_name=cname,
                bench_name=None,
                listing_date=listing_date,
                list_type=ltype,
                source_name="eCourtsIndia Partner Cause-List Batch API",
                source_url=source_urls.get(
                    (cname, ltype),
                    "https://services.ecourts.gov.in/ecourtindia_v6/?p=cause_list/index",
                ),
                raw_entries=raw_entries,
                notify_portal_clients=payload.notify_portal_clients,
                watchlist_terms=watchlist_terms,
            )
            snapshots_out.append(snap_rec)
            _merge_notification_summaries(merged_notify, part_notify)

    record_from_context(
        session,
        context,
        action="official_cause_list.auto_synced",
        target_type="company",
        target_id=context.company.id,
        metadata={
            "listing_date": listing_date.isoformat(),
            "list_types": list_types,
            "snapshots_created": len(snapshots_out),
            "direct_official_covered_cnrs": direct_covered_cnrs,
            "ecourtsindia_cnrs_checked": len(batch_result.checked_cnrs),
            "ecourtsindia_cache_hits": batch_result.cache_hits,
            "ecourtsindia_provider_calls": batch_result.provider_calls,
            "public_feeds_checked": public_checked,
            "changes_detected": merged_notify.changes_detected,
            "intents_enqueued": merged_notify.intents_enqueued,
        },
    )
    session.commit()

    if dispatch_now and merged_notify.queued_intent_ids:
        dispatch_queued_cause_list_intents(
            company_id=context.company.id,
            summary=merged_notify,
            session=session,
        )

    return OfficialCauseListAutoSyncResponse(
        listing_date=listing_date,
        snapshots=snapshots_out,
        direct_official_covered_cnrs=direct_covered_cnrs,
        ecourtsindia_cnrs_checked=len(batch_result.checked_cnrs),
        ecourtsindia_cache_hits=batch_result.cache_hits,
        ecourtsindia_provider_calls=batch_result.provider_calls,
        ecourtsindia_skipped_reason=batch_result.skipped_reason,
        public_feeds_checked=public_checked,
        public_feeds_refused=public_refused,
        notifications=OfficialCauseListNotificationSummaryRecord(
            changes_detected=merged_notify.changes_detected,
            change_kinds=merged_notify.change_kinds,
            intents_enqueued=merged_notify.intents_enqueued,
            intents_dispatched=merged_notify.intents_dispatched,
            channel_counts=merged_notify.channel_counts,
            portal_intents_enqueued=merged_notify.portal_intents_enqueued,
        ),
        checked_at=_now(),
    )


