"""Licensed IndiaCos All-India IP Registry API adapter with 24-hour shared caching.

Provides lawful, CAPTCHA-free programmatic lookup across all four Indian IP
registries served by IndiaCos (https://indiacos.com/api/v1):
- Trademarks (34.9L+ records): ``GET /trademark/search``, ``GET /trademark/{app_no}``
- Patents (10.9L+ records):    ``GET /patent/search``
- Designs (2.04L+ records):    ``GET /design/search``
- Copyrights (2.78L+ records): ``GET /copyright/search``

Every query/application response is cached in ``external_provider_cache`` for 24h
(configurable via ``CASEOPS_INDIACOS_CACHE_TTL_SECONDS``) so repeated searches or
multiple tenants inspecting the same IP application never pay twice. Fails closed
with zero network calls under ``paid_providers_blocked_for_request()``, blocked
QA company slugs, disabled kill switch, or missing API key.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal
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

PROVIDER_KEY = "indiacos"
ALLOWED_ASSET_TYPES: tuple[str, ...] = ("trademark", "patent", "design", "copyright")
COST_PER_CALL_PAISE = 40
REQUEST_TIMEOUT_SECONDS = 30.0
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
_DECODED_BODY_HEADERS = ("content-encoding", "content-length", "transfer-encoding")
_SAFE_APP_NO_RE = re.compile(r"^[A-Za-z0-9/._-]{1,64}$")

IpAssetType = Literal["trademark", "patent", "design", "copyright"]


class IndiaCosProviderError(RuntimeError):
    """Non-fatal transport or payload error from the licensed IndiaCos API."""

    def __init__(self, message: str, *, http_status_code: int | None = None) -> None:
        super().__init__(message)
        self.http_status_code = http_status_code


@dataclass(frozen=True, slots=True)
class LiveIpRegistryHit:
    source_kind: str
    source_label: str
    asset_type: str
    application_number: str | None
    title: str
    applicant_or_proprietor: str | None = None
    status: str | None = None
    filing_date: str | None = None
    publication_date: str | None = None
    classes_or_ipc: list[str] = field(default_factory=list)
    journal_number: str | None = None
    legal_status_events: list[str] = field(default_factory=list)
    family_members: list[str] = field(default_factory=list)
    source_url: str | None = None
    from_cache: bool = False
    raw_fields: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class IndiaCosSearchResult:
    hits: list[LiveIpRegistryHit] = field(default_factory=list)
    from_cache: bool = False
    provider_calls: int = 0
    estimated_cost_minor: int = 0
    skipped_reason: str | None = None


@dataclass(frozen=True, slots=True)
class IpRegistryProviderReadiness:
    provider_key: str
    display_name: str
    asset_scope: list[str]
    automation_mode: str
    requires_captcha: bool
    configured: bool
    enabled: bool
    cost_note: str
    coverage_summary: str
    reason: str | None = None


def _blocked_slugs() -> set[str]:
    raw = get_settings().paid_provider_blocked_company_slugs or ""
    tokens: set[str] = set()
    for part in raw.replace(",", ";").split(";"):
        cleaned = part.strip().lower()
        if cleaned:
            tokens.add(cleaned)
    return tokens


def _validate_base_url(raw_url: str) -> str:
    parsed = urlparse((raw_url or "").strip())
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise IndiaCosProviderError("IndiaCos API base URL must be a valid HTTPS origin.")
    return raw_url.rstrip("/")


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


def _send_indiacos_get(
    *,
    base_url: str,
    api_key: str,
    path: str,
    params: dict[str, object] | None = None,
    transport: httpx.BaseTransport | None = None,
) -> dict[str, Any]:
    url = f"{_validate_base_url(base_url)}{path}"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "X-API-Key": api_key,
        "Accept": "application/json",
        "User-Agent": "CaseOps-AllIndiaIPRegistry/1.0",
    }
    try:
        with (
            httpx.Client(
                timeout=REQUEST_TIMEOUT_SECONDS,
                follow_redirects=False,
                transport=transport,
            ) as client,
            client.stream("GET", url, headers=headers, params=params) as streamed,
        ):
            buf = bytearray()
            for chunk in streamed.iter_bytes():
                if len(buf) + len(chunk) > MAX_RESPONSE_BYTES:
                    raise IndiaCosProviderError("IndiaCos response exceeded size limit.")
                buf.extend(chunk)
            response = _buffered_response(streamed, bytes(buf))
            if response.status_code == 404:
                return {"results": []}
            response.raise_for_status()
    except httpx.TimeoutException as exc:
        raise IndiaCosProviderError("IndiaCos IP API request timed out.") from exc
    except httpx.HTTPStatusError as exc:
        raise IndiaCosProviderError(
            f"IndiaCos IP API returned HTTP {exc.response.status_code}.",
            http_status_code=exc.response.status_code,
        ) from exc
    except httpx.HTTPError as exc:
        raise IndiaCosProviderError("IndiaCos IP API transport failed.") from exc

    try:
        parsed = json.loads(response.content.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise IndiaCosProviderError("IndiaCos IP API returned invalid JSON.") from exc
    if isinstance(parsed, list):
        return {"results": parsed}
    if not isinstance(parsed, dict):
        raise IndiaCosProviderError("IndiaCos IP API returned unexpected JSON shape.")
    return parsed


def _clean_str(val: object, limit: int = 300) -> str | None:
    if val is None:
        return None
    cleaned = " ".join(str(val).split())[:limit]
    return cleaned or None


def _extract_classes(row: dict[str, Any]) -> list[str]:
    raw = (
        row.get("classes")
        or row.get("nice_classes")
        or row.get("class")
        or row.get("ipc_classes")
        or row.get("locarno_class")
        or row.get("category")
    )
    if raw is None:
        return []
    if isinstance(raw, list):
        return [c for c in (_clean_str(item, 40) for item in raw) if c is not None][:20]
    text = str(raw).strip()
    if not text:
        return []
    return [part.strip()[:40] for part in text.replace(";", ",").split(",") if part.strip()][:20]


def _normalize_row(
    row: dict[str, Any],
    *,
    asset_type: str,
    from_cache: bool,
) -> LiveIpRegistryHit | None:
    app_no = _clean_str(
        row.get("application_number")
        or row.get("app_no")
        or row.get("patent_number")
        or row.get("design_number")
        or row.get("diary_number")
        or row.get("registration_number"),
        80,
    )
    title = _clean_str(
        row.get("word_mark")
        or row.get("trademark")
        or row.get("mark_name")
        or row.get("title")
        or row.get("article_name")
        or row.get("work_title")
        or app_no,
        360,
    )
    if not title:
        return None

    applicant = _clean_str(
        row.get("proprietor")
        or row.get("applicant")
        or row.get("applicant_name")
        or row.get("author")
        or row.get("owner"),
        255,
    )
    status_val = _clean_str(row.get("status") or row.get("application_status"), 120)
    filing_date = _clean_str(
        row.get("filing_date") or row.get("application_date") or row.get("date_of_filing"), 40
    )
    pub_date = _clean_str(
        row.get("publication_date") or row.get("journal_date") or row.get("grant_date"), 40
    )
    journal_no = _clean_str(row.get("journal_number") or row.get("journal_no"), 60)
    source_url = _clean_str(row.get("source_url") or row.get("url"), 1024)
    if source_url and not source_url.lower().startswith("https://"):
        source_url = None

    safe_raw: dict[str, Any] = {}
    for k in (
        "tm_office",
        "jurisdiction",
        "goods_services",
        "attorney",
        "valid_upto",
        "patent_office",
        "ipc",
        "grant_number",
        "roc_number",
    ):
        if row.get(k) is not None:
            safe_raw[k] = _clean_str(row.get(k), 400)

    return LiveIpRegistryHit(
        source_kind="indiacos_api",
        source_label="IndiaCos Licensed IP Registry API",
        asset_type=asset_type,
        application_number=app_no,
        title=title,
        applicant_or_proprietor=applicant,
        status=status_val,
        filing_date=filing_date,
        publication_date=pub_date,
        classes_or_ipc=_extract_classes(row),
        journal_number=journal_no,
        source_url=source_url,
        from_cache=from_cache,
        raw_fields=safe_raw,
    )


def _extract_rows(payload: dict[str, Any]) -> list[dict[str, Any]]:
    data = payload.get("data")
    if isinstance(data, list):
        return [r for r in data if isinstance(r, dict)]
    if isinstance(data, dict):
        for key in ("results", "items", "records"):
            candidate = data.get(key)
            if isinstance(candidate, list):
                return [r for r in candidate if isinstance(r, dict)]
        if any(
            k in data
            for k in ("application_number", "app_no", "word_mark", "title", "diary_number")
        ):
            return [data]
    for key in ("results", "items", "records"):
        candidate = payload.get(key)
        if isinstance(candidate, list):
            return [r for r in candidate if isinstance(r, dict)]
    if any(
        k in payload
        for k in ("application_number", "app_no", "word_mark", "title", "diary_number")
    ):
        return [payload]
    return []


def indiacos_provider_readiness() -> IpRegistryProviderReadiness:
    settings = get_settings()
    has_creds = bool(settings.indiacos_api_base_url and settings.indiacos_api_key)
    enabled = bool(settings.indiacos_enabled and has_creds)
    reason: str | None = None
    if not settings.indiacos_enabled:
        reason = "IndiaCos IP API is disabled (CASEOPS_INDIACOS_ENABLED=false)."
    elif not has_creds:
        reason = "IndiaCos API key is not configured (CASEOPS_INDIACOS_API_KEY)."
    return IpRegistryProviderReadiness(
        provider_key="indiacos_api",
        display_name="IndiaCos Licensed All-India IP API",
        asset_scope=["trademark", "patent", "design", "copyright"],
        automation_mode="licensed_api",
        requires_captcha=False,
        configured=has_creds,
        enabled=enabled,
        cost_note="INR 0.40/call; shared 24h ExternalProviderCache deduplicates repeat lookups.",
        coverage_summary="34.9L Trademarks · 10.9L Patents · 2.04L Designs · 2.78L Copyrights",
        reason=reason,
    )


def search_indiacos_ip(
    session: Session,
    *,
    asset_type: IpAssetType,
    query: str | None = None,
    application_number: str | None = None,
    class_number: int | None = None,
    company_slug: str | None = None,
    limit: int = 20,
    transport: httpx.BaseTransport | None = None,
) -> IndiaCosSearchResult:
    """Search or fetch Indian Trademarks, Patents, Designs, or Copyrights via IndiaCos."""
    res = IndiaCosSearchResult()
    if asset_type not in ALLOWED_ASSET_TYPES:
        res.skipped_reason = "unsupported_asset_type"
        return res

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
    if not settings.indiacos_enabled:
        res.skipped_reason = "indiacos_disabled"
        return res
    if not (settings.indiacos_api_base_url and settings.indiacos_api_key):
        res.skipped_reason = "indiacos_credentials_missing"
        return res

    bounded_limit = max(1, min(int(limit), 50))
    resource_kind = f"ip_{asset_type}"
    cache_key = make_cache_key(
        asset_type,
        app_clean.upper(),
        q_norm,
        str(class_number or ""),
        str(bounded_limit),
    )
    cached = get_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=resource_kind,
        cache_key=cache_key,
    )
    if cached is not None:
        raw_rows = cached.payload.get("rows") or []
        hits = [
            hit
            for hit in (
                _normalize_row(row, asset_type=asset_type, from_cache=True)
                for row in raw_rows
                if isinstance(row, dict)
            )
            if hit is not None
        ]
        res.hits = hits[:bounded_limit]
        res.from_cache = True
        return res

    # Exact trademark lookup uses /trademark/{app_no}; other assets use static search paths.
    static_search_paths: dict[str, str] = {
        "trademark": "/trademark/search",
        "patent": "/patent/search",
        "design": "/design/search",
        "copyright": "/copyright/search",
    }
    if asset_type == "trademark" and app_clean and _SAFE_APP_NO_RE.fullmatch(app_clean):
        path = f"/trademark/{quote(app_clean, safe='')}"
        params: dict[str, object] | None = None
    else:
        path = static_search_paths[asset_type]
        params = {"limit": bounded_limit}
        if app_clean:
            params["application_number"] = app_clean
            params["q"] = app_clean
        elif query:
            params["q"] = query.strip()
        if class_number is not None and asset_type == "trademark":
            params["class"] = int(class_number)

    res.provider_calls = 1
    res.estimated_cost_minor = COST_PER_CALL_PAISE
    body = _send_indiacos_get(
        base_url=settings.indiacos_api_base_url,
        api_key=settings.indiacos_api_key,
        path=path,
        params=params,
        transport=transport,
    )
    rows = _extract_rows(body)[:bounded_limit]
    upsert_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=resource_kind,
        cache_key=cache_key,
        canonical_ref=f"{asset_type}:{app_clean or q_norm}"[:255],
        payload={"rows": rows},
        ttl_seconds=settings.indiacos_cache_ttl_seconds,
        now=datetime.now(UTC),
    )
    res.hits = [
        hit
        for hit in (
            _normalize_row(row, asset_type=asset_type, from_cache=False) for row in rows
        )
        if hit is not None
    ]
    return res
