import { describe, expect, it } from "vitest";

import { detectResearchQueryMode } from "@/lib/research-query-mode";

describe("detectResearchQueryMode", () => {
  it.each([
    ["2026:MHC:483", "exact_citation"],
    ["2024:DHC:1123", "exact_citation"],
    ["2024 INSC 123", "exact_citation"],
    ["AIR 1973 SC 1461", "exact_citation"],
    ["(1973) 4 SCC 225", "exact_citation"],
    ["2024 SCC OnLine Del 1234", "exact_citation"],
  ] as const)("recognises citation %s as %s", (query, expected) => {
    const result = detectResearchQueryMode(query);
    expect(result.mode).toBe(expected);
    expect(result.detected).toBe(true);
    expect(result.label).toBe("Citation");
  });

  it.each([
    ["Bachan Singh v. State of Punjab", "party"],
    ["Vishaka vs State of Rajasthan", "party"],
    ["Kesavananda Bharati v State of Kerala", "party"],
    ["Acme Corp versus Beta Holdings", "party"],
  ] as const)("recognises party dispute %s as %s", (query, expected) => {
    const result = detectResearchQueryMode(query);
    expect(result.mode).toBe(expected);
    expect(result.detected).toBe(true);
    expect(result.label).toBe("Party names");
  });

  it.each([
    ["Section 138", "act_section"],
    ["s. 483 BNSS", "act_section"],
    ["Section 138 NI Act", "act_section"],
    ["Section 302 IPC", "act_section"],
    ["Indian Penal Code Section 302", "act_section"],
    ["Constitution of India Article 21", "act_section"],
    ["Article 21", "act_section"],
    ["Section 34 Arbitration and Conciliation Act, 1996", "act_section"],
    ["Order 39 Rule 1 CPC", "act_section"],
  ] as const)("recognises statutory lookup %s as %s", (query, expected) => {
    const result = detectResearchQueryMode(query);
    expect(result.mode).toBe(expected);
    expect(result.detected).toBe(true);
    expect(result.label).toBe("Act / section");
  });

  it.each([
    "",
    "a",
    "bail BNSS 483 triple test",
    "Triple test for bail under BNSS s.483; parity; custody duration",
    "Section 138 notice delay",
    "Section 138 Negotiable Instruments Act cheque dishonour",
    "section 11 trademark",
    "What is the difference between bail vs anticipatory bail?",
    "Cheque bounced due to insufficient funds and notice was sent after 35 days",
  ])("keeps topical or question query %s in default keyword mode", (query) => {
    const result = detectResearchQueryMode(query);
    expect(result.mode).toBe("keyword");
    expect(result.detected).toBe(false);
    expect(result.label).toBeNull();
  });
});
