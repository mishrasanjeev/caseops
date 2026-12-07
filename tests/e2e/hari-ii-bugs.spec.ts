/**
 * Hari 2026-04-21 bug batch II — end-to-end regressions.
 *
 * One spec per bug so a future regression names itself. Where the
 * bug needs a server-side precondition (Pine Labs, recommendations),
 * we drive it via the API; where it's a pure UI fix (overview cards,
 * research banner), we exercise the Next.js page.
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when hari-ii-bugs.body.cjs calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./hari-ii-bugs.body.cjs") => require("./hari-ii-bugs.body.cjs");

test.describe("Hari II bug regressions", () => {
  test.setTimeout(120_000);

  // --------------------------------------------------------------
  // BUG-014 — Run Sync button disabled with a reason on a matter
  // whose court is not set / not adapter-backed.
  // --------------------------------------------------------------
  test("BUG-014: Run Sync disabled + actionable 400 for no-court matter", async ({
    page,
  }) => body().bug014RunSyncDisabledActionable({ page }));

  // --------------------------------------------------------------
  // BUG-017 — Intake promote dialog suggests next code on dup.
  // --------------------------------------------------------------
  test("BUG-017: intake promote on dup code shows inline suggestion", async ({
    page,
  }) => body().bug017IntakePromoteOnDup({ page }));

  // --------------------------------------------------------------
  // BUG-021 — Pre-submit dup-code guard. After typing a taken code
  // the Create-matter button MUST be disabled BEFORE the user
  // clicks; the dup warning + suggestion render without a failed
  // submit. Strict Ledger #3 (2026-04-22).
  // --------------------------------------------------------------
  test("BUG-021: promote dialog disables Create on a known-dup code BEFORE submit", async ({
    page,
  }) => body().bug021PromoteDialogDisablesCreate({ page }));

  // --------------------------------------------------------------
  // Hari-II-BUG-019 — per-matter outside-counsel route now renders
  // a real page (was a redirect; Codex demoted the redirect to
  // Partial). NOTE on bug-ID namespace: the Hari III sheet
  // (2026-04-22) numbers a different bug as "BUG-019" (drafting
  // 503). Tag every in-code reference with the sheet prefix
  // (Hari-II-* vs Hari-III-*) so a future search lands on the
  // right fix.
  // --------------------------------------------------------------
  test("Hari-II-BUG-019: /app/matters/{id}/outside-counsel renders per-matter page", async ({
    page,
  }) => body().hariIiBug019AppMatters({ page }));

  // --------------------------------------------------------------
  // BUG-018 — research page renders for an authenticated user
  // (no blank page, grounded workspace and search input present).
  // --------------------------------------------------------------
  test("BUG-018: research page renders grounded workspace + search input", async ({
    page,
  }) => body().bug018ResearchPageRendersGrounded({ page }));

  // --------------------------------------------------------------
  // BUG-013 — the reminders note is present in the schedule-hearing
  // dialog. Copy was updated once reminders were dark-launched
  // (rows scheduled on save, delivered when provider is configured).
  // --------------------------------------------------------------
  test("BUG-013: Schedule hearing dialog carries a reminders note", async ({
    page,
  }) => body().bug013ScheduleHearingDialogCarries({ page }));

  // --------------------------------------------------------------
  // Strict Ledger #5 (BUG-013 in-app visibility, 2026-04-22):
  // after a hearing is created, the queued reminders show up
  // INLINE on the matter cockpit Hearings tab as a reminder
  // strip — the in-platform half of "in-platform + email
  // notifications". End-user surface, not just admin.
  // --------------------------------------------------------------
  test("BUG-013 in-app: hearing reminder strip shows queued rows on the matter cockpit", async ({
    page,
  }) => body().bug013InAppHearingReminder({ page }));

  // --------------------------------------------------------------
  // BUG-011 (reopened 2026-04-22) — overview hides empty-state cards
  // for Open tasks + Last court order on a fresh matter. The original
  // BUG-011 fix also hid Upcoming hearings, but BUG-019/025 (commit
  // f641e4b, 2026-04-30) flipped that one back to a workflow-as-fix
  // empty state with a "+ Add hearing" CTA — without it, fresh-matter
  // users had no path to populate the calendar. So the assertion
  // here is now: Open tasks + Last court order stay hidden (BUG-011
  // invariant), Upcoming hearings renders the empty-state card with
  // the Add hearing CTA (BUG-019/025).
  // --------------------------------------------------------------
  test("BUG-011 + BUG-019/025: overview hides Open tasks + Last court order on a fresh matter, shows Upcoming hearings empty-state with Add hearing CTA", async ({
    page,
  }) => body().bug011Bug019025Overview({ page }));

  // --------------------------------------------------------------
  // BUG-011 companion — populated matter must STILL show the cards
  // it would hide when empty. Without this, a future "always hide"
  // regression would silently slip past the empty-matter test.
  // --------------------------------------------------------------
  test("BUG-011 companion: a populated matter shows Upcoming hearings card", async ({
    page,
  }) => body().bug011CompanionAPopulatedMatter({ page }));
});
