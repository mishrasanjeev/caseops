"""Plug-and-play India & Global Real-Time Trademark API adapters.

Provides three lawful, CAPTCHA-free, fail-closed adapters ready for instant
activation via environment variables / Secret Manager:

1. **Trademark Search Pro India API** (`trademark_search_pro`) —
   7.7M+ IP India trademarks (pre-2014 + pending + registered), phonetic/smart
   search, examination reports, oppositions, hearing schedules, and real-time
   status. Strictly gated behind paid-provider QA fences.
2. **TMSearch.ai Global + India Trademark API** (`tmsearch_ai`) —
   45 IP offices, 64.1M+ marks including 7.38M India (`IN`) and 1.54M WIPO
   Madrid (`WO`) plus US/EU/UK/AU/SG. Uses form-encoded `POST` so the API key
   never leaks in URLs; strictly refuses `TESTAPIKEY` and enforces paid QA fences.
3. **EUIPO Official Trademark Search / TMview API** (`euipo_trademarks`) —
   INR 0 official EUIPO OAuth2 API covering 13M+ European Union & national marks
   (600 searches + 2,000 detail lookups/day on free developer tier).

All responses are cached in `external_provider_cache` (bypassed when
`live_refresh=True`), enforce HTTPS-only origins, `follow_redirects=False`,
strict identifier regex validation, and bounded response byte streaming.
"""

from __future__ import annotations

import json
import re
import threading
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote, urlparse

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
from caseops_api.services.indiacos_ip_provider import (
    IpRegistryProviderReadiness,
    LiveIpRegistryHit,
    _blocked_slugs,
)

REQUEST_TIMEOUT_SECONDS = 25.0
MAX_RESPONSE_BYTES = 6 * 1024 * 1024
_DECODED_BODY_HEADERS = ("content-encoding", "content-length", "transfer-encoding")
_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_SAFE_EUIPO_RSQL_STRIP_RE = re.compile(r'["\';()=*<>\\/\r\n\t]+')

_EUIPO_TOKEN_LOCK = threading.Lock()
_EUIPO_TOKEN_CACHE: dict[str, tuple[str, float]] = {}


def clear_euipo_token_cache() -> None:
    """Clear in-process EUIPO OAuth2 token cache (primarily for unit tests)."""
    with _EUIPO_TOKEN_LOCK:
        _EUIPO_TOKEN_CACHE.clear()


class GlobalIpProviderError(RuntimeError):
    """Non-fatal transport, auth, or payload error from a real-time IP provider."""

    def __init__(self, message: str, *, http_status_code: int | None = None) -> None:
        super().__init__(message)
        self.http_status_code = http_status_code


@dataclass(slots=True)
class GlobalIpSearchResult:
    hits: list[LiveIpRegistryHit] = field(default_factory=list)
    from_cache: bool = False
    provider_calls: int = 0
    skipped_reason: str | None = None


def _clean_str(val: object, limit: int = 300) -> str | None:
    if val is None:
        return None
    cleaned = " ".join(str(val).split())[:limit]
    return cleaned or None


def _validate_https_url(raw_url: str, label: str) -> str:
    parsed = urlparse((raw_url or "").strip())
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise GlobalIpProviderError(f"{label} base URL must be a valid HTTPS origin.")
    return raw_url.rstrip("/")


def _read_bounded_json(
    client: httpx.Client,
    *,
    method: str,
    url: str,
    headers: dict[str, str],
    params: dict[str, object] | None = None,
    data: dict[str, object] | None = None,
    provider_label: str,
) -> dict[str, Any]:
    try:
        with client.stream(
            method,
            url,
            headers=headers,
            params=params,
            data=data,
        ) as streamed:
            buf = bytearray()
            for chunk in streamed.iter_bytes():
                if len(buf) + len(chunk) > MAX_RESPONSE_BYTES:
                    raise GlobalIpProviderError(f"{provider_label} response exceeded size limit.")
                buf.extend(chunk)
            resp_headers = streamed.headers.copy()
            for h in _DECODED_BODY_HEADERS:
                resp_headers.pop(h, None)
            response = httpx.Response(
                streamed.status_code,
                headers=resp_headers,
                content=bytes(buf),
                request=streamed.request,
            )
            if response.status_code == 404:
                return {"results": []}
            response.raise_for_status()
    except httpx.TimeoutException as exc:
        raise GlobalIpProviderError(f"{provider_label} request timed out.") from exc
    except httpx.HTTPStatusError as exc:
        raise GlobalIpProviderError(
            f"{provider_label} returned HTTP {exc.response.status_code}.",
            http_status_code=exc.response.status_code,
        ) from exc
    except httpx.HTTPError as exc:
        raise GlobalIpProviderError(f"{provider_label} transport failed.") from exc

    try:
        parsed = json.loads(response.content.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise GlobalIpProviderError(f"{provider_label} returned invalid JSON.") from exc
    if isinstance(parsed, list):
        return {"results": parsed}
    if not isinstance(parsed, dict):
        raise GlobalIpProviderError(f"{provider_label} returned unexpected JSON shape.")
    return parsed


def _extract_classes(raw: object) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, list):
        out: list[str] = []
        for item in raw[:20]:
            if isinstance(item, dict):
                val = _clean_str(
                    item.get("classNumber") or item.get("class") or item.get("number"), 40
                )
            else:
                val = _clean_str(item, 40)
            if val and val not in out:
                out.append(val)
        return out
    text = str(raw).strip()
    if not text:
        return []
    return [part.strip()[:40] for part in text.replace(";", ",").split(",") if part.strip()][:20]


# ---------------------------------------------------------------------------
# 1. Trademark Search Pro (India 7.7M+ Live IP India API)
# ---------------------------------------------------------------------------


def trademark_search_pro_provider_readiness() -> IpRegistryProviderReadiness:
    settings = get_settings()
    has_creds = bool(
        settings.trademark_search_pro_api_base_url and settings.trademark_search_pro_api_key
    )
    enabled = bool(settings.trademark_search_pro_enabled and has_creds)
    reason: str | None = None
    if not settings.trademark_search_pro_enabled:
        reason = (
            "Trademark Search Pro API is disabled (CASEOPS_TRADEMARK_SEARCH_PRO_ENABLED=false)."
        )
    elif not has_creds:
        reason = (
            "Trademark Search Pro API key is not configured (CASEOPS_TRADEMARK_SEARCH_PRO_API_KEY)."
        )
    return IpRegistryProviderReadiness(
        provider_key="trademark_search_pro",
        display_name="Trademark Search Pro (India 7.7M+ Live TMR API)",
        asset_scope=["trademark"],
        automation_mode="licensed_api",
        requires_captcha=False,
        configured=has_creds,
        enabled=enabled,
        cost_note=(
            "Licensed commercial India TMR API (phonetic, exam reports, oppositions, "
            "webhooks; 6h shared cache)."
        ),
        coverage_summary=(
            "7.7M+ IP India Trademarks (pre-2014 + pending + registered) · "
            "Phonetic search · Oppositions & hearings"
        ),
        reason=reason,
    )


def _normalize_tm_pro_row(row: dict[str, Any], *, from_cache: bool) -> LiveIpRegistryHit | None:
    app_no = _clean_str(
        row.get("application_number") or row.get("app_number") or row.get("tm_number"), 80
    )
    title = _clean_str(
        row.get("word_mark") or row.get("trademark") or row.get("mark") or app_no, 360
    )
    if not title:
        return None
    legal_events: list[str] = []
    for key, prefix in (
        ("examination_status", "Examination"),
        ("opposition_status", "Opposition"),
        ("hearing_date", "Hearing"),
    ):
        val = _clean_str(row.get(key), 180)
        if val:
            legal_events.append(f"{prefix}: {val}")
    for list_key in ("oppositions", "hearings", "events"):
        items = row.get(list_key)
        if isinstance(items, list):
            for entry in items[:6]:
                if isinstance(entry, dict):
                    parts = [
                        _clean_str(entry.get(k), 100)
                        for k in ("type", "date", "status", "summary", "opponent")
                    ]
                    line = " · ".join(p for p in parts if p)
                else:
                    line = _clean_str(entry, 200) or ""
                if line and line not in legal_events and len(legal_events) < 20:
                    legal_events.append(line)

    raw_fields: dict[str, Any] = {"jurisdiction": "IN"}
    for k in ("tm_office", "goods_services", "attorney", "valid_upto", "similarity_score"):
        if row.get(k) is not None:
            raw_fields[k] = _clean_str(row.get(k), 300)

    src_url = _clean_str(row.get("source_url") or row.get("url"), 1024)
    if src_url and not src_url.lower().startswith("https://"):
        src_url = None

    return LiveIpRegistryHit(
        source_kind="trademark_search_pro",
        source_label="Trademark Search Pro (India 7.7M+ Live API)",
        asset_type="trademark",
        application_number=app_no,
        title=title,
        applicant_or_proprietor=_clean_str(
            row.get("proprietor") or row.get("applicant") or row.get("owner"), 255
        ),
        status=_clean_str(row.get("status") or row.get("tm_status"), 120),
        filing_date=_clean_str(row.get("filing_date") or row.get("application_date"), 40),
        publication_date=_clean_str(row.get("journal_date") or row.get("publication_date"), 40),
        classes_or_ipc=_extract_classes(
            row.get("classes") or row.get("nice_classes") or row.get("class_number")
        ),
        journal_number=_clean_str(row.get("journal_number"), 60),
        legal_status_events=legal_events,
        source_url=src_url,
        from_cache=from_cache,
        raw_fields=raw_fields,
    )


def search_trademark_search_pro(
    session: Session,
    *,
    query: str | None = None,
    application_number: str | None = None,
    class_number: int | None = None,
    company_slug: str | None = None,
    limit: int = 20,
    live_refresh: bool = False,
    transport: httpx.BaseTransport | None = None,
) -> GlobalIpSearchResult:
    """Query Trademark Search Pro India API with paid QA fences & shared caching."""
    res = GlobalIpSearchResult()
    q_norm = normalize_search_text(query)
    app_clean = (application_number or "").strip()
    if not q_norm and not app_clean:
        res.skipped_reason = "empty_query"
        return res
    if paid_providers_blocked_for_request():
        res.skipped_reason = "automated_test_no_paid_fence"
        return res
    if company_slug and company_slug.strip().lower() in _blocked_slugs():
        res.skipped_reason = "blocked_qa_company_slug"
        return res

    settings = get_settings()
    if not settings.trademark_search_pro_enabled:
        res.skipped_reason = "trademark_search_pro_disabled"
        return res
    if not (settings.trademark_search_pro_api_base_url and settings.trademark_search_pro_api_key):
        res.skipped_reason = "trademark_search_pro_credentials_missing"
        return res

    bounded_limit = max(1, min(int(limit), 50))
    cache_key = make_cache_key(
        "tm_pro_v1", app_clean.upper(), q_norm, str(class_number or ""), str(bounded_limit)
    )
    if not live_refresh:
        cached = get_cached_json(
            session,
            provider="trademark-search-pro",
            resource_kind="ip_trademark",
            cache_key=cache_key,
        )
        if cached is not None:
            raw_rows = cached.payload.get("rows") or []
            res.hits = [
                h
                for h in (
                    _normalize_tm_pro_row(r, from_cache=True)
                    for r in raw_rows
                    if isinstance(r, dict)
                )
                if h is not None
            ][:bounded_limit]
            res.from_cache = True
            return res

    base_url = _validate_https_url(
        settings.trademark_search_pro_api_base_url, "Trademark Search Pro"
    )
    if app_clean and _SAFE_SEGMENT_RE.fullmatch(app_clean):
        url = f"{base_url}/v1/trademarks/{quote(app_clean, safe='')}/"
        params: dict[str, object] | None = None
    else:
        url = f"{base_url}/v1/trademarks/"
        params = {
            "q": (query or app_clean).strip(),
            "search_type": "SMART",
            "limit": bounded_limit,
        }
        if class_number is not None:
            params["class_number"] = int(class_number)

    headers = {
        "X-API-Key": settings.trademark_search_pro_api_key,
        "Accept": "application/json",
        "User-Agent": "CaseOps-GlobalIPRegistry/1.0",
    }
    with httpx.Client(
        timeout=REQUEST_TIMEOUT_SECONDS,
        follow_redirects=False,
        transport=transport,
    ) as client:
        res.provider_calls = 1
        body = _read_bounded_json(
            client,
            method="GET",
            url=url,
            headers=headers,
            params=params,
            provider_label="Trademark Search Pro API",
        )

    rows: list[dict[str, Any]] = []
    for key in ("results", "data", "trademarks", "items"):
        candidate = body.get(key)
        if isinstance(candidate, list):
            rows = [r for r in candidate if isinstance(r, dict)][:bounded_limit]
            break
        if isinstance(candidate, dict):
            rows = [candidate]
            break
    if not rows and any(k in body for k in ("application_number", "word_mark", "trademark")):
        rows = [body]

    upsert_cached_json(
        session,
        provider="trademark-search-pro",
        resource_kind="ip_trademark",
        cache_key=cache_key,
        canonical_ref=f"tm-pro:{app_clean or q_norm}"[:255],
        payload={"rows": rows},
        ttl_seconds=settings.trademark_search_pro_cache_ttl_seconds,
        now=datetime.now(UTC),
    )
    res.hits = [
        h for h in (_normalize_tm_pro_row(r, from_cache=False) for r in rows) if h is not None
    ]
    return res


# ---------------------------------------------------------------------------
# 2. TMSearch.ai (45 Offices, 64.1M+ Marks — 7.38M IN + 1.54M WO + Global)
# ---------------------------------------------------------------------------


def tmsearch_ai_provider_readiness() -> IpRegistryProviderReadiness:
    settings = get_settings()
    api_key = (settings.tmsearch_ai_api_key or "").strip()
    valid_key = bool(api_key and api_key.upper() != "TESTAPIKEY")
    has_creds = bool(settings.tmsearch_ai_api_base_url and valid_key)
    enabled = bool(settings.tmsearch_ai_enabled and has_creds)
    reason: str | None = None
    if not settings.tmsearch_ai_enabled:
        reason = "TMSearch.ai API is disabled (CASEOPS_TMSEARCH_AI_ENABLED=false)."
    elif api_key.upper() == "TESTAPIKEY":
        reason = "TMSearch.ai demo key (TESTAPIKEY) is rejected in production."
    elif not has_creds:
        reason = "TMSearch.ai API key is not configured (CASEOPS_TMSEARCH_AI_API_KEY)."
    return IpRegistryProviderReadiness(
        provider_key="tmsearch_ai",
        display_name="TMSearch.ai Global + India Trademark API (45 Offices)",
        asset_scope=["trademark"],
        automation_mode="licensed_api",
        requires_captcha=False,
        configured=has_creds,
        enabled=enabled,
        cost_note=(
            "Commercial global trademark search API (45 offices, phonetic/AI similarity; "
            "6h shared cache)."
        ),
        coverage_summary=(
            "64.1M+ Trademarks across 45 offices · India (7.38M) · WIPO Madrid (1.54M) · "
            "US · EU · UK · AU · SG"
        ),
        reason=reason,
    )


def _normalize_tmsearch_row(row: dict[str, Any], *, from_cache: bool) -> LiveIpRegistryHit | None:
    app_no = _clean_str(
        row.get("sn") or row.get("application_number") or row.get("rn") or row.get("mid"), 80
    )
    title = _clean_str(row.get("verbal") or row.get("word_mark") or row.get("mark") or app_no, 360)
    if not title:
        return None
    office = _clean_str(row.get("office") or row.get("country"), 16)
    office_upper = office.upper() if office else None
    raw_fields: dict[str, Any] = {}
    if office_upper:
        raw_fields["jurisdiction"] = office_upper
    if row.get("accuracy") is not None:
        raw_fields["similarity_score"] = _clean_str(row.get("accuracy"), 20)
    if row.get("mid") is not None:
        raw_fields["tmsearch_mid"] = _clean_str(row.get("mid"), 80)

    return LiveIpRegistryHit(
        source_kind="tmsearch_ai",
        source_label=(
            f"TMSearch.ai ({office_upper} Trademark Register)"
            if office_upper
            else "TMSearch.ai Global Trademark API"
        ),
        asset_type="trademark",
        application_number=app_no,
        title=title,
        applicant_or_proprietor=_clean_str(row.get("owner") or row.get("applicant"), 255),
        status=_clean_str(row.get("status"), 120),
        filing_date=_clean_str(row.get("applied") or row.get("filing_date"), 40),
        publication_date=_clean_str(row.get("registered") or row.get("registration_date"), 40),
        classes_or_ipc=_extract_classes(row.get("class") or row.get("classes")),
        from_cache=from_cache,
        raw_fields=raw_fields,
    )


def search_tmsearch_ai(
    session: Session,
    *,
    query: str | None = None,
    application_number: str | None = None,
    jurisdiction: str = "IN",
    class_number: int | None = None,
    company_slug: str | None = None,
    limit: int = 20,
    live_refresh: bool = False,
    transport: httpx.BaseTransport | None = None,
) -> GlobalIpSearchResult:
    """Query TMSearch.ai via POST form body (keeps API key out of URLs) with QA fences."""
    res = GlobalIpSearchResult()
    q_norm = normalize_search_text(query)
    app_clean = (application_number or "").strip()
    if not q_norm and not app_clean:
        res.skipped_reason = "empty_query"
        return res
    if paid_providers_blocked_for_request():
        res.skipped_reason = "automated_test_no_paid_fence"
        return res
    if company_slug and company_slug.strip().lower() in _blocked_slugs():
        res.skipped_reason = "blocked_qa_company_slug"
        return res

    settings = get_settings()
    if not settings.tmsearch_ai_enabled:
        res.skipped_reason = "tmsearch_ai_disabled"
        return res
    api_key = (settings.tmsearch_ai_api_key or "").strip()
    if not api_key or not settings.tmsearch_ai_api_base_url:
        res.skipped_reason = "tmsearch_ai_credentials_missing"
        return res
    if api_key.upper() == "TESTAPIKEY":
        res.skipped_reason = "tmsearch_test_key_disallowed"
        return res

    jur = (jurisdiction or "IN").strip().upper()
    if jur == "GB":
        jur = "UK"
    elif jur == "EP":
        jur = "EU"
    bounded_limit = max(1, min(int(limit), 50))
    cache_key = make_cache_key(
        "tmsearch_v1", jur, app_clean.upper(), q_norm, str(class_number or ""), str(bounded_limit)
    )
    if not live_refresh:
        cached = get_cached_json(
            session,
            provider="tmsearch-ai",
            resource_kind="ip_trademark",
            cache_key=cache_key,
        )
        if cached is not None:
            raw_rows = cached.payload.get("rows") or []
            res.hits = [
                h
                for h in (
                    _normalize_tmsearch_row(r, from_cache=True)
                    for r in raw_rows
                    if isinstance(r, dict)
                )
                if h is not None
            ][:bounded_limit]
            res.from_cache = True
            return res

    base_url = _validate_https_url(settings.tmsearch_ai_api_base_url, "TMSearch.ai")
    if app_clean and not q_norm:
        url = f"{base_url}/info/"
        form_data: dict[str, object] = {
            "mid": app_clean,
            "api_key": api_key,
        }
    else:
        url = f"{base_url}/search/"
        form_data = {
            "keyword": (query or app_clean).strip(),
            "api_key": api_key,
        }
        if jur != "ALL":
            form_data["office"] = jur
        if class_number is not None:
            form_data["class"] = str(int(class_number))

    headers = {
        "Accept": "application/json",
        "User-Agent": "CaseOps-GlobalIPRegistry/1.0",
    }
    with httpx.Client(
        timeout=REQUEST_TIMEOUT_SECONDS,
        follow_redirects=False,
        transport=transport,
    ) as client:
        res.provider_calls = 1
        body = _read_bounded_json(
            client,
            method="POST",
            url=url,
            headers=headers,
            data=form_data,
            provider_label="TMSearch.ai API",
        )

    rows: list[dict[str, Any]] = []
    for key in ("result", "results", "data"):
        candidate = body.get(key)
        if isinstance(candidate, list):
            rows = [r for r in candidate if isinstance(r, dict)][:bounded_limit]
            break
        if isinstance(candidate, dict):
            rows = [candidate]
            break
    if not rows and any(k in body for k in ("verbal", "mid", "sn")):
        rows = [body]

    upsert_cached_json(
        session,
        provider="tmsearch-ai",
        resource_kind="ip_trademark",
        cache_key=cache_key,
        canonical_ref=f"tmsearch:{jur}:{app_clean or q_norm}"[:255],
        payload={"rows": rows},
        ttl_seconds=settings.tmsearch_ai_cache_ttl_seconds,
        now=datetime.now(UTC),
    )
    res.hits = [
        h for h in (_normalize_tmsearch_row(r, from_cache=False) for r in rows) if h is not None
    ]
    return res


# ---------------------------------------------------------------------------
# 3. EUIPO Official Trademark Search / TMview API (INR 0 Official OAuth2)
# ---------------------------------------------------------------------------


def euipo_provider_readiness() -> IpRegistryProviderReadiness:
    settings = get_settings()
    has_creds = bool(
        settings.euipo_api_base_url
        and settings.euipo_token_url
        and settings.euipo_client_id
        and settings.euipo_client_secret
    )
    enabled = bool(settings.euipo_api_enabled and has_creds)
    reason: str | None = None
    if not settings.euipo_api_enabled:
        reason = "EUIPO Trademark/TMview API is disabled (CASEOPS_EUIPO_API_ENABLED=false)."
    elif not has_creds:
        reason = (
            "Free EUIPO OAuth2 credentials not configured "
            "(CASEOPS_EUIPO_CLIENT_ID / CASEOPS_EUIPO_CLIENT_SECRET)."
        )
    return IpRegistryProviderReadiness(
        provider_key="euipo_trademarks",
        display_name="EUIPO Official Trademark Search / TMview API",
        asset_scope=["trademark"],
        automation_mode="official_open_api",
        requires_captcha=False,
        configured=has_creds,
        enabled=enabled,
        cost_note=(
            "Free official EUIPO OAuth2 API (INR 0, 600 searches + 2,000 details/day, "
            "6h shared cache)."
        ),
        coverage_summary=(
            "13M+ European Union (EUTM) & EU national office trademarks via EUIPO / TMview API"
        ),
        reason=reason,
    )


def _fetch_euipo_access_token(
    client: httpx.Client,
    *,
    token_url: str,
    client_id: str,
    client_secret: str,
) -> str:
    cache_key = f"{token_url}|{client_id}"
    now_mono = time.monotonic()
    with _EUIPO_TOKEN_LOCK:
        cached = _EUIPO_TOKEN_CACHE.get(cache_key)
        if cached is not None and now_mono < cached[1]:
            return cached[0]

    body = _read_bounded_json(
        client,
        method="POST",
        url=_validate_https_url(token_url, "EUIPO OAuth2 token"),
        headers={
            "Accept": "application/json",
            "User-Agent": "CaseOps-GlobalIPRegistry/1.0",
        },
        data={
            "grant_type": "client_credentials",
            "client_id": client_id,
            "client_secret": client_secret,
            "scope": "uid",
        },
        provider_label="EUIPO OAuth2",
    )
    token = str(body.get("access_token") or "").strip()
    if not token:
        raise GlobalIpProviderError("EUIPO OAuth2 response omitted access_token.")
    expires_in = int(body.get("expires_in") or 1800)
    ttl = max(60, min(expires_in - 60, 3600))
    with _EUIPO_TOKEN_LOCK:
        _EUIPO_TOKEN_CACHE[cache_key] = (token, time.monotonic() + ttl)
    return token


def _normalize_euipo_row(row: dict[str, Any], *, from_cache: bool) -> LiveIpRegistryHit | None:
    app_no = _clean_str(row.get("applicationNumber") or row.get("application_number"), 80)
    word_spec = row.get("wordMarkSpecification")
    verbal = (
        word_spec.get("verbalElement") if isinstance(word_spec, dict) else row.get("verbalElement")
    )
    title = _clean_str(verbal or row.get("markName") or app_no, 360)
    if not title:
        return None

    applicants = row.get("applicants")
    owner: str | None = None
    if isinstance(applicants, list):
        names = [
            _clean_str(a.get("name") if isinstance(a, dict) else a, 120) for a in applicants[:4]
        ]
        owner = "; ".join(n for n in names if n) or None
    else:
        owner = _clean_str(row.get("applicantName") or row.get("owner"), 255)

    source_url = (
        f"https://euipo.europa.eu/eSearch/#details/trademarks/{quote(app_no, safe='')}"
        if app_no
        else "https://euipo.europa.eu/eSearch/"
    )
    return LiveIpRegistryHit(
        source_kind="euipo_trademarks",
        source_label="EUIPO Official Trademark / TMview API",
        asset_type="trademark",
        application_number=app_no,
        title=title,
        applicant_or_proprietor=owner,
        status=_clean_str(row.get("status"), 120),
        filing_date=_clean_str(row.get("applicationDate"), 40),
        publication_date=_clean_str(row.get("registrationDate") or row.get("publicationDate"), 40),
        classes_or_ipc=_extract_classes(row.get("niceClasses")),
        source_url=source_url,
        from_cache=from_cache,
        raw_fields={"jurisdiction": "EU"},
    )


def search_euipo_trademarks(
    session: Session,
    *,
    query: str | None = None,
    application_number: str | None = None,
    class_number: int | None = None,
    limit: int = 20,
    live_refresh: bool = False,
    transport: httpx.BaseTransport | None = None,
) -> GlobalIpSearchResult:
    """Query free official EUIPO Trademark Search / TMview API with OAuth2 & shared cache."""
    res = GlobalIpSearchResult()
    q_norm = normalize_search_text(query)
    app_clean = (application_number or "").strip()
    if not q_norm and not app_clean:
        res.skipped_reason = "empty_query"
        return res

    settings = get_settings()
    if not settings.euipo_api_enabled:
        res.skipped_reason = "euipo_disabled"
        return res
    if not (
        settings.euipo_api_base_url
        and settings.euipo_token_url
        and settings.euipo_client_id
        and settings.euipo_client_secret
    ):
        res.skipped_reason = "euipo_credentials_missing"
        return res

    bounded_limit = max(1, min(int(limit), 25))
    cache_key = make_cache_key(
        "euipo_v1", app_clean.upper(), q_norm, str(class_number or ""), str(bounded_limit)
    )
    if not live_refresh:
        cached = get_cached_json(
            session,
            provider="euipo",
            resource_kind="eu_trademark",
            cache_key=cache_key,
        )
        if cached is not None:
            raw_rows = cached.payload.get("rows") or []
            res.hits = [
                h
                for h in (
                    _normalize_euipo_row(r, from_cache=True)
                    for r in raw_rows
                    if isinstance(r, dict)
                )
                if h is not None
            ][:bounded_limit]
            res.from_cache = True
            return res

    base_url = _validate_https_url(settings.euipo_api_base_url, "EUIPO Trademark API")
    with httpx.Client(
        timeout=REQUEST_TIMEOUT_SECONDS,
        follow_redirects=False,
        transport=transport,
    ) as client:
        access_token = _fetch_euipo_access_token(
            client,
            token_url=settings.euipo_token_url,
            client_id=settings.euipo_client_id,
            client_secret=settings.euipo_client_secret,
        )
        headers = {
            "Authorization": f"Bearer {access_token}",
            "X-IBM-Client-Id": settings.euipo_client_id,
            "Accept": "application/json",
            "User-Agent": "CaseOps-GlobalIPRegistry/1.0",
        }
        if app_clean and _SAFE_SEGMENT_RE.fullmatch(app_clean):
            url = f"{base_url}/trademarks/{quote(app_clean, safe='')}"
            params: dict[str, object] | None = None
        else:
            safe_q = " ".join(_SAFE_EUIPO_RSQL_STRIP_RE.sub(" ", (query or app_clean)).split())
            if not safe_q:
                res.skipped_reason = "empty_query"
                return res
            rsql = f"wordMarkSpecification.verbalElement==*{safe_q}*"
            if class_number is not None:
                rsql = f"{rsql};niceClasses=={int(class_number)}"
            url = f"{base_url}/trademarks"
            params = {"query": rsql, "size": bounded_limit}

        res.provider_calls = 1
        body = _read_bounded_json(
            client,
            method="GET",
            url=url,
            headers=headers,
            params=params,
            provider_label="EUIPO Trademark API",
        )

    rows: list[dict[str, Any]] = []
    for key in ("trademarks", "results", "items"):
        candidate = body.get(key)
        if isinstance(candidate, list):
            rows = [r for r in candidate if isinstance(r, dict)][:bounded_limit]
            break
    if not rows and "applicationNumber" in body:
        rows = [body]

    upsert_cached_json(
        session,
        provider="euipo",
        resource_kind="eu_trademark",
        cache_key=cache_key,
        canonical_ref=f"euipo:{app_clean or q_norm}"[:255],
        payload={"rows": rows},
        ttl_seconds=settings.euipo_cache_ttl_seconds,
        now=datetime.now(UTC),
    )
    res.hits = [
        h for h in (_normalize_euipo_row(r, from_cache=False) for r in rows) if h is not None
    ]
    return res
