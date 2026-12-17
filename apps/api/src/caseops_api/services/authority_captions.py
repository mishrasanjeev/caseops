"""Pure caption extraction and display-title hygiene for Indian judgments.

Leaf module with no database, workflow, or ORM dependencies so both
``services/authorities.py`` and ``services/corpus_ingest.py`` can derive
consistent party captions without introducing an import cycle.
"""

from __future__ import annotations

import re

from caseops_api.services.retrieval import (
    has_cid_encoding_artifacts,
    strip_ecourts_portal_urls,
)

_URL_TITLE_RE = re.compile(
    r"https?://|\bwww\.|ecourts\.gov\.in|indiankanoon\.org|\.[a-z]{2,4}/\S*",
    re.IGNORECASE,
)
_DATE_STAMP_TITLE_RE = re.compile(
    r"^\s*(?:(?:DATED|Date\s+of\s+(?:decision|order|judgment|judgement|disposal|pronouncement)"
    r"|Reserved\s+on|Pronounced\s+on|Decided\s+on|Order\s+dated|Judgment\s+dated|Delivered\s+on)"
    r"(?:\s*[:\-–—].*|\s+\d{1,2}[./-]\d{1,2}[./-]\d{2,4}.*)"
    r"|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}"
    r"|(?:January|February|March|April|May|June|July|August|September|October|November|December)"
    r"\s+\d{1,2},?\s+\d{4})\s*$",
    re.IGNORECASE,
)
_PARTY_VS_SEPARATOR_RE = re.compile(
    r"(?:(?<=\s)(?:v\.?|vs\.?|versus|v/s|बनाम|विरुद्ध|विरूद्ध|विरुध्द|वि\.)(?=\s)"
    r"|(?<=\s)-[ \t]{0,3}(?:v\.?|vs\.?|versus)[ \t]{0,3}-(?=\s))",
    re.IGNORECASE,
)
_COURT_FILE_EXT_SUFFIXES = (".odt", ".doc", ".docx", ".pdf", ".rtf")
_COURT_BENCH_BANNER_RE = re.compile(
    r"^\s*(?:\d{0,2}(?:IN\s+THE\s+|BEFORE\s+THE\s+)?(?:MADURAI\s+BENCH\s+OF\s+(?:[A-Z]+\s+)?)?"
    r"(?:HIGH\s*COURT|SUPREME\s+COURT)\b.*"
    r"|(?:Judgment|Judgement|Order)\s*[—–\-]\s*.*"
    r"|Court\s+No\.?\s*[:\-–—]*\s*\d+.*"
    r"|Form\s+No\.?\s*J\s*\(\d+\).*"
    r"|In\s+Chamber"
    r"|:\s*(?:DISMISSED|ALLOWED|REJECTED|DISPOSED(?:\s+OF)?)"
    r"|\d{1,4}[a-z]{2,5}\d{1,8}[a-z0-9\-]{0,24}"
    r"|(?:\d{1,4}\s+)?Sr\.?\d{1,4}[A-Z]{2,5}\d{1,8}(?:\.\d{2,4})?"
    r"|BENCH\s+AT\s+[A-Z\s]+"
    r"|[A-Z]{3,20}\s+BEN\s?CH"
    r"|(?:THE\s+)?HON(?:'|’|`)?(?:BLE|OURABLE)\s+(?:MR\.?|MRS\.?|MS\.?|DR\.?)?\s*"
    r"(?:CHIEF\s+)?JUSTICE\b.*"
    r"|CORAM\s*[:\-].*"
    r"|(?:REPORTABLE|NON[-\s]?REPORTABLE|JUDGMENT|JUDGEMENT|ORDER|ORAL\s+ORDER|"
    r"ORAL\s+JUDGMENT|CORAM|प्रतिवेद्य|अप्रतिवेद्य|गैर[-\s]?प्रतिवेद्य|रिपोर्टेबल|"
    r"मुकदमों\s+का\s+विवरण|निर्णय|आदेश)"
    r"|(?:page\s*)?\d+(?:\s+of\s+\d+)?)\s*$",
    re.IGNORECASE,
)
_TRANSLATION_BANNER_TITLE_RE = re.compile(
    r"(?:मराठी\s*(?:अनुवाद|अिुवाद|भाषांतर)|हिंदी\s*(?:अनुवाद|भाषांतर)|"
    r"इंग्रजी(?:मध्ये|त)?\s*टं|इंग्रजी\s+न[\u200d\u200c]*्यायनिर्णयाच|"
    r"इंजीमे\s*टंक|न्याय(?:निर्णय|लनणणय|लिर्णय)ाच[ाे]\s*मराठी|"
    r"ायिनणयाचे\s*मराठी|स्थानि[क5&]\s*जाषा|translated\s+judgment\s+in|"
    r"^\s*[\[(]\s*(?:19|20|[१२][०-९]{3})\d{0,2}\s*[\]|)]\s*[0-9०-९]+\s*एस\.?\s*सी)",
    re.IGNORECASE,
)
_CITATION_SENTENCE_LEAD_RE = re.compile(
    r"^\s*(?:Supreme\s+Court|High\s+Court|this\s+Court|the\s+Court|as\s+held"
    r"|held|relying\s+on|following|in\s+the\s+case\s+of|see\s+also|see|vide|"
    r"referred\s+to|per|cf\.?|already\s+been\s+concluded|concluded\s+by|"
    r"decided\s+in|laid\s+down\s+in|observed\s+in|CORAM\s*:)\b",
    re.IGNORECASE,
)
_PROSE_CITATION_MID_RE = re.compile(
    r"(?:\.\s+The\s+(?:Supreme|High)\s+Court\s+in\b"
    r"|\.\s+This\s+Court\s+in\b"
    r"|\b(?:concluded\s+by\s+the\s+)?(?:decision|judgment|judgement|ratio|law\s+laid\s+down)\s+in\b"
    r"|,\s*(?:referred|followed|distinguished|relied\s+(?:on|upon)|cited|overruled|approved|explained|supra)\s*\.?\s*$)",
    re.IGNORECASE,
)
_TRUNCATED_CITATION_TITLE_RE = re.compile(
    r"(?:\(\s*(?:19|20)\d{2}\s*\]|\[\s*(?:19|20)\d{2}\s*\)|\[\s*(?:19|20)\d{3}\s+)"
    r"|(?:[\(\[]\s*(?:19|20)\d{2,3}\s*[\)\]]?\s*(?:Supp\.?\s*)?\d*\s*"
    r"(?:S\.?\s*C\.?\s*C\.?|A\.?\s*I\.?\s*R\.?|S\.?\s*C\.?\s*R\.?)\b)",
    re.IGNORECASE,
)
_EMBEDDED_REPORTER_YEAR_RE = re.compile(
    r"(?:[\(\[]\s*(?P<year1>(?:19|20)\d{2})\d?\s*[\)\]]?\s*(?:Supp\.?\s*)?\d*\s*"
    r"(?:S\.?\s*C\.?\s*C\.?|A\.?\s*I\.?\s*R\.?|S\.?\s*C\.?\s*R\.?|Cr\.?\s*L\.?\s*J\.?|SCALE|JT)\b)"
    r"|(?:\bAIR\s+(?P<year2>(?:19|20)\d{2})\s+(?:SC|[A-Z]{2,5})\s+\d+\b)",
    re.IGNORECASE,
)
_PARTY_BOILERPLATE_PHRASE_RE = re.compile(
    r"(?:(?:\([ \t]{0,4}|\b)(?:petitioner|respondent|appellant|applicant|plaintiff|defendant|"
    r"complainant|accused|party)s?"
    r"(?:[ \t]{1,4}no\.?[ \t]{0,3}\d{1,4}"
    r"(?:[ \t]{0,2}(?:to|&|and|,)[ \t]{0,2}\d{1,4}){0,5})?"
    r"[ \t]{1,4}in[-\s]{1,3}person[ \t]{0,4}\)?)"
    r"|(?:(?:\([ \t]{0,4}|\b)party[-\s]{1,3}in[-\s]{1,3}person[ \t]{0,4}\)?)"
    r"|(?:(?:\([ \t]{0,4}|\b)in[ \t]{1,4}person\b[ \t]{0,4}\)?)"
    r"|(?:\bthrough[ \t]{1,4}(?:learned[ \t]{1,4})?"
    r"(?:counsel|advocate|mr\.?|mrs\.?|ms\.?|shri|smt\.?)[^,;()]{0,120})",
    re.IGNORECASE,
)
_BARE_PARTY_ROLE_RE = re.compile(
    r"^\s*(?:\([ \t]{0,3}(?:ori\.?|original)[ \t]+|(?:ori\.?|original)[ \t]+)?"
    r"(?:petitioner|respondent|appellant|applicant|plaintiff|defendant|"
    r"complainant|accused|sole\s+accused|counsel|advocate|others|ors\.?|anr\.?|another|person|"
    r"अपीलार्थी|प्रत्यर्थी(?:गण)?|प्रतिवादी|वादी|याचिकाकर्ता|निर्णय|आदेश)(?:s|\(s\))?"
    r"(?:\s*(?:no\.?\s*\d+(?:\s*(?:to|&|and|,)\s*\d+)*|\(गण\)))?\s*\)?\s*$",
    re.IGNORECASE,
)
_HC_DOCKET_TOKEN_PATTERN = (
    r"(?:Criminal\s+Original\s+Petition(?:\s*\([A-Z]+\))?|Criminal\s+Revision\s+Case|"
    r"Civil\s+Miscellaneous\s+Appeal|Civil\s+Revision\s+Petition|"
    r"Tax\s+Case\s*(?:\((?:Appeal|Revision|A|R)\))?|T\.C\.?\s*\([AR]\)\.?|"
    r"Habeas\s+Corpus\s+Petition|"
    r"Criminal\s+Appeal|Civil\s+Appeal|First\s+Appeal|Second\s+Appeal|"
    r"Writ\s+Petition|Writ\s+Appeal|"
    r"Contempt\s+Petition|Cont\.?\s*P\.?|Criminal\s+Writ\s+Petition|Criminal\s+Revision|"
    r"Civil\s+Revision|Cri\.?\s*(?:Appeal|Appl?n\.?|Revn\.?|Rev\.?)|"
    r"C\.M\.A\.|CMA\.|C\.M\.P\.|CMP\.?|W\.M\.P\.|WMP\.|"
    r"W\.P\.A\.|W\.P\.(?:\([A-Z]+\))?|WP\.?(?:\([A-Z]+\))?|W\.A\.|WA\.|"
    r"CRL\.?\s*(?:APPEAL|A\.|O\.?P\.?(?:\([A-Z]+\))?|R\.C\.|M\.P\.|M\.C\.|REV\.?\s*P\.?|P\.)|"
    r"C\.R\.M\.?\s*\([A-Z]+\)|CRM\s*\([A-Z]+\)|"
    r"C\.R\.A\.|C\.R\.P\.|CRP\.|C\.E\.A\.|C\.A\.|CA\b|C\.P\.|CP\.|F\.?M\.?A\.?|F\.?A\.?S\.?T\.?|"
    r"M\.A\.T\.|R\.S\.A\.|RSA\.|L\.P\.A\.|"
    r"SLP(?:\([A-Z]+\))?|O\.S\.A\.|OSA\.|S\.A\.|SA\.|A\.S\.|AS\.|R\.F\.A\.|RFA\.|"
    r"T\.C\.A\.|TCA\.|H\.C\.P\.|HCP\.|Tr\.C\.M\.P\.|"
    r"M\.A\.C\.M\.A\.|M\.C\.A\.|MCA|M\.P\.|MP\.?|C\.S\.|CS\.|O\.P\.|OP\.)"
    r"\s*(?:No\.?|Nos\.?)?\s*[\d/,\-]+(?:\s*(?:&|and|to)\s*[\d/,\-]+)*"
    r"(?:\s*(?:of|/)\s*(?:19|20)\d{2})?(?:\s*\([A-Z\-/]+\))?"
)
_CAPTION_LEADING_NOISE_RE = re.compile(
    r"^(?:https?://\S+\s+"
    r"|\d{0,2}(?:IN|BEFORE)\s+THE\s+(?:MADURAI\s+BENCH\s+OF\s+(?:[A-Z]+\s+)?)?"
    r"(?:HIGH\s*COURT|SUPREME\s+COURT)"
    r"(?:\s+(?:OF\s+(?:JUDICATURE\s+(?:AT|OF)\s+)?|AT\s+)[A-Z][A-Za-z\s,]{1,45}?)?"
    r"(?:\s+BENCH\s+AT\s+[A-Z][A-Za-z]+)?"
    r"(?:\n|\s{2,}|\.\s+|\s+(?=(?:C\.M\.A\.|CMA\.|W\.P\.|WP\.|W\.M\.P\.|WMP\.|CRL|SLP|"
    r"O\.S\.|OSA\.|S\.A\.|SA\.|R\.F\.A\.|FMA|C\.R\.A\.|Cont\.?P\.?|T\.C\.|Tax\s+Case|"
    r"Habeas\s+Corpus|DATED|DATE|CORAM|BEFORE|Present|Civil|Criminal|First\s+Appeal|"
    r"Second\s+Appeal|Writ|Contempt|\()))"
    r"|DATED?[ \t]{0,4}(?:[:\-–—][ \t]{0,4})?[\d./\-]{1,20}[ \t]{0,4}"
    r"|(?:and|&)\s+(?:" + _HC_DOCKET_TOKEN_PATTERN + r")[,:\-]?\s*"
    r"|(?:" + _HC_DOCKET_TOKEN_PATTERN + r")"
    r"(?:\s*(?:in|&|and)\s+" + _HC_DOCKET_TOKEN_PATTERN + r")?[,:\-]?\s*"
    r"|Between\s*[:\-]?\s*"
    r"|\*+\s*)+",
    re.IGNORECASE,
)
_HC_ROLE_WORD = (
    r"(?:\d+(?:st|nd|rd|th)[ \t]+)?"
    r"(?:Appellant|Respondent|Petitioner|Defendant|Plaintiff|"
    r"Claimant|Complainant|Sole[ \t]+Accused|Accused)(?:s|\(s\))?"
)
_HC_ROLE_CHAIN = (
    _HC_ROLE_WORD
    + r"(?:[ \t]*/[ \t]*"
    + _HC_ROLE_WORD
    + r"){0,3}"
    + r"(?:[ \t]+in[ \t]+(?:(?:all|both)[ \t]+[A-Za-z.]{2,18}"
    + r"|[A-Za-z0-9./()-]{1,40}(?:[ \t]+No\.?[ \t]*\d{1,6}(?:/\d{4})?)?))?"
)
_MADURAI_RANK_TAIL = (
    r"(?:[ \t]+(?:(?:Rank[ \t]+)?Nos?\.?[ \t]*[A-Za-z0-9,&\-]{1,12}"
    r"(?:[ \t]*(?:&|and|to)[ \t]*[A-Za-z0-9]{1,6}){0,4}"
    r"|A?\d{1,3}(?:[ \t]*(?:to|&|and|,)[ \t]*A?\d{1,3}){0,4}"
    r"|\(?RANK[ \t]+NOT[ \t]+KNOWN\)?))?"
)
_CAPTION_TRAILING_NOISE_RE = re.compile(
    r"(?:,[ \t]{0,4}(?:C\.M\.A\.|CMA\.|W\.P\.|WP\.|CRL\.?[ \t]{0,3}[A-Z.]{0,10}|SLP|O\.S\.A\.|"
    r"S\.A\.|SA\.|R\.F\.A\.|C\.R\.P\.|M\.A\.C\.M\.A\.|Civil[ \t]+Appeal|Criminal[ \t]+Appeal)"
    r"[ \t]{0,4}(?:No\.?|Nos\.?)?[ \t]{0,4}[\d/,-]{1,20}(?:[ \t]+of[ \t]+\d{4})?.*$"
    r"|(?:(?:\.{2,}|:|…+)[ \t]{0,4}" + _HC_ROLE_WORD + r".*$)"
    r"|(?:\[[ \t]{0,4}" + _HC_ROLE_WORD + r"[^\]]{0,60}\].*$)"
    r"|(?:\b(?:Appellant|Respondent|Petitioner|Defendant|Plaintiff)/"
    r"(?:Sole[ \t]+)?(?:Accused|Appellant|Respondent|Petitioner|Complainant|"
    r"Defendant|Plaintiff)(?:s|\(s\))?.*$)"
    r"|(?:[-–—]{3,}|\.{3,}|…+).*$"
    r"|(?:(?<=\s)[-–—][ \t]{0,4}(?:Appellant|Respondent|Petitioner|"
    r"Defendant|Plaintiff)s?[ \t]{0,4}$))",
    re.IGNORECASE,
)
_INLINE_CAPTION_RE = re.compile(
    r"(?P<left>[A-Z][A-Za-z0-9.&',()/ -]{2,110}?)[ \t]{1,4}"
    r"(?P<sep>v\.|vs\.?|versus|Vs\.?|-Versus-|-Vs\.?-)[ \t]{1,4}"
    r"(?P<right>[A-Z][A-Za-z0-9.&',()/ -]{2,110}?)"
    r"(?=(?:[ \t]{0,4},[ \t]{0,4}(?:C\.M\.A\.|CMA\.|W\.P\.|CRL\.|SLP|O\.S\.|S\.A\.|SA\.|R\.F\.A\.|"
    r"Civil[ \t]+Appeal|Criminal[ \t]+Appeal)(?:\s|$)|[ \t]{0,4}\.{2,}|[ \t]{0,4}[;\n]|"
    r"(?<!\bCo)(?<!\bPvt)(?<!\bLtd)(?<!\bDr)(?<!\bMr)(?<!\bMrs)(?<!\bMs)"
    r"(?<!\bSmt)(?<!\bSt)(?<!\bNo)(?<!\bOrs)(?<!\bAnr)(?<!\b[A-Z])\.[ \t]{1,4}[A-Z]|$))",
)
_INDIC_INLINE_CAPTION_RE = re.compile(
    r"(?P<left>[\u0900-\u097F][\u0900-\u097F0-9A-Za-z.\s'\"()\-–—,/&]{2,95}?)[ \t]{1,4}"
    r"(?P<sep>विरुद्ध|विरूद्ध|विरुध्द|बनाम)[ \t]{1,4}"
    r"(?P<right>[\u0900-\u097F][\u0900-\u097F0-9A-Za-z.\s'\"()\-–—,/&]{2,95}?)"
    r"(?=[ \t]{0,4}(?:\([ \t]{0,4}(?:दिवाणी|फौजदारी|सिविल|आपराधिक|विशेष|"
    r"अपील|रिट|याचिका|क्र\.|C\.|S\.L\.P\.)|\n|$|\.))",
)
_DOCKET_FALLBACK_RE = re.compile(
    r"(?:Criminal\s+Original\s+Petition(?:\s*\([A-Z]+\))?|Criminal\s+Revision\s+Case|"
    r"Civil\s+Miscellaneous\s+Appeal|Civil\s+Revision\s+Petition|"
    r"Tax\s+Case\s*(?:\((?:Appeal|Revision|A|R)\))?|T\.C\.?\s*\([AR]\)\.?|"
    r"Habeas\s+Corpus\s+Petition|"
    r"Cri\.?\s*(?:Appeal|Appl?n\.?|Revn\.?|Rev\.?)|Cont\.?\s*P\.?|"
    r"C\.M\.A\.|CMA\.|W\.M\.P\.|WMP\.|W\.P\.A\.|W\.P\.\([A-Z]+\)|W\.P\.|"
    r"WP\.?(?:\([A-Z]+\))?|W\.A\.|WA\.|WRIT\s*-\s*[A-Z]|"
    r"CRL\.?\s*(?:APPEAL|M\.C\.|A\.|O\.?P\.?(?:\([A-Z]+\))?|R\.C\.|REV\.?\s*P\.?|P\.)|"
    r"C\.R\.M\.?\s*\([A-Z]+\)|CRM\s*\([A-Z]+\)|"
    r"C\.R\.A\.|C\.E\.A\.|C\.A\.|CA\b|C\.P\.|CP\.|F\.?M\.?A\.?|F\.?A\.?S\.?T\.?|"
    r"CONTEMPT\s+PETITION|CRIMINAL\s+MISC\.?\s+BAIL\s+APPLICATION|"
    r"SLP\([A-Z]+\)|Civil\s+Appeal|Criminal\s+Appeal|First\s+Appeal|Second\s+Appeal|"
    r"Writ\s+Petition|Writ\s+Appeal|Application|"
    r"O\.S\.A\.|OSA\.|S\.A\.|SA\.|A\.S\.|AS\.|R\.F\.A\.|RFA\.|C\.R\.P\.|CRP\.|"
    r"M\.A\.C\.M\.A\.|M\.?C\.?A\.?|F\.?A\.?|ARB\.P\.|A\.)"
    r"\s*(?:No\.?|Nos\.?)?\s*[-:/]?\s*[0-9]+(?:\s*(?:&|and|to|-|,)\s*[0-9]+)*"
    r"(?:\s*(?:of|/|-)\s*(?:(?:19|20)\d{2}|\d{2}))",
    re.IGNORECASE,
)
_SQUASHED_HC_HEADER_SPLIT_RE = re.compile(
    r"(?=(?:\d{0,2}(?:IN|BEFORE)\s+THE\s+(?:MADURAI\s+BENCH\s+OF\s+(?:[A-Z]+\s+)?)?HIGH\s*COURT|"
    r"DATED?[ \t]{0,4}(?:[:\-][ \t]{0,4})?\d|CORAM\b|THE\s+HONOURABLE\b|"
    r"THE\s+HON['’`]BLE\b|PRAYER\s*:|J\s+U\s+D\s+G\s+M\s+E\s+N\s+T|JUDGMENT\b|O\s+R\s+D\s+E\s+R|"
    r"Tax\s+Case\s*(?:\((?:Appeal|Revision|A|R)\))?\s*Nos?\.?|T\.C\.?\s*\([AR]\)\.?|"
    r"Habeas\s+Corpus\s+Petition\s*No\.?|"
    r"Criminal\s+Appeal\s+(?:filed|preferred)\b|Criminal\s+appeals\s+preferred\b|"
    r"Criminal\s+Original\s+Petition\s*(?:\([A-Z]+\)\s*)?(?:No|filed)\b|"
    r"Criminal\s+Revision\s+Case\s+(?:No|filed)\b|"
    r"Civil\s+Miscellaneous\s+Appeal\s+(?:No|filed)\b|Writ\s+Petition\s+(?:No|filed)\b|"
    r"Appeal\s+(?:filed|under)\b|Petition\s+(?:filed|for)\b|Second\s+Appeal\s+No\.?|"
    r"C\.M\.A\.|CMA\.|C\.M\.P\.|CMP\.|W\.M\.P\.|WMP\.|W\.P\.|WP\.|W\.A\.|WA\.|C\.R\.P\.|CRP\.|"
    r"O\.S\.A\.|OSA\.|S\.A\.|SA\.|A\.S\.|AS\.|R\.F\.A\.|RFA\.|T\.C\.A\.|TCA\.|"
    r"H\.C\.P\.|HCP\.|Cont\.?P\.?|M\.P\.\s*No\.?|MP\.?\s*NO\.?|"
    r"Criminal\s+Appeal\s+No|CRL\.?\s*(?:APPEAL|A\.|R\.C\.|O\.?P\.?)|Contempt\s+Petition\s+No))",
    re.IGNORECASE,
)
_SQUASHED_HC_VERSUS_RE = re.compile(
    r"(?:(?:(?:\.{2,}|…|:)[ \t]*"
    + _HC_ROLE_CHAIN
    + _MADURAI_RANK_TAIL
    + r")"
    r"|(?:(?:Appellant|Petitioner|Plaintiff|Claimant)(?:s|\(s\))?/"
    r"(?:Sole[ \t]+)?(?:Accused|Petitioner|Appellant)(?:s|\(s\))?"
    + _MADURAI_RANK_TAIL
    + r")"
    r"|\)|\]|(?<=[a-z]))[ \t]*(?:(?:\.{2,}|…|\.)[ \t]*)?(?:-[ \t]*)?"
    r"(?:Versus|Vs\.?)(?:[ \t]*-)?(?:[ \t]*(?:\.{2,}|…))?[ \t]*(?=[A-Z0-9])",
    re.IGNORECASE,
)
_HC_PARTY_REPRESENTATIVE_TAIL_RE = re.compile(
    r"(?:,\s*(?:rep(?:resented)?\.?\s+by\b|through\s+its\b|S/o\.?|D/o\.?|W/o\.?|"
    r"Age\s*[:\-–—]|Occ(?:u|upation)?\s*[:\-–—]|R/o\.?|residing\s+at\b|having\s+(?:its|their)\b|"
    r"No\.\s*\d|I+\s+Floor\b|Pallavan\s+Salai\b|Peroprietor\b|Proprietor\b|"
    r"Pondicherry\b|Chennai\b|Coimbatore\b|Madurai\b|Salem\b).*$"
    r"|(?:\b(?:rep(?:resented)?\.?\s+by|by\s*:?\s*(?:The\s+)?Inspector\s+of\s+Police|"
    r"by\s+Inspector\s+of\s+Police|S/o\.?|D/o\.?|W/o\.?|Son\s+of\b|Daughter\s+of\b|Wife\s+of\b|"
    r"Age\s*[:\-–—]|Occ(?:u|upation)?\s*[:\-–—]|R/o\.?|residing\s+at\b|"
    r"through\s+Chief\s+Secretary\b|The\s+Inspector\s+of\s+Police\b)|rep\.\s*by\b).*$"
    r"|\(cause\s+title\s+accepted.*$"
    r"|\(C-\d+\).*$"
    r"|\.{2,}.*$|….*$)",
    re.IGNORECASE,
)
_BAIL_SLIP_PREFIX_RE = re.compile(
    r"^\s*B\s*A\s*I\s*L\s+S\s*L\s*I\s*P\b.*?"
    r"(?=(?:IN|BEFORE)\s+THE\s+(?:MADURAI\s+BENCH\s+OF\s+(?:[A-Z]+\s+)?)?HIGH\s*COURT)",
    re.IGNORECASE | re.DOTALL,
)
_PARTY_ADDRESS_OR_META_LINE_RE = re.compile(
    r"^\s*(?:Age\s*[:\-–—\d]|Occ(?:u|upation)?\s*[:\-–—]|(?:All\s+)?R/o\.?|Residing\s+at\b|"
    r"Taluka\s*[:\-–—\s]|Tq\.?\s*[:\-–—\s]|Dist(?:rict)?\.?\s*[:\-–—\s]|Central\s+Prison|"
    r"Serial\s+No\s*:|Membership\s+No\s*:|Pin\s*:|Share\s*:|\(Sl\.?No\.|\(Copy\s+to\s+be\s+served|"
    r"(?:Aurangabad|Ahmednagar|Nagpur|Mumbai|Pune|Nashik|Thane|Kolhapur|Latur|"
    r"Solapur|Jalna|Beed|Nanded|Parbhani|Osmanabad)\s*[.,]?\s*$|"
    r"Through\s+|Rep(?:resented)?\.?\s+by\b|Advocate\b|\(BY\s+|"
    r"\d+[.)]\s*$|[\d\s.\-–—…]+$|PETITIONER|RESPONDENTS?|APPELLANTS?|APPLICANTS?|"
    r"OPPOSITE\s+PART(?:Y|IES)|IN\s+THE\s+HIGH\s*COURT|BEFORE\s+THE\s+MADURAI\s+BENCH|"
    r"BENCH\s+AT\b|DATED\b|BEFORE\b|CORAM\b|Present\s*:|निर्णय|आदेश|अपीलार्थी|प्रत्यर्थी(?:गण)?|"
    r"जरिए\s+प्रोपराइटर|……+|\.{3,}|-{3,})",
    re.IGNORECASE,
)
_ALLAHABAD_LEFT_PARTY_RE = re.compile(
    r"(?:^|\n|\s)(?<!For\s)(?<!for\s)"
    r"(?:Petitioner|Applicant|Appellant|Revisionist|Informant|Plaintiff)\s*:-\s*"
    r"(?P<left>[^\n]{2,140}?)(?=\s+(?:Respondent|Opposite\s+Part(?:y|ies)|Defendant)\s*:-|\n|$)",
    re.IGNORECASE,
)
_ALLAHABAD_RIGHT_PARTY_RE = re.compile(
    r"(?:^|\n|\s)(?<!For\s)(?<!for\s)(?:Respondent|Opposite\s+Part(?:y|ies)|Defendant)\s*:-\s*"
    r"(?P<right>[^\n]{2,140}?)(?=\s+(?:Counsel\s+for|Hon['’]ble|Advocate\s+for|Date\s*:)|\n|$)",
    re.IGNORECASE,
)
_CALCUTTA_IN_RE_RE = re.compile(
    r"(?:^|\n)[ \t]*(?:In[ \t]+the[ \t]+matter[ \t]+of|In[ \t]+Re)"
    r"[ \t]*[:\-–—.]+[ \t]*(?P<party>[^\n]{3,160})",
    re.IGNORECASE,
)
_CALCUTTA_IN_RE_SKIP_RE = re.compile(
    r"^(?:an?\s+)?(?:application|appeal|petition|bail|anticipatory\s+bail|criminal|writ|matter|reference|civil)\b",
    re.IGNORECASE,
)
_BOMBAY_AGE_META_RE = re.compile(r"^\s*Age\s*[:\-–—]?\s*\d+", re.IGNORECASE)
_ABBR_TRAILING_DOT_RE = re.compile(
    r"(?:[A-Z]\.|Ltd\.|Pvt\.|Ors\.|Anr\.|Co\.|Corp\.|Inc\.|St\.|Dr\.|Smt\.)$"
)


def _strip_party_trailing_punct(text: str) -> str:
    """Strip trailing punctuation while preserving abbreviation dots (Ltd., U.P., Ors.)."""
    cleaned = text.strip(" ,;:-…")
    if cleaned.endswith(".") and not _ABBR_TRAILING_DOT_RE.search(cleaned):
        cleaned = cleaned.rstrip(".").strip(" ,;:-…")
    return cleaned


def _clean_hc_party_segment(raw: str) -> str:
    """Clean one High Court party segment into a readable party name."""
    text = " ".join((raw or "").split()).strip()
    if not text:
        return ""
    text = _CAPTION_LEADING_NOISE_RE.sub("", text).strip(" ,;:-*")
    text = text.lstrip(".").strip()
    # Strip stacked docket/MP lines glued before the first party name.
    for _ in range(4):
        updated = re.sub(
            r"^(?:and\s+|with\s+|in\s+|&\s*)?(?:" + _HC_DOCKET_TOKEN_PATTERN + r")\s*",
            "",
            text,
            flags=re.IGNORECASE,
        ).strip(" ,;:-*")
        updated = updated.lstrip(".").strip()
        if updated == text:
            break
        text = updated
    # Strip leading Madurai Bench "(**)" markers, "(O.A. No. ...)" prefixes, and MP-list fragments.
    text = re.sub(r"^\(\*\*+\)\s*", "", text).strip()
    text = re.sub(
        r"^\(\s*O\.?A\.?\s*(?:No\.?|Nos\.?)?\s*[\d/,\-]+(?:\s*(?:of|/)\s*(?:19|20)\d{2})?\s*\)\s*",
        "",
        text,
        flags=re.IGNORECASE,
    ).strip()
    text = re.sub(
        r"^(?:\d+(?:\s*(?:&|,|and|to)\s*\d+)*\s+of\s+(?:19|20)\d{2})\s*",
        "",
        text,
        flags=re.IGNORECASE,
    ).strip(" ,;:-*")
    text = re.sub(r"\(cause\s+title\s+accepted.*$", "", text, flags=re.IGNORECASE).strip()
    # If numbered multiple parties are glued ("1. L.Pushpalingam2. L.Pushpa3. L.Radha",
    # "1.Sivalingam2.Raji", or Madurai "1 MAYILAMMAL 2 SARASWATHI"), keep lead party + "& Ors.".
    numbered_multi = re.match(
        r"^1\.\s*([A-Za-z][A-Za-z.\s'@&(),/\-]{1,100}?)(?=\s*2\.\s*[A-Za-z])",
        text,
    ) or re.match(
        r"^1\s+([A-Z][A-Za-z.\s'@&(),/\-]{1,70}?)(?=\s+2\s+[A-Z])",
        text,
    )
    has_multiple_numbered = False
    if numbered_multi:
        text = numbered_multi.group(1).strip()
        has_multiple_numbered = True
    else:
        text = re.sub(r"^\d+\.\s*", "", text).strip()

    # Insert space in squashed CamelCase / punctuation joins BEFORE representative-tail stripping
    # so glued forms like "R.PavananS/o Ramanathan" cleanly split into "R. Pavanan S/o Ramanathan".
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    text = re.sub(r",(?=[A-Za-z])", ", ", text)
    text = re.sub(r"(?<=[A-Z])\.(?=[A-Z][a-z])", ". ", text)
    text = re.sub(r"(?<=M/s)\.(?=[A-Z])", ". ", text, flags=re.IGNORECASE)
    text = _strip_party_trailing_punct(_HC_PARTY_REPRESENTATIVE_TAIL_RE.sub("", text))
    text = _strip_party_trailing_punct(_CAPTION_TRAILING_NOISE_RE.sub("", text))
    # Remove glued trailing role words without dots (e.g. "Samundeeswaran @ Samu Appellant").
    text = _strip_party_trailing_punct(
        re.sub(
            r"(?:\s+|(?<=[a-z]))(?:Appellant|Petitioner|Respondent|Defendant|Plaintiff|Accused)(?:s|\(s\))?(?:/.*)?$",
            "",
            text,
        )
    )
    text = _strip_party_trailing_punct(" ".join(text.split()))
    # Normalize "State rep. by..." / "State by..." / "THE STATEREP" / "THE INSPECTOR..." -> "State".
    if re.match(
        r"^(?:The\s+)?State(?:\s*[,:]|rep\b|\s+(?:rep|re|by|through|the\s+inspector)\b|$)",
        text,
        re.IGNORECASE,
    ):
        if not re.match(r"^(?:The\s+)?State\s+of\s+[A-Z]", text, re.IGNORECASE):
            text = "State"
    # Drop trailing city/district fragment after a corporate suffix like "Limited, Chennai".
    text = re.sub(
        r"(\b(?:Limited|Ltd\.?|Corporation|Corp\.?))\s*,\s*.*$",
        r"\1",
        text,
        flags=re.IGNORECASE,
    )
    # Trim trailing "Petition filed under..." / "Criminal Appeal filed..." / "Appeal against..."
    text = re.sub(
        r"\s+(?:Petition|Criminal\s+Appeal|Civil\s+Appeal|Second\s+Appeal|Writ\s+Petition|"
        r"Appeal\s+(?:filed|against|under)|Prayer\s*:|S\.A\.No\.|C\.M\.A\.|For\s+Appellant)\b.*$",
        "",
        text,
        flags=re.IGNORECASE,
    )
    text = _strip_party_trailing_punct(text)
    if (
        has_multiple_numbered
        and text
        and not re.search(r"(?:&\s*Ors\.?|and\s+Others?)$", text, re.IGNORECASE)
    ):
        text = f"{text} & Ors."
    return text


def _extract_squashed_hc_caption(opening_text: str) -> str | None:
    """Extract 'Party A v. Party B' from squashed High Court PDF headers (e.g., Madras HC)."""
    sample = strip_ecourts_portal_urls(opening_text[:4500])
    if not sample:
        return None
    # Strip Madras HC Bail Slip preambles so the actual judgment header is parsed first.
    sample = _BAIL_SLIP_PREFIX_RE.sub("", sample)
    # Split glued "Appellant/RespondentVersusPartyB", "..Appellant ..vs..State",
    # "Petitionervs.Vanmathi", "Appellant-vs-1.Janagiraman", "PETITIONER/ACCUSED NO.2 Vs.THE STATE".
    normalized = _SQUASHED_HC_VERSUS_RE.sub("\nVersus\n", sample)
    normalized = re.sub(
        r"((?:\.{2,}|…|:)[ \t]*"
        + _HC_ROLE_CHAIN
        + _MADURAI_RANK_TAIL
        + r")[ \t]*(?:(?:\.{2,}|…|\.)[ \t]*)?(?:-[ \t]*)?"
        r"(?:Versus|Vs\.?|V\.)(?:[ \t]*-)?(?:[ \t]*(?:\.{2,}|…))?[ \t]*",
        r"\1\nVersus\n",
        normalized,
        flags=re.IGNORECASE,
    )
    # Split right after any HC docket number glued directly to the appellant/petitioner name.
    normalized = re.sub(
        r"(" + _HC_DOCKET_TOKEN_PATTERN + r")[ \t]*(?:(?:and|&)[ \t]*)?(?=[A-Z0-9(])",
        r"\1\n",
        normalized,
        flags=re.IGNORECASE,
    )
    normalized = _SQUASHED_HC_HEADER_SPLIT_RE.sub("\n", normalized)
    lines = [line.strip() for line in normalized.splitlines() if line.strip()]
    for idx, line in enumerate(lines[:70]):
        if re.fullmatch(
            r"(?:(?:\.{2,}|…)\s*|-\s*)?(?:v\.?|vs\.?|versus|v/s)(?:\s*(?:\.{2,}|…)|\s*-)?",
            line,
            re.IGNORECASE,
        ):
            if idx == 0 or idx + 1 >= len(lines):
                continue
            # Walk back over bare role/cause-title/MP lines to find the appellant/petitioner.
            left_idx = idx - 1
            while left_idx > 0:
                probe = _CAPTION_TRAILING_NOISE_RE.sub("", lines[left_idx]).strip(" .:-…")
                if (
                    not probe
                    or _BARE_PARTY_ROLE_RE.match(probe)
                    or _PARTY_ADDRESS_OR_META_LINE_RE.match(probe)
                    or re.match(
                        r"^\(cause\s+title\b|^order\s+of\s+Court\b|^made\s+in\b|"
                        r"^\(Second\s+Appellant\b|^M\.P\.|^MP\.|^\d+\s+to\s+\d+\s+of\s+\d{4}",
                        probe,
                        re.IGNORECASE,
                    )
                ):
                    left_idx -= 1
                else:
                    break
            # Walk forward over bare numbering/blank lines for respondent.
            right_idx = idx + 1
            while right_idx < len(lines) - 1 and re.fullmatch(r"\d+\.?", lines[right_idx]):
                right_idx += 1
            left_raw = lines[left_idx]
            right_raw = lines[right_idx]
            left = _clean_hc_party_segment(left_raw)
            right = _clean_hc_party_segment(right_raw)
            if (
                len(left) >= 3
                and len(right) >= 3
                and not _URL_TITLE_RE.search(left)
                and not _URL_TITLE_RE.search(right)
                and not _COURT_BENCH_BANNER_RE.match(left)
                and not _COURT_BENCH_BANNER_RE.match(right)
                and not has_cid_encoding_artifacts(left)
                and not has_cid_encoding_artifacts(right)
            ):
                candidate = f"{left} v. {right}"[:200].strip()
                if not is_broken_or_nondescriptive_title(candidate):
                    return candidate
    return None


def _looks_like_citation_sentence_title(title: str | None) -> bool:
    """True when ``title`` looks like a body precedent citation rather than a cause title."""
    stripped = (title or "").strip()
    if not stripped:
        return False
    if stripped[0].islower() and stripped[0].isascii():
        return True
    if stripped.endswith(",") and _PARTY_VS_SEPARATOR_RE.search(stripped):
        return True
    if _CITATION_SENTENCE_LEAD_RE.search(stripped):
        return True
    if _PROSE_CITATION_MID_RE.search(stripped):
        return True
    if _TRUNCATED_CITATION_TITLE_RE.search(stripped):
        return True
    if _PARTY_VS_SEPARATOR_RE.search(stripped) and _EMBEDDED_REPORTER_YEAR_RE.search(stripped):
        return True
    if re.match(r"^in\s+(?!re\b|the\s+matter\b)[A-Z]", stripped, re.IGNORECASE) and (
        _PARTY_VS_SEPARATOR_RE.search(stripped) or _EMBEDDED_REPORTER_YEAR_RE.search(stripped)
    ):
        return True
    return False


def is_broken_or_nondescriptive_title(title: str | None) -> bool:
    """True when a stored title is a URL, date, bench/translation banner, citation, or blank."""
    stripped = " ".join((title or "").split()).strip()
    if len(stripped) < 5:
        return True
    if stripped.lower().endswith(_COURT_FILE_EXT_SUFFIXES):
        return True
    if _URL_TITLE_RE.search(stripped):
        return True
    if _DATE_STAMP_TITLE_RE.match(stripped):
        return True
    if _TRANSLATION_BANNER_TITLE_RE.search(stripped):
        return True
    if _looks_like_citation_sentence_title(stripped):
        return True
    if not _PARTY_VS_SEPARATOR_RE.search(stripped) and _COURT_BENCH_BANNER_RE.match(stripped):
        return True
    return False


def _clean_multiline_party_name(raw: str) -> str:
    """Clean one multi-line cause-title party name while preserving Indic scripts."""
    text = " ".join((raw or "").split()).strip()
    if not text:
        return ""
    text = _CAPTION_LEADING_NOISE_RE.sub("", text).strip(" ,;:-")
    text = re.sub(r"^\d+\.\s*", "", text).strip()
    text = re.sub(r"(?<=[A-Z])\.(?=[A-Z][a-z])", ". ", text)
    text = _HC_PARTY_REPRESENTATIVE_TAIL_RE.sub("", text).strip(" ,;:-")
    text = _CAPTION_TRAILING_NOISE_RE.sub("", text).strip(" ,;:-")
    text = re.sub(r"\s*,\s*$", "", text).strip(" ,;:-")
    text = _strip_party_trailing_punct(text)
    if re.match(
        r"^(?:The\s+)?State(?:\s*[,:]|\s+(?:rep|by|through|the\s+inspector)\b|$)",
        text,
        re.IGNORECASE,
    ):
        if not re.match(r"^(?:The\s+)?State\s+of\s+[A-Z]", text, re.IGNORECASE):
            text = "State"
    return _strip_party_trailing_punct(text)


def _extract_between_and_caption(lines: list[str]) -> str | None:
    """Extract 'Party A v. Party B' from Karnataka/Kerala/Bombay 'BETWEEN: ... AND ...' headers."""
    between_idx: int | None = None
    and_idx: int | None = None
    for idx, line in enumerate(lines[:400]):
        if between_idx is None and re.fullmatch(r"BETWEEN\s*:?", line, re.IGNORECASE):
            between_idx = idx
            continue
        if between_idx is not None and (
            re.fullmatch(r"AND\s*[:\-–—]*", line) or re.fullmatch(r"And\s*[:\-–—]+", line)
        ):
            and_idx = idx
            break
    if between_idx is None or and_idx is None or and_idx <= between_idx + 1:
        return None

    left_candidates = lines[between_idx + 1 : and_idx]
    right_candidates = lines[and_idx + 1 : min(len(lines), and_idx + 24)]

    def _first_party(block: list[str]) -> tuple[str, bool]:
        numbered = sum(1 for item in block if re.match(r"^\d+\.?\s*", item))
        for item in block:
            if (
                re.fullmatch(r"\d+\.?", item)
                or _PARTY_ADDRESS_OR_META_LINE_RE.match(item)
                or _BARE_PARTY_ROLE_RE.match(item)
            ):
                continue
            cleaned = _clean_multiline_party_name(item)
            if (
                len(cleaned) >= 3
                and not (cleaned[0].islower() and cleaned[0].isascii())
                and not _COURT_BENCH_BANNER_RE.match(cleaned)
                and not re.match(
                    r"^(?:connected\s+matters|order\s+dated)\b",
                    cleaned,
                    re.IGNORECASE,
                )
            ):
                return cleaned, numbered >= 2
        return "", False

    left, left_multi = _first_party(left_candidates)
    right, right_multi = _first_party(right_candidates)
    if not left or not right:
        return None
    if left_multi and not re.search(r"(?:&\s*Ors\.?|and\s+Others?)$", left, re.IGNORECASE):
        left = f"{left} & Ors."
    if right_multi and not re.search(r"(?:&\s*Ors\.?|and\s+Others?)$", right, re.IGNORECASE):
        right = f"{right} & Ors."
    candidate = f"{left} v. {right}"[:200].strip()
    return None if is_broken_or_nondescriptive_title(candidate) else candidate


def _extract_case_caption_from_text(opening_text: str | None) -> str | None:
    """Best-effort extraction of ``Party A v. Party B`` from opening judgment text."""
    if not opening_text:
        return None
    # Karnataka multi-petitioner BETWEEN...AND headers can list 20-60 petitioners before AND.
    window_limit = 16000 if re.search(r"\bBETWEEN\b", opening_text[:1500], re.IGNORECASE) else 4500
    sample = strip_ecourts_portal_urls(opening_text[:window_limit])
    sample_no_bail = _BAIL_SLIP_PREFIX_RE.sub("", sample)

    # 0. Allahabad HC structured key-value headers:
    # "Petitioner :- Smt. Kamini Pachauri And Another" / "Respondent :- State Of U.P. And 2 Others"
    # "Applicant :- Naeem" / "Opposite Party :- State of U.P."
    head_for_kv = sample_no_bail[:1200]
    kv_left_m = _ALLAHABAD_LEFT_PARTY_RE.search(head_for_kv)
    kv_right_m = _ALLAHABAD_RIGHT_PARTY_RE.search(head_for_kv)
    if kv_left_m and kv_right_m and kv_right_m.start() > kv_left_m.start():
        left = _clean_multiline_party_name(kv_left_m.group("left"))
        right = _clean_multiline_party_name(kv_right_m.group("right"))
        if (
            len(left) >= 3
            and len(right) >= 3
            and not _URL_TITLE_RE.search(left)
            and not _URL_TITLE_RE.search(right)
            and not has_cid_encoding_artifacts(left)
            and not has_cid_encoding_artifacts(right)
        ):
            candidate = f"{left} v. {right}"[:200].strip()
            if not is_broken_or_nondescriptive_title(candidate):
                return candidate

    # 1. Multi-line Indian court cause title ("<Appellant>\nVs.\n<Respondent>",
    # Calcutta "-Versus-"/"-Vs-", Bombay multi-line with address/numbers, or Marathi/Hindi).
    lines = [line.strip() for line in sample_no_bail.splitlines() if line.strip()]
    for idx, line in enumerate(lines[:60]):
        if re.fullmatch(
            r"(?:-\s*)?(?:v\.?|vs\.?|versus|versis|v/s|बनाम|विरुद्ध|विरूद्ध|विरुध्द)(?:\s*-)?",
            line,
            re.IGNORECASE,
        ):
            if idx > 0 and idx + 1 < len(lines):
                # Bombay HC Aurangabad Bench places "Age: ... Occu: ... R/o ... District ..."
                # across 2-8 lines between the party name and "Versus". If an Age line sits
                # above Versus (after the court/docket banner), jump directly above the first
                # Age line in that block so we pick the lead party instead of an address line.
                left_idx = idx - 1
                first_age_idx: int | None = None
                for probe_i in range(idx - 1, max(-1, idx - 16), -1):
                    if _COURT_BENCH_BANNER_RE.match(lines[probe_i]) or _DOCKET_FALLBACK_RE.match(
                        lines[probe_i]
                    ):
                        break
                    if _BOMBAY_AGE_META_RE.match(lines[probe_i]):
                        first_age_idx = probe_i
                if first_age_idx is not None and first_age_idx > 0:
                    left_idx = first_age_idx - 1
                while left_idx > 0:
                    probe = _CAPTION_TRAILING_NOISE_RE.sub("", lines[left_idx]).strip(" .:-…")
                    if (
                        not probe
                        or _BARE_PARTY_ROLE_RE.match(probe)
                        or _PARTY_ADDRESS_OR_META_LINE_RE.match(lines[left_idx])
                        or _TRANSLATION_BANNER_TITLE_RE.search(lines[left_idx])
                        or _DOCKET_FALLBACK_RE.match(probe)
                        or re.match(r"^(?:M\.P\.|MP\.|W\.M\.P\.)", probe, re.IGNORECASE)
                    ):
                        left_idx -= 1
                    else:
                        break
                right_idx = idx + 1
                while right_idx < len(lines) - 1 and (
                    re.fullmatch(r"\d+[.)]?", lines[right_idx])
                    or _BARE_PARTY_ROLE_RE.match(lines[right_idx])
                    or _PARTY_ADDRESS_OR_META_LINE_RE.match(lines[right_idx])
                ):
                    right_idx += 1
                left_raw = lines[left_idx]
                right_raw = lines[right_idx]
                if _TRANSLATION_BANNER_TITLE_RE.search(left_raw):
                    continue
                left = _clean_multiline_party_name(left_raw)
                right = _clean_multiline_party_name(right_raw)
                if (
                    right_idx + 1 < len(lines)
                    and len(right) <= 60
                    and re.match(
                        r"^(?:कंपनी\s+लिमिटेड|लिमिटेड|Company\s+Ltd\.?|Pvt\.?\s+Ltd\.?|Limited)\b",
                        lines[right_idx + 1],
                        re.IGNORECASE,
                    )
                ):
                    right = f"{right} {lines[right_idx + 1].strip()}"
                if (
                    len(left) >= 3
                    and len(right) >= 3
                    and not _URL_TITLE_RE.search(left)
                    and not _URL_TITLE_RE.search(right)
                    and not _COURT_BENCH_BANNER_RE.match(left)
                    and not _COURT_BENCH_BANNER_RE.match(right)
                    and not has_cid_encoding_artifacts(left)
                    and not has_cid_encoding_artifacts(right)
                ):
                    sep = line if line in {"बनाम", "विरुद्ध", "विरूद्ध", "विरुध्द"} else "v."
                    candidate = f"{left} {sep} {right}"[:200].strip()
                    if not is_broken_or_nondescriptive_title(candidate):
                        return candidate

    # 1b. Karnataka / Kerala / Bombay "BETWEEN: ... AND ..." structured cause titles.
    between_caption = _extract_between_and_caption(lines)
    if between_caption:
        return between_caption

    # 2. Squashed High Court headers where lines lack newlines/spaces (e.g. Madras HC PDFs).
    squashed_caption = _extract_squashed_hc_caption(sample_no_bail)
    if squashed_caption:
        return squashed_caption

    # 2b. Single-party Calcutta HC criminal bail/misc cause titles ("In the matter of: - <Party>"
    # or "In Re: <Party>"), run BEFORE body inline scanning so cited precedents like
    # "Narcotics Control Bureau v. Kashif" never hijack a bail order's own cause title.
    for in_re_m in _CALCUTTA_IN_RE_RE.finditer(sample_no_bail[:1800]):
        raw_party = in_re_m.group("party").lstrip(" :.-–—…").strip()
        if not raw_party or _CALCUTTA_IN_RE_SKIP_RE.match(raw_party):
            continue
        party = _clean_multiline_party_name(raw_party)
        if (
            len(party) >= 3
            and not _CALCUTTA_IN_RE_SKIP_RE.match(party)
            and not _COURT_BENCH_BANNER_RE.match(party)
            and not _URL_TITLE_RE.search(party)
            and not has_cid_encoding_artifacts(party)
        ):
            candidate = f"In re: {party}"[:200].strip()
            if not is_broken_or_nondescriptive_title(candidate):
                return candidate

    # 3. Inline "Party A v. Party B" / "Party A -Versus- Party B" in opening lines or summary text.
    cleaned_sample = _CAPTION_LEADING_NOISE_RE.sub("", sample_no_bail[:4500].strip())
    for line in cleaned_sample.splitlines()[:30]:
        line_clean = _CAPTION_LEADING_NOISE_RE.sub("", line.strip())
        if not line_clean or _looks_like_citation_sentence_title(line_clean):
            continue
        for match in _INLINE_CAPTION_RE.finditer(line_clean):
            left = _CAPTION_TRAILING_NOISE_RE.sub("", match.group("left").strip())
            left = _CAPTION_LEADING_NOISE_RE.sub("", left.strip()).strip(" ,;:-")
            left = left.rstrip(",;:")
            docket_splits = list(re.finditer(_HC_DOCKET_TOKEN_PATTERN, left, re.IGNORECASE))
            if docket_splits:
                after_docket = left[docket_splits[-1].end() :].strip(" ,;:-")
                if len(after_docket) >= 3:
                    left = after_docket
            lead_split = re.split(
                r"(?:case\s+details(?:\s+of)?\s*[:\-]?\s*|matter\s+of\s+|in\s+re\s*[:\-]?\s*)",
                left,
                flags=re.IGNORECASE,
            )
            if len(lead_split) > 1 and len(lead_split[-1].strip()) >= 3:
                left = lead_split[-1].strip(" ,;:-")
            right = _clean_hc_party_segment(match.group("right").strip())
            left = _clean_hc_party_segment(left)
            if re.match(
                r"^(?:O\s+R\s+D\s+E\s+R|J\s+U\s+D\s+G\s+M\s+E\s+N\s+T)\b",
                right,
                re.IGNORECASE,
            ):
                continue
            candidate = f"{left} v. {right}".strip()
            if (
                8 <= len(candidate) <= 200
                and not is_broken_or_nondescriptive_title(candidate)
                and not has_cid_encoding_artifacts(candidate)
                and not _COURT_BENCH_BANNER_RE.match(left)
                and not _COURT_BENCH_BANNER_RE.match(right)
                and len(left) >= 3
                and len(right) >= 3
            ):
                return candidate

    # 3b. Inline Marathi/Hindi "<Party A> विरुद्ध/बनाम <Party B>" after translation banner.
    indic_head = re.sub(
        r"[\[(][^\])\n]{0,120}(?:अनुवाद|भाषांतर|टंकलिखित)[^\])\n]{0,40}[\])]",
        " ",
        sample_no_bail[:1200],
    )
    for m_ind in _INDIC_INLINE_CAPTION_RE.finditer(indic_head):
        left_i = _strip_party_trailing_punct(" ".join(m_ind.group("left").split()))
        right_i = _strip_party_trailing_punct(" ".join(m_ind.group("right").split()))
        if (
            len(left_i) >= 3
            and len(right_i) >= 3
            and not _TRANSLATION_BANNER_TITLE_RE.search(left_i)
            and not _COURT_BENCH_BANNER_RE.match(left_i)
        ):
            candidate = f"{left_i} {m_ind.group('sep')} {right_i}"[:200].strip()
            if not is_broken_or_nondescriptive_title(candidate):
                return candidate
    return None
