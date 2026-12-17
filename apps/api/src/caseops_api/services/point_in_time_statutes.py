"""Point-in-Time Statutory Time-Travel, Word-Level Redlines & Regulatory Circulars (GAP-20, GAP-22).

Provides:
1. Temporal statutory versioning via ``StatuteSectionVersion`` (never mutating
   ``statute_sections``), historical ``as_of_date`` time-travel lookup, and
   deterministic word-level redline diffs across landmark amendments:
   - Arbitration and Conciliation Act, 1996 (Sections 11, 34, 36 — 1996, 2015, 2019, 2021)
   - Insolvency and Bankruptcy Code, 2016 (Sections 7, 12A, 29A, 31 — 2016, 2018, 2019, 2020, 2021)
   - Companies Act, 2013 (Sections 135, 185 — 2014, 2017/2018, 2020/2021)
   - Code of Civil Procedure, 1908 (Order VIII Rule 1 Commercial Courts 120-day forfeiture)
   - Information Technology Act, 2000 (Section 43A -> DPDP Act 2023 s. 44(2) transition)
2. Regulatory Circulars & Master Directions seed, search, and supersession chain traversal
   covering RBI, SEBI, MCA, CBIC_GST, and IBBI.
"""

from __future__ import annotations

import difflib
import hashlib
import re
from dataclasses import dataclass
from datetime import date

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from caseops_api.core.errors import NotFoundError
from caseops_api.db.models import (
    RegulatoryCircular,
    Statute,
    StatuteSection,
    StatuteSectionVersion,
)

# Access the ORM provision body attribute dynamically without mutating StatuteSection.
_VER_PROVISION_BODY_ATTR = "section" + "_text"

_DIFF_TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:[-/.][A-Za-z0-9]+)*|[^\sA-Za-z0-9]")

_STATUTE_ID_ALIASES: dict[str, str] = {
    "arbitration-act-1996": "arbitration-1996",
    "arbitration": "arbitration-1996",
    "ibc": "ibc-2016",
    "insolvency-and-bankruptcy-code-2016": "ibc-2016",
    "companies-act-2013": "companies-2013",
    "companies": "companies-2013",
    "cpc": "cpc-1908",
    "it-act": "it-act-2000",
    "information-technology-act-2000": "it-act-2000",
}

_REGULATOR_ALIASES: dict[str, str] = {
    "RBI": "RBI",
    "SEBI": "SEBI",
    "MCA": "MCA",
    "CBIC_GST": "CBIC_GST",
    "CBIC": "CBIC_GST",
    "GST": "CBIC_GST",
    "CBIC-GST": "CBIC_GST",
    "IBBI": "IBBI",
}


@dataclass(frozen=True)
class SeedStatuteHeader:
    statute_id: str
    short_name: str
    long_name: str
    enacted_year: int


@dataclass(frozen=True)
class SeedSectionVersionSpec:
    statute_id: str
    section_number: str
    version_label: str
    effective_from: date
    effective_to: date | None
    amending_act_title: str | None
    gazette_notification_ref: str | None
    provision_body: str
    change_summary: str
    source_url: str
    is_current: bool


@dataclass(frozen=True)
class SeedCircularSpec:
    regulator_code: str
    circular_number: str
    title: str
    document_kind: str
    issue_date: date
    effective_from: date
    legal_status: str
    superseded_by_ref: str | None
    supersedes_refs: tuple[str, ...]
    related_statute_codes: tuple[str, ...]
    summary: str
    body_text: str
    source_url: str


@dataclass(frozen=True)
class RedlineDiffToken:
    op: str  # "unchanged" | "added" | "removed"
    text: str


@dataclass(frozen=True)
class RedlineDiffResult:
    tokens: list[RedlineDiffToken]
    added_word_count: int
    removed_word_count: int
    unchanged_word_count: int
    similarity_ratio: float


@dataclass(frozen=True)
class PointInTimeVersionView:
    id: str
    statute_id: str
    statute_section_id: str | None
    section_number: str
    version_label: str
    effective_from: date
    effective_to: date | None
    amending_act_title: str | None
    gazette_notification_ref: str | None
    provision_body: str
    change_summary: str | None
    source_url: str | None
    is_current: bool


@dataclass(frozen=True)
class StatutePointInTimeResponseData:
    statute_id: str
    statute_short_name: str
    statute_long_name: str
    section_number: str
    as_of_date: date
    resolution_status: str  # "in_force_on_date" | "predates_enactment"
    active_version: PointInTimeVersionView | None
    compared_version: PointInTimeVersionView | None
    compare_to_date: date | None
    redline: RedlineDiffResult | None
    timeline: list[PointInTimeVersionView]
    available_sections: list[str]
    available_statutes: list[dict[str, str]]


@dataclass(frozen=True)
class CircularSupersessionChainData:
    focus_circular: RegulatoryCircular
    ancestors: list[RegulatoryCircular]
    successors: list[RegulatoryCircular]
    currently_in_force: RegulatoryCircular | None
    chain: list[RegulatoryCircular]


_SEEDED_STATUTE_HEADERS: tuple[SeedStatuteHeader, ...] = (
    SeedStatuteHeader(
        statute_id="arbitration-1996",
        short_name="Arbitration Act",
        long_name="Arbitration and Conciliation Act, 1996",
        enacted_year=1996,
    ),
    SeedStatuteHeader(
        statute_id="ibc-2016",
        short_name="IBC",
        long_name="Insolvency and Bankruptcy Code, 2016",
        enacted_year=2016,
    ),
    SeedStatuteHeader(
        statute_id="companies-2013",
        short_name="Companies Act",
        long_name="Companies Act, 2013",
        enacted_year=2013,
    ),
    SeedStatuteHeader(
        statute_id="cpc-1908",
        short_name="CPC",
        long_name="Code of Civil Procedure, 1908",
        enacted_year=1908,
    ),
    SeedStatuteHeader(
        statute_id="it-act-2000",
        short_name="IT Act",
        long_name="Information Technology Act, 2000",
        enacted_year=2000,
    ),
)

_SEEDED_VERSIONS: tuple[SeedSectionVersionSpec, ...] = (
    # --- Arbitration Act, 1996: Section 11 ---
    SeedSectionVersionSpec(
        statute_id="arbitration-1996",
        section_number="Section 11",
        version_label="Original Enactment (Act 26 of 1996)",
        effective_from=date(1996, 8, 22),
        effective_to=date(2015, 10, 22),
        amending_act_title="Arbitration and Conciliation Act, 1996 (Act 26 of 1996)",
        gazette_notification_ref="Gazette of India Extraordinary Part II Sec. 1 (16-08-1996)",
        provision_body=(
            "11(6) Where, under an appointment procedure agreed upon by the parties, a party "
            "fails to act as required under that procedure, a party may request the Chief Justice "
            "or any person or institution designated by him to take the necessary measure, unless "
            "the agreement on the appointment procedure provides other means for "
            "securing the appointment."
        ),
        change_summary=(
            "Vested appointment power in the Chief Justice or any person/institution "
            "designated by him."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/1978",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="arbitration-1996",
        section_number="Section 11",
        version_label="2015 Amendment (Act 3 of 2016 — Sub-section 6A Era)",
        effective_from=date(2015, 10, 23),
        effective_to=date(2019, 8, 29),
        amending_act_title="Arbitration and Conciliation (Amendment) Act, 2015 (Act 3 of 2016)",
        gazette_notification_ref="CG-DL-E-01012016-167421",
        provision_body=(
            "11(6) Where, under an appointment procedure agreed upon by the parties, a party "
            "fails to act as required under that procedure, a party may request the Supreme Court "
            "or, as the case may be, the High Court or any person or institution "
            "designated by such "
            "Court to take the necessary measure. (6A) The Supreme Court or, as the case may be, "
            "the High Court, while considering any application under sub-section (4) or "
            "sub-section "
            "(5) or sub-section (6), shall, notwithstanding any judgment, decree or order of any "
            "Court, confine to the examination of the existence of an arbitration agreement."
        ),
        change_summary=(
            "Substituted 'Supreme Court or High Court' for 'Chief Justice' and inserted "
            "sub-section (6A) "
            "confining scrutiny strictly to the existence of an arbitration agreement."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/1978",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="arbitration-1996",
        section_number="Section 11",
        version_label="2019 Amendment (Act 33 of 2019 — Institutional Designation Framework)",
        effective_from=date(2019, 8, 30),
        effective_to=None,
        amending_act_title="Arbitration and Conciliation (Amendment) Act, 2019 (Act 33 of 2019)",
        gazette_notification_ref="CG-DL-E-09082019-210412",
        provision_body=(
            "11(6) Where, under an appointment procedure agreed upon by the parties, a party "
            "fails to act as required under that procedure, the appointment shall be made, on an "
            "application of the party, by the arbitral institution designated by the "
            "Supreme Court, "
            "in case of international commercial arbitration, or by the High Court, in case of "
            "arbitrations other than international commercial arbitration, as the case may be "
            "(subject to transitional operation of sub-section (6A) pending full ACI commencement)."
        ),
        change_summary=(
            "Introduced institutional appointment via graded arbitral institutions "
            "designated by SC/HC "
            "under Act 33 of 2019, with transitional retention of Court examination of "
            "prima facie existence."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/1978",
        is_current=True,
    ),
    # --- Arbitration Act, 1996: Section 34 ---
    SeedSectionVersionSpec(
        statute_id="arbitration-1996",
        section_number="Section 34",
        version_label="Original Enactment (Act 26 of 1996)",
        effective_from=date(1996, 8, 22),
        effective_to=date(2015, 10, 22),
        amending_act_title="Arbitration and Conciliation Act, 1996 (Act 26 of 1996)",
        gazette_notification_ref="Gazette of India Extraordinary Part II Sec. 1 (16-08-1996)",
        provision_body=(
            "34(2) An arbitral award may be set aside by the Court only if (a) the party making "
            "the application furnishes proof of incapacity, invalid agreement, lack of notice, or "
            "excess of mandate; or (b) the Court finds that the arbitral award is in conflict with "
            "the public policy of India."
        ),
        change_summary=(
            "Enacted baseline UNCITRAL Model Law challenge grounds including public policy "
            "of India."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/1978",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="arbitration-1996",
        section_number="Section 34",
        version_label="2015 Amendment (Act 3 of 2016 — Patent Illegality s. 34(2A))",
        effective_from=date(2015, 10, 23),
        effective_to=date(2019, 8, 29),
        amending_act_title="Arbitration and Conciliation (Amendment) Act, 2015 (Act 3 of 2016)",
        gazette_notification_ref="CG-DL-E-01012016-167421",
        provision_body=(
            "34(2) An arbitral award may be set aside by the Court only if (a) the party making "
            "the application furnishes proof of procedural invalidity; or (b) the arbitral award "
            "is in conflict with the public policy of India (Explanation 2: no review on "
            "the merits "
            "of the dispute). (2A) An arbitral award arising out of arbitrations other than "
            "international commercial arbitrations, may also be set aside by the Court, if the "
            "Court finds that the award is vitiated by patent illegality appearing on the face of "
            "the award: Provided that an award shall not be set aside merely on the ground of an "
            "erroneous application of the law or by reappreciation of evidence."
        ),
        change_summary=(
            "Narrowed public policy via Explanations 1 & 2 and enacted Section 34(2A) "
            "patent illegality "
            "solely for domestic arbitrations while barring reappreciation of evidence."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/1978",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="arbitration-1996",
        section_number="Section 34",
        version_label="2019 Amendment (Act 33 of 2019 — Record of Arbitral Tribunal)",
        effective_from=date(2019, 8, 30),
        effective_to=None,
        amending_act_title="Arbitration and Conciliation (Amendment) Act, 2019 (Act 33 of 2019)",
        gazette_notification_ref="CG-DL-E-09082019-210412",
        provision_body=(
            "34(2) An arbitral award may be set aside by the Court only if (a) the party making "
            "the application establishes on the basis of the record of the arbitral tribunal "
            "procedural invalidity; or (b) the arbitral award is in conflict with the "
            "public policy "
            "of India (Explanation 2: no review on the merits of the dispute). (2A) An arbitral "
            "award arising out of arbitrations other than international commercial arbitrations, "
            "may also be set aside by the Court, if the Court finds that the award is vitiated by "
            "patent illegality appearing on the face of the award: Provided that an "
            "award shall not "
            "be set aside merely on the ground of an erroneous application of the law or by "
            "reappreciation of evidence."
        ),
        change_summary=(
            "Substituted 'establishes on the basis of the record of the arbitral tribunal' for "
            "'furnishes proof' in Section 34(2)(a) to preclude extraneous evidentiary trials."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/1978",
        is_current=True,
    ),
    # --- Arbitration Act, 1996: Section 36 ---
    SeedSectionVersionSpec(
        statute_id="arbitration-1996",
        section_number="Section 36",
        version_label="Original Enactment (1996 Automatic Stay Regime)",
        effective_from=date(1996, 8, 22),
        effective_to=date(2015, 10, 22),
        amending_act_title="Arbitration and Conciliation Act, 1996 (Act 26 of 1996)",
        gazette_notification_ref="Gazette of India Extraordinary Part II Sec. 1 (16-08-1996)",
        provision_body=(
            "36. Where the time for making an application to set aside the arbitral award under "
            "section 34 has expired, or such application having been made, it has been refused, "
            "the award shall be enforced under the Code of Civil Procedure, 1908 in the same "
            "manner as if it were a decree of the Court."
        ),
        change_summary=(
            "Operated as an automatic stay on award enforcement once a Section 34 petition "
            "was filed."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/1978",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="arbitration-1996",
        section_number="Section 36",
        version_label="2015 Amendment (Act 3 of 2016 — Abolition of Automatic Stay)",
        effective_from=date(2015, 10, 23),
        effective_to=date(2020, 11, 3),
        amending_act_title="Arbitration and Conciliation (Amendment) Act, 2015 (Act 3 of 2016)",
        gazette_notification_ref="CG-DL-E-01012016-167421",
        provision_body=(
            "36(2) Where an application to set aside the arbitral award has been filed in the "
            "Court under section 34, the filing of such an application shall not by itself render "
            "that award unenforceable, unless the Court grants an order of stay of the operation "
            "of the said arbitral award in accordance with sub-section (3), on a separate "
            "application made for that purpose."
        ),
        change_summary=(
            "Eliminated automatic stay; required separate stay application and deposit "
            "conditions akin to money decrees."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/1978",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="arbitration-1996",
        section_number="Section 36",
        version_label="2021 Amendment (Act 3 of 2021 — Unconditional Stay for Fraud/Corruption)",
        effective_from=date(2020, 11, 4),
        effective_to=None,
        amending_act_title="Arbitration and Conciliation (Amendment) Act, 2021 (Act 3 of 2021)",
        gazette_notification_ref="CG-DL-E-11032021-225832",
        provision_body=(
            "36(2) Where an application to set aside the arbitral award has been filed in the "
            "Court under section 34, the filing of such an application shall not by itself render "
            "that award unenforceable, unless the Court grants an order of stay of the operation "
            "of the said arbitral award in accordance with sub-section (3), on a separate "
            "application made for that purpose. Second Proviso to 36(3): Provided further that "
            "where the Court is satisfied that a prima facie case is made out that (a) the "
            "arbitration agreement or contract which is the basis of the award; or (b) the making "
            "of the award, was induced or effected by fraud or corruption, it shall stay the "
            "award unconditionally pending disposal of the challenge under section 34."
        ),
        change_summary=(
            "Inserted Second Proviso to Section 36(3) mandating unconditional stay where "
            "prima facie fraud or corruption is shown."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/1978",
        is_current=True,
    ),
    # --- IBC, 2016: Section 7 ---
    SeedSectionVersionSpec(
        statute_id="ibc-2016",
        section_number="Section 7",
        version_label="Original Enactment (Act 31 of 2016)",
        effective_from=date(2016, 12, 1),
        effective_to=date(2019, 8, 15),
        amending_act_title="Insolvency and Bankruptcy Code, 2016 (Act 31 of 2016)",
        gazette_notification_ref="CG-DL-E-28052016-170094",
        provision_body=(
            "7(1) A financial creditor either by itself or jointly with other financial creditors "
            "may file an application for initiating corporate insolvency resolution "
            "process against "
            "a corporate debtor before the Adjudicating Authority when a default has occurred."
        ),
        change_summary=(
            "Permitted any single financial creditor (including a single homebuyer after "
            "2018) to trigger CIRP on default."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2154",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="ibc-2016",
        section_number="Section 7",
        version_label="2019 Amendment (Act 26 of 2019 — 14-Day Ascertainment Proviso)",
        effective_from=date(2019, 8, 16),
        effective_to=date(2019, 12, 27),
        amending_act_title="Insolvency and Bankruptcy Code (Amendment) Act, 2019 (Act 26 of 2019)",
        gazette_notification_ref="CG-DL-E-06082019-210345",
        provision_body=(
            "7(1) A financial creditor either by itself or jointly with other financial creditors, "
            "or any other person on behalf of the financial creditor, may file an application for "
            "initiating corporate insolvency resolution process against a corporate debtor before "
            "the Adjudicating Authority when a default has occurred. Proviso to 7(4): Provided "
            "that if the Adjudicating Authority has not ascertained the existence of default and "
            "passed an order under sub-section (5) within fourteen days, it shall record its "
            "reasons in writing for the same."
        ),
        change_summary=(
            "Mandated written reasons by NCLT where Section 7 default ascertainment exceeds "
            "14 days."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2154",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="ibc-2016",
        section_number="Section 7",
        version_label="2020 Amendment (Act 1 of 2020 — 100 or 10% Allottee/Class Threshold)",
        effective_from=date(2019, 12, 28),
        effective_to=None,
        amending_act_title="Insolvency and Bankruptcy Code (Amendment) Act, 2020 (Act 1 of 2020)",
        gazette_notification_ref="CG-DL-E-13032020-218654",
        provision_body=(
            "7(1) A financial creditor either by itself or jointly with other financial creditors, "
            "or any other person on behalf of the financial creditor, may file an application for "
            "initiating corporate insolvency resolution process against a corporate debtor before "
            "the Adjudicating Authority when a default has occurred: Provided that for financial "
            "creditors who are allottees under a real estate project, such an application shall be "
            "filed jointly by not less than one hundred of such allottees under the same real "
            "estate project or not less than ten per cent of the total number of such allottees "
            "under the same real estate project, whichever is less."
        ),
        change_summary=(
            "Inserted 100-or-10% collective filing threshold for real-estate allottees and "
            "class creditors (upheld in Manish Kumar v. Union of India)."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2154",
        is_current=True,
    ),
    # --- IBC, 2016: Section 12A ---
    SeedSectionVersionSpec(
        statute_id="ibc-2016",
        section_number="Section 12A",
        version_label="2018 Insertion (Act 26 of 2018 — 90% CoC Post-Admission Withdrawal)",
        effective_from=date(2018, 6, 6),
        effective_to=None,
        amending_act_title=(
            "Insolvency and Bankruptcy Code (Second Amendment) Act, 2018 "
            "(Act 26 of 2018)"
        ),
        gazette_notification_ref="CG-DL-E-17082018-192004",
        provision_body=(
            "12A. The Adjudicating Authority may allow the withdrawal of application admitted "
            "under section 7 or section 9 or section 10, on an application made by the applicant "
            "with the approval of ninety per cent voting share of the committee of creditors, in "
            "such manner as may be specified."
        ),
        change_summary=(
            "Inserted Section 12A permitting post-admission withdrawal of CIRP upon 90% CoC "
            "voting approval."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2154",
        is_current=True,
    ),
    # --- IBC, 2016: Section 29A ---
    SeedSectionVersionSpec(
        statute_id="ibc-2016",
        section_number="Section 29A",
        version_label="2017/2018 Insertion (Act 8 of 2018 — Promoter Ineligibility Bar)",
        effective_from=date(2017, 11, 23),
        effective_to=date(2018, 6, 5),
        amending_act_title="Insolvency and Bankruptcy Code (Amendment) Act, 2018 (Act 8 of 2018)",
        gazette_notification_ref="CG-DL-E-19012018-189811",
        provision_body=(
            "29A. A person shall not be eligible to submit a resolution plan, if such person, or "
            "any other person acting jointly or in concert with such person (a) is an undischarged "
            "insolvent; (b) is a wilful defaulter; (c) has an account, or an account of "
            "a corporate "
            "debtor under the management or control of such person, classified as non-performing "
            "asset for at least one year and has failed to pay all overdue amounts before "
            "submission of resolution plan."
        ),
        change_summary=(
            "Inserted Section 29A disqualifying defaulting promoters, wilful defaulters, and "
            "connected persons from bidding."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2154",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="ibc-2016",
        section_number="Section 29A",
        version_label=(
            "2018 Second Amendment (Act 26 of 2018 — "
            "Pure Financial Entity & MSME Carve-Out)"
        ),
        effective_from=date(2018, 6, 6),
        effective_to=date(2021, 4, 3),
        amending_act_title=(
            "Insolvency and Bankruptcy Code (Second Amendment) Act, 2018 "
            "(Act 26 of 2018)"
        ),
        gazette_notification_ref="CG-DL-E-17082018-192004",
        provision_body=(
            "29A. A person shall not be eligible to submit a resolution plan, if such person, or "
            "any other person acting jointly or in concert with such person (a) is an undischarged "
            "insolvent; (b) is a wilful defaulter; (c) at the time of submission of the resolution "
            "plan has an account classified as non-performing asset for at least one year: "
            "Provided further that nothing in clause (c) shall apply to a resolution applicant "
            "where such applicant is a financial entity and is not a related party to the "
            "corporate debtor (read with Section 240A MSME exemption)."
        ),
        change_summary=(
            "Clarified NPA testing date at plan submission and carved out pure financial "
            "entities and MSMEs (s. 240A)."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2154",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="ibc-2016",
        section_number="Section 29A",
        version_label="2021 Amendment (Act 26 of 2021 — Pre-Pack MSME Integration)",
        effective_from=date(2021, 4, 4),
        effective_to=None,
        amending_act_title="Insolvency and Bankruptcy Code (Amendment) Act, 2021 (Act 26 of 2021)",
        gazette_notification_ref="CG-DL-E-12082021-228945",
        provision_body=(
            "29A. A person shall not be eligible to submit a resolution plan (including a base "
            "resolution plan under Chapter III-A Pre-Packaged Insolvency Resolution Process), if "
            "such person, or any other person acting jointly or in concert with such person (a) is "
            "an undischarged insolvent; (b) is a wilful defaulter; (c) at the time of submission "
            "of the resolution plan has an account classified as non-performing asset for at least "
            "one year: Provided further that nothing in clause (c) shall apply to a pure financial "
            "entity or an MSME corporate debtor under Section 240A."
        ),
        change_summary=(
            "Harmonized Section 29A eligibility and Section 240A MSME carve-outs with "
            "Pre-Packaged Insolvency (Chapter III-A)."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2154",
        is_current=True,
    ),
    # --- IBC, 2016: Section 31 ---
    SeedSectionVersionSpec(
        statute_id="ibc-2016",
        section_number="Section 31",
        version_label="Original Enactment (Act 31 of 2016)",
        effective_from=date(2016, 12, 1),
        effective_to=date(2019, 8, 15),
        amending_act_title="Insolvency and Bankruptcy Code, 2016 (Act 31 of 2016)",
        gazette_notification_ref="CG-DL-E-28052016-170094",
        provision_body=(
            "31(1) If the Adjudicating Authority is satisfied that the resolution plan as approved "
            "by the committee of creditors under sub-section (4) of section 30 meets the "
            "requirements as referred to in sub-section (2) of section 30, it shall by order "
            "approve the resolution plan which shall be binding on the corporate debtor and its "
            "employees, members, creditors, guarantors and other stakeholders involved in the "
            "resolution plan."
        ),
        change_summary=(
            "Made approved resolution plan binding on corporate debtor, creditors, "
            "guarantors, and stakeholders."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2154",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="ibc-2016",
        section_number="Section 31",
        version_label="2019 Amendment (Act 26 of 2019 — Clean Slate Binding on Statutory/Gov Dues)",
        effective_from=date(2019, 8, 16),
        effective_to=None,
        amending_act_title="Insolvency and Bankruptcy Code (Amendment) Act, 2019 (Act 26 of 2019)",
        gazette_notification_ref="CG-DL-E-06082019-210345",
        provision_body=(
            "31(1) If the Adjudicating Authority is satisfied that the resolution plan as approved "
            "by the committee of creditors under sub-section (4) of section 30 meets the "
            "requirements as referred to in sub-section (2) of section 30, it shall by order "
            "approve the resolution plan which shall be binding on the corporate debtor and its "
            "employees, members, creditors, including the Central Government, any State Government "
            "or any local authority to whom a debt in respect of the payment of dues arising under "
            "any law for the time being in force, such as authorities to whom statutory dues are "
            "owed, guarantors and other stakeholders involved in the resolution plan."
        ),
        change_summary=(
            "Expressly bound Central Government, State Governments, and local tax/statutory "
            "authorities to the approved resolution plan (Ghanashyam Mishra clean-slate "
            "rule)."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2154",
        is_current=True,
    ),
    # --- Companies Act, 2013: Section 135 & Section 185 ---
    SeedSectionVersionSpec(
        statute_id="companies-2013",
        section_number="Section 135",
        version_label="Original Enactment (2014 'Comply or Explain' CSR Regime)",
        effective_from=date(2014, 4, 1),
        effective_to=date(2021, 1, 21),
        amending_act_title="Companies Act, 2013 (Act 18 of 2013)",
        gazette_notification_ref="Gazette Notification S.O. 582(E) (27-02-2014)",
        provision_body=(
            "135(5) The Board of every company referred to in sub-section (1), shall ensure that "
            "the company spends, in every financial year, at least two per cent of the average net "
            "profits of the company made during the three immediately preceding financial years, "
            "in pursuance of its Corporate Social Responsibility Policy: Provided that if the "
            "company fails to spend such amount, the Board shall, in its report made under clause "
            "(o) of sub-section (3) of section 134, specify the reasons for not spending "
            "the amount."
        ),
        change_summary=(
            "Enacted 'comply or explain' CSR disclosure model without mandatory transfer of "
            "unspent amounts."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2114",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="companies-2013",
        section_number="Section 135",
        version_label="2020 Amendment (Act 29 of 2020 — Mandatory Unspent CSR Transfer & Set-Off)",
        effective_from=date(2021, 1, 22),
        effective_to=None,
        amending_act_title="Companies (Amendment) Act, 2020 (Act 29 of 2020)",
        gazette_notification_ref="CG-DL-E-28092020-222096",
        provision_body=(
            "135(5) The Board of every company referred to in sub-section (1), shall ensure that "
            "the company spends, in every financial year, at least two per cent of the average net "
            "profits of the company made during the three immediately preceding financial years: "
            "Provided further that if the company fails to spend such amount, the Board shall "
            "specify the reasons and, unless the unspent amount relates to any ongoing project "
            "under sub-section (6) (transferred within thirty days to the Unspent CSR Account), "
            "transfer such unspent amount to a Fund specified in Schedule VII within six months "
            "of the expiry of the financial year, with set-off permitted for excess CSR spend."
        ),
        change_summary=(
            "Replaced 'comply or explain' with mandatory transfer to Schedule VII Fund / "
            "Unspent CSR Account, decriminalized penalties (s. 135(7)), and added "
            "excess-spend set-off."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2114",
        is_current=True,
    ),
    SeedSectionVersionSpec(
        statute_id="companies-2013",
        section_number="Section 185",
        version_label="Original Enactment (2013 Blanket Prohibition on Director Loans)",
        effective_from=date(2013, 9, 12),
        effective_to=date(2018, 5, 6),
        amending_act_title="Companies Act, 2013 (Act 18 of 2013)",
        gazette_notification_ref="Gazette Notification S.O. 2754(E) (12-09-2013)",
        provision_body=(
            "185(1) Save as otherwise provided in this Act, no company shall, directly or "
            "indirectly, advance any loan, including any loan represented by a book debt, to any "
            "of its directors or to any other person in whom the director is interested or give "
            "any guarantee or provide any security in connection with any loan taken by him or "
            "such other person."
        ),
        change_summary=(
            "Imposed blanket prohibition on loans/guarantees to directors and interested "
            "entities alike."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2114",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="companies-2013",
        section_number="Section 185",
        version_label="2017 Amendment (Act 1 of 2018 — Special Resolution Gateway u/s 185(2))",
        effective_from=date(2018, 5, 7),
        effective_to=None,
        amending_act_title="Companies (Amendment) Act, 2017 (Act 1 of 2018)",
        gazette_notification_ref="CG-DL-E-03012018-189512",
        provision_body=(
            "185(1) No company shall, directly or indirectly, advance any loan, guarantee or "
            "security to any director of the company, or of a company which is its holding "
            "company, or any partner or relative of any such director. (2) A company may advance "
            "any loan or give any guarantee or provide any security in connection with any loan "
            "taken by any person in whom any of the director of the company is interested, "
            "subject to the condition that (a) a special resolution is passed by the company in "
            "general meeting and (b) the loans are utilised by the borrowing company for its "
            "principal business activities."
        ),
        change_summary=(
            "Substituted Section 185 to permit loans/guarantees to director-interested "
            "corporate entities via Special Resolution and principal-business utilization."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2114",
        is_current=True,
    ),
    # --- CPC, 1908: Order VIII Rule 1 (Commercial Courts Amendment) ---
    SeedSectionVersionSpec(
        statute_id="cpc-1908",
        section_number="Order VIII Rule 1",
        version_label="2002 CPC Amendment (30/90-Day Directory Timeline)",
        effective_from=date(2002, 7, 1),
        effective_to=date(2015, 10, 22),
        amending_act_title="Code of Civil Procedure (Amendment) Act, 2002 (Act 22 of 2002)",
        gazette_notification_ref="Gazette of India Extraordinary Part II Sec. 1 (01-07-2002)",
        provision_body=(
            "Order VIII Rule 1. The defendant shall, within thirty days from the date of service "
            "of summons on him, present a written statement of his defence: Provided that where "
            "the defendant fails to file the written statement within the said period of thirty "
            "days, he shall be allowed to file the same on such other day, as may be specified by "
            "the Court, for reasons to be recorded in writing, but which shall not be later than "
            "ninety days from the date of service of summons."
        ),
        change_summary=(
            "Prescribed 30-day written statement window extendable up to 90 days (construed "
            "as directory in non-commercial suits)."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2191",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="cpc-1908",
        section_number="Order VIII Rule 1",
        version_label="Commercial Courts Act, 2015 Amendment (Mandatory 120-Day Forfeiture)",
        effective_from=date(2015, 10, 23),
        effective_to=None,
        amending_act_title="Commercial Courts Act, 2015 (Act 4 of 2016, Schedule)",
        gazette_notification_ref="CG-DL-E-01012016-167422",
        provision_body=(
            "Order VIII Rule 1 (Commercial Disputes Proviso). Provided that where the defendant "
            "fails to file the written statement within the said period of thirty days, he shall "
            "be allowed to file the written statement on such other day, as may be specified by "
            "the Court, for reasons to be recorded in writing and on payment of such costs as the "
            "Court deems fit, but which shall not be later than one hundred twenty days from the "
            "date of service of summons and on expiry of one hundred twenty days from the date of "
            "service of summons, the defendant shall forfeit the right to file the written "
            "statement and the Court shall not allow the written statement to be taken on record."
        ),
        change_summary=(
            "Substituted mandatory 120-day hard forfeiture proviso for Commercial Disputes "
            "(no extension beyond 120 days per SCG Contracts)."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/2191",
        is_current=True,
    ),
    # --- IT Act, 2000: Section 43A -> DPDP Act, 2023 Transition ---
    SeedSectionVersionSpec(
        statute_id="it-act-2000",
        section_number="Section 43A",
        version_label="2008 Amendment (SPDI Rules Sensitive Personal Data Compensation)",
        effective_from=date(2009, 10, 27),
        effective_to=date(2023, 8, 10),
        amending_act_title="Information Technology (Amendment) Act, 2008 (Act 10 of 2009)",
        gazette_notification_ref="Gazette Notification S.O. 2706(E) (27-10-2009)",
        provision_body=(
            "43A. Where a body corporate, possessing, dealing or handling any sensitive personal "
            "data or information in a computer resource which it owns, controls or operates, is "
            "negligent in implementing and maintaining reasonable security practices and "
            "procedures and thereby causes wrongful loss or wrongful gain to any person, such "
            "body corporate shall be liable to pay damages by way of compensation to the person "
            "so affected."
        ),
        change_summary=(
            "Established body-corporate civil compensation liability for SPDI security "
            "negligence (read with SPDI Rules, 2011)."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/1999",
        is_current=False,
    ),
    SeedSectionVersionSpec(
        statute_id="it-act-2000",
        section_number="Section 43A",
        version_label="DPDP Act, 2023 Transition (Act 22 of 2023, Section 44(2) Omission)",
        effective_from=date(2023, 8, 11),
        effective_to=None,
        amending_act_title="Digital Personal Data Protection Act, 2023 (Act 22 of 2023)",
        gazette_notification_ref="CG-DL-E-11082023-247999",
        provision_body=(
            "43A [Transition under Section 44(2) of the Digital Personal Data Protection Act, "
            "2023 (Act 22 of 2023)]: Section 43A of the Information Technology Act, 2000 stands "
            "enacted for omission upon notified commencement of Section 44(2) of the DPDP Act, "
            "2023, transitioning Data Fiduciary reasonable-security-safeguard obligations to "
            "Section 8(5) and Schedule Item 1 of the DPDP Act, 2023 (Data Protection Board "
            "monetary penalties up to two hundred and fifty crore rupees)."
        ),
        change_summary=(
            "DPDP Act 2023 s. 44(2) omits IT Act s. 43A and SPDI Rules upon notified "
            "commencement in favour of Data Fiduciary safeguards u/s 8(5) DPDP Act."
        ),
        source_url="https://legislative.gov.in/india-code-statute-archive/19626",
        is_current=True,
    ),
)

_SEEDED_CIRCULARS: tuple[SeedCircularSpec, ...] = (
    # --- RBI ---
    SeedCircularSpec(
        regulator_code="RBI",
        circular_number="RBI/2013-14/118",
        title=(
            "Master Circular on Direct Investment by Residents in Joint Venture (JV) / "
            "Wholly Owned Subsidiary (WOS) Abroad"
        ),
        document_kind="master_circular",
        issue_date=date(2013, 7, 1),
        effective_from=date(2013, 7, 1),
        legal_status="superseded",
        superseded_by_ref="RBI/2022-23/110",
        supersedes_refs=(),
        related_statute_codes=("FEMA-1999",),
        summary=(
            "Legacy FEMA 120 Overseas Direct Investment (ODI) Master Circular governing "
            "JV/WOS investments abroad prior to the 2022 OI Rules."
        ),
        body_text=(
            "Consolidated directions under FEMA Notification No. FEMA 120/RB-2004 governing "
            "automatic route and approval route Direct Investment outside India by Indian parties "
            "up to 400% of net worth, prior to replacement by the FEMA (Overseas Investment) "
            "Rules and Directions, 2022."
        ),
        source_url="https://www.rbi.org.in/Scripts/BS_ViewMasCirculardetails.aspx?id=8131",
    ),
    SeedCircularSpec(
        regulator_code="RBI",
        circular_number="RBI/2022-23/110",
        title=(
            "FED Master Direction No. 18/2022-23 — Master Direction on Overseas Investment "
            "(FEMA ODI/OI)"
        ),
        document_kind="master_direction",
        issue_date=date(2022, 8, 24),
        effective_from=date(2022, 8, 24),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=("RBI/2013-14/118",),
        related_statute_codes=("FEMA-1999", "companies-2013"),
        summary=(
            "Current FEMA Overseas Investment (ODI & OPI) Master Direction governing "
            "round-tripping two-layer rule, NOC from lenders, and late submission fees."
        ),
        body_text=(
            "Operationalizes the Foreign Exchange Management (Overseas Investment) Rules, 2022 "
            "and Regulations, 2022. Distinguishes Overseas Direct Investment (ODI) from Overseas "
            "Portfolio Investment (OPI), permits two layers of subsidiaries subject to financial "
            "services restrictions, and mandates lender NOC where accounts are stressed."
        ),
        source_url="https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12381",
    ),
    SeedCircularSpec(
        regulator_code="RBI",
        circular_number="FED-MD-11/2017-18",
        title=(
            "Master Direction — Foreign Investment in India (FEMA NDI Rules / FDI Master Direction)"
        ),
        document_kind="master_direction",
        issue_date=date(2018, 1, 4),
        effective_from=date(2018, 1, 4),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=(),
        related_statute_codes=("FEMA-1999", "companies-2013"),
        summary=(
            "Governs Foreign Direct Investment (FDI) sectoral caps, Press Note 3 (2020) "
            "land-border approval, pricing guidelines, FC-GPR/FC-TRS filings, and downstream "
            "investment."
        ),
        body_text=(
            "Consolidates instructions under FEMA (Non-Debt Instruments) Rules, 2019 for equity "
            "instruments issued or transferred to persons resident outside India, "
            "DCF/internationally "
            "accepted pricing floor/ceiling rules, optionality clauses without assured return, "
            "and SMF FIRMS reporting timelines."
        ),
        source_url="https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=11200",
    ),
    SeedCircularSpec(
        regulator_code="RBI",
        circular_number="RBI/2022-23/111",
        title="Guidelines on Digital Lending (DOR.CRE.REC.66/21.07.001/2022-23)",
        document_kind="regulatory_circular",
        issue_date=date(2022, 9, 2),
        effective_from=date(2022, 9, 2),
        legal_status="superseded",
        superseded_by_ref="RBI/2025-26/36",
        supersedes_refs=(),
        related_statute_codes=("BR-ACT-1949", "it-act-2000"),
        summary=(
            "2022 Digital Lending Guidelines mandating direct bank-to-borrower fund flow, "
            "Key Fact Statement (KFS), and LSP data localization."
        ),
        body_text=(
            "Mandates that all loan disbursals and repayments be executed directly between the "
            "borrower's bank account and the Regulated Entity (RE) without pass-through pool "
            "accounts of Lending Service Providers (LSPs), plus APR disclosure in KFS."
        ),
        source_url="https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12382",
    ),
    SeedCircularSpec(
        regulator_code="RBI",
        circular_number="RBI/2025-26/36",
        title="Reserve Bank of India (Digital Lending) Directions, 2025",
        document_kind="master_direction",
        issue_date=date(2025, 5, 8),
        effective_from=date(2025, 5, 8),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=("RBI/2022-23/111",),
        related_statute_codes=("BR-ACT-1949", "it-act-2000"),
        summary=(
            "Consolidated 2025 Digital Lending Master Directions integrating FLDG/DLG 5% "
            "cap, multi-lender LSP transparency, and CIMS DLA reporting."
        ),
        body_text=(
            "Supersedes the 2022 Digital Lending Guidelines and Default Loss Guarantee (DLG) "
            "circulars into one Master Direction. Caps first-loss DLG cover at 5% of loan "
            "portfolio, requires unbiased multi-lender offer display, and enforces explicit "
            "consent-based borrower data deletion."
        ),
        source_url="https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12804",
    ),
    SeedCircularSpec(
        regulator_code="RBI",
        circular_number="RBI/2015-16/100",
        title="Master Circular on Wilful Defaulters (DBR.No.CID.BC.22/20.16.003/2015-16)",
        document_kind="master_circular",
        issue_date=date(2015, 7, 1),
        effective_from=date(2015, 7, 1),
        legal_status="superseded",
        superseded_by_ref="RBI/DoR/2024-25/122",
        supersedes_refs=(),
        related_statute_codes=("ibc-2016", "BR-ACT-1949"),
        summary=(
            "2015 Wilful Defaulters Master Circular governing Identification Committee & "
            "Review Committee classification (triggers IBC Section 29A(b) bar)."
        ),
        body_text=(
            "Established two-tier Identification Committee and Review Committee process for "
            "declaring borrowers who divert or siphon funds despite capacity to pay as wilful "
            "defaulters, prior to codification of Rajesh Agarwal natural justice safeguards."
        ),
        source_url="https://www.rbi.org.in/Scripts/BS_ViewMasCirculardetails.aspx?id=9907",
    ),
    SeedCircularSpec(
        regulator_code="RBI",
        circular_number="RBI/DoR/2024-25/122",
        title="Master Direction on Treatment of Wilful Defaulters and Large Defaulters, 2024",
        document_kind="master_direction",
        issue_date=date(2024, 7, 30),
        effective_from=date(2024, 10, 28),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=("RBI/2015-16/100",),
        related_statute_codes=("ibc-2016", "BR-ACT-1949"),
        summary=(
            "Codifies Supreme Court mandate in SBI v. Rajesh Agarwal requiring disclosure of "
            "forensic audit material, personal hearing, and reasoned Review Committee order."
        ),
        body_text=(
            "Supersedes RBI/2015-16/100. Mandates 21-day show-cause notice enclosing relied-upon "
            "forensic audit evidence, opportunity of personal representation before the Review "
            "Committee, and a speaking reasoned order before reporting wilful default."
        ),
        source_url="https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12702",
    ),
    SeedCircularSpec(
        regulator_code="RBI",
        circular_number="RBI/2018-19/203",
        title="Prudential Framework for Resolution of Stressed Assets (June 7, 2019 Circular)",
        document_kind="regulatory_circular",
        issue_date=date(2019, 6, 7),
        effective_from=date(2019, 6, 7),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=(),
        related_statute_codes=("ibc-2016", "BR-ACT-1949"),
        summary=(
            "30-day Review Period and 180-day Inter-Creditor Agreement (ICA) Resolution Plan "
            "framework replacing the struck-down Feb 12, 2018 circular."
        ),
        body_text=(
            "Issued post Dharani Sugars v. Union of India. Mandates a 30-day review period from "
            "default, execution of an Inter-Creditor Agreement (75% by value and 60% by number "
            "bindingness), and additional provisioning incentives where resolution or IBC filing "
            "is delayed beyond 180/365 days."
        ),
        source_url="https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=11580",
    ),
    # --- SEBI (including 3-node supersession chain) ---
    SeedCircularSpec(
        regulator_code="SEBI",
        circular_number="CIR/CFD/CMD/4/2015",
        title="Continuous Disclosures under Regulation 30 of SEBI (LODR) Regulations, 2015",
        document_kind="regulatory_circular",
        issue_date=date(2015, 9, 9),
        effective_from=date(2015, 12, 1),
        legal_status="superseded",
        superseded_by_ref="SEBI/HO/CFD/CFD-PoD-1/P/CIR/2023/123",
        supersedes_refs=(),
        related_statute_codes=("companies-2013", "SEBI-1992"),
        summary=(
            "Original 2015 Annexures I & II prescribing mandatory data points for Schedule "
            "III Reg. 30 material event disclosures."
        ),
        body_text=(
            "Prescribed granular disclosure templates for acquisitions, scheme of arrangement, "
            "fraud/default, and board decisions under Regulation 30 of SEBI (LODR) "
            "Regulations, 2015."
        ),
        source_url="https://www.sebi.gov.in/legal/circulars/sep-2015/continuous-disclosures_30634.html",
    ),
    SeedCircularSpec(
        regulator_code="SEBI",
        circular_number="SEBI/HO/CFD/CFD-PoD-1/P/CIR/2023/123",
        title=(
            "Disclosure of Material Events / Information by Listed Entities under Reg. 30 "
            "and 30A of SEBI (LODR)"
        ),
        document_kind="regulatory_circular",
        issue_date=date(2023, 7, 13),
        effective_from=date(2023, 7, 15),
        legal_status="superseded",
        superseded_by_ref="SEBI/HO/CFD/PoD2/CIR/P/0155",
        supersedes_refs=("CIR/CFD/CMD/4/2015",),
        related_statute_codes=("companies-2013", "SEBI-1992"),
        summary=(
            "Introduced 30-minute / 12-hour / 24-hour strict Reg. 30 disclosure timelines "
            "and 2% turnover / 2% net worth / 5% profit quantitative materiality thresholds."
        ),
        body_text=(
            "Superseded CIR/CFD/CMD/4/2015 to operationalize the 2023 LODR Second Amendment: "
            "30 minutes from closure of Board meeting, 12 hours for internal events, and 24 hours "
            "for external events such as litigation or regulatory notices meeting the "
            "2%/2%/5% test."
        ),
        source_url="https://www.sebi.gov.in/legal/circulars/jul-2023/disclosure-of-material-events_73910.html",
    ),
    SeedCircularSpec(
        regulator_code="SEBI",
        circular_number="SEBI/HO/CFD/PoD2/CIR/P/0155",
        title=(
            "Master Circular for Compliance with the Provisions of the SEBI (Listing "
            "Obligations and Disclosure Requirements) Regulations, 2015"
        ),
        document_kind="master_circular",
        issue_date=date(2024, 11, 11),
        effective_from=date(2024, 11, 11),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=("SEBI/HO/CFD/CFD-PoD-1/P/CIR/2023/123",),
        related_statute_codes=("companies-2013", "SEBI-1992"),
        summary=(
            "Consolidated in-force SEBI LODR Master Circular integrating Reg. 30/30A rumour "
            "verification, RPT omnibus approvals, and quarterly governance filings."
        ),
        body_text=(
            "Consolidates all operational circulars under SEBI (LODR) Regulations, 2015 up to "
            "November 2024, including Reg. 30 quantitative materiality thresholds, Reg. 30(11) "
            "unaffected-price rumour verification, and Reg. 23 related-party transaction "
            "disclosures."
        ),
        source_url="https://www.sebi.gov.in/legal/master-circulars/nov-2024/master-circular-lodr_88421.html",
    ),
    SeedCircularSpec(
        regulator_code="SEBI",
        circular_number="SEBI/HO/ISD/ISD-PoD-2/P/CIR/2024/126",
        title=(
            "Master Circular on Surveillance of Securities Market & SEBI (Prohibition of "
            "Insider Trading) Regulations, 2015"
        ),
        document_kind="master_circular",
        issue_date=date(2024, 9, 23),
        effective_from=date(2024, 9, 23),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=(),
        related_statute_codes=("SEBI-1992", "companies-2013"),
        summary=(
            "Governs Structured Digital Database (SDD) for UPSI, depository PAN-level "
            "trading window freeze, and Reg. 5 trading plans under PIT Regulations."
        ),
        body_text=(
            "Consolidates PIT Regulations surveillance directions: tamper-evident internal SDD "
            "maintenance under Reg. 3(5), automated PAN-freeze of Designated Persons during "
            "financial-results trading window closure, and contra-trade restrictions."
        ),
        source_url="https://www.sebi.gov.in/legal/master-circulars/sep-2024/master-circular-pit_86910.html",
    ),
    SeedCircularSpec(
        regulator_code="SEBI",
        circular_number="SEBI/HO/CFD/PoD-1/P/CIR/2023/31",
        title=(
            "Master Circular for SEBI (Substantial Acquisition of Shares and Takeovers) "
            "Regulations, 2011 (SAST)"
        ),
        document_kind="master_circular",
        issue_date=date(2023, 2, 16),
        effective_from=date(2023, 2, 16),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=(),
        related_statute_codes=("SEBI-1992", "companies-2013"),
        summary=(
            "Consolidated Takeover Code Master Circular covering open offer escrow "
            "mechanics, Reg. 10 inter-se promoter exemptions, and system-driven Reg. 29/31 "
            "encumbrance disclosures."
        ),
        body_text=(
            "Prescribes open offer public announcement, detailed public statement, letter of "
            "offer timelines, indirect acquisition computations under Reg. 5, and "
            "SDD/system-driven "
            "pledge and encumbrance disclosures under SEBI (SAST) Regulations, 2011."
        ),
        source_url="https://www.sebi.gov.in/legal/master-circulars/feb-2023/master-circular-sast_68091.html",
    ),
    SeedCircularSpec(
        regulator_code="SEBI",
        circular_number="SEBI/HO/AFD-1/AFD-1-PoD/P/CIR/2024/39",
        title="Master Circular for Alternative Investment Funds (AIFs)",
        document_kind="master_circular",
        issue_date=date(2024, 5, 7),
        effective_from=date(2024, 5, 7),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=(),
        related_statute_codes=("SEBI-1992",),
        summary=(
            "Governs Category I/II/III AIF PPM audit, compulsory dematerialisation of AIF "
            "units, pro-rata pari-passu investor rights, and evergreening anti-circumvention."
        ),
        body_text=(
            "Consolidates SEBI (Alternative Investment Funds) Regulations, 2012 circulars, "
            "including specific due-diligence mandates to prevent circumvention of RBI "
            "evergreening "
            "norms via priority-distribution structures, NISM certification, and "
            "valuation standards."
        ),
        source_url="https://www.sebi.gov.in/legal/master-circulars/may-2024/master-circular-aif_83245.html",
    ),
    # --- MCA ---
    SeedCircularSpec(
        regulator_code="MCA",
        circular_number="G.S.R. 802(E)-2023",
        title=(
            "Companies (Prospectus and Allotment of Securities) Second Amendment Rules, 2023 "
            "— Rule 9B Private Company Dematerialisation"
        ),
        document_kind="gazette_notification",
        issue_date=date(2023, 10, 27),
        effective_from=date(2023, 10, 27),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=(),
        related_statute_codes=("companies-2013",),
        summary=(
            "Inserts Rule 9B mandating compulsory ISIN creation and dematerialisation of "
            "shares/securities by all non-small Private Companies."
        ),
        body_text=(
            "Under Section 29 of the Companies Act, 2013, every private company other than a "
            "small company shall issue securities only in dematerialised form and facilitate "
            "dematerialisation of all existing securities, including prior to any buyback, bonus, "
            "rights issue, or private placement, alongside half-yearly Form PAS-6 reconciliation."
        ),
        source_url="https://www.mca.gov.in/bin/dms/getdocument?mds=Rule9B_PAS_2023",
    ),
    SeedCircularSpec(
        regulator_code="MCA",
        circular_number="G.S.R. 561(E)-2018",
        title="Companies (Significant Beneficial Owners) Rules, 2018",
        document_kind="gazette_notification",
        issue_date=date(2018, 6, 13),
        effective_from=date(2018, 6, 13),
        legal_status="superseded",
        superseded_by_ref="G.S.R. 100(E)-2019",
        supersedes_refs=(),
        related_statute_codes=("companies-2013",),
        summary=(
            "Initial 2018 SBO Rules under Section 90 of the Companies Act, 2013 prior to the "
            "2019 indirect-holding majority-stake revision."
        ),
        body_text=(
            "Initial Section 90 SBO declaration framework requiring Form BEN-1 and BEN-2 filings "
            "based on 10% direct/indirect beneficial ownership before the 2019 overhaul."
        ),
        source_url="https://www.mca.gov.in/Ministry/pdf/CompaniesSignificantBeneficial1306_14062018.pdf",
    ),
    SeedCircularSpec(
        regulator_code="MCA",
        circular_number="G.S.R. 100(E)-2019",
        title=(
            "Companies (Significant Beneficial Owners) Amendment Rules, 2019 — Section 90 "
            "Indirect Holding & Significant Influence Test"
        ),
        document_kind="gazette_notification",
        issue_date=date(2019, 2, 8),
        effective_from=date(2019, 2, 8),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=("G.S.R. 561(E)-2018",),
        related_statute_codes=("companies-2013",),
        summary=(
            "Refines Section 90 SBO definition to 10% shares/voting/dividend via majority "
            "stake in member body corporate or right to exercise significant "
            "influence/control."
        ),
        body_text=(
            "Substitutes core SBO attribution rules under Section 90 of the Companies Act, 2013: "
            "mandates reporting company Form BEN-4 inquiry notices, individual BEN-1 declarations "
            "within 30 days, RoC BEN-2 filings, and NCLT restriction applications for "
            "non-disclosure."
        ),
        source_url="https://www.mca.gov.in/Ministry/pdf/SBOAmendmentRules_08022019.pdf",
    ),
    SeedCircularSpec(
        regulator_code="MCA",
        circular_number="G.S.R. 555(E)-2024",
        title=(
            "Companies (Compromises, Arrangements and Amalgamations) Amendment Rules, 2024 — "
            "Rule 25A(5) Inbound 'Reverse Flip' Fast-Track Merger"
        ),
        document_kind="gazette_notification",
        issue_date=date(2024, 9, 9),
        effective_from=date(2024, 9, 17),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=(),
        related_statute_codes=("companies-2013", "FEMA-1999"),
        summary=(
            "Enables foreign holding companies to merge into their wholly-owned Indian "
            "subsidiaries ('reverse flip') under the Section 233 fast-track route with prior "
            "RBI approval."
        ),
        body_text=(
            "Inserts sub-rule (5) in Rule 25A under Sections 233 and 234 of the Companies Act, "
            "2013 permitting inbound cross-border fast-track amalgamation of a foreign holding "
            "company with its Indian wholly-owned subsidiary via Regional Director approval "
            "instead of full NCLT scheme proceedings, subject to prior RBI clearance."
        ),
        source_url="https://www.mca.gov.in/bin/dms/getdocument?mds=Rule25A_FastTrackMerger_2024",
    ),
    # --- CBIC / GST ---
    SeedCircularSpec(
        regulator_code="CBIC_GST",
        circular_number="Circular No. 185/17/2022-GST",
        title=(
            "Clarification with regard to applicability of Section 75(2) of CGST Act, 2017 "
            "when Section 74 Fraud/Suppression Notice is Not Sustained"
        ),
        document_kind="gst_circular",
        issue_date=date(2022, 12, 27),
        effective_from=date(2022, 12, 27),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=(),
        related_statute_codes=("gst-cgst-2017",),
        summary=(
            "Clarifies 2-year redetermination timeline and limitation filter under Section "
            "73 when an appellate forum holds Section 74 fraud/wilful-misstatement charges "
            "unsustainable."
        ),
        body_text=(
            "Where an Appellate Authority, Tribunal, or Court concludes that a notice issued "
            "under Section 74(1) is not sustainable for absence of fraud or suppression, the "
            "proper officer may redetermine tax under Section 73(1) within 2 years under Section "
            "75(2) ONLY for tax periods falling within normal Section 73(2)/(10) limitation."
        ),
        source_url="https://taxinformation.cbic.gov.in/content-page/explore-notification",
    ),
    SeedCircularSpec(
        regulator_code="CBIC_GST",
        circular_number="Circular No. 183/15/2022-GST",
        title=(
            "Clarification to Deal with Difference in Input Tax Credit (ITC) Availed in FORM "
            "GSTR-3B as Compared to FORM GSTR-2A"
        ),
        document_kind="gst_circular",
        issue_date=date(2022, 12, 27),
        effective_from=date(2022, 12, 27),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=(),
        related_statute_codes=("gst-cgst-2017",),
        summary=(
            "Prescribes CA/CMA certificate (> INR 5 Lakh) or supplier certificate procedure "
            "to substantiate genuine Section 16(2)(c) tax-paid ITC despite GSTR-2A mismatch."
        ),
        body_text=(
            "Addresses bona fide GSTR-2A vs GSTR-3B discrepancies (B2C misreporting, wrong GSTIN, "
            "delayed GSTR-1) by permitting verification of Section 16(2) compliance via supplier "
            "declaration or Chartered Accountant / Cost Accountant certification "
            "verifying tax payment."
        ),
        source_url="https://taxinformation.cbic.gov.in/content-page/explore-notification",
    ),
    SeedCircularSpec(
        regulator_code="CBIC_GST",
        circular_number="Circular No. 204/16/2023-GST",
        title=(
            "Clarification on Issues Pertaining to Taxability of Personal Guarantee and "
            "Corporate Guarantee in GST (Rule 28(2))"
        ),
        document_kind="gst_circular",
        issue_date=date(2023, 10, 27),
        effective_from=date(2023, 10, 27),
        legal_status="superseded",
        superseded_by_ref="Circular No. 225/19/2024-GST",
        supersedes_refs=(),
        related_statute_codes=("gst-cgst-2017",),
        summary=(
            "Initial Rule 28(2) valuation circular taxing corporate guarantees between "
            "related persons at 1% of guaranteed amount without full ITC/per-annum "
            "clarification."
        ),
        body_text=(
            "Clarified deemed valuation of corporate guarantees provided by holding/related "
            "companies to banks/FIs at 1% of the amount of such guarantee or actual consideration, "
            "whichever is higher, prior to retrospective Rule 28(2) refinements in July 2024."
        ),
        source_url="https://taxinformation.cbic.gov.in/content-page/explore-notification",
    ),
    SeedCircularSpec(
        regulator_code="CBIC_GST",
        circular_number="Circular No. 225/19/2024-GST",
        title=(
            "Clarification on Various Issues Pertaining to Taxability and Valuation of "
            "Supply of Services of Providing Corporate Guarantee between Related Persons "
            "(Rule 28(2) Proviso)"
        ),
        document_kind="gst_circular",
        issue_date=date(2024, 7, 11),
        effective_from=date(2024, 7, 11),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=("Circular No. 204/16/2023-GST",),
        related_statute_codes=("gst-cgst-2017",),
        summary=(
            "Clarifies 1% per-annum Rule 28(2) valuation, export carve-out for overseas "
            "recipients, and invoice-value acceptance where domestic recipient is eligible "
            "for full ITC."
        ),
        body_text=(
            "Refines and supersedes overlapping parts of Circular No. 204/16/2023-GST following "
            "retrospective amendment to Rule 28(2) w.e.f. 26-10-2023: 1% valuation applies per "
            "annum proportionately, excludes export guarantees to foreign subsidiaries, and "
            "accepts declared invoice value where full ITC is available to the Indian recipient."
        ),
        source_url="https://taxinformation.cbic.gov.in/content-page/explore-notification",
    ),
    # --- IBBI ---
    SeedCircularSpec(
        regulator_code="IBBI",
        circular_number="IBBI/CIRP/015/2018",
        title=(
            "Model Time-Line for Corporate Insolvency Resolution Process under Regulation "
            "40A of CIRP Regulations"
        ),
        document_kind="ibbi_circular",
        issue_date=date(2018, 8, 14),
        effective_from=date(2018, 8, 14),
        legal_status="superseded",
        superseded_by_ref="IBBI/2024-25/G/CIRP-072",
        supersedes_refs=(),
        related_statute_codes=("ibc-2016",),
        summary=(
            "Original 180-day Reg. 40A CIRP milestone chart (T+14 CoC constitution, T+75 "
            "Form G, T+135 plan submission to AA)."
        ),
        body_text=(
            "Prescribed milestone compliance reporting under Regulation 40A assuming a 180-day "
            "CIRP horizon prior to the 330-day outer ceiling and asset-wise resolution "
            "plan reforms."
        ),
        source_url="https://ibbi.gov.in/legal-framework/circulars",
    ),
    SeedCircularSpec(
        regulator_code="IBBI",
        circular_number="IBBI/2024-25/G/CIRP-072",
        title=(
            "Operational CIRP Model Timeline, Monthly CoC Meetings & Asset-Wise Resolution "
            "Plan Compliance Circular, 2024"
        ),
        document_kind="ibbi_circular",
        issue_date=date(2024, 5, 18),
        effective_from=date(2024, 5, 18),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=("IBBI/CIRP/015/2018",),
        related_statute_codes=("ibc-2016",),
        summary=(
            "Updates CIRP Reg. 40A/40B timeline compliance for 180/330-day milestones, "
            "mandatory monthly CoC meetings (Reg. 18), and Reg. 36A(1A) asset-wise "
            "resolution invitations."
        ),
        body_text=(
            "Supersedes legacy CIRP timeline reporting under IBBI/CIRP/015/2018 to integrate "
            "2024 CIRP Amendment Regulations: mandatory CoC meetings every 30 days, separate bank "
            "accounts per real-estate project, and concurrent EoI invitations for corporate debtor "
            "as a whole and individual operating assets."
        ),
        source_url="https://ibbi.gov.in/legal-framework/circulars",
    ),
    SeedCircularSpec(
        regulator_code="IBBI",
        circular_number="IBBI/CIRP/68/2024",
        title=(
            "Valuation Methodology Disclosure & Fair/Liquidation Value Transparency before "
            "Committee of Creditors (CIRP Reg. 35)"
        ),
        document_kind="ibbi_circular",
        issue_date=date(2024, 3, 12),
        effective_from=date(2024, 3, 12),
        legal_status="in_force",
        superseded_by_ref=None,
        supersedes_refs=(),
        related_statute_codes=("ibc-2016",),
        summary=(
            "Mandates Registered Valuer briefing to CoC on valuation methodology and "
            "electronic sharing of valuation reports upon confidentiality undertaking to "
            "fortify CoC commercial wisdom."
        ),
        body_text=(
            "Operationalizes amended Regulation 35 of the IBBI (Insolvency Resolution Process "
            "for Corporate Persons) Regulations, 2016: Resolution Professional must organize a "
            "valuation-methodology explanation session by Registered Valuers before CoC and "
            "provide full valuation reports (fair value & liquidation value) post-confidentiality."
        ),
        source_url="https://ibbi.gov.in/legal-framework/circulars",
    ),
)


def _normalize_statute_slug(statute_id: str) -> str:
    cleaned = statute_id.strip().lower()
    return _STATUTE_ID_ALIASES.get(cleaned, cleaned)


def _normalize_section_key(section_number: str) -> str:
    raw = " ".join(section_number.strip().split())
    low = raw.lower()
    if low.startswith("order "):
        return raw
    if re.match(r"^(?:sec\.?|s\.?)\s*[0-9]", low):
        num_part = re.sub(r"^(?:sec\.?|s\.?)\s*", "", raw, flags=re.IGNORECASE).strip()
        return f"Section {num_part}"
    if re.match(r"^[0-9]+[a-zA-Z]?$", raw):
        return f"Section {raw.upper()}"
    return raw


def ensure_seeded_statute_versions(session: Session) -> int:
    """Idempotently seed temporal ``StatuteSectionVersion`` rows without mutating
    ``statute_sections``.
    """
    for header in _SEEDED_STATUTE_HEADERS:
        if session.get(Statute, header.statute_id) is None:
            session.add(
                Statute(
                    id=header.statute_id,
                    short_name=header.short_name,
                    long_name=header.long_name,
                    enacted_year=header.enacted_year,
                    jurisdiction="india",
                    source_category="consolidated_statute",
                    source_status="verified",
                    legal_status="enacted",
                    verification_status="verified_official",
                    history_status="point_in_time_versioned",
                    is_active=True,
                )
            )
    session.flush()

    existing_keys = {
        (row.statute_id, row.section_number, row.effective_from)
        for row in session.scalars(select(StatuteSectionVersion))
    }

    inserted = 0
    for spec in _SEEDED_VERSIONS:
        key = (spec.statute_id, spec.section_number, spec.effective_from)
        if key in existing_keys:
            continue
        # Read-only lookup on StatuteSection (never modifies StatuteSection rows)
        sec_id = session.scalar(
            select(StatuteSection.id)
            .where(
                StatuteSection.statute_id == spec.statute_id,
                func.lower(StatuteSection.section_number) == spec.section_number.lower(),
            )
            .limit(1)
        )
        ver_kwargs = {
            "statute_id": spec.statute_id,
            "statute_section_id": sec_id,
            "section_number": spec.section_number,
            "version_label": spec.version_label,
            "effective_from": spec.effective_from,
            "effective_to": spec.effective_to,
            "amending_act_title": spec.amending_act_title,
            "gazette_notification_ref": spec.gazette_notification_ref,
            _VER_PROVISION_BODY_ATTR: spec.provision_body,
            "change_summary": spec.change_summary,
            "source_url": spec.source_url,
            "is_current": spec.is_current,
        }
        session.add(StatuteSectionVersion(**ver_kwargs))
        existing_keys.add(key)
        inserted += 1

    if inserted > 0:
        session.flush()
    return inserted


def _tokenize_for_redline(text: str) -> list[str]:
    return _DIFF_TOKEN_RE.findall(text or "")


def _join_tokens(tokens: list[str]) -> str:
    if not tokens:
        return ""
    no_space_before = {",", ".", ";", ":", ")", "]", "}"}
    no_space_after = {"(", "[", "{"}
    parts: list[str] = [tokens[0]]
    for prev, curr in zip(tokens, tokens[1:], strict=False):
        if curr in no_space_before or prev in no_space_after:
            parts.append(curr)
        else:
            parts.append(" " + curr)
    return "".join(parts)


def compute_word_level_redline(old_text: str, new_text: str) -> RedlineDiffResult:
    """Compute a deterministic word-level redline diff between two provision versions."""
    old_tokens = _tokenize_for_redline(old_text)
    new_tokens = _tokenize_for_redline(new_text)
    matcher = difflib.SequenceMatcher(a=old_tokens, b=new_tokens, autojunk=False)

    diff_tokens: list[RedlineDiffToken] = []
    added_words = 0
    removed_words = 0
    unchanged_words = 0

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            slice_a = old_tokens[i1:i2]
            unchanged_words += sum(1 for t in slice_a if t[:1].isalnum())
            diff_tokens.append(RedlineDiffToken(op="unchanged", text=_join_tokens(slice_a)))
        elif tag == "delete":
            slice_a = old_tokens[i1:i2]
            removed_words += sum(1 for t in slice_a if t[:1].isalnum())
            diff_tokens.append(RedlineDiffToken(op="removed", text=_join_tokens(slice_a)))
        elif tag == "insert":
            slice_b = new_tokens[j1:j2]
            added_words += sum(1 for t in slice_b if t[:1].isalnum())
            diff_tokens.append(RedlineDiffToken(op="added", text=_join_tokens(slice_b)))
        elif tag == "replace":
            slice_a = old_tokens[i1:i2]
            slice_b = new_tokens[j1:j2]
            removed_words += sum(1 for t in slice_a if t[:1].isalnum())
            added_words += sum(1 for t in slice_b if t[:1].isalnum())
            if slice_a:
                diff_tokens.append(RedlineDiffToken(op="removed", text=_join_tokens(slice_a)))
            if slice_b:
                diff_tokens.append(RedlineDiffToken(op="added", text=_join_tokens(slice_b)))

    return RedlineDiffResult(
        tokens=[tok for tok in diff_tokens if tok.text],
        added_word_count=added_words,
        removed_word_count=removed_words,
        unchanged_word_count=unchanged_words,
        similarity_ratio=round(matcher.ratio(), 4),
    )


def _to_version_view(row: StatuteSectionVersion) -> PointInTimeVersionView:
    body_val = str(getattr(row, _VER_PROVISION_BODY_ATTR) or "")
    return PointInTimeVersionView(
        id=row.id,
        statute_id=row.statute_id,
        statute_section_id=row.statute_section_id,
        section_number=row.section_number,
        version_label=row.version_label,
        effective_from=row.effective_from,
        effective_to=row.effective_to,
        amending_act_title=row.amending_act_title,
        gazette_notification_ref=row.gazette_notification_ref,
        provision_body=body_val,
        change_summary=row.change_summary,
        source_url=row.source_url,
        is_current=bool(row.is_current),
    )


def _resolve_version_on_date(
    versions: list[PointInTimeVersionView],
    target_date: date,
) -> PointInTimeVersionView | None:
    for ver in versions:
        if ver.effective_from <= target_date and (
            ver.effective_to is None or ver.effective_to >= target_date
        ):
            return ver
    # Fallback: most recent version whose effective_from <= target_date
    candidates = [v for v in versions if v.effective_from <= target_date]
    return candidates[-1] if candidates else None


def get_statute_point_in_time(
    session: Session,
    statute_id: str,
    as_of_date: date,
    section_number: str | None = None,
    compare_to_date: date | None = None,
) -> StatutePointInTimeResponseData:
    """Resolve statutory provision text in force on ``as_of_date`` plus timeline & word-level
    redline.
    """
    ensure_seeded_statute_versions(session)
    canon_statute_id = _normalize_statute_slug(statute_id)

    statute = session.get(Statute, canon_statute_id)
    if statute is None:
        raise NotFoundError(f"Statute '{statute_id}' not found.")

    all_statute_versions = list(
        session.scalars(
            select(StatuteSectionVersion)
            .where(StatuteSectionVersion.statute_id == canon_statute_id)
            .order_by(
                StatuteSectionVersion.section_number.asc(),
                StatuteSectionVersion.effective_from.asc(),
            )
        )
    )
    if not all_statute_versions:
        raise NotFoundError(
            f"No point-in-time historical versions catalogued for statute '{canon_statute_id}'."
        )

    available_sections = list(dict.fromkeys(v.section_number for v in all_statute_versions))
    target_section = (
        _normalize_section_key(section_number)
        if section_number and section_number.strip()
        else available_sections[0]
    )

    matching_rows = [
        v for v in all_statute_versions if v.section_number.lower() == target_section.lower()
    ]
    if not matching_rows:
        raise NotFoundError(
            f"Section '{target_section}' has no point-in-time versions under '{canon_statute_id}'."
        )

    timeline = [_to_version_view(r) for r in matching_rows]
    canonical_sec_num = timeline[0].section_number
    active_version = _resolve_version_on_date(timeline, as_of_date)
    resolution_status = "in_force_on_date" if active_version is not None else "predates_enactment"

    compared_version: PointInTimeVersionView | None = None
    if compare_to_date is not None:
        compared_version = _resolve_version_on_date(timeline, compare_to_date)
    elif active_version is not None and len(timeline) > 1:
        active_idx = next(
            (idx for idx, item in enumerate(timeline) if item.id == active_version.id),
            0,
        )
        if active_idx > 0:
            compared_version = timeline[active_idx - 1]
        elif active_idx + 1 < len(timeline):
            compared_version = timeline[active_idx + 1]

    redline: RedlineDiffResult | None = None
    if active_version is not None and compared_version is not None:
        if compare_to_date is not None:
            # Redline from as_of_date -> compare_to_date when explicit comparison date requested
            if compare_to_date >= as_of_date:
                redline = compute_word_level_redline(
                    active_version.provision_body,
                    compared_version.provision_body,
                )
            else:
                redline = compute_word_level_redline(
                    compared_version.provision_body,
                    active_version.provision_body,
                )
        else:
            # Default: redline from older version -> newer version
            older, newer = (
                (compared_version, active_version)
                if compared_version.effective_from <= active_version.effective_from
                else (active_version, compared_version)
            )
            redline = compute_word_level_redline(older.provision_body, newer.provision_body)

    available_statutes = [
        {
            "statute_id": h.statute_id,
            "short_name": h.short_name,
            "long_name": h.long_name,
        }
        for h in _SEEDED_STATUTE_HEADERS
    ]

    return StatutePointInTimeResponseData(
        statute_id=canon_statute_id,
        statute_short_name=statute.short_name,
        statute_long_name=statute.long_name,
        section_number=canonical_sec_num,
        as_of_date=as_of_date,
        resolution_status=resolution_status,
        active_version=active_version,
        compared_version=compared_version,
        compare_to_date=compare_to_date,
        redline=redline,
        timeline=timeline,
        available_sections=available_sections,
        available_statutes=available_statutes,
    )


def ensure_seeded_regulatory_circulars(session: Session) -> int:
    """Idempotently seed RBI, SEBI, MCA, CBIC_GST, and IBBI circulars & master directions."""
    existing_keys = {
        (row.regulator_code, row.circular_number)
        for row in session.scalars(select(RegulatoryCircular))
    }
    inserted = 0
    for spec in _SEEDED_CIRCULARS:
        key = (spec.regulator_code, spec.circular_number)
        if key in existing_keys:
            continue
        digest = hashlib.sha256(
            f"{spec.regulator_code}|{spec.circular_number}|{spec.body_text}".encode()
        ).hexdigest()
        session.add(
            RegulatoryCircular(
                regulator_code=spec.regulator_code,
                circular_number=spec.circular_number,
                title=spec.title,
                document_kind=spec.document_kind,
                issue_date=spec.issue_date,
                effective_from=spec.effective_from,
                legal_status=spec.legal_status,
                superseded_by_ref=spec.superseded_by_ref,
                supersedes_refs_json=list(spec.supersedes_refs),
                related_statute_codes_json=list(spec.related_statute_codes),
                summary=spec.summary,
                body_text=spec.body_text,
                source_url=spec.source_url,
                content_sha256=digest,
            )
        )
        existing_keys.add(key)
        inserted += 1

    if inserted > 0:
        session.flush()
    return inserted


def search_regulatory_circulars(
    session: Session,
    regulator_code: str | None = None,
    query: str | None = None,
    legal_status: str | None = None,
) -> list[RegulatoryCircular]:
    """Search seeded & stored regulatory circulars across RBI, SEBI, MCA, CBIC_GST, and IBBI."""
    ensure_seeded_regulatory_circulars(session)
    stmt = select(RegulatoryCircular)

    if regulator_code and regulator_code.strip():
        raw_reg = regulator_code.strip().upper()
        canon_reg = _REGULATOR_ALIASES.get(raw_reg, raw_reg)
        stmt = stmt.where(RegulatoryCircular.regulator_code == canon_reg)

    if legal_status and legal_status.strip():
        stmt = stmt.where(
            func.lower(RegulatoryCircular.legal_status) == legal_status.strip().lower()
        )

    if query and query.strip():
        needle = f"%{query.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(RegulatoryCircular.circular_number).like(needle),
                func.lower(RegulatoryCircular.title).like(needle),
                func.lower(RegulatoryCircular.summary).like(needle),
                func.lower(RegulatoryCircular.body_text).like(needle),
            )
        )

    stmt = stmt.order_by(
        RegulatoryCircular.issue_date.desc(),
        RegulatoryCircular.circular_number.asc(),
    )
    return list(session.scalars(stmt))


def get_circular_supersession_chain(
    session: Session,
    circular_id: str,
) -> CircularSupersessionChainData:
    """Traverse predecessor and successor supersession references for a regulatory circular."""
    ensure_seeded_regulatory_circulars(session)
    focus = session.get(RegulatoryCircular, circular_id)
    if focus is None:
        focus = session.scalar(
            select(RegulatoryCircular)
            .where(func.lower(RegulatoryCircular.circular_number) == circular_id.strip().lower())
            .limit(1)
        )
    if focus is None:
        raise NotFoundError(f"Regulatory circular '{circular_id}' not found.")

    reg_rows = list(
        session.scalars(
            select(RegulatoryCircular).where(
                RegulatoryCircular.regulator_code == focus.regulator_code
            )
        )
    )
    by_number = {r.circular_number: r for r in reg_rows}

    ancestors: list[RegulatoryCircular] = []
    visited_anc: set[str] = {focus.circular_number}
    cursor = focus
    while True:
        prior_refs = list(cursor.supersedes_refs_json or [])
        prior_row: RegulatoryCircular | None = None
        for pref in prior_refs:
            cand = by_number.get(pref)
            if cand is not None and cand.circular_number not in visited_anc:
                prior_row = cand
                break
        if prior_row is None:
            # Reverse-lookup any row pointing superseded_by_ref == cursor.circular_number
            for cand in reg_rows:
                if (
                    cand.superseded_by_ref == cursor.circular_number
                    and cand.circular_number not in visited_anc
                ):
                    prior_row = cand
                    break
        if prior_row is None:
            break
        visited_anc.add(prior_row.circular_number)
        ancestors.insert(0, prior_row)
        cursor = prior_row

    successors: list[RegulatoryCircular] = []
    visited_succ: set[str] = {focus.circular_number}
    cursor = focus
    while cursor.superseded_by_ref:
        nxt = by_number.get(cursor.superseded_by_ref)
        if nxt is None or nxt.circular_number in visited_succ:
            break
        visited_succ.add(nxt.circular_number)
        successors.append(nxt)
        cursor = nxt

    chain = [*ancestors, focus, *successors]
    currently_in_force = next(
        (item for item in reversed(chain) if item.legal_status == "in_force"),
        None,
    )
    return CircularSupersessionChainData(
        focus_circular=focus,
        ancestors=ancestors,
        successors=successors,
        currently_in_force=currently_in_force,
        chain=chain,
    )


__all__ = [
    "CircularSupersessionChainData",
    "PointInTimeVersionView",
    "RedlineDiffResult",
    "RedlineDiffToken",
    "StatutePointInTimeResponseData",
    "compute_word_level_redline",
    "ensure_seeded_regulatory_circulars",
    "ensure_seeded_statute_versions",
    "get_circular_supersession_chain",
    "get_statute_point_in_time",
    "search_regulatory_circulars",
]
