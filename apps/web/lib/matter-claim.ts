/**
 * Matter claim amounts: one parser and one formatter for every screen that
 * reads or writes `claim_amount_minor` (Matters list column and filters,
 * Matter header, overview and the create/edit forms).
 *
 * Amounts travel as integers in minor units (paise for INR). The server caps
 * them at MAX_CLAIM_AMOUNT_MINOR (schemas/matters.py), the largest integer a
 * browser represents exactly, so a parsed amount is never silently rounded.
 */

import { formatMinorUnits } from "@/lib/minor-units";

export const MAX_CLAIM_AMOUNT_MINOR = Number.MAX_SAFE_INTEGER;

const CURRENCY_PATTERN = /^[A-Z]{3}$/;

/** Currencies offered by the claim currency picker (ISO 4217). */
export const CLAIM_CURRENCIES = [
  "INR",
  "USD",
  "EUR",
  "GBP",
  "AED",
  "SGD",
  "JPY",
  "AUD",
  "CAD",
  "CHF",
] as const;

/** The picker's options: the common list plus a stored code outside it. */
export function claimCurrencyOptions(current: string | null | undefined): string[] {
  const options: string[] = [...CLAIM_CURRENCIES];
  const normalized = (current ?? "").trim().toUpperCase();
  if (CURRENCY_PATTERN.test(normalized) && !options.includes(normalized)) {
    options.push(normalized);
  }
  return options;
}

export type ClaimParseResult =
  | { ok: true; minor: number | null }
  | { ok: false; error: string };

/**
 * Parse a typed amount in major units ("2,50,000.50", "250000") into minor
 * units. Blank means "no claim" (null). Commas and spaces are accepted as
 * digit grouping; at most two decimals; never negative.
 */
export function parseClaimAmountInput(text: string): ClaimParseResult {
  const compact = text.replace(/[\s,]/g, "");
  if (!compact) return { ok: true, minor: null };
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(compact);
  if (!match) {
    return {
      ok: false,
      error: compact.startsWith("-")
        ? "Enter a claim of zero or more."
        : "Enter digits only, with at most two decimals (for example 2,50,000.50).",
    };
  }
  const whole = match[1].replace(/^0+(?=\d)/, "");
  const fraction = (match[2] ?? "").padEnd(2, "0");
  const minorText = `${whole}${fraction}`.replace(/^0+(?=\d)/, "");
  const minor = Number(minorText);
  if (!Number.isSafeInteger(minor) || minor > MAX_CLAIM_AMOUNT_MINOR) {
    return { ok: false, error: "That claim is larger than CaseOps can store." };
  }
  return { ok: true, minor };
}

/** The editable text for a stored amount ("250000.5" -> "250000.50"). */
export function claimAmountInputValue(minor: number | null | undefined): string {
  if (minor == null) return "";
  const whole = Math.floor(minor / 100);
  const paise = minor % 100;
  return paise === 0 ? String(whole) : `${whole}.${String(paise).padStart(2, "0")}`;
}

/** Display a claim: "₹2,50,000", "₹2,50,000.50", or "—" when not recorded. */
export function formatClaimAmount(
  minor: number | null | undefined,
  currency: string | null | undefined,
): string {
  if (minor == null) return "—";
  const code = currency && CURRENCY_PATTERN.test(currency) ? currency : "INR";
  const fractionDigits = minor % 100 === 0 ? 0 : 2;
  const digits = { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits };
  try {
    return formatMinorUnits(minor, new Intl.NumberFormat("en-IN", { style: "currency", currency: code, ...digits }));
  } catch {
    return `INR ${formatMinorUnits(minor, new Intl.NumberFormat("en-IN", digits))}`;
  }
}

export type CompactClaimAmount = {
  display: string;
  full: string;
  isCompact: boolean;
};

const INR_CRORE = 10_000_000;
const INR_LAKH_CRORE = 1_000_000_000_000;
const MILLION = 1_000_000;
const BILLION = 1_000_000_000;
const TRILLION = 1_000_000_000_000;

function formatCompactScaled(value: number, locale: "en-IN" | "en-US"): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

function compactCurrencyPrefix(code: string): string {
  if (code === "INR") return "₹";
  try {
    const parts = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).formatToParts(0);
    const symbol = parts.find((part) => part.type === "currency")?.value;
    if (symbol) return symbol;
  } catch {
    // Fall back to the ISO code prefix.
  }
  return `${code} `;
}

/**
 * Compact table display for large claim amounts (BUG-11), keeping the exact
 * stored Indian-grouped value from `formatClaimAmount` in `full` for hover
 * tooltips and detail views.
 *
 * Amounts travel in minor units (paise for INR). Values below ₹1 Cr (INR) or
 * 1M (other currencies) are returned verbatim with `isCompact: false`.
 */
export function formatCompactClaimAmount(
  amount: number | string | null | undefined,
  currency?: string | null,
): CompactClaimAmount | null {
  if (amount == null) return null;
  let minor: number;
  if (typeof amount === "string") {
    const trimmed = amount.trim();
    if (!trimmed) return null;
    minor = Number(trimmed);
  } else {
    minor = amount;
  }
  if (!Number.isFinite(minor)) return null;

  const full = formatClaimAmount(minor, currency);
  const code = currency && CURRENCY_PATTERN.test(currency) ? currency : "INR";
  const sign = minor < 0 ? "-" : "";
  const absMinor = Math.abs(minor);
  const whole = Math.floor(absMinor / 100);
  const remainder = absMinor - whole * 100;
  const absMajor = whole + remainder / 100;

  if (code === "INR") {
    if (absMajor < INR_CRORE) {
      return { display: full, full, isCompact: false };
    }
    const crores = absMajor / INR_CRORE;
    if (Math.round(crores * 100) / 100 >= 100_000) {
      const lakhCrores = absMajor / INR_LAKH_CRORE;
      return {
        display: `${sign}₹${formatCompactScaled(lakhCrores, "en-IN")}L Cr`,
        full,
        isCompact: true,
      };
    }
    return {
      display: `${sign}₹${formatCompactScaled(crores, "en-IN")} Cr`,
      full,
      isCompact: true,
    };
  }

  if (absMajor < MILLION) {
    return { display: full, full, isCompact: false };
  }
  const prefix = compactCurrencyPrefix(code);
  if (
    absMajor >= TRILLION ||
    Math.round((absMajor / BILLION) * 100) / 100 >= 1_000
  ) {
    return {
      display: `${sign}${prefix}${formatCompactScaled(absMajor / TRILLION, "en-US")}T`,
      full,
      isCompact: true,
    };
  }
  if (
    absMajor >= BILLION ||
    Math.round((absMajor / MILLION) * 100) / 100 >= 1_000
  ) {
    return {
      display: `${sign}${prefix}${formatCompactScaled(absMajor / BILLION, "en-US")}B`,
      full,
      isCompact: true,
    };
  }
  return {
    display: `${sign}${prefix}${formatCompactScaled(absMajor / MILLION, "en-US")}M`,
    full,
    isCompact: true,
  };
}

/** Why the typed claim bounds cannot be applied, or null when they can. */
export function claimFilterError(min: string, max: string): string | null {
  const low = parseClaimAmountInput(min);
  if (!low.ok) return `Min claim: ${low.error}`;
  const high = parseClaimAmountInput(max);
  if (!high.ok) return `Max claim: ${high.error}`;
  if (low.minor !== null && high.minor !== null && low.minor > high.minor) {
    return "Min claim cannot be more than Max claim.";
  }
  return null;
}
