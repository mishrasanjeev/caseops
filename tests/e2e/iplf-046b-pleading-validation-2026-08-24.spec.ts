import { test } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { localTransportHeaders } from "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when iplf-046b-pleading-validation-2026-08-24.body.cjs calls it.
import "./support/fixture-database";
// Loaded with the spec so failures inside it keep source maps when iplf-046b-pleading-validation-2026-08-24.body.cjs calls it.
import "./support/public-release-identity";
// Loaded with the spec so failures inside it keep source maps when iplf-046b-pleading-validation-2026-08-24.body.cjs calls it.
import "./support/local-python-fixture";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-046b-pleading-validation-2026-08-24.body.cjs") => require("./iplf-046b-pleading-validation-2026-08-24.body.cjs");

test.use({ extraHTTPHeaders: localTransportHeaders(apiBaseUrl) });

test("IPLF-046B validates, corrects, files, rejects, refiles, and serves", async ({ page, baseURL, request: api }) => body().iplf046bValidatesCorrectsFilesRejects({ page, baseURL, request: api }));
