/**
 * End-to-end Playwright regression suite for Public /pricing Talk to sales
 * fragment anchors and the Web interactive first-login platform tour (1 Jan 2027).
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./platform-tour-2027-01-01.body.cjs") =>
  require("./platform-tour-2027-01-01.body.cjs");

test(
  "pricing Talk to sales and homepage Request a demo scroll cleanly and hand focus to the form even when the hash is already active",
  async ({ page }) =>
    body().pricingTalkToSalesAndHomepageCtaFragmentAnchors({ page }),
);

test(
  "Interactive platform tour pops up on first login, traverses screens, persists completion, and relaunches from topbar, user menu, and guide",
  async ({ page }) =>
    body().interactivePlatformTourFirstLoginAndAnytimeRelaunch({ page }),
);
