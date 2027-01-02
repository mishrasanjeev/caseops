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


SUPPORTED_EPO_JURISDICTIONS: frozenset[str] = frozenset(
    {"IN", "ALL", "WO", "US", "EP", "CN", "JP", "KR", "GB", "DE", "AU"}
)
_SAFE_IN_NUMBER_RE = re.compile(r"^IN(?:[0-9]{4,15}|[0-9]{1,8}(?:CH|DE|KO|MU)[0-9]{4})$")
_SAFE_IN_DOCDB_RE = re.compile(
    r"^IN\.(?:[0-9]{4,15}|[0-9]{1,8}(?:CH|DE|KO|MU)[0-9]{4})(?:\.(?:A|A1|B|B1|C))?$"
)
_SAFE_GLOBAL_NUMBER_RE = re.compile(
    r"^(?:IN|WO|US|EP|CN|JP|KR|GB|DE|AU)(?:[0-9]{4,15}|[0-9]{1,8}(?:CH|DE|KO|MU)[0-9]{4})$"
)
_SAFE_GLOBAL_DOCDB_RE = re.compile(
    r"^(?:IN|WO|US|EP|CN|JP|KR|GB|DE|AU)\."
    r"(?:[0-9]{4,15}|[0-9]{1,8}(?:CH|DE|KO|MU)[0-9]{4})(?:\.[A-Z][0-9]?)?$"
)
_PRE2016_IN_RE = re.compile(
    r"^(?:IN)?([0-9]{1,8})(CHENP|DELNP|KOLNP|MUMNP|CHE|DEL|KOL|MUM|CH|DE|KO|MU)"
    r"([0-9]{4})([A-Z][0-9]?)?$"
)
_MODERN_IN_RE = re.compile(r"^(?:IN)?([0-9]{4,15})([A-Z][0-9]?)?$")
_GLOBAL_PUB_RE = re.compile(r"^(WO|US|EP|CN|JP|KR|GB|DE|AU)([0-9]{4,15})([A-Z][0-9]?)?$")
_ISO_DATE_RE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
_IN_SEPARATOR_CHARS = frozenset(" \t\r\n/-")


@dataclass(frozen=True, slots=True)
class _NormalizedInPatentId:
    epodoc: str
    docdb_with_kind: str


def _canonical_epo_jurisdiction(raw: str | None) -> str:
    cleaned = (raw or "IN").strip().upper()
    if cleaned == "UK":
        cleaned = "GB"
    elif cleaned == "EU":
        cleaned = "EP"
    return cleaned if cleaned in SUPPORTED_EPO_JURISDICTIONS else "IN"


def _canonical_in_office_code(raw: str) -> str | None:
    if raw in {"CH", "CHE", "CHENP"}:
        return "CH"
    if raw in {"DE", "DEL", "DELNP"}:
        return "DE"
    if raw in {"KO", "KOL", "KOLNP"}:
        return "KO"
    if raw in {"MU", "MUM", "MUMNP"}:
        return "MU"
    return None


def _canonical_kind_code(raw: str | None) -> str | None:
    if not raw:
        return None
    if raw in {"A", "A1", "A2", "A3", "B", "B1", "B2", "C", "U", "U1"}:
        return raw
    return None


def _normalize_in_patent_id(raw: str | None) -> _NormalizedInPatentId | None:
    cleaned = (raw or "").strip().upper()
    if not cleaned or len(cleaned) > 64:
        return None
    compact = "".join(ch for ch in cleaned if ch not in _IN_SEPARATOR_CHARS)
    if not compact or len(compact) > 32:
        return None

    pre_match = _PRE2016_IN_RE.fullmatch(compact)
    if pre_match:
        serial_digits = pre_match.group(1)
        office_literal = _canonical_in_office_code(pre_match.group(2))
        year_digits = pre_match.group(3)
        if not office_literal or not serial_digits.isdigit() or not year_digits.isdigit():
            return None
        serial_int = int(serial_digits)
        year_int = int(year_digits)
        if serial_int <= 0 or year_int < 1900 or year_int > 2100:
            return None
        kind_literal = _canonical_kind_code(pre_match.group(4)) or "A"
        doc_num = f"{serial_int}{office_literal}{year_int:04d}"
        epodoc = f"IN{doc_num}"
        docdb_with_kind = f"IN.{doc_num}.{kind_literal}"
        if not _SAFE_IN_NUMBER_RE.fullmatch(epodoc) or not _SAFE_IN_DOCDB_RE.fullmatch(
            docdb_with_kind
        ):
            return None
        return _NormalizedInPatentId(epodoc=epodoc, docdb_with_kind=docdb_with_kind)

    mod_match = _MODERN_IN_RE.fullmatch(compact)
    if not mod_match:
        return None
    digits = mod_match.group(1)
    if len(digits) < 4 or len(digits) > 15 or not digits.isascii() or not digits.isdigit():
        return None
    width = len(digits)
    numeric_id = int(digits)
    doc_num = f"{numeric_id:0{width}d}"
    kind_literal = _canonical_kind_code(mod_match.group(2)) or "A"
    epodoc = f"IN{doc_num}"
    docdb_with_kind = f"IN.{doc_num}.{kind_literal}"
    if not _SAFE_IN_NUMBER_RE.fullmatch(epodoc) or not _SAFE_IN_DOCDB_RE.fullmatch(docdb_with_kind):
        return None
    return _NormalizedInPatentId(epodoc=epodoc, docdb_with_kind=docdb_with_kind)


def _normalize_global_patent_id(
    raw: str | None,
    *,
    jurisdiction: str = "IN",
) -> _NormalizedInPatentId | None:
    cleaned = (raw or "").strip().upper()
    if not cleaned or len(cleaned) > 64:
        return None
    compact = "".join(ch for ch in cleaned if ch not in _IN_SEPARATOR_CHARS)
    if not compact or len(compact) > 32:
        return None

    jur = _canonical_epo_jurisdiction(jurisdiction)
    global_match = _GLOBAL_PUB_RE.fullmatch(compact)
    if global_match:
        cc = global_match.group(1)
        digits = global_match.group(2)
        kind_literal = _canonical_kind_code(global_match.group(3)) or "A1"
        epodoc = f"{cc}{digits}"
        docdb_with_kind = f"{cc}.{digits}.{kind_literal}"
        if _SAFE_GLOBAL_NUMBER_RE.fullmatch(epodoc) and _SAFE_GLOBAL_DOCDB_RE.fullmatch(
            docdb_with_kind
        ):
            return _NormalizedInPatentId(epodoc=epodoc, docdb_with_kind=docdb_with_kind)
        return None

    if jur not in {"IN", "ALL"} and compact.isdigit() and 4 <= len(compact) <= 15:
        epodoc = f"{jur}{compact}"
        docdb_with_kind = f"{jur}.{compact}.A1"
        if _SAFE_GLOBAL_NUMBER_RE.fullmatch(epodoc) and _SAFE_GLOBAL_DOCDB_RE.fullmatch(
            docdb_with_kind
        ):
            return _NormalizedInPatentId(epodoc=epodoc, docdb_with_kind=docdb_with_kind)
        return None

    return _normalize_in_patent_id(raw)


def _normalize_in_number(raw: str | None) -> str | None:
    parsed = _normalize_in_patent_id(raw)
    return parsed.epodoc if parsed is not None else None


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


def _parse_epo_date(raw: str) -> str | None:
    cleaned = raw.strip()
    if len(cleaned) == 8 and cleaned.isdigit():
        return f"{cleaned[:4]}-{cleaned[4:6]}-{cleaned[6:8]}"
    if _ISO_DATE_RE.fullmatch(cleaned):
        return cleaned
    return None


def _extract_applicant_name(applicant_node) -> str:
    for sub in applicant_node.iter():
        if _local_tag(sub.tag) == "name":
            name = _text_of(sub)
            if name:
                return name
    return _text_of(applicant_node)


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
        preferred_applicants: list[str] = []
        fallback_applicants: list[str] = []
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
                name = _extract_applicant_name(node)[:160]
                if not name:
                    continue
                fmt = (node.attrib.get("data-format") or "epodoc").strip().lower()
                if fmt in {"epodoc", "original", ""}:
                    if name not in preferred_applicants:
                        preferred_applicants.append(name)
                elif name not in fallback_applicants:
                    fallback_applicants.append(name)
            elif tag in {"classification-ipcr", "classification-ipc"}:
                text_val = ""
                for child in node:
                    if _local_tag(child.tag) == "text":
                        text_val = _text_of(child)
                        break
                code = (text_val or _text_of(node))[:40]
                if code and code not in ipc_codes:
                    ipc_codes.append(code)
            elif tag == "patent-classification":
                sec = cls = sub = mg = sg = sym = ""
                for child in node:
                    ctag = _local_tag(child.tag)
                    if ctag == "section":
                        sec = _text_of(child)
                    elif ctag == "class":
                        cls = _text_of(child)
                    elif ctag == "subclass":
                        sub = _text_of(child)
                    elif ctag == "main-group":
                        mg = _text_of(child)
                    elif ctag == "subgroup":
                        sg = _text_of(child)
                    elif ctag == "classification-symbol":
                        sym = _text_of(child)
                if sec and cls and sub:
                    if mg and sg:
                        code = f"{sec}{cls}{sub} {mg}/{sg}"[:40]
                    elif mg:
                        code = f"{sec}{cls}{sub} {mg}"[:40]
                    else:
                        code = f"{sec}{cls}{sub}"[:40]
                else:
                    code = sym[:40]
                if code and code not in ipc_codes:
                    ipc_codes.append(code)
            elif tag == "classification-symbol":
                code = _text_of(node)[:40]
                if code and code not in ipc_codes:
                    ipc_codes.append(code)
            elif tag == "publication-reference" and not pub_date:
                for sub in node.iter():
                    if _local_tag(sub.tag) == "date":
                        parsed_date = _parse_epo_date(_text_of(sub))
                        if parsed_date:
                            pub_date = parsed_date
                            break
            elif tag == "application-reference" and not filing_date:
                for sub in node.iter():
                    if _local_tag(sub.tag) == "date":
                        parsed_date = _parse_epo_date(_text_of(sub))
                        if parsed_date:
                            filing_date = parsed_date
                            break

        if not pub_id and not title:
            continue
        applicants = preferred_applicants or fallback_applicants
        records.append(
            {
                "country": country,
                "application_number": pub_id,
                "title": (title or pub_id or "Patent Publication")[:360],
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
        ref_country = ""
        for sub in node.iter():
            stag = _local_tag(sub.tag)
            if not date_val and stag in {"L007EP", "L019EP", "date"}:
                parsed_date = _parse_epo_date(_text_of(sub))
                if parsed_date:
                    date_val = parsed_date
            elif not ref_country and stag == "L501EP":
                cc = _text_of(sub).upper()
                if len(cc) == 2 and cc.isalpha():
                    ref_country = cc
        desc_label = f"{desc} [{ref_country}]" if (desc and ref_country) else (desc or ref_country)
        label_parts = [p for p in (date_val, code, desc_label) if p]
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
    app_no = str(rec.get("application_number") or "") or None
    country = str(rec.get("country") or "").strip().upper()
    if not country and app_no and len(app_no) >= 2 and app_no[:2].isalpha():
        country = app_no[:2].upper()
    country = country or "IN"
    source_label = (
        "EPO Open Patent Services (Official IN Patent / INPADOC)"
        if country == "IN"
        else f"EPO Open Patent Services (Official {country} Patent / INPADOC)"
    )
    return LiveIpRegistryHit(
        source_kind="epo_ops",
        source_label=source_label,
        asset_type="patent",
        application_number=app_no,
        title=str(rec.get("title") or "Patent Publication"),
        applicant_or_proprietor=(
            str(rec.get("applicant_or_proprietor")) if rec.get("applicant_or_proprietor") else None
        ),
        status=str(rec.get("status")) if rec.get("status") else "Published (EPO/INPADOC)",
        filing_date=str(rec.get("filing_date")) if rec.get("filing_date") else None,
        publication_date=str(rec.get("publication_date")) if rec.get("publication_date") else None,
        classes_or_ipc=[str(c) for c in (rec.get("classes_or_ipc") or []) if c],
        legal_status_events=[str(e) for e in (rec.get("legal_status_events") or []) if e],
        family_members=[str(m) for m in (rec.get("family_members") or []) if m],
        source_url=str(rec.get("source_url")) if rec.get("source_url") else None,
        from_cache=from_cache,
        raw_fields={"jurisdiction": country},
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
        display_name="EPO Open Patent Services (Indian & Global Patents + INPADOC)",
        asset_scope=["patent"],
        automation_mode="official_open_api",
        requires_captcha=False,
        configured=has_creds,
        enabled=enabled,
        cost_note="Free official EPO OPS API (INR 0, up to 4 GB/week free tier, cached 24h).",
        coverage_summary=(
            "Indian (IN) & Global (WO, US, EP, CN, JP, KR, GB, DE, AU) published patents · "
            "INPADOC legal status · Patent families"
        ),
        reason=reason,
    )


def search_epo_indian_patents(
    session: Session,
    *,
    query: str | None = None,
    application_number: str | None = None,
    jurisdiction: str = "IN",
    live_refresh: bool = False,
    limit: int = 15,
    transport: httpx.BaseTransport | None = None,
) -> EpoOpsSearchResult:
    """Query free official EPO OPS for Indian (`IN`) or global patent biblio, INPADOC & families."""
    res = EpoOpsSearchResult()
    jur = _canonical_epo_jurisdiction(jurisdiction)
    patent_id = _normalize_global_patent_id(application_number, jurisdiction=jur)
    pub_number = patent_id.epodoc if patent_id is not None else None
    q_norm = normalize_search_text(query)
    if not pub_number and not q_norm:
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
    cache_key = (
        make_cache_key("in_patent_v2", pub_number or "", q_norm, str(bounded_limit))
        if jur == "IN"
        else make_cache_key("global_patent_v1", jur, pub_number or "", q_norm, str(bounded_limit))
    )
    if not live_refresh:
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
        if patent_id is not None and _SAFE_GLOBAL_NUMBER_RE.fullmatch(patent_id.epodoc):
            safe_pub = quote(patent_id.epodoc, safe="")
            use_docdb = False
            res.provider_calls += 1
            biblio_xml = _ops_get_xml(
                client,
                url=f"{base_url}/rest-services/published-data/publication/epodoc/{safe_pub}/biblio",
                access_token=access_token,
            )
            if not biblio_xml and _SAFE_GLOBAL_DOCDB_RE.fullmatch(patent_id.docdb_with_kind):
                safe_docdb = quote(patent_id.docdb_with_kind, safe="")
                res.provider_calls += 1
                biblio_xml = _ops_get_xml(
                    client,
                    url=f"{base_url}/rest-services/published-data/publication/docdb/{safe_docdb}/biblio",
                    access_token=access_token,
                )
                if biblio_xml:
                    use_docdb = True
            if biblio_xml:
                records = parse_epo_biblio_xml(biblio_xml)
            if records:
                primary = records[0]
                for sibling in records[1:]:
                    if not primary.get("applicant_or_proprietor") and sibling.get(
                        "applicant_or_proprietor"
                    ):
                        primary["applicant_or_proprietor"] = sibling["applicant_or_proprietor"]
                    if not primary.get("filing_date") and sibling.get("filing_date"):
                        primary["filing_date"] = sibling["filing_date"]
                    merged_ipc = [str(c) for c in (primary.get("classes_or_ipc") or []) if c]
                    for code in sibling.get("classes_or_ipc") or []:
                        code_str = str(code)
                        if code_str and code_str not in merged_ipc and len(merged_ipc) < 12:
                            merged_ipc.append(code_str)
                    primary["classes_or_ipc"] = merged_ipc

                if use_docdb and _SAFE_GLOBAL_DOCDB_RE.fullmatch(patent_id.docdb_with_kind):
                    safe_docdb = quote(patent_id.docdb_with_kind, safe="")
                    legal_url = f"{base_url}/rest-services/legal/publication/docdb/{safe_docdb}"
                    family_url = f"{base_url}/rest-services/family/publication/docdb/{safe_docdb}"
                else:
                    legal_url = f"{base_url}/rest-services/legal/publication/epodoc/{safe_pub}"
                    family_url = f"{base_url}/rest-services/family/publication/epodoc/{safe_pub}"

                res.provider_calls += 1
                legal_xml = _ops_get_xml(client, url=legal_url, access_token=access_token)
                legal_events = parse_epo_legal_xml(legal_xml) if legal_xml else []

                res.provider_calls += 1
                family_xml = _ops_get_xml(client, url=family_url, access_token=access_token)
                family_members = parse_epo_family_xml(family_xml) if family_xml else []

                for rec in records:
                    rec["legal_status_events"] = legal_events
                    rec["family_members"] = family_members
                    if legal_events:
                        rec["status"] = legal_events[-1]
        else:
            safe_q = " ".join(re.sub(r'["<>()]+', " ", (query or "").strip()).split())
            if safe_q:
                text_expr = f'txt all "{safe_q}"' if " " in safe_q else f'txt="{safe_q}"'
                cql = text_expr if jur == "ALL" else f"pn={jur} and {text_expr}"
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
        canonical_ref=f"epo-ops:{jur}:{pub_number or q_norm}"[:255],
        payload={"records": records},
        ttl_seconds=settings.epo_ops_cache_ttl_seconds,
        now=datetime.now(UTC),
    )
    res.hits = [_hit_from_cached_record(rec, from_cache=False) for rec in records]
    return res


search_epo_patents = search_epo_indian_patents
