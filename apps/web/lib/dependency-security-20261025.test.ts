// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const readJson = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
const manifest = readJson("apps/web/package.json");
const rootManifest = readJson("package.json");
const lock = readJson("package-lock.json") as {
  packages: Record<string, { version?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>;
};
const require = createRequire(import.meta.url);

describe("October25 security advisory closure (#559)", () => {
  it("pins reviewed zod in manifest, lock and every installed copy", () => {
    expect(manifest.dependencies.zod).toBe("4.6.7");
    expect(lock.packages["apps/web"].dependencies?.zod).toBe("4.6.7");
    const copies = Object.entries(lock.packages).filter(([key]) => key.endsWith("/node_modules/zod") || key === "node_modules/zod");
    expect(copies.length).toBeGreaterThan(0);
    for (const [key, value] of copies) expect(value.version, key).toBe("4.6.7");
    expect(require("zod/package.json").version).toBe("4.6.7");
  });

  it("removes unused nodemailer and its type package from manifest, lock and node_modules", () => {
    expect(manifest.dependencies.nodemailer).toBeUndefined();
    expect(manifest.devDependencies["@types/nodemailer"]).toBeUndefined();
    expect(lock.packages["apps/web"].dependencies?.nodemailer).toBeUndefined();
    expect(lock.packages["apps/web"].devDependencies?.["@types/nodemailer"]).toBeUndefined();
    const copies = Object.keys(lock.packages).filter((key) =>
      /(?:^|\/)node_modules\/(?:@types\/)?nodemailer$/.test(key),
    );
    expect(copies).toEqual([]);
    expect(existsSync(path.join(root, "node_modules/nodemailer"))).toBe(false);
    expect(existsSync(path.join(root, "apps/web/node_modules/nodemailer"))).toBe(false);
  });

  it("excludes every vulnerable undici copy while preserving the supported Node runtime", () => {
    expect(rootManifest.overrides.undici).toBe("7.30.2");
    const copies = Object.entries(lock.packages).filter(([key]) => key.endsWith("/node_modules/undici") || key === "node_modules/undici");
    expect(copies.length).toBeGreaterThan(0);
    for (const [key, value] of copies) expect(value.version, key).toBe("7.30.2");
    expect(require("undici/package.json").version).toBe("7.30.2");
  });

  it("preserves ordinary cross-origin redirect header policy with tuple-array headers", async () => {
    // This explicitly exercises npm Undici, not Node's embedded fetch runtime.
    expect(require("undici/package.json").version).toBe("7.30.2");
    expect(require.resolve("undici")).toContain(`${path.sep}node_modules${path.sep}undici${path.sep}`);
    const { fetch } = require("undici") as typeof import("undici");
    expect(fetch).not.toBe(globalThis.fetch);
    const { probeUndiciRedirect } = require("../../../tests/fixtures/undici-loopback-redirect-probe.cjs") as {
      probeUndiciRedirect: (client: typeof fetch) => Promise<void>;
    };
    await probeUndiciRedirect(fetch);
  });
});
