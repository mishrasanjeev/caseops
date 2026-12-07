/**
 * Hari-II-BUG-019 Codex fix 2026-04-21: the per-matter
 * outside-counsel route is no longer a redirect. It renders the
 * actual Linked Counsel card with KPIs + assignments + an
 * assignment dialog. Bug-ID namespace note: the Hari III sheet
 * (2026-04-22) numbers a different bug as "BUG-019" (drafting
 * 503) — always use the Hari-II / Hari-III prefix when
 * cross-referencing.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when matter-outside-counsel.body.cjs calls it.
import "./support/cost-controls";
// Loaded with the spec so failures inside it keep source maps when matter-outside-counsel.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./matter-outside-counsel.body.cjs") => require("./matter-outside-counsel.body.cjs");

test.describe("Per-matter Outside Counsel", () => {
  test.setTimeout(120_000);

  // Hari-BUG-018/023 follow-up (2026-04-22): the workspace-level OC
  // page used to throw Zod parse errors on real backend rows because
  // panel_status, assignment status, and spend status enums all
  // drifted from the backend StrEnums. This test seeds canonical
  // backend values for ALL THREE enums and verifies the workspace
  // page renders without a page-level error — adjacent-path proof
  // for the schema fix in apps/web/lib/api/schemas.ts.
  test("workspace OC page renders canonical assignment + spend statuses", async ({
    page,
  }) => body().workspaceOcPageRendersCanonicalAssignment({ page }));

  test("renders assignments + KPIs for the matter (not a redirect)", async ({
    page,
  }) => body().rendersAssignmentsKpisForTheMatter({ page }));
});
