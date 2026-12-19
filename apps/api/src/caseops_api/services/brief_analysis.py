"""Opposing Brief & Pleading Analyzer service (GAP-23, GAP-24, GAP-25).

Deterministic, corpus-grounded litigation brief analysis with zero external LLM spend:
1. Citation & Statute Inventory (reporter/neutral citations, party-title ``v.``/``vs.``
   patterns, ``supra``/``ibid.`` back-reference resolution, and dual-era IPC/BNS,
   CrPC/BNSS, IEA/BSA crosswalk hydration).
2. Corpus Resolution & Shepard's Good-Law Audit against ``AuthorityDocument`` +
   ``summarize_treatments``.
3. Verbatim Quote & Ellipsis Distortion Audit (``exact_match``,
   ``ellipsis_omission_risk``, ``quote_mismatch`` with closest actual judgment
   passage, and fail-closed ``source_not_in_corpus``).
4. Counter-Authority & Distinguishing Precedent Recommender prioritizing
   overruling/distinguishing cases of opponent's cited authorities followed by
   Supreme Court / same-High-Court authorities from ``search_authority_catalog``.
"""

from __future__ import annotations

import difflib
import re
import tempfile
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from fastapi import HTTPException, UploadFile
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from caseops_api.core.errors import NotFoundError
from caseops_api.db.models import AuthorityDocument, AuthorityDocumentChunk, Matter, Statute
from caseops_api.schemas.authorities import (
    AuthorityCitationSignalColorLiteral,
    AuthorityForumLevelLiteral,
)
from caseops_api.schemas.brief_analysis import (
    MAX_BRIEF_TEXT_CHARS,
    MAX_BRIEF_UPLOAD_BYTES,
    MIN_BRIEF_TEXT_CHARS,
    BriefAdverseCitingSample,
    BriefAnalysisRequest,
    BriefAnalysisResponse,
    BriefAnalysisSummaryKpis,
    BriefCitedAuthorityAuditItem,
    BriefContestedProposition,
    BriefCounterAuthorityItem,
    BriefFileExtractionResponse,
    BriefQuoteAuditItem,
    BriefStatuteAuditItem,
    CounterAuthorityReasonLiteral,
    QuoteVerificationStatusLiteral,
)
from caseops_api.services import document_processing
from caseops_api.services.authorities import resolve_display_title, search_authority_catalog
from caseops_api.services.authority_treatments import (
    ADVERSE_TREATMENTS,
    AuthorityTreatmentSummary,
    summarize_treatments,
)
from caseops_api.services.citation_treatment import (
    signal_color_for_treatment,
    treatment_label_for_code,
)
from caseops_api.services.matter_access import assert_access
from caseops_api.services.session_context import SessionContext
from caseops_api.services.statute_crosswalk import (
    STATUTE_META,
    format_canonical_section,
    hydrate_crosswalk_specs,
    lookup_raw_crosswalk_specs,
    normalize_crosswalk_section_key,
)
from caseops_api.services.statute_resolver import (
    STATUTE_SEARCH_ALIASES,
    expand_dual_era_statute_references,
    parse_section_references,
    parse_section_string,
)
from caseops_api.services.virus_scan import reject_if_infected

ALLOWED_BRIEF_EXTENSIONS: dict[str, Literal["pdf", "docx", "txt"]] = {
    ".pdf": "pdf",
    ".docx": "docx",
    ".txt": "txt",
}

_VALID_FORUM_LEVELS: frozenset[str] = frozenset(
    {
        "lower_court",
        "high_court",
        "supreme_court",
        "tribunal",
    }
)
_VALID_SIGNAL_COLORS: frozenset[str] = frozenset(
    {
        "red",
        "orange",
        "yellow",
        "green",
        "blue_a",
        "blue_i",
        "grey",
        "light_blue",
        "mixed",
    }
)

# Reporter & neutral citation patterns (ordered most-specific first).
_REPORTER_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "scc_supp",
        re.compile(
            r"\b(\d{4})\s+Supp\s*\(\s*(\d+)\s*\)\s+S\.?\s*C\.?\s*C\.?\s+(\d+)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "scc",
        re.compile(
            r"\(\s*(\d{4})\s*\)\s+(\d+)\s+S\.?\s*C\.?\s*C\.?\s+(\d+)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "scc_bare",
        re.compile(
            r"\b(\d{4})\s+(\d+)\s+S\.?\s*C\.?\s*C\.?\s+(\d+)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "scc_online",
        re.compile(
            r"\b(\d{4})\s+S\.?\s*C\.?\s*C\.?\s+On\s*Line\s+([A-Za-z]{2,12})\s+(\d+)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "air",
        re.compile(
            r"\bAIR\s+(\d{4})\s+([A-Za-z&]{2,12})\s+(\d+)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "scr",
        re.compile(
            r"\(\s*(\d{4})\s*\)\s+(\d+)\s+S\.?\s*C\.?\s*R\.?\s+(\d+)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "crlj",
        re.compile(
            r"\(\s*(\d{4})\s*\)\s+(\d+)\s+Cr\.?\s*L\.?\s*J\.?\s+(\d+)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "scale",
        re.compile(
            r"\b(\d{4})\s+\(\s*(\d+)\s*\)\s+SCALE\s+(\d+)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "jt",
        re.compile(
            r"\(\s*(\d{4})\s*\)\s+(\d+)\s+JT\s+(\d+)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "insc_colon",
        re.compile(r"\b(\d{4})\s*:\s*INSC\s*:\s*(\d{1,6})\b", re.IGNORECASE),
    ),
    (
        "insc",
        re.compile(r"\b(\d{4})\s+INSC\s+(\d{1,6})\b", re.IGNORECASE),
    ),
    (
        "hc_neutral",
        re.compile(
            r"\b(\d{4})\s*:\s*([A-Z]{2,8}(?:-[A-Z]{1,4})?)\s*:\s*(\d{1,7})\b",
        ),
    ),
)

# Party-title pattern: Capitalized Party A v. / vs. / versus Capitalized Party B.
# Negative lookbehind prevents O(n^2) re-anchoring inside dot-delimited runs like "A.A.A...".
_PARTY_CITATION_RE = re.compile(
    r"(?<![A-Za-z0-9.&'/-])"
    r"([A-Z][A-Za-z0-9.&'/-]{0,40}(?:\s+(?:[A-Z][A-Za-z0-9.&'/-]{0,40}|of|and|&|the|for|in|on|at|to)){0,7})"
    r"\s+(?:v\.|vs\.?|versus)\s+"
    r"([A-Z][A-Za-z0-9.&'/-]{0,40}(?:\s+(?:[A-Z][A-Za-z0-9.&'/-]{0,40}|of|and|&|the|for|in|Anr\.?|Ors\.?)){0,7})"
)

_LEADING_CONNECTOR_RE = re.compile(
    r"^(?:In\s+the\s+(?:case|matter|decision|judgment)\s+of\s+"
    r"|As\s+(?:held|settled|observed|laid\s+down|reiterated|affirmed)\s+in\s+"
    r"|Reliance\s+(?:is\s+)?(?:also\s+)?placed\s+(?:on|upon)\s+"
    r"|(?:Even|Also|Further|Similarly|Recently|Again|Moreover)\s+in\s+"
    r"|(?:In|See|Per|Vide|Under|Following|Applying|Citing|Re)\s+)+",
    re.IGNORECASE,
)

_TRAILING_PROSE_FROM_PARTY_B_RE = re.compile(
    r"(?<!\s)\s+(?:wherein|where|that|this|the\s+Hon|the\s+Supreme|the\s+High|the\s+Court|"
    r"it\s+was|held|observed|decided|reported|at\s+para|para\b).*$",
    re.IGNORECASE,
)

_SUPRA_RE = re.compile(
    r"(?<![A-Za-z0-9.&'-])"
    r"([A-Z][A-Za-z0-9.&'-]{0,40}(?:\s+(?:[A-Z][A-Za-z0-9.&'-]{0,40}|of|and|&)){0,4})"
    r"[ \t]{0,4}(?:,[ \t]{0,4}supra\b|\([ \t]{0,4}supra[ \t]{0,4}\)|\bsupra\b)",
    re.IGNORECASE,
)

_IBID_RE = re.compile(
    r"\b(?:ibid\.?|id\.)(?:\s+at\s+(?:para(?:graph)?\.?\s*\d+|p\.?\s*\d+))?", re.IGNORECASE
)

_PARTY_BOILERPLATE_TOKENS = frozenset(
    {
        "state",
        "union",
        "india",
        "government",
        "govt",
        "nct",
        "anr",
        "ors",
        "another",
        "others",
        "ltd",
        "limited",
        "pvt",
        "private",
        "corp",
        "corporation",
        "company",
        "inc",
        "llp",
        "and",
        "the",
        "for",
        "commissioner",
    }
)

# Detailed sub-section statute patterns so "Section 318(4) BNS", "Section 156(3) CrPC",
# "Section 65B Evidence Act", and "Section 420 IPC" preserve exact sub-sections.
_DETAILED_SUBSECTION_ACT_AFTER_RE = re.compile(
    r"\b(?:Sections?|Secs?\.?|u/s\.?|Ss?\.?)\s*"
    r"([0-9]{1,4}[A-Za-z]?(?:\([0-9A-Za-z]+\)){0,2})"
    r"\s*(?:of\s+(?:the\s+)?)?"
    r"([A-Z][A-Za-z.\s,&-]{1,65}?(?:Act(?:,?\s*\d{4})?|Code(?:,?\s*\d{4})?|Sanhita(?:,?\s*\d{4})?|Adhiniyam(?:,?\s*\d{4})?|IPC|BNS|BNSS|BSA|CrPC|Cr\.P\.C\.|IEA|CPC|IBC|NDPS|POCSO))",
)

# Quoted block patterns (>= 25 chars).
_CURLY_QUOTE_RE = re.compile(r"“([^”]{25,2500})”")
_STRAIGHT_QUOTE_RE = re.compile(r'"([^"\r\n]{25,2500}(?:\r?\n(?![ \t]*\r?\n)[^"\r\n]{1,2500})*)"')

_ELLIPSIS_SPLIT_RE = re.compile(r"(?:\[\s*(?:\.{3,}|…)\s*\]|\.\s*\.\s*\.|\.{3,}|…)")

_NEGATION_OR_QUALIFIER_RE = re.compile(
    r"\b(not|never|no|nor|neither|cannot|can\s+not|without|except|unless|save|"
    r"provided\s+that|subject\s+to|however|only\s+if|only\s+when|only\s+where|"
    r"inapplicable|distinguishable|contrary|barred|prohibited|refused|rejected)\b",
    re.IGNORECASE,
)

_PARA_MARKER_RE = re.compile(
    r"(?:(?:\bPara(?:graph)?\.?\s*|\[\s*)(\d{1,4})(?:\s*\])?|(?:^|\n)\s*(\d{1,4})\.\s)",
    re.IGNORECASE,
)

_WORD_RE = re.compile(r"[A-Za-z0-9]+")

QUOTE_VERIFICATION_LABELS: dict[QuoteVerificationStatusLiteral, str] = {
    "exact_match": "Exact verbatim match",
    "ellipsis_omission_risk": "Ellipsis omission risk",
    "quote_mismatch": "Quote mismatch",
    "source_not_in_corpus": "Source not in corpus",
}

COUNTER_REASON_LABELS: dict[CounterAuthorityReasonLiteral, str] = {
    "overrules_opponent_authority": "Overrules or displaces opponent authority",
    "questions_opponent_authority": "Questions validity of opponent authority",
    "distinguishes_opponent_authority": "Distinguishes or limits opponent authority",
    "binding_counter_precedent": "Relevant counter-precedent on contested ground",
}

CAUTION_TREATMENTS: frozenset[str] = frozenset(
    {
        "distinguished",
        "limited",
        "criticised",
        "modified",
        "corrected",
        "dissented",
        "read_down",
    }
)


# ---------------------------------------------------------------------------
# File Upload Text Extraction (PDF / DOCX / TXT <= 15 MB + ClamAV scan)
# ---------------------------------------------------------------------------


def extract_brief_upload_text(file: UploadFile) -> BriefFileExtractionResponse:
    """Validate, virus-scan, and extract readable brief text from an uploaded file."""
    raw_filename = Path(file.filename or "").name.strip()
    suffix = Path(raw_filename).suffix.lower()
    if not raw_filename or suffix not in ALLOWED_BRIEF_EXTENSIONS:
        raise HTTPException(
            status_code=422,
            detail=(
                "Unsupported file format. Upload an opposing brief in .pdf, .docx, or .txt format."
            ),
        )

    ext_label = ALLOWED_BRIEF_EXTENSIONS[suffix]
    tmp_path: Path | None = None
    byte_size = 0
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp_file:
            tmp_path = Path(tmp_file.name)
            while True:
                chunk = file.file.read(64 * 1024)
                if not chunk:
                    break
                byte_size += len(chunk)
                if byte_size > MAX_BRIEF_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=422,
                        detail="Uploaded brief exceeds the 15 MB maximum file size.",
                    )
                tmp_file.write(chunk)

        if byte_size == 0:
            raise HTTPException(
                status_code=422,
                detail="Uploaded brief file is empty.",
            )

        scan_result = reject_if_infected(tmp_path, filename=raw_filename)

        extract_fn = getattr(document_processing, "extract_attachment_text", None)
        if callable(extract_fn):
            raw_text = str(extract_fn(tmp_path) or "")
        elif suffix == ".pdf":
            try:
                raw_text = document_processing._extract_pdf_text(tmp_path)
            except Exception:  # noqa: BLE001
                raw_text = ""
            if not raw_text or not raw_text.strip():
                try:
                    raw_text = document_processing._extract_scanned_pdf_text(tmp_path)
                except Exception as exc:  # noqa: BLE001
                    raise HTTPException(
                        status_code=422,
                        detail=f"Could not extract readable text from PDF: {exc}",
                    ) from exc
        elif suffix == ".docx":
            try:
                raw_text = document_processing._extract_docx_text(tmp_path)
            except Exception as exc:  # noqa: BLE001
                raise HTTPException(
                    status_code=422,
                    detail=f"Could not extract readable text from DOCX: {exc}",
                ) from exc
        else:
            raw_text = document_processing._load_text(tmp_path, suffix)

        cleaned = document_processing._normalize_whitespace(raw_text)
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)

    if len(cleaned) < MIN_BRIEF_TEXT_CHARS:
        raise HTTPException(
            status_code=422,
            detail=(
                f"Extracted document text has fewer than {MIN_BRIEF_TEXT_CHARS} "
                "readable characters."
            ),
        )

    truncated = False
    if len(cleaned) > MAX_BRIEF_TEXT_CHARS:
        cleaned = cleaned[:MAX_BRIEF_TEXT_CHARS]
        truncated = True

    return BriefFileExtractionResponse(
        filename=raw_filename,
        file_extension=ext_label,
        byte_size=byte_size,
        char_count=len(cleaned),
        truncated=truncated,
        virus_scan_status=scan_result.status,
        extracted_text=cleaned,
    )


# ---------------------------------------------------------------------------
# Internal Structures for Citation & Quote Extraction
# ---------------------------------------------------------------------------


@dataclass
class _CitationCluster:
    key: str
    party_title: str | None
    reporter_or_neutral: str | None
    first_start: int
    first_end: int
    mention_spans: list[tuple[int, int]] = field(default_factory=list)
    supra_count: int = 0

    @property
    def display_citation(self) -> str:
        if self.party_title and self.reporter_or_neutral:
            return f"{self.party_title}, {self.reporter_or_neutral}"
        return self.reporter_or_neutral or self.party_title or self.key


def _canonicalize_reporter_match(kind: str, groups: tuple[str, ...]) -> tuple[str, str] | None:
    """Return ``(canonical_key, display_text)`` or ``None`` if out of bounds."""
    try:
        year = int(groups[0])
    except ValueError:
        return None
    if year < 1860 or year > 2035:
        return None

    if kind == "scc_supp":
        vol, page = groups[1], groups[2]
        return f"scc_supp:{year}:{vol}:{page}", f"{year} Supp ({vol}) SCC {page}"
    if kind in {"scc", "scc_bare"}:
        vol, page = groups[1], groups[2]
        return f"scc:{year}:{vol}:{page}", f"({year}) {vol} SCC {page}"
    if kind == "scc_online":
        court, num = groups[1].upper(), groups[2]
        return f"scc_online:{year}:{court.lower()}:{num}", f"{year} SCC OnLine {court} {num}"
    if kind == "air":
        court, page = groups[1].upper(), groups[2]
        return f"air:{year}:{court.lower()}:{page}", f"AIR {year} {court} {page}"
    if kind == "scr":
        vol, page = groups[1], groups[2]
        return f"scr:{year}:{vol}:{page}", f"({year}) {vol} SCR {page}"
    if kind == "crlj":
        vol, page = groups[1], groups[2]
        return f"crlj:{year}:{vol}:{page}", f"({year}) {vol} CrLJ {page}"
    if kind == "scale":
        vol, page = groups[1], groups[2]
        return f"scale:{year}:{vol}:{page}", f"{year} ({vol}) SCALE {page}"
    if kind == "jt":
        vol, page = groups[1], groups[2]
        return f"jt:{year}:{vol}:{page}", f"({year}) {vol} JT {page}"
    if kind == "insc_colon":
        num = groups[1]
        return f"insc:{year}:{int(num)}", f"{year}:INSC:{num}"
    if kind == "insc":
        num = groups[1]
        return f"insc:{year}:{int(num)}", f"{year} INSC {num}"
    if kind == "hc_neutral":
        court, num = groups[1].upper(), groups[2]
        return f"neutral:{year}:{court.lower()}:{int(num)}", f"{year}:{court}:{num}"
    return None


def _clean_party_citation(party_a: str, party_b: str, offset_a: int) -> tuple[str, int] | None:
    trimmed_a = _LEADING_CONNECTOR_RE.sub("", party_a).strip(" ,;()[]\t\r\n")
    shift = len(party_a) - len(party_a.lstrip())
    idx_in_a = party_a.find(trimmed_a)
    adj_offset = offset_a + (idx_in_a if idx_in_a >= 0 else shift)

    trimmed_b = _TRAILING_PROSE_FROM_PARTY_B_RE.sub("", party_b).strip(" ,;:()[]\t\r\n.")
    if len(trimmed_a) < 3 or len(trimmed_b) < 3:
        return None
    if not trimmed_a[0].isupper() or not trimmed_b[0].isupper():
        return None
    # Reject accidental headings like "Section 420 v. Section 318"
    if trimmed_a.lower().startswith(("section ", "article ", "clause ", "order ", "rule ")):
        return None
    return f"{trimmed_a} v. {trimmed_b}", adj_offset


def _distinctive_party_tokens(title: str) -> set[str]:
    return {
        tok.lower()
        for tok in _WORD_RE.findall(title)
        if len(tok) >= 3 and not tok.isdigit() and tok.lower() not in _PARTY_BOILERPLATE_TOKENS
    }


def _extract_citation_clusters(brief_text: str) -> list[_CitationCluster]:
    # 1. Collect all reporter / neutral citation spans (preventing overlapping sub-matches).
    rep_spans: list[tuple[int, int, str, str]] = []
    for kind, pattern in _REPORTER_PATTERNS:
        for m in pattern.finditer(brief_text):
            canon = _canonicalize_reporter_match(kind, m.groups())
            if canon is None:
                continue
            start, end = m.start(), m.end()
            if any(not (end <= s or start >= e) for s, e, _, _ in rep_spans):
                continue
            rep_spans.append((start, end, canon[0], canon[1]))
    rep_spans.sort(key=lambda item: item[0])

    # 2. Collect all party-title ("A v. B") spans.
    party_spans: list[tuple[int, int, str]] = []
    for m in _PARTY_CITATION_RE.finditer(brief_text):
        cleaned = _clean_party_citation(m.group(1), m.group(2), m.start(1))
        if cleaned is None:
            continue
        party_title, adj_start = cleaned
        rhs = party_title.split(" v. ", 1)[1]
        rhs_pos = brief_text.find(rhs, m.start(2))
        end_pos = (
            rhs_pos + len(rhs)
            if rhs_pos >= 0
            else adj_start + len(brief_text[adj_start : m.end()].rstrip(" ,;:.\t\r\n"))
        )
        if any(not (end_pos <= s or adj_start >= e) for s, e, _ in party_spans):
            continue
        party_spans.append((adj_start, end_pos, party_title))

    # 3. Merge adjacent Party Title + Reporter/Neutral Citation into unified occurrences.
    raw_occurrences: list[tuple[int, int, str | None, str | None, str | None]] = []
    used_rep_indices: set[int] = set()

    for p_start, p_end, p_title in party_spans:
        matched_rep_idx: int | None = None
        for idx, (r_start, _r_end, _r_key, _r_disp) in enumerate(rep_spans):
            if idx in used_rep_indices:
                continue
            if 0 <= r_start - p_end <= 18:
                bridge = brief_text[p_end:r_start]
                if re.fullmatch(r"[\s.,;(\[—–:-]*", bridge):
                    matched_rep_idx = idx
                    break
            elif p_start <= r_start <= p_end + 4:
                matched_rep_idx = idx
                break
        if matched_rep_idx is not None:
            used_rep_indices.add(matched_rep_idx)
            _r_s, r_e, r_key, r_disp = rep_spans[matched_rep_idx]
            # Extend end over closing paren if "(2020 4 SCC 100)" followed party title.
            merged_end = max(p_end, r_e)
            if merged_end < len(brief_text) and brief_text[merged_end] in {")", "]"}:
                merged_end += 1
            raw_occurrences.append((p_start, merged_end, p_title, r_disp, r_key))
        else:
            raw_occurrences.append((p_start, p_end, p_title, None, None))

    for idx, (r_start, r_end, r_key, r_disp) in enumerate(rep_spans):
        if idx not in used_rep_indices:
            raw_occurrences.append((r_start, r_end, None, r_disp, r_key))

    raw_occurrences.sort(key=lambda item: item[0])

    # 4. Group occurrences into deduplicated clusters in document order & resolve supra/ibid.
    clusters: list[_CitationCluster] = []
    by_rep_key: dict[str, _CitationCluster] = {}
    by_party_norm: dict[str, _CitationCluster] = {}
    ordered_mention_history: list[tuple[int, _CitationCluster]] = []

    for start, end, p_title, r_disp, r_key in raw_occurrences:
        p_norm = " ".join(p_title.lower().split()) if p_title else None
        cluster: _CitationCluster | None = None
        if r_key and r_key in by_rep_key:
            cluster = by_rep_key[r_key]
        elif p_norm and p_norm in by_party_norm:
            cluster = by_party_norm[p_norm]

        if cluster is None:
            key = r_key or (f"party:{p_norm}" if p_norm else f"span:{start}")
            cluster = _CitationCluster(
                key=key,
                party_title=p_title,
                reporter_or_neutral=r_disp,
                first_start=start,
                first_end=end,
                mention_spans=[(start, end)],
            )
            clusters.append(cluster)
        else:
            cluster.mention_spans.append((start, end))
            if p_title and not cluster.party_title:
                cluster.party_title = p_title
            if r_disp and not cluster.reporter_or_neutral:
                cluster.reporter_or_neutral = r_disp

        if r_key:
            by_rep_key[r_key] = cluster
        if p_norm:
            by_party_norm[p_norm] = cluster
        ordered_mention_history.append((start, cluster))

    # 5. Resolve "<ShortName> (supra)" / "<ShortName>, supra" back to prior party clusters.
    for m in _SUPRA_RE.finditer(brief_text):
        s_start, s_end = m.start(), m.end()
        if any(
            not (s_end <= ms or s_start >= me) for cl in clusters for ms, me in cl.mention_spans
        ):
            continue
        raw_short = _LEADING_CONNECTOR_RE.sub("", m.group(1)).strip()
        short_tokens = _distinctive_party_tokens(raw_short)
        if not short_tokens:
            continue
        prior_candidates = [c for c in clusters if c.first_start < s_start and c.party_title]
        best_cluster: _CitationCluster | None = None
        best_overlap = 0
        for cand in reversed(prior_candidates):
            cand_tokens = _distinctive_party_tokens(cand.party_title or "")
            overlap = len(short_tokens & cand_tokens)
            if overlap > best_overlap:
                best_overlap = overlap
                best_cluster = cand
        if best_cluster is not None:
            best_cluster.mention_spans.append((s_start, s_end))
            best_cluster.supra_count += 1
            ordered_mention_history.append((s_start, best_cluster))

    ordered_mention_history.sort(key=lambda item: item[0])

    # 6. Resolve "ibid." / "id." back to the immediately preceding citation mention.
    for m in _IBID_RE.finditer(brief_text):
        i_start, i_end = m.start(), m.end()
        preceding = [cl for pos, cl in ordered_mention_history if pos < i_start]
        if preceding:
            target = preceding[-1]
            target.mention_spans.append((i_start, i_end))
            target.supra_count += 1
            ordered_mention_history.append((i_start, target))
            ordered_mention_history.sort(key=lambda item: item[0])

    for cl in clusters:
        cl.mention_spans.sort(key=lambda sp: sp[0])

    return clusters


# ---------------------------------------------------------------------------
# Corpus Resolution & Shepard's Signal Audit
# ---------------------------------------------------------------------------


def _available_authority_clause():
    return or_(
        AuthorityDocument.source_access_state.is_(None),
        AuthorityDocument.source_access_state != "unavailable",
    )


def _citation_has_exact_numeric_boundary(haystack: str | None, needle: str) -> bool:
    if not haystack or not needle:
        return False
    escaped = re.escape(needle.strip())
    # Tolerate flexible whitespace/colon in neutral citations ("2022 INSC 815" vs "2022:INSC:815").
    flexible = re.sub(r"(\\\s+|\\:)+", r"[\\s:]+", escaped)
    pattern = re.compile(rf"(?<![0-9A-Za-z]){flexible}(?![0-9A-Za-z])", re.IGNORECASE)
    return pattern.search(haystack) is not None


def _resolve_cluster_in_corpus(
    session: Session,
    cluster: _CitationCluster,
) -> AuthorityDocument | None:
    """Resolve an extracted citation cluster against ``AuthorityDocument`` safely."""
    if cluster.reporter_or_neutral:
        rep = cluster.reporter_or_neutral.strip()
        rep_lower = rep.lower()
        colon_variant = re.sub(r"\s+", ":", rep_lower) if "insc" in rep_lower else rep_lower
        space_variant = rep_lower.replace(":", " ")

        exact_row = session.scalar(
            select(AuthorityDocument)
            .where(_available_authority_clause())
            .where(
                or_(
                    func.lower(AuthorityDocument.neutral_citation).in_(
                        {rep_lower, colon_variant, space_variant}
                    ),
                    func.lower(AuthorityDocument.case_reference).in_(
                        {rep_lower, colon_variant, space_variant}
                    ),
                )
            )
            .limit(1)
        )
        if exact_row is not None:
            return exact_row

        # Substring lookup with strict numeric boundary check so SCC 41 never matches SCC 410.
        like_candidates = list(
            session.scalars(
                select(AuthorityDocument)
                .where(_available_authority_clause())
                .where(
                    or_(
                        AuthorityDocument.case_reference.ilike(f"%{rep}%"),
                        AuthorityDocument.neutral_citation.ilike(f"%{rep}%"),
                        AuthorityDocument.case_reference.ilike(f"%{colon_variant}%"),
                        AuthorityDocument.neutral_citation.ilike(f"%{colon_variant}%"),
                        AuthorityDocument.case_reference.ilike(f"%{space_variant}%"),
                        AuthorityDocument.neutral_citation.ilike(f"%{space_variant}%"),
                    )
                )
                .limit(10)
            ).all()
        )
        for cand in like_candidates:
            if any(
                _citation_has_exact_numeric_boundary(field_val, variant)
                for field_val in (cand.neutral_citation, cand.case_reference)
                for variant in (rep, colon_variant, space_variant)
            ):
                return cand

    if cluster.party_title:
        title_clean = " ".join(cluster.party_title.split()).strip()
        exact_title_doc = session.scalar(
            select(AuthorityDocument)
            .where(_available_authority_clause())
            .where(func.lower(AuthorityDocument.title) == title_clean.lower())
            .limit(1)
        )
        if exact_title_doc is not None:
            return exact_title_doc

        # Split petitioner vs respondent around " v. " and require distinctive tokens.
        parts = re.split(
            r"\s+(?:v\.|vs\.?|versus)\s+", title_clean, maxsplit=1, flags=re.IGNORECASE
        )
        if len(parts) == 2:
            left_tokens = sorted(_distinctive_party_tokens(parts[0]), key=len, reverse=True)
            right_tokens = sorted(_distinctive_party_tokens(parts[1]), key=len, reverse=True)
            anchor_tokens = (left_tokens[:1] + right_tokens[:1]) or (left_tokens + right_tokens)[:2]
            if anchor_tokens:
                stmt = select(AuthorityDocument).where(_available_authority_clause())
                for tok in anchor_tokens:
                    stmt = stmt.where(AuthorityDocument.title.ilike(f"%{tok}%"))
                candidates = list(session.scalars(stmt.limit(10)).all())
                for cand in candidates:
                    cand_tokens = _distinctive_party_tokens(cand.title or "")
                    left_ok = not left_tokens or bool(set(left_tokens) & cand_tokens)
                    right_ok = not right_tokens or bool(set(right_tokens) & cand_tokens)
                    if left_ok and right_ok:
                        return cand

    return None


def _coerce_forum_level(val: str | None) -> AuthorityForumLevelLiteral | None:
    if val and val in _VALID_FORUM_LEVELS:
        return val  # type: ignore[return-value]
    return None


def _coerce_signal_color(val: str | None) -> AuthorityCitationSignalColorLiteral:
    if val and val in _VALID_SIGNAL_COLORS:
        return val  # type: ignore[return-value]
    return "grey"


def _context_excerpt(text_body: str, start: int, end: int, radius: int = 110) -> str:
    lo = max(0, start - radius)
    hi = min(len(text_body), end + radius)
    snippet = " ".join(text_body[lo:hi].split())
    prefix = "..." if lo > 0 else ""
    suffix = "..." if hi < len(text_body) else ""
    return f"{prefix}{snippet}{suffix}"


# ---------------------------------------------------------------------------
# Verbatim Quote & Ellipsis Distortion Audit (GAP-24)
# ---------------------------------------------------------------------------


def _scan_blockquote_lines(
    brief_text: str,
) -> tuple[list[tuple[int, int, str]], list[tuple[int, int, str]]]:
    """Linear-time O(N) line scan for Markdown `>` and colon-introduced indented blockquotes."""
    line_spans: list[tuple[int, int, str]] = []
    offset = 0
    for raw_line in brief_text.splitlines(keepends=True):
        end_offset = offset + len(raw_line)
        line_spans.append((offset, end_offset, raw_line))
        offset = end_offset

    md_blocks: list[tuple[int, int, str]] = []
    idx = 0
    n_lines = len(line_spans)
    while idx < n_lines:
        l_start, l_end, raw_line = line_spans[idx]
        no_eol = raw_line.rstrip("\r\n")
        after_ws = no_eol.lstrip(" \t")
        if after_ws.startswith(">") and len(after_ws) > 1:
            block_start = l_start
            block_end = l_end
            parts: list[str] = []
            while idx < n_lines:
                _, cur_end, cur_raw = line_spans[idx]
                cur_no_eol = cur_raw.rstrip("\r\n")
                cur_after_ws = cur_no_eol.lstrip(" \t")
                if not (cur_after_ws.startswith(">") and len(cur_after_ws) > 1):
                    break
                inner = cur_after_ws[1:]
                if inner.startswith((" ", "\t")):
                    inner = inner[1:]
                cleaned = inner.strip()
                if cleaned:
                    parts.append(cleaned)
                block_end = cur_end
                idx += 1
            body = " ".join(parts).strip().strip('"“”')
            if len(body) >= 25:
                md_blocks.append((block_start, block_end, body))
            continue
        idx += 1

    indented_blocks: list[tuple[int, int, str]] = []
    idx = 0
    last_nonblank_ends_colon = False
    while idx < n_lines:
        l_start, l_end, raw_line = line_spans[idx]
        no_eol = raw_line.rstrip("\r\n")
        stripped = no_eol.strip(" \t")
        if not stripped:
            idx += 1
            continue
        indent_width = len(no_eol) - len(no_eol.lstrip(" \t"))
        if last_nonblank_ends_colon and indent_width >= 4:
            block_start = l_start
            block_end = l_end
            parts = []
            while idx < n_lines:
                _, cur_end, cur_raw = line_spans[idx]
                cur_no_eol = cur_raw.rstrip("\r\n")
                cur_stripped = cur_no_eol.strip(" \t")
                cur_indent = len(cur_no_eol) - len(cur_no_eol.lstrip(" \t"))
                if not cur_stripped or cur_indent < 4:
                    break
                parts.append(cur_stripped)
                block_end = cur_end
                idx += 1
            body = " ".join(parts).strip('"“”')
            if len(body) >= 25:
                indented_blocks.append((block_start, block_end, body))
            last_nonblank_ends_colon = parts[-1].endswith(":") if parts else False
            continue
        last_nonblank_ends_colon = stripped.endswith(":")
        idx += 1

    return md_blocks, indented_blocks


def _extract_quoted_blocks(brief_text: str) -> list[tuple[int, int, str]]:
    """Return non-overlapping ``(start, end, raw_quote_body)`` for quotes >= 25 chars."""
    found: list[tuple[int, int, str]] = []

    for pattern in (_CURLY_QUOTE_RE, _STRAIGHT_QUOTE_RE):
        for m in pattern.finditer(brief_text):
            body = " ".join(m.group(1).split()).strip()
            if len(body) < 25:
                continue
            s, e = m.start(), m.end()
            if any(not (e <= fs or s >= fe) for fs, fe, _ in found):
                continue
            found.append((s, e, body))

    md_blocks, indented_blocks = _scan_blockquote_lines(brief_text)
    for s, e, body in md_blocks:
        if any(not (e <= fs or s >= fe) for fs, fe, _ in found):
            continue
        found.append((s, e, body))

    for s, e, body in indented_blocks:
        if any(not (e <= fs or s >= fe) for fs, fe, _ in found):
            continue
        found.append((s, e, body))

    found.sort(key=lambda item: item[0])
    return found


def _attribute_quote_to_cluster(
    brief_text: str,
    q_start: int,
    q_end: int,
    clusters: list[_CitationCluster],
) -> _CitationCluster | None:
    """Link a quoted block to its closest preceding or immediately following citation mention."""
    best: _CitationCluster | None = None
    best_score = 10_000_000

    for cl in clusters:
        for m_start, m_end in cl.mention_spans:
            if m_end <= q_start:
                dist = q_start - m_end
                if dist <= 650:
                    between = brief_text[m_end:q_start]
                    blank_breaks = len(re.findall(r"\n\s*\n", between))
                    # A colon right before an indented/new-paragraph quote keeps attribution tight.
                    colon_lead = ":" in between[-40:]
                    if blank_breaks == 0 or (blank_breaks == 1 and colon_lead):
                        score = dist + (blank_breaks * 150)
                        if score < best_score:
                            best_score = score
                            best = cl
            elif m_start >= q_end:
                dist = m_start - q_end
                if dist <= 240:
                    between = brief_text[q_end:m_start]
                    if "\n\n" not in between:
                        # Prefer preceding lead-in citations unless postfix is adjacent.
                        score = dist + 40
                        if score < best_score:
                            best_score = score
                            best = cl

    return best


def _normalize_quote_chars(value: str) -> str:
    replaced = (
        value.replace("“", '"')
        .replace("”", '"')
        .replace("‘", "'")
        .replace("’", "'")
        .replace("—", "-")
        .replace("–", "-")
        .replace("\u00a0", " ")
    )
    return " ".join(replaced.split()).strip()


def _build_normalized_char_map(raw_text: str) -> tuple[str, list[int]]:
    """Build lowercased single-space normalized text plus index mapping back to ``raw_text``."""
    out_chars: list[str] = []
    raw_indices: list[int] = []
    prev_space = True
    for idx, ch in enumerate(raw_text):
        mapped = (
            '"'
            if ch in {"“", "”"}
            else "'"
            if ch in {"‘", "’"}
            else "-"
            if ch in {"—", "–"}
            else " "
            if ch.isspace()
            else ch.lower()
        )
        if mapped == " ":
            if not prev_space:
                out_chars.append(" ")
                raw_indices.append(idx)
                prev_space = True
        else:
            out_chars.append(mapped)
            raw_indices.append(idx)
            prev_space = False
    if out_chars and out_chars[-1] == " ":
        out_chars.pop()
        raw_indices.pop()
    return "".join(out_chars), raw_indices


def _detect_paragraph_ref(raw_text: str, raw_offset: int) -> str | None:
    window_lo = max(0, raw_offset - 600)
    prefix = raw_text[window_lo : raw_offset + 15]
    matches = list(_PARA_MARKER_RE.finditer(prefix))
    if not matches:
        return None
    last = matches[-1]
    num = last.group(1) or last.group(2)
    return f"Para {num}" if num else None


def _closest_corpus_passage(
    raw_doc_text: str,
    quoted_text: str,
) -> tuple[str | None, float, str | None]:
    """Find the passage in ``raw_doc_text`` with highest similarity to ``quoted_text``."""
    clean_doc = " ".join(raw_doc_text.split())
    if not clean_doc:
        return None, 0.0, None

    q_words = [w.lower() for w in _WORD_RE.findall(quoted_text)]
    if not q_words:
        return None, 0.0, None
    q_set = set(q_words)
    q_norm = _normalize_quote_chars(quoted_text).lower()

    # Candidate windows: sentence spans and sliding word windows matching quote length.
    sentences = [
        s.strip() for s in re.split(r"(?<=[.!?])\s+", raw_doc_text) if len(s.strip()) >= 15
    ]
    candidates: list[str] = list(sentences)
    # Also add 2-sentence pairs for multi-sentence quotes.
    for idx in range(len(sentences) - 1):
        pair = f"{sentences[idx]} {sentences[idx + 1]}".strip()
        if len(pair) <= max(len(quoted_text) * 2 + 120, 400):
            candidates.append(pair)

    if not candidates:
        candidates = [clean_doc[: max(len(quoted_text) + 120, 300)]]

    best_passage: str | None = None
    best_score = -1.0
    for cand in candidates:
        c_words = [w.lower() for w in _WORD_RE.findall(cand)]
        if not c_words:
            continue
        overlap = len(q_set & set(c_words)) / max(len(q_set), 1)
        if overlap == 0 and best_score > 0.1:
            continue
        seq_ratio = difflib.SequenceMatcher(
            a=q_norm,
            b=_normalize_quote_chars(cand).lower(),
            autojunk=False,
        ).ratio()
        combined = round(0.65 * seq_ratio + 0.35 * overlap, 4)
        if combined > best_score:
            best_score = combined
            best_passage = " ".join(cand.split())

    para_ref: str | None = None
    if best_passage:
        pos = raw_doc_text.find(best_passage[:40])
        if pos >= 0:
            para_ref = _detect_paragraph_ref(raw_doc_text, pos)

    return best_passage, max(round(best_score, 4), 0.0), para_ref


def _audit_single_quote(
    *,
    quote_index: int,
    quoted_text: str,
    cluster: _CitationCluster,
    resolved_doc: AuthorityDocument | None,
) -> BriefQuoteAuditItem:
    attributed = cluster.display_citation
    if resolved_doc is None or not (resolved_doc.document_text or "").strip():
        return BriefQuoteAuditItem(
            quote_index=quote_index,
            quoted_text=quoted_text,
            attributed_citation=attributed,
            authority_document_id=resolved_doc.id if resolved_doc else None,
            resolved_authority_title=(
                resolve_display_title(resolved_doc)[0] if resolved_doc else None
            ),
            verification_status="source_not_in_corpus",
            verification_label=QUOTE_VERIFICATION_LABELS["source_not_in_corpus"],
            similarity_score=None,
            actual_corpus_passage=None,
            paragraph_ref=None,
            omitted_text=None,
            detected_qualifiers=[],
            finding_note=(
                "Cited authority is not indexed in the CaseOps corpus; verify quotation "
                "directly against an authenticated reporter copy."
            ),
            viewer_href=(f"/app/research/authorities/{resolved_doc.id}" if resolved_doc else None),
        )

    raw_doc = resolved_doc.document_text or ""
    resolved_title = resolve_display_title(resolved_doc)[0]
    viewer_href = f"/app/research/authorities/{resolved_doc.id}"
    norm_doc, raw_map = _build_normalized_char_map(raw_doc)

    has_ellipsis = _ELLIPSIS_SPLIT_RE.search(quoted_text) is not None
    if has_ellipsis:
        raw_frags = [
            _normalize_quote_chars(frag).strip(" ,;:.\"'").lower()
            for frag in _ELLIPSIS_SPLIT_RE.split(quoted_text)
        ]
        frags = [f for f in raw_frags if len(f) >= 6]
        if len(frags) >= 2:
            positions: list[tuple[int, int]] = []
            cursor = 0
            matched_all = True
            for idx, frag in enumerate(frags):
                hit = norm_doc.find(frag, cursor)
                if hit < 0 or (idx > 0 and hit - cursor > 2000):
                    matched_all = False
                    break
                positions.append((hit, hit + len(frag)))
                cursor = hit + len(frag)

            if matched_all and positions:
                raw_span_start = raw_map[positions[0][0]]
                raw_span_end = min(len(raw_doc), raw_map[positions[-1][1] - 1] + 1)
                actual_full = " ".join(raw_doc[raw_span_start:raw_span_end].split())
                para_ref = _detect_paragraph_ref(raw_doc, raw_span_start)

                omitted_segments: list[str] = []
                for idx in range(len(positions) - 1):
                    gap_norm_start = positions[idx][1]
                    gap_norm_end = positions[idx + 1][0]
                    if gap_norm_end > gap_norm_start:
                        g_raw_s = raw_map[gap_norm_start]
                        g_raw_e = min(len(raw_doc), raw_map[gap_norm_end - 1] + 1)
                        seg = " ".join(raw_doc[g_raw_s:g_raw_e].split()).strip(" ,;:-")
                        if seg:
                            omitted_segments.append(seg)

                omitted_joined = " ... ".join(omitted_segments).strip()
                qualifiers: list[str] = []
                for qm in _NEGATION_OR_QUALIFIER_RE.finditer(omitted_joined):
                    q_tok = " ".join(qm.group(1).lower().split())
                    if q_tok not in qualifiers:
                        qualifiers.append(q_tok)

                sim = round(
                    difflib.SequenceMatcher(
                        a=_normalize_quote_chars(quoted_text).lower(),
                        b=_normalize_quote_chars(actual_full).lower(),
                        autojunk=False,
                    ).ratio(),
                    4,
                )

                if qualifiers:
                    note = (
                        "Ellipsis omits intervening statutory/judicial qualification or negation "
                        f"({', '.join(repr(q) for q in qualifiers)}) in the original judgment."
                    )
                    return BriefQuoteAuditItem(
                        quote_index=quote_index,
                        quoted_text=quoted_text,
                        attributed_citation=attributed,
                        authority_document_id=resolved_doc.id,
                        resolved_authority_title=resolved_title,
                        verification_status="ellipsis_omission_risk",
                        verification_label=QUOTE_VERIFICATION_LABELS["ellipsis_omission_risk"],
                        similarity_score=sim,
                        actual_corpus_passage=actual_full,
                        paragraph_ref=para_ref,
                        omitted_text=omitted_joined,
                        detected_qualifiers=qualifiers,
                        finding_note=note,
                        viewer_href=viewer_href,
                    )
                if omitted_joined:
                    return BriefQuoteAuditItem(
                        quote_index=quote_index,
                        quoted_text=quoted_text,
                        attributed_citation=attributed,
                        authority_document_id=resolved_doc.id,
                        resolved_authority_title=resolved_title,
                        verification_status="ellipsis_omission_risk",
                        verification_label=QUOTE_VERIFICATION_LABELS["ellipsis_omission_risk"],
                        similarity_score=sim,
                        actual_corpus_passage=actual_full,
                        paragraph_ref=para_ref,
                        omitted_text=omitted_joined,
                        detected_qualifiers=[],
                        finding_note=(
                            "Ellipsis omits intervening text from the judgment; inspect the full "
                            "unabridged passage in context."
                        ),
                        viewer_href=viewer_href,
                    )

    # Exact substring verification (stripping edge terminal punctuation inside quotes).
    norm_quote = _normalize_quote_chars(quoted_text).strip(" ,;:.!?\"'").lower()
    hit_idx = norm_doc.find(norm_quote) if norm_quote else -1
    if hit_idx >= 0:
        raw_s = raw_map[hit_idx]
        raw_e = min(len(raw_doc), raw_map[min(len(raw_map) - 1, hit_idx + len(norm_quote) - 1)] + 1)
        matched_raw = " ".join(raw_doc[raw_s:raw_e].split())
        para_ref = _detect_paragraph_ref(raw_doc, raw_s)
        return BriefQuoteAuditItem(
            quote_index=quote_index,
            quoted_text=quoted_text,
            attributed_citation=attributed,
            authority_document_id=resolved_doc.id,
            resolved_authority_title=resolved_title,
            verification_status="exact_match",
            verification_label=QUOTE_VERIFICATION_LABELS["exact_match"],
            similarity_score=1.0,
            actual_corpus_passage=matched_raw,
            paragraph_ref=para_ref,
            omitted_text=None,
            detected_qualifiers=[],
            finding_note="Verified verbatim match in the cited judgment text.",
            viewer_href=viewer_href,
        )

    # Quote mismatch: locate the highest-similarity actual passage in the judgment.
    closest_passage, sim_score, para_ref = _closest_corpus_passage(raw_doc, quoted_text)
    return BriefQuoteAuditItem(
        quote_index=quote_index,
        quoted_text=quoted_text,
        attributed_citation=attributed,
        authority_document_id=resolved_doc.id,
        resolved_authority_title=resolved_title,
        verification_status="quote_mismatch",
        verification_label=QUOTE_VERIFICATION_LABELS["quote_mismatch"],
        similarity_score=sim_score,
        actual_corpus_passage=closest_passage,
        paragraph_ref=para_ref,
        omitted_text=None,
        detected_qualifiers=[],
        finding_note=(
            "Quoted wording does not appear verbatim in the cited corpus judgment; "
            "compare against the closest passage from the judgment."
        ),
        viewer_href=viewer_href,
    )


# ---------------------------------------------------------------------------
# Statute Extraction & Contested Proposition / Counter-Authority Recommender
# ---------------------------------------------------------------------------


def _extract_brief_statutes(
    session: Session,
    brief_text: str,
) -> list[BriefStatuteAuditItem]:
    """Extract all statutory references in the brief and attach hydrated crosswalk mappings."""
    counts: dict[tuple[str, str], int] = {}
    ordered_pairs: list[tuple[str, str]] = []

    # 1. Sub-section-preserving scan (e.g. "Section 318(4) BNS", "Section 156(3) CrPC").
    for m in _DETAILED_SUBSECTION_ACT_AFTER_RE.finditer(brief_text):
        sec_tok = m.group(1).strip()
        act_tok = m.group(2).strip()
        parsed_act = parse_section_string(f"Section {sec_tok} {act_tok}")
        if parsed_act is None:
            continue
        sid = parsed_act[0]
        norm_sec = normalize_crosswalk_section_key(sec_tok)
        pair = (sid, norm_sec)
        counts[pair] = counts.get(pair, 0) + 1
        if pair not in ordered_pairs:
            ordered_pairs.append(pair)

    # 2. General multi-section & backward-Act resolver pass for complete recall.
    for sid, base_sec in parse_section_references(brief_text, include_dual_era=False):
        if sid == "constitution-india":
            norm_sec = base_sec
        else:
            norm_sec = normalize_crosswalk_section_key(base_sec)
        # Skip base section if a more specific sub-section of the same base was already captured.
        if any(
            existing_sid == sid
            and (existing_sec == norm_sec or existing_sec.startswith(f"{norm_sec}("))
            for existing_sid, existing_sec in ordered_pairs
        ):
            if (sid, norm_sec) in counts:
                counts[(sid, norm_sec)] += 1
            continue
        pair = (sid, norm_sec)
        counts[pair] = counts.get(pair, 0) + 1
        if pair not in ordered_pairs:
            ordered_pairs.append(pair)

    if not ordered_pairs:
        return []

    # Collect all crosswalk specs across extracted statutes for a single batched DB hydration.
    specs_by_pair: dict[tuple[str, str], list] = {}
    all_specs = []
    for sid, norm_sec in ordered_pairs:
        specs = lookup_raw_crosswalk_specs(sid, norm_sec, include_base_fallback=True)
        specs_by_pair[(sid, norm_sec)] = specs
        for sp in specs:
            if sp not in all_specs:
                all_specs.append(sp)

    hydrated_list = hydrate_crosswalk_specs(session, all_specs)
    hydrated_by_key = {
        (
            entry.code_pair,
            entry.old_provision.section_number,
            entry.new_provision.section_number,
        ): entry
        for entry in hydrated_list
    }

    statute_short_names: dict[str, str] = {sid: meta[0] for sid, meta in STATUTE_META.items()}
    missing_sids = [sid for sid, _ in ordered_pairs if sid not in statute_short_names]
    if missing_sids:
        for row in session.scalars(select(Statute).where(Statute.id.in_(missing_sids))).all():
            statute_short_names[row.id] = row.short_name

    items: list[BriefStatuteAuditItem] = []
    for sid, norm_sec in ordered_pairs:
        short_name = statute_short_names.get(sid) or (STATUTE_SEARCH_ALIASES.get(sid, (sid,))[0])
        canonical = (
            norm_sec
            if norm_sec.lower().startswith(("article ", "section "))
            else format_canonical_section(norm_sec)
        )
        is_repealed = sid in {"ipc-1860", "crpc-1973", "iea-1872"}
        entries = [
            hydrated_by_key[
                (
                    sp.code_pair,
                    normalize_crosswalk_section_key(sp.old_section),
                    normalize_crosswalk_section_key(sp.new_section),
                )
            ]
            for sp in specs_by_pair.get((sid, norm_sec), [])
            if (
                sp.code_pair,
                normalize_crosswalk_section_key(sp.old_section),
                normalize_crosswalk_section_key(sp.new_section),
            )
            in hydrated_by_key
        ]
        items.append(
            BriefStatuteAuditItem(
                statute_id=sid,
                statute_short_name=short_name,
                section_number=norm_sec,
                canonical_provision=canonical,
                occurrence_count=counts.get((sid, norm_sec), 1),
                is_repealed_code=is_repealed,
                crosswalk_entries=entries,
            )
        )
    return items


_LEGAL_PROPOSITION_CUES = re.compile(
    r"\b(submitted|contended|argued|held|settled|maintainable|jurisdiction|limitation|"
    r"quash(?:ed|ing)?|bail|cheating|dishonour|notice|injunction|arbitration|breach|"
    r"evidence|admissible|cognizance|mens\s+rea|prima\s+facie|entitled|liable|barred)\b",
    re.IGNORECASE,
)


def _extract_contested_propositions(
    brief_text: str,
    clusters: list[_CitationCluster],
    statutes: list[BriefStatuteAuditItem],
) -> list[BriefContestedProposition]:
    """Extract top 3-5 substantive legal contentions/grounds from the opposing brief."""
    raw_paragraphs = [
        " ".join(p.split()).strip()
        for p in re.split(
            r"\r?\n\s*\r?\n|\r?\n(?=(?:GROUND\s+[A-Z0-9]+|[0-9]{1,2}\.\s|\([a-z]\)\s))", brief_text
        )
    ]
    candidates: list[tuple[int, int, str]] = []
    for idx, para in enumerate(raw_paragraphs):
        if len(para) < 35:
            continue
        # Skip pure cause-title / signature / prayer headers.
        upper_ratio = sum(1 for c in para if c.isupper()) / max(len(para), 1)
        if upper_ratio > 0.65 and len(para) < 180:
            continue
        cue_hits = len(_LEGAL_PROPOSITION_CUES.findall(para))
        has_cite = any(
            (cl.party_title and cl.party_title.lower() in para.lower())
            or (cl.reporter_or_neutral and cl.reporter_or_neutral.lower() in para.lower())
            for cl in clusters
        )
        has_stat = any(st.section_number.lower() in para.lower() for st in statutes)
        score = cue_hits * 2 + (3 if has_cite else 0) + (2 if has_stat else 0)
        if score > 0 or len(raw_paragraphs) <= 3:
            trimmed = para[:360] + ("..." if len(para) > 360 else "")
            candidates.append((score, idx, trimmed))

    if not candidates and brief_text.strip():
        fallback = " ".join(brief_text.split())[:360]
        candidates.append((1, 0, fallback))

    candidates.sort(key=lambda item: (-item[0], item[1]))
    chosen = sorted(candidates[:5], key=lambda item: item[1])

    propositions: list[BriefContestedProposition] = []
    for out_idx, (_score, _orig_idx, prop_text) in enumerate(chosen, start=1):
        rel_stats = [
            f"{st.statute_short_name} {st.canonical_provision}"
            for st in statutes
            if st.section_number.lower() in prop_text.lower()
            or st.statute_short_name.lower() in prop_text.lower()
        ][:4]
        rel_cites = [
            cl.display_citation
            for cl in clusters
            if (cl.party_title and cl.party_title.lower() in prop_text.lower())
            or (cl.reporter_or_neutral and cl.reporter_or_neutral.lower() in prop_text.lower())
        ][:4]
        propositions.append(
            BriefContestedProposition(
                index=out_idx,
                proposition_text=prop_text,
                related_statutes=rel_stats,
                related_citations=rel_cites,
            )
        )
    return propositions


def _verbatim_passage_for_doc(session: Session, doc: AuthorityDocument) -> str:
    chunk = session.scalar(
        select(AuthorityDocumentChunk.content)
        .where(AuthorityDocumentChunk.authority_document_id == doc.id)
        .order_by(AuthorityDocumentChunk.chunk_index.asc())
        .limit(1)
    )
    source_text = (chunk or doc.document_text or doc.summary or "").strip()
    cleaned = " ".join(source_text.split())
    return cleaned[:380] + ("..." if len(cleaned) > 380 else "")


def _recommend_counter_authorities(
    session: Session,
    *,
    cited_docs_and_summaries: list[
        tuple[_CitationCluster, AuthorityDocument, AuthorityTreatmentSummary]
    ],
    propositions: list[BriefContestedProposition],
    statutes: list[BriefStatuteAuditItem],
    forum_level: str | None,
    court_name: str | None,
) -> list[BriefCounterAuthorityItem]:
    """Recommend verified, corpus-backed counter-authorities (GAP-25)."""
    opponent_doc_ids = {doc.id for _, doc, _ in cited_docs_and_summaries}
    seen_counter_ids: set[str] = set()
    recommendations: list[BriefCounterAuthorityItem] = []

    # Tier 1: Direct treatment counter-authorities (cases that overruled, questioned,
    # or distinguished opposing counsel's cited authorities).
    for cluster, _cited_doc, summary in cited_docs_and_summaries:
        for bucket in summary.buckets:
            t_code = bucket.treatment.lower()
            if t_code in {
                "overruled",
                "reversed",
                "superseded",
                "revoked",
                "obsolete",
                "rescinded",
            }:
                reason_kind: CounterAuthorityReasonLiteral = "overrules_opponent_authority"
            elif t_code in {"doubted", "questioned"}:
                reason_kind = "questions_opponent_authority"
            elif t_code in CAUTION_TREATMENTS:
                reason_kind = "distinguishes_opponent_authority"
            else:
                continue

            for sample in bucket.samples:
                cid = sample.citing_authority_document_id
                if not cid or cid in opponent_doc_ids or cid in seen_counter_ids:
                    continue
                citing_doc = session.scalar(
                    select(AuthorityDocument)
                    .where(AuthorityDocument.id == cid)
                    .where(_available_authority_clause())
                )
                if citing_doc is None:
                    continue
                # Ensure the counter-authority itself has not been overruled.
                citing_summary = summarize_treatments(session, citing_doc.id, samples_per_bucket=1)
                if citing_summary.signal_color == "red":
                    continue

                seen_counter_ids.add(cid)
                passage = (
                    " ".join(sample.evidence_text.split())
                    if sample.evidence_text and sample.evidence_text.strip()
                    else _verbatim_passage_for_doc(session, citing_doc)
                )
                matching_prop = next(
                    (
                        p.proposition_text
                        for p in propositions
                        if cluster.display_citation in p.related_citations
                    ),
                    propositions[0].proposition_text
                    if propositions
                    else f"Rebuts reliance on {cluster.display_citation}",
                )
                recommendations.append(
                    BriefCounterAuthorityItem(
                        authority_document_id=citing_doc.id,
                        title=resolve_display_title(citing_doc)[0],
                        court_name=citing_doc.court_name,
                        forum_level=_coerce_forum_level(citing_doc.forum_level) or "high_court",
                        decision_date=citing_doc.decision_date,
                        citation=citing_doc.neutral_citation or citing_doc.case_reference,
                        signal_color=_coerce_signal_color(citing_summary.signal_color),
                        signal_label=citing_summary.signal_label,
                        recommendation_kind=reason_kind,
                        recommendation_label=COUNTER_REASON_LABELS[reason_kind],
                        addresses_proposition=matching_prop,
                        targets_opponent_citation=cluster.display_citation,
                        verbatim_passage=passage,
                        viewer_href=f"/app/research/authorities/{citing_doc.id}",
                    )
                )
                if len(recommendations) >= 8:
                    return recommendations

    # Tier 2: Corpus search across contested propositions + dual-era statute expansions.
    search_queries: list[tuple[str, str]] = []
    for prop in propositions[:4]:
        q_clean = re.sub(r"[^A-Za-z0-9\s()/.-]", " ", prop.proposition_text)
        q_clean = " ".join(q_clean.split())[:220]
        if len(q_clean) >= 12:
            search_queries.append((q_clean, prop.proposition_text))

    for st in statutes[:3]:
        for exp_sid, exp_sec in expand_dual_era_statute_references(
            st.statute_id, st.section_number
        ):
            alias = (
                STATUTE_META.get(exp_sid, (None,))[0]
                or (STATUTE_SEARCH_ALIASES.get(exp_sid, (exp_sid,))[0])
            )
            q_stat = f"{exp_sec} {alias}"
            prop_label = (
                propositions[0].proposition_text
                if propositions
                else f"Statutory interpretation of {st.statute_short_name} {st.canonical_provision}"
            )
            search_queries.append((q_stat, prop_label))

    tier2_candidates: list[tuple[int, BriefCounterAuthorityItem]] = []
    for query_str, prop_label in search_queries[:6]:
        try:
            hits = search_authority_catalog(
                session,
                query=query_str,
                limit=6,
                skip_rerank=True,
            )
        except Exception:  # noqa: BLE001
            continue

        for hit in hits:
            aid = hit.authority_document_id
            if aid in opponent_doc_ids or aid in seen_counter_ids:
                continue
            if hit.signal_color == "red" or hit.adverse_count > 0:
                continue
            seen_counter_ids.add(aid)

            # Boost Supreme Court, same-High-Court, and positive-signal authorities.
            rank_bonus = hit.score
            if hit.forum_level == "supreme_court":
                rank_bonus += 40
            elif court_name and court_name.lower() in hit.court_name.lower():
                rank_bonus += 25
            elif forum_level and hit.forum_level == forum_level:
                rank_bonus += 10
            if hit.signal_color == "green":
                rank_bonus += 20

            snippet = " ".join((hit.snippet or hit.summary or "").split()).strip()
            if not snippet:
                continue

            tier2_candidates.append(
                (
                    rank_bonus,
                    BriefCounterAuthorityItem(
                        authority_document_id=aid,
                        title=hit.title,
                        court_name=hit.court_name,
                        forum_level=hit.forum_level,
                        decision_date=hit.decision_date,
                        citation=hit.neutral_citation or hit.case_reference,
                        signal_color=hit.signal_color,
                        signal_label=hit.signal_label,
                        recommendation_kind="binding_counter_precedent",
                        recommendation_label=COUNTER_REASON_LABELS["binding_counter_precedent"],
                        addresses_proposition=prop_label,
                        targets_opponent_citation=None,
                        verbatim_passage=snippet[:380] + ("..." if len(snippet) > 380 else ""),
                        viewer_href=f"/app/research/authorities/{aid}",
                    ),
                )
            )

    tier2_candidates.sort(key=lambda item: -item[0])
    for _bonus, item in tier2_candidates:
        recommendations.append(item)
        if len(recommendations) >= 8:
            break

    return recommendations


# ---------------------------------------------------------------------------
# Main Entry Point
# ---------------------------------------------------------------------------


def analyze_opposing_brief(
    session: Session,
    *,
    context: SessionContext,
    payload: BriefAnalysisRequest,
) -> BriefAnalysisResponse:
    """Run full deterministic corpus-grounded analysis on an opposing brief or pleading."""
    if payload.matter_id:
        matter = session.scalar(
            select(Matter)
            .where(Matter.id == payload.matter_id)
            .where(Matter.company_id == context.company.id)
        )
        if matter is None:
            raise NotFoundError("Matter not found.")
        assert_access(session, context=context, matter=matter)

    brief_text = payload.brief_text
    title = payload.title or "Opposing Brief Analysis"

    # 1. Extract citations (+ supra / ibid resolution) & statutes (+ crosswalk hydration).
    clusters = _extract_citation_clusters(brief_text)
    statutes = _extract_brief_statutes(session, brief_text)

    # 2. Resolve citations against corpus & run Shepard's treatment audit.
    cited_items: list[BriefCitedAuthorityAuditItem] = []
    resolved_by_cluster_key: dict[str, AuthorityDocument] = {}
    cited_docs_and_summaries: list[
        tuple[_CitationCluster, AuthorityDocument, AuthorityTreatmentSummary]
    ] = []

    for cl in clusters:
        doc = _resolve_cluster_in_corpus(session, cl)
        excerpt = _context_excerpt(brief_text, cl.first_start, cl.first_end)
        if doc is None:
            cited_items.append(
                BriefCitedAuthorityAuditItem(
                    citation_key=cl.key,
                    extracted_citation=cl.display_citation,
                    party_title=cl.party_title,
                    reporter_or_neutral=cl.reporter_or_neutral,
                    occurrence_count=len(cl.mention_spans),
                    supra_mentions_resolved=cl.supra_count,
                    context_excerpt=excerpt,
                    resolved_in_corpus=False,
                    signal_color="grey",
                    signal_label="Not in corpus",
                )
            )
            continue

        resolved_by_cluster_key[cl.key] = doc
        t_summary = summarize_treatments(session, doc.id, samples_per_bucket=4)
        cited_docs_and_summaries.append((cl, doc, t_summary))

        sig_color = _coerce_signal_color(t_summary.signal_color)
        sig_label = t_summary.signal_label
        worst_t = t_summary.worst_treatment
        is_adverse = t_summary.has_adverse_treatment or sig_color in {"red", "orange"}

        # Honour explicit authority_status="overruled" metadata if stored directly on the document.
        if (doc.authority_status or "").strip().lower() in ADVERSE_TREATMENTS and not is_adverse:
            raw_status = (doc.authority_status or "").strip().lower()
            sig_color = _coerce_signal_color(signal_color_for_treatment(raw_status))
            sig_label = treatment_label_for_code(raw_status)
            worst_t = raw_status
            is_adverse = True

        is_caution = (
            sig_color == "yellow"
            or (sig_color == "mixed" and not is_adverse)
            or any(b.treatment in CAUTION_TREATMENTS for b in t_summary.buckets)
        )

        adverse_samples: list[BriefAdverseCitingSample] = []
        for bucket in t_summary.buckets:
            if bucket.treatment in ADVERSE_TREATMENTS or bucket.treatment in CAUTION_TREATMENTS:
                for sample in bucket.samples:
                    if sample.citing_authority_document_id:
                        adverse_samples.append(
                            BriefAdverseCitingSample(
                                citing_authority_id=sample.citing_authority_document_id,
                                citing_title=sample.citing_title or "Citing judgment",
                                citing_citation=sample.citing_neutral_citation,
                                citing_court_name=sample.citing_court_name,
                                citing_decision_date=sample.citing_decision_date,
                                treatment=sample.treatment,
                                treatment_label=sample.signal_label,
                                evidence_text=sample.evidence_text,
                            )
                        )

        cited_items.append(
            BriefCitedAuthorityAuditItem(
                citation_key=cl.key,
                extracted_citation=cl.display_citation,
                party_title=cl.party_title,
                reporter_or_neutral=cl.reporter_or_neutral,
                occurrence_count=len(cl.mention_spans),
                supra_mentions_resolved=cl.supra_count,
                context_excerpt=excerpt,
                resolved_in_corpus=True,
                authority_document_id=doc.id,
                resolved_title=resolve_display_title(doc)[0],
                court_name=doc.court_name,
                forum_level=_coerce_forum_level(doc.forum_level),
                decision_date=doc.decision_date,
                canonical_citation=doc.neutral_citation or doc.case_reference,
                signal_color=sig_color,
                signal_label=sig_label,
                is_adverse=is_adverse,
                is_caution=is_caution,
                worst_treatment=worst_t,
                adverse_count=max(t_summary.adverse_count, 1 if is_adverse else 0),
                total_incoming_citations=t_summary.total_incoming,
                adverse_citing_samples=adverse_samples[:4],
                viewer_href=f"/app/research/authorities/{doc.id}",
            )
        )

    # 3. Extract and verify verbatim quotes & ellipsis omissions near citations.
    quote_blocks = _extract_quoted_blocks(brief_text)
    quote_audits: list[BriefQuoteAuditItem] = []
    for q_start, q_end, q_text in quote_blocks:
        attributed_cluster = _attribute_quote_to_cluster(brief_text, q_start, q_end, clusters)
        if attributed_cluster is None:
            continue
        resolved_doc = resolved_by_cluster_key.get(attributed_cluster.key)
        quote_audits.append(
            _audit_single_quote(
                quote_index=len(quote_audits) + 1,
                quoted_text=q_text,
                cluster=attributed_cluster,
                resolved_doc=resolved_doc,
            )
        )

    # 4. Extract contested propositions & recommend corpus-backed counter-authorities.
    propositions = _extract_contested_propositions(brief_text, clusters, statutes)
    counter_authorities = _recommend_counter_authorities(
        session,
        cited_docs_and_summaries=cited_docs_and_summaries,
        propositions=propositions,
        statutes=statutes,
        forum_level=payload.forum_level,
        court_name=payload.court_name,
    )

    # 5. Summary KPI aggregation.
    resolved_count = sum(1 for c in cited_items if c.resolved_in_corpus)
    adverse_or_caution = sum(1 for c in cited_items if c.is_adverse or c.is_caution)
    overruled_or_adverse = sum(1 for c in cited_items if c.is_adverse)
    supra_total = sum(c.supra_mentions_resolved for c in cited_items)
    exact_quotes = sum(1 for q in quote_audits if q.verification_status == "exact_match")
    discrepancy_quotes = sum(
        1
        for q in quote_audits
        if q.verification_status in {"quote_mismatch", "ellipsis_omission_risk"}
    )
    crosswalk_hit_count = sum(1 for st in statutes if st.crosswalk_entries)

    summary = BriefAnalysisSummaryKpis(
        citations_audited=len(cited_items),
        corpus_resolved_citations=resolved_count,
        unresolved_external_citations=len(cited_items) - resolved_count,
        supra_or_ibid_resolved=supra_total,
        adverse_or_caution_signals=adverse_or_caution,
        overruled_or_adverse_count=overruled_or_adverse,
        quotes_audited=len(quote_audits),
        exact_quote_matches=exact_quotes,
        quote_discrepancies=discrepancy_quotes,
        statutes_extracted=len(statutes),
        new_code_crosswalk_matches=crosswalk_hit_count,
        counter_authorities_found=len(counter_authorities),
    )

    return BriefAnalysisResponse(
        title=title,
        generated_at=datetime.now(UTC),
        char_count=len(brief_text),
        summary=summary,
        contested_propositions=propositions,
        cited_authorities=cited_items,
        quote_audits=quote_audits,
        statute_references=statutes,
        counter_authorities=counter_authorities,
    )


__all__ = [
    "ALLOWED_BRIEF_EXTENSIONS",
    "COUNTER_REASON_LABELS",
    "QUOTE_VERIFICATION_LABELS",
    "analyze_opposing_brief",
    "extract_brief_upload_text",
]
