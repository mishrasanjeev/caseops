import { describe, expect, it } from "vitest";

import {
  CONTRACT_STATUS_OPTIONS,
  MAX_CONTRACT_VALUE_MINOR,
  contractCurrencyOptions,
  contractValueInputValue,
  formatContractValue,
  parseContractValueInput,
} from "./contract-commercial";

describe("contract value parsing", () => {
  it("parses major units with Indian or western grouping into minor units", () => {
    expect(parseContractValueInput("2,50,000.50")).toEqual({ ok: true, minor: 25_000_050 });
    expect(parseContractValueInput(" 1 000 ")).toEqual({ ok: true, minor: 100_000 });
    expect(parseContractValueInput("0")).toEqual({ ok: true, minor: 0 });
    expect(parseContractValueInput("")).toEqual({ ok: true, minor: null });
    expect(parseContractValueInput("7.5")).toEqual({ ok: true, minor: 750 });
  });

  it("accepts contracts far above Rs 2.1 crore, up to the exact-integer bound", () => {
    // Rs 2,14,74,836.48 was one paisa above the old 32-bit column limit.
    expect(parseContractValueInput("2,14,74,836.48")).toEqual({ ok: true, minor: 2_147_483_648 });
    // Rs 500 crore and Rs 5,000 crore.
    expect(parseContractValueInput("5,00,00,00,000")).toEqual({ ok: true, minor: 500_000_000_000 });
    expect(parseContractValueInput("50,00,00,00,000")).toEqual({ ok: true, minor: 5_000_000_000_000 });
    expect(MAX_CONTRACT_VALUE_MINOR).toBe(Number.MAX_SAFE_INTEGER);
    expect(parseContractValueInput("90071992547409.91")).toEqual({ ok: true, minor: Number.MAX_SAFE_INTEGER });
  });

  it("refuses a value it cannot hold exactly, negatives and extra decimals", () => {
    const tooLarge = { ok: false, error: "That contract value is larger than CaseOps can store." };
    expect(parseContractValueInput("90071992547409.92")).toEqual(tooLarge);
    expect(parseContractValueInput("90071992547409.93")).toEqual(tooLarge);
    expect(parseContractValueInput("1".padEnd(30, "0"))).toEqual(tooLarge);
    expect(parseContractValueInput("-1")).toEqual({ ok: false, error: "Enter a contract value of zero or more." });
    expect(parseContractValueInput("1.234").ok).toBe(false);
    expect(parseContractValueInput("1e5").ok).toBe(false);
  });

  it("round-trips the editable text", () => {
    for (const minor of [0, 5, 100, 25_000_050, 2_147_483_648, 5_000_000_000_099, MAX_CONTRACT_VALUE_MINOR]) {
      expect(parseContractValueInput(contractValueInputValue(minor))).toEqual({ ok: true, minor });
    }
    expect(contractValueInputValue(null)).toBe("");
  });
});

describe("contract value display", () => {
  it("formats ISO currencies and never throws on a legacy code", () => {
    expect(formatContractValue(25_000_050, "INR")).toBe("₹2,50,000.50");
    expect(formatContractValue(100_000, "INR")).toBe("₹1,000");
    expect(formatContractValue(5_000_000_000_000, "INR")).toBe("₹50,00,00,00,000");
    expect(formatContractValue(null, "INR")).toBe("—");
    expect(formatContractValue(100_000, "RUPEES")).toBe("RUPEES 1,000");
    expect(() => formatContractValue(100_000, "ZZ1")).not.toThrow();
  });

  it("offers the stored valid code and the server's statuses", () => {
    expect(contractCurrencyOptions("NZD")).toContain("NZD");
    expect(contractCurrencyOptions("RUPEES")).not.toContain("RUPEES");
    expect(CONTRACT_STATUS_OPTIONS.map((o) => o.value)).toEqual([
      "draft", "under_review", "negotiation", "executed", "expired", "terminated",
    ]);
  });
});
