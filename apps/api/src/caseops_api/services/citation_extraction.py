"""Citation extraction — populates authority_citations from
authority_documents.document_text.

Indian legal citation formats are messy. We focus on the most-common
reporter formats first; add more as the corpus reveals them:

  (YYYY) N SCC NNN     -> Supreme Court Cases
  AIR YYYY SC NNN      -> All India Reporter (SC)
  AIR YYYY <STATE>HC NNN -> AIR HC volumes (Delhi/Bombay/etc.)
  (YYYY) N SCR NNN     -> Supreme Court Reports
  YYYY SCC OnLine SC NNN  -> SCC OnLine SC
  YYYY SCC OnLine <HC> NNN  -> SCC OnLine HC
  (YYYY) N CrLJ NNN    -> Criminal Law Journal
  (YYYY) N JT NNN      -> Judgments Today
  YYYY (N) SCALE NNN   -> SCALE

Each match is normalised to a canonical lowercase form for
deduplication. Resolution against our own corpus is by:
- exact match on authority_documents.neutral_citation
- exact match on authority_documents.case_reference

Most cited authorities will NOT be in our corpus (older judgments,
unreported decisions, foreign citations) — those rows still get
inserted with cited_authority_document_id=NULL for raw count, but
L-B aggregation only counts resolved (NOT NULL) rows.

Per `feedback_corpus_spend_audit`: zero hosted LLM spend (pure regex).
Idempotent on (source_authority_document_id, normalized_reference)
unique constraint.
"""
from __future__ import annotations

import logging
import re
from collections import Counter
from dataclasses import dataclass, field
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.orm import Session

from caseops_api.db.models import AuthorityCitationTreatment
from caseops_api.services.citation_treatment import (
    classify_citation_treatment,
)

logger = logging.getLogger(__name__)


_AIR_HC_CANONICAL: dict[str, str] = {
    "del": "Del",
    "delhi": "Del",
    "bom": "Bom",
    "bombay": "Bom",
    "mad": "Mad",
    "madras": "Mad",
    "cal": "Cal",
    "calcutta": "Cal",
    "all": "All",
    "allahabad": "All",
    "kar": "Kar",
    "kant": "Kar",
    "karnataka": "Kar",
    "ker": "Ker",
    "kerala": "Ker",
    "guj": "Guj",
    "gujarat": "Guj",
    "pat": "Pat",
    "patna": "Pat",
    "p&h": "P&H",
    "ph": "P&H",
    "punj": "P&H",
    "raj": "Raj",
    "rajasthan": "Raj",
    "mp": "MP",
    "ori": "Ori",
    "orissa": "Ori",
    "odisha": "Ori",
    "gau": "Gau",
    "gauhati": "Gau",
    "ap": "AP",
    "hyd": "Tel",
    "tel": "Tel",
    "ts": "Tel",
    "hp": "HP",
    "j&k": "J&K",
    "jk": "J&K",
    "jhar": "Jhar",
    "chh": "Chh",
    "cg": "Chh",
    "utt": "Utt",
    "utr": "Utt",
    "sik": "Sikk",
    "sikk": "Sikk",
    "tri": "Trip",
    "trip": "Trip",
    "mani": "Mani",
    "megh": "Megh",
}

_SCC_ONLINE_FORUM_CANONICAL: dict[str, str] = {
    "del": "Del",
    "bom": "Bom",
    "mad": "Mad",
    "cal": "Cal",
    "kar": "Kar",
    "kant": "Kar",
    "all": "All",
    "tel": "Tel",
    "ts": "Tel",
    "ker": "Ker",
    "guj": "Guj",
    "p&h": "P&H",
    "ph": "P&H",
    "pat": "Pat",
    "raj": "Raj",
    "mp": "MP",
    "ori": "Ori",
    "gau": "Gau",
    "ap": "AP",
    "hp": "HP",
    "j&k": "J&K",
    "jk": "J&K",
    "jhar": "Jhar",
    "chh": "Chh",
    "utt": "Utt",
    "sikk": "Sikk",
    "trip": "Trip",
    "mani": "Mani",
    "megh": "Megh",
    "nclat": "NCLAT",
    "nclt": "NCLT",
    "itat": "ITAT",
    "sat": "SAT",
    "cci": "CCI",
    "aptel": "APTEL",
    "ngt": "NGT",
    "cestat": "CESTAT",
    "cat": "CAT",
    "ncdrc": "NCDRC",
    "drat": "DRAT",
    "drt": "DRT",
    "tdsat": "TDSAT",
    "rera": "RERA",
}

_AIR_HC_TOKEN_PATTERN = (
    r"(?:P\s*&\s*H|J\s*&\s*K|M\.?\s*P\.?|A\.?\s*P\.?|H\.?\s*P\.?|"
    r"Delhi|Del|Bombay|Bom|Madras|Mad|Calcutta|Cal|Allahabad|All|"
    r"Karnataka|Kant|Kar|Kerala|Ker|Gujarat|Guj|Patna|Pat|Punj|"
    r"Rajasthan|Raj|Orissa|Odisha|Ori|Gauhati|Gau|Tel|TS|Hyd|"
    r"Jhar|Chh|CG|Utt|Utr|Sikk|Sik|Trip|Tri|Mani|Megh)"
)

_SCC_ONLINE_FORUM_PATTERN = (
    r"(?:P\s*&\s*H|J\s*&\s*K|NCLAT|NCLT|ITAT|APTEL|CESTAT|NCDRC|TDSAT|"
    r"DRAT|DRT|RERA|SAT|CCI|NGT|CAT|Del|Bom|Mad|Cal|Kant|Kar|All|Tel|TS|"
    r"Ker|Guj|Pat|Raj|MP|Ori|Gau|AP|HP|Jhar|Chh|Utt|Sikk|Trip|Mani|Megh)"
)


# Citation regexes — kept loose to capture format variations in real
# judgments (parenthesis vs no parenthesis around year, single/double
# spaces, comma vs no comma between volume and reporter).
_CITATION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    # (YYYY) N SCC NNN — also handles "(YYYY) N S.C.C. NNN"
    ("scc", re.compile(
        r"\(?\s*(\d{4})\s*\)?\s+(\d+)\s+S\.?\s*C\.?\s*C\.?\s+(\d+)",
        re.IGNORECASE,
    )),
    # Supreme Court Neutral Citation: YYYY INSC NNN
    ("insc", re.compile(
        r"\b(\d{4})\s+INSC\s+(\d+)\b",
        re.IGNORECASE,
    )),
    # High Court Neutral Citation: YYYY:<HC_CODE>[-<BENCH>]:NNNN
    ("hc_neutral", re.compile(
        r"\b(\d{4})\s*:\s*([A-Z]{2,8}(?:-[A-Z]{1,6})?)\s*:\s*(\d+)\b",
        re.IGNORECASE,
    )),
    # AIR YYYY SC NNN
    ("air_sc", re.compile(
        r"\bAIR\s+(\d{4})\s+SC\s+(\d+)\b", re.IGNORECASE,
    )),
    # AIR YYYY <HC> NNN (e.g., AIR 2021 Del 45, AIR 2021 P&H 30)
    ("air_hc", re.compile(
        rf"\bAIR\s+(\d{{4}})\s+({_AIR_HC_TOKEN_PATTERN})\s+(\d+)\b",
        re.IGNORECASE,
    )),
    # (YYYY) N SCR NNN
    ("scr", re.compile(
        r"\(?\s*(\d{4})\s*\)?\s+(\d+)\s+S\.?\s*C\.?\s*R\.?\s+(\d+)",
        re.IGNORECASE,
    )),
    # YYYY SCC OnLine SC NNN
    ("scc_online_sc", re.compile(
        r"\b(\d{4})\s+S\.?\s*C\.?\s*C\.?\s+On\s*Line\s+SC\s+(\d+)\b",
        re.IGNORECASE,
    )),
    # YYYY SCC OnLine <HC/Tribunal> NNN
    ("scc_online", re.compile(
        rf"\b(\d{{4}})\s+S\.?\s*C\.?\s*C\.?\s+On\s*Line\s+({_SCC_ONLINE_FORUM_PATTERN})\s+(\d+)\b",
        re.IGNORECASE,
    )),
    # (YYYY) N CrLJ NNN
    ("crlj", re.compile(
        r"\(?\s*(\d{4})\s*\)?\s+(\d+)\s+Cr\.?\s*L\.?\s*J\.?\s+(\d+)",
        re.IGNORECASE,
    )),
    # YYYY (N) SCALE NNN
    ("scale", re.compile(
        r"(\d{4})\s+\(\s*(\d+)\s*\)\s+SCALE\s+(\d+)",
        re.IGNORECASE,
    )),
    # (YYYY) N JT NNN
    ("jt", re.compile(
        r"\(?\s*(\d{4})\s*\)?\s+(\d+)\s+JT\s+(\d+)",
        re.IGNORECASE,
    )),
    # (YYYY) N DLT NNN or YYYY (N) DLT NNN
    ("dlt", re.compile(
        r"(?:\(\s*((?:19|20)\d{2})\s*\)\s+(\d{1,4})|((?:19|20)\d{2})\s+\(\s*(\d{1,4})\s*\))"
        r"\s+D\.?\s*L\.?\s*T\.?\s+(\d+)\b",
        re.IGNORECASE,
    )),
    # NNN (YYYY) DLT NNN (volume-first Delhi Law Times convention)
    ("dlt_vol_first", re.compile(
        r"\b(\d{1,4})\s+\(\s*((?:19|20)\d{2})\s*\)\s+D\.?\s*L\.?\s*T\.?\s+(\d+)\b",
        re.IGNORECASE,
    )),
    # (YYYY) N Bom CR NNN or YYYY (N) Bom CR NNN
    ("bom_cr", re.compile(
        r"(?:\(\s*((?:19|20)\d{2})\s*\)\s+(\d{1,3})|((?:19|20)\d{2})\s+\(\s*(\d{1,3})\s*\))"
        r"\s+Bom\.?\s*C\.?\s*R\.?\s+(\d+)\b",
        re.IGNORECASE,
    )),
    # (YYYY) N MLJ NNN or YYYY (N) MLJ NNN
    ("mlj", re.compile(
        r"(?:\(\s*((?:19|20)\d{2})\s*\)\s+(\d{1,3})|((?:19|20)\d{2})\s+\(\s*(\d{1,3})\s*\))"
        r"\s+M\.?\s*L\.?\s*J\.?\s+(\d+)\b",
        re.IGNORECASE,
    )),
    # YYYY (N) KLT NNN or (YYYY) N KLT NNN
    ("klt", re.compile(
        r"(?:((?:19|20)\d{2})\s+\(\s*(\d{1,3})\s*\)|\(\s*((?:19|20)\d{2})\s*\)\s+(\d{1,3}))"
        r"\s+K\.?\s*L\.?\s*T\.?\s+(\d+)\b",
        re.IGNORECASE,
    )),
    # [YYYY] NNN ITR NNN or (YYYY) NNN ITR NNN
    ("itr", re.compile(
        r"(?:\[\s*((?:19|20)\d{2})\s*\]|\(\s*((?:19|20)\d{2})\s*\))"
        r"\s+(\d{1,4})\s+I\.?\s*T\.?\s*R\.?\s+(\d+)\b",
        re.IGNORECASE,
    )),
    # [YYYY] NNN Comp Cas NNN or (YYYY) NNN Comp Cas NNN
    ("comp_cas", re.compile(
        r"(?:\[\s*((?:19|20)\d{2})\s*\]|\(\s*((?:19|20)\d{2})\s*\))"
        r"\s+(\d{1,4})\s+Comp\.?\s*Cas\.?\s+(\d+)\b",
        re.IGNORECASE,
    )),
]


@dataclass
class ExtractionSummary:
    docs_processed: int = 0
    docs_skipped_already_done: int = 0
    citations_extracted: int = 0
    citations_resolved: int = 0
    citations_inserted: int = 0
    by_reporter: Counter = field(default_factory=Counter)


def _normalise(reporter: str, year: str, vol: str | None, page: str) -> str:
    """Canonical lowercase form for dedup. Drop optional volume so
    '(2018) 6 SCC 1' and '(2018) SCC 1' map to the same key when the
    reporter doesn't use volumes (rare but happens with reprint
    citations)."""
    parts = [reporter, year]
    if vol is not None:
        parts.append(vol)
    parts.append(page)
    return ":".join(parts).lower()


def _format_text(reporter: str, year: str, vol: str | None, page: str) -> str:
    """Human-readable form for citation_text storage."""
    if reporter == "scc":
        return f"({year}) {vol} SCC {page}"
    if reporter == "insc":
        return f"{year} INSC {page}"
    if reporter == "hc_neutral":
        return f"{year}:{(vol or '').upper()}:{page}"
    if reporter == "air_sc":
        return f"AIR {year} SC {page}"
    if reporter == "air_hc":
        return f"AIR {year} {vol} {page}"
    if reporter == "scr":
        return f"({year}) {vol} SCR {page}"
    if reporter == "scc_online_sc":
        return f"{year} SCC OnLine SC {page}"
    if reporter == "scc_online":
        return f"{year} SCC OnLine {vol} {page}"
    if reporter == "crlj":
        return f"({year}) {vol} CrLJ {page}"
    if reporter == "scale":
        return f"{year} ({vol}) SCALE {page}"
    if reporter == "jt":
        return f"({year}) {vol} JT {page}"
    if reporter == "dlt":
        return f"({year}) {vol} DLT {page}"
    if reporter == "bom_cr":
        return f"({year}) {vol} Bom CR {page}"
    if reporter == "mlj":
        return f"({year}) {vol} MLJ {page}"
    if reporter == "klt":
        return f"{year} ({vol}) KLT {page}"
    if reporter == "itr":
        return f"[{year}] {vol} ITR {page}"
    if reporter == "comp_cas":
        return f"[{year}] {vol} Comp Cas {page}"
    return f"{year} {reporter} {page}"


def _canonical_forum_token(raw_token: str, mapping: dict[str, str]) -> str | None:
    compact = re.sub(r"[\s.]+", "", raw_token).lower()
    return mapping.get(compact)


def _extract_citations_with_raw(
    text_body: str,
) -> list[tuple[str, str, str, str]]:
    """Return deduped ``(normalized_reference, citation_text, reporter, raw_match)``."""
    if not text_body:
        return []
    seen: set[str] = set()
    out: list[tuple[str, str, str, str]] = []
    for pat_name, pat in _CITATION_PATTERNS:
        for m in pat.finditer(text_body):
            groups = m.groups()
            reporter = pat_name
            vol: str | None = None

            if pat_name in ("air_sc", "scc_online_sc", "insc"):
                year, page = groups[0], groups[1]
            elif pat_name == "hc_neutral":
                year, raw_code, page = groups[0], groups[1], groups[2]
                vol = raw_code.strip().upper()
            elif pat_name == "air_hc":
                year, raw_court, page = groups[0], groups[1], groups[2]
                canon = _canonical_forum_token(raw_court, _AIR_HC_CANONICAL)
                if canon is None:
                    continue
                vol = canon
            elif pat_name == "scc_online":
                year, raw_forum, page = groups[0], groups[1], groups[2]
                canon = _canonical_forum_token(raw_forum, _SCC_ONLINE_FORUM_CANONICAL)
                if canon is None:
                    continue
                vol = canon
            elif pat_name == "dlt_vol_first":
                reporter = "dlt"
                vol, year, page = groups[0], groups[1], groups[2]
            elif pat_name in ("dlt", "bom_cr", "mlj", "klt"):
                year = groups[0] or groups[2]
                vol = groups[1] or groups[3]
                page = groups[4]
            elif pat_name in ("itr", "comp_cas"):
                year = groups[0] or groups[1]
                vol = groups[2]
                page = groups[3]
            else:
                year, vol, page = groups[0], groups[1], groups[2]

            try:
                yi = int(year)
                pi = int(page)
            except (TypeError, ValueError):
                continue
            if yi < 1860 or yi > 2030:
                continue
            if pi < 1 or pi > 99999:
                continue
            norm = _normalise(reporter, year, vol, page)
            if norm in seen:
                continue
            seen.add(norm)
            out.append((norm, _format_text(reporter, year, vol, page), reporter, m.group(0)))
    return out


def extract_citations_from_text(text_body: str) -> list[tuple[str, str, str]]:
    """Returns deduped list of (normalized_reference, citation_text, reporter)
    for one document's full text."""
    return [
        (norm, ctext, reporter)
        for norm, ctext, reporter, _ in _extract_citations_with_raw(text_body)
    ]


def _resolve_against_corpus(
    session: Session, normalized_reference: str, citation_text: str,
) -> str | None:
    """Best-effort: try to find an authority_document whose
    neutral_citation or case_reference matches the citation text.

    Exact match on lowercased citation_text against neutral_citation
    or case_reference. Loose enough to catch normal corpus entries,
    strict enough to refuse partial matches.
    """
    needle_lower = citation_text.lower()
    row = session.execute(
        text(
            "SELECT id FROM authority_documents "
            "WHERE LOWER(neutral_citation) = :n "
            "   OR LOWER(case_reference) = :n "
            "LIMIT 1"
        ),
        {"n": needle_lower},
    ).first()
    if row:
        return row[0]
    # Looser variant: substring match. Many corpus rows have
    # case_reference like "Civil Appeal No. 100 of 2018, (2018) 6 SCC 1"
    # so a substring hit is usually the right doc.
    row = session.execute(
        text(
            "SELECT id FROM authority_documents "
            "WHERE LOWER(case_reference) LIKE :pat "
            "   OR LOWER(neutral_citation) LIKE :pat "
            "LIMIT 1"
        ),
        {"pat": f"%{needle_lower}%"},
    ).first()
    return row[0] if row else None


def extract_for_one_document(
    session: Session, doc_id: str, document_text: str,
) -> tuple[int, int, Counter]:
    """Extract + persist citations for one source document.

    Returns (n_extracted, n_resolved, reporter_counter). Idempotent on
    the (source_authority_document_id, normalized_reference) unique
    constraint via pre-flight existence check (portable across
    SQLite + Postgres). Re-extraction enriches ``paragraph_ref`` and
    ``proposition_text`` and upgrades ``neutral`` rows when a judicial
    cue fires, while NEVER overwriting an existing non-neutral treatment
    with ``neutral``.
    """
    cites = _extract_citations_with_raw(document_text)
    if not cites:
        return (0, 0, Counter())

    existing_rows = {
        row[0]: {
            "id": row[1],
            "treatment": row[2],
            "paragraph_ref": row[3],
            "proposition_text": row[4],
            "cited_id": row[5],
        }
        for row in session.execute(
            text(
                "SELECT normalized_reference, id, treatment, "
                "       paragraph_ref, proposition_text, "
                "       cited_authority_document_id "
                "FROM authority_citations "
                "WHERE source_authority_document_id = :s"
            ),
            {"s": doc_id},
        ).fetchall()
    }

    doc_lower = document_text.lower()
    neutral_val = AuthorityCitationTreatment.NEUTRAL.value
    n_resolved = 0
    n_inserted = 0
    by_reporter: Counter = Counter()
    for norm, ctext, reporter, raw_match in cites:
        by_reporter[reporter] += 1
        lookup_ctext = ctext if ctext.lower() in doc_lower else raw_match
        treatment_result = classify_citation_treatment(document_text, lookup_ctext)
        treatment_value = treatment_result.treatment.value
        treatment_evidence = treatment_result.evidence_text
        treatment_confidence = (
            float(treatment_result.confidence)
            if treatment_result.treatment != AuthorityCitationTreatment.NEUTRAL
            else None
        )
        paragraph_ref = (
            treatment_result.paragraph_ref[:64]
            if treatment_result.paragraph_ref
            else None
        )
        proposition_text = treatment_result.proposition_text

        if norm in existing_rows:
            ex = existing_rows[norm]
            ex_treatment = (ex["treatment"] or neutral_val).strip().lower()
            cited_id = ex["cited_id"]
            newly_resolved = False
            if cited_id is None:
                resolved = _resolve_against_corpus(session, norm, ctext)
                if resolved and resolved != doc_id:
                    cited_id = resolved
                    newly_resolved = True

            upgrade_treatment = (
                ex_treatment == neutral_val and treatment_value != neutral_val
            )
            needs_meta_backfill = (
                (ex["paragraph_ref"] is None and paragraph_ref is not None)
                or (ex["proposition_text"] is None and proposition_text is not None)
                or newly_resolved
            )
            if upgrade_treatment:
                session.execute(
                    text(
                        "UPDATE authority_citations "
                        "SET treatment = :treatment, "
                        "    treatment_evidence_text = :evidence, "
                        "    treatment_confidence = :confidence, "
                        "    treatment_classified_at = CURRENT_TIMESTAMP, "
                        "    paragraph_ref = COALESCE(:para_ref, paragraph_ref), "
                        "    proposition_text = COALESCE(:prop_text, proposition_text), "
                        "    cited_authority_document_id = "
                        "COALESCE(cited_authority_document_id, :cited) "
                        "WHERE id = :id"
                    ),
                    {
                        "id": ex["id"],
                        "treatment": treatment_value,
                        "evidence": treatment_evidence,
                        "confidence": treatment_confidence,
                        "para_ref": paragraph_ref,
                        "prop_text": proposition_text,
                        "cited": cited_id,
                    },
                )
            elif needs_meta_backfill:
                session.execute(
                    text(
                        "UPDATE authority_citations "
                        "SET paragraph_ref = COALESCE(paragraph_ref, :para_ref), "
                        "    proposition_text = COALESCE(proposition_text, :prop_text), "
                        "    cited_authority_document_id = "
                        "COALESCE(cited_authority_document_id, :cited) "
                        "WHERE id = :id"
                    ),
                    {
                        "id": ex["id"],
                        "para_ref": paragraph_ref,
                        "prop_text": proposition_text,
                        "cited": cited_id,
                    },
                )
            if newly_resolved:
                n_resolved += 1
            continue

        cited_id = _resolve_against_corpus(session, norm, ctext)
        if cited_id == doc_id:
            # A document citing itself is almost always a parser
            # artifact (header repetition). Skip.
            continue
        if cited_id:
            n_resolved += 1
        try:
            session.execute(
                text(
                    "INSERT INTO authority_citations "
                    "(id, source_authority_document_id, "
                    " cited_authority_document_id, citation_text, "
                    " normalized_reference, treatment, "
                    " treatment_evidence_text, treatment_confidence, "
                    " paragraph_ref, proposition_text, "
                    " treatment_classified_at, created_at) "
                    "VALUES (:id, :src, :cited, :ctext, :norm, "
                    " :treatment, :evidence, :confidence, "
                    " :para_ref, :prop_text, "
                    " CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                ),
                {
                    "id": str(uuid4()),
                    "src": doc_id,
                    "cited": cited_id,
                    "ctext": ctext[:255],
                    "norm": norm[:255],
                    "treatment": treatment_value,
                    "evidence": treatment_evidence,
                    "confidence": treatment_confidence,
                    "para_ref": paragraph_ref,
                    "prop_text": proposition_text,
                },
            )
            n_inserted += 1
        except Exception as exc:
            logger.debug(
                "Insert citation failed for doc=%s norm=%s: %s",
                doc_id, norm, exc,
            )
            session.rollback()
            continue
    return (len(cites), n_resolved, by_reporter)


def run_extraction(
    session: Session, *, batch_size: int = 200, limit: int | None = None,
) -> ExtractionSummary:
    """Iterate authority_documents with text, extract + persist
    citations. Resumable — already-extracted source docs (any rows in
    authority_citations for source_id) are skipped."""
    s = ExtractionSummary()
    offset = 0
    while True:
        rows = session.execute(
            text(
                "SELECT id, document_text FROM authority_documents "
                "WHERE document_text IS NOT NULL "
                "ORDER BY created_at ASC, id ASC "
                "LIMIT :lim OFFSET :off"
            ),
            {"lim": batch_size, "off": offset},
        ).fetchall()
        if not rows:
            break
        for r in rows:
            doc_id, body = r[0], r[1]
            # Skip if any citations already extracted for this source.
            already = session.execute(
                text(
                    "SELECT 1 FROM authority_citations "
                    "WHERE source_authority_document_id = :s LIMIT 1"
                ),
                {"s": doc_id},
            ).first()
            if already:
                s.docs_skipped_already_done += 1
                continue
            n_ex, n_res, reps = extract_for_one_document(session, doc_id, body)
            s.docs_processed += 1
            s.citations_extracted += n_ex
            s.citations_resolved += n_res
            s.citations_inserted += n_ex  # roughly; off by skipped dedups
            s.by_reporter.update(reps)
        session.commit()
        offset += batch_size
        if limit is not None and offset >= limit:
            break
        logger.info(
            "extraction: processed=%d skipped=%d cites=%d resolved=%d",
            s.docs_processed, s.docs_skipped_already_done,
            s.citations_extracted, s.citations_resolved,
        )
    return s
