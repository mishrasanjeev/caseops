/**
 * Matter claim amounts: one parser and one formatter for every screen that
 * reads or writes `claim_amount_minor` (Matters list column and filters,
 * Matter header, overview and the create/edit forms).
 *
 * Amounts travel as integers in minor units (paise for INR). The server caps
 * them at MAX_CLAIM_AMOUNT_MINOR (schemas/matters.py), the largest integer a
 * browser represents exactly, so a parsed amount is never silently rounded.
 */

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
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: code,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(minor / 100);
  } catch {
    return `INR ${(minor / 100).toLocaleString("en-IN", {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    })}`;
  }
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
