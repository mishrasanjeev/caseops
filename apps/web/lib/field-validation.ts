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
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const PHONE_ALLOWED_RE = /^\+?[0-9][0-9\s\-().]{6,22}[0-9]$/;
const POSTAL_INDIA_RE = /^[1-9][0-9]{5}$/;
const POSTAL_GENERIC_RE = /^[A-Za-z0-9][A-Za-z0-9\s\-]{2,11}$/;
const CNR_RE = /^[A-Z]{4}[0-9]{10,14}$|^[A-Z0-9]{8,24}$/;
const CASE_NUMBER_RE = /^[A-Za-z0-9][A-Za-z0-9\s./()\-:,&']{1,119}$/;
const INVOICE_PREFIX_RE = /^[A-Za-z0-9][A-Za-z0-9\-_/]{0,23}$/;
const SAC_HSN_RE = /^[0-9]{4,8}$/;
const TEAM_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STRATEGY_TITLE_RE = /^[A-Za-z0-9\s.\-/():&',]+$/;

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
  opts: { required?: boolean; minLength?: number; maxLength?: number } = {},
): string | null {
  const { required = false, minLength = 2, maxLength } = opts;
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
  return null;
}

export function addressTextError(
  value: string | null | undefined,
  label: string,
  opts: { required?: boolean; maxLength?: number } = {},
): string | null {
  const { required = false, maxLength = 255 } = opts;
  const trimmed = (value ?? "").trim();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (CONTROL_CHAR_RE.test(trimmed)) return `${label} contains unsupported control characters.`;
  if (trimmed.length > maxLength) return `${label} must be at most ${maxLength} characters.`;
  if (!ALNUM_RE.test(trimmed)) return `${label} cannot contain only special characters.`;
  return null;
}

export function emailError(
  value: string | null | undefined,
  label = "Email",
  required = false,
): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return required ? `${label} is required.` : null;
  if (!EMAIL_RE.test(trimmed)) return `Enter a valid ${label.toLowerCase()} address.`;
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
  if (digits.length < 7 || digits.length > 15 || !PHONE_ALLOWED_RE.test(trimmed)) {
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
  const cleaned = (value ?? "").trim().replace(/[\s-]/g, "").toUpperCase();
  if (!cleaned) return null;
  if (!CNR_RE.test(cleaned)) {
    return "CNR number must be 8 to 24 alphanumeric characters (e.g. DLHC010317282019).";
  }
  return null;
}

export function caseNumberError(value: string | null | undefined, label = "Case number"): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (!CASE_NUMBER_RE.test(trimmed) || !ALNUM_RE.test(trimmed)) {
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
