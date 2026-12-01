import { describe, expect, it } from "vitest";

import { formatCurrencyMinorUnits } from "./minor-units";

describe("notice amounts display exactly (formatCurrencyMinorUnits)", () => {
  // The notices page formatter before the exact-integer fix: minor / 100 as a float.
  function floatFormat(minor: number, currency: string): string {
    return new Intl.NumberFormat("en-IN", {
      style: "currency", currency, maximumFractionDigits: 2,
    }).format(minor / 100);
  }

  it("shows every normal value exactly as before, including currencies without decimals", () => {
    for (const minor of [0, 1, 10, 50, 99, 100, 105, 150, 12_345_678, 25_000_050, 2_147_483_647]) {
      for (const currency of ["INR", "USD", "EUR", "JPY", "KRW"]) {
        expect(formatCurrencyMinorUnits(minor, currency)).toBe(floatFormat(minor, currency));
      }
    }
  });

  it.each([
    [9_007_199_254_740_991, "₹9,00,71,99,25,47,409.91", "$9,00,71,99,25,47,409.91"],
    [8_000_000_000_000_001, "₹8,00,00,00,00,00,000.01", "$8,00,00,00,00,00,000.01"],
    [7_036_874_417_766_401, "₹7,03,68,74,41,77,664.01", "$7,03,68,74,41,77,664.01"],
    [9_007_199_254_740_900, "₹9,00,71,99,25,47,409.00", "$9,00,71,99,25,47,409.00"],
  ])("formats %d paise exactly", (minor, inr, usd) => {
    expect(formatCurrencyMinorUnits(minor, "INR")).toBe(inr);
    expect(formatCurrencyMinorUnits(minor, "USD")).toBe(usd);
  });

  it("keeps the exact paise for a currency shown without default decimals", () => {
    expect(formatCurrencyMinorUnits(8_000_000_000_000_010, "JPY")).toBe("JP¥8,00,00,00,00,00,000.1");
    expect(formatCurrencyMinorUnits(8_000_000_000_000_001, "JPY")).toBe("JP¥8,00,00,00,00,00,000.01");
    expect(formatCurrencyMinorUnits(8_000_000_000_000_000, "JPY")).toBe("JP¥8,00,00,00,00,00,000");
  });
});
