/**
 * Exact display of an integer amount in minor units (paise for INR) up to
 * Number.MAX_SAFE_INTEGER. `minor / 100` is a float and loses the last paisa
 * above about 2^46 whole units (9007199254740991 would show as .90), so the
 * whole units and the two-digit remainder are kept as separate integers: the
 * whole part goes through the given Intl format (grouping, currency symbol,
 * decimal separator), and the fraction digits it renders are replaced with the
 * exact remainder (its leading digits when the format shows only one). The
 * format must show no fewer fraction digits than the remainder needs, or the
 * dropped paise are lost. Amounts are never negative (the server refuses them).
 */
export function formatMinorUnits(minor: number, format: Intl.NumberFormat): string {
  const fraction = minor % 100;
  const whole = (minor - fraction) / 100; // an exact multiple of 100, so exact
  return format
    .formatToParts(whole)
    .map((part) => (part.type === "fraction"
      ? String(fraction).padStart(2, "0").slice(0, part.value.length)
      : part.value))
    .join("");
}

/**
 * A currency amount as the notices screens show it: the currency's own
 * minimum fraction digits (two for INR) and up to two, without trailing zeros
 * beyond that minimum ("₹1,250.00", "¥1,250.5"). Exact up to
 * Number.MAX_SAFE_INTEGER, unlike formatting `minor / 100`.
 */
export function formatCurrencyMinorUnits(minor: number, currency: string): string {
  const options = { style: "currency", currency, maximumFractionDigits: 2 } as const;
  const minimum = new Intl.NumberFormat("en-IN", options).resolvedOptions().minimumFractionDigits ?? 0;
  const fraction = minor % 100;
  const needed = fraction === 0 ? 0 : fraction % 10 === 0 ? 1 : 2;
  const digits = Math.max(minimum, needed);
  return formatMinorUnits(minor, new Intl.NumberFormat("en-IN", {
    ...options, minimumFractionDigits: digits, maximumFractionDigits: digits,
  }));
}
