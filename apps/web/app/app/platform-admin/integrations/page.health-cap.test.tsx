import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));

import PlatformIntegrationsPage from "@/app/app/platform-admin/integrations/page";
import {
  jsonResponse,
  mockBillingFetch,
  platformIntegrationHealth,
} from "@/test/billing-fixtures";

// Cap (50) + 5: cross-tenant health listed 50 records and hid the rest silently.
const HEALTH = Array.from({ length: 55 }, (_, index) => ({
  ...platformIntegrationHealth.health[0],
  id: `health-${index + 1}`,
  company_id: `tenant-${String(index + 1).padStart(2, "0")}`,
}));

describe("PlatformIntegrationsPage tenant health", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    mockBillingFetch(fetchMock);
    const fixtures = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/api/platform-admin/integrations/health")) {
        return jsonResponse({ ...platformIntegrationHealth, health: HEALTH });
      }
      return fixtures(input, init);
    });
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("states the health record count and reaches every tenant record", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PlatformIntegrationsPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("tenant-01")).toBeInTheDocument();
    const cap = screen.getByTestId("platform-connector-health-cap");
    expect(within(cap).getByTestId("platform-connector-health-cap-count")).toHaveTextContent(
      "Showing 50 of 55 health records.",
    );
    expect(screen.queryByText("tenant-51")).not.toBeInTheDocument();

    fireEvent.click(within(cap).getByRole("button", { name: "Show all 55" }));

    for (const row of HEALTH) expect(screen.getByText(row.company_id)).toBeInTheDocument();
  });
});
