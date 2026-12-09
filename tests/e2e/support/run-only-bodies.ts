import type { TestType } from "@playwright/test";

// Run-only test bodies (#729). A converted spec keeps only its declarations; every test and
// hook body lives in a sibling `<spec>.body.cjs` that the spec requires when the test runs,
// so listing never compiles it. Playwright must not transpile those files: a module first
// compiled inside a worker gets no source map, so its failures would report compiled
// positions. Node loads plain CommonJS directly, which keeps every failure location exact.
// Each root playwright*.config.ts under tests/e2e passes this to `build.external`.
export const RUN_ONLY_BODY_FILES = ["**/tests/e2e/**/*.body.cjs"];

// Fixture argument types of a (possibly extended) Playwright test object, for the JSDoc in
// `*.body.cjs`: TestArgs for tests and per-test hooks, WorkerArgs for beforeAll/afterAll.
export type TestArgs<T> = T extends TestType<infer A, infer W> ? A & W : never;
export type WorkerArgs<T> = T extends TestType<infer _A, infer W> ? W : never;
