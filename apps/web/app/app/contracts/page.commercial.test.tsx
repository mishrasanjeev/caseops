/**
 * Uday 29 Nov 2026: the Value and Status columns render what the detail page
 * now writes. A stored currency that Intl cannot format (written before the
 * server required a 3-letter code) used to throw and blank the whole list.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { listContractsMock } = vi.hoisted(() => ({ listContractsMock: vi.fn() }));
vi.mock("@/lib/api/endpoints", () => ({ listContracts: listContractsMock }));
vi.mock("@/lib/capabilities", () => ({ useCapability: () => false }));
vi.mock("@/components/app/NewContractDialog", () => ({ NewContractDialog: () => null }));

import ContractsPage from "@/app/app/contracts/page";

const row = (overrides: Record<string, unknown>) => ({
  id: "k", contract_code: "K", title: "Synthetic agreement", counterparty_name: null, contract_type: "Agreement",
  effective_on: null, expires_on: null, total_value_minor: null, currency: "INR", status: "draft", ...overrides,
});

describe("contracts list commercial columns", () => {
  it("renders edited value, currency and status, and a legacy currency without crashing", async () => {
    listContractsMock.mockResolvedValue({
      contracts: [
        row({ id: "k1", contract_code: "K-1", total_value_minor: 1_200_000_000, currency: "USD", status: "executed" }),
        row({ id: "k2", contract_code: "K-2", total_value_minor: 25_000_050, currency: "RUPEES", status: "negotiation" }),
      ],
      next_cursor: null,
      total_count: 2,
    });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ContractsPage />
    </QueryClientProvider>);
    expect(await screen.findByText("K-1")).toBeInTheDocument();
    expect(screen.getByText(/^(US)?\$1,20,00,000$/)).toBeInTheDocument();
    expect(screen.getByText("Executed")).toBeInTheDocument();
    expect(screen.getByText("RUPEES 2,50,000.50")).toBeInTheDocument();
    expect(screen.getByText("Negotiation")).toBeInTheDocument();
  });
});
