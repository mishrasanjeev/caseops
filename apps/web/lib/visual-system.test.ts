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

// What every one of these tokens was on main before the restyle (release
// 43394d956). The public pages must keep reading exactly these.
const BEFORE_RESTYLE: Record<string, string> = {
  "--color-line": "oklch(0.93 0.006 265)",
  "--color-line-1": "oklch(0.95 0.005 265)",
  "--color-line-2": "oklch(0.96 0.004 265)",
  "--color-bg": "oklch(0.985 0.003 265)",
  "--color-bg-2": "oklch(0.965 0.005 265)",
  "--radius-xs": "4px",
  "--radius-sm": "6px",
  "--radius-md": "10px",
  "--radius-lg": "14px",
  "--radius-xl": "20px",
  "--radius-2xl": "28px",
  "--shadow-soft": "0 1px 2px oklch(0.15 0.024 265 / 0.04), 0 4px 12px oklch(0.15 0.024 265 / 0.04)",
  "--shadow-raised": "0 1px 2px oklch(0.15 0.024 265 / 0.06), 0 8px 24px oklch(0.15 0.024 265 / 0.06)",
  "--shadow-lifted": "0 10px 40px oklch(0.15 0.024 265 / 0.10), 0 2px 6px oklch(0.15 0.024 265 / 0.06)",
  // The values the shared Button and Badge had written into their classes.
  "--button-primary-bg": "var(--color-ink)",
  "--button-primary-bg-hover": "var(--color-ink-2)",
  "--button-secondary-bg": "var(--color-brand-700)",
  "--button-secondary-bg-hover": "var(--color-brand-800)",
  "--button-secondary-text": "white",
  "--button-secondary-border-width": "0px",
  "--button-outline-border": "var(--color-line)",
  "--button-text": "0.9375rem",
  "--button-weight": "500",
  "--badge-radius": "9999px",
  "--badge-px": "0.625rem",
  "--badge-py": "0.25rem",
};

// A theme alias is resolved where it is declared, so the public rule has to
// declare again each alias of a colour it changes.
const ALIASES_OF_CHANGED_COLOURS: Record<string, string> = {
  "--color-border": "var(--color-line)",
  "--color-bg-subtle": "var(--color-bg-2)",
  "--color-surface-muted": "var(--color-bg-2)",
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
const PRODUCT_ROUTES = ["app", "sign-in", "account", "portal", "verify", "platform", "native"];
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

describe("visual system: the public pages keep the look they had", () => {
  it("gives a page without the product mark every value the restyle changed", () => {
    expect(Object.fromEntries(publicLook)).toEqual({ ...BEFORE_RESTYLE, ...ALIASES_OF_CHANGED_COLOURS });
  });

  it("changes each of those values for the product, so the rule is not a copy of the theme", () => {
    for (const [name, before] of Object.entries(BEFORE_RESTYLE)) {
      expect(theme.has(name), `${name} is a theme token`).toBe(true);
      expect(theme.get(name), `${name} differs in the product`).not.toBe(before);
    }
  });

  it("declares again every theme alias of a colour the public rule changes", () => {
    const changed = Object.keys(BEFORE_RESTYLE).filter((name) => name.startsWith("--color-"));
    const aliases = [...theme].filter(([, value]) => changed.some((name) => value === `var(${name})`)).map(([name]) => name);
    expect(aliases.sort()).toEqual(Object.keys(ALIASES_OF_CHANGED_COLOURS).sort());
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
    for (const route of ["app", "sign-in", "account", "portal", "verify"]) {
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
});
