/**
 * UX rework Phase 1 (FT-139, FT-146): browser proof on the loopback stack for
 * two defects seen on production on 4 December 2026.
 *
 *  - A hearing recorded with only a date read "05:30 AM" on the matter
 *    overview in India: a calendar day was formatted as an instant.
 *  - A Google Calendar record showed under "Sync to Outlook" as
 *    "delete_pending": records were keyed by hearing alone and any connection
 *    counted as Outlook.
 *
 * Calendar providers are the deterministic loopback emulator, not live OAuth.
 * Every case creates its own tenant, so nothing here can run against
 * production; the titles say so.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type APIResponse, type Page, type Response } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { plusDays } from "./support/helpers";
import { expectNothingOffScreenSideways } from "./support/overflow";

// India is where the defect showed. A calendar day gains no time of day in any zone.
test.use({ timezoneId: "Asia/Kolkata" });

type Provider = "google" | "outlook";
type Tenant = { slug: string; email: string; password: string; headers: Record<string, string> };

const emulator = `${apiBaseUrl}/_e2e/calendar-oauth`;
const emulatorAccount = "calendar-emulator@example.test";

function requireLoopback(value: string): void {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("This spec creates tenants and uses the calendar emulator: loopback only.");
  }
}

async function body<T>(response: APIResponse | Response, label: string): Promise<T> {
  expect(response.ok(), `${label} must succeed (status ${response.status()}).`).toBe(true);
  return (await response.json()) as T;
}

async function freshTenant(page: Page): Promise<Tenant> {
  requireLoopback(apiBaseUrl);
  const slug = `uxp1-${randomUUID()}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${randomUUID()}`;
  const actor = await body<{ access_token: string }>(
    await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
      data: {
        company_name: "UX rework hearing proof",
        company_slug: slug,
        company_type: "law_firm",
        owner_full_name: "Hearing Proof Owner",
        owner_email: email,
        owner_password: password,
      },
    }),
    "Fresh isolated tenant",
  );
  return { slug, email, password, headers: { Authorization: `Bearer ${actor.access_token}` } };
}

async function signIn(page: Page, tenant: Tenant): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#email").fill(tenant.email);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

async function newMatter(page: Page, tenant: Tenant): Promise<string> {
  const matter = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/`, {
      headers: tenant.headers,
      data: {
        matter_code: `UXP1-${randomUUID()}`,
        title: "Hearing day and calendar proof",
        practice_area: "Commercial",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        status: "intake",
      },
    }),
    "Matter",
  );
  return matter.id;
}

async function newHearing(
  page: Page,
  tenant: Tenant,
  matterId: string,
  data: Record<string, unknown>,
): Promise<string> {
  const hearing = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/${matterId}/hearings`, {
      headers: tenant.headers,
      data: { forum_name: "Delhi High Court", purpose: "Arguments", ...data },
    }),
    "Hearing",
  );
  return hearing.id;
}

/** The day as the page prints it: the same formatter, in the browser's own locale and zone. */
async function legalDay(page: Page, isoDate: string): Promise<string> {
  return page.evaluate((value) => {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day).toLocaleDateString(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }, isoDate);
}

async function configureProvider(page: Page, tenant: Tenant, provider: Provider): Promise<void> {
  expect(
    await body(await page.request.get(`${emulator}/health`), "Calendar emulator admission"),
  ).toEqual({ mode: "calendar-20261008", transport: "loopback-only" });
  const common = {
    client_id: "caseops-calendar-browser-emulator",
    client_secret: "offline-calendar-browser-fixture-secret",
    enabled: true,
  };
  const configuration =
    provider === "google"
      ? {
          ...common,
          calendar_redirect_uri: `${apiBaseUrl}/api/calendar/connections/google-calendar/callback`,
          gmail_redirect_uri: `${apiBaseUrl}/api/mailbox/gmail/callback`,
          drive_redirect_uri: `${apiBaseUrl}/api/drive/google/callback`,
          calendar_enabled: true,
          gmail_enabled: false,
          drive_enabled: false,
        }
      : {
          ...common,
          tenant_id: "organizations",
          redirect_uri: `${apiBaseUrl}/api/calendar/connections/outlook/callback`,
          scopes: ["offline_access", "User.Read", "Calendars.ReadWrite"],
          oauth_consent_model_approved: true,
          scopes_approved: true,
        };
  await body(
    await page.request.patch(
      `${apiBaseUrl}/api/admin/${provider === "google" ? "google-workspace-configuration" : "outlook-configuration"}`,
      { headers: tenant.headers, data: configuration },
    ),
    "Loopback provider configuration",
  );
}

async function connectCalendar(page: Page, provider: Provider): Promise<void> {
  await page.goto("/app/calendar");
  const connect = page.getByTestId(`calendar-${provider}-connect`);
  await expect(connect).toBeEnabled();
  await connect.click();
  await page.waitForURL(new RegExp("/_e2e/calendar-oauth/(outlook/)?authorize\\?"));
  await page.getByRole("button", { name: "Allow short-lived calendar access", exact: true }).click();
  await page.waitForURL(/\/app\/calendar$/);
  await expect(page.getByTestId(`calendar-${provider}-panel`)).toContainText(
    `Connected as ${emulatorAccount}`,
  );
}

async function revokeCalendar(page: Page, provider: Provider): Promise<void> {
  await page.goto("/app/calendar");
  await page.getByTestId(`calendar-${provider}-revoke`).click();
  await page
    .getByTestId("calendar-revoke-dialog")
    .getByRole("button", { name: "Revoke connection" })
    .click();
  await expect(page.getByTestId(`calendar-${provider}-connect`)).toBeVisible();
}

/** A tenant with Google Calendar connected and one hearing synced to it. */
async function googleSyncedHearing(page: Page): Promise<{ tenant: Tenant; matterId: string; hearingId: string; hearingOn: string }> {
  const tenant = await freshTenant(page);
  await configureProvider(page, tenant, "google");
  const matterId = await newMatter(page, tenant);
  const hearingOn = plusDays(7);
  const hearingId = await newHearing(page, tenant, matterId, {
    hearing_on: hearingOn,
    time_status: "time_not_published",
    timezone: "Asia/Kolkata",
  });
  await signIn(page, tenant);
  await connectCalendar(page, "google");
  const synced = await body<{ sync: { sync_status: string } }>(
    await page.request.post(`${apiBaseUrl}/api/calendar/sync/google-calendar/hearings/${hearingId}`, {
      headers: tenant.headers,
    }),
    "Hearing synced to Google Calendar",
  );
  expect(synced.sync.sync_status).toBe("synced");
  return { tenant, matterId, hearingId, hearingOn };
}

test("UX-P1 [local-only] a hearing entered with only a date shows no time of day, and a recorded time is shown as recorded", async ({ page }) => {
  const tenant = await freshTenant(page);
  const matterId = await newMatter(page, tenant);
  await signIn(page, tenant);

  // The lawyer enters a date, and only a date, through the form.
  const hearingOn = plusDays(14);
  await page.goto(`/app/matters/${matterId}/hearings`);
  await page.getByTestId("schedule-hearing-open").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId("schedule-hearing-date").fill(hearingOn);
  await dialog.getByLabel(/Forum \/ bench/i).fill("Delhi High Court");
  await dialog.getByLabel(/Purpose \/ stage/i).fill("Arguments");
  const created = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/matters/${matterId}/hearings` &&
      response.request().method() === "POST",
  );
  await dialog.getByTestId("schedule-hearing-submit").click();
  const dateOnly = await body<{
    id: string;
    hearing_on: string;
    time_status: string;
    hearing_time: string | null;
  }>(await created, "Hearing entered through the form");
  expect(dateOnly).toMatchObject({
    hearing_on: hearingOn,
    time_status: "time_not_published",
    hearing_time: null,
  });
  await expect(dialog).toBeHidden();

  // Checked on the card as a whole, before any hearing with a time exists, so
  // the unfixed page fails here on the invented time and not on a missing hook.
  await page.goto(`/app/matters/${matterId}`);
  const upcoming = page
    .getByText("Next four on the calendar.")
    .locator("xpath=ancestor::*[.//ul][1]");
  await expect(upcoming).toContainText(await legalDay(page, hearingOn));
  await expect(upcoming).not.toContainText(/\d{1,2}:\d{2}/);

  // Court sync and IP listings can record a time; the form above cannot.
  const timedOn = plusDays(21);
  const timedId = await newHearing(page, tenant, matterId, {
    hearing_on: timedOn,
    time_status: "exact",
    hearing_time: "10:30:00",
    timezone: "Asia/Kolkata",
  });

  await page.reload();
  const day = await legalDay(page, hearingOn);
  const timedDay = await legalDay(page, timedOn);
  const when = page.getByTestId(`matter-overview-hearing-when-${dateOnly.id}`);
  await expect(when).toHaveText(day);
  await expect(when).not.toHaveText(/\d{1,2}:\d{2}|\b[ap]\.?m\b/i);
  await expect(page.getByTestId(`matter-overview-hearing-when-${timedId}`)).toHaveText(
    `${timedDay} · 10:30 Asia/Kolkata`,
  );

  // The Hearings tab says the same thing.
  await page.goto(`/app/matters/${matterId}/hearings`);
  await expect(page.getByText(`Scheduled: ${day}`, { exact: true })).toBeVisible();
  await expect(
    page.getByText(`Scheduled: ${timedDay} · 10:30 Asia/Kolkata`, { exact: true }),
  ).toBeVisible();
});

test("UX-P1 [local-only] a Google Calendar record shows under Google Calendar in words, never under Sync to Outlook", async ({ page }) => {
  const { matterId, hearingId } = await googleSyncedHearing(page);

  await page.goto(`/app/matters/${matterId}/hearings`);
  const strip = page.getByTestId(`hearing-outlook-status-${hearingId}`);
  const google = page.getByTestId(`hearing-calendar-sync-google_calendar-${hearingId}`);
  // The row shows Connect until the sync state arrives, so wait for that
  // state first. Then: no Outlook account is connected, so the Outlook action
  // is Connect and nothing is reported as Outlook's. The unfixed page fails
  // here, offering Sync to Outlook over the Google record.
  await expect(strip).toContainText(/synced/i);
  await expect(page.getByTestId(`hearing-outlook-sync-${hearingId}`)).toHaveCount(0);
  await expect(page.getByTestId(`hearing-outlook-connect-${hearingId}`)).toBeVisible();
  await expect(strip).not.toContainText("Outlook:");
  await expect(google).toContainText("Google Calendar: Synced");

  // Disconnecting leaves the record waiting to be removed: the state
  // production showed as "delete_pending" under the Outlook button.
  await revokeCalendar(page, "google");
  await page.goto(`/app/matters/${matterId}/hearings`);
  await expect(google).toContainText("Google Calendar: Waiting to be removed from the calendar");
  await expect(page.getByTestId(`hearing-outlook-connect-${hearingId}`)).toBeVisible();
  await expect(page.getByTestId(`hearing-outlook-sync-${hearingId}`)).toHaveCount(0);
  await expect(strip).not.toContainText("Outlook:");
  await expect(page.locator("main")).not.toContainText(/delete_pending|google_calendar/);
});

test("UX-P1 [local-only] Sync to Outlook works while Outlook is connected and is replaced by Connect once it is disconnected", async ({ page }) => {
  const tenant = await freshTenant(page);
  await configureProvider(page, tenant, "outlook");
  const matterId = await newMatter(page, tenant);
  const hearingId = await newHearing(page, tenant, matterId, {
    hearing_on: plusDays(7),
    time_status: "time_not_published",
    timezone: "Asia/Kolkata",
  });
  await signIn(page, tenant);
  await connectCalendar(page, "outlook");

  await page.goto(`/app/matters/${matterId}/hearings`);
  const strip = page.getByTestId(`hearing-outlook-status-${hearingId}`);
  const sync = page.getByTestId(`hearing-outlook-sync-${hearingId}`);
  await expect(sync).toBeVisible();
  await expect.soft(strip).toContainText("Not synced to Outlook");
  const synced = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/calendar/sync/hearings/${hearingId}` &&
      response.request().method() === "POST",
  );
  await sync.click();
  expect((await body<{ sync: { sync_status: string } }>(await synced, "Sync to Outlook")).sync.sync_status).toBe("synced");
  await expect.soft(strip).toContainText("Outlook: Synced");

  // A disconnected account cannot sync, so the button must not be offered.
  // Wait for the record's state in either wording, then judge the action: the
  // unfixed page fails here, still offering Sync to Outlook.
  await revokeCalendar(page, "outlook");
  await page.goto(`/app/matters/${matterId}/hearings`);
  await expect(strip).toContainText(/waiting to be removed|delete_pending/i);
  await expect(page.getByTestId(`hearing-outlook-sync-${hearingId}`)).toHaveCount(0);
  await expect(page.getByTestId(`hearing-outlook-connect-${hearingId}`)).toBeVisible();
  await expect(page.getByTestId(`hearing-calendar-sync-outlook-${hearingId}`)).toContainText(
    "Outlook: Waiting to be removed from the calendar",
  );
  await expect(page.locator("main")).not.toContainText("delete_pending");
});

test("UX-P1 [mobile] [local-only] the hearing day and the calendar line fit a phone without sideways scroll", async ({ page }) => {
  const { matterId, hearingId, hearingOn } = await googleSyncedHearing(page);

  await page.goto(`/app/matters/${matterId}/hearings`);
  const google = page.getByTestId(`hearing-calendar-sync-google_calendar-${hearingId}`);
  await expect(page.getByTestId(`hearing-outlook-status-${hearingId}`)).toContainText(/synced/i);
  await expect(page.getByTestId(`hearing-outlook-sync-${hearingId}`)).toHaveCount(0);
  await expect(page.getByTestId(`hearing-outlook-connect-${hearingId}`)).toBeVisible();
  await expect(google).toContainText("Google Calendar: Synced");
  // The line sits inside the hearing's row, not pushed past the screen edge.
  const viewport = page.viewportSize()!;
  const box = (await google.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
  // The workspace shell clips sideways overflow, so the page's own scroll
  // width cannot show it: read the hearing row's own boxes instead.
  await expectNothingOffScreenSideways(
    google.locator("xpath=ancestor::li[1]"),
    "The hearing's row stays inside the phone screen",
  );

  await page.goto(`/app/matters/${matterId}`);
  const when = page.getByTestId(`matter-overview-hearing-when-${hearingId}`);
  await expect(when).toHaveText(await legalDay(page, hearingOn));
  await expect(when).not.toHaveText(/\d{1,2}:\d{2}|\b[ap]\.?m\b/i);
  await expectNothingOffScreenSideways(
    when.locator("xpath=ancestor::li[1]"),
    "The overview's hearing row stays inside the phone screen",
  );
});
