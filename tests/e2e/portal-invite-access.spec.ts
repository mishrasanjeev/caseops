/**
 * Hari 2026-05-05 BUG-026/027 regression.
 *
 * The backend portal existed, but the staff-facing invite workflow was
 * not reachable from the app and outside-counsel magic-link verification
 * landed on the client portal. This spec proves the end-user workflow:
 * owner grants a matter from Admin, client signs in to /portal, and OC
 * signs in to /portal/oc.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when portal-invite-access.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./portal-invite-access.body.cjs") => require("./portal-invite-access.body.cjs");

test.describe("Admin portal invitations", () => {
  test.setTimeout(180_000);

  test("owner invites client and outside counsel, both land on their scoped matter", async ({
    page,
  }) => body().ownerInvitesClientAndOutsideCounsel({ page }));
});
