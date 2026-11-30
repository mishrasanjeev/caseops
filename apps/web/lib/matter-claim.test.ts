import { describe, expect, it } from "vitest";

import {
  CLAIM_CURRENCIES,
  MAX_CLAIM_AMOUNT_MINOR,
  claimAmountInputValue,
  claimCurrencyOptions,
  claimFilterError,
  formatClaimAmount,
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
