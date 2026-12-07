import { test } from "@playwright/test";
import { noPaidProviderHeaders } from "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when iplf-080b-patent-prosecution-2026-09-09.body.cjs calls it.
import "./support/patent-acceptance";
// Loaded with the spec so failures inside it keep source maps when iplf-080b-patent-prosecution-2026-09-09.body.cjs calls it.
import "./support/ip-document-taxonomy";
// Loaded with the spec so failures inside it keep source maps when iplf-080b-patent-prosecution-2026-09-09.body.cjs calls it.
import "./support/patent-layout";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-080b-patent-prosecution-2026-09-09.body.cjs") => require("./iplf-080b-patent-prosecution-2026-09-09.body.cjs");

test.use({ extraHTTPHeaders: noPaidProviderHeaders });

// PAT-01/03/04 / UJ-39 / IPLF-080B: manual sourced prosecution, not legal automation.
for (const width of [393, 768, 1280]) {
  test(`IPLF-080 immutable patent package and prosecution lifecycle at ${width}px`, async ({ page, playwright }, testInfo) => body().iplf080ImmutablePatentPackageAnd({ page, playwright }, testInfo, { width }));
}
