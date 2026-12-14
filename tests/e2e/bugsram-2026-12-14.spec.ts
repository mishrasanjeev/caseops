/**
 * BugsRam E2E regression suite (2026-12-14).
 *
 * Covers BUG-001 (Draft Court Profile High Court & Supreme Court filtering),
 * BUG-002 (Direct Outside Counsel work-product document classification vs
 * genuine internal Unclassified documents), BUG-003 (Court details & Court
 * Context Explorer consistency and honest corpus-coverage empty state),
 * BUG-004 (Dynamic drafting auto-population across templates in Solo & Guided
 * modes + universal field-wise validation), BUG-005 (Add/Edit Client field
 * validation + international postal codes), BUG-006 (Smart Sentence case UI
 * consistency), and BUG-007 (Create/Edit Matter field validation).
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./bugsram-2026-12-14.body.cjs") =>
  require("./bugsram-2026-12-14.body.cjs");

test(
  "Draft court profile High Court and Supreme Court filtering and dynamic drafting auto-population across templates",
  async ({ page, request }) => body().draftCourtProfilesAndDynamicPrefill({ page, request }),
);

test(
  "Client Add and Edit field validation and Create Matter field validation including international postal codes",
  async ({ page, request }) => body().clientAndMatterFieldValidation({ page, request }),
);

test(
  "Direct Outside Counsel work-product document classification, Court details and Context Explorer consistency, and Smart Sentence case UI labels",
  async ({ page, request, browser }) => body().ocDocsCourtsAndSentenceCase({ page, request, browser }),
);
