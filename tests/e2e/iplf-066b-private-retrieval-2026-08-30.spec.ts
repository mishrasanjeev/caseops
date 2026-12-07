import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-private-retrieval-2026-08-30.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-private-retrieval-2026-08-30.body.cjs calls it.
import "./support/iplf058b";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-private-retrieval-2026-08-30.body.cjs calls it.
import "./support/private-access-lock-proof";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-private-retrieval-2026-08-30.body.cjs calls it.
import "./support/private-release-fixtures";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-private-retrieval-2026-08-30.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-066b-private-retrieval-2026-08-30.body.cjs") => require("./iplf-066b-private-retrieval-2026-08-30.body.cjs");

test("IPLF-UJ-66 revocation hides indexed document answers, citations, cache and reload", async ({
  page,
}) => body().iplfUj66RevocationHidesIndexed({ page }));
