/**
 * NFT-027: the text of every kind of notice (a sonner toast) is 4.5:1 or
 * better on its colour, measured in a browser on the loopback stack, and the
 * four coloured kinds are painted from the house tokens. The plain kind keeps
 * the library's neutral colours.
 *
 * The app raises two kinds today, success and error. Both are raised here by
 * the app itself: Save on Notification preferences, then Save again with the
 * request refused. No screen raises a warning, an information or a plain
 * notice, so those three are shown by changing the type attribute on the live
 * notice, which is the one thing the stylesheet keys its colours on.
 *
 * Every reading is taken with the notice fully shown. A notice that is still
 * fading in or out is lighter than its colours, and the automated rule can
 * then pass or fail for the wrong reason.
 *
 * Not covered here: a notice with a description (it takes the title's colour,
 * which lib/toast-contrast.test.ts checks from the stylesheet), a title that
 * wraps onto a second line (the rule gives no verdict on one; the colours are
 * the same), a phone, and any deployed build.
 *
 * The second case is keyboard focus. The library removes the outline from a
 * notice and from its action button and leaves a faint ring; app/globals.css
 * restores the house outline. The case reaches a real notice with the
 * keyboard alone (Enter on Save, Alt+T, Tab) and requires the notice, its
 * close button and an action button to show the outline that Save itself
 * showed a moment before. One screen raises a notice with an action button
 * (a hearing's Outlook sync, when it is refused), and reaching it needs a
 * connected Outlook account. This case adds a button to the live notice
 * instead: the stylesheet keys on the attribute alone, and
 * lib/toast-contrast.test.ts pins that the library still renders the button
 * with it. Chromium only.
 *
 * Each case creates its own tenant, so neither can run against production;
 * the titles say so.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type APIResponse, type Locator, type Page } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { loadAxeBuilder } from "./support/external-journey-loaders";
import { dismissToast, holdToastFullyShown, toastShownState, TOAST_FULLY_SHOWN } from "./support/toasts";

type Tenant = { slug: string; email: string; password: string };
type Kind = "success" | "info" | "warning" | "error" | "plain";
type Reading = { kind: Kind; raisedBy: "the app" | "type attribute"; outcome: string; ratio: number | null; why: string };

const TEXT_FLOOR = 4.5;
// The house tokens app/globals.css gives each type. Option A (R2) moved the
// success and error borders to 600 so they keep 3:1 against the page and the
// tint (lib/toast-contrast.test.ts).
const HOUSE: Record<Exclude<Kind, "plain">, { background: string; border: string; text: string }> = {
  success: { background: "--color-success-50", border: "--color-success-600", text: "--color-success-700" },
  info: { background: "--color-brand-50", border: "--color-brand-500", text: "--color-brand-700" },
  warning: { background: "--color-warning-50", border: "--color-warning-600", text: "--color-warning-700" },
  error: { background: "--color-danger-50", border: "--color-danger-600", text: "--color-danger-700" },
};

function requireLoopback(value: string): void {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("This spec creates tenants: loopback only.");
  }
}

async function freshTenant(page: Page): Promise<Tenant> {
  requireLoopback(apiBaseUrl);
  const slug = `uxtc-${randomUUID()}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${randomUUID()}`;
  const response: APIResponse = await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Notice contrast proof",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Notice Contrast Owner",
      owner_email: email,
      owner_password: password,
    },
  });
  expect(response.ok(), `Fresh isolated tenant must be created (status ${response.status()}).`).toBe(true);
  return { slug, email, password };
}

async function signIn(page: Page, tenant: Tenant): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#email").fill(tenant.email);
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/** The colour the browser computes for a house token; null when the token is not defined. */
async function tokenColour(page: Page, token: string): Promise<string | null> {
  return page.evaluate((name) => {
    if (!getComputedStyle(document.documentElement).getPropertyValue(name).trim()) return null;
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, token);
}

/** What the automated colour-contrast rule makes of the notice's title. */
async function titleContrast(page: Page, notice: Locator): Promise<{ outcome: string; ratio: number | null; why: string }> {
  const results = await new (loadAxeBuilder())({ page })
    .include("[data-sonner-toast]")
    .withRules(["color-contrast"])
    .analyze();
  // The reading counts only if the notice was fully shown when it was taken.
  expect(await toastShownState(notice), "still fully shown after the reading").toEqual(TOAST_FULLY_SHOWN);
  const title = (["violations", "incomplete", "passes"] as const).flatMap((outcome) =>
    results[outcome].flatMap((rule) =>
      rule.nodes
        .filter((node) => node.html.includes("data-title"))
        .map((node) => ({
          outcome,
          ratio: (node.any[0]?.data?.contrastRatio as number | undefined) ?? null,
          why: [node.any[0]?.message ?? "", ...(node.any[0]?.relatedNodes ?? []).map((related) => related.html)].join(" | "),
        })),
    ),
  );
  expect(title, "the rule looked at exactly the notice's title").toHaveLength(1);
  return title[0];
}

async function paint(notice: Locator): Promise<Record<string, string>> {
  return notice.evaluate((element) => {
    const close = element.querySelector("[data-close-button]");
    const title = element.querySelector("[data-title]");
    if (!close || !title) throw new Error("The notice has no title or no close button.");
    const [own, titleStyle, closeStyle] = [element, title, close].map((part) => getComputedStyle(part));
    return {
      background: own.backgroundColor,
      border: own.borderTopColor,
      text: titleStyle.color,
      closeBackground: closeStyle.backgroundColor,
      closeBorder: closeStyle.borderTopColor,
      closeGlyph: closeStyle.color,
    };
  });
}

async function showKind(notice: Locator, kind: Kind): Promise<void> {
  await notice.evaluate((element, type) => {
    if (type === "plain") element.removeAttribute("data-type");
    else element.setAttribute("data-type", type);
  }, kind);
}

test("[local-only] every kind of notice keeps its text at 4.5:1 or better, the coloured kinds on house colours", async ({ page }, testInfo) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);
  await page.goto("/app/notification-preferences");
  await expect(page.getByRole("heading", { level: 2, name: "Channels" })).toBeVisible();

  const house: Record<string, string | null> = {};
  for (const token of new Set(Object.values(HOUSE).flatMap((tokens) => Object.values(tokens)))) {
    house[token] = await tokenColour(page, token);
    expect(house[token], `${token} is defined in the page`).not.toBeNull();
  }

  const readings: Reading[] = [];
  const notice = page.locator("[data-sonner-toast]");
  const check = async (kind: Kind, raisedBy: Reading["raisedBy"]) => {
    await holdToastFullyShown(notice);
    const reading = await titleContrast(page, notice);
    readings.push({ kind, raisedBy, ...reading });
    expect.soft(reading.outcome, `${kind}: the colour-contrast rule passes the title (${reading.why})`).toBe("passes");
    expect.soft(reading.ratio ?? 0, `${kind}: title contrast`).toBeGreaterThanOrEqual(TEXT_FLOOR);
    const painted = await paint(notice);
    if (kind === "plain") {
      // The plain notice keeps the library's own neutral colours.
      expect.soft(painted.background, "plain: has a background of its own").not.toBe("rgba(0, 0, 0, 0)");
      return;
    }
    const tokens = HOUSE[kind];
    expect.soft(painted, `${kind}: painted from the house tokens`).toEqual({
      background: house[tokens.background],
      border: house[tokens.border],
      text: house[tokens.text],
      closeBackground: house[tokens.background],
      closeBorder: house[tokens.border],
      closeGlyph: house[tokens.text],
    });
  };

  // A success notice, raised by the app. The pointer goes straight to it: a
  // notice closes itself after four seconds unless the pointer is on it.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await notice.hover();
  await expect(notice).toHaveCount(1);
  await expect(notice).toHaveAttribute("data-type", "success");
  await expect(notice).toContainText("Preferences saved");
  await check("success", "the app");

  // The kinds no screen raises, on the same live notice.
  for (const kind of ["warning", "info", "plain"] as const) {
    await showKind(notice, kind);
    await check(kind, "type attribute");
  }
  await dismissToast(notice);

  // An error notice, raised by the app when the save is refused. The refusal
  // is short so the title stays on one line: the rule gives no verdict on a
  // title that wraps across different parts of the page beneath it.
  await page.route("**/api/notification-preferences", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Preferences were not saved." }),
        })
      : route.fallback(),
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await notice.hover();
  await expect(notice).toHaveCount(1);
  await expect(notice).toHaveAttribute("data-type", "error");
  await expect(notice).toContainText("Preferences were not saved.");
  await check("error", "the app");

  await testInfo.attach("notice-contrast-readings.json", {
    body: JSON.stringify(readings, null, 2),
    contentType: "application/json",
  });
  expect(readings.map((reading) => reading.kind)).toEqual(["success", "warning", "info", "plain", "error"]);
});

type FocusReading = { focusVisible: boolean; style: string; width: string; offset: string; colour: string };

/** The outline the browser draws on the element that has keyboard focus. */
async function focusOutline(target: Locator): Promise<FocusReading> {
  await expect(target).toBeFocused();
  return target.evaluate(async (element) => {
    // A button eases its outline in; read it once that has finished.
    await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
    const style = getComputedStyle(element);
    return {
      focusVisible: element.matches(":focus-visible"),
      style: style.outlineStyle,
      width: style.outlineWidth,
      offset: style.outlineOffset,
      colour: style.outlineColor,
    };
  });
}

test("[local-only] a notice, its close button and its action button show the house focus outline from the keyboard", async ({ page }, testInfo) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);
  await page.goto("/app/notification-preferences");
  await expect(page.getByRole("heading", { level: 2, name: "Channels" })).toBeVisible();

  // Save, reached with the keyboard, shows the house outline. That reading is
  // what every part of the notice is held to.
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const house = await focusOutline(save);
  expect(house).toEqual({
    focusVisible: true,
    style: "solid",
    width: "2px",
    offset: "2px",
    colour: await tokenColour(page, "--color-brand-500"),
  });

  // Raise the notice and go to it without the pointer. Alt+T is the library's
  // key for the notice list; it also stops the notice's four-second clock.
  await page.keyboard.press("Enter");
  const notice = page.locator("[data-sonner-toast]");
  await expect(notice).toHaveCount(1);
  await page.keyboard.press("Alt+t");
  await expect(page.locator("[data-sonner-toaster]")).toBeFocused();
  await expect(notice).toHaveAttribute("data-type", "success");
  await notice.evaluate((element) => {
    const action = document.createElement("button");
    action.setAttribute("data-button", "");
    action.setAttribute("data-action", "");
    action.textContent = "Retry";
    element.append(action);
  });

  const readings: Record<string, FocusReading> = { save: house };
  for (const [part, target] of [
    ["notice", notice],
    ["close button", notice.locator("[data-close-button]")],
    ["action button", notice.locator("[data-button]")],
  ] as const) {
    await page.keyboard.press("Tab");
    readings[part] = await focusOutline(target);
    expect.soft(readings[part], `${part}: the same outline as Save`).toEqual(house);
    // A picture of each, for a person to look at; nothing is asserted on it.
    const box = (await notice.boundingBox())!;
    await testInfo.attach(`notice-focus-${part.replace(" ", "-")}.png`, {
      body: await page.screenshot({
        clip: { x: box.x - 16, y: Math.max(0, box.y - 16), width: box.width + 32, height: box.height + 32 },
      }),
      contentType: "image/png",
    });
  }

  await testInfo.attach("notice-focus-readings.json", {
    body: JSON.stringify(readings, null, 2),
    contentType: "application/json",
  });
  expect(Object.keys(readings)).toEqual(["save", "notice", "close button", "action button"]);
});
