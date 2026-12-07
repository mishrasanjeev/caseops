// @ts-check
// Run-only bodies for iplf-066b-recurring-fixture-2026-09-05.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { expect } = require("@playwright/test");
const { selectPrivateReleaseFixture, assertRevokedTurns } = require("./support/private-release-fixtures");

const prefix = "IPLF-066B-ABCDEF123456";

const fixture = /** @param {number} iteration @param {"active" | "disposed"} [status] */ (iteration, status = "disposed") => ({
  id: String(iteration), matter_code: prefix + (iteration === 1 ? "" : `-R${iteration}`),
  title: "synthetic fixture", status, updated_at: "2026-09-05T00:00:00Z",
});

/**
 * "IPLF-066B recurring fixture selects active or latest terminal without reopening"
 */
function iplf066bRecurringFixtureSelectsActive() {
  const rows = [fixture(1), fixture(2), fixture(10)];
  expect(selectPrivateReleaseFixture(rows, prefix).id).toBe("10");
  expect(selectPrivateReleaseFixture([...rows, fixture(11, "active")], prefix).id).toBe("11");
  expect(rows.every((row) => row.status === "disposed")).toBe(true);
  expect(() => selectPrivateReleaseFixture([], prefix)).toThrow("missing");
  expect(() => selectPrivateReleaseFixture([fixture(1, "active"), fixture(2, "active")], prefix)).toThrow("ambiguous");
  expect(() => selectPrivateReleaseFixture([{ ...fixture(1), matter_code: prefix + "-R1" }], prefix)).toThrow("colliding");
  expect(() => selectPrivateReleaseFixture([{ ...fixture(1), matter_code: "OTHER-" + prefix }], prefix)).toThrow("colliding");
  expect(() => selectPrivateReleaseFixture([{ ...fixture(1), status: "intake" }], prefix)).toThrow("lifecycle");
}

/**
 * "IPLF-066B retained proof rejects absent answers, leaked text, citations and actions"
 */
function iplf066bRetainedProofRejectsAbsent() {
  const answer = { role: "assistant", render_status: "permission_changed", content: "Hidden after access changed.", citations: [], proposed_actions: [] };
  assertRevokedTurns([answer], "Aurora-fixture");
  for (const rows of [
    [], [{ ...answer, role: "user" }], [{ ...answer, render_status: "visible" }],
    [{ ...answer, content: "Aurora-fixture" }], [{ ...answer, citations: ["source"] }],
    [{ ...answer, proposed_actions: ["write"] }],
  ]) expect(() => assertRevokedTurns(rows, "Aurora-fixture")).toThrow();
}

module.exports = {
  iplf066bRecurringFixtureSelectsActive,
  iplf066bRetainedProofRejectsAbsent,
};
