import { expect, test } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { createNoPaidApiContext } from "./support/cost-controls";
import { revealMatterTab } from "./support/matter-tabs";
import { openSidebarGroup, revealSidebarLink } from "./support/sidebar";

const PASSWORD = "SpinePass123!";

type BootstrapInput = {
  slug: string;
  name: string;
  ownerEmail: string;
  ownerName: string;
};

async function bootstrapViaApi(
  api: APIRequestContext,
  input: BootstrapInput,
): Promise<void> {
  const response = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: input.name,
      company_slug: input.slug,
      company_type: "law_firm",
      owner_full_name: input.ownerName,
      owner_email: input.ownerEmail,
      owner_password: PASSWORD,
    },
  });
  if (response.status() === 409) {
    // Previous test run already bootstrapped this slug. That's fine.
    return;
  }
  expect(response.status()).toBe(200);
}

function uniqueSlug(prefix: string): string {
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${suffix}`;
}

test.describe("App spine", () => {
  test("sign-in page rejects obviously-invalid input", async ({ page }) => {
    await page.goto("/sign-in");
    await expect(page.getByRole("heading", { name: /Sign in to your workspace/i })).toBeVisible();

    // Zod rejects a slug with spaces.
    await page.locator("#company-slug").fill("Not A Slug");
    await page.locator("#email").fill("not-an-email");
    await page.locator("#password").fill("x");
    await page.getByRole("button", { name: /^Sign in$/ }).click();
    await expect(page.getByText(/Lowercase letters, digits, and hyphens/i)).toBeVisible();
    await expect(page.getByText(/Enter a valid work email/i)).toBeVisible();
  });

  test("sign-in → dashboard → matter cockpit → tabs → sign out", async ({
    page,
    browser,
  }) => {
    const slug = uniqueSlug("spine");
    const input: BootstrapInput = {
      slug,
      name: `${slug} Firm`,
      ownerEmail: `owner@${slug}.in`,
      ownerName: "Spine Owner",
    };
    const api = await createNoPaidApiContext(apiBaseUrl);
    try {
      await bootstrapViaApi(api, input);
    } finally {
      await api.dispose();
    }

    // Sign in.
    await page.goto("/sign-in");
    await page.locator("#company-slug").fill(input.slug);
    await page.locator("#email").fill(input.ownerEmail);
    await page.locator("#password").fill(PASSWORD);
    await page.getByRole("button", { name: /^Sign in$/ }).click();

    // Dashboard.
    await page.waitForURL("**/app");
    await expect(
      page.getByRole("heading", { name: /Good to have you back/i }),
    ).toBeVisible();
    // A workspace with no matter yet lands on the three first steps.
    const firstSteps = page.getByTestId("home-first-steps");
    await expect(firstSteps.getByRole("link", { name: "Create a matter" })).toHaveAttribute(
      "href", "/app/matters?new=1");

    // Navigate to Matters.
    await page.getByRole("link", { name: "Matters", exact: true }).click();
    await page.waitForURL("**/app/matters");
    await expect(page.getByRole("heading", { name: "Matter portfolio" })).toBeVisible();

    // Create a matter.
    const code = `SPINE-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    await page.getByTestId("new-matter-trigger").first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Title").fill("Spine matter");
    await dialog.getByLabel("Matter code").fill(code);
    await dialog.getByLabel("Practice area").fill("Commercial");
    await dialog.getByLabel("Client name").fill("Spine Industries");
    await dialog.getByLabel("Opposing party").fill("Opposing Holdings");
    const createResponse = page.waitForResponse(
      (r) =>
        r.url().includes("/api/matters/") &&
        r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Create matter" }).click();
    const created = await createResponse;
    if (!created.ok()) {
      const body = await created.text().catch(() => "<no body>");
      throw new Error(`Matter create failed: ${created.status()} ${body}`);
    }
    // Wait for success toast / dialog close.
    await expect(dialog).toBeHidden();
    await expect(page.getByText(code, { exact: false }).first()).toBeVisible();

    // P0-1 (2026-05-15): Home (/app) is the portfolio dashboard for
    // every workspace, active or empty — it must NOT redirect to
    // /app/today. Today is reachable via its own Sidebar nav item.
    await page.goto("/app");
    await page.waitForURL("**/app");
    await expect(
      page.getByRole("heading", { name: /Good to have you back/i }),
    ).toBeVisible();
    // Today is still reachable as a distinct surface via the Sidebar.
    await page.getByRole("link", { name: "Today", exact: true }).click();
    await page.waitForURL(/\/app\/today$/);
    await page.goto("/app/matters");
    await page.waitForURL("**/app/matters");

    // Open the cockpit by clicking the matter row.
    await page.getByText("Spine matter", { exact: false }).first().click();
    await page.waitForURL(/\/app\/matters\/[0-9a-f-]+/);
    await expect(
      page.getByRole("heading", { name: "Spine matter", level: 1 }),
    ).toBeVisible();

    // Tab navigation works.
    const cockpitTabs = page.getByRole("navigation", {
      name: /Matter cockpit tabs/i,
    });
    await cockpitTabs
      .getByRole("link", { name: "Documents", exact: true })
      .click();
    await page.waitForURL(/\/documents$/);
    await expect(page.getByText(/No documents attached yet/i)).toBeVisible();

    await cockpitTabs
      .getByRole("link", { name: "Billing", exact: true })
      .click();
    await page.waitForURL(/\/billing$/);
    await expect(page.getByText("Total billed")).toBeVisible();

    // The six daily tabs are in view; the rest sit under More.
    await expect(cockpitTabs.getByRole("link")).toHaveText([
      "Overview", "Hearings", "Documents", "Drafts", "Tasks & deadlines", "Billing",
    ]);
    await (await revealMatterTab(page, "AI recommendations")).click();
    await page.waitForURL(/\/matters\/[0-9a-f-]+\/recommendations$/);
    await expect(
      page.getByRole("heading", { name: "AI recommendations", exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/No AI recommendations yet/i)).toBeVisible();

    await (await revealMatterTab(page, "Matter audit")).click();
    await page.waitForURL(/\/audit$/);
    await expect(page.getByRole("heading", { name: "Matter audit" })).toBeVisible();

    await page.getByRole("link", { name: "Overview", exact: true }).click();
    await page.waitForURL(/\/matters\/[0-9a-f-]+$/);
    await expect(page.getByRole("heading", { name: /Matter summary/i })).toBeVisible();

    // Sign out flow.
    await page.getByRole("button", { name: "Open user menu" }).click();
    await page.getByTestId("sign-out").click();
    await page.waitForURL(/\/sign-in(\?|$)/);
    await expect(
      page.getByRole("heading", { name: /Sign in to your workspace/i }),
    ).toBeVisible();

    // The /app route now redirects back to /sign-in with a next param.
    await page.goto("/app");
    await page.waitForURL(/\/sign-in\?next=/);

    // Session store is cleared.
    const storedToken = await page.evaluate(() =>
      window.localStorage.getItem("caseops.session.token"),
    );
    expect(storedToken).toBeNull();
    void browser; // parameter kept to request independent context fixtures
  });

  test("every top-level nav destination renders a real page", async ({ page }) => {
    const slug = uniqueSlug("nav");
    const input: BootstrapInput = {
      slug,
      name: `${slug} Firm`,
      ownerEmail: `owner@${slug}.in`,
      ownerName: "Stub Owner",
    };
    const api = await createNoPaidApiContext(apiBaseUrl);
    try {
      await bootstrapViaApi(api, input);
    } finally {
      await api.dispose();
    }

    await page.goto("/sign-in");
    await page.locator("#company-slug").fill(input.slug);
    await page.locator("#email").fill(input.ownerEmail);
    await page.locator("#password").fill(PASSWORD);
    await page.getByRole("button", { name: /^Sign in$/ }).click();
    await page.waitForURL("**/app");
    // Wait for the authenticated shell (sidebar) to render before interacting.
    await expect(
      page.getByRole("link", { name: "Home", exact: true }),
    ).toBeVisible();

    // Sprint 8a — every top-level nav destination is a real page now.
    // These headings assert the new surfaces exist (not RoadmapStubs).
    const stubs = [
      { label: "Hearings", heading: /Hearings across your portfolio/ },
      { label: "Research", heading: /Grounded legal research/ },
      { label: "Drafting", heading: /Drafting studio/ },
      { label: "Recommendations", heading: /^Recommendations$/ },
      { label: "Contracts", heading: /Contract repository/ },
      { label: "Outside Counsel", heading: /Outside counsel & spend/ },
      { label: "Portfolio", heading: /Portfolio health/ },
      { label: "Admin", heading: /Admin & governance/ },
    ];
    for (const stub of stubs) {
      // Research and Drafting are daily links; the rest sit in a group that
      // starts closed, so open the group that holds each one first.
      await (await revealSidebarLink(page, stub.label)).click();
      await expect(page.getByRole("heading", { name: stub.heading })).toBeVisible();
    }
  });

  test("real /app/contracts and /app/outside-counsel lists render", async ({ page }) => {
    const slug = uniqueSlug("lists");
    const input: BootstrapInput = {
      slug,
      name: `${slug} Firm`,
      ownerEmail: `owner@${slug}.in`,
      ownerName: "Lists Owner",
    };
    const api = await createNoPaidApiContext(apiBaseUrl);
    try {
      await bootstrapViaApi(api, input);
    } finally {
      await api.dispose();
    }

    await page.goto("/sign-in");
    await page.locator("#company-slug").fill(input.slug);
    await page.locator("#email").fill(input.ownerEmail);
    await page.locator("#password").fill(PASSWORD);
    await page.getByRole("button", { name: /^Sign in$/ }).click();
    await page.waitForURL("**/app");

    await openSidebarGroup(page, "more");
    const contractsCluster = page.getByTestId("sidebar-more-cluster-contracts-diligence");
    if ((await contractsCluster.getAttribute("aria-expanded")) !== "true") {
      await contractsCluster.click();
    }
    await page.getByRole("link", { name: "Contracts", exact: true }).click();
    await page.waitForURL(/\/app\/contracts$/);
    await expect(
      page.getByRole("heading", { name: /Contract repository/ }),
    ).toBeVisible();
    await expect(page.getByText(/No contracts yet/i)).toBeVisible();

    await page
      .getByRole("link", { name: "Outside Counsel", exact: true })
      .click();
    await page.waitForURL(/\/app\/outside-counsel$/);
    await expect(
      page.getByRole("heading", { name: /Outside counsel & spend/ }),
    ).toBeVisible();
    await expect(page.getByText(/No active counsel on panel yet/i)).toBeVisible();
    await expect(page.getByText("Active counsel", { exact: true })).toBeVisible();
  });

  test("role gates: member role hides the Admin sidebar item", async ({ page }) => {
    const slug = uniqueSlug("roles");
    const input: BootstrapInput = {
      slug,
      name: `${slug} Firm`,
      ownerEmail: `owner@${slug}.in`,
      ownerName: "Roles Owner",
    };
    const api = await createNoPaidApiContext(apiBaseUrl);
    try {
      await bootstrapViaApi(api, input);
      // Owner signs in to create a member, via the API.
      const login = await api.post(`${apiBaseUrl}/api/auth/login`, {
        data: {
          email: input.ownerEmail,
          password: PASSWORD,
          company_slug: input.slug,
        },
      });
      expect(login.status()).toBe(200);
      const ownerToken = (await login.json()).access_token as string;

      const memberPassword = "MemberPass123!";
      const create = await api.post(`${apiBaseUrl}/api/companies/current/users`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
        data: {
          full_name: "Member Person",
          email: `member@${slug}.in`,
          password: memberPassword,
          role: "member",
        },
      });
      expect(create.status()).toBe(200);

      await page.goto("/sign-in");
      await page.locator("#company-slug").fill(input.slug);
      await page.locator("#email").fill(`member@${slug}.in`);
      await page.locator("#password").fill(memberPassword);
      await page.getByRole("button", { name: /^Sign in$/ }).click();
      await page.waitForURL("**/app");
      await expect(
        page.getByRole("link", { name: "Home", exact: true }),
      ).toBeVisible();
      // Members never see the Admin entry in the sidebar. A closed group
      // hides its links from every user, so the proof is that the Admin
      // group and its link are absent from the page, while the More group
      // (which a member does get) has rendered.
      await expect(page.getByTestId("sidebar-group-more")).toBeVisible();
      await expect(page.getByTestId("sidebar-group-admin")).toHaveCount(0);
      await expect(page.locator('a[href="/app/admin"]')).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Admin", exact: true }),
      ).toHaveCount(0);
      // But they DO see Matters + can attempt to create (capability allows it).
      await page.getByRole("link", { name: "Matters", exact: true }).click();
      await page.waitForURL("**/app/matters");
      await expect(page.getByTestId("new-matter-trigger").first()).toBeVisible();
    } finally {
      await api.dispose();
    }
  });
});
