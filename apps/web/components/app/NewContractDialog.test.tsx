import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createMock, uploadMock, toastSuccess, toastError, routerPush } = vi.hoisted(() => ({
  createMock: vi.fn(),
  uploadMock: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  routerPush: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  CONTRACT_TYPE_OPTIONS: [
    { value: "agreement", label: "Agreement" },
    { value: "master_services_agreement", label: "Master services agreement" },
    { value: "other", label: "Other" },
  ],
  createContract: createMock,
}));

vi.mock("@/lib/api/endpoints-contracts", () => ({
  uploadContractAttachment: uploadMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, replace: vi.fn(), refresh: vi.fn() }),
}));

import { NewContractDialog } from "@/components/app/NewContractDialog";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

// AQ-002 (2026-04-25): the success path types ~30+ characters with
// userEvent then awaits async chains. Bare run is well under 5 s;
// v8-coverage instrumentation pushes it past the default 5000ms
// timeout intermittently. 15 s leaves headroom without hiding flakes.
describe("NewContractDialog", { timeout: 15_000 }, () => {
  beforeEach(() => {
    createMock.mockReset();
    uploadMock.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
    routerPush.mockReset();
  });

  it("uppercases the contract code and pushes to the detail page on success", async () => {
    const user = userEvent.setup();
    createMock.mockResolvedValue({ id: "c-123" });

    render(withClient(<NewContractDialog />));
    await user.click(screen.getByTestId("new-contract-trigger"));
    await user.type(screen.getByLabelText(/Title/i), "MSA with Acme India");
    await user.clear(screen.getByLabelText(/Code/i));
    await user.type(screen.getByLabelText(/Code/i), "c-acme-001");
    await user.type(screen.getByLabelText(/Counterparty/i), "Acme India Pvt Ltd");
    await user.click(screen.getByTestId("new-contract-submit"));

    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    const call = createMock.mock.calls[0][0];
    expect(call.contractCode).toBe("C-ACME-001");
    expect(call.title).toBe("MSA with Acme India");
    expect(call.contractTypeKey).toBe("master_services_agreement");
    expect(call.counterpartyName).toBe("Acme India Pvt Ltd");
    expect(uploadMock).not.toHaveBeenCalled();
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/app/contracts/c-123"));
  });

  it("uploads an optional contract document after creation, and still closes/navigates with an error toast if upload fails", async () => {
    const user = userEvent.setup();
    createMock.mockResolvedValueOnce({ id: "c-file-ok" }).mockResolvedValueOnce({ id: "c-file-fail" });
    uploadMock.mockResolvedValueOnce({ id: "att-1" }).mockRejectedValueOnce(new Error("Virus scan unavailable"));

    render(withClient(<NewContractDialog />));
    await user.click(screen.getByTestId("new-contract-trigger"));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Supply Agreement" } });
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "SUP-01" } });
    const pdf = new File(["%PDF-1.4"], "supply.pdf", { type: "application/pdf" });
    await user.upload(screen.getByTestId("new-contract-file"), pdf);
    await user.click(screen.getByTestId("new-contract-submit"));

    await waitFor(() =>
      expect(uploadMock).toHaveBeenCalledWith({ contractId: "c-file-ok", file: pdf }),
    );
    expect(toastSuccess).toHaveBeenCalledWith("Contract created");
    expect(routerPush).toHaveBeenCalledWith("/app/contracts/c-file-ok");

    // Second creation: upload fails after create succeeds -> still closes & navigates without double-creating.
    await user.click(screen.getByTestId("new-contract-trigger"));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Retry Agreement" } });
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "SUP-02" } });
    await user.upload(screen.getByTestId("new-contract-file"), pdf);
    await user.click(screen.getByTestId("new-contract-submit"));

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/app/contracts/c-file-fail"));
    expect(toastError).toHaveBeenCalledWith(
      expect.stringContaining("Contract created, but document upload failed"),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps optional contract details collapsed under More details and auto-opens on detail validation error", async () => {
    const user = userEvent.setup();
    render(withClient(<NewContractDialog />));
    await user.click(screen.getByTestId("new-contract-trigger"));

    const toggle = screen.getByTestId("new-contract-more-details");
    const details = screen.getByTestId("new-contract-details");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(details).toHaveAttribute("hidden");

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Valid Title" } });
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "VAL-01" } });
    fireEvent.change(screen.getByLabelText("Jurisdiction"), { target: { value: "12345" } });
    await user.click(screen.getByTestId("new-contract-submit"));

    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "true"));
    expect(details).not.toHaveAttribute("hidden");
    expect(screen.getByText(/Jurisdiction must contain letters/i)).toBeInTheDocument();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("rejects a bad contract code and does not call the API", async () => {
    const user = userEvent.setup();
    render(withClient(<NewContractDialog />));
    await user.click(screen.getByTestId("new-contract-trigger"));
    await user.type(screen.getByLabelText(/Title/i), "Title here");
    await user.clear(screen.getByLabelText(/Code/i));
    await user.type(screen.getByLabelText(/Code/i), "NOT OK WITH SPACES!");
    await user.click(screen.getByTestId("new-contract-submit"));

    expect(
      await screen.findByText(/Letters, digits, hyphen/i),
    ).toBeInTheDocument();
    expect(createMock).not.toHaveBeenCalled();
  });
});
