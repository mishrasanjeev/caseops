# Playwright end-to-end specs

## Run-only test bodies

Every App spec is collected by a cold `playwright test --list` inside the Windows web
gate. That collection compiles each spec file it loads, and the 15 s metadata bound is
not raised (#729). So a spec keeps only its declarations. Each test and hook body lives
in a sibling `<spec>.body.cjs`, which the spec loads only when the test runs.

```ts
// demo.spec.ts: declarations only
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when demo.body.cjs calls it.
import "./support/local-legal-tenant";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./demo.body.cjs") => require("./demo.body.cjs");

test.describe.serial("Demo", () => {
  test.beforeAll(async () => body().beforeAll());
  test("opens the matter", async ({ page }, testInfo) => body().opensTheMatter({ page }, testInfo));
  for (const width of [1280, 393]) {
    test(`fits ${width}px`, async ({ page }) => body().fitsWidth({ page }, { width }));
  }
});
```

```js
// demo.body.cjs: the test code
// @ts-check
"use strict";
const { expect } = require("@playwright/test");
const { authenticateOrBootstrapLocalLegalTenant } = require("./support/local-legal-tenant");

async function beforeAll() { /* ... */ }

/** @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 *  @param {import("@playwright/test").TestInfo} testInfo */
async function opensTheMatter({ page }, testInfo) { /* ... */ }

/** @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 *  @param {{ width: number }} captured */
async function fitsWidth({ page }, { width }) { /* ... */ }

module.exports = {
  beforeAll,
  opensTheMatter,
  fitsWidth,
};
```

### Rules

The guards in `apps/web/lib/e2e-run-only-bodies.test.ts` enforce these.

- **Spec (G1).** Titles, `describe`, `test.use`, configure, modifiers, tags and the data tables
  that titles read stay in the spec. Every test or hook callback is a single forwarding call. It
  forwards exactly the fixtures it destructures, then `testInfo` if it takes it. Loop or
  `describe` values come last as one `{ name }` object. Nothing else calls `body()`.
  Only constants and loop variables may be passed this way: a capture is a copy, so a
  `describe`-level `let` that a hook assigns and tests read must live in the body module.
- **Body (G2).**
  - The file starts with `// @ts-check` and has no `@ts-ignore`, `@ts-nocheck` or `@ts-expect-error`.
  - It uses `require`, not `import`, and ends with `module.exports = { ... }` listing exactly the
    functions its spec calls, one name per line. On one line, a name such as `fooApiBar` followed
    by a comma and another long name reads to the secret scan as a key assignment, and that gate
    permits no new suppression.
  - Types are JSDoc. Use `TestArgs` (tests and per-test hooks) or `WorkerArgs` (`beforeAll`/`afterAll`)
    from `support/run-only-bodies.ts`, and cast with `/** @type {T} */ (expr)`.
  - Require JSON files and Node built-ins directly: `require("node:path")`, not
    `require("node:path").default`. Neither has an ES-module default, and the type check cannot
    tell.
  - Keep each cast on one line. A line break inside a comment right after `return` or `throw` ends
    the statement, so a multi-line cast there returns `undefined`.
  - `npm run typecheck:e2e` checks bodies with `checkJs`.
- **Configs (G3).** Every root `playwright*.config.ts` whose `testDir` is under `tests/e2e` sets
  `build: { external: RUN_ONLY_BODY_FILES }`. A config that spreads another inherits it.
  Playwright must not transpile bodies. A module first compiled inside a worker gets no source
  map, so its failures would report compiled lines.
- **Helpers (G4).** A body may require packages, JSON, and TypeScript modules from `support/`. The
  spec must also load each relative TypeScript module the body requires: either
  `import "./support/x";` or an import whose value the spec uses. That way it compiles with a source
  map before the body runs. Without it, failures inside the helper report the wrong line.
- **Pending list (G5).** `run-only-bodies-pending.txt` lists the specs still waiting for conversion.
  Write new specs in this form from the start; do not add them to the list. Remove a spec's line in
  the change that converts it.

### Converting an existing spec

- **Move code without changing it.** The moved test code must be structurally identical to the
  original once types are erased; nothing is rewritten.
- **Prove the move.** Each conversion PR attaches:
  - the structural equivalence report;
  - the native `--list` identity comparison;
  - the old-to-new `line:column` map of moved declarations.

  Declarations keep their spec id, file, titles and project; only their line numbers change.
- **Docker allowlist.** If the spec is allowlisted in the repository-root `.dockerignore`, allowlist
  its `.body.cjs` too.
