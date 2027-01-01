"""Lawful eCourtsIndia Partner Cause-List API adapter with shared caching.

Implements the verified eCourtsIndia Partner Cause-List endpoints for India's
8,000+ District & Taluka courts without touching any CAPTCHA-gated portal:

- ``GET /api/partner/causelist/available-dates`` (FREE, INR 0): pre-check
  whether cause lists exist for a court/date before any paid sweep.
- ``POST /api/partner/causelist/cnr/batch`` (INR 0.10 / 10 paise per CNR,
  up to 100 CNRs per request): batch-check active workspace CNRs.
- ``GET /api/partner/causelist/search`` (advocate / party / judge / courtroom
  sweep, bounded to 200 results).

Every response is cached in ``external_provider_cache`` so repeated checks or
multiple workspaces tracking the same CNR/date pay at most once within the
configured TTL (default 15 minutes). Automated test runs
(``paid_providers_blocked_for_request()``) and blocked QA company slugs fail
closed with zero external network calls.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any

import httpx
from sqlalchemy.orm import Session

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.services.external_provider_cache import (
    get_cached_json,
    make_cache_key,
    normalize_search_text,
    upsert_cached_json,
)

PROVIDER_KEY = "ecourtsindia"
RESOURCE_DATES = "causelist_dates"
RESOURCE_CNR_LISTING = "causelist_cnr"
RESOURCE_SEARCH = "causelist_search"
MAX_CNRS_PER_BATCH = 100
COST_PER_CNR_PAISE = 10
REQUEST_TIMEOUT_SECONDS = 30.0
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
_DECODED_BODY_HEADERS = ("content-encoding", "content-length", "transfer-encoding")


class CauseListProviderError(RuntimeError):
    """Non-fatal cause-list partner API transport or schema error."""

    def __init__(self, message: str, *, http_status_code: int | None = None) -> None:
        super().__init__(message)
        self.http_status_code = http_status_code


@dataclass(frozen=True, slots=True)
class CauseListAvailableDatesResult:
    dates: list[date]
    source_cached: bool = False
    raw_count: int = 0


@dataclass(frozen=True, slots=True)
class CauseListBatchItem:
    cnr_number: str
    listing_date: date
    court_name: str
    list_type: str = "daily"
    bench_name: str | None = None
    court_number: str | None = None
    item_number: str | None = None
    judge_name: str | None = None
    case_type: str | None = None
    case_number: str | None = None
    case_year: int | None = None
    case_title: str | None = None
    purpose: str | None = None
    source_url: str | None = None


@dataclass(slots=True)
class CauseListBatchCheckResult:
    items: list[CauseListBatchItem] = field(default_factory=list)
    checked_cnrs: list[str] = field(default_factory=list)
    cache_hits: int = 0
    provider_calls: int = 0
    estimated_cost_minor: int = 0
    skipped_reason: str | None = None


@dataclass(frozen=True, slots=True)
class CauseListProviderReadiness:
    provider_key: str
    display_name: str
    forum_scope: str
    automation_mode: str
    requires_captcha: bool
    configured: bool
    enabled: bool
    cost_note: str
    reason: str | None = None


def _normalize_cnr(raw: str | None) -> str | None:
    cleaned = "".join(ch for ch in (raw or "").upper() if ch.isalnum())
    if len(cleaned) != 16:
        return None
    if not (cleaned[:2].isalpha() and cleaned[-10:].isdigit()):
        return None
    return cleaned


def _parse_iso_date(raw: object) -> date | None:
    if isinstance(raw, date) and not isinstance(raw, datetime):
        return raw
    text = str(raw or "").strip()
    if not text:
        return None
    head = text[:10]
    try:
        return date.fromisoformat(head)
    except ValueError:
        pass
    for fmt in ("%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y"):
        try:
            return datetime.strptime(head, fmt).date()
        except ValueError:
            continue
    return None


def _normalize_list_type(raw: object) -> str:
    text = " ".join(str(raw or "").strip().lower().split())
    for allowed in ("supplementary", "advance", "urgent", "revised", "civil", "criminal", "daily"):
        if allowed in text:
            return allowed
    return "daily"


def _blocked_slugs() -> set[str]:
    raw = get_settings().paid_provider_blocked_company_slugs or ""
    tokens: set[str] = set()
    for part in raw.replace(",", ";").split(";"):
        cleaned = part.strip().lower()
        if cleaned:
            tokens.add(cleaned)
    return tokens


def _ecourts_partner_url(base_url: str, path: str) -> str:
    base = base_url.rstrip("/")
    partner_base = base if base.endswith("/api/partner") else f"{base}/api/partner"
    return f"{partner_base}{path}"


def _buffered_response(streamed: httpx.Response, content: bytes) -> httpx.Response:
    headers = streamed.headers.copy()
    for name in _DECODED_BODY_HEADERS:
        headers.pop(name, None)
    return httpx.Response(
        streamed.status_code,
        headers=headers,
        content=content,
        request=streamed.request,
    )


def _send_partner_request(
    *,
    method: str,
    path: str,
    base_url: str,
    token: str,
    params: dict[str, object] | None = None,
    json_body: dict[str, object] | None = None,
    transport: httpx.BaseTransport | None = None,
) -> dict[str, Any]:
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
    }
    url = _ecourts_partner_url(base_url, path)

    try:
        with (
            httpx.Client(
                timeout=REQUEST_TIMEOUT_SECONDS,
                follow_redirects=False,
                transport=transport,
            ) as client,
            client.stream(
                method,
                url,
                headers=headers,
                params=params,
                json=json_body,
            ) as streamed,
        ):
            buf = bytearray()
            for chunk in streamed.iter_bytes():
                if len(buf) + len(chunk) > MAX_RESPONSE_BYTES:
                    raise CauseListProviderError(
                        "eCourtsIndia cause-list response exceeded size limit."
                    )
                buf.extend(chunk)
            response = _buffered_response(streamed, bytes(buf))
            response.raise_for_status()
    except httpx.TimeoutException as exc:
        raise CauseListProviderError("eCourtsIndia cause-list request timed out.") from exc
    except httpx.HTTPStatusError as exc:
        raise CauseListProviderError(
            f"eCourtsIndia cause-list API returned HTTP {exc.response.status_code}.",
            http_status_code=exc.response.status_code,
        ) from exc
    except httpx.HTTPError as exc:
        raise CauseListProviderError("eCourtsIndia cause-list transport failed.") from exc

    try:
        parsed = json.loads(response.content.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise CauseListProviderError("eCourtsIndia cause-list returned invalid JSON.") from exc
    if not isinstance(parsed, dict):
        raise CauseListProviderError("eCourtsIndia cause-list returned unexpected payload shape.")
    return parsed


def _item_from_row(row: dict[str, Any], *, default_date: date) -> CauseListBatchItem | None:
    cnr = _normalize_cnr(
        str(
            row.get("cnr")
            or row.get("cnr_number")
            or row.get("cnrNumber")
            or row.get("cino")
            or ""
        )
    )
    if not cnr:
        return None
    listing_dt = (
        _parse_iso_date(
            row.get("date")
            or row.get("listing_date")
            or row.get("listingDate")
            or row.get("hearing_date")
            or row.get("hearingDate")
            or row.get("causeListDate")
        )
        or default_date
    )
    raw_court_name = (
        row.get("court_name")
        or row.get("courtName")
        or row.get("court")
        or row.get("court_title")
        or row.get("courtTitle")
        or row.get("establishment_name")
        or row.get("establishmentName")
        or ""
    )
    court_name = (
        " ".join(str(raw_court_name).split())[:255]
        or "District & Taluka Court (eCourtsIndia)"
    )
    raw_year = row.get("case_year") or row.get("caseYear") or row.get("year")
    case_year: int | None = None
    if isinstance(raw_year, int) and 1900 <= raw_year <= 2100:
        case_year = raw_year
    elif isinstance(raw_year, str) and raw_year.strip().isdigit():
        parsed_year = int(raw_year.strip())
        if 1900 <= parsed_year <= 2100:
            case_year = parsed_year

    parties = row.get("parties") or row.get("partyNames") or row.get("party_names")
    title = str(
        row.get("case_title")
        or row.get("caseTitle")
        or row.get("title")
        or ""
    ).strip()
    if not title and isinstance(parties, str):
        title = parties.strip()
    elif not title and isinstance(parties, list):
        title = " v. ".join(str(p).strip() for p in parties if str(p).strip())

    def _opt(key_names: tuple[str, ...], limit: int) -> str | None:
        for k in key_names:
            val = row.get(k)
            if val is not None:
                cleaned = " ".join(str(val).split())[:limit]
                if cleaned:
                    return cleaned
        return None

    court_number = _opt(
        (
            "courtroom_number",
            "courtroomNumber",
            "court_number",
            "courtNumber",
            "court_no",
            "courtNo",
            "court_hall",
            "courtHall",
            "room_no",
            "roomNo",
            "courtroom",
            "courtRoom",
        ),
        120,
    )
    item_number = _opt(
        (
            "item_number",
            "itemNumber",
            "item_no",
            "itemNo",
            "serial_number",
            "serialNumber",
            "serial_no",
            "serialNo",
            "sr_no",
            "srNo",
            "cause_list_item_number",
            "causeListItemNumber",
            "causeListNumber",
            "causeListNo",
        ),
        80,
    )
    judge_name = _opt(
        (
            "judge_name",
            "judgeName",
            "judge",
            "coram",
            "presiding_judge",
            "presidingJudge",
            "bench_name",
            "benchName",
        ),
        255,
    )
    combined_court_judge = _opt(
        ("courtNoAndJudge", "courtNumberAndJudge", "courtAndJudge", "court_and_judge"),
        320,
    )
    if combined_court_judge:
        parts = re.split(r"\s*[-–—:/|]\s*", combined_court_judge, maxsplit=1)
        if len(parts) == 2:
            if not court_number and parts[0].strip():
                court_number = parts[0].strip()[:120]
            if not judge_name and parts[1].strip():
                judge_name = parts[1].strip()[:255]
        elif not court_number and re.search(r"\d", combined_court_judge):
            court_number = combined_court_judge[:120]
        elif not judge_name:
            judge_name = combined_court_judge[:255]

    return CauseListBatchItem(
        cnr_number=cnr,
        listing_date=listing_dt,
        court_name=court_name,
        list_type=_normalize_list_type(
            row.get("list_type")
            or row.get("listType")
            or row.get("cause_list_type")
            or row.get("causeListType")
        ),
        bench_name=_opt(("bench_name", "benchName", "bench"), 255),
        court_number=court_number,
        item_number=item_number,
        judge_name=judge_name,
        case_type=_opt(("case_type", "caseType"), 80),
        case_number=_opt(
            ("case_number", "caseNumber", "case_no", "caseNo", "reg_no", "regNo"),
            160,
        ),
        case_year=case_year,
        case_title=title[:360] if title else None,
        purpose=_opt(("purpose", "stage", "hearingPurpose", "caseStage"), 200),
        source_url=_opt(("source_url", "sourceUrl", "pdf_url", "pdfUrl"), 1024),
    )


def _serialize_item(item: CauseListBatchItem) -> dict[str, Any]:
    return {
        "cnr_number": item.cnr_number,
        "listing_date": item.listing_date.isoformat(),
        "court_name": item.court_name,
        "list_type": item.list_type,
        "bench_name": item.bench_name,
        "court_number": item.court_number,
        "item_number": item.item_number,
        "judge_name": item.judge_name,
        "case_type": item.case_type,
        "case_number": item.case_number,
        "case_year": item.case_year,
        "case_title": item.case_title,
        "purpose": item.purpose,
        "source_url": item.source_url,
    }


def _deserialize_item(payload: dict[str, Any], *, default_date: date) -> CauseListBatchItem | None:
    if not payload.get("listed"):
        return None
    raw = payload.get("item")
    if not isinstance(raw, dict):
        return None
    return _item_from_row(raw, default_date=default_date)


def ecourtsindia_causelist_readiness() -> CauseListProviderReadiness:
    settings = get_settings()
    has_creds = bool(settings.ecourtsindia_api_base_url and settings.ecourtsindia_api_token)
    enabled = bool(
        settings.cause_list_live_sync_enabled and settings.cause_list_ecourtsindia_batch_enabled
    )
    reason: str | None = None
    if not settings.cause_list_live_sync_enabled:
        reason = "Live cause-list sync is off (CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED=false)."
    elif not settings.cause_list_ecourtsindia_batch_enabled:
        reason = "eCourtsIndia cause-list batch connector is disabled."
    elif not has_creds:
        reason = "eCourtsIndia API credentials are not configured."
    return CauseListProviderReadiness(
        provider_key="ecourtsindia_batch_cnr",
        display_name="eCourtsIndia Cause-List Batch API (District & Taluka)",
        forum_scope="8,000+ Indian District & Taluka Courts (30 days ahead)",
        automation_mode="licensed_api",
        requires_captcha=False,
        configured=has_creds,
        enabled=enabled and has_creds,
        cost_note="INR 0.10/CNR (up to 100 CNRs/call); available-dates pre-check is free.",
        reason=reason,
    )


def fetch_causelist_available_dates(
    session: Session,
    *,
    state_code: str | None = None,
    district_code: str | None = None,
    court_code: str | None = None,
    transport: httpx.BaseTransport | None = None,
) -> CauseListAvailableDatesResult:
    """Call FREE ``GET /api/partner/causelist/available-dates`` with shared cache."""
    settings = get_settings()
    if paid_providers_blocked_for_request():
        return CauseListAvailableDatesResult(dates=[], source_cached=False, raw_count=0)
    if not (
        settings.cause_list_live_sync_enabled
        and settings.cause_list_ecourtsindia_batch_enabled
        and settings.ecourtsindia_api_base_url
        and settings.ecourtsindia_api_token
    ):
        return CauseListAvailableDatesResult(dates=[], source_cached=False, raw_count=0)

    cache_key = make_cache_key(
        "dates",
        (state_code or "").strip().upper(),
        (district_code or "").strip().upper(),
        (court_code or "").strip().upper(),
    )
    cached = get_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=RESOURCE_DATES,
        cache_key=cache_key,
    )
    if cached is not None:
        raw_dates = cached.payload.get("dates") or []
        parsed_dates = [d for d in (_parse_iso_date(v) for v in raw_dates) if d is not None]
        return CauseListAvailableDatesResult(
            dates=sorted(set(parsed_dates)),
            source_cached=True,
            raw_count=len(parsed_dates),
        )

    params: dict[str, object] = {}
    if state_code:
        params["state_code"] = state_code.strip()
    if district_code:
        params["district_code"] = district_code.strip()
    if court_code:
        params["court_code"] = court_code.strip()

    body = _send_partner_request(
        method="GET",
        path="/causelist/available-dates",
        base_url=settings.ecourtsindia_api_base_url,
        token=settings.ecourtsindia_api_token,
        params=params or None,
        transport=transport,
    )
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    raw_list = (
        data.get("dates")
        or data.get("available_dates")
        or (body.get("data") if isinstance(body.get("data"), list) else [])
    )
    parsed = sorted(
        {d for d in (_parse_iso_date(v) for v in (raw_list or [])) if d is not None}
    )
    upsert_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=RESOURCE_DATES,
        cache_key=cache_key,
        canonical_ref=f"dates:{state_code or 'all'}:{district_code or 'all'}:{court_code or 'all'}",
        payload={"dates": [d.isoformat() for d in parsed]},
        ttl_seconds=settings.cause_list_cache_ttl_seconds,
        now=datetime.now(UTC),
    )
    return CauseListAvailableDatesResult(dates=parsed, source_cached=False, raw_count=len(parsed))


def _company_slug_blocked_for_causelist(
    company_slug: str | None,
    *,
    interactive: bool,
) -> bool:
    if not company_slug:
        return False
    normalized = company_slug.strip().lower()
    if not normalized:
        return False
    from caseops_api.services.paid_provider_safety import is_automated_qa_bot_company_slug

    if is_automated_qa_bot_company_slug(normalized):
        return True
    if not interactive and normalized in _blocked_slugs():
        return True
    return False


def batch_check_causelist_by_cnrs(
    session: Session,
    *,
    cnrs: list[str],
    listing_date: date,
    company_slug: str | None = None,
    transport: httpx.BaseTransport | None = None,
    interactive: bool = False,
) -> CauseListBatchCheckResult:
    """Check up to N CNRs via cached ``POST /api/partner/causelist/cnr/batch`` (100/call)."""
    result = CauseListBatchCheckResult()
    normalized_cnrs = list(
        dict.fromkeys(c for c in (_normalize_cnr(raw) for raw in cnrs) if c is not None)
    )
    result.checked_cnrs = normalized_cnrs
    if not normalized_cnrs:
        result.skipped_reason = "no_valid_cnrs"
        return result

    if paid_providers_blocked_for_request():
        result.skipped_reason = "automated_test_no_paid_fence"
        return result
    if _company_slug_blocked_for_causelist(company_slug, interactive=interactive):
        result.skipped_reason = "blocked_qa_company_slug"
        return result

    settings = get_settings()
    if not settings.cause_list_live_sync_enabled:
        result.skipped_reason = "live_sync_disabled"
        return result
    if not settings.cause_list_ecourtsindia_batch_enabled:
        result.skipped_reason = "ecourtsindia_batch_disabled"
        return result
    if not (settings.ecourtsindia_api_base_url and settings.ecourtsindia_api_token):
        result.skipped_reason = "ecourtsindia_credentials_missing"
        return result

    uncached_cnrs: list[str] = []
    for cnr in normalized_cnrs:
        cache_key = make_cache_key("cnr", cnr, listing_date.isoformat())
        cached = get_cached_json(
            session,
            provider=PROVIDER_KEY,
            resource_kind=RESOURCE_CNR_LISTING,
            cache_key=cache_key,
        )
        if cached is not None:
            result.cache_hits += 1
            item = _deserialize_item(cached.payload, default_date=listing_date)
            if item is not None:
                result.items.append(item)
        else:
            uncached_cnrs.append(cnr)

    if not uncached_cnrs:
        return result

    now_ts = datetime.now(UTC)
    for start in range(0, len(uncached_cnrs), MAX_CNRS_PER_BATCH):
        chunk = uncached_cnrs[start : start + MAX_CNRS_PER_BATCH]
        result.provider_calls += 1
        result.estimated_cost_minor += len(chunk) * COST_PER_CNR_PAISE
        body = _send_partner_request(
            method="POST",
            path="/causelist/cnr/batch",
            base_url=settings.ecourtsindia_api_base_url,
            token=settings.ecourtsindia_api_token,
            json_body={"cnrs": chunk, "date": listing_date.isoformat()},
            transport=transport,
        )
        data = body.get("data") if isinstance(body.get("data"), dict) else body
        raw_rows = (
            data.get("results")
            or data.get("items")
            or data.get("listings")
            or (body.get("data") if isinstance(body.get("data"), list) else [])
        )
        matched_by_cnr: dict[str, CauseListBatchItem] = {}
        for row in raw_rows or []:
            if not isinstance(row, dict):
                continue
            item = _item_from_row(row, default_date=listing_date)
            if item is not None:
                matched_by_cnr[item.cnr_number] = item

        for cnr in chunk:
            hit = matched_by_cnr.get(cnr)
            cache_key = make_cache_key("cnr", cnr, listing_date.isoformat())
            cache_payload: dict[str, Any] = (
                {"listed": True, "item": _serialize_item(hit)}
                if hit is not None
                else {"listed": False, "item": None}
            )
            upsert_cached_json(
                session,
                provider=PROVIDER_KEY,
                resource_kind=RESOURCE_CNR_LISTING,
                cache_key=cache_key,
                canonical_ref=f"{cnr}:{listing_date.isoformat()}",
                payload=cache_payload,
                ttl_seconds=settings.cause_list_cache_ttl_seconds,
                now=now_ts,
            )
            if hit is not None:
                result.items.append(hit)

    return result


def search_causelist(
    session: Session,
    *,
    listing_date: date,
    query: str | None = None,
    advocate_name: str | None = None,
    party_name: str | None = None,
    court_code: str | None = None,
    company_slug: str | None = None,
    transport: httpx.BaseTransport | None = None,
    interactive: bool = False,
) -> tuple[list[CauseListBatchItem], bool]:
    """Cached ``GET /api/partner/causelist/search`` returning ``(items, from_cache)``."""
    if paid_providers_blocked_for_request():
        return [], False
    if _company_slug_blocked_for_causelist(company_slug, interactive=interactive):
        return [], False
    settings = get_settings()
    if not (
        settings.cause_list_live_sync_enabled
        and settings.cause_list_ecourtsindia_batch_enabled
        and settings.ecourtsindia_api_base_url
        and settings.ecourtsindia_api_token
    ):
        return [], False

    q_norm = normalize_search_text(query)
    adv_norm = normalize_search_text(advocate_name)
    party_norm = normalize_search_text(party_name)
    cc_norm = normalize_search_text(court_code)
    if not any((q_norm, adv_norm, party_norm, cc_norm)):
        return [], False

    cache_key = make_cache_key(
        "search", listing_date.isoformat(), q_norm, adv_norm, party_norm, cc_norm
    )
    cached = get_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=RESOURCE_SEARCH,
        cache_key=cache_key,
    )
    if cached is not None:
        raw_items = cached.payload.get("items") or []
        items = [
            it
            for it in (
                _item_from_row(r, default_date=listing_date)
                for r in raw_items
                if isinstance(r, dict)
            )
            if it is not None
        ]
        return items, True

    params: dict[str, object] = {"date": listing_date.isoformat(), "limit": 200}
    if query:
        params["q"] = query.strip()
    if advocate_name:
        params["advocate"] = advocate_name.strip()
    if party_name:
        params["party"] = party_name.strip()
    if court_code:
        params["court_code"] = court_code.strip()

    body = _send_partner_request(
        method="GET",
        path="/causelist/search",
        base_url=settings.ecourtsindia_api_base_url,
        token=settings.ecourtsindia_api_token,
        params=params,
        transport=transport,
    )
    data = body.get("data") if isinstance(body.get("data"), dict) else body
    raw_rows = (
        data.get("results")
        or data.get("items")
        or (body.get("data") if isinstance(body.get("data"), list) else [])
    )
    items = [
        it
        for it in (
            _item_from_row(r, default_date=listing_date)
            for r in (raw_rows or [])
            if isinstance(r, dict)
        )
        if it is not None
    ]
    upsert_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=RESOURCE_SEARCH,
        cache_key=cache_key,
        canonical_ref=f"search:{listing_date.isoformat()}:{q_norm or adv_norm or party_norm}"[:255],
        payload={"items": [_serialize_item(it) for it in items]},
        ttl_seconds=settings.cause_list_cache_ttl_seconds,
        now=datetime.now(UTC),
    )
    return items, False
