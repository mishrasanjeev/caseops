"""Structured extraction for authority documents (Corpus Layer 2).

One Standard call per judgment produces a rich, typed shape that beats
flat-paragraph chunks on legal retrieval:

- Document-level: case_title, judges, parties, advocates, case_number,
  sections_cited, outcome.
- Per-chunk: chunk_role (facts / arguments / reasoning / directions /
  ratio / obiter / procedural / metadata / other), sections_cited,
  authorities_cited, outcome_tag, related_chunk_ids.

The prompt deliberately asks the model to assign a role to every
existing chunk (by ``chunk_index``) rather than re-chunking the text.
That preserves the vector embeddings we've already paid for — we add
typed metadata on top of them, not in place of them.

Idempotent: ``structured_version`` on each row records which pipeline
revision produced the payload. Bumping the version lets a future
prompt tweak invalidate exactly the rows that need re-extraction,
without flushing the entire 13 K corpus.
"""
from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import AuthorityDocument, AuthorityDocumentChunk, ModelRun
from caseops_api.db.session import get_session_factory
from caseops_api.services.llm import (
    PURPOSE_METADATA_EXTRACT,
    GeminiProvider,
    LLMCallContext,
    LLMCompletion,
    LLMDailyCapReachedError,
    LLMMessage,
    LLMProvider,
    LLMProviderError,
    LLMResponseFormatError,
    OpenAIProvider,
    build_provider,
    generate_structured,
)

logger = logging.getLogger(__name__)


def _coerce_str_list(v):  # noqa: ANN001 — pydantic validator signature
    """Accept either a list or a single scalar; return a list of strs.

    Premium sometimes emits ``"M/s X & Ors."`` (a bare string) where the
    schema asks for ``list[str]`` because the model decides "there is
    only one respondent so I don't need a list". We coerce instead of
    rejecting — losing the doc to a list-vs-string nit costs more than
    accepting a one-element list."""
    if v is None or v == "":
        return []
    if isinstance(v, str):
        return [v]
    if isinstance(v, list):
        return [str(x) for x in v if x is not None]
    return [str(v)]


def _coerce_int_list(v):  # noqa: ANN001
    if v is None or v == "":
        return []
    if isinstance(v, int):
        return [v]
    if isinstance(v, list):
        out: list[int] = []
        for x in v:
            try:
                out.append(int(x))
            except (TypeError, ValueError):
                continue
        return out
    try:
        return [int(v)]
    except (TypeError, ValueError):
        return []


def _coerce_to_dict(v):  # noqa: ANN001
    """Coerce nullish / list / non-dict inputs to ``{}``.

    Premium sometimes emits ``advocates: []`` (an empty list) when no
    advocates were named, instead of the expected object/dict. Same
    pattern applies to ``parties``. Treat the empty-container case as
    "no data" and let the nested model populate its defaults."""
    if v is None or v == "":
        return {}
    if isinstance(v, list):
        return {}
    if isinstance(v, dict):
        return v
    return {}


def _coerce_to_optional_str(v):  # noqa: ANN001
    """Accept the shapes gpt-5-mini emits for a single-string field
    and return either a non-empty string or None.

    The recurring real-world failure (2026-05-04, ~10-15% of SC
    judgments) is consolidated appeals where the model produces

        "case_number": [
            "Crl. Appeal No. 2056 of 2014",
            "Crl. Appeal Nos. 2057-58 of 2014",
            "SLP (Crl.) No. 553/2011"
        ]

    against a schema that declares ``case_number: str | None``. Losing
    every consolidated SC appeal to a list-vs-string nit is the wrong
    trade — we want the *content*, not the shape. This validator runs
    before pydantic so the typed schema is happy and the persist code
    (``[:255]``) trims to DB-safe length downstream.

    Coercion rules:

    - ``None`` / ``""``                         -> ``None``
    - ``str``                                   -> stripped, ``None`` if blank
    - ``list`` / ``tuple``                      -> ``"; "``-joined non-empty
                                                   stripped scalar items;
                                                   ``None`` if no items survive
    - ``dict``                                  -> ``None`` (no obvious
                                                   single value to pick;
                                                   discarding is safer than
                                                   guessing the wrong key)
    - any other scalar (int, float, bool, etc.) -> ``str(value)`` stripped
    """
    if v is None:
        return None
    if isinstance(v, str):
        s = v.strip()
        return s or None
    if isinstance(v, (list, tuple)):
        parts: list[str] = []
        for item in v:
            if item is None:
                continue
            if isinstance(item, (list, tuple, dict)):
                # Don't recurse — flattening structured items risks
                # serialising inner dicts as ``{'k': 'v'}``-style
                # debug strings. Drop them; the model should have
                # emitted scalars here.
                continue
            s = str(item).strip()
            if s:
                parts.append(s)
        if not parts:
            return None
        # Trim at item boundaries so pydantic's smallest field cap
        # (``outcome.max_length=240``) does not reject the whole
        # payload when a consolidated appeal list joins past 240
        # chars. case_title (max 800) and case_number (max 480) get
        # the same conservative cap — the persist step in
        # ``extract_and_persist_structured`` trims further to the
        # column-specific DB length (case_title/case_number ``[:255]``,
        # outcome ``[:120]``) before assignment, so a 240-char ceiling
        # here doesn't cost any column data.
        joined = "; ".join(parts)
        if len(joined) > 240:
            while len(parts) > 1 and len("; ".join(parts)) > 240:
                parts.pop()
            joined = "; ".join(parts)
            if len(joined) > 240:
                # Single surviving item is itself too long — hard cut.
                joined = joined[:240]
        return joined
    if isinstance(v, dict):
        return None
    s = str(v).strip()
    return s or None

# Version stamp encodes extraction tier so we never downgrade a
# Premium-annotated doc with a later Standard pass:
#   1 = Standard 4.5 (the budget tier)
#   2 = Premium 4.6 (the premium tier reserved for SC 1990-2025 English)
STANDARD_VERSION = 1
PREMIUM_VERSION = 2
STRUCTURED_VERSION = STANDARD_VERSION  # legacy alias; prefer tier-specific constants

# Layer 2 uses OpenAI gpt-5.1. Provider-neutral tier names describe extraction
# quality/version semantics; both currently resolve to the same hosted model.
# This keeps callers and persisted numeric version stamps stable while making
# the provider choice unambiguous.
#   - Cost visibility via ModelRun + a $20/day cap enforced in
#     ``ensure_daily_cap_not_exceeded`` (env: CASEOPS_LAYER2_DAILY_CAP_USD).
#
# We keep two distinct version stamps so docs annotated under the prior
# Standard/Premium runs aren't silently downgraded by the GPT-5.1 pass: a
# doc with structured_version=PREMIUM_VERSION (=2) still wins over a
# fresh GPT-5.1 (STANDARD_VERSION=1) extraction. Operators who want
# GPT-5.1 to override an old Premium annotation can bump structured_version
# manually via SQL — the safe-by-default is "trust the higher number".
_GPT_5_1 = "gpt-5.1"
_TIER_MODEL: dict[str, str] = {
    "standard": _GPT_5_1,
    "premium": _GPT_5_1,
    "stage_b": "gpt-5-mini",
}
_TIER_VERSION: dict[str, int] = {
    "standard": STANDARD_VERSION,
    "premium": PREMIUM_VERSION,
    "stage_b": STANDARD_VERSION,
}

# OpenAI pricing as of 2026-05 (USD per 1M tokens). Conservative rates
# so the daily cap fires earlier rather than later — exact spend is
# tracked via ModelRun.cost_usd on every call.
_PRICING_USD_PER_MTOK: dict[str, tuple[float, float]] = {
    _GPT_5_1: (2.00, 10.00),
    # Cheaper OpenAI alternatives for Layer-2 A/B testing — verified
    # 2026-05-02 against openai.com/api/pricing.
    "gpt-5":         (1.25, 10.00),
    "gpt-5-mini":    (0.25,  2.00),
    "gpt-5-nano":    (0.05,  0.40),
    "gpt-5.4":       (2.50, 15.00),
    "gpt-5.4-mini":  (0.75,  4.50),
    "gpt-5.4-nano":  (0.20,  1.25),
    # Google Gemini standard PayGo global rates (Jan 2027 standard pricing;
    # conservative upper bounds matching gemini_spend_cap.py).
    "gemini-3.5-flash-lite": (0.30,  2.50),
    "gemini-3.8-flash":      (1.50,  7.50),
    "gemini-4-neon":         (3.75, 15.00),
}

# Default daily spend cap for Layer 2 metadata extraction. Per
# user 2026-05-01 directive: $20/day, env-overridable.
DEFAULT_LAYER2_DAILY_CAP_USD = 20.0


def build_tier_provider(tier: str) -> LLMProvider:
    """Explicit provider for a named tier. Bypasses the per-purpose
    model routing in ``build_provider`` so the triage router can pick
    its tier within a single run.

    Supports both Gemini (production primary via API key or managed Vertex AI
    ADC) and OpenAI (explicit opt-in / legacy tests). Mock/noop providers fall
    back to the per-purpose mock so offline tests need no hosted credentials.
    """
    settings = get_settings()
    if tier not in _TIER_MODEL:
        raise ValueError(f"unknown tier: {tier!r}")
    override = getattr(settings, "llm_model_metadata_extract", None)
    provider_name = (settings.llm_provider or "").lower()
    if provider_name in {"mock", "noop", "off"}:
        return build_provider(purpose=PURPOSE_METADATA_EXTRACT)
    if provider_name == "gemini":
        model = (
            (override or "").strip()
            or (getattr(settings, "llm_model", None) or "").strip()
            or "gemini-3.8-flash"
        )
        effective_gemini_key = (
            getattr(settings, "llm_gemini_api_key", None) or settings.llm_api_key
        )
        managed_project = getattr(settings, "llm_gemini_project", None)
        if not effective_gemini_key and not managed_project:
            raise LLMProviderError(
                "Layer 2 ingest with CASEOPS_LLM_PROVIDER=gemini requires "
                "CASEOPS_LLM_GEMINI_API_KEY, CASEOPS_LLM_GEMINI_PROJECT, or "
                "CASEOPS_LLM_API_KEY."
            )
        if effective_gemini_key:
            return GeminiProvider(
                model=model,
                api_key=effective_gemini_key,
                timeout_seconds=180.0,
            )
        return GeminiProvider(
            model=model,
            project=managed_project,
            location=getattr(settings, "llm_gemini_location", "global"),
            timeout_seconds=180.0,
        )
    if tier == "stage_b":
        model = override or getattr(settings, "corpus_stage_b_model", None) or _TIER_MODEL[tier]
    else:
        model = override or _TIER_MODEL[tier]
    if provider_name != "openai":
        raise LLMProviderError(
            "Layer 2 ingest requires CASEOPS_LLM_PROVIDER='gemini' or 'openai'.",
        )
    api_key = settings.llm_api_key
    if not api_key:
        raise LLMProviderError(
            "Layer 2 ingest requires an OpenAI key. Set "
            "CASEOPS_LLM_API_KEY with CASEOPS_LLM_PROVIDER=openai."
        )
    # 180s timeout matches the prior Premium path — gpt-5.1 with
    # reasoning_effort=low on a 60K-char SC judgment can sit at 60-90s,
    # and a single retry at 180s still fits inside the worker's
    # per-doc budget.
    return OpenAIProvider(
        model=model,
        api_key=api_key,
        timeout_seconds=180.0,
    )


def completion_cost_usd(completion_provider: str, completion_model: str,
                        prompt_tokens: int, completion_tokens: int) -> float:
    """USD cost for one Layer 2 call. Used by the per-doc ModelRun
    row + the daily-cap guard. Returns 0 for unknown
    (provider, model) so an unrecognised entry never blocks the
    pipeline — but it WILL leak the daily cap, so add new (provider,
    model) pairs to ``_PRICING_USD_PER_MTOK`` when introducing one.
    """
    rates = _PRICING_USD_PER_MTOK.get(completion_model)
    if not rates or completion_provider not in {"openai", "gemini"}:
        return 0.0
    input_rate, output_rate = rates
    return (
        prompt_tokens * input_rate / 1_000_000
        + completion_tokens * output_rate / 1_000_000
    )


def _layer2_daily_cap_usd() -> float:
    """Resolve the $/day cap. CASEOPS_LAYER2_DAILY_CAP_USD overrides
    the $20 default."""
    settings = get_settings()
    cap = getattr(settings, "layer2_daily_cap_usd", None)
    if cap is None:
        return DEFAULT_LAYER2_DAILY_CAP_USD
    try:
        cap_f = float(cap)
    except (TypeError, ValueError):
        return DEFAULT_LAYER2_DAILY_CAP_USD
    return cap_f if cap_f > 0 else DEFAULT_LAYER2_DAILY_CAP_USD


def ensure_daily_cap_not_exceeded(session) -> None:  # type: ignore[no-untyped-def]
    """Pre-flight check before every Layer 2 LLM call.

    Sums today's spend by reading every ``model_runs`` row with
    ``purpose='metadata_extract'`` from the current date and
    re-applying the pricing table on its (provider, model,
    prompt_tokens, completion_tokens). ``ModelRun`` does not carry a
    ``cost_usd`` column today; computing inline avoids a schema
    change and stays consistent with how callers compute the per-row
    cost via ``completion_cost_usd``.

    Raises ``LLMProviderError`` when the running total has reached or
    crossed the configured daily cap.
    """
    from sqlalchemy import text
    cap = _layer2_daily_cap_usd()
    rows = session.execute(
        text(
            "SELECT provider, model, prompt_tokens, completion_tokens "
            "FROM model_runs "
            "WHERE purpose = 'metadata_extract' "
            # DATE(created_at) is portable across PG + SQLite.
            "  AND DATE(created_at) = DATE(CURRENT_TIMESTAMP)"
        ),
    ).fetchall()
    spent = 0.0
    for provider, model, prompt_tokens, completion_tokens in rows:
        spent += completion_cost_usd(
            provider, model,
            int(prompt_tokens or 0),
            int(completion_tokens or 0),
        )
    if spent >= cap:
        # ``LLMDailyCapReachedError`` is a typed subclass of
        # ``LLMProviderError`` — the Layer-2 backfill driver
        # (``backfill_corpus_quality._process``) catches it as a
        # hard stop signal, drains in-flight workers, and exits
        # cleanly without marking docs as ordinary failures. A typed
        # subclass beats string-matching on this message text.
        raise LLMDailyCapReachedError(
            f"Layer 2 daily cap reached: ${spent:.2f} spent today "
            f"(cap ${cap:.2f}). Set CASEOPS_LAYER2_DAILY_CAP_USD "
            f"to raise the limit; default is "
            f"${DEFAULT_LAYER2_DAILY_CAP_USD:.0f}."
        )


ChunkRole = Literal[
    "metadata",
    "facts",
    "arguments",
    "reasoning",
    "directions",
    "ratio",
    "obiter",
    "procedural",
    "other",
]

class _Parties(BaseModel):
    appellant: str | None = Field(default=None, max_length=400)
    respondents: list[str] = Field(default_factory=list, max_length=30)

    _coerce_respondents = field_validator("respondents", mode="before")(_coerce_str_list)


class _Advocates(BaseModel):
    appellant_side: list[str] = Field(default_factory=list, max_length=30)
    respondent_side: list[str] = Field(default_factory=list, max_length=30)

    _coerce_a = field_validator("appellant_side", mode="before")(_coerce_str_list)
    _coerce_r = field_validator("respondent_side", mode="before")(_coerce_str_list)


class _ChunkAnnotation(BaseModel):
    # Role is validated as a plain string; service-level ``_clamp_role``
    # normalises it after parsing. Keeping the LLM schema lenient
    # means a slight wording drift (e.g. "fact" vs "facts") doesn't
    # blow up the whole payload for what is a trivial alias.
    chunk_index: int
    role: str = Field(default="other", max_length=40)
    sections_cited: list[str] = Field(default_factory=list, max_length=80)
    authorities_cited: list[str] = Field(default_factory=list, max_length=80)
    outcome_tag: str | None = Field(default=None, max_length=240)
    related_chunk_indexes: list[int] = Field(default_factory=list, max_length=40)

    _coerce_secs = field_validator("sections_cited", mode="before")(_coerce_str_list)
    _coerce_auths = field_validator("authorities_cited", mode="before")(_coerce_str_list)
    _coerce_rel = field_validator("related_chunk_indexes", mode="before")(_coerce_int_list)


class _ExtractionPayload(BaseModel):
    """Shape we ask Standard to emit. Field constraints stay permissive
    so a slightly long judge name / citation list doesn't blow up
    the whole payload; we truncate at persist-time instead."""

    case_title: str | None = Field(default=None, max_length=800)
    judges: list[str] = Field(default_factory=list, max_length=40)
    parties: _Parties = Field(default_factory=_Parties)
    advocates: _Advocates = Field(default_factory=_Advocates)
    case_number: str | None = Field(default=None, max_length=480)
    sections_cited: list[str] = Field(default_factory=list, max_length=120)

    _coerce_judges = field_validator("judges", mode="before")(_coerce_str_list)
    _coerce_doc_secs = field_validator("sections_cited", mode="before")(_coerce_str_list)
    _coerce_parties = field_validator("parties", mode="before")(_coerce_to_dict)
    _coerce_advocates = field_validator("advocates", mode="before")(_coerce_to_dict)
    # Single-string fields: gpt-5-mini routinely emits a list when the
    # underlying judgment has multiple values (consolidated appeals
    # for case_number, multi-line head for case_title, multi-clause
    # disposition for outcome). The validator joins list items rather
    # than rejecting; the persist step trims to the DB-safe length.
    _coerce_case_number = field_validator("case_number", mode="before")(_coerce_to_optional_str)
    _coerce_case_title = field_validator("case_title", mode="before")(_coerce_to_optional_str)
    _coerce_outcome = field_validator("outcome", mode="before")(_coerce_to_optional_str)
    outcome: str | None = Field(default=None, max_length=240)
    chunks: list[_ChunkAnnotation] = Field(default_factory=list, max_length=600)


_VALID_ROLES: frozenset[str] = frozenset(
    {
        "metadata", "facts", "arguments", "reasoning", "directions",
        "ratio", "obiter", "procedural", "other",
    }
)


def _clamp_role(raw: str | None) -> str:
    if not raw:
        return "other"
    lowered = raw.strip().lower()
    if lowered in _VALID_ROLES:
        return lowered
    # Common near-misses from model drift.
    alias = {
        "fact": "facts", "argument": "arguments", "analysis": "reasoning",
        "holding": "ratio", "order": "directions", "disposition": "directions",
        "cover": "metadata", "caption": "metadata", "background": "facts",
        "submissions": "arguments", "contentions": "arguments",
        "conclusion": "reasoning", "prayer": "arguments",
    }
    return alias.get(lowered, "other")


@dataclass
class StructuredExtractionSummary:
    document_id: str
    chunks_annotated: int
    provider: str
    model: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost_usd: float = 0.0
    quality_score: float = 0.0
    quality_issues: tuple[str, ...] = ()
    tier: str = "standard"


def _validate_quality(
    *,
    document: AuthorityDocument,
    payload: _ExtractionPayload,
    chunk_count: int,
    annotated: int,
) -> tuple[float, list[str]]:
    """Cheap structural validator: judge names appear in source text,
    chunk coverage is complete, case_number shape is plausible, title
    is non-empty. No LLM calls. Returns (score 0..1, issues)."""
    issues: list[str] = []
    text = (document.document_text or "")
    text_lower = text.lower()
    if payload.judges:
        missing = [
            j for j in payload.judges
            if j and j.strip().lower().split(",")[0].split()[0] not in text_lower
        ]
        if missing and len(missing) == len(payload.judges):
            issues.append(f"judges_not_in_text:{len(missing)}")
    if chunk_count and annotated < chunk_count:
        issues.append(f"chunks_incomplete:{annotated}/{chunk_count}")
    title = (payload.case_title or "").strip()
    if not title or title.lower().startswith("unknown"):
        issues.append("case_title_missing")
    cn = (payload.case_number or "").strip()
    if cn:
        import re as _re
        if not _re.search(r"(no\.?\s*\d|appeal|petition|writ|sp\b|civ|crl|slp|w\.p\.)",
                         cn.lower()):
            issues.append("case_number_shape")
    checks = 4
    score = max(0.0, (checks - len(issues)) / checks)
    return score, issues


def _build_prompt(
    *, document: AuthorityDocument, chunks: list[AuthorityDocumentChunk]
) -> list[LLMMessage]:
    system = (
        "You label Indian court judgments. You must respond with valid "
        "JSON matching the caller's schema.\n\n"
        "CRITICAL OUTPUT REQUIREMENT: the `chunks` array MUST contain "
        "one object per input chunk — if the input has N chunks, you "
        "emit exactly N chunk annotations with chunk_index 0..N-1. "
        "This is not optional. Empty chunks[] is a defect.\n\n"
        "Do not invent facts. When a doc-level field is not knowable "
        "from the text, leave it null or empty."
    )

    # Cap each chunk excerpt so a 300-chunk judgment fits in the
    # prompt budget. Standard context is 200K tokens; we keep plenty of
    # headroom.
    chunk_block_lines: list[str] = []
    for chunk in chunks:
        excerpt = (chunk.content or "")[:1200]
        chunk_block_lines.append(
            f"[chunk_index={chunk.chunk_index}]\n{excerpt}\n"
        )
    chunk_block = "\n---\n".join(chunk_block_lines)

    n_chunks = len(chunks)
    user = (
        f"This judgment has exactly {n_chunks} chunks (indexes 0 to "
        f"{n_chunks - 1}). Return JSON with:\n"
        "  - doc-level fields: case_title, judges, parties, advocates, "
        "case_number, sections_cited, outcome\n"
        f"  - chunks: array of EXACTLY {n_chunks} annotations, one per "
        f"input chunk, with chunk_index 0 to {n_chunks - 1}.\n\n"
        f"Known: court_name={document.court_name!r}, forum_level="
        f"{document.forum_level!r}, source_reference="
        f"{document.source_reference!r}.\n\n"
        "ROLE (pick one per chunk): metadata, facts, arguments, "
        "reasoning, ratio, obiter, directions, procedural, other.\n"
        "  - metadata    = cover/caption/bench line\n"
        "  - facts       = factual matrix, pleadings\n"
        "  - arguments   = counsel submissions, prayers\n"
        "  - reasoning   = court's analysis\n"
        "  - ratio       = decisive principle\n"
        "  - obiter      = asides not load-bearing\n"
        "  - directions  = operative order / relief\n"
        "  - procedural  = listings, adjournments\n"
        "  - other       = none of the above\n\n"
        "PER-CHUNK fields:\n"
        "  - sections_cited: statute sections referenced (e.g. "
        "'BNS s.318', 'BNSS s.483', 'CrPC s.438', 'CPC O.47 r.1', "
        "'Art. 226'). Normalise obvious variants.\n"
        "  - authorities_cited: case citations referenced "
        "(e.g. 'Gian Singh v. State of Punjab (2012) 10 SCC 303'). "
        "Verbatim — do not invent.\n"
        "  - outcome_tag: fill only when the chunk itself records a "
        "procedural outcome; otherwise null.\n"
        "  - related_chunk_indexes: up to 3 other chunk_index values "
        "topically linked (e.g. reasoning → facts it analyses).\n\n"
        "DOC-LEVEL OUTCOME: short label ('Disposed', 'Appeal allowed', "
        "'Petition dismissed', 'Bail granted', etc.).\n\n"
        "INPUT CHUNKS:\n"
        f"{chunk_block}\n"
        f"Remember: emit exactly {n_chunks} chunk annotations."
    )

    return [
        LLMMessage(role="system", content=system),
        LLMMessage(role="user", content=user),
    ]


def extract_and_persist_structured(
    session: Session,
    *,
    document: AuthorityDocument,
    provider: LLMProvider | None = None,
    tier: str = "standard",
) -> StructuredExtractionSummary:
    """Run the extractor on a single document and persist the payload.

    ``tier`` selects Standard 4.5 (budget) vs Premium 4.6 (premium). The
    resolved tier stamps ``structured_version`` so a later run of the
    same tier skips this doc and a higher tier can still upgrade it.

    Safe to call repeatedly; the second call overwrites the first. The
    caller owns the transaction — we only ``flush``, not ``commit``.
    """
    if (
        getattr(document, "takedown_status", "active") != "active"
        or getattr(document, "sensitivity_status", "public") != "public"
        or getattr(document, "is_substantive_judgment", True) is False
    ):
        return StructuredExtractionSummary(
            document_id=document.id,
            chunks_annotated=0,
            provider="caseops-skip",
            model="none",
            tier=tier,
        )

    chunks = list(
        session.scalars(
            select(AuthorityDocumentChunk)
            .where(AuthorityDocumentChunk.authority_document_id == document.id)
            .order_by(AuthorityDocumentChunk.chunk_index.asc())
        )
    )
    if not chunks:
        logger.warning(
            "document %s has zero chunks; nothing to structure", document.id
        )
        return StructuredExtractionSummary(
            document_id=document.id,
            chunks_annotated=0,
            provider="caseops-skip",
            model="none",
            tier=tier,
        )

    if provider is None:
        try:
            llm = build_tier_provider(tier)
        except (ValueError, LLMProviderError):
            # Corpus enrichment stays on the reviewed OpenAI path; no Gemini fallback.
            llm = build_provider(
                purpose=PURPOSE_METADATA_EXTRACT, availability_fallback=False
            )
    else:
        llm = provider

    messages = _build_prompt(document=document, chunks=chunks)

    # 2026-05-01: enforce the $20/day Layer 2 cap before incurring more
    # spend on this doc. Skipped for mock providers (test path) so unit
    # tests don't need a model_runs table populated.
    if getattr(llm, "name", "") not in {"caseops-mock", "mock"}:
        ensure_daily_cap_not_exceeded(session)

    # Option 1 hard monthly INR ceiling for paid Stage B structured extraction.
    if (
        getattr(llm, "name", "") in {"openai", "gemini", "vertex"}
        and get_settings().effective_corpus_pipeline_budget_enabled
    ):
        from caseops_api.services.corpus_pipeline_budget import (
            CORPUS_STAGE_B_EXTRACT,
            CorpusPipelineBudgetError,
            estimate_stage_b_minor,
            reserve_corpus_stage_spend,
        )

        input_bytes = sum(len((m.content or "").encode("utf-8")) for m in messages)
        resolved_model = str(getattr(llm, "model", None) or _TIER_MODEL.get(tier, _GPT_5_1))
        try:
            reserve_corpus_stage_spend(
                stage=CORPUS_STAGE_B_EXTRACT,
                amount_minor=estimate_stage_b_minor(
                    model=resolved_model,
                    input_bytes=input_bytes,
                    max_output_tokens=16384,
                ),
                units=1,
            )
        except CorpusPipelineBudgetError as exc:
            raise LLMDailyCapReachedError(str(exc)) from exc

    # Audit ledger: every Layer-2 LLM call must produce a row in
    # ``model_runs`` with ``purpose=PURPOSE_METADATA_EXTRACT`` so
    # ``ensure_daily_cap_not_exceeded`` can see today's spend.
    #
    # The audit row is committed in its OWN session, independent of
    # the caller's document transaction. The real production caller
    # (``backfill_corpus_quality._process``) calls
    # ``worker_session.rollback()`` on any exception — including
    # ``LLMResponseFormatError`` — which would wipe a row that we'd
    # only flushed on the caller's session. Independent commit keeps
    # the spend ledger durable across that rollback.
    prompt_hash = hashlib.sha256(
        json.dumps(
            [{"role": m.role, "content": m.content} for m in messages],
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()
    captured_run_id: list[str] = []

    def _on_model_run(
        completion: LLMCompletion,
        _ctx: LLMCallContext,
        _msgs: list[LLMMessage],
    ) -> None:
        audit_session = get_session_factory()()
        try:
            run = ModelRun(
                company_id=None,
                matter_id=None,
                actor_membership_id=None,
                purpose=PURPOSE_METADATA_EXTRACT,
                provider=completion.provider,
                model=completion.model,
                prompt_hash=prompt_hash,
                prompt_tokens=completion.prompt_tokens,
                completion_tokens=completion.completion_tokens,
                latency_ms=completion.latency_ms,
                status="ok",
                error=None,
            )
            audit_session.add(run)
            audit_session.commit()
            captured_run_id.append(run.id)
        finally:
            audit_session.close()

    try:
        payload, completion = generate_structured(
            llm,
            schema=_ExtractionPayload,
            messages=messages,
            context=LLMCallContext(
                tenant_id=None,
                matter_id=None,
                purpose="authority.structured_extraction",
            ),
            temperature=0.0,
            # 16384 (vs the prior 8192) gives Premium headroom on the
            # longest SC judgments. Empirically a handful of 100K+
            # char docs were truncating mid-string at 8192, throwing
            # JSONDecodeError("Unterminated string") and wasting the
            # whole call. Premium 4.6 supports up to 64K output; 16K
            # is a comfortable middle. Cost impact is small: the
            # output cap is *bounded* by what the model emits, not
            # always paid; only docs that previously truncated will
            # spend more, and they're the ones we couldn't use before.
            max_tokens=16384,
            on_model_run=_on_model_run,
        )
    except LLMResponseFormatError as exc:
        # The hook fired and committed an ``ok`` row before parse
        # failed. Promote that row to ``format_error`` in a fresh
        # session so the update survives the caller's rollback.
        if captured_run_id:
            audit_session = get_session_factory()()
            try:
                row = audit_session.get(ModelRun, captured_run_id[0])
                if row is not None:
                    row.status = "format_error"
                    row.error = str(exc)[:500]
                    audit_session.commit()
            finally:
                audit_session.close()
        logger.exception("structured extraction returned malformed JSON for %s", document.id)
        raise

    if not captured_run_id:
        # The hook is wrapped in a soft try/except inside
        # ``generate_structured`` so it cannot tank an unrelated
        # caller's pipeline. For Layer-2 the contract is the
        # opposite: if we cannot record the audit row, we refuse to
        # proceed — otherwise the daily cap is blind and a future
        # billing reconciliation has no ledger to compare to.
        raise LLMProviderError(
            "Layer-2 audit row was not recorded; refusing to persist "
            f"structured payload for document {document.id}"
        )

    # Doc-level fields — only overwrite if the new value is non-empty;
    # preserve any values set by earlier passes (e.g. metadata_extract
    # pulled neutral_citation already).
    if payload.case_title and payload.case_title.strip():
        document.title = payload.case_title.strip()[:255]
    if payload.judges:
        document.judges_json = json.dumps(payload.judges, ensure_ascii=False)
        if not document.bench_name:
            document.bench_name = ", ".join(payload.judges)[:255]
    document.parties_json = json.dumps(
        payload.parties.model_dump(), ensure_ascii=False
    )
    document.advocates_json = json.dumps(
        payload.advocates.model_dump(), ensure_ascii=False
    )
    if payload.case_number and not document.case_reference:
        document.case_reference = payload.case_number[:255]
    if payload.case_number:
        document.case_number = payload.case_number[:255]
    if payload.sections_cited:
        document.sections_cited_json = json.dumps(
            payload.sections_cited, ensure_ascii=False
        )
    if payload.outcome:
        document.outcome_label = payload.outcome[:120]
    document.structured_version = _TIER_VERSION.get(tier, STANDARD_VERSION)
    session.add(document)

    # Per-chunk annotations. Primary match: LLM emits chunk_index that
    # lines up with the DB chunk_index. Fallback: if fewer annotations
    # than chunks, or the indexes are off-by-one (some models count
    # from 1), fall back to positional matching — pair the i-th
    # annotation with the i-th chunk. Silent drop was leaving 100%
    # of chunks unrolled on one model's output; positional fallback
    # recovers it cleanly.
    by_index: dict[int, _ChunkAnnotation] = {
        a.chunk_index: a for a in payload.chunks
    }
    ordered_annotations = sorted(payload.chunks, key=lambda a: a.chunk_index)
    matched_via_index = sum(
        1 for c in chunks if c.chunk_index in by_index
    )
    use_positional = (
        len(payload.chunks) > 0
        and matched_via_index < len(chunks) // 2
    )
    logger.info(
        "document %s: %d chunks, %d annotations returned, "
        "%d matched via chunk_index, positional_fallback=%s",
        document.id,
        len(chunks),
        len(payload.chunks),
        matched_via_index,
        use_positional,
    )
    annotated = 0
    for i, chunk in enumerate(chunks):
        ann = by_index.get(chunk.chunk_index)
        if ann is None and use_positional and i < len(ordered_annotations):
            ann = ordered_annotations[i]
        if ann is None:
            continue
        chunk.chunk_role = _clamp_role(ann.role)
        if ann.sections_cited:
            chunk.sections_cited_json = json.dumps(
                ann.sections_cited, ensure_ascii=False
            )
        if ann.authorities_cited:
            chunk.authorities_cited_json = json.dumps(
                ann.authorities_cited, ensure_ascii=False
            )
        if ann.outcome_tag:
            chunk.outcome_tag = ann.outcome_tag[:120]
        if ann.related_chunk_indexes:
            chunk.related_chunk_ids_json = json.dumps(
                ann.related_chunk_indexes, ensure_ascii=False
            )
        session.add(chunk)
        annotated += 1
    session.flush()

    cost = completion_cost_usd(
        completion.provider, completion.model,
        completion.prompt_tokens, completion.completion_tokens,
    )
    score, issues = _validate_quality(
        document=document, payload=payload,
        chunk_count=len(chunks), annotated=annotated,
    )
    return StructuredExtractionSummary(
        document_id=document.id,
        chunks_annotated=annotated,
        provider=completion.provider,
        model=completion.model,
        prompt_tokens=completion.prompt_tokens,
        completion_tokens=completion.completion_tokens,
        cost_usd=cost,
        quality_score=score,
        quality_issues=tuple(issues),
        tier=tier,
    )


__all__ = [
    "ChunkRole",
    "STANDARD_VERSION",
    "PREMIUM_VERSION",
    "STRUCTURED_VERSION",
    "StructuredExtractionSummary",
    "build_tier_provider",
    "completion_cost_usd",
    "extract_and_persist_structured",
]
