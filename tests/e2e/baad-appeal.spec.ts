/**
 * BAAD-001 + MOD-TS-001-A E2E (Sprint P, 2026-04-25).
 *
 * Walks the appeal-drafting surface as a real signed-in user:
 *   1. bootstrap a workspace + sign in
 *   2. create a matter (criminal / Bombay HC — typical appeal venue)
 *   3. open the Drafting tab → New draft → pick `Appeal Memorandum`
 *   4. land on the stepper with appeal_memorandum template
 *   5. assert BenchContextCard renders
 *   6. assert AppealStrengthPanel renders
 *   7. structurally sweep the rendered DOM for forbidden favorability
 *      tokens (win, lose, favourable, tendency, probability, predict,
 *      outcome) — bench-aware drafting hard rule, third defense layer
 *      after the in-service _check_phrase + the backend test sweep.
 *
 * Anchor for the "test every UI feature E2E before shipping" hard
 * rule. Catches the regression where appeal_memorandum is not in
 * `KNOWN_TEMPLATE_TYPES` on the new-draft page (BAAD UI silently 404s
 * into the template grid).
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when baad-appeal.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./baad-appeal.body.cjs") => require("./baad-appeal.body.cjs");

test.describe("BAAD-001 appeal drafting + Appeal Strength (MOD-TS-001-A)", () => {
  // Stepper mounts a couple of useQuery calls (template, bench
  // context, appeal strength). Generous overall budget.
  test.setTimeout(180_000);

  test("appeal stepper mounts → BenchContextCard + AppealStrengthPanel render → no favorability copy", async ({
    page,
  }) => body().appealStepperMountsBenchcontextcardAppealstrengthpanelRender({ page }));
});
