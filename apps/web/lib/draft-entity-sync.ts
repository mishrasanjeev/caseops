/**
 * Generalized, template-agnostic repeated-entity and field synchronization for
 * Draft Body revisions (BUG-12, superseding client-name-only BUG-10).
 *
 * Detects when a user edits a repeated entity or structured field at one (or
 * more, consistently) location(s) in a draft body and propagates the exact
 * updated value to all remaining matching occurrences across headings,
 * paragraphs, tables, and signature blocks — across ALL drafting templates and
 * subsequent revisions.
 *
 * Strictly scoped to the draft body text — never mutates matter, client,
 * party, or metadata records.
 */

export type DraftEntityKind =
  | "client_name"
  | "opposing_party"
  | "advocate_name"
  | "law_firm_name"
  | "matter_number"
  | "cnr_number"
  | "court_name"
  | "filing_number"
  | "filing_date"
  | "client_address"
  | "advocate_contact"
  | "repeated_field";

export type DraftEntitySeed = {
  kind: DraftEntityKind;
  label: string;
  value: string;
};

export type SyncedDraftEntityChange = {
  kind: DraftEntityKind;
  label: string;
  previousValue: string;
  updatedValue: string;
  replacementsApplied: number;
  totalOccurrencesUpdated: number;
};

export type DraftEntitySyncResult = {
  body: string;
  replacementsApplied: number;
  changes: SyncedDraftEntityChange[];
};

export type DraftEntitySyncOptions = {
  /** Also discover repeated structured fields/entities directly from originalBody. */
  discoverFromBody?: boolean;
};

type Span = {
  start: number;
  end: number;
  text: string;
};

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const MAX_LCS_MATRIX_CELLS = 160_000;

const GENERIC_NON_ENTITY_VALUES = new Set([
  "petitioner",
  "petitioners",
  "respondent",
  "respondents",
  "applicant",
  "applicants",
  "plaintiff",
  "plaintiffs",
  "defendant",
  "defendants",
  "appellant",
  "appellants",
  "complainant",
  "complainants",
  "accused",
  "opposite party",
  "opposite parties",
  "authorized signatory",
  "authorised signatory",
  "deponent",
  "advocate",
  "counsel",
  "signature",
  "signed",
  "affidavit",
  "verification",
  "prayer",
  "index",
  "annexure",
  "whereas",
  "between",
  "versus",
  "in the matter of",
  "date",
  "dated",
  "place",
  "true copy",
  "draft",
  "pending",
  "active",
  "yes",
  "no",
  "n/a",
  "na",
  "nil",
  "none",
  "tbd",
  "not applicable",
  "not recorded",
  "to be confirmed",
  "party",
  "parties",
  "court",
  "matter",
  "order",
  "judgment",
  "notice",
  "reply",
]);

/**
 * Legal/organizational abbreviation equivalences used ONLY during occurrence
 * matching so edits propagate across `Pvt. Ltd.` / `Private Limited`,
 * `Adv.` / `Advocate`, `Co.` / `Company`, `Corp.` / `Corporation`, etc., while
 * preserving the user's exact replacement text verbatim.
 */
const ABBREVIATION_EQUIVALENTS: Record<string, string> = {
  pvt: "(?:pvt\\.?|private)",
  private: "(?:pvt\\.?|private)",
  ltd: "(?:ltd\\.?|limited)",
  limited: "(?:ltd\\.?|limited)",
  co: "(?:co\\.?|company)",
  company: "(?:co\\.?|company)",
  corp: "(?:corp\\.?|corporation)",
  corporation: "(?:corp\\.?|corporation)",
  inc: "(?:inc\\.?|incorporated)",
  incorporated: "(?:inc\\.?|incorporated)",
  llp: "(?:l\\.?l\\.?p\\.?)",
  adv: "(?:adv\\.?|advocate)",
  advocate: "(?:adv\\.?|advocate)",
  "m/s": "(?:m\\/s\\.?|ms\\.?)",
  dr: "(?:dr\\.?|doctor)",
  doctor: "(?:dr\\.?|doctor)",
  no: "(?:no\\.?|number)",
  number: "(?:no\\.?|number)",
  dist: "(?:dist\\.?|district)",
  district: "(?:dist\\.?|district)",
  honble: "(?:hon['’]?ble|honourable)",
  honourable: "(?:hon['’]?ble|honourable)",
};

const CANONICAL_ABBREVIATION_MAP: Record<string, string> = {
  pvt: "private",
  ltd: "limited",
  co: "company",
  corp: "corporation",
  inc: "incorporated",
  llp: "llp",
  adv: "advocate",
  "m/s": "m/s",
  ms: "m/s",
  dr: "doctor",
  no: "number",
  dist: "district",
  honble: "honourable",
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function canonicalEntityKey(value: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/\s+/g, " ");
  const tokens = cleaned.split(" ").map((tok) => {
    const bare = tok.replace(/[.,;:]+$/g, "");
    return CANONICAL_ABBREVIATION_MAP[bare] ?? bare;
  });
  return tokens.filter(Boolean).join(" ");
}

function tokenToFlexiblePattern(rawToken: string, isInterior: boolean): string {
  const leadingPunctMatch = rawToken.match(/^([("'[\]]+)/);
  const trailingPunctMatch = rawToken.match(/([.,;:)"'\]]+)$/);
  const leading = leadingPunctMatch ? leadingPunctMatch[1] : "";
  const trailing = trailingPunctMatch ? trailingPunctMatch[1] : "";
  const coreEnd = rawToken.length - trailing.length;
  const core =
    coreEnd > leading.length ? rawToken.slice(leading.length, coreEnd) : rawToken;

  const normalizedCore = core.toLowerCase().replace(/['’]/g, "");
  if (isInterior && (normalizedCore === "&" || normalizedCore === "and")) {
    return "(?:&|and)";
  }

  let corePattern: string;
  if (ABBREVIATION_EQUIVALENTS[normalizedCore]) {
    corePattern = ABBREVIATION_EQUIVALENTS[normalizedCore];
  } else if (/^[A-Za-z]\.$/.test(core + trailing)) {
    // Initial like "R." -> match "R." or "R" with optional dot.
    corePattern = `${escapeRegExp(core)}\\.?`;
    return `${escapeRegExp(leading)}${corePattern}`;
  } else if (core.includes(".") && /^[A-Za-z0-9.]+$/.test(core)) {
    // Dotted abbreviation or initials like "A.K." / "CRL.M.C." -> allow optional spaces after dots.
    corePattern = core
      .split(".")
      .map((part) => escapeRegExp(part))
      .join("\\.[ \\t]*");
  } else {
    corePattern = escapeRegExp(core);
  }

  let trailingPattern = "";
  if (trailing) {
    if (trailing === ".") {
      // Abbreviation period may be omitted across variants ("Pvt. Ltd." vs "Pvt Ltd").
      trailingPattern = ABBREVIATION_EQUIVALENTS[normalizedCore] ? "" : "\\.?";
    } else if (trailing === ",") {
      trailingPattern = ",?";
    } else {
      trailingPattern = escapeRegExp(trailing);
    }
  }

  return `${escapeRegExp(leading)}${corePattern}${trailingPattern}`;
}

function buildFlexibleEntityRegex(normalizedEntity: string): RegExp {
  const tokens = normalizedEntity.trim().split(/[ \t]+/).filter(Boolean);
  if (tokens.length === 0) {
    return /(?!)/g;
  }
  const parts = tokens.map((token, idx) =>
    tokenToFlexiblePattern(token, idx > 0 && idx < tokens.length - 1),
  );
  // Join tokens with flexible horizontal whitespace and optional comma spacing.
  const pattern = parts.join("[ \\t]*,?[ \\t]+");
  return new RegExp(pattern, "gi");
}

function findOccurrences(text: string, normalizedEntity: string): Span[] {
  const trimmed = normalizedEntity.trim();
  if (trimmed.length < 3 || !text) return [];
  const regex = buildFlexibleEntityRegex(trimmed);
  const startsWithWord = WORD_CHAR_RE.test(trimmed[0]);
  const lastWordChar = trimmed.replace(/[.,;:]+$/g, "");
  const endsWithWord =
    lastWordChar.length > 0 &&
    WORD_CHAR_RE.test(lastWordChar[lastWordChar.length - 1]);
  const spans: Span[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const matched = match[0];
    if (!matched) {
      regex.lastIndex += 1;
      continue;
    }
    const start = match.index;
    const end = start + matched.length;
    if (startsWithWord && start > 0 && WORD_CHAR_RE.test(text[start - 1])) {
      continue;
    }
    if (endsWithWord && end < text.length && WORD_CHAR_RE.test(text[end])) {
      continue;
    }
    spans.push({ start, end, text: matched });
  }
  return spans;
}

function findExactSpans(
  text: string,
  needle: string,
): Array<{ start: number; end: number }> {
  if (!needle) return [];
  const spans: Array<{ start: number; end: number }> = [];
  let from = 0;
  while (from <= text.length - needle.length) {
    const idx = text.indexOf(needle, from);
    if (idx === -1) break;
    spans.push({ start: idx, end: idx + needle.length });
    from = idx + 1;
  }
  return spans;
}

function isValidReplacementCandidate(
  candidate: string,
  originalMatchedText: string,
  normalizedEntity: string,
): boolean {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed === originalMatchedText) return false;
  if (/[\r\n\t]/.test(trimmed)) return false;
  const maxLen = Math.max(normalizedEntity.length * 2 + 24, 160);
  if (trimmed.length < 2 || trimmed.length > maxLen) return false;
  if (!WORD_CHAR_RE.test(trimmed)) return false;

  // Reject sentence/clause punctuation that was not part of the original entity.
  for (const ch of ["?", "!", ";", ":"]) {
    if (trimmed.includes(ch) && !normalizedEntity.includes(ch)) {
      return false;
    }
  }
  if (/^[,;)]/.test(trimmed) && !/^[,;)]/.test(normalizedEntity)) {
    return false;
  }

  const origWords = normalizedEntity.split(/\s+/).filter(Boolean).length;
  const candWords = trimmed.split(/\s+/).filter(Boolean).length;
  if (candWords > Math.max(origWords + 6, origWords * 2 + 2)) {
    return false;
  }

  return true;
}

function computeSingleDiffWindow(a: string, b: string): {
  oStart: number;
  oEnd: number;
  eStart: number;
  eEnd: number;
} {
  const minLen = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  const maxSuffix = minLen - prefix;
  while (
    suffix < maxSuffix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return {
    oStart: prefix,
    oEnd: a.length - suffix,
    eStart: prefix,
    eEnd: b.length - suffix,
  };
}

function extractSingleEditCandidateForLine(
  origLine: string,
  editLine: string,
  occs: Span[],
  normalizedEntity: string,
): string | null {
  const base = computeSingleDiffWindow(origLine, editLine);
  const delta = editLine.length - origLine.length;

  for (const occ of occs) {
    let { oStart, oEnd, eStart, eEnd } = base;

    const isPureDeletion = eStart === eEnd && oEnd > oStart;
    const isPureInsertion = oStart === oEnd && eEnd > eStart;

    if (isPureDeletion) {
      while (
        oEnd > occ.end &&
        oStart > 0 &&
        eStart > 0 &&
        origLine[oStart - 1] === origLine[oEnd - 1]
      ) {
        oStart -= 1;
        oEnd -= 1;
        eStart -= 1;
        eEnd -= 1;
      }
      while (
        oStart < occ.start &&
        oEnd < origLine.length &&
        origLine[oStart] === origLine[oEnd]
      ) {
        oStart += 1;
        oEnd += 1;
        eStart += 1;
        eEnd += 1;
      }
    } else if (isPureInsertion) {
      while (
        oStart > occ.end &&
        eStart > 0 &&
        editLine[eStart - 1] === editLine[eEnd - 1]
      ) {
        oStart -= 1;
        oEnd -= 1;
        eStart -= 1;
        eEnd -= 1;
      }
      while (
        oStart < occ.start &&
        eEnd < editLine.length &&
        editLine[eStart] === editLine[eEnd]
      ) {
        oStart += 1;
        oEnd += 1;
        eStart += 1;
        eEnd += 1;
      }
    }

    const insertedText = editLine.slice(eStart, eEnd);
    const touchesInterior =
      oStart >= occ.start &&
      oEnd <= occ.end &&
      ((oStart < occ.end && oEnd > occ.start) ||
        (oStart === oEnd && oStart > occ.start && oStart < occ.end));
    const extendsEndWord =
      oStart === occ.end &&
      oEnd === occ.end &&
      insertedText.length > 0 &&
      WORD_CHAR_RE.test(insertedText[0]);
    const extendsStartWord =
      oStart === occ.start &&
      oEnd === occ.start &&
      insertedText.length > 0 &&
      WORD_CHAR_RE.test(insertedText[insertedText.length - 1]);

    if (touchesInterior || extendsEndWord || extendsStartWord) {
      const candidateEnd = occ.end + delta;
      if (candidateEnd <= occ.start || candidateEnd > editLine.length) {
        return null;
      }
      const rawCandidate = editLine.slice(occ.start, candidateEnd);
      const trimmed = rawCandidate.trim();
      if (isValidReplacementCandidate(trimmed, occ.text, normalizedEntity)) {
        return trimmed;
      }
      return null;
    }
  }

  return null;
}

function findUniqueAnchor(
  text: string,
  anchor: string,
  fromIndex: number,
): number {
  if (!anchor) return -1;
  const first = text.indexOf(anchor, fromIndex);
  if (first === -1) return -1;
  const second = text.indexOf(anchor, first + 1);
  if (second !== -1) return -1;
  return first;
}

function extractAnchoredCandidatesForLine(
  origLine: string,
  editLine: string,
  occs: Span[],
  normalizedEntity: string,
  requireOuterAnchor: boolean,
): string[] {
  const candidates: string[] = [];
  const anchorSizes = [24, 16, 10, 6];

  for (let i = 0; i < occs.length; i += 1) {
    const occ = occs[i];
    const prevBound = i > 0 ? occs[i - 1].end : 0;
    const nextBound = i + 1 < occs.length ? occs[i + 1].start : origLine.length;

    const fullLeft = origLine.slice(prevBound, occ.start);
    const fullRight = origLine.slice(occ.end, nextBound);

    let leftEnd = -1;
    let leftAnchored = false;
    if (occ.start === 0) {
      leftEnd = 0;
      leftAnchored = true;
    } else {
      for (const size of anchorSizes) {
        const slice = fullLeft.slice(-size);
        if (!slice) continue;
        if (slice.length < 4 && occ.start > slice.length) continue;
        const pos = findUniqueAnchor(editLine, slice, 0);
        if (pos !== -1) {
          leftEnd = pos + slice.length;
          leftAnchored = true;
          break;
        }
      }
    }

    if (!leftAnchored) continue;

    let rightStart = -1;
    let rightAnchored = false;
    if (occ.end === origLine.length) {
      rightStart = editLine.length;
      rightAnchored = true;
    } else {
      for (const size of anchorSizes) {
        const slice = fullRight.slice(0, size);
        if (!slice) continue;
        if (slice.length < 4 && origLine.length - occ.end > slice.length) continue;
        const pos = findUniqueAnchor(editLine, slice, leftEnd);
        if (pos !== -1) {
          rightStart = pos;
          rightAnchored = true;
          break;
        }
      }
    }

    if (!rightAnchored || rightStart <= leftEnd) continue;

    const hasSubstantialContext =
      fullLeft.trim().length >= 3 || fullRight.trim().length >= 3;
    if (requireOuterAnchor && !hasSubstantialContext) continue;

    const between = editLine.slice(leftEnd, rightStart);
    if (between === occ.text) continue;
    const intactInside = findOccurrences(between, normalizedEntity).some(
      (inner) => inner.text === occ.text,
    );
    if (intactInside) continue;

    const trimmed = between.trim();
    if (isValidReplacementCandidate(trimmed, occ.text, normalizedEntity)) {
      candidates.push(trimmed);
    }
  }

  return candidates;
}

function extractCandidatesForLinePair(
  origLine: string,
  editLine: string,
  normalizedEntity: string,
  requireOuterAnchor = false,
): string[] {
  if (origLine === editLine) return [];
  const occs = findOccurrences(origLine, normalizedEntity);
  if (occs.length === 0) return [];

  if (!requireOuterAnchor) {
    const single = extractSingleEditCandidateForLine(
      origLine,
      editLine,
      occs,
      normalizedEntity,
    );
    if (single !== null) return [single];
  }

  return extractAnchoredCandidatesForLine(
    origLine,
    editLine,
    occs,
    normalizedEntity,
    requireOuterAnchor,
  );
}

type LineHunk = {
  orig: string[];
  edit: string[];
};

function diffLineHunks(origLines: string[], editLines: string[]): LineHunk[] {
  const minLen = Math.min(origLines.length, editLines.length);
  let prefix = 0;
  while (prefix < minLen && origLines[prefix] === editLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  const maxSuffix = minLen - prefix;
  while (
    suffix < maxSuffix &&
    origLines[origLines.length - 1 - suffix] ===
      editLines[editLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const a = origLines.slice(prefix, origLines.length - suffix);
  const b = editLines.slice(prefix, editLines.length - suffix);
  if (a.length === 0 && b.length === 0) return [];
  if (a.length === 0 || b.length === 0) return [{ orig: a, edit: b }];

  if (a.length * b.length > MAX_LCS_MATRIX_CELLS) {
    return [{ orig: a, edit: b }];
  }

  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp = new Int32Array(rows * cols);

  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const idx = i * cols + j;
      if (a[i] === b[j]) {
        dp[idx] = dp[(i + 1) * cols + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * cols + j];
        const right = dp[i * cols + (j + 1)];
        dp[idx] = down >= right ? down : right;
      }
    }
  }

  const hunks: LineHunk[] = [];
  let i = 0;
  let j = 0;
  let curOrig: string[] = [];
  let curEdit: string[] = [];

  const flush = () => {
    if (curOrig.length > 0 || curEdit.length > 0) {
      hunks.push({ orig: curOrig, edit: curEdit });
      curOrig = [];
      curEdit = [];
    }
  };

  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      flush();
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      curOrig.push(a[i]);
      i += 1;
    } else {
      curEdit.push(b[j]);
      j += 1;
    }
  }
  while (i < a.length) {
    curOrig.push(a[i]);
    i += 1;
  }
  while (j < b.length) {
    curEdit.push(b[j]);
    j += 1;
  }
  flush();

  return hunks;
}

function stripOuterMarkdown(value: string): string {
  return value
    .trim()
    .replace(/^(?:\*\*|__|`|“|")+|(?:\*\*|__|`|”|")+$/g, "")
    .trim();
}

function isUsableDiscoveredValue(raw: string): boolean {
  const cleaned = stripOuterMarkdown(raw).replace(/[.,;:]+$/g, "").trim();
  if (cleaned.length < 3 || cleaned.length > 140) return false;
  if (!WORD_CHAR_RE.test(cleaned)) return false;
  if (/[\r\n\t]/.test(cleaned)) return false;
  if (/^\[.*\]$/.test(cleaned) || /^\{\{.*\}\}$/.test(cleaned)) return false;
  if (GENERIC_NON_ENTITY_VALUES.has(cleaned.toLowerCase())) return false;
  // Reject prose sentences (multiple clauses or > 14 words).
  if (/[?!;]/.test(cleaned)) return false;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length > 14) return false;
  return true;
}

function classifyFieldLabel(rawLabel: string): {
  kind: DraftEntityKind;
  label: string;
} {
  const norm = rawLabel.trim().toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ");
  if (/\b(?:client|petitioner|applicant|plaintiff|complainant|appellant|claimant)\b/.test(norm)) {
    if (/\baddress\b/.test(norm)) {
      return { kind: "client_address", label: "client address" };
    }
    return { kind: "client_name", label: "client name" };
  }
  if (/\b(?:opposing|opposite|respondent|defendant|accused|counter)\b/.test(norm)) {
    return { kind: "opposing_party", label: "opposing party" };
  }
  if (/\b(?:advocate|counsel|lawyer|attorney|signatory)\b/.test(norm)) {
    if (/\b(?:email|phone|mobile|contact|tel|fax|address|office|enrol)\b/.test(norm)) {
      return { kind: "advocate_contact", label: "advocate contact" };
    }
    return { kind: "advocate_name", label: "advocate name" };
  }
  if (/\b(?:law firm|firm name|chambers)\b/.test(norm)) {
    return { kind: "law_firm_name", label: "law firm name" };
  }
  if (/\bcnr\b/.test(norm)) {
    return { kind: "cnr_number", label: "CNR number" };
  }
  if (/\b(?:filing no|filing number|diary no|diary number|application no|application number)\b/.test(norm)) {
    return { kind: "filing_number", label: "filing number" };
  }
  if (/\b(?:filing date|date of filing|filed on)\b/.test(norm)) {
    return { kind: "filing_date", label: "filing date" };
  }
  if (/\b(?:matter no|matter number|matter code|case no|case number|suit no|petition no|appeal no|writ no)\b/.test(norm)) {
    return { kind: "matter_number", label: "matter number" };
  }
  if (/\b(?:court|tribunal|forum|bench)\b/.test(norm)) {
    return { kind: "court_name", label: "court name" };
  }
  if (/\b(?:address|registered office|residing at|office at)\b/.test(norm)) {
    return { kind: "client_address", label: "address" };
  }
  if (/\b(?:email|phone|mobile|contact|telephone)\b/.test(norm)) {
    return { kind: "advocate_contact", label: "contact details" };
  }
  const cleanLabel = norm || "repeated field";
  return { kind: "repeated_field", label: cleanLabel };
}

const CAUSE_TITLE_ROLE_LINE_RE =
  /^\.{2,}\s*(?:petitioner|applicant|plaintiff|complainant|appellant|respondent|defendant|opposite\s+party|accused|claimant)s?\b/i;

const CAUSE_TITLE_INTRO_RE =
  /^(?:IN\s+THE\s+MATTER\s+OF|BETWEEN|VERSUS|VS\.?|V\.|AND)\s*:?\s*$/i;

const COURT_HEADING_RE =
  /^\s*(?:\*\*|__)?(?:IN\s+THE\s+|BEFORE\s+THE\s+)((?:HON['’]?BLE\s+)?(?:SUPREME\s+COURT|HIGH\s+COURT|DISTRICT\s+COURT|COURT\s+OF|NATIONAL\s+COMPANY\s+LAW\s+TRIBUNAL|NCLT|NCLAT|DEBT\s+RECOVERY\s+TRIBUNAL|CONSUMER\s+DISPUTES\s+REDRESSAL|COMMERCIAL\s+COURT|SESSIONS\s+COURT|FAMILY\s+COURT|LABOUR\s+COURT|ARBITRAL\s+TRIBUNAL)[^.\n]{0,110}?)(?:\*\*|__)?\s*$/i;

const LABEL_VALUE_LINE_RE =
  /^\s*(?:[-*•]\s+)?(?:\*\*|__)?([A-Za-z][A-Za-z0-9 /.&()-]{1,42}?)(?:\*\*|__)?\s*[:：]\s*(.+?)\s*$/;

const SIGNATURE_FOR_RE =
  /^\s*(?:\*\*|__)?(?:For|Advocate\s+for|Counsel\s+for|Through)\s+(?:the\s+)?(?:Petitioner|Respondent|Applicant|Plaintiff|Defendant|Appellant)?\s*[:\-]?\s*(.+?)(?:\*\*|__)?\s*$/i;

const STRUCTURED_PATTERNS: Array<{
  kind: DraftEntityKind;
  label: string;
  regex: RegExp;
}> = [
  {
    kind: "cnr_number",
    label: "CNR number",
    regex: /\b[A-Z]{4}\d{12}\b/g,
  },
  {
    kind: "matter_number",
    label: "matter number",
    regex:
      /\b(?:(?:CS|WP|W\.P\.|CRL|O\.S\.|M\.P\.|SLP|CA|ARB|COM|MAT|C\.M\.A\.|F\.A\.O\.|R\.F\.A\.|S\.A\.)(?:\s*\([A-Za-z.]+\))?\s*(?:No\.?\s*)?\d{1,6}\s*(?:\/|of)\s*(?:19|20)\d{2}|[A-Z]{2,10}-\d{4}-\d{2,8})\b/gi,
  },
  {
    kind: "advocate_contact",
    label: "contact email",
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    kind: "advocate_contact",
    label: "contact phone",
    regex: /(?:\+91[-\s]?)?[6-9]\d{9}\b/g,
  },
  {
    kind: "filing_date",
    label: "date",
    regex:
      /\b(?:\d{1,2}[-/.]\d{1,2}[-/.](?:19|20)\d{2}|\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+(?:19|20)\d{4})\b/gi,
  },
];

/**
 * Template-agnostic discovery of repeated entities and structured fields from
 * any draft body (works across all existing and future templates and across
 * subsequent revisions even after prior renames).
 */
export function discoverRepeatedEntitiesFromBody(
  originalBody: string,
): DraftEntitySeed[] {
  if (!originalBody.trim()) return [];
  const discovered: DraftEntitySeed[] = [];
  const seenKeys = new Set<string>();

  const pushCandidate = (
    kind: DraftEntityKind,
    label: string,
    rawValue: string,
  ) => {
    const cleaned = stripOuterMarkdown(rawValue).trim();
    if (!isUsableDiscoveredValue(cleaned)) return;
    const key = canonicalEntityKey(cleaned);
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    discovered.push({ kind, label, value: cleaned });
  };

  const lines = originalBody.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;

    // 1. Markdown table rows: | Key | Value | ...
    if (line.startsWith("|") && line.endsWith("|")) {
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (cells.length >= 2 && !cells.every((c) => /^[:\-\s]+$/.test(c))) {
        const keyCell = stripOuterMarkdown(cells[0]);
        const valueCell = stripOuterMarkdown(cells[1]);
        if (keyCell && valueCell) {
          const classified = classifyFieldLabel(keyCell);
          pushCandidate(classified.kind, classified.label, valueCell);
        }
        for (let c = 2; c < cells.length; c += 1) {
          pushCandidate("repeated_field", "repeated field", cells[c]);
        }
      }
      continue;
    }

    // 2. Court heading lines: IN THE HIGH COURT OF DELHI AT NEW DELHI
    const courtMatch = line.match(COURT_HEADING_RE);
    if (courtMatch?.[1]) {
      const fullCourt = courtMatch[1].trim();
      pushCandidate("court_name", "court name", fullCourt);
      const beforeAt = fullCourt.split(/\s+AT\s+/i)[0]?.trim();
      if (beforeAt && beforeAt !== fullCourt) {
        pushCandidate("court_name", "court name", beforeAt);
      }
    }

    // 3. Structured Label: Value lines
    const lvMatch = line.match(LABEL_VALUE_LINE_RE);
    if (lvMatch?.[1] && lvMatch?.[2]) {
      const classified = classifyFieldLabel(lvMatch[1]);
      pushCandidate(classified.kind, classified.label, lvMatch[2]);
    }

    // 4. Signature block lines ("For <Entity>", "Advocate for <Entity>")
    const sigMatch = line.match(SIGNATURE_FOR_RE);
    if (sigMatch?.[1]) {
      const isAdvocate = /^(?:\*\*|__)?(?:Advocate|Counsel)\b/i.test(line);
      pushCandidate(
        isAdvocate ? "advocate_name" : "client_name",
        isAdvocate ? "advocate name" : "client name",
        sigMatch[1],
      );
    }

    // 5. Cause-title party lines before "...Petitioner" / "...Respondent"
    if (CAUSE_TITLE_ROLE_LINE_RE.test(line) && i > 0) {
      let prevIdx = i - 1;
      while (prevIdx >= 0 && !lines[prevIdx].trim()) prevIdx -= 1;
      if (prevIdx >= 0) {
        const partyLine = stripOuterMarkdown(lines[prevIdx]);
        if (!CAUSE_TITLE_INTRO_RE.test(partyLine)) {
          const isOpposing = /respondent|defendant|opposite|accused/i.test(line);
          pushCandidate(
            isOpposing ? "opposing_party" : "client_name",
            isOpposing ? "opposing party" : "client name",
            partyLine,
          );
        }
      }
    }
  }

  // 6. High-precision identifier, contact, and date patterns
  for (const { kind, label, regex } of STRUCTURED_PATTERNS) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(originalBody)) !== null) {
      if (m[0]) pushCandidate(kind, label, m[0]);
    }
  }

  return discovered;
}

function pushSeedString(
  out: DraftEntitySeed[],
  seen: Set<string>,
  kind: DraftEntityKind,
  label: string,
  value: unknown,
) {
  if (typeof value !== "string") return;
  const trimmed = value.trim();
  if (trimmed.length < 3 || trimmed.length > 160) return;
  if (GENERIC_NON_ENTITY_VALUES.has(trimmed.toLowerCase())) return;
  const key = canonicalEntityKey(trimmed);
  if (!key || seen.has(key)) return;
  seen.add(key);
  out.push({ kind, label, value: trimmed });
}

export type MatterEntitySeedSource = {
  matter?: {
    client_name?: string | null;
    opposing_party?: string | null;
    court_name?: string | null;
    case_number?: string | null;
    matter_code?: string | null;
    temporary_e_case_number?: string | null;
    cnr_number?: string | null;
    responsible_lawyer_name?: string | null;
    responsible_lawyer_email?: string | null;
  } | null;
  assignee?: {
    full_name?: string | null;
    email?: string | null;
  } | null;
  companyName?: string | null;
  contextManifest?: Record<string, unknown> | null;
};

/**
 * Collects all known entity/field seeds from matter metadata, workspace
 * assignee, firm name, and draft context manifest (supports both Matter drafts
 * and IP pleading drafts).
 */
export function buildDraftEntitySeeds(
  source: MatterEntitySeedSource,
): DraftEntitySeed[] {
  const out: DraftEntitySeed[] = [];
  const seen = new Set<string>();
  const matter = source.matter;
  const manifest = source.contextManifest ?? {};

  pushSeedString(out, seen, "client_name", "client name", matter?.client_name);
  pushSeedString(out, seen, "client_name", "client name", manifest.client_name);
  pushSeedString(
    out,
    seen,
    "opposing_party",
    "opposing party",
    matter?.opposing_party,
  );
  pushSeedString(
    out,
    seen,
    "opposing_party",
    "opposing party",
    manifest.opposing_party,
  );
  pushSeedString(
    out,
    seen,
    "advocate_name",
    "advocate name",
    matter?.responsible_lawyer_name,
  );
  pushSeedString(
    out,
    seen,
    "advocate_name",
    "advocate name",
    source.assignee?.full_name,
  );
  pushSeedString(
    out,
    seen,
    "advocate_name",
    "advocate name",
    manifest.advocate_name,
  );
  pushSeedString(
    out,
    seen,
    "advocate_name",
    "advocate name",
    manifest.counsel_name,
  );
  pushSeedString(
    out,
    seen,
    "law_firm_name",
    "law firm name",
    source.companyName,
  );
  pushSeedString(
    out,
    seen,
    "law_firm_name",
    "law firm name",
    manifest.law_firm_name,
  );
  pushSeedString(
    out,
    seen,
    "law_firm_name",
    "law firm name",
    manifest.company_name,
  );
  pushSeedString(
    out,
    seen,
    "matter_number",
    "matter number",
    matter?.case_number,
  );
  pushSeedString(
    out,
    seen,
    "matter_number",
    "matter number",
    matter?.matter_code,
  );
  pushSeedString(
    out,
    seen,
    "matter_number",
    "matter number",
    matter?.temporary_e_case_number,
  );
  pushSeedString(
    out,
    seen,
    "matter_number",
    "matter number",
    manifest.case_number,
  );
  pushSeedString(
    out,
    seen,
    "matter_number",
    "matter number",
    manifest.matter_code,
  );
  pushSeedString(
    out,
    seen,
    "cnr_number",
    "CNR number",
    matter?.cnr_number,
  );
  pushSeedString(out, seen, "cnr_number", "CNR number", manifest.cnr_number);
  pushSeedString(out, seen, "court_name", "court name", matter?.court_name);
  pushSeedString(out, seen, "court_name", "court name", manifest.court_name);
  pushSeedString(
    out,
    seen,
    "filing_number",
    "filing number",
    manifest.filing_number,
  );
  pushSeedString(
    out,
    seen,
    "filing_date",
    "filing date",
    manifest.filing_date,
  );
  pushSeedString(
    out,
    seen,
    "client_address",
    "client address",
    manifest.client_address,
  );
  pushSeedString(
    out,
    seen,
    "advocate_contact",
    "advocate contact",
    matter?.responsible_lawyer_email,
  );
  pushSeedString(
    out,
    seen,
    "advocate_contact",
    "advocate contact",
    source.assignee?.email,
  );
  pushSeedString(
    out,
    seen,
    "advocate_contact",
    "advocate contact",
    manifest.advocate_contact,
  );
  pushSeedString(
    out,
    seen,
    "advocate_contact",
    "advocate contact",
    manifest.advocate_email,
  );
  pushSeedString(
    out,
    seen,
    "advocate_contact",
    "advocate contact",
    manifest.advocate_phone,
  );

  // IP drafting context manifest support (`parties[]` and `identifiers[]`).
  if (Array.isArray(manifest.parties)) {
    for (const party of manifest.parties) {
      if (!party || typeof party !== "object") continue;
      const rec = party as Record<string, unknown>;
      const role = typeof rec.role === "string" ? rec.role.toLowerCase() : "";
      const isOpposing = /opponent|respondent|defendant/.test(role);
      pushSeedString(
        out,
        seen,
        isOpposing ? "opposing_party" : "client_name",
        isOpposing ? "opposing party" : "party name",
        rec.name,
      );
    }
  }
  if (Array.isArray(manifest.identifiers)) {
    for (const ident of manifest.identifiers) {
      if (!ident || typeof ident !== "object") continue;
      const rec = ident as Record<string, unknown>;
      pushSeedString(
        out,
        seen,
        "filing_number",
        "filing number",
        rec.value,
      );
    }
  }

  return out;
}

function detectUnambiguousRename(
  originalBody: string,
  editedBody: string,
  hunks: LineHunk[],
  entityValue: string,
): { updatedValue: string; editedCount: number } | null {
  const normalized = entityValue.trim();
  if (normalized.length < 3) return null;

  const originalMatches = findOccurrences(originalBody, normalized);
  if (originalMatches.length < 2) return null;

  const candidates: string[] = [];
  for (const hunk of hunks) {
    if (hunk.orig.length === 0 || hunk.edit.length === 0) {
      continue;
    }
    if (hunk.orig.length === hunk.edit.length) {
      for (let k = 0; k < hunk.orig.length; k += 1) {
        candidates.push(
          ...extractCandidatesForLinePair(hunk.orig[k], hunk.edit[k], normalized),
        );
      }
    } else {
      for (const origLine of hunk.orig) {
        if (findOccurrences(origLine, normalized).length === 0) continue;
        for (const editLine of hunk.edit) {
          candidates.push(
            ...extractCandidatesForLinePair(origLine, editLine, normalized, true),
          );
        }
      }
    }
  }

  if (candidates.length === 0) return null;
  const uniqueCandidates = Array.from(new Set(candidates));
  if (uniqueCandidates.length !== 1) return null;

  return {
    updatedValue: uniqueCandidates[0],
    editedCount: candidates.length,
  };
}

/**
 * Synchronizes all unambiguously edited repeated entities and fields in
 * `editedBody` relative to `originalBody`.
 */
export function syncEditedEntitiesInDraftBody(
  originalBody: string,
  editedBody: string,
  seeds: DraftEntitySeed[],
  options: DraftEntitySyncOptions = {},
): DraftEntitySyncResult {
  const unchanged: DraftEntitySyncResult = {
    body: editedBody,
    replacementsApplied: 0,
    changes: [],
  };
  if (!originalBody || originalBody === editedBody) {
    return unchanged;
  }

  const discoverFromBody = options.discoverFromBody !== false;

  // Merge explicit seeds (higher label priority) + body-discovered repeated entities.
  const merged: DraftEntitySeed[] = [];
  const seenKeys = new Set<string>();
  for (const seed of seeds) {
    const trimmed = seed.value?.trim() ?? "";
    if (trimmed.length < 3) continue;
    const key = canonicalEntityKey(trimmed);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    merged.push({ ...seed, value: trimmed });
  }
  if (discoverFromBody) {
    for (const disc of discoverRepeatedEntitiesFromBody(originalBody)) {
      const key = canonicalEntityKey(disc.value);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      merged.push(disc);
    }
  }
  if (merged.length === 0) {
    return unchanged;
  }

  // Evaluate longest values first so full entity names beat shorter substrings.
  merged.sort((a, b) => b.value.length - a.value.length);

  const origLines = originalBody.split("\n");
  const editLines = editedBody.split("\n");
  const hunks = diffLineHunks(origLines, editLines);
  if (hunks.length === 0) {
    return unchanged;
  }

  const detected: Array<{
    seed: DraftEntitySeed;
    updatedValue: string;
    editedCount: number;
  }> = [];

  for (const seed of merged) {
    // Skip shorter seeds strictly subsumed by an already-detected longer entity edit.
    const alreadySubsumed = detected.some((entry) =>
      findOccurrences(entry.seed.value, seed.value).length > 0,
    );
    if (alreadySubsumed) continue;

    const match = detectUnambiguousRename(
      originalBody,
      editedBody,
      hunks,
      seed.value,
    );
    if (match) {
      detected.push({
        seed,
        updatedValue: match.updatedValue,
        editedCount: match.editedCount,
      });
    }
  }

  if (detected.length === 0) {
    return unchanged;
  }

  let workingBody = editedBody;
  let totalReplacements = 0;
  const changes: SyncedDraftEntityChange[] = [];

  for (const { seed, updatedValue, editedCount } of detected) {
    const remainingMatches = findOccurrences(workingBody, seed.value);
    if (remainingMatches.length === 0) continue;

    const existingUpdatedSpans = findExactSpans(workingBody, updatedValue);
    const toReplace = remainingMatches.filter((span) => {
      if (span.text === updatedValue) return false;
      const alreadyInsideUpdated = existingUpdatedSpans.some(
        (existing) => existing.start <= span.start && span.end <= existing.end,
      );
      return !alreadyInsideUpdated;
    });

    if (toReplace.length === 0) continue;

    let rebuilt = "";
    let cursor = 0;
    for (const span of toReplace) {
      rebuilt += workingBody.slice(cursor, span.start);
      rebuilt += updatedValue;
      cursor = span.end;
    }
    rebuilt += workingBody.slice(cursor);
    workingBody = rebuilt;
    totalReplacements += toReplace.length;
    changes.push({
      kind: seed.kind,
      label: seed.label,
      previousValue: seed.value,
      updatedValue,
      replacementsApplied: toReplace.length,
      totalOccurrencesUpdated: toReplace.length + editedCount,
    });
  }

  if (changes.length === 0) {
    return unchanged;
  }

  return {
    body: workingBody,
    replacementsApplied: totalReplacements,
    changes,
  };
}

/**
 * Formats a concise, user-facing banner/toast notice for synchronized draft
 * entities, preserving exact legacy copy when only client name is updated.
 */
export function formatDraftEntitySyncNotice(
  result: DraftEntitySyncResult,
): string | null {
  if (result.replacementsApplied <= 0 || result.changes.length === 0) {
    return null;
  }
  if (result.changes.length === 1) {
    const only = result.changes[0];
    return `Updated ${only.totalOccurrencesUpdated} occurrences of ${only.label} in draft body (matter and client records unchanged).`;
  }
  const labels = Array.from(new Set(result.changes.map((c) => c.label)));
  const total = result.changes.reduce(
    (sum, item) => sum + item.totalOccurrencesUpdated,
    0,
  );
  return `Updated ${total} occurrences across ${labels.join(", ")} in draft body (matter and client records unchanged).`;
}
