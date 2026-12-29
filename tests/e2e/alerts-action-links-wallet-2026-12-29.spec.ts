/**
 * End-to-end Playwright regression suite for:
 * - Action-linked in-app alerts via NotificationBell (direct navigation, auto-mark-read, dismiss)
 * - Unauthenticated deep-link preservation through /sign-in?next=...
 * - Prepaid INR wallet passbook rendering on /app/admin/billing
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/env";
import "./support/run-id";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./alerts-action-links-wallet-2026-12-29.body.cjs") =>
  require("./alerts-action-links-wallet-2026-12-29.body.cjs");

test(
  "Notification bell navigates directly to action-linked task alerts, marks read, and preserves deep links through sign-in",
  async ({ page }) =>
    body().notificationBellActionLinksAndDeepLinkSignIn({ page }),
);

test(
  "Prepaid wallet passbook renders billing ledger cleanly with INR precision",
  async ({ page }) =>
    body().prepaidWalletPassbookRendersCleanly({ page }),
);
