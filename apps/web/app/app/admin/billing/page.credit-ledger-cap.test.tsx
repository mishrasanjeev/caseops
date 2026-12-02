import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: () => true,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import TenantBillingPage from "@/app/app/admin/billing/page";
import { creditLedger, jsonResponse, mockBillingFetch } from "@/test/billing-fixtures";

// Cap (8) + 5: the page used to render only the first 8 entries and say nothing.
const LEDGER_ROWS = Array.from({ length: 13 }, (_, index) => ({
  ...creditLedger.rows[0],
  id: `ledger-${index + 1}`,
  credit_bucket: `ledger-bucket-${String(index + 1).padStart(2, "0")}`,
}));

describe("TenantBillingPage credit ledger", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    mockBillingFetch(fetchMock);
    const fixtures = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/billing/credit-ledger") && !url.includes("/export")) {
        return jsonResponse({ rows: LEDGER_ROWS });
      }
      return fixtures(input, init);
    });
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("states the entry count and reaches every entry the API returned", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TenantBillingPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("ledger-bucket-01")).toBeInTheDocument();
    expect(screen.getByTestId("credit-ledger-cap-count")).toHaveTextContent(
      "Showing 8 of 13 entries.",
    );
    expect(screen.queryByText("ledger-bucket-09")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show all 13" }));

    for (const row of LEDGER_ROWS) {
      expect(screen.getByText(row.credit_bucket)).toBeInTheDocument();
    }
    expect(screen.getByTestId("credit-ledger-cap-count")).toHaveTextContent(
      "Showing 13 of 13 entries.",
    );
  });
});
