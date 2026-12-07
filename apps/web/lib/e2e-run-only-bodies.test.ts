// @vitest-environment node

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

// Run-only test bodies (#729). Cold App `--list` compiles every spec it collects, and on slow
// hosted Windows runners that compile overran the 15 s metadata constructor. A converted spec
// keeps only its declarations; every test and hook body lives in a sibling `<spec>.body.cjs`
// that the spec requires when the test runs, so listing never compiles it. The bodies are plain
// `// @ts-check` CommonJS kept out of Playwright's transform, because a module first compiled
// inside a worker gets no source map and would report compiled failure positions.
//   G1  every test/hook callback in a converted spec only forwards to its body function;
//   G2  every body is `// @ts-check` CommonJS exporting exactly what its spec calls;
//   G3  every root Playwright config under tests/e2e keeps bodies out of the transform;
//   G4  every TypeScript module a body requires is also loaded by its spec (source maps);
//   G5  every spec is converted or listed in tests/e2e/run-only-bodies-pending.txt.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const e2eRoot = path.join(root, "tests", "e2e");
const PENDING = "run-only-bodies-pending.txt";
const SUPPORT = "./tests/e2e/support/run-only-bodies";
const RUN_MODIFIERS = new Set(["only", "skip", "fixme", "fail", "slow"]);
const HOOKS = new Set(["beforeEach", "afterEach", "beforeAll", "afterAll"]);

type Fn = ts.ArrowFunction | ts.FunctionExpression;
const parse = (name: string, text: string, kind = ts.ScriptKind.TS) =>
  ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, kind);
const isFn = (node: ts.Node | undefined): node is Fn =>
  !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
const bodyFileOf = (spec: string) => `${spec.replace(/\.spec\.ts$/, "")}.body.cjs`;

function calleeChain(expression: ts.Expression): string[] | null {
  const chain: string[] = [];
  while (ts.isPropertyAccessExpression(expression)) {
    chain.unshift(expression.name.text);
    expression = expression.expression;
  }
  return ts.isIdentifier(expression) ? [expression.text, ...chain] : null;
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap(element => ts.isOmittedExpression(element) ? [] : bindingNames(element.name));
}

// `test` imported from @playwright/test or a support module, plus local `test.extend(...)` objects.
function testObjects(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    const bindings = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : undefined;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if ((element.propertyName ?? element.name).text === "test") names.add(element.name.text);
      }
    }
  }
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer;
      const chain = init && ts.isCallExpression(init) ? calleeChain(init.expression) : null;
      if (ts.isIdentifier(declaration.name) && chain?.length === 2 && chain[1] === "extend" && names.has(chain[0])) {
        names.add(declaration.name.text);
      }
    }
  }
  return names;
}

// Test bodies and hooks: what Playwright calls only when a test runs.
function runOnlyCallbacks(source: ts.SourceFile): Fn[] {
  const tests = testObjects(source);
  const callbacks: Fn[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const chain = calleeChain(node.expression);
      const last = node.arguments[node.arguments.length - 1];
      if (chain && tests.has(chain[0]) && isFn(last)) {
        const members = chain.slice(1);
        const hook = members.length === 1 && HOOKS.has(members[0]);
        const declaration = members.length === 0 || (members.length === 1 && RUN_MODIFIERS.has(members[0]));
        if (hook || (declaration && node.arguments.length >= 2 && !isFn(node.arguments[0]))) {
          callbacks.push(last);
          return;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return callbacks;
}

// Bindings a callback can capture from the skeleton: loop variables, describe-local constants
// and enclosing parameters, never module-level declarations. Captures are passed by value, so a
// describe-local `let` or `var` (state a hook assigns and tests read) is reported as mutable: a
// body's assignment to it would never reach the other callbacks.
function enclosingBindings(node: ts.Node): { names: Set<string>; mutable: Set<string> } {
  const names = new Set<string>();
  const mutable = new Set<string>();
  for (let parent = node.parent; parent && !ts.isSourceFile(parent); parent = parent.parent) {
    if ((ts.isForOfStatement(parent) || ts.isForInStatement(parent) || ts.isForStatement(parent))
      && parent.initializer && ts.isVariableDeclarationList(parent.initializer)) {
      parent.initializer.declarations.forEach(d => bindingNames(d.name).forEach(n => names.add(n)));
    }
    if (ts.isBlock(parent) && ts.isFunctionLike(parent.parent)) {
      for (const statement of parent.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        const into = statement.declarationList.flags & ts.NodeFlags.Const ? names : mutable;
        statement.declarationList.declarations.forEach(d => bindingNames(d.name).forEach(n => into.add(n)));
      }
    }
    if (ts.isFunctionLike(parent)) parent.parameters.forEach(p => bindingNames(p.name).forEach(n => names.add(n)));
  }
  return { names, mutable };
}

// G1: the spec is a declaration skeleton. Returns violations and the body functions it calls.
export function skeletonViolations(spec: string, text: string): { violations: string[]; calls: string[] } {
  const source = parse(spec, text);
  const violations: string[] = [];
  const calls: string[] = [];
  const expected = `./${path.posix.basename(bodyFileOf(spec))}`;
  const loaders = source.statements.filter(ts.isVariableStatement).flatMap(s => [...s.declarationList.declarations])
    .filter(d => ts.isIdentifier(d.name) && d.name.text === "body");
  const loader = loaders[0]?.initializer;
  const loaderOk = loaders.length === 1 && loader && ts.isArrowFunction(loader) && loader.parameters.length === 0
    && loader.type && ts.isImportTypeNode(loader.type) && loader.type.isTypeOf
    && ts.isLiteralTypeNode(loader.type.argument) && ts.isStringLiteral(loader.type.argument.literal)
    && loader.type.argument.literal.text === expected
    && ts.isCallExpression(loader.body) && ts.isIdentifier(loader.body.expression)
    && loader.body.expression.text === "require" && loader.body.arguments.length === 1
    && ts.isStringLiteral(loader.body.arguments[0]) && loader.body.arguments[0].text === expected;
  if (!loaderOk) violations.push(`${spec}: needs exactly one loader const body = (): typeof import("${expected}") => require("${expected}")`);

  const callbacks = runOnlyCallbacks(source);
  if (!callbacks.length) violations.push(`${spec}: declares no tests or hooks`);
  for (const fn of callbacks) {
    const at = `${spec}:${source.getLineAndCharacterOfPosition(fn.getStart(source)).line + 1}`;
    const call = fn.body;
    const target = ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) ? call.expression : null;
    const load = target?.expression;
    if (!target || !load || !ts.isCallExpression(load) || !ts.isIdentifier(load.expression)
      || load.expression.text !== "body" || load.arguments.length !== 0 || !ts.isCallExpression(call)) {
      violations.push(`${at}: a test or hook callback must only forward to body().<name>(...)`);
      continue;
    }
    calls.push(target.name.text);
    const args = [...call.arguments];
    const [fixtures, info] = fn.parameters;
    if (fixtures) {
      const arg = args.shift();
      if (ts.isObjectBindingPattern(fixtures.name)) {
        const want = fixtures.name.elements.map(e => `${(e.propertyName ?? e.name).getText(source)}:${e.name.getText(source)}`);
        const got = arg && ts.isObjectLiteralExpression(arg) ? arg.properties.map(p =>
          ts.isShorthandPropertyAssignment(p) ? `${p.name.text}:${p.name.text}`
            : ts.isPropertyAssignment(p) && ts.isIdentifier(p.initializer) ? `${p.name.getText(source)}:${p.initializer.text}` : "?") : ["?"];
        if (fixtures.name.elements.some(e => e.dotDotDotToken || e.initializer) || want.join(",") !== got.join(",")) {
          violations.push(`${at}: forward exactly the destructured fixtures { ${want.join(", ")} }`);
        }
      } else if (!arg || !ts.isIdentifier(arg) || arg.text !== fixtures.name.getText(source)) {
        violations.push(`${at}: forward the fixtures parameter unchanged`);
      }
    }
    if (info) {
      const arg = args.shift();
      if (!arg || !ts.isIdentifier(arg) || arg.text !== info.name.getText(source)) violations.push(`${at}: forward testInfo unchanged`);
    }
    if (fn.parameters.length > 2) violations.push(`${at}: a callback takes at most fixtures and testInfo`);
    const captured = args.shift();
    if (captured) {
      const { names: allowed, mutable } = enclosingBindings(fn);
      const shorthand = ts.isObjectLiteralExpression(captured) ? captured.properties.filter(ts.isShorthandPropertyAssignment) : [];
      const passedMutable = shorthand.map(p => p.name.text).filter(name => mutable.has(name));
      const ok = ts.isObjectLiteralExpression(captured) && captured.properties.length > 0
        && captured.properties.every(p => ts.isShorthandPropertyAssignment(p) && (allowed.has(p.name.text) || mutable.has(p.name.text)));
      if (passedMutable.length) {
        violations.push(`${at}: describe-level let/var state (${passedMutable.join(", ")}) would be copied by the capture; keep it in the body module`);
      } else if (!ok) violations.push(`${at}: the extra argument may only carry loop or describe bindings as { name }`);
    }
    if (args.length) violations.push(`${at}: unexpected extra arguments`);
  }
  if (new Set(calls).size !== calls.length) violations.push(`${spec}: each body function is called by exactly one declaration`);

  // body() anywhere else would load the body while tests are listed.
  let loads = 0;
  const count = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "body") loads++;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require"
      && node.arguments.some(a => ts.isStringLiteral(a) && a.text.endsWith(".body.cjs"))
      && !(loader && node === (loader as ts.ArrowFunction).body)) {
      violations.push(`${spec}: require a body only through the body() loader`);
    }
    ts.forEachChild(node, count);
  };
  count(source);
  if (loads !== callbacks.length) violations.push(`${spec}: body() may only be called inside test and hook callbacks`);
  return { violations, calls };
}

// G2: the body is checked CommonJS that exports exactly the functions its spec calls.
export function bodyViolations(file: string, text: string, calls: string[]): string[] {
  const violations: string[] = [];
  if (!text.startsWith("// @ts-check")) violations.push(`${file}: first line must be // @ts-check`);
  if (/@ts-(?:ignore|nocheck|expect-error)\b/.test(text)) violations.push(`${file}: type checks may not be suppressed`);
  // A line break inside a comment directly after `return` or `throw` ends the statement (ASI), so
  // `return /** @type {{⏎ ... }} */ (value);` returns undefined. Casts stay on one line.
  for (const cast of text.matchAll(/\/\*\*((?:(?!\*\/)[\s\S])*)\*\/(?=\s*\()/g)) {
    if (/@(?:type|satisfies)\b/.test(cast[1]) && /\n/.test(cast[1])) {
      violations.push(`${file}:${text.slice(0, cast.index).split("\n").length}: keep a JSDoc cast on one line`);
    }
  }
  const source = parse(file, text, ts.ScriptKind.JS);
  const functions = new Set(source.statements.filter(ts.isFunctionDeclaration).flatMap(f => f.name ? [f.name.text] : []));
  const exportsAt = source.statements.filter(s => ts.isExpressionStatement(s) && ts.isBinaryExpression(s.expression)
    && s.expression.left.getText(source) === "module.exports");
  if (source.statements.some(s => ts.isImportDeclaration(s) || ts.isExportDeclaration(s) || ts.isExportAssignment(s)
    || (ts.canHaveModifiers(s) && ts.getModifiers(s)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)))) {
    violations.push(`${file}: use require and module.exports, not ES module syntax`);
  }
  // JSON files and Node built-ins have no ES-module default, so `require(x).default` is undefined.
  // checkJs cannot see it: synthetic default imports give a JSON module a typed `default`.
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === "default" && ts.isCallExpression(node.expression)
      && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "require"
      && node.expression.arguments.length === 1 && ts.isStringLiteral(node.expression.arguments[0])) {
      const target = node.expression.arguments[0].text;
      if (target.endsWith(".json") || target.startsWith("node:") || builtinModules.includes(target)) {
        violations.push(`${file}: require("${target}") has no .default; use the module itself`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const object = exportsAt.length === 1 ? ((exportsAt[0] as ts.ExpressionStatement).expression as ts.BinaryExpression).right : null;
  if (!object || !ts.isObjectLiteralExpression(object) || !object.properties.every(ts.isShorthandPropertyAssignment)) {
    violations.push(`${file}: end with one module.exports = { name, ... } of shorthand names`);
    return violations;
  }
  // One name per line: gitleaks' generic-api-key rule reads `fooApiBar, longName` on one line as a
  // key assignment, and the secret-scan gate permits no new suppression.
  const lines = [object.getStart(source), ...object.properties.map(p => p.getStart(source))]
    .map(at => source.getLineAndCharacterOfPosition(at).line);
  if (new Set(lines).size !== lines.length) violations.push(`${file}: list module.exports names one per line`);
  const exported = object.properties.map(p => (p as ts.ShorthandPropertyAssignment).name.text);
  const missing = calls.filter(name => !exported.includes(name));
  const extra = exported.filter(name => !calls.includes(name));
  if (missing.length) violations.push(`${file}: missing exports ${missing.join(", ")}`);
  if (extra.length) violations.push(`${file}: exports not called by its spec ${extra.join(", ")}`);
  const notFunctions = exported.filter(name => !functions.has(name));
  if (notFunctions.length) violations.push(`${file}: exports must be top-level functions: ${notFunctions.join(", ")}`);
  return violations;
}

// G4: every TypeScript module a body requires is loaded by the spec, so it compiles in the
// runner with a source map; a worker-only compile would report compiled failure positions.
export function requireViolations(spec: string, specText: string, bodyText: string,
  resolve: (specifier: string) => string | null): string[] {
  const violations: string[] = [];
  const body = parse(bodyFileOf(spec), bodyText, ts.ScriptKind.JS);
  const skeleton = parse(spec, specText);
  const loaded = new Set<string>();
  for (const statement of skeleton.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const clause = statement.importClause;
    if (!clause) { loaded.add(statement.moduleSpecifier.text); continue; }
    if (clause.isTypeOnly) continue;
    const names = [clause.name?.text, ...(clause.namedBindings && ts.isNamedImports(clause.namedBindings)
      ? clause.namedBindings.elements.filter(e => !e.isTypeOnly).map(e => e.name.text)
      : clause.namedBindings ? [clause.namedBindings.name.text] : [])].filter((n): n is string => !!n);
    let used = false;
    const visit = (node: ts.Node) => {
      if (used || node === statement) return;
      if (ts.isIdentifier(node) && names.includes(node.text)) {
        let typePosition = false;
        for (let p: ts.Node | undefined = node.parent; p; p = p.parent) if (ts.isTypeNode(p)) typePosition = true;
        if (!typePosition) used = true;
      }
      ts.forEachChild(node, visit);
    };
    visit(skeleton);
    if (used) loaded.add(statement.moduleSpecifier.text);
  }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require") {
      const [arg] = node.arguments;
      if (!arg || !ts.isStringLiteral(arg) || node.arguments.length !== 1) {
        violations.push(`${bodyFileOf(spec)}: require only literal module names`);
      } else if (arg.text.startsWith(".")) {
        const target = resolve(arg.text);
        if (target && /\.tsx?$/.test(target)) {
          if (!loaded.has(arg.text)) violations.push(`${spec}: import "${arg.text}" so its failures keep source maps in the body`);
        } else if (!target || !target.endsWith(".json")) {
          violations.push(`${bodyFileOf(spec)}: relative require "${arg.text}" must be a TypeScript module or JSON`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return violations;
}

// G3: each root config whose testDir is under tests/e2e passes RUN_ONLY_BODY_FILES to
// build.external; a config that spreads another inherits it and must not override build.
export function configViolations(configs: Map<string, string>): string[] {
  const violations: string[] = [];
  for (const [name, text] of configs) {
    const source = parse(name, text);
    const exported = source.statements.find(ts.isExportAssignment)?.expression;
    const object = exported && ts.isCallExpression(exported) ? exported.arguments[0] : exported;
    if (!object || !ts.isObjectLiteralExpression(object)) { violations.push(`${name}: default export is not a config object`); continue; }
    const property = (key: string) => object.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(source) === key) as
      ts.PropertyAssignment | undefined;
    const spreads = object.properties.filter(ts.isSpreadAssignment);
    if (spreads.length) {
      if (property("build")) violations.push(`${name}: inherits build.external from its base config; do not override build`);
      for (const spread of spreads) {
        const base = spread.expression.getText(source);
        const from = source.statements.find(s => ts.isImportDeclaration(s) && s.importClause?.name?.text === base) as ts.ImportDeclaration | undefined;
        const target = from && ts.isStringLiteral(from.moduleSpecifier) ? `${from.moduleSpecifier.text.replace(/^\.\//, "")}.ts` : null;
        if (!target || !configs.has(target)) violations.push(`${name}: spread ${base} is not a root Playwright config`);
      }
      continue;
    }
    const dir = property("testDir")?.initializer;
    const parts = dir && ts.isStringLiteral(dir) ? [dir.text]
      : dir && ts.isCallExpression(dir) && dir.expression.getText(source) === "path.join" && dir.arguments.every(ts.isStringLiteral)
        ? dir.arguments.map(a => (a as ts.StringLiteral).text) : null;
    if (!parts) { violations.push(`${name}: testDir must be a literal or path.join of literals`); continue; }
    const testDir = parts.join("/").replace(/^\.\//, "");
    if (testDir !== "tests/e2e" && !testDir.startsWith("tests/e2e/")) continue;
    const build = property("build")?.initializer;
    const external = build && ts.isObjectLiteralExpression(build)
      ? build.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(source) === "external") as ts.PropertyAssignment | undefined
      : undefined;
    const imported = source.statements.some(s => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)
      && s.moduleSpecifier.text === SUPPORT && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings)
      && s.importClause.namedBindings.elements.some(e => e.name.text === "RUN_ONLY_BODY_FILES"));
    if (!external || external.initializer.getText(source) !== "RUN_ONLY_BODY_FILES" || !imported) {
      violations.push(`${name}: set build: { external: RUN_ONLY_BODY_FILES } imported from "${SUPPORT}"`);
    }
  }
  return violations;
}

// G5: every spec is converted (sibling body) or pending; the pending list stays exact.
export function pendingViolations(specs: string[], bodies: string[], pendingText: string): string[] {
  const violations: string[] = [];
  const pending = pendingText.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#"));
  const sorted = [...pending].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (pending.join("\n") !== sorted.join("\n") || new Set(pending).size !== pending.length) {
    violations.push(`${PENDING}: keep entries unique and sorted`);
  }
  const converted = new Set(bodies.map(b => b.replace(/\.body\.cjs$/, ".spec.ts")));
  for (const spec of specs) {
    if (!converted.has(spec) && !pending.includes(spec)) violations.push(`${spec}: write run-only bodies (new specs are not added to ${PENDING})`);
  }
  for (const entry of pending) {
    if (!specs.includes(entry)) violations.push(`${PENDING}: ${entry} does not exist`);
    else if (converted.has(entry)) violations.push(`${PENDING}: ${entry} is converted; remove it`);
  }
  for (const body of bodies) {
    if (!specs.includes(body.replace(/\.body\.cjs$/, ".spec.ts"))) violations.push(`${body}: has no sibling spec`);
  }
  return violations;
}

function walk(directory: string, suffix: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : walk(full, suffix);
    return entry.name.endsWith(suffix) ? [path.relative(e2eRoot, full).replaceAll("\\", "/")] : [];
  });
}

// Resolve a body's relative require the way Playwright's runner does for TypeScript sources.
function resolverFor(spec: string) {
  return (specifier: string) => {
    const base = path.resolve(e2eRoot, path.posix.dirname(spec), specifier);
    return [base, `${base}.ts`, `${base}.tsx`, `${base}.json`, path.join(base, "index.ts")]
      .find(candidate => existsSync(candidate) && statSync(candidate).isFile()) ?? null;
  };
}

const read = (file: string) => readFileSync(file, "utf8");
const specs = walk(e2eRoot, ".spec.ts");
const bodies = walk(e2eRoot, ".body.cjs");

describe("run-only test bodies in the repository", () => {
  it("keeps every converted spec a declaration skeleton with an exact, checked body (G1, G2, G4)", () => {
    const violations = bodies.flatMap(body => {
      const spec = body.replace(/\.body\.cjs$/, ".spec.ts");
      if (!specs.includes(spec)) return [];
      const specText = read(path.join(e2eRoot, spec));
      const bodyText = read(path.join(e2eRoot, body));
      const skeleton = skeletonViolations(spec, specText);
      return [...skeleton.violations, ...bodyViolations(body, bodyText, skeleton.calls),
        ...requireViolations(spec, specText, bodyText, resolverFor(spec))];
    });
    expect(bodies.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  it("keeps bodies out of Playwright's transform in every root config (G3)", () => {
    const configs = new Map(readdirSync(root).filter(n => /^playwright(?:\.[\w-]+)*\.config\.ts$/.test(n))
      .map(n => [n, read(path.join(root, n))] as const));
    expect(configs.size).toBeGreaterThan(15);
    expect(configViolations(configs)).toEqual([]);
    // Parsed, not imported: an import would add tests/e2e/support to the web image's builder inputs.
    const support = parse("run-only-bodies.ts", read(path.join(e2eRoot, "support", "run-only-bodies.ts")));
    const values = support.statements.filter(ts.isVariableStatement).flatMap(s => s.declarationList.declarations)
      .filter(d => d.name.getText(support) === "RUN_ONLY_BODY_FILES").map(d => d.initializer?.getText(support));
    expect(values).toEqual([`["**/tests/e2e/**/*.body.cjs"]`]);
  });

  it("lists exactly the unconverted specs as pending (G5)", () => {
    expect(pendingViolations(specs, bodies, read(path.join(e2eRoot, PENDING)))).toEqual([]);
  });
});

// Each guard must reject the violation it exists for; a guard that cannot fail proves nothing.
describe("run-only body guards reject planted violations", () => {
  const spec = "demo.spec.ts";
  // Planted sources interpolate their relative module names. Written literally after import, from or
  // require, they would read as this file's own imports to the web image's builder-input inventory
  // (_web_external_unit_dependencies in apps/api/tests/test_deploy_prod_hardening.py).
  const BODY = "./demo.body.cjs", HELPER = "./support/helper", SUPPORT_DIR = "./support/";
  const SCRIPT = "./support/other.cjs", DATA = "./data", BASE_CONFIG = "./playwright.base.config";
  const loader = `const body = (): typeof import("${BODY}") => require("${BODY}");`;
  const skeleton = (callbacks: string, imports = "") => `import { test } from "@playwright/test";\n${imports}\n${loader}\n${callbacks}\n`;
  const good = skeleton([
    `test.beforeAll(async () => body().beforeAll());`,
    `test("a", async ({ page, request: api }, testInfo) => body().a({ page, request: api }, testInfo));`,
    `for (const width of [1, 2]) {`,
    `  test(\`b \${width}\`, () => body().b({ width }));`,
    `}`,
  ].join("\n"), `import "${HELPER}";`);
  const goodBody = [
    "// @ts-check",
    `"use strict";`,
    `const { expect } = require("@playwright/test");`,
    `const { helper } = require("${HELPER}");`,
    "async function beforeAll() {}",
    "async function a({ page, request }, testInfo) { expect(page).toBeTruthy(); }",
    "function b({ width }) { helper(width); }",
    "module.exports = {\n  beforeAll,\n  a,\n  b,\n};",
  ].join("\n");
  const resolve = (s: string) => (s === HELPER ? "/x/support/helper.ts" : s === DATA ? "/x/data.json" : null);

  it("accepts a correct skeleton and body", () => {
    const result = skeletonViolations(spec, good);
    expect(result.violations).toEqual([]);
    expect(result.calls).toEqual(["beforeAll", "a", "b"]);
    expect(bodyViolations("demo.body.cjs", goodBody, result.calls)).toEqual([]);
    expect(requireViolations(spec, good, goodBody, resolve)).toEqual([]);
  });

  it.each([
    ["inline test logic", good.replace("body().a({ page, request: api }, testInfo)", "{ await page.goto('/'); }"), "only forward"],
    ["a dropped fixture", good.replace("body().a({ page, request: api }, testInfo)", "body().a({ page }, testInfo)"), "forward exactly"],
    ["a renamed fixture", good.replace("request: api }, testInfo)", "request }, testInfo)"), "forward exactly"],
    ["testInfo not forwarded", good.replace("body().a({ page, request: api }, testInfo)", "body().a({ page, request: api })"), "forward testInfo"],
    ["a module-level capture", good.replace("body().b({ width })", "body().b({ width, spec })"), "loop or describe bindings"],
    ["a captured describe-level let", good.replace("for (const width of [1, 2]) {",
      "test.describe(\"d\", () => {\n  let api;\n  test(\"c\", () => body().c({ api }));\n});\nfor (const width of [1, 2]) {"), "keep it in the body module"],
    ["a second body() call at list time", good + "body().a;\n", "only be called inside"],
    ["a wrong loader target", good.replaceAll(BODY, "./other.body.cjs"), "exactly one loader"],
    ["a duplicated body function", good.replace("body().b({ width })", "body().a({ width })"), "exactly one declaration"],
  ])("G1 rejects %s", (_, text, message) => {
    expect(skeletonViolations(spec, text).violations.join("\n")).toContain(message);
  });

  it.each([
    ["a missing // @ts-check", goodBody.replace("// @ts-check\n", ""), "@ts-check"],
    ["a suppressed check", goodBody.replace("function b", "// @ts-ignore\nfunction b"), "may not be suppressed"],
    ["a missing export", goodBody.replace("  b,\n", ""), "missing exports b"],
    ["an extra export", goodBody.replace("function b(", "function c() {}\nfunction b(").replace("  b,\n};", "  b,\n  c,\n};"), "not called by its spec c"],
    ["a JSON default", goodBody.replace(`"use strict";`, `"use strict";\nconst catalog = require("${DATA}.json").default;`), "has no .default"],
    ["a built-in default", goodBody.replace(`"use strict";`, `"use strict";\nconst path = require("node:path").default;`), "has no .default"],
    ["exports on one line", goodBody.replace("module.exports = {\n  beforeAll,\n  a,\n  b,\n};", "module.exports = { beforeAll, a, b };"), "one per line"],
    ["ES module syntax", goodBody.replace(`"use strict";`, `import x from "y";`), "not ES module syntax"],
    ["a multi-line cast after return", goodBody.replace("function b({ width }) { helper(width); }",
      "function b({ width }) { return /** @type {{\n w: number }} */ (helper(width)); }"), "keep a JSDoc cast on one line"],
  ])("G2 rejects %s", (_, text, message) => {
    expect(bodyViolations("demo.body.cjs", text, ["beforeAll", "a", "b"]).join("\n")).toContain(message);
  });

  it.each([
    ["a TypeScript helper the spec does not load", good.replace(`import "${HELPER}";`, ""), goodBody, "keep source maps"],
    ["a type-only import of that helper", good.replace(`import "${HELPER}";`, `import type { Helper } from "${HELPER}";`), goodBody, "keep source maps"],
    ["a computed require", good, goodBody.replace(`require("${HELPER}")`, `require("${SUPPORT_DIR}" + "helper")`), "literal module names"],
    ["a relative script require", good, goodBody.replace(`require("${HELPER}")`, `require("${SCRIPT}")`), "TypeScript module or JSON"],
  ])("G4 rejects %s", (_, specText, bodyText, message) => {
    expect(requireViolations(spec, specText, bodyText, resolve).join("\n")).toContain(message);
  });

  it("G1 accepts a captured describe-level const", () => {
    const text = good.replace("for (const width of [1, 2]) {",
      "test.describe(\"d\", () => {\n  const label = \"x\";\n  test(\"c\", () => body().c({ label }));\n});\nfor (const width of [1, 2]) {");
    expect(skeletonViolations(spec, text).violations).toEqual([]);
  });

  it("G4 accepts a helper the spec uses as a value, and JSON data", () => {
    const used = good.replace(`import "${HELPER}";`, `import { helper } from "${HELPER}";\nhelper(1);`);
    expect(requireViolations(spec, used, goodBody.replace(`const { helper }`, `const data = require("${DATA}");\nconst { helper }`), resolve)).toEqual([]);
  });

  it("G3 rejects a missing build.external, a wrong value and an overriding spread", () => {
    const base = `import { defineConfig } from "@playwright/test";\nimport { RUN_ONLY_BODY_FILES } from "${SUPPORT}";\nexport default defineConfig({\n  testDir: "tests/e2e",\n  build: { external: RUN_ONLY_BODY_FILES },\n});\n`;
    const child = `import baseConfig from "${BASE_CONFIG}";\nexport default { ...baseConfig, workers: 1 };\n`;
    expect(configViolations(new Map([["playwright.base.config.ts", base], ["playwright.child.config.ts", child]]))).toEqual([]);
    expect(configViolations(new Map([["playwright.base.config.ts", base.replace("  build: { external: RUN_ONLY_BODY_FILES },\n", "")]])).join("\n"))
      .toContain("set build");
    expect(configViolations(new Map([["playwright.base.config.ts", base.replace("external: RUN_ONLY_BODY_FILES", `external: ["**/*.cjs"]`)]])).join("\n"))
      .toContain("set build");
    expect(configViolations(new Map([["playwright.base.config.ts", base],
      ["playwright.child.config.ts", child.replace("workers: 1", "build: {}")]])).join("\n")).toContain("do not override build");
    expect(configViolations(new Map([["playwright.other.config.ts", base.replace(`"tests/e2e"`, `"tests/other"`).replace("  build: { external: RUN_ONLY_BODY_FILES },\n", "")]])))
      .toEqual([]);
  });

  it("G5 rejects an unlisted unconverted spec, a stale entry, an unsorted list and an orphan body", () => {
    const list = "# header\na.spec.ts\nb.spec.ts\n";
    expect(pendingViolations(["a.spec.ts", "b.spec.ts", "c.spec.ts"], ["c.body.cjs"], list)).toEqual([]);
    expect(pendingViolations(["a.spec.ts", "b.spec.ts", "c.spec.ts", "d.spec.ts"], ["c.body.cjs"], list).join("\n")).toContain("d.spec.ts: write run-only bodies");
    expect(pendingViolations(["a.spec.ts", "b.spec.ts"], ["b.body.cjs"], list).join("\n")).toContain("b.spec.ts is converted");
    expect(pendingViolations(["a.spec.ts"], [], list).join("\n")).toContain("b.spec.ts does not exist");
    expect(pendingViolations(["a.spec.ts", "b.spec.ts"], [], "b.spec.ts\na.spec.ts\n").join("\n")).toContain("unique and sorted");
    expect(pendingViolations(["a.spec.ts", "b.spec.ts"], ["z.body.cjs"], list).join("\n")).toContain("z.body.cjs: has no sibling spec");
  });
});
