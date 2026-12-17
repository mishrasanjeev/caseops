"""Bidirectional Old <-> New Criminal Code Crosswalk (GAP-21).

Maps the three core criminal law transitions enacted effective 1 July 2024:
- Indian Penal Code, 1860 (``ipc-1860``) <-> Bharatiya Nyaya Sanhita, 2023 (``bns-2023``)
- Code of Criminal Procedure, 1973 (``crpc-1973``) <->
  Bharatiya Nagarik Suraksha Sanhita, 2023 (``bnss-2023``)
- Indian Evidence Act, 1872 (``iea-1872``) <-> Bharatiya Sakshya Adhiniyam, 2023 (``bsa-2023``)

Hydration discipline:
- Statutory text is hydrated strictly from ``StatuteSection`` rows that satisfy
  ``selectable_statute_section_sql()`` (complete source provenance, official or
  licensed verification, and active section deep-link).
- When a new-code sub-section (such as ``318(4)`` in BNS) is printed inside its
  parent section row (``Section 318``) in ``statute_sections``, hydration
  resolves the parent row transparently and marks ``hydrated_from_parent=True``.
- Unverified, quarantined, or uncatalogued sections never expose unverified body
  text (``section_text=None``).
"""

from __future__ import annotations

import difflib
import re
from dataclasses import dataclass
from datetime import date
from typing import Literal

from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from caseops_api.core.errors import NotFoundError
from caseops_api.db.models import Statute, StatuteSection
from caseops_api.services.india_code_links import normalise_india_code_url
from caseops_api.services.statute_selection import (
    is_selectable_statute_section,
    selectable_statute_section_sql,
)

CodePairLiteral = Literal["ipc_bns", "crpc_bnss", "iea_bsa"]
CodePairFilterLiteral = Literal["all", "ipc_bns", "crpc_bnss", "iea_bsa"]
ChangeCategoryLiteral = Literal[
    "renumbered",
    "consolidated_with_changes",
    "modified_safeguards_or_penalties",
    "substantively_reframed",
]

CRIMINAL_LAWS_EFFECTIVE_DATE = date(2024, 7, 1)

CHANGE_CATEGORY_LABELS: dict[ChangeCategoryLiteral, str] = {
    "renumbered": "Renumbered without substantive change",
    "consolidated_with_changes": "Consolidated / sub-section restructured",
    "modified_safeguards_or_penalties": "Modified timelines or procedural safeguards",
    "substantively_reframed": "Substantively reframed provision",
}

STATUTE_META: dict[str, tuple[str, str, CodePairLiteral, Literal["old", "new"]]] = {
    "ipc-1860": ("IPC", "Indian Penal Code, 1860", "ipc_bns", "old"),
    "bns-2023": ("BNS", "Bharatiya Nyaya Sanhita, 2023", "ipc_bns", "new"),
    "crpc-1973": ("CrPC", "Code of Criminal Procedure, 1973", "crpc_bnss", "old"),
    "bnss-2023": (
        "BNSS",
        "Bharatiya Nagarik Suraksha Sanhita, 2023",
        "crpc_bnss",
        "new",
    ),
    "iea-1872": ("IEA", "Indian Evidence Act, 1872", "iea_bsa", "old"),
    "bsa-2023": ("BSA", "Bharatiya Sakshya Adhiniyam, 2023", "iea_bsa", "new"),
}

CODE_PAIR_STATUTES: dict[CodePairLiteral, tuple[str, str]] = {
    "ipc_bns": ("ipc-1860", "bns-2023"),
    "crpc_bnss": ("crpc-1973", "bnss-2023"),
    "iea_bsa": ("iea-1872", "bsa-2023"),
}

CODE_PAIR_LABELS: dict[CodePairLiteral, str] = {
    "ipc_bns": "IPC (1860) <-> BNS (2023)",
    "crpc_bnss": "CrPC (1973) <-> BNSS (2023)",
    "iea_bsa": "IEA (1872) <-> BSA (2023)",
}

_SECTION_PREFIX_RE = re.compile(
    r"^(?:Sections?|Secs?\.?|Ss?\.?|§)\s*",
    re.IGNORECASE,
)
_BASE_NUM_RE = re.compile(r"^([0-9]+[A-Za-z]*)")
_WORD_TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*")
_TRIVIAL_DIFF_WORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "any",
        "as",
        "at",
        "be",
        "by",
        "for",
        "from",
        "in",
        "into",
        "is",
        "it",
        "of",
        "on",
        "or",
        "section",
        "shall",
        "such",
        "that",
        "the",
        "this",
        "to",
        "under",
        "with",
    }
)


@dataclass(frozen=True, slots=True)
class RawCrosswalkSpec:
    code_pair: CodePairLiteral
    old_section: str
    new_section: str
    topic: str
    change_category: ChangeCategoryLiteral
    change_summary: str


# ---------------------------------------------------------------------------
# Curated 151-entry bidirectional statutory crosswalk (effective 01-07-2024)
# ---------------------------------------------------------------------------

_RAW_SPECS: tuple[RawCrosswalkSpec, ...] = (
    # ======================== 1. IPC (1860) <-> BNS (2023) ========================
    RawCrosswalkSpec(
        "ipc_bns",
        "34",
        "3(5)",
        "Acts done by several persons in furtherance of common intention",
        "consolidated_with_changes",
        (
            "Common-intention joint liability moved from standalone IPC Section 34 into BNS "
            "Section 3(5) general explanations."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "107",
        "45",
        "Abetment of a thing",
        "renumbered",
        (
            "Definition of abetment by instigation, conspiracy, or intentional aid retained "
            "verbatim and renumbered to BNS Section 45."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "109",
        "49",
        "Punishment of abetment if the act abetted is committed in consequence",
        "renumbered",
        "General abetment punishment provision renumbered from IPC Section 109 to BNS Section 49.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "114",
        "54",
        "Abettor present when offence is committed",
        "renumbered",
        (
            "Deemed commission rule where abettor is present at the scene renumbered from "
            "IPC Section 114 to BNS Section 54."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "120A",
        "61(1)",
        "Definition of criminal conspiracy",
        "consolidated_with_changes",
        (
            "Criminal conspiracy definition consolidated with its punishment provision as "
            "sub-section (1) of BNS Section 61."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "120B",
        "61(2)",
        "Punishment of criminal conspiracy",
        "consolidated_with_changes",
        (
            "Punishment for criminal conspiracy consolidated into sub-section (2) of BNS "
            "Section 61 alongside the definition in 61(1)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "124A",
        "152",
        "Acts endangering sovereignty, unity and integrity of India (replacing sedition)",
        "substantively_reframed",
        (
            "Colonial sedition (IPC Section 124A) omitted; BNS Section 152 substantively "
            "reframes offences endangering sovereignty, unity, and integrity of India "
            "including electronic communication."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "141",
        "189(1)",
        "Unlawful assembly",
        "consolidated_with_changes",
        (
            "Definition of unlawful assembly consolidated into sub-section (1) of BNS "
            "Section 189 with related membership offences."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "143",
        "189(2)",
        "Punishment for being member of an unlawful assembly",
        "consolidated_with_changes",
        "Punishment for membership of unlawful assembly restructured into BNS Section 189(2).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "147",
        "191(2)",
        "Punishment for rioting",
        "consolidated_with_changes",
        (
            "Rioting definition and punishment consolidated within BNS Section 191, with "
            "basic rioting punishment in sub-section (2)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "148",
        "191(3)",
        "Rioting, armed with deadly weapon",
        "consolidated_with_changes",
        "Aggravated rioting armed with a deadly weapon consolidated into BNS Section 191(3).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "149",
        "190",
        (
            "Every member of unlawful assembly guilty of offence committed in prosecution "
            "of common object"
        ),
        "renumbered",
        (
            "Constructive liability for offences committed in prosecution of common object "
            "renumbered from IPC Section 149 to BNS Section 190."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "153A",
        "196",
        (
            "Promoting enmity between different groups on grounds of religion, race, place "
            "of birth, residence, language"
        ),
        "consolidated_with_changes",
        (
            "Promoting disharmony or enmity restructured in BNS Section 196 and explicitly "
            "covers electronic communication."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "186",
        "221",
        "Obstructing public servant in discharge of public functions",
        "modified_safeguards_or_penalties",
        (
            "Voluntary obstruction of public servant renumbered to BNS Section 221 with "
            "enhanced fine ceiling."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "188",
        "223",
        "Disobedience to order duly promulgated by public servant",
        "modified_safeguards_or_penalties",
        (
            "Disobedience to public-servant orders renumbered to BNS Section 223 with "
            "updated fine quantum."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "191",
        "227",
        "Giving false evidence",
        "renumbered",
        "Definition of giving false evidence renumbered from IPC Section 191 to BNS Section 227.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "193",
        "229",
        "Punishment for false evidence",
        "consolidated_with_changes",
        (
            "Punishment for perjury in judicial and non-judicial proceedings restructured "
            "into sub-sections of BNS Section 229 with updated fines."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "201",
        "238",
        (
            "Causing disappearance of evidence of offence, or giving false information to "
            "screen offender"
        ),
        "renumbered",
        (
            "Destruction or disappearance of offence evidence renumbered from IPC Section "
            "201 to BNS Section 238."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "279",
        "281",
        "Rash driving or riding on a public way",
        "renumbered",
        (
            "Rash or negligent driving on a public way renumbered from IPC Section 279 to "
            "BNS Section 281."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "295A",
        "299",
        "Deliberate and malicious acts intended to outrage religious feelings",
        "renumbered",
        (
            "Outraging religious feelings renumbered from IPC Section 295A to BNS Section "
            "299 including electronic means."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "299",
        "100",
        "Culpable homicide",
        "renumbered",
        (
            "Definition of culpable homicide moved to Chapter VI (Offences Affecting the "
            "Human Body) at BNS Section 100."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "300",
        "101",
        "Murder",
        "renumbered",
        (
            "Definition of murder and its five exceptions renumbered from IPC Section 300 "
            "to BNS Section 101."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "302",
        "103(1)",
        "Punishment for murder",
        "consolidated_with_changes",
        (
            "Punishment for murder moved to BNS Section 103(1); Section 103(2) introduces a "
            "distinct sub-section for group/mob lynching murder."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "304",
        "105",
        "Punishment for culpable homicide not amounting to murder",
        "modified_safeguards_or_penalties",
        (
            "Punishment for culpable homicide not amounting to murder moved to BNS Section "
            "105 with minimum 5-year term under the first limb."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "304A",
        "106(1)",
        "Causing death by negligence",
        "modified_safeguards_or_penalties",
        (
            "Causing death by rash or negligent act moved to BNS Section 106(1) with "
            "enhanced 5-year maximum imprisonment (and separate medical practitioner "
            "provision)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "304B",
        "80",
        "Dowry death",
        "renumbered",
        (
            "Dowry death offence moved into dedicated chapter on offences against women and "
            "children at BNS Section 80."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "306",
        "108",
        "Abetment of suicide",
        "renumbered",
        "Abetment of suicide renumbered from IPC Section 306 to BNS Section 108.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "307",
        "109",
        "Attempt to murder",
        "consolidated_with_changes",
        "Attempt to murder restructured into sub-sections of BNS Section 109.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "308",
        "110",
        "Attempt to commit culpable homicide",
        "renumbered",
        "Attempt to commit culpable homicide renumbered from IPC Section 308 to BNS Section 110.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "323",
        "115(2)",
        "Punishment for voluntarily causing hurt",
        "consolidated_with_changes",
        (
            "Voluntarily causing hurt definition (IPC 321) and punishment (IPC 323) "
            "consolidated into BNS Section 115(1)–(2) with enhanced fine."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "324",
        "118(1)",
        "Voluntarily causing hurt by dangerous weapons or means",
        "consolidated_with_changes",
        (
            "Causing hurt by dangerous weapons consolidated with grievous hurt by dangerous "
            "weapons in BNS Section 118(1)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "325",
        "117(2)",
        "Punishment for voluntarily causing grievous hurt",
        "consolidated_with_changes",
        (
            "Punishment for voluntarily causing grievous hurt consolidated into BNS Section "
            "117(2), with additional sub-sections for permanent disability."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "326",
        "118(2)",
        "Voluntarily causing grievous hurt by dangerous weapons or means",
        "consolidated_with_changes",
        "Grievous hurt by dangerous weapons consolidated into BNS Section 118(2).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "341",
        "126(2)",
        "Punishment for wrongful restraint",
        "consolidated_with_changes",
        "Wrongful restraint definition and punishment consolidated into BNS Section 126(1)–(2).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "342",
        "127(2)",
        "Punishment for wrongful confinement",
        "consolidated_with_changes",
        (
            "Wrongful confinement definition and graduated duration punishments "
            "consolidated into BNS Section 127."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "354",
        "74",
        "Assault or criminal force to woman with intent to outrage her modesty",
        "renumbered",
        (
            "Outraging modesty of a woman moved to Chapter V (Offences Against Woman and "
            "Child) at BNS Section 74."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "354A",
        "75",
        "Sexual harassment and punishment for sexual harassment",
        "renumbered",
        "Sexual harassment offence renumbered from IPC Section 354A to BNS Section 75.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "354B",
        "76",
        "Assault or use of criminal force to woman with intent to disrobe",
        "renumbered",
        "Assault with intent to disrobe renumbered from IPC Section 354B to BNS Section 76.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "354C",
        "77",
        "Voyeurism",
        "renumbered",
        "Voyeurism offence renumbered from IPC Section 354C to BNS Section 77.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "354D",
        "78",
        "Stalking",
        "renumbered",
        (
            "Physical and electronic stalking offence renumbered from IPC Section 354D to "
            "BNS Section 78."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "363",
        "137(2)",
        "Punishment for kidnapping",
        "consolidated_with_changes",
        (
            "Kidnapping definitions and punishment consolidated into BNS Section 137, with "
            "punishment in sub-section (2)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "375",
        "63",
        "Rape",
        "modified_safeguards_or_penalties",
        (
            "Definition of rape moved to BNS Section 63; Exception 2 raises marital age "
            "threshold to 18 years in conformity with Independent Thought v. Union of "
            "India."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "376",
        "64",
        "Punishment for rape",
        "consolidated_with_changes",
        (
            "Punishment for rape moved to BNS Section 64 (with age-specific and gang-rape "
            "aggravated offences in Sections 65 and 70)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "378",
        "303(1)",
        "Theft",
        "consolidated_with_changes",
        "Definition of theft consolidated with theft punishment into BNS Section 303(1).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "379",
        "303(2)",
        "Punishment for theft",
        "modified_safeguards_or_penalties",
        (
            "Punishment for theft moved to BNS Section 303(2); adds community service for "
            "first-time theft below Rs. 5,000 upon restoration of property, and enhanced "
            "sentence for repeat conviction."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "383",
        "308(1)",
        "Extortion",
        "consolidated_with_changes",
        (
            "Definition of extortion and graduated extortion offences consolidated into BNS "
            "Section 308."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "384",
        "308(2)",
        "Punishment for extortion",
        "consolidated_with_changes",
        (
            "Punishment for extortion consolidated into BNS Section 308(2) with enhanced "
            "maximum sentence up to 7 years."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "390",
        "309(1)",
        "Robbery",
        "consolidated_with_changes",
        "Robbery definition and punishments consolidated into BNS Section 309(1)–(6).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "392",
        "309(4)",
        "Punishment for robbery",
        "consolidated_with_changes",
        "Punishment for robbery consolidated into BNS Section 309(4).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "395",
        "310(2)",
        "Punishment for dacoity",
        "consolidated_with_changes",
        (
            "Dacoity definition and punishments consolidated into BNS Section 310, with "
            "general dacoity punishment in sub-section (2)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "403",
        "314",
        "Dishonest misappropriation of property",
        "modified_safeguards_or_penalties",
        (
            "Dishonest misappropriation of property moved to BNS Section 314, introducing a "
            "mandatory minimum 6-month sentence."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "405",
        "316(1)",
        "Criminal breach of trust",
        "consolidated_with_changes",
        (
            "Definition of criminal breach of trust consolidated with its aggravated "
            "categories into BNS Section 316(1)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "406",
        "316(2)",
        "Punishment for criminal breach of trust",
        "modified_safeguards_or_penalties",
        (
            "Punishment for criminal breach of trust moved to BNS Section 316(2) with "
            "maximum imprisonment raised from 3 years to 5 years."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "409",
        "316(5)",
        "Criminal breach of trust by public servant, or by banker, merchant or agent",
        "consolidated_with_changes",
        (
            "Fiduciary criminal breach of trust by public servant, banker, merchant, or "
            "agent consolidated into BNS Section 316(5)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "411",
        "317(2)",
        "Dishonestly receiving stolen property",
        "consolidated_with_changes",
        (
            "Stolen property definition and receiving/habitual dealing offences "
            "consolidated into BNS Section 317."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "415",
        "318(1)",
        "Cheating",
        "consolidated_with_changes",
        "Definition of cheating consolidated into BNS Section 318(1).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "417",
        "318(2)",
        "Punishment for cheating",
        "modified_safeguards_or_penalties",
        (
            "Simple cheating punishment moved to BNS Section 318(2) with maximum "
            "imprisonment increased from 1 year to 3 years."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "420",
        "318(4)",
        "Cheating and dishonestly inducing delivery of property",
        "consolidated_with_changes",
        (
            "Cheating dishonestly inducing delivery of property or valuable security moved "
            "from IPC Section 420 to BNS Section 318(4) (retaining up to 7 years "
            "imprisonment and fine)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "425",
        "324(1)",
        "Mischief",
        "consolidated_with_changes",
        "Mischief definition and loss-threshold punishments consolidated into BNS Section 324.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "441",
        "329(1)",
        "Criminal trespass",
        "consolidated_with_changes",
        (
            "Criminal trespass and house-trespass definitions and punishments consolidated "
            "into BNS Section 329."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "463",
        "335",
        "Forgery",
        "renumbered",
        (
            "Definition of making a false document or electronic record (forgery) "
            "renumbered from IPC Section 463 to BNS Section 335."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "465",
        "336(2)",
        "Punishment for forgery",
        "consolidated_with_changes",
        "Punishment for forgery consolidated into BNS Section 336(2).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "467",
        "338",
        "Forgery of valuable security, will, etc.",
        "renumbered",
        "Forgery of valuable security or will renumbered from IPC Section 467 to BNS Section 338.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "468",
        "336(3)",
        "Forgery for purpose of cheating",
        "consolidated_with_changes",
        "Forgery for the purpose of cheating consolidated into BNS Section 336(3).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "471",
        "340(2)",
        "Using as genuine a forged document or electronic record",
        "consolidated_with_changes",
        (
            "Fraudulently or dishonestly using a forged document or electronic record as "
            "genuine consolidated into BNS Section 340(2)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "498A",
        "85",
        "Husband or relative of husband of a woman subjecting her to cruelty",
        "renumbered",
        (
            "Matrimonial cruelty by husband or relative moved to BNS Section 85 (with "
            "definition of cruelty in Section 86)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "499",
        "356(1)",
        "Defamation",
        "consolidated_with_changes",
        "Definition of defamation and its ten exceptions consolidated into BNS Section 356(1).",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "500",
        "356(2)",
        "Punishment for defamation",
        "modified_safeguards_or_penalties",
        (
            "Punishment for defamation moved to BNS Section 356(2), adding community "
            "service as a statutory sentencing option."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "503",
        "351(1)",
        "Criminal intimidation",
        "consolidated_with_changes",
        (
            "Criminal intimidation definition and punishments consolidated into BNS Section "
            "351(1)–(4)."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "506",
        "351(2)",
        "Punishment for criminal intimidation",
        "consolidated_with_changes",
        (
            "Punishment for criminal intimidation consolidated into BNS Section 351(2) (and "
            "aggravated death/grievous-hurt threat in 351(3))."
        ),
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "509",
        "79",
        "Word, gesture or act intended to insult the modesty of a woman",
        "renumbered",
        "Insulting the modesty of a woman renumbered from IPC Section 509 to BNS Section 79.",
    ),
    RawCrosswalkSpec(
        "ipc_bns",
        "511",
        "62",
        "Punishment for attempting to commit offences punishable with imprisonment",
        "renumbered",
        "General attempt provision moved from IPC Section 511 to Chapter IV at BNS Section 62.",
    ),
    # ======================== 2. CrPC (1973) <-> BNSS (2023) ========================
    RawCrosswalkSpec(
        "crpc_bnss",
        "2(d)",
        "2(1)(h)",
        "Definition of complaint",
        "consolidated_with_changes",
        (
            "Alphabetised definitions in BNSS Section 2(1) place 'complaint' in clause (h) "
            "while adding electronic communication definitions."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "41",
        "35",
        "When police may arrest without warrant",
        "consolidated_with_changes",
        (
            "Consolidates CrPC Sections 41 and 41A into BNSS Section 35; Section 35(7) "
            "requires DySP-rank prior permission to arrest infirm persons or persons aged "
            "60+ for offences punishable under 3 years."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "41A",
        "35(3)",
        "Notice of appearance before police officer",
        "consolidated_with_changes",
        (
            "Pre-arrest notice of appearance (Arnesh Kumar safeguard) consolidated into "
            "BNSS Section 35(3)–(6)."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "82",
        "84",
        "Proclamation for person absconding",
        "modified_safeguards_or_penalties",
        (
            "Proclaimed offender proclamation moved to BNSS Section 84, broadening "
            "proclaimed offender status to all offences punishable with 10+ years or "
            "life/death."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "83",
        "85",
        "Attachment of property of person absconding",
        "renumbered",
        "Attachment of absconder's property renumbered from CrPC Section 83 to BNSS Section 85.",
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "91",
        "94",
        "Summons to produce document, electronic communication, or other thing",
        "modified_safeguards_or_penalties",
        (
            "Summons/order to produce documents moved to BNSS Section 94 and expressly "
            "expanded to electronic communications, digital devices, and electronic summon "
            "delivery."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "102",
        "106",
        "Power of police officer to seize certain property",
        "renumbered",
        (
            "Police seizure of suspected stolen or offence-linked property renumbered from "
            "CrPC Section 102 to BNSS Section 106 (note: attachment of proceeds of crime is "
            "separately enacted in BNSS Section 107)."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "125",
        "144",
        "Order for maintenance of wives, children and parents",
        "renumbered",
        (
            "Summary maintenance proceedings renumbered from CrPC Section 125 to BNSS "
            "Section 144 (note: urgent public-order prohibitory orders moved from CrPC 144 "
            "to BNSS 163)."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "144",
        "163",
        "Power to issue order in urgent cases of nuisance or apprehended danger",
        "renumbered",
        (
            "Executive Magistrate urgent prohibitory order power renumbered from CrPC "
            "Section 144 to BNSS Section 163."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "151",
        "170",
        "Arrest to prevent the commission of cognizable offences",
        "renumbered",
        "Preventive arrest by police renumbered from CrPC Section 151 to BNSS Section 170.",
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "154",
        "173",
        "Information in cognizable cases (FIR, Zero FIR, and e-FIR)",
        "modified_safeguards_or_penalties",
        (
            "FIR registration moved to BNSS Section 173; statutorily codifies Zero FIR "
            "irrespective of territorial jurisdiction, electronic FIR (signed within 3 "
            "days), and 14-day preliminary enquiry for offences punishable with 3 to 7 "
            "years."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "156",
        "175",
        "Police officer's power to investigate cognizable case",
        "modified_safeguards_or_penalties",
        (
            "Police investigation power moved to BNSS Section 175 with added safeguards for "
            "complaints against public servants discharging official duties."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "156(3)",
        "175(3)",
        "Magistrate's power to order police investigation",
        "modified_safeguards_or_penalties",
        (
            "Magistrate direction for FIR/investigation moved to BNSS Section 175(3); "
            "codifies Priyanka Srivastava affidavit requirement and consideration of police "
            "officer's submissions before ordering investigation."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "160",
        "179",
        "Police officer's power to require attendance of witnesses",
        "modified_safeguards_or_penalties",
        (
            "Witness attendance notice moved to BNSS Section 179; raises upper age "
            "exemption for home examination from 65 to 60 years and adds acute "
            "illness/disability protections."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "161",
        "180",
        "Examination of witnesses by police",
        "modified_safeguards_or_penalties",
        (
            "Police witness statements moved to BNSS Section 180 permitting audio-video "
            "electronic recording."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "164",
        "183",
        "Recording of confessions and statements by Magistrate",
        "modified_safeguards_or_penalties",
        (
            "Judicial recording of confessions and victim statements moved to BNSS Section "
            "183 with expanded mandatory audio-video/female-Magistrate safeguards."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "167",
        "187",
        (
            "Procedure when investigation cannot be completed in twenty-four hours (remand "
            "and default bail)"
        ),
        "modified_safeguards_or_penalties",
        (
            "Remand and statutory default bail moved to BNSS Section 187; permits up to 15 "
            "days police custody in tranches during the initial 40 days (for 60-day limit) "
            "or 60 days (for 90-day limit)."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "173",
        "193",
        "Report of police officer on completion of investigation (chargesheet)",
        "modified_safeguards_or_penalties",
        (
            "Final police report / chargesheet moved to BNSS Section 193; mandates 90-day "
            "victim progress updates, electronic supply of police report, and 90-day "
            "ceiling for further investigation after cognizance unless extended by Court."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "190",
        "210",
        "Cognizance of offences by Magistrates",
        "modified_safeguards_or_penalties",
        (
            "Magistrate cognizance moved to BNSS Section 210 and expressly includes "
            "electronic complaints and Special Executive Magistrate reports."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "195",
        "215",
        (
            "Prosecution for contempt of lawful authority of public servants and offences "
            "against public justice"
        ),
        "renumbered",
        (
            "Bar on cognizance except on written complaint of public servant or court "
            "renumbered from CrPC Section 195 to BNSS Section 215."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "197",
        "218",
        "Prosecution of Judges and public servants (prior sanction)",
        "modified_safeguards_or_penalties",
        (
            "Prior sanction for prosecution of public servants moved to BNSS Section 218; "
            "introduces a 120-day deemed-sanction timeline if Government fails to decide."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "200",
        "223",
        "Examination of complainant",
        "modified_safeguards_or_penalties",
        (
            "Private complaint cognizance moved to BNSS Section 223; first proviso mandates "
            "giving the proposed accused an opportunity of being heard before taking "
            "cognizance."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "202",
        "225",
        "Postponement of issue of process",
        "renumbered",
        (
            "Magistrate inquiry/investigation before issuing process renumbered from CrPC "
            "Section 202 to BNSS Section 225."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "204",
        "227",
        "Issue of process",
        "modified_safeguards_or_penalties",
        (
            "Issue of summons or warrant moved to BNSS Section 227 and expressly authorises "
            "summons by electronic means."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "205",
        "228",
        "Magistrate may dispense with personal attendance of accused",
        "renumbered",
        "Exemption from personal appearance renumbered from CrPC Section 205 to BNSS Section 228.",
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "227",
        "250",
        "Discharge in Court of Session",
        "modified_safeguards_or_penalties",
        (
            "Sessions trial discharge moved to BNSS Section 250; introduces a 60-day "
            "timeline from committal for the accused to prefer a discharge application."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "228",
        "251",
        "Framing of charge in Court of Session",
        "modified_safeguards_or_penalties",
        (
            "Sessions charge framing moved to BNSS Section 251; mandates framing charges "
            "within 60 days from first hearing on charge and permits audio-video "
            "appearance."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "239",
        "262",
        "When accused shall be discharged in warrant-cases on police report",
        "modified_safeguards_or_penalties",
        (
            "Magistrate warrant-case discharge moved to BNSS Section 262; adds a 60-day "
            "window from supply of copies to apply for discharge."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "245",
        "268",
        (
            "When accused shall be discharged in warrant-cases instituted otherwise than on "
            "police report"
        ),
        "renumbered",
        "Complaint warrant-case discharge renumbered from CrPC Section 245 to BNSS Section 268.",
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "311",
        "348",
        "Power to summon material witness, or examine person present",
        "renumbered",
        (
            "Trial court's power to summon or recall any material witness renumbered from "
            "CrPC Section 311 to BNSS Section 348."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "313",
        "351",
        "Power to examine the accused",
        "modified_safeguards_or_penalties",
        (
            "Examination of accused on incriminating circumstances moved to BNSS Section "
            "351 with electronic signature / remote examination support."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "319",
        "358",
        "Power to proceed against other persons appearing to be guilty of offence",
        "renumbered",
        (
            "Summoning additional accused during inquiry or trial renumbered from CrPC "
            "Section 319 to BNSS Section 358."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "320",
        "359",
        "Compounding of offences",
        "renumbered",
        (
            "Compounding tables (with and without permission of the Court) updated for BNS "
            "sections and renumbered from CrPC Section 320 to BNSS Section 359."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "357A",
        "396",
        "Victim compensation scheme",
        "renumbered",
        (
            "State/District Legal Services Authority victim compensation scheme renumbered "
            "from CrPC Section 357A to BNSS Section 396."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "374",
        "415",
        "Appeals from convictions",
        "renumbered",
        (
            "Statutory appeals against conviction renumbered from CrPC Section 374 to BNSS "
            "Section 415."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "378",
        "419",
        "Appeal in case of acquittal",
        "renumbered",
        "Appeals against acquittal renumbered from CrPC Section 378 to BNSS Section 419.",
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "389",
        "430",
        "Suspension of sentence pending the appeal; release of appellant on bail",
        "renumbered",
        (
            "Appellate suspension of sentence and bail renumbered from CrPC Section 389 to "
            "BNSS Section 430."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "397",
        "438",
        "Calling for records to exercise powers of revision",
        "renumbered",
        (
            "Sessions/High Court revisional jurisdiction renumbered from CrPC Section 397 "
            "to BNSS Section 438 (note: CrPC 438 anticipatory bail moved to BNSS 482)."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "401",
        "442",
        "High Court's powers of revision",
        "renumbered",
        "High Court revisional powers renumbered from CrPC Section 401 to BNSS Section 442.",
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "436",
        "478",
        "In what cases bail to be taken (bailable offences)",
        "renumbered",
        (
            "Right to bail in bailable offences renumbered from CrPC Section 436 to BNSS "
            "Section 478 (undertrial half-term release moved from 436A to BNSS 479)."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "437",
        "480",
        "When bail may be taken in case of non-bailable offence",
        "modified_safeguards_or_penalties",
        (
            "Magistrate regular bail in non-bailable offences moved to BNSS Section 480, "
            "updating proviso eligibility to child, woman, or sick/infirm person."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "438",
        "482",
        "Direction for grant of bail to person apprehending arrest (anticipatory bail)",
        "modified_safeguards_or_penalties",
        (
            "Anticipatory bail moved from CrPC Section 438 to BNSS Section 482 (caution: "
            "CrPC Section 482 inherent High Court powers moved to BNSS Section 528)."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "439",
        "483",
        "Special powers of High Court or Court of Session regarding bail",
        "renumbered",
        (
            "Regular bail powers of Sessions Court and High Court renumbered from CrPC "
            "Section 439 to BNSS Section 483."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "468",
        "514",
        "Bar to taking cognizance after lapse of the period of limitation",
        "modified_safeguards_or_penalties",
        (
            "Limitation bar on cognizance moved to BNSS Section 514; Explanation clarifies "
            "limitation is computed up to the date of filing complaint or recording "
            "information (codifying Sarah Mathew)."
        ),
    ),
    RawCrosswalkSpec(
        "crpc_bnss",
        "482",
        "528",
        "Saving of inherent powers of High Court",
        "renumbered",
        (
            "High Court inherent jurisdiction to prevent abuse of process or secure the "
            "ends of justice renumbered from CrPC Section 482 to BNSS Section 528."
        ),
    ),
    # ======================== 3. IEA (1872) <-> BSA (2023) ========================
    RawCrosswalkSpec(
        "iea_bsa",
        "3",
        "2(1)",
        "Definitions / Interpretation clause (documentary and electronic evidence)",
        "consolidated_with_changes",
        (
            "Core evidence definitions moved to BSA Section 2(1); 'document' in 2(1)(d) and "
            "'evidence' in 2(1)(e) expressly encompass electronic and digital records and "
            "statements given electronically."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "6",
        "4",
        "Relevancy of facts forming part of same transaction (res gestae)",
        "renumbered",
        "Res gestae relevancy rule renumbered from IEA Section 6 to BSA Section 4.",
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "8",
        "6",
        "Motive, preparation and previous or subsequent conduct",
        "renumbered",
        (
            "Relevancy of motive, preparation, and conduct renumbered from IEA Section 8 to "
            "BSA Section 6."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "9",
        "7",
        "Facts necessary to explain or introduce relevant facts (identification)",
        "renumbered",
        (
            "Introductory/explanatory facts and Test Identification Parade foundation "
            "renumbered from IEA Section 9 to BSA Section 7."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "11",
        "9",
        "When facts not otherwise relevant become relevant (plea of alibi)",
        "renumbered",
        (
            "Inconsistent/highly probable facts (alibi) renumbered from IEA Section 11 to "
            "BSA Section 9."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "17",
        "15",
        "Admission defined",
        "renumbered",
        (
            "Definition of admission (oral, documentary, or electronic) renumbered from IEA "
            "Section 17 to BSA Section 15."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "24",
        "22",
        "Confession caused by inducement, threat, coercion or promise",
        "consolidated_with_changes",
        (
            "Involuntary confession exclusion moved to BSA Section 22; adds 'coercion' and "
            "consolidates former IEA Sections 28 and 29 as provisos."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "25",
        "23(1)",
        "Confession to police officer not to be proved",
        "consolidated_with_changes",
        "Bar on proving confessions made to a police officer consolidated into BSA Section 23(1).",
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "26",
        "23(2)",
        "Confession by accused while in custody of police not to be proved",
        "consolidated_with_changes",
        (
            "Custodial confession exclusion (unless in immediate presence of a Magistrate) "
            "consolidated into BSA Section 23(2)."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "27",
        "23(2) Proviso",
        "How much of information received from accused may be proved (discovery statement)",
        "consolidated_with_changes",
        (
            "Discovery-of-fact exception (Pulukuri Kottaya rule) enacted as the Proviso to "
            "BSA Section 23(2)."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "32",
        "26",
        "Statements by persons who cannot be called as witnesses (dying declaration)",
        "renumbered",
        (
            "Dying declarations and statements of unavailable persons renumbered from IEA "
            "Section 32 to BSA Section 26."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "45",
        "39(1)",
        "Opinions of experts",
        "consolidated_with_changes",
        (
            "Expert opinion admissibility consolidated into BSA Section 39(1), with "
            "Examiner of Electronic Evidence opinion in Section 39(2)."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "57",
        "52",
        "Facts of which Court must take judicial notice",
        "modified_safeguards_or_penalties",
        (
            "Judicial notice catalogue moved to BSA Section 52, removing colonial "
            "references and adding international treaties, agreements, and conventions "
            "ratified by India."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "59",
        "54",
        "Proof of facts by oral evidence",
        "renumbered",
        (
            "Oral proof rule (except contents of documents or electronic records) "
            "renumbered from IEA Section 59 to BSA Section 54."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "61",
        "56",
        "Proof of contents of documents",
        "renumbered",
        (
            "Proof of document contents by primary or secondary evidence renumbered from "
            "IEA Section 61 to BSA Section 56."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "62",
        "57",
        "Primary evidence",
        "modified_safeguards_or_penalties",
        (
            "Primary evidence moved to BSA Section 57; Explanations 4–7 classify "
            "electronic/digital records, multi-file storage, proper-custody video "
            "recordings, and multi-space server records as primary evidence."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "63",
        "58",
        "Secondary evidence",
        "modified_safeguards_or_penalties",
        (
            "Secondary evidence moved to BSA Section 58; adds oral admissions, written "
            "admissions, and skilled-examiner evidence of voluminous documents."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "65",
        "60",
        "Cases in which secondary evidence relating to documents may be given",
        "renumbered",
        (
            "Foundational conditions for leading secondary evidence renumbered from IEA "
            "Section 65 to BSA Section 60."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "65A",
        "62",
        "Special provisions as to evidence relating to electronic record",
        "renumbered",
        (
            "Gateway rule that electronic records are provable in accordance with Section "
            "63 renumbered from IEA Section 65A to BSA Section 62."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "65B",
        "63",
        "Admissibility of electronic records (electronic evidence certificate)",
        "modified_safeguards_or_penalties",
        (
            "Electronic record admissibility moved from IEA Section 65B to BSA Section 63; "
            "expands coverage to semiconductor memory and communication devices and "
            "prescribes the Schedule Part A (party/device controller) and Part B (expert) "
            "certificate."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "73",
        "72",
        (
            "Comparison of signature, writing, seal or digital signature with others "
            "admitted or proved"
        ),
        "modified_safeguards_or_penalties",
        (
            "Court comparison of handwriting/signatures moved to BSA Section 72 "
            "(incorporating digital signature verification alongside Section 73)."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "90",
        "92",
        "Presumption as to documents thirty years old",
        "renumbered",
        (
            "Ancient-documents 30-year presumption renumbered from IEA Section 90 to BSA "
            "Section 92 (5-year electronic record presumption in BSA Section 93)."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "91",
        "94",
        "Evidence of terms of contracts, grants and other dispositions reduced to document",
        "renumbered",
        "Best-evidence parol exclusion rule renumbered from IEA Section 91 to BSA Section 94.",
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "92",
        "95",
        "Exclusion of evidence of oral agreement",
        "renumbered",
        (
            "Bar on oral evidence contradicting written contract terms renumbered from IEA "
            "Section 92 to BSA Section 95."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "101",
        "104",
        "Burden of proof",
        "renumbered",
        "Legal burden of proof renumbered from IEA Section 101 to BSA Section 104.",
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "102",
        "105",
        "On whom burden of proof lies",
        "renumbered",
        (
            "Evidentiary onus test ('who would fail if no evidence at all were given') "
            "renumbered from IEA Section 102 to BSA Section 105."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "103",
        "106",
        "Burden of proof as to particular fact",
        "renumbered",
        "Burden of proving a particular fact renumbered from IEA Section 103 to BSA Section 106.",
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "106",
        "109",
        "Burden of proving fact especially within knowledge",
        "renumbered",
        "Special-knowledge burden rule renumbered from IEA Section 106 to BSA Section 109.",
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "113B",
        "118",
        "Presumption as to dowry death",
        "renumbered",
        (
            "Mandatory statutory presumption as to dowry death renumbered from IEA Section "
            "113B to BSA Section 118."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "114",
        "119",
        "Court may presume existence of certain facts",
        "renumbered",
        (
            "Permissive presumptions from common course of natural events and human conduct "
            "renumbered from IEA Section 114 to BSA Section 119."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "114A",
        "120",
        "Presumption as to absence of consent in certain prosecutions for rape",
        "renumbered",
        (
            "Presumption as to absence of consent in aggravated rape prosecutions "
            "renumbered from IEA Section 114A to BSA Section 120."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "133",
        "138",
        "Accomplice",
        "renumbered",
        (
            "Competency of accomplice witness and legality of conviction renumbered from "
            "IEA Section 133 to BSA Section 138."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "145",
        "148",
        "Cross-examination as to previous statements in writing",
        "renumbered",
        (
            "Confrontation and contradiction with prior written statements renumbered from "
            "IEA Section 145 to BSA Section 148."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "154",
        "157",
        "Question by party to his own witness (hostile witness)",
        "renumbered",
        (
            "Cross-examination of own witness with leave of Court renumbered from IEA "
            "Section 154 to BSA Section 157."
        ),
    ),
    RawCrosswalkSpec(
        "iea_bsa",
        "165",
        "168",
        "Judge's power to put questions or order production",
        "renumbered",
        (
            "Trial Judge's plenary power to question witnesses or order document production "
            "renumbered from IEA Section 165 to BSA Section 168."
        ),
    ),
)


# ---------------------------------------------------------------------------
# Pydantic DTOs
# ---------------------------------------------------------------------------


class HydratedCrosswalkProvision(BaseModel):
    statute_id: str
    statute_short_name: str
    statute_long_name: str
    era: Literal["old", "new"]
    section_number: str
    canonical_section: str
    base_section_number: str
    matched_db_section_number: str | None = None
    section_id: str | None = None
    hydrated_from_parent: bool = False
    heading: str | None = None
    section_text: str | None = None
    verification_status: str = "not_catalogued"
    is_verified_text: bool = False
    legal_status: str = "repealed"
    section_url: str | None = None


class CrosswalkWordDiffSummary(BaseModel):
    old_word_count: int
    new_word_count: int
    unchanged_word_count: int
    added_word_count: int
    removed_word_count: int
    similarity_ratio: float
    added_terms_sample: list[str] = Field(default_factory=list)
    removed_terms_sample: list[str] = Field(default_factory=list)
    summary_text: str


class StatuteCrosswalkEntry(BaseModel):
    id: str
    code_pair: CodePairLiteral
    code_pair_label: str
    topic: str
    change_category: ChangeCategoryLiteral
    change_label: str
    change_summary: str
    effective_date: date = CRIMINAL_LAWS_EFFECTIVE_DATE
    old_provision: HydratedCrosswalkProvision
    new_provision: HydratedCrosswalkProvision
    word_diff: CrosswalkWordDiffSummary | None = None


class StatuteCrosswalkListResponse(BaseModel):
    code_pair: CodePairFilterLiteral
    query: str | None = None
    total: int
    limit: int
    offset: int
    effective_date: date = CRIMINAL_LAWS_EFFECTIVE_DATE
    entries: list[StatuteCrosswalkEntry]


class StatuteSectionCrosswalkResponse(BaseModel):
    statute_id: str
    statute_short_name: str
    queried_section_number: str
    normalized_section_number: str
    direction: Literal["old_to_new", "new_to_old", "not_applicable"]
    effective_date: date = CRIMINAL_LAWS_EFFECTIVE_DATE
    mappings: list[StatuteCrosswalkEntry]


# ---------------------------------------------------------------------------
# Normalization & In-Memory Index
# ---------------------------------------------------------------------------


def normalize_crosswalk_section_key(section_number: str) -> str:
    """Normalize section tokens such as ``Section 318(4)`` -> ``318(4)``."""
    cleaned = " ".join((section_number or "").split()).strip()
    if not cleaned:
        return ""
    stripped = _SECTION_PREFIX_RE.sub("", cleaned).strip()
    base_match = _BASE_NUM_RE.match(stripped)
    if not base_match:
        return stripped
    base_upper = base_match.group(1).upper()
    tail = stripped[base_match.end() :]
    if tail.lower().endswith("proviso"):
        prefix_tail = tail[: -len("proviso")].strip()
        return f"{base_upper}{prefix_tail} Proviso".strip()
    return f"{base_upper}{tail}"


def extract_base_section_key(normalized_key: str) -> str:
    """Extract base parent section number: ``'318(4)'`` -> ``'318'``, ``'498A'`` -> ``'498A'``."""
    match = _BASE_NUM_RE.match(normalized_key)
    return match.group(1).upper() if match else normalized_key


def format_canonical_section(normalized_key: str) -> str:
    """Format ``'318(4)'`` -> ``'Section 318(4)'``."""
    if not normalized_key:
        return ""
    if normalized_key.lower().startswith(("section ", "article ")):
        return normalized_key
    return f"Section {normalized_key}"


# Precompute bidirectional indices for O(1) lookups by exact key or base section key.
_BY_EXACT_KEY: dict[tuple[str, str], list[RawCrosswalkSpec]] = {}
_BY_BASE_KEY: dict[tuple[str, str], list[RawCrosswalkSpec]] = {}

for _spec in _RAW_SPECS:
    _old_sid, _new_sid = CODE_PAIR_STATUTES[_spec.code_pair]
    _old_norm = normalize_crosswalk_section_key(_spec.old_section)
    _new_norm = normalize_crosswalk_section_key(_spec.new_section)
    _BY_EXACT_KEY.setdefault((_old_sid, _old_norm.casefold()), []).append(_spec)
    _BY_EXACT_KEY.setdefault((_new_sid, _new_norm.casefold()), []).append(_spec)
    _BY_BASE_KEY.setdefault((_old_sid, extract_base_section_key(_old_norm).casefold()), []).append(
        _spec
    )
    _BY_BASE_KEY.setdefault((_new_sid, extract_base_section_key(_new_norm).casefold()), []).append(
        _spec
    )


def lookup_raw_crosswalk_specs(
    statute_id: str,
    section_number: str,
    *,
    include_base_fallback: bool = True,
) -> list[RawCrosswalkSpec]:
    """Return matching crosswalk specs for ``(statute_id, section_number)``.

    Prefers exact section/sub-section matches (e.g. ``318(4)`` -> only ``IPC 420``)
    and falls back to base-section matches when a parent section is queried
    (e.g. ``Section 318`` -> ``IPC 415``, ``417``, ``420``).
    """
    norm = normalize_crosswalk_section_key(section_number)
    if not statute_id or not norm:
        return []
    exact = _BY_EXACT_KEY.get((statute_id, norm.casefold()), [])
    if exact:
        return list(exact)
    if not include_base_fallback:
        return []
    base = extract_base_section_key(norm)
    return list(_BY_BASE_KEY.get((statute_id, base.casefold()), []))


def get_counterpart_pairs(
    statute_id: str,
    section_number: str,
    *,
    include_base_fallback: bool = True,
) -> list[tuple[str, str]]:
    """Return counterpart ``(counterpart_statute_id, 'Section <num>')`` tuples."""
    specs = lookup_raw_crosswalk_specs(
        statute_id,
        section_number,
        include_base_fallback=include_base_fallback,
    )
    out: list[tuple[str, str]] = []
    for spec in specs:
        old_sid, new_sid = CODE_PAIR_STATUTES[spec.code_pair]
        if statute_id == old_sid:
            pair = (new_sid, format_canonical_section(spec.new_section))
        else:
            pair = (old_sid, format_canonical_section(spec.old_section))
        if pair not in out:
            out.append(pair)
    return out


# ---------------------------------------------------------------------------
# Word-Level Diff Computation & DB Hydration
# ---------------------------------------------------------------------------


def compute_word_diff_summary(old_text: str, new_text: str) -> CrosswalkWordDiffSummary:
    """Compute a deterministic token-level word diff between verified old and new provisions."""
    old_tokens = [tok.lower() for tok in _WORD_TOKEN_RE.findall(old_text)]
    new_tokens = [tok.lower() for tok in _WORD_TOKEN_RE.findall(new_text)]

    matcher = difflib.SequenceMatcher(a=old_tokens, b=new_tokens, autojunk=False)
    unchanged = 0
    added_words: list[str] = []
    removed_words: list[str] = []

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            unchanged += i2 - i1
        elif tag == "insert":
            added_words.extend(new_tokens[j1:j2])
        elif tag == "delete":
            removed_words.extend(old_tokens[i1:i2])
        elif tag == "replace":
            removed_words.extend(old_tokens[i1:i2])
            added_words.extend(new_tokens[j1:j2])

    def _distinct_sample(words: list[str]) -> list[str]:
        seen: set[str] = set()
        sample: list[str] = []
        for word in words:
            if len(word) < 3 or word in _TRIVIAL_DIFF_WORDS or word.isdigit() or word in seen:
                continue
            seen.add(word)
            sample.append(word)
            if len(sample) >= 10:
                break
        return sample

    ratio = round(matcher.ratio(), 4)
    pct = round(ratio * 100)
    added_count = len(added_words)
    removed_count = len(removed_words)
    summary_text = (
        f"{pct}% lexical overlap ({unchanged} words retained, "
        f"+{added_count} added, -{removed_count} removed)"
    )
    return CrosswalkWordDiffSummary(
        old_word_count=len(old_tokens),
        new_word_count=len(new_tokens),
        unchanged_word_count=unchanged,
        added_word_count=added_count,
        removed_word_count=removed_count,
        similarity_ratio=ratio,
        added_terms_sample=_distinct_sample(added_words),
        removed_terms_sample=_distinct_sample(removed_words),
        summary_text=summary_text,
    )


def _candidate_db_section_numbers(section_key: str) -> list[tuple[str, bool]]:
    """Return ``(lower_db_section_number, is_parent_fallback)`` in priority order."""
    norm = normalize_crosswalk_section_key(section_key)
    base = extract_base_section_key(norm)
    candidates: list[tuple[str, bool]] = []
    for candidate, is_parent in (
        (f"section {norm}".lower(), False),
        (norm.lower(), False),
        (f"section {base}".lower(), base.lower() != norm.lower()),
        (base.lower(), base.lower() != norm.lower()),
    ):
        if not any(existing == candidate for existing, _ in candidates):
            candidates.append((candidate, is_parent))
    return candidates


def _batch_load_sections_for_specs(
    session: Session,
    specs: list[RawCrosswalkSpec],
) -> tuple[
    dict[tuple[str, str], StatuteSection],
    dict[tuple[str, str], StatuteSection],
]:
    """Batch-fetch verified selectable rows and fallback catalog rows in at most 2 queries."""
    if not specs:
        return {}, {}

    wanted_by_statute: dict[str, set[str]] = {}
    for spec in specs:
        old_sid, new_sid = CODE_PAIR_STATUTES[spec.code_pair]
        for sid, sec in ((old_sid, spec.old_section), (new_sid, spec.new_section)):
            bucket = wanted_by_statute.setdefault(sid, set())
            for cand_lower, _ in _candidate_db_section_numbers(sec):
                bucket.add(cand_lower)

    clauses = [
        (StatuteSection.statute_id == sid)
        & func.lower(StatuteSection.section_number).in_(sorted(names))
        for sid, names in wanted_by_statute.items()
        if names
    ]
    if not clauses:
        return {}, {}

    predicate = clauses[0] if len(clauses) == 1 else or_(*clauses)

    verified_rows = list(
        session.scalars(
            select(StatuteSection)
            .where(predicate)
            .where(selectable_statute_section_sql())
            .order_by(StatuteSection.ordinal, StatuteSection.id)
        ).all()
    )
    verified_map: dict[tuple[str, str], StatuteSection] = {}
    for row in verified_rows:
        if is_selectable_statute_section(row):
            verified_map.setdefault((row.statute_id, row.section_number.lower()), row)

    catalog_rows = list(
        session.scalars(
            select(StatuteSection)
            .where(predicate)
            .where(StatuteSection.is_active.is_(True))
            .order_by(StatuteSection.ordinal, StatuteSection.id)
        ).all()
    )
    catalog_map: dict[tuple[str, str], StatuteSection] = {}
    for row in catalog_rows:
        catalog_map.setdefault((row.statute_id, row.section_number.lower()), row)

    return verified_map, catalog_map


def _hydrate_provision(
    *,
    statute_id: str,
    section_key: str,
    fallback_heading: str,
    verified_map: dict[tuple[str, str], StatuteSection],
    catalog_map: dict[tuple[str, str], StatuteSection],
) -> HydratedCrosswalkProvision:
    short_name, long_name, _pair, era = STATUTE_META[statute_id]
    default_legal_status = "repealed" if era == "old" else "enacted"
    norm = normalize_crosswalk_section_key(section_key)
    base = extract_base_section_key(norm)
    canonical = format_canonical_section(norm)
    candidates = _candidate_db_section_numbers(norm)

    for cand_lower, is_parent in candidates:
        v_row = verified_map.get((statute_id, cand_lower))
        if v_row is not None:
            return HydratedCrosswalkProvision(
                statute_id=statute_id,
                statute_short_name=short_name,
                statute_long_name=long_name,
                era=era,
                section_number=norm,
                canonical_section=canonical,
                base_section_number=base,
                matched_db_section_number=v_row.section_number,
                section_id=v_row.id,
                hydrated_from_parent=is_parent,
                heading=v_row.section_label or fallback_heading,
                section_text=v_row.section_text,
                verification_status=v_row.verification_status,
                is_verified_text=True,
                legal_status=v_row.legal_status or default_legal_status,
                section_url=normalise_india_code_url(v_row.section_url, statute_id=statute_id),
            )

    for cand_lower, is_parent in candidates:
        c_row = catalog_map.get((statute_id, cand_lower))
        if c_row is not None:
            return HydratedCrosswalkProvision(
                statute_id=statute_id,
                statute_short_name=short_name,
                statute_long_name=long_name,
                era=era,
                section_number=norm,
                canonical_section=canonical,
                base_section_number=base,
                matched_db_section_number=c_row.section_number,
                section_id=c_row.id,
                hydrated_from_parent=is_parent,
                heading=c_row.section_label or fallback_heading,
                section_text=None,
                verification_status=c_row.verification_status or "unverified",
                is_verified_text=False,
                legal_status=c_row.legal_status or default_legal_status,
                section_url=normalise_india_code_url(c_row.section_url, statute_id=statute_id),
            )

    return HydratedCrosswalkProvision(
        statute_id=statute_id,
        statute_short_name=short_name,
        statute_long_name=long_name,
        era=era,
        section_number=norm,
        canonical_section=canonical,
        base_section_number=base,
        matched_db_section_number=None,
        section_id=None,
        hydrated_from_parent=False,
        heading=fallback_heading,
        section_text=None,
        verification_status="not_catalogued",
        is_verified_text=False,
        legal_status=default_legal_status,
        section_url=None,
    )


def hydrate_crosswalk_specs(
    session: Session,
    specs: list[RawCrosswalkSpec],
) -> list[StatuteCrosswalkEntry]:
    """Hydrate a list of ``RawCrosswalkSpec`` rows against ``StatuteSection``."""
    verified_map, catalog_map = _batch_load_sections_for_specs(session, specs)
    entries: list[StatuteCrosswalkEntry] = []
    for spec in specs:
        old_sid, new_sid = CODE_PAIR_STATUTES[spec.code_pair]
        old_prov = _hydrate_provision(
            statute_id=old_sid,
            section_key=spec.old_section,
            fallback_heading=spec.topic,
            verified_map=verified_map,
            catalog_map=catalog_map,
        )
        new_prov = _hydrate_provision(
            statute_id=new_sid,
            section_key=spec.new_section,
            fallback_heading=spec.topic,
            verified_map=verified_map,
            catalog_map=catalog_map,
        )
        word_diff = (
            compute_word_diff_summary(old_prov.section_text, new_prov.section_text)
            if old_prov.section_text and new_prov.section_text
            else None
        )
        entry_id = f"{spec.code_pair}:{old_prov.section_number}:{new_prov.section_number}"
        entries.append(
            StatuteCrosswalkEntry(
                id=entry_id,
                code_pair=spec.code_pair,
                code_pair_label=CODE_PAIR_LABELS[spec.code_pair],
                topic=spec.topic,
                change_category=spec.change_category,
                change_label=CHANGE_CATEGORY_LABELS[spec.change_category],
                change_summary=spec.change_summary,
                effective_date=CRIMINAL_LAWS_EFFECTIVE_DATE,
                old_provision=old_prov,
                new_provision=new_prov,
                word_diff=word_diff,
            )
        )
    return entries


# ---------------------------------------------------------------------------
# Public Service Functions
# ---------------------------------------------------------------------------


def _matches_crosswalk_query(spec: RawCrosswalkSpec, raw_query: str) -> bool:
    cleaned = " ".join(raw_query.split()).strip()
    if not cleaned:
        return True
    q_lower = cleaned.casefold()
    norm_q = normalize_crosswalk_section_key(cleaned).casefold()

    old_sid, new_sid = CODE_PAIR_STATUTES[spec.code_pair]
    old_short, old_long, _, _ = STATUTE_META[old_sid]
    new_short, new_long, _, _ = STATUTE_META[new_sid]
    old_sec = spec.old_section.casefold()
    new_sec = spec.new_section.casefold()
    old_base = extract_base_section_key(spec.old_section).casefold()
    new_base = extract_base_section_key(spec.new_section).casefold()

    if norm_q and norm_q in {old_sec, new_sec, old_base, new_base}:
        return True

    haystack = " ".join(
        (
            old_short,
            old_long,
            new_short,
            new_long,
            f"section {spec.old_section}",
            f"section {spec.new_section}",
            f"{old_short} {spec.old_section}",
            f"{new_short} {spec.new_section}",
            spec.old_section,
            spec.new_section,
            spec.topic,
            CHANGE_CATEGORY_LABELS[spec.change_category],
            spec.change_summary,
        )
    ).casefold()

    if q_lower in haystack:
        return True

    tokens = [
        tok.casefold()
        for tok in re.split(r"[\s,/;-]+", cleaned)
        if tok and tok.casefold() not in {"section", "sec", "sec.", "s", "s.", "u/s", "act", "of"}
    ]
    return bool(tokens) and all(tok in haystack for tok in tokens)


def list_statute_crosswalk(
    session: Session,
    *,
    code_pair: CodePairFilterLiteral = "all",
    q: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> StatuteCrosswalkListResponse:
    """List and search the bidirectional criminal code crosswalk with live DB hydration."""
    safe_limit = max(1, min(limit, 100))
    safe_offset = max(0, offset)
    cleaned_q = " ".join((q or "").split()).strip() or None

    filtered = [
        spec
        for spec in _RAW_SPECS
        if (code_pair == "all" or spec.code_pair == code_pair)
        and (cleaned_q is None or _matches_crosswalk_query(spec, cleaned_q))
    ]

    # Rank exact section matches ahead of substring topic matches when a query is supplied.
    if cleaned_q is not None:
        norm_q = normalize_crosswalk_section_key(cleaned_q).casefold()

        def _rank(spec: RawCrosswalkSpec) -> int:
            old_sec = spec.old_section.casefold()
            new_sec = spec.new_section.casefold()
            if norm_q in {old_sec, new_sec}:
                return 0
            if norm_q in {
                extract_base_section_key(spec.old_section).casefold(),
                extract_base_section_key(spec.new_section).casefold(),
            }:
                return 1
            return 2

        filtered.sort(key=_rank)

    total = len(filtered)
    page_specs = filtered[safe_offset : safe_offset + safe_limit]
    entries = hydrate_crosswalk_specs(session, page_specs)
    return StatuteCrosswalkListResponse(
        code_pair=code_pair,
        query=cleaned_q,
        total=total,
        limit=safe_limit,
        offset=safe_offset,
        effective_date=CRIMINAL_LAWS_EFFECTIVE_DATE,
        entries=entries,
    )


def get_section_crosswalk(
    session: Session,
    *,
    statute_id: str,
    section_number: str,
) -> StatuteSectionCrosswalkResponse:
    """Return all counterpart old/new mappings + hydrated official text for one section."""
    meta = STATUTE_META.get(statute_id)
    if meta is not None:
        short_name, _long_name, _pair, era = meta
        direction: Literal["old_to_new", "new_to_old", "not_applicable"] = (
            "old_to_new" if era == "old" else "new_to_old"
        )
        specs = lookup_raw_crosswalk_specs(
            statute_id,
            section_number,
            include_base_fallback=True,
        )
        entries = hydrate_crosswalk_specs(session, specs)
        return StatuteSectionCrosswalkResponse(
            statute_id=statute_id,
            statute_short_name=short_name,
            queried_section_number=section_number,
            normalized_section_number=normalize_crosswalk_section_key(section_number),
            direction=direction,
            effective_date=CRIMINAL_LAWS_EFFECTIVE_DATE,
            mappings=entries,
        )

    statute = session.scalar(
        select(Statute).where(Statute.id == statute_id, Statute.is_active.is_(True))
    )
    if statute is None:
        raise NotFoundError(f"Statute {statute_id!r} not found.")

    return StatuteSectionCrosswalkResponse(
        statute_id=statute.id,
        statute_short_name=statute.short_name,
        queried_section_number=section_number,
        normalized_section_number=normalize_crosswalk_section_key(section_number),
        direction="not_applicable",
        effective_date=CRIMINAL_LAWS_EFFECTIVE_DATE,
        mappings=[],
    )


def total_curated_crosswalk_entries() -> int:
    """Return the number of curated bidirectional crosswalk entries."""
    return len(_RAW_SPECS)


__all__ = [
    "CHANGE_CATEGORY_LABELS",
    "CODE_PAIR_LABELS",
    "CODE_PAIR_STATUTES",
    "CRIMINAL_LAWS_EFFECTIVE_DATE",
    "ChangeCategoryLiteral",
    "CodePairFilterLiteral",
    "CodePairLiteral",
    "CrosswalkWordDiffSummary",
    "HydratedCrosswalkProvision",
    "RawCrosswalkSpec",
    "STATUTE_META",
    "StatuteCrosswalkEntry",
    "StatuteCrosswalkListResponse",
    "StatuteSectionCrosswalkResponse",
    "compute_word_diff_summary",
    "extract_base_section_key",
    "format_canonical_section",
    "get_counterpart_pairs",
    "get_section_crosswalk",
    "hydrate_crosswalk_specs",
    "list_statute_crosswalk",
    "lookup_raw_crosswalk_specs",
    "normalize_crosswalk_section_key",
    "total_curated_crosswalk_entries",
]
