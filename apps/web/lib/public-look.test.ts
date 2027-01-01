// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Public pages, 10 December 2026 (FT-154, NFT-030). The product screens read
// the values in @theme. The public pages have their own look: a rule in
// app/globals.css gives them their own typefaces and colours whenever the page
// carries no `data-product-surface` mark, and the `surface-ink` utility turns
// the same tokens light on ink for a dark section. jsdom never loads CSS, so
// these checks read the stylesheet and the sources themselves.

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts: string[]) => readFileSync(path.join(webRoot, ...parts), "utf8");
const css = read("app", "globals.css").replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the first block that follows `prelude`. */
function block(prelude: string): Map<string, string> {
  const start = css.indexOf(prelude);
  if (start === -1) throw new Error(`No block for ${prelude}`);
  const open = css.indexOf("{", start + prelude.length);
  let close = open + 1;
  for (let depth = 1; depth > 0; close += 1) {
    if (css[close] === "{") depth += 1;
    else if (css[close] === "}") depth -= 1;
  }
  const found = new Map<string, string>();
  for (const part of css.slice(open + 1, close - 1).split(";")) {
    const colon = part.indexOf(":");
    if (colon > 0) found.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim().replace(/\s+/g, " "));
  }
  return found;
}

const theme = block("@theme");
const PUBLIC_RULE = "body:not(:has([data-product-surface]))";
const publicLook = block(PUBLIC_RULE);
const inkSurface = block("@utility surface-ink");

/** The names in `inherited` that `changes` leaves pointing at a colour it
 * replaced. A custom property that reads `var(--x)` is resolved where it is
 * declared, so a block that changes `--x` has to declare each such name again
 * or the name keeps the old colour inside the block. */
function staleAliases(changes: Map<string, string>, ...inherited: Map<string, string>[]): string[] {
  const stale = new Set<string>();
  for (const declared of inherited) {
    for (const [name, value] of declared) {
      const alias = value.match(/^var\(\s*(--[a-z0-9-]+)\s*\)$/);
      if (alias && changes.has(alias[1]) && !changes.has(name)) stale.add(name);
    }
  }
  return [...stale].sort();
}

const WHITE = "oklch(1 0 0)";
// Tailwind's own `white` (#fff), which the theme's button values point at.
const TAILWIND = new Map([["--color-white", WHITE]]);

function resolve(value: string, from: Map<string, string>, depth = 0): string {
  const alias = value.match(/^var\(\s*(--[a-z0-9-]+)\s*\)$/);
  if (!alias || depth > 5) return value;
  return resolve(from.get(alias[1]) ?? theme.get(alias[1]) ?? TAILWIND.get(alias[1]) ?? value, from, depth + 1);
}

/** WCAG relative luminance of an `oklch(L C H)` colour. */
function luminance(colour: string): number {
  const match = colour.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/);
  if (!match) throw new Error(`Not an opaque oklch colour: ${colour}`);
  const [lightness, chroma, hue] = [Number(match[1]), Number(match[2]), (Number(match[3]) * Math.PI) / 180];
  const [a, b] = [chroma * Math.cos(hue), chroma * Math.sin(hue)];
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (channel: number) => Math.min(1, Math.max(0, channel));
  const red = clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const green = clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const blue = clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** A token as a public page reads it: the public rule first, then the theme. */
const publicToken = (name: string) => {
  const value = resolve(publicLook.get(name) ?? theme.get(name) ?? "", publicLook);
  if (!value) throw new Error(`${name} is not set for the public pages`);
  return value;
};
/** A token as a dark section of a public page reads it. */
const inkToken = (name: string) => {
  const layered = new Map([...publicLook, ...inkSurface]);
  const value = resolve(layered.get(name) ?? theme.get(name) ?? "", layered);
  if (!value) throw new Error(`${name} is not set on the ink surface`);
  return value;
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.tsx?$/.test(name) && !/\.(?:test|spec)\.tsx?$/.test(name) ? [full] : [];
  });
}

// Route folders of the product. Everything else under app/ is a public page.
const PRODUCT_ROUTES = ["app", "sign-in", "account", "portal", "verify", "platform", "native", "office-addin"];
const NOT_PAGES = ["api"];
const appDir = path.join(webRoot, "app");
const publicSources = [
  ...readdirSync(appDir)
    .filter((name) => ![...PRODUCT_ROUTES, ...NOT_PAGES].includes(name))
    .flatMap((name) => {
      const full = path.join(appDir, name);
      if (statSync(full).isDirectory()) return files(full);
      return /\.tsx?$/.test(name) && !/\.(?:test|spec)\.tsx?$/.test(name) ? [full] : [];
    }),
  ...files(path.join(webRoot, "components", "marketing")),
].map((file) => ({ file: path.relative(webRoot, file).split(path.sep).join("/"), text: readFileSync(file, "utf8") }));

describe("the public pages have their own look", () => {
  it("sets the public typefaces, and names the families the vendored files declare", () => {
    const layout = read("app", "layout.tsx");
    const vendored = createRequire(import.meta.url);
    const faces: [token: string, family: string, sheets: string[]][] = [
      ["--font-sans", "Geist Variable", ["@fontsource-variable/geist/wght.css"]],
      [
        "--font-serif",
        "Newsreader Variable",
        ["@fontsource-variable/newsreader/opsz.css", "@fontsource-variable/newsreader/opsz-italic.css"],
      ],
    ];
    for (const [name, family, sheets] of faces) {
      expect(publicLook.get(name), `${name} on a public page`).toMatch(new RegExp(`^"${family}",`));
      // Option A (24 Dec 2026): product screens use Geist for every face name.
      expect(theme.get(name), `${name} in the product`).toContain('"Geist Variable"');
      for (const sheet of sheets) {
        expect(layout, `app/layout.tsx imports ${sheet}`).toContain(`import "${sheet}";`);
        // A family name that the file does not declare falls back to a system
        // font without any error, so the name is checked against the file.
        expect(readFileSync(vendored.resolve(sheet), "utf8"), sheet).toContain(`font-family: '${family}'`);
      }
    }
  });

  it("declares again every alias of a colour the public rule changes", () => {
    expect([...publicLook.keys()].filter((name) => name.startsWith("--color-")).length).toBeGreaterThan(10);
    expect(staleAliases(publicLook, theme)).toEqual([]);
  });

  it("declares again, on the ink surface, every alias of a colour it changes", () => {
    expect([...inkSurface.keys()].filter((name) => name.startsWith("--color-")).length).toBeGreaterThan(10);
    expect(staleAliases(inkSurface, theme, publicLook)).toEqual([]);
  });

  it("draws the ownership strip of a public page on the ink surface", () => {
    const start = css.indexOf(`${PUBLIC_RULE} > aside[aria-label="CaseOps product ownership"]`);
    expect(start).toBeGreaterThan(-1);
    expect(css.slice(start, css.indexOf("}", start))).toContain("@apply surface-ink;");
    expect(read("components", "legal", "ProductOwnershipNotice.tsx")).toContain('aria-label="CaseOps product ownership"');
  });

  it("keeps the mark off every public page", () => {
    expect(publicSources.length).toBeGreaterThan(20);
    for (const { file, text } of publicSources) {
      expect(text.includes("data-product-surface"), `${file} is a public page`).toBe(false);
      expect(/\bAppProviders\b/.test(text), `${file} must not mount the product providers`).toBe(false);
    }
  });

  it("lets a public page use only shared components that read those values", () => {
    // Each of these takes its colours from tokens the public rule sets, and
    // Button its fill and text as well. Another product component on a public
    // page would bring the product's look onto that page without a decision.
    const allowed = new Set([
      "Badge",
      "Button",
      "Container",
      "FragmentAnchor",
      "SectionHeader",
      "SkipLink",
      "Tooltip",
    ]);
    for (const { file, text } of publicSources) {
      for (const match of text.matchAll(/from "@\/components\/ui\/([A-Za-z]+)"/g)) {
        expect(allowed.has(match[1]), `${file} imports components/ui/${match[1]}`).toBe(true);
      }
    }
  });
});

describe("the public pages leave the product as it was", () => {
  it("gives the product's buttons the Modern Chambers values in @theme", () => {
    expect(theme.get("--button-primary-bg")).toBe("var(--color-brand-700)");
    expect(theme.get("--button-primary-bg-hover")).toBe("var(--color-brand-800)");
    // Tailwind's own white, as `text-white` and `bg-white` were.
    expect(theme.get("--button-primary-text")).toBe("var(--color-white)");
    expect(theme.get("--button-outline-bg")).toBe("var(--color-white)");
    expect(theme.get("--button-outline-border")).toBe("var(--color-rule)");
  });

  it("keeps the public colours distinct from the product palette", () => {
    for (const [name, value] of publicLook) {
      if (!name.startsWith("--")) continue;
      expect(theme.has(name) || name === "--radius-3xl", `${name} has a product value`).toBe(true);
      if (/^--color-(?:ink|mute|line|rule|bg|side)/.test(name) && !value.startsWith("var(")) {
        expect(theme.get(name), `${name} in the product`).not.toBe(value);
      }
    }
  });


  it("mounts the mark with the product providers, where the notices are mounted too", () => {
    // lib/toast-contrast.test.ts audits the notice colours against the
    // product's values, so a notice must never be mounted on a public page.
    expect(read("lib", "providers.tsx")).toMatch(/<Toaster[\s>]/);
    for (const { file, text } of publicSources) {
      expect(/from "sonner"/.test(text), `${file} must not raise a notice`).toBe(false);
    }
    expect(read("lib", "providers.tsx")).toContain("<div data-product-surface hidden />");
  });

  it("covers each product route folder", () => {
    for (const route of ["app", "sign-in", "account", "portal", "verify"]) {
      expect(read("app", route, "layout.tsx"), `app/${route}/layout.tsx`).toMatch(/<AppProviders[\s>]/);
    }
    // These two do not mount the product providers, so they carry the mark themselves.
    expect(read("app", "platform", "layout.tsx")).toContain("data-product-surface");
    expect(read("app", "native", "sign-in", "NativeSignIn.tsx")).toContain("data-product-surface");
  });
});

describe("contrast on the public pages (WCAG 2.1 AA)", () => {
  const TEXT_FLOOR = 4.5;
  const TEXT = ["--color-ink", "--color-ink-2", "--color-ink-3", "--color-mute", "--color-mute-2"];
  const SURFACES = ["--color-bg", "--color-bg-2", "--color-bg-3", "--color-surface"];

  it("keeps every text colour readable on every light surface", () => {
    for (const surface of SURFACES) {
      for (const text of [...TEXT, "--color-brand-700"]) {
        expect(contrast(publicToken(text), publicToken(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
      }
    }
  });

  it("keeps every text colour readable on every surface of a dark section", () => {
    for (const surface of SURFACES) {
      for (const text of [...TEXT, "--color-brand-700"]) {
        expect(contrast(inkToken(text), inkToken(surface)), `${text} on ink ${surface}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
      }
    }
  });

  it("keeps the drawn product sidebar readable", () => {
    for (const surface of ["--color-side", "--color-side-2"]) {
      for (const text of ["--color-side-text", "--color-side-mute"]) {
        expect(contrast(publicToken(text), publicToken(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
      }
      expect(contrast(WHITE, publicToken(surface)), `white on ${surface}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
    }
  });

  it("keeps the buttons readable on a light page and in a dark section", () => {
    for (const read of [publicToken, inkToken]) {
      for (const fill of ["--button-primary-bg", "--button-primary-bg-hover"]) {
        expect(contrast(read("--button-primary-text"), read(fill)), `primary text on ${fill}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
      }
      // The outlined button: its text on its own fill.
      expect(contrast(read("--color-ink-2"), read("--button-outline-bg")), "outline text").toBeGreaterThanOrEqual(TEXT_FLOOR);
    }
  });

  it("uses no second-rank button, whose fill a dark section does not set", () => {
    for (const { file, text } of publicSources) {
      expect(/variant=(?:"secondary"|\{"secondary"\})/.test(text), `${file} uses the second-rank button`).toBe(false);
    }
  });

  it("makes the filled button on a dark section the light one", () => {
    expect(luminance(inkToken("--button-primary-bg"))).toBeGreaterThan(luminance(inkToken("--color-bg")) + 0.5);
    expect(luminance(publicToken("--button-primary-bg"))).toBeLessThan(0.05);
  });
});
