// @vitest-environment node
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { resolve as resolveVitestPath } from "pathe";

import { describe, expect, test } from "vitest";
import { ForksPoolWorker, type PoolOptions } from "vitest/node";

import { hostTrustedForks, sameHostForkFileIdentity, selectHostForkArguments } from "./vitest-host-pool";

const root = path.dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
const warning = path.join(root, "suppress-warnings.cjs");
// The pinned Vitest resolver uses pathe, including on Windows.
const warningArgument = resolveVitestPath(root, "./suppress-warnings.cjs");
const defaults = ["--experimental-import-meta-resolve", "--require", warningArgument,
  "--conditions", "node", "--conditions", "development"];

describe("host trusted Vitest fork constructor", () => {
  const identity = fs.statSync(warning, { bigint: true });
  test.each([
    ["Windows zero named device", "win32", 7n, 0n, identity.ino, true],
    ["Windows matching nonzero device", "win32", 7n, 7n, identity.ino, true],
    ["Windows differing nonzero device", "win32", 7n, 8n, identity.ino, false],
    ["POSIX zero named device mismatch", "linux", 7n, 0n, identity.ino, false],
    ["Windows zero device changed inode", "win32", 7n, 0n, identity.ino + 1n, false],
  ] as const)("keeps descriptor identity strict for %s", (_name, platform, openedDevice, namedDevice, inode, accepted) => {
    expect(sameHostForkFileIdentity({ ...identity, dev: openedDevice },
      { ...identity, dev: namedDevice, ino: inode }, platform)).toBe(accepted);
  });
  test("removes only the reviewed development warning preload without mutating input", () => {
    const original = [...defaults];
    expect(selectHostForkArguments(original, warning)).toEqual([
      "--experimental-import-meta-resolve", "--conditions", "node", "--conditions", "development",
    ]);
    expect(original).toEqual(defaults);
  });

  test("retains the production condition", () => {
    const original = [...defaults.slice(0, -1), "production"];
    expect(selectHostForkArguments(original, warning)).toEqual([
      "--experimental-import-meta-resolve", "--conditions", "node", "--conditions", "production",
    ]);
  });

  test("accepts the real installed Vitest path producer and rejects native Windows substitution", () => {
    const produced = resolveVitestPath(root, "./suppress-warnings.cjs");
    expect(defaults[2]).toBe(produced);
    expect(path.resolve(produced)).toBe(warning);
    expect(selectHostForkArguments(defaults, warning)).toEqual([
      defaults[0], "--conditions", "node", "--conditions", "development",
    ]);
    if (process.platform === "win32") {
      expect(produced).not.toBe(warning);
      expect(() => selectHostForkArguments([
        ...defaults.slice(0, 2), warning, ...defaults.slice(3),
      ], warning)).toThrow("VITEST_HOST_FORK_CONSTRUCTOR_REFUSED");
    }
  });

  const refused: [string, string[]][] = [
    ["missing arguments", []],
    ["missing warning preload", [defaults[0], ...defaults.slice(3)]],
    ["alternate preload path", [defaults[0], "--require", warningArgument + ".other", ...defaults.slice(3)]],
    ["equals require syntax", [defaults[0], "--require=" + warningArgument, ...defaults.slice(3)]],
    ["short require syntax", [defaults[0], "-r", warningArgument, ...defaults.slice(3)]],
    ["additional require", [...defaults, "--require", warningArgument]],
    ["additional import", [...defaults, "--import=data:text/javascript,throw 1"]],
    ["additional loader", [...defaults, "--experimental-loader=data:text/javascript,export{}"]],
    ["TLS verification override", [...defaults, "--tls-min-v1.0"]],
    ["CA store override", [...defaults, "--use-bundled-ca"]],
    ["profiling argument", ["--cpu-prof", ...defaults]],
    ["eval argument", [...defaults, "--eval", "throw 1"]],
    ["alternate runtime condition", [...defaults.slice(0, 4), "browser", ...defaults.slice(5)]],
    ["alternate mode condition", [...defaults.slice(0, -1), "unreviewed"]],
    ["reordered arguments", ["--conditions", "node", ...defaults.slice(0, 3), ...defaults.slice(5)]],
    ["duplicate warning preload", [...defaults.slice(0, 3), ...defaults]],
    ["backslash warning argument", [defaults[0], "--require",
      warningArgument.replaceAll("/", "\\"), ...defaults.slice(3)]],
    ["dot-segment warning argument", [defaults[0], "--require",
      warningArgument.replace("/suppress-warnings.cjs", "/./suppress-warnings.cjs"),
      ...defaults.slice(3)]],
    ["parent-segment warning argument", [defaults[0], "--require",
      warningArgument.replace("/suppress-warnings.cjs", "/../vitest/suppress-warnings.cjs"),
      ...defaults.slice(3)]],
    ["duplicate-separator warning argument", [defaults[0], "--require",
      warningArgument.replace("/suppress-warnings.cjs", "//suppress-warnings.cjs"),
      ...defaults.slice(3)]],
  ];
  test.each(refused)("refuses %s before a constructor can run", (_name, args) => {
    let constructors = 0;
    expect(() => {
      const selected = selectHostForkArguments(args, warning);
      constructors += 1;
      return selected;
    }).toThrow("VITEST_HOST_FORK_CONSTRUCTOR_REFUSED");
    expect(constructors).toBe(0);
  });

  test("refuses a relative warning identity", () => {
    expect(() => selectHostForkArguments(defaults, "suppress-warnings.cjs"))
      .toThrow("VITEST_HOST_FORK_CONSTRUCTOR_REFUSED");
  });

  test("delegates the same public fork class without starting an actor or mutating options", () => {
    const env = { CASEOPS_TEST_LITERAL: "kept" };
    const project = { vitest: { logger: {
      outputStream: process.stdout, errorStream: process.stderr,
    } } } as unknown as PoolOptions["project"];
    const execArgv = [...defaults];
    const options: PoolOptions = { distPath: path.join(root, "dist"), project,
      method: "run", environment: { name: "node", options: null }, execArgv, env };
    const worker = hostTrustedForks.createPoolWorker(options);
    expect(worker).toBeInstanceOf(ForksPoolWorker);
    // Vitest only hands the next non-isolated file to a worker whose name is
    // the task's pool name, so the two names must stay identical.
    expect(hostTrustedForks.name).toBe("caseops-host-trusted-forks");
    expect(worker.name).toBe(hostTrustedForks.name);
    expect(Reflect.get(worker, "env")).toBe(env);
    expect(Reflect.get(worker, "execArgv")).toEqual([defaults[0], ...defaults.slice(3)]);
    expect(Reflect.get(worker, "_fork")).toBeUndefined();
    expect(options.execArgv).toBe(execArgv);
    expect(execArgv).toEqual(defaults);
  });

  test("refuses a different worker distribution before reading constructor options", () => {
    const options = { distPath: root, get project() { throw new Error("CONSTRUCTOR_TOUCHED"); } };
    expect(() => hostTrustedForks.createPoolWorker(options as unknown as PoolOptions))
      .toThrow("VITEST_HOST_FORK_CONSTRUCTOR_REFUSED");
  });

  test("refuses an extra preload before accessing constructor project", () => {
    const options = { distPath: path.join(root, "dist"), execArgv: [...defaults, "--require", warningArgument],
      get project() { throw new Error("CONSTRUCTOR_TOUCHED"); } };
    expect(() => hostTrustedForks.createPoolWorker(options as unknown as PoolOptions))
      .toThrow("VITEST_HOST_FORK_CONSTRUCTOR_REFUSED");
  });
});

describe("host trusted Vitest fork reuse", () => {
  // Until 2026-12-06 the fork reported Vitest's built-in name "forks" while the
  // task carried the pool's name, so Vitest's reuse check never matched and
  // `isolate: false` still started one fork per file: 414 forks per CI run,
  // each with its own trust bootstrap, jsdom and React imports. Six files on
  // two workers must now run in at most two processes; the old pool used six.
  test("runs non-isolated files in the two reused forks", { timeout: 45_000 }, () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "co-fork-reuse-")));
    try {
      const vitestEntry = pathToFileURL(path.join(root, "dist/index.js")).href;
      const pidFile = path.join(dir, "pids.txt");
      const files = ["a", "b", "c", "d", "e", "f"];
      // The PID file's path reaches the files through the environment, not
      // their source.
      const source = [
        `import { appendFileSync } from "node:fs";`,
        `import { it } from ${JSON.stringify(vitestEntry)};`,
        `it("records its process", () => { appendFileSync(process.env.CASEOPS_FORK_PIDS, process.pid + "\\n"); });`,
        "",
      ].join("\n");
      for (const name of files) fs.writeFileSync(path.join(dir, `${name}.test.mjs`), source);
      const pool = pathToFileURL(path.join(__dirname, "vitest-host-pool.ts")).href;
      fs.writeFileSync(path.join(dir, "reuse.config.ts"), [
        `import { hostTrustedForks } from ${JSON.stringify(pool)};`,
        `export default { test: { root: ${JSON.stringify(dir)}, include: ["*.test.mjs"],`,
        `  pool: hostTrustedForks, isolate: false, maxWorkers: 2, environment: "node",`,
        `  coverage: { enabled: false }, reporters: ["dot"] } };`,
        "",
      ].join("\n"));
      const run = spawnSync(process.execPath, [path.join(root, "vitest.mjs"), "run",
        "--config", path.join(dir, "reuse.config.ts")], {
        cwd: dir, env: { ...process.env, CI: "1", CASEOPS_FORK_PIDS: pidFile }, encoding: "utf8",
        timeout: 30_000, windowsHide: true, maxBuffer: 1024 * 1024,
      });
      expect(run.error).toBeUndefined();
      expect(run.status, run.stderr).toBe(0);
      const pids = fs.readFileSync(pidFile, "utf8").trim().split("\n");
      expect(pids).toHaveLength(files.length);
      expect(new Set(pids).size).toBeLessThanOrEqual(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // A reused fork keeps its module cache and its jsdom window. vitest.setup.ts
  // must still start each file where a new fork did: its own vi.mock reaching a
  // module an earlier file already evaluated, and no globals, host-object
  // patches, cookies, storage, page URL, document nodes, fake timers, stubs,
  // pending timers or animation frames left by the previous file, with new
  // animation frames still running, while a library's import-time <style>
  // stays as a new fork's import left it. Every file checks that first and
  // then leaves all of it behind, so whichever order the files run in, any
  // file that follows another in the same fork fails if any of it leaks. Six
  // files on the real two workers in at most two forks puts at least three
  // files in one fork.
  test("starts each file in a reused fork from a clean module graph and window", { timeout: 45_000 }, () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "co-fork-clean-")));
    try {
      const pidFile = path.join(dir, "pids.txt");
      const lateFile = path.join(dir, "late.txt");
      // Modules written for this run only. Their specifiers are interpolated, as
      // in the reuse test above, so the API suite's scan of unit-test import text
      // (apps/api/tests/test_deploy_prod_hardening.py) does not read them as
      // repository files the web image build needs.
      const shared = "./shared.mjs";
      const consumer = "./consumer.mjs";
      const library = "./library.cjs";
      fs.writeFileSync(path.join(dir, shared), `export const label = () => "real";\n`);
      fs.writeFileSync(path.join(dir, consumer),
        `import { label } from "${shared}";\nexport const reads = () => label();\n`);
      // Node loads a library once per fork, so its import-time <style> must stay.
      fs.writeFileSync(path.join(dir, library), [
        `const style = document.createElement("style");`,
        `document.head.append(style);`,
        `module.exports = { style };`,
        "",
      ].join("\n"));
      const files = ["a", "b", "c", "d", "e", "f"];
      // One source for every file: each takes its name from its own file name
      // and the run's paths from the environment, so no value is built into code.
      const source = [
        `import { appendFileSync, existsSync, readFileSync } from "node:fs";`,
        `import { createRequire } from "node:module";`,
        `import { basename } from "node:path";`,
        `import { fileURLToPath } from "node:url";`,
        `import { reads } from "${consumer}";`,
        `vi.mock("${shared}", () => ({ label: () => name }));`,
        `const name = basename(fileURLToPath(import.meta.url), ".test.mjs");`,
        `const { pidFile, lateFile } = JSON.parse(process.env.CASEOPS_FORK_FIXTURE);`,
        `const { style } = createRequire(import.meta.url)("${library}");`,
        `const leaked = (value) => Object.assign(value, { leakedFrom: name });`,
        `const late = (kind) => () => appendFileSync(lateFile, name + " " + kind + "\\n");`,
        `const lateCallbacks = () => existsSync(lateFile) ? readFileSync(lateFile, "utf8") : "";`,
        `// Real callbacks still pending when the file ends, as a download's revoke is.`,
        `afterAll(() => {`,
        `  vi.useRealTimers();`,
        `  setTimeout(late("timeout"), 100);`,
        `  setInterval(late("interval"), 20);`,
        `  requestAnimationFrame(late("frame"));`,
        `  vi.useFakeTimers();`,
        `});`,
        `it(name, async () => {`,
        `  appendFileSync(pidFile, process.pid + "\\n");`,
        `  await new Promise((resolve) => requestAnimationFrame(resolve));`,
        `  await new Promise((resolve) => setTimeout(resolve, 300));`,
        `  expect(lateCallbacks()).toBe("");`,
        `  expect(reads()).toBe(name);`,
        `  expect(globalThis.fetch.leakedFrom).toBeUndefined();`,
        `  expect(window.open.leakedFrom).toBeUndefined();`,
        `  expect(typeof URL).toBe("function");`,
        `  expect(URL.revokeObjectURL.leakedFrom).toBeUndefined();`,
        `  const revoke = URL.revokeObjectURL;`,
        `  URL.revokeObjectURL = revoke; // throws while an earlier file's read-only override remains`,
        `  expect(Object.hasOwn(navigator, "clipboard")).toBe(false);`,
        `  expect(Object.hasOwn(HTMLElement.prototype, "scrollIntoView")).toBe(false);`,
        `  expect(Element.prototype.scrollIntoView.leakedFrom).toBeUndefined();`,
        `  expect(location.href).toBe("http://localhost:3000/");`,
        `  expect(document.cookie).toBe("");`,
        `  history.replaceState(null, "", "/leaked/probe");`,
        `  expect(document.cookie).toBe("");`,
        `  history.replaceState(null, "", "/");`,
        `  expect(localStorage.length + sessionStorage.length).toBe(0);`,
        `  expect([...document.head.childNodes]).toEqual([style]);`,
        `  expect(document.body.childNodes.length).toBe(0);`,
        `  expect(document.documentElement.getAttributeNames()).toEqual([]);`,
        `  expect(vi.isFakeTimers()).toBe(false);`,
        `  expect(process.env.CASEOPS_FORK_LEAK).toBeUndefined();`,
        `  expect(globalThis.IS_REACT_ACT_ENVIRONMENT).toBe(true);`,
        `  globalThis.fetch = leaked(() => {});`,
        `  window.open = leaked(() => null);`,
        `  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: leaked(() => {}) });`,
        `  Object.defineProperty(navigator, "clipboard", { configurable: true, value: {} });`,
        `  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: leaked(() => {}) });`,
        `  Element.prototype.scrollIntoView = leaked(() => {});`,
        `  document.cookie = "leak=" + name + "; Path=/";`,
        `  localStorage.setItem("leak", name);`,
        `  sessionStorage.setItem("leak", name);`,
        `  history.replaceState(null, "", "/leaked/" + name);`,
        `  document.cookie = "nested=" + name;`,
        `  document.title = name;`,
        `  document.head.append(document.createElement("meta"));`,
        `  document.body.append(document.createElement("div"));`,
        `  document.documentElement.setAttribute("data-leak", name);`,
        `  globalThis.IS_REACT_ACT_ENVIRONMENT = false;`,
        `  vi.useFakeTimers();`,
        `  vi.stubEnv("CASEOPS_FORK_LEAK", name);`,
        `  vi.stubGlobal("URL", {});`,
        `});`,
        "",
      ].join("\n");
      for (const name of files) fs.writeFileSync(path.join(dir, `${name}.test.mjs`), source);
      const pool = pathToFileURL(path.join(__dirname, "vitest-host-pool.ts")).href;
      const web = path.dirname(__dirname);
      const setup = path.join(web, "vitest.setup.ts");
      fs.writeFileSync(path.join(dir, "clean.config.ts"), [
        `import { hostTrustedForks } from ${JSON.stringify(pool)};`,
        `export default { server: { fs: { allow: [${JSON.stringify(dir)}, ${JSON.stringify(web)}] } },`,
        `  test: { root: ${JSON.stringify(dir)}, include: ["*.test.mjs"],`,
        `  pool: hostTrustedForks, isolate: false, maxWorkers: 2, environment: "jsdom", globals: true,`,
        `  setupFiles: [${JSON.stringify(setup)}], coverage: { enabled: false }, reporters: ["dot"] } };`,
        "",
      ].join("\n"));
      const run = spawnSync(process.execPath, [path.join(root, "vitest.mjs"), "run",
        "--config", path.join(dir, "clean.config.ts")], {
        cwd: dir, env: { ...process.env, CI: "1", CASEOPS_FORK_FIXTURE: JSON.stringify({ pidFile, lateFile }) },
        encoding: "utf8",
        timeout: 30_000, windowsHide: true, maxBuffer: 1024 * 1024,
      });
      expect(run.error).toBeUndefined();
      expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
      // Every file ran, and the files shared the reused forks.
      const pids = fs.readFileSync(pidFile, "utf8").trim().split("\n");
      expect(pids).toHaveLength(files.length);
      expect(new Set(pids).size).toBeLessThanOrEqual(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
