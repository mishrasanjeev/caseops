/**
 * Client PAN and GSTIN: the same rules the server applies on write
 * (apps/api/src/caseops_api/schemas/clients.py, PAN_PATTERN / GSTIN_PATTERN).
 *
 * A value is trimmed and upper-cased; blank means "not recorded". The server
 * checks only the fields a request sends, so an edit form must send PAN or
 * GSTIN only when the user changed it: a value stored before validation
 * existed then survives unrelated edits.
 */

export const PAN_MAX_LENGTH = 10;
export const GSTIN_MAX_LENGTH = 15;

const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN_PATTERN = /^[0-9]{2}[0-9A-Z]{13}$/;
const VALID_GST_STATE_CODES = new Set([
  ...Array.from({ length: 38 }, (_, i) => String(i + 1).padStart(2, "0")),
  "97",
  "99",
]);

export const PAN_HINT = "10 characters: 5 letters, 4 digits, then 1 letter (for example ABCDE1234F).";
export const GSTIN_HINT = "15 characters: a 2-digit state code, then 13 letters or digits.";

export type IdentifierParse = { ok: true; value: string | null } | { ok: false; error: string };

function parse(text: string, pattern: RegExp, label: string, hint: string): IdentifierParse {
  const value = text.trim().toUpperCase();
  if (!value) return { ok: true, value: null };
  if (!pattern.test(value)) return { ok: false, error: `${label} must be ${hint}` };
  return { ok: true, value };
}

export function parsePan(text: string): IdentifierParse {
  return parse(text, PAN_PATTERN, "PAN", PAN_HINT);
}

export function parseGstin(text: string): IdentifierParse {
  const base = parse(text, GSTIN_PATTERN, "GSTIN", GSTIN_HINT);
  if (!base.ok || base.value === null) return base;
  if (!VALID_GST_STATE_CODES.has(base.value.slice(0, 2)) || !/[A-Z]/.test(base.value.slice(2))) {
    return { ok: false, error: `GSTIN must be ${GSTIN_HINT}` };
  }
  return base;
}

/** The server's ClientTypeLiteral, in picker order. */
export const CLIENT_TYPE_OPTIONS = [
  { value: "individual", label: "Individual" },
  { value: "corporate", label: "Corporate" },
  { value: "government", label: "Government" },
  { value: "nonprofit", label: "Nonprofit" },
] as const;

/** Server bounds (ClientCreateRequest / ClientUpdateRequest). */
export const CLIENT_NAME_MIN_LENGTH = 2;
export const CLIENT_NAME_MAX_LENGTH = 255;
export const CLIENT_NOTES_MAX_LENGTH = 4000;
