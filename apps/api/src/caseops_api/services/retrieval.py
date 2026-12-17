from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass

TOKEN_PATTERN = re.compile(r"[^\W_]{2,}", re.UNICODE)
SENTENCE_SPLIT_PATTERN = re.compile(r"(?<=[.!?।॥۔])\s+|\n{2,}")
# Legal abbreviations and initials that end with a period but never terminate a sentence.
_LEGAL_ABBREVIATION_RE = re.compile(
    r"(?:^|(?<=\s))("
    r"v|vs|sec|secs|s|ss|art|arts|no|nos|ors|anr|ltd|pvt|co|corp|dr|mr|mrs|ms|sh|smt|"
    r"j|jj|cj|crl|civ|spl|misc|app|para|paras|ed|vol|cl|sub|reg|dt|id|ibid|supra|infra|"
    r"etc|viz|cf|hon['’]ble|m/s|cr\.p\.c|i\.p\.c|c\.p\.c|i\.e\.a|u\.o\.i|p\.s|w\.p|c\.j|"
    r"i\.e|e\.g|a\.i\.r|s\.c\.r|s\.c\.c|[A-Z]|[0-9]{1,3}"
    r")\.",
    re.IGNORECASE,
)
_ABBREV_PLACEHOLDER = "\u0007"
_CLEAN_PUNCTUATION = frozenset(".,;:()-'/&%—–₹।॥،؛؟’‘“”[]\"§¶\u0970")
CID_ARTIFACT_RE = re.compile(r"\(cid:\s*\d+\)", re.IGNORECASE)
_INDIC_EMBEDDED_ASCII_ARTIFACT_RE = re.compile(
    r"(?:[\u0900-\u097F\u0A80-\u0AFF][A-Za-z0-9&~^@#$%*=<>|\\][\u0900-\u097F\u0A80-\u0AFF])"
    r"|(?:[\u0900-\u097F\u0A80-\u0AFF]{2,}[&~^@#$%*=<>|\\])"
    r"|(?:[\u0900-\u097F\u0A80-\u0AFF][0-9][\u0900-\u097F\u0A80-\u0AFF])"
)
# BUG-01 (2026-12-16): Impossible Unicode Devanagari/Gujarati combining-mark
# sequences produced by broken PDF ToUnicode tables or OCR mis-segmentation:
#   - Standalone dependent vowel sign (matra) immediately after whitespace/start
#     (e.g. "के िेल्या", "\nेः")
#   - Virama/halant directly followed by a dependent vowel sign (e.g. "त्ांच्य")
#   - Consecutive dependent vowel signs (e.g. "मृू", "ाा", "िी", excluding raw
#     non-NFC "ा" + "ॅ"/"े"/"ै" sequences)
_INDIC_LEADING_MATRA_RE = re.compile(
    r"(?:^|[\s(\[{\"'—–-])[\u093E-\u094C\u094E\u094F\u0ABE-\u0ACC]"
)
_DEVANAGARI_HALANT_MATRA_RE = re.compile(r"\u094D[\u093E-\u094C\u094E\u094F]")
_DEVANAGARI_DOUBLE_MATRA_RE = re.compile(
    r"(?:[\u093F-\u094C][\u093E-\u094C])|(?:\u093E[\u093E-\u0944\u0946\u0949-\u094C])"
)
_DEVANAGARI_VEDIC_TONE_RE = re.compile(r"[\u0951\u0952]")
# High-precision legacy KrutiDev/Shree-Dev/e-SCR/SUVAS OCR corruption signatures
# (ि↔ल, र्→ण, नि→धि, doubled/garbled Tesseract glyphs) that never occur in valid
# Marathi or Hindi legal prose.
_DEVANAGARI_LEGACY_FONT_CORRUPTION_RE = re.compile(
    r"(?:लदवाणी|न्यायलनणणय|लनणणय|अधिधनयम|धलिखलिखित|परकामय|अपीिकताण|लवकासक|"
    r"लनमाणण|प्रलतवादी|प्रलहृया|लवरुद्ध|के\s+िे[िल]|ठरिवात|नयायालय|आलण|अपीि|"
    r"न्यायािय|लियाणदी|संदभाणत|कायणपद्धती|लवलशष्ट|लविंबाने|लवभागीय|बाजूिा|"
    r"मािकाने|शाक\s+बाचाबाची|बनमाम|हररयमाणमा|रमाज्य|आपरमाधधिक|इंजीमे|"
    r"ायिनणय|जस्पी5|स्थानि[5&]|जाषामभा|जनुवाध्ति|"
    r"थाषा|अचुवादित|निर्बिधत|उद्मूत|अधिकाय्य|आढकले|आढबलले|फेटाछ|"
    r"नन्\u200d्यायाधीश|न्\u200dन्यायाल|आशक्षेप|कायश्यांतर्गत|अपीलकल्य|"
    r"बेकादेशीर|नह्हते|प्रयत्र|स्वातंत्रयासह|विचाराह\s+बाब|न्यायाल्याने|"
    r"यूल\s+संस्करण)"
)
_DEVANAGARI_CHAR_RE = re.compile(r"[\u0900-\u097F]")
_DEVANAGARI_ASCII_ALLOWLIST: frozenset[str] = frozenset({
    # Legal citations, statutes, courts, procedural roles, and standard abbreviations
    "act", "adv", "air", "am", "anr", "app", "apr", "arb", "art", "arts", "atm",
    "auda", "aug", "bhel", "bns", "bnss", "bsa", "ca", "cat", "cbi", "cctv",
    "cestat", "cgst", "cid", "cit", "civ", "cj", "cji", "cma", "cmp", "cnr",
    "co", "code", "corp", "cpc", "cr", "cra", "crl", "crpc", "cs", "cw",
    "dda", "dec", "dna", "dr", "drat", "drt", "dt", "dw", "ed", "eg", "emi",
    "etc", "eu", "ex", "feb", "fir", "fri", "gd", "govt", "gpa", "gps", "gst",
    "hc", "hdfc", "http", "https", "huda", "ia", "ibc", "ibid", "icici", "id",
    "ie", "iea", "igst", "ii", "iii", "inc", "infra", "insc", "ipc", "it",
    "itat", "iv", "ix", "jan", "jj", "jr", "jul", "jun", "lic", "llp", "lpa",
    "ltd", "ma", "manu", "mar", "may", "mcd", "mcoca", "misc", "mlc", "mon",
    "mou", "mr", "mrs", "ms", "ncb", "nclat", "nclt", "nct", "ndps", "ngt",
    "nhrc", "ni", "nia", "no", "noc", "noida", "nos", "nov", "oct", "order",
    "ors", "os", "osa", "otp", "page", "pan", "para", "paras", "part", "pdf",
    "per", "pin", "pm", "pmla", "poa", "pocso", "psu", "pvt", "pw", "pwd",
    "rbi", "rd", "rfa", "rs", "rsa", "rule", "sat", "sbi", "sc", "scc", "scr",
    "sebi", "sec", "secs", "section", "sep", "sept", "sgst", "sh", "slp", "sms",
    "smt", "spa", "spl", "sr", "st", "sun", "supp", "supra", "tada", "tan",
    "tds", "thu", "tue", "uapa", "uk", "un", "uoi", "url", "us", "vs", "vi",
    "vii", "viii", "viz", "vol", "wed", "wp", "wpc", "xi", "xii", "xiii", "xiv",
    "xv", "xx",
})
_DEVANAGARI_COMMON_CONNECTORS: frozenset[str] = frozenset({
    "and", "for", "in", "of", "on", "or", "the", "to", "by", "at", "from", "with",
})
_ECOURTS_PORTAL_URL_LINE_RE = re.compile(
    r"(?:^|\n)[ \t]*https?://(?:(?:hc)?services|judgments)\.ecourts\.gov\.in"
    r"(?:/[^\s]*)?[ \t]*(?=\n|$)",
    re.IGNORECASE,
)
_ECOURTS_PORTAL_URL_INLINE_RE = re.compile(
    r"https?://(?:(?:hc)?services|judgments)\.ecourts\.gov\.in(?:/[^\s]*)?",
    re.IGNORECASE,
)
_STANDALONE_PAGE_NUM_LINE_RE = re.compile(
    r"^\s*(?:(?:Page|Pg\.?|पान)\s*)?(?:\d{1,4}|[०-९]{1,4})\s*$",
    re.IGNORECASE,
)
_EXPLICIT_PAGE_OF_LINE_RE = re.compile(
    r"^\s*(?:Page|Pg\.?|पान\s*(?:नंबर|क्र\.?)?)\s*(?:\d{1,4}|[०-९]{1,4})\s*(?:of|/)\s*(?:\d{1,4}|[०-९]{1,4})\s*$",
    re.IGNORECASE,
)
_RUNNING_HEADER_HINT_RE = re.compile(
    r"(?:SUPREME\s+COURT\s+REPORTS?|S\.?\s*C\.?\s*R\.?|एस\.?\s*सी\.?,?\s*आर|"
    r"पान\s+नंबर|Page\s+\d+\s+of\s+\d+|IN\s+THE\s+(?:HIGH|SUPREME)\s+COURT|"
    r"^\s*\[(?:19|20|[१२][०-९]{3})\d{0,2}\])",
    re.IGNORECASE,
)
OCR_ENCODING_ARTIFACT_WARNING = (
    "The extracted text layer for this judgment contains OCR or CID "
    "font-encoding artifacts from the source PDF. Verify critical passages, "
    "citations, and party names against the official court copy."
)
STOPWORDS = {
    "a",
    "about",
    "all",
    "also",
    "am",
    "an",
    "and",
    "any",
    "are",
    "around",
    "as",
    "at",
    "be",
    "because",
    "been",
    "being",
    "blue",
    "bought",
    "but",
    "by",
    "can",
    "could",
    "did",
    "do",
    "does",
    "doing",
    "done",
    "each",
    "even",
    "every",
    "for",
    "from",
    "get",
    "getting",
    "give",
    "given",
    "giving",
    "good",
    "got",
    "had",
    "has",
    "have",
    "having",
    "he",
    "her",
    "here",
    "him",
    "his",
    "how",
    "in",
    "into",
    "is",
    "it",
    "its",
    "just",
    "like",
    "made",
    "make",
    "many",
    "may",
    "me",
    "more",
    "most",
    "much",
    "my",
    "new",
    "nice",
    "nothing",
    "now",
    "of",
    "on",
    "one",
    "online",
    "only",
    "or",
    "other",
    "our",
    "out",
    "over",
    "own",
    "person",
    "pleasant",
    "purchased",
    "really",
    "said",
    "same",
    "she",
    "should",
    "sky",
    "so",
    "some",
    "someone",
    "something",
    "such",
    "take",
    "than",
    "that",
    "the",
    "their",
    "them",
    "then",
    "there",
    "these",
    "they",
    "thing",
    "things",
    "this",
    "those",
    "through",
    "to",
    "today",
    "too",
    "up",
    "us",
    "very",
    "want",
    "wants",
    "was",
    "way",
    "we",
    "weather",
    "website",
    "well",
    "went",
    "were",
    "what",
    "when",
    "where",
    "which",
    "while",
    "who",
    "will",
    "with",
    "would",
    "you",
    "your",
}
SEMANTIC_GROUPS = [
    {"appeal", "challenge", "petition", "revision", "writ"},
    {"claim", "lawsuit", "litigation", "suit"},
    {"adjournment", "appearance", "hearing", "listing", "mention", "oral"},
    {"breach", "confidentiality", "nda", "non-disclosure", "privacy", "security"},
    {"agreement", "arrangement", "contract", "msa"},
    {"amount", "billing", "fees", "invoice", "payment", "pricing"},
    {"compliance", "inspection", "investigation", "notice", "regulator"},
    {"counterparty", "opponent", "opposing", "respondent"},
    {"damages", "indemnify", "indemnity", "liability"},
    {"court", "forum", "judge", "tribunal"},
]
SEMANTIC_LOOKUP = {
    term: sorted(group - {term}) for group in SEMANTIC_GROUPS for term in group
}


@dataclass(slots=True)
class RetrievalCandidate:
    attachment_id: str
    attachment_name: str
    content: str
    quality_text: str | None = None
    # Text the snippet is chosen from. ``content`` may join catalogue
    # metadata (titles, party/judge/section JSON) for lexical scoring; a
    # snippet drawn from one of those lines is not an excerpt of the source.
    # ``None`` keeps the snippet on ``content``.
    snippet_text: str | None = None
    # Optional per-chunk embedding. When present, and when the caller passes
    # a query vector, the hybrid scorer blends cosine similarity with the
    # existing lexical score.
    embedding: list[float] | None = None
    # Optional precomputed cosine similarity (e.g. from PostgreSQL pgvector).
    # When present, preferred over Python cosine computation on ``embedding``.
    vector_similarity: float | None = None


@dataclass(slots=True)
class RetrievalResult:
    attachment_id: str
    attachment_name: str
    content: str
    snippet: str
    score: int
    matched_terms: list[str]
    cross_lingual_vector_hit: bool = False


# Hybrid scoring weight: alpha is the weight on the lexical score. A value
# of 0.4 means vector similarity is the bigger signal when available, which
# matches how legal retrieval usually works (semantic matches carry the
# authority, keyword hits prove the link).
HYBRID_LEXICAL_WEIGHT = 0.4
HYBRID_VECTOR_WEIGHT = 1.0 - HYBRID_LEXICAL_WEIGHT
# Minimum embedding cosine similarity required for a zero-lexical-overlap
# cross-lingual hit (e.g. English query against a Hindi/Tamil judgment) to
# survive candidate ranking.
CROSS_LINGUAL_VECTOR_MIN_SIMILARITY = 0.35
# Same-language zero-lexical-overlap vector hits require a substantially
# stricter semantic cosine floor so unrelated English sentences cannot leak
# through the cross-lingual rescue path (BUG-05, 2026-12-15).
SAME_LANGUAGE_VECTOR_MIN_SIMILARITY = 0.72


def _dominant_script(value: str | None) -> str:
    """Classify text into its dominant writing script for cross-lingual checks."""
    if not value:
        return "empty"
    counts: Counter[str] = Counter()
    for ch in value:
        if not ch.isalpha():
            continue
        cp = ord(ch)
        if cp < 0x0250:
            counts["latin"] += 1
        elif 0x0900 <= cp <= 0x097F:
            counts["devanagari"] += 1
        elif 0x0980 <= cp <= 0x09FF:
            counts["bengali"] += 1
        elif 0x0A00 <= cp <= 0x0A7F:
            counts["gurmukhi"] += 1
        elif 0x0A80 <= cp <= 0x0AFF:
            counts["gujarati"] += 1
        elif 0x0B00 <= cp <= 0x0B7F:
            counts["oriya"] += 1
        elif 0x0B80 <= cp <= 0x0BFF:
            counts["tamil"] += 1
        elif 0x0C00 <= cp <= 0x0C7F:
            counts["telugu"] += 1
        elif 0x0C80 <= cp <= 0x0CFF:
            counts["kannada"] += 1
        elif 0x0D00 <= cp <= 0x0D7F:
            counts["malayalam"] += 1
        elif (
            (0x0600 <= cp <= 0x06FF)
            or (0x0750 <= cp <= 0x077F)
            or (0x0870 <= cp <= 0x08FF)
            or (0xFB50 <= cp <= 0xFDFF)
            or (0xFE70 <= cp <= 0xFEFC)
        ):
            counts["arabic"] += 1
        else:
            counts["other"] += 1
    if not counts:
        return "empty"
    return counts.most_common(1)[0][0]


@dataclass(slots=True)
class _PreparedCandidate:
    candidate: RetrievalCandidate
    raw_tokens: list[str]
    raw_token_counts: Counter[str]
    stems: list[str]
    stem_counts: Counter[str]
    unique_stems: set[str]
    normalized_text: str
    trigrams: set[str]
    attachment_tokens: set[str]


def rank_candidates(
    *,
    query: str,
    candidates: list[RetrievalCandidate],
    limit: int,
    query_vector: list[float] | None = None,
) -> list[RetrievalResult]:
    normalized_query = _normalize_text(query)
    query_tokens = [token for token in _tokenize(normalized_query) if token not in STOPWORDS]
    if not query_tokens or not candidates:
        return []

    query_script = _dominant_script(query)
    expanded_terms = _expand_terms(query_tokens)
    query_stems = {_stem(token) for token in query_tokens}
    expanded_stems = {_stem(token) for token in expanded_terms}
    query_trigrams = _char_trigrams(normalized_query)
    prepared_candidates = [_prepare_candidate(candidate) for candidate in candidates]
    document_count = len(prepared_candidates)

    document_frequency: Counter[str] = Counter()
    for candidate in prepared_candidates:
        for stem in candidate.unique_stems:
            document_frequency[stem] += 1

    results: list[RetrievalResult] = []
    for candidate in prepared_candidates:
        exact_hits = sorted(
            {token for token in query_tokens if token in candidate.raw_token_counts}
        )
        semantic_hits = sorted(
            {
                term
                for term in expanded_terms
                if _stem(term) in candidate.unique_stems or term in candidate.attachment_tokens
            }
        )
        raw_vector_similarity: float | None = None
        if candidate.candidate.vector_similarity is not None:
            raw_vector_similarity = float(candidate.candidate.vector_similarity)
        elif query_vector is not None and candidate.candidate.embedding is not None:
            raw_vector_similarity = _cosine(query_vector, candidate.candidate.embedding)

        vector_component = (
            max(raw_vector_similarity, 0.0) * 240
            if raw_vector_similarity is not None
            else 0.0
        )
        candidate_script = _dominant_script(
            candidate.candidate.snippet_text or candidate.candidate.content
        )
        is_cross_script = (
            query_script != "empty"
            and candidate_script != "empty"
            and query_script != candidate_script
        )
        cross_lingual_vector_hit = (
            not exact_hits
            and not semantic_hits
            and is_cross_script
            and raw_vector_similarity is not None
            and raw_vector_similarity >= CROSS_LINGUAL_VECTOR_MIN_SIMILARITY
        )
        same_language_vector_hit = (
            not exact_hits
            and not semantic_hits
            and not is_cross_script
            and raw_vector_similarity is not None
            and raw_vector_similarity >= SAME_LANGUAGE_VECTOR_MIN_SIMILARITY
        )
        if (
            not exact_hits
            and not semantic_hits
            and not cross_lingual_vector_hit
            and not same_language_vector_hit
        ):
            continue

        exact_overlap = sum(candidate.raw_token_counts[token] for token in exact_hits)
        semantic_overlap = sum(
            candidate.stem_counts[_stem(term)]
            for term in semantic_hits
            if _stem(term) in candidate.stem_counts
        )
        idf_score = sum(
            math.log((document_count + 1) / (document_frequency[stem] + 1)) + 1
            for stem in expanded_stems
            if stem in candidate.unique_stems
        )
        attachment_bonus = sum(
            1 for token in expanded_terms if token in candidate.attachment_tokens
        )
        phrase_bonus = (
            3 if normalized_query and normalized_query in candidate.normalized_text else 0
        )
        coverage = len(query_stems & candidate.unique_stems) / max(len(query_stems), 1)
        trigram_similarity = _dice_similarity(query_trigrams, candidate.trigrams)

        lexical_score = (
            (idf_score * 24)
            + (exact_overlap * 22)
            + (semantic_overlap * 11)
            + (attachment_bonus * 8)
            + (phrase_bonus * 12)
            + (coverage * 30)
            + (trigram_similarity * 18)
        )

        # Hybrid blend: cosine similarity is mapped into the same rough scale
        # as the lexical score (max ~250) so the blend is meaningful.
        if vector_component > 0:
            score = (HYBRID_LEXICAL_WEIGHT * lexical_score) + (
                HYBRID_VECTOR_WEIGHT * vector_component
            )
        else:
            score = lexical_score

        readability = readability_score(
            candidate.candidate.quality_text or candidate.candidate.content
        )
        if readability < 1:
            score *= readability

        if score <= 0:
            continue

        matched_terms = list(dict.fromkeys([*exact_hits, *semantic_hits]))
        snippet_source = candidate.candidate.snippet_text or candidate.candidate.content
        snippet = (
            _leading_readable_snippet(snippet_source)
            if (cross_lingual_vector_hit or same_language_vector_hit)
            else _best_snippet(
                snippet_source,
                query_tokens=query_tokens,
                semantic_terms=semantic_hits,
            )
        )
        results.append(
            RetrievalResult(
                attachment_id=candidate.candidate.attachment_id,
                attachment_name=candidate.candidate.attachment_name,
                content=candidate.candidate.content,
                snippet=snippet,
                score=max(int(round(score)), 1),
                matched_terms=matched_terms[:8],
                cross_lingual_vector_hit=cross_lingual_vector_hit,
            )
        )

    results.sort(key=lambda item: item.score, reverse=True)
    return results[:limit]


def _prepare_candidate(candidate: RetrievalCandidate) -> _PreparedCandidate:
    normalized_text = _normalize_text(candidate.content)
    raw_tokens = [token for token in _tokenize(normalized_text) if token not in STOPWORDS]
    stems = [_stem(token) for token in raw_tokens]
    attachment_tokens = {
        token
        for token in _tokenize(_normalize_text(candidate.attachment_name))
        if token not in STOPWORDS
    }
    return _PreparedCandidate(
        candidate=candidate,
        raw_tokens=raw_tokens,
        raw_token_counts=Counter(raw_tokens),
        stems=stems,
        stem_counts=Counter(stems),
        unique_stems=set(stems),
        normalized_text=normalized_text,
        trigrams=_char_trigrams(normalized_text),
        attachment_tokens=attachment_tokens,
    )


def _is_word_char(ch: str) -> bool:
    if ch in ("\u200c", "\u200d", "\u0970"):
        return True
    cat = unicodedata.category(ch)
    return cat[0] == "L" or cat in ("Mn", "Mc", "Nd")


def _is_letter_or_mark(ch: str) -> bool:
    cat = unicodedata.category(ch)
    return cat[0] == "L" or cat in ("Mn", "Mc")


def _tokenize(value: str) -> list[str]:
    tokens: list[str] = []
    buf: list[str] = []
    for ch in value.lower():
        if _is_word_char(ch):
            buf.append(ch)
        else:
            if len(buf) >= 2:
                tokens.append("".join(buf))
            buf.clear()
    if len(buf) >= 2:
        tokens.append("".join(buf))
    return tokens


def _normalize_text(value: str) -> str:
    return " ".join(_tokenize(value))


def _token_has_dirty_char(token: str) -> bool:
    if (
        re.search(r"[A-Za-z]\?[A-Za-z]", token)
        or re.search(r"[A-Za-z]\$[A-Za-z]", token)
        or re.search(r"[A-Za-z]>[A-Za-z]", token)
    ):
        return True
    for ch in token:
        if _is_word_char(ch) or ch in _CLEAN_PUNCTUATION:
            continue
        return True
    return False


def has_cid_encoding_artifacts(text: str | None) -> bool:
    """True when extracted PDF text contains unresolved ``(cid:N)`` glyph tokens."""
    return bool(text and CID_ARTIFACT_RE.search(text))


def _is_devanagari_token(token: str) -> bool:
    return bool(_DEVANAGARI_CHAR_RE.search(token))


def _is_pure_ascii_alpha(token: str) -> bool:
    return bool(token) and token.isascii() and token.isalpha()


def _is_suspicious_ascii_in_devanagari(token: str, *, run_len: int) -> bool:
    """True when an isolated ASCII word inside Devanagari prose looks like Tesseract OCR bleed."""
    lower = token.lower()
    if lower in _DEVANAGARI_ASCII_ALLOWLIST or lower in _DEVANAGARI_COMMON_CONNECTORS:
        return False
    if len(token) == 1:
        return False
    # Lowercase non-legal ASCII word directly sandwiched in Devanagari prose
    # (e.g. "ने fest धारक", "को quis कार्यवाही", "जामीन feet ४", "अग्रेजी weer प्रामाणिक").
    if token.islower() and 2 <= len(token) <= 8:
        return True
    # Short Title-Case 2-3 letter non-legal OCR fragment inside Devanagari prose
    # (e.g. "कि Re अपीलों", "में Va न्यायालय", "“Ura के", "जे, We]", "Aaa", "Baa", "Ao").
    if 2 <= len(token) <= 3 and token[0].isupper() and token[1:].islower():
        return True
    # Vowel-less or non-acronym ALL-CAPS / mixed-case OCR garbage inside Devanagari
    # (e.g. "Wl HM van", "HSC MUR", "QV", "UR", "मान्य BMI’").
    if run_len <= 3 and len(token) <= 4 and token.isupper():
        return True
    if re.search(r"[a-z][A-Z]|[A-Z][a-z][A-Z]", token):
        return True
    return False


def has_devanagari_english_ocr_bleed(text: str | None) -> bool:
    """True when predominantly Devanagari prose contains stray OCR-bleed ASCII words.

    Preserves clean bilingual Marathi/Hindi judgments that cite English statutes,
    case captions (e.g. ``State of Maharashtra v. ABC Ltd.``), or legal acronyms
    (``AIR``, ``SCC``, ``IPC``, ``CrPC``, ``BNS``), while flagging isolated
    Tesseract English-mode hallucinations sandwiched in Devanagari sentences
    (e.g. ``ने fest धारक``, ``को quis कार्यवाही``, ``“Ura के``, ``जे, We]``,
    ``Wl HM van``, ``कि Re अपीलों``).
    """
    if not text:
        return False
    dev_count = len(_DEVANAGARI_CHAR_RE.findall(text))
    if dev_count < 20:
        return False
    total_letters = sum(1 for ch in text if _is_letter_or_mark(ch))
    if total_letters == 0 or (dev_count / total_letters) < 0.55:
        return False

    raw_tokens = text.split()
    n = len(raw_tokens)
    idx = 0
    while idx < n:
        raw = raw_tokens[idx]
        # Skip parenthetical English glosses such as "(Exemption)" or "(Civil)".
        if raw.startswith("(") and raw.endswith(")"):
            idx += 1
            continue
        stripped = raw.strip(".,;:()[]{}\"'`“”‘’—–-|।॥")
        if not _is_pure_ascii_alpha(stripped):
            idx += 1
            continue

        # Measure contiguous ASCII alphabetic run so legitimate multi-word English
        # case names or statute names (>= 4 words, or containing "v."/"Ltd."/"Act")
        # are never misclassified as OCR noise.
        run_end = idx
        run_tokens: list[str] = []
        run_raws: list[str] = []
        while run_end < n:
            cand_raw = raw_tokens[run_end]
            cand = cand_raw.strip(".,;:()[]{}\"'`“”‘’—–-|।॥")
            if _is_pure_ascii_alpha(cand):
                run_tokens.append(cand)
                run_raws.append(cand_raw)
                run_end += 1
            else:
                break

        prev_tok = raw_tokens[idx - 1] if idx > 0 else ""
        next_tok = raw_tokens[run_end] if run_end < n else ""
        prev_is_dev = _is_devanagari_token(prev_tok)
        last_raw = run_raws[-1]
        next_is_dev_or_clause_end = (
            _is_devanagari_token(next_tok)
            or bool(re.match(r"^[०-९\d]", next_tok))
            or next_tok in {"|", "।", "॥"}
            or any(last_raw.endswith(ch) for ch in ("]", "|", "।", "॥", "’", "'"))
        )

        # Only inspect short isolated runs (1-3 tokens) embedded inside Devanagari.
        if prev_is_dev and next_is_dev_or_clause_end and 1 <= len(run_tokens) <= 3:
            run_lower = {tok.lower() for tok in run_tokens}
            # Skip parenthetical English phrases like "(Income Tax)" or "(Criminal Appeal)".
            if run_raws[0].startswith("(") and run_raws[-1].endswith(")"):
                idx = run_end
                continue
            # Skip explicit legal/citation runs such as "v. State" or "Ltd."
            if run_lower & {"v", "vs", "versus", "act", "ltd", "pvt", "court", "state", "india"}:
                idx = run_end
                continue
            if any(
                _is_suspicious_ascii_in_devanagari(tok, run_len=len(run_tokens))
                for tok in run_tokens
            ):
                return True
        idx = run_end
    return False


def has_indic_ocr_encoding_artifacts(text: str | None) -> bool:
    """True when Indic text has invalid matras, Vedic OCR noise, or font-swap glyphs."""
    if not text:
        return False
    if _INDIC_EMBEDDED_ASCII_ARTIFACT_RE.search(text):
        return True
    normalized = unicodedata.normalize("NFC", text)
    if (
        _INDIC_LEADING_MATRA_RE.search(normalized)
        or _DEVANAGARI_HALANT_MATRA_RE.search(normalized)
        or _DEVANAGARI_DOUBLE_MATRA_RE.search(normalized)
        or _DEVANAGARI_VEDIC_TONE_RE.search(normalized)
        or _DEVANAGARI_LEGACY_FONT_CORRUPTION_RE.search(normalized)
    ):
        return True
    return has_devanagari_english_ocr_bleed(normalized)


def strip_ecourts_portal_urls(text: str | None) -> str:
    """Remove repeated eCourts browser-print header/footer URLs without altering legal text."""
    if not text:
        return ""
    if "ecourts.gov.in" not in text.lower():
        return text
    cleaned = _ECOURTS_PORTAL_URL_LINE_RE.sub("\n", text)
    cleaned = _ECOURTS_PORTAL_URL_INLINE_RE.sub(" ", cleaned)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def clean_judgment_display_text(text: str | None) -> str:
    """Clean layout-only PDF extraction noise (URLs, repeated running headers, bare page numbers)
    without ever rewriting or mutating authoritative legal words.
    """
    if not text:
        return ""
    cleaned = unicodedata.normalize("NFC", text)
    cleaned = strip_ecourts_portal_urls(cleaned)
    raw_lines = cleaned.splitlines()

    # Detect verbatim repeated PDF running header lines (occurring >= 3 times)
    # that match known court-report header patterns.
    header_counts: Counter[str] = Counter()
    for line in raw_lines:
        compact = " ".join(line.split()).strip()
        if 4 <= len(compact) <= 100 and _RUNNING_HEADER_HINT_RE.search(compact):
            header_counts[compact] += 1
    repeated_headers = {line for line, count in header_counts.items() if count >= 3}

    out_lines: list[str] = []
    seen_repeated_once: set[str] = set()
    total = len(raw_lines)
    for idx, line in enumerate(raw_lines):
        compact = " ".join(line.split()).strip()
        if not compact:
            out_lines.append("")
            continue
        if compact in repeated_headers:
            # Retain the very first masthead occurrence, drop subsequent page-header repeats.
            if compact in seen_repeated_once:
                continue
            seen_repeated_once.add(compact)
        if _EXPLICIT_PAGE_OF_LINE_RE.match(compact):
            continue
        # Drop isolated bare page numbers surrounded by blank lines (never numbered paragraphs).
        if _STANDALONE_PAGE_NUM_LINE_RE.match(compact):
            prev_blank = idx == 0 or not raw_lines[idx - 1].strip()
            next_blank = idx == total - 1 or not raw_lines[idx + 1].strip()
            if prev_blank and next_blank:
                continue
        out_lines.append(compact)

    joined = "\n".join(out_lines)
    joined = re.sub(r"\n{3,}", "\n\n", joined)
    return joined.strip()



def has_ocr_encoding_artifacts(text: str | None) -> bool:
    """True when text exhibits CID font-encoding, Indic font-swap, or low-quality OCR corruption."""
    if not text:
        return False
    if CID_ARTIFACT_RE.search(text) or has_indic_ocr_encoding_artifacts(text):
        return True
    return is_low_quality_ocr_text(text)


def is_low_quality_ocr_text(text: str | None) -> bool:
    if not text:
        return False
    # BUG-03 (2026-12-15) & BUG-01 (2026-12-16): PDF font-encoding (cid:N),
    # mid-word Indic+ASCII glyph corruptions, impossible Devanagari matra/halant
    # sequences, and legacy e-SCR ToUnicode font-swap corruptions must be
    # detected even in short titles or snippets (< 40 chars).
    if CID_ARTIFACT_RE.search(text) or has_indic_ocr_encoding_artifacts(text):
        return True
    compact = " ".join(text.split())
    if len(compact) < 40:
        return False

    # Raw JSON metadata lines (e.g. sections_cited_json arrays) are not readable prose.
    if (
        (compact.startswith('["') and compact.endswith('"]'))
        or (compact.startswith('{"') and compact.endswith('"}'))
    ):
        return True

    replacement_chars = compact.count("\ufffd")
    if replacement_chars / len(compact) > 0.02:
        return True

    odd_chars = len(re.findall(r"[\u2500-\u259F\uE000-\uF8FF\u2630-\u2BFF]", compact))
    if odd_chars / len(compact) > 0.05:
        return True

    tokens = compact.split()
    if len(tokens) >= 20:
        singletons = sum(1 for token in tokens if len(token) == 1)
        if singletons / len(tokens) > 0.4:
            return True

    # Unicode-aware letter ratio: counts all Unicode letters (L*) and
    # Indic combining vowel/virama marks (Mn/Mc) so valid Hindi, Tamil,
    # Bengali, Gujarati, Marathi, Kannada, Telugu, Malayalam, Punjabi,
    # and Urdu judgments are never misclassified as garbled OCR (BUG-087).
    letters = sum(1 for ch in compact if _is_letter_or_mark(ch))
    if letters / len(compact) < 0.45 and len(compact) >= 60:
        return True

    if len(tokens) >= 8:
        dirty_tokens = sum(1 for token in tokens if _token_has_dirty_char(token))
        if dirty_tokens / len(tokens) > 0.3:
            return True

    # Run ASCII vowel/mixed-case OCR fragment heuristics on ASCII Latin
    # tokens only; non-Latin scripts do not contain ASCII vowels.
    ascii_alpha_tokens = [
        token
        for token in tokens
        if re.search(r"[A-Za-z]", token) and all(ord(ch) < 128 for ch in token)
    ]
    if len(ascii_alpha_tokens) >= 12:
        suspicious = sum(
            1 for token in ascii_alpha_tokens if _looks_like_ocr_fragment(token)
        )
        if suspicious / len(ascii_alpha_tokens) > 0.35:
            return True

    return False


_COMMON_LEGAL_ACRONYMS = {
    "ai",
    "arb",
    "bns",
    "bnss",
    "bsa",
    "cbi",
    "cpc",
    "crl",
    "crpc",
    "drat",
    "drt",
    "fir",
    "hc",
    "ipc",
    "llp",
    "ltd",
    "nclat",
    "nclt",
    "ni",
    "pdf",
    "sc",
    "slp",
    "wpc",
}


def _looks_like_ocr_fragment(token: str) -> bool:
    stripped = token.strip(".,;:()[]{}\"'`")
    if len(stripped) < 3 or not re.search(r"[A-Za-z]", stripped):
        return False
    if re.search(r"[A-Za-z]\d|\d[A-Za-z]", stripped):
        return True

    letters = re.sub(r"[^A-Za-z]", "", stripped)
    if len(letters) < 3:
        return False
    lowered = letters.lower()
    if lowered in _COMMON_LEGAL_ACRONYMS:
        return False
    if len(letters) >= 4 and re.search(r"([A-Za-z])\1{3,}", letters):
        return True
    if len(letters) >= 4 and not re.search(r"[aeiouAEIOU]", letters):
        return True
    if re.search(r"[a-z][A-Z]{2,}|[A-Z][a-z][A-Z]", stripped):
        return True
    if len(letters) <= 5 and re.search(r"[A-Za-z].*[.:~].*[A-Za-z]", stripped):
        return True
    return False


def readability_score(text: str | None) -> float:
    if is_low_quality_ocr_text(text):
        return 0.08
    return 1.0


def _stem(token: str) -> str:
    for suffix in (
        "ations",
        "ation",
        "ments",
        "ment",
        "edly",
        "iness",
        "ities",
        "fully",
        "less",
        "ness",
        "tion",
        "sion",
        "ings",
        "ized",
        "ises",
        "ises",
        "ance",
        "ence",
        "ment",
        "ing",
        "edly",
        "ed",
        "ies",
        "es",
        "s",
    ):
        if token.endswith(suffix) and len(token) - len(suffix) >= 3:
            if suffix == "ies":
                return token[:-3] + "y"
            return token[: -len(suffix)]
    return token


def _expand_terms(query_tokens: list[str]) -> list[str]:
    expanded = set(query_tokens)
    for token in query_tokens:
        expanded.update(SEMANTIC_LOOKUP.get(token, []))
    return sorted(expanded)


def _char_trigrams(value: str) -> set[str]:
    compact = value.replace(" ", "")
    if len(compact) < 3:
        return {compact} if compact else set()
    return {compact[index : index + 3] for index in range(len(compact) - 2)}


def _dice_similarity(left: set[str], right: set[str]) -> float:
    if not left or not right:
        return 0.0
    intersection = len(left & right)
    return (2 * intersection) / (len(left) + len(right))


def _cosine(a: list[float], b: list[float]) -> float:
    if not a or not b:
        return 0.0
    size = min(len(a), len(b))
    dot = 0.0
    norm_a = 0.0
    norm_b = 0.0
    for i in range(size):
        dot += a[i] * b[i]
        norm_a += a[i] * a[i]
        norm_b += b[i] * b[i]
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (math.sqrt(norm_a) * math.sqrt(norm_b))


def _reflow_prose_newlines(content: str) -> str:
    """Reflow hard-wrapped prose PDF lines without merging metadata/JSON or headings."""
    lines = content.splitlines()
    if len(lines) <= 1:
        return content
    out: list[str] = []
    for line in lines:
        stripped = line.strip()
        if not stripped:
            out.append("")
            continue
        if out and out[-1]:
            prev = out[-1]
            prev_is_meta = prev.startswith(("[", "{")) or prev.endswith(("]", "}"))
            curr_is_meta = stripped.startswith(("[", "{"))
            prev_ends_sentence = prev[-1] in ".!?।॥۔" and not _LEGAL_ABBREVIATION_RE.search(
                prev.rsplit(" ", 1)[-1]
            )
            # Only reflow when previous line looks like a wrapped prose line,
            # not a short standalone title/heading or a structured metadata line.
            if (
                not prev_is_meta
                and not curr_is_meta
                and not prev_ends_sentence
                and len(prev) >= 35
            ):
                out[-1] = f"{prev} {stripped}"
                continue
        out.append(stripped)
    return "\n\n".join(out)


def _split_sentences(content: str) -> list[str]:
    """Split judgment text into complete sentences without breaking on legal abbreviations
    or hard-wrapped single PDF newlines (BUG-084)."""
    if not content or not content.strip():
        return []
    reflowed = _reflow_prose_newlines(content)
    # Protect legal abbreviation periods so "v.", "Sec.", "No.", "Cr.P.C.",
    # "Hon'ble", "Ors.", "Ltd.", "Pvt.", "1." never split a sentence mid-phrase.
    protected = _LEGAL_ABBREVIATION_RE.sub(
        lambda m: m.group(0)[:-1] + _ABBREV_PLACEHOLDER,
        reflowed,
    )
    raw_segments = SENTENCE_SPLIT_PATTERN.split(protected)
    sentences: list[str] = []
    for raw in raw_segments:
        restored = " ".join(raw.replace(_ABBREV_PLACEHOLDER, ".").split()).strip()
        if restored:
            sentences.append(restored)
    return sentences


def _leading_readable_snippet(content: str, *, max_chars: int = 550) -> str:
    """Return a clean leading paragraph/summary for cross-lingual vector hits."""
    segments = _split_sentences(content)
    clean = [
        seg
        for seg in segments
        if seg and not seg.startswith(("[", "{")) and not is_low_quality_ocr_text(seg)
    ]
    if not clean:
        return _preview(content, limit=max_chars)
    parts = [clean[0]]
    total = len(clean[0])
    for seg in clean[1:3]:
        if total + 1 + len(seg) > max_chars:
            break
        parts.append(seg)
        total += 1 + len(seg)
    return _preview(" ".join(parts), limit=max_chars)


def _best_snippet(
    content: str,
    *,
    query_tokens: list[str],
    semantic_terms: list[str],
    max_chars: int = 550,
) -> str:
    """Return a complete sentence (or 2-3 sentence passage for long judgment text, BUG-084)."""
    segments = _split_sentences(content)
    if not segments:
        return _preview(content, limit=max_chars)

    expanded_terms = sorted(set(query_tokens) | set(semantic_terms))
    query_trigrams = _char_trigrams(_normalize_text(" ".join(query_tokens)))
    best_idx = 0
    best_score = -1.0
    for idx, segment in enumerate(segments):
        lowered = segment.lower()
        exact_hits = sum(lowered.count(token) for token in query_tokens)
        semantic_hits = sum(
            lowered.count(term) for term in expanded_terms if term not in query_tokens
        )
        trigram_similarity = _dice_similarity(
            query_trigrams,
            _char_trigrams(_normalize_text(segment)),
        )
        score = (exact_hits * 3) + semantic_hits + (trigram_similarity * 2)
        if score > best_score:
            best_score = score
            best_idx = idx

    best_segment = segments[best_idx]
    # Keep short summaries (<= 260 chars total) and structured JSON metadata lines
    # as their exact single matched segment; expand multi-sentence judgment bodies
    # into a complete 2-3 sentence passage ending cleanly at a sentence boundary.
    if len(content.strip()) <= 260 or best_segment.startswith(("[", "{")):
        return _preview(best_segment, limit=max_chars)

    passage_parts = [best_segment]
    current_len = len(best_segment)
    # Expand forward first (up to 2 additional sentences) while staying under max_chars.
    next_idx = best_idx + 1
    while next_idx < len(segments) and len(passage_parts) < 3:
        candidate = segments[next_idx]
        if candidate.startswith(("[", "{")) or current_len + 1 + len(candidate) > max_chars:
            break
        passage_parts.append(candidate)
        current_len += 1 + len(candidate)
        next_idx += 1
    # If the passage is still short and there is a preceding sentence, include it for context.
    if current_len < 220 and best_idx > 0 and len(passage_parts) < 3:
        prev_candidate = segments[best_idx - 1]
        if (
            not prev_candidate.startswith(("[", "{"))
            and len(prev_candidate) + 1 + current_len <= max_chars
        ):
            passage_parts.insert(0, prev_candidate)

    return _preview(" ".join(passage_parts), limit=max_chars)


def _preview(value: str, limit: int = 550) -> str:
    compact = " ".join(value.split())
    if len(compact) <= limit:
        return compact
    # Try to end cleanly at the last complete sentence boundary within [45%, 100%] of limit.
    window = compact[:limit]
    min_cut = int(limit * 0.45)
    for idx in range(len(window) - 1, min_cut - 1, -1):
        ch = window[idx]
        if ch in ".!?।॥۔":
            next_ch = compact[idx + 1] if idx + 1 < len(compact) else " "
            if next_ch.isspace():
                # Avoid cutting right after a legal abbreviation.
                prefix = window[: idx + 1]
                if not _LEGAL_ABBREVIATION_RE.search(prefix.rsplit(" ", 1)[-1]):
                    return prefix.strip()
    # Fall back to a clean word boundary with ellipsis (never chop mid-word).
    clipped = window.rsplit(" ", 1)[0].rstrip(" ,;:-")
    return (clipped or window.strip()) + "…"
