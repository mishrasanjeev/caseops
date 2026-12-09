import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The New matter form shows the fields every matter needs: Title, Matter
 * code, Practice area, Client name, Opposing party, the client link and the
 * court. The optional ones (Temporary E-Case number, Case number, CNR number,
 * Next hearing date, Claim amount and currency, Status, Description) sit
 * under "More details". Open it before filling or reading one of those.
 *
 * Pass the dialog, or the page when the spec reaches the fields from the page.
 */
export async function openNewMatterDetails(scope: Page | Locator): Promise<void> {
  const toggle = scope.getByTestId("new-matter-more-details");
  await expect(toggle).toBeVisible();
  // A click that lands before the dialog is interactive does nothing: retry,
  // with each click bounded so it cannot wait out a missing action timeout.
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click({ timeout: 5_000 });
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expect(scope.getByTestId("new-matter-details")).toBeVisible();
}
