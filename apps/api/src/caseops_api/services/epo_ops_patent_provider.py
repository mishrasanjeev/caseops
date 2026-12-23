"""Free official EPO Open Patent Services (OPS v3.2) Indian (`IN`) patent adapter.

Provides ₹0, CAPTCHA-free official bibliographic data, INPADOC legal-status
events, and patent family enrichment for Indian published patents (country code
``IN``) via ``https://ops.epo.org/3.2``:

- OAuth2 Client Credentials (``POST /auth/accesstoken``) with thread-safe
  in-memory token caching.
- Exact ``IN`` publication lookup:
  ``/rest-services/published-data/publication/epodoc/IN{num}/biblio``
  + ``/rest-services/legal/publication/epodoc/IN{num}`` (INPADOC legal status)
  + ``/rest-services/family/publication/epodoc/IN{num}`` (patent family)
- Keyword/applicant CQL search scoped strictly to Indian patents (``pn=IN``):
  ``/rest-services/published-data/search/biblio``
- All XML payloads are parsed with ``defusedxml.ElementTree`` (immune to XXE
  and entity expansion attacks). All responses are cached for 24h in
  ``external_provider_cache`` so repeated lookups cost zero external quota.
"""

from __future__ import annotations

import base64
import json
import re
import threading
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from urllib.parse import quote, urlparse

import defusedxml.ElementTree as ET
import httpx
from sqlalchemy.orm import Session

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
)

PROVIDER_KEY = "epo-ops"
RESOURCE_IN_PATENT = "in_patent"
REQUEST_TIMEOUT_SECONDS = 30.0
MAX_RESPONSE_BYTES = 6 * 1024 * 1024
_DECODED_BODY_HEADERS = ("content-encoding", "content-length", "transfer-encoding")
_DIGITS_ONLY_RE = re.compile(r"[^0-9]")

_TOKEN_LOCK = threading.Lock()
_TOKEN_CACHE: dict[str, tuple[str, float]] = {}


class EpoOpsProviderError(RuntimeError):
    """Non-fatal transport, auth, or XML parse error from EPO OPS."""

    def __init__(self, message: str, *, http_status_code: int | None = None) -> None:
        super().__init__(message)
        self.http_status_code = http_status_code


@dataclass(slots=True)
class EpoOpsSearchResult:
    hits: list[LiveIpRegistryHit] = field(default_factory=list)
    from_cache: bool = False
    provider_calls: int = 0
    skipped_reason: str | None = None


def clear_epo_ops_token_cache() -> None:
    """Clear in-process OAuth2 token cache (primarily for unit tests)."""
    with _TOKEN_LOCK:
        _TOKEN_CACHE.clear()


def _validate_base_url(raw_url: str) -> str:
    parsed = urlparse((raw_url or "").strip())
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise EpoOpsProviderError("EPO OPS base URL must be a valid HTTPS origin.")
    return raw_url.rstrip("/")


_SAFE_IN_NUMBER_RE = re.compile(r"^IN[0-9]{4,15}$")


def _normalize_in_number(raw: str | None) -> str | None:
    cleaned = (raw or "").strip().upper()
    if not cleaned:
        return None
    if cleaned.startswith("IN"):
        cleaned = cleaned[2:]
    digits = _DIGITS_ONLY_RE.sub("", cleaned)
    if len(digits) < 4 or len(digits) > 15 or not digits.isascii() or not digits.isdigit():
        return None
    width = len(digits)
    numeric_id = int(digits)
    normalized = f"IN{numeric_id:0{width}d}"
    if not _SAFE_IN_NUMBER_RE.fullmatch(normalized):
        return None
    return normalized


def _local_tag(tag: str) -> str:
    if "}" in tag:
        return tag.rsplit("}", 1)[1]
    return tag


def _text_of(elem) -> str:
    return " ".join("".join(elem.itertext()).split())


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


def _fetch_access_token(
    client: httpx.Client,
    *,
    base_url: str,
    consumer_key: str,
    consumer_secret: str,
) -> str:
    cache_key = f"{base_url}|{consumer_key}"
    now_mono = time.monotonic()
    with _TOKEN_LOCK:
        cached = _TOKEN_CACHE.get(cache_key)
        if cached is not None and now_mono < cached[1]:
            return cached[0]

    basic = base64.b64encode(f"{consumer_key}:{consumer_secret}".encode()).decode("ascii")
    token_url = f"{base_url}/auth/accesstoken"
    try:
        response = client.post(
            token_url,
            headers={
                "Authorization": f"Basic {basic}",
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
                "User-Agent": "CaseOps-EpoOpsPatentSync/1.0",
            },
            content="grant_type=client_credentials",
        )
        response.raise_for_status()
        payload = json.loads(response.content.decode("utf-8"))
    except (httpx.HTTPError, UnicodeDecodeError, ValueError) as exc:
        raise EpoOpsProviderError("EPO OPS OAuth2 token exchange failed.") from exc

    access_token = str(payload.get("access_token") or "").strip()
    if not access_token:
        raise EpoOpsProviderError("EPO OPS OAuth2 response omitted access_token.")
    expires_in = int(payload.get("expires_in") or 1200)
    ttl = max(60, min(expires_in - 60, 3600))
    with _TOKEN_LOCK:
        _TOKEN_CACHE[cache_key] = (access_token, time.monotonic() + ttl)
    return access_token


def _ops_get_xml(
    client: httpx.Client,
    *,
    url: str,
    access_token: str,
    params: dict[str, object] | None = None,
) -> bytes | None:
    headers = {
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/xml",
        "User-Agent": "CaseOps-EpoOpsPatentSync/1.0",
    }
    try:
        with client.stream("GET", url, headers=headers, params=params) as streamed:
            if streamed.status_code == 404:
                return None
            buf = bytearray()
            for chunk in streamed.iter_bytes():
                if len(buf) + len(chunk) > MAX_RESPONSE_BYTES:
                    raise EpoOpsProviderError("EPO OPS XML response exceeded size limit.")
                buf.extend(chunk)
            response = _buffered_response(streamed, bytes(buf))
            response.raise_for_status()
            return response.content
    except httpx.TimeoutException as exc:
        raise EpoOpsProviderError("EPO OPS request timed out.") from exc
    except httpx.HTTPStatusError as exc:
        raise EpoOpsProviderError(
            f"EPO OPS returned HTTP {exc.response.status_code}.",
            http_status_code=exc.response.status_code,
        ) from exc
    except httpx.HTTPError as exc:
        raise EpoOpsProviderError("EPO OPS transport failed.") from exc


def parse_epo_biblio_xml(xml_bytes: bytes, *, from_cache: bool = False) -> list[dict[str, object]]:
    """Safely parse EPO OPS exchange-documents XML with defusedxml."""
    try:
        root = ET.fromstring(xml_bytes)
    except Exception as exc:
        raise EpoOpsProviderError("EPO OPS returned invalid or unsafe XML.") from exc

    records: list[dict[str, object]] = []
    for doc in root.iter():
        if _local_tag(doc.tag) != "exchange-document":
            continue
        country = (doc.attrib.get("country") or "IN").strip().upper()
        doc_number = (doc.attrib.get("doc-number") or "").strip()
        kind = (doc.attrib.get("kind") or "").strip()
        pub_id = f"{country}{doc_number}{kind}" if doc_number else None

        title = ""
        applicants: list[str] = []
        ipc_codes: list[str] = []
        filing_date: str | None = None
        pub_date: str | None = None

        for node in doc.iter():
            tag = _local_tag(node.tag)
            if tag == "invention-title":
                lang = (node.attrib.get("lang") or "").lower()
                candidate = _text_of(node)
                if candidate and (not title or lang == "en"):
                    title = candidate
            elif tag == "applicant":
                if node.attrib.get("data-format", "epodoc") in {"epodoc", "original", ""}:
                    name = _text_of(node)
                    if name and name not in applicants:
                        applicants.append(name[:160])
            elif tag == "classification-ipcr" or tag == "classification-ipc":
                code = _text_of(node)[:40]
                if code and code not in ipc_codes:
                    ipc_codes.append(code)
            elif tag == "publication-reference" and not pub_date:
                for sub in node.iter():
                    if _local_tag(sub.tag) == "date":
                        d = _text_of(sub)
                        if len(d) == 8 and d.isdigit():
                            pub_date = f"{d[:4]}-{d[4:6]}-{d[6:8]}"
                            break
            elif tag == "application-reference" and not filing_date:
                for sub in node.iter():
                    if _local_tag(sub.tag) == "date":
                        d = _text_of(sub)
                        if len(d) == 8 and d.isdigit():
                            filing_date = f"{d[:4]}-{d[4:6]}-{d[6:8]}"
                            break

        if not pub_id and not title:
            continue
        records.append(
            {
                "application_number": pub_id,
                "title": (title or pub_id or "Indian Patent Publication")[:360],
                "applicant_or_proprietor": "; ".join(applicants[:4])[:255] if applicants else None,
                "filing_date": filing_date,
                "publication_date": pub_date,
                "classes_or_ipc": ipc_codes[:12],
                "source_url": (
                    f"https://worldwide.espacenet.com/patent/search?q=pn%3D{quote(pub_id, safe='')}"
                    if pub_id
                    else "https://worldwide.espacenet.com/"
                ),
            }
        )
    return records


def parse_epo_legal_xml(xml_bytes: bytes) -> list[str]:
    """Safely extract INPADOC legal status events from EPO OPS legal XML."""
    try:
        root = ET.fromstring(xml_bytes)
    except Exception as exc:
        raise EpoOpsProviderError("EPO OPS returned invalid legal XML.") from exc

    events: list[str] = []
    for node in root.iter():
        if _local_tag(node.tag) != "legal":
            continue
        code = (node.attrib.get("code") or "").strip()
        desc = (node.attrib.get("desc") or "").strip()
        date_val = ""
        for sub in node.iter():
            if _local_tag(sub.tag) == "L007EP" or _local_tag(sub.tag) == "date":
                d = _text_of(sub)
                if len(d) == 8 and d.isdigit():
                    date_val = f"{d[:4]}-{d[4:6]}-{d[6:8]}"
                    break
        label_parts = [p for p in (date_val, code, desc) if p]
        if label_parts:
            summary = " · ".join(label_parts)[:200]
            if summary not in events:
                events.append(summary)
    return events[:20]


def parse_epo_family_xml(xml_bytes: bytes) -> list[str]:
    """Safely extract patent family publication numbers from EPO OPS family XML."""
    try:
        root = ET.fromstring(xml_bytes)
    except Exception as exc:
        raise EpoOpsProviderError("EPO OPS returned invalid family XML.") from exc

    members: list[str] = []
    for node in root.iter():
        if _local_tag(node.tag) != "document-id":
            continue
        if node.attrib.get("document-id-type") not in {"docdb", "epodoc", None}:
            continue
        country = ""
        num = ""
        kind = ""
        for child in node:
            ctag = _local_tag(child.tag)
            if ctag == "country":
                country = _text_of(child)
            elif ctag == "doc-number":
                num = _text_of(child)
            elif ctag == "kind":
                kind = _text_of(child)
        if country and num:
            member = f"{country}{num}{kind}"
            if member not in members:
                members.append(member)
    return members[:25]


def _hit_from_cached_record(rec: dict[str, object], *, from_cache: bool) -> LiveIpRegistryHit:
    return LiveIpRegistryHit(
        source_kind="epo_ops",
        source_label="EPO Open Patent Services (Official IN Patent / INPADOC)",
        asset_type="patent",
        application_number=str(rec.get("application_number") or "") or None,
        title=str(rec.get("title") or "Indian Patent Publication"),
        applicant_or_proprietor=(
            str(rec.get("applicant_or_proprietor"))
            if rec.get("applicant_or_proprietor")
            else None
        ),
        status=str(rec.get("status")) if rec.get("status") else "Published (EPO/INPADOC)",
        filing_date=str(rec.get("filing_date")) if rec.get("filing_date") else None,
        publication_date=str(rec.get("publication_date")) if rec.get("publication_date") else None,
        classes_or_ipc=[str(c) for c in (rec.get("classes_or_ipc") or []) if c],
        legal_status_events=[str(e) for e in (rec.get("legal_status_events") or []) if e],
        family_members=[str(m) for m in (rec.get("family_members") or []) if m],
        source_url=str(rec.get("source_url")) if rec.get("source_url") else None,
        from_cache=from_cache,
    )


def epo_ops_provider_readiness() -> IpRegistryProviderReadiness:
    settings = get_settings()
    has_creds = bool(
        settings.epo_ops_api_base_url
        and settings.epo_ops_consumer_key
        and settings.epo_ops_consumer_secret
    )
    enabled = bool(settings.epo_ops_enabled and has_creds)
    reason: str | None = None
    if not settings.epo_ops_enabled:
        reason = "EPO OPS patent enrichment is disabled (CASEOPS_EPO_OPS_ENABLED=false)."
    elif not has_creds:
        reason = (
            "Free EPO OPS OAuth2 credentials not configured "
            "(CASEOPS_EPO_OPS_CONSUMER_KEY / CASEOPS_EPO_OPS_CONSUMER_SECRET)."
        )
    return IpRegistryProviderReadiness(
        provider_key="epo_ops",
        display_name="EPO Open Patent Services (Indian IN Patents & INPADOC)",
        asset_scope=["patent"],
        automation_mode="official_open_api",
        requires_captcha=False,
        configured=has_creds,
        enabled=enabled,
        cost_note="Free official EPO OPS API (INR 0, up to 4 GB/week free tier, cached 24h).",
        coverage_summary=(
            "Indian (IN) published patents · Bibliographic · INPADOC legal status · Families"
        ),
        reason=reason,
    )


def search_epo_indian_patents(
    session: Session,
    *,
    query: str | None = None,
    application_number: str | None = None,
    limit: int = 15,
    transport: httpx.BaseTransport | None = None,
) -> EpoOpsSearchResult:
    """Query free official EPO OPS for Indian (`IN`) patent biblio, INPADOC & families."""
    res = EpoOpsSearchResult()
    in_number = _normalize_in_number(application_number)
    q_norm = normalize_search_text(query)
    if not in_number and not q_norm:
        res.skipped_reason = "empty_query"
        return res

    settings = get_settings()
    if not settings.epo_ops_enabled:
        res.skipped_reason = "epo_ops_disabled"
        return res
    if not (
        settings.epo_ops_api_base_url
        and settings.epo_ops_consumer_key
        and settings.epo_ops_consumer_secret
    ):
        res.skipped_reason = "epo_ops_credentials_missing"
        return res

    bounded_limit = max(1, min(int(limit), 25))
    cache_key = make_cache_key("in_patent", in_number or "", q_norm, str(bounded_limit))
    cached = get_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=RESOURCE_IN_PATENT,
        cache_key=cache_key,
    )
    if cached is not None:
        raw_recs = cached.payload.get("records") or []
        res.hits = [
            _hit_from_cached_record(rec, from_cache=True)
            for rec in raw_recs
            if isinstance(rec, dict)
        ][:bounded_limit]
        res.from_cache = True
        return res

    base_url = _validate_base_url(settings.epo_ops_api_base_url)
    records: list[dict[str, object]] = []
    with httpx.Client(
        timeout=REQUEST_TIMEOUT_SECONDS,
        follow_redirects=False,
        transport=transport,
    ) as client:
        access_token = _fetch_access_token(
            client,
            base_url=base_url,
            consumer_key=settings.epo_ops_consumer_key,
            consumer_secret=settings.epo_ops_consumer_secret,
        )
        if in_number and _SAFE_IN_NUMBER_RE.fullmatch(in_number):
            safe_in = quote(in_number, safe="")
            res.provider_calls += 1
            biblio_xml = _ops_get_xml(
                client,
                url=f"{base_url}/rest-services/published-data/publication/epodoc/{safe_in}/biblio",
                access_token=access_token,
            )
            if biblio_xml:
                records = parse_epo_biblio_xml(biblio_xml)
            if records:
                res.provider_calls += 1
                legal_xml = _ops_get_xml(
                    client,
                    url=f"{base_url}/rest-services/legal/publication/epodoc/{safe_in}",
                    access_token=access_token,
                )
                legal_events = parse_epo_legal_xml(legal_xml) if legal_xml else []

                res.provider_calls += 1
                family_xml = _ops_get_xml(
                    client,
                    url=f"{base_url}/rest-services/family/publication/epodoc/{safe_in}",
                    access_token=access_token,
                )
                family_members = parse_epo_family_xml(family_xml) if family_xml else []

                records[0]["legal_status_events"] = legal_events
                records[0]["family_members"] = family_members
                if legal_events:
                    records[0]["status"] = legal_events[-1]
        else:
            safe_q = re.sub(r'["<>()]+', " ", (query or "").strip())
            cql = f'pn=IN and txt="{safe_q}"'
            res.provider_calls += 1
            search_xml = _ops_get_xml(
                client,
                url=f"{base_url}/rest-services/published-data/search/biblio",
                access_token=access_token,
                params={"q": cql, "Range": f"1-{bounded_limit}"},
            )
            if search_xml:
                records = parse_epo_biblio_xml(search_xml)[:bounded_limit]

    upsert_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=RESOURCE_IN_PATENT,
        cache_key=cache_key,
        canonical_ref=f"epo-ops:{in_number or q_norm}"[:255],
        payload={"records": records},
        ttl_seconds=settings.epo_ops_cache_ttl_seconds,
        now=datetime.now(UTC),
    )
    res.hits = [_hit_from_cached_record(rec, from_cache=False) for rec in records]
    return res
