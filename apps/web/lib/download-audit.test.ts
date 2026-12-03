import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Bug-006 sweep (2026-12-02): hand-built `<a download>` anchors over
// `URL.createObjectURL(...)` were detached, revoked in the same tick as
// `click()`, or named without an extension. `saveBlob` in lib/download.ts is
// the one way a generated file reaches the browser; this audit fails CI when a
// shipped file builds its own object-URL download again.

const webRoot = path.resolve(__dirname, "..");
const HELPER = "lib/download.ts";

/** Reviewed exceptions: the object URL is owned by something other than a one-off download. */
const ALLOWED: Record<string, string> = {
  "components/drafting/DraftPdfPreview.tsx":
    "The object URL backs the on-screen draft PDF preview and is revoked by its owner on unmount or "
    + "identity change; downloadDraftPdf reuses that live URL (attached anchor, fixed .pdf name) "
    + "after revalidating the digest, so it never revokes a URL it does not own.",
};

const CREATES_OBJECT_URL = /URL\.createObjectURL\(/;
const SETS_ANCHOR_DOWNLOAD = /\.download\s*=(?!=)|setAttribute\(\s*["']download["']|\bdownload=[{"']/;

function buildsObjectUrlDownload(text: string): boolean {
  return CREATES_OBJECT_URL.test(text) && SETS_ANCHOR_DOWNLOAD.test(text);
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

const flagged = sources.filter((source) => source.file !== HELPER && buildsObjectUrlDownload(source.text));

describe("object-URL download audit (Bug-006 sweep)", () => {
  it("flags a hand-built object-URL anchor in every spelling and accepts the helper or a preview-only URL", () => {
    expect(buildsObjectUrlDownload(`const u = URL.createObjectURL(b); a.href = u; a.download = "x.csv"; a.click();`)).toBe(true);
    expect(buildsObjectUrlDownload(`const u = URL.createObjectURL(b); a.setAttribute("download", name);`)).toBe(true);
    expect(buildsObjectUrlDownload(`const u = URL.createObjectURL(b); return <a href={u} download={name}>Save</a>;`)).toBe(true);
    expect(buildsObjectUrlDownload(`saveBlob(blob, "report.csv");`)).toBe(false);
    expect(buildsObjectUrlDownload(`const u = URL.createObjectURL(file); return <img src={u} alt="" />;`)).toBe(false);
    expect(buildsObjectUrlDownload(`if (a.download === "x") return;`)).toBe(false);
  });

  it("walks the shipped web source, including the helper itself", () => {
    expect(sources.length).toBeGreaterThan(300);
    const helper = sources.find((source) => source.file === HELPER);
    expect(helper && buildsObjectUrlDownload(helper.text)).toBe(true);
    expect(sources.some((source) => source.file === "lib/api/endpoints.ts")).toBe(true);
    expect(sources.some((source) => source.file.endsWith(".test.ts") || source.file.endsWith(".test.tsx"))).toBe(false);
  });

  it("routes every object-URL download outside the reviewed exceptions through saveBlob", () => {
    expect(flagged.map((source) => source.file).filter((file) => !(file in ALLOWED))).toEqual([]);
  });

  it("keeps every reviewed exception live and justified", () => {
    for (const [file, reason] of Object.entries(ALLOWED)) {
      expect(reason.length, file).toBeGreaterThan(40);
      expect(flagged.map((source) => source.file), `${file} no longer needs an exception; remove it`).toContain(file);
    }
  });
});
