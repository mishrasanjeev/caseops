import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock } = vi.hoisted(() => ({ capabilityMock: vi.fn() }));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import TenantBillingUsagePage from "@/app/app/admin/billing/usage/page";
import {
  jsonResponse,
  mockBillingFetch,
  usageReport,
} from "@/test/billing-fixtures";

function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    client,
    ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
  };
}

describe("TenantBillingUsagePage", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;
  let originalCreateObjectURL: typeof URL.createObjectURL;
  let originalRevokeObjectURL: typeof URL.revokeObjectURL;

  beforeEach(() => {
    capabilityMock.mockReturnValue(true);
    fetchMock.mockReset();
    mockBillingFetch(fetchMock);
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:usage");
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it("renders tenant-visible usage and exports the spend report", async () => {
    const user = userEvent.setup();
    renderWithQuery(<TenantBillingUsagePage />);

    expect(await screen.findByText("Matter recommendation")).toBeInTheDocument();
    expect(screen.getByText("Owner One")).toBeInTheDocument();
    const providerTable = screen.getByTestId("provider-spend-by-account");
    expect(within(providerTable).getByText("eCourtsIndia")).toBeInTheDocument();
    expect(within(providerTable).getByText("Indian Kanoon")).toBeInTheDocument();
    expect(within(providerTable).getByRole("columnheader", { name: "Estimated Provider Spend" })).toBeVisible();
    expect(within(providerTable).getByRole("columnheader", { name: "Budget Reserved" })).toBeVisible();
    expect(within(providerTable).getAllByText("₹25")).toHaveLength(2);
    expect(within(providerTable).getByText("Shared account")).toBeInTheDocument();
    expect(within(providerTable).getAllByText("Unlimited")).toHaveLength(2);
    expect(screen.queryByText(/gross profit/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/provider cost/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /export spend/i }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input, init]) => {
          const url = String(input);
          return (
            url.includes("/api/billing/reports/spend/export") &&
            init?.credentials === "include"
          );
        }),
      ).toBe(true),
    );
  });

  it("announces a layout-preserving loader before usage breakdowns resolve", () => {
    fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));

    renderWithQuery(<TenantBillingUsagePage />);

    const loading = screen.getByTestId("billing-usage-loading");
    expect(loading).toHaveAttribute("role", "status");
    expect(loading).toHaveAttribute("aria-live", "polite");
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(within(loading).getByText("Loading usage and spend report.")).toHaveClass(
      "sr-only",
    );
    expect(loading.querySelectorAll(".animate-pulse")).toHaveLength(7);
    expect(screen.queryByText("No usage in this period.")).not.toBeInTheDocument();
  });

  it("keeps unconfirmed request holds separate from estimated spend and remaining budget", async () => {
    const delegate = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input), "http://localhost").pathname === "/api/billing/reports/spend") {
        return Promise.resolve(jsonResponse({
          ...usageReport,
          by_provider: usageReport.by_provider.map(row => ({
            ...row,
            spent_minor: row.provider_key === "ecourtsindia" ? 15 : row.spent_minor,
            budget_spent_minor: row.provider_key === "ecourtsindia" ? 15 : row.budget_spent_minor,
            reserved_minor: row.provider_key === "ecourtsindia" ? 7 : 0,
            remaining_minor: row.provider_key === "ecourtsindia" ? 99978 : null,
          })),
        }));
      }
      return delegate(input, init);
    });
    renderWithQuery(<TenantBillingUsagePage />);
    const table = await screen.findByTestId("provider-spend-by-account");
    const row = within(table).getByRole("row", { name: /eCourtsIndia/ });
    expect(within(row).getByText("₹0.07")).toHaveAttribute(
      "title", "Pending provider confirmation, including interrupted requests",
    );
    expect(within(row).getAllByText("₹0.15")).toHaveLength(2);
    expect(within(row).getByText("₹999.78")).toBeVisible();
  });

  it("keeps a resolved empty fallback hidden while the spend report is initially pending", async () => {
    const emptyUsageReport = {
      ...usageReport,
      by_feature: [],
      by_user: [],
      by_matter: [],
      by_tracked_case: [],
      daily: [],
      blocked_events: [],
    };
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/billing/reports/spend")) {
        return new Promise<Response>(() => undefined);
      }
      if (url.includes("/api/billing/usage")) {
        return Promise.resolve(jsonResponse(emptyUsageReport));
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const { client } = renderWithQuery(<TenantBillingUsagePage />);

    await waitFor(() =>
      expect(client.getQueryState(["billing", "usage"])?.status).toBe("success"),
    );
    expect(client.getQueryState(["billing", "spend-report"])?.status).toBe(
      "pending",
    );
    expect(screen.getByTestId("billing-usage-loading")).toBeInTheDocument();
    expect(screen.queryByText("No usage in this period.")).not.toBeInTheDocument();
    expect(screen.queryByText("No active quota warnings.")).not.toBeInTheDocument();
  });

  it("BUG-090 gives each usage section an independent bounded hidden-scrollbar container with all rows intact", async () => {
    const manyRows = Array.from({ length: 12 }, (_, idx) => ({
      key: `k-${idx}`,
      label: `Usage item ${idx + 1}`,
      quantity: idx + 1,
      credits: (idx + 1) * 2,
    }));
    const delegate = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input), "http://localhost").pathname === "/api/billing/reports/spend") {
        return Promise.resolve(jsonResponse({
          ...usageReport,
          by_feature: manyRows,
          by_user: manyRows,
          by_matter: manyRows,
          by_tracked_case: manyRows,
          daily: manyRows,
          blocked_events: manyRows,
        }));
      }
      return delegate(input, init);
    });

    renderWithQuery(<TenantBillingUsagePage />);
    await screen.findByTestId("provider-spend-by-account");

    const sectionTestIds = [
      "usage-section-scroll-paid-legal-data-providers",
      "usage-section-scroll-by-feature",
      "usage-section-scroll-by-user",
      "usage-section-scroll-by-matter",
      "usage-section-scroll-by-tracked-case",
      "usage-section-scroll-daily",
      "usage-section-scroll-blocked-events",
    ];
    for (const testId of sectionTestIds) {
      const container = screen.getByTestId(testId);
      expect(container).toHaveClass("max-h-[21rem]", "overflow-y-auto", "overscroll-contain", "scrollbar-none");
      const thead = container.querySelector("thead");
      expect(thead).toHaveClass("sticky", "top-0");
    }

    // All 12 rows remain in the DOM (no silent .slice(0, 7) cap)
    const featureSection = screen.getByTestId("usage-section-scroll-by-feature");
    expect(within(featureSection).getByText("Usage item 1")).toBeInTheDocument();
    expect(within(featureSection).getByText("Usage item 12")).toBeInTheDocument();
  });

  it("does not show exhausted warning for unlimited AI credits and guards Export spend with workspace:admin", async () => {
    capabilityMock.mockReturnValue(false);
    const delegate = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/billing/reports/spend") || url.includes("/api/billing/usage")) {
        return Promise.resolve(
          jsonResponse({
            ...usageReport,
            snapshot: {
              ...usageReport.snapshot,
              ai_credits_included: null,
              ai_credits_used: 50,
            },
          }),
        );
      }
      return delegate(input, init);
    });

    renderWithQuery(<TenantBillingUsagePage />);

    expect(await screen.findByText("No active quota warnings.")).toBeInTheDocument();
    expect(screen.queryByText(/Included credits are exhausted/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /export spend/i })).toBeDisabled();
  });

  it("prompts for MFA step-up on 403 Export spend and retries automatically after verification", async () => {
    const user = userEvent.setup();
    const delegate = fetchMock.getMockImplementation()!;
    let exportAttempts = 0;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/billing/reports/spend/export")) {
        exportAttempts += 1;
        if (exportAttempts === 1) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                detail: "Complete MFA step-up to continue. Purpose: billing_export.",
                type: "mfa_step_up_required",
              }),
              { status: 403, headers: { "content-type": "application/problem+json" } },
            ),
          );
        }
      }
      return delegate(input, init);
    });

    renderWithQuery(<TenantBillingUsagePage />);
    await screen.findByText("Matter recommendation");

    await user.click(screen.getByRole("button", { name: /export spend/i }));
    await screen.findByTestId("billing-step-up-modal");

    await user.type(screen.getByTestId("billing-step-up-code-input"), "123456");
    await user.click(screen.getByTestId("billing-step-up-submit"));

    await waitFor(() => expect(exportAttempts).toBe(2));
  });
});
