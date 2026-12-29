"""Live Courtroom Display Board tracker for Indian courts & tribunals (Phase 4).

Polls verified, unauthenticated, zero-CAPTCHA official display board feeds during
court hours (10:00–16:59 IST) with strict robots.txt checks, bounded timeouts,
60-second shared ``ExternalProviderCache`` caching, and concurrent fetching:

1. **High Court of Delhi** (`delhi_hc_board`):
   ``GET https://delhihighcourt.nic.in/app/physical-display-board?draw=1&start=0&length=100``
   with ``X-Requested-With: XMLHttpRequest`` (pure JSON across all 60 courtrooms).
2. **NCLAT** (`nclat_board`):
   ``GET https://nclat.nic.in/display-board/user-display-board/get-list``
   (pure JSON across Principal Bench & Chennai Bench).
3. **NCLT** (`nclt_board`):
   ``GET https://nclt.gov.in/dBWeb/?locationCode=<1,6,5,8,10,16>``
   (HTML table across major benches: New Delhi, Mumbai, Chennai, Bengaluru,
   Hyderabad, Kolkata).
4. **Telangana High Court** (`telangana_hc_board`):
   ``GET https://causelist.tshc.gov.in/live-status``
   (HTML live court-hall table; reachable from ``asia-south1`` Mumbai).

Matches running item numbers against today's workspace cause-list listings and
scheduled hearings, emitting deduplicated ``display_board_approaching`` (<=5 items
away) and ``display_board_on_board`` (0 items away) alerts across In-App, Email,
and opt-in WhatsApp/SMS!
"""

from __future__ import annotations

import json
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import UTC, date, datetime
from html.parser import HTMLParser
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    Matter,
    MatterHearing,
    MatterHearingStatus,
)
from caseops_api.schemas.cause_lists import (
    DisplayBoardProximityLiteral,
    LiveDisplayBoardCourtItem,
    LiveDisplayBoardMatterMatch,
    LiveDisplayBoardResponse,
    OfficialCauseListNotificationSummaryRecord,
)
from caseops_api.services.cause_list_notifications import (
    CauseListNotificationSummary,
    dispatch_queued_cause_list_intents,
    enqueue_display_board_alert,
)
from caseops_api.services.causelist_official_fetchers import (
    CHALLENGE_MARKERS,
    MAX_ROBOTS_BYTES,
    REFUSED_STATUS,
    USER_AGENT,
)
from caseops_api.services.external_provider_cache import (
    get_cached_json,
    make_cache_key,
    upsert_cached_json,
)
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.official_cause_lists import (
    _courts_compatible,
    _merge_notification_summaries,
    load_latest_official_matches_for_rows,
    official_entry_effective_values,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import DEFAULT_TENANT_TIMEZONE, tenant_today

DISPLAY_BOARD_PROVIDER = "official-display-board"
DISPLAY_BOARD_RESOURCE = "live_board"
DISPLAY_BOARD_CACHE_TTL_SECONDS = 60
DISPLAY_BOARD_TIMEOUT = httpx.Timeout(12.0, connect=6.0, read=10.0)
MAX_BOARD_BYTES = 2 * 1024 * 1024

_ROMAN_TO_INT: dict[str, int] = {
    "I": 1,
    "II": 2,
    "III": 3,
    "IV": 4,
    "V": 5,
    "VI": 6,
    "VII": 7,
    "VIII": 8,
    "IX": 9,
    "X": 10,
    "XI": 11,
    "XII": 12,
    "XIII": 13,
    "XIV": 14,
    "XV": 15,
    "XVI": 16,
    "XVII": 17,
    "XVIII": 18,
    "XIX": 19,
    "XX": 20,
}
_INT_RE = re.compile(r"(\d{1,5})")
_TAG_STRIP_RE = re.compile(r"<[^>]+>")


@dataclass(frozen=True, slots=True)
class DisplayBoardPortal:
    portal_key: str
    court_name: str
    origin: str
    feed_url: str
    page_url: str
    mode: str  # "dhc_json" | "nclat_json" | "nclt_html" | "tshc_html"


DISPLAY_BOARD_PORTALS: tuple[DisplayBoardPortal, ...] = (
    DisplayBoardPortal(
        portal_key="delhi_hc_board",
        court_name="High Court of Delhi",
        origin="https://delhihighcourt.nic.in",
        feed_url="https://delhihighcourt.nic.in/app/physical-display-board?draw=1&start=0&length=100",
        page_url="https://delhihighcourt.nic.in/app/physical-display-board",
        mode="dhc_json",
    ),
    DisplayBoardPortal(
        portal_key="nclat_board",
        court_name="National Company Law Appellate Tribunal (NCLAT)",
        origin="https://nclat.nic.in",
        feed_url="https://nclat.nic.in/display-board/user-display-board/get-list",
        page_url="https://nclat.nic.in/display-board/",
        mode="nclat_json",
    ),
    DisplayBoardPortal(
        portal_key="nclt_board",
        court_name="National Company Law Tribunal (NCLT)",
        origin="https://nclt.gov.in",
        feed_url="https://nclt.gov.in/dBWeb/",
        page_url="https://nclt.gov.in/dBWeb/",
        mode="nclt_html",
    ),
    DisplayBoardPortal(
        portal_key="telangana_hc_board",
        court_name="High Court for the State of Telangana",
        origin="https://causelist.tshc.gov.in",
        feed_url="https://causelist.tshc.gov.in/live-status",
        page_url="https://causelist.tshc.gov.in/live-status",
        mode="tshc_html",
    ),
)

_NCLT_MAJOR_BENCHES: tuple[tuple[str, str], ...] = (
    ("1", "New Delhi"),
    ("6", "Mumbai"),
    ("5", "Chennai"),
    ("8", "Bengaluru"),
    ("10", "Hyderabad"),
    ("16", "Kolkata"),
)


class _SimpleTableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: list[list[str]] = []
        self._in_tr = False
        self._in_td = False
        self._buf: list[str] = []
        self._row: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        _ = attrs
        if tag == "tr":
            self._in_tr = True
            self._row = []
        elif tag in {"td", "th"} and self._in_tr:
            self._in_td = True
            self._buf = []

    def handle_endtag(self, tag: str) -> None:
        if tag in {"td", "th"} and self._in_td:
            self._row.append(" ".join("".join(self._buf).split()))
            self._in_td = False
            self._buf = []
        elif tag == "tr" and self._in_tr:
            if any(self._row):
                self.rows.append(self._row)
            self._in_tr = False
            self._row = []

    def handle_data(self, data: str) -> None:
        if self._in_td:
            self._buf.append(data)


def normalize_courtroom_key(raw: str | None) -> str:
    """Normalize 'Court No. 04', 'COURT IV', 'Chairperson Court', '4' -> canonical key."""
    text = " ".join((raw or "").strip().upper().replace(".", " ").replace("-", " ").split())
    if not text:
        return ""
    if "CHAIRPERSON" in text or "CHIEF JUSTICE" in text:
        return "1"
    for prefix in ("COURT NO", "COURT HALL NO", "COURT HALL", "COURT", "ROOM NO", "ROOM"):
        if text.startswith(prefix + " "):
            text = text[len(prefix) :].strip()
    if text in _ROMAN_TO_INT:
        return str(_ROMAN_TO_INT[text])
    m = _INT_RE.search(text)
    if m:
        return str(int(m.group(1)))
    return text[:24]


def parse_item_int(raw: str | None) -> int | None:
    cleaned = " ".join((raw or "").strip().split())
    if not cleaned or cleaned in {"*", "-", "--", "NA", "N/A", "NONE", "NIL"}:
        return None
    m = _INT_RE.search(cleaned)
    if not m:
        return None
    val = int(m.group(1))
    if 1900 <= val <= 2100:
        return None
    return val


def _clean_html_text(raw: object) -> str | None:
    if raw is None:
        return None
    cleaned = " ".join(_TAG_STRIP_RE.sub(" ", str(raw)).split())
    if not cleaned or cleaned in {"*", "-", "--", "NA", "N/A"}:
        return None
    return cleaned[:240]


def _check_challenge(content_type: str, body: bytes) -> bool:
    if "html" not in content_type.lower() and not body.lstrip().startswith(b"<"):
        return False
    head = body[:8192].decode("utf-8", errors="ignore").lower()
    return any(marker in head for marker in CHALLENGE_MARKERS)


def _robots_allowed(client: httpx.Client, url: str) -> bool:
    parsed = urlparse(url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    try:
        resp = client.get(f"{origin}/robots.txt", headers={"User-Agent": USER_AGENT})
        if resp.status_code == 200 and len(resp.content) <= MAX_ROBOTS_BYTES:
            rp = RobotFileParser()
            rp.parse(resp.text.splitlines())
            return rp.can_fetch(USER_AGENT, url)
    except httpx.HTTPError:
        return True
    return True


def _bounded_get(
    client: httpx.Client, url: str, *, extra_headers: dict[str, str] | None = None
) -> tuple[int, str, bytes]:
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json,text/html,*/*;q=0.8"}
    if extra_headers:
        headers.update(extra_headers)
    with client.stream("GET", url, headers=headers) as resp:
        if resp.status_code in REFUSED_STATUS:
            raise RuntimeError(f"http_refused:{resp.status_code}")
        if resp.status_code >= 400:
            raise RuntimeError(f"http_error:{resp.status_code}")
        buf = bytearray()
        for chunk in resp.iter_bytes():
            if len(buf) + len(chunk) > MAX_BOARD_BYTES:
                raise RuntimeError("response_too_large")
            buf.extend(chunk)
        body = bytes(buf)
        ct = resp.headers.get("content-type", "")
        if _check_challenge(ct, body):
            raise RuntimeError("challenge_detected")
        return resp.status_code, ct, body


def parse_dhc_display_board_json(
    payload: dict[str, object], *, page_url: str, now: datetime
) -> list[LiveDisplayBoardCourtItem]:
    rows = payload.get("data")
    if not isinstance(rows, list):
        return []
    out: list[LiveDisplayBoardCourtItem] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        court_no = _clean_html_text(
            row.get("disp_court_no") or row.get("court_no") or row.get("court")
        )
        if not court_no:
            continue
        raw_item = str(row.get("item") or "").strip()
        running_item = None if raw_item in {"", "*", "-", "NA", "N/A"} else raw_item[:40]
        case_no = _clean_html_text(row.get("case_no"))
        title = _clean_html_text(row.get("party_name") or row.get("judge_name"))
        session_status = "in_session" if running_item else "not_in_session"
        out.append(
            LiveDisplayBoardCourtItem(
                portal_key="delhi_hc_board",
                court_name="High Court of Delhi",
                bench_name="Principal Seat",
                court_number=court_no[:40],
                running_item_number=running_item,
                running_case_number=case_no,
                running_case_title=title,
                session_status=session_status,
                source_url=page_url,
                updated_at=now,
            )
        )
    return out


def parse_nclat_display_board_json(
    payload: dict[str, object], *, page_url: str, now: datetime
) -> list[LiveDisplayBoardCourtItem]:
    data = payload.get("data")
    cases = data.get("cases") if isinstance(data, dict) else None
    if not isinstance(cases, list):
        return []
    out: list[LiveDisplayBoardCourtItem] = []
    for row in cases:
        if not isinstance(row, dict):
            continue
        court_no = _clean_html_text(row.get("court_number") or row.get("court_name"))
        if not court_no:
            continue
        bench = _clean_html_text(row.get("bench_name")) or "Principal Bench"
        running_item = _clean_html_text(row.get("item_number"))
        case_type = _clean_html_text(row.get("case_type"))
        case_no = _clean_html_text(row.get("case_number"))
        case_year = _clean_html_text(row.get("case_year"))
        combined_case = (
            " ".join(p for p in (case_type, case_no, case_year) if p)
            if (case_no or case_type)
            else None
        )
        title = _clean_html_text(row.get("case_title") or row.get("court_name"))
        is_pass_over = bool(row.get("is_pass_over"))
        if is_pass_over:
            status = "pass_over"
        elif running_item:
            status = "in_session"
        else:
            status = "not_in_session"
        out.append(
            LiveDisplayBoardCourtItem(
                portal_key="nclat_board",
                court_name="National Company Law Appellate Tribunal (NCLAT)",
                bench_name=bench,
                court_number=court_no[:40],
                running_item_number=running_item,
                running_case_number=combined_case[:120] if combined_case else None,
                running_case_title=title,
                session_status=status,
                source_url=page_url,
                updated_at=now,
            )
        )
    return out


def parse_html_display_board_table(
    html_text: str,
    *,
    portal_key: str,
    court_name: str,
    bench_name: str | None,
    page_url: str,
    now: datetime,
) -> list[LiveDisplayBoardCourtItem]:
    parser = _SimpleTableParser()
    parser.feed(html_text)
    out: list[LiveDisplayBoardCourtItem] = []
    for cells in parser.rows:
        if len(cells) < 2:
            continue
        first_lower = cells[0].lower()
        if "court" in first_lower and ("item" in cells[1].lower() or "sr" in cells[1].lower()):
            continue
        court_no = _clean_html_text(cells[0])
        if not court_no:
            continue
        running_item = _clean_html_text(cells[1])
        case_no = _clean_html_text(cells[2]) if len(cells) >= 3 else None
        title = _clean_html_text(cells[3]) if len(cells) >= 4 else None
        out.append(
            LiveDisplayBoardCourtItem(
                portal_key=portal_key,
                court_name=court_name,
                bench_name=bench_name,
                court_number=court_no[:40],
                running_item_number=running_item,
                running_case_number=case_no,
                running_case_title=title,
                session_status="in_session" if running_item else "not_in_session",
                source_url=page_url,
                updated_at=now,
            )
        )
    return out


def _fetch_single_display_board(
    portal: DisplayBoardPortal,
    *,
    transport: httpx.BaseTransport | None = None,
) -> list[LiveDisplayBoardCourtItem]:
    now = datetime.now(UTC)
    with httpx.Client(
        timeout=DISPLAY_BOARD_TIMEOUT,
        follow_redirects=False,
        transport=transport,
    ) as client:
        if not _robots_allowed(client, portal.feed_url):
            raise RuntimeError("robots_disallowed")

        if portal.mode == "dhc_json":
            _st, _ct, body = _bounded_get(
                client,
                portal.feed_url,
                extra_headers={
                    "X-Requested-With": "XMLHttpRequest",
                    "Accept": "application/json, text/javascript, */*; q=0.01",
                },
            )
            return parse_dhc_display_board_json(
                json.loads(body.decode("utf-8", errors="ignore")),
                page_url=portal.page_url,
                now=now,
            )

        if portal.mode == "nclat_json":
            _st, _ct, body = _bounded_get(client, portal.feed_url)
            return parse_nclat_display_board_json(
                json.loads(body.decode("utf-8", errors="ignore")),
                page_url=portal.page_url,
                now=now,
            )

        if portal.mode == "nclt_html":
            items: list[LiveDisplayBoardCourtItem] = []
            for loc_code, bench_label in _NCLT_MAJOR_BENCHES:
                bench_url = f"{portal.feed_url}?locationCode={loc_code}"
                try:
                    _st, _ct, body = _bounded_get(client, bench_url)
                except Exception:  # noqa: BLE001 - isolate single bench outage
                    continue
                items.extend(
                    parse_html_display_board_table(
                        body.decode("utf-8", errors="ignore"),
                        portal_key=portal.portal_key,
                        court_name=portal.court_name,
                        bench_name=bench_label,
                        page_url=bench_url,
                        now=now,
                    )
                )
            return items

        _st, _ct, body = _bounded_get(client, portal.feed_url)
        return parse_html_display_board_table(
            body.decode("utf-8", errors="ignore"),
            portal_key=portal.portal_key,
            court_name=portal.court_name,
            bench_name=None,
            page_url=portal.page_url,
            now=now,
        )


def fetch_all_live_display_boards(
    session: Session,
    *,
    force_refresh: bool = False,
    portals: tuple[DisplayBoardPortal, ...] = DISPLAY_BOARD_PORTALS,
    transport: httpx.BaseTransport | None = None,
) -> tuple[list[LiveDisplayBoardCourtItem], list[str], dict[str, str], bool]:
    """Fetch all official live courtroom display boards with 60s shared caching."""
    cache_key = make_cache_key("v1", *[p.portal_key for p in portals])
    if not force_refresh:
        cached = get_cached_json(
            session,
            provider=DISPLAY_BOARD_PROVIDER,
            resource_kind=DISPLAY_BOARD_RESOURCE,
            cache_key=cache_key,
        )
        if cached is not None:
            raw_items = cached.payload.get("courtrooms") or []
            items = [
                LiveDisplayBoardCourtItem.model_validate(row)
                for row in raw_items
                if isinstance(row, dict)
            ]
            checked = [str(p) for p in (cached.payload.get("portals_checked") or [])]
            unavail = {
                str(k): str(v)
                for k, v in (cached.payload.get("portals_unavailable") or {}).items()
            }
            return items, checked, unavail, True

    all_items: list[LiveDisplayBoardCourtItem] = []
    portals_checked: list[str] = [p.portal_key for p in portals]
    portals_unavailable: dict[str, str] = {}

    with ThreadPoolExecutor(max_workers=min(4, max(1, len(portals)))) as pool:
        future_map = {
            pool.submit(_fetch_single_display_board, portal, transport=transport): portal
            for portal in portals
        }
        for fut in as_completed(future_map):
            portal = future_map[fut]
            try:
                rows = fut.result()
                all_items.extend(rows)
            except Exception as exc:  # noqa: BLE001 - isolate single display board outage
                portals_unavailable[portal.portal_key] = str(exc)[:120] or type(exc).__name__

    all_items.sort(
        key=lambda r: (r.court_name, r.bench_name or "", normalize_courtroom_key(r.court_number))
    )
    upsert_cached_json(
        session,
        provider=DISPLAY_BOARD_PROVIDER,
        resource_kind=DISPLAY_BOARD_RESOURCE,
        cache_key=cache_key,
        canonical_ref="official_display_boards",
        payload={
            "courtrooms": [item.model_dump(mode="json") for item in all_items],
            "portals_checked": portals_checked,
            "portals_unavailable": portals_unavailable,
        },
        ttl_seconds=DISPLAY_BOARD_CACHE_TTL_SECONDS,
        now=datetime.now(UTC),
    )
    return all_items, portals_checked, portals_unavailable, False


def classify_item_proximity(
    listed_item: str | None, running_item: str | None
) -> tuple[int | None, DisplayBoardProximityLiteral]:
    listed_int = parse_item_int(listed_item)
    running_int = parse_item_int(running_item)
    if listed_int is None or running_int is None:
        return None, "unknown"
    delta = listed_int - running_int
    if delta == 0:
        return 0, "on_board"
    if 1 <= delta <= 5:
        return delta, "approaching"
    if delta > 5:
        return delta, "waiting"
    return delta, "passed"


def get_live_display_boards_for_workspace(
    session: Session,
    *,
    context: SessionContext,
    listing_date: date | None = None,
    force_refresh: bool = False,
    trigger_alerts: bool = False,
    transport: httpx.BaseTransport | None = None,
    prefetched: (
        tuple[list[LiveDisplayBoardCourtItem], list[str], dict[str, str], bool] | None
    ) = None,
) -> LiveDisplayBoardResponse:
    """Return live courtroom status matched against today's workspace hearings & cause lists."""
    target_date = listing_date or tenant_today(DEFAULT_TENANT_TIMEZONE)
    if prefetched is not None:
        courtrooms, portals_checked, portals_unavailable, from_cache = prefetched
    else:
        (
            courtrooms,
            portals_checked,
            portals_unavailable,
            from_cache,
        ) = fetch_all_live_display_boards(
            session, force_refresh=force_refresh, transport=transport
        )

    visible_matters = list(
        session.scalars(
            select(Matter).where(
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                Matter.status.in_(("intake", "active", "on_hold")),
                visible_matters_filter(session, context=context),
            )
        ).all()
    )
    matters_by_id = {m.id: m for m in visible_matters}
    matter_ids = set(matters_by_id)

    # Collect today's workspace listings (official cause-list entries + scheduled hearings).
    official_matches = load_latest_official_matches_for_rows(
        session,
        company_id=context.company.id,
        matter_ids=matter_ids,
        date_from=target_date,
        date_to=target_date,
    )
    hearings = (
        list(
            session.scalars(
                select(MatterHearing).where(
                    MatterHearing.company_id == context.company.id,
                    MatterHearing.matter_id.in_(list(matter_ids)),
                    MatterHearing.hearing_on == target_date,
                    MatterHearing.status != MatterHearingStatus.CANCELLED.value,
                    MatterHearing.cancelled_by_matter_disposal.is_(False),
                )
            ).all()
        )
        if matter_ids
        else []
    )

    listings_by_matter: dict[str, tuple[str, str, str, str]] = {}
    for (mid, _dt), (snap, entry) in official_matches.items():
        eff_item, eff_court, _, _, _ = official_entry_effective_values(entry)
        matter = matters_by_id.get(mid)
        bench_hint = (
            getattr(snap, "bench_name", None)
            or (matter.forum_city if matter else None)
            or (matter.forum_state if matter else None)
            or ""
        ).strip()
        if eff_court and eff_item:
            listings_by_matter[mid] = (snap.court_name, eff_court, eff_item, bench_hint)
    for hearing in hearings:
        if hearing.matter_id in listings_by_matter:
            continue
        matter = matters_by_id.get(hearing.matter_id)
        court_name = (hearing.forum_name or (matter.court_name if matter else "") or "").strip()
        court_no = (
            hearing.court_number or (matter.court_forum_number if matter else "") or ""
        ).strip()
        item_no = (hearing.item_number or (matter.item_number if matter else "") or "").strip()
        bench_hint = (
            (matter.forum_city if matter else None)
            or (matter.forum_state if matter else None)
            or ""
        ).strip()
        if court_name and court_no and item_no:
            listings_by_matter[hearing.matter_id] = (court_name, court_no, item_no, bench_hint)

    matched_out: list[LiveDisplayBoardMatterMatch] = []
    notify_summary = CauseListNotificationSummary()

    def _bench_matches(hint: str, room_bench: str | None) -> bool:
        h = hint.strip().lower()
        b = (room_bench or "").strip().lower()
        if not h or not b:
            return False
        if h in b or b in h:
            return True
        if ("delhi" in h and "delhi" in b) or ("bombay" in h and "mumbai" in b) or (
            "mumbai" in h and "bombay" in b
        ):
            return True
        return False

    for mid, (matter_court, matter_room, listed_item, bench_hint) in listings_by_matter.items():
        matter = matters_by_id.get(mid)
        if matter is None:
            continue
        norm_room = normalize_courtroom_key(matter_room)
        if not norm_room:
            continue
        # Match live display board courtrooms, respecting bench on multi-bench courts.
        candidate_rooms = [
            room
            for room in courtrooms
            if _courts_compatible(matter_court, room.court_name)
            and normalize_courtroom_key(room.court_number) == norm_room
        ]
        if not candidate_rooms:
            continue
        distinct_benches = {
            (r.bench_name or "").strip().lower()
            for r in candidate_rooms
            if (r.bench_name or "").strip()
        }
        if len(distinct_benches) > 1:
            board_hit = next(
                (r for r in candidate_rooms if _bench_matches(bench_hint, r.bench_name)),
                None,
            )
        elif bench_hint and distinct_benches:
            board_hit = next(
                (r for r in candidate_rooms if _bench_matches(bench_hint, r.bench_name)),
                None,
            )
        else:
            board_hit = candidate_rooms[0]
        if board_hit is None:
            continue

        items_away, proximity = classify_item_proximity(
            listed_item, board_hit.running_item_number
        )
        matched_out.append(
            LiveDisplayBoardMatterMatch(
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                court_name=board_hit.court_name,
                court_number=board_hit.court_number,
                listed_item_number=listed_item,
                running_item_number=board_hit.running_item_number,
                items_away=items_away,
                proximity_status=proximity,
                source_url=board_hit.source_url,
            )
        )
        if (
            trigger_alerts
            and items_away is not None
            and 0 <= items_away <= 5
            and board_hit.running_item_number
        ):
            part = enqueue_display_board_alert(
                session,
                context=context,
                matter=matter,
                listing_date_iso=target_date.isoformat(),
                court_name=board_hit.court_name,
                court_number=board_hit.court_number,
                listed_item=listed_item,
                running_item=board_hit.running_item_number,
                items_away=items_away,
            )
            _merge_notification_summaries(notify_summary, part)

    session.commit()
    if trigger_alerts and notify_summary.queued_intent_ids:
        dispatch_queued_cause_list_intents(
            company_id=context.company.id,
            summary=notify_summary,
            session=session,
        )

    matched_out.sort(
        key=lambda m: (
            0
            if m.proximity_status == "on_board"
            else 1
            if m.proximity_status == "approaching"
            else 2
            if m.proximity_status == "waiting"
            else 3,
            m.items_away if m.items_away is not None else 9999,
            m.matter_code,
        )
    )
    return LiveDisplayBoardResponse(
        listing_date=target_date,
        checked_at=datetime.now(UTC),
        from_cache=from_cache,
        portals_checked=portals_checked,
        portals_unavailable=portals_unavailable,
        courtrooms=courtrooms,
        matched_matters=matched_out,
        notifications=OfficialCauseListNotificationSummaryRecord(
            changes_detected=notify_summary.changes_detected,
            change_kinds=notify_summary.change_kinds,
            intents_enqueued=notify_summary.intents_enqueued,
            intents_dispatched=notify_summary.intents_dispatched,
            channel_counts=notify_summary.channel_counts,
            portal_intents_enqueued=notify_summary.portal_intents_enqueued,
        ),
    )
