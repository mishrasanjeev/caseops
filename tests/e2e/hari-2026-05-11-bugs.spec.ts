/**
 * Hari 2026-05-11 — BUG-042..BUG-048 regression suite (local app).
 *
 * Bug-by-bug coverage:
 *   - BUG-042 (P2): order list on /app/matters/{id}/hearings exposes
 *     a View affordance once the order has order_attachment_id set.
 *   - BUG-043 (P2): document search input on /app/matters/{id}/documents
 *     filters the rendered list and shows the empty state when no rows
 *     match.
 *   - BUG-044 (P1): /app/matters/{id}/hearings — when the user has no
 *     Outlook connection, the per-hearing strip renders a "Connect
 *     Outlook" link (NOT a Sync button that we know will 409). The
 *     onError handler also catches 409 → actionable toast (this is a
 *     code-level fallback for users who arrived with an old cached
 *     status; here we assert the pre-emptive UX).
 *   - BUG-045 (P2): matter_attachments.hearing_id schema, API param,
 *     workspace exposure + UI hearing chip.
 *   - BUG-046 (P2): stale report — /app/matters/{id} renders the
 *     BenchStrategyPanel. Asserts the loading skeleton mounts to prove
 *     the panel is present (data may be insufficient on a fresh tenant
 *     and that's OK for this assertion).
 *   - BUG-047 (P1): stale report — /app/admin/employees New / Edit
 *     dialogs both expose a Role <select>. Asserts the create-form
 *     selector is present.
 *   - BUG-048 (P1): admin matter-access fan-out endpoint returns
 *     entries for every matter in the company; UI panel inside the
 *     EditEmployeeDialog renders rows + Grant action.
 *
 * Anchored to bug-fixing skill ("Playwright-on-Prod Verification
 * Rule"): this spec is the *local* probe. Prod re-run is separately
 * required after the user runs scripts/deploy-prod.sh.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-2026-05-11-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-2026-05-11-bugs.body.cjs") => require("./hari-2026-05-11-bugs.body.cjs");

test.describe("Hari 2026-05-11 — BUG-042..048", () => {
  test.setTimeout(180_000);

  // BUG-042 — order has attachment, hearings page renders the View
  // button linking to the attachment view route.
  test("BUG-042 (UI): hearings order list shows View order document when order_attachment_id is set", async ({
    page,
  }) => body().bug042UiHearingsOrderList({ page }));

  // BUG-043 — search filter on documents page.
  test("BUG-043 (UI): document search filters the list and renders empty state for no matches", async ({
    page,
  }) => body().bug043UiDocumentSearchFilters({ page }));

  // BUG-044 — Outlook connect-first UX (no connection → no Sync button,
  // Connect link instead). Also exercises the API 409 path.
  test("BUG-044 (API): /api/calendar/sync/hearings/{id} returns 409 when no Outlook connection", async () => body().bug044ApiApiCalendarSync());

  test("BUG-044 (UI): hearings page renders Connect Outlook link, NOT Sync, when no connection", async ({
    page,
  }) => body().bug044UiHearingsPageRenders({ page }));

  // BUG-045 — link evidence to a hearing.
  test("BUG-045 (API+UI): hearing_id round-trips on upload and surfaces in workspace + UI chip", async ({
    page,
  }) => body().bug045ApiUiHearingId({ page }));

  // BUG-046 — stale report. Overview already mounts the
  // BenchStrategyPanel; assert it loads.
  test("BUG-046 (UI, stale report): matter overview mounts the BenchStrategyPanel", async ({
    page,
  }) => body().bug046UiStaleReportMatter({ page }));

  // BUG-047 — stale report. Role selector exists in both create + edit.
  test("BUG-047 (UI, stale report): admin/employees New dialog exposes a role selector", async ({
    page,
  }) => body().bug047UiStaleReportAdmin({ page }));

  // BUG-048 — admin matter-access fan-out endpoint + Edit dialog row.
  test("BUG-048 (API): /api/companies/current/employees/{id}/matter-access lists every matter in the company", async () => body().bug048ApiApiCompaniesCurrent());

  test("BUG-048 (UI): EditEmployeeDialog renders the Matter access panel with rows", async ({
    page,
  }) => body().bug048UiEditemployeedialogRendersThe({ page }));
});
