"""Curated Indian court video-conferencing directory and HTTPS URL validation (MOM-005)."""

from __future__ import annotations

from dataclasses import dataclass
from urllib.parse import urlparse


@dataclass(frozen=True, slots=True)
class CourtVcDirectoryEntry:
    id: str
    court_name: str
    platform: str
    url: str
    aliases: tuple[str, ...]
    notes: str


COURT_VC_DIRECTORY: tuple[CourtVcDirectoryEntry, ...] = (
    CourtVcDirectoryEntry(
        id="cisco-webex",
        court_name="Cisco Webex (Virtual Court / VC Session)",
        platform="Cisco Webex",
        url="https://www.webex.com/",
        aliases=("webex", "cisco", "cisco webex", "vc", "virtual court"),
        notes="Official Cisco Webex portal used by Supreme Court, High Courts, and NCLT benches.",
    ),
    CourtVcDirectoryEntry(
        id="supreme-court-india",
        court_name="Supreme Court of India",
        platform="Cisco Webex / SCI VC Portal",
        url="https://vc.sci.gov.in/",
        aliases=("supreme court", "sci", "sc", "supreme court of india"),
        notes="Supreme Court of India virtual court / hybrid hearing video-conferencing portal.",
    ),
    CourtVcDirectoryEntry(
        id="delhi-high-court",
        court_name="Delhi High Court",
        platform="Cisco Webex / DHC Virtual Court",
        url="https://delhihighcourt.nic.in/virtual-court",
        aliases=("delhi high court", "dhc", "high court of delhi"),
        notes="Delhi High Court video-conferencing & hybrid hearing links.",
    ),
    CourtVcDirectoryEntry(
        id="bombay-high-court",
        court_name="Bombay High Court",
        platform="Cisco Webex / BHC VC",
        url="https://bombayhighcourt.nic.in/",
        aliases=("bombay high court", "bhc", "high court of bombay", "mumbai high court"),
        notes="Bombay High Court official portal and bench VC session directory.",
    ),
    CourtVcDirectoryEntry(
        id="madras-high-court",
        court_name="Madras High Court",
        platform="Microsoft Teams / Cisco Webex",
        url="https://www.mhc.tn.gov.in/",
        aliases=("madras high court", "mhc", "chennai high court"),
        notes="Madras High Court official virtual hearing portal.",
    ),
    CourtVcDirectoryEntry(
        id="karnataka-high-court",
        court_name="High Court of Karnataka",
        platform="Zoom / Karnataka Judiciary VC",
        url="https://karnatakajudiciary.kar.nic.in/",
        aliases=("karnataka high court", "high court of karnataka", "bengaluru high court"),
        notes="High Court of Karnataka official video-conferencing portal.",
    ),
    CourtVcDirectoryEntry(
        id="calcutta-high-court",
        court_name="Calcutta High Court",
        platform="Calcutta HC VC Portal",
        url="https://www.calcuttahighcourt.gov.in/",
        aliases=("calcutta high court", "kolkata high court", "high court at calcutta"),
        notes="Calcutta High Court official portal and VC cause-list links.",
    ),
    CourtVcDirectoryEntry(
        id="gujarat-high-court",
        court_name="High Court of Gujarat",
        platform="Gujarat HC VC / Hybrid Hearing",
        url="https://gujarathighcourt.nic.in/",
        aliases=("gujarat high court", "high court of gujarat", "ahmedabad high court"),
        notes="High Court of Gujarat official portal and hybrid hearing VC links.",
    ),
    CourtVcDirectoryEntry(
        id="nclt",
        court_name="National Company Law Tribunal (NCLT)",
        platform="Cisco Webex",
        url="https://nclt.gov.in/",
        aliases=("nclt", "national company law tribunal", "nclat"),
        notes="NCLT / NCLAT bench Cisco Webex hearing links published with daily cause lists.",
    ),
    CourtVcDirectoryEntry(
        id="ncdrc",
        court_name="National Consumer Disputes Redressal Commission (NCDRC)",
        platform="Cisco Webex / NIC VC",
        url="https://ncdrc.nic.in/",
        aliases=("ncdrc", "consumer commission", "consumer forum"),
        notes="NCDRC official virtual hearing & cause-list portal.",
    ),
    CourtVcDirectoryEntry(
        id="ecourts-district",
        court_name="District & Taluka Courts (eCourts India)",
        platform="NIC VC / Cisco Webex / eCourts",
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
    ),
)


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
    needle = (court_query or "").strip().lower()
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
            # Always keep Cisco Webex prominently accessible as a fallback platform.
            score = 30
        scored.append((-score, idx, entry))
    scored.sort(key=lambda item: (item[0], item[1]))
    return [entry for _, _, entry in scored]


def resolve_default_vc_url(court_name: str | None) -> str | None:
    """Return the best-matching curated court VC link (or None when no court matches)."""
    needle = (court_name or "").strip().lower()
    if not needle:
        return None
    for entry in COURT_VC_DIRECTORY:
        if entry.id == "cisco-webex":
            continue
        court_lower = entry.court_name.lower()
        if needle in court_lower or court_lower in needle or any(
            alias in needle for alias in entry.aliases
        ):
            return entry.url
    return None
