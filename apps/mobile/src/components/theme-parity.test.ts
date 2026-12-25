import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// One visual system for web and app (caseops-design skill, rule 8, Option A,
// decided 24 December 2026). The web stylesheet (apps/web/app/globals.css) is
// the source of truth; every colour in the app's theme must equal its web
// token, be a deliberate app-only value, or be on its way out.
//
// DRIFT lists app colours that still differ from the web. Option A on mobile
// (slice R3) brings it to empty: an entry that already matches fails as stale,
// so the list can only shrink. RETIRED lists colours Option A removes (the
// brass accent); R3 deletes them from the theme and from this list.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = path.resolve(__dirname, "..", "..");
const THEME_PATH = path.join(__dirname, "theme.ts");
const WEB_CSS_PATH = path.resolve(MOBILE_ROOT, "..", "web", "app", "globals.css");

/** App colour -> web token it must match. */
const WEB_TOKEN_FOR: Record<string, string> = {
  background: "--color-bg",
  paper: "--color-bg",
  surface: "--color-surface",
  surfaceMuted: "--color-bg-2",
  ink: "--color-ink",
  inkSecondary: "--color-ink-2",
  muted: "--color-mute",
  line: "--color-line",
  lineSubtle: "--color-line-2",
  rule: "--color-rule",
  sidebar: "--color-side",
  sidebarActive: "--color-side-2",
  sidebarLine: "--color-side-line",
  sidebarText: "--color-side-text",
  sidebarMuted: "--color-side-mute",
  brand: "--color-brand-700",
  brandDark: "--color-brand-800",
  tonal: "--color-brand-50",
  info: "--color-info-500",
  success: "--color-success-700",
  successSurface: "--color-success-50",
  warning: "--color-warning-700",
  warningSurface: "--color-warning-50",
  danger: "--color-danger-700",
  dangerSurface: "--color-danger-50",
  violet: "--color-brand-700",
  violetSurface: "--color-brand-50",
};

/** App-only values with a reason; they have no web counterpart. */
const APP_ONLY: Record<string, string> = {
  borderInteractive: "3:1 outline for native inputs and toggles (WCAG 1.4.11); asserted below.",
  infoSurface: "Tint behind info notices; Option A retires info in R2/R3.",
  overlay: "Native sheet scrim (rgba).",
};

/** Colours Option A removes from the app (R3). */
const RETIRED = new Set(["accent", "accentSurface"]);

/** Still different from the web; must reach empty in R3. */
const DRIFT = new Set([
  "background",
  "paper",
  "surfaceMuted",
  "ink",
  "inkSecondary",
  "muted",
  "line",
  "lineSubtle",
  "rule",
  "sidebar",
  "sidebarActive",
  "sidebarLine",
  "sidebarText",
  "sidebarMuted",
  "brand",
  "brandDark",
  "tonal",
  "info",
  "success",
  "successSurface",
  "warning",
  "warningSurface",
  "danger",
  "dangerSurface",
  "violet",
  "violetSurface",
]);

/** Largest OKLab distance that still counts as the same colour (rounding a token to hex moves it by under 0.002). */
const SAME_COLOUR = 0.004;

type Rgb = [number, number, number];

function themeColours(): Record<string, string> {
  const source = fs.readFileSync(THEME_PATH, "utf8");
  const start = source.indexOf("export const colors = {");
  assert.notEqual(start, -1, "theme.ts must export `colors`");
  const end = source.indexOf("\n};", start);
  const body = source.slice(start, end).replace(/\/\/.*$/gm, "");
  const found: Record<string, string> = {};
  for (const match of body.matchAll(/^\s*(\w+):\s*"([^"]+)"/gm)) found[match[1]] = match[2];
  return found;
}

function webTokens(): Map<string, string> {
  const css = fs.readFileSync(WEB_CSS_PATH, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const start = css.indexOf("@theme");
  assert.notEqual(start, -1, "globals.css must have an @theme block");
  const open = css.indexOf("{", start);
  let close = open + 1;
  for (let depth = 1; depth > 0; close += 1) {
    if (css[close] === "{") depth += 1;
    else if (css[close] === "}") depth -= 1;
  }
  const tokens = new Map<string, string>();
  for (const part of css.slice(open + 1, close - 1).split(";")) {
    const colon = part.indexOf(":");
    if (colon > 0) tokens.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim().replace(/\s+/g, " "));
  }
  return tokens;
}

function resolveToken(tokens: Map<string, string>, name: string, seen = new Set<string>()): string {
  const value = tokens.get(name);
  assert.ok(value, `web token ${name} is not defined in @theme`);
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  if (!reference) return value;
  assert.ok(!seen.has(name), `web token ${name} refers to itself`);
  seen.add(name);
  return resolveToken(tokens, reference[1], seen);
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? [...clean].map((c) => c + c).join("") : clean.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as Rgb;
}

/** sRGB (gamma-encoded, 0..1) -> OKLab. */
function rgbToOklab([r, g, b]: Rgb): Rgb {
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab -> sRGB (gamma-encoded, clamped 0..1). */
function oklabToRgb([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map((c) => Math.min(1, Math.max(0, toGamma(c)))) as Rgb;
}

function cssColourToOklab(value: string): Rgb {
  const oklch = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(value);
  if (oklch) {
    const [L, C, h] = oklch.slice(1).map(Number);
    const rad = (h * Math.PI) / 180;
    // Round-trip through sRGB so out-of-gamut values compare as displayed.
    return rgbToOklab(oklabToRgb([L, C * Math.cos(rad), C * Math.sin(rad)]));
  }
  if (/^#[0-9a-fA-F]{3,8}$/.test(value)) return rgbToOklab(hexToRgb(value));
  throw new Error(`Unsupported colour value: ${value}`);
}

const distance = (x: Rgb, y: Rgb) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  const [hi, lo] = [luminance(hexToRgb(foreground)), luminance(hexToRgb(background))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const colours = themeColours();
const tokens = webTokens();

test("the colour conversion matches known reference values", () => {
  assert.ok(distance(cssColourToOklab("oklch(1 0 0)"), cssColourToOklab("#ffffff")) < 0.002);
  assert.ok(distance(cssColourToOklab("oklch(0 0 0)"), cssColourToOklab("#000000")) < 0.002);
  // Web paper and indigo, as measured for the Option A decision.
  assert.ok(distance(cssColourToOklab(resolveToken(tokens, "--color-bg")), cssColourToOklab("#f9f8f4")) < SAME_COLOUR);
  assert.ok(
    distance(cssColourToOklab(resolveToken(tokens, "--color-brand-700")), cssColourToOklab("#1d3d95")) < SAME_COLOUR,
  );
  assert.ok(contrast("#000000", "#ffffff") > 20.9);
});

test("every app colour is classified: web-matched, app-only or retired", () => {
  const unclassified = Object.keys(colours).filter(
    (key) => !(key in WEB_TOKEN_FOR) && !(key in APP_ONLY) && !RETIRED.has(key),
  );
  assert.deepEqual(unclassified, [], "Map new app colours to a web token in theme-parity.test.ts");
  for (const key of [...Object.keys(WEB_TOKEN_FOR), ...Object.keys(APP_ONLY), ...RETIRED]) {
    assert.ok(key in colours, `${key} is listed in theme-parity.test.ts but missing from theme.ts`);
  }
  for (const key of DRIFT) assert.ok(key in WEB_TOKEN_FOR, `DRIFT entry ${key} has no web token`);
});

test("app colours match their web tokens, except the shrinking DRIFT list", () => {
  const mismatched: string[] = [];
  const stale: string[] = [];
  for (const [key, token] of Object.entries(WEB_TOKEN_FOR)) {
    const web = cssColourToOklab(resolveToken(tokens, token));
    const app = cssColourToOklab(colours[key]);
    const same = distance(web, app) <= SAME_COLOUR;
    if (!same && !DRIFT.has(key)) mismatched.push(`${key} ${colours[key]} != ${token}`);
    if (same && DRIFT.has(key)) stale.push(key);
  }
  assert.deepEqual(mismatched, [], "These app colours drifted from the web");
  assert.deepEqual(stale, [], "These now match the web: remove them from DRIFT");
});

test("app text colours keep WCAG AA contrast on the app paper and cards", () => {
  for (const key of ["ink", "inkSecondary", "muted", "brand", "success", "warning", "danger", "info"]) {
    for (const ground of ["background", "surface"]) {
      const ratio = contrast(colours[key], colours[ground]);
      assert.ok(ratio >= 4.5, `${key} on ${ground} is ${ratio.toFixed(2)}:1, below 4.5:1`);
    }
  }
  for (const key of ["sidebarText", "sidebarMuted"]) {
    const ratio = contrast(colours[key], colours.sidebar);
    assert.ok(ratio >= 4.5, `${key} on sidebar is ${ratio.toFixed(2)}:1, below 4.5:1`);
  }
  const outline = contrast(colours.borderInteractive, colours.background);
  assert.ok(outline >= 3, `borderInteractive is ${outline.toFixed(2)}:1, below 3:1`);
});
