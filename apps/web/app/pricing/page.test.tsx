import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PricingPage from "@/app/pricing/page";
import { mockBillingFetch, planCatalog } from "@/test/billing-fixtures";

describe("PricingPage", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    mockBillingFetch(fetchMock);
    const catalogFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input, init) => String(input) === "/api/demo-request"
      ? Promise.resolve(Response.json({ accepted: true, id: JSON.parse(String(init?.body)).idempotency_key, status: "demo_requested" }, { status: 202 }))
      : String(input).includes("/api/billing/plans")
        // Served out of price order: the page must sort cheapest first.
        ? Promise.resolve(Response.json({ ...planCatalog, plans: [...planCatalog.plans].reverse() }))
        : catalogFetch(input, init));
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("shows the 2026.11.v1 catalog with per-user and annual prices and sends a demo request", async () => {
    const user = userEvent.setup();
    render(<PricingPage />);

    expect((await screen.findAllByText("Solo Pro")).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("heading", { level: 2 }).slice(0, 2).map((h) => h.textContent)).toEqual([
      "Solo Core",
      "Solo Pro",
    ]);
    const soloPro = within(screen.getByTestId("plan-solo_pro"));
    expect(soloPro.getByText("4 users")).toBeInTheDocument();
    expect(soloPro.getByText("250 active matters")).toBeInTheDocument();
    expect(soloPro.getByText("40 tracked court cases")).toBeInTheDocument();
    expect(soloPro.getByText("250 AI credits per month")).toBeInTheDocument();
    expect(soloPro.getByText("per month, GST included")).toBeInTheDocument();
    // Rs 1,999 / 4 users, GST included; annual is ten months.
    expect(soloPro.getByText(/^₹500 per user per month$/)).toBeInTheDocument();
    expect(soloPro.getByText("Annual ₹19,990, saves ₹3,998")).toBeInTheDocument();
    // Refresh cadence is not enforced by the product, so it is not advertised.
    expect(screen.queryByText(/Refresh:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/founder/i)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Included in every plan" })).toBeInTheDocument();
    expect(screen.getByText("AI credits", { selector: "dt" })).toBeInTheDocument();
    for (const link of screen.getAllByRole("link", { name: "Start 14-day trial" })) {
      expect(link).toHaveAttribute("href", "/sign-in?tab=new");
    }

    await user.click(screen.getByRole("button", { name: /law firms/i }));
    expect((await screen.findAllByText("Firm Growth")).length).toBeGreaterThan(0);
    const firmGrowth = within(screen.getByTestId("plan-firm_growth"));
    expect(firmGrowth.getByText("15 users + 10 viewers")).toBeInTheDocument();
    expect(firmGrowth.getByText("400 tracked court cases")).toBeInTheDocument();
    expect(firmGrowth.getByText("₹1,200 per user per month + GST")).toBeInTheDocument();
    expect(firmGrowth.getByText("Annual ₹1,79,990, saves ₹35,998")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /general counsel/i }));
    expect((await screen.findAllByText("GC Professional")).length).toBeGreaterThan(0);
    const gcProfessional = within(screen.getByTestId("plan-gc_professional"));
    expect(gcProfessional.getByText(/per year \+ GST/i)).toBeInTheDocument();
    expect(gcProfessional.getByText("4,000 tracked court cases")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Full name"), "Founder One");
    await user.type(screen.getByLabelText("Work email"), "founder@example.com");
    await user.type(screen.getByLabelText("Firm / company (optional)"), "Acme Law");
    await user.selectOptions(screen.getByLabelText("Role"), "general_counsel");
    await user.click(screen.getByRole("button", { name: "Request a conversation" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input) === "/api/demo-request",
        ),
      ).toBe(true),
    );
    const [, init] = fetchMock.mock.calls.find(([input]) =>
      String(input) === "/api/demo-request",
    )!;
    expect(JSON.parse(String(init.body))).toMatchObject({
      contact_email: "founder@example.com",
      company_name: "Acme Law",
      selected_plan: null,
      segment: "gc",
    });
    expect(screen.getByRole("status")).toHaveTextContent(/request saved/i);
  });

  it("lists the IP workspace in every plan and never sells the retired add-on", async () => {
    // The fixture catalog still carries addon_ip_workspace, as an API revision
    // from before 2026-12-03 would: the page must not offer it either way.
    const user = userEvent.setup();
    render(<PricingPage />);

    const included = await screen.findByRole("heading", { name: "Included in every plan" });
    const list = within(included.parentElement!);
    expect(
      list.getByText(/^IP workspace: trade mark and patent dockets, renewals and controlled IP documents/),
    ).toBeInTheDocument();

    for (const segment of [/solo/i, /law firms/i, /general counsel/i]) {
      await user.click(screen.getByRole("button", { name: segment }));
      expect(screen.queryByTestId("addon-addon_ip_workspace")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Request add-on" })).not.toBeInTheDocument();
      expect(screen.queryByText("₹9,999")).not.toBeInTheDocument();
      expect(screen.queryByText(/Firm and GC plans only/)).not.toBeInTheDocument();
    }
  });

  it("wraps /pricing in SkipLink, shared marketing Nav, main landmark, and Footer without duplicate headers", async () => {
    render(<PricingPage />);

    expect(await screen.findByRole("heading", { level: 1, name: /Published prices/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
    expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
    expect(screen.getAllByRole("banner")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /Talk to sales/i })).toHaveAttribute("href", "#pricing-request");
  });

  it("announces accessible inline validation errors on DemoRequestForm before calling the API", async () => {
    const user = userEvent.setup();
    render(<PricingPage />);
    await screen.findByText("Solo Pro");

    await user.click(screen.getByRole("button", { name: "Request a conversation" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Review the request fields and try again.",
    );
    expect(screen.getByLabelText("Full name")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Work email")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Role")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Enter your full name (at least 2 characters).")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid work email address.")).toBeInTheDocument();
    expect(screen.getByText("Select your role.")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([input]) => String(input) === "/api/demo-request"),
    ).toBe(false);

    await user.type(screen.getByLabelText("Full name"), "Asha Rao");
    expect(screen.getByLabelText("Full name")).not.toHaveAttribute("aria-invalid");
  });

  it("scrolls and focuses the sales form when clicking Talk to sales even when #pricing-request is already active", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/pricing#pricing-request");
    render(<PricingPage />);
    await screen.findByText("Solo Pro");

    const section = document.getElementById("pricing-request")!;
    const scrollIntoView = vi.fn();
    section.scrollIntoView = scrollIntoView;

    const talkToSales = screen.getByRole("link", { name: /Talk to sales/i });
    await user.click(talkToSales);

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe("#pricing-request");
    expect(section).toHaveAttribute("data-fragment-highlight", "true");
    expect(screen.getByLabelText("Full name")).toHaveFocus();

    // Repeat click from the same hash must still scroll and refocus without corrupting the hash.
    (document.activeElement as HTMLElement | null)?.blur();
    await user.click(talkToSales);

    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(window.location.hash).toBe("#pricing-request");
    expect(screen.getByLabelText("Full name")).toHaveFocus();
  });

  it("shows and clears the selected plan banner on Request plan and uses a 4-column layout for 4-plan segments", async () => {
    const baseFirm = planCatalog.plans.find((plan) => plan.plan_code === "firm_growth")!;
    const fourFirmPlans = [
      { ...baseFirm, id: "plan-firm-starter", plan_code: "firm_starter", display_name: "Firm Starter" },
      baseFirm,
      { ...baseFirm, id: "plan-firm-scale", plan_code: "firm_scale", display_name: "Firm Scale" },
      { ...baseFirm, id: "plan-firm-ent", plan_code: "firm_enterprise", display_name: "Firm Enterprise", prices: [] },
    ];
    const catalogFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input, init) =>
      String(input).includes("/api/billing/plans")
        ? Promise.resolve(
            Response.json({
              ...planCatalog,
              plans: [
                ...planCatalog.plans.filter((plan) => !plan.plan_code.startsWith("firm_")),
                ...fourFirmPlans,
              ],
            }),
          )
        : catalogFetch(input, init),
    );

    const user = userEvent.setup();
    render(<PricingPage />);
    await screen.findByText("Solo Pro");

    const section = document.getElementById("pricing-request")!;
    section.scrollIntoView = vi.fn();

    expect(screen.getByTestId("pricing-plan-grid").className).toContain("lg:grid-cols-3");

    const soloProCard = screen.getByTestId("plan-solo_pro");
    await user.click(within(soloProCard).getByRole("button", { name: "Request plan" }));

    expect(screen.getByTestId("selected-plan-banner")).toHaveTextContent("Selected plan: Solo Pro");
    expect(screen.getByLabelText("Full name")).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByTestId("selected-plan-banner")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /law firms/i }));
    await screen.findByText("Firm Enterprise");
    expect(screen.getByTestId("pricing-plan-grid").className).toContain("xl:grid-cols-4");
  });

  it("handles FragmentAnchor section focus, same-page vs cross-page /# links, missing targets, and modifier clicks", async () => {
    const { FragmentAnchor, resolveSamePageFragmentId, scrollAndFocusFragment } = await import(
      "@/components/ui/FragmentAnchor"
    );

    window.history.replaceState({}, "", "/");
    expect(resolveSamePageFragmentId("/#features")).toBe("features");
    expect(resolveSamePageFragmentId("#pricing")).toBe("pricing");
    expect(resolveSamePageFragmentId("/pricing")).toBeNull();

    window.history.replaceState({}, "", "/pricing");
    expect(resolveSamePageFragmentId("/#features")).toBeNull();
    expect(scrollAndFocusFragment("missing-section")).toBe(false);

    const user = userEvent.setup();
    render(
      <div>
        <FragmentAnchor href="#plain-section">Jump to section</FragmentAnchor>
        <FragmentAnchor href="/#features">Home features</FragmentAnchor>
        <section id="plain-section">Plain section</section>
      </div>,
    );

    const section = document.getElementById("plain-section")!;
    const scrollSpy = vi.fn();
    section.scrollIntoView = scrollSpy;

    // Plain click focuses the section itself and sets tabindex=-1 + highlight.
    await user.click(screen.getByRole("link", { name: "Jump to section" }));
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(section).toHaveAttribute("tabindex", "-1");
    expect(section).toHaveAttribute("data-fragment-highlight", "true");
    expect(section).toHaveFocus();

    // Cross-page /# link does not intercept on /pricing.
    await user.click(screen.getByRole("link", { name: "Home features" }));
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    // Ctrl+click leaves browser default intact (does not re-scroll).
    await user.keyboard("{Control>}");
    await user.click(screen.getByRole("link", { name: "Jump to section" }));
    await user.keyboard("{/Control}");
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });
});
