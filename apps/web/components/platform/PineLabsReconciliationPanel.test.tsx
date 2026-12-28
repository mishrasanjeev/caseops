import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchPlatformSellerProfileMock,
  resolvePlatformReconciliationExceptionMock,
  sendPlatformManualInvoicePaymentLinkMock,
  triggerPlatformPineLabsReconciliationMock,
  updatePlatformSellerProfileMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  fetchPlatformSellerProfileMock: vi.fn(),
  resolvePlatformReconciliationExceptionMock: vi.fn(),
  sendPlatformManualInvoicePaymentLinkMock: vi.fn(),
  triggerPlatformPineLabsReconciliationMock: vi.fn(),
  updatePlatformSellerProfileMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchPlatformSellerProfile: fetchPlatformSellerProfileMock,
  resolvePlatformReconciliationException: resolvePlatformReconciliationExceptionMock,
  sendPlatformManualInvoicePaymentLink: sendPlatformManualInvoicePaymentLinkMock,
  triggerPlatformPineLabsReconciliation: triggerPlatformPineLabsReconciliationMock,
  updatePlatformSellerProfile: updatePlatformSellerProfileMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: toastErrorMock },
}));

import { PineLabsReconciliationPanel } from "./PineLabsReconciliationPanel";

function withClient(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

const sellerProfile = {
  id: "seller-1",
  legal_name: "Orchestrum Technologies LLP",
  trade_name: "CaseOps",
  gstin: "09AANCM5923C1ZD",
  pan: "AANCM5923C",
  state_name: "Uttar Pradesh",
  state_code: "09",
  sac_code: "998314",
  registered_address: "Noida, Uttar Pradesh, India",
  billing_email: "billing@caseops.ai",
};

describe("PineLabsReconciliationPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchPlatformSellerProfileMock.mockResolvedValue(sellerProfile);
    triggerPlatformPineLabsReconciliationMock.mockResolvedValue({
      ran_at: "2026-12-27T12:00:00Z",
      pending_orders: { settled: 2, checked: 3 },
      settlements: { batches_fetched: 1, matched: 2 },
      mandates_and_invoices: { synced: 1 },
    });
    sendPlatformManualInvoicePaymentLinkMock.mockResolvedValue({
      invoice_id: "inv-99",
      invoice_number: "CASEOPS/26-27/0099",
      payment_link_url: "https://pay.pluralonline.com/l/99",
      amount_due_minor: 118000,
      provider_disabled: false,
      emailed: true,
    });
    resolvePlatformReconciliationExceptionMock.mockResolvedValue({ status: "resolved" });
    updatePlatformSellerProfileMock.mockResolvedValue(sellerProfile);
  });

  it("runs Pine Labs reconciliation, sends payment links, resolves exceptions, and updates Seller GST Entity", async () => {
    const user = userEvent.setup();
    render(
      withClient(
        <PineLabsReconciliationPanel
          exceptions={[
            { id: "exc-11112222", status: "open", exception_type: "amount_mismatch" },
            { id: "exc-closed", status: "resolved", exception_type: "duplicate_payment" },
          ]}
        />,
      ),
    );

    expect(await screen.findByLabelText("Legal name")).toHaveValue("Orchestrum Technologies LLP");
    expect(screen.getByText(/Amount mismatch · exc-1111/i)).toBeInTheDocument();
    expect(screen.queryByText(/Duplicate payment/i)).not.toBeInTheDocument();

    // Run Pine Labs reconcile
    await user.click(screen.getByRole("button", { name: /Run Pine Labs Reconcile/i }));
    await waitFor(() =>
      expect(triggerPlatformPineLabsReconciliationMock).toHaveBeenCalledWith({ days_back: 7 }),
    );
    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Pine Labs reconciliation complete (settled=2, batches=1).",
    );

    // Send pending invoice payment link
    await user.type(screen.getByLabelText("Pending Invoice ID"), "inv-99");
    await user.click(screen.getByRole("button", { name: /Send Payment Link/i }));
    await waitFor(() =>
      expect(sendPlatformManualInvoicePaymentLinkMock).toHaveBeenCalledWith("inv-99", {
        sendEmail: true,
      }),
    );
    expect(toastSuccessMock).toHaveBeenCalledWith("Payment link ready for CASEOPS/26-27/0099.");

    // Edit exception resolution note and resolve open exception
    const noteInput = screen.getByLabelText("Exception resolution note");
    await user.clear(noteInput);
    await user.type(noteInput, "Matched UTR batch #42");
    await user.click(screen.getByRole("button", { name: /^Resolve$/i }));
    await waitFor(() =>
      expect(resolvePlatformReconciliationExceptionMock).toHaveBeenCalledWith("exc-11112222", {
        resolution_status: "resolved",
        resolution_notes: "Matched UTR batch #42",
      }),
    );
    expect(toastSuccessMock).toHaveBeenCalledWith("Reconciliation exception resolved.");

    // Edit all seller GST entity fields and save
    const legalInput = screen.getByLabelText("Legal name");
    await user.clear(legalInput);
    await user.type(legalInput, "Orchestrum Technologies LLP HQ");

    const gstinInput = screen.getByLabelText("GSTIN");
    await user.clear(gstinInput);
    await user.type(gstinInput, "09aancm5923c1zd");

    const panInput = screen.getByLabelText("PAN");
    await user.clear(panInput);
    await user.type(panInput, "aancm5923c");

    const sacInput = screen.getByLabelText("SAC Code");
    await user.clear(sacInput);
    await user.type(sacInput, "998314");

    const stateInput = screen.getByLabelText("State");
    await user.clear(stateInput);
    await user.type(stateInput, "Uttar Pradesh");

    const emailInput = screen.getByLabelText("Billing email");
    await user.clear(emailInput);
    await user.type(emailInput, "tax@caseops.ai");

    const addressInput = screen.getByLabelText("Registered address");
    await user.clear(addressInput);
    await user.type(addressInput, "Sector 62, Noida, UP");

    await user.click(screen.getByRole("button", { name: /Save Seller Entity/i }));
    await waitFor(() =>
      expect(updatePlatformSellerProfileMock).toHaveBeenCalledWith(
        expect.objectContaining({
          legal_name: "Orchestrum Technologies LLP HQ",
          gstin: "09AANCM5923C1ZD",
          pan: "AANCM5923C",
          sac_code: "998314",
          state_name: "Uttar Pradesh",
          billing_email: "tax@caseops.ai",
          registered_address: "Sector 62, Noida, UP",
        }),
      ),
    );
    expect(toastSuccessMock).toHaveBeenCalledWith("Seller GST profile updated in database.");
  });

  it("handles mutation errors across reconcile, send link, resolve exception, and seller update", async () => {
    const user = userEvent.setup();
    triggerPlatformPineLabsReconciliationMock.mockRejectedValueOnce(new Error("Reconcile boom"));
    sendPlatformManualInvoicePaymentLinkMock.mockRejectedValueOnce(new Error("Link boom"));
    resolvePlatformReconciliationExceptionMock.mockRejectedValueOnce(new Error("Resolve boom"));
    updatePlatformSellerProfileMock.mockRejectedValueOnce(new Error("Seller boom"));

    render(
      withClient(
        <PineLabsReconciliationPanel
          exceptions={[{ id: "exc-err-1", status: "open", exception_type: "settlement_gap" }]}
        />,
      ),
    );

    await screen.findByLabelText("Legal name");

    await user.click(screen.getByRole("button", { name: /Run Pine Labs Reconcile/i }));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(1));

    await user.type(screen.getByLabelText("Pending Invoice ID"), "inv-err");
    await user.click(screen.getByRole("button", { name: /Send Payment Link/i }));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(2));

    await user.click(screen.getByRole("button", { name: /^Resolve$/i }));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(3));

    await user.click(screen.getByRole("button", { name: /Save Seller Entity/i }));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(4));
  });
});
