/**
 * Aishwarya 21 Dec 2026 Bug List, Requirements & Provakil MoM E2E regression suite
 * (`BUG-001`–`BUG-007`, `REQ-001`–`REQ-002`, `MOM-001`–`MOM-005`).
 *
 * Dual-mode (local App CI / Docker with ephemeral tenant bootstrap + live
 * production against https://caseops.ai when CASEOPS_RAM_PROD_PASSWORD is set):
 * - Test 1: Hybrid Legal Mode workspace assistant toggle & arbitration relevance
 *   (BUG-001), automatic client invoice/payment email notification history
 *   (BUG-002), and manual scratch draft creation & revision editing (REQ-001).
 * - Test 2: Cause List split Court number & Item number columns (BUG-004),
 *   persisted per-hearing notes & downloaded PDF verification (REQ-002),
 *   Matter creation Date of filing / Item number / bulk template parity (BUG-005),
 *   and Hearing video conferencing & Cisco Webex links (MOM-005).
 * - Test 3: Conflict Check Run check right-alignment (BUG-006), Matter Court / forum
 *   same-tab navigation (BUG-007), Custom Court-Wise Cards CRUD on Portfolio (MOM-002),
 *   Workspace Active Alerts on Home (MOM-003), cross-India Related Matters search on
 *   Matters (MOM-004), and mobile 393x851 layout responsiveness.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";
import "./support/env";
import "./support/run-id";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./aishwarya-2026-12-21-bugs.body.cjs") =>
  require("./aishwarya-2026-12-21-bugs.body.cjs");

test(
  "Hybrid Legal Mode assistant workspace grounding, automatic client invoice email history, and manual scratch draft creation",
  async ({ page, request }) => body().hybridAssistantBillingEmailAndScratchDraft({ page, request }),
);

test(
  "Cause List separate court and item columns with persisted hearing notes PDF, eCourts matter auto-fetch fields, and hearing video conferencing links",
  async ({ page, request }) => body().causeListSplitNotesEcourtsFieldsAndVcLinks({ page, request }),
);

test(
  "Conflict Check button alignment, Matter Court link same-tab navigation, Custom Court-Wise Cards, Workspace Active Alerts, and cross-India related matters search on desktop and mobile",
  async ({ page, request, browser }) =>
    body().conflictAlignmentCourtLinkCourtCardsAlertsRelatedSearchAndMobile({ page, request, browser }),
);
