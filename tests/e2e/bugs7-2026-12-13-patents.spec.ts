/**
 * Bugs (7) E2E regression suite — Patent Disclosures, Applications, Source Versions,
 * Documents & Taxonomy Aliases, Parties, and Lifecycle (2026-12-13).
 *
 * Covers BUG-021..BUG-026:
 * - Patent family disclosure inline validation & duplicate refusal (BUG-022)
 * - Empty source document guidance & live source version dropdown after upload (BUG-021)
 * - Patent Documents upload metadata validation & Law-firm Taxonomy Aliases validation/conflicts (BUG-025)
 * - Patent application title/office/jurisdiction/date/identifier validation & creation (BUG-023)
 * - Patent party name/date/postal/country/reason validation & creation (BUG-024)
 * - Patent lifecycle reason/outcome/evidence validation & impact preview (BUG-026)
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";
import "./support/env";
import "./support/ip-document-taxonomy";
import "./support/local-python-fixture";
import "./support/run-id";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./bugs7-2026-12-13-patents.body.cjs") =>
  require("./bugs7-2026-12-13-patents.body.cjs");

test(
  "Patent disclosure validation and duplicate refusal, empty application source guidance, document and taxonomy alias validation, and uploaded source version availability",
  async ({ page, request }) => body().patentDisclosureValidationDuplicatesEmptySourceAndDocuments({ page, request }),
);

test(
  "Patent application field and duplicate identifier validation, party fact validation, and lifecycle preview validation",
  async ({ page, request }) => body().patentApplicationPartiesAndLifecycleValidation({ page, request }),
);
