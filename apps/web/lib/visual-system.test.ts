// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Visual restyle of 10 December 2026 (NFT-029). The product screens read the
// values in @theme. The public pages keep the look they had until they are
// restyled: a rule in app/globals.css gives them the earlier values whenever
// the page carries no `data-product-surface` mark. jsdom never loads CSS, so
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

// Public pages keep their own editorial look (guarded in full by
// lib/public-look.test.ts). Signed-in product screens adopted the Modern
// Chambers product tokens on 19 December 2026 (Geist Variable, Newsreader
// Variable, warm alabaster paper, deep courtroom ink, judicial indigo, antique
// brass). These checks verify the product tokens stay pinned and cleanly
// separated from the public-page override rule.
const PRODUCT_MODERN_CHAMBERS_TOKENS: Record<string, string> = {
  "--color-line": "oklch(0.882 0.008 82)",
  "--color-line-1": "oklch(0.912 0.006 82)",
  "--color-line-2": "oklch(0.932 0.005 82)",
  "--color-bg": "oklch(0.978 0.005 85)",
  "--color-bg-2": "oklch(0.952 0.007 85)",
  "--radius-xs": "4px",
  "--radius-sm": "5px",
  "--radius-md": "7px",
  "--radius-lg": "9px",
  "--radius-xl": "11px",
  "--radius-2xl": "14px",
  "--button-primary-bg": "var(--color-brand-700)",
  "--button-primary-bg-hover": "var(--color-brand-800)",
  "--button-secondary-bg": "var(--color-surface)",
  "--button-secondary-bg-hover": "var(--color-brand-50)",
  "--button-secondary-text": "var(--color-brand-700)",
  "--button-secondary-border-width": "1px",
  "--button-outline-border": "var(--color-rule)",
  "--button-text": "0.875rem",
  "--button-weight": "600",
  "--badge-radius": "var(--radius-sm)",
  "--badge-px": "0.4375rem",
  "--badge-py": "0.125rem",
};

function resolve(value: string, from: Map<string, string>, depth = 0): string {
  const alias = value.match(/^var\(\s*(--[a-z0-9-]+)\s*\)$/);
  if (!alias || depth > 5) return value;
  return resolve(from.get(alias[1]) ?? theme.get(alias[1]) ?? value, from, depth + 1);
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

const WHITE = "oklch(1 0 0)";
const token = (name: string) => {
  const value = resolve(theme.get(name) ?? "", theme);
  if (!value) throw new Error(`${name} is not in the theme`);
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

describe("visual system: the public pages stay separate from the signed-in product", () => {
  it("keeps the Modern Chambers product tokens in @theme and overrides them on public pages", () => {
    for (const [name, expected] of Object.entries(PRODUCT_MODERN_CHAMBERS_TOKENS)) {
      expect(theme.get(name), `${name} in @theme`).toBe(expected);
      expect(publicLook.has(name), `${name} overridden in public rule`).toBe(true);
      if (!expected.startsWith("var(--color-rule)")) {
        expect(publicLook.get(name), `${name} differs on public pages`).not.toBe(expected);
      }
    }
  });

  it("keeps the mark off every public page", () => {
    expect(publicSources.length).toBeGreaterThan(20);
    for (const { file, text } of publicSources) {
      expect(text.includes("data-product-surface"), `${file} is a public page`).toBe(false);
      expect(/\bAppProviders\b/.test(text), `${file} must not mount the product providers`).toBe(false);
    }
  });

  it("lets a public page use only shared components that read those values", () => {
    // Button (every variant) and Badge take their shape and colour from
    // tokens the public rule sets; the others below were not restyled. A
    // restyled component on a public page would change that page's look
    // without a decision.
    const allowed = new Set(["Badge", "Button", "Container", "SectionHeader", "SkipLink", "Tooltip"]);
    for (const { file, text } of publicSources) {
      for (const match of text.matchAll(/from "@\/components\/ui\/([A-Za-z]+)"/g)) {
        expect(allowed.has(match[1]), `${file} imports components/ui/${match[1]}`).toBe(true);
      }
    }
  });
});

describe("visual system: every product screen carries the mark", () => {
  it("mounts the mark with the product providers", () => {
    expect(read("lib", "providers.tsx")).toContain("<div data-product-surface hidden />");
  });

  it("covers each product route folder", () => {
    for (const route of ["app", "sign-in", "account", "portal", "verify", "office-addin"]) {
      expect(read("app", route, "layout.tsx"), `app/${route}/layout.tsx`).toMatch(/<AppProviders[\s>]/);
    }
    // These two do not mount the product providers, so they carry the mark themselves.
    expect(read("app", "platform", "layout.tsx")).toContain("data-product-surface");
    expect(read("app", "native", "sign-in", "NativeSignIn.tsx")).toContain("data-product-surface");
  });
});

describe("visual system: contrast (WCAG 2.1 AA)", () => {
  const TEXT_FLOOR = 4.5;
  const MARK_FLOOR = 3;

  it("keeps sidebar text readable on the ink sidebar and on its current-page band", () => {
    for (const surface of ["--color-side", "--color-side-2"]) {
      for (const text of ["--color-side-text", "--color-side-mute"]) {
        expect(contrast(token(text), token(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
      }
      expect(contrast(WHITE, token(surface)), `white on ${surface}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
    }
  });

  it("keeps the primary and second-rank buttons readable", () => {
    for (const fill of ["--button-primary-bg", "--button-primary-bg-hover"]) {
      expect(contrast(WHITE, token(fill)), `white on ${fill}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
    }
    for (const fill of ["--button-secondary-bg", "--button-secondary-bg-hover"]) {
      expect(contrast(token("--button-secondary-text"), token(fill)), `second-rank text on ${fill}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
    }
    expect(contrast(WHITE, token("--color-ink")), "the chosen option of a toggle").toBeGreaterThanOrEqual(TEXT_FLOOR);
  });

  it("keeps body, muted and label text readable on the paper page", () => {
    for (const surface of ["--color-bg", "--color-bg-2"]) {
      for (const text of ["--color-ink", "--color-ink-2", "--color-mute"]) {
        expect(contrast(token(text), token(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
      }
    }
  });

  it("keeps each status marker distinguishable from the page it sits on", () => {
    const markers = ["--color-success-600", "--color-info-500", "--color-warning-600", "--color-danger-600", "--color-ink-3"];
    for (const surface of ["--color-bg", "--color-bg-2", "--color-surface"]) {
      for (const marker of markers) {
        expect(contrast(token(marker), token(surface)), `${marker} on ${surface}`).toBeGreaterThanOrEqual(MARK_FLOOR);
      }
    }
  });

  it("keeps OKLCH Badge success and warning tones readable on their own tints", () => {
    expect(contrast(token("--color-success-700"), token("--color-success-50"))).toBeGreaterThanOrEqual(TEXT_FLOOR);
    expect(contrast(token("--color-warning-700"), token("--color-warning-50"))).toBeGreaterThanOrEqual(TEXT_FLOOR);
  });
});

function shippedStyleAndSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return shippedStyleAndSourceFiles(full);
    return /\.(?:tsx?|css)$/.test(entry.name) &&
      !/\.(?:test|spec)\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
      ? [full]
      : [];
  });
}

describe("visual system: Modern Chambers guardrails", () => {
  it("uses zero backdrop-blur utilities anywhere in shipped app or component sources", () => {
    // Compose the token so Tailwind scanning this test file does not emit a dead utility.
    const prefix = `${"backdrop"}-${"blur"}`;
    const blurUtility = new RegExp(`\\b${prefix}(?:-[^\\s"'` + "`" + `]+)?`, "g");
    // Self-check: ensure plain, sized, and arbitrary blur utilities are all caught.
    expect(`bg-white ${prefix} ${prefix}-sm ${prefix}-[2px]`.match(blurUtility)).toEqual([
      prefix,
      `${prefix}-sm`,
      `${prefix}-[2px]`,
    ]);

    const shipped = [
      ...shippedStyleAndSourceFiles(path.join(webRoot, "app")),
      ...shippedStyleAndSourceFiles(path.join(webRoot, "components")),
    ];
    expect(shipped.length).toBeGreaterThan(100);
    const offenders: string[] = [];
    for (const file of shipped) {
      const text = readFileSync(file, "utf8");
      if (blurUtility.test(text)) {
        offenders.push(path.relative(webRoot, file).split(path.sep).join("/"));
      }
      blurUtility.lastIndex = 0;
    }
    expect(offenders).toEqual([]);
  });

  it("does not import retired Atkinson Hyperlegible or Libre Caslon font stylesheets in app/layout.tsx", () => {
    const layout = read("app", "layout.tsx");
    expect(layout).not.toContain("@fontsource/atkinson-hyperlegible");
    expect(layout).not.toContain("@fontsource/libre-caslon-text");
    expect(layout).toContain('import "@fontsource/jetbrains-mono/400.css";');
    expect(layout).toContain('import "@fontsource/jetbrains-mono/500.css";');
    expect(layout).toContain('import "@fontsource-variable/geist/wght.css";');
    expect(layout).toContain('import "@fontsource-variable/newsreader/opsz.css";');
    expect(layout).toContain('import "@fontsource-variable/newsreader/opsz-italic.css";');
  });

  it("styles Badge success and warning tones with OKLCH CSS variables instead of raw green/amber utilities", () => {
    const badge = read("components", "ui", "Badge.tsx");
    const rawGreenOrAmber = new RegExp(`\\b(?:bg|text|border)-(?:${"green"}|${"amber"})-\\d+\\b`);
    expect(badge).not.toMatch(rawGreenOrAmber);
    expect(badge).toContain("bg-[var(--color-success-50)]");
    expect(badge).toContain("text-[var(--color-success-700)]");
    expect(badge).toContain("border-[var(--color-success-300)]");
    expect(badge).toContain("bg-[var(--color-warning-50)]");
    expect(badge).toContain("text-[var(--color-warning-700)]");
    expect(badge).toContain("border-[var(--color-warning-300)]");
  });
});
