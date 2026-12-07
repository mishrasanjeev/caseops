import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when iplf-066b-recurring-fixture-2026-09-05.body.cjs calls it.
import "./support/private-release-fixtures";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./iplf-066b-recurring-fixture-2026-09-05.body.cjs") => require("./iplf-066b-recurring-fixture-2026-09-05.body.cjs");

test("IPLF-066B recurring fixture selects active or latest terminal without reopening", () => body().iplf066bRecurringFixtureSelectsActive());

test("IPLF-066B retained proof rejects absent answers, leaked text, citations and actions", () => body().iplf066bRetainedProofRejectsAbsent());
