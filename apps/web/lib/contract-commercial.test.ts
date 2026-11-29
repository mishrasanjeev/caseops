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

  it("stops at the server's 32-bit bound and rejects negatives and extra decimals", () => {
    expect(parseContractValueInput("21474836.47")).toEqual({ ok: true, minor: MAX_CONTRACT_VALUE_MINOR });
    expect(parseContractValueInput("21474836.48").ok).toBe(false);
    expect(parseContractValueInput("-1")).toEqual({ ok: false, error: "Enter a contract value of zero or more." });
    expect(parseContractValueInput("1.234").ok).toBe(false);
    expect(parseContractValueInput("1e5").ok).toBe(false);
  });

  it("round-trips the editable text", () => {
    for (const minor of [0, 5, 100, 25_000_050, MAX_CONTRACT_VALUE_MINOR]) {
      expect(parseContractValueInput(contractValueInputValue(minor))).toEqual({ ok: true, minor });
    }
    expect(contractValueInputValue(null)).toBe("");
  });
});

describe("contract value display", () => {
  it("formats ISO currencies and never throws on a legacy code", () => {
    expect(formatContractValue(25_000_050, "INR")).toBe("₹2,50,000.50");
    expect(formatContractValue(100_000, "INR")).toBe("₹1,000");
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
