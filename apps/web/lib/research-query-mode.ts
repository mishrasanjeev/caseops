/**
 * R8: Shared Research query intent detection (web + mobile parity).
 *
 * Recognises Indian court citations, "X v. Y" party disputes, and concise
 * Act / section references from a single search box so lawyers do not have
 * to flip mode tabs before typing a lookup. Explicit mode choices always
 * take precedence over this detection.
 *
 * Keep rules identical to apps/mobile/src/domain/research-query-mode.ts.
 */

export type AutoDetectedResearchMode =
  | "keyword"
  | "exact_citation"
  | "party"
  | "act_section";

export type DetectedResearchQueryMode = {
  mode: AutoDetectedResearchMode;
  detected: boolean;
  label: string | null;
};

const EXACT_CITATION_PATTERNS: readonly RegExp[] = [
  // Neutral citations: 2026:MHC:483, 2024:DHC:1123, 2024 INSC 123
  /^\d{4}\s*:\s*[A-Z]{2,8}\s*:\s*\d+$/i,
  /\b\d{4}\s+INSC\s+\d+\b/i,
  /\b\d{4}\s+SCC\s+OnLine\s+[A-Za-z]+\s+\d+\b/i,
  // Reporter citations: AIR 1973 SC 1461, (1973) 4 SCC 225, 1973 (1) SCR 1
  /\bAIR\s+\d{4}\s+[A-Z]{2,8}\s+\d+\b/i,
  /\(\d{4}\)\s+\d+\s+(?:SCC|SCR|Scale|Cri\s*LJ|All\s*ER|Bom\s*CR|DLT|MLJ|ALT|KLT|GLR)\s+\d+\b/i,
  /\b\d{4}\s+\(\d+\)\s+(?:SCC|SCR|Scale|Cri\s*LJ|KLT|MLJ|DLT)\s+\d+\b/i,
];

const QUESTION_PREFIX_RE = /^(?:what|when|where|which|who|whom|why|how|can|could|does|do|did|is|are|was|were|should|would|whether)\b/i;

const PARTY_DISPUTE_RE =
  /^[A-Za-z][A-Za-z0-9.,&'()/-]*(?:\s+[A-Za-z0-9.,&'()/-]+){0,6}\s+(?:v\.?|vs\.?|versus)\s+[A-Za-z][A-Za-z0-9.,&'()/-]*(?:\s+[A-Za-z0-9.,&'()/-]+){0,6}$/i;

const KNOWN_ACT_SHORT_RE =
  "(?:IPC|CrPC|CPC|BNS|BNSS|BSA|IEA|ICA|NI\\s+Act|TPA|HMA|IBC|GST|CGST|IGST|NDPS|POCSO|UAPA|RERA|SARFAESI|FEMA|SEBI|SC\\/ST\\s+Act|Constitution(?:\\s+of\\s+India)?|[A-Za-z]+(?:\\s+(?:and|of|the|&|[A-Za-z]+)){0,4}\\s+Act(?:,?\\s*\\d{4})?|(?:Indian\\s+Penal|Code\\s+of\\s+(?:Civil|Criminal)\\s+Procedure|Bharatiya\\s+(?:Nyaya|Nagarik\\s+Suraksha|Sakshya)\\s+(?:Sanhita|Adhiniyam))(?:\\s+Code)?)";

const SECTION_TOKEN_RE =
  "(?:section|sec\\.?|s\\.|article|art\\.?|§)\\s*\\d+[A-Za-z0-9()-]*";

const ACT_SECTION_PATTERNS: readonly RegExp[] = [
  new RegExp(`^${SECTION_TOKEN_RE}$`, "i"),
  new RegExp(
    `^${SECTION_TOKEN_RE}(?:\\s+(?:of|under))?(?:\\s+the)?\\s+${KNOWN_ACT_SHORT_RE}$`,
    "i",
  ),
  new RegExp(
    `^(?:the\\s+)?${KNOWN_ACT_SHORT_RE},?\\s+${SECTION_TOKEN_RE}$`,
    "i",
  ),
  /^order\s+[IVXLC\d]+\s+rule\s+\d+[A-Za-z0-9()-]*(?:\s+(?:of\s+)?(?:the\s+)?CPC)?$/i,
];

export function detectResearchQueryMode(
  rawQuery: string,
): DetectedResearchQueryMode {
  const query = rawQuery.trim().replace(/\s+/g, " ");
  if (query.length < 2) {
    return { mode: "keyword", detected: false, label: null };
  }

  for (const pattern of EXACT_CITATION_PATTERNS) {
    if (pattern.test(query)) {
      return { mode: "exact_citation", detected: true, label: "Citation" };
    }
  }

  const words = query.split(" ");
  const hasSentencePunctuation = /[?;!]/.test(query);

  if (
    !hasSentencePunctuation &&
    words.length <= 14 &&
    !QUESTION_PREFIX_RE.test(query) &&
    PARTY_DISPUTE_RE.test(query)
  ) {
    return { mode: "party", detected: true, label: "Party names" };
  }

  if (
    !hasSentencePunctuation &&
    words.length <= 10 &&
    !QUESTION_PREFIX_RE.test(query)
  ) {
    for (const pattern of ACT_SECTION_PATTERNS) {
      if (pattern.test(query)) {
        return { mode: "act_section", detected: true, label: "Act / section" };
      }
    }
  }

  return { mode: "keyword", detected: false, label: null };
}
