// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Wave 6 static plain-language, OKLCH status-token, DateInput, and keyboard
// focus-visibility CI guard. Reads ONLY shipped source files inside apps/web/
// so the web Docker and Cloud Build upload context closure stays self-contained.

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_FILE = /\.tsx?$/;

const PHASE_2_TO_5_PAGES = [
  "app/app/vaults/page.tsx",
  "app/app/knowledge/page.tsx",
  "app/app/workflows/page.tsx",
  "app/app/shared-spaces/page.tsx",
  "app/app/research/brief-analysis/page.tsx",
  "app/app/statutes/point-in-time/page.tsx",
  "app/app/courts/litigation-analytics/page.tsx",
  "app/app/admin/enterprise-security/page.tsx",
  "app/app/admin/enterprise-connectors/page.tsx",
  "app/office-addin/word/page.tsx",
  "app/office-addin/outlook/page.tsx",
  "app/portal/intake/page.tsx",
] as const;

const RAW_UUID_PLACEHOLDER_PATTERN =
  /(?:Enter\s+Matter\s+UUID|Matter\s+UUID|Target\s+UUID)/gi;

const BANNED_JARGON_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: "Phase 2-5 eyebrow", regex: /\bPhase\s+[2-5]\s*·/g },
  { label: "Map-Reduce", regex: /\bMap-Reduce\b/g },
  { label: "Temporal ID", regex: /\bTemporal ID\b/g },
  { label: "Keyset Cursor", regex: /\bKeyset Cursor\b/g },
  { label: "Partner HITL", regex: /\bPartner HITL\b/g },
  {
    label: "DAG pipeline jargon",
    regex: /\bDAG\s+(?:Step|Node|nodes|Trace|validation)\b/g,
  },
  { label: "LI-S11 internal code", regex: /\bLI-S11\b/g },
];

const RAW_SRGB_STATUS_CLASS_PATTERN =
  /\b(?:bg|border|text|ring)-(?:emerald|amber|rose|red|green|indigo|blue)-[0-9]{2,3}\b/g;

const RAW_DATE_INPUT_PATTERN =
  /\btype\s*=\s*(?:["']date["']|\{\s*["']date["']\s*\})/g;

const FOCUS_VISIBLE_REPLACEMENT_PATTERN =
  /focus-visible:(?:(?:after|before):)?(?:ring\b|ring-|outline-2\b|border-|bg-)/;

function shippedSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return shippedSourceFiles(full);
    const shipped =
      !/\.(?:test|spec)\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts");
    return SOURCE_FILE.test(entry.name) && shipped ? [full] : [];
  });
}

function relPath(fullPath: string): string {
  return path.relative(webRoot, fullPath).split(path.sep).join("/");
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

/**
 * Replaces JS/TS line (`//`) and block (`/* ... *\/`) comments with spaces while
 * preserving newlines and string/template literals verbatim (including URLs like
 * `https://...`).
 */
function stripJsComments(source: string): string {
  let out = "";
  let i = 0;
  const len = source.length;
  let quote: '"' | "'" | "`" | null = null;

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : "";

    if (quote !== null) {
      out += ch;
      if (ch === "\\" && i + 1 < len) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      out += "  ";
      i += 2;
      while (i < len && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i + 1 < len) {
        out += "  ";
        i += 2;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

interface StringSpan {
  start: number;
  end: number;
  content: string;
}

/** Extracts top-level string and template-literal spans from comment-stripped TS/TSX. */
function extractStringSpans(code: string): StringSpan[] {
  const spans: StringSpan[] = [];
  let i = 0;
  const len = code.length;

  while (i < len) {
    const ch = code[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const start = i;
      const quote = ch;
      i += 1;
      while (i < len) {
        if (code[i] === "\\" && i + 1 < len) {
          i += 2;
          continue;
        }
        if (quote === "`" && code[i] === "$" && code[i + 1] === "{") {
          // Advance across template interpolation cleanly.
          i += 2;
          let depth = 1;
          while (i < len && depth > 0) {
            if (code[i] === "{") depth += 1;
            else if (code[i] === "}") depth -= 1;
            i += 1;
          }
          continue;
        }
        if (code[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      spans.push({ start, end: i, content: code.slice(start, i) });
      continue;
    }
    i += 1;
  }

  return spans;
}

/**
 * Finds the enclosing `cn(...)` call text if `offset` sits inside one, so
 * multi-argument `cn("focus-visible:outline-none", "focus-visible:ring-2")`
 * expressions are evaluated as a single className expression.
 */
function enclosingCnCall(code: string, offset: number): string | null {
  let depth = 0;
  for (let i = offset - 1; i >= 0; i -= 1) {
    const ch = code[i];
    if (ch === ")") {
      depth += 1;
    } else if (ch === "(") {
      if (depth > 0) {
        depth -= 1;
      } else {
        const prefix = code.slice(Math.max(0, i - 16), i);
        if (/\bcn\s*$/.test(prefix)) {
          let closeDepth = 1;
          let j = i + 1;
          while (j < code.length && closeDepth > 0) {
            if (code[j] === "(") closeDepth += 1;
            else if (code[j] === ")") closeDepth -= 1;
            j += 1;
          }
          return code.slice(i, j);
        }
        return null;
      }
    }
  }
  return null;
}

function findUnreplacedFocusOutlineNone(code: string): number[] {
  const clean = stripJsComments(code);
  const offendingLines: number[] = [];

  for (const span of extractStringSpans(clean)) {
    if (!span.content.includes("focus-visible:outline-none")) continue;
    if (FOCUS_VISIBLE_REPLACEMENT_PATTERN.test(span.content)) continue;

    const cnExpr = enclosingCnCall(clean, span.start);
    if (cnExpr && FOCUS_VISIBLE_REPLACEMENT_PATTERN.test(cnExpr)) continue;

    offendingLines.push(lineOf(clean, span.start));
  }

  return offendingLines;
}

const appAndComponentSources = [
  ...shippedSourceFiles(path.join(webRoot, "app")),
  ...shippedSourceFiles(path.join(webRoot, "components")),
].map((full) => ({
  file: relPath(full),
  text: readFileSync(full, "utf8"),
}));

const productAppSources = [
  "app/app",
  "app/office-addin",
  "app/portal",
]
  .flatMap((dir) => shippedSourceFiles(path.join(webRoot, dir)))
  .map((full) => ({
    file: relPath(full),
    text: readFileSync(full, "utf8"),
  }));

const phase2To5Sources = PHASE_2_TO_5_PAGES.map((rel) => {
  const full = path.join(webRoot, rel);
  return {
    file: rel,
    exists: existsSync(full),
    text: existsSync(full) ? readFileSync(full, "utf8") : "",
  };
});

describe("plain-language UX, OKLCH status tokens, DateInput, and focus visibility", () => {
  it("discovers shipped web sources and all 12 Phase 2-5 pages within apps/web", () => {
    expect(appAndComponentSources.length).toBeGreaterThan(100);
    expect(productAppSources.length).toBeGreaterThan(30);
    expect(
      phase2To5Sources.filter((s) => !s.exists).map((s) => s.file),
    ).toEqual([]);
  });

  it("contains zero raw Matter UUID / Target UUID placeholders across app and components", () => {
    const offenders: string[] = [];
    for (const { file, text } of appAndComponentSources) {
      const clean = stripJsComments(text);
      for (const match of clean.matchAll(RAW_UUID_PLACEHOLDER_PATTERN)) {
        offenders.push(`${file}:${lineOf(clean, match.index ?? 0)} ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("contains zero banned pipeline or rollout-phase jargon in shipped app, office-addin, and portal pages", () => {
    const offenders: string[] = [];
    for (const { file, text } of productAppSources) {
      const clean = stripJsComments(text);
      for (const { label, regex } of BANNED_JARGON_PATTERNS) {
        for (const match of clean.matchAll(regex)) {
          offenders.push(
            `${file}:${lineOf(clean, match.index ?? 0)} [${label}] ${match[0]}`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("uses OKLCH theme variables instead of raw sRGB status classes across all 12 Phase 2-5 pages", () => {
    const offenders: string[] = [];
    for (const { file, text } of phase2To5Sources) {
      const clean = stripJsComments(text);
      for (const match of clean.matchAll(RAW_SRGB_STATUS_CLASS_PATTERN)) {
        offenders.push(`${file}:${lineOf(clean, match.index ?? 0)} ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("uses DateInput instead of raw type='date' inputs across all 12 Phase 2-5 pages", () => {
    const offenders: string[] = [];
    for (const { file, text } of phase2To5Sources) {
      const clean = stripJsComments(text);
      for (const match of clean.matchAll(RAW_DATE_INPUT_PATTERN)) {
        offenders.push(`${file}:${lineOf(clean, match.index ?? 0)} ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("pairs every focus-visible:outline-none with a visible focus replacement across app and components", () => {
    const offenders: string[] = [];
    let checked = 0;
    for (const { file, text } of appAndComponentSources) {
      const clean = stripJsComments(text);
      const count = (clean.match(/focus-visible:outline-none/g) ?? []).length;
      checked += count;
      for (const line of findUnreplacedFocusOutlineNone(text)) {
        offenders.push(`${file}:${line} focus-visible:outline-none without visible focus style`);
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(offenders).toEqual([]);
  });

  it("self-checks that every guard rejects synthetic regressions and ignores comments", () => {
    const uuidProbe = '<Input placeholder="Enter Matter UUID" />';
    expect([...stripJsComments(uuidProbe).matchAll(RAW_UUID_PLACEHOLDER_PATTERN)].length).toBe(1);

    const jargonProbe = [
      "// Phase 3 · Map-Reduce comment must be ignored",
      "/* Partner HITL Temporal ID Keyset Cursor DAG Step LI-S11 */",
      'const visible = "Phase 3 · Map-Reduce Temporal ID Keyset Cursor Partner HITL DAG Step LI-S11";',
    ].join("\n");
    const cleanJargon = stripJsComments(jargonProbe);
    for (const { label, regex } of BANNED_JARGON_PATTERNS) {
      const matches = [...cleanJargon.matchAll(regex)];
      expect(matches.length, label).toBe(1);
      expect(lineOf(cleanJargon, matches[0].index ?? 0), label).toBe(3);
    }

    const srgbProbe = '<div className="bg-emerald-50 border-rose-200 text-amber-800 ring-indigo-500" />';
    expect([...stripJsComments(srgbProbe).matchAll(RAW_SRGB_STATUS_CLASS_PATTERN)].length).toBe(4);

    const dateProbe = '<Input id="d" type="date" />';
    expect([...stripJsComments(dateProbe).matchAll(RAW_DATE_INPUT_PATTERN)].length).toBe(1);

    expect(
      findUnreplacedFocusOutlineNone(
        '<div className="mt-4 focus-visible:outline-none" />',
      ),
    ).toEqual([1]);
    expect(
      findUnreplacedFocusOutlineNone(
        '<div className={cn("mt-4 focus-visible:outline-none", className)} />',
      ),
    ).toEqual([1]);
    expect(
      findUnreplacedFocusOutlineNone(
        '<div className="mt-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]" />',
      ),
    ).toEqual([]);
    expect(
      findUnreplacedFocusOutlineNone(
        '<a className="after:inset-0 focus-visible:outline-none focus-visible:after:ring-2" />',
      ),
    ).toEqual([]);
    expect(
      findUnreplacedFocusOutlineNone(
        '<button className={cn("focus-visible:outline-none", "focus-visible:border-[var(--color-brand-500)]")} />',
      ),
    ).toEqual([]);
  });
});
