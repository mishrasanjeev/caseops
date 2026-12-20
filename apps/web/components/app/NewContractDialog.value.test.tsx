/**
 * Uday 29 Nov 2026: the New contract dialog records value and currency (the
 * create half of the create/edit parity) with the server's bounds.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createMock } = vi.hoisted(() => ({ createMock: vi.fn() }));
vi.mock("@/lib/api/endpoints", () => ({
  CONTRACT_TYPE_OPTIONS: [
    { value: "agreement", label: "Agreement" },
    { value: "master_services_agreement", label: "Master services agreement" },
    { value: "other", label: "Other" },
  ],
  createContract: createMock,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

import { NewContractDialog } from "@/components/app/NewContractDialog";

async function open() {
  const user = userEvent.setup();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
    <NewContractDialog />
  </QueryClientProvider>);
  await user.click(screen.getByTestId("new-contract-trigger"));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Synthetic supply agreement" } });
  fireEvent.change(screen.getByLabelText("Code"), { target: { value: "syn-001" } });
  return user;
}

describe("NewContractDialog value and currency", { timeout: 15_000 }, () => {
  beforeEach(() => createMock.mockReset());

  it("sends the typed value in minor units with the default INR currency", async () => {
    createMock.mockResolvedValue({ id: "c-1" });
    const user = await open();
    await user.click(screen.getByTestId("new-contract-more-details"));
    fireEvent.change(screen.getByLabelText("Contract value (optional)"), { target: { value: "2,50,000.50" } });
    await user.click(screen.getByTestId("new-contract-submit"));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    expect(createMock.mock.calls[0][0]).toMatchObject({ currency: "INR", totalValueMinor: 25_000_050 });
  });

  it("sends a null value when left blank", async () => {
    createMock.mockResolvedValue({ id: "c-2" });
    const user = await open();
    await user.click(screen.getByTestId("new-contract-submit"));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    expect(createMock.mock.calls[0][0]).toMatchObject({ currency: "INR", totalValueMinor: null });
  });

  it("sends a Rs 5,000 crore contract value exactly", async () => {
    createMock.mockResolvedValue({ id: "c-3" });
    const user = await open();
    await user.click(screen.getByTestId("new-contract-more-details"));
    fireEvent.change(screen.getByLabelText("Contract value (optional)"), { target: { value: "50,00,00,00,000" } });
    await user.click(screen.getByTestId("new-contract-submit"));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    expect(createMock.mock.calls[0][0]).toMatchObject({ currency: "INR", totalValueMinor: 5_000_000_000_000 });
  });

  it("refuses a value above the server bound without calling the API", async () => {
    const user = await open();
    await user.click(screen.getByTestId("new-contract-more-details"));
    fireEvent.change(screen.getByLabelText("Contract value (optional)"), { target: { value: "90071992547409.92" } });
    await user.click(screen.getByTestId("new-contract-submit"));
    expect(await screen.findByText("That contract value is larger than CaseOps can store.")).toBeInTheDocument();
    expect(createMock).not.toHaveBeenCalled();
  });
});
