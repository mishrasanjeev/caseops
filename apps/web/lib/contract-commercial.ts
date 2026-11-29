/**
 * Contract value, currency and status: one parser, one formatter and the
 * picker options for every screen that reads or writes them (contracts list,
 * New contract dialog, contract detail commercial editor).
 *
 * The bounds are the server's (apps/api/src/caseops_api/schemas/contracts.py):
 * `total_value_minor` is an integer in minor units (paise for INR) from 0 to
 * MAX_CONTRACT_VALUE_MINOR, the largest integer a browser represents exactly
 * (the same bound as Matter claim amounts), so a parsed value is never
 * silently rounded; `currency` is a 3-letter code; `status` is
 * ContractStatusLiteral, and the server allows any status to follow any other.
 */

export const MAX_CONTRACT_VALUE_MINOR = Number.MAX_SAFE_INTEGER;

const CURRENCY_PATTERN = /^[A-Z]{3}$/;

export const CONTRACT_STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "under_review", label: "Under review" },
  { value: "negotiation", label: "Negotiation" },
  { value: "executed", label: "Executed" },
  { value: "expired", label: "Expired" },
  { value: "terminated", label: "Terminated" },
] as const;

export type ContractStatus = (typeof CONTRACT_STATUS_OPTIONS)[number]["value"];

/** Common ISO 4217 codes offered by the currency picker. */
export const CONTRACT_CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "JPY", "AUD", "CAD", "CHF"] as const;

/**
 * The picker's options: the common list plus the stored code when it is a
 * valid 3-letter code outside the list. A legacy non-ISO stored code is not
 * offered; the editor keeps it untouched unless the user picks another.
 */
export function contractCurrencyOptions(current: string | null | undefined): string[] {
  const options: string[] = [...CONTRACT_CURRENCIES];
  const normalized = (current ?? "").trim().toUpperCase();
  if (CURRENCY_PATTERN.test(normalized) && !options.includes(normalized)) options.push(normalized);
  return options;
}

export type ContractValueParse = { ok: true; minor: number | null } | { ok: false; error: string };

/**
 * Parse a typed value in major units ("2,50,000.50") into minor units. Blank
 * means "not recorded" (null). Commas and spaces group digits; at most two
 * decimals; never negative.
 */
export function parseContractValueInput(text: string): ContractValueParse {
  const compact = text.replace(/[\s,]/g, "");
  if (!compact) return { ok: true, minor: null };
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(compact);
  if (!match) {
    return {
      ok: false,
      error: compact.startsWith("-")
        ? "Enter a contract value of zero or more."
        : "Enter digits only, with at most two decimals (for example 2,50,000.50).",
    };
  }
  const minorText = `${match[1]}${(match[2] ?? "").padEnd(2, "0")}`.replace(/^0+(?=\d)/, "");
  const minor = Number(minorText);
  if (!Number.isSafeInteger(minor) || minor > MAX_CONTRACT_VALUE_MINOR) {
    return { ok: false, error: "That contract value is larger than CaseOps can store." };
  }
  return { ok: true, minor };
}

/** The editable text for a stored value (250000050 -> "2500000.50"). */
export function contractValueInputValue(minor: number | null | undefined): string {
  if (minor == null) return "";
  const whole = Math.floor(minor / 100);
  const fraction = minor % 100;
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
}

/**
 * Display a value: "₹2,50,000", "€1,250.50", or "—" when not recorded. A
 * stored code Intl cannot format (legacy data) is shown verbatim instead of
 * throwing and taking the whole list down.
 */
export function formatContractValue(minor: number | null | undefined, currency: string | null | undefined): string {
  if (minor == null) return "—";
  const fractionDigits = minor % 100 === 0 ? 0 : 2;
  const code = (currency ?? "").trim().toUpperCase();
  const amount = (minor / 100).toLocaleString("en-IN", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
  if (!CURRENCY_PATTERN.test(code)) return code ? `${code} ${amount}` : amount;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: code,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(minor / 100);
  } catch {
    return `${code} ${amount}`;
  }
}
