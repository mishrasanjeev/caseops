import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = path.resolve(__dirname, "..");
const SRC_ROOT = path.join(MOBILE_ROOT, "src");

// Pure TypeScript declaration/interface files with zero emitted runtime code.
const TYPE_ONLY_FILES = new Set([
  "src/application/types.ts",
  "src/components/NativeControls.types.ts",
]);

const TEST_HELPER_FILES = new Set([
  "src/domain/test-fixtures.ts",
  "src/files/test-fixtures.ts",
  "src/viewer/test-fixtures.ts",
]);

const MIN_LINE_PCT = 76.0;
const MIN_BRANCH_PCT = 65.0;

function walk(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, results);
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function toRelPosix(absPath) {
  return path.relative(MOBILE_ROOT, absPath).split(path.sep).join("/");
}

function normalizeLcovFile(rawSf) {
  let normalized = rawSf.trim().replace(/\\/g, "/");
  const rootPosix = MOBILE_ROOT.split(path.sep).join("/");
  if (normalized.startsWith(rootPosix + "/")) {
    normalized = normalized.slice(rootPosix.length + 1);
  } else {
    const marker = "/apps/mobile/";
    const idx = normalized.lastIndexOf(marker);
    if (idx !== -1) {
      normalized = normalized.slice(idx + marker.length);
    }
  }
  return normalized.replace(/^\.\//, "");
}

function parseAndMergeLcov(lcovPaths) {
  const linesByFile = new Map();
  const branchesByFile = new Map();

  for (const lcovPath of lcovPaths) {
    if (!fs.existsSync(lcovPath)) continue;
    const content = fs.readFileSync(lcovPath, "utf8");
    let current = null;
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.startsWith("SF:")) {
        current = normalizeLcovFile(line.slice(3));
      } else if (line === "end_of_record") {
        current = null;
      } else if (current) {
        if (line.startsWith("DA:")) {
          const [lineNoStr, countStr] = line.slice(3).split(",");
          const lineNo = Number(lineNoStr);
          const count = Number(countStr);
          if (!Number.isNaN(lineNo) && !Number.isNaN(count)) {
            let map = linesByFile.get(current);
            if (!map) {
              map = new Map();
              linesByFile.set(current, map);
            }
            map.set(lineNo, Math.max(map.get(lineNo) ?? 0, count));
          }
        } else if (line.startsWith("BRDA:")) {
          const parts = line.slice(5).split(",");
          if (parts.length >= 4) {
            const key = `${parts[0]}:${parts[1]}:${parts[2]}`;
            const count = parts[3] === "-" ? 0 : Number(parts[3]);
            if (!Number.isNaN(count)) {
              let map = branchesByFile.get(current);
              if (!map) {
                map = new Map();
                branchesByFile.set(current, map);
              }
              map.set(key, Math.max(map.get(key) ?? 0, count));
            }
          }
        }
      }
    }
  }

  return { linesByFile, branchesByFile };
}

function runSuite(label, args, extraEnv = {}) {
  console.log(`\n=== Mobile Suite: ${label} ===`);
  const result = spawnSync(process.execPath, args, {
    cwd: MOBILE_ROOT,
    env: { ...process.env, ...extraEnv },
    stdio: "inherit",
  });
  if (result.error) {
    console.error(`Failed to launch ${label}:`, result.error);
    process.exit(1);
  }
  if (typeof result.status === "number" && result.status !== 0) {
    console.error(`Mobile suite "${label}" exited with code ${result.status}.`);
    process.exit(result.status);
  }
  if (result.signal) {
    console.error(`Mobile suite "${label}" terminated by signal ${result.signal}.`);
    process.exit(1);
  }
}

const allSrcFiles = walk(SRC_ROOT).map(toRelPosix).sort();
const tsTests = allSrcFiles.filter((f) => f.endsWith(".test.ts"));
const tsxTests = allSrcFiles.filter((f) => f.endsWith(".test.tsx"));

const executableProdFiles = [
  "App.tsx",
  ...allSrcFiles.filter(
    (f) =>
      (f.endsWith(".ts") || f.endsWith(".tsx")) &&
      !f.endsWith(".test.ts") &&
      !f.endsWith(".test.tsx") &&
      !TYPE_ONLY_FILES.has(f) &&
      !TEST_HELPER_FILES.has(f),
  ),
].sort();

if (tsTests.length === 0 || tsxTests.length === 0) {
  console.error(
    `Expected both .test.ts (${tsTests.length}) and .test.tsx (${tsxTests.length}) test files.`,
  );
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "caseops-mobile-cov-"));
const lcovFiles = [];

try {
  const tsLcov = path.join(tmpDir, "ts.lcov");
  lcovFiles.push(tsLcov);
  runSuite("Pure Node domain, auth, network, files & viewer (.test.ts)", [
    "--experimental-transform-types",
    "--experimental-test-coverage",
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    "--test-reporter=lcov",
    `--test-reporter-destination=${tsLcov}`,
    "--test",
    ...tsTests,
  ]);

  for (let i = 0; i < tsxTests.length; i++) {
    const rel = tsxTests[i];
    const lcovPath = path.join(tmpDir, `tsx-${i}.lcov`);
    lcovFiles.push(lcovPath);
    runSuite(
      `TSX suite [${i + 1}/${tsxTests.length}]: ${rel}`,
      [
        "--experimental-test-coverage",
        "--test-reporter=spec",
        "--test-reporter-destination=stdout",
        "--test-reporter=lcov",
        `--test-reporter-destination=${lcovPath}`,
        "--test",
        "test-support/run-tsx-suite.mjs",
      ],
      { CASEOPS_TSX_TEST_FILE: rel },
    );
  }

  const { linesByFile, branchesByFile } = parseAndMergeLcov(lcovFiles);

  let totalLines = 0;
  let hitLines = 0;
  let totalBranches = 0;
  let hitBranches = 0;
  const unexecuted = [];
  const perFile = [];

  for (const rel of executableProdFiles) {
    const lineMap = linesByFile.get(rel);
    const branchMap = branchesByFile.get(rel);
    if (!lineMap || lineMap.size === 0) {
      unexecuted.push(rel);
      perFile.push({ file: rel, hitLines: 0, totalLines: 0, linePct: 0, hitBranches: 0, totalBranches: 0 });
      continue;
    }
    const fTotal = lineMap.size;
    let fHit = 0;
    for (const c of lineMap.values()) if (c > 0) fHit++;
    const bTotal = branchMap ? branchMap.size : 0;
    let bHit = 0;
    if (branchMap) {
      for (const c of branchMap.values()) if (c > 0) bHit++;
    }
    totalLines += fTotal;
    hitLines += fHit;
    totalBranches += bTotal;
    hitBranches += bHit;
    perFile.push({
      file: rel,
      hitLines: fHit,
      totalLines: fTotal,
      linePct: Number(((fHit / fTotal) * 100).toFixed(2)),
      hitBranches: bHit,
      totalBranches: bTotal,
    });
  }

  const linePct = totalLines > 0 ? (hitLines / totalLines) * 100 : 0;
  const branchPct = totalBranches > 0 ? (hitBranches / totalBranches) * 100 : 0;

  console.log("\n=== Mobile Combined Coverage Gate ===");
  console.log(
    `Executable files covered: ${executableProdFiles.length - unexecuted.length}/${executableProdFiles.length}`,
  );
  console.log(
    `Lines:    ${hitLines}/${totalLines} (${linePct.toFixed(2)}%) [min ${MIN_LINE_PCT.toFixed(2)}%]`,
  );
  console.log(
    `Branches: ${hitBranches}/${totalBranches} (${branchPct.toFixed(2)}%) [min ${MIN_BRANCH_PCT.toFixed(2)}%]`,
  );

  const summaryOut = process.env.MOBILE_COVERAGE_SUMMARY_OUT;
  if (summaryOut) {
    fs.mkdirSync(path.dirname(summaryOut), { recursive: true });
    fs.writeFileSync(
      summaryOut,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          executableFilesTotal: executableProdFiles.length,
          executableFilesCovered: executableProdFiles.length - unexecuted.length,
          unexecutedFiles: unexecuted,
          lines: { hit: hitLines, total: totalLines, pct: Number(linePct.toFixed(2)) },
          branches: { hit: hitBranches, total: totalBranches, pct: Number(branchPct.toFixed(2)) },
          thresholds: { minLinePct: MIN_LINE_PCT, minBranchPct: MIN_BRANCH_PCT },
          files: perFile,
        },
        null,
        2,
      ) + "\n",
    );
  }

  const failures = [];
  if (unexecuted.length > 0) {
    failures.push(`Unexecuted executable files (${unexecuted.length}): ${unexecuted.join(", ")}`);
  }
  if (linePct < MIN_LINE_PCT) {
    failures.push(`Line coverage ${linePct.toFixed(2)}% is below floor ${MIN_LINE_PCT.toFixed(2)}%.`);
  }
  if (branchPct < MIN_BRANCH_PCT) {
    failures.push(
      `Branch coverage ${branchPct.toFixed(2)}% is below floor ${MIN_BRANCH_PCT.toFixed(2)}%.`,
    );
  }
  if (failures.length > 0) {
    console.error("\nMobile coverage gate FAILED:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("Mobile coverage gate PASSED.");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
