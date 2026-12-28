import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  downloadApiFileMock,
  fetchBillingPaymentsMock,
  fetchBillingTaxSummaryMock,
  updateBillingAccountMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  downloadApiFileMock: vi.fn(),
  fetchBillingPaymentsMock: vi.fn(),
  fetchBillingTaxSummaryMock: vi.fn(),
  updateBillingAccountMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  downloadApiFile: downloadApiFileMock,
  fetchBillingPayments: fetchBillingPaymentsMock,
  fetchBillingTaxSummary: fetchBillingTaxSummaryMock,
  updateBillingAccount: updateBillingAccountMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: toastErrorMock },
}));

import type { BillingAccountRecord } from "@/lib/api/schemas";
import { BillingPaymentsAndTaxPanel } from "./BillingPaymentsAndTaxPanel";

function withClient(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

const sampleAccount: BillingAccountRecord = {
  id: "acct-1",
  company_id: "comp-1",
  billing_email: "accounts@testfirm.com",
  billing_name: "Test Firm LLP",
  billing_phone: "+919876543210",
  gstin: "07ABCDE1234F1Z5",
  pan: "ABCDE1234F",
  billing_state: "Delhi",
  billing_state_code: "07",
  billing_address: null,
  tax_treatment: "gst_registered",
  billing_mode: "hybrid",
  wallet_balance_minor: 100000,
  low_balance_alert_minor: 30000,
};

const sampleTaxSummary = {
  financial_year: "ALL",
  available_financial_years: ["FY2526", "FY2627"],
  seller: { legal_name: "Orchestrum Technologies LLP", gstin: "09AANCM5923C1ZD" },
  buyer: { legal_name: "Test Firm LLP", gstin: "07ABCDE1234F1Z5" },
  totals: {
    invoice_count: 2,
    paid_count: 1,
    pending_count: 1,
    taxable_total_minor: 200000,
    cgst_total_minor: 0,
    sgst_total_minor: 0,
    igst_total_minor: 36000,
    tax_total_minor: 36000,
    grand_total_minor: 236000,
    amount_paid_minor: 118000,
    tds_total_minor: 0,
    outstanding_minor: 118000,
  },
  invoices: [],
};

const samplePayments = {
  payments: [
    {
      id: "pay-1",
      checkout_session_id: "chk-1",
      checkout_type: "wallet_topup",
      merchant_reference: "MERCH-1",
      provider_order_id: "pl-1",
      provider_payment_id: "pl-pay-1",
      status: "paid",
      amount_minor: 100000,
      tax_amount_minor: 18000,
      total_amount_minor: 118000,
      amount_paid_minor: 118000,
      currency: "INR",
      payment_mode: "UPI",
      payment_method_summary: "UPI • ram@upi",
      acquirer_rrn: "RRN99887766",
      client_platform: "web",
      invoice_id: "inv-1",
      invoice_number: "CASEOPS/26-27/0001",
      receipt_number: "RCPT-2627-0001",
      paid_at: "2026-12-27T10:00:00Z",
      paid_at_ist: "27 Dec 2026, 03:30:00 PM IST",
      created_at: "2026-12-27T09:59:00Z",
      created_at_ist: "27 Dec 2026, 03:29:00 PM IST",
    },
    {
      id: "pay-2",
      checkout_session_id: "chk-2",
      checkout_type: "subscription_mandate",
      merchant_reference: "MERCH-2",
      provider_order_id: "pl-2",
      provider_payment_id: null,
      status: "pending",
      amount_minor: 199900,
      tax_amount_minor: 0,
      total_amount_minor: 199900,
      amount_paid_minor: 0,
      currency: "INR",
      payment_mode: null,
      payment_method_summary: null,
      acquirer_rrn: null,
      client_platform: "android",
      invoice_id: null,
      invoice_number: null,
      receipt_number: null,
      paid_at: null,
      paid_at_ist: null,
      created_at: "2026-12-27T11:00:00Z",
      created_at_ist: "27 Dec 2026, 04:30:00 PM IST",
    },
  ],
};

describe("BillingPaymentsAndTaxPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchBillingPaymentsMock.mockResolvedValue(samplePayments);
    fetchBillingTaxSummaryMock.mockResolvedValue(sampleTaxSummary);
    downloadApiFileMock.mockResolvedValue(undefined);
    updateBillingAccountMock.mockResolvedValue(sampleAccount);
  });

  it("renders tax summary, switches FY & exports GSTR-2B CSV, downloads payment receipt PDF, and saves GST profile", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <BillingPaymentsAndTaxPanel canAdmin account={null} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("UPI • ram@upi")).toBeInTheDocument();
    expect(await screen.findByRole("option", { name: "FY2627" })).toBeInTheDocument();
    expect(screen.getByText("Orchestrum Technologies LLP")).toBeInTheDocument();
    expect(screen.getByText("09AANCM5923C1ZD")).toBeInTheDocument();
    expect(screen.getByText("RRN99887766")).toBeInTheDocument();
    expect(screen.getByText("MERCH-2")).toBeInTheDocument();

    // Hydrate account prop via useEffect
    rerender(
      <QueryClientProvider client={client}>
        <BillingPaymentsAndTaxPanel canAdmin account={sampleAccount} />
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText(/Legal Name \/ Firm Name/i)).toHaveValue("Test Firm LLP");

    // Select Financial Year and export GSTR-2B CSV
    await user.selectOptions(screen.getByLabelText("Financial year"), "FY2627");
    await waitFor(() => expect(fetchBillingTaxSummaryMock).toHaveBeenCalledWith("FY2627"));

    await user.click(screen.getByTestId("tax-summary-export-csv"));
    await waitFor(() =>
      expect(downloadApiFileMock).toHaveBeenCalledWith(
        "/api/billing/tax-summary/export?financial_year=FY2627",
        "caseops-gstr2b-tax-summary-fy2627.csv",
      ),
    );

    // Download receipt PDF from payments history row
    await user.click(screen.getByRole("button", { name: /Receipt PDF/i }));
    await waitFor(() =>
      expect(downloadApiFileMock).toHaveBeenCalledWith(
        "/api/billing/invoices/inv-1/receipt",
        "caseops-receipt-RCPT-2627-0001.pdf",
      ),
    );

    // Edit all GST profile fields and submit
    const nameInput = screen.getByLabelText(/Legal Name \/ Firm Name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Sharma Chambers LLP");

    const emailInput = screen.getByLabelText(/Billing Email/i);
    await user.clear(emailInput);
    await user.type(emailInput, "finance@sharma.in");

    const gstinInput = screen.getByLabelText(/Buyer GSTIN/i);
    await user.clear(gstinInput);
    await user.type(gstinInput, "09aancm5923c1zd");

    const panInput = screen.getByLabelText(/^PAN$/i);
    await user.clear(panInput);
    await user.type(panInput, "aancm5923c");

    const stateInput = screen.getByLabelText(/State \(Place of Supply\)/i);
    await user.clear(stateInput);
    await user.type(stateInput, "Uttar Pradesh");

    const phoneInput = screen.getByLabelText(/Billing Phone/i);
    await user.clear(phoneInput);
    await user.type(phoneInput, "+919999000011");

    await user.selectOptions(screen.getByLabelText(/Billing Mode/i), "prepaid_wallet");

    const lowBalanceInput = screen.getByLabelText(/Low-Balance Alert Threshold/i);
    await user.clear(lowBalanceInput);
    await user.type(lowBalanceInput, "500");

    await user.click(screen.getByTestId("save-billing-profile-button"));
    await waitFor(() =>
      expect(updateBillingAccountMock).toHaveBeenCalledWith({
        billing_name: "Sharma Chambers LLP",
        billing_email: "finance@sharma.in",
        billing_phone: "+919999000011",
        gstin: "09AANCM5923C1ZD",
        pan: "AANCM5923C",
        billing_state: "Uttar Pradesh",
        billing_mode: "prepaid_wallet",
        low_balance_alert_minor: 50000,
      }),
    );
    expect(toastSuccessMock).toHaveBeenCalledWith("Billing & GSTIN profile saved.");
  });

  it("renders empty payments state and reports export, receipt, and profile save errors", async () => {
    const user = userEvent.setup();
    fetchBillingPaymentsMock.mockResolvedValueOnce({ payments: [] });
    render(withClient(<BillingPaymentsAndTaxPanel canAdmin account={sampleAccount} />));

    expect(await screen.findByText("No online payments recorded yet.")).toBeInTheDocument();

    downloadApiFileMock.mockRejectedValueOnce(new Error("Tax export down"));
    await user.click(screen.getByTestId("tax-summary-export-csv"));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(1));

    updateBillingAccountMock.mockRejectedValueOnce(new Error("Invalid GSTIN"));
    await user.click(screen.getByTestId("save-billing-profile-button"));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(2));

    // Re-render with payment row to exercise receipt download failure branch
    fetchBillingPaymentsMock.mockResolvedValueOnce(samplePayments);
    downloadApiFileMock.mockRejectedValueOnce(new Error("Receipt missing"));
    render(withClient(<BillingPaymentsAndTaxPanel canAdmin account={sampleAccount} />));
    const receiptBtn = await screen.findByRole("button", { name: /Receipt PDF/i });
    await user.click(receiptBtn);
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(3));
  });
});
