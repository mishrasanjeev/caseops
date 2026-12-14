import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Global DD-MM-YYYY date standardization audit (Aishwarya BUG-002, 2026-12-14):
//
// 1. Native <input type="date"> and <input type="datetime-local"> ignore HTML
//    `lang` in Chromium and render OS-locale MM-DD-YYYY. All date inputs must
//    go through `<Input type="date"|"datetime-local">` (which delegates to
//    `<DateInput>` / `<DateTimeInput>` rendering DD-MM-YYYY).
// 2. Uncontrolled react-hook-form `{...register(...)}` on a date `<Input>`
//    reads the displayed DD-MM-YYYY text instead of canonical ISO; date fields
//    in react-hook-form must use `<Controller>`.
// 3. Display dates must use `formatLegalDate`, `formatLegalDateTime`, or
//    `formatLegalDateTimeInZone` from `lib/dates.ts` — never raw
//    `toLocaleDateString(...)` or `formatLegalDate(..., { month: "short" })`.

const webRoot = path.resolve(__dirname, "..");

const RAW_NATIVE_DATE_INPUT = /<input\b[^>]*\btype\s*=\s*["'](?:date|datetime-local)["']/;
const RHF_REGISTER_ON_DATE_INPUT =
  /<Input\b[^>]*(?:\btype\s*=\s*["'](?:date|datetime-local)["'][^>]*\.\.\.\s*(?:[A-Za-z_$][\w$]*\.)?register\(|\.\.\.\s*(?:[A-Za-z_$][\w$]*\.)?register\([^>]*\btype\s*=\s*["'](?:date|datetime-local)["'])/;
const RAW_LOCALE_DATE_STRING = /\.toLocaleDateString\s*\(/;
const SHORT_MONTH_LEGAL_DATE =
  /formatLegalDate\s*\([^)]*month\s*:\s*["']short["']/;

const ALLOWED_TO_LOCALE_DATE_FILES = new Set<string>([
  "lib/dates.ts",
  // Calendar month/week heading labels (e.g. "December 2026", "Mon") — not full dates.
  "app/app/calendar/page.tsx",
]);

function shippedSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return shippedSources(full);
    return /\.tsx?$/.test(entry.name) &&
      !/\.(test|spec)\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
      ? [full]
      : [];
  });
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

const sources = ["app", "components", "lib"]
  .flatMap((dir) => shippedSources(path.join(webRoot, dir)))
  .map((file) => ({
    file: path.relative(webRoot, file).split(path.sep).join("/"),
    text: stripComments(readFileSync(file, "utf8")),
  }));

describe("Global DD-MM-YYYY date format audit (BUG-002)", () => {
  it("detects raw native date inputs, RHF register date inputs, toLocaleDateString, and short-month overrides", () => {
    expect(RAW_NATIVE_DATE_INPUT.test(`<input type="date" value={v} />`)).toBe(true);
    expect(RAW_NATIVE_DATE_INPUT.test(`<Input type="date" value={v} />`)).toBe(false);
    expect(
      RHF_REGISTER_ON_DATE_INPUT.test(`<Input type="date" {...form.register("due_on")} />`),
    ).toBe(true);
    expect(
      RHF_REGISTER_ON_DATE_INPUT.test(`<Input type="date" value={field.value} onChange={field.onChange} />`),
    ).toBe(false);
    expect(RAW_LOCALE_DATE_STRING.test(`new Date(x).toLocaleDateString()`)).toBe(true);
    expect(
      SHORT_MONTH_LEGAL_DATE.test(`formatLegalDate(d, { day: "2-digit", month: "short", year: "numeric" })`),
    ).toBe(true);
  });

  it("never ships raw lowercase <input type='date'|'datetime-local'>", () => {
    const offenders = sources
      .filter((s) => RAW_NATIVE_DATE_INPUT.test(s.text))
      .map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it("never spreads react-hook-form register() onto a date Input", () => {
    const offenders = sources
      .filter((s) => RHF_REGISTER_ON_DATE_INPUT.test(s.text))
      .map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it("never calls raw toLocaleDateString outside reviewed date utilities", () => {
    const offenders = sources
      .filter((s) => !ALLOWED_TO_LOCALE_DATE_FILES.has(s.file) && RAW_LOCALE_DATE_STRING.test(s.text))
      .map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it("never overrides formatLegalDate with month: 'short'", () => {
    const offenders = sources
      .filter((s) => SHORT_MONTH_LEGAL_DATE.test(s.text))
      .map((s) => s.file);
    expect(offenders).toEqual([]);
  });
});
