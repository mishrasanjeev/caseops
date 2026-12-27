import { expect, type Locator, type Page } from "@playwright/test";

const SUB_TAB_PARENTS: Record<string, { primaryTestId: string; primaryLabel: string }> = {
  Files: { primaryTestId: "matter-tab-documents", primaryLabel: "Documents" },
  Drafts: { primaryTestId: "matter-tab-documents", primaryLabel: "Documents" },
  "AI recommendations": { primaryTestId: "matter-tab-insights", primaryLabel: "Insights" },
  "Strategy plan": { primaryTestId: "matter-tab-insights", primaryLabel: "Insights" },
  "Predictive intelligence": { primaryTestId: "matter-tab-insights", primaryLabel: "Insights" },
  "Intelligence review": { primaryTestId: "matter-tab-insights", primaryLabel: "Insights" },
  "Knowledge graph": { primaryTestId: "matter-tab-insights", primaryLabel: "Insights" },
  Timeline: { primaryTestId: "matter-tab-activity", primaryLabel: "Activity" },
  Notices: { primaryTestId: "matter-tab-activity", primaryLabel: "Activity" },
  Communications: { primaryTestId: "matter-tab-activity", primaryLabel: "Activity" },
  "Outside counsel": { primaryTestId: "matter-tab-activity", primaryLabel: "Activity" },
  "Matter audit": { primaryTestId: "matter-tab-activity", primaryLabel: "Activity" },
};

const OVERVIEW_ACTION_TESTIDS: Record<string, string> = {
  Research: "matter-overview-research",
  Statutes: "matter-overview-statutes",
};

/**
 * R9: Every matter shows seven flat tabs (Overview, Hearings, Documents, Tasks,
 * Billing, Insights, Activity) with sub-strips for grouped sections and
 * Research/Statutes as Overview actions. Brings the requested tab or Overview
 * action into view and returns its link.
 */
export async function revealMatterTab(page: Page, label: string): Promise<Locator> {
  const nav = page.getByRole("navigation", { name: "Matter cockpit tabs" });
  await expect(nav).toBeVisible();

  const overviewActionTestId = OVERVIEW_ACTION_TESTIDS[label];
  if (overviewActionTestId) {
    const actionLink = page.getByTestId(overviewActionTestId);
    if ((await actionLink.count()) === 0) {
      await nav.getByTestId("matter-tab-overview").click();
      await expect(actionLink).toBeVisible();
    }
    await expect(actionLink, `${label} is reachable from Matter Overview`).toBeVisible();
    return actionLink;
  }

  const normalizedLabel = label === "Tasks & deadlines" ? "Tasks" : label;
  const parent = SUB_TAB_PARENTS[normalizedLabel];
  if (parent) {
    const sub = nav.getByTestId("matter-tabs-sub");
    const subLink = sub.getByRole("link", { name: normalizedLabel, exact: true });
    if ((await subLink.count()) === 0) {
      await nav.getByTestId(parent.primaryTestId).click();
      await expect(subLink, `${normalizedLabel} opens under ${parent.primaryLabel}`).toBeVisible();
    }
    return subLink;
  }

  const primary = nav.getByTestId("matter-tabs-primary");
  const link = primary.getByRole("link", { name: normalizedLabel, exact: true });
  await expect(link, `${normalizedLabel} is reachable from the matter tabs`).toBeVisible();
  return link;
}
