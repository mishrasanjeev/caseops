// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// NFT-027 (WCAG 2.1 AA). Notices are sonner toasts, mounted once with
// `richColors`. The library's own light palette put every coloured notice
// under the 4.5:1 floor for small text: the accessibility sweep of 5 December
// 2026 measured the success notice at 4.26:1 in a browser, and the same
// arithmetic gives 4.35:1 for info and error and 3.08:1 for warning.
// app/globals.css now gives each type house tokens. This audit reads the
// installed library stylesheet and that override, works out what a notice
// paints, and fails on the library's colours.
//
// Keyboard focus is the same story. The library removes the outline from a
// notice and from its action button and leaves rings of 20% and 40% black,
// under the 3:1 a focus indicator needs. A second rule restores the house
// outline; the last four tests cover it.

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireFromWeb = createRequire(path.join(webRoot, "package.json"));
const libraryCss = readFileSync(requireFromWeb.resolve("sonner/dist/styles.css"), "utf8");
const libraryCode = readFileSync(requireFromWeb.resolve("sonner"), "utf8");
const themeCss = readFileSync(path.join(webRoot, "app", "globals.css"), "utf8");

const TYPES = ["success", "info", "warning", "error"] as const;
const PARTS = ["bg", "border", "text"] as const;
const TEXT_FLOOR = 4.5;
const BORDER_FLOOR = 3;
// What a notice can sit on: the page, a muted band, a card or the top bar.
const PAGE_SURFACES = ["--color-bg", "--color-bg-2", "--color-surface"];

type Rule = { selector: string; context: string[]; declarations: Map<string, string> };

/** Style rules with the at-rules that enclose them. Comments are dropped. */
function cssRules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: Rule[] = [];
  const walk = (start: number, end: number, context: string[]) => {
    let cursor = start;
    while (cursor < end) {
      const open = text.indexOf("{", cursor);
      if (open === -1 || open >= end) return;
      let close = open + 1;
      for (let depth = 1; depth > 0; close += 1) {
        if (text[close] === "{") depth += 1;
        else if (text[close] === "}") depth -= 1;
      }
      const prelude = (text.slice(cursor, open).split(";").pop() ?? "").trim().replace(/\s+/g, " ");
      const inner = text.slice(open + 1, close - 1);
      if (prelude.startsWith("@")) {
        walk(open + 1, close - 1, [...context, prelude]);
      } else {
        const declarations = new Map<string, string>();
        for (const part of inner.split(";")) {
          const colon = part.indexOf(":");
          if (colon > 0) declarations.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
        }
        found.push({ selector: prelude.replace(/['"]/g, ""), context, declarations });
      }
      cursor = close;
    }
  };
  walk(0, text.length, []);
  return found;
}

function toSrgb(colour: string): [number, number, number] {
  const text = colour.trim().toLowerCase();
  const shortHex = text.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/);
  if (shortHex) return [shortHex[1], shortHex[2], shortHex[3]].map((digit) => parseInt(digit + digit, 16) / 255) as [number, number, number];
  const hex = text.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/);
  if (hex) return [hex[1], hex[2], hex[3]].map((pair) => parseInt(pair, 16) / 255) as [number, number, number];
  const hsl = text.match(/^hsl\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*\)$/);
  if (hsl) {
    const [hue, saturation, lightness] = [Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100];
    const chroma = saturation * Math.min(lightness, 1 - lightness);
    const channel = (n: number) => {
      const k = (n + hue / 30) % 12;
      return lightness - chroma * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [channel(0), channel(8), channel(4)];
  }
  const oklch = text.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/);
  if (oklch) {
    const [lightness, chroma, hue] = [Number(oklch[1]), Number(oklch[2]), (Number(oklch[3]) * Math.PI) / 180];
    const a = chroma * Math.cos(hue);
    const b = chroma * Math.sin(hue);
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const linear = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    // A channel outside 0..1 is clipped, as a browser paints it on an sRGB screen.
    return linear.map((value) => {
      const clipped = Math.min(1, Math.max(0, value));
      return clipped <= 0.0031308 ? 12.92 * clipped : 1.055 * clipped ** (1 / 2.4) - 0.055;
    }) as [number, number, number];
  }
  throw new Error(`Not a colour this audit can read: ${colour}`);
}

function luminance(colour: string): number {
  const [red, green, blue] = toSrgb(colour).map((value) => {
    const channel = Math.round(Math.min(1, Math.max(0, value)) * 255) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** WCAG 2.1 contrast ratio of two colours. */
function contrast(first: string, second: string): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Black at the given opacity painted over a colour, as an sRGB hex. */
function blackOver(alpha: number, background: string): string {
  return `#${toSrgb(background)
    .map((value) => Math.round(Math.min(1, Math.max(0, value)) * 255 * (1 - alpha)).toString(16).padStart(2, "0"))
    .join("")}`;
}

const libraryRules = cssRules(libraryCss);
const LIBRARY_LIGHT = "[data-sonner-toaster][data-sonner-theme=light]";

function libraryRule(selector: string): Map<string, string> {
  const rule = libraryRules.find((candidate) => candidate.selector === selector && candidate.context.length === 0);
  if (!rule) throw new Error(`The installed sonner stylesheet has no rule "${selector}"`);
  return rule.declarations;
}

// The product's values. Notices are mounted with the product providers only
// (lib/public-look.test.ts holds that), and later blocks of the stylesheet set
// other values of the same tokens for the public pages.
const themeStart = themeCss.indexOf("@theme {");
const productTheme = themeCss.slice(themeStart, themeCss.indexOf("\n}", themeStart));
const houseTokens = new Map(
  [...productTheme.matchAll(/(--color-[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]),
);

/** Rules in a stylesheet of ours that set variables on the light-theme notice list. */
function overrideRules(css: string): Rule[] {
  return cssRules(css).filter((rule) => rule.selector.endsWith(LIBRARY_LIGHT));
}

/** The variables a light-theme notice ends up with, given our stylesheet. */
function noticeVariables(ourCss: string): Map<string, string> {
  const variables = new Map([...libraryRule("[data-sonner-toaster]"), ...libraryRule(LIBRARY_LIGHT)]);
  for (const rule of overrideRules(ourCss)) {
    for (const [name, value] of rule.declarations) variables.set(name, value);
  }
  return variables;
}

function resolve(value: string, variables: Map<string, string>): string {
  let current = value.trim();
  for (let hops = 0; hops < 8; hops += 1) {
    const reference = current.match(/^var\(\s*(--[a-z0-9-]+)\s*\)$/i);
    if (!reference) return current;
    const next = variables.get(reference[1]) ?? houseTokens.get(reference[1]);
    if (!next) throw new Error(`${reference[1]} is not defined`);
    current = next;
  }
  throw new Error(`${value} does not resolve to a colour`);
}

type Painted = {
  background: string;
  border: string;
  text: string;
  closeGlyph: string;
  closeBackground: string;
  closeBackgroundHovered: string;
  actionText: string;
  actionBackground: string;
};

/** What each kind of notice paints, read from the library's own rules. */
function paintedNotices(ourCss: string): Record<string, Painted> {
  const variables = noticeVariables(ourCss);
  const colour = (declarations: Map<string, string>, property: string) => {
    const value = declarations.get(property);
    if (!value) throw new Error(`The installed sonner stylesheet no longer sets ${property} where this audit reads it`);
    return resolve(value.replace(/^1px solid /, ""), variables);
  };
  const plain = libraryRule("[data-sonner-toast][data-styled=true]");
  const plainClose = libraryRule("[data-sonner-toast][data-styled=true] [data-close-button]");
  // Under the pointer every close button takes this background, whatever the type.
  const closeHovered = libraryRule("[data-sonner-toast][data-styled=true]:hover [data-close-button]:hover");
  // An action button is drawn the same on every type.
  const action = libraryRule("[data-sonner-toast][data-styled=true] [data-button]");
  const shared = {
    closeBackgroundHovered: colour(closeHovered, "background"),
    actionText: colour(action, "color"),
    actionBackground: colour(action, "background"),
  };
  const painted: Record<string, Painted> = {
    plain: {
      background: colour(plain, "background"),
      border: colour(plain, "border"),
      text: colour(plain, "color"),
      closeGlyph: colour(plainClose, "color"),
      closeBackground: colour(plainClose, "background"),
      ...shared,
    },
  };
  for (const type of TYPES) {
    const notice = libraryRule(`[data-rich-colors=true][data-sonner-toast][data-type=${type}]`);
    const close = libraryRule(`[data-rich-colors=true][data-sonner-toast][data-type=${type}] [data-close-button]`);
    painted[type] = {
      background: colour(notice, "background"),
      border: colour(notice, "border-color"),
      text: colour(notice, "color"),
      closeGlyph: colour(close, "color"),
      closeBackground: colour(close, "background"),
      ...shared,
    };
  }
  return painted;
}

/** Every reading under its floor, as "type part ratio" lines. */
function shortfalls(ourCss: string): string[] {
  const found: string[] = [];
  for (const [type, paint] of Object.entries(paintedNotices(ourCss))) {
    const text = contrast(paint.text, paint.background);
    if (text < TEXT_FLOOR) found.push(`${type} text ${text.toFixed(2)}`);
    const close = contrast(paint.closeGlyph, paint.closeBackground);
    if (close < TEXT_FLOOR) found.push(`${type} close button ${close.toFixed(2)}`);
    const hovered = contrast(paint.closeGlyph, paint.closeBackgroundHovered);
    if (hovered < TEXT_FLOOR) found.push(`${type} close button under the pointer ${hovered.toFixed(2)}`);
    const action = contrast(paint.actionText, paint.actionBackground);
    if (action < TEXT_FLOOR) found.push(`${type} action button ${action.toFixed(2)}`);
  }
  return found.sort();
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) && !/\.(?:test|spec)\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

// Every place the shipped source mounts a notice list. Read once, here, and
// not inside a test: on a busy disk the walk can take longer than a test may.
const toasterMounts = ["app", "components", "lib"]
  .flatMap((dir) => sourceFiles(path.join(webRoot, dir)))
  .flatMap((file) => [...readFileSync(file, "utf8").matchAll(/<Toaster\b[^>]*>/g)].map((match) => ({
    file: path.relative(webRoot, file).split(path.sep).join("/"),
    tag: match[0],
  })));

describe("notice colours", () => {
  it("reads the stylesheet of the installed sonner the way a notice uses it", () => {
    // If a release renames these, the audit must be re-read, not pass empty.
    const light = libraryRule(LIBRARY_LIGHT);
    for (const type of TYPES) {
      for (const part of PARTS) expect(light.has(`--${type}-${part}`), `--${type}-${part}`).toBe(true);
      const notice = libraryRule(`[data-rich-colors=true][data-sonner-toast][data-type=${type}]`);
      expect(notice.get("background")).toBe(`var(--${type}-bg)`);
      expect(notice.get("border-color")).toBe(`var(--${type}-border)`);
      expect(notice.get("color")).toBe(`var(--${type}-text)`);
    }
    // With rich colours the title and the description both take the notice's colour.
    expect(libraryRule("[data-sonner-toast][data-styled=true] [data-title]").get("color")).toBe("inherit");
    expect(libraryRule("[data-rich-colors=true][data-sonner-toast][data-styled=true] [data-description]").get("color")).toBe("inherit");
  });

  it("agrees with the browser on the library's own colours, and rejects them", () => {
    // 4.26:1 is what axe measured on the success notice on 5 December 2026.
    const library = paintedNotices("");
    expect(contrast(library.success.text, library.success.background)).toBeCloseTo(4.26, 2);
    expect(contrast(library.info.text, library.info.background)).toBeCloseTo(4.35, 2);
    expect(contrast(library.warning.text, library.warning.background)).toBeCloseTo(3.08, 2);
    expect(contrast(library.error.text, library.error.background)).toBeCloseTo(4.35, 2);
    expect(shortfalls("")).toEqual([
      "error close button 4.35",
      "error text 4.35",
      "info close button 4.35",
      "info close button under the pointer 4.40",
      "info text 4.35",
      "success close button 4.26",
      "success close button under the pointer 4.23",
      "success text 4.26",
      "warning close button 3.08",
      "warning close button under the pointer 2.98",
      "warning text 3.08",
    ]);
  });

  it("gives every type house tokens in one rule that the library's stylesheet cannot override", () => {
    const rules = overrideRules(themeCss);
    expect(rules).toHaveLength(1);
    const [rule] = rules;
    // sonner appends its <style> to <head> at run time, after ours and outside
    // any layer. A layered rule would lose to it whatever its selector, and an
    // equal selector would lose on order. Ours is the library's own selector
    // with :root in front, which outranks it wherever the two are placed.
    expect(rule.context, "outside every @layer").toEqual([]);
    expect(rule.selector).toBe(`:root ${LIBRARY_LIGHT}`);

    expect([...rule.declarations.keys()].sort()).toEqual(
      TYPES.flatMap((type) => PARTS.map((part) => `--${type}-${part}`)).sort(),
    );
    for (const [name, value] of rule.declarations) {
      const token = value.match(/^var\((--color-[a-z0-9-]+)\)$/)?.[1];
      expect(token, `${name} names a house token, not a colour of its own`).toBeDefined();
      expect(houseTokens.get(token ?? ""), `${token} is in the theme`).toMatch(/^oklch\(/);
    }
  });

  it("keeps title, description, close button and action button at 4.5:1 or better on every notice", () => {
    expect(shortfalls(themeCss)).toEqual([]);
    const painted = paintedNotices(themeCss);
    expect(Object.keys(painted).sort()).toEqual(["error", "info", "plain", "success", "warning"]);
  });

  it("keeps each type's border at 3:1 or better against the page and against its own tint", () => {
    const painted = paintedNotices(themeCss);
    const readings = TYPES.flatMap((type) => [
      ...PAGE_SURFACES.map((surface) => ({ type, against: surface, ratio: contrast(painted[type].border, houseTokens.get(surface) ?? "") })),
      { type, against: "its tint", ratio: contrast(painted[type].border, painted[type].background) },
    ]);
    expect(readings).toHaveLength(TYPES.length * (PAGE_SURFACES.length + 1));
    expect(readings.filter((reading) => reading.ratio < BORDER_FLOOR)).toEqual([]);
  });

  it("keeps the four types apart by hue", () => {
    // Each also carries its own icon, so colour is never the only signal.
    const variables = noticeVariables(themeCss);
    const hue = (name: string) => Number(resolve(variables.get(name) ?? "", variables).match(/^oklch\([\d.]+\s+[\d.]+\s+([\d.]+)\)$/)?.[1]);
    const hues = TYPES.map((type) => hue(`--${type}-text`));
    for (const [index, first] of hues.entries()) {
      for (const second of hues.slice(index + 1)) {
        const apart = Math.min(Math.abs(first - second), 360 - Math.abs(first - second));
        expect(apart, `${first} and ${second}`).toBeGreaterThanOrEqual(30);
      }
    }
  });

  it("mounts one notice list, on the light theme the override is written for", () => {
    expect(toasterMounts.map((mount) => mount.file)).toEqual(["lib/providers.tsx"]);
    // sonner's dark palette is reached only through `theme`; "system" would
    // follow the device and leave these colours behind.
    expect(toasterMounts[0].tag).toContain('theme="light"');
    expect(toasterMounts[0].tag).toContain("richColors");
  });
});

const FOCUS_SELECTORS = ":root [data-sonner-toast]:focus-visible, :root [data-sonner-toast] [data-button]:focus-visible";
const NOTICE_RING = "[data-sonner-toast]:focus-visible";
const ACTION_RING = "[data-sonner-toast][data-styled=true] [data-button]:focus-visible";

/** The opacity of the 2px black ring the library draws on focus. */
function libraryRing(selector: string): number {
  return Number(libraryRule(selector).get("box-shadow")?.match(/0 0 0 2px rgba\(0, 0, 0, ([\d.]+)\)/)?.[1]);
}

/** The outline the product draws on keyboard focus, from the theme's base layer. */
function houseFocus(): Map<string, string> {
  const rule = cssRules(themeCss).find((candidate) => candidate.selector === ":focus-visible" && candidate.context.join() === "@layer base");
  if (!rule) throw new Error("The theme no longer has a :focus-visible rule in @layer base");
  return rule.declarations;
}

describe("notice focus", () => {
  it("reads where the installed sonner removes the outline, and the rings it leaves", () => {
    // If a release changes these, the rule in globals.css must be re-read.
    expect(libraryRule("[data-sonner-toast]").get("outline")).toBe("none");
    expect(libraryRule("[data-sonner-toast][data-styled=true] [data-button]").get("outline")).toBe("none");
    // The close button never loses the house outline: nothing removes it there.
    expect(libraryRule("[data-sonner-toast][data-styled=true] [data-close-button]").has("outline")).toBe(false);
    // The list that holds the notices loses it too and is left alone: it holds
    // focus only between Alt+T and the first Tab, and the notices open out.
    expect(libraryRule("[data-sonner-toaster]").get("outline")).toBe("none");
    // The markup the rule keys on: a focusable notice, and an action and a
    // cancel button that both carry data-button.
    expect(libraryCode.match(/tabIndex: 0/g)).toHaveLength(1);
    expect(libraryCode.match(/"data-button": true/g)).toHaveLength(2);
    expect(libraryRing(NOTICE_RING)).toBe(0.2);
    expect(libraryRing(ACTION_RING)).toBe(0.4);
  });

  it("finds both of the library's rings under 3:1", () => {
    // Around a notice the ring lies on the page; around an action button it lies on the notice.
    const aroundNotice = PAGE_SURFACES.map((surface) => houseTokens.get(surface) ?? "")
      .map((page) => contrast(blackOver(libraryRing(NOTICE_RING), page), page));
    const aroundAction = Object.values(paintedNotices(themeCss))
      .map((paint) => contrast(blackOver(libraryRing(ACTION_RING), paint.background), paint.background));
    expect(aroundNotice).toHaveLength(PAGE_SURFACES.length);
    expect(aroundAction).toHaveLength(TYPES.length + 1);
    expect(Math.max(...aroundNotice)).toBeLessThan(BORDER_FLOOR);
    expect(Math.min(...aroundNotice)).toBeGreaterThan(1.5);
    expect(Math.max(...aroundAction)).toBeLessThan(BORDER_FLOOR);
    expect(Math.min(...aroundAction)).toBeGreaterThan(2.7);
  });

  it("restores the house outline on a focused notice and its action button, in one rule the library cannot override", () => {
    const rules = cssRules(themeCss).filter((rule) => rule.selector.includes("[data-sonner-toast]") && rule.selector.includes(":focus-visible"));
    expect(rules).toHaveLength(1);
    const [rule] = rules;
    // The house outline sits in @layer base, and the library's `outline: none`
    // is outside any layer, so it wins there. This rule is outside the layers
    // too, and each selector outranks the library's: the notice's is the
    // library's with :root and the focus state added; the button's leaves out
    // the styled attribute and is still one stronger.
    expect(rule.context, "outside every @layer").toEqual([]);
    expect(rule.selector).toBe(FOCUS_SELECTORS);
    const house = houseFocus();
    expect(house.get("outline")).toMatch(/^2px solid var\(--color-[a-z0-9-]+\)$/);
    expect(Object.fromEntries(rule.declarations)).toEqual({
      outline: house.get("outline"),
      "outline-offset": house.get("outline-offset"),
    });
  });

  it("keeps that outline at 3:1 or better against the page and against every notice colour", () => {
    const colour = resolve((houseFocus().get("outline") ?? "").replace(/^2px solid /, ""), new Map());
    const against = [
      ...PAGE_SURFACES.map((surface) => houseTokens.get(surface) ?? ""),
      ...Object.values(paintedNotices(themeCss)).map((paint) => paint.background),
    ];
    expect(against).toHaveLength(PAGE_SURFACES.length + TYPES.length + 1);
    expect(against.map((other) => contrast(colour, other)).filter((ratio) => ratio < BORDER_FLOOR)).toEqual([]);
  });
});
