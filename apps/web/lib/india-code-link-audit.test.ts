import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Bugs5 row 4 (2026-12-03): India Code moved from its www ... nic.in host to
// indiacode.gov.in. The retired host answers deep links with an Akamai error,
// and the new site did not keep the old handles, so neither the old address
// nor a host swap may reach a user. Legacy addresses are resolved only by the
// verified map in apps/api/src/caseops_api/assets/india_code_migration.json.
// This audit fails when the retired host is written back into the web or
// mobile source, a recorded API response, an end-to-end fixture or seed data.

const repoRoot = path.resolve(__dirname, "../../..");
// Built from parts so this file does not match itself.
const RETIRED_HOST = ["indiacode", "nic", "in"].join(".");

const ROOTS = [
  "apps/web/app",
  "apps/web/components",
  "apps/web/lib",
  "apps/mobile/src",
  "apps/mobile/App.tsx",
  "tests/fixtures",
  "tests/e2e",
  "apps/api/src/caseops_api/scripts/seed_data",
];
const SCANNED = /\.(tsx?|mjs|cjs|json)$/;

function files(target: string): string[] {
  const entries = readdirSync(target, { withFileTypes: true });
  return entries.flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) return files(full);
    return SCANNED.test(entry.name) ? [full] : [];
  });
}

function scan(root: string): string[] {
  const target = path.join(repoRoot, root);
  if (!existsSync(target)) return [];
  return statSync(target).isDirectory() ? files(target) : [target];
}

const scanned = ROOTS.flatMap(scan).map((file) => ({
  file: path.relative(repoRoot, file).split(path.sep).join("/"),
  text: readFileSync(file, "utf8"),
}));

describe("retired India Code host audit (bugs5 row 4)", () => {
  it("walks the web, mobile, fixture, end-to-end and seed sources", () => {
    const covered = new Set(scanned.map((entry) => entry.file.split("/").slice(0, 3).join("/")));
    for (const root of ["apps/web/app", "apps/web/components", "apps/web/lib", "tests/fixtures", "tests/e2e"]) {
      expect([...covered].some((prefix) => prefix.startsWith(root))).toBe(true);
    }
    expect(scanned.some((entry) => entry.file === "apps/web/app/app/statutes/page.tsx")).toBe(true);
    expect(
      scanned.some((entry) => entry.file.endsWith("seed_data/verified_india_code_sources.json")),
    ).toBe(true);
  });

  it("never links, labels or records the retired host", () => {
    const offenders = scanned.filter((entry) => entry.text.includes(RETIRED_HOST)).map((entry) => entry.file);
    expect(offenders).toEqual([]);
  });
});
