"""Indian court VC registry, bench/room resolution, and HTTPS URL validation (MOM-005 & ENH-003).

Upgraded for ENH-003:
- Resolves virtual-hearing links per exact court, bench, courtroom, and hearing date.
- Identifies platform strictly from the verified URL domain (never guesses from court name).
- Distinguishes direct meeting links ("Join virtual hearing") from court portals requiring
  their own login/admission ("Open court VC portal").
- Tracks official source URL, source publication date, last verification date, and
  verification status ("verified", "manual_unverified", "discovery_unverified", "stale")
  so unverified/stale links always display a "Verify before joining" warning.
- Preserves full version history when an admin supersedes a bench/room VC link.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from urllib.parse import urlparse

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import CourtVcEndpoint
from caseops_api.services.audit import record_from_context
from caseops_api.services.session_context import SessionContext

STALE_VERIFICATION_DAYS = 30


@dataclass(frozen=True, slots=True)
class CourtVcDirectoryEntry:
    id: str
    court_name: str
    platform: str
    url: str
    aliases: tuple[str, ...]
    notes: str
    bench_name: str | None = None
    courtroom_number: str | None = None
    meeting_id: str | None = None
    is_portal_only: bool = True
    source_name: str = "Official Court Portal"
    source_url: str | None = None
    source_published_on: date | None = None
    verification_status: str = "verified"


COURT_VC_DIRECTORY: tuple[CourtVcDirectoryEntry, ...] = (
    CourtVcDirectoryEntry(
        id="supreme-court-india",
        court_name="Supreme Court of India",
        platform="Official Court VC Portal",
        url="https://vc.sci.gov.in/",
        aliases=("supreme court", "sci", "sc", "supreme court of india"),
        notes=(
            "Supreme Court of India hybrid/virtual court admission portal. "
            "Court-issued daily link or admission login required."
        ),
        is_portal_only=True,
        source_name="Supreme Court of India — Virtual Court Portal",
        source_url="https://vc.sci.gov.in/",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="delhi-high-court",
        court_name="Delhi High Court",
        platform="Official Court VC Portal",
        url="https://delhihighcourt.nic.in/virtual-court",
        aliases=("delhi high court", "dhc", "high court of delhi"),
        notes=(
            "Delhi High Court publishes courtroom-wise Webex VC links daily alongside the "
            "cause list. Open the official portal or configure a verified courtroom link."
        ),
        is_portal_only=True,
        source_name="High Court of Delhi — Official Virtual Court Notice",
        source_url="https://delhihighcourt.nic.in/virtual-court",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="nclt-vc-links",
        court_name="National Company Law Tribunal (NCLT)",
        platform="Official Court VC Portal",
        url="https://nclt.gov.in/vc-links",
        aliases=("nclt", "national company law tribunal"),
        notes=(
            "Official NCLT bench-wise Cisco Webex VC Links directory published at "
            "nclt.gov.in/vc-links."
        ),
        is_portal_only=True,
        source_name="NCLT Official VC Links Directory",
        source_url="https://nclt.gov.in/vc-links",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="nclat-vc-links",
        court_name="National Company Law Appellate Tribunal (NCLAT)",
        platform="Official Court VC Portal",
        url="https://nclat.nic.in/",
        aliases=("nclat", "national company law appellate tribunal"),
        notes=(
            "Official NCLAT portal publishing bench-wise virtual hearing links with daily "
            "cause lists."
        ),
        is_portal_only=True,
        source_name="NCLAT Official Portal",
        source_url="https://nclat.nic.in/",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="bombay-high-court",
        court_name="Bombay High Court",
        platform="Official Court VC Portal",
        url="https://bombayhighcourt.nic.in/",
        aliases=("bombay high court", "bhc", "high court of bombay", "mumbai high court"),
        notes="Bombay High Court official portal and bench VC session notices.",
        is_portal_only=True,
        source_name="High Court of Bombay Official Portal",
        source_url="https://bombayhighcourt.nic.in/",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="madras-high-court",
        court_name="Madras High Court",
        platform="Official Court VC Portal",
        url="https://www.mhc.tn.gov.in/",
        aliases=("madras high court", "mhc", "chennai high court"),
        notes="Madras High Court official virtual hearing portal.",
        is_portal_only=True,
        source_name="Madras High Court Official Portal",
        source_url="https://www.mhc.tn.gov.in/",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="karnataka-high-court",
        court_name="High Court of Karnataka",
        platform="Official Court VC Portal",
        url="https://karnatakajudiciary.kar.nic.in/",
        aliases=("karnataka high court", "high court of karnataka", "bengaluru high court"),
        notes="High Court of Karnataka official video-conferencing portal.",
        is_portal_only=True,
        source_name="High Court of Karnataka Official Portal",
        source_url="https://karnatakajudiciary.kar.nic.in/",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="calcutta-high-court",
        court_name="Calcutta High Court",
        platform="Official Court VC Portal",
        url="https://www.calcuttahighcourt.gov.in/",
        aliases=("calcutta high court", "kolkata high court", "high court at calcutta"),
        notes="Calcutta High Court official portal and VC cause-list links.",
        is_portal_only=True,
        source_name="Calcutta High Court Official Portal",
        source_url="https://www.calcuttahighcourt.gov.in/",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="gujarat-high-court",
        court_name="High Court of Gujarat",
        platform="Official Court VC Portal",
        url="https://gujarathighcourt.nic.in/",
        aliases=("gujarat high court", "high court of gujarat", "ahmedabad high court"),
        notes="High Court of Gujarat official portal and hybrid hearing VC links.",
        is_portal_only=True,
        source_name="High Court of Gujarat Official Portal",
        source_url="https://gujarathighcourt.nic.in/",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="ncdrc",
        court_name="National Consumer Disputes Redressal Commission (NCDRC)",
        platform="Official Court VC Portal",
        url="https://ncdrc.nic.in/",
        aliases=("ncdrc", "consumer commission", "consumer forum"),
        notes="NCDRC official virtual hearing & cause-list portal.",
        is_portal_only=True,
        source_name="NCDRC Official Portal",
        source_url="https://ncdrc.nic.in/",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="ecourts-district",
        court_name="District & Taluka Courts (eCourts India)",
        platform="Official Court VC Portal",
        url="https://ecourts.gov.in/",
        aliases=(
            "district court",
            "sessions court",
            "ecourts",
            "saket",
            "tis hazari",
            "patiala house",
        ),
        notes="Official eCourts India portal for District and Taluka court VC links.",
        is_portal_only=True,
        source_name="eCourts India Official Portal",
        source_url="https://ecourts.gov.in/",
        source_published_on=date(2026, 1, 1),
        verification_status="verified",
    ),
    CourtVcDirectoryEntry(
        id="ecourtsindia-vc-discovery",
        court_name="eCourtsIndia VC Links Discovery Directory (Independent Reference)",
        platform="Discovery Directory",
        url="https://vc-links.ecourtsindia.com/",
        aliases=("ecourtsindia", "vc-links", "discovery"),
        notes=(
            "Independent third-party discovery directory — verify the target URL against "
            "the official court notice before joining."
        ),
        is_portal_only=True,
        source_name="eCourtsIndia VC Links Directory (Independent Discovery)",
        source_url="https://vc-links.ecourtsindia.com/",
        source_published_on=None,
        verification_status="discovery_unverified",
    ),
    CourtVcDirectoryEntry(
        id="cisco-webex",
        court_name="Cisco Webex (Virtual Court / VC Session)",
        platform="Cisco Webex",
        url="https://www.webex.com/",
        aliases=("webex", "cisco", "cisco webex", "vc", "virtual court"),
        notes=(
            "Cisco Webex client portal used by many Indian courts. Always verify the "
            "specific courtroom meeting URL or meeting ID from the daily cause list."
        ),
        is_portal_only=True,
        source_name="Cisco Webex",
        source_url="https://www.webex.com/",
        source_published_on=None,
        verification_status="manual_unverified",
    ),
)


def _norm(value: str | None) -> str:
    return " ".join((value or "").strip().lower().split())


def _host_matches(host: str, domain: str) -> bool:
    return host == domain or host.endswith(f".{domain}")


def detect_vc_platform(url: str | None) -> str:
    """Identify VC platform strictly from the verified URL host (never guess from court name)."""
    if not url:
        return "Not published"
    host = (urlparse(url.strip()).hostname or "").lower()
    if not host:
        return "Court Virtual Platform"
    if _host_matches(host, "webex.com"):
        return "Cisco Webex"
    if _host_matches(host, "teams.microsoft.com") or _host_matches(host, "teams.live.com"):
        return "Microsoft Teams"
    if _host_matches(host, "zoom.us") or _host_matches(host, "zoomgov.com"):
        return "Zoom"
    if _host_matches(host, "meet.google.com"):
        return "Google Meet"
    if _host_matches(host, "vconsol.com"):
        return "VConsol"
    if host.endswith(".gov.in") or host.endswith(".nic.in"):
        return "Official Court VC Portal"
    return "Court Virtual Platform"


def validate_vc_meeting_url(value: str | None) -> str | None:
    """Require an https:// meeting URL with a valid host and no whitespace/control chars."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 2048:
        raise ValueError("Video-conferencing link must be at most 2048 characters.")
    if any(ch.isspace() or ord(ch) < 32 for ch in cleaned):
        raise ValueError("Video-conferencing link cannot contain whitespace or control characters.")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() != "https":
        raise ValueError("Video-conferencing link must start with https://.")
    host = (parsed.hostname or "").strip().lower()
    if not host or "." not in host:
        raise ValueError("Video-conferencing link must include a valid domain name.")
    return cleaned


def list_court_vc_directory(court_query: str | None = None) -> list[CourtVcDirectoryEntry]:
    """Return the curated court VC directory, ranking entries matching ``court_query`` first."""
    needle = _norm(court_query)
    if not needle:
        return list(COURT_VC_DIRECTORY)

    scored: list[tuple[int, int, CourtVcDirectoryEntry]] = []
    for idx, entry in enumerate(COURT_VC_DIRECTORY):
        score = 0
        court_lower = entry.court_name.lower()
        if needle == court_lower:
            score = 100
        elif needle in court_lower or court_lower in needle:
            score = 80
        elif any(alias in needle or needle in alias for alias in entry.aliases):
            score = 60
        elif entry.id == "cisco-webex":
            score = 30
        scored.append((-score, idx, entry))
    scored.sort(key=lambda item: (item[0], item[1]))
    return [entry for _, _, entry in scored]


def resolve_default_vc_url(court_name: str | None) -> str | None:
    """Return the best-matching curated official court VC portal (or None when no court matches)."""
    needle = _norm(court_name)
    if not needle:
        return None
    for entry in COURT_VC_DIRECTORY:
        if entry.id in {"cisco-webex", "ecourtsindia-vc-discovery"}:
            continue
        court_lower = entry.court_name.lower()
        if (
            needle in court_lower
            or court_lower in needle
            or any(alias in needle for alias in entry.aliases)
        ):
            return entry.url
    return None


def _is_official_court_domain(url: str | None) -> bool:
    if not url:
        return False
    host = (urlparse(url).hostname or "").lower()
    return host.endswith(".gov.in") or host.endswith(".nic.in")


def _endpoint_warning(
    verification_status: str, last_verified_at: datetime | None
) -> tuple[bool, str | None]:
    if verification_status == "manual_unverified":
        return (
            True,
            "Manual – unverified. Verify before joining against the official daily cause list.",
        )
    if verification_status == "discovery_unverified":
        return (
            True,
            "Discovery reference only. Verify before joining against the official court notice.",
        )
    if verification_status != "verified":
        return True, "Link status is not verified. Verify before joining."
    if last_verified_at is not None:
        checked = (
            last_verified_at if last_verified_at.tzinfo else last_verified_at.replace(tzinfo=UTC)
        )
        if datetime.now(UTC) - checked > timedelta(days=STALE_VERIFICATION_DAYS):
            return True, "Verification is older than 30 days. Verify before joining."
    return False, None


def serialize_vc_endpoint(row: CourtVcEndpoint) -> dict[str, object]:
    needs_warn, warn_msg = _endpoint_warning(row.verification_status, row.last_verified_at)
    return {
        "id": row.id,
        "court_name": row.court_name,
        "bench_name": row.bench_name,
        "courtroom_number": row.courtroom_number,
        "platform_name": row.platform_name,
        "meeting_url": row.meeting_url,
        "meeting_id": row.meeting_id,
        "access_instructions": row.access_instructions,
        "is_portal_only": bool(row.is_portal_only),
        "action_label": "Open court VC portal" if row.is_portal_only else "Join virtual hearing",
        "source_name": row.source_name,
        "source_url": row.source_url,
        "source_published_on": row.source_published_on,
        "last_verified_at": row.last_verified_at,
        "verification_status": row.verification_status,
        "needs_verification_warning": needs_warn,
        "warning_message": warn_msg,
        "effective_from": row.effective_from,
        "effective_to": row.effective_to,
        "is_active": bool(row.is_active),
        "superseded_by_id": row.superseded_by_id,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


def resolve_court_vc_endpoint(
    session: Session,
    *,
    company_id: str,
    court_name: str | None,
    bench_name: str | None = None,
    courtroom_number: str | None = None,
    hearing_date: date | None = None,
    hearing_meeting_url: str | None = None,
) -> dict[str, object]:
    """Resolve the exact VC link for a court, bench, courtroom, and date (ENH-003)."""
    norm_court = _norm(court_name)
    norm_bench = _norm(bench_name)
    norm_room = _norm(courtroom_number)

    if norm_court:
        candidates = list(
            session.scalars(
                select(CourtVcEndpoint).where(
                    CourtVcEndpoint.is_active.is_(True),
                    or_(
                        CourtVcEndpoint.company_id == company_id,
                        CourtVcEndpoint.company_id.is_(None),
                    ),
                )
            ).all()
        )
        scored: list[tuple[int, CourtVcEndpoint]] = []
        for row in candidates:
            r_court = _norm(row.normalized_court_name or row.court_name)
            if not (r_court == norm_court or norm_court in r_court or r_court in norm_court):
                continue
            if hearing_date is not None:
                if row.effective_from and hearing_date < row.effective_from:
                    continue
                if row.effective_to and hearing_date > row.effective_to:
                    continue
            score = 100 if r_court == norm_court else 60
            r_bench = _norm(row.bench_name)
            r_room = _norm(row.courtroom_number)
            if norm_room and r_room:
                if r_room == norm_room:
                    score += 80
                else:
                    # Do not reuse a different courtroom's direct link!
                    continue
            elif r_room and not norm_room:
                score -= 20
            if norm_bench and r_bench:
                if r_bench == norm_bench or norm_bench in r_bench or r_bench in norm_bench:
                    score += 50
                else:
                    continue
            if row.company_id == company_id:
                score += 15
            if row.verification_status == "verified":
                score += 10
            scored.append((score, row))

        if scored:
            scored.sort(key=lambda pair: (pair[0], pair[1].updated_at), reverse=True)
            best = scored[0][1]
            data = serialize_vc_endpoint(best)
            data["resolution_source"] = "vc_registry"
            return data

    # If the hearing itself already has an explicitly saved HTTPS meeting URL, surface it honestly
    # with platform detected directly from the URL (never guessed from the court name).
    if hearing_meeting_url:
        cleaned = hearing_meeting_url.strip()
        platform = detect_vc_platform(cleaned)
        portal_only = _is_official_court_domain(cleaned)
        curated = next(
            (
                e
                for e in COURT_VC_DIRECTORY
                if e.id not in {"cisco-webex", "ecourtsindia-vc-discovery"}
                and norm_court
                and (norm_court in e.court_name.lower() or any(a in norm_court for a in e.aliases))
            ),
            None,
        )
        return {
            "id": None,
            "court_name": court_name or "Court",
            "bench_name": bench_name,
            "courtroom_number": courtroom_number,
            "platform_name": platform,
            "meeting_url": cleaned,
            "meeting_id": None,
            "access_instructions": (
                "Opens the court's official VC portal; follow court admission instructions."
                if portal_only
                else "Opens the saved virtual hearing meeting link directly in a new tab."
            ),
            "is_portal_only": portal_only,
            "action_label": "Open court VC portal" if portal_only else "Join virtual hearing",
            "source_name": curated.source_name if curated else "Saved on hearing record",
            "source_url": curated.source_url if curated else None,
            "source_published_on": curated.source_published_on if curated else None,
            "last_verified_at": None,
            "verification_status": "verified" if portal_only else "manual_unverified",
            "needs_verification_warning": not portal_only,
            "warning_message": (
                None
                if portal_only
                else (
                    "Manual – unverified. Verify before joining against the official "
                    "daily cause list."
                )
            ),
            "effective_from": None,
            "effective_to": None,
            "is_active": True,
            "superseded_by_id": None,
            "resolution_source": "hearing_record",
        }

    # Curated official court portal fallback (never guesses a direct courtroom meeting URL!).
    if norm_court:
        for entry in COURT_VC_DIRECTORY:
            if entry.id in {"cisco-webex", "ecourtsindia-vc-discovery"}:
                continue
            court_lower = entry.court_name.lower()
            if (
                norm_court in court_lower
                or court_lower in norm_court
                or any(alias in norm_court for alias in entry.aliases)
            ):
                needs_warn, warn_msg = _endpoint_warning(entry.verification_status, None)
                return {
                    "id": entry.id,
                    "court_name": entry.court_name,
                    "bench_name": bench_name,
                    "courtroom_number": courtroom_number,
                    "platform_name": detect_vc_platform(entry.url),
                    "meeting_url": entry.url,
                    "meeting_id": entry.meeting_id,
                    "access_instructions": entry.notes,
                    "is_portal_only": True,
                    "action_label": "Open court VC portal",
                    "source_name": entry.source_name,
                    "source_url": entry.source_url or entry.url,
                    "source_published_on": entry.source_published_on,
                    "last_verified_at": None,
                    "verification_status": entry.verification_status,
                    "needs_verification_warning": needs_warn,
                    "warning_message": warn_msg,
                    "effective_from": None,
                    "effective_to": None,
                    "is_active": True,
                    "superseded_by_id": None,
                    "resolution_source": "official_portal_directory",
                }

    return {
        "id": None,
        "court_name": court_name or "Not specified",
        "bench_name": bench_name,
        "courtroom_number": courtroom_number,
        "platform_name": "Not published",
        "meeting_url": None,
        "meeting_id": None,
        "access_instructions": (
            "No published VC link is on file for this court/bench/courtroom. "
            "Add a verified courtroom link from the official court notice or cause list."
        ),
        "is_portal_only": True,
        "action_label": "Not available from source",
        "source_name": "Not available from source",
        "source_url": None,
        "source_published_on": None,
        "last_verified_at": None,
        "verification_status": "unavailable",
        "needs_verification_warning": True,
        "warning_message": (
            "No verified VC link available for this courtroom. Check the official cause list."
        ),
        "effective_from": None,
        "effective_to": None,
        "is_active": False,
        "superseded_by_id": None,
        "resolution_source": "unavailable",
    }


def list_vc_endpoints(
    session: Session,
    *,
    context: SessionContext,
    court_name: str | None = None,
    include_inactive: bool = False,
) -> list[dict[str, object]]:
    stmt = select(CourtVcEndpoint).where(
        or_(
            CourtVcEndpoint.company_id == context.company.id,
            CourtVcEndpoint.company_id.is_(None),
        )
    )
    if not include_inactive:
        stmt = stmt.where(CourtVcEndpoint.is_active.is_(True))
    if court_name and court_name.strip():
        needle = f"%{_norm(court_name)}%"
        stmt = stmt.where(CourtVcEndpoint.normalized_court_name.like(needle))
    rows = list(
        session.scalars(
            stmt.order_by(
                CourtVcEndpoint.is_active.desc(),
                CourtVcEndpoint.court_name.asc(),
                CourtVcEndpoint.updated_at.desc(),
            ).limit(200)
        ).all()
    )
    return [serialize_vc_endpoint(r) for r in rows]


def upsert_vc_endpoint(
    session: Session,
    *,
    context: SessionContext,
    court_name: str,
    bench_name: str | None = None,
    courtroom_number: str | None = None,
    meeting_url: str | None = None,
    meeting_id: str | None = None,
    access_instructions: str | None = None,
    is_portal_only: bool = False,
    source_name: str = "Admin-entered VC link",
    source_url: str | None = None,
    source_published_on: date | None = None,
    verified: bool = False,
    effective_from: date | None = None,
    effective_to: date | None = None,
) -> dict[str, object]:
    """Create a versioned VC endpoint for court/bench/courtroom, superseding any active match."""
    try:
        valid_meeting_url = validate_vc_meeting_url(meeting_url)
        valid_source_url = validate_vc_meeting_url(source_url)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc

    if not valid_meeting_url:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Provide a valid https:// meeting or court VC portal URL.",
        )

    platform = detect_vc_platform(valid_meeting_url)
    # Mark verified only when admin explicitly verifies against an official court source URL/notice.
    verification_status = (
        "verified"
        if verified
        and (valid_source_url is not None or _is_official_court_domain(valid_meeting_url))
        else "manual_unverified"
    )
    now = datetime.now(UTC)
    norm_court = _norm(court_name)
    clean_bench = bench_name.strip() if bench_name and bench_name.strip() else None
    clean_room = courtroom_number.strip() if courtroom_number and courtroom_number.strip() else None

    new_row = CourtVcEndpoint(
        company_id=context.company.id,
        court_name=court_name.strip()[:255],
        normalized_court_name=norm_court[:255],
        bench_name=clean_bench[:255] if clean_bench else None,
        courtroom_number=clean_room[:80] if clean_room else None,
        platform_name=platform[:80],
        meeting_url=valid_meeting_url,
        meeting_id=meeting_id.strip()[:120] if meeting_id and meeting_id.strip() else None,
        access_instructions=(
            access_instructions.strip()[:2000]
            if access_instructions and access_instructions.strip()
            else None
        ),
        is_portal_only=bool(is_portal_only),
        source_name=(source_name or "Admin-entered VC link").strip()[:160],
        source_url=valid_source_url,
        source_published_on=source_published_on,
        last_verified_at=now if verification_status == "verified" else None,
        verification_status=verification_status,
        effective_from=effective_from,
        effective_to=effective_to,
        is_active=True,
        created_by_membership_id=context.membership.id,
    )
    session.add(new_row)
    session.flush()

    # Supersede prior active tenant endpoints for the exact same (court, bench, courtroom)
    # while keeping full history intact.
    prior_rows = list(
        session.scalars(
            select(CourtVcEndpoint).where(
                CourtVcEndpoint.company_id == context.company.id,
                CourtVcEndpoint.id != new_row.id,
                CourtVcEndpoint.normalized_court_name == norm_court,
                CourtVcEndpoint.is_active.is_(True),
            )
        ).all()
    )
    superseded_ids: list[str] = []
    for old in prior_rows:
        if _norm(old.bench_name) == _norm(clean_bench) and _norm(old.courtroom_number) == _norm(
            clean_room
        ):
            old.is_active = False
            old.superseded_by_id = new_row.id
            session.add(old)
            superseded_ids.append(old.id)

    record_from_context(
        session,
        context,
        action="court_vc_endpoint.saved",
        target_type="court_vc_endpoint",
        target_id=new_row.id,
        metadata={
            "court_name": new_row.court_name,
            "bench_name": new_row.bench_name,
            "courtroom_number": new_row.courtroom_number,
            "platform_name": new_row.platform_name,
            "verification_status": new_row.verification_status,
            "superseded_ids": superseded_ids,
        },
    )
    session.commit()
    session.refresh(new_row)
    return serialize_vc_endpoint(new_row)
