/**
 * Propagates a single edited client-name change across all remaining
 * occurrences in a draft body on save (BUG-10).
 *
 * Strictly scoped to the draft body text — never mutates matter, client,
 * party, or metadata records.
 */

export type ClientNameSyncResult = {
  body: string;
  replacementsApplied: number;
  updatedName: string | null;
};

type Span = {
  start: number;
  end: number;
  text: string;
};

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const MAX_LCS_MATRIX_CELLS = 160_000;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildClientNameRegex(normalizedClient: string): RegExp {
  const escaped = escapeRegExp(normalizedClient).replace(/[ \t]+/g, "[ \\t]+");
  return new RegExp(escaped, "gi");
}

function findOccurrences(text: string, normalizedClient: string): Span[] {
  if (normalizedClient.length < 3 || !text) return [];
  const regex = buildClientNameRegex(normalizedClient);
  const startsWithWord = WORD_CHAR_RE.test(normalizedClient[0]);
  const endsWithWord = WORD_CHAR_RE.test(
    normalizedClient[normalizedClient.length - 1],
  );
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

function findExactSpans(text: string, needle: string): Array<{ start: number; end: number }> {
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
  normalizedClient: string,
): boolean {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed === originalMatchedText) return false;
  if (/[\r\n\t]/.test(trimmed)) return false;
  const maxLen = Math.max(normalizedClient.length * 2 + 20, 120);
  if (trimmed.length < 2 || trimmed.length > maxLen) return false;
  if (!WORD_CHAR_RE.test(trimmed)) return false;

  // Reject sentence/clause punctuation that was not part of the original name.
  for (const ch of ["?", "!", ";", ":"]) {
    if (trimmed.includes(ch) && !normalizedClient.includes(ch)) {
      return false;
    }
  }
  if (/^[,;)]/.test(trimmed) && !/^[,;)]/.test(normalizedClient)) {
    return false;
  }

  const origWords = normalizedClient.split(/\s+/).filter(Boolean).length;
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
  normalizedClient: string,
): string | null {
  const base = computeSingleDiffWindow(origLine, editLine);
  const delta = editLine.length - origLine.length;

  for (const occ of occs) {
    let { oStart, oEnd, eStart, eEnd } = base;

    // Resolve LCP/LCS tie-breaking on repeated boundary chars (such as a space
    // before a deleted suffix like " Ltd. ") by shifting pure deletions or pure
    // insertions inward toward the occurrence span.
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
      if (isValidReplacementCandidate(trimmed, occ.text, normalizedClient)) {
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
  normalizedClient: string,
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
    const intactInside = findOccurrences(between, normalizedClient).some(
      (inner) => inner.text === occ.text,
    );
    if (intactInside) continue;

    const trimmed = between.trim();
    if (isValidReplacementCandidate(trimmed, occ.text, normalizedClient)) {
      candidates.push(trimmed);
    }
  }

  return candidates;
}

function extractCandidatesForLinePair(
  origLine: string,
  editLine: string,
  normalizedClient: string,
  requireOuterAnchor = false,
): string[] {
  if (origLine === editLine) return [];
  const occs = findOccurrences(origLine, normalizedClient);
  if (occs.length === 0) return [];

  if (!requireOuterAnchor) {
    const single = extractSingleEditCandidateForLine(
      origLine,
      editLine,
      occs,
      normalizedClient,
    );
    if (single !== null) return [single];
  }

  return extractAnchoredCandidatesForLine(
    origLine,
    editLine,
    occs,
    normalizedClient,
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

/**
 * Detects if the user edited one (or more, consistently) occurrences of the
 * matter's client name in `editedBody` relative to `originalBody`, and if so
 * replaces every remaining unedited case-insensitive occurrence of
 * `clientName` in `editedBody` with the updated name.
 */
export function syncEditedClientNameInDraftBody(
  originalBody: string,
  editedBody: string,
  clientName: string | null | undefined,
): ClientNameSyncResult {
  const unchanged: ClientNameSyncResult = {
    body: editedBody,
    replacementsApplied: 0,
    updatedName: null,
  };

  const normalizedClient = clientName?.trim() ?? "";
  if (normalizedClient.length < 3 || originalBody === editedBody) {
    return unchanged;
  }

  const originalMatches = findOccurrences(originalBody, normalizedClient);
  if (originalMatches.length < 2) {
    return unchanged;
  }

  const origLines = originalBody.split("\n");
  const editLines = editedBody.split("\n");
  const hunks = diffLineHunks(origLines, editLines);

  const candidates: string[] = [];
  for (const hunk of hunks) {
    if (hunk.orig.length === 0 || hunk.edit.length === 0) {
      // Pure line insertion or full line/paragraph deletion — never treat as a rename.
      continue;
    }
    if (hunk.orig.length === hunk.edit.length) {
      for (let k = 0; k < hunk.orig.length; k += 1) {
        candidates.push(
          ...extractCandidatesForLinePair(
            hunk.orig[k],
            hunk.edit[k],
            normalizedClient,
          ),
        );
      }
    } else {
      for (const origLine of hunk.orig) {
        if (findOccurrences(origLine, normalizedClient).length === 0) continue;
        for (const editLine of hunk.edit) {
          candidates.push(
            ...extractCandidatesForLinePair(
              origLine,
              editLine,
              normalizedClient,
              true,
            ),
          );
        }
      }
    }
  }

  const uniqueCandidates = Array.from(new Set(candidates));
  if (uniqueCandidates.length !== 1) {
    return unchanged;
  }

  const updatedName = uniqueCandidates[0];
  const remainingMatches = findOccurrences(editedBody, normalizedClient);
  if (remainingMatches.length === 0) {
    return unchanged;
  }

  const existingUpdatedSpans = findExactSpans(editedBody, updatedName);
  const toReplace = remainingMatches.filter((match) => {
    if (match.text === updatedName) return false;
    const alreadyInsideUpdated = existingUpdatedSpans.some(
      (span) => span.start <= match.start && match.end <= span.end,
    );
    return !alreadyInsideUpdated;
  });

  if (toReplace.length === 0) {
    return unchanged;
  }

  let rebuilt = "";
  let cursor = 0;
  for (const span of toReplace) {
    rebuilt += editedBody.slice(cursor, span.start);
    rebuilt += updatedName;
    cursor = span.end;
  }
  rebuilt += editedBody.slice(cursor);

  return {
    body: rebuilt,
    replacementsApplied: toReplace.length,
    updatedName,
  };
}
