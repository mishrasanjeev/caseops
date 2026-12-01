import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { parseClaimAmountInput } from "@/lib/matter-claim";

// The same table drives parse_claim_amount_text, which matter import and bulk
// update use (apps/api/tests/test_matter_import_claims_20261129.py), so a
// claim typed into New/Edit Matter and the same text in a spreadsheet cell
// either both store one minor-unit value or are both refused.
type ParityCase =
  | { input: string; minor: number | null }
  | { input: string; error: "text" | "negative" | "too_large" };

const fixture = JSON.parse(
  readFileSync(
    resolve(process.cwd(), "../../tests/fixtures/matter_claim_amount_parity_cases.json"),
    "utf8",
  ),
) as { cases: ParityCase[] };

const ERRORS = {
  text: "Enter digits only, with at most two decimals (for example 2,50,000.50).",
  negative: "Enter a claim of zero or more.",
  too_large: "That claim is larger than CaseOps can store.",
} as const;

describe("parseClaimAmountInput shared import parity table", () => {
  it("covers accepted, refused, and blank input", () => {
    expect(fixture.cases.some((item) => "error" in item)).toBe(true);
    expect(fixture.cases.some((item) => "minor" in item && item.minor === null)).toBe(true);
    expect(fixture.cases.some((item) => "minor" in item && typeof item.minor === "number")).toBe(
      true,
    );
  });

  const label = (input: string) => {
    const text = JSON.stringify(input);
    return text.length <= 40 ? text : `${text.slice(0, 30)}...(${input.length} chars)`;
  };

  it.each(fixture.cases.map((item) => [label(item.input), item] as const))(
    "parses %s exactly as the import parser does",
    (_label, item) => {
      const result = parseClaimAmountInput(item.input);
      if ("error" in item) {
        expect(result).toEqual({ ok: false, error: ERRORS[item.error] });
      } else {
        expect(result).toEqual({ ok: true, minor: item.minor });
      }
    },
  );
});
