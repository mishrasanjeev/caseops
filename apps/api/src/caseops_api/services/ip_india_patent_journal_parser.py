"""Read the official Patent and Design Journal into notices.

One weekly journal carries four kinds of notice this parser reads:

- ``patent_publication``: an application published under section 11A, one per
  page, with numbered INID labels ((21) application number, (22) filing date,
  (43) publication date, (54) title, (71) applicants, (72) inventors,
  (57) abstract);
- ``patent_examination_report``: the weekly list of first examination reports
  issued (application number and report date);
- ``patent_grant``: the section 43(2) table of granted patents (patent number,
  application number, application date and office);
- ``design_registration``: registered designs (design number, class,
  proprietor, registration date, title).

Only what the page prints reliably becomes a field. The grant table interleaves
the title and patentee columns when PDF text is extracted, so those are kept as
the row's text and not split. A page that belongs to none of these, or a block
with an unreadable number or date, becomes a ``needs_review`` notice: nothing is
guessed and nothing is silently dropped.

Applicant and agent addresses, telephone numbers and e-mail addresses are not
kept as fields. The one exception is a design's proprietor, which the journal
prints as a single run of names and addresses; it is kept as printed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime
from hashlib import sha256
from typing import Any

PARSER_VERSION = "ipindia-pdj-pdf-v1"

MAX_TITLE_LENGTH = 1000
MAX_ABSTRACT_LENGTH = 6000
MAX_PARTY_LENGTH = 300
MAX_PARTIES = 40
MAX_ROW_TEXT_LENGTH = 2000

_OFFICES = ("DELHI", "MUMBAI", "CHENNAI", "KOLKATA")
_OFFICE = "|".join(_OFFICES)
_DATE = r"\d{2}/\d{2}/\d{4}"
# New-style numbers are twelve digits; older ones look like 145/KOL/2014.
_APPLICATION_NUMBER = r"(?:\d{12}|\d{1,6}/[A-Z]{2,7}(?:NP)?/\d{4})"

_PAGE_HEADER = re.compile(
    r"The Patent Office Journal No\.\s*\d{1,3}/\d{4}\s+Dated\s+" + _DATE + r"\s+(\d{1,7})"
)
_PUBLICATION_MARK = "(12) PATENT APPLICATION PUBLICATION"
_PUB_APPLICATION = re.compile(r"\(21\)\s*Application No\.\s*(" + _APPLICATION_NUMBER + r")")
_PUB_FILING = re.compile(r"\(22\)\s*Date of filing of Application\s*:\s*(" + _DATE + r")")
_PUB_DATE = re.compile(r"\(43\)\s*Publication Date\s*:\s*(" + _DATE + r")")
_PUB_TITLE = re.compile(r"\(54\)\s*Title of the invention\s*:(.*?)\(51\)\s*International", re.S)
_PUB_CLASSIFICATION = re.compile(
    r"\(51\)\s*International classification(.*?)\(31\)\s*Priority Document", re.S
)
_PUB_APPLICANTS = re.compile(r"\(71\)\s*Name of Applicant\s*:(.*?)\(72\)\s*Name of Inventor", re.S)
_PUB_INVENTORS = re.compile(r"\(72\)\s*Name of Inventor\s*:(.*?)\(57\)\s*Abstract", re.S)
_PUB_ABSTRACT = re.compile(r"\(57\)\s*Abstract\s*:(.*?)(?:No\. of Pages\s*:|\Z)", re.S)
_NUMBERED_NAME = re.compile(r"^\s*\d{1,3}\)\s*(.+?)\s*$")
_ADDRESS_LABEL = re.compile(r"Address of Applicant\s*:")

_FER_HEADING = re.compile(r"WEEKLY ISSUED FER\s*\(\s*(" + _OFFICE + r")\s*\)")
_FER_ROW = re.compile(
    r"^\s*\d{1,6}\s+(" + _OFFICE + r")\s+(" + _APPLICATION_NUMBER + r")\s+(" + _DATE + r")\b",
    re.M,
)
_GRANT_HEADING = re.compile(
    r"Section\s+43\s*\(2\)\s+in\s+Respect\s+of\s+the\s+Grant", re.I
)
_GRANT_ROW = re.compile(
    r"^\s*\d{1,6}\s+(\d{5,7})\s+(" + _APPLICATION_NUMBER + r")\s+(" + _DATE + r")\b", re.M
)
_GRANT_TAIL = re.compile(r"(" + _DATE + r")\s+(" + _OFFICE + r")\s*$")
_OTHER_PATENT_NOTICE = re.compile(
    r"RESTORATION\s+OF\s+PATENTS|AMENDMENT\s+IN\s+CLAIMS|U/S\.?\s*61\b", re.I
)

_CONTENTS_PAGE = re.compile(r"CONTENTS\s+SUBJECT\s+PAGE\s+NUMBER")
_DESIGN_HEADING = "REGISTRATION OF DESIGNS"
_DESIGN_START = re.compile(r"Design Number\s+(\d{5,7}-\d{3})")
_DESIGN_CLASS = re.compile(r"Class\s+(\d{2}-\d{2})")
_DESIGN_REGISTERED = re.compile(r"Date\s+of\s+Registration\s+(" + _DATE + r")")
_DESIGN_TITLE = re.compile(r"\bTitle\b(.*?)\bPriority\b", re.S)

_PDFIUM_LINE_HYPHEN = chr(0xFFFE)
_REPLACEMENT_CHARACTER = chr(0xFFFD)


@dataclass(frozen=True, slots=True)
class ParsedJournalNotice:
    notice_index: int
    notice_kind: str
    status: str
    review_reason: str | None
    page_start: int
    page_end: int
    journal_page: str | None
    application_number: str | None
    patent_number: str | None
    design_number: str | None
    title: str | None
    party_names: tuple[str, ...]
    office: str | None
    event_date: date | None
    fields: dict[str, Any]
    text_sha256: str


@dataclass(frozen=True, slots=True)
class ParsedPatentJournal:
    page_count: int
    notices: tuple[ParsedJournalNotice, ...] = field(default_factory=tuple)

    @property
    def parsed_count(self) -> int:
        return sum(1 for notice in self.notices if notice.status == "parsed")

    @property
    def review_count(self) -> int:
        return sum(1 for notice in self.notices if notice.status == "needs_review")


def _date(value: str | None) -> date | None:
    if not value:
        return None
    try:
        return datetime.strptime(value.strip(), "%d/%m/%Y").date()
    except ValueError:
        return None


def _clean(value: str) -> str:
    return " ".join(value.replace(_PDFIUM_LINE_HYPHEN, "").split())


def _unreliable(value: str) -> bool:
    return _REPLACEMENT_CHARACTER in value


def _digest(text: str) -> str:
    return sha256(text.encode("utf-8")).hexdigest()


def _body(raw: str) -> tuple[str, str | None]:
    """The page without its running header, and the journal's printed page."""

    header = _PAGE_HEADER.search(raw[:400])
    if header is None:
        return raw, None
    return raw[header.end() :], header.group(1)


def _numbered_names(block: str) -> tuple[str, ...]:
    """Names printed as ``1)Name``; address lines between them are skipped."""

    names: list[str] = []
    in_address = False
    for line in block.splitlines():
        if _ADDRESS_LABEL.search(line):
            in_address = True
            continue
        numbered = _NUMBERED_NAME.match(line)
        if numbered:
            in_address = False
            name = _clean(numbered.group(1))
            if name and not _unreliable(name):
                names.append(name[:MAX_PARTY_LENGTH])
        elif not in_address and names and line.strip():
            # A long name wrapped onto the next line.
            names[-1] = _clean(f"{names[-1]} {line}")[:MAX_PARTY_LENGTH]
        if len(names) >= MAX_PARTIES:
            break
    return tuple(names)


class _Collector:
    def __init__(self) -> None:
        self.notices: list[ParsedJournalNotice] = []

    def add(
        self,
        kind: str,
        *,
        page: int,
        journal_page: str | None,
        text: str,
        page_end: int | None = None,
        review_reason: str | None = None,
        application_number: str | None = None,
        patent_number: str | None = None,
        design_number: str | None = None,
        title: str | None = None,
        party_names: tuple[str, ...] = (),
        office: str | None = None,
        event_date: date | None = None,
        fields: dict[str, Any] | None = None,
    ) -> None:
        self.notices.append(
            ParsedJournalNotice(
                notice_index=len(self.notices),
                notice_kind=kind,
                status="needs_review" if review_reason else "parsed",
                review_reason=review_reason,
                page_start=page,
                page_end=page_end or page,
                journal_page=journal_page,
                application_number=application_number,
                patent_number=patent_number,
                design_number=design_number,
                title=title[:MAX_TITLE_LENGTH] if title else None,
                party_names=party_names,
                office=office,
                event_date=event_date,
                fields=fields or {},
                text_sha256=_digest(text),
            )
        )


def _publication(out: _Collector, page: int, journal_page: str | None, text: str) -> None:
    application = _PUB_APPLICATION.search(text)
    published = _PUB_DATE.search(text)
    title = _PUB_TITLE.search(text)
    applicants = _PUB_APPLICANTS.search(text)
    event_date = _date(published.group(1)) if published else None
    title_text = _clean(title.group(1)) if title else ""
    reason = None
    if application is None:
        reason = "application_number_unreadable"
    elif event_date is None:
        reason = "publication_date_unreadable"
    elif not title_text or _unreliable(title_text):
        reason = "title_unreadable"
    filing = _PUB_FILING.search(text)
    classification = _PUB_CLASSIFICATION.search(text)
    inventors = _PUB_INVENTORS.search(text)
    abstract = _PUB_ABSTRACT.search(text)
    filing_date = _date(filing.group(1)) if filing else None
    abstract_text = _clean(abstract.group(1)) if abstract else ""
    out.add(
        "patent_publication",
        page=page,
        journal_page=journal_page,
        text=text,
        review_reason=reason,
        application_number=application.group(1) if application else None,
        title=title_text or None,
        party_names=_numbered_names(applicants.group(1)) if applicants else (),
        event_date=event_date,
        fields={
            "filing_date": filing_date.isoformat() if filing_date else None,
            "classification": (
                _clean(classification.group(1).replace(":", " "))[:500] if classification else None
            ),
            "inventors": list(_numbered_names(inventors.group(1))) if inventors else [],
            "abstract": (
                abstract_text[:MAX_ABSTRACT_LENGTH]
                if abstract_text and not _unreliable(abstract_text)
                else None
            ),
        },
    )


def _examination_reports(
    out: _Collector, page: int, journal_page: str | None, text: str
) -> int:
    found = 0
    for row in _FER_ROW.finditer(text):
        found += 1
        out.add(
            "patent_examination_report",
            page=page,
            journal_page=journal_page,
            text=row.group(0),
            application_number=row.group(2),
            office=row.group(1),
            event_date=_date(row.group(3)),
        )
    return found


def _grants(
    out: _Collector,
    page: int,
    journal_page: str | None,
    text: str,
    *,
    journal_date: date,
) -> int:
    rows = list(_GRANT_ROW.finditer(text))
    for position, row in enumerate(rows):
        end = rows[position + 1].start() if position + 1 < len(rows) else len(text)
        row_text = _clean(text[row.start() : end])
        tail = _GRANT_TAIL.search(row_text)
        out.add(
            "patent_grant",
            page=page,
            journal_page=journal_page,
            text=row_text,
            application_number=row.group(2),
            patent_number=row.group(1),
            office=tail.group(2) if tail else None,
            # The grant is published on the journal's date; the opposition
            # period under section 25(2) runs from this issue.
            event_date=journal_date,
            fields={
                "application_date": (
                    parsed.isoformat() if (parsed := _date(row.group(3))) else None
                ),
                # Title and patentee columns interleave in extracted text.
                "row_text": row_text[:MAX_ROW_TEXT_LENGTH],
            },
        )
    return len(rows)


def _designs(out: _Collector, pages: list[tuple[int, str | None, str]]) -> None:
    """Design blocks can run across a page break, so they are read as one text."""

    text = ""
    offsets: list[tuple[int, int, str | None]] = []
    for page, journal_page, body in pages:
        offsets.append((len(text), page, journal_page))
        text += body + "\n"

    def located(position: int) -> tuple[int, str | None]:
        page, journal_page = offsets[0][1], offsets[0][2]
        for start, candidate, printed in offsets:
            if start > position:
                break
            page, journal_page = candidate, printed
        return page, journal_page

    starts = list(_DESIGN_START.finditer(text))
    for position, start in enumerate(starts):
        end = starts[position + 1].start() if position + 1 < len(starts) else len(text)
        block = text[start.start() : end]
        page, journal_page = located(start.start())
        last_page, _ = located(end - 1)
        design_class = _DESIGN_CLASS.search(block)
        registered = _DESIGN_REGISTERED.search(block)
        title = _DESIGN_TITLE.search(block)
        event_date = _date(registered.group(1)) if registered else None
        title_text = _clean(title.group(1)) if title else ""
        proprietor = ""
        if design_class and registered and registered.start() > design_class.end():
            proprietor = _clean(block[design_class.end() : registered.start()])
            proprietor = re.sub(r"\s*Date\s+of\s*$", "", proprietor)
        reason = None
        if event_date is None:
            reason = "registration_date_unreadable"
        elif not title_text or _unreliable(title_text):
            reason = "title_unreadable"
        out.add(
            "design_registration",
            page=page,
            page_end=last_page,
            journal_page=journal_page,
            text=block,
            review_reason=reason,
            design_number=start.group(1),
            title=title_text or None,
            event_date=event_date,
            fields={
                "locarno_class": design_class.group(1) if design_class else None,
                # Names and addresses are printed as one run of text.
                "proprietor_as_published": proprietor[:MAX_ROW_TEXT_LENGTH] or None,
            },
        )


def parse_patent_journal_pages(
    page_texts: list[str], *, journal_date: date
) -> ParsedPatentJournal:
    """Every page lands in a notice, a section this parser reads, or review."""

    out = _Collector()
    section: str | None = None
    design_pages: list[tuple[int, str | None, str]] = []
    for page, raw in enumerate(page_texts, start=1):
        body, journal_page = _body(raw)
        if _PUBLICATION_MARK in body:
            section = None
            _publication(out, page, journal_page, body)
            continue
        if _CONTENTS_PAGE.search(body):
            # The contents page names every section; it starts none of them.
            section = None
            continue
        if _FER_HEADING.search(body):
            section = "fer"
        elif _GRANT_HEADING.search(body):
            section = "grant"
        elif _DESIGN_HEADING in body:
            section = "design"
        elif _OTHER_PATENT_NOTICE.search(body):
            section = "other"
        if section == "fer":
            found = _examination_reports(out, page, journal_page, body)
        elif section == "grant":
            found = _grants(out, page, journal_page, body, journal_date=journal_date)
        elif section == "design":
            design_pages.append((page, journal_page, body))
            continue
        elif section == "other":
            out.add(
                "other_notice",
                page=page,
                journal_page=journal_page,
                text=body,
                review_reason="notice_kind_not_read",
            )
            continue
        else:
            # Front matter: introduction, contents, office addresses.
            continue
        if not found and body.strip():
            out.add(
                "other_notice",
                page=page,
                journal_page=journal_page,
                text=body,
                review_reason="no_rows_recognised",
            )
    if design_pages:
        before = len(out.notices)
        _designs(out, design_pages)
        if len(out.notices) == before:
            first = design_pages[0]
            out.add(
                "other_notice",
                page=first[0],
                page_end=design_pages[-1][0],
                journal_page=first[1],
                text="\n".join(body for _, _, body in design_pages),
                review_reason="no_rows_recognised",
            )
    notices = sorted(out.notices, key=lambda notice: (notice.page_start, notice.notice_index))
    ordered = tuple(
        ParsedJournalNotice(
            **{
                **{name: getattr(notice, name) for name in ParsedJournalNotice.__slots__},
                "notice_index": index,
            }
        )
        for index, notice in enumerate(notices)
    )
    return ParsedPatentJournal(page_count=len(page_texts), notices=ordered)


__all__ = [
    "PARSER_VERSION",
    "ParsedJournalNotice",
    "ParsedPatentJournal",
    "parse_patent_journal_pages",
]
