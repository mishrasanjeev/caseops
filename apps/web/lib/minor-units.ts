/**
 * Exact display of an integer amount in minor units (paise for INR) up to
 * Number.MAX_SAFE_INTEGER. `minor / 100` is a float and loses the last paisa
 * above about 2^46 whole units (9007199254740991 would show as .90), so the
 * whole units and the two-digit remainder are kept as separate integers: the
 * whole part goes through the given Intl format (grouping, currency symbol,
 * decimal separator), and the fraction digits it renders are replaced with the
 * exact remainder. The format must show either no fraction digits or two.
 * Amounts are never negative (the server refuses them).
 */
export function formatMinorUnits(minor: number, format: Intl.NumberFormat): string {
  const fraction = minor % 100;
  const whole = (minor - fraction) / 100; // an exact multiple of 100, so exact
  return format
    .formatToParts(whole)
    .map((part) => (part.type === "fraction" ? String(fraction).padStart(2, "0") : part.value))
    .join("");
}
