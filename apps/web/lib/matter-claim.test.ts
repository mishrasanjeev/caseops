import { describe, expect, it } from "vitest";

import {
  CLAIM_CURRENCIES,
  MAX_CLAIM_AMOUNT_MINOR,
  claimAmountInputValue,
  claimCurrencyOptions,
  claimFilterError,
  formatClaimAmount,
  formatCompactClaimAmount,
  parseClaimAmountInput,
} from "@/lib/matter-claim";

describe("parseClaimAmountInput", () => {
  it.each([
    ["", null],
    ["   ", null],
    ["0", 0],
    ["250000", 25_000_000],
    ["2,50,000", 25_000_000],
    ["2,50,000.5", 25_000_050],
    ["2,50,000.50", 25_000_050],
    ["1 000.05", 100_005],
    ["0.01", 1],
    ["007", 700],
  ])("parses %j into %j minor units", (text, minor) => {
    expect(parseClaimAmountInput(text)).toEqual({ ok: true, minor });
  });

  it.each(["-5", "12.345", "1e5", "abc", "₹100", "1.2.3", "Infinity"])(
    "refuses %j with a message",
    (text) => {
      const parsed = parseClaimAmountInput(text);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error.length).toBeGreaterThan(10);
    },
  );

  it("refuses an amount above the server ceiling instead of rounding it", () => {
    const ceilingText = claimAmountInputValue(MAX_CLAIM_AMOUNT_MINOR);
    expect(parseClaimAmountInput(ceilingText)).toEqual({
      ok: true,
      minor: MAX_CLAIM_AMOUNT_MINOR,
    });
    expect(parseClaimAmountInput("90071992547409.92").ok).toBe(false);
    expect(parseClaimAmountInput("99999999999999999999").ok).toBe(false);
  });

  it("round-trips every stored amount through the editable text", () => {
    for (const minor of [0, 1, 99, 100, 25_000_050, 123_456_789, MAX_CLAIM_AMOUNT_MINOR]) {
      expect(parseClaimAmountInput(claimAmountInputValue(minor))).toEqual({ ok: true, minor });
    }
    expect(claimAmountInputValue(null)).toBe("");
  });
});

describe("formatClaimAmount", () => {
  it("shows a dash when no claim is recorded", () => {
    expect(formatClaimAmount(null, "INR")).toBe("—");
    expect(formatClaimAmount(undefined, "INR")).toBe("—");
  });

  it("uses Indian digit grouping and keeps paise when present", () => {
    expect(formatClaimAmount(25_000_000, "INR")).toBe("₹2,50,000");
    expect(formatClaimAmount(25_000_050, "INR")).toBe("₹2,50,000.50");
  });

  it("falls back to INR for a malformed currency code", () => {
    expect(formatClaimAmount(10_000, "rupees")).toBe("₹100");
  });
});

describe("claimCurrencyOptions", () => {
  it("offers the common list and keeps a stored code outside it", () => {
    expect(claimCurrencyOptions("INR")).toEqual([...CLAIM_CURRENCIES]);
    expect(claimCurrencyOptions("nzd")).toEqual([...CLAIM_CURRENCIES, "NZD"]);
    expect(claimCurrencyOptions("bad!")).toEqual([...CLAIM_CURRENCIES]);
  });
});

describe("claimFilterError", () => {
  it("accepts blank and ordered bounds", () => {
    expect(claimFilterError("", "")).toBeNull();
    expect(claimFilterError("1,00,000", "5,00,000")).toBeNull();
    expect(claimFilterError("100", "100")).toBeNull();
  });

  it("names the bad bound and refuses min above max", () => {
    expect(claimFilterError("-1", "")).toMatch(/^Min claim:/);
    expect(claimFilterError("", "abc")).toMatch(/^Max claim:/);
    expect(claimFilterError("500", "100")).toBe("Min claim cannot be more than Max claim.");
  });
});

describe("formatClaimAmount is exact near the top of the range", () => {
  // The formatter before the exact-integer fix: it divided by 100 as a float.
  function floatFormat(minor: number, currency: string): string {
    const code = /^[A-Z]{3}$/.test(currency) ? currency : "INR";
    const fractionDigits = minor % 100 === 0 ? 0 : 2;
    return new Intl.NumberFormat("en-IN", {
      style: "currency", currency: code,
      minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits,
    }).format(minor / 100);
  }

  it("shows every normal value exactly as before", () => {
    for (const minor of [0, 1, 99, 100, 12_345_678, 25_000_050, 2_147_483_647]) {
      for (const currency of ["INR", "USD", "JPY", "rupees"]) {
        expect(formatClaimAmount(minor, currency)).toBe(floatFormat(minor, currency));
      }
    }
  });

  it.each([
    [9_007_199_254_740_991, "₹9,00,71,99,25,47,409.91", "$9,00,71,99,25,47,409.91"],
    [8_000_000_000_000_001, "₹8,00,00,00,00,00,000.01", "$8,00,00,00,00,00,000.01"],
    [7_036_874_417_766_401, "₹7,03,68,74,41,77,664.01", "$7,03,68,74,41,77,664.01"],
    [9_007_199_254_740_900, "₹9,00,71,99,25,47,409", "$9,00,71,99,25,47,409"],
  ])("formats %d paise exactly", (minor, inr, usd) => {
    expect(formatClaimAmount(minor, "INR")).toBe(inr);
    expect(formatClaimAmount(minor, "USD")).toBe(usd);
  });
});

describe("formatCompactClaimAmount (BUG-11)", () => {
  it("returns null for missing or non-numeric amounts", () => {
    expect(formatCompactClaimAmount(null, "INR")).toBeNull();
    expect(formatCompactClaimAmount(undefined, "INR")).toBeNull();
    expect(formatCompactClaimAmount("", "INR")).toBeNull();
    expect(formatCompactClaimAmount("not-a-number", "INR")).toBeNull();
  });

  it("keeps INR amounts below ₹1 Cr verbatim with isCompact=false", () => {
    expect(formatCompactClaimAmount(25_000_000, "INR")).toEqual({
      display: "₹2,50,000",
      full: "₹2,50,000",
      isCompact: false,
    });
    expect(formatCompactClaimAmount(1_250_000, "INR")).toEqual({
      display: "₹12,500",
      full: "₹12,500",
      isCompact: false,
    });
    expect(formatCompactClaimAmount(999_999_900, "INR")).toEqual({
      display: "₹99,99,999",
      full: "₹99,99,999",
      isCompact: false,
    });
  });

  it("formats INR Crore and Lakh Crore values compactly while preserving exact full amounts", () => {
    expect(formatCompactClaimAmount(1_000_000_000, "INR")).toEqual({
      display: "₹1 Cr",
      full: "₹1,00,00,000",
      isCompact: true,
    });
    expect(formatCompactClaimAmount(2_500_000_000, "INR")).toEqual({
      display: "₹2.5 Cr",
      full: "₹2,50,00,000",
      isCompact: true,
    });
    expect(formatCompactClaimAmount(1_250_000_000, "INR")).toEqual({
      display: "₹1.25 Cr",
      full: "₹1,25,00,000",
      isCompact: true,
    });
    // 25,000 Cr (₹2,50,00,00,00,000)
    expect(formatCompactClaimAmount(25_000_000_000_000, "INR")).toEqual({
      display: "₹25,000 Cr",
      full: "₹2,50,00,00,00,000",
      isCompact: true,
    });
    // BUG-11 exact reported Trident 200 claim amount: ₹2,50,00,00,00,00,000 = 25L Cr
    expect(formatCompactClaimAmount(2_500_000_000_000_000, "INR")).toEqual({
      display: "₹25L Cr",
      full: "₹2,50,00,00,00,00,000",
      isCompact: true,
    });
    // MAX_SAFE_INTEGER preserves exact paise in full while rendering compactly
    expect(formatCompactClaimAmount(MAX_CLAIM_AMOUNT_MINOR, "INR")).toEqual({
      display: "₹90.07L Cr",
      full: "₹9,00,71,99,25,47,409.91",
      isCompact: true,
    });
  });

  it("formats non-INR currencies in M / B / T above 1M and keeps smaller amounts verbatim", () => {
    expect(formatCompactClaimAmount(50_000_000, "USD")).toEqual({
      display: "$5,00,000",
      full: "$5,00,000",
      isCompact: false,
    });
    expect(formatCompactClaimAmount(250_000_000, "USD")).toEqual({
      display: "$2.5M",
      full: "$25,00,000",
      isCompact: true,
    });
    expect(formatCompactClaimAmount(150_000_000_000, "USD")).toEqual({
      display: "$1.5B",
      full: "$1,50,00,00,000",
      isCompact: true,
    });
    expect(formatCompactClaimAmount(250_000_000_000_000, "USD")).toEqual({
      display: "$2.5T",
      full: "$25,00,00,00,00,000",
      isCompact: true,
    });
  });

  it("accepts numeric string input and defaults malformed currency to INR", () => {
    expect(formatCompactClaimAmount("2500000000", "rupees")).toEqual({
      display: "₹2.5 Cr",
      full: "₹2,50,00,000",
      isCompact: true,
    });
  });
});
