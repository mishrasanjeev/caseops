import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Tenant calendar day sweep (Aishwarya, 3 Dec 2026): `new Date().toISOString()`
// is a UTC instant, so slicing its date gives the UTC calendar day, which is
// yesterday in India until 05:30. IP forms defaulted "effective from", "filed
// on" and "hearing on" to that day. A form's "today" is the user's calendar day
// (`todayLocalDateInput` in lib/dates.ts) or the workspace day the server
// returns; never the UTC day.

const webRoot = path.resolve(__dirname, "..");

const UTC_TODAY =
  /new Date\(\s*(?:Date\.now\(\)\s*)?\)\s*\.toISOString\(\)\s*\.(?:slice\(\s*0\s*,\s*10\s*\)|substring\(\s*0\s*,\s*10\s*\)|substr\(\s*0\s*,\s*10\s*\)|split\(\s*["'`]T["'`]\s*\)\s*\[\s*0\s*\])/;

function readsUtcToday(text: string): boolean {
  return UTC_TODAY.test(text);
}

function shippedSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return shippedSources(full);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")
      ? [full]
      : [];
  });
}

const sources = ["app", "components", "lib"]
  .flatMap((dir) => shippedSources(path.join(webRoot, dir)))
  .map((file) => ({
    file: path.relative(webRoot, file).split(path.sep).join("/"),
    text: readFileSync(file, "utf8"),
  }));

describe("UTC calendar day audit (tenant calendar day sweep)", () => {
  it("flags every spelling of today's UTC date and accepts the local-day helper", () => {
    expect(readsUtcToday(`const TODAY = new Date().toISOString().slice(0, 10);`)).toBe(true);
    expect(readsUtcToday(`useState(new Date().toISOString().split("T")[0])`)).toBe(true);
    expect(readsUtcToday(`new Date(Date.now()).toISOString().substring(0, 10)`)).toBe(true);
    expect(readsUtcToday(`const TODAY = todayLocalDateInput();`)).toBe(false);
    expect(readsUtcToday(`const stamp = new Date().toISOString();`)).toBe(false);
    expect(readsUtcToday(`new Date(\`\${value}T00:00:00Z\`).toISOString().slice(0, 10)`)).toBe(false);
  });

  it("walks the shipped web source", () => {
    expect(sources.length).toBeGreaterThan(300);
    expect(sources.some((source) => source.file === "lib/dates.ts")).toBe(true);
    expect(sources.some((source) => source.file.endsWith(".test.ts") || source.file.endsWith(".test.tsx"))).toBe(false);
  });

  it("never defaults a date to the UTC calendar day", () => {
    expect(sources.filter((source) => readsUtcToday(source.text)).map((source) => source.file)).toEqual([]);
  });
});
