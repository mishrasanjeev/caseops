"""Citation verification for CaseOps AI outputs.

A recommendation, brief, or draft that cites an authority must survive a check
that the cited label actually maps to a known source **and** that the claim
being supported is visibly present in that source. This service keeps that
check close to the shape of our data so callers can fail-closed when a claim
is unverifiable — which, per PRD §11.5 and §17.4, is the product default.

The verifier is tolerant of real-world legal citation noise: punctuation,
case, paragraph marks, and curly quotes do not affect matching. But it is
strict about the substance — you cannot pass verification with a citation
that never mentions the claim.
"""
from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from caseops_api.services.quote_verifier import (
    PolarityAlignmentResult,
    PolarityContradiction,
    QuoteCheck,
    QuoteVerificationReport,
    check_citation_polarity_alignment,
    coerce_quote_sources,
    verify_quotes_against_sources,
)


@dataclass(frozen=True)
class SourceDoc:
    """A retrieved source that could support a claim.

    ``identifier`` is whatever the caller uses in its output (case reference,
    neutral citation, internal doc id). ``aliases`` lets a single source be
    cited in multiple equivalent phrasings (e.g., the short and long forms
    of a case name) without breaking verification.
    """

    identifier: str
    text: str
    aliases: tuple[str, ...] = ()


@dataclass(frozen=True)
class Claim:
    citation: str
    proposition: str | None = None


@dataclass(frozen=True)
class CitationCheck:
    claim: Claim
    source: SourceDoc | None
    verified: bool
    reason: str
    warnings: tuple[str, ...] = ()


@dataclass(frozen=True)
class VerificationReport:
    checks: tuple[CitationCheck, ...]
    warnings: tuple[str, ...] = ()

    @property
    def verified_count(self) -> int:
        return sum(1 for c in self.checks if c.verified)

    @property
    def unverified_count(self) -> int:
        return len(self.checks) - self.verified_count

    @property
    def all_verified(self) -> bool:
        return len(self.checks) > 0 and self.verified_count == len(self.checks)

    @property
    def has_any_verified(self) -> bool:
        return self.verified_count > 0


@dataclass(frozen=True)
class TextGroundingReport:
    """Canonical grounding report across quotes, inline citations, and polarity."""

    quote_report: QuoteVerificationReport
    polarity_result: PolarityAlignmentResult
    citation_report: VerificationReport
    warnings: tuple[str, ...] = ()

    @property
    def verified(self) -> bool:
        quotes_ok = self.quote_report.all_verified
        polarity_ok = self.polarity_result.aligned
        citations_ok = (
            len(self.citation_report.checks) == 0
            or self.citation_report.all_verified
        )
        return quotes_ok and polarity_ok and citations_ok

    @property
    def quote_checks(self) -> tuple[QuoteCheck, ...]:
        return self.quote_report.checks

    @property
    def unverified_quotes(self) -> tuple[QuoteCheck, ...]:
        return self.quote_report.unverified_checks

    @property
    def polarity_contradictions(self) -> tuple[PolarityContradiction, ...]:
        return self.polarity_result.contradictions


_WORD_RE = re.compile(r"[a-z0-9]+")
# Source resolver: the recommendations prompt numbers each retrieved authority
# and instructs the model to prefix every citation with the matching bracket tag.
# When the prefix lands, we resolve by index - deterministic, and it survives the
# model paraphrasing the case name. It answers "which source is this?" and
# nothing more; the resolved source still has to clear the proposition gate.
_BRACKET_TAG_RE = re.compile(r"^\s*\[(\d+)\]")

# EH-SGR-07: the proposition gate's docstring promised "non-stopword tokens" but
# no such list existed, and the length>=3 cut keeps "the", "and", "that", "was".
# Function words plus the legal boilerplate that appears in nearly every Indian
# judgment, so overlap has to come from the substance of the proposition rather
# than from words two unrelated documents share by construction.
_STOPWORDS = frozenset(
    {
        "the", "and", "that", "was", "were", "his", "her", "its", "for", "with",
        "not", "but", "are", "has", "had", "have", "this", "these", "those",
        "any", "all", "such", "from", "into", "upon", "under", "over", "than",
        "then", "there", "their", "them", "they", "which", "who", "whom", "been",
        "being", "would", "could", "should", "shall", "will", "may", "must",
        "also", "only", "other", "some", "more", "most", "said", "same",
        # Boilerplate that carries no discriminating power in a judgment.
        "court", "case", "matter", "order", "judgment", "para", "paragraph",
        "hon", "honourable", "learned", "counsel", "appeal", "petition",
    }
)


def _normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text)
    text = text.encode("ascii", "ignore").decode("ascii")
    return text.lower()


def _tokens(text: str) -> list[str]:
    return _WORD_RE.findall(_normalize(text))


def _citation_signature(text: str) -> frozenset[str]:
    return frozenset(tok for tok in _tokens(text) if len(tok) >= 2)


def _bracket_tag_lookup(
    citation: str, sources: list[SourceDoc]
) -> SourceDoc | None:
    match = _BRACKET_TAG_RE.match(citation)
    if not match:
        return None
    n = int(match.group(1))
    if 1 <= n <= len(sources):
        return sources[n - 1]
    return None


def _match_source(
    citation: str, sources: list[tuple[frozenset[str], SourceDoc]]
) -> SourceDoc | None:
    query = _citation_signature(citation)
    if not query:
        return None
    best: tuple[float, SourceDoc | None] = (0.0, None)
    for signature, doc in sources:
        if not signature:
            continue
        overlap = len(query & signature)
        if overlap == 0:
            continue
        # BUG-024 (Ram 2026-04-27 reopen of BUG-015): the prior 0.7
        # coverage floor rejected valid citations whenever the LLM
        # paraphrased the source identifier (e.g. "M.P." vs
        # "Madhya Pradesh", or dropping a middle name from the case
        # title). Lowering to 0.5 + requiring overlap >= 2 tokens
        # keeps it strict enough to fail on truly fabricated cites
        # but tolerates model-side abbreviation/expansion.
        coverage = overlap / len(query)
        if coverage >= 0.5 and overlap >= 2 and coverage > best[0]:
            best = (coverage, doc)
    return best[1]


def _index_sources(
    sources: list[SourceDoc],
) -> list[tuple[frozenset[str], SourceDoc]]:
    index: list[tuple[frozenset[str], SourceDoc]] = []
    for source in sources:
        index.append((_citation_signature(source.identifier), source))
        for alias in source.aliases:
            index.append((_citation_signature(alias), source))
    return index


def verify_citations(
    claims: list[Claim],
    sources: list[SourceDoc],
    *,
    verify_quotes: bool = False,
    check_polarity: bool = True,
) -> VerificationReport:
    """Return a report for every ``Claim``.

    - If the citation cannot be matched to any source, the claim is
      unverified with reason ``unknown_source``.
    - If it matches, and a ``proposition`` was provided, the proposition must
      share topical overlap with the source text: at least two DISTINCT
      non-stopword tokens (length >= 3) appearing in the source.

      Be precise about what this is. It is a **topicality filter**, not a
      support check. The comparison is bag-of-words and order-insensitive, so it
      cannot distinguish "X is a ground" from "X is not a ground" - a negated
      proposition shares every content word with the holding it contradicts.
      Describing a passing result as "the source supports the claim" overstates
      it; the honest reading is "the proposition is on-topic with the source".
      Closing that gap needs an entailment or quoted-span mechanism.

      ``source.text`` is also not the judgment. Both production callers build it
      as ``title + summary + snippet``, and the snippet is a query-relevant
      excerpt, so a proposition grounded deep in the body of a judgment but
      absent from its summary can fail. That is a false-negative risk, not a
      false-positive one - the gate stays fail-closed - but it means a rejection
      reads as "not supported by the retrieved excerpt", not "not supported by
      this authority".
    - If the citation matches and no proposition was provided, the claim is
      verified as a bare citation (``bare_citation``).
    """
    index = _index_sources(sources)
    checks: list[CitationCheck] = []
    for claim in claims:
        # EH-SGR-07: the bracket tag RESOLVES a source; it is not a verdict.
        # It used to short-circuit straight to verified=True, so a citation of
        # the form "[1] <anything>" passed unconditionally - and because both
        # production prompts hard-require the tag, that was the only path
        # production ever took. "Verified" meant "the model emitted an in-range
        # list index". The tag now feeds the same gate as any other match.
        #
        # Tag before text, deliberately. An earlier draft of this change tried
        # text-first, reasoning that a model which names the case correctly but
        # miscounts the list should not have its citation checked against
        # someone else's judgment.
        #
        # The reason to prefer the tag is narrower than "it fails closed", and
        # it is worth stating precisely, because the tempting version is false.
        # Measured, not assumed: a miscounted tag between two sibling judgments
        # does NOT get rejected. It resolves to the wrong sibling and the
        # proposition VERIFIES against it, because the gate is polarity-blind
        # (see the docstring) and a judgment shares almost all its vocabulary
        # with the judgment that overturned it. Neither ordering catches that.
        #
        # What separates them is where the ambiguity comes from:
        #
        #   - Text-first is ambiguous BY CONSTRUCTION. `_match_source` scores
        #     coverage as overlap/len(query) with no stopword filter, so "State
        #     of Punjab v. Rakesh Kumar" scores 1.0 against both the 2018 High
        #     Court judgment and the 2021 Supreme Court judgment that set it
        #     aside; the tie-break is retrieval order. The resolution is wrong
        #     even when the model did everything right, and repeat litigants and
        #     same-case-different-stage pairs are routine in an Indian corpus.
        #   - Tag-first is deterministic and follows the model's explicit
        #     pointer into a list we numbered. It can still be wrong, but only
        #     when the model itself was wrong.
        #
        # So: trust the tag when it resolves - both production prompts
        # hard-require it - and fall back to the text match for citations that
        # carry no usable tag. Do not read this as safety against
        # mis-attribution between siblings; that needs the entailment mechanism
        # the docstring calls for.
        source = _bracket_tag_lookup(claim.citation, sources)
        if source is None:
            source = _match_source(claim.citation, index)
        if source is None:
            checks.append(
                CitationCheck(
                    claim=claim, source=None, verified=False, reason="unknown_source"
                )
            )
            continue
        if claim.proposition is None:
            checks.append(
                CitationCheck(
                    claim=claim, source=source, verified=True, reason="bare_citation"
                )
            )
            continue
        source_tokens = set(_tokens(source.text))
        if not source_tokens:
            # We hold the source but have no text to check against (retrieval
            # returned an identifier with no title/summary/snippet). Fail closed
            # per PRD 11.5, but say WHICH thing failed - calling this
            # "proposition_not_supported" would blame the claim for a gap on our
            # side, and would hide a retrieval regression behind a wall of
            # apparently-ungrounded citations.
            checks.append(
                CitationCheck(
                    claim=claim,
                    source=source,
                    verified=False,
                    reason="source_text_unavailable",
                )
            )
            continue
        # EH-SGR-07: `meaningful` used to be a list built from an unfiltered
        # token stream, so the gate had two independent holes. The same token
        # counted twice satisfied the two-token rule, and there was no stopword
        # list at all despite the docstring promising one - so a proposition
        # containing "the" twice verified against any source containing "the".
        # Count DISTINCT, non-stopword tokens.
        claim_tokens = [
            tok
            for tok in _tokens(claim.proposition)
            if len(tok) >= 3 and tok not in _STOPWORDS
        ]
        meaningful = {tok for tok in claim_tokens if tok in source_tokens}
        if len(meaningful) >= 2:
            if verify_quotes:
                quote_report = verify_quotes_against_sources(
                    claim.proposition, [source]
                )
                if not quote_report.all_verified:
                    first_issue = quote_report.unverified_checks[0]
                    q_warnings = tuple(
                        c.message for c in quote_report.unverified_checks if c.message
                    )
                    checks.append(
                        CitationCheck(
                            claim=claim,
                            source=source,
                            verified=False,
                            reason=first_issue.status,
                            warnings=q_warnings,
                        )
                    )
                    continue
            if check_polarity:
                polarity = check_citation_polarity_alignment(
                    claim.proposition,
                    source.text,
                    citation=claim.citation,
                )
                if polarity.contradicted:
                    p_warnings = tuple(
                        c.message for c in polarity.contradictions if c.message
                    )
                    checks.append(
                        CitationCheck(
                            claim=claim,
                            source=source,
                            verified=False,
                            reason="polarity_contradiction",
                            warnings=p_warnings,
                        )
                    )
                    continue
            checks.append(
                CitationCheck(
                    claim=claim,
                    source=source,
                    verified=True,
                    reason="proposition_supported",
                )
            )
        else:
            checks.append(
                CitationCheck(
                    claim=claim,
                    source=source,
                    verified=False,
                    reason="proposition_not_supported",
                )
            )
    report_warnings = tuple(w for check in checks for w in check.warnings)
    return VerificationReport(checks=tuple(checks), warnings=report_warnings)


_INLINE_ANCHOR_RE = re.compile(r"\[([^\]\n]{1,120})\]")
_NUMERIC_ONLY_RE = re.compile(r"^\s*\d+\s*$")


def verify_text_grounding(
    text: str,
    sources: Sequence[Any],
    *,
    exempt_texts: Sequence[str] = (),
    verify_quotes: bool = True,
    check_polarity: bool = True,
    min_quote_chars: int = 20,
) -> TextGroundingReport:
    """Canonical grounding check for free-form legal prose against retrieved sources.

    Combines verbatim/ellipsis quote verification, inline bracket-citation
    resolution + topical grounding, and proposition polarity entailment into a
    single deterministic report shared across drafting, workspace assistant,
    recommendations, and hearing packs.
    """
    coerced_sources = coerce_quote_sources(sources)
    source_docs = [
        SourceDoc(
            identifier=src.identifier,
            text=" ".join(src.passages()),
            aliases=src.aliases,
        )
        for src in coerced_sources
    ]

    quote_report = (
        verify_quotes_against_sources(
            text,
            coerced_sources,
            exempt_texts=exempt_texts,
            min_chars=min_quote_chars,
        )
        if verify_quotes
        else QuoteVerificationReport(checks=())
    )

    polarity_result = (
        check_citation_polarity_alignment(text, coerced_sources)
        if check_polarity
        else PolarityAlignmentResult(aligned=True, reason="aligned")
    )

    source_index = _index_sources(source_docs)
    claims: list[Claim] = []
    for raw_sentence in re.split(r"(?<=[.!?])\s+|\n+", text or ""):
        sent = raw_sentence.strip()
        if not sent:
            continue
        anchors = [m.group(1).strip() for m in _INLINE_ANCHOR_RE.finditer(sent)]
        if not anchors:
            continue
        cleaned_prop = _INLINE_ANCHOR_RE.sub(" ", sent).strip()
        for anchor in anchors:
            if len(anchor) == 1 and anchor.isalpha():
                # Editorial case-bracket like `[T]he` is not a citation.
                continue
            is_numeric = bool(_NUMERIC_ONLY_RE.match(anchor))
            cite_token = f"[{anchor}]" if is_numeric else anchor
            if is_numeric or _match_source(anchor, source_index) is not None:
                claims.append(
                    Claim(
                        citation=cite_token,
                        proposition=cleaned_prop or None,
                    )
                )

    citation_report = verify_citations(
        claims,
        source_docs,
        verify_quotes=False,
        check_polarity=check_polarity,
    )

    warnings: list[str] = []
    for q_issue in quote_report.unverified_checks:
        if q_issue.message and q_issue.message not in warnings:
            warnings.append(q_issue.message)
    for p_issue in polarity_result.contradictions:
        if p_issue.message and p_issue.message not in warnings:
            warnings.append(p_issue.message)
    for c_warn in citation_report.warnings:
        if c_warn and c_warn not in warnings:
            warnings.append(c_warn)

    return TextGroundingReport(
        quote_report=quote_report,
        polarity_result=polarity_result,
        citation_report=citation_report,
        warnings=tuple(warnings),
    )


__all__ = [
    "Claim",
    "CitationCheck",
    "SourceDoc",
    "TextGroundingReport",
    "VerificationReport",
    "verify_citations",
    "verify_text_grounding",
]
