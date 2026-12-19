/**
 * P1-003 (2026-04-24, QG-UI-001/-002) — Frontend page coverage matrix.
 *
 * Walks every `page.tsx` under `apps/web/app/**` and asserts a
 * sibling `page.test.tsx` exists. The audit baseline is 13 of 43
 * pages tested; the rest are tracked in the explicit allow-list
 * below with TODO entries. Going forward, a new `page.tsx` landing
 * without an accompanying test (or an explicit waiver) fails CI.
 *
 * Detection is filesystem-based (no runtime React render needed) so
 * the matrix runs in milliseconds and a missing waiver is easy to
 * find from the failure message.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const APP_ROOT = path.resolve(__dirname);

// Every page.tsx under apps/web/app/** now has a sibling page.test.tsx
// (final 3 waivers removed 2026-12-19: sign-in, admin/email-templates,
// and matters/[id]/drafts/new). Keep this set empty.
const ALLOWED_UNTESTED = new Set<string>([]);

function* findPages(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* findPages(full);
    } else if (entry.name === "page.tsx") {
      yield full;
    }
  }
}

describe("P1-003 page coverage matrix", () => {
  it("every page.tsx has a sibling page.test.tsx (or explicit waiver)", () => {
    const missing: string[] = [];
    for (const page of findPages(APP_ROOT)) {
      const testFile = page.replace(/page\.tsx$/, "page.test.tsx");
      if (fs.existsSync(testFile)) continue;
      const relative = path
        .relative(APP_ROOT, page)
        .split(path.sep)
        .join("/");
      if (ALLOWED_UNTESTED.has(relative)) continue;
      missing.push(relative);
    }
    expect(
      missing,
      `pages without a sibling page.test.tsx (add a test or a waiver in ALLOWED_UNTESTED):\n  ${missing.join("\n  ")}`,
    ).toEqual([]);
  });

  it("ALLOWED_UNTESTED entries point to real pages that still lack tests", () => {
    // Defensive: drift in either direction (the page is renamed but
    // the waiver isn't, or the page is deleted but the waiver
    // lingers) leaves a useless waiver behind. Surface it.
    const stale: string[] = [];
    for (const relative of ALLOWED_UNTESTED) {
      const abs = path.join(APP_ROOT, relative);
      const testFile = abs.replace(/page\.tsx$/, "page.test.tsx");
      if (!fs.existsSync(abs) || fs.existsSync(testFile)) {
        stale.push(relative);
      }
    }
    expect(
      stale,
      `stale ALLOWED_UNTESTED entries (page missing or sibling test now exists):\n  ${stale.join("\n  ")}`,
    ).toEqual([]);
  });
});
