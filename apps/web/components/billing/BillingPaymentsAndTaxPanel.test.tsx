import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  completeMfaStepUpMock,
  downloadApiFileMock,
  fetchBillingPaymentsMock,
  fetchBillingTaxSummaryMock,
  updateBillingAccountMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  completeMfaStepUpMock: vi.fn(),
  downloadApiFileMock: vi.fn(),
  fetchBillingPaymentsMock: vi.fn(),
  fetchBillingTaxSummaryMock: vi.fn(),
  updateBillingAccountMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  completeMfaStepUp: completeMfaStepUpMock,
  downloadApiFile: downloadApiFileMock,
  fetchBillingPayments: fetchBillingPaymentsMock,
  fetchBillingTaxSummary: fetchBillingTaxSummaryMock,
  updateBillingAccount: updateBillingAccountMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: toastErrorMock },
}));

import { ApiError } from "@/lib/api/config";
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
    credit_note_count: 1,
    paid_count: 1,
    pending_count: 1,
    taxable_total_minor: 200000,
    cgst_total_minor: 9045,
    sgst_total_minor: 9045,
    igst_total_minor: 17910,
    tax_total_minor: 36000,
    grand_total_minor: 236000,
    credit_note_taxable_minor: 20000,
    credit_note_tax_minor: 3600,
    credit_note_total_minor: 23600,
    net_taxable_total_minor: 180000,
    net_cgst_total_minor: 7245,
    net_sgst_total_minor: 7245,
    net_igst_total_minor: 17910,
    net_tax_total_minor: 32400,
    amount_paid_minor: 118000,
    tds_total_minor: 0,
    outstanding_minor: 118000,
  },
  invoices: [],
  credit_notes: [
    {
      id: "cn-1",
      credit_note_number: "CASEOPS/CN/26-27/0001",
      financial_year: "FY2627",
      issued_on: "2026-12-27",
      status: "issued",
      reason: "Partial refund adjustment",
      sac_code: "998314",
      taxable_amount_minor: 20000,
      cgst_amount_minor: 1800,
      sgst_amount_minor: 1800,
      igst_amount_minor: 0,
      tax_amount_minor: 3600,
      total_amount_minor: 23600,
      currency: "INR",
    },
  ],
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
      tax_amount_minor: 18050,
      total_amount_minor: 118050,
      amount_paid_minor: 118050,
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
    completeMfaStepUpMock.mockResolvedValue({
      status: "verified",
      expires_at: "2026-12-29T06:00:00Z",
    });
    fetchBillingPaymentsMock.mockResolvedValue(samplePayments);
    fetchBillingTaxSummaryMock.mockResolvedValue(sampleTaxSummary);
    downloadApiFileMock.mockResolvedValue(undefined);
    updateBillingAccountMock.mockResolvedValue(sampleAccount);
  });

  it("renders credit notes, exact paise GST breakdown, MFA step-up downloads, and saves GST profile", async () => {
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

    // Exact paise formatting and Credit Notes & Net GST ITC breakdown
    expect(screen.getByTestId("tax-filing-summary-card")).toHaveTextContent("₹90.45");
    expect(screen.getByTestId("payments-history-card")).toHaveTextContent("₹1,180.5");
    const creditNotesSection = screen.getByTestId("tax-summary-credit-notes");
    expect(creditNotesSection).toHaveTextContent("CASEOPS/CN/26-27/0001");
    expect(creditNotesSection).toHaveTextContent("Partial refund adjustment");
    expect(creditNotesSection).toHaveTextContent("-₹236");
    expect(creditNotesSection).toHaveTextContent("₹1,800");
    expect(creditNotesSection).toHaveTextContent("₹324");

    // Hydrate account prop via useEffect
    rerender(
      <QueryClientProvider client={client}>
        <BillingPaymentsAndTaxPanel canAdmin account={sampleAccount} />
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText(/Legal Name \/ Firm Name/i)).toHaveValue("Test Firm LLP");

    // Select Financial Year and export GSTR-2B CSV with MFA step-up retry
    await user.selectOptions(screen.getByLabelText("Financial year"), "FY2627");
    await waitFor(() => expect(fetchBillingTaxSummaryMock).toHaveBeenCalledWith("FY2627"));

    downloadApiFileMock
      .mockRejectedValueOnce(
        new ApiError(
          403,
          "Complete MFA step-up to continue. Purpose: billing_export.",
          null,
          "mfa_step_up_required",
        ),
      )
      .mockResolvedValueOnce(undefined);

    await user.click(screen.getByTestId("tax-summary-export-csv"));
    await screen.findByTestId("billing-step-up-modal");
    await user.type(screen.getByTestId("billing-step-up-code-input"), "123456");
    await user.click(screen.getByTestId("billing-step-up-submit"));

    await waitFor(() =>
      expect(downloadApiFileMock).toHaveBeenLastCalledWith(
        "/api/billing/tax-summary/export?financial_year=FY2627",
        "caseops-gstr2b-tax-summary-fy2627.csv",
      ),
    );
    expect(toastErrorMock).not.toHaveBeenCalled();

    // Download receipt PDF from payments history row
    await user.click(screen.getByRole("button", { name: /Receipt PDF/i }));
    await waitFor(() =>
      expect(downloadApiFileMock).toHaveBeenCalledWith(
        "/api/billing/invoices/inv-1/receipt",
        "caseops-receipt-RCPT-2627-0001.pdf",
      ),
    );

    // Edit all GST profile fields and submit
    const fillField = async (input: HTMLElement, value: string) => {
      await user.clear(input);
      await user.click(input);
      await user.paste(value);
    };

    await fillField(screen.getByLabelText(/Legal Name \/ Firm Name/i), "Sharma Chambers LLP");
    await fillField(screen.getByLabelText(/Billing Email/i), "finance@sharma.in");
    await fillField(screen.getByLabelText(/Buyer GSTIN/i), "09aancm5923c1zd");
    await fillField(screen.getByLabelText(/^PAN$/i), "aancm5923c");
    await fillField(screen.getByLabelText(/State \(Place of Supply\)/i), "Uttar Pradesh");
    await fillField(screen.getByLabelText(/Billing Phone/i), "+919999000011");
    await user.selectOptions(screen.getByLabelText(/Billing Mode/i), "prepaid_wallet");
    await fillField(screen.getByLabelText(/Low-Balance Alert Threshold/i), "500");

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

  it("renders empty payments state, error states, and disables downloads for non-admins", async () => {
    const user = userEvent.setup();
    fetchBillingPaymentsMock.mockResolvedValueOnce({ payments: [] });
    fetchBillingTaxSummaryMock.mockResolvedValueOnce({
      ...sampleTaxSummary,
      credit_notes: [],
    });
    render(withClient(<BillingPaymentsAndTaxPanel canAdmin account={sampleAccount} />));

    expect(await screen.findByText("No online payments recorded yet.")).toBeInTheDocument();
    expect(screen.queryByTestId("tax-summary-credit-notes")).not.toBeInTheDocument();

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

  it("renders QueryErrorState on query failures and guards downloads when !canAdmin", async () => {
    fetchBillingPaymentsMock.mockRejectedValueOnce(new Error("Payments API failed"));
    fetchBillingTaxSummaryMock.mockRejectedValueOnce(new Error("Tax summary API failed"));

    render(withClient(<BillingPaymentsAndTaxPanel canAdmin={false} account={sampleAccount} />));

    expect(await screen.findByText("Could not load tax summary")).toBeInTheDocument();
    expect(await screen.findByText("Could not load payments history")).toBeInTheDocument();
    expect(screen.getByTestId("tax-summary-export-csv")).toBeDisabled();
    expect(screen.getByTestId("save-billing-profile-button")).toBeDisabled();
  });
});
