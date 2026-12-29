import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  createWalletTopupCheckoutMock,
  downloadApiFileMock,
  fetchBillingWalletLedgerMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  createWalletTopupCheckoutMock: vi.fn(),
  downloadApiFileMock: vi.fn(),
  fetchBillingWalletLedgerMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  createWalletTopupCheckout: createWalletTopupCheckoutMock,
  downloadApiFile: downloadApiFileMock,
  fetchBillingWalletLedger: fetchBillingWalletLedgerMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: toastErrorMock },
}));

import { WalletAndPassbookPanel } from "./WalletAndPassbookPanel";

function withClient(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

const sampleLedger = {
  wallet_balance_minor: 15000,
  billing_mode: "prepaid_wallet",
  low_balance_alert_minor: 25000,
  currency: "INR",
  credit_rate_minor: 100,
  total_credited_minor: 100000,
  total_debited_minor: 85000,
  entries: [
    {
      id: "wl-1",
      direction: "credit",
      amount_minor: 100000,
      balance_after_minor: 100000,
      currency: "INR",
      narration: "Wallet top-up via Pine Labs UPI",
      category: "wallet_topup",
      feature_key: null,
      provider_key: "pine_labs_plural",
      quantity: 1,
      unit: "unit",
      actor_name: "Ram Admin",
      matter_reference: null,
      payment_order_id: "ord-1",
      invoice_id: "inv-1",
      reference_code: "UTR12345678",
      created_at: "2026-12-27T10:00:00Z",
      timestamp_ist: "27 Dec 2026, 03:30:00 PM IST",
    },
    {
      id: "wl-2",
      direction: "debit",
      amount_minor: 85000,
      balance_after_minor: 15000,
      currency: "INR",
      narration: "AI Legal Draft generation — Writ Petition",
      category: "ai_usage",
      feature_key: "draft_generation",
      provider_key: "vertex_gemini",
      quantity: 1,
      unit: "draft",
      actor_name: "Ram Admin",
      matter_reference: "MAT-2026-042",
      payment_order_id: null,
      invoice_id: null,
      reference_code: "JOB-88",
      created_at: "2026-12-27T11:15:00Z",
      timestamp_ist: "27 Dec 2026, 04:45:00 PM IST",
    },
  ],
};

describe("WalletAndPassbookPanel", () => {
  let originalLocation: Location;

  beforeEach(() => {
    vi.clearAllMocks();
    originalLocation = window.location;
    fetchBillingWalletLedgerMock.mockResolvedValue(sampleLedger);
    downloadApiFileMock.mockResolvedValue(undefined);
    createWalletTopupCheckoutMock.mockResolvedValue({
      id: "chk-wallet-1",
      checkout_type: "wallet_topup",
      status: "pending",
      amount_minor: 100000,
      tax_amount_minor: 18000,
      total_amount_minor: 118000,
      currency: "INR",
      provider: "pine_labs_plural",
      provider_checkout_url: null,
      provider_order_id: "pl-ord-1",
      provider_disabled: false,
      next_action: "redirect",
      created_at: "2026-12-27T10:00:00Z",
      expires_at: "2026-12-27T11:00:00Z",
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("renders low-balance alert, GST breakdown for presets & custom amount, and redirects on safe checkout URL", async () => {
    const assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, origin: "https://caseops.ai", assign: assignMock },
    });
    const onCheckoutCreated = vi.fn();
    createWalletTopupCheckoutMock.mockResolvedValueOnce({
      id: "chk-wallet-live",
      checkout_type: "wallet_topup",
      status: "pending",
      amount_minor: 500000,
      tax_amount_minor: 90000,
      total_amount_minor: 590000,
      currency: "INR",
      provider: "pine_labs_plural",
      provider_checkout_url: "https://checkout.pluralonline.com/order/live-1",
      provider_order_id: "pl-ord-live",
      provider_disabled: false,
      next_action: "redirect",
      created_at: "2026-12-27T10:00:00Z",
      expires_at: "2026-12-27T11:00:00Z",
    });

    const user = userEvent.setup();
    render(withClient(<WalletAndPassbookPanel canAdmin onCheckoutCreated={onCheckoutCreated} />));

    expect(await screen.findByText("Below alert threshold")).toBeInTheDocument();
    expect(screen.getByTestId("wallet-balance-value")).toHaveTextContent("₹150");
    expect(screen.getByText("Wallet top-up via Pine Labs UPI")).toBeInTheDocument();
    expect(screen.getByText("MAT-2026-042 · JOB-88")).toBeInTheDocument();
    expect(screen.getByText("27 Dec 2026, 04:45:00 PM IST")).toBeInTheDocument();

    await user.click(screen.getByTestId("wallet-preset-5000"));
    expect(screen.getByTestId("wallet-gst-breakdown")).toHaveTextContent("₹5,900");

    const amountInput = screen.getByLabelText(/Wallet credit amount/i);
    fireEvent.change(amountInput, { target: { value: "50" } });
    expect(screen.getByTestId("wallet-load-submit")).toBeDisabled();

    fireEvent.change(amountInput, { target: { value: "5000" } });
    await user.click(screen.getByTestId("wallet-load-submit"));

    await waitFor(() => expect(createWalletTopupCheckoutMock).toHaveBeenCalledTimes(1));
    expect(onCheckoutCreated).toHaveBeenCalledTimes(1);
    expect(toastSuccessMock).toHaveBeenCalledWith("Wallet checkout session created.");
    expect(assignMock).toHaveBeenCalledWith("https://checkout.pluralonline.com/order/live-1");
  });

  it("filters passbook by narration & direction, shows empty state, and handles top-up & CSV export errors", async () => {
    const user = userEvent.setup();
    render(withClient(<WalletAndPassbookPanel canAdmin onCheckoutCreated={vi.fn()} />));

    await screen.findByText("Wallet top-up via Pine Labs UPI");

    fetchBillingWalletLedgerMock.mockResolvedValue({
      ...sampleLedger,
      wallet_balance_minor: 50000,
      entries: [],
    });

    await user.type(screen.getByLabelText("Search passbook narration"), "Draft");
    await user.selectOptions(screen.getByLabelText("Filter passbook direction"), "debit");

    await waitFor(() =>
      expect(fetchBillingWalletLedgerMock).toHaveBeenLastCalledWith({
        direction: "debit",
        q: "Draft",
        limit: 100,
      }),
    );
    expect(await screen.findByText(/No wallet entries yet/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Passbook CSV/i }));
    await waitFor(() =>
      expect(downloadApiFileMock).toHaveBeenCalledWith(
        "/api/billing/wallet/ledger/export",
        "caseops-wallet-passbook.csv",
      ),
    );

    downloadApiFileMock.mockRejectedValueOnce(new Error("CSV failed"));
    await user.click(screen.getByRole("button", { name: /Passbook CSV/i }));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalled());

    createWalletTopupCheckoutMock.mockRejectedValueOnce(new Error("Gateway error"));
    await user.click(screen.getByTestId("wallet-load-submit"));
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(2));
  });

  it("displays sub-rupee alert deductions and running balances with paise precision", async () => {
    fetchBillingWalletLedgerMock.mockResolvedValueOnce({
      ...sampleLedger,
      wallet_balance_minor: 14973,
      total_debited_minor: 85027,
      entries: [
        {
          id: "wl-alert-wa",
          direction: "debit",
          amount_minor: 21,
          balance_after_minor: 14979,
          currency: "INR",
          narration: "WhatsApp Alert Delivery — Hearing Reminder",
          category: "whatsapp_alert",
          feature_key: "alert_notifications",
          provider_key: "meta-whatsapp",
          quantity: 1,
          unit: "message",
          actor_name: "Ram Admin",
          matter_reference: "MAT-2026-042",
          payment_order_id: null,
          invoice_id: null,
          reference_code: "INTENT-WA-1",
          created_at: "2026-12-28T06:00:00Z",
          timestamp_ist: "28 Dec 2026, 11:30:00 AM IST",
        },
        {
          id: "wl-alert-email",
          direction: "debit",
          amount_minor: 6,
          balance_after_minor: 14973,
          currency: "INR",
          narration: "Email Alert Delivery — Cause List Change",
          category: "email_alert",
          feature_key: "alert_notifications",
          provider_key: "sendgrid",
          quantity: 1,
          unit: "message",
          actor_name: "Ram Admin",
          matter_reference: "MAT-2026-042",
          payment_order_id: null,
          invoice_id: null,
          reference_code: "INTENT-EM-1",
          created_at: "2026-12-28T06:05:00Z",
          timestamp_ist: "28 Dec 2026, 11:35:00 AM IST",
        },
      ],
    });

    render(withClient(<WalletAndPassbookPanel canAdmin onCheckoutCreated={vi.fn()} />));

    expect(await screen.findByText("-₹0.21")).toBeInTheDocument();
    expect(screen.getByTestId("wallet-balance-value")).toHaveTextContent("₹149.73");
    expect(screen.getByText("-₹0.06")).toBeInTheDocument();
    expect(screen.getByText("₹149.79")).toBeInTheDocument();
  });
});
