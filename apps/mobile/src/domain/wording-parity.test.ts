import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  SHARED_DISABLED_REASONS,
  SHARED_EMPTY_STATES,
  SHARED_MATTER_STATUSES,
  SHARED_MATTER_TABS,
  SHARED_PAGE_NAMES,
  SHARED_TASK_STATUSES,
} from "./shared-wording.ts";

// Simplification WS7 (R10): web and mobile share one vocabulary for page names,
// Matter tabs, status words, empty states and disabled reasons. Kept in mobile
// tests (like theme-parity.test.ts) so web Docker build closures stay finite.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_WORDING_PATH = path.resolve(
  __dirname,
  "..",
  "..",
  "..",
  "web",
  "lib",
  "shared-wording.ts",
);
const WEB_DISPLAY_LABELS_PATH = path.resolve(
  __dirname,
  "..",
  "..",
  "..",
  "web",
  "lib",
  "display-labels.ts",
);

function parseConstObject(source: string, exportName: string): Record<string, string> {
  const marker = `export const ${exportName} = {`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${exportName} must be exported`);
  const end = source.indexOf("} as const;", start);
  assert.notEqual(end, -1, `${exportName} must end with '} as const;'`);
  const body = source.slice(start + marker.length, end).replace(/\/\/.*$/gm, "");
  const result: Record<string, string> = {};
  for (const match of body.matchAll(/^\s*(\w+):\s*"([^"]+)"/gm)) {
    result[match[1]] = match[2];
  }
  return result;
}

const webSource = fs.readFileSync(WEB_WORDING_PATH, "utf8");
const webDisplayLabels = fs.readFileSync(WEB_DISPLAY_LABELS_PATH, "utf8");

test("mobile shared wording matches web shared-wording.ts entry for entry", () => {
  const pairs: Array<[string, Record<string, string>]> = [
    ["SHARED_PAGE_NAMES", SHARED_PAGE_NAMES],
    ["SHARED_MATTER_TABS", SHARED_MATTER_TABS],
    ["SHARED_MATTER_STATUSES", SHARED_MATTER_STATUSES],
    ["SHARED_TASK_STATUSES", SHARED_TASK_STATUSES],
    ["SHARED_EMPTY_STATES", SHARED_EMPTY_STATES],
    ["SHARED_DISABLED_REASONS", SHARED_DISABLED_REASONS],
  ];
  for (const [name, mobileObj] of pairs) {
    const webObj = parseConstObject(webSource, name);
    assert.deepEqual(
      mobileObj,
      webObj,
      `${name} drifted between apps/mobile/src/domain/shared-wording.ts and apps/web/lib/shared-wording.ts`,
    );
  }
});

test("shared wording stays plain sentence case and contains no raw snake_case codes", () => {
  const allValues = [
    ...Object.values(SHARED_PAGE_NAMES),
    ...Object.values(SHARED_MATTER_TABS),
    ...Object.values(SHARED_MATTER_STATUSES),
    ...Object.values(SHARED_TASK_STATUSES),
    ...Object.values(SHARED_EMPTY_STATES),
    ...Object.values(SHARED_DISABLED_REASONS),
  ];
  for (const value of allValues) {
    assert.doesNotMatch(value, /^[a-z]+_[a-z_]+$/, `Raw code leaked into wording: ${value}`);
    assert.doesNotMatch(value, /^[A-Z]{3,}(\s+[A-Z]{2,})+$/, `ALL-CAPS label in wording: ${value}`);
  }
});

test("shared status labels match web display-labels.ts canonical mappings", () => {
  for (const [code, label] of Object.entries(SHARED_MATTER_STATUSES)) {
    if (code === "disposed") {
      assert.match(webDisplayLabels, /DISPOSED_MATTER_LABEL\s*=\s*"Disposed"/);
    } else {
      assert.match(webDisplayLabels, new RegExp(`${code}:\\s*"${label}"`));
    }
  }
  for (const [code, label] of Object.entries(SHARED_TASK_STATUSES)) {
    assert.match(webDisplayLabels, new RegExp(`${code}:\\s*"${label}"`));
  }
});

test("formatEnumLabel handles single-word ALL-CAPS and kebab-case enum codes while preserving acronyms, IDs, and free text", async () => {
  const { formatEnumLabel } = await import("./display-labels.ts");
  assert.equal(formatEnumLabel("DISPUTED"), "Disputed");
  assert.equal(formatEnumLabel("ESCALATED"), "Escalated");
  assert.equal(formatEnumLabel("ARCHIVED"), "Archived");
  assert.equal(formatEnumLabel("PRE_FILING_REVIEW"), "Pre filing review");
  assert.equal(formatEnumLabel("NDA"), "NDA");
  assert.equal(formatEnumLabel("WIPO"), "WIPO");
  assert.equal(formatEnumLabel("NCLT"), "NCLT");
  assert.equal(formatEnumLabel("NCDRC"), "NCDRC");
  assert.equal(formatEnumLabel("upi_autopay"), "UPI autopay");
  assert.equal(formatEnumLabel("request-changes"), "Request changes");
  assert.equal(formatEnumLabel("meta-whatsapp"), "Meta WhatsApp");
  assert.equal(formatEnumLabel("in-progress"), "In progress");
  assert.equal(formatEnumLabel("pre-filing"), "Pre-filing");
  assert.equal(formatEnumLabel("IN-PROGRESS"), "In progress");
  assert.equal(formatEnumLabel("ecourts-hc"), "eCourts (High Courts)");
  assert.equal(formatEnumLabel("MAT-2026-042"), "MAT-2026-042");
  assert.equal(formatEnumLabel("Show Cause Notice"), "Show Cause Notice");
});

