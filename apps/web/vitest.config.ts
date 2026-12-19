import path from "node:path";

import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

import { hostTrustedForks } from "./lib/vitest-host-pool";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
  test: {
    pool: hostTrustedForks,
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    css: false,
    // Bound coverage fan-out without extending child collection or UI deadlines.
    // Linux runners have 4 vCPUs and do not incur Windows PowerShell host-trust
    // ACL overhead; keep Windows at 2 workers to preserve launch headroom.
    maxWorkers: process.platform === "win32" ? 2 : 4,
    // Reuse the two workers across files instead of one new fork per file.
    // On Windows every fork re-proves host trust with about ten PowerShell
    // ACL queries under a fixed five-second bound; ~334 forks meant ~3,000
    // launches per run, and one slow launch killed its fork before any test
    // ran ("Worker exited unexpectedly"). Each reused worker still runs the
    // full trust bootstrap; the trust control and its bounds are unchanged.
    // vitest.setup.ts returns every file to a new fork's starting state: a
    // fresh module graph for vi.mock, the worker's first globals, patched host
    // objects, cookies, storage, URL and document, and no timer or animation
    // frame left pending by an earlier file.
    isolate: false,
    // Native Playwright discovery owns its bounded cold-collection interval.
    // Run that complete source oracle before competing coverage workers;
    // the constructor's 15s/8s limits and every inventory assertion stay fixed.
    projects: [
      {
        extends: true,
        test: {
          name: "source-inventory",
          include: ["lib/prod-tester-source-inventory.test.ts"],
          fileParallelism: false,
          // Vitest4.1.12 appends isolated single-worker order0 files last.
          // A positive order keeps this complete oracle ahead of coverage.
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: {
          name: "native-libraries",
          include: ["lib/e2e-external-journey-loading.test.ts"],
          fileParallelism: false,
          // The real offline browser owns its five-second case budgets.
          // Do not overlap its renderer/script startup with coverage workers.
          sequence: { groupOrder: 2 },
        },
      },
      {
        extends: true,
        test: {
          name: "web",
          include: ["components/**/*.test.{ts,tsx}", "app/**/*.test.{ts,tsx}", "lib/**/*.test.{ts,tsx}"],
          exclude: [...configDefaults.exclude, "lib/prod-tester-source-inventory.test.ts", "lib/e2e-external-journey-loading.test.ts"],
          sequence: { groupOrder: 3 },
        },
      },
    ],
    // AQ-002 (2026-04-25): default per-test timeout was 5000ms.
    // Form / dialog tests that type ~30+ characters with userEvent
    // sit under 2 s on a bare run but cross 5 s under v8 coverage
    // instrumentation on Linux runners (NewWorkspaceForm,
    // NewContractDialog, etc.). Bumping the floor to 15 s leaves
    // headroom without papering over real flakes — anything that
    // takes >15 s is genuinely broken, not just slow.
    testTimeout: 15_000,
    // Coverage config — v8 provider. Codex 2026-04-20 test-suite gap
    // audit asked for coverage tooling before we set thresholds.
    // Thresholds will be added once we have a baseline; for now the
    // config just enables `npm run test -- --coverage` locally and in
    // CI so the number is visible.
    coverage: {
      provider: "v8",
      // AQ-002 sub-item (2026-04-25): json-summary added so CI can
      // upload coverage-summary.json as an artifact and the gh-pages
      // / dashboard scrapers downstream can parse a stable shape.
      reporter: ["text", "html", "lcov", "json-summary"],
      reportsDirectory: "./coverage",
      include: ["app/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}"],
      exclude: [
        "**/*.test.{ts,tsx}",
        "**/*.d.ts",
        "**/node_modules/**",
        "**/.next/**",
        "app/**/layout.tsx",
        "app/**/page.tsx",
        "lib/api/openapi-types.ts",
      ],
      // 2026-12-19 Wave 1 coverage ratchet — full coverage run produced
      // lines 92.23%, stmts 89.16%, branches 82.57%, functions 86.62%
      // (zero executable 0%-covered files, zero UI components <80%,
      // 155/155 pages covered with 0 waivers). Thresholds set ~2 pp below
      // measured baseline to leave room for unrelated-edit/OS variance;
      // never ratchet down to make CI green.
      thresholds: {
        lines: 90,
        statements: 87,
        branches: 80,
        functions: 84,
      },
    },
  },
});
