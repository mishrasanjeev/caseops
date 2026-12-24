/**
 * Shared frontend field-level validators mirroring
 * `apps/api/src/caseops_api/services/field_validation.py`.
 *
 * Keeps create and edit forms across Matters, Clients, Court Orders, Strategy,
 * Communications, Contracts, Playbooks, Obligations, Outside Counsel, Billing
 * Profiles, Teams, and Drafting consistent without rejecting legitimate Indian
 * legal names, entity suffixes, or case numbers.
 */

const LETTER_RE = /\p{L}/u;
const ALNUM_RE = /[\p{L}\p{N}]/u;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const REPEATED_GARBAGE_SINGLE_RE = /[@#$%!*?^~]{2,}/;
const REPEATED_GARBAGE_MULTI_RE = /[@$%^~]{2,}|[@#$%!^~]{3,}/;
const MARKDOWN_HEADING_PREFIX_RE = /^[ \t]*(?:>[ \t]*)?#{1,6}(?=[ \t]+\S)/gm;
const WORKFLOW_STEP_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,79}$/;
const DISALLOWED_NAME_SYMBOL_RE = /[@#$%!*?^~<>{}\[\]|\\\"`=+]/;
const REPEATED_NAME_PUNCT_RE = /[.,'\-&/]{3,}/;
const REPEATED_CASE_PUNCT_RE = /[./()\-:,&'#]{3,}/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const PHONE_ALLOWED_RE = /^\+?[0-9][0-9\s\-().]{6,22}[0-9]$/;
const POSTAL_INDIA_RE = /^[1-9][0-9]{5}$/;
const POSTAL_GENERIC_RE = /^[A-Za-z0-9][A-Za-z0-9\s\-]{2,11}$/;
const CNR_STANDARD_RE = /^[A-Z]{4}[0-9]{10,14}$/;
const CNR_FALLBACK_RE = /^[A-Z0-9]{8,24}$/;
const CASE_NUMBER_RE = /^[A-Za-z0-9][A-Za-z0-9\s./()\-:,&'#]{1,119}$/;
const INVOICE_PREFIX_RE = /^[A-Za-z0-9][A-Za-z0-9\-_/]{0,23}$/;
const SAC_HSN_RE = /^[0-9]{4,8}$/;
const TEAM_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STRATEGY_TITLE_RE = /^[A-Za-z0-9\s.\-/():&',]+$/;
const MIN_CALENDAR_YEAR = 1900;
const MAX_CALENDAR_YEAR = 2100;

export const AMBIGUOUS_JURISDICTION_CODES = new Set(["SC", "MH", "TN", "CH"]);

export function hasLetter(value: string): boolean {
  return LETTER_RE.test(value);
}

export function isNumericOrSymbolOnly(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && !LETTER_RE.test(trimmed);
}

export function meaningfulTextError(
  value: string | null | undefined,
  label: string,
  opts: { required?: boolean; minLength?: number; maxLength?: number; allowMultiline?: boolean } = {},
): string | null {
  const { required = false, minLength = 2, maxLength, allowMultiline = false } = opts;
  const trimmed = (value ?? "").trim();
  if (!trimmed) {
    return required ? `${label} is required.` : null;
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return `${label} contains unsupported control characters.`;
  }
  if (trimmed.length < minLength) {
    return `${label} must be at least ${minLength} characters.`;
  }
  if (maxLength !== undefined && trimmed.length > maxLength) {
    return `${label} must be at most ${maxLength} characters.`;
  }
  if (!LETTER_RE.test(trimmed)) {
    return `${label} must contain letters and cannot be only numbers or special characters.`;
  }
  const garbageTarget = allowMultiline ? trimmed.replace(MARKDOWN_HEADING_PREFIX_RE, "") : trimmed;
  const garbageRe = allowMultiline ? REPEATED_GARBAGE_MULTI_RE : REPEATED_GARBAGE_SINGLE_RE;
  if (garbageRe.test(garbageTarget)) {
    return `${label} contains unsupported repeated special characters.`;
  }
  return null;
}

export function workflowStepIdError(
  value: string | null | undefined,
  label = "Step ID",
): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) {
    return `${label} is required.`;
  }
  if (!WORKFLOW_STEP_ID_RE.test(trimmed)) {
    return `${label} must start with a letter and use only letters, numbers, underscores, or hyphens.`;
  }
  return null;
}

export function personOrOrgNameError(
  value: string | null | undefined,
  label: string,
  opts: { required?: boolean; minLength?: number; maxLength?: number; minLetters?: number } = {},
): string | null {
  const baseErr = meaningfulTextError(value, label, {
    required: opts.required ?? false,
    minLength: opts.minLength ?? 2,
    maxLength: opts.maxLength ?? 255,
    allowMultiline: false,
  });
  if (baseErr) return baseErr;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (DISALLOWED_NAME_SYMBOL_RE.test(trimmed) || REPEATED_NAME_PUNCT_RE.test(trimmed)) {
    return `${label} contains unsupported special characters; use letters, spaces, and standard name punctuation.`;
  }
  const minLetters = opts.minLetters ?? 1;
  if (minLetters > 1) {
    const letterCount = (trimmed.match(/\p{L}/gu) ?? []).length;
    if (letterCount < minLetters) {
      return `${label} must contain at least ${minLetters} letters and cannot be only numbers or special characters.`;
    }
  }
  return null;
}

const EMPLOYEE_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9\-_./ ]{0,79}$/;
const REPEATED_CODE_PUNCT_RE = /[\-_./]{3,}/;

export function employeeCodeError(
  value: string | null | undefined,
  label = "Employee code",
): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return `${label} contains unsupported control characters.`;
  }
  if (trimmed.length > 80) {
    return `${label} must be at most 80 characters.`;
  }
  if (
    !EMPLOYEE_CODE_RE.test(trimmed) ||
    !ALNUM_RE.test(trimmed) ||
    REPEATED_CODE_PUNCT_RE.test(trimmed)
  ) {
    return `${label} must start with a letter or digit and use only letters, digits, spaces, hyphens, underscores, dots, or slashes.`;
  }
  return null;
}

export function placeNameError(
  value: string | null | undefined,
  label: string,
  opts: { required?: boolean; minLength?: number; maxLength?: number } = {},
): string | null {
  const baseErr = meaningfulTextError(value, label, {
    required: opts.required ?? false,
    minLength: opts.minLength ?? 2,
    maxLength: opts.maxLength ?? 120,
    allowMultiline: false,
  });
  if (baseErr) return baseErr;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (DISALLOWED_NAME_SYMBOL_RE.test(trimmed) || REPEATED_NAME_PUNCT_RE.test(trimmed)) {
    return `${label} contains unsupported special characters; enter a valid place name.`;
  }
  return null;
}

export function addressTextError(
  value: string | null | undefined,
  label: string,
  opts: { required?: boolean; minLength?: number; maxLength?: number } = {},
): string | null {
  const { required = false, minLength = 2, maxLength = 255 } = opts;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (CONTROL_CHAR_RE.test(trimmed)) return `${label} contains unsupported control characters.`;
  if (trimmed.length < minLength) return `${label} must be at least ${minLength} characters.`;
  if (trimmed.length > maxLength) return `${label} must be at most ${maxLength} characters.`;
  if (!LETTER_RE.test(trimmed)) {
    return `${label} must include letters and cannot be only numbers or special characters.`;
  }
  if (REPEATED_GARBAGE_SINGLE_RE.test(trimmed)) {
    return `${label} contains unsupported repeated special characters.`;
  }
  return null;
}

export function emailError(
  value: string | null | undefined,
  label = "Email",
  required = false,
): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (trimmed.length > 254 || !EMAIL_RE.test(trimmed)) {
    return `Enter a valid ${label.toLowerCase()} address.`;
  }
  const atIndex = trimmed.indexOf("@");
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (
    !local ||
    !domain ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    domain.includes("..") ||
    domain.split(".").some((part) => !part || part.startsWith("-") || part.endsWith("-"))
  ) {
    return `Enter a valid ${label.toLowerCase()} address.`;
  }
  return null;
}

export function phoneError(
  value: string | null | undefined,
  label = "Phone",
  required = false,
): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (/[A-Za-z]/.test(trimmed)) return `${label} cannot contain letters.`;
  const digits = trimmed.replace(/\D/g, "");
  if (
    digits.length < 7 ||
    digits.length > 15 ||
    /^0+$/.test(digits) ||
    !PHONE_ALLOWED_RE.test(trimmed)
  ) {
    return `Enter a valid ${label.toLowerCase()} with 7 to 15 digits (optional + country code).`;
  }
  return null;
}

export function postalCodeError(
  value: string | null | undefined,
  country?: string | null,
  label = "Postal code",
): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  const norm = (country ?? "India").trim().toLowerCase();
  if (norm === "" || norm === "india" || norm === "in") {
    return POSTAL_INDIA_RE.test(trimmed) ? null : `${label} must be a valid 6-digit Indian PIN code.`;
  }
  return POSTAL_GENERIC_RE.test(trimmed) ? null : `Enter a valid ${label.toLowerCase()}.`;
}

export function cnrError(value: string | null | undefined): string | null {
  const cleaned = (value ?? "").trim().replace(/[\s\-_./]/g, "").toUpperCase();
  if (!cleaned) return null;
  const hasAlpha = /[A-Z]/.test(cleaned);
  const hasVariety = new Set(cleaned).size >= 2;
  if (
    !(CNR_STANDARD_RE.test(cleaned) || (CNR_FALLBACK_RE.test(cleaned) && hasAlpha && hasVariety))
  ) {
    return "CNR number must be 8 to 24 alphanumeric characters containing letters (e.g. DLHC010317282019).";
  }
  return null;
}

export function caseNumberError(value: string | null | undefined, label = "Case number"): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  const alnumCount = (trimmed.match(/[A-Za-z0-9]/g) ?? []).length;
  if (
    !CASE_NUMBER_RE.test(trimmed) ||
    alnumCount < 2 ||
    REPEATED_CASE_PUNCT_RE.test(trimmed)
  ) {
    return `${label} must contain letters or digits and permitted separators (/, -, ., (, )).`;
  }
  return null;
}

export function invoicePrefixError(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim().toUpperCase();
  if (!trimmed) return "Invoice prefix is required.";
  if (!INVOICE_PREFIX_RE.test(trimmed) || !/[A-Z]/.test(trimmed)) {
    return "Invoice prefix must include a letter and use only letters, digits, hyphens, underscores, or slashes.";
  }
  return null;
}

export function sacHsnError(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (!SAC_HSN_RE.test(trimmed)) {
    return "SAC/HSN code must be 4 to 8 digits (e.g. 998211).";
  }
  return null;
}

export function teamNameError(value: string | null | undefined): string | null {
  return meaningfulTextError(value, "Team name", { required: true, minLength: 2, maxLength: 120 });
}

export function teamSlugError(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  if (trimmed.length < 2 || trimmed.length > 80) {
    return "Team slug must be between 2 and 80 characters.";
  }
  if (trimmed !== trimmed.toLowerCase()) {
    return "Team slug must contain only lowercase letters, digits, and single hyphens.";
  }
  if (trimmed.startsWith("-") || trimmed.endsWith("-") || trimmed.includes("--")) {
    return "Team slug cannot start or end with a hyphen or contain consecutive hyphens.";
  }
  if (!TEAM_SLUG_RE.test(trimmed)) {
    return "Team slug must contain only lowercase letters, digits, and single hyphens.";
  }
  return null;
}

export function strategyTitleError(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  if (trimmed.length < 8) return "Strategy plan title must be at least 8 characters.";
  if (trimmed.length > 255) return "Strategy plan title must be at most 255 characters.";
  if (!LETTER_RE.test(trimmed)) {
    return "Strategy plan title must contain letters and cannot be only numbers or special characters.";
  }
  if (!STRATEGY_TITLE_RE.test(trimmed)) {
    return "Strategy plan title contains unsupported special characters.";
  }
  return null;
}

export function csvJurisdictionsError(raw: string | null | undefined): string | null {
  const parts = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const item of parts) {
    if (item.length < 2 || !LETTER_RE.test(item)) {
      return `Jurisdiction "${item}" must be a valid jurisdiction or country name.`;
    }
    if (AMBIGUOUS_JURISDICTION_CODES.has(item.toUpperCase())) {
      return `Use the full country or court name instead of the ambiguous code "${item}".`;
    }
  }
  return null;
}

export function csvPracticeAreasError(raw: string | null | undefined): string | null {
  const parts = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const item of parts) {
    if (item.length < 2 || !LETTER_RE.test(item)) {
      return `Practice area "${item}" must contain letters and cannot be only numbers or symbols.`;
    }
  }
  return null;
}

export function validCalendarDateError(
  value: string | null | undefined,
  label = "Date",
  opts: { required?: boolean } = {},
): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return opts.required ? `${label} is required.` : null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return `Enter a valid ${label.toLowerCase()}.`;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < MIN_CALENDAR_YEAR || year > MAX_CALENDAR_YEAR) {
    return `${label} must be between ${MIN_CALENDAR_YEAR} and ${MAX_CALENDAR_YEAR}.`;
  }
  const dt = new Date(year, month - 1, day);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return `${label} is not a valid calendar date.`;
  }
  return null;
}

const DISALLOWED_IP_ID_RE = /[@#$%!*?^~;<>{}\[\]|\\"'`=+,]/;
const REPEATED_GARBAGE_RE = /[@#$%!*?]{2,}/;
const ISO_CURRENCY_RE = /^[A-Z]{3}$/;
const POSITIVE_DECIMAL_RE = /^\d+(?:\.\d+)?$/;

export const VALID_IP_JURISDICTION_CODES = new Set([
  "AD", "AE", "AF", "AG", "AI", "AL", "AM", "AO", "AQ", "AR", "AS", "AT", "AU", "AW", "AX",
  "AZ", "BA", "BB", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BL", "BM", "BN", "BO", "BQ",
  "BR", "BS", "BT", "BV", "BW", "BY", "BZ", "CA", "CC", "CD", "CF", "CG", "CH", "CI", "CK",
  "CL", "CM", "CN", "CO", "CR", "CU", "CV", "CW", "CX", "CY", "CZ", "DE", "DJ", "DK", "DM",
  "DO", "DZ", "EC", "EE", "EG", "EH", "ER", "ES", "ET", "FI", "FJ", "FK", "FM", "FO", "FR",
  "GA", "GB", "GD", "GE", "GF", "GG", "GH", "GI", "GL", "GM", "GN", "GP", "GQ", "GR", "GS",
  "GT", "GU", "GW", "GY", "HK", "HM", "HN", "HR", "HT", "HU", "ID", "IE", "IL", "IM", "IN",
  "IO", "IQ", "IR", "IS", "IT", "JE", "JM", "JO", "JP", "KE", "KG", "KH", "KI", "KM", "KN",
  "KP", "KR", "KW", "KY", "KZ", "LA", "LB", "LC", "LI", "LK", "LR", "LS", "LT", "LU", "LV",
  "LY", "MA", "MC", "MD", "ME", "MF", "MG", "MH", "MK", "ML", "MM", "MN", "MO", "MP", "MQ",
  "MR", "MS", "MT", "MU", "MV", "MW", "MX", "MY", "MZ", "NA", "NC", "NE", "NF", "NG", "NI",
  "NL", "NO", "NP", "NR", "NU", "NZ", "OM", "PA", "PE", "PF", "PG", "PH", "PK", "PL", "PM",
  "PN", "PR", "PS", "PT", "PW", "PY", "QA", "RE", "RO", "RS", "RU", "RW", "SA", "SB", "SC",
  "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM", "SN", "SO", "SR", "SS", "ST", "SV",
  "SX", "SY", "SZ", "TC", "TD", "TF", "TG", "TH", "TJ", "TK", "TL", "TM", "TN", "TO", "TR",
  "TT", "TV", "TW", "TZ", "UA", "UG", "UM", "US", "UY", "UZ", "VA", "VC", "VE", "VG", "VI",
  "VN", "VU", "WF", "WS", "YE", "YT", "ZA", "ZM", "ZW",
  "AP", "BX", "EA", "EM", "EP", "EU", "GC", "IB", "OA", "QZ", "WO", "XN", "XV",
]);

export function ipIdentifierError(
  value: string | null | undefined,
  label = "Identifier",
  opts: { required?: boolean; minLength?: number; maxLength?: number } = {},
): string | null {
  const { required = false, minLength = 1, maxLength = 120 } = opts;
  const raw = value ?? "";
  const trimmed = raw.trim();
  if (!trimmed) {
    if (required || raw.length > 0) {
      return `${label} cannot be blank or spaces only.`;
    }
    return null;
  }
  if (CONTROL_CHAR_RE.test(trimmed)) return `${label} contains unsupported control characters.`;
  if (trimmed.length < minLength) return `${label} must be at least ${minLength} characters.`;
  if (trimmed.length > maxLength) return `${label} must be at most ${maxLength} characters.`;
  if (DISALLOWED_IP_ID_RE.test(trimmed)) {
    return `${label} contains unsupported special characters; use letters, numbers, spaces, or separators (-, /, ., _, :).`;
  }
  if (!ALNUM_RE.test(trimmed)) {
    return `${label} must contain at least one Unicode letter or number.`;
  }
  return null;
}

export function filingReferenceError(
  value: string | null | undefined,
  label = "Reference",
  opts: { required?: boolean; minLength?: number; maxLength?: number } = {},
): string | null {
  const { required = true, minLength = 3, maxLength = 255 } = opts;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (CONTROL_CHAR_RE.test(trimmed)) return `${label} contains unsupported control characters.`;
  if (trimmed.length < minLength) return `${label} must be at least ${minLength} characters.`;
  if (trimmed.length > maxLength) return `${label} must be at most ${maxLength} characters.`;
  if (DISALLOWED_IP_ID_RE.test(trimmed)) {
    return `${label} contains unsupported special characters; use letters, numbers, and standard separators (-, /, ., _, :).`;
  }
  if (!LETTER_RE.test(trimmed)) {
    return `${label} must include at least one letter and cannot be only numbers or special characters.`;
  }
  return null;
}

export function evidenceReferenceError(
  value: string | null | undefined,
  label = "Evidence reference",
  opts: { required?: boolean; minLength?: number; maxLength?: number; requireLetter?: boolean } = {},
): string | null {
  const { required = true, minLength = 2, maxLength = 500, requireLetter = false } = opts;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (CONTROL_CHAR_RE.test(trimmed)) return `${label} contains unsupported control characters.`;
  if (trimmed.length < minLength) return `${label} must be at least ${minLength} characters.`;
  if (trimmed.length > maxLength) return `${label} must be at most ${maxLength} characters.`;
  if (!ALNUM_RE.test(trimmed)) return `${label} cannot contain only special characters.`;
  if (REPEATED_GARBAGE_RE.test(trimmed)) {
    return `${label} contains unsupported repeated special characters.`;
  }
  if (requireLetter && !LETTER_RE.test(trimmed)) {
    return `${label} must contain at least one letter and cannot be only numbers or special characters.`;
  }
  return null;
}

export function positiveDecimalAmountError(
  value: string | null | undefined,
  label = "Amount",
  opts: { required?: boolean; maxDecimals?: number } = {},
): string | null {
  const { required = true, maxDecimals } = opts;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (!POSITIVE_DECIMAL_RE.test(trimmed)) {
    return `${label} must be a positive number.`;
  }
  if (maxDecimals !== undefined) {
    const dot = trimmed.indexOf(".");
    if (dot !== -1 && trimmed.length - dot - 1 > maxDecimals) {
      return `${label} can have at most ${maxDecimals} decimal places.`;
    }
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return `${label} must be greater than zero.`;
  }
  return null;
}

export function isoCurrencyCodeError(
  value: string | null | undefined,
  label = "Currency",
  required = true,
): string | null {
  const trimmed = (value ?? "").trim().toUpperCase();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (!ISO_CURRENCY_RE.test(trimmed)) {
    return `${label} must be a 3-letter ISO currency code (e.g. INR, USD).`;
  }
  return null;
}

export function isoJurisdictionCodeError(
  value: string | null | undefined,
  label = "Jurisdiction code",
  required = true,
): string | null {
  const trimmed = (value ?? "").trim().toUpperCase();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (!VALID_IP_JURISDICTION_CODES.has(trimmed)) {
    return `${label} must be a valid 2-letter ISO country or WIPO office code (for example IN, US, EP, WO).`;
  }
  return null;
}

export function dateOrderError(
  earlierDate: string | null | undefined,
  laterDate: string | null | undefined,
  earlierLabel: string,
  laterLabel: string,
): string | null {
  const first = (earlierDate ?? "").trim();
  const second = (laterDate ?? "").trim();
  if (!first || !second) return null;
  if (validCalendarDateError(first, earlierLabel) || validCalendarDateError(second, laterLabel)) {
    return null;
  }
  if (second < first) {
    return `${laterLabel} cannot be earlier than ${earlierLabel}.`;
  }
  return null;
}

export function datetimeLocalError(
  value: string | null | undefined,
  label = "Date and time",
  opts: { required?: boolean } = {},
): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return opts.required ? `${label} is required.` : null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return `Enter a valid ${label.toLowerCase()}.`;
  }
  return null;
}

const DISALLOWED_IDENTIFIER_CHARS_RE = /[@#$%!*?^~<>{}\[\]|\\"`=+;]/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALPHA_TLD_RE = /^[a-z]{2,}$/;

export function httpUrlError(
  value: string | null | undefined,
  label = "Source URL",
  opts: { required?: boolean; maxLength?: number } = {},
): string | null {
  const { required = true, maxLength = 800 } = opts;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (CONTROL_CHAR_RE.test(trimmed) || /\s/.test(trimmed)) {
    return `${label} must be a valid HTTP or HTTPS URL without spaces.`;
  }
  if (trimmed.length > maxLength) {
    return `${label} must be at most ${maxLength} characters.`;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return `${label} must be a valid HTTP or HTTPS web address (for example https://www.wipo.int/...).`;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return `${label} must use HTTP or HTTPS.`;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) {
    return `${label} must include a valid website host (for example https://www.wipo.int/...).`;
  }
  if (host !== "localhost") {
    const labels = host.split(".");
    if (
      labels.length < 2 ||
      !ALPHA_TLD_RE.test(labels[labels.length - 1] ?? "") ||
      labels.some((part) => !DNS_LABEL_RE.test(part))
    ) {
      return `${label} must be a valid HTTP or HTTPS web address (for example https://www.wipo.int/...).`;
    }
  }
  return null;
}
