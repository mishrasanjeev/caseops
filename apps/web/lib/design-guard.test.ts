// @vitest-environment node
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Option A, the quiet visual system (caseops-design skill, rule 8, 24 December
// 2026). Product screens use one font (Geist), five text sizes, no uppercase or
// tracked labels, colours only from tokens, and no coloured side stripes.
//
// This is a ratchet. design-guard-baseline.json records how many times each
// product file still uses an old pattern. A count may only go down:
//   - a new file that uses a pattern, or a higher count, fails;
//   - a lower count also fails until the baseline is lowered, so progress is
//     locked in. Rewrite it with
//       DESIGN_GUARD_WRITE=1 npx vitest run lib/design-guard.test.ts
//     and review the diff: it must only remove or lower entries.
// Public pages (components/marketing and the public routes) keep their own
// editorial look and are out of scope. Only files inside apps/web are read.

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_FILE = path.join(webRoot, "lib", "design-guard-baseline.json");

/** Product route trees (everything rendered inside AppProviders or the platform shell). */
const PRODUCT_ROOTS = [
  "app/app",
  "app/account",
  "app/native",
  "app/office-addin",
  "app/platform",
  "app/portal",
  "app/sign-in",
  "app/verify",
  "components",
  "lib",
];
// components/guide is shared with the public guide (app/guide); its faces
// resolve through --font-serif/--font-mono, which are Geist on product
// screens and the editorial faces on public pages.
const EXCLUDED_DIRS = new Set(["components/marketing", "components/guide", "node_modules", "__snapshots__"]);
/** Primitives used only by the public marketing pages. */
const EXCLUDED_FILES = new Set(["components/ui/SectionHeader.tsx"]);

const COLOUR_PREFIX = "(?:bg|text|border(?:-[xytrbl])?|ring|fill|stroke|from|via|to|outline|divide|decoration|placeholder|caret|shadow)";
const TAILWIND_PALETTE =
  "(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)";

const DESIGN_GUARD_RULES: Record<string, { pattern: RegExp; why: string }> = {
  mono: {
    pattern: /\bfont-mono\b|var\(--font-mono\)/g,
    why: "Use Geist with tabular numbers (tabular-nums), not a monospace face.",
  },
  serif: {
    pattern: /\bfont-(?:display|serif)\b|var\(--font-(?:serif|display)\)/g,
    why: "Product screens use Geist only; the serif face is for public pages.",
  },
  uppercase: {
    // The CSS class, not the word: password rules say "one uppercase letter"
    // and a checklist item may be keyed "uppercase".
    pattern: /(?<!["'])\buppercase\b(?! (?:\d+-)?letter)|(?<=["'])uppercase\b(?!["'])(?! (?:\d+-)?letter)/g,
    why: "No uppercase labels or eyebrows; write labels in sentence case.",
  },
  tracking: {
    pattern: /(?<!-)\btracking-(?:wide|wider|widest|\[0?\.\d+em\])/g,
    why: "No letter-spaced labels.",
  },
  tinyText: {
    pattern: /\btext-\[(?:[0-9]|1[01])(?:\.\d+)?px\]/g,
    why: "Nothing below 12px; use the five-step scale.",
  },
  rawPalette: {
    pattern: new RegExp(`\\b${COLOUR_PREFIX}-${TAILWIND_PALETTE}-\\d{2,3}\\b`, "g"),
    why: "Every colour comes from a token (var(--color-…)), not the Tailwind palette.",
  },
  hexColour: {
    pattern: new RegExp(`\\b${COLOUR_PREFIX}-\\[#[0-9a-fA-F]{3,8}\\]`, "g"),
    why: "Every colour comes from a token, not a hex literal.",
  },
  brass: {
    pattern: new RegExp(`\\b${COLOUR_PREFIX}-accent-\\d{2,3}\\b|var\\(--color-accent(?:-[\\w]+)?\\)`, "g"),
    why: "One action colour (indigo); the brass accent is retired.",
  },
  disabledFade: {
    pattern: /(?<![\w-])(?:peer-)?disabled:opacity-\d+/g,
    why: "A disabled control is grey (--color-disabled-*) with the reason beside it, not faded.",
  },
  tintedAlert: {
    // A hover/focus tint on a destructive control is feedback, not an alert.
    pattern: /(?<![\w-])(?<!(?:hover|focus|focus-visible|active|group-hover):)bg-\[var\(--color-(?:danger|warning)-(?:50|100)\)\]/g,
    why: "Quiet alerts: a marker and coloured text, not a filled pink or amber box.",
  },
  sideStripe: {
    pattern: /\bborder-[lr]-(?:2|4|8|\[\d)/g,
    why: "No coloured side stripes; show state with a marker and coloured text.",
  },
};

type Counts = Record<string, Record<string, number>>;

function productFiles(): string[] {
  const found: string[] = [];
  const walk = (relative: string) => {
    for (const entry of readdirSync(path.join(webRoot, relative), { withFileTypes: true })) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(child) && !EXCLUDED_DIRS.has(entry.name)) walk(child);
      } else if (
        /\.(?:tsx|ts)$/.test(entry.name) &&
        !/\.test\.tsx?$/.test(entry.name) &&
        !EXCLUDED_FILES.has(child)
      ) {
        found.push(child);
      }
    }
  };
  for (const root of PRODUCT_ROOTS) walk(root);
  return found.sort();
}

function measure(): Counts {
  const counts: Counts = Object.fromEntries(Object.keys(DESIGN_GUARD_RULES).map((rule) => [rule, {}]));
  for (const file of productFiles()) {
    const source = readFileSync(path.join(webRoot, file), "utf8");
    for (const [rule, { pattern }] of Object.entries(DESIGN_GUARD_RULES)) {
      const hits = source.match(pattern)?.length ?? 0;
      if (hits > 0) counts[rule][file] = hits;
    }
  }
  return counts;
}

function readBaseline(): Counts {
  return JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as Counts;
}

const current = measure();
if (process.env.DESIGN_GUARD_WRITE === "1") {
  writeFileSync(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`);
}
const baseline = readBaseline();

describe("Option A design guard (ratchet)", () => {
  it("covers the product route trees and excludes public marketing", () => {
    const files = productFiles();
    expect(files.some((file) => file.startsWith("app/app/"))).toBe(true);
    expect(files.some((file) => file.startsWith("components/ui/"))).toBe(true);
    expect(files.some((file) => file.startsWith("components/marketing/"))).toBe(false);
    expect(files.some((file) => /\.test\.tsx?$/.test(file))).toBe(false);
  });

  it("detects every rule on a known offending sample and ignores the quiet version", () => {
    const loud =
      'className="font-mono font-serif uppercase tracking-[0.14em] text-[11px] text-rose-700 bg-[#fff1f2] text-accent-600 bg-[var(--color-accent-bg)] border-l-4 disabled:opacity-60 bg-[var(--color-danger-50)]"';
    const quiet =
      'className="tabular-nums text-[13px] font-semibold text-[var(--color-danger-700)] tracking-[-0.01em] border-l border-[var(--color-line)] hover:bg-[var(--color-danger-50)] disabled:bg-[var(--color-disabled-bg)]" label="One uppercase letter (A–Z)" id: "uppercase"';
    for (const [rule, { pattern }] of Object.entries(DESIGN_GUARD_RULES)) {
      expect(loud.match(pattern)?.length ?? 0, `${rule} should match the loud sample`).toBeGreaterThan(0);
      expect(quiet.match(pattern)?.length ?? 0, `${rule} should not match the quiet sample`).toBe(0);
    }
  });

  it("baseline names only known rules and existing files", () => {
    const files = new Set(productFiles());
    for (const [rule, perFile] of Object.entries(baseline)) {
      expect(DESIGN_GUARD_RULES, `unknown rule ${rule}`).toHaveProperty(rule);
      for (const file of Object.keys(perFile)) {
        expect(files.has(file), `${file} in the baseline no longer exists; remove it`).toBe(true);
      }
    }
  });

  for (const [rule, { why }] of Object.entries(DESIGN_GUARD_RULES)) {
    it(`${rule}: no new uses, and fixed uses are locked in`, () => {
      const allowed = baseline[rule] ?? {};
      const now = current[rule];
      const grew: string[] = [];
      const shrank: string[] = [];
      for (const file of new Set([...Object.keys(allowed), ...Object.keys(now)])) {
        const before = allowed[file] ?? 0;
        const after = now[file] ?? 0;
        if (after > before) grew.push(`${file}: ${before} -> ${after}`);
        else if (after < before) shrank.push(`${file}: ${before} -> ${after}`);
      }
      expect(grew, `${rule} grew. ${why}`).toEqual([]);
      expect(
        shrank,
        `${rule} went down (good). Lower the baseline: DESIGN_GUARD_WRITE=1 npx vitest run lib/design-guard.test.ts`,
      ).toEqual([]);
    });
  }
});
