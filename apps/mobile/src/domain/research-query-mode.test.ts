import assert from "node:assert/strict";
import test from "node:test";

import { detectResearchQueryMode } from "./research-query-mode.ts";

test("detectResearchQueryMode recognises citations, party disputes, and statutory lookups", () => {
  const citations = [
    "2026:MHC:483",
    "2024:DHC:1123",
    "2024 INSC 123",
    "AIR 1973 SC 1461",
    "(1973) 4 SCC 225",
    "2024 SCC OnLine Del 1234",
  ];
  for (const q of citations) {
    const r = detectResearchQueryMode(q);
    assert.equal(r.mode, "exact_citation", q);
    assert.equal(r.detected, true, q);
    assert.equal(r.label, "Citation", q);
  }

  const parties = [
    "Bachan Singh v. State of Punjab",
    "Vishaka vs State of Rajasthan",
    "Kesavananda Bharati v State of Kerala",
    "Acme Corp versus Beta Holdings",
  ];
  for (const q of parties) {
    const r = detectResearchQueryMode(q);
    assert.equal(r.mode, "party", q);
    assert.equal(r.detected, true, q);
    assert.equal(r.label, "Party names", q);
  }

  const sections = [
    "Section 138",
    "s. 483 BNSS",
    "Section 138 NI Act",
    "Section 302 IPC",
    "Indian Penal Code Section 302",
    "Constitution of India Article 21",
    "Article 21",
    "Section 34 Arbitration and Conciliation Act, 1996",
    "Order 39 Rule 1 CPC",
  ];
  for (const q of sections) {
    const r = detectResearchQueryMode(q);
    assert.equal(r.mode, "act_section", q);
    assert.equal(r.detected, true, q);
    assert.equal(r.label, "Act / section", q);
  }

  const keywords = [
    "",
    "a",
    "bail BNSS 483 triple test",
    "Triple test for bail under BNSS s.483; parity; custody duration",
    "Section 138 notice delay",
    "Section 138 Negotiable Instruments Act cheque dishonour",
    "section 11 trademark",
    "What is the difference between bail vs anticipatory bail?",
    "Cheque bounced due to insufficient funds and notice was sent after 35 days",
  ];
  for (const q of keywords) {
    const r = detectResearchQueryMode(q);
    assert.equal(r.mode, "keyword", q);
    assert.equal(r.detected, false, q);
    assert.equal(r.label, null, q);
  }
});
