"""Parser for the official Patent and Design Journal (owner decision 2026-12-04).

The page shapes below follow journal 48/2026 line for line; every number, name
and title is synthetic. No real application or personal data is used.
"""

from __future__ import annotations

from datetime import date

from caseops_api.services.ip_india_patent_journal_parser import (
    PARSER_VERSION,
    parse_patent_journal_pages,
)

JOURNAL_DATE = date(2026, 11, 27)
HEADER = "The Patent Office Journal No. 48/2026 Dated 27/11/2026 {page}\r\n"


def _page(printed: int, body: str) -> str:
    return HEADER.format(page=printed) + body.replace("\n", "\r\n")


CONTENTS = _page(
    152526,
    """CONTENTS
SUBJECT PAGE NUMBER
JURISDICTION : 152527-152528
EARLY PUBLICATION (DELHI) : 152531-152797
WEEKLY ISSUED FER (DELHI) : 154913-155057
PUBLICATION UNDER SECTION 43(2) IN RESPECT OF THE
GRANT (DELHI) :
155237-155279
PUBLICATION U/R 84[3] IN RESPECT OF APPLICATION FOR
RESTORATION OF PATENTS (KOLKATA)
: 155333
""",
)

FRONT_MATTER = _page(
    152527, "THE PATENT OFFICE\nKOLKATA, 27/11/2026\n Address of the Patent Offices\n"
)


def _publication(
    printed: int,
    *,
    number: str = "202611990001",
    title: str = "SYNTHETIC OCCUPANCY SENSING\nSYSTEM FOR BUILDINGS",
    published: str = "27/11/2026",
) -> str:
    return _page(
        printed,
        f"""(12) PATENT APPLICATION PUBLICATION (21) Application No.{number} A
(19) INDIA
(22) Date of filing of Application :05/10/2026 (43) Publication Date : {published}
(54) Title of the invention : {title}
(51) International classification
:H02N
2/18, G05B
15/02
(31) Priority Document No :NA
(32) Priority Date :NA
(33) Name of priority country :NA
(86) International Application No
 Filing Date
:
:01/01/1900
(87) International Publication No : NA
(61) Patent of Addition to Application Number
 Filing Date
:NA
:NA
(62) Divisional to Application Number
 Filing Date
:NA
:NA
(71)Name of Applicant :
 1)Synthetic University
 Address of Applicant :1 Example Road, Test City, Test State -000000, India.
Test City Test State
India
 2)Synthetic Research Private
Limited
 Address of Applicant :2 Example Road, Test City
(72)Name of Inventor :
 1)Synthetic Inventor One
 2)Synthetic Inventor Two
(57) Abstract :
A synthetic system (10) having perimeter walls (22) comprises a worksurface and a sensor.
No. of Pages : 17 No. of Claims : 10
""",
    )


FER_FIRST = _page(
    154913,
    """CONTINUED FROM PART- 2
WEEKLY ISSUED FER (DELHI)
SNO LOCATION APPLICATION
NUMBER FER DATE ADDRESS FOR SERVICE EMAIL
1 DELHI 202511990011 16/11/2026
00:00:00
SYNTHETIC AGENTS, 1 Example
Floor, Test City- 000000, India
desk@synthetic.invalid
2 DELHI 202517990012 16/11/2026
00:00:00
C/O SYNTHETIC & CO, 2 Example
Enclave Test City 000000 India
ip@synthetic.invalid
""",
)
FER_CONTINUED = _page(
    154914,
    """3 DELHI 202517990013 17/11/2026
00:00:00
SYNTHETIC PARTNERS Intellectual
Property Attorneys
mail@synthetic.invalid
""",
)
FER_MUMBAI = _page(
    155058,
    """WEEKLY ISSUED FER (MUMBAI)
SNO LOCATION APPLICATION
NUMBER FER DATE ADDRESS FOR SERVICE EMAIL
1 MUMBAI 145/MUM/2014 18/11/2026
00:00:00
SYNTHETIC AGENTS
desk@synthetic.invalid
""",
)

GRANTS = _page(
    155237,
    """ Publication Under Section 43(2) in Respect of the Grant (DELHI)
Following Patents have been granted and any person interested in opposing these patents
under Section 25(2) may at any time
within one year from the date of this issue, give notice to the Controller of Patents.
Publication Under Section 43(2) in Respect of the Grant
Serial
Number
Patent
Number
Application
Number
Date of
Application
Date of
Priority Title of Invention Name of Patentee
Date of
Publication
of Abstract
u/s 11(A)
Appropr
iate
Office
1 699001 201911990021 31/07/2019
22:23:48
SYNTHETIC SYSTEM AND
METHOD FOR
PROVIDING CARE
Synthetic Group of
Colleges 05/02/2021 DELHI
2 699002 202417990022 27/04/2023 29/04/2022
A SYNTHETIC
BLEND
SYNTHETIC AG 20/12/2024 DELHI
""",
)

RESTORATION = _page(
    155333,
    """PUBLICATION U/R 84[3] IN RESPECT OF APPLICATION FOR RESTORATION
OF PATENTS (KOLKATA)
 Notice is hereby given that any person interested in opposing the following application.
Patent No. Applicants Title Date of
Cessation
Appropriate
Office
699900 Synthetic Institute A SYNTHETIC PROCESS 21-07-2025 KOLKATA
""",
)

DESIGNS_FIRST = _page(
    155338,
    """REGISTRATION OF DESIGNS
The following designs have been registered. They are now open for public inspection.
Design Number 499001-001
All Views
Class 24-02
1.Synthetic Proprietor One 1 Example Colony, Test City, 000000 2. Synthetic
Proprietor Two 2 Example Colony, Test City
Date of Registration 04/02/2025
Title
A SYNTHETIC STORAGE
SYSTEM
Priority NA
Design Number 499002-001
All Views
Class 14-02
Synthetic Learning Private Limited 3 Example Town,
""",
)
DESIGNS_CONTINUED = _page(
    155339,
    """Test City 000000
Date of
Registration 25/06/2025
Title Synthetic Compensation Device
Priority NA
Design Number 499003-002
All Views
Class 10-05
Synthetic Maker
Title Synthetic Monitor
Priority NA
""",
)


def _parse(*pages: str):
    return parse_patent_journal_pages(list(pages), journal_date=JOURNAL_DATE)


def test_a_publication_page_becomes_one_notice_with_its_labelled_fields() -> None:
    document = _parse(_publication(152563))
    [notice] = document.notices
    assert notice.notice_kind == "patent_publication"
    assert notice.status == "parsed"
    assert notice.application_number == "202611990001"
    assert notice.event_date == date(2026, 11, 27)
    assert notice.title == "SYNTHETIC OCCUPANCY SENSING SYSTEM FOR BUILDINGS"
    # Names only: the address lines between them are not kept, and a wrapped
    # name is joined.
    assert notice.party_names == ("Synthetic University", "Synthetic Research Private Limited")
    assert notice.fields["inventors"] == ["Synthetic Inventor One", "Synthetic Inventor Two"]
    assert notice.fields["filing_date"] == "2026-10-05"
    assert notice.fields["classification"] == "H02N 2/18, G05B 15/02"
    # Reference numerals inside the abstract do not disturb the labelled fields.
    assert notice.fields["abstract"].startswith(
        "A synthetic system (10) having perimeter walls (22)"
    )
    assert "Example Road" not in str(notice.fields) + str(notice.party_names)
    assert (notice.page_start, notice.page_end, notice.journal_page) == (1, 1, "152563")
    assert len(notice.text_sha256) == 64
    assert PARSER_VERSION == "ipindia-pdj-pdf-v1"


def test_an_unreadable_number_or_date_goes_to_review_and_is_not_guessed() -> None:
    document = _parse(
        _publication(152564, number="20261199"),
        _publication(152565, published="27-11-2026"),
        _publication(152566, title="SYNTHETIC � TITLE"),
    )
    assert [notice.review_reason for notice in document.notices] == [
        "application_number_unreadable",
        "publication_date_unreadable",
        "title_unreadable",
    ]
    assert document.notices[0].application_number is None
    assert document.notices[1].event_date is None
    assert (document.parsed_count, document.review_count) == (0, 3)


def test_contents_and_front_matter_start_no_section_and_raise_nothing() -> None:
    document = _parse(CONTENTS, FRONT_MATTER, _publication(152531))
    assert [notice.notice_kind for notice in document.notices] == ["patent_publication"]
    assert document.notices[0].page_start == 3


def test_examination_report_lists_are_read_across_pages_and_offices() -> None:
    document = _parse(FER_FIRST, FER_CONTINUED, FER_MUMBAI)
    reports = document.notices
    assert [notice.notice_kind for notice in reports] == ["patent_examination_report"] * 4
    assert [(n.application_number, n.office, n.event_date, n.page_start) for n in reports] == [
        ("202511990011", "DELHI", date(2026, 11, 16), 1),
        ("202517990012", "DELHI", date(2026, 11, 16), 1),
        ("202517990013", "DELHI", date(2026, 11, 17), 2),
        ("145/MUM/2014", "MUMBAI", date(2026, 11, 18), 3),
    ]
    # The agent's address and e-mail are not kept.
    assert all(notice.fields == {} for notice in reports)
    assert all(notice.party_names == () for notice in reports)


def test_grant_rows_keep_reliable_numbers_and_the_row_as_printed() -> None:
    document = _parse(GRANTS)
    first, second = document.notices
    assert (first.notice_kind, first.status) == ("patent_grant", "parsed")
    assert (first.patent_number, first.application_number, first.office) == (
        "699001",
        "201911990021",
        "DELHI",
    )
    # The opposition period runs from the issue, so that is the notice's date.
    assert first.event_date == JOURNAL_DATE
    assert first.fields["application_date"] == "2019-07-31"
    assert "SYNTHETIC SYSTEM AND METHOD FOR PROVIDING CARE" in first.fields["row_text"]
    # Title and patentee interleave in the table, so they are not split.
    assert first.title is None and first.party_names == ()
    assert (second.patent_number, second.application_number) == ("699002", "202417990022")
    assert second.fields["row_text"].endswith("20/12/2024 DELHI")


def test_notices_the_parser_does_not_read_go_to_review() -> None:
    document = _parse(GRANTS, RESTORATION)
    review = [notice for notice in document.notices if notice.status == "needs_review"]
    assert [(n.notice_kind, n.review_reason, n.page_start) for n in review] == [
        ("other_notice", "notice_kind_not_read", 2)
    ]
    # The restoration notice's patent number is not mistaken for a grant.
    assert {n.patent_number for n in document.notices if n.notice_kind == "patent_grant"} == {
        "699001",
        "699002",
    }


def test_design_blocks_are_read_across_a_page_break() -> None:
    document = _parse(DESIGNS_FIRST, DESIGNS_CONTINUED)
    first, second, third = document.notices
    assert [notice.notice_kind for notice in document.notices] == ["design_registration"] * 3
    assert (first.design_number, first.event_date, first.title) == (
        "499001-001",
        date(2025, 2, 4),
        "A SYNTHETIC STORAGE SYSTEM",
    )
    assert first.fields["locarno_class"] == "24-02"
    assert first.fields["proprietor_as_published"].startswith("1.Synthetic Proprietor One")
    assert (first.page_start, first.page_end) == (1, 1)
    # Starts on one page, ends on the next; "Date of / Registration" is split.
    assert (second.design_number, second.event_date) == ("499002-001", date(2025, 6, 25))
    assert (second.page_start, second.page_end) == (1, 2)
    assert second.title == "Synthetic Compensation Device"
    assert second.fields["proprietor_as_published"] == (
        "Synthetic Learning Private Limited 3 Example Town, Test City 000000"
    )
    # No registration date printed: review, never a guessed date.
    assert (third.status, third.review_reason, third.event_date) == (
        "needs_review",
        "registration_date_unreadable",
        None,
    )
    assert third.design_number == "499003-002"


def test_notices_are_numbered_in_page_order_across_kinds() -> None:
    document = _parse(_publication(152531), FER_FIRST, GRANTS, DESIGNS_FIRST, DESIGNS_CONTINUED)
    assert [notice.notice_index for notice in document.notices] == list(
        range(len(document.notices))
    )
    assert [notice.page_start for notice in document.notices] == sorted(
        notice.page_start for notice in document.notices
    )
    assert document.page_count == 5
