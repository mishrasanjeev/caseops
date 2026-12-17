"""Post-generation validators for drafting outputs.

Each validator is a pure function that inspects the LLM's structured
response (body + citation list) and returns zero or more
``DraftFinding`` objects. The drafting service aggregates findings and
exposes them on the persisted ``DraftVersion.summary`` prefix plus logs
them for audit. They do NOT fail closed — the review workflow is the
backstop. A finding is a signal for the reviewing partner, not a
hard block.

Validators are intentionally deterministic and regex-only so a bad
draft cannot hide behind LLM stochasticity at validation time. They
target the three failure modes observed on the bail-application probe
(2026-04-18 session log, Thread A):

- statute confusion (BNS vs BNSS) — the draft ascribed a procedural
  section to the substantive code;
- un-grounded propositions — "cited authorities" that never appear in
  the body text;
- UUID leakage — UUIDs from the retrieved authorities surfacing in
  body prose when no neutral citation was available.
"""
from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from caseops_api.services.quote_verifier import (
    QuoteSource,
    check_citation_polarity_alignment,
    coerce_quote_sources,
    normalize_for_quote_match,
    verify_quotes_against_sources,
)

Severity = str  # "info" | "warning" | "blocker"


@dataclass(frozen=True)
class DraftFinding:
    code: str
    severity: Severity
    message: str


_BAIL_TERMS = re.compile(r"\b(bail|anticipatory bail|default bail)\b", re.I)
_BNS_SECTION = re.compile(
    r"\b(Section\s+(\d+)|s\.\s*(\d+))\b.{0,60}?Bharatiya\s+Nyaya\s+Sanhita", re.I
)
# Match either: (a) Section N + "Bharatiya Nagarik Suraksha" within
# 60 chars (verbose form), OR (b) "BNSS" within 60 chars of Section N
# in either order — covers "BNSS s.482", "Section 482 of BNSS",
# "BNSS, 2023, Section 482", etc. Pre-fix the regex required the
# verbose form ONLY, which produced false-positive
# `bail_missing_bnss_reference` warnings on every bail draft that
# used the standard abbreviation (the dominant practice).
_BNSS_SECTION = re.compile(
    r"""(?ix)
        # form 1: Section/s. N ... Bharatiya Nagarik Suraksha (verbose)
        \b (?: Section\s+\d+ | s\.\s*\d+ ) \b
            .{0,60}? Bharatiya\s+Nagarik\s+Suraksha
      | # form 2: Section/s. N ... BNSS (abbreviated, either order)
        \b (?: Section\s+\d+ | s\.\s*\d+ ) \b .{0,60}? \b BNSS \b
      | \b BNSS \b .{0,60}? \b (?: Section\s+\d+ | s\.\s*\d+ ) \b
    """,
)
_UUID_RE = re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.I)
_BRACKET_ANCHOR = re.compile(r"\[([^\]\n]{2,120})\]")
# A bracketed string counts as a citation anchor only if it LOOKS like
# an Indian legal citation: a 4-digit year paired with a known court
# code or series abbreviation, OR an internal case number pattern
# (ITA / CRL.M.C. / W.P.(C) / SLP / Civil Appeal / Crl. Appeal etc.).
_CITATION_LIKE = re.compile(
    r"""(
        \b(19|20)\d{2}\b .{0,40}? \b(DHC|INSC|SCC|SCR|SCALE|Bom|BomCR|MadLJ|KHC|AIR)\b
      | \b(ITA|CRL|CR\.|W\.P\.|SLP|Civil\s+Appeal|Crl\.?\s*Appeal|BAIL\s+APPLN)\b
    )""",
    re.I | re.X,
)

# Procedural-code sections that commonly appear in bail and criminal
# filings. Anything in this set must be attributed to BNSS, not BNS.
_BNSS_RESERVED_SECTIONS = {
    187,   # default bail (~ CrPC 167(2))
    223,   # cognizance of offences
    226,   # summons
    248,   # framing of charge
    250,   # discharge
    346,   # warrant of arrest
    438,   # search warrant
    479,   # undertrial detention
    482,   # anticipatory bail (~ CrPC 438)
    483,   # bail after arrest (~ CrPC 439)
}


def check_statute_confusion(body: str) -> list[DraftFinding]:
    """Flag procedural-code sections attributed to the substantive code.

    If the body mentions bail + a section number and attributes it to
    "Bharatiya Nyaya Sanhita", that is a known failure mode — the bail
    provision lives in BNSS.
    """
    findings: list[DraftFinding] = []

    # Specific: any BNSS-reserved section attributed to BNS.
    for match in _BNS_SECTION.finditer(body):
        sec_str = match.group(2) or match.group(3)
        try:
            sec = int(sec_str)
        except (TypeError, ValueError):
            continue
        if sec in _BNSS_RESERVED_SECTIONS:
            findings.append(
                DraftFinding(
                    code="statute.bns_bnss_confusion",
                    severity="blocker",
                    message=(
                        f"Section {sec} is a procedural provision of BNSS "
                        "(successor to CrPC). The draft attributes it to "
                        "the substantive Bharatiya Nyaya Sanhita — this is "
                        "incorrect and must be corrected before review."
                    ),
                )
            )

    # General: bail terminology without any BNSS reference at all.
    if _BAIL_TERMS.search(body) and not _BNSS_SECTION.search(body):
        findings.append(
            DraftFinding(
                code="statute.bail_missing_bnss_reference",
                severity="warning",
                message=(
                    "The body discusses bail but does not cite the governing "
                    "BNSS section (typically s.482 anticipatory, s.483 regular, "
                    "s.187 default). Add the correct BNSS reference before review."
                ),
            )
        )

    return findings


def check_uuid_leakage(body: str) -> list[DraftFinding]:
    """The LLM should never emit a bare UUID in prose."""
    hits = _UUID_RE.findall(body)
    if not hits:
        return []
    sample = hits[0]
    return [
        DraftFinding(
            code="citation.uuid_leakage",
            severity="blocker",
            message=(
                f"Body text contains at least one internal UUID ({sample!r}). "
                "UUIDs are not legally citable — this indicates retrieved "
                "authorities lacked a reportable citation and slipped "
                "through into the prose. Regenerate after corpus metadata "
                "is extracted."
            ),
        )
    ]


def check_citation_coverage(
    body: str, emitted_citations: Iterable[str]
) -> list[DraftFinding]:
    """Check that every emitted citation appears at least once in the body
    as a bracketed anchor, and that the body has at least one non-
    placeholder bracket anchor when citations were returned.
    """
    emitted = [c.strip() for c in emitted_citations if c and c.strip()]
    findings: list[DraftFinding] = []

    if emitted:
        bracket_hits = [m.group(1).strip() for m in _BRACKET_ANCHOR.finditer(body)]
        normalised_hits = {b.lower() for b in bracket_hits}
        missing = [
            cit for cit in emitted
            if cit.lower() not in normalised_hits
            and not any(cit.lower() in hit for hit in normalised_hits)
        ]
        if missing:
            findings.append(
                DraftFinding(
                    code="citation.coverage_gap",
                    severity="warning",
                    message=(
                        f"The citations list contains {len(missing)} identifier(s) "
                        "that never appear as inline anchors in the body: "
                        + ", ".join(missing[:5])
                        + (" …" if len(missing) > 5 else "")
                    ),
                )
            )

    # Even without emitted citations, a substantive body should have
    # *some* inline legal anchor. "Substantive" is heuristic: > 1500
    # chars and references a statute or case-law verb.
    if len(body) > 1500:
        legal_tone = re.search(
            r"\b(held|observed|laid down|settled law|ratio|dictum|\bcourt\b)\b",
            body,
            re.I,
        )
        real_anchors = [
            b for b in (m.group(1).strip() for m in _BRACKET_ANCHOR.finditer(body))
            if _looks_like_citation(b)
        ]
        if legal_tone and not real_anchors:
            findings.append(
                DraftFinding(
                    code="citation.no_inline_anchors",
                    severity="warning",
                    message=(
                        "The body reads like a substantive legal argument but "
                        "contains zero inline citation anchors. Every legal "
                        "proposition should be anchored to a retrieved "
                        "authority — or flagged as `[citation needed]`."
                    ),
                )
            )

    return findings


def _looks_like_citation(text: str) -> bool:
    """Positive heuristic: does this bracketed string look like a real
    legal citation rather than a placeholder?"""
    return bool(_CITATION_LIKE.search(text))


def _canonical_citation_token(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (value or "").lower())


_PLACEHOLDER_HINT = re.compile(
    r"(___|xxxx|\btbd\b|to be filled|insert|enter |citation needed|annexure|exhibit|<[^>]+>)",
    re.I,
)
_PRECEDENT_CITATION_RE = re.compile(
    r"""(
        \b(?:19|20)\d{2}\b .{0,40}?
        \b(?:DHC|INSC|SCC|SCR|SCALE|Bom|BomCR|MadLJ|KHC|AIR|CriLJ|SCC\s*OnLine|MANU)\b
      | \b(?:AIR|MANU)\b .{0,40}? \b(?:19|20)\d{2}\b
      | \b(?:ITA|CRL\.?M\.?C\.?|W\.P\.?\(?C\)?|SLP|Civil\s+Appeal|Crl\.?\s*Appeal|BAIL\s+APPLN)\b
        [^\]\n]{0,20} \b\d{1,6}\s*(?:/|of|-)\s*(?:19|20)\d{2}\b
    )""",
    re.I | re.X,
)


def check_unverified_inline_citations(
    body: str, allowed_citations: Iterable[str]
) -> list[DraftFinding]:
    """Flag citation-shaped inline bracket anchors not present in the verified/supplied set.

    Placeholders such as ``[citation needed]``, ``[Date]``, ``[Annexure P-1]``,
    or unfilled caption placeholders like ``[W.P.(C) No. ___ / 2026]`` are never
    flagged. Any concrete bracketed Indian reporter, neutral, or numbered docket
    citation (e.g. ``[2024 INSC 999]``, ``[(2023) 5 SCC 123]``, ``[2022:DHC:4567]``)
    that does not match an allowed authority identifier emits a ``blocker`` finding
    so fabricated case law never passes review silently.
    """
    allowed_raw = [c.strip() for c in allowed_citations if c and c.strip()]
    allowed_lower = [c.lower() for c in allowed_raw]
    allowed_canon = [
        tok for c in allowed_raw if (tok := _canonical_citation_token(c))
    ]

    unverified: list[str] = []
    seen_lower: set[str] = set()
    for match in _BRACKET_ANCHOR.finditer(body):
        anchor = match.group(1).strip()
        if (
            not anchor
            or _PLACEHOLDER_HINT.search(anchor)
            or not _PRECEDENT_CITATION_RE.search(anchor)
        ):
            continue
        lower = anchor.lower()
        canon = _canonical_citation_token(anchor)
        matched = any(
            lower == allowed
            or allowed in lower
            or lower in allowed
            for allowed in allowed_lower
        ) or (
            bool(canon)
            and any(
                canon == a_canon or a_canon in canon or canon in a_canon
                for a_canon in allowed_canon
            )
        )
        if not matched and lower not in seen_lower:
            seen_lower.add(lower)
            unverified.append(anchor)

    if not unverified:
        return []
    sample = ", ".join(unverified[:5]) + (" …" if len(unverified) > 5 else "")
    return [
        DraftFinding(
            code="citation.unverified_inline_reference",
            severity="blocker",
            message=(
                f"Body text cites {len(unverified)} inline authority reference(s) not "
                f"found in the verified corpus set ({sample}). Replace with a supplied "
                "authority citation or `[citation needed]` before review."
            ),
        )
    ]


# Templates whose body is procedural-only (POA / sworn statement /
# notice / caveat) and SHOULD NOT trigger citation-coverage checks.
# These docs recite statute and rules procedurally; the
# `no_inline_anchors` heuristic fires on phrases like "Order XIX CPC"
# or "Section 138 NI Act" even though the absence of bracketed
# citations is the correct behaviour.
_PROCEDURAL_ONLY_TEMPLATES: frozenset[str] = frozenset({
    "vakalatnama",
    "caveat_petition",
    "affidavit",
    "reply_counter_affidavit",
    "cheque_bounce_notice",
    "property_dispute_notice",
})


def _collect_fact_strings(value: Any, acc: list[str]) -> None:
    if value is None:
        return
    if isinstance(value, str):
        stripped = value.strip()
        if stripped:
            acc.append(stripped)
        return
    if isinstance(value, Mapping):
        for v in value.values():
            _collect_fact_strings(v, acc)
        return
    if isinstance(value, Iterable):
        for item in value:
            _collect_fact_strings(item, acc)


def _extract_manifest_sources(
    sources: Any = None, manifest: Any = None
) -> list[QuoteSource]:
    raw_items: list[Any] = []
    for candidate in (sources, manifest):
        if candidate is None:
            continue
        if isinstance(candidate, str):
            raw_items.append(candidate)
        elif isinstance(candidate, Mapping):
            nested_found = False
            for key in ("sources", "authorities", "retrieved_authorities", "documents"):
                nested = candidate.get(key)
                if isinstance(nested, Sequence) and not isinstance(nested, (str, bytes)):
                    raw_items.extend(nested)
                    nested_found = True
            if not nested_found:
                # Could be either a single source dict or `{citation_id: text_or_dict}` map.
                if any(
                    k in candidate
                    for k in ("full_text", "text", "snippet", "summary", "excerpt", "passage")
                ):
                    raw_items.append(candidate)
                else:
                    for cite_key, entry in candidate.items():
                        if cite_key in {"facts", "client_facts"}:
                            continue
                        if isinstance(entry, str):
                            raw_items.append({"identifier": str(cite_key), "full_text": entry})
                        elif isinstance(entry, Mapping):
                            merged = {"identifier": str(cite_key), **entry}
                            raw_items.append(merged)
        elif isinstance(candidate, Sequence):
            raw_items.extend(candidate)
        else:
            raw_items.append(candidate)
    return coerce_quote_sources(raw_items)


def check_quote_and_polarity_grounding(
    body: str,
    *,
    sources: Any = None,
    manifest: Any = None,
    facts: Any = None,
    min_quote_chars: int = 25,
) -> list[DraftFinding]:
    """Verify verbatim/ellipsis quotes (>= 25 chars) and citation polarity alignment.

    Runs only when supplied source objects/manifests carry substantial text
    (at least 25 normalized characters) so stub-only metadata rows never
    false-flag legitimate quotes. Excludes quotes grounded in user-supplied
    ``facts`` (such as a client's demand notice or contract clause).
    """
    coerced_sources = _extract_manifest_sources(sources=sources, manifest=manifest)
    if not coerced_sources:
        return []

    has_substantial_source_text = any(
        len(normalize_for_quote_match(p)) >= 25
        for src in coerced_sources
        for p in src.passages()
    )
    if not has_substantial_source_text:
        return []

    fact_strings: list[str] = []
    _collect_fact_strings(facts, fact_strings)
    if isinstance(manifest, Mapping):
        _collect_fact_strings(manifest.get("facts"), fact_strings)
        _collect_fact_strings(manifest.get("client_facts"), fact_strings)

    findings: list[DraftFinding] = []
    quote_report = verify_quotes_against_sources(
        body,
        coerced_sources,
        exempt_texts=fact_strings,
        min_chars=min_quote_chars,
    )
    for issue in quote_report.unverified_checks:
        code = (
            "citation.ellipsis_negation_omitted"
            if issue.status == "ellipsis_negation_omitted"
            else "citation.unverified_quote"
        )
        findings.append(
            DraftFinding(
                code=code,
                severity="warning",
                message=issue.message,
            )
        )

    polarity = check_citation_polarity_alignment(body, coerced_sources)
    for contradiction in polarity.contradictions:
        findings.append(
            DraftFinding(
                code="citation.polarity_contradiction",
                severity="warning",
                message=contradiction.message,
            )
        )

    return findings


def run_validators(
    body: str,
    citations: Iterable[str] = (),
    *,
    template_type: str | None = None,
    sources: Any = None,
    manifest: Any = None,
    facts: Any = None,
    allowed_citations: Iterable[str] | None = None,
) -> list[DraftFinding]:
    """Run the full validator suite over a generated draft.

    `template_type` is optional for generic consumers. When supplied,
    the existing document-type findings are included and procedural-only
    templates skip the `citation.no_inline_anchors` heuristic — those
    documents are statutory recitals + verification, not legal
    arguments, so the no-inline-anchors signal is a false positive.

    When `allowed_citations` is supplied, every citation-shaped inline bracket
    anchor in `body` is also verified against that set so unverified/hallucinated
    inline case citations emit a deterministic blocker finding.
    """
    findings: list[DraftFinding] = []
    findings.extend(check_statute_confusion(body))
    findings.extend(check_uuid_leakage(body))
    citation_findings = check_citation_coverage(body, citations)
    if template_type in _PROCEDURAL_ONLY_TEMPLATES:
        citation_findings = [
            f for f in citation_findings
            if f.code != "citation.no_inline_anchors"
        ]
    findings.extend(citation_findings)
    if sources is not None or manifest is not None:
        findings.extend(
            check_quote_and_polarity_grounding(
                body,
                sources=sources,
                manifest=manifest,
                facts=facts,
            )
        )
    if allowed_citations is not None:
        findings.extend(check_unverified_inline_citations(body, allowed_citations))
    if template_type:
        from caseops_api.schemas.drafting_templates import DraftTemplateType
        from caseops_api.services.draft_type_validators import validate_draft_by_type

        try:
            template = DraftTemplateType(template_type)
        except ValueError:
            # IP and custom templates retain their separate validation path.
            return findings
        for finding in validate_draft_by_type(template_type=template, body=body).findings:
            findings.append(DraftFinding(
                code=f"template.{finding.rule}",
                severity="blocker" if finding.severity == "error" else finding.severity,
                message=finding.message,
            ))
    return findings


def validate_draft(
    body: str,
    citations: Iterable[str] = (),
    *,
    template_type: str | None = None,
    sources: Any = None,
    manifest: Any = None,
    facts: Any = None,
    allowed_citations: Iterable[str] | None = None,
) -> list[DraftFinding]:
    """Validate a generated legal draft against statutory, citation, quote, and polarity rules."""
    return run_validators(
        body,
        citations,
        template_type=template_type,
        sources=sources,
        manifest=manifest,
        facts=facts,
        allowed_citations=allowed_citations,
    )


def check_adverse_treatment(
    session,  # type: ignore[no-untyped-def]
    citations: Iterable[str],
) -> list[DraftFinding]:
    """PG-006 Phase 1B — DraftFinding when a draft cites an authority
    that has been overruled / reversed / doubted by a later case in
    our corpus.

    DB-aware (unlike the rest of this module) so it lives outside
    `run_validators`. Callers in the drafting service merge the
    returned findings into the rest of the validator output. Returns
    an empty list when nothing in the corpus marks any of the cited
    authorities adversely — including when the corpus has no
    treatment data at all (Phase 1A backfill not yet run).
    """
    from caseops_api.services.authority_treatments import (
        find_authorities_with_adverse_treatment,
    )

    citation_strings = [c for c in citations if c and c.strip()]
    if not citation_strings:
        return []
    summaries = find_authorities_with_adverse_treatment(
        session, citation_strings,
    )
    findings: list[DraftFinding] = []
    for _, summary in summaries.items():
        worst = summary.worst_treatment or "adverse"
        findings.append(
            DraftFinding(
                code="citation.adverse_treatment",
                severity="warning",
                message=(
                    f"A cited authority has been {worst} by "
                    f"{summary.adverse_count} later case"
                    f"{'s' if summary.adverse_count != 1 else ''} "
                    "in the indexed corpus. Verify the holding is "
                    "still good law before filing."
                ),
            )
        )
    return findings


__all__ = [
    "DraftFinding",
    "check_adverse_treatment",
    "check_citation_coverage",
    "check_quote_and_polarity_grounding",
    "check_statute_confusion",
    "check_unverified_inline_citations",
    "check_uuid_leakage",
    "run_validators",
    "validate_draft",
]
