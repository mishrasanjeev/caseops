import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import PaidProductionReadinessPage from "@/app/app/platform-admin/paid-production/page";
import { jsonResponse, mockBillingFetch } from "@/test/billing-fixtures";

// Cap (8) + 5: reconciliation exceptions listed eight rows and hid the rest.
const EXCEPTIONS = Array.from({ length: 13 }, (_, index) => ({
  id: `exception-${index + 1}`,
  exception_type: "settlement_mismatch",
  severity: "high",
  status: "open",
  provider_order_id: `order-ref-${String(index + 1).padStart(2, "0")}`,
}));

describe("PaidProductionReadinessPage reconciliation exceptions", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    mockBillingFetch(fetchMock);
    const fixtures = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/api/platform-admin/finance/reconciliation-exceptions")) {
        return jsonResponse({ rows: EXCEPTIONS });
      }
      return fixtures(input, init);
    });
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("states the exception count and reaches every exception row", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PaidProductionReadinessPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("order-ref-01")).toBeInTheDocument();
    const cap = screen.getByTestId("finance-exceptions-cap");
    expect(within(cap).getByTestId("finance-exceptions-cap-count")).toHaveTextContent(
      "Showing 8 of 13 exceptions.",
    );
    expect(screen.queryByText("order-ref-09")).not.toBeInTheDocument();

    fireEvent.click(within(cap).getByRole("button", { name: "Show all 13" }));

    for (const row of EXCEPTIONS) expect(screen.getByText(row.provider_order_id)).toBeInTheDocument();
  });
});
