// @ts-check
// Run-only bodies for iplf-066c-runtime-contract-2026-09-29.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { execFileSync } = require("node:child_process");
const { repoRoot, e2eEnv, resolveE2EReleaseSha } = require("./support/env");
const { expect } = require("@playwright/test");

/**
 * "IPLF-066C standard local servers receive the actual candidate identity"
 */
function iplf066cStandardLocalServersReceive() {
  const expected = process.env.CASEOPS_RELEASE_SHA?.trim().toLowerCase() ||
    execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot, encoding: "utf8", timeout: 5_000,
    }).trim();
  expect(e2eEnv.CASEOPS_RELEASE_SHA).toBe(expected);
  expect(e2eEnv.CASEOPS_RELEASE_SHA).toMatch(/^[0-9a-f]{40}$/);
}

/**
 * "IPLF-066C explicit Docker identity wins without reading Git"
 */
function iplf066cExplicitDockerIdentityWins() {
  const sha = "AB".repeat(20);
  expect(resolveE2EReleaseSha(` ${sha}\n`, () => {
    throw new Error("Git must not override the explicit image identity");
  })).toBe(sha.toLowerCase());
}

/**
 * "IPLF-066C absent identity resolves the candidate checkout"
 */
function iplf066cAbsentIdentityResolvesThe() {
  expect(resolveE2EReleaseSha(undefined, () => `${"cd".repeat(20)}\n`))
    .toBe("cd".repeat(20));
}

/**
 * "IPLF-066C invalid explicit identity fails closed: ${JSON.stringify(invalid)}"
 * @param {{ invalid: string }} captured
 */
function iplf066cInvalidExplicitIdentityFails({ invalid }) {
  let reads = 0;
  expect(() => resolveE2EReleaseSha(invalid, () => {
    reads += 1;
    return "ab".repeat(20);
  })).toThrow("exact 40-character Git SHA");
  expect(reads).toBe(0);
}

/**
 * "IPLF-066C invalid Git identity fails closed"
 */
function iplf066cInvalidGitIdentityFails() {
  expect(() => resolveE2EReleaseSha(undefined, () => "unavailable"))
    .toThrow("exact 40-character Git SHA");
}

/**
 * "IPLF-066C missing Git evidence is not replaced with synthetic identity"
 */
function iplf066cMissingGitEvidenceIs() {
  expect(() => resolveE2EReleaseSha(undefined, () => {
    throw new Error("candidate Git lookup failed");
  })).toThrow("candidate Git lookup failed");
}

module.exports = {
  iplf066cStandardLocalServersReceive,
  iplf066cExplicitDockerIdentityWins,
  iplf066cAbsentIdentityResolvesThe,
  iplf066cInvalidExplicitIdentityFails,
  iplf066cInvalidGitIdentityFails,
  iplf066cMissingGitEvidenceIs,
};
