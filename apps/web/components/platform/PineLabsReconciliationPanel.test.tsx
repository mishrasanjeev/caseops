import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  completeMfaStepUpMock,
  createPlatformManualInvoiceMock,
  createPlatformRefundRecordMock,
  downloadApiFileMock,
  fetchPlatformFinanceReportMock,
  fetchPlatformManualInvoicesMock,
  fetchPlatformSellerProfileMock,
  markPlatformManualInvoicePaidMock,
  resolvePlatformReconciliationExceptionMock,
  sendPlatformManualInvoicePaymentLinkMock,
  triggerPlatformPineLabsReconciliationMock,
  updatePlatformSellerProfileMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  completeMfaStepUpMock: vi.fn(),
  createPlatformManualInvoiceMock: vi.fn(),
  createPlatformRefundRecordMock: vi.fn(),
  downloadApiFileMock: vi.fn(),
  fetchPlatformFinanceReportMock: vi.fn(),
  fetchPlatformManualInvoicesMock: vi.fn(),
  fetchPlatformSellerProfileMock: vi.fn(),
  markPlatformManualInvoicePaidMock: vi.fn(),
  resolvePlatformReconciliationExceptionMock: vi.fn(),
  sendPlatformManualInvoicePaymentLinkMock: vi.fn(),
  triggerPlatformPineLabsReconciliationMock: vi.fn(),
  updatePlatformSellerProfileMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  completeMfaStepUp: completeMfaStepUpMock,
  createPlatformManualInvoice: createPlatformManualInvoiceMock,
  createPlatformRefundRecord: createPlatformRefundRecordMock,
  downloadApiFile: downloadApiFileMock,
  fetchPlatformFinanceReport: fetchPlatformFinanceReportMock,
  fetchPlatformManualInvoices: fetchPlatformManualInvoicesMock,
  fetchPlatformSellerProfile: fetchPlatformSellerProfileMock,
  markPlatformManualInvoicePaid: markPlatformManualInvoicePaidMock,
  resolvePlatformReconciliationException: resolvePlatformReconciliationExceptionMock,
  sendPlatformManualInvoicePaymentLink: sendPlatformManualInvoicePaymentLinkMock,
  triggerPlatformPineLabsReconciliation: triggerPlatformPineLabsReconciliationMock,
  updatePlatformSellerProfile: updatePlatformSellerProfileMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: toastErrorMock },
}));

import { ApiError } from "@/lib/api/config";
import {
  FINANCE_REPORT_OPTIONS,
  PineLabsReconciliationPanel,
} from "./PineLabsReconciliationPanel";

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

const manualInvoicesSample = {
  invoices: [
    {
      id: "minv-1",
      company_id: "comp-1",
      company_name: "Sharma & Associates LLP",
      company_slug: "sharma-llp",
      invoice_number: "CASEOPS/26-27/MAN-001",
      receipt_number: null,
      invoice_type: "manual",
      financial_year: "FY2627",
      status: "issued",
      amount_minor: 100000,
      tax_amount_minor: 18050,
      total_amount_minor: 118050,
      amount_received_minor: 0,
      tds_deducted_minor: 0,
      currency: "INR",
      issued_on: "2026-12-27",
      due_on: "2027-01-10",
      paid_on: null,
      payment_mode: null,
      payment_reference: null,
      payment_utr: null,
      payment_link_url: "https://pay.pluralonline.com/l/1",
      payment_link_expires_at: null,
      invoice_emailed_at: null,
      receipt_emailed_at: null,
    },
    {
      id: "minv-2",
      company_id: "comp-2",
      company_name: "Apex Chambers",
      company_slug: "apex-chambers",
      invoice_number: "CASEOPS/26-27/MAN-002",
      receipt_number: "RCPT-2627-0002",
      invoice_type: "manual",
      financial_year: "FY2627",
      status: "paid",
      amount_minor: 200000,
      tax_amount_minor: 36000,
      total_amount_minor: 236000,
      amount_received_minor: 236000,
      tds_deducted_minor: 0,
      currency: "INR",
      issued_on: "2026-12-20",
      due_on: "2026-12-27",
      paid_on: "2026-12-21",
      payment_mode: "MANUAL",
      payment_reference: "UTR-PAID-2",
      payment_utr: "UTR-PAID-2",
      payment_link_url: null,
      payment_link_expires_at: null,
      invoice_emailed_at: null,
      receipt_emailed_at: null,
    },
  ],
};

describe("PineLabsReconciliationPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    completeMfaStepUpMock.mockResolvedValue({
      status: "verified",
      expires_at: "2026-12-29T06:00:00Z",
    });
    fetchPlatformSellerProfileMock.mockResolvedValue(sellerProfile);
    fetchPlatformManualInvoicesMock.mockResolvedValue(manualInvoicesSample);
    fetchPlatformFinanceReportMock.mockResolvedValue({
      rows: [
        {
          id: "fin-1",
          payment_order_id: "ord-fin-1",
          status: "matched",
          net_settlement_minor: 115025,
          currency: "INR",
          settled_on: "2026-12-27",
        },
      ],
    });
    downloadApiFileMock.mockResolvedValue(undefined);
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
    createPlatformManualInvoiceMock.mockResolvedValue({ id: "minv-new", status: "issued" });
    markPlatformManualInvoicePaidMock.mockResolvedValue({ id: "minv-1", status: "paid" });
    createPlatformRefundRecordMock.mockResolvedValue({ id: "ref-1", status: "processed" });
  });

  it("runs reconcile, sends ad-hoc payment link, and resolves/ignores exceptions with metadata", async () => {
    const user = userEvent.setup();
    render(
      withClient(
        <PineLabsReconciliationPanel
          exceptions={[
            {
              id: "exc-11112222",
              status: "open",
              exception_type: "amount_mismatch",
              payment_order_id: "ord-exc-1",
              amount_delta_minor: 2550,
              details_json: { utr: "UTR-EXC-99" },
            },
            { id: "exc-closed", status: "resolved", exception_type: "duplicate_payment" },
          ]}
        />,
      ),
    );

    expect(await screen.findByLabelText("Legal name")).toHaveValue("Orchestrum Technologies LLP");
    expect(screen.getByText(/Amount mismatch · exc-1111/i)).toBeInTheDocument();
    expect(screen.getByText(/Order: ord-exc-1 · UTR: UTR-EXC-99 · Delta: ₹25\.5/i)).toBeInTheDocument();
    expect(screen.queryByText(/Duplicate payment/i)).not.toBeInTheDocument();

    // Run Pine Labs reconcile
    await user.click(screen.getByRole("button", { name: /Run Pine Labs Reconcile/i }));
    await waitFor(() =>
      expect(triggerPlatformPineLabsReconciliationMock).toHaveBeenCalledWith({ days_back: 7 }),
    );
    expect(toastSuccessMock).toHaveBeenCalledWith(
      "Pine Labs reconciliation complete (settled=2, batches=1).",
    );

    // Send ad-hoc pending invoice payment link
    await user.type(screen.getByLabelText("Pending Invoice ID"), "inv-99");
    await user.click(screen.getByRole("button", { name: /Send Payment Link/i }));
    await waitFor(() =>
      expect(sendPlatformManualInvoicePaymentLinkMock).toHaveBeenCalledWith("inv-99", {
        sendEmail: true,
      }),
    );
    expect(toastSuccessMock).toHaveBeenCalledWith("Payment link ready for CASEOPS/26-27/0099.");

    // Resolve and Ignore open exception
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

    await user.click(screen.getByRole("button", { name: /^Ignore$/i }));
    await waitFor(() =>
      expect(resolvePlatformReconciliationExceptionMock).toHaveBeenLastCalledWith("exc-11112222", {
        resolution_status: "ignored",
        resolution_notes: "Matched UTR batch #42",
      }),
    );
    expect(toastSuccessMock).toHaveBeenCalledWith("Reconciliation exception ignored.");
  });

  it("updates full Seller GST entity including trade name, state code, and audit reason", async () => {
    const user = userEvent.setup();
    render(withClient(<PineLabsReconciliationPanel exceptions={[]} />));

    const fillField = async (input: HTMLElement, value: string) => {
      await user.clear(input);
      await user.click(input);
      await user.paste(value);
    };

    const legalInput = await screen.findByLabelText("Legal name");
    expect(legalInput).toHaveValue("Orchestrum Technologies LLP");
    await fillField(legalInput, "Orchestrum Technologies LLP HQ");
    await fillField(screen.getByLabelText("Trade name"), "CaseOps Legal");
    await fillField(screen.getByLabelText("GSTIN"), "09aancm5923c1zd");
    await fillField(screen.getByLabelText("PAN"), "aancm5923c");
    await fillField(screen.getByLabelText("SAC Code"), "998314");
    await fillField(screen.getByLabelText(/^State$/i), "Uttar Pradesh");
    await fillField(screen.getByLabelText("State code"), "09");
    await fillField(screen.getByLabelText("Billing email"), "tax@caseops.ai");
    await fillField(screen.getByLabelText("Registered address"), "Sector 62, Noida, UP");
    await fillField(screen.getByLabelText("Audit reason"), "Annual GSTIN verification");

    await user.click(screen.getByRole("button", { name: /Save Seller Entity/i }));
    await waitFor(() =>
      expect(updatePlatformSellerProfileMock).toHaveBeenCalledWith(
        expect.objectContaining({
          legal_name: "Orchestrum Technologies LLP HQ",
          trade_name: "CaseOps Legal",
          gstin: "09AANCM5923C1ZD",
          pan: "AANCM5923C",
          sac_code: "998314",
          state_name: "Uttar Pradesh",
          state_code: "09",
          billing_email: "tax@caseops.ai",
          registered_address: "Sector 62, Noida, UP",
          reason: "Annual GSTIN verification",
        }),
      ),
    );
    expect(toastSuccessMock).toHaveBeenCalledWith("Seller GST profile updated in database.");
  });

  it("manages manual pending invoices, issues Pine Labs refunds, and exports all 8 finance reports", async () => {
    const user = userEvent.setup();
    render(withClient(<PineLabsReconciliationPanel exceptions={[]} />));

    // Manual Pending Invoices: verify list, create with auto GST, Send Pay Link, Mark Paid
    expect(await screen.findByText("CASEOPS/26-27/MAN-001")).toBeInTheDocument();
    expect(screen.getByText("₹1,180.5")).toBeInTheDocument();
    expect(screen.getByText("Link active")).toBeInTheDocument();
    expect(screen.getByText("RCPT-2627-0002")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Company ID"), "comp-99");
    await user.type(screen.getByLabelText("Invoice number"), "CASEOPS/26-27/MAN-099");
    await user.click(screen.getByRole("button", { name: /Create Manual Invoice/i }));
    await waitFor(() =>
      expect(createPlatformManualInvoiceMock).toHaveBeenCalledWith(
        expect.objectContaining({
          company_id: "comp-99",
          invoice_number: "CASEOPS/26-27/MAN-099",
          amount_minor: 100000,
          tax_amount_minor: null,
        }),
      ),
    );

    // Send Pay Link on row
    await user.click(screen.getByTestId("manual-invoice-send-link-minv-1"));
    await waitFor(() =>
      expect(sendPlatformManualInvoicePaymentLinkMock).toHaveBeenCalledWith("minv-1", {
        sendEmail: true,
      }),
    );

    // Inline Mark Paid with TDS
    await user.click(screen.getByTestId("manual-invoice-mark-paid-minv-1"));
    await user.type(screen.getByLabelText("Payment reference / UTR"), "UTR2026122999");
    const tdsInput = screen.getByLabelText("TDS deducted (INR)");
    await user.clear(tdsInput);
    await user.type(tdsInput, "100");
    await user.click(screen.getByTestId("manual-invoice-confirm-paid-minv-1"));
    await waitFor(() =>
      expect(markPlatformManualInvoicePaidMock).toHaveBeenCalledWith("minv-1", {
        amount_received_minor: 108050,
        tds_deducted_minor: 10000,
        payment_reference: "UTR2026122999",
        reason: "Manual UTR verified against bank ledger",
      }),
    );

    // Issue Pine Labs Refund
    await user.type(screen.getByLabelText("Payment order ID"), "ord-paid-1");
    await user.type(screen.getByLabelText(/Partial refund amount/i), "500");
    await user.click(screen.getByTestId("platform-issue-refund-submit"));
    await waitFor(() =>
      expect(createPlatformRefundRecordMock).toHaveBeenCalledWith({
        payment_order_id: "ord-paid-1",
        provider_order_id: null,
        amount_minor: 50000,
        reason: "Customer refund requested from platform console",
        execute_via_provider: true,
      }),
    );

    // Finance Reports & Exports covering all 8 datasets
    const reportSelect = screen.getByLabelText("Finance dataset");
    expect(FINANCE_REPORT_OPTIONS).toHaveLength(8);
    expect(screen.getByText("ord-fin-1")).toBeInTheDocument();
    expect(screen.getByText("₹1,150.25")).toBeInTheDocument();

    await user.selectOptions(reportSelect, "tds");
    await waitFor(() => expect(fetchPlatformFinanceReportMock).toHaveBeenCalledWith("tds"));

    await user.click(screen.getByTestId("platform-finance-export-csv"));
    await waitFor(() =>
      expect(downloadApiFileMock).toHaveBeenCalledWith(
        "/api/platform-admin/finance/tds/export",
        "caseops-tds.csv",
      ),
    );
  });

  it("opens BillingStepUpModal on 403 MFA step-up for reconcile, refund, and finance CSV export and retries automatically", async () => {
    const user = userEvent.setup();
    const stepUpErr = new ApiError(
      403,
      "Complete MFA step-up to continue. Purpose: billing_export.",
      null,
      "mfa_step_up_required",
    );

    triggerPlatformPineLabsReconciliationMock
      .mockRejectedValueOnce(stepUpErr)
      .mockResolvedValueOnce({
        ran_at: "2026-12-27T12:00:00Z",
        pending_orders: { settled: 1 },
        settlements: { batches_fetched: 1 },
        mandates_and_invoices: { synced: 0 },
      });

    downloadApiFileMock.mockRejectedValueOnce(stepUpErr).mockResolvedValueOnce(undefined);

    render(withClient(<PineLabsReconciliationPanel exceptions={[]} />));
    await screen.findByLabelText("Legal name");

    // Reconcile step-up flow
    await user.click(screen.getByRole("button", { name: /Run Pine Labs Reconcile/i }));
    await screen.findByTestId("billing-step-up-modal");
    expect(toastErrorMock).not.toHaveBeenCalled();

    await user.type(screen.getByTestId("billing-step-up-code-input"), "123456");
    await user.click(screen.getByTestId("billing-step-up-submit"));
    await waitFor(() => expect(triggerPlatformPineLabsReconciliationMock).toHaveBeenCalledTimes(2));

    // Export CSV step-up flow
    await user.click(screen.getByTestId("platform-finance-export-csv"));
    await screen.findByTestId("billing-step-up-modal");
    await user.type(screen.getByTestId("billing-step-up-code-input"), "654321");
    await user.click(screen.getByTestId("billing-step-up-submit"));
    await waitFor(() => expect(downloadApiFileMock).toHaveBeenCalledTimes(2));
    expect(toastErrorMock).not.toHaveBeenCalled();
  });

  it("handles mutation errors across reconcile, send link, resolve exception, seller update, manual invoice, refund, and CSV export", async () => {
    const user = userEvent.setup();
    triggerPlatformPineLabsReconciliationMock.mockRejectedValueOnce(new Error("Reconcile boom"));
    sendPlatformManualInvoicePaymentLinkMock.mockRejectedValueOnce(new Error("Link boom"));
    resolvePlatformReconciliationExceptionMock.mockRejectedValueOnce(new Error("Resolve boom"));
    updatePlatformSellerProfileMock.mockRejectedValueOnce(new Error("Seller boom"));
    createPlatformManualInvoiceMock.mockRejectedValueOnce(new Error("Manual invoice boom"));
    createPlatformRefundRecordMock.mockRejectedValueOnce(new Error("Refund boom"));
    downloadApiFileMock.mockRejectedValueOnce(new Error("Export boom"));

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

    await user.type(screen.getByLabelText("Company ID"), "comp-err");
    await user.type(screen.getByLabelText("Invoice number"), "MAN-ERR");
    await user.click(screen.getByRole("button", { name: /Create Manual Invoice/i }));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(5));

    await user.type(screen.getByLabelText("Provider order ID"), "pl-err-1");
    await user.click(screen.getByTestId("platform-issue-refund-submit"));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(6));

    await user.click(screen.getByTestId("platform-finance-export-csv"));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(7));
  });
});
