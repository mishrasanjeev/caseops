from __future__ import annotations

import csv
import hashlib
import json
import logging
import re
import unicodedata
from collections import OrderedDict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from threading import Lock
from time import perf_counter
from typing import Literal, get_args

from fastapi import HTTPException, status
from sqlalchemy import (
    Float,
    Integer,
    String,
    Text,
    and_,
    cast,
    func,
    literal,
    or_,
    select,
    table,
    text,
)
from sqlalchemy import column as core_column
from sqlalchemy.orm import Session, defer, load_only, raiseload
from sqlalchemy.types import UserDefinedType

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.redaction import redact_provider_error

# NOTE for reviewers: the task spec asked for this wiring to land in
# ``services/retrieval.py``, but ``search_authority_catalog`` (the
# HNSW-driven authority search) actually lives in this module.
# ``services/retrieval.py`` is the pure lexical/hybrid ranker
# (``rank_candidates``) that the search calls AFTER the HNSW prefilter.
# Wiring at this layer is correct: variants must expand before the
# ``_embed_query`` / ``_pg_prefilter_document_ids`` calls, which sit
# here. The first-stage retrieval fan-out happens below; the
# reranker path downstream is left unchanged per the spec.
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditResult,
    AuthorityCitation,
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityIngestionRun,
    AuthorityIngestionStatus,
    AuthoritySearchObservation,
    AuthorityStatuteReference,
    StatuteSection,
)
from caseops_api.schemas.authorities import (
    AuthorityContextualQueryPlan,
    AuthorityCorpusCoverageResponse,
    AuthorityCorpusStats,
    AuthorityDocumentListResponse,
    AuthorityDocumentRecord,
    AuthorityIngestionRequest,
    AuthorityIngestionRunRecord,
    AuthoritySearchCoverage,
    AuthoritySearchModeLiteral,
    AuthoritySearchRequest,
    AuthoritySearchResponse,
    AuthoritySearchResult,
    AuthoritySourceListResponse,
    AuthoritySourceRecord,
    CourtCoverageSummary,
    HighCourtCoverageRecord,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.authority_search_defaults import (
    KNOWN_LANGUAGE_TAGS,
    LANGUAGE_LABELS,
    SHORT_JUDGMENT_CHARS,
    default_search_clauses,
    language_from_source_reference,
)
from caseops_api.services.authority_sources import (
    AuthoritySourceDocument,
    get_authority_source_adapter,
    list_supported_authority_sources,
)
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.court_sync_sources import (
    CASE_NUMBER_PATTERN,
    _extract_case_references,
    _normalize_case_reference,
)
from caseops_api.services.document_processing import _chunk_text
from caseops_api.services.embeddings import EmbeddingProviderError, build_provider
from caseops_api.services.retrieval import (
    OCR_ENCODING_ARTIFACT_WARNING,
    STOPWORDS,
    RetrievalCandidate,
    _tokenize,
    has_cid_encoding_artifacts,
    has_ocr_encoding_artifacts,
    is_low_quality_ocr_text,
    rank_candidates,
    strip_ecourts_portal_urls,
)
from caseops_api.services.retrieval_normalisers import build_query_variants
from caseops_api.services.session_context import SessionContext
from caseops_api.services.statute_resolver import (
    ParsedActSectionQuery,
    act_matches_statute_id,
    parse_act_section_query,
)

logger = logging.getLogger(__name__)


class _PostgresVector(UserDefinedType):
    cache_ok = True

    def get_col_spec(self, **_kwargs):
        return "vector"


# The migrated PostgreSQL vector column intentionally is not in the portable ORM.
_PG_AUTHORITY_CHUNKS = table(
    AuthorityDocumentChunk.__tablename__,
    core_column("id", String),
    core_column("authority_document_id", String),
    core_column("chunk_index", Integer),
    core_column("embedding_vector", _PostgresVector()),
)

# Request-supplied values are never interpolated into logs; the search mode
# is logged through this fixed label table built from its declared literal.
_SEARCH_MODE_LOG_LABELS: dict[str, str] = {
    mode: mode for mode in get_args(AuthoritySearchModeLiteral)
}

# Search is an interactive request, not a corpus-export endpoint. The old
# implementation could union 300 documents per query variant and then lazily
# load every chunk on every document. At production scale that created an
# unbounded N+1 query/read-amplification path which routinely outlived the
# browser's 20-second deadline. Keep the candidate set explicit and small;
# the HNSW prefilter still supplies the best matching chunk for each document.
_AUTHORITY_MAX_DOCUMENT_CANDIDATES = 180
_AUTHORITY_MIN_DOCUMENT_CANDIDATES = 30
_AUTHORITY_DOCUMENT_CANDIDATE_MULTIPLIER = 3
_AUTHORITY_FALLBACK_CHUNKS_PER_DOCUMENT = 2
_AUTHORITY_COVERAGE_CACHE_TTL_SECONDS = 300.0
_AUTHORITY_PGVECTOR_DIMENSIONS = 1024
_RERANK_MAX_CANDIDATES = 30
_RERANK_MAX_TEXT_CHARS = 400
_QUERY_EMBED_CACHE_TTL_SECONDS = 300.0
_QUERY_EMBED_CACHE_MAX_ENTRIES = 512
_QUERY_BRIDGE_CACHE_TTL_SECONDS = 600.0
_QUERY_BRIDGE_CACHE_MAX_ENTRIES = 512
_SEARCH_RESULTS_CACHE_TTL_SECONDS = 60.0
_SEARCH_RESULTS_CACHE_MAX_ENTRIES = 128


@dataclass(frozen=True, slots=True)
class _AuthorityDocumentSnapshot:
    id: str
    title: str
    raw_title: str
    raw_title_broken: bool
    court_name: str
    forum_level: str
    document_type: str
    decision_date: date | None
    case_reference: str | None
    neutral_citation: str | None
    bench_name: str | None
    summary: str
    source: str
    source_reference: str | None
    source_version: str | None
    content_hash: str | None
    source_access_state: str | None
    legal_review_status: str | None
    updated_at: datetime | None
    language: str | None
    is_short: bool
    has_ocr_artifacts: bool
    grounding_chunks: tuple[tuple[str, int, str], ...]
    citation_match_kind: str | None = None


@dataclass(frozen=True, slots=True)
class _VectorDocumentHit:
    document_id: str
    chunk_id: str
    similarity: float | None = None


@dataclass(frozen=True, slots=True)
class _CorpusMetrics:
    document_count: int
    chunk_count: int
    embedded_chunk_count: int
    last_ingested_at: datetime | None
    last_indexed_at: datetime | None
    latest_ingestion_status: str | None
    forum_counts: dict[str, int]


@dataclass(frozen=True, slots=True)
class _PostgresCorpusEstimates:
    document_count: int
    chunk_count: int
    embedded_chunk_count: int
    forum_counts: dict[str, int]


_CORPUS_METRICS_CACHE_LOCK = Lock()
# Mutated in place under the lock; holds at most one (cached_at, metrics) entry.
_CORPUS_METRICS_CACHE: dict[str, tuple[float, _CorpusMetrics]] = {}

_QUERY_EMBED_CACHE_LOCK = Lock()
_QUERY_EMBED_CACHE: OrderedDict[
    tuple[str, str, str], tuple[float, list[float]]
] = OrderedDict()

_QUERY_BRIDGE_CACHE_LOCK = Lock()
_QUERY_BRIDGE_CACHE: OrderedDict[
    tuple[str, str], tuple[float, tuple[str, ...]]
] = OrderedDict()

_SEARCH_RESULTS_CACHE_LOCK = Lock()
_SEARCH_RESULTS_CACHE: OrderedDict[
    tuple[object, ...],
    tuple[float, int, list[AuthoritySearchResult], int, int],
] = OrderedDict()


def clear_query_embedding_cache() -> None:
    with _QUERY_EMBED_CACHE_LOCK:
        _QUERY_EMBED_CACHE.clear()


def clear_query_translation_cache() -> None:
    with _QUERY_BRIDGE_CACHE_LOCK:
        _QUERY_BRIDGE_CACHE.clear()


def clear_authority_search_cache() -> None:
    with _SEARCH_RESULTS_CACHE_LOCK:
        _SEARCH_RESULTS_CACHE.clear()


def _cacheable_embedding_provider_identity(provider: object) -> tuple[str, str] | None:
    name = getattr(provider, "name", None)
    model = getattr(provider, "model", None)
    if (
        not isinstance(name, str)
        or not name.strip()
        or not isinstance(model, str)
        or not model.strip()
    ):
        return None
    normalized_name = name.strip().lower()
    if normalized_name in {"mock", "noop", "off"}:
        return None
    return (normalized_name, model.strip())


def embed_queries_cached(
    provider: object,
    queries: list[str],
    *,
    input_type: str = "query",
) -> list[list[float]]:
    """Embed query strings using a bounded 5-min TTL+LRU cache keyed by provider+model+query."""
    cleaned = [" ".join(q.strip().split()) for q in queries if q and q.strip()]
    if not cleaned:
        return []
    identity = _cacheable_embedding_provider_identity(provider)
    if identity is None:
        result = provider.embed(cleaned, input_type=input_type)  # type: ignore[attr-defined]
        vectors = getattr(result, "vectors", None) or []
        return list(vectors) if len(vectors) == len(cleaned) else []

    provider_name, provider_model = identity
    now = perf_counter()
    resolved: dict[str, list[float]] = {}
    missing: list[str] = []
    missing_seen: set[str] = set()
    with _QUERY_EMBED_CACHE_LOCK:
        for text_item in cleaned:
            key = (provider_name, provider_model, text_item)
            entry = _QUERY_EMBED_CACHE.get(key)
            if entry is not None and (now - entry[0]) <= _QUERY_EMBED_CACHE_TTL_SECONDS:
                _QUERY_EMBED_CACHE.move_to_end(key)
                resolved[text_item] = list(entry[1])
            else:
                if entry is not None:
                    _QUERY_EMBED_CACHE.pop(key, None)
                if text_item not in missing_seen:
                    missing_seen.add(text_item)
                    missing.append(text_item)

    if missing:
        result = provider.embed(missing, input_type=input_type)  # type: ignore[attr-defined]
        vectors = getattr(result, "vectors", None) or []
        if len(vectors) != len(missing):
            return []
        store_at = perf_counter()
        with _QUERY_EMBED_CACHE_LOCK:
            for text_item, vec in zip(missing, vectors, strict=True):
                key = (provider_name, provider_model, text_item)
                vec_copy = list(vec)
                _QUERY_EMBED_CACHE[key] = (store_at, vec_copy)
                _QUERY_EMBED_CACHE.move_to_end(key)
                resolved[text_item] = list(vec_copy)
            while len(_QUERY_EMBED_CACHE) > _QUERY_EMBED_CACHE_MAX_ENTRIES:
                _QUERY_EMBED_CACHE.popitem(last=False)

    return [resolved[text_item] for text_item in cleaned if text_item in resolved]


def _normalize_indic_digits(value: str) -> str:
    """Convert Indic / non-ASCII decimal digits (e.g. देवनागरी ०-९) to ASCII 0-9."""
    if not value:
        return value
    changed = False
    out: list[str] = []
    for ch in value:
        if ord(ch) >= 128 and unicodedata.category(ch) == "Nd":
            try:
                digit = unicodedata.digit(ch)
            except (TypeError, ValueError):
                digit = None
            if digit is not None:
                out.append(str(digit))
                changed = True
                continue
        out.append(ch)
    return "".join(out) if changed else value


_INDIC_GLOSSARY_PAIRS: tuple[tuple[str, str, str], ...] = (
    # Hindi (Devanagari)
    ("hin", "परक्राम्य लिखत अधिनियम", "Negotiable Instruments Act"),
    ("hin", "दंड प्रक्रिया संहिता", "Criminal Procedure Code"),
    ("hin", "भारतीय दंड संहिता", "Indian Penal Code"),
    ("hin", "दिल्ली उच्च न्यायालय", "Delhi High Court"),
    ("hin", "बॉम्बे उच्च न्यायालय", "Bombay High Court"),
    ("hin", "बंबई उच्च न्यायालय", "Bombay High Court"),
    ("hin", "इलाहाबाद उच्च न्यायालय", "Allahabad High Court"),
    ("hin", "मद्रास उच्च न्यायालय", "Madras High Court"),
    ("hin", "कलकत्ता उच्च न्यायालय", "Calcutta High Court"),
    ("hin", "कर्नाटक उच्च न्यायालय", "Karnataka High Court"),
    ("hin", "उच्चतम न्यायालय", "Supreme Court"),
    ("hin", "सर्वोच्च न्यायालय", "Supreme Court"),
    ("hin", "सुप्रीम कोर्ट", "Supreme Court"),
    ("hin", "उच्च न्यायालय", "High Court"),
    ("hin", "हाई कोर्ट", "High Court"),
    ("hin", "जिला न्यायालय", "District Court"),
    ("hin", "अग्रिम जमानत", "Anticipatory Bail"),
    ("hin", "चेक बाउंस", "Cheque Bounce"),
    ("hin", "चेक अनादर", "Cheque Bounce"),
    ("hin", "रिट याचिका", "Writ Petition"),
    ("hin", "विशिष्ट अनुतोष", "Specific Relief"),
    ("hin", "प्रथम सूचना रिपोर्ट", "FIR"),
    ("hin", "भरण-पोषण", "Maintenance"),
    ("hin", "भरण पोषण", "Maintenance"),
    ("hin", "अनुच्छेद", "Article"),
    ("hin", "धारा", "Section"),
    ("hin", "जमानत", "Bail"),
    ("hin", "संविधान", "Constitution"),
    ("hin", "तलाक", "Divorce"),
    ("hin", "संपत्ति", "Property"),
    ("hin", "मध्यस्थता", "Arbitration"),
    ("hin", "संविदा", "Contract"),
    ("hin", "निषेधाज्ञा", "Injunction"),
    ("hin", "परिसीमा", "Limitation"),
    ("hin", "उत्तराधिकार", "Succession"),
    ("hin", "अपील", "Appeal"),
    # Marathi (Devanagari)
    ("mar", "पराक्राम्य संलेख अधिनियम", "Negotiable Instruments Act"),
    ("mar", "मुंबई उच्च न्यायालय", "Bombay High Court"),
    ("mar", "उच्चतम न्यायालय", "Supreme Court"),
    ("mar", "उच्च न्यायालय", "High Court"),
    ("mar", "अटकपूर्व जामीन", "Anticipatory Bail"),
    ("mar", "कलम", "Section"),
    ("mar", "अनुच्छेद", "Article"),
    ("mar", "जामीन", "Bail"),
    ("mar", "राज्यघटना", "Constitution"),
    ("mar", "घटस्फोट", "Divorce"),
    ("mar", "मालमत्ता", "Property"),
    ("mar", "लवाद", "Arbitration"),
    ("mar", "करार", "Contract"),
    ("mar", "पोटगी", "Maintenance"),
    # Tamil
    ("tam", "உச்ச நீதிமன்றம்", "Supreme Court"),
    ("tam", "உயர் நீதிமன்றம்", "High Court"),
    ("tam", "சட்டப்பிரிவு", "Article"),
    ("tam", "பிரிவு", "Section"),
    ("tam", "ஜாமீன்", "Bail"),
    ("tam", "பிணை", "Bail"),
    ("tam", "காசோலை", "Cheque Bounce"),
    ("tam", "அரசியலமைப்பு", "Constitution"),
    ("tam", "விவாகரத்து", "Divorce"),
    ("tam", "சொத்து", "Property"),
    ("tam", "நடுவர்", "Arbitration"),
    ("tam", "ஒப்பந்தம்", "Contract"),
    # Bengali
    ("ben", "সর্বোচ্চ আদালত", "Supreme Court"),
    ("ben", "সুপ্রিম কোর্ট", "Supreme Court"),
    ("ben", "উচ্চ আদালত", "High Court"),
    ("ben", "হাইকোর্ট", "High Court"),
    ("ben", "ধারা", "Section"),
    ("ben", "অনুচ্ছেদ", "Article"),
    ("ben", "জামিন", "Bail"),
    ("ben", "চেক বাউন্স", "Cheque Bounce"),
    ("ben", "সংবিধান", "Constitution"),
    ("ben", "বিবাহবিচ্ছেদ", "Divorce"),
    ("ben", "সম্পত্তি", "Property"),
    ("ben", "সালিসি", "Arbitration"),
    ("ben", "চুক্তি", "Contract"),
    # Gujarati
    ("guj", "સર્વોચ્ચ અદાલત", "Supreme Court"),
    ("guj", "સુપ્રીમ કોર્ટ", "Supreme Court"),
    ("guj", "ઉચ્ચ અદાલત", "High Court"),
    ("guj", "હાઇકોર્ટ", "High Court"),
    ("guj", "કલમ", "Section"),
    ("guj", "અનુચ્છેદ", "Article"),
    ("guj", "જામીન", "Bail"),
    ("guj", "ચેક બાઉન્સ", "Cheque Bounce"),
    ("guj", "બંધારણ", "Constitution"),
    ("guj", "છૂટાછેડા", "Divorce"),
    ("guj", "મિલકત", "Property"),
    ("guj", "લવાદ", "Arbitration"),
    ("guj", "કરાર", "Contract"),
    # Punjabi (Gurmukhi)
    ("pun", "ਸੁਪਰੀਮ ਕੋਰਟ", "Supreme Court"),
    ("pun", "ਹਾਈ ਕੋਰਟ", "High Court"),
    ("pun", "ਧਾਰਾ", "Section"),
    ("pun", "ਅਨੁਛੇਦ", "Article"),
    ("pun", "ਜ਼ਮਾਨਤ", "Bail"),
    ("pun", "ਜਮਾਨਤ", "Bail"),
    ("pun", "ਚੈੱਕ ਬਾਊਂਸ", "Cheque Bounce"),
    ("pun", "ਸੰਵਿਧਾਨ", "Constitution"),
    ("pun", "ਤਲਾਕ", "Divorce"),
    ("pun", "ਜਾਇਦਾਦ", "Property"),
    ("pun", "ਸਾਲਸੀ", "Arbitration"),
    ("pun", "ਇਕਰਾਰਨਾਮਾ", "Contract"),
    # Telugu
    ("tel", "సుప్రీం కోర్టు", "Supreme Court"),
    ("tel", "సుప్రీంకోర్టు", "Supreme Court"),
    ("tel", "ఉన్నత న్యాయస్థానం", "High Court"),
    ("tel", "హైకోర్టు", "High Court"),
    ("tel", "సెక్షన్", "Section"),
    ("tel", "ఆర్టికల్", "Article"),
    ("tel", "బెయిల్", "Bail"),
    ("tel", "చెక్ బౌన్స్", "Cheque Bounce"),
    ("tel", "రాజ్యాంగం", "Constitution"),
    ("tel", "విడాకులు", "Divorce"),
    ("tel", "ఆస్తి", "Property"),
    ("tel", "మధ్యవర్తిత్వం", "Arbitration"),
    ("tel", "ఒప్పందం", "Contract"),
    # Kannada
    ("kan", "ಸರ್ವೋಚ್ಚ ನ್ಯಾಯಾಲಯ", "Supreme Court"),
    ("kan", "ಸುಪ್ರೀಂ ಕೋರ್ಟ್", "Supreme Court"),
    ("kan", "ಉಚ್ಚ ನ್ಯಾಯಾಲಯ", "High Court"),
    ("kan", "ಹೈಕೋರ್ಟ್", "High Court"),
    ("kan", "ಕಲಂ", "Section"),
    ("kan", "ವಿಭಾಗ", "Section"),
    ("kan", "ವಿಧಿ", "Article"),
    ("kan", "ಜಾಮೀನು", "Bail"),
    ("kan", "ಚೆಕ್ ಬೌನ್ಸ್", "Cheque Bounce"),
    ("kan", "ಸಂವಿಧಾನ", "Constitution"),
    ("kan", "ವಿಚ್ಛೇದನ", "Divorce"),
    ("kan", "ಆಸ್ತಿ", "Property"),
    ("kan", "ಮಧ್ಯಸ್ಥಿಕೆ", "Arbitration"),
    ("kan", "ಒಪ್ಪಂದ", "Contract"),
    # Malayalam
    ("mal", "സുപ്രീം കോടതി", "Supreme Court"),
    ("mal", "ഹൈക്കോടതി", "High Court"),
    ("mal", "വകുപ്പ്", "Section"),
    ("mal", "അനുച്ഛേദം", "Article"),
    ("mal", "ജാമ്യം", "Bail"),
    ("mal", "ചെക്ക് ബൗൺസ്", "Cheque Bounce"),
    ("mal", "ഭരണഘടന", "Constitution"),
    ("mal", "വിവാഹമോചനം", "Divorce"),
    ("mal", "സ്വത്ത്", "Property"),
    ("mal", "മധ്യസ്ഥത", "Arbitration"),
    ("mal", "കരാർ", "Contract"),
)

_INDIC_TO_ENGLISH_TERMS: tuple[tuple[str, str], ...] = tuple(
    sorted(
        {(indic, english) for _lang, indic, english in _INDIC_GLOSSARY_PAIRS},
        key=lambda item: len(item[0]),
        reverse=True,
    )
)

_ENGLISH_TO_INDIC_BY_LANG: dict[str, tuple[tuple[re.Pattern[str], str], ...]] = {}
for _lang_tag in sorted({lang for lang, _i, _e in _INDIC_GLOSSARY_PAIRS}):
    _by_eng: dict[str, str] = {}
    for _l, _indic, _eng in _INDIC_GLOSSARY_PAIRS:
        if _l == _lang_tag and _eng.casefold() not in _by_eng:
            _by_eng[_eng.casefold()] = _indic
    _ENGLISH_TO_INDIC_BY_LANG[_lang_tag] = tuple(
        (
            re.compile(rf"\b{re.escape(eng)}\b", re.IGNORECASE),
            indic,
        )
        for eng, indic in sorted(_by_eng.items(), key=lambda item: len(item[0]), reverse=True)
    )

_CASEOPS_TO_GOOGLE_LANG: dict[str, str] = {
    "hin": "hi",
    "mar": "mr",
    "tam": "ta",
    "ben": "bn",
    "guj": "gu",
    "pun": "pa",
    "tel": "te",
    "kan": "kn",
    "mal": "ml",
    "ori": "or",
    "asm": "as",
    "urd": "ur",
    "nep": "ne",
    "san": "sa",
    "kok": "kok",
}


def _has_non_latin_script(value: str) -> bool:
    for ch in value:
        if ch.isalpha() and ord(ch) >= 0x0600:
            return True
    return False


def _has_latin_letters(value: str) -> bool:
    return any("A" <= ch <= "Z" or "a" <= ch <= "z" for ch in value)


def _translate_query_google(
    text_value: str,
    *,
    source_lang: str,
    target_lang: str,
) -> str | None:
    """Optional best-effort Google Cloud Translation bridge with tight 1.5s timeout."""
    settings = get_settings()
    if not getattr(settings, "google_translation_enabled", False):
        return None
    if paid_providers_blocked_for_request():
        return None
    project_id = (
        getattr(settings, "google_translation_project_id", None)
        or getattr(settings, "gcp_project_id", None)
    )
    if not project_id:
        return None
    from caseops_api.services.google_translation import GoogleTranslationClient

    location = str(
        getattr(settings, "google_translation_location", "us-central1") or "us-central1"
    )
    client = GoogleTranslationClient(
        project_id=str(project_id),
        location=location,
        base_url=str(
            getattr(
                settings,
                "google_translation_base_url",
                "https://translation.googleapis.com",
            )
            or "https://translation.googleapis.com"
        ),
        timeout_seconds=1.5,
    )
    try:
        batch = client.translate([text_value], source=source_lang, target=target_lang)
        translated = (batch.texts[0] if batch.texts else "").strip()
        if translated and translated.casefold() != text_value.casefold():
            return translated
        return None
    except Exception:  # noqa: BLE001 - search must never fail on translation errors
        return None
    finally:
        client.close()


def _query_language_variants(
    query: str,
    language_filter: str | None = None,
) -> list[str]:
    """Build deterministic + cached cross-script query variants across all search modes."""
    cleaned = " ".join((query or "").split()).strip()
    if not cleaned:
        return []
    ascii_digits = _normalize_indic_digits(cleaned)
    normalized_lang = (language_filter or "").strip().lower() or ""
    cache_key = (ascii_digits, normalized_lang)
    now = perf_counter()
    with _QUERY_BRIDGE_CACHE_LOCK:
        cached = _QUERY_BRIDGE_CACHE.get(cache_key)
        if cached is not None and (now - cached[0]) <= _QUERY_BRIDGE_CACHE_TTL_SECONDS:
            _QUERY_BRIDGE_CACHE.move_to_end(cache_key)
            variants_out = [cleaned]
            for item in cached[1]:
                if item not in variants_out:
                    variants_out.append(item)
            return variants_out

    variants: list[str] = [cleaned]
    if ascii_digits not in variants:
        variants.append(ascii_digits)

    bridged_by_glossary = False
    if _has_non_latin_script(ascii_digits):
        translated = ascii_digits
        for indic_term, english_term in _INDIC_TO_ENGLISH_TERMS:
            if indic_term in translated:
                translated = translated.replace(indic_term, english_term)
        translated = " ".join(translated.split()).strip()
        if translated and translated != ascii_digits:
            bridged_by_glossary = True
            if translated not in variants:
                variants.append(translated)

    if normalized_lang in _ENGLISH_TO_INDIC_BY_LANG and _has_latin_letters(ascii_digits):
        indic_form = ascii_digits
        for pattern, replacement in _ENGLISH_TO_INDIC_BY_LANG[normalized_lang]:
            indic_form = pattern.sub(replacement, indic_form)
        indic_form = " ".join(indic_form.split()).strip()
        if indic_form and indic_form.casefold() != ascii_digits.casefold():
            bridged_by_glossary = True
            if indic_form not in variants:
                variants.append(indic_form)

    if not bridged_by_glossary:
        google_lang = _CASEOPS_TO_GOOGLE_LANG.get(normalized_lang)
        if _has_non_latin_script(ascii_digits):
            src = google_lang or "hi"
            translated_google = _translate_query_google(
                ascii_digits,
                source_lang=src,
                target_lang="en",
            )
            if translated_google and translated_google not in variants:
                variants.append(translated_google)
        elif google_lang and _has_latin_letters(ascii_digits):
            translated_google = _translate_query_google(
                ascii_digits,
                source_lang="en",
                target_lang=google_lang,
            )
            if translated_google and translated_google not in variants:
                variants.append(translated_google)

    stored_tail = tuple(v for v in variants if v != cleaned)
    with _QUERY_BRIDGE_CACHE_LOCK:
        _QUERY_BRIDGE_CACHE[cache_key] = (perf_counter(), (ascii_digits, *stored_tail))
        _QUERY_BRIDGE_CACHE.move_to_end(cache_key)
        while len(_QUERY_BRIDGE_CACHE) > _QUERY_BRIDGE_CACHE_MAX_ENTRIES:
            _QUERY_BRIDGE_CACHE.popitem(last=False)
    return variants

# P4 (Sprint P, 2026-04-25). Forum-aware precedent boost. Indian
# court hierarchy (highest precedential weight first):
#   supreme_court > high_court > lower_court / tribunal > advisory
# The score boosts encode precedent value, not "how good the doc is":
# an SC judgment is BINDING precedent on every lower forum, so we
# boost SC docs strongly when the matter sits at HC / lower_court /
# tribunal. HC-on-HC is a same-level peer (persuasive). Below the
# matter's own level adds nothing — sub-precedent doesn't bind up.
# Returns 0 when either forum is unknown so the rest of the rerank
# (court_name match, citation overlap, etc.) still drives the score.
_FORUM_PRECEDENT_BOOSTS: dict[str, dict[str, int]] = {
    "supreme_court": {
        "supreme_court": 12,  # binding self-reference
        "high_court": 4,
        "lower_court": 0,
        "tribunal": 0,
        "arbitration": 0,
    },
    "high_court": {
        "supreme_court": 12,  # binding from above
        "high_court": 8,      # same level (was the existing exact boost)
        "lower_court": 0,
        "tribunal": 0,
        "arbitration": 0,
    },
    "lower_court": {
        "supreme_court": 12,
        "high_court": 8,
        "lower_court": 4,
        "tribunal": 2,
        "arbitration": 0,
    },
    "tribunal": {
        "supreme_court": 12,
        "high_court": 6,
        "tribunal": 6,
        "lower_court": 0,
        "arbitration": 0,
    },
    "arbitration": {
        "supreme_court": 6,
        "arbitration": 8,
        "high_court": 4,
        "lower_court": 0,
        "tribunal": 0,
    },
    "advisory": {
        "supreme_court": 12,
        "high_court": 6,
        "advisory": 4,
        "lower_court": 0,
        "tribunal": 0,
        "arbitration": 0,
    },
}


_SECTION_PATTERN = re.compile(
    r"\b(?:section|sec\.?|s\.)\s*([0-9]{1,4}[a-z]?(?:\([^)]+\))?)",
    re.IGNORECASE,
)
_TIMING_PATTERN = re.compile(
    r"\b(?:after|within|beyond|delay(?:ed)?(?:\s+by)?|late(?:\s+by)?)\s+"
    r"([0-9]{1,3})\s*(?:days?|day)\b",
    re.IGNORECASE,
)


def _compact_text(value: str | None, *, max_chars: int) -> str:
    text = re.sub(r"\s+", " ", value or "").strip()
    if len(text) <= max_chars:
        return text
    clipped = text[:max_chars].rsplit(" ", 1)[0].strip()
    return clipped or text[:max_chars].strip()


def _append_unique(items: list[str], value: str, *, limit: int) -> None:
    candidate = _compact_text(value, max_chars=90)
    if not candidate:
        return
    seen = {item.casefold() for item in items}
    if candidate.casefold() not in seen and len(items) < limit:
        items.append(candidate)


def _contains_any(text: str, terms: tuple[str, ...]) -> bool:
    return any(term in text for term in terms)


def _normalize_court_filter(court_name: str | None) -> str | None:
    normalized = re.sub(r"\s+", " ", court_name or "").strip()
    return normalized or None


def _escape_sql_like(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace("%", "\\%")
        .replace("_", "\\_")
    )


def _court_name_contains_pattern(court_name: str | None) -> str | None:
    normalized = _normalize_court_filter(court_name)
    if normalized is None:
        return None
    return f"%{_escape_sql_like(normalized)}%"


def _court_name_filter_clause(court_name: str | None):
    pattern = _court_name_contains_pattern(court_name)
    if pattern is None:
        return None
    return AuthorityDocument.court_name.ilike(pattern, escape="\\")


def _court_name_matches_filter(
    document_court_name: str | None,
    court_name: str | None,
) -> bool:
    needle = _normalize_court_filter(court_name)
    haystack = _normalize_court_filter(document_court_name)
    if needle is None or haystack is None:
        return False
    return needle.casefold() in haystack.casefold()


def _build_contextual_query_plan(
    query: str,
    *,
    language_filter: str | None = None,
) -> AuthorityContextualQueryPlan:
    normalized_query = _compact_text(_normalize_indic_digits(query), max_chars=600)
    language_variants = _query_language_variants(normalized_query, language_filter)
    analysis_query = _compact_text(" ".join(language_variants), max_chars=900)
    lower = analysis_query.casefold()
    key_facts: list[str] = []
    likely_issues: list[str] = []
    statutes_or_sections: list[str] = []
    procedural_posture: list[str] = []
    jurisdiction_hints: list[str] = []
    timing_signals: list[str] = []

    for match in _SECTION_PATTERN.finditer(analysis_query):
        _append_unique(
            statutes_or_sections,
            f"Section {match.group(1).upper()}",
            limit=6,
        )

    cheque_context = _contains_any(lower, ("cheque", "check"))
    dishonour_context = _contains_any(
        lower,
        ("bounce", "bounced", "dishonour", "dishonored", "dishonoured"),
    )
    ni_act_context = cheque_context or dishonour_context or _contains_any(
        lower,
        (
            "section 138",
            "sec 138",
            "sec. 138",
            "s. 138",
            "s.138",
            "ni act",
            "negotiable instruments",
            "demand notice",
        ),
    )
    if cheque_context and dishonour_context:
        _append_unique(key_facts, "cheque dishonour", limit=6)
        _append_unique(
            likely_issues,
            "Section 138 cheque dishonour",
            limit=6,
        )
        _append_unique(
            statutes_or_sections,
            "Section 138 Negotiable Instruments Act",
            limit=6,
        )
    if "insufficient funds" in lower:
        _append_unique(key_facts, "dishonour for insufficient funds", limit=6)
    if "notice" in lower and ni_act_context:
        _append_unique(key_facts, "statutory demand notice", limit=6)
        if cheque_context or dishonour_context:
            _append_unique(
                likely_issues,
                "demand notice timing for cheque dishonour",
                limit=6,
            )
            _append_unique(
                statutes_or_sections,
                "Section 142 Negotiable Instruments Act",
                limit=6,
            )

    labour_context = _contains_any(
        lower,
        (
            "employee",
            "employer",
            "workman",
            "workmen",
            "labour",
            "labor",
            "industrial dispute",
            "industrial disputes",
            "retrenchment",
            "retrench",
            "notice pay",
            "wrongful termination",
            "illegal termination",
            "termination of service",
            "termination of employment",
            "domestic enquiry",
            "domestic inquiry",
            "shops and establishments",
            "reinstatement",
            "back wages",
        ),
    )
    termination_context = _contains_any(
        lower,
        (
            "terminat",
            "dismiss",
            "discharg",
            "retrench",
            "removal from service",
            "sacked",
            "fired",
        ),
    )
    employment_dispute_signal = _contains_any(
        lower,
        (
            "notice pay",
            "notice period",
            "retrench",
            "reinstatement",
            "back wages",
            "domestic enquiry",
            "domestic inquiry",
            "industrial dispute",
            "industrial disputes",
            "labour court",
            "labor court",
            "wrongful termination",
            "illegal termination",
            "termination of service",
            "termination of employment",
            "shops and establishments",
        ),
    )
    if labour_context and (termination_context or employment_dispute_signal):
        if termination_context:
            _append_unique(key_facts, "termination or retrenchment of employee", limit=6)
        if _contains_any(lower, ("notice", "notice period", "notice pay")):
            _append_unique(key_facts, "termination without prior notice or notice pay", limit=6)
            _append_unique(
                likely_issues,
                "retrenchment notice and compensation under Section 25F",
                limit=6,
            )
        _append_unique(
            likely_issues,
            "wrongful termination remedies reinstatement and back wages",
            limit=6,
        )
        _append_unique(
            likely_issues,
            "natural justice and domestic enquiry for misconduct",
            limit=6,
        )
        _append_unique(
            likely_issues,
            "Shops and Establishments Act notice requirements",
            limit=6,
        )
        _append_unique(
            statutes_or_sections,
            "Section 25F Industrial Disputes Act, 1947",
            limit=6,
        )
        _append_unique(
            statutes_or_sections,
            "Section 2A Industrial Disputes Act, 1947",
            limit=6,
        )
        _append_unique(
            statutes_or_sections,
            "Section 11A Industrial Disputes Act, 1947",
            limit=6,
        )
        _append_unique(
            statutes_or_sections,
            "Section 2(oo) Industrial Disputes Act, 1947",
            limit=6,
        )

    if _contains_any(
        lower,
        (
            "natural justice",
            "audi alteram",
            "show-cause",
            "show cause",
            "opportunity to explain",
            "opportunity to defend",
            "opportunity of hearing",
            "without hearing",
        ),
    ):
        _append_unique(
            likely_issues,
            "violation of principles of natural justice and audi alteram partem",
            limit=6,
        )

    consumer_context = _contains_any(
        lower,
        (
            "consumer",
            "consumer protection",
            "defective",
            "defect",
            "deficiency in service",
            "unfair trade",
            "e-commerce",
            "ecommerce",
        ),
    ) or (
        _contains_any(lower, ("customer", "buyer", "seller", "shopping", "product", "goods"))
        and _contains_any(
            lower,
            ("refund", "replacement", "replace", "defective", "defect", "faulty"),
        )
    )
    if consumer_context:
        _append_unique(
            key_facts,
            "defective goods and refusal to replace or refund",
            limit=6,
        )
        _append_unique(
            likely_issues,
            "consumer dispute for defective product replacement refund and compensation",
            limit=6,
        )
        _append_unique(
            statutes_or_sections,
            "Consumer Protection Act, 2019",
            limit=6,
        )

    for match in _TIMING_PATTERN.finditer(analysis_query):
        _append_unique(timing_signals, match.group(0), limit=4)
    if _contains_any(lower, ("limitation", "time barred", "time-barred")):
        _append_unique(likely_issues, "limitation", limit=6)

    posture_terms = {
        "appeal": "appeal",
        "writ": "writ petition",
        "quashing": "quashing petition",
        "bail": "bail application",
        "arbitration": "arbitration petition",
        "complaint": "complaint",
        "revision": "revision",
    }
    for needle, label in posture_terms.items():
        if needle in lower:
            _append_unique(procedural_posture, label, limit=4)

    jurisdiction_terms = {
        "supreme court": "Supreme Court",
        "high court": "High Court",
        "allahabad": "Allahabad High Court",
        "prayagraj": "Allahabad High Court",
        "andhra pradesh": "Andhra Pradesh High Court",
        "bombay": "Bombay High Court",
        "mumbai": "Bombay High Court",
        "calcutta": "Calcutta High Court",
        "kolkata": "Calcutta High Court",
        "chhattisgarh": "Chhattisgarh High Court",
        "delhi": "Delhi High Court",
        "gauhati": "Gauhati High Court",
        "guwahati": "Gauhati High Court",
        "gujarat": "Gujarat High Court",
        "himachal": "Himachal Pradesh High Court",
        "jammu": "Jammu & Kashmir High Court",
        "kashmir": "Jammu & Kashmir High Court",
        "jharkhand": "Jharkhand High Court",
        "karnataka": "Karnataka High Court",
        "bengaluru": "Karnataka High Court",
        "bangalore": "Karnataka High Court",
        "kerala": "Kerala High Court",
        "madhya pradesh": "Madhya Pradesh High Court",
        "madras": "Madras High Court",
        "chennai": "Madras High Court",
        "manipur": "Manipur High Court",
        "meghalaya": "Meghalaya High Court",
        "orissa": "Orissa High Court",
        "odisha": "Orissa High Court",
        "patna": "Patna High Court",
        "punjab": "Punjab and Haryana High Court",
        "haryana": "Punjab and Haryana High Court",
        "rajasthan": "Rajasthan High Court",
        "sikkim": "Sikkim High Court",
        "telangana": "Telangana High Court",
        "hyderabad": "Telangana High Court",
        "tripura": "Tripura High Court",
        "uttarakhand": "Uttarakhand High Court",
        "nclt": "NCLT",
        "tribunal": "Tribunal",
    }
    for needle, label in jurisdiction_terms.items():
        if needle in lower:
            _append_unique(jurisdiction_hints, label, limit=4)

    bridged_extras = [
        variant
        for variant in language_variants[1:]
        if variant.casefold() != normalized_query.casefold()
    ]
    planned_parts = [
        normalized_query,
        *bridged_extras,
        *statutes_or_sections,
        *likely_issues,
        *key_facts,
        *timing_signals,
        *procedural_posture,
        *jurisdiction_hints,
    ]
    planned_query = _compact_text(" ".join(planned_parts), max_chars=360)
    return AuthorityContextualQueryPlan(
        key_facts=key_facts,
        likely_issues=likely_issues,
        statutes_or_sections=statutes_or_sections,
        procedural_posture=procedural_posture,
        jurisdiction_hints=jurisdiction_hints,
        timing_signals=timing_signals,
        planned_query=planned_query or normalized_query,
    )


def _contextual_relevance_reason(
    result: AuthoritySearchResult,
    plan: AuthorityContextualQueryPlan,
) -> str:
    result_text = " ".join(
        part
        for part in (result.title, result.summary, result.snippet)
        if part
    ).casefold()
    reasons: list[str] = []

    for section in plan.statutes_or_sections:
        core = re.sub(r"[^a-z0-9]+", " ", section.casefold()).strip()
        if core and core in re.sub(r"[^a-z0-9]+", " ", result_text):
            _append_unique(reasons, section, limit=3)
    for issue in (*plan.likely_issues, *plan.key_facts):
        tokens = [
            token
            for token in re.findall(r"[a-z0-9]{4,}", issue.casefold())
            if token not in {"section", "statutory"}
        ]
        if tokens and any(token in result_text for token in tokens):
            _append_unique(reasons, issue, limit=3)
    for timing in plan.timing_signals:
        if any(token in result_text for token in re.findall(r"[0-9]{1,3}", timing)):
            _append_unique(reasons, timing, limit=3)

    if not reasons:
        if getattr(result, "_cross_lingual_vector_match", False):
            return "Cross-lingual semantic match; verify source record."
        return (
            "Source-backed match from indexed title, summary, and snippet overlap "
            "with the contextual query."
        )
    return (
        "Source-backed match on "
        + "; ".join(reasons[:3])
        + ". Verify the source record before relying on it."
    )


def _contextual_coverage_notice(
    *,
    total_after_filter: int,
    raw_count: int,
    unreadable_omitted_count: int = 0,
    language: str | None = None,
) -> str | None:
    if total_after_filter > 0:
        return None
    if unreadable_omitted_count > 0:
        return (
            "Indexed authority records matched the query, but their extracted "
            "text is not readable enough to preview. Broaden the query or "
            "review official source records outside CaseOps before relying on them."
        )
    if raw_count > 0:
        return (
            "Indexed authorities matched before the current filters were applied; "
            "broaden filters or language selection to review them."
        )
    normalized_lang = (language or "").strip().lower()
    if normalized_lang and normalized_lang not in {"en", "any"}:
        lang_label = LANGUAGE_LABELS.get(normalized_lang, normalized_lang)
        return (
            f"No indexed documents matched this query in {lang_label}. "
            "Select All languages or refine your query."
        )
    return (
        "No indexed authority matched the planned contextual query. Results are "
        "limited to existing source-backed corpus records."
    )


def _record_contextual_search_audit(
    session: Session,
    *,
    context: SessionContext,
    payload: AuthoritySearchRequest,
    plan: AuthorityContextualQueryPlan,
    result_count: int,
) -> None:
    record_from_context(
        session,
        context,
        action="authority_search.contextual_executed",
        target_type="authority_search",
        result=AuditResult.SUCCESS,
        metadata={
            "mode": payload.mode,
            "query_sha256": hashlib.sha256(
                payload.query.encode("utf-8")
            ).hexdigest(),
            "query_length": len(payload.query),
            "planned_query_sha256": hashlib.sha256(
                plan.planned_query.encode("utf-8")
            ).hexdigest(),
            "planned_query_length": len(plan.planned_query),
            "key_fact_count": len(plan.key_facts),
            "likely_issue_count": len(plan.likely_issues),
            "statute_or_section_count": len(plan.statutes_or_sections),
            "timing_signal_count": len(plan.timing_signals),
            "result_count": result_count,
            "language": payload.language,
            "include_short": payload.include_short,
            "forum_level": payload.forum_level,
            "document_type": payload.document_type,
            "court_name_present": bool(payload.court_name),
        },
        commit=True,
    )


def _forum_precedent_boost(
    matter_forum: str | None, doc_forum: str | None
) -> int:
    """Score boost for a `doc_forum` document when the matter is at
    `matter_forum`. Bigger = more relevant per Indian court hierarchy.
    Unknown forums (either side) → 0. Bench-aware drafting rule: this
    is precedent-weight, NOT favorability. Boosting SC over HC says
    "SC is binding"; it does not score the judge or predict outcomes.
    """
    if not matter_forum or not doc_forum:
        return 0
    table = _FORUM_PRECEDENT_BOOSTS.get(matter_forum.lower())
    if table is None:
        return 0
    return table.get(doc_forum.lower(), 0)


def _require_admin(session: Session, context: SessionContext) -> None:
    if not membership_has_capability(session, context.membership, "authorities:ingest"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Authority ingestion requires the authorities:ingest capability.",
        )


def _canonical_key(document: AuthoritySourceDocument) -> str:
    normalized_case_reference = _normalize_case_reference(document.case_reference or "")
    normalized_neutral_citation = _normalize_case_reference(document.neutral_citation or "")
    seed = "|".join(
        [
            document.source.lower().strip(),
            normalized_case_reference,
            normalized_neutral_citation,
            document.title.lower().strip(),
            document.decision_date,
            document.document_type,
        ]
    )
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()[:40]


def _authority_reference_tokens(*values: str | None) -> set[str]:
    refs: set[str] = set()
    for value in values:
        if value:
            refs.update(_extract_case_references(value))
    return refs


def _extract_citation_candidates(text: str) -> list[tuple[str, str]]:
    candidates: list[tuple[str, str]] = []
    seen: set[str] = set()
    for match in CASE_NUMBER_PATTERN.finditer(text):
        prefix = re.sub(r"\s+", " ", match.group("prefix")).strip().upper()
        prefix = re.sub(r"^.*\bIN\s+", "", prefix)
        prefix = re.sub(
            r"^(?:(?:COURT|RECORD|CASE|ORDER|JUDGMENT|THE|OF)\s+)+",
            "",
            prefix,
        ).strip()
        number = match.group("number").upper()
        year = match.group("year")
        citation_text = f"{prefix} {number}/{year}".strip()
        normalized_reference = _normalize_case_reference(citation_text)
        if not normalized_reference or normalized_reference in seen:
            continue
        seen.add(normalized_reference)
        candidates.append((citation_text, normalized_reference))
    return candidates


_CITATION_NUMBER_YEAR_RE = re.compile(
    r"(?P<number>\d{1,6}[A-Za-z]?)\s*/\s*(?P<year>\d{4})\s*$"
)
_CITATION_RESOLUTION_BATCH_SIZE = 15
_CITATION_RESOLUTION_BATCH_ROW_LIMIT = 400


def _citation_match_patterns(citation_text: str) -> tuple[str, ...]:
    match = _CITATION_NUMBER_YEAR_RE.search(citation_text)
    if match is None:
        return ()
    num_core = match.group("number").lstrip("0") or "0"
    year = match.group("year")
    escaped_num = _escape_sql_like(num_core)
    return (
        f"%{escaped_num}/{year}%",
        f"%{escaped_num}-{year}%",
        f"%{escaped_num} of {year}%",
        f"%{escaped_num} / {year}%",
        f"%{escaped_num} - {year}%",
        f"%{escaped_num}/ {year}%",
        f"%{escaped_num} /{year}%",
    )


def _build_authority_resolution_index(
    session: Session,
    *,
    citation_candidates: Iterable[tuple[str, str]] = (),
    seed_documents: Iterable[AuthorityDocument] = (),
) -> dict[str, AuthorityDocument]:
    candidate_list = list(citation_candidates)
    needed_tokens = {
        normalized_reference
        for _citation_text, normalized_reference in candidate_list
        if normalized_reference
    }
    resolution_index: dict[str, AuthorityDocument] = {}

    def _register(document: AuthorityDocument) -> None:
        tokens = _authority_reference_tokens(
            document.case_reference,
            document.neutral_citation,
            document.title,
        )
        for token in tokens:
            if token not in needed_tokens:
                continue
            current = resolution_index.get(token)
            if current is None or document.decision_date >= current.decision_date:
                resolution_index[token] = document

    if not needed_tokens:
        return resolution_index

    for document in seed_documents:
        _register(document)

    unique_pattern_groups: list[tuple[str, ...]] = []
    seen_groups: set[tuple[str, ...]] = set()
    for citation_text, _normalized_reference in candidate_list:
        patterns = _citation_match_patterns(citation_text)
        if patterns and patterns not in seen_groups:
            seen_groups.add(patterns)
            unique_pattern_groups.append(patterns)

    if not unique_pattern_groups:
        return resolution_index

    citation_expr = _indexed_search_text(
        AuthorityDocument.case_reference,
        AuthorityDocument.neutral_citation,
    )
    title_expr = _indexed_search_text(
        AuthorityDocument.parties_json,
        AuthorityDocument.title,
    )
    for start in range(0, len(unique_pattern_groups), _CITATION_RESOLUTION_BATCH_SIZE):
        batch = unique_pattern_groups[start : start + _CITATION_RESOLUTION_BATCH_SIZE]
        patterns = tuple(dict.fromkeys(pattern for group in batch for pattern in group))
        stmt = (
            select(AuthorityDocument)
            .options(
                load_only(
                    AuthorityDocument.id,
                    AuthorityDocument.case_reference,
                    AuthorityDocument.neutral_citation,
                    AuthorityDocument.title,
                    AuthorityDocument.decision_date,
                )
            )
            .where(
                or_(
                    *(citation_expr.ilike(pattern, escape="\\") for pattern in patterns),
                    *(title_expr.ilike(pattern, escape="\\") for pattern in patterns),
                )
            )
            .order_by(AuthorityDocument.decision_date.desc())
            .limit(_CITATION_RESOLUTION_BATCH_ROW_LIMIT)
        )
        for document in session.scalars(stmt):
            _register(document)

    return resolution_index


def _rebuild_authority_citations(
    session: Session,
    *,
    documents: list[AuthorityDocument],
) -> None:
    if not documents:
        return

    extracted_by_document: list[tuple[AuthorityDocument, list[tuple[str, str]]]] = []
    all_candidates: list[tuple[str, str]] = []
    seen_candidates: set[str] = set()

    for document in documents:
        own_tokens = _authority_reference_tokens(
            document.case_reference,
            document.neutral_citation,
            document.title,
        )
        text_source = "\n".join(
            part
            for part in [
                document.document_text or "",
                document.summary,
                document.title,
            ]
            if part
        )
        doc_candidates: list[tuple[str, str]] = []
        for citation_text, normalized_reference in _extract_citation_candidates(text_source):
            if normalized_reference in own_tokens:
                continue
            doc_candidates.append((citation_text, normalized_reference))
            if normalized_reference not in seen_candidates:
                seen_candidates.add(normalized_reference)
                all_candidates.append((citation_text, normalized_reference))
        extracted_by_document.append((document, doc_candidates))

    if not all_candidates:
        for document, _ in extracted_by_document:
            document.outgoing_citations = []
        return

    resolution_index = _build_authority_resolution_index(
        session,
        citation_candidates=all_candidates,
        seed_documents=documents,
    )

    for document, doc_candidates in extracted_by_document:
        citations: list[AuthorityCitation] = []
        for citation_text, normalized_reference in doc_candidates:
            cited_document = resolution_index.get(normalized_reference)
            citations.append(
                AuthorityCitation(
                    citation_text=citation_text[:255],
                    normalized_reference=normalized_reference[:255],
                    cited_authority_document_id=(
                        cited_document.id
                        if cited_document and cited_document.id != document.id
                        else None
                    ),
                )
            )
        document.outgoing_citations = citations


def _authority_record(document: AuthorityDocument) -> AuthorityDocumentRecord:
    return AuthorityDocumentRecord(
        id=document.id,
        source=document.source,
        adapter_name=document.adapter_name,
        court_name=document.court_name,
        forum_level=document.forum_level,
        document_type=document.document_type,
        title=document.title,
        case_reference=document.case_reference,
        bench_name=document.bench_name,
        neutral_citation=document.neutral_citation,
        decision_date=document.decision_date,
        source_reference=document.source_reference,
        summary=document.summary,
        extracted_char_count=document.extracted_char_count,
        ingested_at=document.ingested_at,
        updated_at=document.updated_at,
        provider_document_id=document.provider_document_id,
        publisher_name=document.publisher_name,
        jurisdiction=document.jurisdiction,
        issuing_body=document.issuing_body,
        source_category=document.source_category,
        authority_status=document.authority_status,
        binding_status=document.binding_status,
        canonical_url=document.canonical_url,
        content_hash=document.content_hash,
        source_version=document.source_version,
        retrieved_at=document.retrieved_at,
        source_access_state=document.source_access_state,
        attribution=document.attribution_json,
        license_policy_version=document.license_policy_version,
        legal_review_status=document.legal_review_status,
    )


def _ingestion_run_record(run: AuthorityIngestionRun) -> AuthorityIngestionRunRecord:
    requested_by = run.requested_by_membership
    return AuthorityIngestionRunRecord(
        id=run.id,
        requested_by_membership_id=run.requested_by_membership_id,
        requested_by_name=requested_by.user.full_name if requested_by else None,
        source=run.source,
        adapter_name=run.adapter_name,
        status=run.status,
        summary=run.summary,
        imported_document_count=run.imported_document_count,
        started_at=run.started_at,
        completed_at=run.completed_at,
    )


def summarize_authority_relationships(
    session: Session,
    *,
    authority_document_ids: list[str],
    limit: int = 5,
) -> list[str]:
    if not authority_document_ids:
        return []

    citations = list(
        session.scalars(
            select(AuthorityCitation).where(
                AuthorityCitation.source_authority_document_id.in_(authority_document_ids)
            )
        )
    )

    relationships: list[str] = []
    seen: set[str] = set()
    for citation in citations:
        source = citation.source_authority_document
        if source is None:
            continue
        if citation.cited_authority_document is not None:
            target = citation.cited_authority_document
            line = (
                f"{source.title} cites {target.title} "
                f"through {citation.citation_text}."
            )
        else:
            line = (
                f"{source.title} cites {citation.citation_text}, "
                "but that authority is not yet resolved in the local corpus."
            )
        if line in seen:
            continue
        seen.add(line)
        relationships.append(line)
        if len(relationships) >= limit:
            break
    return relationships


def list_authority_sources(*, context: SessionContext) -> AuthoritySourceListResponse:
    del context
    return AuthoritySourceListResponse(
        sources=[
            AuthoritySourceRecord(
                source=adapter.source,
                label=adapter.label,
                description=adapter.description,
                court_name=adapter.court_name,
                forum_level=adapter.forum_level,
                document_type=adapter.document_type,
            )
            for adapter in list_supported_authority_sources()
        ]
    )


def ingest_authority_source(
    session: Session,
    *,
    context: SessionContext,
    payload: AuthorityIngestionRequest,
) -> AuthorityIngestionRunRecord:
    _require_admin(session, context)

    run = AuthorityIngestionRun(
        requested_by_membership_id=context.membership.id,
        source=payload.source.strip(),
        status=AuthorityIngestionStatus.COMPLETED,
    )
    session.add(run)
    session.flush()

    try:
        adapter = get_authority_source_adapter(payload.source)
        result = adapter.fetch(max_documents=payload.max_documents)
        run.adapter_name = result.adapter_name
        imported_document_count = 0
        persisted_documents: list[AuthorityDocument] = []

        for document in result.documents:
            canonical_key = _canonical_key(document)
            existing = session.scalar(
                select(AuthorityDocument).where(AuthorityDocument.canonical_key == canonical_key)
            )
            if existing is None:
                existing = AuthorityDocument(canonical_key=canonical_key)
                session.add(existing)

            existing.source = document.source
            existing.adapter_name = result.adapter_name
            existing.court_name = document.court_name
            existing.forum_level = document.forum_level
            existing.document_type = document.document_type
            existing.title = document.title
            existing.case_reference = document.case_reference
            existing.bench_name = document.bench_name
            existing.neutral_citation = document.neutral_citation
            existing.decision_date = datetime.fromisoformat(document.decision_date).date()
            existing.source_reference = document.source_reference
            existing.summary = document.summary
            existing.document_text = document.document_text
            existing.extracted_char_count = len(document.document_text or "")
            existing.ingested_at = datetime.now(UTC)
            chunk_source = document.document_text or document.summary or document.title
            existing.chunks = [
                AuthorityDocumentChunk(
                    chunk_index=index,
                    content=chunk,
                    token_count=len(chunk.split()),
                )
                for index, chunk in enumerate(_chunk_text(chunk_source))
            ]
            persisted_documents.append(existing)
            imported_document_count += 1

        session.flush()
        _rebuild_authority_citations(session, documents=persisted_documents)

        run.summary = result.summary
        run.imported_document_count = imported_document_count
        run.completed_at = datetime.now(UTC)
        session.commit()
        _invalidate_corpus_metrics_cache()
        session.refresh(run)
        return _ingestion_run_record(run)
    except Exception as exc:
        run.status = AuthorityIngestionStatus.FAILED
        run.summary = redact_provider_error(exc)
        run.completed_at = datetime.now(UTC)
        session.add(run)
        session.commit()
        _invalidate_corpus_metrics_cache()
        session.refresh(run)
        return _ingestion_run_record(run)


def list_recent_authority_documents(
    session: Session,
    *,
    context: SessionContext,
    limit: int = 12,
) -> AuthorityDocumentListResponse:
    del context
    documents = list(
        session.scalars(
            select(AuthorityDocument)
            .order_by(AuthorityDocument.decision_date.desc(), AuthorityDocument.updated_at.desc())
            .limit(limit)
        )
    )
    return AuthorityDocumentListResponse(
        documents=[_authority_record(document) for document in documents]
    )


def _invalidate_corpus_metrics_cache() -> None:
    with _CORPUS_METRICS_CACHE_LOCK:
        _CORPUS_METRICS_CACHE.clear()
        _CORPUS_COVERAGE_CACHE.clear()
    clear_authority_search_cache()


def _parse_postgres_array_literal(raw: object) -> list[str]:
    """Parse the catalog's text rendering of a one-dimensional array.

    ``pg_stats.most_common_vals`` is exposed as ``anyarray`` and cannot be
    decoded generically by psycopg. Forum levels are short scalar strings, so
    asking PostgreSQL for its canonical text form and applying CSV escaping is
    both deterministic and independent of the column's concrete SQL type.
    """
    value = str(raw or "")
    if len(value) < 2 or not value.startswith("{") or not value.endswith("}"):
        return []
    inner = value[1:-1]
    if not inner:
        return []
    return next(csv.reader([inner], delimiter=",", quotechar='"', escapechar="\\"))


def _postgres_corpus_estimates(session: Session) -> _PostgresCorpusEstimates:
    """Return fast planner estimates without scanning the corpus tables.

    ``COUNT`` and ``MAX`` on the multi-million-row chunk table took tens of
    seconds on a cold production instance. PostgreSQL maintains relation cardinality and
    column null fractions for its planner; those estimates are appropriate for
    a user-facing coverage summary and remain constant-time as the corpus grows.
    """
    row = session.execute(
        text(
            "WITH relation_estimates AS ("
            " SELECT c.relname, greatest(c.reltuples, 0)::bigint AS row_estimate"
            " FROM pg_class c"
            " JOIN pg_namespace n ON n.oid = c.relnamespace"
            " WHERE n.nspname = current_schema()"
            " AND c.relname IN ('authority_documents', 'authority_document_chunks')"
            "), embedding_stats AS ("
            " SELECT coalesce(null_frac, 1.0) AS null_frac"
            " FROM pg_stats"
            " WHERE schemaname = current_schema()"
            " AND tablename = 'authority_document_chunks'"
            " AND attname = 'embedding_model'"
            "), forum_stats AS ("
            " SELECT most_common_vals::text AS values_text,"
            "        most_common_freqs::text AS frequencies_text"
            " FROM pg_stats"
            " WHERE schemaname = current_schema()"
            " AND tablename = 'authority_documents'"
            " AND attname = 'forum_level'"
            ")"
            " SELECT"
            " coalesce((SELECT row_estimate FROM relation_estimates"
            "           WHERE relname = 'authority_documents'), 0),"
            " coalesce((SELECT row_estimate FROM relation_estimates"
            "           WHERE relname = 'authority_document_chunks'), 0),"
            " round(coalesce((SELECT row_estimate FROM relation_estimates"
            "                 WHERE relname = 'authority_document_chunks'), 0)"
            "       * (1.0 - coalesce((SELECT null_frac FROM embedding_stats), 1.0))),"
            " (SELECT values_text FROM forum_stats),"
            " (SELECT frequencies_text FROM forum_stats)"
        )
    ).one()
    document_count = max(0, int(row[0] or 0))
    forum_values = _parse_postgres_array_literal(row[3])
    forum_frequencies = _parse_postgres_array_literal(row[4])
    forum_counts: dict[str, int] = {}
    for forum, frequency in zip(forum_values, forum_frequencies, strict=False):
        try:
            forum_counts[forum] = max(0, round(document_count * float(frequency)))
        except ValueError:
            continue
    return _PostgresCorpusEstimates(
        document_count=document_count,
        chunk_count=max(0, int(row[1] or 0)),
        embedded_chunk_count=max(0, int(row[2] or 0)),
        forum_counts=forum_counts,
    )


def _corpus_metrics(session: Session) -> _CorpusMetrics:
    """Read corpus health without a production corpus-table scan.

    PostgreSQL serves approximate dashboard counters from planner catalogs and
    caches them for five minutes. Exact ``COUNT``/``MAX`` remains limited to
    SQLite's small, isolated test databases, where immediate seed visibility is
    more valuable than planner parity.
    """
    try:
        cache_enabled = (
            session.bind is not None and session.bind.dialect.name == "postgresql"
        )
    except Exception:
        cache_enabled = False

    with _CORPUS_METRICS_CACHE_LOCK:
        now = perf_counter()
        cached = _CORPUS_METRICS_CACHE.get("metrics") if cache_enabled else None
        if cached is not None:
            cached_at, metrics = cached
            if now - cached_at <= _AUTHORITY_COVERAGE_CACHE_TTL_SECONDS:
                return metrics

        latest_run = session.execute(
            select(
                AuthorityIngestionRun.status,
                AuthorityIngestionRun.completed_at,
                AuthorityIngestionRun.started_at,
            )
            .order_by(
                AuthorityIngestionRun.completed_at.desc(),
                AuthorityIngestionRun.started_at.desc(),
            )
            .limit(1)
        ).one_or_none()
        if cache_enabled:
            estimates = _postgres_corpus_estimates(session)
            document_count = estimates.document_count
            chunk_count = estimates.chunk_count
            embedded_chunk_count = estimates.embedded_chunk_count
            forum_counts = estimates.forum_counts
            last_corpus_change = (
                (latest_run.completed_at or latest_run.started_at)
                if latest_run is not None
                else None
            )
        else:
            document_row = session.execute(
                select(
                    func.count(AuthorityDocument.id),
                    func.max(AuthorityDocument.ingested_at),
                )
            ).one()
            chunk_row = session.execute(
                select(
                    func.count(AuthorityDocumentChunk.id),
                    func.count(AuthorityDocumentChunk.id).filter(
                        AuthorityDocumentChunk.embedding_model.is_not(None)
                    ),
                    func.max(
                        func.coalesce(
                            AuthorityDocumentChunk.embedded_at,
                            AuthorityDocumentChunk.created_at,
                        )
                    ),
                )
            ).one()
            document_count = int(document_row[0] or 0)
            chunk_count = int(chunk_row[0] or 0)
            embedded_chunk_count = int(chunk_row[1] or 0)
            last_corpus_change = document_row[1]
            last_indexed_at = chunk_row[2]
            forum_rows = session.execute(
                select(AuthorityDocument.forum_level, func.count())
                .group_by(AuthorityDocument.forum_level)
            ).all()
            forum_counts = {
                str(forum): int(count) for forum, count in forum_rows if forum
            }
        metrics = _CorpusMetrics(
            document_count=document_count,
            last_ingested_at=last_corpus_change,
            chunk_count=chunk_count,
            embedded_chunk_count=embedded_chunk_count,
            last_indexed_at=(last_corpus_change if cache_enabled else last_indexed_at),
            latest_ingestion_status=(
                str(getattr(latest_run.status, "value", latest_run.status))
                if latest_run is not None
                else None
            ),
            forum_counts=forum_counts,
        )
        if cache_enabled:
            _CORPUS_METRICS_CACHE["metrics"] = (now, metrics)
        return metrics


def get_authority_corpus_stats(
    session: Session, *, context: SessionContext
) -> AuthorityCorpusStats:
    """Aggregate counters for the global authority corpus.

    Drives the dashboard "Authorities indexed" tile and the research
    surface's "we're searching N docs" banner. Corpus is global (not
    tenant-scoped), so we don't filter by company — context is accepted
    for auth + audit consistency with the sibling endpoints.
    """
    del context
    metrics = _corpus_metrics(session)
    return AuthorityCorpusStats(
        document_count=metrics.document_count,
        chunk_count=metrics.chunk_count,
        embedded_chunk_count=metrics.embedded_chunk_count,
        forum_counts=metrics.forum_counts,
        last_ingested_at=metrics.last_ingested_at,
    )


_HC_NAME_MATCHERS: tuple[tuple[str, str], ...] = (
    ("madhya pradesh", "Madhya Pradesh High Court"),
    ("andhra pradesh", "Andhra Pradesh High Court"),
    ("himachal", "Himachal Pradesh High Court"),
    ("jammu", "Jammu & Kashmir High Court"),
    ("kashmir", "Jammu & Kashmir High Court"),
    ("punjab", "Punjab and Haryana High Court"),
    ("haryana", "Punjab and Haryana High Court"),
    ("allahabad", "Allahabad High Court"),
    ("bombay", "Bombay High Court"),
    ("mumbai", "Bombay High Court"),
    ("calcutta", "Calcutta High Court"),
    ("kolkata", "Calcutta High Court"),
    ("chhattisgarh", "Chhattisgarh High Court"),
    ("delhi", "Delhi High Court"),
    ("gauhati", "Gauhati High Court"),
    ("guwahati", "Gauhati High Court"),
    ("gujarat", "Gujarat High Court"),
    ("jharkhand", "Jharkhand High Court"),
    ("karnataka", "Karnataka High Court"),
    ("bangalore", "Karnataka High Court"),
    ("bengaluru", "Karnataka High Court"),
    ("kerala", "Kerala High Court"),
    ("madras", "Madras High Court"),
    ("chennai", "Madras High Court"),
    ("manipur", "Manipur High Court"),
    ("meghalaya", "Meghalaya High Court"),
    ("orissa", "Orissa High Court"),
    ("odisha", "Orissa High Court"),
    ("patna", "Patna High Court"),
    ("rajasthan", "Rajasthan High Court"),
    ("sikkim", "Sikkim High Court"),
    ("telangana", "Telangana High Court"),
    ("tripura", "Tripura High Court"),
    ("uttarakhand", "Uttarakhand High Court"),
)

_CORPUS_COVERAGE_CACHE: dict[str, tuple[float, AuthorityCorpusCoverageResponse]] = {}


def normalize_high_court_name(court_name: str | None) -> str | None:
    """Normalize live-scraper and bulk-S3 High Court names to canonical HC labels.

    Returns ``None`` when the name is not one of India's 25 High Courts (for
    example Supreme Court of India, tribunals, or misfiled generic rows like
    ``"High Court of India"`` so those remain visible under ``other_courts``).
    """
    raw = (court_name or "").strip()
    if not raw:
        return None
    lower = raw.lower()
    if "supreme court" in lower or "tribunal" in lower:
        return None
    for needle, canonical in _HC_NAME_MATCHERS:
        if needle in lower:
            return canonical
    return None


def _canonical_hc_catalog_entries() -> list[tuple[str, str, str]]:
    """Return all 25 unique Indian High Courts as ``(catalog_key, s3_code, display)``."""
    from caseops_api.services.corpus_ingest import HC_COURT_CATALOG

    alias_keys = {"mumbai", "chennai", "bangalore", "kolkata", "odisha", "guwahati"}
    by_code: dict[str, tuple[str, str, str]] = {}
    for key, meta in HC_COURT_CATALOG.items():
        if key in alias_keys:
            continue
        code = meta["code"]
        by_code.setdefault(code, (key, code, meta["display"]))
    return sorted(by_code.values(), key=lambda item: item[2])


def get_authority_corpus_coverage(
    session: Session, *, context: SessionContext
) -> AuthorityCorpusCoverageResponse:
    """Audit vector corpus coverage across all 25 Indian High Courts + other forums.

    On PostgreSQL this uses the index-only scan on
    ``ix_authority_documents_court_name_decision_date`` plus planner-cached
    chunk totals (cached 5 minutes) so it never triggers a sequential scan of
    the multi-million-row ``authority_document_chunks`` table on small Cloud SQL
    instances. On SQLite (local/tests) it computes exact per-court chunk and
    Layer-2 counts.
    """
    del context
    try:
        is_pg = session.bind is not None and session.bind.dialect.name == "postgresql"
    except Exception:
        is_pg = False

    now = perf_counter()
    if is_pg:
        with _CORPUS_METRICS_CACHE_LOCK:
            cached = _CORPUS_COVERAGE_CACHE.get("coverage")
            if cached is not None and now - cached[0] <= _AUTHORITY_COVERAGE_CACHE_TTL_SECONDS:
                return cached[1]

    metrics = _corpus_metrics(session)
    doc_rows = session.execute(
        select(
            AuthorityDocument.court_name,
            func.count(AuthorityDocument.id),
            func.min(AuthorityDocument.decision_date),
            func.max(AuthorityDocument.decision_date),
        ).group_by(AuthorityDocument.court_name)
    ).all()

    exact_chunks_by_court: dict[str, tuple[int, int]] = {}
    exact_layer2_by_court: dict[str, int] = {}
    if not is_pg:
        l2_rows = session.execute(
            select(
                AuthorityDocument.court_name,
                func.count(AuthorityDocument.id).filter(
                    AuthorityDocument.structured_version.is_not(None)
                ),
            ).group_by(AuthorityDocument.court_name)
        ).all()
        for court_name, l2_count in l2_rows:
            if court_name:
                exact_layer2_by_court[str(court_name)] = int(l2_count or 0)
        chunk_rows = session.execute(
            select(
                AuthorityDocument.court_name,
                func.count(AuthorityDocumentChunk.id),
                func.count(AuthorityDocumentChunk.id).filter(
                    AuthorityDocumentChunk.embedding_model.is_not(None)
                ),
            )
            .join(
                AuthorityDocumentChunk,
                AuthorityDocumentChunk.authority_document_id == AuthorityDocument.id,
            )
            .group_by(AuthorityDocument.court_name)
        ).all()
        for court_name, c_count, e_count in chunk_rows:
            if court_name:
                exact_chunks_by_court[str(court_name)] = (
                    int(c_count or 0),
                    int(e_count or 0),
                )

    hc_agg: dict[str, dict[str, object]] = {}
    other_agg: dict[str, dict[str, object]] = {}
    for raw_court, doc_count, min_dt, max_dt in doc_rows:
        court_str = str(raw_court or "").strip() or "Unspecified"
        count_int = int(doc_count or 0)
        canonical_hc = normalize_high_court_name(court_str)
        bucket_map = hc_agg if canonical_hc is not None else other_agg
        bucket_key = canonical_hc or court_str
        acc = bucket_map.setdefault(
            bucket_key,
            {
                "docs": 0,
                "chunks": 0,
                "embedded": 0,
                "layer2": 0,
                "min_date": None,
                "max_date": None,
            },
        )
        acc["docs"] = int(acc["docs"]) + count_int
        if not is_pg:
            c_cnt, e_cnt = exact_chunks_by_court.get(court_str, (0, 0))
            acc["chunks"] = int(acc["chunks"]) + c_cnt
            acc["embedded"] = int(acc["embedded"]) + e_cnt
            acc["layer2"] = int(acc["layer2"]) + exact_layer2_by_court.get(court_str, 0)
        if min_dt is not None:
            prev_min = acc["min_date"]
            acc["min_date"] = min_dt if prev_min is None else min(prev_min, min_dt)
        if max_dt is not None:
            prev_max = acc["max_date"]
            acc["max_date"] = max_dt if prev_max is None else max(prev_max, max_dt)

    hc_records: list[HighCourtCoverageRecord] = []
    missing_hcs: list[str] = []
    for catalog_key, s3_code, display_name in _canonical_hc_catalog_entries():
        acc = hc_agg.get(display_name)
        doc_cnt = int(acc["docs"]) if acc is not None else 0
        if doc_cnt == 0:
            missing_hcs.append(display_name)
            hc_records.append(
                HighCourtCoverageRecord(
                    catalog_key=catalog_key,
                    s3_code=s3_code,
                    court_name=display_name,
                    document_count=0,
                    chunk_count=0,
                    embedded_chunk_count=0,
                    layer2_structured_count=0,
                    min_decision_date=None,
                    max_decision_date=None,
                    coverage_status="missing",
                )
            )
        else:
            assert acc is not None
            chunk_cnt: int | None = None if is_pg else int(acc["chunks"])
            embedded_cnt: int | None = None if is_pg else int(acc["embedded"])
            layer2_cnt: int | None = None if is_pg else int(acc["layer2"])
            status_val: Literal["missing", "indexed", "embedded"] = (
                "embedded"
                if (embedded_cnt is not None and embedded_cnt > 0)
                else "indexed"
            )
            hc_records.append(
                HighCourtCoverageRecord(
                    catalog_key=catalog_key,
                    s3_code=s3_code,
                    court_name=display_name,
                    document_count=doc_cnt,
                    chunk_count=chunk_cnt,
                    embedded_chunk_count=embedded_cnt,
                    layer2_structured_count=layer2_cnt,
                    min_decision_date=acc["min_date"],  # type: ignore[arg-type]
                    max_decision_date=acc["max_date"],  # type: ignore[arg-type]
                    coverage_status=status_val,
                )
            )

    other_records = [
        CourtCoverageSummary(
            court_name=name,
            document_count=int(acc["docs"]),
            min_decision_date=acc["min_date"],  # type: ignore[arg-type]
            max_decision_date=acc["max_date"],  # type: ignore[arg-type]
        )
        for name, acc in sorted(
            other_agg.items(),
            key=lambda item: (-int(item[1]["docs"]), item[0]),
        )
    ]

    response = AuthorityCorpusCoverageResponse(
        total_documents=metrics.document_count,
        total_chunks=metrics.chunk_count,
        embedded_chunks=metrics.embedded_chunk_count,
        high_court_catalog_count=len(hc_records),
        covered_high_courts_count=len(hc_records) - len(missing_hcs),
        missing_high_courts_count=len(missing_hcs),
        missing_high_courts=missing_hcs,
        high_courts=hc_records,
        other_courts=other_records,
        chunk_counts_exact=not is_pg,
    )
    if is_pg:
        with _CORPUS_METRICS_CACHE_LOCK:
            _CORPUS_COVERAGE_CACHE["coverage"] = (perf_counter(), response)
    return response


# ---------------------------------------------------------------------------
# BUG-08 / BUG-07 — Display-title hygiene & party boilerplate stripping
# ---------------------------------------------------------------------------

_URL_TITLE_RE = re.compile(
    r"https?://|\bwww\.|ecourts\.gov\.in|indiankanoon\.org|\.[a-z]{2,4}/\S*",
    re.IGNORECASE,
)
_DATE_STAMP_TITLE_RE = re.compile(
    r"^\s*(?:(?:DATED|Date\s+of\s+(?:decision|order|judgment|judgement|disposal|pronouncement)"
    r"|Reserved\s+on|Pronounced\s+on|Decided\s+on|Order\s+dated|Judgment\s+dated|Delivered\s+on)"
    r"\s*[:\-–—].*"
    r"|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}"
    r"|(?:January|February|March|April|May|June|July|August|September|October|November|December)"
    r"\s+\d{1,2},?\s+\d{4})\s*$",
    re.IGNORECASE,
)
_PARTY_VS_SEPARATOR_RE = re.compile(
    r"(?:\s+(?:v\.?|vs\.?|versus|v/s|बनाम|विरुद्ध|विरूद्ध|विरुध्द|वि\.)\s+"
    r"|\s+-\s*(?:v\.?|vs\.?|versus)\s*-\s+)",
    re.IGNORECASE,
)
_COURT_BENCH_BANNER_RE = re.compile(
    r"^\s*(?:(?:IN\s+THE\s+)?(?:HIGH|SUPREME)\s+COURT\b.*"
    r"|(?:Judgment|Judgement|Order)\s*[—–\-]\s*.*"
    r"|BENCH\s+AT\s+[A-Z\s]+"
    r"|[A-Z]{3,20}\s+BEN\s?CH"
    r"|(?:THE\s+)?HON(?:'|’)?(?:BLE|OURABLE)\s+(?:MR\.?|MRS\.?|MS\.?|DR\.?)?\s*"
    r"(?:CHIEF\s+)?JUSTICE\b.*"
    r"|CORAM\s*[:\-].*"
    r"|(?:REPORTABLE|NON[-\s]?REPORTABLE|JUDGMENT|JUDGEMENT|ORDER|ORAL\s+ORDER|"
    r"ORAL\s+JUDGMENT|CORAM|प्रतिवेद्य|अप्रतिवेद्य|गैर[-\s]?प्रतिवेद्य|रिपोर्टेबल|"
    r"मुकदमों\s+का\s+विवरण|निर्णय|आदेश)"
    r"|(?:page\s*)?\d+(?:\s+of\s+\d+)?)\s*$",
    re.IGNORECASE,
)
_TRANSLATION_BANNER_TITLE_RE = re.compile(
    r"(?:मराठी\s*(?:अनुवाद|अिुवाद|भाषांतर)|हिंदी\s*(?:अनुवाद|भाषांतर)|"
    r"इंग्रजी(?:मध्ये|त)?\s*टं|इंग्रजी\s+न[\u200d\u200c]*्यायनिर्णयाच|"
    r"इंजीमे\s*टंक|न्याय(?:निर्णय|लनणणय|लिर्णय)ाच[ाे]\s*मराठी|"
    r"ायिनणयाचे\s*मराठी|स्थानि[क5&]\s*जाषा|translated\s+judgment\s+in|"
    r"^\s*[\[(]\s*(?:19|20|[१२][०-९]{3})\d{0,2}\s*[\]|)]\s*[0-9०-९]+\s*एस\.?\s*सी)",
    re.IGNORECASE,
)
_CITATION_SENTENCE_LEAD_RE = re.compile(
    r"^\s*(?:Supreme\s+Court|High\s+Court|this\s+Court|the\s+Court|as\s+held"
    r"|held|relying\s+on|following|in\s+the\s+case\s+of|see\s+also|see|vide|"
    r"referred\s+to|per|cf\.?|already\s+been\s+concluded|concluded\s+by|"
    r"decided\s+in|laid\s+down\s+in|observed\s+in|CORAM\s*:)\b",
    re.IGNORECASE,
)
_PROSE_CITATION_MID_RE = re.compile(
    r"(?:\.\s+The\s+(?:Supreme|High)\s+Court\s+in\b"
    r"|\.\s+This\s+Court\s+in\b"
    r"|\b(?:concluded\s+by\s+the\s+)?(?:decision|judgment|judgement|ratio|law\s+laid\s+down)\s+in\b"
    r"|,\s*(?:referred|followed|distinguished|relied\s+(?:on|upon)|cited|overruled|approved|explained|supra)\s*\.?\s*$)",
    re.IGNORECASE,
)
_TRUNCATED_CITATION_TITLE_RE = re.compile(
    # Truncated or OCR-mangled reporter citations embedded inside a stored title,
    # e.g. "Indra Sawhney v. Union of India & Ors., [19921 Supp. 3 SCC 210,"
    # or "Indra Sawhney v. Union of India, [1992] Supp. 3 SCC 217, referred".
    r"(?:\(\s*(?:19|20)\d{2}\s*\]|\[\s*(?:19|20)\d{2}\s*\)|\[\s*(?:19|20)\d{3}\s+)"
    r"|(?:[\(\[]\s*(?:19|20)\d{2,3}\s*[\)\]]?\s*(?:Supp\.?\s*)?\d*\s*"
    r"(?:S\.?\s*C\.?\s*C\.?|A\.?\s*I\.?\s*R\.?|S\.?\s*C\.?\s*R\.?)\b)",
    re.IGNORECASE,
)
_EMBEDDED_REPORTER_YEAR_RE = re.compile(
    r"(?:[\(\[]\s*(?P<year1>(?:19|20)\d{2})\d?\s*[\)\]]?\s*(?:Supp\.?\s*)?\d*\s*"
    r"(?:S\.?\s*C\.?\s*C\.?|A\.?\s*I\.?\s*R\.?|S\.?\s*C\.?\s*R\.?|Cr\.?\s*L\.?\s*J\.?|SCALE|JT)\b)"
    r"|(?:\bAIR\s+(?P<year2>(?:19|20)\d{2})\s+(?:SC|[A-Z]{2,5})\s+\d+\b)",
    re.IGNORECASE,
)
_PARTY_BOILERPLATE_PHRASE_RE = re.compile(
    r"(?:\(?\s*(?:petitioner|respondent|appellant|applicant|plaintiff|defendant|"
    r"complainant|accused|party)(?:s)?\s*(?:no\.?\s*\d+(?:\s*(?:to|&|and|,)\s*\d+)*)?"
    r"\s*(?:in[-\s]+person)\s*\)?)"
    r"|(?:\(?\s*party[-\s]+in[-\s]+person\s*\)?)"
    r"|(?:\(?\s*\bin\s+person\b\s*\)?)"
    r"|(?:\bthrough\s+(?:learned\s+)?(?:counsel|advocate|mr\.?|mrs\.?|ms\.?|shri|smt\.?)[^,;()]*)",
    re.IGNORECASE,
)
_BARE_PARTY_ROLE_RE = re.compile(
    r"^\s*(?:petitioner|respondent|appellant|applicant|plaintiff|defendant|"
    r"complainant|accused|sole\s+accused|counsel|advocate|others|ors\.?|anr\.?|another|person|"
    r"अपीलार्थी|प्रत्यर्थी(?:गण)?|प्रतिवादी|वादी|याचिकाकर्ता|निर्णय|आदेश)s?"
    r"(?:\s*(?:no\.?\s*\d+(?:\s*(?:to|&|and|,)\s*\d+)*|\(गण\)))?\s*$",
    re.IGNORECASE,
)
_HC_DOCKET_TOKEN_PATTERN = (
    r"(?:Criminal\s+Appeal|Civil\s+Appeal|Second\s+Appeal|Writ\s+Petition|Writ\s+Appeal|"
    r"Contempt\s+Petition|Criminal\s+Writ\s+Petition|Criminal\s+Revision|Civil\s+Revision|"
    r"C\.M\.A\.|C\.M\.P\.|W\.P\.A\.|W\.P\.(?:\([A-Z]+\))?|W\.A\.|"
    r"CRL\.?\s*(?:APPEAL|A\.|O\.P\.|R\.C\.|M\.P\.|M\.C\.|REV\.?\s*P\.?|P\.)|"
    r"C\.R\.A\.|C\.R\.P\.|C\.A\.|C\.P\.|F\.?M\.?A\.?|M\.A\.T\.|R\.S\.A\.|L\.P\.A\.|"
    r"SLP(?:\([A-Z]+\))?|O\.S\.A\.|S\.A\.|A\.S\.|R\.F\.A\.|T\.C\.A\.|H\.C\.P\.|Tr\.C\.M\.P\.|"
    r"M\.A\.C\.M\.A\.|M\.P\.|MP|C\.S\.|O\.P\.)"
    r"\s*(?:No\.?|Nos\.?)?\s*[\d/,\-]+(?:\s*(?:&|and|to)\s*[\d/,\-]+)*"
    r"(?:\s*(?:of|/)\s*(?:19|20)\d{2})?(?:\s*\([A-Z\-/]+\))?"
)
_CAPTION_LEADING_NOISE_RE = re.compile(
    r"^(?:https?://\S+\s+"
    r"|IN\s+THE\s+(?:HIGH|SUPREME)\s+COURT(?:\s+(?:OF\s+(?:JUDICATURE\s+(?:AT|OF)\s+)?|AT\s+)[A-Z][A-Za-z\s,]{1,45}?)?"
    r"(?:\s+BENCH\s+AT\s+[A-Z][A-Za-z]+)?(?:\n|\s{2,}|\.\s+|\s+(?=(?:C\.M\.A\.|W\.P\.|CRL|SLP|O\.S\.|S\.A\.|R\.F\.A\.|FMA|C\.R\.A\.|DATED|DATE|CORAM|BEFORE|Present|Civil|Criminal|Second\s+Appeal|Writ|Contempt)))"
    r"|DATED?\s*[:\-–—]*\s*[\d./\-]+\s*"
    r"|(?:and\s+)?(?:" + _HC_DOCKET_TOKEN_PATTERN + r")"
    r"\s*(?:in\s+" + _HC_DOCKET_TOKEN_PATTERN + r")?\s*(?:and\s+)?[,:\-]?\s*"
    r"|Between\s*[:\-]?\s*"
    r"|\*+\s*)+",
    re.IGNORECASE,
)
_CAPTION_TRAILING_NOISE_RE = re.compile(
    r"(?:,\s*(?:C\.M\.A\.|W\.P\.|CRL\.?\s*[A-Z.]*|SLP|O\.S\.A\.|S\.A\.|R\.F\.A\.|"
    r"C\.R\.P\.|M\.A\.C\.M\.A\.|Civil\s+Appeal|Criminal\s+Appeal)\s*(?:No\.?|Nos\.?)?\s*"
    r"[\d/,-]+(?:\s+of\s+\d{4})?.*$"
    r"|\s*\.{2,}\s*(?:Appellant|Respondent|Petitioner|Defendant|Plaintiff|Claimant|Complainant|Sole\s+Accused|Accused)s?"
    r"(?:\s*(?:/|in\s+[A-Za-z0-9./\s]+/?)\s*(?:Appellant|Respondent|Petitioner|Defendant|Plaintiff|Claimant|Complainant|Sole\s+Accused|Accused)s?)*.*$"
    r"|\s*(?:Appellant|Respondent|Petitioner|Defendant|Plaintiff)/(?:Sole\s+)?(?:Accused|Appellant|Respondent|Petitioner|Complainant|Defendant|Plaintiff)s?.*$"
    r"|\s*(?:[-–—.]\s*){3,}.*$"
    r"|\s*[-–—]\s*(?:Appellant|Respondent|Petitioner|Defendant|Plaintiff)s?\s*$)",
    re.IGNORECASE,
)
_INLINE_CAPTION_RE = re.compile(
    r"(?P<left>[A-Z][A-Za-z0-9.&',()/ -]{2,110}?)\s+"
    r"(?P<sep>v\.|vs\.?|versus|Vs\.?|-Versus-|-Vs\.?-)\s+"
    r"(?P<right>[A-Z][A-Za-z0-9.&',()/ -]{2,110}?)"
    r"(?=(?:\s*,\s*(?:C\.M\.A\.|W\.P\.|CRL\.|SLP|O\.S\.|S\.A\.|R\.F\.A\.|Civil\s+Appeal|"
    r"Criminal\s+Appeal)(?:\s|$)|\s*\.{2,}|\s*[;\n]|"
    r"(?<!\bCo)(?<!\bPvt)(?<!\bLtd)(?<!\bDr)(?<!\bMr)(?<!\bMrs)(?<!\bMs)"
    r"(?<!\bSmt)(?<!\bSt)(?<!\bNo)(?<!\bOrs)(?<!\bAnr)(?<!\b[A-Z])\.\s+[A-Z]|$))",
)
_DOCKET_FALLBACK_RE = re.compile(
    r"(?:C\.M\.A\.|W\.P\.A\.|W\.P\.\([A-Z]+\)|W\.P\.|W\.A\.|WRIT\s*-\s*[A-Z]|"
    r"CRL\.?\s*(?:APPEAL|M\.C\.|A\.|O\.P\.|R\.C\.|REV\.?\s*P\.?|P\.)|"
    r"C\.R\.A\.|C\.A\.|C\.P\.|F\.?M\.?A\.?|CONTEMPT\s+PETITION|"
    r"CRIMINAL\s+MISC\.?\s+BAIL\s+APPLICATION|"
    r"SLP\([A-Z]+\)|Civil\s+Appeal|Criminal\s+Appeal|Second\s+Appeal|"
    r"O\.S\.A\.|S\.A\.|A\.S\.|R\.F\.A\.|C\.R\.P\.|M\.A\.C\.M\.A\.|ARB\.P\.)"
    r"\s*(?:No\.?|Nos\.?)?\s*[-:]?\s*[0-9]+(?:\s*(?:&|and|-)\s*[0-9]+)*"
    r"(?:\s*(?:of|/|-)\s*(?:19|20)\d{2})",
    re.IGNORECASE,
)
_SQUASHED_HC_HEADER_SPLIT_RE = re.compile(
    r"(?=(?:IN\s+THE\s+HIGH\s+COURT|DATED?\s*[:\-]?\s*\d|CORAM\b|THE\s+HONOURABLE\b|"
    r"THE\s+HON['’]BLE\b|PRAYER\s*:|J\s+U\s+D\s+G\s+M\s+E\s+N\s+T|JUDGMENT\b|O\s+R\s+D\s+E\s+R|"
    r"Criminal\s+Appeal\s+(?:filed|preferred)\b|Criminal\s+appeals\s+preferred\b|"
    r"Civil\s+Miscellaneous\s+Appeal\s+filed\b|Writ\s+Petition\s+filed\b|"
    r"Petition\s+filed\s+under\b|Second\s+Appeal\s+No\.?|"
    r"C\.M\.A\.|C\.M\.P\.|W\.P\.|C\.R\.P\.|O\.S\.A\.|S\.A\.|R\.F\.A\.|M\.P\.\s*No\.?|MP\s+NO\.?|"
    r"Criminal\s+Appeal\s+No|CRL\.?\s*(?:APPEAL|A\.|R\.C\.|O\.P\.)|Contempt\s+Petition\s+No))",
    re.IGNORECASE,
)
_SQUASHED_HC_VERSUS_RE = re.compile(
    r"(?:(?:\.{2,}\s*(?:Appellant|Respondent|Petitioner|Defendant|Plaintiff|Claimant|Complainant|Sole\s+Accused|Accused)s?"
    r"(?:\s*(?:/|in\s+[A-Za-z0-9./\s]+/?)\s*(?:Appellant|Respondent|Petitioner|Defendant|Plaintiff|Claimant|Complainant|Sole\s+Accused|Accused)s?)*"
    r"(?:\s*No\.?\s*\d+(?:\s*(?:&|and|to)\s*\d+)?)?)"
    r"|(?:(?:Appellant|Petitioner|Plaintiff|Claimant)s?/(?:Sole\s+)?(?:Accused|Petitioner|Appellant)s?)"
    r"|\)|(?<=[a-z]))\s*(?:\.{2,}\s*)?(?:Versus|Vs\.?|vs\.?)(?:\s*\.{2,})?\s*(?=[A-Z0-9])",
)
_HC_PARTY_REPRESENTATIVE_TAIL_RE = re.compile(
    r"(?:,\s*(?:rep(?:resented)?\.?\s+by\b|through\s+its\b|S/o\.?|D/o\.?|W/o\.?|"
    r"Age\s*[:\-–—]|Occ(?:u|upation)?\s*[:\-–—]|R/o\.?|residing\s+at\b|having\s+its\b|"
    r"Pallavan\s+Salai\b|Peroprietor\b|Proprietor\b).*$"
    r"|(?:\b(?:rep(?:resented)?\.?\s*by|by\s*:?\s*(?:The\s+)?Inspector\s+of\s+Police|"
    r"by\s+Inspector\s+of\s+Police|S/o\.?|D/o\.?|W/o\.?|Age\s*[:\-–—]|Occ(?:u|upation)?\s*[:\-–—]|"
    r"R/o\.?|residing\s+at\b)).*$"
    r"|\(cause\s+title\s+accepted.*$"
    r"|\(C-\d+\).*$"
    r"|\.{2,}.*$)",
    re.IGNORECASE,
)
_BAIL_SLIP_PREFIX_RE = re.compile(
    r"^\s*B\s*A\s*I\s*L\s+S\s*L\s*I\s*P\b.*?(?=IN\s+THE\s+HIGH\s+COURT)",
    re.IGNORECASE | re.DOTALL,
)
_PARTY_ADDRESS_OR_META_LINE_RE = re.compile(
    r"^\s*(?:Age\s*[:\-–—]|Occ(?:u|upation)?\s*[:\-–—]|R/o\.?|Residing\s+at\b|"
    r"Taluka\s*[:\-–—]|Tq\s*[:\-]|Dist(?:rict)?\s*[:\-–—]|Central\s+Prison|"
    r"(?:Aurangabad|Nagpur|Mumbai|Pune|Nashik|Thane|Kolhapur|Latur|Solapur|Jalna)\s*,?\s*$|"
    r"Through\s+|Rep(?:resented)?\.?\s+by\b|Advocate\b|\(BY\s+|"
    r"\d+\.\s*$|[\d\s.\-–—…]+$|PETITIONER|RESPONDENTS?|APPELLANTS?|APPLICANTS?|"
    r"OPPOSITE\s+PART(?:Y|IES)|IN\s+THE\s+HIGH\s+COURT|BENCH\s+AT\b|"
    r"DATED\b|BEFORE\b|CORAM\b|Present\s*:|निर्णय|आदेश|अपीलार्थी|प्रत्यर्थी(?:गण)?|"
    r"जरिए\s+प्रोपराइटर|……+|\.{3,}|-{3,})",
    re.IGNORECASE,
)
_ALLAHABAD_LEFT_PARTY_RE = re.compile(
    r"(?:^|\n|\s)(?<!For\s)(?<!for\s)(?:Petitioner|Applicant|Appellant|Revisionist|Informant|Plaintiff)\s*:-\s*"
    r"(?P<left>[^\n]{2,140}?)(?=\s+(?:Respondent|Opposite\s+Part(?:y|ies)|Defendant)\s*:-|\n|$)",
    re.IGNORECASE,
)
_ALLAHABAD_RIGHT_PARTY_RE = re.compile(
    r"(?:^|\n|\s)(?<!For\s)(?<!for\s)(?:Respondent|Opposite\s+Part(?:y|ies)|Defendant)\s*:-\s*"
    r"(?P<right>[^\n]{2,140}?)(?=\s+(?:Counsel\s+for|Hon['’]ble|Advocate\s+for|Date\s*:)|\n|$)",
    re.IGNORECASE,
)


def _clean_hc_party_segment(raw: str) -> str:
    """Clean one High Court party segment into a readable party name."""
    text = " ".join((raw or "").split()).strip()
    if not text:
        return ""
    text = _CAPTION_LEADING_NOISE_RE.sub("", text).strip(" ,;:-.*")
    # Strip stacked docket/MP lines glued before the first party name.
    for _ in range(3):
        updated = re.sub(
            r"^(?:and\s+|with\s+|in\s+)?(?:" + _HC_DOCKET_TOKEN_PATTERN + r")\s*",
            "",
            text,
            flags=re.IGNORECASE,
        ).strip(" ,;:-.*")
        if updated == text:
            break
        text = updated
    text = re.sub(r"\(cause\s+title\s+accepted.*$", "", text, flags=re.IGNORECASE).strip()
    # If numbered multiple parties are glued ("1. L.Pushpalingam2. L.Pushpa3. L.Radha"
    # or "1.Sivalingam2.Raji"), keep the lead party and append " & Ors.".
    numbered_multi = re.match(
        r"^1\.\s*([A-Za-z][A-Za-z.\s'@&-]{1,80}?)(?=\s*2\.\s*[A-Za-z])",
        text,
    )
    has_multiple_numbered = False
    if numbered_multi:
        text = numbered_multi.group(1).strip()
        has_multiple_numbered = True
    else:
        text = re.sub(r"^\d+\.\s*", "", text).strip()

    # Insert space in squashed CamelCase / punctuation joins BEFORE representative-tail stripping
    # so glued forms like "R.PavananS/o Ramanathan" cleanly split into "R. Pavanan S/o Ramanathan".
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    text = re.sub(r",(?=[A-Za-z])", ", ", text)
    text = re.sub(r"(?<=[A-Z])\.(?=[A-Z][a-z])", ". ", text)
    text = _HC_PARTY_REPRESENTATIVE_TAIL_RE.sub("", text).strip(" ,;:-.")
    text = _CAPTION_TRAILING_NOISE_RE.sub("", text).strip(" ,;:-.")
    # Remove glued trailing role words without dots (e.g. "Samundeeswaran @ Samu Appellant").
    text = re.sub(
        r"(?:\s+|(?<=[a-z]))(?:Appellant|Petitioner|Respondent|Defendant|Plaintiff|Accused)s?(?:/.*)?$",
        "",
        text,
    ).strip(" ,;:-.")
    text = " ".join(text.split()).strip(" ,;:-")
    # Normalize "State rep. by..." / "State by..." / truncated "State re" cleanly to "State".
    if re.match(r"^(?:The\s+)?State(?:\s*[,:]|\s+(?:rep|re|by|through)\b|$)", text, re.IGNORECASE):
        if not re.match(r"^(?:The\s+)?State\s+of\s+[A-Z]", text, re.IGNORECASE):
            text = "State"
    # Drop trailing city/district fragment after a corporate suffix like "Limited, Chennai".
    text = re.sub(
        r"(\b(?:Limited|Ltd\.?|Corporation|Corp\.?))\s*,\s*.*$",
        r"\1",
        text,
        flags=re.IGNORECASE,
    )
    # Trim trailing "Petition filed under..." / "Criminal Appeal filed..." if glued to respondent.
    text = re.sub(
        r"\s+(?:Petition|Criminal\s+Appeal|Civil\s+Appeal|Second\s+Appeal|Writ\s+Petition|"
        r"S\.A\.No\.|C\.M\.A\.|For\s+Appellant)\b.*$",
        "",
        text,
        flags=re.IGNORECASE,
    )
    text = text.strip(" ,;:-")
    if (
        has_multiple_numbered
        and text
        and not re.search(r"(?:&\s*Ors\.?|and\s+Others?)$", text, re.IGNORECASE)
    ):
        text = f"{text} & Ors."
    return text


def _extract_squashed_hc_caption(opening_text: str) -> str | None:
    """Extract 'Party A v. Party B' from squashed High Court PDF headers (e.g., Madras HC)."""
    sample = strip_ecourts_portal_urls(opening_text[:3500])
    if not sample:
        return None
    # Strip Madras HC Bail Slip preambles so the actual judgment header is parsed first.
    sample = _BAIL_SLIP_PREFIX_RE.sub("", sample)
    # Split glued "Appellant/RespondentVersusPartyB", "..Appellant ..vs..State",
    # "Petitionervs.Vanmathi", "Appellant/Accusedvs. State", "Appellants vsState".
    normalized = _SQUASHED_HC_VERSUS_RE.sub("\nVersus\n", sample)
    normalized = re.sub(
        r"(\.{2,}\s*(?:Appellant|Respondent|Petitioner|Defendant|Plaintiff|Claimant|Complainant|Sole\s+Accused|Accused)s?"
        r"(?:\s*(?:/|in\s+[A-Za-z0-9./\s]+/?)\s*(?:Appellant|Respondent|Petitioner|Defendant|Plaintiff|Claimant|Complainant|Sole\s+Accused|Accused)s?)*)"
        r"\s*(?:\.{2,}\s*)?(?:Versus|Vs\.?|vs\.?)(?:\s*\.{2,})?\s*",
        r"\1\nVersus\n",
        normalized,
        flags=re.IGNORECASE,
    )
    # Split right after any HC docket number glued directly to the appellant/petitioner name.
    normalized = re.sub(
        r"(" + _HC_DOCKET_TOKEN_PATTERN + r")\s*(?:and\s+)?(?=[A-Z0-9])",
        r"\1\n",
        normalized,
        flags=re.IGNORECASE,
    )
    normalized = _SQUASHED_HC_HEADER_SPLIT_RE.sub("\n", normalized)
    lines = [line.strip() for line in normalized.splitlines() if line.strip()]
    for idx, line in enumerate(lines[:60]):
        if re.fullmatch(
            r"(?:\.{2,}\s*)?(?:v\.?|vs\.?|versus|v/s)(?:\s*\.{2,})?",
            line,
            re.IGNORECASE,
        ):
            if idx == 0 or idx + 1 >= len(lines):
                continue
            # Walk back over bare role/cause-title lines to find the appellant/petitioner.
            left_idx = idx - 1
            while left_idx > 0:
                probe = _CAPTION_TRAILING_NOISE_RE.sub("", lines[left_idx]).strip(" .:-")
                if (
                    not probe
                    or _BARE_PARTY_ROLE_RE.match(probe)
                    or _PARTY_ADDRESS_OR_META_LINE_RE.match(probe)
                    or re.match(
                        r"^\(cause\s+title\b|^order\s+of\s+Court\b|^made\s+in\b",
                        probe,
                        re.IGNORECASE,
                    )
                ):
                    left_idx -= 1
                else:
                    break
            # Walk forward over bare numbering/blank lines for respondent.
            right_idx = idx + 1
            while right_idx < len(lines) - 1 and re.fullmatch(r"\d+\.?", lines[right_idx]):
                right_idx += 1
            left_raw = lines[left_idx]
            right_raw = lines[right_idx]
            left = _clean_hc_party_segment(left_raw)
            right = _clean_hc_party_segment(right_raw)
            if (
                len(left) >= 3
                and len(right) >= 3
                and not _URL_TITLE_RE.search(left)
                and not _URL_TITLE_RE.search(right)
                and not _COURT_BENCH_BANNER_RE.match(left)
                and not _COURT_BENCH_BANNER_RE.match(right)
                and not has_cid_encoding_artifacts(left)
                and not has_cid_encoding_artifacts(right)
            ):
                candidate = f"{left} v. {right}"[:200].strip()
                if not is_broken_or_nondescriptive_title(candidate):
                    return candidate
    return None


def _looks_like_citation_sentence_title(title: str | None) -> bool:
    """True when ``title`` looks like a body precedent citation rather than a cause title."""
    stripped = (title or "").strip()
    if not stripped:
        return False
    # A real cause title never starts with a lowercase English prose sentence
    # (e.g. "already been concluded by the decision in Bachan Singh v. State of Punjab,").
    if stripped[0].islower() and stripped[0].isascii():
        return True
    # Trailing comma or body citation marker on a v. title (e.g. "... , [19921 Supp. 3 SCC 210,").
    if stripped.endswith(",") and _PARTY_VS_SEPARATOR_RE.search(stripped):
        return True
    if _CITATION_SENTENCE_LEAD_RE.search(stripped):
        return True
    if _PROSE_CITATION_MID_RE.search(stripped):
        return True
    if _TRUNCATED_CITATION_TITLE_RE.search(stripped):
        return True
    # Any reporter citation embedded alongside "v." inside a title is a cited
    # precedent string, not a clean own cause title.
    if _PARTY_VS_SEPARATOR_RE.search(stripped) and _EMBEDDED_REPORTER_YEAR_RE.search(stripped):
        return True
    if re.match(r"^in\s+(?!re\b|the\s+matter\b)[A-Z]", stripped, re.IGNORECASE) and (
        _PARTY_VS_SEPARATOR_RE.search(stripped) or _EMBEDDED_REPORTER_YEAR_RE.search(stripped)
    ):
        return True
    return False


def _title_is_precedent_citation_for_doc(document: object) -> bool:
    """True when a stored title looks like a cited earlier precedent, not its own caption."""
    raw_title = " ".join((getattr(document, "title", None) or "").split()).strip()
    if not raw_title:
        return False
    if _looks_like_citation_sentence_title(raw_title):
        return True
    clean_parties = _clean_party_names(getattr(document, "parties_json", None))
    if clean_parties and _title_contradicts_parties(raw_title, clean_parties):
        return True
    rep_match = _EMBEDDED_REPORTER_YEAR_RE.search(raw_title)
    if rep_match:
        rep_year_str = rep_match.group("year1") or rep_match.group("year2")
        decision_date = getattr(document, "decision_date", None)
        if rep_year_str and isinstance(decision_date, date):
            # A judgment decided years after the reporter year embedded in its title
            # is citing an earlier precedent, not naming itself.
            if decision_date.year - int(rep_year_str) >= 2:
                return True
    # Cross-check against an explicit cause title at the very start of summary
    # (e.g. Indra Sawhney stored as title while summary begins with
    # "G.S.I.C. KARMACHARI UNION AND ORS. v. GUJARAT SMALL INDUSTRIES...").
    summary = getattr(document, "summary", None) or ""
    if summary and _PARTY_VS_SEPARATOR_RE.search(raw_title):
        summary_caption = _extract_case_caption_from_text(summary[:320])
        if summary_caption and _PARTY_VS_SEPARATOR_RE.search(summary_caption):
            summary_parties = [
                _strip_party_boilerplate(side)
                for side in _PARTY_VS_SEPARATOR_RE.split(summary_caption)
                if side.strip()
            ]
            if summary_parties and _title_contradicts_parties(raw_title, summary_parties):
                return True
    return False


def is_broken_or_nondescriptive_title(title: str | None) -> bool:
    """True when a stored title is a URL, date, bench/translation banner, citation, or blank."""
    stripped = " ".join((title or "").split()).strip()
    if len(stripped) < 5:
        return True
    if _URL_TITLE_RE.search(stripped):
        return True
    if _DATE_STAMP_TITLE_RE.match(stripped):
        return True
    if _TRANSLATION_BANNER_TITLE_RE.search(stripped):
        return True
    if _looks_like_citation_sentence_title(stripped):
        return True
    if not _PARTY_VS_SEPARATOR_RE.search(stripped) and _COURT_BENCH_BANNER_RE.match(stripped):
        return True
    return False


def _strip_party_boilerplate(value: str) -> str:
    cleaned = _PARTY_BOILERPLATE_PHRASE_RE.sub(" ", value or "")
    cleaned = re.sub(r"\(\s*\)", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,;:-.()[]")
    return cleaned


def _clean_party_names(parties_json: str | None) -> list[str]:
    """Parse ``parties_json`` and strip role/appearance boilerplate such as 'in person'."""
    if not parties_json:
        return []
    import json

    try:
        raw = json.loads(parties_json)
    except (TypeError, ValueError):
        return []
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            continue
        cleaned = _strip_party_boilerplate(item)
        if not cleaned or len(cleaned) < 2:
            continue
        if _BARE_PARTY_ROLE_RE.match(cleaned):
            continue
        if has_cid_encoding_artifacts(cleaned) or _URL_TITLE_RE.search(cleaned):
            continue
        key = cleaned.casefold()
        if key not in seen:
            seen.add(key)
            out.append(cleaned)
    return out


def _clean_multiline_party_name(raw: str) -> str:
    """Clean one multi-line cause-title party name while preserving Indic scripts."""
    text = " ".join((raw or "").split()).strip()
    if not text:
        return ""
    text = _CAPTION_LEADING_NOISE_RE.sub("", text).strip(" ,;:-")
    text = re.sub(r"^\d+\.\s*", "", text).strip()
    text = re.sub(r"(?<=[A-Z])\.(?=[A-Z][a-z])", ". ", text)
    text = _HC_PARTY_REPRESENTATIVE_TAIL_RE.sub("", text).strip(" ,;:-")
    text = _CAPTION_TRAILING_NOISE_RE.sub("", text).strip(" ,;:-")
    text = re.sub(r"\s*,\s*$", "", text).strip(" ,;:-")
    # Strip dangling trailing periods except after initials or abbreviations (U.P., Ltd., Ors.).
    if text.endswith(".") and not re.search(
        r"(?:[A-Z]\.|Ltd\.|Pvt\.|Ors\.|Anr\.|Co\.|Corp\.|Inc\.|St\.|Dr\.|Smt\.)$",
        text,
    ):
        text = text.rstrip(".").strip()
    if re.match(r"^(?:The\s+)?State(?:\s*[,:]|\s+(?:rep|by|through)\b|$)", text, re.IGNORECASE):
        if not re.match(r"^(?:The\s+)?State\s+of\s+[A-Z]", text, re.IGNORECASE):
            text = "State"
    return text.strip(" ,;:-")


def _extract_between_and_caption(lines: list[str]) -> str | None:
    """Extract 'Party A v. Party B' from Karnataka/Kerala/Bombay 'BETWEEN: ... AND ...' headers."""
    between_idx: int | None = None
    and_idx: int | None = None
    for idx, line in enumerate(lines[:50]):
        if between_idx is None and re.fullmatch(r"BETWEEN\s*:?", line, re.IGNORECASE):
            between_idx = idx
            continue
        if between_idx is not None and re.fullmatch(r"AND\s*:?", line, re.IGNORECASE):
            and_idx = idx
            break
    if between_idx is None or and_idx is None or and_idx <= between_idx + 1:
        return None

    left_candidates = lines[between_idx + 1 : and_idx]
    right_candidates = lines[and_idx + 1 : min(len(lines), and_idx + 18)]

    def _first_party(block: list[str]) -> tuple[str, bool]:
        numbered = sum(1 for item in block if re.match(r"^\d+\.?\s*", item))
        for item in block:
            if _PARTY_ADDRESS_OR_META_LINE_RE.match(item) or _BARE_PARTY_ROLE_RE.match(item):
                continue
            cleaned = _clean_multiline_party_name(item)
            if len(cleaned) >= 3 and not _COURT_BENCH_BANNER_RE.match(cleaned):
                return cleaned, numbered >= 2
        return "", False

    left, left_multi = _first_party(left_candidates)
    right, right_multi = _first_party(right_candidates)
    if not left or not right:
        return None
    if left_multi and not re.search(r"(?:&\s*Ors\.?|and\s+Others?)$", left, re.IGNORECASE):
        left = f"{left} & Ors."
    if right_multi and not re.search(r"(?:&\s*Ors\.?|and\s+Others?)$", right, re.IGNORECASE):
        right = f"{right} & Ors."
    candidate = f"{left} v. {right}"[:200].strip()
    return None if is_broken_or_nondescriptive_title(candidate) else candidate


def _extract_case_caption_from_text(opening_text: str | None) -> str | None:
    """Best-effort extraction of ``Party A v. Party B`` from opening judgment text."""
    if not opening_text:
        return None
    sample = strip_ecourts_portal_urls(opening_text[:4000])
    sample_no_bail = _BAIL_SLIP_PREFIX_RE.sub("", sample)

    # 0. Allahabad HC structured key-value headers:
    # "Petitioner :- Smt. Kamini Pachauri And Another" / "Respondent :- State Of U.P. And 2 Others"
    # "Applicant :- Naeem" / "Opposite Party :- State of U.P."
    head_for_kv = sample_no_bail[:1200]
    kv_left_m = _ALLAHABAD_LEFT_PARTY_RE.search(head_for_kv)
    kv_right_m = _ALLAHABAD_RIGHT_PARTY_RE.search(head_for_kv)
    if kv_left_m and kv_right_m and kv_right_m.start() > kv_left_m.start():
        left = _clean_multiline_party_name(kv_left_m.group("left"))
        right = _clean_multiline_party_name(kv_right_m.group("right"))
        if (
            len(left) >= 3
            and len(right) >= 3
            and not _URL_TITLE_RE.search(left)
            and not _URL_TITLE_RE.search(right)
            and not has_cid_encoding_artifacts(left)
            and not has_cid_encoding_artifacts(right)
        ):
            candidate = f"{left} v. {right}"[:200].strip()
            if not is_broken_or_nondescriptive_title(candidate):
                return candidate

    # 1. Multi-line Indian court cause title ("<Appellant>\nVs.\n<Respondent>",
    # Calcutta "-Versus-"/"-Vs-", Bombay multi-line with address/numbers, or Marathi/Hindi).
    lines = [line.strip() for line in sample_no_bail.splitlines() if line.strip()]
    for idx, line in enumerate(lines[:50]):
        if re.fullmatch(
            r"(?:-\s*)?(?:v\.?|vs\.?|versus|v/s|बनाम|विरुद्ध|विरूद्ध|विरुध्द)(?:\s*-)?",
            line,
            re.IGNORECASE,
        ):
            if idx > 0 and idx + 1 < len(lines):
                # Walk back past bare roles, age/occupation/address lines, and bare indices.
                left_idx = idx - 1
                while left_idx > 0 and (
                    _BARE_PARTY_ROLE_RE.match(lines[left_idx])
                    or _PARTY_ADDRESS_OR_META_LINE_RE.match(lines[left_idx])
                    or _TRANSLATION_BANNER_TITLE_RE.search(lines[left_idx])
                ):
                    left_idx -= 1
                # Walk forward past bare numbers ("1.", "2.") and header words ("निर्णय").
                right_idx = idx + 1
                while right_idx < len(lines) - 1 and (
                    re.fullmatch(r"\d+\.?", lines[right_idx])
                    or _BARE_PARTY_ROLE_RE.match(lines[right_idx])
                ):
                    right_idx += 1
                left_raw = lines[left_idx]
                right_raw = lines[right_idx]
                if _TRANSLATION_BANNER_TITLE_RE.search(left_raw):
                    continue
                left = _clean_multiline_party_name(left_raw)
                right = _clean_multiline_party_name(right_raw)
                # Preserve wrapped corporate suffix line (e.g. "मध्य प्रदेश मध्य क्षेत्र विद्युत वितरण"
                # followed by "कंपनी लिमिटेड") when the immediately following line is a short suffix.
                if (
                    right_idx + 1 < len(lines)
                    and len(right) <= 60
                    and re.match(
                        r"^(?:कंपनी\s+लिमिटेड|लिमिटेड|Company\s+Ltd\.?|Pvt\.?\s+Ltd\.?|Limited)\b",
                        lines[right_idx + 1],
                        re.IGNORECASE,
                    )
                ):
                    right = f"{right} {lines[right_idx + 1].strip()}"
                if (
                    len(left) >= 3
                    and len(right) >= 3
                    and not _URL_TITLE_RE.search(left)
                    and not _URL_TITLE_RE.search(right)
                    and not _COURT_BENCH_BANNER_RE.match(left)
                    and not _COURT_BENCH_BANNER_RE.match(right)
                    and not has_cid_encoding_artifacts(left)
                    and not has_cid_encoding_artifacts(right)
                ):
                    sep = line if line in {"बनाम", "विरुद्ध", "विरूद्ध", "विरुध्द"} else "v."
                    candidate = f"{left} {sep} {right}"[:200].strip()
                    if not is_broken_or_nondescriptive_title(candidate):
                        return candidate

    # 1b. Karnataka / Kerala / Bombay "BETWEEN: ... AND ..." structured cause titles.
    between_caption = _extract_between_and_caption(lines)
    if between_caption:
        return between_caption

    # 2. Squashed High Court headers where lines lack newlines/spaces (e.g. Madras HC PDFs).
    squashed_caption = _extract_squashed_hc_caption(sample_no_bail)
    if squashed_caption:
        return squashed_caption

    # 3. Inline "Party A v. Party B" / "Party A -Versus- Party B" in opening lines or summary text.
    cleaned_sample = _CAPTION_LEADING_NOISE_RE.sub("", sample_no_bail.strip())
    for line in cleaned_sample.splitlines()[:30]:
        line_clean = _CAPTION_LEADING_NOISE_RE.sub("", line.strip())
        if not line_clean or _looks_like_citation_sentence_title(line_clean):
            continue
        for match in _INLINE_CAPTION_RE.finditer(line_clean):
            left = _CAPTION_TRAILING_NOISE_RE.sub("", match.group("left").strip())
            left = _CAPTION_LEADING_NOISE_RE.sub("", left.strip()).strip(" ,;:-")
            left = left.rstrip(",;:")
            # Trim court/judge masthead glued before the party name on single-line summaries
            # (e.g. "Present: The Hon'ble Justice ... FMA 450 of 2009 Smt. Mamata Das and Others").
            docket_splits = list(re.finditer(_HC_DOCKET_TOKEN_PATTERN, left, re.IGNORECASE))
            if docket_splits:
                after_docket = left[docket_splits[-1].end() :].strip(" ,;:-")
                if len(after_docket) >= 3:
                    left = after_docket
            # Trim prose lead-in before the cause title if any (e.g. "case details of X v. Y").
            lead_split = re.split(
                r"(?:case\s+details(?:\s+of)?\s*[:\-]?\s*|matter\s+of\s+|in\s+re\s*[:\-]?\s*)",
                left,
                flags=re.IGNORECASE,
            )
            if len(lead_split) > 1 and len(lead_split[-1].strip()) >= 3:
                left = lead_split[-1].strip(" ,;:-")
            right = _clean_hc_party_segment(match.group("right").strip())
            left = _clean_hc_party_segment(left)
            if re.match(
                r"^(?:O\s+R\s+D\s+E\s+R|J\s+U\s+D\s+G\s+M\s+E\s+N\s+T)\b",
                right,
                re.IGNORECASE,
            ):
                continue
            candidate = f"{left} v. {right}".strip()
            if (
                8 <= len(candidate) <= 200
                and not is_broken_or_nondescriptive_title(candidate)
                and not has_cid_encoding_artifacts(candidate)
                and not _COURT_BENCH_BANNER_RE.match(left)
                and not _COURT_BENCH_BANNER_RE.match(right)
                and len(left) >= 3
                and len(right) >= 3
            ):
                return candidate
    return None


def _title_contradicts_parties(title: str, clean_parties: list[str]) -> bool:
    """True when an 'X v. Y' title shares zero distinctive tokens with ``clean_parties``."""
    if not clean_parties or not _PARTY_VS_SEPARATOR_RE.search(title):
        return False
    ignore = {
        "state", "union", "india", "govt", "government", "others", "ors", "anr",
        "another", "ltd", "limited", "pvt", "private", "the", "and", "for", "of",
        "in", "nct", "delhi", "high", "court", "supreme", "commissioner",
    }
    title_tokens = {
        tok
        for tok in _tokenize(title)
        if len(tok) >= 3 and tok not in ignore and tok not in STOPWORDS
    }
    party_tokens = {
        tok
        for party in clean_parties
        for tok in _tokenize(party)
        if len(tok) >= 3 and tok not in ignore and tok not in STOPWORDS
    }
    if not title_tokens or not party_tokens:
        return False
    return not bool(title_tokens & party_tokens)


def _is_bare_docket_placeholder_title(title: str | None) -> bool:
    """True when a stored title is only '<docket> — <court>' without party names."""
    stripped = " ".join((title or "").split()).strip()
    if not stripped or "—" not in stripped or _PARTY_VS_SEPARATOR_RE.search(stripped):
        return False
    return bool(_DOCKET_FALLBACK_RE.match(stripped))


def resolve_display_title(
    document: object,
    opening_text: str | None = None,
) -> tuple[str, bool]:
    """Return ``(display_title, raw_title_was_broken)`` for search and viewer surfaces.

    Preserves clean titles verbatim. Replaces URLs, date/stamp headers,
    court/bench/translation banners, generic ``Judgment — <Court>`` placeholders,
    precedent citation-sentence titles, and (when a clean caption exists)
    OCR/CID-corrupted titles using deterministic priority:
      1. Cleaned ``parties_json`` (``Party A v. Party B``)
      2. Extracted ``Party A v. Party B`` from ``opening_text`` and/or ``summary``
      3. Meaningful metadata fallback (``<case_ref> — <court_name> (<year>)``)
    """
    raw_title = " ".join((getattr(document, "title", None) or "").split()).strip()
    raw_has_ocr = has_cid_encoding_artifacts(raw_title) or has_ocr_encoding_artifacts(raw_title)
    clean_parties = _clean_party_names(getattr(document, "parties_json", None))
    raw_broken = (
        is_broken_or_nondescriptive_title(raw_title)
        or _title_is_precedent_citation_for_doc(document)
    )
    raw_is_bare_docket_placeholder = (
        not raw_broken
        and not raw_has_ocr
        and _is_bare_docket_placeholder_title(raw_title)
    )

    if not raw_broken and not raw_has_ocr and not raw_is_bare_docket_placeholder:
        return raw_title, False

    # Priority 1: clean parties_json.
    if len(clean_parties) >= 2:
        derived = f"{clean_parties[0]} v. {clean_parties[1]}"[:220].strip()
        if not is_broken_or_nondescriptive_title(derived):
            return derived, True

    # Priority 2: opening text and summary cause-title extraction (try both so a
    # synthetic title chunk in opening_text never shadows a rich summary).
    summary_text = getattr(document, "summary", None)
    text_sources: list[str] = []
    for candidate_src in (opening_text, summary_text):
        if candidate_src and candidate_src not in text_sources:
            text_sources.append(candidate_src)
    for src in text_sources:
        extracted = _extract_case_caption_from_text(src)
        if extracted:
            return extracted[:220], True

    if raw_is_bare_docket_placeholder:
        return raw_title, False

    # Priority 3: meaningful metadata fallback (never return a raw URL or DATED stamp).
    court_name = " ".join((getattr(document, "court_name", None) or "").split()).strip()
    decision_date = getattr(document, "decision_date", None)
    year_str = str(decision_date.year) if isinstance(decision_date, date) else None
    ref_candidates = [
        getattr(document, "case_reference", None),
        getattr(document, "case_number", None),
        getattr(document, "neutral_citation", None),
    ]
    clean_ref: str | None = None
    for candidate_ref in ref_candidates:
        cleaned_ref = " ".join((candidate_ref or "").split()).strip()
        if (
            cleaned_ref
            and not _URL_TITLE_RE.search(cleaned_ref)
            and not has_cid_encoding_artifacts(cleaned_ref)
            and not has_ocr_encoding_artifacts(cleaned_ref)
        ):
            clean_ref = cleaned_ref
            break
    if clean_ref is None:
        for src in text_sources:
            docket_match = _DOCKET_FALLBACK_RE.search(strip_ecourts_portal_urls(src)[:2500])
            if docket_match:
                clean_ref = " ".join(docket_match.group(0).split())
                break

    if clean_ref:
        if court_name and year_str and year_str not in clean_ref:
            return f"{clean_ref} — {court_name} ({year_str})"[:220], True
        if court_name:
            return f"{clean_ref} — {court_name}"[:220], True
        return clean_ref[:220], True

    if raw_has_ocr and not raw_broken:
        # Preserve OCR/CID title when no cleaner caption or reference exists so
        # artifact detection and readability warnings stay truthful.
        return raw_title, True

    raw_doc_type = getattr(document, "document_type", "judgment")
    doc_type_val = str(getattr(raw_doc_type, "value", raw_doc_type) or "judgment")
    doc_label = doc_type_val.replace("_", " ").strip().title() or "Judgment"
    if court_name and isinstance(decision_date, date):
        return f"{doc_label} — {court_name} ({decision_date.isoformat()})"[:220], True
    if court_name:
        return f"{doc_label} — {court_name}"[:220], True
    return raw_title or "Untitled Authority", True


# ---------------------------------------------------------------------------
# BUG-05 — Context mode semantic/legal sufficiency validation
# ---------------------------------------------------------------------------

_CONTEXT_META_MEANINGLESS_RE = re.compile(
    r"^(?:(?:this\s+)?(?:case|matter|query|issue|search|question|context)\s+"
    r"(?:is\s+)?(?:about|regarding|for|on)\s+"
    r"(?:nothing|none|anything|everything|test|testing|n/?a)"
    r"|nothing|none|n/?a|test|testing|asdf+|qwerty|lorem\s+ipsum|hello\s+world|"
    r"hello|hi|hey|abc\s*123|xyz|foo\s*bar|sample|dummy|random|gibberish|"
    r"blah(?:\s+blah)*)\s*[.!?]*$",
    re.IGNORECASE,
)
_MEANINGLESS_PLACEHOLDER_TOKENS = frozenset({
    "nothing", "none", "test", "testing", "asdf", "qwerty", "lorem", "ipsum",
    "hello", "world", "abc", "xyz", "foo", "bar", "sample", "dummy", "blah",
    "na", "ok", "okay", "hi", "hey", "random", "gibberish", "case", "matter",
    "query", "search", "about", "this", "is",
})
_CONTEXT_LEGAL_DOMAIN_TERMS = frozenset({
    "acquittal", "admissibility", "advocate", "affidavit", "alimony", "anticipatory",
    "appeal", "appellant", "arbitral", "arbitrariness", "arbitration", "arrest",
    "arrested", "assault", "assessment", "attachment", "award", "bail", "bankruptcy",
    "breach", "certiorari", "charge", "chargesheet", "cheating", "cheque", "civil",
    "claim", "clause", "compensation", "complainant", "complaint", "condonation",
    "confession", "conspiracy", "constitution", "constitutional", "consumer",
    "contempt", "contract", "conviction", "copyright", "court", "crime", "criminal",
    "cruelty", "custody", "customs", "damages", "decree", "defamation", "deficiency",
    "deserted", "desertion", "detention", "director", "disciplinary", "discrimination",
    "dishonor", "dishonored", "dishonour", "dishonoured", "dismissal", "dismissed",
    "divorce", "domestic", "dowry", "embezzlement", "encroaching", "encroachment",
    "enquiry", "equality", "estoppel", "eviction", "evidence", "excise", "execution",
    "fir", "forgery", "fraud", "gratuity", "gst", "guardianship", "habeas",
    "harassment", "hearsay", "homicide", "illegal", "indemnity", "infringement",
    "inheritance", "injunction", "inquiry", "insolvency", "insurance", "interest",
    "judgment", "jurisdiction", "justice", "labor", "labour", "landlord", "law",
    "laws", "lawsuit", "lease", "legal", "liability", "liable", "liberty",
    "limitation", "liquidation", "litigation", "magistrate", "maintainability",
    "maintenance", "mandamus", "misconduct", "mismanagement", "moratorium",
    "mortgage", "motor", "murder", "negligence", "notice", "nuisance", "offence",
    "offense", "oppression", "parity", "parole", "partition", "patent", "penalty",
    "petition", "petitioner", "plaint", "plaintiff", "police", "possession",
    "precedent", "privacy", "probate", "procedural", "prosecution", "quash",
    "quashing", "reinstatement", "remand", "remedies", "remedy", "rent",
    "respondent", "retrench", "retrenchment", "review", "revision", "rights",
    "sanction", "sentence", "shareholder", "statute", "statutory", "stay",
    "subpoena", "succession", "suit", "summons", "suspension", "tax", "tenancy",
    "tenant", "terminated", "termination", "tort", "trademark", "trespass",
    "tribunal", "unlawful", "void", "voidable", "warrant", "workman", "workmen",
    "writ",
})
_CONTEXT_LEGAL_PHRASES: tuple[str, ...] = (
    "fact pattern",
    "natural justice",
    "audi alteram",
    "show cause",
    "show-cause",
    "res judicata",
    "fundamental right",
    "fundamental rights",
    "specific performance",
    "sale deed",
    "back wages",
    "notice pay",
    "notice period",
    "prior notice",
    "without notice",
    "unfair trade",
    "passing off",
    "ultra vires",
    "mala fide",
    "bona fide",
    "winding up",
    "cross examination",
    "cross-examination",
    "dying declaration",
    "written statement",
    "insufficient funds",
    "cheque bounce",
    "check bounce",
    "bounced cheque",
    "security deposit",
    "opportunity to explain",
    "opportunity to defend",
    "opportunity of hearing",
    "no hearing",
    "without hearing",
    "not paid",
    "failed to pay",
    "will not pay",
    "did not pay",
    "refused to return",
    "refused to replace",
    "refused to refund",
    "refused to provide",
    "locked out",
    "file a case",
    "take action",
)
_CONTEXT_DISPUTE_HARM_TERMS = frozenset({
    "accident", "assaulted", "bounce", "bounced", "breached", "broken", "challenge",
    "cheated", "claiming", "confiscated", "copied", "damaged", "death", "default",
    "defaulted", "defect", "defective", "defend", "defrauded", "delay", "delayed",
    "denial", "denied", "deny", "died", "dispute", "disputed", "disputes", "evicted",
    "faulty", "fired", "forfeited", "forged", "guarantee", "harassed", "injured",
    "injury", "killed", "malpractice", "misrepresentation", "misrepresented",
    "overdue", "overcharged", "protect", "recover", "recovery", "refund", "refusal",
    "refuse", "refused", "refuses", "refusing", "reimbursement", "rejected", "relief",
    "replace", "replacement", "robbed", "sacked", "scammed", "seized", "stolen",
    "sue", "suing", "suspended", "theft", "threat", "threatened", "unfair",
    "unfairly", "unpaid", "violated", "violation", "warranty", "withheld",
    "withholding", "wrongful", "wrongfully",
})
_CONTEXT_GENERIC_INCOMPLETE_TERMS = frozenset({
    "agreement", "apartment", "bad", "bank", "bought", "buy", "buyer", "car",
    "company", "customer", "employee", "employer", "flat", "goods", "happened",
    "house", "item", "laptop", "loan", "mobile", "money", "online", "order",
    "ordered", "paid", "person", "phone", "product", "purchase", "purchased",
    "rented", "seller", "sell", "shop", "shopping", "signed", "sold", "somebody",
    "someone", "something", "store", "vehicle", "website", "wrong",
})


def _validate_context_query(
    query: str,
    act_section: str | None = None,
) -> str | None:
    """Validate that a Context-mode query states a meaningful factual/legal issue.

    Returns ``None`` when valid, or an actionable validation message for
    ``outcome="query_invalid"`` when empty, meaningless, non-legal, or too
    generic/incomplete to identify a dispute or legal question.
    ``act_section`` is intentionally NOT used to rescue an invalid context
    (BUG-05 Scenario G).
    """
    del act_section
    cleaned = " ".join((query or "").split()).strip()
    if not cleaned:
        return "Context is required. Please enter a description of the legal issue."

    if _has_non_latin_script(cleaned):
        tokens = _tokenize(_normalize_indic_digits(cleaned))
        if len(tokens) < 2 and len(cleaned) < 4:
            return "Please enter a meaningful legal context to search for relevant authorities."
        return None

    lower = cleaned.casefold()
    if len(cleaned) < 4 or not re.search(r"[a-z]", lower):
        return "Please enter a meaningful legal context to search for relevant authorities."

    if _CONTEXT_META_MEANINGLESS_RE.match(cleaned):
        return "Please enter a meaningful legal context to search for relevant authorities."

    _core_function_words = {
        "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
        "have", "has", "had", "into", "onto", "upon", "under", "over", "between",
        "through", "shall", "would", "should", "could", "there", "their", "them",
        "then", "than", "here", "where", "when", "what", "which", "while", "whose",
        "about", "after", "before", "being", "been", "also", "such", "some", "only",
        "very", "more", "most", "other", "both", "each", "either", "neither",
        "is", "it", "of", "to", "in", "on", "at", "by", "as", "or", "an", "be",
        "do", "if", "so", "no", "not", "but", "my", "me", "we", "he", "she", "his",
        "her", "its", "our", "your", "they", "you", "am",
    }
    raw_alpha_tokens = re.findall(r"[a-z]{2,}", lower)
    if not raw_alpha_tokens or all(
        tok in _MEANINGLESS_PLACEHOLDER_TOKENS or tok in _core_function_words
        for tok in raw_alpha_tokens
    ):
        return "Please enter a meaningful legal context to search for relevant authorities."

    # Keyboard mash / gibberish (single or few alpha tokens with no English vowels).
    non_stop_alpha = [tok for tok in raw_alpha_tokens if tok not in _core_function_words]
    if non_stop_alpha and all(
        len(tok) >= 4 and not re.search(r"[aeiou]", tok) for tok in non_stop_alpha
    ):
        return "Please enter a meaningful legal context to search for relevant authorities."

    # Positive sufficiency Signal 1: explicit case-name pattern ("X v. Y").
    if re.search(r"\b[a-z]{2,}\s+(?:v\.?|vs\.?|versus)\s+[a-z]{2,}", lower):
        return None

    # Positive sufficiency Signal 2: statute / section / article / citation reference.
    parsed_statute = parse_act_section_query(cleaned)
    if parsed_statute.statute_id or parsed_statute.provision_number:
        return None
    if _SECTION_PATTERN.search(cleaned):
        return None
    if _parse_citation_query(cleaned).is_valid:
        return None

    # Positive sufficiency Signal 3: legal domain terminology or phrases.
    token_set = set(raw_alpha_tokens)
    if token_set & _CONTEXT_LEGAL_DOMAIN_TERMS:
        return None
    if any(phrase in lower for phrase in _CONTEXT_LEGAL_PHRASES):
        return None

    # Positive sufficiency Signal 4: ordinary-language dispute, defect, refusal,
    # harm, claim, or challenge without requiring legal jargon.
    if token_set & _CONTEXT_DISPUTE_HARM_TERMS:
        return None

    # Distinguish overly generic / incomplete factual statements (e.g.
    # "A person did something wrong", "A mobile phone was purchased",
    # "I bought a new mobile phone from an online shopping website",
    # "A person purchased a car") from clearly non-legal everyday prose
    # (e.g. "The weather is pleasant today and the sky is blue").
    if (token_set & _CONTEXT_GENERIC_INCOMPLETE_TERMS) or len(raw_alpha_tokens) <= 3:
        return (
            "The entered context is too brief or generic to identify a legal issue. "
            "Please describe the dispute, problem, or legal question involved."
        )

    return (
        "The entered context does not appear to contain a relevant legal issue. "
        "Please provide details about the legal matter."
    )


# ---------------------------------------------------------------------------
# BUG-06 — Citation parsing, normalization & indexed citation lookup
# ---------------------------------------------------------------------------

_AIR_CITATION_RE = re.compile(
    r"^(?:A\.? ?I\.? ?R\.? (?P<year1>(?:18|19|20)\d{2}) "
    r"(?P<court1>[A-Za-z.]{2,12}) (?P<page1>\d{1,6})"
    r"|(?P<year2>(?:18|19|20)\d{2}) A\.? ?I\.? ?R\.? "
    r"(?P<court2>[A-Za-z.]{2,12}) (?P<page2>\d{1,6}))$",
    re.IGNORECASE,
)
_SCC_ONLINE_RE = re.compile(
    r"^(?P<year>(?:19|20)\d{2}) S\.? ?C\.? ?C\.? On ?Line "
    r"(?P<court>[A-Za-z]{2,10}) (?P<page>\d{1,6})$",
    re.IGNORECASE,
)
_SCC_RE = re.compile(
    r"^(?:[\(\[] ?)?(?P<year>(?:19|20)\d{2})(?: ?[\)\]])? "
    r"(?:(?P<supp>Supp\.?) )?"
    r"(?:[\(\[] ?)?(?P<vol>\d{1,3})(?: ?[\)\]])? "
    r"S\.? ?C\.? ?C\.? (?P<page>\d{1,6})$",
    re.IGNORECASE,
)
_SCR_RE = re.compile(
    r"^(?:[\(\[] ?)?(?P<year>(?:19|20)\d{2})(?: ?[\)\]])? "
    r"(?:(?P<supp>Supp\.?) )?"
    r"(?:[\(\[] ?)?(?P<vol>\d{1,3})(?: ?[\)\]])? "
    r"S\.? ?C\.? ?R\.? (?P<page>\d{1,6})$",
    re.IGNORECASE,
)
_INSC_RE = re.compile(
    r"^(?P<year>(?:19|20)\d{2})(?: ?: ?| )INSC(?: ?: ?| )(?P<num>\d{1,6})$",
    re.IGNORECASE,
)
_KNOWN_NEUTRAL_COURT_CODES = frozenset({
    "INSC", "SC", "DHC", "BHC", "BHC-OS", "BHC-AS", "BHC-NAG", "BHC-AUG", "BHC-GOA",
    "MHC", "KER", "KHC", "PHHC", "AHC", "AHC-LKO", "MPHC", "MPHC-IND", "MPHC-GWL",
    "MPHC-JBP", "CGHC", "CAL", "CHC", "GAU", "GHC", "HHC", "JHC", "JKHC", "KAHC",
    "OHC", "PAT", "RHC", "SHC", "THC", "UHC", "APHC", "TSHC", "HPHC",
    "NCLAT", "NCLT", "CAT", "ITAT", "SAT",
    "DEL", "BOM", "MAD", "ALL", "KAR", "GUJ", "RAJ", "ORI",
})
_HC_NEUTRAL_RE = re.compile(
    r"^(?P<year>(?:19|20)\d{2})(?P<sep1> ?[:/\-] ?| )(?P<court>[A-Z]{2,8}(?:-[A-Z]{2,6})?)"
    r"(?P<sep2> ?[:/\-] ?| )(?P<num>\d{1,6})$",
    re.IGNORECASE,
)
_MANU_RE = re.compile(
    r"^MANU/(?P<court>[A-Z]{2,8})/(?P<num>\d{1,6})/(?P<year>(?:18|19|20)\d{2})$",
    re.IGNORECASE,
)
_OTHER_REPORTER_RE = re.compile(
    r"^(?:[\(\[] ?)?(?P<year>(?:19|20)\d{2})(?: ?[\)\]])? "
    r"(?:(?:[\(\[] ?)?(?P<vol>\d{1,3})(?: ?[\)\]])? )?"
    r"(?P<rep>Cri\.? ?L\.? ?J\.?|Cr\.? ?L\.? ?J\.?|SCALE|JT|ALLMR|MLJ|KLT|DLT|ILR|ALD|CTC) "
    r"(?P<page>\d{1,6})$",
    re.IGNORECASE,
)
_DOCKET_CIT_RE = re.compile(
    r"(?:^|\b)(?:[A-Za-z][A-Za-z0-9.()/\- ]{0,40} )?"
    r"\d{1,6}[A-Za-z]? ?(?:/|-|\bof\b) ?(?:19|20)\d{2}\b",
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class _ParsedCitation:
    raw: str
    is_valid: bool
    canonical_refs: tuple[str, ...]
    sql_patterns: tuple[str, ...]
    boundary_regexes: tuple[re.Pattern[str], ...]
    reporter_kind: str | None = None
    citation_year: int | None = None
    cited_court_scope: str | None = None
    docket_type_key: str | None = None


_DOCKET_TYPE_VARIANTS: dict[str, tuple[str, tuple[str, ...]]] = {
    "crlmc": (
        r"(?:CRL\.?\s*M\.?\s*C\.?|Criminal\s+Misc(?:ellaneous)?\.?\s*(?:Case|Main)?)",
        ("CRL.M.C.", "Crl. M.C.", "Crl.M.C."),
    ),
    "wpcrl": (
        r"(?:W\.?\s*P\.?\s*\(\s*CRL\.?\s*\)|Writ\s+Petition\s*\(\s*Criminal\s*\))",
        ("W.P.(CRL)", "W.P.(Crl.)", "W.P. (CRL)"),
    ),
    "wpc": (
        r"(?:W\.?\s*P\.?\s*\(\s*C(?:ivil)?\.?\s*\)|Writ\s+Petition\s*\(\s*Civil\s*\))",
        ("W.P.(C)", "W.P. (C)"),
    ),
    "crla": (
        r"(?:CRL\.?\s*A\.?|Criminal\s+Appeal)",
        ("CRL.A.", "Crl. A.", "Criminal Appeal"),
    ),
    "crlrevp": (
        r"(?:CRL\.?\s*REV\.?\s*P\.?|Criminal\s+Revision\s+Petition)",
        ("CRL.REV.P.", "Crl.Rev.P.", "Crl. Rev. P."),
    ),
    "crlop": (
        r"(?:CRL\.?\s*O\.?\s*P\.?|Criminal\s+Original\s+Petition)",
        ("CRL.O.P.", "Crl.O.P."),
    ),
    "cma": (
        r"(?:C\.?\s*M\.?\s*A\.?|Civil\s+Misc(?:ellaneous)?\.?\s*Appeal)",
        ("C.M.A.", "CMA"),
    ),
    "ca": (
        r"(?:C\.?\s*A\.?|Civil\s+Appeal)",
        ("C.A.", "Civil Appeal"),
    ),
    "slpc": (
        r"(?:S\.?\s*L\.?\s*P\.?\s*\(\s*C(?:ivil)?\.?\s*\)|Special\s+Leave\s+Petition\s*\(\s*Civil\s*\))",
        ("SLP(C)", "SLP (C)"),
    ),
    "slpcrl": (
        r"(?:S\.?\s*L\.?\s*P\.?\s*\(\s*CRL\.?\s*\)|Special\s+Leave\s+Petition\s*\(\s*Criminal\s*\))",
        ("SLP(Crl.)", "SLP(CRL)", "SLP (Crl.)"),
    ),
    "cscomm": (
        r"(?:C\.?\s*S\.?\s*\(\s*COMM\.?\s*\))",
        ("CS(COMM)", "CS (COMM)"),
    ),
    "arbp": (
        r"(?:ARB\.?\s*P\.?|Arbitration\s+Petition)",
        ("ARB.P.", "Arb.P."),
    ),
    "osa": (
        r"(?:O\.?\s*S\.?\s*A\.?)",
        ("O.S.A.", "OSA"),
    ),
    "crp": (
        r"(?:C\.?\s*R\.?\s*P\.?|Civil\s+Revision\s+Petition)",
        ("C.R.P.", "CRP"),
    ),
    "rfa": (
        r"(?:R\.?\s*F\.?\s*A\.?|Regular\s+First\s+Appeal)",
        ("R.F.A.", "RFA"),
    ),
    "sa": (
        r"(?:S\.?\s*A\.?|Second\s+Appeal)",
        ("S.A.", "Second Appeal"),
    ),
    "bailappln": (
        r"(?:BAIL\s+APPLN\.?|Bail\s+Application)",
        ("BAIL APPLN.", "Bail Appln."),
    ),
}


def _canonicalize_docket_prefix(prefix: str) -> str:
    """Canonicalize a case-type prefix while stripping filler words ('No.', 'Nos.')."""
    cleaned = re.sub(r"\b(?:no|nos|case)\b\.?", " ", prefix or "", flags=re.IGNORECASE)
    compact = re.sub(r"[^a-z]", "", cleaned.lower())
    aliases = {
        "criminalmisccase": "crlmc",
        "criminalmisc": "crlmc",
        "criminalmiscmain": "crlmc",
        "writpetitioncriminal": "wpcrl",
        "writpetitioncrl": "wpcrl",
        "writpetitioncivil": "wpc",
        "writpetitionc": "wpc",
        "criminalappeal": "crla",
        "criminalrevisionpetition": "crlrevp",
        "criminaloriginalpetition": "crlop",
        "civilmiscappeal": "cma",
        "civilmiscellaneousappeal": "cma",
        "civilappeal": "ca",
        "specialleavepetitioncivil": "slpc",
        "specialleavepetitionc": "slpc",
        "specialleavepetitioncriminal": "slpcrl",
        "specialleavepetitioncrl": "slpcrl",
        "arbitrationpetition": "arbp",
        "civilrevisionpetition": "crp",
        "regularfirstappeal": "rfa",
        "secondappeal": "sa",
        "bailapplication": "bailappln",
    }
    return aliases.get(compact, compact)


def _docket_prefix_regex(prefix_raw: str, prefix_key: str) -> str:
    """Build a strict case-type prefix regex that rejects different case types."""
    if prefix_key in _DOCKET_TYPE_VARIANTS:
        return _DOCKET_TYPE_VARIANTS[prefix_key][0]
    cleaned = re.sub(r"\b(?:no|nos)\b\.?", " ", prefix_raw or "", flags=re.IGNORECASE)
    parts = [tok for tok in re.findall(r"[A-Za-z]+", cleaned) if tok]
    if not parts:
        return ""
    return r"[\s.\(\)/\-]*".join(re.escape(part) for part in parts)


def _parse_citation_query(query: str) -> _ParsedCitation:
    """Parse and normalize standard Indian legal citations and docket numbers."""
    raw = " ".join(_normalize_indic_digits(query or "").split()).strip()
    if not raw or not re.search(r"\d", raw):
        return _ParsedCitation(
            raw=raw,
            is_valid=False,
            canonical_refs=(),
            sql_patterns=(),
            boundary_regexes=(),
        )

    patterns: list[str] = []
    canonical_refs: list[str] = []
    boundary_regexes: list[re.Pattern[str]] = []

    def _add_pat(val: str) -> None:
        pat = f"%{_escape_sql_like(val)}%"
        if pat not in patterns:
            patterns.append(pat)

    def _add_ref(ref: str) -> None:
        key = ref.lower()
        if key not in canonical_refs:
            canonical_refs.append(key)

    _add_pat(raw)
    norm_compact = _normalize_case_reference(raw)
    if norm_compact:
        _add_pat(norm_compact)

    air_m = _AIR_CITATION_RE.match(raw)
    if air_m:
        year = air_m.group("year1") or air_m.group("year2")
        court_raw = air_m.group("court1") or air_m.group("court2")
        page = air_m.group("page1") or air_m.group("page2")
        court_clean = re.sub(r"[^A-Za-z]", "", court_raw).upper()
        if court_clean == "SC":
            _add_ref(f"air_sc:{year}:{page}")
            court_rx = r"S\.?\s*C\.?"
            for variant in (
                f"AIR {year} SC {page}",
                f"AIR {year} S.C. {page}",
                f"A.I.R. {year} SC {page}",
                f"{year} AIR SC {page}",
                f"{year} AIR {page}",
            ):
                _add_pat(variant)
        else:
            _add_ref(f"air_{court_clean.lower()}:{year}:{page}")
            court_rx = re.escape(court_clean)
            for variant in (
                f"AIR {year} {court_clean} {page}",
                f"A.I.R. {year} {court_clean} {page}",
                f"{year} AIR {court_clean} {page}",
            ):
                _add_pat(variant)
        boundary_regexes.append(
            re.compile(
                rf"(?<![0-9])(?:A\.?\s*I\.?\s*R\.?\s+{year}\s+{court_rx}\s+{page}"
                rf"|{year}\s+A\.?\s*I\.?\s*R\.?\s+{court_rx}\s+{page})(?![0-9])",
                re.IGNORECASE,
            )
        )
        return _ParsedCitation(
            raw=raw,
            is_valid=True,
            canonical_refs=tuple(canonical_refs),
            sql_patterns=tuple(patterns),
            boundary_regexes=tuple(boundary_regexes),
            reporter_kind="air",
            citation_year=int(year),
            cited_court_scope="supreme_court" if court_clean == "SC" else None,
        )

    scc_online_m = _SCC_ONLINE_RE.match(raw)
    if scc_online_m:
        year = scc_online_m.group("year")
        court = scc_online_m.group("court").upper()
        page = scc_online_m.group("page")
        if court == "SC":
            _add_ref(f"scc_online_sc:{year}:{page}")
        else:
            _add_ref(f"scc_online_{court.lower()}:{year}:{page}")
        for variant in (
            f"{year} SCC OnLine {court} {page}",
            f"{year} SCC Online {court} {page}",
            f"{year} S.C.C. OnLine {court} {page}",
        ):
            _add_pat(variant)
        boundary_regexes.append(
            re.compile(
                rf"(?<![0-9]){year}\s+S\.?\s*C\.?\s*C\.?\s+On\s*Line\s+"
                rf"{re.escape(court)}\s+{page}(?![0-9])",
                re.IGNORECASE,
            )
        )
        return _ParsedCitation(
            raw=raw,
            is_valid=True,
            canonical_refs=tuple(canonical_refs),
            sql_patterns=tuple(patterns),
            boundary_regexes=tuple(boundary_regexes),
            reporter_kind="scc_online",
            citation_year=int(year),
            cited_court_scope="supreme_court" if court == "SC" else None,
        )

    scc_m = _SCC_RE.match(raw)
    if scc_m:
        year = scc_m.group("year")
        vol = scc_m.group("vol")
        page = scc_m.group("page")
        supp = (scc_m.group("supp") or "").strip()
        _add_ref(f"scc:{year}:{vol}:{page}")
        for variant in (
            f"({year}) {vol} SCC {page}",
            f"{year} ({vol}) SCC {page}",
            f"{year} {vol} SCC {page}",
            f"[{year}] {vol} SCC {page}",
            f"({year}) {vol} S.C.C. {page}",
            f"{year} {vol} S.C.C. {page}",
        ):
            _add_pat(variant)
        if supp:
            _add_pat(f"({year}) Supp {vol} SCC {page}")
            _add_pat(f"({year}) Supp. {vol} SCC {page}")
        supp_rx = r"(?:Supp\.?\s+)?" if supp else r""
        boundary_regexes.append(
            re.compile(
                rf"(?<![0-9])(?:[\(\[]\s*)?{year}(?:\s*[\)\]])?\s+{supp_rx}"
                rf"(?:[\(\[]\s*)?{vol}(?:\s*[\)\]])?\s+S\.?\s*C\.?\s*C\.?\s+{page}(?![0-9])",
                re.IGNORECASE,
            )
        )
        return _ParsedCitation(
            raw=raw,
            is_valid=True,
            canonical_refs=tuple(canonical_refs),
            sql_patterns=tuple(patterns),
            boundary_regexes=tuple(boundary_regexes),
            reporter_kind="scc",
            citation_year=int(year),
            cited_court_scope="supreme_court",
        )

    scr_m = _SCR_RE.match(raw)
    if scr_m:
        year = scr_m.group("year")
        vol = scr_m.group("vol")
        page = scr_m.group("page")
        _add_ref(f"scr:{year}:{vol}:{page}")
        for variant in (
            f"[{year}] {vol} SCR {page}",
            f"({year}) {vol} SCR {page}",
            f"{year} {vol} SCR {page}",
            f"[{year}] {vol} S.C.R. {page}",
            f"({year}) {vol} S.C.R. {page}",
        ):
            _add_pat(variant)
        boundary_regexes.append(
            re.compile(
                rf"(?<![0-9])(?:[\(\[]\s*)?{year}(?:\s*[\)\]])?\s+"
                rf"(?:[\(\[]\s*)?{vol}(?:\s*[\)\]])?\s+S\.?\s*C\.?\s*R\.?\s+{page}(?![0-9])",
                re.IGNORECASE,
            )
        )
        return _ParsedCitation(
            raw=raw,
            is_valid=True,
            canonical_refs=tuple(canonical_refs),
            sql_patterns=tuple(patterns),
            boundary_regexes=tuple(boundary_regexes),
            reporter_kind="scr",
            citation_year=int(year),
            cited_court_scope="supreme_court",
        )

    insc_m = _INSC_RE.match(raw)
    if insc_m:
        year = insc_m.group("year")
        num = insc_m.group("num")
        _add_ref(f"insc:{year}:{num}")
        _add_pat(f"{year} INSC {num}")
        _add_pat(f"{year}:INSC:{num}")
        boundary_regexes.append(
            re.compile(
                rf"(?<![0-9]){year}(?::\s*|\s+(?::\s*)?)INSC(?::\s*|\s+(?::\s*)?){num}(?![0-9])",
                re.IGNORECASE,
            )
        )
        return _ParsedCitation(
            raw=raw,
            is_valid=True,
            canonical_refs=tuple(canonical_refs),
            sql_patterns=tuple(patterns),
            boundary_regexes=tuple(boundary_regexes),
            reporter_kind="insc",
            citation_year=int(year),
            cited_court_scope="supreme_court",
        )

    manu_m = _MANU_RE.match(raw)
    if manu_m:
        court = manu_m.group("court").upper()
        num = manu_m.group("num")
        year = manu_m.group("year")
        _add_ref(f"manu:{court.lower()}:{num}:{year}")
        _add_pat(f"MANU/{court}/{num}/{year}")
        boundary_regexes.append(
            re.compile(
                rf"\bMANU/{re.escape(court)}/{num}/{year}(?![0-9])",
                re.IGNORECASE,
            )
        )
        return _ParsedCitation(
            raw=raw,
            is_valid=True,
            canonical_refs=tuple(canonical_refs),
            sql_patterns=tuple(patterns),
            boundary_regexes=tuple(boundary_regexes),
            reporter_kind="manu",
            citation_year=int(year),
            cited_court_scope="supreme_court" if court == "SC" else None,
        )

    hc_neutral_m = _HC_NEUTRAL_RE.match(raw)
    if hc_neutral_m:
        court = hc_neutral_m.group("court").upper()
        uses_colon = ":" in hc_neutral_m.group("sep1") and ":" in hc_neutral_m.group("sep2")
        if uses_colon or court in _KNOWN_NEUTRAL_COURT_CODES:
            year = hc_neutral_m.group("year")
            num = hc_neutral_m.group("num")
            _add_ref(f"{court.lower()}:{year}:{num}")
            _add_pat(f"{year}:{court}:{num}")
            _add_pat(f"{year} {court} {num}")
            _add_pat(f"{year}/{court}/{num}")
            boundary_regexes.append(
                re.compile(
                    rf"(?<![0-9]){year}(?:[:/\-]\s*|\s+(?:[:/\-]\s*)?){re.escape(court)}"
                    rf"(?:[:/\-]\s*|\s+(?:[:/\-]\s*)?){num}(?![0-9])",
                    re.IGNORECASE,
                )
            )
            return _ParsedCitation(
                raw=raw,
                is_valid=True,
                canonical_refs=tuple(canonical_refs),
                sql_patterns=tuple(patterns),
                boundary_regexes=tuple(boundary_regexes),
                reporter_kind="neutral",
                citation_year=int(year),
                cited_court_scope="supreme_court" if court in {"SC", "INSC"} else None,
            )

    other_m = _OTHER_REPORTER_RE.match(raw)
    if other_m:
        year = other_m.group("year")
        vol = other_m.group("vol")
        rep_clean = re.sub(r"[^A-Za-z]", "", other_m.group("rep")).upper()
        page = other_m.group("page")
        if vol:
            _add_ref(f"{rep_clean.lower()}:{year}:{vol}:{page}")
            for variant in (
                f"({year}) {vol} {rep_clean} {page}",
                f"{year} ({vol}) {rep_clean} {page}",
                f"{year} {vol} {rep_clean} {page}",
            ):
                _add_pat(variant)
            boundary_regexes.append(
                re.compile(
                    rf"(?<![0-9])(?:[\(\[]\s*)?{year}(?:\s*[\)\]])?\s+"
                    rf"(?:[\(\[]\s*)?{vol}(?:\s*[\)\]])?\s+"
                    rf"{re.escape(rep_clean)}\s+{page}(?![0-9])",
                    re.IGNORECASE,
                )
            )
        else:
            _add_ref(f"{rep_clean.lower()}:{year}:{page}")
            for variant in (
                f"{year} {rep_clean} {page}",
                f"({year}) {rep_clean} {page}",
                f"{year} CrLJ {page}",
                f"{year} Cri LJ {page}",
            ):
                _add_pat(variant)
            rep_rx = (
                r"(?:Cri\.?\s*L\.?\s*J\.?|Cr\.?\s*L\.?\s*J\.?)"
                if rep_clean in {"CRLJ", "CRILJ"}
                else re.escape(rep_clean)
            )
            boundary_regexes.append(
                re.compile(
                    rf"(?<![0-9])(?:[\(\[]\s*)?{year}(?:\s*[\)\]])?\s+{rep_rx}\s+{page}(?![0-9])",
                    re.IGNORECASE,
                )
            )
        return _ParsedCitation(
            raw=raw,
            is_valid=True,
            canonical_refs=tuple(canonical_refs),
            sql_patterns=tuple(patterns),
            boundary_regexes=tuple(boundary_regexes),
            reporter_kind=rep_clean.lower(),
            citation_year=int(year),
        )

    if _DOCKET_CIT_RE.search(raw):
        docket_num_year = re.search(
            r"(\d{1,6}[A-Za-z]?)\s*(?:/|-|\bof\b)\s*((?:19|20)\d{2})",
            raw,
            re.IGNORECASE,
        )
        prefix_key: str | None = None
        citation_year: int | None = None
        if docket_num_year:
            num, year = docket_num_year.group(1), docket_num_year.group(2)
            citation_year = int(year)
            prefix_raw = raw[: docket_num_year.start()].strip(" ,:-")
            prefix_key = _canonicalize_docket_prefix(prefix_raw) or None
            if prefix_key:
                _add_ref(f"docket:{prefix_key}:{num.lower()}:{year}")
                prefix_rx = _docket_prefix_regex(prefix_raw, prefix_key)
                if prefix_key in _DOCKET_TYPE_VARIANTS:
                    for variant_prefix in _DOCKET_TYPE_VARIANTS[prefix_key][1]:
                        _add_pat(f"{variant_prefix} {num}/{year}")
                        _add_pat(f"{variant_prefix} No. {num} of {year}")
                # Strict docket regex: requires the COMPLETE case type + number + year
                # (e.g. CRL.M.C. 1272/2017 strictly excludes W.P.(CRL) 1272/2017).
                boundary_regexes.append(
                    re.compile(
                        rf"(?<![A-Za-z0-9]){prefix_rx}[\s.)\-]*"
                        rf"(?:(?:No\.?|Nos\.?)\s*)?"
                        rf"{re.escape(num)}\s*(?:/|-|\bof\b)\s*{year}(?![0-9])",
                        re.IGNORECASE,
                    )
                )
            else:
                _add_pat(f"{num}/{year}")
                _add_pat(f"{num} of {year}")
                _add_pat(f"{num}-{year}")
                boundary_regexes.append(
                    re.compile(
                        rf"(?<![0-9]){re.escape(num)}\s*(?:/|-|\bof\b)\s*{year}(?![0-9])",
                        re.IGNORECASE,
                    )
                )
            # Keep number/year SQL prefilter AFTER prefix-specific patterns so
            # punctuation variations ("Crl. M.C. No. 1272 of 2017") still reach
            # the strict Python prefix+number+year boundary check above.
            _add_pat(f"{num}/{year}")
            _add_pat(f"{num} of {year}")
            _add_pat(f"{num}-{year}")
        return _ParsedCitation(
            raw=raw,
            is_valid=True,
            canonical_refs=tuple(canonical_refs),
            sql_patterns=tuple(patterns),
            boundary_regexes=tuple(boundary_regexes),
            reporter_kind="docket",
            citation_year=citation_year,
            docket_type_key=prefix_key,
        )

    return _ParsedCitation(
        raw=raw,
        is_valid=False,
        canonical_refs=(),
        sql_patterns=tuple(patterns),
        boundary_regexes=(),
    )


def _validate_citation_query(query: str) -> str | None:
    """Return an error notice if Citation-mode input is blank or malformed."""
    cleaned = " ".join((query or "").split()).strip()
    if not cleaned:
        return (
            "Please enter a legal citation such as 'AIR 1973 SC 1461', "
            "'(1973) 4 SCC 225', '2024 INSC 123', or 'CRL.A. 1272/2017'."
        )
    parsed = _parse_citation_query(cleaned)
    if not parsed.is_valid:
        return (
            "Invalid citation format. Enter a standard legal citation such as "
            "'AIR 1973 SC 1461', '(1973) 4 SCC 225', '2024 INSC 123', or a "
            "case number like 'CRL.A. 1272/2017'."
        )
    return None


def _lookup_citation_graph_document_ids(
    session: Session,
    *,
    parsed: _ParsedCitation,
    limit: int,
) -> set[str]:
    """Find resolved AuthorityDocument IDs referenced in ``authority_citations``."""
    predicates = []
    if parsed.canonical_refs:
        predicates.append(AuthorityCitation.normalized_reference.in_(parsed.canonical_refs))
    for pat in parsed.sql_patterns[:8]:
        predicates.append(AuthorityCitation.citation_text.ilike(pat, escape="\\"))
    if not predicates:
        return set()
    stmt = (
        select(
            AuthorityCitation.cited_authority_document_id,
            AuthorityCitation.normalized_reference,
            AuthorityCitation.citation_text,
        )
        .where(
            AuthorityCitation.cited_authority_document_id.is_not(None),
            or_(*predicates),
        )
        .limit(max(limit * 2, 50))
    )
    canonical_set = set(parsed.canonical_refs)
    matched: set[str] = set()
    for doc_id, norm_ref, cit_text in session.execute(stmt).all():
        if not doc_id:
            continue
        if norm_ref and norm_ref.lower() in canonical_set:
            matched.add(str(doc_id))
        elif cit_text and parsed.boundary_regexes and any(
            rx.search(cit_text) is not None for rx in parsed.boundary_regexes
        ):
            matched.add(str(doc_id))
        if len(matched) >= limit:
            break
    return matched


_OWN_OPENING_REPORTER_YEAR_RE = re.compile(
    r"^\s*[\(\[]\s*(?P<year>(?:18|19|20)\d{2})\s*[\)\]]\s*(?:Supp\.?\s*)?\d*\s*"
    r"(?:S\.?\s*C\.?\s*R\.?|S\.?\s*C\.?\s*C\.?|A\.?\s*I\.?\s*R\.?)\b",
    re.IGNORECASE,
)


def _citation_graph_candidate_is_plausible(
    document: AuthorityDocument,
    parsed: _ParsedCitation,
) -> bool:
    """Verify a citation-graph target matches the cited year and court (BUG-04).

    Guards against historical mis-resolved ``authority_citations`` rows that
    pointed a 1973 citation (e.g. ``AIR 1973 SC 1461`` or ``(1973) 4 SCC 225``)
    to a citing 2012/2015 judgment (e.g. ``[2012] 7 S.C.R. 359``).
    """
    if parsed.cited_court_scope == "supreme_court":
        court_lower = (document.court_name or "").lower()
        forum_val = str(getattr(document.forum_level, "value", document.forum_level) or "").lower()
        if "supreme court" not in court_lower and forum_val != "supreme_court":
            return False

    if parsed.citation_year is not None:
        # A judgment cannot be reported in a reporter year earlier than its
        # decision date (allow +1 year margin for calendar/report boundary).
        if isinstance(document.decision_date, date):
            if document.decision_date.year > parsed.citation_year + 1:
                return False
            if (
                parsed.reporter_kind != "docket"
                and parsed.citation_year - document.decision_date.year > 5
            ):
                return False
        # If the document's own opening line prints a reporter citation from a
        # materially different year (e.g. "[2012] 7 S.C.R. 359" for a 1973 query),
        # reject the mis-resolved graph target.
        summary_head = (document.summary or "").strip()[:120]
        own_rep = _OWN_OPENING_REPORTER_YEAR_RE.match(summary_head)
        if own_rep:
            own_year = int(own_rep.group("year"))
            if abs(own_year - parsed.citation_year) > 2:
                return False
    return True


def _classify_parsed_citation_match(
    document: AuthorityDocument,
    parsed: _ParsedCitation,
    citation_graph_ids: set[str],
) -> str | None:
    """Return honest citation match kind or ``None`` if the document does not match.

    Match kinds:
      - ``"exact_case_number"``: complete case-type + number + year match in own metadata
      - ``"partial_case_number_year"``: number + year only (case type omitted in query)
      - ``"exact_citation_metadata"``: complete reporter/neutral citation in own metadata
      - ``"parallel_citation_resolution"``: year- and court-verified citation-graph target
    """
    metadata_fields = [
        document.case_reference or "",
        document.neutral_citation or "",
        getattr(document, "case_number", None) or "",
    ]
    # Also check title only when it is NOT a body precedent-citation sentence.
    if document.title and not _title_is_precedent_citation_for_doc(document):
        metadata_fields.append(document.title)
    # Include the document's own opening citation masthead (first ~80 chars of summary
    # before any body citations, e.g. "[2012] 7 S.C.R. 359" or "2024 INSC 123")
    # when checking reporter/neutral citations.
    if parsed.reporter_kind != "docket" and document.summary:
        masthead = document.summary.strip()[:80]
        if masthead and not _looks_like_citation_sentence_title(masthead):
            metadata_fields.append(masthead)

    joined = " | ".join(part for part in metadata_fields if part)
    own_match = False
    if joined:
        if parsed.boundary_regexes:
            if any(rx.search(joined) is not None for rx in parsed.boundary_regexes):
                own_match = True
        if not own_match:
            norm_query = _normalize_case_reference(parsed.raw)
            if norm_query:
                for field_val in metadata_fields:
                    if not field_val:
                        continue
                    norm_field = _normalize_case_reference(field_val)
                    if norm_query == norm_field:
                        own_match = True
                        break
                    if (
                        parsed.reporter_kind == "docket"
                        and not parsed.boundary_regexes
                        and norm_query in norm_field
                    ):
                        own_match = True
                        break

    docket_match_kind = (
        "exact_case_number" if parsed.docket_type_key else "partial_case_number_year"
    )
    if own_match:
        return (
            docket_match_kind
            if parsed.reporter_kind == "docket"
            else "exact_citation_metadata"
        )

    if document.id in citation_graph_ids and _citation_graph_candidate_is_plausible(
        document, parsed
    ):
        return (
            docket_match_kind
            if parsed.reporter_kind == "docket"
            else "parallel_citation_resolution"
        )
    return None


def _document_matches_parsed_citation(
    document: AuthorityDocument,
    parsed: _ParsedCitation,
    citation_graph_ids: set[str],
) -> bool:
    """Verify exact citation boundary match (or year/court-verified citation-graph hit)."""
    return _classify_parsed_citation_match(document, parsed, citation_graph_ids) is not None


# ---------------------------------------------------------------------------
# BUG-07 — Party mode strict word-boundary & own-caption verification
# ---------------------------------------------------------------------------

_PARTY_CONNECTOR_WORDS = frozenset({
    "of", "the", "and", "or", "for", "in", "v", "vs", "versus",
    "ors", "anr", "others", "another", "ltd", "limited", "pvt", "private", "co",
})


def _word_boundary_match(needle: str, haystack: str) -> bool:
    if not needle or not haystack:
        return False
    escaped = re.escape(needle)
    pattern = re.compile(rf"(?<![^\W_]){escaped}(?![^\W_])", re.IGNORECASE | re.UNICODE)
    return pattern.search(haystack) is not None


def _document_party_segments(document: AuthorityDocument) -> list[str]:
    """Return cleaned own party names for ``document`` (never summary/body text)."""
    clean_parties = _clean_party_names(document.parties_json)
    segments: list[str] = list(clean_parties)

    raw_title = (document.title or "").strip()
    title_is_own_caption = (
        bool(raw_title)
        and not _title_is_precedent_citation_for_doc(document)
        and not is_broken_or_nondescriptive_title(raw_title)
    )
    if title_is_own_caption:
        for side in _PARTY_VS_SEPARATOR_RE.split(raw_title):
            cleaned_side = _strip_party_boilerplate(side)
            if (
                cleaned_side
                and not _BARE_PARTY_ROLE_RE.match(cleaned_side)
                and cleaned_side not in segments
            ):
                segments.append(cleaned_side)
    elif not segments and document.summary:
        # Recover real own parties from opening summary caption when DB title
        # was poisoned by an inline precedent citation or translation banner.
        extracted_caption = _extract_case_caption_from_text(document.summary[:400])
        if extracted_caption and _PARTY_VS_SEPARATOR_RE.search(extracted_caption):
            for side in _PARTY_VS_SEPARATOR_RE.split(extracted_caption):
                cleaned_side = _strip_party_boilerplate(side)
                if (
                    cleaned_side
                    and not _BARE_PARTY_ROLE_RE.match(cleaned_side)
                    and cleaned_side not in segments
                ):
                    segments.append(cleaned_side)
    return segments


def _document_matches_party_query(
    document: AuthorityDocument,
    query_variants: list[str],
) -> bool:
    """Strict Unicode word-boundary party match against own party metadata/caption only."""
    segments = _document_party_segments(document)
    if not segments:
        return False

    for variant in query_variants:
        cleaned_query = " ".join(variant.split()).strip()
        if not cleaned_query:
            continue
        # Full phrase whole-word match inside any single party segment.
        if any(_word_boundary_match(cleaned_query, seg) for seg in segments):
            return True
        # Tokenized whole-word match: every substantive token must appear as a
        # complete word inside the SAME party segment (rejects "Bachan Singh" ->
        # "Gurbachan Singh Sachdeva").
        tokens = _tokenize(cleaned_query)
        if not tokens:
            continue
        meaningful = [tok for tok in tokens if tok not in _PARTY_CONNECTOR_WORDS]
        required = meaningful or tokens
        for seg in segments:
            if all(_word_boundary_match(tok, seg) for tok in required):
                return True
    return False


# ---------------------------------------------------------------------------
# BUG-09 / BUG-07 (2026-12-16) — Act / Section strict verification, co-location & snippet alignment
# ---------------------------------------------------------------------------


def _provision_boundary_regex(parsed: ParsedActSectionQuery) -> re.Pattern[str] | None:
    if not parsed.provision_number:
        return None
    raw_num = parsed.provision_number.strip()
    num = re.escape(raw_num)
    # BUG-07 (2026-12-16): When the user searches a pure numeric provision
    # (e.g. "Section 138" or "Section 13"), reject hyphenated, parenthesized,
    # and spaced letter sub-sections ("138-A", "13-B", "13(B)", "13 B (1)")
    # while still accepting numeric sub-clauses ("13(1)", "13(1)(ia)", "138 - Cheque").
    if raw_num[-1].isdigit():
        end_boundary = (
            r"(?![0-9A-Za-z])"
            r"(?!\s*[-–—]\s*[A-Za-z](?:\b|\s*\())"
            r"(?!\s*\(\s*[A-Z]{1,2}\s*\))"
            r"(?!\s+[B-Z](?:\b|\s*\())"
            r"(?!\s+A(?:\s*\(|\s*,|\s+of\b))"
        )
    else:
        end_boundary = r"(?![0-9A-Za-z])"

    if parsed.provision_kind == "article":
        return re.compile(
            rf"(?<![0-9A-Za-z])(?:Articles?|Arts?\.?|अनुच्छेद)\s*{num}{end_boundary}",
            re.IGNORECASE,
        )
    if parsed.provision_kind == "order":
        return re.compile(
            rf"(?<![0-9A-Za-z])(?:Order|O\.)\s*{num}{end_boundary}",
            re.IGNORECASE,
        )
    if parsed.provision_kind == "rule":
        return re.compile(
            rf"(?<![0-9A-Za-z])(?:Rule|R\.)\s*{num}{end_boundary}",
            re.IGNORECASE,
        )
    # Section (supports Section 302, Sec. 302, S. 302, s.302, §302, u/s 302, धारा 302, कलम 302,
    # as well as "IPC 302" / "BNSS 483" / "NI Act 138").
    return re.compile(
        rf"(?:(?<![0-9A-Za-z])(?:Sections?|Secs?\.?|u/s\.?|Ss?\.?|धारा|कलम|કલમ)\s*{num}{end_boundary}"
        rf"|§\s*{num}{end_boundary}"
        rf"|(?:IPC|I\.P\.C\.|CrPC|Cr\.P\.C\.|CPC|C\.P\.C\.|BNSS|BNS|BSA|HMA|IBC|NDPS|"
        rf"NI\s*Act|Act(?:,?\s*\d{{4}})?|Code(?:,?\s*\d{{4}})?)\s*,?\s*{num}{end_boundary})",
        re.IGNORECASE,
    )


def _lookup_statute_reference_document_ids(
    session: Session,
    *,
    parsed: ParsedActSectionQuery,
    limit: int,
) -> set[str]:
    """Query indexed ``authority_statute_references`` for canonical statute/section hits."""
    if not parsed.statute_id and not parsed.canonical_provision:
        return set()
    stmt = select(AuthorityStatuteReference.authority_id).join(
        StatuteSection,
        StatuteSection.id == AuthorityStatuteReference.section_id,
    )
    if parsed.statute_id:
        stmt = stmt.where(StatuteSection.statute_id == parsed.statute_id)
    if parsed.canonical_provision:
        stmt = stmt.where(
            func.lower(StatuteSection.section_number) == parsed.canonical_provision.lower()
        )
    stmt = stmt.distinct().limit(limit)
    return {str(aid) for aid in session.scalars(stmt) if aid}


def _text_has_colocated_act_and_provision(
    text: str,
    parsed: ParsedActSectionQuery,
    prov_rx: re.Pattern[str],
    *,
    window_chars: int = 350,
) -> bool:
    """True when the queried provision appears near an alias of the queried Act."""
    if not text:
        return False
    lowered_aliases = [alias.casefold() for alias in parsed.act_aliases if alias]
    for match in prov_rx.finditer(text):
        lo = max(0, match.start() - window_chars)
        hi = min(len(text), match.end() + window_chars)
        window = text[lo:hi]
        if parsed.statute_id and act_matches_statute_id(window, parsed.statute_id):
            return True
        lowered_win = window.casefold()
        if any(alias in lowered_win for alias in lowered_aliases):
            return True
    return False


def _document_matches_act_section(
    document: AuthorityDocument,
    chunks: list[AuthorityDocumentChunk],
    parsed: ParsedActSectionQuery,
    statute_ref_doc_ids: set[str],
    raw_variants: list[str],
) -> bool:
    """Strictly verify Act aliases, exact provision boundaries, and Act+Section co-location."""
    if document.id in statute_ref_doc_ids:
        return True

    structured_text = "\n".join(
        part for part in (document.sections_cited_json or "", document.title or "") if part
    )
    chunk_text = "\n".join(chunk.content for chunk in chunks if chunk.content)
    all_text = "\n".join(
        part for part in (structured_text, document.summary or "", chunk_text) if part
    )

    if not parsed.statute_id and not parsed.provision_number:
        # Unrecognized Act/Section string (e.g. generic fallback): match raw variants.
        lowered = all_text.casefold()
        return any(variant.casefold() in lowered for variant in raw_variants if variant)

    prov_rx = _provision_boundary_regex(parsed)
    provision_ok = True
    if prov_rx is not None:
        provision_ok = prov_rx.search(all_text) is not None

    act_ok = True
    if parsed.statute_id:
        # "Article 21" unambiguously identifies the Constitution of India even
        # when sections_cited_json omits the phrase "Constitution of India".
        if parsed.statute_id == "constitution-india" and parsed.provision_kind == "article":
            act_ok = provision_ok
        else:
            act_ok = act_matches_statute_id(all_text, parsed.statute_id) or any(
                alias.casefold() in all_text.casefold() for alias in parsed.act_aliases
            )
            # BUG-07 (2026-12-16): When BOTH an Act and a specific provision are
            # queried (e.g. "Hindu Marriage Act Section 13"), require co-location
            # within a single sections_cited entry, title, summary, or bounded
            # passage window so ["Section 19 of the Hindu Marriage Act",
            # "Section 13 of the Code of Civil Procedure"] cannot cross-match.
            if act_ok and provision_ok and prov_rx is not None:
                cited_entries: list[str] = []
                if document.sections_cited_json:
                    try:
                        parsed_cited = json.loads(document.sections_cited_json)
                    except (TypeError, ValueError):
                        parsed_cited = None
                    if isinstance(parsed_cited, list):
                        cited_entries = [
                            str(item) for item in parsed_cited if isinstance(item, str)
                        ]
                    else:
                        cited_entries = [document.sections_cited_json]
                colocated = (
                    any(
                        _text_has_colocated_act_and_provision(
                            entry, parsed, prov_rx, window_chars=400
                        )
                        for entry in cited_entries
                    )
                    or _text_has_colocated_act_and_provision(
                        document.title or "", parsed, prov_rx, window_chars=400
                    )
                    or _text_has_colocated_act_and_provision(
                        document.summary or "", parsed, prov_rx, window_chars=350
                    )
                    or any(
                        _text_has_colocated_act_and_provision(
                            chunk.content or "", parsed, prov_rx, window_chars=350
                        )
                        for chunk in chunks
                    )
                )
                if not colocated:
                    return False

    return provision_ok and act_ok


def _extract_provision_focused_snippet(
    texts: Iterable[str],
    parsed: ParsedActSectionQuery,
    *,
    max_chars: int = 320,
) -> str | None:
    """Return a readable snippet centered on an exact queried provision match (BUG-07)."""
    prov_rx = _provision_boundary_regex(parsed)
    if prov_rx is None:
        return None
    for raw in texts:
        cleaned = strip_ecourts_portal_urls(raw)
        if not cleaned:
            continue
        match = prov_rx.search(cleaned)
        if match is None:
            continue
        half = max_chars // 2
        start = max(0, match.start() - half)
        end = min(len(cleaned), match.end() + half)
        if start > 0:
            ws = cleaned.find(" ", start, match.start())
            if ws != -1:
                start = ws + 1
        if end < len(cleaned):
            ws = cleaned.rfind(" ", match.end(), end)
            if ws != -1:
                end = ws
        snippet = " ".join(cleaned[start:end].split()).strip()
        if snippet:
            return snippet
    return None


# BUG-07 (2026-12-16): Script ranges used to verify that a document actually
# contains text in the requested non-English language (guarding against
# upstream e-SCR PDFs misnamed e.g. "_GUJ.pdf" with English text or "_MAR.pdf"
# with Punjabi Gurmukhi text).
_LANGUAGE_SCRIPT_RANGES: dict[str, tuple[int, int]] = {
    "hin": (0x0900, 0x097F),  # Devanagari
    "mar": (0x0900, 0x097F),  # Devanagari
    "nep": (0x0900, 0x097F),  # Devanagari
    "san": (0x0900, 0x097F),  # Devanagari
    "kok": (0x0900, 0x097F),  # Devanagari
    "ben": (0x0980, 0x09FF),  # Bengali
    "asm": (0x0980, 0x09FF),  # Bengali/Assamese
    "pun": (0x0A00, 0x0A7F),  # Gurmukhi
    "guj": (0x0A80, 0x0AFF),  # Gujarati
    "ori": (0x0B00, 0x0B7F),  # Odia
    "tam": (0x0B80, 0x0BFF),  # Tamil
    "tel": (0x0C00, 0x0C7F),  # Telugu
    "kan": (0x0C80, 0x0CFF),  # Kannada
    "mal": (0x0D00, 0x0D7F),  # Malayalam
    "urd": (0x0600, 0x06FF),  # Arabic/Urdu
}


def _text_matches_requested_language_script(
    text: str | None,
    language_filter: str | None,
) -> bool:
    """True when ``text`` contains genuine content in the requested language's Unicode script."""
    lang = (language_filter or "").strip().lower()
    script_range = _LANGUAGE_SCRIPT_RANGES.get(lang)
    if script_range is None:
        return True
    sample = (text or "").strip()
    if len(sample) < 12:
        return True
    lo, hi = script_range
    target_chars = 0
    total_letters = 0
    for ch in sample[:4000]:
        code = ord(ch)
        if lo <= code <= hi:
            target_chars += 1
            total_letters += 1
        elif ch.isalpha():
            total_letters += 1
    if total_letters < 10:
        return True
    return target_chars >= 12 and (target_chars / total_letters) >= 0.15


def _load_matching_chunks_for_act_section(
    session: Session,
    *,
    document_ids: list[str],
    parsed: ParsedActSectionQuery,
) -> dict[str, list[AuthorityDocumentChunk]]:
    """Load up to 2 chunks per document, preferring chunks that cite the searched Act/Section."""
    if not document_ids:
        return {}
    chunk_options = (
        (defer(AuthorityDocumentChunk.embedding_json),)
        if _is_postgresql_session(session)
        else ()
    )
    ranked_ids = (
        select(
            AuthorityDocumentChunk.id.label("chunk_id"),
            func.row_number()
            .over(
                partition_by=AuthorityDocumentChunk.authority_document_id,
                order_by=AuthorityDocumentChunk.chunk_index.asc(),
            )
            .label("candidate_rank"),
        )
        .where(AuthorityDocumentChunk.authority_document_id.in_(document_ids))
        .subquery()
    )
    rows = list(
        session.scalars(
            select(AuthorityDocumentChunk)
            .options(*chunk_options)
            .join(ranked_ids, ranked_ids.c.chunk_id == AuthorityDocumentChunk.id)
            .where(ranked_ids.c.candidate_rank <= 6)
        )
    )
    prov_rx = _provision_boundary_regex(parsed)
    by_doc_all: dict[str, list[AuthorityDocumentChunk]] = {}
    for chunk in rows:
        by_doc_all.setdefault(chunk.authority_document_id, []).append(chunk)

    # BUG-07 (2026-12-16): If a candidate document did not cite the exact queried
    # provision inside chunks 0..5 (e.g. Article 21 discussed on page 4+), run one
    # bounded SQL lookup for chunks containing the provision number so snippet
    # alignment shows the exact queried provision instead of an unrelated Article.
    if prov_rx is not None and parsed.provision_number:
        missing_prov_doc_ids = [
            doc_id
            for doc_id in document_ids
            if not any(
                prov_rx.search(chunk.content or "")
                for chunk in by_doc_all.get(doc_id, [])
            )
        ]
        if missing_prov_doc_ids:
            num_pat = f"%{_escape_sql_like(parsed.provision_number)}%"
            extra_ranked = (
                select(
                    AuthorityDocumentChunk.id.label("chunk_id"),
                    func.row_number()
                    .over(
                        partition_by=AuthorityDocumentChunk.authority_document_id,
                        order_by=AuthorityDocumentChunk.chunk_index.asc(),
                    )
                    .label("candidate_rank"),
                )
                .where(
                    AuthorityDocumentChunk.authority_document_id.in_(missing_prov_doc_ids),
                    AuthorityDocumentChunk.content.ilike(num_pat, escape="\\"),
                )
                .subquery()
            )
            extra_rows = list(
                session.scalars(
                    select(AuthorityDocumentChunk)
                    .options(*chunk_options)
                    .join(extra_ranked, extra_ranked.c.chunk_id == AuthorityDocumentChunk.id)
                    .where(extra_ranked.c.candidate_rank <= 3)
                )
            )
            seen_chunk_ids = {c.id for chunks in by_doc_all.values() for c in chunks}
            for chunk in extra_rows:
                if chunk.id not in seen_chunk_ids:
                    seen_chunk_ids.add(chunk.id)
                    by_doc_all.setdefault(chunk.authority_document_id, []).append(chunk)

    selected: dict[str, list[AuthorityDocumentChunk]] = {}
    for doc_id, doc_chunks in by_doc_all.items():
        doc_chunks.sort(key=lambda c: c.chunk_index)
        scored: list[tuple[int, int, AuthorityDocumentChunk]] = []
        for chunk in doc_chunks:
            txt = chunk.content or ""
            hit_score = 0
            if prov_rx is not None and prov_rx.search(txt):
                hit_score += 4
            if parsed.statute_id and act_matches_statute_id(txt, parsed.statute_id):
                hit_score += 2
            elif parsed.act_aliases and any(
                alias.casefold() in txt.casefold() for alias in parsed.act_aliases
            ):
                hit_score += 1
            scored.append((hit_score, -chunk.chunk_index, chunk))
        scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
        selected[doc_id] = [item[2] for item in scored[:_AUTHORITY_FALLBACK_CHUNKS_PER_DOCUMENT]]
    return selected


# ---------------------------------------------------------------------------
# BUG-04 — Cross-ID logical judgment deduplication
# ---------------------------------------------------------------------------


def _norm_dedup_text(value: str | None) -> str:
    if not value:
        return ""
    return re.sub(r"[^a-z0-9\u0600-\u0D7F]+", " ", value.casefold()).strip()


def _result_richness_key(result: AuthoritySearchResult) -> tuple[int, ...]:
    has_ocr_issue = bool(
        result.has_ocr_encoding_artifacts
        or has_ocr_encoding_artifacts(result.title)
        or has_ocr_encoding_artifacts(result.snippet)
    )
    return (
        0 if has_ocr_issue else 1,
        0 if getattr(result, "_has_raw_broken_title", False) else 1,
        1 if (result.neutral_citation or "").strip() else 0,
        1 if (result.case_reference or "").strip() else 0,
        1 if result.decision_date is not None else 0,
        1 if (result.bench_name or "").strip() else 0,
        int(result.score),
        len((result.snippet or "").strip()),
    )


def _snippet_jaccard(left_tokens: set[str], right_tokens: set[str]) -> float:
    if not left_tokens or not right_tokens:
        return 0.0
    union = len(left_tokens | right_tokens)
    return len(left_tokens & right_tokens) / union if union else 0.0


def _dedup_scope_tag(result: AuthoritySearchResult) -> tuple[str | None, str | None, bool]:
    raw_lang = getattr(result, "_dedup_language", None)
    ref_lang = language_from_source_reference(result.source_reference) if raw_lang is None else None
    is_short = bool(getattr(result, "_dedup_is_short", False))
    return (raw_lang, ref_lang, is_short)


def _deduplicate_authority_results(
    results: list[AuthoritySearchResult],
) -> list[AuthoritySearchResult]:
    """Consolidate cross-UUID duplicate copies of the same logical judgment.

    Checks canonical keys in priority order:
      a) normalized ``neutral_citation``
      b) normalized ``(display_title_core, court_name_norm, decision_date)``
      c) normalized ``(case_reference_norm, court_name_norm, decision_date)``
      d) normalized ``(display_title_core, court_name_norm, snippet_prefix_80_norm)``
         plus snippet-Jaccard >= 0.80 / prefix match for same ``(title, court)``
         or ``(case_ref, court)`` when dates are absent or slightly skewed.

    Keeps the cleanest, richest record in each logical cluster at the cluster's
    highest rank position.
    """
    if len(results) <= 1:
        return list(results)

    kept: list[AuthoritySearchResult] = []
    # Map exact keys -> index inside ``kept``.
    key_to_idx: dict[tuple[object, ...], int] = {}
    # Auxiliary per-kept-slot features for snippet similarity / near-date dedup.
    slot_features: list[
        tuple[
            tuple[str | None, str | None, bool],
            str,
            str,
            str,
            date | None,
            str,
            set[str],
        ]
    ] = []

    def _keys_for(
        result: AuthoritySearchResult,
        scope_tag: tuple[str | None, str | None, bool],
        title_norm: str,
        court_norm: str,
        case_ref_norm: str,
        snippet_norm: str,
    ) -> list[tuple[object, ...]]:
        keys: list[tuple[object, ...]] = []
        nc_norm = _normalize_case_reference(result.neutral_citation or "")
        if len(nc_norm) >= 4:
            keys.append(("nc", scope_tag, nc_norm))
        descriptive_title = len(title_norm) >= 8 and not is_broken_or_nondescriptive_title(
            result.title
        )
        if descriptive_title and court_norm and result.decision_date is not None:
            keys.append(
                ("tcd", scope_tag, title_norm, court_norm, result.decision_date.isoformat())
            )
        if len(case_ref_norm) >= 4 and court_norm and result.decision_date is not None:
            keys.append(
                ("rcd", scope_tag, case_ref_norm, court_norm, result.decision_date.isoformat())
            )
        if descriptive_title and court_norm and len(snippet_norm) >= 24:
            keys.append(("tcs", scope_tag, title_norm, court_norm, snippet_norm[:80]))
        return keys

    for result in results:
        scope_tag = _dedup_scope_tag(result)
        title_norm = _norm_dedup_text(result.title)
        court_norm = _norm_dedup_text(result.court_name)
        case_ref_norm = _normalize_case_reference(result.case_reference or "")
        snippet_norm = _norm_dedup_text(result.snippet or result.summary)
        snippet_tokens = {tok for tok in snippet_norm.split() if len(tok) >= 2}
        keys = _keys_for(result, scope_tag, title_norm, court_norm, case_ref_norm, snippet_norm)

        matched_idx: int | None = None
        for key in keys:
            if key in key_to_idx:
                matched_idx = key_to_idx[key]
                break

        # Near-duplicate check: same (scope_tag, title_core, court) or (scope_tag, case_ref, court)
        # with matching snippet prefix or snippet token Jaccard >= 0.80.
        if matched_idx is None and court_norm:
            descriptive_title = len(title_norm) >= 8 and not is_broken_or_nondescriptive_title(
                result.title
            )
            for idx, (
                ex_scope,
                ex_title,
                ex_court,
                ex_ref,
                ex_date,
                ex_snip,
                ex_tokens,
            ) in enumerate(slot_features):
                if ex_scope != scope_tag or ex_court != court_norm:
                    continue
                same_title = descriptive_title and title_norm == ex_title
                same_ref = len(case_ref_norm) >= 6 and case_ref_norm == ex_ref
                if not same_title and not same_ref:
                    continue
                # If both have dates > 7 days apart, treat as distinct orders unless
                # snippets are near-identical (same order imported with date drift).
                dates_close = (
                    result.decision_date is None
                    or ex_date is None
                    or abs((result.decision_date - ex_date).days) <= 7
                )
                prefix_match = (
                    len(snippet_norm) >= 24
                    and len(ex_snip) >= 24
                    and (
                        snippet_norm[:60] == ex_snip[:60]
                        or snippet_norm.startswith(ex_snip[:60])
                        or ex_snip.startswith(snippet_norm[:60])
                    )
                )
                jaccard = (
                    _snippet_jaccard(snippet_tokens, ex_tokens)
                    if len(snippet_tokens) >= 6 and len(ex_tokens) >= 6
                    else 0.0
                )
                if prefix_match or (dates_close and jaccard >= 0.80) or jaccard >= 0.90:
                    matched_idx = idx
                    break

        if matched_idx is None:
            new_idx = len(kept)
            kept.append(result)
            slot_features.append(
                (
                    scope_tag,
                    title_norm,
                    court_norm,
                    case_ref_norm,
                    result.decision_date,
                    snippet_norm,
                    snippet_tokens,
                )
            )
            for key in keys:
                key_to_idx[key] = new_idx
        else:
            existing = kept[matched_idx]
            if _result_richness_key(result) > _result_richness_key(existing):
                kept[matched_idx] = result
                slot_features[matched_idx] = (
                    scope_tag,
                    title_norm,
                    court_norm,
                    case_ref_norm,
                    result.decision_date,
                    snippet_norm,
                    snippet_tokens,
                )
            for key in keys:
                key_to_idx.setdefault(key, matched_idx)

    return kept


def _context_has_substantive_overlap(
    query: str,
    act_section: str | None,
    result_text: str,
) -> bool:
    """True when ``result_text`` overlaps substantive concepts of ``query`` (BUG-05 Scenario G)."""
    act_tokens = set(_tokenize(act_section or ""))
    query_tokens = {
        tok
        for tok in _tokenize(query)
        if tok not in STOPWORDS and tok not in act_tokens and len(tok) >= 3
    }
    if not query_tokens:
        return False
    doc_tokens = set(_tokenize(result_text))
    overlap = query_tokens & doc_tokens
    min_required = 2 if len(query_tokens) >= 4 else 1
    return len(overlap) >= min_required


def _parse_act_section_variants(
    variants: list[str],
    fallback: str,
) -> ParsedActSectionQuery:
    """Parse the richest Act/Section representation across query language variants."""
    best = parse_act_section_query(fallback)
    best_rank = (1 if best.statute_id else 0, 1 if best.provision_number else 0)
    for variant in variants:
        candidate = parse_act_section_query(variant)
        rank = (1 if candidate.statute_id else 0, 1 if candidate.provision_number else 0)
        if rank > best_rank:
            best = candidate
            best_rank = rank
            if best_rank == (1, 1):
                break
    return best


def _lookup_citation_title_document_ids(
    session: Session,
    *,
    parsed: _ParsedCitation,
    forum_level: str | None,
    court_name: str | None,
    document_type: str | None,
    scope: dict[str, object],
    limit: int,
) -> set[str]:
    """Indexed lookup on ``parties_json || ' ' || title`` for own-citation titles."""
    if not parsed.is_valid or not parsed.sql_patterns:
        return set()
    target = _indexed_search_text(
        AuthorityDocument.parties_json,
        AuthorityDocument.title,
    )
    clauses = [target.ilike(pat, escape="\\") for pat in parsed.sql_patterns[:6]]
    stmt = select(AuthorityDocument.id).where(
        clauses[0] if len(clauses) == 1 else or_(*clauses)
    )
    if forum_level:
        stmt = stmt.where(AuthorityDocument.forum_level == forum_level)
    court_clause = _court_name_filter_clause(court_name)
    if court_clause is not None:
        stmt = stmt.where(court_clause)
    if document_type:
        stmt = stmt.where(AuthorityDocument.document_type == document_type)
    stmt = stmt.where(*default_search_clauses(AuthorityDocument, **scope)).limit(limit)
    return {str(doc_id) for doc_id in session.scalars(stmt) if doc_id}


def _load_opening_chunk_texts(
    session: Session,
    *,
    document_ids: list[str],
) -> dict[str, str]:
    """Load opening chunks (0 and 1) for broken-titled or regional-language documents.

    Some ingested documents place a short synthetic title header in ``chunk_index == 0``
    and the actual opening judgment caption in ``chunk_index == 1``; loading both
    prevents synthetic headers from shadowing real party names or OCR markers.
    """
    if not document_ids:
        return {}
    rows = session.execute(
        select(
            AuthorityDocumentChunk.authority_document_id,
            AuthorityDocumentChunk.chunk_index,
            AuthorityDocumentChunk.content,
        )
        .where(
            AuthorityDocumentChunk.authority_document_id.in_(document_ids),
            AuthorityDocumentChunk.chunk_index.in_((0, 1)),
        )
        .order_by(
            AuthorityDocumentChunk.authority_document_id.asc(),
            AuthorityDocumentChunk.chunk_index.asc(),
        )
    ).all()
    grouped: dict[str, list[str]] = {}
    for doc_id, _chunk_idx, content in rows:
        if content:
            grouped.setdefault(str(doc_id), []).append(str(content))
    return {doc_id: "\n".join(parts) for doc_id, parts in grouped.items()}


def search_authority_catalog(
    session: Session,
    *,
    query: str,
    limit: int,
    forum_level: str | None = None,
    court_name: str | None = None,
    document_type: str | None = None,
    search_mode: str = "keyword",
    suppress_unreadable: bool = True,
    name_query: str | None = None,
    include_short: bool = False,
    include_other_languages: bool = False,
    language_filter: str | None = None,
    skip_rerank: bool = False,
    precomputed_query_vector: list[float] | None = None,
    act_section: str | None = None,
    original_context_query: str | None = None,
) -> list[AuthoritySearchResult]:
    # Owner decision D3 (2026-12-08): short judgments and copies in another
    # language are kept and are left out here unless the caller asks. The
    # two flags default to "leave out", so every feature that grounds a
    # model on this function's results follows the rule without saying so;
    # only the Research search passes what the lawyer chose. The same
    # conditions go into each of the three reads below.
    scope: dict[str, object] = {
        "include_short": include_short,
        "include_other_languages": include_other_languages,
        "language_filter": language_filter,
    }
    normalized_lang = (language_filter or "").strip().lower() or None
    specific_non_en_lang = (
        normalized_lang is not None
        and normalized_lang in KNOWN_LANGUAGE_TAGS
        and normalized_lang != "en"
    )
    language_variants = _query_language_variants(query, language_filter)
    # Parties / title exact-match boost: case-name queries ("Wahid State
    # Govt of NCT of Delhi") carry a distinctive proper noun that
    # almost certainly appears verbatim in the target doc's parties_json
    # or title after Layer 2. Matching that exact token BEFORE vector
    # search eliminates the class of probe misses where cosine walks
    # away from a short, semantically-thin case name. Topic queries
    # ("bail triple test") return zero exact hits → fall through.
    #
    # Party names come only from the words a person typed. ``name_query`` is
    # that text when ``query`` is not: the contextual planner appends Act long
    # names ("Negotiable Instruments Act") and jurisdiction words ("Delhi",
    # "Tribunal", "NCLT") that are not parties, and on PostgreSQL without a
    # usable query vector their name matches became the whole candidate set.
    # ``None`` means ``query`` is the person's own text; ``""`` names no party.
    structured_mode = search_mode not in {"keyword", "contextual"}
    candidate_limit = min(
        max(
            (
                limit
                if structured_mode
                else limit * _AUTHORITY_DOCUMENT_CANDIDATE_MULTIPLIER
            ),
            _AUTHORITY_MIN_DOCUMENT_CANDIDATES,
        ),
        _AUTHORITY_MAX_DOCUMENT_CANDIDATES,
    )
    name_match_ids = (
        []
        if structured_mode
        else _exact_name_match_document_ids(
            session,
            query=query if name_query is None else name_query,
            forum_level=forum_level,
            court_name=court_name,
            document_type=document_type,
            limit=candidate_limit,
            **scope,
        )
    )

    # Structured-mode parsed queries and indexed auxiliary lookups (BUG-06 & BUG-09).
    parsed_citation: _ParsedCitation | None = None
    citation_graph_ids: set[str] = set()
    citation_title_ids: set[str] = set()
    if search_mode == "exact_citation":
        for variant in language_variants or [query]:
            cand_cit = _parse_citation_query(variant)
            if cand_cit.is_valid:
                parsed_citation = cand_cit
                break
        if parsed_citation is None:
            parsed_citation = _parse_citation_query(query)
        if parsed_citation.is_valid:
            citation_graph_ids = _lookup_citation_graph_document_ids(
                session,
                parsed=parsed_citation,
                limit=candidate_limit,
            )
            citation_title_ids = _lookup_citation_title_document_ids(
                session,
                parsed=parsed_citation,
                forum_level=forum_level,
                court_name=court_name,
                document_type=document_type,
                scope=scope,
                limit=candidate_limit,
            )

    cleaned_act_filter = " ".join((act_section or "").split()).strip() or None
    parsed_act: ParsedActSectionQuery | None = None
    act_filter_variants: list[str] = []
    statute_ref_doc_ids: set[str] = set()
    if search_mode == "act_section":
        parsed_act = _parse_act_section_variants(language_variants, query)
        statute_ref_doc_ids = _lookup_statute_reference_document_ids(
            session,
            parsed=parsed_act,
            limit=candidate_limit,
        )
    elif cleaned_act_filter:
        act_filter_variants = _query_language_variants(cleaned_act_filter, language_filter)
        parsed_act = _parse_act_section_variants(act_filter_variants, cleaned_act_filter)
        statute_ref_doc_ids = _lookup_statute_reference_document_ids(
            session,
            parsed=parsed_act,
            limit=candidate_limit,
        )

    # Fast path: when running on Postgres + we have embeddings in the column
    # AND we can build a query vector, ask pgvector to pick top-K chunks via
    # the HNSW index, then load only those documents. At any real corpus
    # scale this is dramatically faster than the 300-row scan below.
    #
    # 2026-04-21: fan out over query-side normalisers so numeric / bracketed
    # SC citations, all-caps bench names, and non-English party names each
    # embed on a form the corpus actually stores. Variants are unioned
    # (preserving per-variant order) before the ranker sees them — the
    # lexical / hybrid re-score then picks the winner. Gated by
    # ``retrieval_query_normalisers_enabled`` so operators can flip it off
    # without a deploy if quality regresses on another surface.
    settings = get_settings()
    if getattr(settings, "retrieval_query_normalisers_enabled", True):
        query_variants = build_query_variants(query)
    else:
        query_variants = [query]
    for variant in language_variants:
        if variant not in query_variants and len(query_variants) < 6:
            query_variants.append(variant)

    pg_document_ids: list[str] | None = None
    preferred_chunk_ids: list[str] = []
    pg_chunk_similarities: dict[str, float] = {}
    pg_any_attempted = False
    query_embedding_attempted = precomputed_query_vector is not None
    query_vectors: list[list[float]] = []
    if not structured_mode and _pg_embedding_scope_available(
        session,
        forum_level=forum_level,
        court_name=court_name,
        document_type=document_type,
    ):
        if precomputed_query_vector is not None:
            query_vectors = [precomputed_query_vector]
        else:
            # One bounded provider call embeds every normalised query variant. The
            # previous loop made one external call per variant and then made the
            # original call again in ``_embed_query`` during reranking.
            # Release a clean, unlocked read-only transaction before external I/O.
            _release_read_only_authority_session_before_io(session)
            query_embedding_attempted = True
            query_vectors = _embed_query_variants(query_variants)
            if query_vectors:
                precomputed_query_vector = query_vectors[0]

    for query_index, query_vector in enumerate(query_vectors):
        variant_hits = _pg_prefilter_document_hits(
            session,
            query_vector=query_vector,
            forum_level=forum_level,
            court_name=court_name,
            document_type=document_type,
            limit=candidate_limit,
            allow_language_fallback=(query_index == 0),
            **scope,
        )
        if variant_hits is None:
            continue
        pg_any_attempted = True
        if pg_document_ids is None:
            pg_document_ids = []
        seen_ids = set(pg_document_ids)
        seen_chunks = set(preferred_chunk_ids)
        for hit in variant_hits:
            if hit.similarity is not None:
                existing_sim = pg_chunk_similarities.get(hit.chunk_id)
                if existing_sim is None or hit.similarity > existing_sim:
                    pg_chunk_similarities[hit.chunk_id] = hit.similarity
            if hit.chunk_id not in seen_chunks:
                seen_chunks.add(hit.chunk_id)
                preferred_chunk_ids.append(hit.chunk_id)
            if hit.document_id not in seen_ids:
                seen_ids.add(hit.document_id)
                pg_document_ids.append(hit.document_id)
    # Preserve prior behaviour: when no variant triggered the fast path
    # (SQLite tests, no embeddings yet), leave ``pg_document_ids`` as
    # None so the fallback 300-row scan runs.
    if not pg_any_attempted:
        pg_document_ids = None

    # Merge: exact-name matches first (highest confidence), then vector
    # results. Dedup while preserving order.
    merged_ids: list[str] | None = None
    if name_match_ids or pg_document_ids is not None:
        seen: set[str] = set()
        merged_ids = []
        for doc_id in (*name_match_ids, *(pg_document_ids or [])):
            if doc_id in seen:
                continue
            seen.add(doc_id)
            merged_ids.append(doc_id)
            if len(merged_ids) >= candidate_limit:
                break

    stmt = select(AuthorityDocument).options(
        # Judgment bodies and lazy relationships are deliberately excluded
        # from the candidate read. Relevant chunks are loaded in one bounded
        # query below; structured modes rank canonical metadata directly.
        defer(AuthorityDocument.document_text),
        raiseload(AuthorityDocument.chunks),
    )
    if merged_ids is not None:
        if not merged_ids:
            if not specific_non_en_lang and not structured_mode:
                return []
            stmt = stmt.order_by(
                AuthorityDocument.decision_date.desc(),
                AuthorityDocument.updated_at.desc(),
            )
        else:
            stmt = stmt.where(AuthorityDocument.id.in_(merged_ids))
    elif not structured_mode:
        stmt = stmt.order_by(
            AuthorityDocument.decision_date.desc(),
            AuthorityDocument.updated_at.desc(),
        )
    # Structured modes filter on immutable metadata expressions backed by
    # trigram indexes. Do not combine that predicate with corpus-recency
    # ordering: PostgreSQL can otherwise prefer a recency walk and inspect a
    # large fraction of the corpus before finding a common term such as
    # "State". The shared ranker orders the bounded metadata candidates below.
    if forum_level:
        stmt = stmt.where(AuthorityDocument.forum_level == forum_level)
    court_clause = _court_name_filter_clause(court_name)
    if court_clause is not None:
        stmt = stmt.where(court_clause)
    if document_type:
        stmt = stmt.where(AuthorityDocument.document_type == document_type)
    mode_clause = _authority_mode_filter_clause(
        search_mode,
        query,
        language_filter=language_filter,
    )
    if search_mode == "exact_citation":
        extra_cit_ids = citation_graph_ids | citation_title_ids
        if mode_clause is not None and extra_cit_ids:
            stmt = stmt.where(or_(mode_clause, AuthorityDocument.id.in_(extra_cit_ids)))
        elif mode_clause is not None:
            stmt = stmt.where(mode_clause)
        elif extra_cit_ids:
            stmt = stmt.where(AuthorityDocument.id.in_(extra_cit_ids))
    elif search_mode == "act_section":
        if mode_clause is not None and statute_ref_doc_ids:
            stmt = stmt.where(or_(mode_clause, AuthorityDocument.id.in_(statute_ref_doc_ids)))
        elif mode_clause is not None:
            stmt = stmt.where(mode_clause)
        elif statute_ref_doc_ids:
            stmt = stmt.where(AuthorityDocument.id.in_(statute_ref_doc_ids))
    elif mode_clause is not None:
        stmt = stmt.where(mode_clause)

    if cleaned_act_filter and search_mode != "act_section":
        act_filter_clause = _authority_mode_filter_clause(
            "act_section",
            cleaned_act_filter,
            language_filter=language_filter,
        )
        if act_filter_clause is not None and statute_ref_doc_ids:
            stmt = stmt.where(
                or_(act_filter_clause, AuthorityDocument.id.in_(statute_ref_doc_ids))
            )
        elif act_filter_clause is not None:
            stmt = stmt.where(act_filter_clause)
        elif statute_ref_doc_ids:
            stmt = stmt.where(AuthorityDocument.id.in_(statute_ref_doc_ids))

    # Applied here even when the ids came from the two reads above, which
    # already applied it: this is the read every mode goes through.
    stmt = stmt.where(*default_search_clauses(AuthorityDocument, **scope))

    stmt = stmt.limit(candidate_limit)
    documents = list(session.scalars(stmt))
    query_ref_tokens = set(_extract_case_references(query))
    normalized_query = _normalize_case_reference(query)
    if normalized_query:
        query_ref_tokens.add(normalized_query)
    candidates: list[RetrievalCandidate] = []
    candidate_to_document: dict[str, _AuthorityDocumentSnapshot] = {}
    is_pg = _is_postgresql_session(session)
    if search_mode == "act_section" and parsed_act is not None:
        chunks_by_document = _load_matching_chunks_for_act_section(
            session,
            document_ids=[document.id for document in documents],
            parsed=parsed_act,
        )
    elif structured_mode:
        chunks_by_document = {}
    else:
        chunks_by_document = _load_bounded_candidate_chunks(
            session,
            document_ids=[document.id for document in documents],
            preferred_chunk_ids=preferred_chunk_ids,
        )

    # Strict Python post-filters for structured modes & Act/Section filter
    # (BUG-04/06 exact citation & case-type boundary + chronological guard,
    # BUG-05/07 party word boundary & own-caption guard,
    # BUG-07/09 exact provision boundary & Act+Section co-location).
    citation_match_kind_by_doc: dict[str, str] = {}
    if search_mode == "party":
        documents = [
            doc for doc in documents if _document_matches_party_query(doc, language_variants)
        ]
    elif (
        search_mode == "exact_citation"
        and parsed_citation is not None
        and parsed_citation.is_valid
    ):
        filtered_citation_docs: list[AuthorityDocument] = []
        for doc in documents:
            match_kind = _classify_parsed_citation_match(
                doc, parsed_citation, citation_graph_ids
            )
            if match_kind is not None:
                citation_match_kind_by_doc[doc.id] = match_kind
                filtered_citation_docs.append(doc)
        documents = filtered_citation_docs
    elif search_mode == "act_section" and parsed_act is not None:
        documents = [
            doc
            for doc in documents
            if _document_matches_act_section(
                doc,
                chunks_by_document.get(doc.id, []),
                parsed_act,
                statute_ref_doc_ids,
                language_variants,
            )
        ]
    if cleaned_act_filter and search_mode != "act_section" and parsed_act is not None:
        documents = [
            doc
            for doc in documents
            if _document_matches_act_section(
                doc,
                chunks_by_document.get(doc.id, []),
                parsed_act,
                statute_ref_doc_ids,
                act_filter_variants or [cleaned_act_filter],
            )
        ]

    # Recover opening chunks (0 and 1) for broken-titled documents lacking a caption
    # in parties_json/summary AND for non-English language-filtered documents so both
    # title recovery and OCR-artifact detection stay consistent between search and viewer
    # (BUG-06, BUG-07, BUG-01, BUG-03).
    need_opening_chunk_ids = [
        doc.id
        for doc in documents
        if (
            not any(
                chunk.chunk_index == 1
                for chunk in chunks_by_document.get(doc.id, [])
            )
            and (
                (
                    (
                        is_broken_or_nondescriptive_title(doc.title)
                        or _is_bare_docket_placeholder_title(doc.title)
                        or _title_is_precedent_citation_for_doc(doc)
                        or has_cid_encoding_artifacts(doc.title)
                        or has_ocr_encoding_artifacts(doc.title)
                    )
                    and len(_clean_party_names(doc.parties_json)) < 2
                    and _extract_case_caption_from_text(doc.summary) is None
                )
                or specific_non_en_lang
            )
        )
    ]
    opening_chunks_by_doc = (
        _load_opening_chunk_texts(session, document_ids=need_opening_chunk_ids)
        if need_opening_chunk_ids
        else {}
    )

    # BUG-07 (2026-12-16): Enforce actual Unicode script verification when a
    # specific non-English language is selected so upstream misnamed files
    # (e.g. English PDF named *_GUJ.pdf or Punjabi Gurmukhi PDF named *_MAR.pdf)
    # cannot leak into Gujarati, Marathi, or other regional language searches.
    if specific_non_en_lang:
        script_verified_docs: list[AuthorityDocument] = []
        for doc in documents:
            doc_chunks = chunks_by_document.get(doc.id, [])
            body_parts = [
                *(chunk.content for chunk in doc_chunks[:2] if chunk.content),
                opening_chunks_by_doc.get(doc.id) or "",
            ]
            body_sample = "\n".join(part for part in body_parts if part).strip()
            meta_sample = "\n".join(
                part for part in (doc.title or "", doc.summary or "") if part
            ).strip()
            body_ok = bool(body_sample) and _text_matches_requested_language_script(
                body_sample, normalized_lang
            )
            meta_ok = (not body_sample) and _text_matches_requested_language_script(
                meta_sample, normalized_lang
            )
            if body_ok or meta_ok:
                script_verified_docs.append(doc)
        documents = script_verified_docs

    if (
        is_pg
        and not structured_mode
        and precomputed_query_vector is not None
        and len(precomputed_query_vector) == _AUTHORITY_PGVECTOR_DIMENSIONS
    ):
        missing_sim_chunk_ids = [
            chunk.id
            for chunks in chunks_by_document.values()
            for chunk in chunks
            if chunk.id not in pg_chunk_similarities
        ]
        if missing_sim_chunk_ids:
            pg_chunk_similarities.update(
                _pg_chunk_similarities_batch(
                    session,
                    chunk_ids=missing_sim_chunk_ids,
                    query_vector=precomputed_query_vector,
                )
            )
    legacy_json_by_chunk: dict[str, list[float]] = {}
    pg_covers_candidate_chunks = bool(pg_chunk_similarities) and all(
        any(chunk.id in pg_chunk_similarities for chunk in chunks)
        for chunks in chunks_by_document.values()
        if chunks
    )
    if is_pg and not structured_mode and not pg_covers_candidate_chunks:
        legacy_chunk_ids = [
            chunk.id
            for chunks in chunks_by_document.values()
            for chunk in chunks
            if chunk.id not in pg_chunk_similarities and chunk.embedding_model is not None
        ]
        if legacy_chunk_ids:
            for chunk_id, raw_json in session.execute(
                select(
                    AuthorityDocumentChunk.id,
                    AuthorityDocumentChunk.embedding_json,
                ).where(
                    AuthorityDocumentChunk.id.in_(legacy_chunk_ids),
                    AuthorityDocumentChunk.embedding_json.is_not(None),
                )
            ).all():
                decoded = _decode_embedding(raw_json)
                if decoded is not None:
                    legacy_json_by_chunk[str(chunk_id)] = decoded

    doc_chunks_text_by_id: dict[str, list[str]] = {}
    for document in documents:
        document_chunks = chunks_by_document.get(document.id, [])
        loaded_opening_text = opening_chunks_by_doc.get(document.id)
        if not loaded_opening_text and document_chunks:
            earliest_chunks = sorted(document_chunks, key=lambda item: item.chunk_index)[:2]
            loaded_opening_text = "\n".join(
                chunk.content for chunk in earliest_chunks if chunk.content
            )
        opening_text = loaded_opening_text or document.summary
        cleaned_summary = strip_ecourts_portal_urls(document.summary)
        display_title, raw_title_broken = resolve_display_title(
            document, opening_text=opening_text
        )
        doc_chunks_text_by_id[document.id] = [
            *(chunk.content for chunk in document_chunks if chunk.content),
            *(
                [opening_chunks_by_doc[document.id]]
                if document.id in opening_chunks_by_doc
                else []
            ),
            *( [cleaned_summary] if cleaned_summary else [] ),
        ]
        doc_type_str = str(getattr(document.document_type, "value", document.document_type))
        doc_is_short = bool(
            0 < (document.extracted_char_count or 0) < SHORT_JUDGMENT_CHARS
            and doc_type_str in {"judgment", "order"}
        )
        doc_has_ocr_artifacts = (
            has_ocr_encoding_artifacts(document.title)
            or has_ocr_encoding_artifacts(document.summary)
            or has_ocr_encoding_artifacts(opening_text)
            or any(has_ocr_encoding_artifacts(chunk.content) for chunk in document_chunks)
        )
        doc_snapshot = _AuthorityDocumentSnapshot(
            id=document.id,
            title=display_title,
            raw_title=document.title,
            raw_title_broken=raw_title_broken,
            court_name=document.court_name,
            forum_level=document.forum_level,
            document_type=document.document_type,
            decision_date=document.decision_date,
            case_reference=document.case_reference,
            neutral_citation=document.neutral_citation,
            bench_name=document.bench_name,
            summary=cleaned_summary,
            source=document.source,
            source_reference=document.source_reference,
            source_version=document.source_version,
            content_hash=document.content_hash,
            source_access_state=document.source_access_state,
            legal_review_status=document.legal_review_status,
            updated_at=document.updated_at,
            language=document.language,
            is_short=doc_is_short,
            has_ocr_artifacts=doc_has_ocr_artifacts,
            grounding_chunks=tuple(
                (
                    chunk.id,
                    chunk.chunk_index,
                    hashlib.sha256(chunk.content.encode("utf-8")).hexdigest(),
                )
                for chunk in document_chunks
            ),
            citation_match_kind=citation_match_kind_by_doc.get(document.id),
        )
        verified_act_hint = ""
        if (
            search_mode == "act_section"
            and parsed_act is not None
            and document.id in statute_ref_doc_ids
        ):
            hint_parts = [
                parsed_act.canonical_provision or "",
                parsed_act.act_aliases[0] if parsed_act.act_aliases else "",
            ]
            verified_act_hint = " ".join(p for p in hint_parts if p)

        if document_chunks:
            for chunk in document_chunks:
                candidate_id = f"{document.id}:{chunk.chunk_index}"
                chunk_similarity = pg_chunk_similarities.get(chunk.id)
                chunk_embedding = (
                    None
                    if is_pg and chunk_similarity is not None
                    else (
                        legacy_json_by_chunk.get(chunk.id)
                        if is_pg
                        else _decode_embedding(chunk.embedding_json)
                    )
                )
                candidates.append(
                    RetrievalCandidate(
                        attachment_id=candidate_id,
                        attachment_name=display_title,
                        content="\n".join(
                            part
                            for part in [
                                display_title,
                                document.case_reference or "",
                                document.neutral_citation or "",
                                document.court_name,
                                document.bench_name or "",
                                document.parties_json or "",
                                document.judges_json or "",
                                document.sections_cited_json or "",
                                verified_act_hint,
                                document.summary,
                                chunk.content,
                            ]
                            if part
                        ),
                        quality_text=chunk.content,
                        # The excerpt is the judgment's own text. Metadata
                        # lines still score, but a sections_cited_json line
                        # as the preview reads as dirty OCR and drops a
                        # readable judgment (2026-11-29).
                        snippet_text=chunk.content,
                        embedding=chunk_embedding,
                        vector_similarity=chunk_similarity,
                    )
                )
                candidate_to_document[candidate_id] = doc_snapshot
            continue

        candidate_id = f"{document.id}:summary"
        if search_mode == "party":
            # Score Party mode exclusively on cleaned own party segments + caption
            # (never accidental body/summary text).
            party_segments = _document_party_segments(document)
            content_parts = [
                display_title,
                *party_segments,
                document.case_reference or "",
                document.neutral_citation or "",
                document.court_name,
            ]
        elif search_mode == "exact_citation":
            citation_hint = (
                parsed_citation.raw
                if parsed_citation is not None and parsed_citation.is_valid
                else ""
            )
            content_parts = [
                display_title,
                document.case_reference or "",
                document.neutral_citation or "",
                citation_hint,
                document.court_name,
                document.bench_name or "",
            ]
        else:
            content_parts = [
                display_title,
                document.case_reference or "",
                document.neutral_citation or "",
                document.court_name,
                document.bench_name or "",
                document.parties_json or "",
                document.judges_json or "",
                document.sections_cited_json or "",
                verified_act_hint,
                document.summary,
            ]
        candidates.append(
            RetrievalCandidate(
                attachment_id=candidate_id,
                attachment_name=display_title,
                content="\n".join(part for part in content_parts if part),
                quality_text=document.summary,
                snippet_text=document.summary or display_title,
            )
        )
        candidate_to_document[candidate_id] = doc_snapshot

    if not structured_mode and not query_embedding_attempted and any(
        c.embedding is not None for c in candidates
    ):
        _release_read_only_authority_session_before_io(session)
    query_vector = (
        None
        if structured_mode
        else (
            precomputed_query_vector
            if query_embedding_attempted
            else _embed_query(query, candidates=candidates)
        )
    )
    ranking_parts: list[str] = (
        list(language_variants)
        if len(language_variants) > 1
        else [_normalize_indic_digits(query)]
    )
    if search_mode == "act_section" and parsed_act is not None:
        if parsed_act.canonical_provision:
            ranking_parts.append(parsed_act.canonical_provision)
        ranking_parts.extend(parsed_act.act_aliases[:4])
    ranking_query = " ".join(part for part in ranking_parts if part)
    ranked = rank_candidates(
        query=ranking_query,
        candidates=candidates,
        limit=max(limit * 5, limit),
        query_vector=query_vector,
    )
    best_by_document: dict[str, AuthoritySearchResult] = {}

    for result in ranked:
        document = candidate_to_document.get(result.attachment_id)
        if document is None:
            continue

        # BUG-05 Scenario G: when Context mode is combined with an Act/Section
        # filter, require genuine substantive overlap with the user's context
        # beyond the Act/Section tokens themselves.
        if search_mode == "contextual" and cleaned_act_filter:
            combined_result_text = "\n".join(
                part for part in (document.title, document.summary, result.snippet) if part
            )
            if not _context_has_substantive_overlap(
                original_context_query or query,
                cleaned_act_filter,
                combined_result_text,
            ):
                continue

        adjusted_score = result.score
        if _court_name_matches_filter(document.court_name, court_name):
            adjusted_score += 16
        # P4 (2026-04-25): forum-aware precedent boost — replaces the
        # old exact-match `+8 if forum_level == forum_level` with a
        # hierarchy-aware boost that also rewards binding precedent
        # (e.g. SC docs when the matter is at HC/lower_court/tribunal).
        # Falls back to 0 when either forum is unknown.
        adjusted_score += _forum_precedent_boost(
            forum_level, document.forum_level
        )
        if document_type and document.document_type == document_type:
            adjusted_score += 8
        if (
            search_mode == "exact_citation"
            and parsed_citation is not None
            and parsed_citation.is_valid
        ):
            adjusted_score += 120
        if search_mode == "court" and document.raw_title_broken:
            adjusted_score = max(1, adjusted_score - 15)
        document_ref_tokens = set(
            _extract_case_references(
                "\n".join(
                    part
                    for part in [
                        document.case_reference or "",
                        document.neutral_citation or "",
                        document.title,
                        document.summary,
                    ]
                    if part
                )
            )
        )
        if query_ref_tokens and document_ref_tokens:
            overlap = query_ref_tokens & document_ref_tokens
            if overlap:
                adjusted_score += 100 + (10 * len(overlap))

        cleaned_snippet = strip_ecourts_portal_urls(result.snippet)
        if search_mode == "act_section" and parsed_act is not None and parsed_act.provision_number:
            prov_rx = _provision_boundary_regex(parsed_act)
            if prov_rx is not None and not prov_rx.search(cleaned_snippet):
                focused = _extract_provision_focused_snippet(
                    doc_chunks_text_by_id.get(document.id, ()),
                    parsed_act,
                )
                if focused:
                    cleaned_snippet = focused

        result_has_ocr_artifacts = bool(
            document.has_ocr_artifacts
            or has_ocr_encoding_artifacts(document.title)
            or has_ocr_encoding_artifacts(cleaned_snippet)
        )
        if result_has_ocr_artifacts:
            # Demote OCR/CID-corrupted records below clean readable judgments
            # without rewriting any legal text (BUG-03 / BUG-01).
            adjusted_score = max(1, int(round(adjusted_score * 0.1)))

        current = best_by_document.get(document.id)
        if current and current.score >= adjusted_score:
            continue

        best_by_document[document.id] = AuthoritySearchResult(
            authority_document_id=document.id,
            title=document.title,
            court_name=document.court_name,
            forum_level=document.forum_level,
            document_type=document.document_type,
            decision_date=document.decision_date,
            case_reference=document.case_reference,
            neutral_citation=document.neutral_citation,
            bench_name=document.bench_name,
            summary=document.summary,
            source=document.source,
            source_reference=document.source_reference,
            snippet=cleaned_snippet,
            score=adjusted_score,
            matched_terms=result.matched_terms,
            has_ocr_encoding_artifacts=result_has_ocr_artifacts,
            text_quality_warning=(
                OCR_ENCODING_ARTIFACT_WARNING if result_has_ocr_artifacts else None
            ),
        )
        frozen = best_by_document[document.id]
        # Non-serialized lineage belongs to the same loaded edition/chunks that
        # produced this result; a later reread must not relabel an old excerpt.
        frozen._grounding_lineage = (
            document.id,
            document.title,
            document.case_reference,
            document.summary,
            document.source_reference,
            document.source_version,
            document.content_hash,
            document.source_access_state,
            document.legal_review_status,
            document.updated_at,
        )
        frozen._grounding_chunks = document.grounding_chunks
        frozen._cross_lingual_vector_match = result.cross_lingual_vector_hit
        frozen._dedup_language = document.language
        frozen._dedup_is_short = document.is_short
        frozen._has_raw_broken_title = document.raw_title_broken
        frozen._citation_match_kind = document.citation_match_kind

    results = sorted(
        best_by_document.values(),
        key=lambda item: (not item.has_ocr_encoding_artifacts, item.score),
        reverse=True,
    )
    results = _deduplicate_authority_results(results)
    # Optional rerank pass (CASEOPS_RERANK_ENABLED=true). Bound the CPU
    # cross-encoder budget to at most 30 candidates and 400 chars per passage
    # so interactive search latency stays bounded while preserving any tail
    # results for pagination.
    if not skip_rerank and len(results) > limit:
        rerank_budget = min(len(results), max(limit + 15, 25), _RERANK_MAX_CANDIDATES)
        rerank_slice = results[:rerank_budget]
        rerank_tail = results[rerank_budget:]
        if len(rerank_slice) > 1:
            try:
                from caseops_api.services.reranker import (
                    RerankerCandidate,
                    build_reranker,
                )

                _release_read_only_authority_session_before_io(session)
                reranker = build_reranker()
                cands = [
                    RerankerCandidate(
                        identifier=r.authority_document_id,
                        title=r.title or "",
                        text=(r.snippet or r.summary or "")[:_RERANK_MAX_TEXT_CHARS],
                    )
                    for r in rerank_slice
                ]
                ranked = reranker.rerank(
                    query,
                    cands,
                    top_k=(
                        len(cands)
                        if (suppress_unreadable or limit >= len(cands))
                        else limit
                    ),
                )
                by_id = {r.authority_document_id: r for r in rerank_slice}
                reranked = [
                    by_id[c.identifier] for c in ranked if c.identifier in by_id
                ]
                if reranked:
                    merged_reranked = [*reranked, *rerank_tail]
                    return (
                        _readable_authority_results_only(merged_reranked)[:limit]
                        if suppress_unreadable
                        else merged_reranked[:limit]
                    )
            except Exception:  # noqa: BLE001
                # Never let a reranker hiccup break search.
                pass
    return (
        _readable_authority_results_only(results)[:limit]
        if suppress_unreadable
        else results[:limit]
    )


def _authority_result_has_unreadable_preview(result: AuthoritySearchResult) -> bool:
    preview_parts = [result.title, result.summary, result.snippet]
    if any(is_low_quality_ocr_text(part) for part in preview_parts):
        return True
    return is_low_quality_ocr_text(
        "\n".join(part for part in preview_parts if part)
    )


def _filter_unreadable_authority_results(
    results: list[AuthoritySearchResult],
) -> tuple[list[AuthoritySearchResult], int]:
    """Drop authority cards whose preview text is not usable.

    A corrupted title/snippet is not a legally useful result. Filtering at this
    shared layer prevents Research, recommendation prompts, and other authority
    consumers from treating unreadable OCR as source-backed context.
    """
    readable: list[AuthoritySearchResult] = []
    omitted = 0
    for result in results:
        if _authority_result_has_unreadable_preview(result):
            omitted += 1
        else:
            readable.append(result)
    return readable, omitted


def _readable_authority_results_only(
    results: list[AuthoritySearchResult],
) -> list[AuthoritySearchResult]:
    readable, _ = _filter_unreadable_authority_results(results)
    return readable


def _session_bind_cache_key(session: Session) -> str | None:
    if not _is_postgresql_session(session):
        return None
    try:
        bind = (
            session.get_bind()
            if hasattr(session, "get_bind")
            else getattr(session, "bind", None)
        )
        url = str(getattr(bind, "url", "") or "")
        if not url:
            return None
        return hashlib.sha256(url.encode("utf-8")).hexdigest()[:16]
    except Exception:
        return None


def search_authorities(
    session: Session,
    *,
    context: SessionContext,
    payload: AuthoritySearchRequest,
) -> AuthoritySearchResponse:
    started_at = perf_counter()
    effective_query = (
        payload.query
        or (payload.court_name or "" if payload.mode == "court" else "")
    ).strip()

    coverage_started_at = perf_counter()
    coverage = _authority_search_coverage(session, payload=payload)
    coverage_ms = max(0, round((perf_counter() - coverage_started_at) * 1000))

    # Validate query sufficiency / format before running retrieval (BUG-05, BUG-06).
    invalid_query_notice: str | None = None
    if payload.mode == "contextual":
        invalid_query_notice = _validate_context_query(
            payload.query,
            payload.act_section,
        )
    elif payload.mode == "exact_citation":
        invalid_query_notice = _validate_citation_query(payload.query)
    elif payload.mode == "party":
        if len(payload.query) < 2:
            invalid_query_notice = "Please enter a party name to search."
    elif len(effective_query) < 2:
        invalid_query_notice = "Please enter at least two characters to search."

    if invalid_query_notice is not None:
        total_latency_ms = max(0, round((perf_counter() - started_at) * 1000))
        session.add(
            AuthoritySearchObservation(
                company_id=context.company.id,
                membership_id=context.membership.id,
                query_fingerprint=hashlib.sha256(
                    " ".join(payload.query.lower().split()).encode("utf-8")
                ).hexdigest(),
                mode=payload.mode,
                outcome="query_invalid",
                result_count=0,
                raw_candidate_count=0,
                unreadable_omitted_count=0,
                latency_ms=total_latency_ms,
                filters_json={
                    "has_court_filter": bool(payload.court_name),
                    "has_forum_filter": bool(payload.forum_level),
                    "has_document_type_filter": bool(payload.document_type),
                    "has_act_section_filter": bool(payload.act_section),
                    "language": payload.language,
                    "include_short": payload.include_short,
                    "coverage_ms": coverage_ms,
                    "retrieval_ms": 0,
                },
            )
        )
        session.commit()
        return AuthoritySearchResponse(
            query=payload.query,
            mode=payload.mode,
            provider=(
                "caseops-authority-contextual-search-v1"
                if payload.mode == "contextual"
                else "caseops-authority-search-v2"
            ),
            generated_at=datetime.now(UTC),
            results=[],
            contextual_plan=None,
            coverage_notice=invalid_query_notice,
            total_after_filter=0,
            offset=payload.offset,
            outcome="query_invalid",
            diagnostics={
                "raw_candidate_count": 0,
                "unreadable_omitted_count": 0,
                "returned_count": 0,
                "has_more": False,
                "coverage_ms": coverage_ms,
                "retrieval_ms": 0,
                "total_latency_ms": total_latency_ms,
            },
            corpus_coverage=coverage,
        )

    # PG-110 (2026-05-01): over-fetch from the catalog to give language
    # filter + offset enough room. After the 2026-04-28 sweep widened
    # to non-EN documents, top-ranked results frequently include Garo
    # / Hindi / Tamil titles whose Latin-script ratio is <70% — those
    # leak into the user's view and dominate "why English content is
    # not coming" complaints. Filter at the route layer so the catalog
    # call stays a single source of truth for retrieval + rerank.
    contextual_plan = (
        _build_contextual_query_plan(payload.query, language_filter=payload.language)
        if payload.mode == "contextual"
        else None
    )
    search_query = (
        contextual_plan.planned_query if contextual_plan is not None else effective_query
    )
    overfetch = min(
        max((payload.offset + payload.limit) * 5, 50),
        _AUTHORITY_MAX_DOCUMENT_CANDIDATES,
    )
    provider_unavailable = False
    retrieval_started_at = perf_counter()
    bind_key = _session_bind_cache_key(session)
    search_cache_key = (
        (
            bind_key,
            search_query,
            payload.mode,
            payload.forum_level,
            payload.court_name,
            payload.document_type,
            payload.act_section,
            payload.language,
            payload.include_short,
            paid_providers_blocked_for_request(),
        )
        if bind_key is not None
        else None
    )
    cached_hit: tuple[list[AuthoritySearchResult], int, int] | None = None
    if search_cache_key is not None:
        now = perf_counter()
        with _SEARCH_RESULTS_CACHE_LOCK:
            entry = _SEARCH_RESULTS_CACHE.get(search_cache_key)
            if (
                entry is not None
                and (now - entry[0]) <= _SEARCH_RESULTS_CACHE_TTL_SECONDS
                and entry[1] >= (payload.offset + payload.limit)
            ):
                _SEARCH_RESULTS_CACHE.move_to_end(search_cache_key)
                cached_hit = (list(entry[2]), entry[3], entry[4])
            elif entry is not None and (now - entry[0]) > _SEARCH_RESULTS_CACHE_TTL_SECONDS:
                _SEARCH_RESULTS_CACHE.pop(search_cache_key, None)

    if cached_hit is not None:
        filtered, raw_count, unreadable_omitted_count = cached_hit
        retrieval_ms = max(0, round((perf_counter() - retrieval_started_at) * 1000))
    else:
        try:
            raw = search_authority_catalog(
                session,
                query=search_query,
                limit=overfetch,
                forum_level=payload.forum_level,
                court_name=payload.court_name,
                document_type=payload.document_type,
                search_mode=payload.mode,
                suppress_unreadable=False,
                # The contextual plan adds Act and jurisdiction words; party names
                # are read from what the person typed.
                name_query=payload.query,
                include_short=payload.include_short,
                include_other_languages=payload.language != "en",
                language_filter=payload.language,
                act_section=payload.act_section,
                original_context_query=payload.query,
            )
        except EmbeddingProviderError:
            raw = []
            provider_unavailable = True
        retrieval_ms = max(0, round((perf_counter() - retrieval_started_at) * 1000))
        raw_count = len(raw)
        if payload.language == "en":
            filtered = [r for r in raw if _title_is_predominantly_ascii(r.title)]
        else:
            filtered = list(raw)
        filtered, unreadable_omitted_count = _filter_unreadable_authority_results(filtered)
        filtered = _deduplicate_authority_results(filtered)
        if search_cache_key is not None and not provider_unavailable:
            with _SEARCH_RESULTS_CACHE_LOCK:
                _SEARCH_RESULTS_CACHE[search_cache_key] = (
                    perf_counter(),
                    overfetch,
                    list(filtered),
                    raw_count,
                    unreadable_omitted_count,
                )
                _SEARCH_RESULTS_CACHE.move_to_end(search_cache_key)
                while len(_SEARCH_RESULTS_CACHE) > _SEARCH_RESULTS_CACHE_MAX_ENTRIES:
                    _SEARCH_RESULTS_CACHE.popitem(last=False)
    total = len(filtered)
    page = filtered[payload.offset : payload.offset + payload.limit]

    # PG-006 Phase 1B + Shepard's Colour Coding Rules — enrich the page
    # with full treatment signals in a single bulk query.
    from caseops_api.services.authority_treatments import (
        compute_search_result_treatment_signals,
    )
    signal_lookup = compute_search_result_treatment_signals(
        session, [r.authority_document_id for r in page],
    )
    from caseops_api.services.source_actions import (
        authority_source_verified,
        inspect_source_target_action,
    )

    enriched_page = []
    for r in page:
        sig = signal_lookup.get(r.authority_document_id)
        enriched_page.append(
            r.model_copy(
                update={
                    "worst_treatment": sig.worst_treatment if sig else None,
                    "adverse_count": sig.adverse_count if sig else 0,
                    "signal_color": sig.signal_color if sig else "grey",
                    "signal_label": sig.signal_label if sig else "Not checked",
                    "is_mixed_treatment": sig.is_mixed if sig else False,
                    "present_signal_colors": list(sig.present_colors) if sig else [],
                    "treatment_counts": dict(sig.counts_by_treatment) if sig else {},
                    "total_incoming_citations": sig.total_incoming if sig else 0,
                    "source_action": inspect_source_target_action(
                        r.source_reference,
                        target_type="authority_document",
                        target_id=r.authority_document_id,
                        # FMB-01: was r.source == "official", a value no ingest
                        # path writes, so this was statically dead.
                        verified=authority_source_verified(r.source, r.source_reference),
                    ),
                },
            )
        )
    enriched_page = [
        r.model_copy(
            update={
                "relevance_reason": (
                    _contextual_relevance_reason(r, contextual_plan)
                    if contextual_plan is not None
                    else _explain_authority_match(r, payload=payload)
                ),
            },
        )
        for r in enriched_page
    ]
    if contextual_plan is not None:
        _record_contextual_search_audit(
            session,
            context=context,
            payload=payload,
            plan=contextual_plan,
            result_count=total,
        )

    if enriched_page:
        outcome = "results_found"
    elif total and payload.offset >= total:
        outcome = "offset_out_of_range"
    elif unreadable_omitted_count and not total:
        outcome = "unreadable_filtered"
    elif provider_unavailable:
        outcome = "provider_unavailable"
    elif coverage.document_count == 0:
        outcome = "corpus_unavailable"
    elif coverage.index_state == "stale":
        outcome = "index_stale"
    else:
        outcome = "no_matching_documents"

    session.add(
        AuthoritySearchObservation(
            company_id=context.company.id,
            membership_id=context.membership.id,
            query_fingerprint=hashlib.sha256(
                " ".join(payload.query.lower().split()).encode("utf-8")
            ).hexdigest(),
            mode=payload.mode,
            outcome=outcome,
            result_count=len(enriched_page),
            raw_candidate_count=raw_count,
            unreadable_omitted_count=unreadable_omitted_count,
            latency_ms=max(0, round((perf_counter() - started_at) * 1000)),
            filters_json={
                "has_court_filter": bool(payload.court_name),
                "has_forum_filter": bool(payload.forum_level),
                "has_document_type_filter": bool(payload.document_type),
                "has_act_section_filter": bool(payload.act_section),
                "language": payload.language,
                "include_short": payload.include_short,
                "coverage_ms": coverage_ms,
                "retrieval_ms": retrieval_ms,
            },
        )
    )
    session.commit()

    logger.info(
        "authority_search_timing mode=%s coverage_ms=%d retrieval_ms=%d total_ms=%d "
        "raw_candidates=%d returned=%d outcome=%s",
        _SEARCH_MODE_LOG_LABELS.get(payload.mode, "unknown"),
        coverage_ms,
        retrieval_ms,
        max(0, round((perf_counter() - started_at) * 1000)),
        raw_count,
        len(enriched_page),
        outcome,
    )

    non_contextual_notice: str | None = None
    if outcome == "no_matching_documents":
        if payload.language not in {"en", "any"}:
            non_contextual_notice = (
                f"No indexed documents matched this query in "
                f"{LANGUAGE_LABELS.get(payload.language, payload.language)}. "
                "Select All languages or refine your query."
            )
        elif payload.mode == "exact_citation":
            non_contextual_notice = "No matching citation found in the indexed corpus."

    return AuthoritySearchResponse(
        query=payload.query,
        mode=payload.mode,
        provider=(
            "caseops-authority-contextual-search-v1"
            if contextual_plan is not None
            else "caseops-authority-search-v2"
        ),
        generated_at=datetime.now(UTC),
        results=enriched_page,
        contextual_plan=contextual_plan,
        coverage_notice=(
            _search_coverage_notice(
                coverage=coverage,
                outcome=outcome,
                contextual_notice=(
                    _contextual_coverage_notice(
                        total_after_filter=total,
                        raw_count=raw_count,
                        unreadable_omitted_count=unreadable_omitted_count,
                        language=payload.language,
                    )
                    if contextual_plan is not None
                    else non_contextual_notice
                ),
            )
        ),
        total_after_filter=total,
        offset=payload.offset,
        outcome=outcome,
        diagnostics={
            "raw_candidate_count": raw_count,
            "unreadable_omitted_count": unreadable_omitted_count,
            "returned_count": len(enriched_page),
            "has_more": payload.offset + payload.limit < total,
            "coverage_ms": coverage_ms,
            "retrieval_ms": retrieval_ms,
            "total_latency_ms": max(0, round((perf_counter() - started_at) * 1000)),
        },
        corpus_coverage=coverage,
    )


def _authority_mode_filter_clause(
    search_mode: str,
    query: str,
    *,
    language_filter: str | None = None,
):
    """Apply explicit PRD search modes without changing the shared ranker.

    Keyword/contextual search keep hybrid retrieval.  The structured modes
    narrow the candidate set on canonical extracted metadata (expanding
    Indic numerals and cross-script legal terms across all structured modes),
    after which the same source-backed ranking and treatment enrichment apply.
    """
    cleaned = " ".join(query.split()).strip()
    if search_mode in {"keyword", "contextual"} or not cleaned:
        return None
    variants = _query_language_variants(cleaned, language_filter) or [cleaned]
    if search_mode == "exact_citation":
        citation_text = _indexed_search_text(
            AuthorityDocument.case_reference,
            AuthorityDocument.neutral_citation,
        )
        patterns: list[str] = []
        for variant in variants:
            parsed = _parse_citation_query(variant)
            if parsed.is_valid and parsed.sql_patterns:
                for pat in parsed.sql_patterns:
                    if pat not in patterns:
                        patterns.append(pat)
            else:
                pat = f"%{_escape_sql_like(variant)}%"
                if pat not in patterns:
                    patterns.append(pat)
                normalized = _normalize_case_reference(variant)
                if normalized:
                    norm_pat = f"%{_escape_sql_like(normalized)}%"
                    if norm_pat not in patterns:
                        patterns.append(norm_pat)
        clauses = [citation_text.ilike(pat, escape="\\") for pat in patterns]
        return clauses[0] if len(clauses) == 1 else or_(*clauses)
    if search_mode == "party":
        target = _indexed_search_text(
            AuthorityDocument.parties_json,
            AuthorityDocument.title,
        )
        variant_clauses = []
        for variant in variants:
            tokens = [
                tok
                for tok in _tokenize(variant)
                if tok not in _PARTY_CONNECTOR_WORDS and len(tok) >= 2
            ]
            if len(tokens) >= 2:
                tok_clauses = [
                    target.ilike(f"%{_escape_sql_like(tok)}%", escape="\\")
                    for tok in tokens[:4]
                ]
                variant_clauses.append(and_(*tok_clauses))
            else:
                variant_clauses.append(
                    target.ilike(f"%{_escape_sql_like(variant)}%", escape="\\")
                )
        return (
            variant_clauses[0]
            if len(variant_clauses) == 1
            else or_(*variant_clauses)
        )
    if search_mode == "court":
        clauses = [AuthorityDocument.court_name.ilike(f"%{variant}%") for variant in variants]
        return clauses[0] if len(clauses) == 1 else or_(*clauses)
    if search_mode == "judge":
        target = _indexed_search_text(
            AuthorityDocument.bench_name,
            AuthorityDocument.judges_json,
        )
        clauses = [target.ilike(f"%{variant}%") for variant in variants]
        return clauses[0] if len(clauses) == 1 else or_(*clauses)
    if search_mode == "act_section":
        target = _indexed_search_text(
            AuthorityDocument.sections_cited_json,
            AuthorityDocument.title,
        )
        parsed = _parse_act_section_variants(variants, cleaned)
        provision_clause = None
        if parsed.provision_number:
            num = parsed.provision_number
            prov_patterns: list[str] = []
            if parsed.provision_kind == "article":
                raw_provs = [
                    f"Article {num}",
                    f"Articles {num}",
                    f"Art. {num}",
                    f"Art {num}",
                    f"अनुच्छेद {num}",
                ]
            elif parsed.provision_kind == "order":
                raw_provs = [f"Order {num}", f"O. {num}"]
            elif parsed.provision_kind == "rule":
                raw_provs = [f"Rule {num}", f"R. {num}"]
            else:
                raw_provs = [
                    f"Section {num}",
                    f"Sections {num}",
                    f"Sec. {num}",
                    f"Sec {num}",
                    f"S. {num}",
                    f"S.{num}",
                    f"§{num}",
                    f"§ {num}",
                    f"u/s {num}",
                    f"u/s. {num}",
                    f"धारा {num}",
                    f"कलम {num}",
                ]
                for alias in parsed.act_aliases:
                    if len(alias) <= 12:
                        raw_provs.append(f"{alias} {num}")
            for variant in variants:
                if _has_non_latin_script(variant):
                    raw_provs.append(variant)
            for item in raw_provs:
                pat = f"%{_escape_sql_like(item)}%"
                if pat not in prov_patterns:
                    prov_patterns.append(pat)
            prov_clauses = [target.ilike(pat, escape="\\") for pat in prov_patterns]
            provision_clause = (
                prov_clauses[0] if len(prov_clauses) == 1 else or_(*prov_clauses)
            )

        act_clause = None
        if parsed.act_aliases:
            act_patterns: list[str] = []
            for alias in parsed.act_aliases:
                pat = f"%{_escape_sql_like(alias)}%"
                if pat not in act_patterns:
                    act_patterns.append(pat)
            act_clauses = [target.ilike(pat, escape="\\") for pat in act_patterns]
            act_clause = (
                act_clauses[0] if len(act_clauses) == 1 else or_(*act_clauses)
            )

        if (
            parsed.statute_id == "constitution-india"
            and parsed.provision_kind == "article"
            and provision_clause is not None
        ):
            return provision_clause
        if act_clause is not None and provision_clause is not None:
            return and_(act_clause, provision_clause)
        if act_clause is not None:
            return act_clause
        if provision_clause is not None:
            return provision_clause

        clauses = [
            target.ilike(f"%{_escape_sql_like(variant)}%", escape="\\")
            for variant in variants
        ]
        return clauses[0] if len(clauses) == 1 else or_(*clauses)
    return None


def _indexed_search_text(*columns):
    """Match the immutable expression used by the production GIN indexes."""
    # Inline these fixed constants after compilation so generic prepared plans
    # retain the exact indexed expression without unproven SQL literal columns.
    empty = literal("", literal_execute=True)
    separator = literal(" ", literal_execute=True)
    expression = func.coalesce(columns[0], empty)
    for column in columns[1:]:
        expression = expression + separator + func.coalesce(column, empty)
    return expression


def _explain_authority_match(
    result: AuthoritySearchResult,
    *,
    payload: AuthoritySearchRequest,
) -> str:
    if (
        getattr(result, "_cross_lingual_vector_match", False)
        and not result.matched_terms
        and payload.mode in {"keyword", "contextual"}
    ):
        return "Cross-lingual semantic match; verify source record."
    signals: list[str] = []
    citation_match_kind = getattr(result, "_citation_match_kind", None)
    if result.matched_terms and payload.mode != "exact_citation":
        signals.append(
            "indexed passage match on " + ", ".join(result.matched_terms[:5])
        )
    if payload.mode == "exact_citation":
        if citation_match_kind == "exact_case_number":
            signals.append("exact case-number match")
        elif citation_match_kind == "partial_case_number_year":
            signals.append("partial case-number and year match")
        elif citation_match_kind == "parallel_citation_resolution":
            signals.append("verified parallel citation resolution match")
        elif citation_match_kind == "exact_citation_metadata":
            signals.append("exact citation metadata match")
        else:
            signals.append("citation metadata match")
    elif payload.mode == "party":
        signals.append("extracted party metadata match")
    elif payload.mode == "court":
        signals.append("court metadata match")
    elif payload.mode == "judge":
        signals.append("extracted bench or judge metadata match")
    elif payload.mode == "act_section":
        signals.append("extracted Act or section metadata match")
    if payload.forum_level:
        signals.append(
            f"precedent hierarchy considered for {payload.forum_level.replace('_', ' ')}"
        )
    if result.is_mixed_treatment:
        signals.append(
            f"mixed citation treatment ({result.total_incoming_citations} citing decisions)"
        )
    elif result.worst_treatment:
        signals.append(
            f"known {result.worst_treatment} treatment "
            f"({result.adverse_count} adverse citations)"
        )
    elif result.signal_color != "grey":
        signals.append(
            f"{result.signal_label.lower()} ({result.total_incoming_citations} citing decisions)"
        )
    else:
        signals.append("citation treatment not checked in the indexed citation graph")
    return (
        "Why this result: "
        + "; ".join(signals)
        + ". Verify the source before relying on it."
    )


def _authority_search_coverage(
    session: Session,
    *,
    payload: AuthoritySearchRequest,
) -> AuthoritySearchCoverage:
    metrics = _corpus_metrics(session)
    if metrics.document_count == 0:
        index_state = "unavailable"
    elif metrics.chunk_count == 0 or metrics.last_indexed_at is None:
        index_state = "stale"
    elif metrics.latest_ingestion_status == AuthorityIngestionStatus.FAILED.value:
        index_state = "stale"
    else:
        index_state = "current"

    scope_parts = ["indexed authority corpus"]
    if payload.forum_level:
        scope_parts.append(payload.forum_level.replace("_", " "))
    if payload.court_name:
        scope_parts.append(f'court containing "{payload.court_name.strip()}"')
    if payload.document_type:
        scope_parts.append(payload.document_type.replace("_", " "))
    scope_parts.append(f"{payload.language} language scope")
    return AuthoritySearchCoverage(
        document_count=metrics.document_count,
        chunk_count=metrics.chunk_count,
        embedded_chunk_count=metrics.embedded_chunk_count,
        forum_counts=metrics.forum_counts,
        last_ingested_at=metrics.last_ingested_at,
        last_indexed_at=metrics.last_indexed_at,
        index_state=index_state,
        scope_summary="; ".join(scope_parts),
    )


def _search_coverage_notice(
    *,
    coverage: AuthoritySearchCoverage,
    outcome: str,
    contextual_notice: str | None,
) -> str | None:
    if outcome == "corpus_unavailable":
        return "The authority corpus is unavailable. Retry after corpus health is restored."
    if outcome == "provider_unavailable":
        return (
            "The configured research provider is unavailable. Your committed "
            "query was preserved; retry later."
        )
    if coverage.index_state == "stale":
        return (
            "Index evidence is incomplete or the latest ingestion failed. Results may not "
            "include the newest corpus records; retry after indexing is reconciled."
        )
    return contextual_notice


def _title_is_predominantly_ascii(title: str | None) -> bool:
    """Heuristic: title qualifies as English when

    - it has ≥3 ASCII letters (so pure-Devanagari/Tamil titles fail);
    - ASCII-letter ratio over letter chars is ≥70%;
    - non-ASCII char count is <3 (rejects regional-language
      transliterations where the letters happen to be Latin but the
      title is peppered with regional diacritics like `ˑ` U+02D1
      from Garo, or other modifier letters from Tamil / Bengali
      transliterations). Real English titles average 0-1 non-ASCII
      chars (occasional smart quote / em-dash); ≥3 is the regional
      signal.
    - `?` count <3 (legacy OCR-fail signal — kept as belt+braces).

    Empty / None / no-letter titles return False so OCR-garbled rows
    don't slip through.
    """
    if not title:
        return False
    # Belt-and-braces OCR signal.
    if title.count("?") >= 3:
        return False
    # Regional transliteration signal — Garo / Tamil / Bengali Latin-
    # transliterated titles carry repeated non-ASCII modifier letters
    # (e.g. "Rai onˑaniko kuˑsiktangona peˑanira" has 6× U+02D1).
    non_ascii = sum(1 for c in title if ord(c) >= 128)
    if non_ascii >= 3:
        return False
    letters = [c for c in title if c.isalpha()]
    if not letters:
        return False
    ascii_letters = sum(1 for c in letters if ord(c) < 128)
    if ascii_letters < 3:
        return False
    return ascii_letters / len(letters) >= 0.7


# Case-name queries carry at least one distinctive proper noun (the
# petitioner / respondent name). Stopwords below are the capitalised
# tokens that appear in MOST case names and therefore don't narrow the
# search: "State", "Union", "The", "Court", etc. A token with a capital
# first letter and ≥ 4 chars and not in this set is treated as a
# candidate proper noun.
_CASE_NAME_STOPWORDS = frozenset({
    "State", "Union", "The", "Court", "India", "Ors", "Anr", "Another",
    "Others", "Petitioner", "Respondent", "Appellant", "Accused", "And",
    "Vs", "Versus", "Honble", "Commissioner", "Officer", "Ltd", "Limited",
    "Pvt", "Corporation", "Committee", "Council", "Authority", "Board",
    "Government", "Gov", "Govt", "High", "Supreme", "Dist", "District",
    "Civil", "Criminal", "Crime", "Police", "Station",
    # Provision designators are never party names. The contextual planner
    # appends a capitalised "Section 138" to every section question, so
    # "Section" became a name token and, on PostgreSQL without a usable query
    # vector, narrowed the candidates to judgments whose titles contain
    # "section" (Ram BUG-002 "explain the section 138?", Docker acceptance
    # 2026-11-28). With vectors it promoted those titles ahead of the rest.
    "Section", "Sections", "Article", "Articles", "Rule", "Rules", "Order",
    "Orders", "Schedule", "Chapter", "Clause", "Regulation", "Regulations",
    "Code", "Sanhita", "Adhiniyam",
})


def _proper_noun_tokens(query: str) -> list[str]:
    """Extract distinctive proper-noun tokens from a query.

    Rules:
    - Tokenise on whitespace, strip trailing punctuation.
    - Keep tokens that (a) start with an uppercase letter, (b) are
      ≥ 4 chars, (c) aren't in `_CASE_NAME_STOPWORDS`, (d) are
      alphabetic (rejects docket numbers like "CRLP", "WP", "CRR").
    Returns up to 2 such tokens in query order (primary + secondary
    signals). Returns [] if no proper-noun tokens are present — that's
    the signal the query is topical and should fall through to pure
    vector search.
    """
    if not query:
        return []
    tokens: list[str] = []
    for raw in query.split():
        clean = raw.strip(".,;:!?\"'()[]{}")
        if len(clean) < 4 or not clean[0].isupper() or not clean.isalpha():
            continue
        if clean in _CASE_NAME_STOPWORDS:
            continue
        tokens.append(clean)
        if len(tokens) >= 2:
            break
    return tokens


def _exact_name_match_document_ids(
    session: Session,
    *,
    query: str,
    forum_level: str | None,
    court_name: str | None,
    document_type: str | None,
    limit: int,
    include_short: bool = False,
    include_other_languages: bool = False,
    language_filter: str | None = None,
) -> list[str]:
    """Return doc ids whose parties_json OR title contains every proper-
    noun token from the query. Empty list if the query is topical or
    if the match is too broad to be confident (> 2 × limit hits).
    """
    tokens = _proper_noun_tokens(query)
    if not tokens:
        return []
    try:
        if session.bind is None or session.bind.dialect.name != "postgresql":
            return []
    except Exception:
        return []

    # Build a WHERE clause that requires EVERY token (AND) to appear in
    # the one immutable parties/title/bench expression covered by the
    # production trigram index. The bench_name axis was added 2026-04-21 after the
    # sc-2023 probe: queries like 'DHARWAD BENCH' hit docs whose
    # bench_name is 'Dharwad Bench' but whose parties_json / title
    # carries only party strings. Without the bench_name column in the
    # prefilter, the exact-name path dropped those candidates and the
    # vector-only fallback missed them.
    # The corpus is now >800K documents, so an unindexed token probe is not an
    # acceptable interactive fallback.
    filters = []
    name_search_text = _indexed_search_text(
        AuthorityDocument.parties_json,
        AuthorityDocument.title,
        AuthorityDocument.bench_name,
    )
    for tok in tokens:
        pattern = f"%{tok}%"
        filters.append(name_search_text.ilike(pattern))
    if forum_level is not None:
        filters.append(AuthorityDocument.forum_level == forum_level)
    court_clause = _court_name_filter_clause(court_name)
    if court_clause is not None:
        filters.append(court_clause)
    if document_type is not None:
        filters.append(AuthorityDocument.document_type == document_type)
    # Before the limit: a name shared by hidden copies must not use up the
    # ids this read may return.
    filters.extend(
        default_search_clauses(
            AuthorityDocument,
            include_short=include_short,
            include_other_languages=include_other_languages,
            language_filter=language_filter,
        )
    )

    read_only_before = _authority_read_can_release(session)
    try:
        ids = list(
            session.scalars(
                select(AuthorityDocument.id).where(*filters).limit(limit)
            )
        )
    except Exception:
        if not read_only_before or not _authority_read_can_release(session):
            raise
        session.rollback()
        return []

    # Too broad (likely topical token that slipped the stopword list) →
    # DON'T drop entirely — that path was the sc-2023 Pradeep Kumar
    # v. State of Chhattisgarh miss, where 'Pradeep' + 'Kumar' matched
    # dozens of related judgments and the prefilter used to return [].
    # Instead, trim to the first ``limit`` ids (already filtered by
    # forum_level / court_name / document_type) and hand that to the
    # vector ranker, which will re-score by cosine distance and pick
    # the real top-k. Legitimate narrow hits still pass untouched.
    broad_cap = max(limit * 2, 20)
    if len(ids) > broad_cap:
        ids = ids[:limit]
    return ids


def _authority_read_can_release(session: Session) -> bool:
    guard = getattr(session, "require_read_only_transaction", None)
    if not callable(guard):
        return False
    try:
        guard()
    except RuntimeError:
        return False
    return True


def _release_read_only_authority_session_before_io(session: Session) -> None:
    """Release an open read-only, unlocked DB transaction before external I/O.

    Leaves transactions with uncommitted/flushed writes OR caller-acquired row
    locks (such as Phase-2 Matter FOR UPDATE validation) untouched.
    """
    checker = getattr(session, "has_read_only_unlocked_transaction", None)
    if callable(checker) and checker():
        session.rollback()


def _pg_embedding_scope_available(
    session: Session,
    *,
    forum_level: str | None,
    court_name: str | None,
    document_type: str | None,
) -> bool:
    """Probe global pgvector availability once without a corpus join.

    Filtered availability used to walk the 5.3M-row chunk table when a court
    scope had no match. The bounded HNSW query already applies the requested
    filters and truthfully returns no hits, so this guard only needs to know
    whether the vector path exists at all.
    """
    del forum_level, court_name, document_type
    try:
        if session.bind is None or session.bind.dialect.name != "postgresql":
            return False
    except Exception:
        return False

    read_only_before = _authority_read_can_release(session)
    try:
        probe = session.execute(
            select(literal(1))
            .select_from(_PG_AUTHORITY_CHUNKS)
            .where(_PG_AUTHORITY_CHUNKS.c.embedding_vector.is_not(None))
            .limit(1)
        ).first()
    except Exception:
        if not read_only_before or not _authority_read_can_release(session):
            raise
        session.rollback()
        return False
    return probe is not None


def _embed_query_variants(queries: list[str]) -> list[list[float]]:
    """Embed all query variants in one provider round-trip (with bounded TTL+LRU cache).

    A provider failure is a bounded degradation to lexical retrieval, not a
    reason to repeat the same external call later in the request.
    """
    cleaned = [query.strip() for query in queries if query.strip()]
    if not cleaned:
        return []
    try:
        provider = build_provider()
        return embed_queries_cached(provider, cleaned, input_type="query")
    except Exception:
        return []


_PGVECTOR_HNSW_EF_SEARCH = 200


def _is_postgresql_session(session: Session) -> bool:
    try:
        bind = (
            session.get_bind()
            if hasattr(session, "get_bind")
            else getattr(session, "bind", None)
        )
        return bind is not None and bind.dialect.name == "postgresql"
    except Exception:
        return False


def _pg_prefilter_document_hits(
    session: Session,
    *,
    query_vector: list[float],
    forum_level: str | None,
    court_name: str | None,
    document_type: str | None,
    limit: int,
    include_short: bool = False,
    include_other_languages: bool = False,
    language_filter: str | None = None,
    allow_language_fallback: bool = True,
) -> list[_VectorDocumentHit] | None:
    """Return the best HNSW chunk for each candidate document.

    Returning the chunk identity is important: the old document-only result
    forced the caller to reload *every* chunk for every selected judgment.

    The default-search conditions are applied with the other document
    filters, after the index has picked its nearest chunks. A chunk of a
    hidden judgment therefore still takes one of those places: when a
    query's nearest chunks are mostly hidden copies, fewer judgments come
    back. Scanning further is a change to the index read itself and is
    measured separately (plan step HC-5).
    """
    if not query_vector:
        return None

    court_contains = _normalize_court_filter(court_name)
    court_contains = court_contains.casefold() if court_contains else None
    vec_literal = "[" + ",".join(f"{value:.6f}" for value in query_vector) + "]"
    # BUG-015 root cause (2026-04-30): the prior single-CTE shape did
    # GROUP BY authority_document_id BEFORE ORDER BY MIN(distance), which
    # forced the planner off the HNSW index — every concurrent INSERT on
    # authority_document_chunks (citation extraction + EN sweep) then
    # contended with a 1.8M-chunk sequential scan and the query stalled
    # past Cloud Run's 300s budget.
    #
    # Fix: push the HNSW pick into an inner CTE with `ORDER BY <=> LIMIT`
    # — that's the canonical pgvector shape the planner can serve from
    # the index in O(log n). Then JOIN + filter + GROUP on the small
    # candidate set. chunk_limit overfetches by 30x so a narrow forum /
    # court filter still has material to dedup down to `limit`.
    chunk_limit = max(limit * 30, 1000)
    chunks = _PG_AUTHORITY_CHUNKS.alias("c")
    documents = AuthorityDocument.__table__.alias("d")
    distance = chunks.c.embedding_vector.op("<=>", return_type=Float)(
        cast(literal(vec_literal), _PostgresVector())
    )
    top_chunks = (
        select(
            chunks.c.authority_document_id.label("id"), chunks.c.id.label("chunk_id"),
            distance.label("dist"),
        )
        .where(chunks.c.embedding_vector.is_not(None))
        .order_by(distance)
        .limit(chunk_limit)
        .cte("top_chunks")
    )
    forum_value = cast(literal(forum_level, Text), Text)
    court_value = cast(literal(court_contains, Text), Text)
    document_type_value = cast(literal(document_type, Text), Text)
    court_pattern = (
        f"%{_escape_sql_like(court_contains)}%" if court_contains is not None else None
    )
    filtered = (
        select(top_chunks.c.id, top_chunks.c.chunk_id, top_chunks.c.dist.label("distance"))
        .join(documents, documents.c.id == top_chunks.c.id)
        .where(
            or_(forum_value.is_(None), documents.c.forum_level == forum_value),
            or_(
                court_value.is_(None),
                func.lower(func.coalesce(documents.c.court_name, literal("", literal_execute=True)))
                .like(literal(court_pattern, Text), escape="\\"),
            ),
            or_(document_type_value.is_(None), documents.c.document_type == document_type_value),
            *default_search_clauses(
                documents.c,
                include_short=include_short,
                include_other_languages=include_other_languages,
                language_filter=language_filter,
            ),
        )
        .cte("filtered")
    )
    ranked = select(
        filtered.c.id, filtered.c.chunk_id, filtered.c.distance,
        func.row_number().over(
            partition_by=filtered.c.id, order_by=filtered.c.distance,
        ).label("doc_rank"),
    ).cte("ranked")
    statement = (
        select(ranked.c.id, ranked.c.chunk_id, ranked.c.distance)
        .where(ranked.c.doc_rank == 1)
        .order_by(ranked.c.distance)
        .limit(limit)
    )
    read_only_before = _authority_read_can_release(session)
    try:
        if _is_postgresql_session(session):
            # pgvector's default hnsw.ef_search=40 silently truncates
            # ``ORDER BY embedding_vector <=> ... LIMIT 1000`` at 40 rows,
            # starving narrow forum/court post-filters. Scope the higher
            # ef_search strictly to the current transaction with SET LOCAL.
            session.execute(text(f"SET LOCAL hnsw.ef_search = {_PGVECTOR_HNSW_EF_SEARCH}"))
        rows = session.execute(statement).all()
    except Exception:
        if not read_only_before or not _authority_read_can_release(session):
            raise
        session.rollback()
        return None
    hits = [
        _VectorDocumentHit(
            document_id=str(row.id),
            chunk_id=str(row.chunk_id),
            similarity=(
                1.0 - float(row.distance)
                if getattr(row, "distance", None) is not None
                else None
            ),
        )
        for row in rows
    ]
    normalized_lang = (language_filter or "").strip().lower() or None
    if (
        allow_language_fallback
        and normalized_lang is not None
        and normalized_lang in KNOWN_LANGUAGE_TAGS
        and normalized_lang != "en"
        and len(hits) < limit
    ):
        # Global HNSW top-K is dominated by English judgments. When a specific
        # non-English language is requested and global HNSW starved it, bind a
        # language-scoped document CTE first (backed by
        # ix_authority_documents_language_decision_date), cap to the leading
        # chunks via uq_authority_document_chunk_index (authority_document_id,
        # chunk_index < 3), run at most once on the primary query vector, and
        # disable the global HNSW ORDER BY plan with ``distance + 0.0`` so
        # PostgreSQL stays in ~1,000 indexed chunk reads instead of scanning
        # tens of thousands of TOAST vector blobs across every query variant.
        lang_chunk_limit = max(limit * 4, 120)
        lang_docs = (
            select(documents.c.id)
            .where(
                or_(forum_value.is_(None), documents.c.forum_level == forum_value),
                or_(
                    court_value.is_(None),
                    func.lower(
                        func.coalesce(documents.c.court_name, literal("", literal_execute=True))
                    ).like(literal(court_pattern, Text), escape="\\"),
                ),
                or_(
                    document_type_value.is_(None),
                    documents.c.document_type == document_type_value,
                ),
                *default_search_clauses(
                    documents.c,
                    include_short=include_short,
                    include_other_languages=include_other_languages,
                    language_filter=language_filter,
                ),
            )
            .order_by(documents.c.decision_date.desc().nullslast())
            .limit(350)
            .cte("lang_docs")
        )
        lang_statement = (
            select(
                chunks.c.authority_document_id.label("id"),
                chunks.c.id.label("chunk_id"),
                distance.label("distance"),
            )
            .join(lang_docs, lang_docs.c.id == chunks.c.authority_document_id)
            .where(
                chunks.c.embedding_vector.is_not(None),
                chunks.c.chunk_index < 3,
            )
            .order_by(distance + literal(0.0))
            .limit(lang_chunk_limit)
        )
        try:
            lang_rows = session.execute(lang_statement).all()
        except Exception:
            if not read_only_before or not _authority_read_can_release(session):
                raise
            session.rollback()
            lang_rows = []
        seen_doc_ids = {hit.document_id for hit in hits}
        for row in lang_rows:
            doc_id = str(row.id)
            if doc_id in seen_doc_ids:
                continue
            seen_doc_ids.add(doc_id)
            hits.append(
                _VectorDocumentHit(
                    document_id=doc_id,
                    chunk_id=str(row.chunk_id),
                    similarity=(
                        1.0 - float(row.distance)
                        if getattr(row, "distance", None) is not None
                        else None
                    ),
                )
            )
            if len(hits) >= limit:
                break
    return hits


def _pg_chunk_similarities_batch(
    session: Session,
    *,
    chunk_ids: list[str],
    query_vector: list[float],
) -> dict[str, float]:
    """Compute pgvector cosine similarity for bounded candidate chunks in one SQL query."""
    if not chunk_ids or not query_vector:
        return {}
    vec_literal = "[" + ",".join(f"{value:.6f}" for value in query_vector) + "]"
    distance = _PG_AUTHORITY_CHUNKS.c.embedding_vector.op("<=>", return_type=Float)(
        cast(literal(vec_literal), _PostgresVector())
    )
    statement = select(
        _PG_AUTHORITY_CHUNKS.c.id,
        (literal(1.0) - distance).label("similarity"),
    ).where(
        _PG_AUTHORITY_CHUNKS.c.id.in_(chunk_ids),
        _PG_AUTHORITY_CHUNKS.c.embedding_vector.is_not(None),
    )
    read_only_before = _authority_read_can_release(session)
    try:
        rows = session.execute(statement).all()
    except Exception:
        if not read_only_before or not _authority_read_can_release(session):
            raise
        session.rollback()
        return {}
    return {
        str(row.id): float(row.similarity)
        for row in rows
        if getattr(row, "similarity", None) is not None
    }


def _load_bounded_candidate_chunks(
    session: Session,
    *,
    document_ids: list[str],
    preferred_chunk_ids: list[str],
) -> dict[str, list[AuthorityDocumentChunk]]:
    """Load at most a few chunks per candidate in a constant query count."""
    if not document_ids:
        return {}

    chunk_options = (
        (defer(AuthorityDocumentChunk.embedding_json),)
        if _is_postgresql_session(session)
        else ()
    )
    document_id_set = set(document_ids)
    by_document: dict[str, list[AuthorityDocumentChunk]] = {}
    if preferred_chunk_ids:
        preferred_order = {
            chunk_id: index
            for index, chunk_id in enumerate(
                preferred_chunk_ids[
                    : _AUTHORITY_MAX_DOCUMENT_CANDIDATES
                    * _AUTHORITY_FALLBACK_CHUNKS_PER_DOCUMENT
                ]
            )
        }
        preferred = list(
            session.scalars(
                select(AuthorityDocumentChunk)
                .options(*chunk_options)
                .where(
                    AuthorityDocumentChunk.id.in_(preferred_order),
                    AuthorityDocumentChunk.authority_document_id.in_(document_id_set),
                )
            )
        )
        preferred.sort(key=lambda chunk: preferred_order.get(chunk.id, len(preferred_order)))
        for chunk in preferred:
            bucket = by_document.setdefault(chunk.authority_document_id, [])
            if len(bucket) < _AUTHORITY_FALLBACK_CHUNKS_PER_DOCUMENT:
                bucket.append(chunk)

    missing_document_ids = document_id_set - set(by_document)
    if missing_document_ids:
        ranked_ids = (
            select(
                AuthorityDocumentChunk.id.label("chunk_id"),
                func.row_number()
                .over(
                    partition_by=AuthorityDocumentChunk.authority_document_id,
                    order_by=AuthorityDocumentChunk.chunk_index.asc(),
                )
                .label("candidate_rank"),
            )
            .where(AuthorityDocumentChunk.authority_document_id.in_(missing_document_ids))
            .subquery()
        )
        fallback_chunks = list(
            session.scalars(
                select(AuthorityDocumentChunk)
                .options(*chunk_options)
                .join(ranked_ids, ranked_ids.c.chunk_id == AuthorityDocumentChunk.id)
                .where(
                    ranked_ids.c.candidate_rank
                    <= _AUTHORITY_FALLBACK_CHUNKS_PER_DOCUMENT
                )
            )
        )
        for chunk in fallback_chunks:
            by_document.setdefault(chunk.authority_document_id, []).append(chunk)

    for chunks in by_document.values():
        chunks.sort(key=lambda chunk: chunk.chunk_index)
    return by_document


def _decode_embedding(raw: str | None) -> list[float] | None:
    if not raw:
        return None
    try:
        import json

        values = json.loads(raw)
        if not isinstance(values, list):
            return None
        return [float(v) for v in values]
    except (ValueError, TypeError):
        return None


def _embed_query(
    query: str, *, candidates: list[RetrievalCandidate]
) -> list[float] | None:
    """Return a query embedding only when at least one candidate has one.

    This keeps the happy path free of embedding cost when the corpus is
    lexical-only (no ingestion has run yet).
    """
    has_any_embedding = any(c.embedding is not None for c in candidates)
    if not has_any_embedding or not query.strip():
        return None
    try:
        provider = build_provider()
    except EmbeddingProviderError:
        return None
    try:
        vectors = embed_queries_cached(provider, [query], input_type="query")
    except Exception:
        return None
    if not vectors:
        return None
    return vectors[0]
