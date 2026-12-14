/**
 * Bugs (8) E2E regression suite — Drafting Prefill & 46-Template Validation,
 * Multilingual Legal Research & Latency, Intelligent Review, and Legacy Parity
 * (Ask Workspace, Hearings, Statutes, Courts, and Document Delete RBAC)
 * (2026-12-14).
 *
 * Covers UDAY-03, AISH-12, AISH-08, AISH-09, AISH-10, UDAY-05, UDAY-06,
 * UDAY-08, UDAY-09, UDAY-10:
 * - Affidavit & Civil Suit prefill + semantic/numeric/whitespace validation in Solo Mode & Start Drafting + API 422 (UDAY-03, AISH-12)
 * - Multilingual research search across all 6 modes, DD-MM-YYYY dates, latency bounds, and Intelligent Review completion (AISH-08, AISH-09, AISH-10)
 * - Ask Workspace sticky composer without scrolling (UDAY-05)
 * - Hearings single Past listing date section (UDAY-06)
 * - Statutes India Code links migrated to indiacode.gov.in (UDAY-08)
 * - Courts Delhi High Court links route to in-app authority viewer rather than bare PDFs (UDAY-09)
 * - Roles capability-documents:delete unchecked by default & DeleteDocumentDialog dependency confirmation (UDAY-10)
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";
import "./support/env";
import "./support/local-python-fixture";
import "./support/run-id";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./bugs8-2026-12-14-drafting-research-and-legacy.body.cjs") =>
  require("./bugs8-2026-12-14-drafting-research-and-legacy.body.cjs");

test(
  "Drafting prefill and semantic validation for Affidavit and Civil Suit in Solo Mode and Start Drafting",
  async ({ page, request }) => body().draftingPrefillAndSemanticValidation({ page, request }),
);

test(
  "Multilingual authority search across modes with DD-MM-YYYY dates, latency bounds, and Intelligent Review completion",
  async ({ page, request }) => body().multilingualResearchLatencyAndIntelligentReview({ page, request }),
);

test(
  "Ask Workspace sticky composer, single Past listing date section, India Code links, court authority links, and document deletion RBAC",
  async ({ page, request }) => body().askWorkspaceHearingsStatutesCourtsAndDocumentDelete({ page, request }),
);
