import { expect, test } from "@playwright/test";

test.describe("Marketing site", () => {
  for (const path of ["/general-counsels", "/solo-lawyers"]) {
    for (const width of [393, 768, 1280]) {
      test(`research claims are qualified and fit their surfaces: ${path} at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        const response = await page.goto(path);
        expect(response?.status()).toBe(200);
        const content = await page.locator("main").innerText();
        expect(content).not.toMatch(/108k|96\.7%|5,714|5,700|mean rank 1\.03|<\s*60s|30-minute quality probe|91 sections live|clauses in 30 seconds/);
        const section = page.locator(path === "/general-counsels" ? "#proof" : "#research");
        await section.scrollIntoViewIfNeeded();
        await expect(section.getByText("Not certified", { exact: true })).toBeVisible();
        await expect(section.getByText("No representative legal-retrieval rating is claimed here.", { exact: true })).toBeVisible();
        const metrics = section.getByTestId("marketing-metric");
        await expect(metrics).toHaveCount(4);
        expect(await metrics.evaluateAll((cards) => cards.flatMap((card) => {
          const box = card.getBoundingClientRect();
          return Array.from(card.querySelectorAll("div")).flatMap((child) => {
            const range = document.createRange(); range.selectNodeContents(child);
            const overflow = Array.from(range.getClientRects()).some((rect) => rect.left < box.left || rect.right > box.right);
            return overflow || child.scrollWidth > child.clientWidth ? [child.textContent] : [];
          });
        }))).toEqual([]);
        await section.screenshot({ path: testInfo.outputPath(`qualified-research-${width}.png`) });
        if (path === "/solo-lawyers") {
          await expect(page.locator("#appeals")).toContainText("catalog coverage remains incomplete");
          await expect(page.locator("#appeals")).not.toContainText("Section 482 BNSS is quoted verbatim");
        }
      });
    }
  }

  test("landing page renders primary copy, navigation, and SEO surface", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    await expect(page).toHaveTitle(/CaseOps — The matter-native legal operating system/);

    const canonical = page.locator('link[rel="canonical"]');
    await expect(canonical).toHaveAttribute("href", /caseops\.ai/);

    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      /matter management/i,
    );
    await expect(page.locator('meta[property="og:image"]').first()).toHaveAttribute(
      "content",
      /opengraph-image/,
    );
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
      "content",
      "summary_large_image",
    );
    await expect(page.locator('meta[name="keywords"]')).toHaveCount(0);
    await expect(page.locator('meta[name="twitter:creator"]')).toHaveCount(0);

    const jsonLd = (await page.locator('script[type="application/ld+json"]').allTextContents())
      .map((value) => JSON.parse(value) as { "@type"?: string; offers?: unknown });
    expect(jsonLd.length).toBeGreaterThanOrEqual(3);
    expect(jsonLd.find((value) => value["@type"] === "SoftwareApplication")?.offers).toBeUndefined();

    await expect(
      page.getByRole("heading", { level: 1, name: /operating system for/i }),
    ).toBeVisible();

    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Request a demo" }).first()).toBeVisible();

    // Nav now links to segment + guide pages instead of on-page anchors (see siteConfig.nav.primary).
    for (const label of ["Product", "Pricing", "Law firms", "General counsels", "Solo lawyers", "Guide"]) {
      await expect(
        page.getByRole("link", { name: label, exact: true }).first(),
      ).toBeVisible();
    }

    await expect(page.getByRole("heading", { name: /Matter Cockpit/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Drafting Studio/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Hearing Prep/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Trust Plane/ })).toBeVisible();
  });

  test("FAQ panels expand and collapse", async ({ page }) => {
    await page.goto("/");
    const secondBtn = page.getByRole("button", {
      name: /How does CaseOps avoid hallucinated citations/,
    });
    const secondPanel = page.locator("#faq-panel-1");
    await expect(secondPanel).toBeHidden();
    await expect(secondBtn).toHaveAttribute("aria-expanded", "false");

    await secondBtn.scrollIntoViewIfNeeded();
    await secondBtn.click();
    await expect(secondPanel).toBeVisible();
    await expect(secondBtn).toHaveAttribute("aria-expanded", "true");
    await expect(secondPanel).toContainText("retrieval, source references and bounded checks");
    await expect(secondPanel).toContainText("A citation or refusal is not a guarantee of correctness");
    await expect(secondPanel).toContainText("verify each authority, quotation and fact");

    const firstPanel = page.locator("#faq-panel-0");
    await expect(firstPanel).toBeHidden();
    await secondBtn.click();
    await expect(secondBtn).toHaveAttribute("aria-expanded", "false");
    await expect(secondPanel).toBeHidden();
  });

  test("robots and sitemap are served", async ({ request }) => {
    const robots = await request.get("/robots.txt");
    expect(robots.status()).toBe(200);
    const robotsText = await robots.text();
    expect(robotsText).toMatch(/User-Agent: \*/i);
    expect(robotsText).toMatch(/Disallow: \/app/);
    expect(robotsText).toMatch(/Sitemap: /);

    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.status()).toBe(200);
    const sitemapText = await sitemap.text();
    expect(sitemapText).toContain("<urlset");
    expect(sitemapText).toContain("<loc>");
  });

  test("Open Graph image route returns a PNG", async ({ request }) => {
    const res = await request.get("/opengraph-image");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toMatch(/image\/png/);
    const body = await res.body();
    expect(body.byteLength).toBeGreaterThan(5000);
  });

  test("demo request API validates input", async ({ request, baseURL }) => {
    test.skip(!["127.0.0.1", "localhost", "::1"].includes(new URL(baseURL!).hostname), "Synthetic public-demo admissions are loopback-only; production is read-only.");
    expect(["127.0.0.1", "localhost", "::1"]).toContain(new URL(baseURL!).hostname);
    const identity = crypto.randomUUID();
    const ok = await request.post("/api/demo-request", {
      data: {
        contact_name: "Asha Rao",
        contact_email: "asha@example.com",
        company_name: "Rao Legal LLP",
        role: "partner", segment: "firm", intent: "demo", source: "homepage",
        idempotency_key: identity, privacy_notice_version: "2026-10-09",
      },
    });
    expect(ok.status()).toBe(202);
    expect(await ok.json()).toEqual({ accepted: true, id: identity, status: "demo_requested" });

    const bad = await request.post("/api/demo-request", {
      data: { name: "x" },
    });
    expect(bad.status()).toBe(400);

    const badEmail = await request.post("/api/demo-request", {
      data: { name: "x", email: "not-an-email", company: "c", role: "r" },
    });
    expect(badEmail.status()).toBe(400);

    const longEmail = await request.post("/api/demo-request", {
      data: {
        name: "x",
        email: `${"a".repeat(201)}@example.com`,
        company: "c",
        role: "r",
      },
    });
    expect(longEmail.status()).toBe(400);
    expect(await longEmail.json()).toEqual({ error: "Review the request fields and try again." });
  });

  test("demo form on the landing page submits successfully", async ({ page, baseURL }) => {
    test.skip(!["127.0.0.1", "localhost", "::1"].includes(new URL(baseURL!).hostname), "Synthetic public-demo admissions are loopback-only; production is read-only.");
    await page.goto("/#cta");
    expect(["127.0.0.1", "localhost", "::1"]).toContain(new URL(page.url()).hostname);
    const form = page.locator("form[aria-label='Request a demo']");
    await form.locator("input[name='contact_name']").fill("Asha Rao");
    await form.locator("input[name='contact_email']").fill("asha@example.com");
    await form.locator("input[name='company_name']").fill("Rao Legal LLP");
    await form.locator("select[name='role']").selectOption({ index: 1 });
    await form.getByRole("button", { name: "Request a conversation" }).click();
    await expect(form.getByRole("status")).toContainText("Request saved.");
  });

  test("every CTA on the landing page leads somewhere (not a dead mailto or 404)", async ({
    page,
    request,
  }) => {
    // Regression guard: the Pricing "Talk to sales" card shipped as a
    // raw `mailto:` once, which does nothing in browsers without a
    // default mail client — the user has to go back to the form. This
    // test walks every link/button on the landing page and verifies:
    //   - hash anchors point at something that actually exists on the page
    //   - internal routes return 200
    //   - mailto: links carry a non-empty address
    // External https links are skipped (we don't want to spider the web
    // on every CI run), but at least their href is logged.
    await page.goto("/");

    const hrefs = await page.$$eval("main a[href], header a[href]", (els) =>
      Array.from(new Set(els.map((el) => (el as HTMLAnchorElement).getAttribute("href") ?? ""))),
    );

    expect(hrefs.length).toBeGreaterThan(0);

    const deadLinks: string[] = [];

    for (const href of hrefs) {
      if (!href) {
        deadLinks.push("(empty href)");
        continue;
      }
      if (href.startsWith("#")) {
        const id = href.slice(1);
        if (!id) continue;
        const target = page.locator(`#${id}`);
        if ((await target.count()) === 0) deadLinks.push(`${href} (no element)`);
        continue;
      }
      if (href.startsWith("mailto:")) {
        const addr = href.slice("mailto:".length).split("?")[0];
        if (!addr || !addr.includes("@")) deadLinks.push(`${href} (malformed)`);
        continue;
      }
      if (href.startsWith("/")) {
        const res = await request.get(href);
        if (res.status() >= 400) deadLinks.push(`${href} (HTTP ${res.status()})`);
        continue;
      }
      // External: skip but record. Nothing to assert in CI.
    }

    expect(deadLinks, `dead landing-page links: ${deadLinks.join(", ")}`).toEqual([]);
  });

  test("legacy route redirects into the new app", async ({ page }) => {
    // Sprint 6 parity proof: the old /legacy console is gone. Browsers
    // landing on legacy bookmarks should resolve into the new cockpit,
    // not 404.
    const response = await page.goto("/legacy");
    expect(response?.status()).toBe(200);
    // Middleware redirects before the /app sign-in gate short-circuits,
    // so we land on either /app or /sign-in depending on session state.
    await expect(page).toHaveURL(/\/(app|sign-in)/);
    expect(page.url()).not.toMatch(/\/legacy/);
  });

  test("legacy subpaths redirect into the new app", async ({ page }) => {
    const response = await page.goto("/legacy/contracts");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/(app|sign-in)/);
    expect(page.url()).not.toMatch(/\/legacy/);
  });

  // Segment landing pages + long-form guide. Codex 2026-04-20 test-suite
  // gap audit flagged these four new routes as having zero e2e coverage.
  // Smoke test: page renders 200, carries a canonical <link>, has the
  // expected <h1>, and has no browser console errors.
  const segmentPages: { path: string; heading: RegExp; canonical: RegExp }[] = [
    {
      path: "/law-firms",
      heading: /operating system for litigation-heavy law firms/i,
      canonical: /\/law-firms$/,
    },
    {
      path: "/general-counsels",
      heading: /legal operations for in-house teams in india/i,
      canonical: /\/general-counsels$/,
    },
    {
      path: "/solo-lawyers",
      heading: /practice management for solo advocates in india/i,
      canonical: /\/solo-lawyers$/,
    },
    {
      path: "/guide",
      heading: /how to run your practice on caseops/i,
      canonical: /\/guide$/,
    },
  ];

  for (const { path, heading, canonical } of segmentPages) {
    test(`segment landing page ${path} renders and is SEO-ready`, async ({ page }) => {
      const consoleErrors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });

      const response = await page.goto(path);
      expect(response?.status()).toBe(200);

      // Pitch primitives (solo-lawyers, general-counsels) render slide titles as <h2>;
      // law-firms uses an inline <h1>; guide has an <h1>. Match by accessible name only.
      await expect(
        page.getByRole("heading", { name: heading }).first(),
      ).toBeVisible();

      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        "href",
        canonical,
      );
      await expect(page.locator('meta[name="description"]')).toHaveAttribute(
        "content",
        /CaseOps|legal|matter|practice/i,
      );

      // JSON-LD schema markup — Organization / SoftwareApplication /
      // WebSite blocks ship from layout. At least one must be present
      // on every page so SEO surfaces don't silently regress.
      const jsonLdCount = await page
        .locator('script[type="application/ld+json"]')
        .count();
      expect(jsonLdCount).toBeGreaterThanOrEqual(1);

      expect(
        consoleErrors,
        `console errors on ${path}: ${consoleErrors.join(" | ")}`,
      ).toEqual([]);
    });
  }

  test("pricing Talk to sales and homepage Request a demo scroll cleanly and hand focus to the form even when the hash is already active", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/pricing#pricing-request");
    await expect(page.getByTestId("plan-solo_pro")).toBeVisible();

    // Scroll back to top so Talk to sales must scroll down to #pricing-request while #pricing-request is already in the URL.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(10);

    const talkToSales = page.getByRole("link", { name: /Talk to sales/i });
    await talkToSales.click();

    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
    expect(await page.evaluate(() => window.location.hash)).toBe("#pricing-request");
    const sectionTop = await page.locator("#pricing-request").evaluate((el) => el.getBoundingClientRect().top);
    expect(sectionTop, "Sticky navigation must not overlap #pricing-request").toBeGreaterThanOrEqual(56);
    await expect(page.locator("#pricing-request").getByLabel("Full name")).toBeFocused();

    // Repeat click from the top with #pricing-request still active must scroll and focus again.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await talkToSales.click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
    expect(await page.evaluate(() => window.location.hash)).toBe("#pricing-request");
    await expect(page.locator("#pricing-request").getByLabel("Full name")).toBeFocused();

    // Request plan selects the plan, shows the selected-plan banner, and focuses Full name.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByTestId("plan-solo_pro").getByRole("button", { name: "Request plan" }).click();
    await expect(page.getByTestId("selected-plan-banner")).toContainText("Selected plan: Solo Pro");
    await expect(page.locator("#pricing-request").getByLabel("Full name")).toBeFocused();
    await page.getByRole("button", { name: "Clear selection" }).click();
    await expect(page.getByTestId("selected-plan-banner")).toHaveCount(0);

    // Zero horizontal overflow on desktop and mobile widths on /pricing.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 393, height: 851 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Homepage /#cta must scroll and focus without duplicating the hash (#cta#cta).
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/#cta");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator("main").getByRole("link", { name: /Request a demo/i }).first().click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
    expect(await page.evaluate(() => window.location.hash)).toBe("#cta");
    await expect(page.locator("#cta").getByLabel("Full name")).toBeFocused();
  });
});
