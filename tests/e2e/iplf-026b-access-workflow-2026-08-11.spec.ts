import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-026b-access-workflow-2026-08-11.body.cjs calls it.
import "./support/env";
// Loaded with the spec so failures inside it keep source maps when iplf-026b-access-workflow-2026-08-11.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-026b-access-workflow-2026-08-11.body.cjs") => require("./iplf-026b-access-workflow-2026-08-11.body.cjs");

test("IPLF-026B previews, grants, and revokes independent IP access at 360px", async ({
  page,
}) => body().iplf026bPreviewsGrantsAndRevokes({ page }));
