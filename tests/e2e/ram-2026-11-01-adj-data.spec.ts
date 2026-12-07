/**
 * Adjacent data-correctness defects found while fixing Ram's batch 4
 * (CaseOps_Bugs (4).xlsx, 2026-10-30):
 *
 * - B4-ADJ-11: a portfolio import's Status column sets the real filing phase.
 *   An imported Registered mark's portfolio Status leads with "Registered
 *   (source, unverified)", never a Draft badge; the docket's particulars state
 *   is labelled beneath it. Wording the import does not recognise imports as
 *   draft with a note and is shown the same way; a filed status without an
 *   application number is refused at that field.
 * - B4-ADJ-19: reminder offsets keep "48h" / "1d" and name any token they
 *   cannot read, on the IP hearing form and on the foreign-associate
 *   acknowledgement reminders; the hearing preview names recipients, never ids.
 * - B4-ADJ-20: a manual-only journal watch profile shows no scheduled check.
 *   (That the scheduler records no "succeeded 0/0" run is proven in pytest:
 *   the scheduler worker does not run in the local browser stack.)
 * - B4-ADJ-23: a Gmail-imported email's escaped snippet reads decoded, and
 *   identically, on the calendar-copy candidate and the matter timeline.
 *
 * Signed in as the tester through the real form. The reminder-offset checks
 * run in production on a record chosen by server identity and never submit,
 * so they change nothing. The import, watch, Gmail and acknowledgement-submit
 * journeys are [local-only]: portfolio import jobs, Gmail mailbox imports,
 * calendar candidates and foreign-associate instructions have no retire path,
 * a Gmail mailbox exists only through the local offline fixture, so a
 * production run would leave records the product cannot remove (AGENTS.md
 * fixture rule).
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when ram-2026-11-01-adj-data.body.cjs calls it.
import "./support/ram-bugs4";
// Loaded with the spec so failures inside it keep source maps when ram-2026-11-01-adj-data.body.cjs calls it.
import "./support/iplf059b";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./ram-2026-11-01-adj-data.body.cjs") => require("./ram-2026-11-01-adj-data.body.cjs");

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

test("B4-ADJ-19 reminder offsets keep 48h and name an unreadable token at the field", async ({ page, request, baseURL }, info) => body().b4Adj19ReminderOffsetsKeep({ page, request, baseURL }, info));

test("B4-ADJ-19 [mobile] reminder offsets at phone width", async ({ page, request, baseURL }, info) => body().b4Adj19MobileReminderOffsets({ page, request, baseURL }, info));

test("B4-ADJ-19 acknowledgement reminder offsets read 48h/1d and name a rejected token at the field", async ({ page, request, baseURL }, info) => body().b4Adj19AcknowledgementReminderOffsets({ page, request, baseURL }, info));

test("B4-ADJ-19 [mobile] acknowledgement reminder offsets at phone width", async ({ page, request, baseURL }, info) => body().b4Adj19MobileAcknowledgementReminder({ page, request, baseURL }, info));

test("[local-only] B4-ADJ-19 Schedule reminders sends the parsed acknowledgement offsets", async ({ page, request, baseURL }, info) => body().localOnlyB4Adj19Schedule({ page, request, baseURL }, info));

test("[local-only] B4-ADJ-11 B4-ADJ-20 an imported registered mark's Status reads Registered (source, unverified), and a manual watch has no scheduled check", async ({ page, request, baseURL }, info) => body().localOnlyB4Adj11B4({ page, request, baseURL }, info));

test("[local-only] B4-ADJ-11 B4-ADJ-20 [mobile] import and manual watch at phone width", async ({ page, request, baseURL }, info) => body().localOnlyB4Adj11B42({ page, request, baseURL }, info));

test("[local-only] B4-ADJ-23 a Gmail email reads decoded on the calendar candidate and the matter timeline", async ({ page, request, baseURL }, info) => body().localOnlyB4Adj23A({ page, request, baseURL }, info));

test("[local-only] B4-ADJ-23 [mobile] Gmail calendar-copy and timeline text at phone width", async ({ page, request, baseURL }, info) => body().localOnlyB4Adj23Mobile({ page, request, baseURL }, info));
