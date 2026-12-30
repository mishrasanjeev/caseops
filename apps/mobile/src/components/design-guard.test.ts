import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Option A on the app (caseops-design skill, rule 8, 24 December 2026): Geist
// only, no uppercase labels, nothing below 12pt, colours only from theme.ts,
// no brass accent and no coloured side stripes on notices.
//
// A ratchet, like apps/web/lib/design-guard.test.ts. design-guard-baseline.json
// records how many times each source file still uses an old pattern. Counts
// may only go down: a new use fails, and a fixed use fails until the baseline
// is lowered with
//   DESIGN_GUARD_WRITE=1 node --experimental-transform-types --test src/components/design-guard.test.ts
// Review the diff: it must only remove or lower entries.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "..");
const MOBILE_ROOT = path.resolve(SRC_ROOT, "..");
const BASELINE_FILE = path.join(__dirname, "design-guard-baseline.json");

type Rule = { why: string; count: (source: string, file: string) => number };

function countMatches(pattern: RegExp, source: string, keep: (match: RegExpMatchArray) => boolean = () => true) {
  let hits = 0;
  for (const match of source.matchAll(pattern)) if (keep(match)) hits += 1;
  return hits;
}

const RULES: Record<string, Rule> = {
  mono: {
    why: "Use Geist with tabular numbers, not JetBrains Mono.",
    count: (source) => countMatches(/\bfonts\.mono\w*|JetBrainsMono/g, source),
  },
  serif: {
    why: "Product screens use Geist only; no Newsreader.",
    count: (source) => countMatches(/\bfonts\.serif\w*|Newsreader/g, source),
  },
  uppercase: {
    why: "No uppercase labels; write labels in sentence case.",
    count: (source) => countMatches(/textTransform:\s*["']uppercase["']/g, source),
  },
  letterSpacing: {
    why: "No letter-spaced labels.",
    count: (source) => countMatches(/letterSpacing:\s*([\d.]+)/g, source, (m) => Number(m[1]) >= 0.5),
  },
  tinyText: {
    why: "Nothing below 12pt; use the five-step scale (13/15/17/20/26).",
    count: (source) =>
      countMatches(
        /fontSize:\s*(?:([\d.]+)|[^,\n}?]+\?\s*([\d.]+)\s*:\s*([\d.]+))/g,
        source,
        (m) => {
          const vals = [m[1], m[2], m[3]].filter(Boolean).map(Number);
          return vals.some((n) => Number.isFinite(n) && n < 12);
        },
      ),
  },
  hexColour: {
    why: "Every colour comes from theme.ts.",
    count: (source, file) =>
      file === "src/components/theme.ts" ? 0 : countMatches(/["'`]#[0-9a-fA-F]{3,8}["'`]/g, source),
  },
  brass: {
    why: "One action colour (indigo); the brass accent is retired.",
    count: (source) => countMatches(/\bcolors\.accent(?:Surface)?\b/g, source),
  },
  sideStripe: {
    why: "No coloured side stripes; show state with a marker and coloured text.",
    count: (source) =>
      countMatches(/border(?:Left|Right|Start|End)Width:\s*([\d.]+)/g, source, (m) => Number(m[1]) > 1),
  },
};

type Counts = Record<string, Record<string, number>>;

function sourceFiles(dir = SRC_ROOT, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Vendored generated bundles (pdf.js) are not CaseOps UI.
      if (entry.name !== "generated") sourceFiles(full, out);
    } else if (/\.(?:ts|tsx)$/.test(entry.name) && !/\.test\.(?:ts|tsx)$/.test(entry.name)) {
      out.push(path.relative(MOBILE_ROOT, full).split(path.sep).join("/"));
    }
  }
  return out.sort();
}

function measure(): Counts {
  const counts: Counts = Object.fromEntries(Object.keys(RULES).map((rule) => [rule, {}]));
  for (const file of sourceFiles()) {
    const source = fs.readFileSync(path.join(MOBILE_ROOT, file), "utf8");
    for (const [rule, { count }] of Object.entries(RULES)) {
      const hits = count(source, file);
      if (hits > 0) counts[rule][file] = hits;
    }
  }
  return counts;
}

const current = measure();
if (process.env.DESIGN_GUARD_WRITE === "1") {
  fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`);
}
const baseline = JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8")) as Counts;

test("each rule catches the loud version and ignores the quiet one", () => {
  const loud = `const s = { fontFamily: fonts.monoMedium, textTransform: "uppercase", letterSpacing: 0.8,
    fontSize: 10, color: "#B45309", borderColor: colors.accent, borderLeftWidth: 3.5, title: fonts.serifSemiBold };`;
  const quiet = `const s = { fontFamily: fonts.sansSemiBold, fontVariant: ["tabular-nums"], letterSpacing: -0.2,
    fontSize: 13, color: colors.warning, borderWidth: 1, borderLeftWidth: 1 };`;
  for (const [rule, { count }] of Object.entries(RULES)) {
    assert.ok(count(loud, "src/x.tsx") > 0, `${rule} should catch the loud sample`);
    assert.equal(count(quiet, "src/x.tsx"), 0, `${rule} should ignore the quiet sample`);
  }
});

test("the baseline names only known rules and existing files", () => {
  const files = new Set(sourceFiles());
  for (const [rule, perFile] of Object.entries(baseline)) {
    assert.ok(rule in RULES, `unknown rule ${rule}`);
    for (const file of Object.keys(perFile)) assert.ok(files.has(file), `${file} no longer exists; remove it`);
  }
});

for (const [rule, { why }] of Object.entries(RULES)) {
  test(`${rule}: no new uses, and fixed uses are locked in`, () => {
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
    assert.deepEqual(grew, [], `${rule} grew. ${why}`);
    assert.deepEqual(shrank, [], `${rule} went down (good). Lower the baseline with DESIGN_GUARD_WRITE=1.`);
  });
}
