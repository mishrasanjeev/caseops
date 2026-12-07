// @ts-check
// Run-only bodies for iplf-060b-judge-workflow-2026-08-26.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { test, request, expect } = require("@playwright/test");
const { bootstrapJudgeTenant, createJudgeWorkflowFixture, signInJudgeTenant } = require("./support/iplf060b");

/**
 * "IPLF-060B completes UJ-20 normal and exception paths"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function iplf060bCompletesUj20Normal({ page }) {
  test.setTimeout(360_000);
  page.setDefaultTimeout(25_000);
  const api = await request.newContext();
  const tenant = await bootstrapJudgeTenant(api);
  const fixture = await createJudgeWorkflowFixture();
  await signInJudgeTenant(page, tenant);

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/app/courts/judges/${fixture.judgeId}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Justice IPLF 060B");
  await expect(page.getByText("Canonical identity")).toBeVisible();
  await expect(page.getByText("Mapped authorities")).toBeVisible();
  await expect(page.getByText("Excluded from analytics")).toBeVisible();
  const mappedAuthorities = page
    .getByRole("heading", { name: "Mapped authorities" })
    .locator("../..");
  await expect(mappedAuthorities.getByRole("link", { name: "Source", exact: true }).first()).toHaveAttribute(
    "href",
    /source-actions/,
  );
  await expect(page.getByRole("link", { name: /research this judge/i })).toHaveAttribute(
    "href",
    /\/app\/research\?q=/,
  );
  for (const name of ["From year", "To year", "Mapping confidence"]) {
    await expect(page.getByLabel(name)).toBeVisible();
  }
  for (const name of ["Filter", "Load more"]) {
    const control = page.getByRole("button", { name: new RegExp(name, "i") });
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(/** @type {NonNullable<typeof box>} */ (box).x).toBeGreaterThanOrEqual(0);
    expect(/** @type {NonNullable<typeof box>} */ (box).x + /** @type {NonNullable<typeof box>} */ (box).width).toBeLessThanOrEqual(360);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    ),
  ).toBe(false);

  await page.getByRole("button", { name: /load more/i }).click();
  await expect(page.getByText(/12 shown of 12 mapped/i)).toBeVisible();
  await page.getByLabel("From year").fill("2025");
  await page.getByLabel("To year").fill("2025");
  await page.getByRole("button", { name: /^filter$/i }).click();
  await expect(page.getByText("No authorities match these filters")).toBeVisible();
  await page.getByRole("button", { name: /reset/i }).click();
  await expect(page.getByText(/10 shown of 12 mapped/i)).toBeVisible();

  await page.goto(`/app/courts/judges/${fixture.emptyJudgeId}`);
  await expect(page.getByText("No mapped judgments for this judge")).toBeVisible();
  await page.goto(`/app/courts/judges/${fixture.noCorpusJudgeId}`);
  await expect(page.getByText("No mapped court corpus")).toBeVisible();

  await page.goto("/app/admin/judge-aliases");
  for (const name of ["Review queue", "Aliases", "Merge duplicates", "Reprocess"]) {
    await expect(page.getByRole("tab", { name })).toBeVisible();
  }
  await expect(page.getByText(/collision authority/i)).toBeVisible();
  await page.getByLabel("Canonical judge", { exact: true }).selectOption(fixture.judgeId);
  await page.getByLabel("Resolution note").fill("Official court roster confirms this evidence slot.");
  await page.getByRole("button", { name: /resolve evidence/i }).click();
  await expect(page.getByText("No open mapping reviews")).toBeVisible();

  await page.getByRole("tab", { name: "Aliases" }).click();
  const judgeForm = page.getByRole("heading", { name: "Judge alias" }).locator("..");
  await judgeForm
    .getByLabel("Canonical judge", { exact: true })
    .selectOption(fixture.judgeId);
  const alias = `Curator Alias ${Date.now()}`;
  await judgeForm.getByLabel("Alias").fill(alias);
  await judgeForm
    .getByLabel("Official source URL")
    .fill("https://delhihighcourt.nic.in/web/Judges");
  const aliasSaved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/judge-mapping/judges/${fixture.judgeId}/aliases`
      && response.request().method() === "POST");
  await judgeForm.getByRole("button", { name: /add judge alias/i }).click();
  const aliasResponse = await aliasSaved;
  expect(aliasResponse.status(), await aliasResponse.text()).toBe(200);
  expect(await aliasResponse.json()).toMatchObject({ alias_text: alias, is_active: true });
  await expect(page.getByText(alias, { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Merge duplicates" }).click();
  await page.getByLabel("Duplicate identity").selectOption(fixture.duplicateJudgeId);
  await page.getByLabel("Canonical destination").selectOption(fixture.judgeId);
  // A new alias advances this fixture's identity from v0 to v1.
  await expect(page.getByLabel("Canonical destination")
    .locator(`option[value="${fixture.judgeId}"]`)).toHaveText(/v1$/);
  await page.getByLabel("Merge reason").fill("Official roster confirms a duplicate canonical identity.");
  const merged = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/judge-mapping/judges/${fixture.duplicateJudgeId}/merge`
      && response.request().method() === "POST");
  await page.getByRole("button", { name: /merge identities/i }).click();
  const mergeResponse = await merged;
  expect(mergeResponse.status(), await mergeResponse.text()).toBe(200);
  expect(mergeResponse.request().postDataJSON()).toMatchObject({
    destination_judge_id: fixture.judgeId,
    expected_source_version: 0,
    expected_destination_version: 1,
  });
  expect(await mergeResponse.json()).toMatchObject({
    id: fixture.judgeId, record_version: 2, is_active: true,
  });
  await expect(page.getByText("Duplicate judge identities merged.")).toBeVisible();
  await expect(page.getByText("Judge identity changed; reload and retry.")).toHaveCount(0);

  await page.getByRole("tab", { name: "Reprocess" }).click();
  await page.getByLabel("Authority document ID").fill(fixture.reviewAuthorityId);
  await page.getByRole("button", { name: /reprocess mapping/i }).click();
  await expect(page.getByText(/Remapped \d+; \d+ collisions; \d+ unresolved\./)).toBeVisible();

  await page.goto("/guide");
  await expect(page.getByRole("heading", { name: "Judge mapping and authority review" })).toBeVisible();
  await page.goto("/law-firms");
  await expect(page.getByRole("heading", { name: "Source-backed judge research" })).toBeVisible();
  await api.dispose();
}

module.exports = {
  iplf060bCompletesUj20Normal,
};
