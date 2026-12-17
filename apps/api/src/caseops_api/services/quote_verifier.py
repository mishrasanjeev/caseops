"""Universal verbatim quote & proposition polarity entailment verifier (GAP-38).

Deterministic, zero-LLM verification layer for legal citations, drafts,
recommendations, research answers, and workspace assistant outputs:

1. ``extract_quoted_spans`` — extracts quoted legal passages (``>= 20`` chars by
   default) across ASCII double quotes ``"..."``, typographic double quotes
   ``“...”``, and Markdown ``>`` blockquotes while ignoring short defined-term
   labels (e.g. ``"the Act"``, ``"the Company"``).
2. ``verify_quotes_against_sources`` — normalizes whitespace, case, and
   punctuation typography; verifies exact normalized substring matches against
   supplied source texts (``full_text`` / ``snippet`` / ``summary`` / ``text``);
   validates ellipsis-spliced quotes (``...`` / ``…``) across ordered segments
   (``>= 12`` chars each) within a ``<= 2,000``-char window inside the same
   source while scanning the omitted intervening span for polarity-inverting
   qualifiers (flagging ``ellipsis_negation_omitted``); and flags fabricated or
   altered quotes as ``unverified_quote``.
3. ``check_citation_polarity_alignment`` — detects high-confidence legal
   polarity contradictions between an assertion sentence and its cited
   authority excerpt while accounting for double-negatives (e.g. ``"not barred"``,
   ``"cannot be said to be not maintainable"``).
"""
from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class QuoteSource:
    """Normalized view of a source document's text fields for quote/polarity checks."""

    identifier: str
    full_text: str = ""
    snippet: str = ""
    summary: str = ""
    text: str = ""
    aliases: tuple[str, ...] = ()

    def passages(self) -> tuple[str, ...]:
        seen: list[str] = []
        for candidate in (self.full_text, self.text, self.snippet, self.summary):
            cleaned = (candidate or "").strip()
            if cleaned and cleaned not in seen:
                seen.append(cleaned)
        combined_parts = [
            p.strip()
            for p in (self.summary, self.snippet, self.text, self.full_text)
            if p and p.strip()
        ]
        if len(combined_parts) > 1:
            combined = " ".join(combined_parts)
            if combined not in seen:
                seen.append(combined)
        return tuple(seen)


@dataclass(frozen=True)
class QuotedSpan:
    """A quoted passage extracted from generated legal text."""

    text: str
    kind: str  # "inline_quote" | "blockquote"
    start: int
    end: int


@dataclass(frozen=True)
class QuoteCheck:
    """Verification outcome for a single extracted quote."""

    quote: str
    kind: str
    verified: bool
    status: str
    source_identifier: str | None = None
    omitted_qualifier: str | None = None
    message: str = ""


@dataclass(frozen=True)
class QuoteVerificationReport:
    """Aggregated quote verification report over a generated text."""

    checks: tuple[QuoteCheck, ...]

    @property
    def has_quotes(self) -> bool:
        return len(self.checks) > 0

    @property
    def all_verified(self) -> bool:
        return all(c.verified for c in self.checks)

    @property
    def verified_count(self) -> int:
        return sum(1 for c in self.checks if c.verified)

    @property
    def unverified_count(self) -> int:
        return sum(1 for c in self.checks if not c.verified)

    @property
    def unverified_checks(self) -> tuple[QuoteCheck, ...]:
        return tuple(c for c in self.checks if not c.verified)

    @property
    def issues(self) -> tuple[QuoteCheck, ...]:
        return self.unverified_checks


@dataclass(frozen=True)
class PolarityContradiction:
    """High-confidence polarity mismatch between a claim and its cited source."""

    code: str
    concept: str
    claim_text: str
    source_excerpt: str
    claim_polarity: int
    source_polarity: int
    citation: str | None = None
    source_identifier: str | None = None
    message: str = ""


@dataclass(frozen=True)
class PolarityAlignmentResult:
    """Result of checking proposition polarity alignment against cited source(s)."""

    aligned: bool
    reason: str
    contradictions: tuple[PolarityContradiction, ...] = ()

    @property
    def contradicted(self) -> bool:
        return not self.aligned


_MIN_QUOTE_CHARS_DEFAULT = 20
_MIN_ELLIPSIS_SEGMENT_CHARS = 12
_MAX_ELLIPSIS_WINDOW_CHARS = 2000

_BLOCKQUOTE_LINE_RE = re.compile(r"^[ \t]*>[ \t]?(.*)$", re.MULTILINE)
_TRAILING_BLOCKQUOTE_CITE_RE = re.compile(
    r"\s*(?:[-—–]\s*)?\[[^\]\n]{1,120}\]\.?\s*$"
)
_CURLY_QUOTE_RE = re.compile(r"“([^”\r\n]+(?:\r?\n(?!\s*(?:\r?\n|>))[^”\r\n]+)*)”")
_ASCII_QUOTE_RE = re.compile(r'"([^"\r\n]+(?:\r?\n(?!\s*(?:\r?\n|>))[^"\r\n]+)*)"')

_DEFINED_TERM_SUFFIXES = (
    "referred to as",
    "called",
    "defined as",
    "termed as",
    "known as",
    "abbreviated as",
    "denoted as",
)
_FINITE_VERB_HINT_RE = re.compile(
    r"\b(is|are|was|were|be|been|being|shall|will|may|must|can|cannot|could|"
    r"should|would|has|have|had|does|do|did|held|holds|observed|states|stated|"
    r"provides|provided|binds|bind|applies|apply|bars|barred|grants|granted)\b",
    re.IGNORECASE,
)

_EDITORIAL_CASE_BRACKET_RE = re.compile(r"\[([A-Za-z])\]")
_ELLIPSIS_SPLIT_RE = re.compile(
    r"\[\s*(?:\.\s*\.\s*\.+|…+)\s*\]|(?:\.\s*){3,}|…+"
)
_LEADING_ELLIPSIS_RE = re.compile(
    r"^\s*(?:\[\s*(?:\.\s*\.\s*\.+|…+)\s*\]|(?:\.\s*){3,}|…+)"
)
_PRECEDING_NEGATION_TAIL_RE = re.compile(
    r"\b(save\s+and\s+except|cannot|can\s+not|not|never|no|except|unless)\s*$"
)
_OMITTED_NEGATION_RE = re.compile(
    r"\b("
    r"save\s+and\s+except"
    r"|cannot|can\s+not"
    r"|not|never|no|neither|nor"
    r"|impermissible|inapplicable|untenable"
    r"|except|unless"
    r"|distinguishable|distinguished|overruled"
    r")\b"
)

_UNICODE_PUNCT_TABLE = str.maketrans(
    {
        "“": '"',
        "”": '"',
        "„": '"',
        "‟": '"',
        "‘": "'",
        "’": "'",
        "‚": "'",
        "‛": "'",
        "–": "-",
        "—": "-",
        "−": "-",
        "\u00a0": " ",
    }
)
_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_WORD_TOKEN_RE = re.compile(r"[a-z0-9]+")
_INLINE_CITATION_ANCHOR_RE = re.compile(r"\[([^\]\n]{1,120})\]")
_NUMERIC_ANCHOR_RE = re.compile(r"^\s*(\d+)\s*$")


def normalize_for_quote_match(text: str) -> str:
    """Normalize typography, case, punctuation, and whitespace for quote matching."""
    cleaned = _EDITORIAL_CASE_BRACKET_RE.sub(r"\1", text or "")
    cleaned = cleaned.translate(_UNICODE_PUNCT_TABLE)
    cleaned = unicodedata.normalize("NFKD", cleaned)
    cleaned = cleaned.encode("ascii", "ignore").decode("ascii").lower()
    return _NON_ALNUM_RE.sub(" ", cleaned).strip()


def _strip_wrapping_quotes(text: str) -> str:
    stripped = text.strip()
    if len(stripped) >= 2 and (
        (stripped[0] == '"' and stripped[-1] == '"')
        or (stripped[0] == "“" and stripped[-1] == "”")
    ):
        return stripped[1:-1].strip()
    return stripped


def _has_defined_term_paren_context(before: str, after: str) -> bool:
    before_trimmed = before.rstrip()
    paren_idx = before_trimmed.rfind("(")
    if paren_idx == -1:
        return False
    tail_words = before_trimmed[paren_idx + 1 :].lower().split()
    if tail_words not in ([], ["hereinafter"], ["the"], ["hereinafter", "the"]):
        return False
    after_trimmed = after.lstrip()
    if after_trimmed[:1] in {",", ";"}:
        after_trimmed = after_trimmed[1:].lstrip()
    return after_trimmed.startswith(")")


def _is_defined_term_label(
    full_text: str, inner: str, start: int, end: int
) -> bool:
    collapsed = " ".join(inner.split())
    lowered = collapsed.lower()
    if lowered in {"the act", "the company", "the code", "the rules", "the court"}:
        return True
    before = full_text[max(0, start - 60) : start]
    after = full_text[end : min(len(full_text), end + 20)]
    before_norm = " ".join(before.lower().split())
    if len(collapsed) < 80 and before_norm.endswith(_DEFINED_TERM_SUFFIXES):
        if not _FINITE_VERB_HINT_RE.search(collapsed):
            return True
    if (
        len(collapsed) < 60
        and _has_defined_term_paren_context(before, after)
        and not _FINITE_VERB_HINT_RE.search(collapsed)
    ):
        return True
    return False


def extract_quoted_spans(
    text: str, *, min_chars: int = _MIN_QUOTE_CHARS_DEFAULT
) -> list[QuotedSpan]:
    """Extract verbatim quote candidates across ``"..."``, ``“...”``, and ``>`` lines."""
    if not text:
        return []

    spans: list[QuotedSpan] = []
    masked = list(text)

    # 1. Extract Markdown `>` blockquotes (merging consecutive non-empty `>` lines).
    line_matches = list(_BLOCKQUOTE_LINE_RE.finditer(text))
    group: list[re.Match[str]] = []

    def _flush_blockquote(items: list[re.Match[str]]) -> None:
        if not items:
            return
        seg_start = items[0].start()
        seg_end = items[-1].end()
        for idx in range(seg_start, seg_end):
            if masked[idx] != "\n":
                masked[idx] = " "
        joined = " ".join(m.group(1).strip() for m in items if m.group(1).strip())
        joined = _TRAILING_BLOCKQUOTE_CITE_RE.sub("", joined).strip()
        joined = _strip_wrapping_quotes(joined)
        collapsed = " ".join(joined.split())
        if len(collapsed) >= min_chars:
            spans.append(
                QuotedSpan(
                    text=collapsed,
                    kind="blockquote",
                    start=seg_start,
                    end=seg_end,
                )
            )

    for match in line_matches:
        content = match.group(1).strip()
        if not content:
            _flush_blockquote(group)
            group = []
            continue
        if group:
            between = text[group[-1].end() : match.start()]
            if between not in {"\n", "\r\n"}:
                _flush_blockquote(group)
                group = []
        group.append(match)
    _flush_blockquote(group)

    # 2. Extract inline typographic and ASCII double-quoted passages from remaining text.
    masked_text = "".join(masked)
    for pattern in (_CURLY_QUOTE_RE, _ASCII_QUOTE_RE):
        for match in pattern.finditer(masked_text):
            inner = " ".join(match.group(1).split())
            if len(inner) < min_chars:
                continue
            if _is_defined_term_label(masked_text, inner, match.start(), match.end()):
                continue
            spans.append(
                QuotedSpan(
                    text=inner,
                    kind="inline_quote",
                    start=match.start(),
                    end=match.end(),
                )
            )

    spans.sort(key=lambda s: (s.start, s.end))
    return spans


def coerce_quote_sources(
    sources: Sequence[Any],
) -> list[QuoteSource]:
    """Coerce heterogenous source representations into ``QuoteSource`` objects."""
    coerced: list[QuoteSource] = []
    for idx, item in enumerate(sources, start=1):
        if isinstance(item, QuoteSource):
            coerced.append(item)
            continue
        if isinstance(item, str):
            coerced.append(QuoteSource(identifier=f"source-{idx}", full_text=item))
            continue
        if isinstance(item, Mapping):
            identifier = str(
                item.get("identifier")
                or item.get("citation")
                or item.get("neutral_citation")
                or item.get("case_reference")
                or item.get("authority_document_id")
                or item.get("id")
                or item.get("title")
                or f"source-{idx}"
            )
            raw_aliases = item.get("aliases") or ()
            aliases = (
                tuple(str(a) for a in raw_aliases if a)
                if isinstance(raw_aliases, (list, tuple, set))
                else ()
            )
            extra_aliases = tuple(
                str(item[k])
                for k in ("neutral_citation", "case_reference", "id", "citation")
                if item.get(k) and str(item[k]) != identifier
            )
            text_val = str(
                item.get("text")
                or item.get("passage")
                or item.get("excerpt")
                or item.get("untrusted_source_excerpt")
                or item.get("untrusted_excerpt")
                or ""
            )
            coerced.append(
                QuoteSource(
                    identifier=identifier,
                    full_text=str(item.get("full_text") or ""),
                    snippet=str(item.get("snippet") or ""),
                    summary=str(item.get("summary") or ""),
                    text=text_val,
                    aliases=aliases + extra_aliases,
                )
            )
            continue
        # Duck-typed dataclass / ORM object (e.g. citations.SourceDoc or AuthorityDocument).
        identifier = str(
            getattr(item, "identifier", None)
            or getattr(item, "neutral_citation", None)
            or getattr(item, "case_reference", None)
            or getattr(item, "id", None)
            or f"source-{idx}"
        )
        raw_aliases = getattr(item, "aliases", ()) or ()
        aliases = tuple(str(a) for a in raw_aliases if a)
        coerced.append(
            QuoteSource(
                identifier=identifier,
                full_text=str(getattr(item, "full_text", "") or ""),
                snippet=str(getattr(item, "snippet", "") or ""),
                summary=str(getattr(item, "summary", "") or ""),
                text=str(getattr(item, "text", "") or ""),
                aliases=aliases,
            )
        )
    return coerced


def _find_all_occurrences(haystack: str, needle: str) -> list[tuple[int, int]]:
    if not needle or not haystack:
        return []
    hits: list[tuple[int, int]] = []
    pos = 0
    step = len(needle)
    while True:
        idx = haystack.find(needle, pos)
        if idx == -1:
            break
        hits.append((idx, idx + step))
        pos = idx + 1
    return hits


def _find_ordered_chains(
    segment_occurrences: list[list[tuple[int, int]]],
    *,
    max_window: int,
) -> list[list[tuple[int, int]]]:
    """Find ordered non-overlapping segment chains bounded by ``max_window``."""
    if not segment_occurrences or any(not occ for occ in segment_occurrences):
        return []
    chains: list[list[tuple[int, int]]] = [[occ] for occ in segment_occurrences[0]]
    for next_occs in segment_occurrences[1:]:
        extended: list[list[tuple[int, int]]] = []
        for chain in chains:
            first_start = chain[0][0]
            prev_end = chain[-1][1]
            for start, end in next_occs:
                if start < prev_end:
                    continue
                if (end - first_start) <= max_window:
                    extended.append([*chain, (start, end)])
        chains = extended
        if not chains:
            return []
    chains.sort(key=lambda c: c[-1][1] - c[0][0])
    return chains


def _quote_matches_exempt_texts(
    quote_raw: str, normalized_exempt: Sequence[str]
) -> bool:
    if not normalized_exempt:
        return False
    norm_quote = normalize_for_quote_match(quote_raw)
    if not norm_quote:
        return False
    for exempt in normalized_exempt:
        if norm_quote in exempt:
            return True
    if _ELLIPSIS_SPLIT_RE.search(quote_raw):
        parts = [
            normalize_for_quote_match(p)
            for p in _ELLIPSIS_SPLIT_RE.split(quote_raw)
        ]
        segments = [p for p in parts if p]
        if len(segments) >= 2 and all(
            len(s) >= _MIN_ELLIPSIS_SEGMENT_CHARS for s in segments
        ):
            for exempt in normalized_exempt:
                occs = [_find_all_occurrences(exempt, seg) for seg in segments]
                chains = _find_ordered_chains(
                    occs, max_window=_MAX_ELLIPSIS_WINDOW_CHARS
                )
                for chain in chains:
                    gaps = [
                        exempt[chain[i][1] : chain[i + 1][0]]
                        for i in range(len(chain) - 1)
                    ]
                    if not any(_OMITTED_NEGATION_RE.search(g) for g in gaps):
                        return True
    return False


def _verify_single_quote(
    span: QuotedSpan,
    indexed_passages: Sequence[tuple[str, str]],
    normalized_exempt: Sequence[str],
) -> QuoteCheck:
    raw = span.text
    norm_full = normalize_for_quote_match(raw)

    # 1. User-supplied facts exemption (e.g., client notice / contract clause).
    if _quote_matches_exempt_texts(raw, normalized_exempt):
        return QuoteCheck(
            quote=raw,
            kind=span.kind,
            verified=True,
            status="exempt_fact_quote",
            message="Quote matches user-supplied factual context.",
        )

    has_ellipsis = bool(_ELLIPSIS_SPLIT_RE.search(raw))
    has_leading_ellipsis = bool(_LEADING_ELLIPSIS_RE.search(raw))

    # 2. Direct normalized substring check when there is no ellipsis.
    if not has_ellipsis:
        for source_id, passage_norm in indexed_passages:
            if norm_full and norm_full in passage_norm:
                return QuoteCheck(
                    quote=raw,
                    kind=span.kind,
                    verified=True,
                    status="verified",
                    source_identifier=source_id,
                )
        preview = raw[:120] + ("..." if len(raw) > 120 else "")
        return QuoteCheck(
            quote=raw,
            kind=span.kind,
            verified=False,
            status="unverified_quote",
            message=f"Quoted passage could not be verified verbatim in sources: {preview!r}",
        )

    # 3. Ellipsis-spliced quote verification.
    raw_parts = _ELLIPSIS_SPLIT_RE.split(raw)
    segments = [
        norm_seg
        for part in raw_parts
        if (norm_seg := normalize_for_quote_match(part))
    ]

    if not segments:
        return QuoteCheck(
            quote=raw,
            kind=span.kind,
            verified=False,
            status="unverified_quote",
            message="Ellipsis-only quote contains no verifiable text.",
        )

    # Single remaining segment means leading and/or trailing ellipsis only.
    if len(segments) == 1:
        seg = segments[0]
        negated_hit: tuple[str, str] | None = None
        for source_id, passage_norm in indexed_passages:
            for start, _end in _find_all_occurrences(passage_norm, seg):
                if has_leading_ellipsis:
                    prefix_window = passage_norm[max(0, start - 25) : start]
                    neg_match = _PRECEDING_NEGATION_TAIL_RE.search(prefix_window)
                    if neg_match:
                        negated_hit = (source_id, neg_match.group(1))
                        continue
                if len(seg) >= _MIN_ELLIPSIS_SEGMENT_CHARS:
                    return QuoteCheck(
                        quote=raw,
                        kind=span.kind,
                        verified=True,
                        status="ellipsis_verified",
                        source_identifier=source_id,
                    )
        if negated_hit is not None:
            src_id, qual = negated_hit
            return QuoteCheck(
                quote=raw,
                kind=span.kind,
                verified=False,
                status="ellipsis_negation_omitted",
                source_identifier=src_id,
                omitted_qualifier=qual,
                message=(
                    f"Leading ellipsis in quote omits polarity-inverting qualifier "
                    f"{qual!r} in source {src_id!r}."
                ),
            )
        return QuoteCheck(
            quote=raw,
            kind=span.kind,
            verified=False,
            status="unverified_quote",
            message=f"Ellipsis quote could not be verified in sources: {raw[:120]!r}",
        )

    all_segments_long_enough = all(
        len(seg) >= _MIN_ELLIPSIS_SEGMENT_CHARS for seg in segments
    )
    negation_omitted_hit: tuple[str, str] | None = None

    for source_id, passage_norm in indexed_passages:
        occurrences = [_find_all_occurrences(passage_norm, seg) for seg in segments]
        chains = _find_ordered_chains(
            occurrences, max_window=_MAX_ELLIPSIS_WINDOW_CHARS
        )
        for chain in chains:
            omitted_qual: str | None = None
            if has_leading_ellipsis:
                lead_window = passage_norm[max(0, chain[0][0] - 25) : chain[0][0]]
                lead_neg = _PRECEDING_NEGATION_TAIL_RE.search(lead_window)
                if lead_neg:
                    omitted_qual = lead_neg.group(1)
            if omitted_qual is None:
                for idx in range(len(chain) - 1):
                    gap = passage_norm[chain[idx][1] : chain[idx + 1][0]]
                    neg_match = _OMITTED_NEGATION_RE.search(gap)
                    if neg_match:
                        omitted_qual = neg_match.group(1)
                        break
            if omitted_qual is None:
                if all_segments_long_enough:
                    return QuoteCheck(
                        quote=raw,
                        kind=span.kind,
                        verified=True,
                        status="ellipsis_verified",
                        source_identifier=source_id,
                    )
            elif negation_omitted_hit is None:
                negation_omitted_hit = (source_id, omitted_qual)

    if negation_omitted_hit is not None:
        src_id, qual = negation_omitted_hit
        return QuoteCheck(
            quote=raw,
            kind=span.kind,
            verified=False,
            status="ellipsis_negation_omitted",
            source_identifier=src_id,
            omitted_qualifier=qual,
            message=(
                f"Ellipsis splice omits polarity-inverting qualifier {qual!r} "
                f"from source {src_id!r}: {raw[:120]!r}"
            ),
        )

    preview = raw[:120] + ("..." if len(raw) > 120 else "")
    return QuoteCheck(
        quote=raw,
        kind=span.kind,
        verified=False,
        status="unverified_quote",
        message=f"Ellipsis-spliced quote could not be verified in sources: {preview!r}",
    )


def verify_quotes_against_sources(
    text: str,
    sources: Sequence[Any],
    *,
    exempt_texts: Sequence[str] = (),
    min_chars: int = _MIN_QUOTE_CHARS_DEFAULT,
) -> QuoteVerificationReport:
    """Extract and verify all quoted spans in ``text`` against ``sources``."""
    spans = extract_quoted_spans(text, min_chars=min_chars)
    if not spans:
        return QuoteVerificationReport(checks=())

    coerced = coerce_quote_sources(sources)
    indexed_passages: list[tuple[str, str]] = []
    for src in coerced:
        for passage in src.passages():
            norm = normalize_for_quote_match(passage)
            if norm:
                indexed_passages.append((src.identifier, norm))

    normalized_exempt = [
        norm
        for item in exempt_texts
        if item and (norm := normalize_for_quote_match(item))
    ]

    checks = [
        _verify_single_quote(span, indexed_passages, normalized_exempt)
        for span in spans
    ]
    return QuoteVerificationReport(checks=tuple(checks))


# ---------------------------------------------------------------------------
# Proposition Polarity Entailment Check
# ---------------------------------------------------------------------------

_LITOTES_REPLACEMENTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bcannot\s+be\s+disputed\b", re.I), "undisputed"),
    (re.compile(r"\bnot\s+(?:in\s+)?dispute[d]?\b", re.I), "undisputed"),
    (re.compile(r"\bno\s+dispute\b", re.I), "undisputed"),
    (re.compile(r"\bbeyond\s+(?:any\s+|all\s+|reasonable\s+)?doubt\b", re.I), "certainly"),
    (re.compile(r"\bwithout\s+(?:any\s+)?doubt\b", re.I), "certainly"),
    (re.compile(r"\bno\s+doubt\b", re.I), "certainly"),
    (re.compile(r"\bno\s+quarrel\b", re.I), "agreed"),
    (re.compile(r"\bnot\s+unknown\b", re.I), "known"),
    (re.compile(r"\bnot\s+uncommon\b", re.I), "common"),
    (re.compile(r"\bwithout\s+prejudice\b", re.I), "preserving_rights"),
    (
        re.compile(
            r"\bno\s+(?:bar|impediment|prohibition|embargo|obstacle)\s+"
            r"(?:to|against|in|on|for)\b",
            re.I,
        ),
        "permissible for",
    ),
    (re.compile(r"\b(?:does|do|did)\s+not\s+bar\b", re.I), "permits"),
    # Collapse `non-<noun/adj>` compounds so `non` is never misread as a bare clause negator.
    (
        re.compile(
            r"\bnon[-\s]+(signator(?:y|ies)|resident[s]?|obstante|compliance|"
            r"payment|performance|appearance|joinder|filing|maintainable|"
            r"arbitrable|bailable|cognizable|compoundable|binding|est)\b",
            re.I,
        ),
        r"non\1",
    ),
)

_CONTRACTION_REPLACEMENTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bcan't\b", re.I), "cannot"),
    (re.compile(r"\bwon't\b", re.I), "will not"),
    (re.compile(r"\bshan't\b", re.I), "shall not"),
    (re.compile(r"n't\b", re.I), " not"),
)

_CLAUSE_SPLIT_RE = re.compile(
    r"[.!?;\n]+|"
    r"\b(?:however|whereas|while|although|though|but|yet|conversely|"
    r"on\s+the\s+other\s+hand|save\s+and\s+except|except\s+where|unless)\b",
    re.IGNORECASE,
)

_NEGATOR_TOKENS = frozenset(
    {"not", "never", "no", "neither", "nor", "cannot", "hardly", "scarcely"}
)
_MATRIX_REJECTION_VERBS = frozenset(
    {"rejected", "repelled", "negatived", "dismissed", "fallacious", "erroneous", "misconceived"}
)
_POLARITY_STOPWORDS = frozenset(
    {
        "the", "and", "that", "was", "were", "his", "her", "its", "for", "with",
        "not", "never", "no", "cannot", "but", "are", "has", "had", "have",
        "this", "these", "those", "any", "all", "such", "from", "into", "upon",
        "under", "over", "than", "then", "there", "their", "them", "they",
        "which", "who", "whom", "been", "being", "would", "could", "should",
        "shall", "will", "may", "must", "can", "does", "did", "said", "same",
        "court", "case", "matter", "order", "judgment", "hon", "honourable",
        "learned", "held", "holds", "observed", "stated", "states", "also",
    }
)


@dataclass(frozen=True)
class _ConceptRule:
    concept: str
    base_polarity: int  # +1 or -1 (must NOT contain `not`/`no`/`cannot` in pattern)
    pattern: re.Pattern[str]
    context_pattern: re.Pattern[str] | None = None


_CONCEPT_RULES: tuple[_ConceptRule, ...] = (
    # Maintainability
    _ConceptRule(
        "maintainability",
        +1,
        re.compile(r"\b(maintainable|entertainable)\b"),
    ),
    _ConceptRule(
        "maintainability",
        -1,
        re.compile(r"\b(unmaintainable|nonmaintainable)\b"),
    ),
    # Limitation & condonation of delay
    _ConceptRule(
        "limitation",
        +1,
        re.compile(
            r"\b(condonable|condoned|condone|within\s+limitation|within\s+time|"
            r"saved\s+by\s+limitation)\b"
        ),
    ),
    _ConceptRule(
        "limitation",
        -1,
        re.compile(
            r"\b(time\s+barred|timebarred|barred\s+by\s+limitation|"
            r"beyond\s+limitation|out\s+of\s+time|hit\s+by\s+limitation|"
            r"uncondonable)\b"
        ),
    ),
    _ConceptRule(
        "limitation",
        -1,
        re.compile(r"\b(barred)\b"),
        re.compile(r"\b(limitation|delay|time|period|appeal|suit|petition|claim)\b"),
    ),
    # Injunction / stay / bail / interim relief grant vs refusal
    _ConceptRule(
        "relief_grant",
        +1,
        re.compile(r"\b(granted|grant|allowable|entitled)\b"),
        re.compile(r"\b(injunction|stay|bail|relief|interim|restraint)\b"),
    ),
    _ConceptRule(
        "relief_grant",
        -1,
        re.compile(r"\b(refused|denied|declined|vacated|disentitled)\b"),
        re.compile(r"\b(injunction|stay|bail|relief|interim|restraint)\b"),
    ),
    # Binding effect (e.g. arbitration clause binding non-signatories)
    _ConceptRule(
        "binding_effect",
        +1,
        re.compile(r"\b(binds|bind|binding|bound)\b"),
    ),
    _ConceptRule(
        "binding_effect",
        -1,
        re.compile(r"\b(nonbinding|unbound)\b"),
    ),
    # Arbitrability
    _ConceptRule(
        "arbitrability",
        +1,
        re.compile(r"\b(arbitrable)\b"),
    ),
    _ConceptRule(
        "arbitrability",
        -1,
        re.compile(r"\b(nonarbitrable)\b"),
    ),
    # Validity / permissibility / enforceability / admissibility
    _ConceptRule(
        "validity_permissibility",
        +1,
        re.compile(
            r"\b(enforceable|permissible|admissible|sustainable|constitutional|valid)\b"
        ),
    ),
    _ConceptRule(
        "validity_permissibility",
        -1,
        re.compile(
            r"\b(unenforceable|impermissible|inadmissible|unsustainable|"
            r"unconstitutional|invalid|void)\b"
        ),
    ),
    # Statutory / doctrinal applicability & ground availability
    _ConceptRule(
        "applicability",
        +1,
        re.compile(r"\b(applicable|applies|apply|attracted)\b"),
    ),
    _ConceptRule(
        "applicability",
        -1,
        re.compile(r"\b(inapplicable)\b"),
    ),
    _ConceptRule(
        "ground_availability",
        +1,
        re.compile(r"\b(ground)\b"),
        re.compile(r"\b(setting\s+aside|quashing|interference|review|challenge|relief)\b"),
    ),
    # Jurisdiction
    _ConceptRule(
        "jurisdiction",
        +1,
        re.compile(r"\b(jurisdiction)\b"),
    ),
    _ConceptRule(
        "jurisdiction",
        -1,
        re.compile(r"\b(coram\s+non\s+judice)\b"),
    ),
)

_SPECIFIC_DOCTRINAL_CONCEPTS = frozenset(
    {
        "maintainability",
        "limitation",
        "relief_grant",
        "binding_effect",
        "arbitrability",
    }
)


def _prepare_polarity_text(text: str) -> str:
    cleaned = _EDITORIAL_CASE_BRACKET_RE.sub(r"\1", text or "")
    cleaned = cleaned.translate(_UNICODE_PUNCT_TABLE)
    cleaned = _INLINE_CITATION_ANCHOR_RE.sub(" ", cleaned)
    for pattern, repl in _CONTRACTION_REPLACEMENTS:
        cleaned = pattern.sub(repl, cleaned)
    for pattern, repl in _LITOTES_REPLACEMENTS:
        cleaned = pattern.sub(repl, cleaned)
    cleaned = unicodedata.normalize("NFKD", cleaned)
    cleaned = cleaned.encode("ascii", "ignore").decode("ascii").lower()
    return cleaned


def _meaningful_tokens(prepared_text: str) -> frozenset[str]:
    return frozenset(
        tok
        for tok in _WORD_TOKEN_RE.findall(prepared_text)
        if len(tok) >= 3 and tok not in _POLARITY_STOPWORDS
    )


def _count_preceding_negators(clause: str, match_start: int) -> int:
    """Count polarity-inverting tokens before ``match_start`` within ``clause``."""
    prefix = clause[:match_start]
    # Stop at coordinating `and` / `or` only when it separates independent VP/clauses
    # (keep matrix complement clauses like `cannot be said to be not ...` intact).
    tokens = _WORD_TOKEN_RE.findall(prefix)
    if not tokens:
        return 0
    window = tokens[-10:]
    # Trim before a coordinating `and`/`or` if a complete clause precedes it.
    for idx in range(len(window) - 1, -1, -1):
        if window[idx] in {"and", "or"} and idx >= 2:
            window = window[idx + 1 :]
            break
    negations = sum(1 for tok in window if tok in _NEGATOR_TOKENS)
    # Tight pre-nominal `without` / `lacks` / `ousts` (e.g. "without jurisdiction",
    # "lacks jurisdiction").
    tail_two = window[-2:]
    if "without" in tail_two:
        negations += 1
    if any(tok in {"lacks", "lack", "lacking", "ousts", "ousted"} for tok in window[-3:]):
        negations += 1
    # Matrix-clause rejection ("rejected the contention that ...", "erroneous to hold that ...").
    if "that" in window:
        that_idx = window.index("that")
        if any(tok in _MATRIX_REJECTION_VERBS for tok in window[:that_idx]):
            negations += 1
    return negations


def _extract_concept_polarities(prepared_text: str) -> dict[str, set[int]]:
    """Map each detected legal concept to the set of effective polarities (+1/-1)."""
    polarities: dict[str, set[int]] = {}
    clauses = [c.strip() for c in _CLAUSE_SPLIT_RE.split(prepared_text) if c.strip()]
    for clause in clauses:
        norm_clause = " ".join(_WORD_TOKEN_RE.findall(clause))
        if not norm_clause:
            continue
        for rule in _CONCEPT_RULES:
            if rule.context_pattern is not None and not rule.context_pattern.search(
                norm_clause
            ):
                continue
            for match in rule.pattern.finditer(norm_clause):
                neg_count = _count_preceding_negators(norm_clause, match.start())
                effective = rule.base_polarity if (neg_count % 2 == 0) else -rule.base_polarity
                polarities.setdefault(rule.concept, set()).add(effective)
    return polarities


def _compare_claim_and_source_text(
    claim_sentence: str,
    source_text: str,
    *,
    citation: str | None = None,
    source_identifier: str | None = None,
) -> list[PolarityContradiction]:
    prepared_claim = _prepare_polarity_text(claim_sentence)
    prepared_source = _prepare_polarity_text(source_text)
    if not prepared_claim.strip() or not prepared_source.strip():
        return []

    claim_polarities = _extract_concept_polarities(prepared_claim)
    if not claim_polarities:
        return []

    claim_tokens = _meaningful_tokens(prepared_claim)
    source_sentences = [
        s.strip()
        for s in re.split(r"(?<=[.!?])\s+|\n+", source_text)
        if s.strip()
    ] or [source_text.strip()]

    # Select topically overlapping source sentences when multi-sentence excerpt is supplied.
    overlapping_sentences: list[tuple[int, str, str]] = []
    for raw_sent in source_sentences:
        prep_sent = _prepare_polarity_text(raw_sent)
        overlap = len(claim_tokens & _meaningful_tokens(prep_sent))
        if overlap > 0:
            overlapping_sentences.append((overlap, raw_sent, prep_sent))

    if overlapping_sentences:
        relevant_prepared = " . ".join(item[2] for item in overlapping_sentences)
        best_excerpt = max(overlapping_sentences, key=lambda item: item[0])[1]
        max_token_overlap = max(item[0] for item in overlapping_sentences)
    else:
        relevant_prepared = prepared_source
        best_excerpt = source_sentences[0]
        max_token_overlap = 0

    source_polarities = _extract_concept_polarities(relevant_prepared)
    if not source_polarities:
        return []

    contradictions: list[PolarityContradiction] = []
    for concept, c_pols in claim_polarities.items():
        if len(c_pols) != 1:
            # Contrastive claim mentioning both sides is ambiguous; do not false-flag.
            continue
        s_pols = source_polarities.get(concept)
        if not s_pols or len(s_pols) != 1:
            # If the source states both general rule and exception (+1 and -1), allow.
            continue
        claim_pol = next(iter(c_pols))
        source_pol = next(iter(s_pols))
        if claim_pol == source_pol:
            continue
        # Generic concepts ("validity_permissibility", "applicability", "jurisdiction")
        # require >= 1 shared topical content token so unrelated sentences don't collide.
        if concept not in _SPECIFIC_DOCTRINAL_CONCEPTS and max_token_overlap < 1:
            continue
        cite_label = citation or source_identifier or "cited authority"
        claim_dir = "affirmative" if claim_pol > 0 else "negative"
        source_dir = "affirmative" if source_pol > 0 else "negative"
        contradictions.append(
            PolarityContradiction(
                code="polarity_contradiction",
                concept=concept,
                claim_text=claim_sentence.strip(),
                source_excerpt=best_excerpt.strip()[:280],
                claim_polarity=claim_pol,
                source_polarity=source_pol,
                citation=citation,
                source_identifier=source_identifier,
                message=(
                    f"Proposition polarity contradiction on {concept!r} for "
                    f"{cite_label}: claim asserts {claim_dir} proposition while "
                    f"source states {source_dir} holding ({best_excerpt.strip()[:160]!r})."
                ),
            )
        )
    return contradictions


def _citation_sig(text: str) -> frozenset[str]:
    norm = normalize_for_quote_match(text)
    return frozenset(tok for tok in norm.split() if len(tok) >= 2)


def _resolve_anchor_to_source(
    anchor: str, sources: Sequence[QuoteSource]
) -> QuoteSource | None:
    num_match = _NUMERIC_ANCHOR_RE.match(anchor)
    if num_match:
        idx = int(num_match.group(1))
        if 1 <= idx <= len(sources):
            return sources[idx - 1]
        return None
    leading_bracket_num = re.match(r"^\s*(\d+)\b", anchor)
    if leading_bracket_num:
        idx = int(leading_bracket_num.group(1))
        if 1 <= idx <= len(sources):
            return sources[idx - 1]
    query_sig = _citation_sig(anchor)
    if not query_sig:
        return None
    best: tuple[float, QuoteSource | None] = (0.0, None)
    for src in sources:
        for candidate in (src.identifier, *src.aliases):
            sig = _citation_sig(candidate)
            if not sig:
                continue
            overlap = len(query_sig & sig)
            if overlap == 0:
                continue
            coverage = overlap / len(query_sig)
            if (coverage >= 0.5 and overlap >= 2 and coverage > best[0]) or (
                anchor.strip().lower() == candidate.strip().lower()
            ):
                best = (max(coverage, 1.0), src)
    return best[1]


def _split_sentences_with_anchors(text: str) -> list[tuple[str, list[str]]]:
    results: list[tuple[str, list[str]]] = []
    for raw_sentence in re.split(r"(?<=[.!?])\s+|\n+", text or ""):
        sent = raw_sentence.strip()
        if not sent:
            continue
        anchors = [m.group(1).strip() for m in _INLINE_CITATION_ANCHOR_RE.finditer(sent)]
        if anchors:
            results.append((sent, anchors))
    return results


def check_citation_polarity_alignment(
    claim_or_text: str,
    source_or_sources: Any,
    *,
    citation: str | None = None,
) -> PolarityAlignmentResult:
    """Detect high-confidence legal polarity contradictions.

    Supports both:
    - single pair check: ``check_citation_polarity_alignment(claim_sentence, source_text)``
      (where ``source_or_sources`` is a ``str``, ``QuoteSource``, ``SourceDoc``, or ``Mapping``),
    - full document check: ``check_citation_polarity_alignment(body_text, sources_list)``
      resolving inline ``[n]`` / ``[citation]`` anchors to their cited source.
    """
    if isinstance(source_or_sources, (str, QuoteSource, Mapping)) or (
        not isinstance(source_or_sources, Sequence)
    ):
        coerced = coerce_quote_sources([source_or_sources])
        if not coerced:
            return PolarityAlignmentResult(
                aligned=True, reason="no_overlapping_predicate"
            )
        src = coerced[0]
        combined_text = " ".join(src.passages())
        contradictions = _compare_claim_and_source_text(
            claim_or_text,
            combined_text,
            citation=citation,
            source_identifier=src.identifier,
        )
        if contradictions:
            return PolarityAlignmentResult(
                aligned=False,
                reason="polarity_contradiction",
                contradictions=tuple(contradictions),
            )
        return PolarityAlignmentResult(aligned=True, reason="aligned")

    coerced_sources = coerce_quote_sources(source_or_sources)
    if not coerced_sources:
        return PolarityAlignmentResult(aligned=True, reason="no_overlapping_predicate")

    anchored_sentences = _split_sentences_with_anchors(claim_or_text)
    all_contradictions: list[PolarityContradiction] = []
    if anchored_sentences:
        for sentence, anchors in anchored_sentences:
            for anchor in anchors:
                matched_src = _resolve_anchor_to_source(anchor, coerced_sources)
                if matched_src is None:
                    continue
                combined_text = " ".join(matched_src.passages())
                all_contradictions.extend(
                    _compare_claim_and_source_text(
                        sentence,
                        combined_text,
                        citation=f"[{anchor}]",
                        source_identifier=matched_src.identifier,
                    )
                )
    elif len(coerced_sources) == 1:
        only = coerced_sources[0]
        all_contradictions.extend(
            _compare_claim_and_source_text(
                claim_or_text,
                " ".join(only.passages()),
                citation=citation,
                source_identifier=only.identifier,
            )
        )

    if all_contradictions:
        return PolarityAlignmentResult(
            aligned=False,
            reason="polarity_contradiction",
            contradictions=tuple(all_contradictions),
        )
    return PolarityAlignmentResult(aligned=True, reason="aligned")


__all__ = [
    "PolarityAlignmentResult",
    "PolarityContradiction",
    "QuoteCheck",
    "QuoteSource",
    "QuoteVerificationReport",
    "QuotedSpan",
    "check_citation_polarity_alignment",
    "coerce_quote_sources",
    "extract_quoted_spans",
    "normalize_for_quote_match",
    "verify_quotes_against_sources",
]
