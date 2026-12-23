"""Zero-cost AWS Open Data S3 metadata-archive ingester for the public case graph.

Streams companion JSON / tar metadata from the two official anonymous-read AWS
Open Data buckets:

- ``s3://indian-supreme-court-judgments/metadata/tar/year=YYYY/metadata.tar``
- ``s3://indian-high-court-judgments/metadata/tar/year=YYYY/court=.../bench=.../*.tar*``

Parses CNR numbers, case numbers, neutral/SCR citations, judges, parties,
registration/decision dates, disposal nature, FIR details, and impugned-order
lineage references into ``public_case_dockets``, ``public_case_identifiers``,
and ``public_case_lineage_edges``, and back-links existing
``authority_documents`` rows (setting ``docket_id`` and ``cnr_number``).

Zero new Python dependencies (uses stdlib ``tarfile``/``json``/``html`` + existing
``boto3`` unsigned client) and zero paid AI/OCR/API calls.
"""

from __future__ import annotations

import hashlib
import html
import io
import json
import logging
import re
import tarfile
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import AuthorityDocument
from caseops_api.services.corpus_ingest import (
    HC_BUCKET,
    SC_BUCKET,
    _open_s3_client,
    resolve_hc_courts,
)
from caseops_api.services.judicial_case_graph import (
    PublicDocketUpsertInput,
    classify_sensitivity_and_pii,
    decode_cnr,
    extract_cnr_candidates,
    extract_fir_and_statutes,
    extract_impugned_order_references,
    upsert_public_case_docket,
)

logger = logging.getLogger(__name__)

_TAG_RE = re.compile(r"<[^>]+>")
_HIDDEN_CNR_RE = re.compile(
    r"<input[^>]+id\s*=\s*['\"]?cnr['\"]?[^>]+value\s*=\s*['\"]?([A-Za-z0-9]{16})['\"]?",
    re.IGNORECASE,
)
_LABEL_CNR_RE = re.compile(
    r"\bCNR\s*(?:No\.?|Number)?\s*[:\-]\s*([A-Za-z0-9]{16})\b",
    re.IGNORECASE,
)
_NEUTRAL_INSC_RE = re.compile(r"\b((?:19|20)\d{2}\s+INSC\s+\d{1,6})\b", re.IGNORECASE)
_NEUTRAL_HC_RE = re.compile(r"\b((?:19|20)\d{2}:[A-Z]{2,8}:\d{1,7})\b")
_SCR_CITATION_RE = re.compile(r"(\[(?:19|20)\d{2}\]\s*\d{1,2}\s*S\.?\s*C\.?\s*R\.?\s*\d{1,5})")
_DATE_RE = re.compile(
    r"(\d{1,2})[./-](\d{1,2})[./-]((?:19|20)\d{2})|"
    r"((?:19|20)\d{2})-(\d{2})-(\d{2})|"
    r"(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+((?:19|20)\d{2})",
    re.IGNORECASE,
)
_MONTH_MAP = {
    "january": 1,
    "february": 2,
    "march": 3,
    "april": 4,
    "may": 5,
    "june": 6,
    "july": 7,
    "august": 8,
    "september": 9,
    "october": 10,
    "november": 11,
    "december": 12,
}
_CASE_TITLE_RE = re.compile(
    r"([A-Za-z0-9.&'(),/\- ]{3,160}\s+(?:versus|vs\.?|v\.?)\s+[A-Za-z0-9.&'(),/\- ]{3,160})",
    re.IGNORECASE,
)
_HC_CASE_NO_RE = re.compile(
    r"\b((?:W\.?P\.?|C\.?W\.?P\.?|CR\.?\s*MISC\.?|CRL\.?\s*(?:A\.?|APPEAL|MISC\.?|REV\.?|M\.?C\.?|O\.?P\.?)|"
    r"CRIMINAL\s+(?:APPEAL|MISC\.?|REVISION|WRIT)|CIVIL\s+(?:APPEAL|MISC\.?|WRIT|REVISION|SUIT)|"
    r"WRIT\s+(?:PETITION|APPEAL)|S\.?L\.?P\.?|L\.?P\.?A\.?|R\.?S\.?A\.?|F\.?A\.?O\.?|S\.?A\.?|R\.?F\.?A\.?|"
    r"M\.?A\.?|O\.?M\.?P\.?|ARB\.?\s*P\.?|COM\.?\s*A\.?P\.?|TA|WA|CS|OS|OA|CA|CRR)"
    r"\s*(?:\([^)]{1,24}\))?\s*(?:No\.?\s*)?[/\s\-]*\d{1,7}\s*(?:of|/|-)\s*(?:19|20)\d{2})\b",
    re.IGNORECASE,
)
_PDF_FILENAME_DATE_RE = re.compile(r"_((?:19|20)\d{2})-(\d{2})-(\d{2})\.pdf$", re.IGNORECASE)


@dataclass
class S3MetadataIngestSummary:
    archives_scanned: int = 0
    records_parsed: int = 0
    dockets_upserted: int = 0
    authorities_backlinked: int = 0
    records_skipped: int = 0
    errors: list[str] = field(default_factory=list)


def _strip_html(raw_html: str | None) -> str:
    if not raw_html:
        return ""
    # Preserve line/field breaks across HTML blocks before stripping tags.
    with_breaks = re.sub(
        r"</?(?:br|p|div|tr|td|th|li|h[1-6]|strong|b)\b[^>]*>",
        "\n",
        raw_html,
        flags=re.IGNORECASE,
    )
    stripped = _TAG_RE.sub(" ", with_breaks)
    unescaped = html.unescape(stripped)
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in unescaped.splitlines()]
    return "\n".join(ln for ln in lines if ln)


def _parse_date(raw: str | None) -> date | None:
    if not raw:
        return None
    m = _DATE_RE.search(raw)
    if not m:
        return None
    try:
        if m.group(1):
            return date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        if m.group(4):
            return date(int(m.group(4)), int(m.group(5)), int(m.group(6)))
        if m.group(7):
            return date(int(m.group(9)), _MONTH_MAP[m.group(8).lower()], int(m.group(7)))
    except (ValueError, KeyError):
        return None
    return None


def _extract_labeled_value(plain_text: str, labels: tuple[str, ...]) -> str | None:
    for label in labels:
        pattern = re.compile(
            rf"(?:^|\n|\|)\s*{label}\s*[:\-]\s*([^\n|]{{1,260}})",
            re.IGNORECASE,
        )
        m = pattern.search(plain_text)
        if m:
            val = m.group(1).strip(" :-|")
            if val:
                return val
    return None


def _split_judges(raw: str | None) -> list[str]:
    if not raw:
        return []
    cleaned = re.sub(r"\b(?:HON'?BLE|MR\.?|MS\.?|MRS\.?|DR\.?)\s+", "", raw, flags=re.IGNORECASE)
    parts = [p.strip(" ,;") for p in re.split(r"[,;&]|\band\b", cleaned) if p.strip(" ,;")]
    return [p[:120] for p in parts if len(p) >= 2][:12]


def parse_hc_metadata_record(
    record: dict[str, Any],
    *,
    default_court_name: str | None = None,
    default_court_code: str | None = None,
    default_bench_name: str | None = None,
    member_name: str | None = None,
) -> tuple[PublicDocketUpsertInput | None, str | None]:
    """Parse one ``s3://indian-high-court-judgments`` JSON metadata object.

    Returns ``(upsert_input, bare_pdf_filename)``.
    """
    raw_html = str(record.get("raw_html") or "")
    plain = _strip_html(raw_html)
    pdf_link = str(record.get("pdf_link") or record.get("pdf_path") or "").strip()
    bare_pdf = Path(pdf_link).name if pdf_link else None
    if not bare_pdf and member_name and member_name.lower().endswith(".json"):
        stem = Path(member_name).stem
        if decode_cnr(stem[:16]):
            bare_pdf = f"{stem}.pdf"

    court_code_raw = str(record.get("court_code") or default_court_code or "").strip()
    court_code = court_code_raw.replace("~", "_") if court_code_raw else None
    court_name = str(record.get("court_name") or default_court_name or "").strip()

    # CNR priority: JSON field -> hidden input -> HTML label -> PDF filename -> text scan
    cnr: str | None = None
    for candidate in (
        record.get("cnr"),
        record.get("cino"),
        (_HIDDEN_CNR_RE.search(raw_html).group(1) if _HIDDEN_CNR_RE.search(raw_html) else None),
        (_LABEL_CNR_RE.search(plain).group(1) if _LABEL_CNR_RE.search(plain) else None),
        (bare_pdf[:16] if bare_pdf and len(bare_pdf) >= 16 else None),
    ):
        decoded = decode_cnr(str(candidate) if candidate else None)
        if decoded:
            cnr = decoded.normalized_cnr
            break
    if not cnr:
        scanned = extract_cnr_candidates(plain)
        if scanned:
            cnr = scanned[0]

    case_no = (
        str(record.get("case_no") or record.get("case_number") or "").strip()
        or _extract_labeled_value(plain, (r"Case\s+No\.?", r"Case\s+Number"))
    )
    if not case_no:
        m_case = _HC_CASE_NO_RE.search(plain)
        if m_case:
            case_no = re.sub(r"\s+", " ", m_case.group(1)).strip()

    if not (cnr or (case_no and court_name)):
        return None, bare_pdf

    neutral_citation = None
    m_nc = _NEUTRAL_HC_RE.search(plain)
    if m_nc:
        neutral_citation = m_nc.group(1)

    reg_date = _parse_date(
        str(record.get("date_of_registration") or "")
        or _extract_labeled_value(plain, (r"Date\s+of\s+registration", r"Registration\s+Date"))
    )
    decision_date = _parse_date(
        str(record.get("decision_date") or "")
        or _extract_labeled_value(
            plain,
            (r"Decision\s+Date", r"Order\s+Date", r"Date\s+of\s+Decision"),
        )
    )
    if decision_date is None and bare_pdf:
        m_fn_dt = _PDF_FILENAME_DATE_RE.search(bare_pdf)
        if m_fn_dt:
            try:
                decision_date = date(
                    int(m_fn_dt.group(1)),
                    int(m_fn_dt.group(2)),
                    int(m_fn_dt.group(3)),
                )
            except ValueError:
                # Ignore out-of-range dates embedded in upstream PDF filenames.
                decision_date = None

    disposal_nature = (
        str(record.get("disposal_nature") or "").strip()
        or _extract_labeled_value(plain, (r"Disposal\s+Nature", r"Nature\s+of\s+Disposal"))
    )
    judge_raw = (
        str(record.get("judge") or "").strip()
        or _extract_labeled_value(plain, (r"Judge", r"Coram", r"Hon'?ble\s+Judge"))
    )
    judges = _split_judges(judge_raw)

    case_title = str(record.get("title") or "").strip() or None
    if not case_title:
        m_title = _CASE_TITLE_RE.search(plain)
        if m_title:
            case_title = re.sub(r"\s+", " ", m_title.group(1)).strip()[:500]

    fir_details, statutes = extract_fir_and_statutes(plain)
    lineage_refs = extract_impugned_order_references(
        plain, own_cnr=cnr, own_case_number=case_no
    )
    sensitivity = classify_sensitivity_and_pii(
        plain, title=case_title, forum_level="high_court"
    )
    content_hash = hashlib.sha256(
        json.dumps(record, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")
    ).hexdigest()

    return (
        PublicDocketUpsertInput(
            court_name=court_name or "High Court of India",
            forum_level="high_court",
            source_key="aws-open-data:indian-high-court-judgments",
            cnr_number=cnr,
            case_number=case_no,
            neutral_citation=neutral_citation,
            court_registry_code=court_code,
            bench_name=default_bench_name,
            case_title=case_title,
            current_status="Disposed" if (disposal_nature or decision_date) else None,
            disposal_nature=disposal_nature,
            registration_date=reg_date,
            decision_date=decision_date,
            judges=judges or None,
            acts_sections=statutes or None,
            fir_details=fir_details,
            content_hash=content_hash,
            sensitivity_status=sensitivity.status,
            lineage_refs=lineage_refs,
        ),
        bare_pdf,
    )


def parse_sc_metadata_record(
    record: dict[str, Any],
    *,
    member_name: str | None = None,
) -> tuple[PublicDocketUpsertInput | None, str | None]:
    """Parse one ``s3://indian-supreme-court-judgments`` JSON metadata object.

    Returns ``(upsert_input, bare_pdf_filename)``.
    """
    raw_html = str(record.get("raw_html") or "")
    plain = _strip_html(raw_html)
    raw_path = str(record.get("path") or record.get("pdf_link") or "").strip()
    bare_pdf = Path(raw_path).name if raw_path else None
    if not bare_pdf and member_name and member_name.lower().endswith(".json"):
        stem = Path(member_name).stem
        bare_pdf = f"{stem}_EN.pdf"

    cnr: str | None = None
    for candidate in (
        record.get("cnr"),
        (_HIDDEN_CNR_RE.search(raw_html).group(1) if _HIDDEN_CNR_RE.search(raw_html) else None),
        (_LABEL_CNR_RE.search(plain).group(1) if _LABEL_CNR_RE.search(plain) else None),
    ):
        decoded = decode_cnr(str(candidate) if candidate else None)
        if decoded:
            cnr = decoded.normalized_cnr
            break
    if not cnr:
        scanned = extract_cnr_candidates(plain)
        if scanned:
            cnr = scanned[0]

    neutral_citation = None
    m_insc = _NEUTRAL_INSC_RE.search(plain)
    if m_insc:
        neutral_citation = re.sub(r"\s+", " ", m_insc.group(1)).upper()

    reported_citations: list[str] = []
    for m_scr in _SCR_CITATION_RE.finditer(plain):
        cit = re.sub(r"\s+", " ", m_scr.group(1)).strip()
        if cit not in reported_citations:
            reported_citations.append(cit)

    case_no = (
        str(record.get("case_no") or record.get("case_number") or "").strip()
        or _extract_labeled_value(plain, (r"Case\s+No\.?", r"Case\s+Number"))
    )
    if not case_no:
        m_case = _HC_CASE_NO_RE.search(plain)
        if m_case:
            case_no = re.sub(r"\s+", " ", m_case.group(1)).strip()

    if not (cnr or neutral_citation or case_no):
        return None, bare_pdf

    decision_date = _parse_date(
        str(record.get("decision_date") or "")
        or _extract_labeled_value(plain, (r"Decision\s+Date", r"Date\s+of\s+Judgment"))
    )
    disposal_nature = _extract_labeled_value(plain, (r"Disposal\s+Nature", r"Result"))
    coram_raw = _extract_labeled_value(plain, (r"Coram", r"Judge", r"Bench\s+Composition"))
    judges = _split_judges(coram_raw)
    bench_name = _extract_labeled_value(plain, (r"Bench",))

    case_title = str(record.get("title") or "").strip() or None
    if not case_title:
        m_title = _CASE_TITLE_RE.search(plain)
        if m_title:
            case_title = re.sub(r"\s+", " ", m_title.group(1)).strip()[:500]

    fir_details, statutes = extract_fir_and_statutes(plain)
    lineage_refs = extract_impugned_order_references(
        plain, own_cnr=cnr, own_case_number=case_no
    )
    sensitivity = classify_sensitivity_and_pii(
        plain, title=case_title, forum_level="supreme_court"
    )
    content_hash = hashlib.sha256(
        json.dumps(record, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")
    ).hexdigest()

    return (
        PublicDocketUpsertInput(
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            source_key="aws-open-data:indian-supreme-court-judgments",
            cnr_number=cnr,
            case_number=case_no,
            neutral_citation=neutral_citation,
            reported_citations=reported_citations,
            court_registry_code="sc",
            bench_name=bench_name,
            state_name="Delhi",
            case_title=case_title,
            current_status="Disposed" if (disposal_nature or decision_date) else None,
            disposal_nature=disposal_nature,
            decision_date=decision_date,
            judges=judges or None,
            acts_sections=statutes or None,
            fir_details=fir_details,
            content_hash=content_hash,
            sensitivity_status=sensitivity.status,
            lineage_refs=lineage_refs,
        ),
        bare_pdf,
    )


def _backlink_matching_authorities(
    session: Session,
    *,
    docket_id: str,
    cnr_number: str | None,
    bare_pdf_filename: str | None,
    neutral_citation: str | None,
) -> int:
    """Attach ``docket_id`` and ``cnr_number`` to matching existing ``AuthorityDocument`` rows."""
    predicates = []
    if bare_pdf_filename:
        predicates.append(AuthorityDocument.source_reference == bare_pdf_filename)
    if neutral_citation:
        predicates.append(
            func.upper(AuthorityDocument.neutral_citation) == neutral_citation.upper()
        )
    if cnr_number:
        predicates.append(AuthorityDocument.cnr_number == cnr_number)
    if not predicates:
        return 0
    docs = list(
        session.scalars(
            select(AuthorityDocument).where(
                or_(*predicates),
                or_(
                    AuthorityDocument.docket_id.is_(None),
                    AuthorityDocument.cnr_number.is_(None),
                ),
            ).limit(10)
        )
    )
    updated = 0
    for doc in docs:
        changed = False
        if doc.docket_id is None:
            doc.docket_id = docket_id
            changed = True
        if cnr_number and not doc.cnr_number:
            doc.cnr_number = cnr_number
            changed = True
        if changed:
            session.add(doc)
            updated += 1
    return updated


def iter_tar_json_members(raw_bytes: bytes) -> Iterator[tuple[str, dict[str, Any]]]:
    """Stream JSON objects out of a ``.tar`` or ``.tar.gz`` byte buffer."""
    with tarfile.open(fileobj=io.BytesIO(raw_bytes), mode="r:*") as tf:
        for member in tf.getmembers():
            if not member.isfile() or not member.name.lower().endswith(".json"):
                continue
            if member.name.lower().endswith("index.json"):
                continue
            extracted = tf.extractfile(member)
            if extracted is None:
                continue
            try:
                payload = json.loads(extracted.read().decode("utf-8", errors="replace"))
            except ValueError:
                continue
            if isinstance(payload, dict):
                yield member.name, payload


def ingest_metadata_tar_bytes(
    session: Session,
    *,
    tar_bytes: bytes,
    forum: str,
    default_court_name: str | None = None,
    default_court_code: str | None = None,
    default_bench_name: str | None = None,
    max_records: int | None = None,
    batch_commit_size: int = 100,
) -> S3MetadataIngestSummary:
    """Ingest all JSON metadata members from one downloaded ``.tar`` / ``.tar.gz`` buffer."""
    summary = S3MetadataIngestSummary(archives_scanned=1)
    pending = 0
    for member_name, record in iter_tar_json_members(tar_bytes):
        if max_records is not None and summary.records_parsed >= max_records:
            break
        summary.records_parsed += 1
        try:
            if forum == "sc":
                parsed, bare_pdf = parse_sc_metadata_record(record, member_name=member_name)
            else:
                parsed, bare_pdf = parse_hc_metadata_record(
                    record,
                    default_court_name=default_court_name,
                    default_court_code=default_court_code,
                    default_bench_name=default_bench_name,
                    member_name=member_name,
                )
            if parsed is None:
                summary.records_skipped += 1
                continue
            docket = upsert_public_case_docket(session, parsed)
            summary.dockets_upserted += 1
            summary.authorities_backlinked += _backlink_matching_authorities(
                session,
                docket_id=docket.id,
                cnr_number=docket.normalized_cnr,
                bare_pdf_filename=bare_pdf,
                neutral_citation=docket.neutral_citation,
            )
            pending += 1
            if pending >= batch_commit_size:
                session.commit()
                pending = 0
        except Exception as exc:
            session.rollback()
            pending = 0
            summary.records_skipped += 1
            if len(summary.errors) < 25:
                summary.errors.append(f"{member_name}: {exc}")
            logger.warning("Skipping malformed S3 metadata record %s: %s", member_name, exc)
    if pending > 0:
        session.commit()
    return summary


def _list_tar_keys(client: Any, *, bucket: str, prefix: str) -> list[str]:
    paginator = client.get_paginator("list_objects_v2")
    keys: list[str] = []
    for page in paginator.paginate(Bucket=bucket, Prefix=prefix):
        for obj in page.get("Contents", []):
            key = str(obj["Key"])
            if key.lower().endswith((".tar", ".tar.gz", ".tgz")):
                keys.append(key)
    return sorted(keys)


def sync_s3_metadata_graph(
    session: Session,
    *,
    years: list[int],
    include_sc: bool = True,
    hc_courts: list[str] | None = None,
    max_records_per_archive: int | None = None,
    max_total_records: int | None = None,
    s3_client: Any | None = None,
) -> S3MetadataIngestSummary:
    """Stream SC and HC metadata tar archives from AWS Open Data S3 into the public docket graph."""
    client = s3_client or _open_s3_client()
    total = S3MetadataIngestSummary()

    def _remaining() -> int | None:
        if max_total_records is None:
            return max_records_per_archive
        rem = max(0, max_total_records - total.records_parsed)
        if max_records_per_archive is None:
            return rem
        return min(rem, max_records_per_archive)

    if include_sc:
        for year in years:
            rem = _remaining()
            if rem is not None and rem <= 0:
                break
            prefix = f"metadata/tar/year={year}/"
            for key in _list_tar_keys(client, bucket=SC_BUCKET, prefix=prefix):
                rem = _remaining()
                if rem is not None and rem <= 0:
                    break
                logger.info("Downloading SC metadata tar s3://%s/%s", SC_BUCKET, key)
                body = client.get_object(Bucket=SC_BUCKET, Key=key)["Body"].read()
                part = ingest_metadata_tar_bytes(
                    session,
                    tar_bytes=body,
                    forum="sc",
                    max_records=rem,
                )
                total.archives_scanned += part.archives_scanned
                total.records_parsed += part.records_parsed
                total.dockets_upserted += part.dockets_upserted
                total.authorities_backlinked += part.authorities_backlinked
                total.records_skipped += part.records_skipped
                total.errors.extend(part.errors[: max(0, 25 - len(total.errors))])

    resolved_hcs = resolve_hc_courts(hc_courts) if hc_courts else []
    for court_code, court_display in resolved_hcs:
        for year in years:
            rem = _remaining()
            if rem is not None and rem <= 0:
                break
            prefix = f"metadata/tar/year={year}/court={court_code}/"
            for key in _list_tar_keys(client, bucket=HC_BUCKET, prefix=prefix):
                rem = _remaining()
                if rem is not None and rem <= 0:
                    break
                bench_match = re.search(r"bench=([^/]+)/", key)
                bench_name = bench_match.group(1) if bench_match else None
                logger.info("Downloading HC metadata tar s3://%s/%s", HC_BUCKET, key)
                body = client.get_object(Bucket=HC_BUCKET, Key=key)["Body"].read()
                part = ingest_metadata_tar_bytes(
                    session,
                    tar_bytes=body,
                    forum="hc",
                    default_court_name=court_display,
                    default_court_code=court_code,
                    default_bench_name=bench_name,
                    max_records=rem,
                )
                total.archives_scanned += part.archives_scanned
                total.records_parsed += part.records_parsed
                total.dockets_upserted += part.dockets_upserted
                total.authorities_backlinked += part.authorities_backlinked
                total.records_skipped += part.records_skipped
                total.errors.extend(part.errors[: max(0, 25 - len(total.errors))])

    return total


__all__ = [
    "S3MetadataIngestSummary",
    "ingest_metadata_tar_bytes",
    "iter_tar_json_members",
    "parse_hc_metadata_record",
    "parse_sc_metadata_record",
    "sync_s3_metadata_graph",
]
