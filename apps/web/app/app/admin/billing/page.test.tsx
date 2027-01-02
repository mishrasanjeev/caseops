import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock, searchParamsMock } = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
  searchParamsMock: vi.fn(() => new URLSearchParams()),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => searchParamsMock(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));

// Bug-005 sweep: the View dialog is tested on its own; the stub records the
// PDF source the invoice row asked it to show.
vi.mock("@/components/document/PdfPreviewDialog", () => ({
  PdfPreviewDialog: (props: { open: boolean; title: string; source: string | null }) =>
    props.open ? <div role="dialog" aria-label={props.title} data-source={props.source ?? ""} /> : null,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import TenantBillingPage from "@/app/app/admin/billing/page";
import { currentBilling, jsonResponse, mockBillingFetch } from "@/test/billing-fixtures";

function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("TenantBillingPage", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;
  let originalCreateObjectURL: typeof URL.createObjectURL;
  let originalRevokeObjectURL: typeof URL.revokeObjectURL;

  beforeEach(() => {
    capabilityMock.mockReturnValue(true);
    searchParamsMock.mockReturnValue(new URLSearchParams());
    fetchMock.mockReset();
    mockBillingFetch(fetchMock);
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:billing");
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it("renders tenant billing, creates plan and add-on checkouts, and downloads tenant files", async () => {
    const user = userEvent.setup();
    renderWithQuery(<TenantBillingPage />);

    expect((await screen.findAllByText("Solo Pro")).length).toBeGreaterThan(0);
    expect(screen.getByText("Provider state")).toBeInTheDocument();
    expect(screen.getByText("AI credits")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /start checkout/i }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes("/api/billing/checkout") &&
            init?.method === "POST",
        ),
      ).toBe(true),
    );
    expect(await screen.findByText(/provider-disabled mode/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /buy credits\/capacity/i }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/api/billing/add-ons/checkout"),
        ),
      ).toBe(true),
    );

    await user.click(screen.getByRole("button", { name: /^Statement CSV$/i }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input, init]) => {
          const url = String(input);
          return url.includes("/api/billing/statement") && init?.credentials === "include";
        }),
      ).toBe(true),
    );
    await user.click(screen.getByRole("button", { name: /^Statement PDF$/i }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/api/billing/statement?format=pdf"),
        ),
      ).toBe(true),
    );

    await user.click(screen.getByRole("button", { name: /^Invoice$/i }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/api/billing/invoices/inv-1/download"),
        ),
      ).toBe(true),
    );
    await user.click(screen.getByRole("button", { name: /^JSON$/i }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/api/billing/invoices/inv-1/download?format=json"),
        ),
      ).toBe(true),
    );
  });

  it.each([
    ["Solo Pro", "solo_pro", "solo"],
    ["Firm Growth", "firm_growth", "firm"],
    ["GC Starter", "gc_starter", "gc"],
  ])("never offers the retired IP workspace add-on on the %s plan", async (planName, planCode, segment) => {
    // Every plan includes the IP workspace since 2026-12-03. The fixture catalog
    // still lists addon_ip_workspace, as an older API revision would.
    const catalogFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("/api/billing/current")
        ? Promise.resolve(jsonResponse({
            ...currentBilling,
            subscription: {
              ...currentBilling.subscription,
              plan_code: planCode,
              plan_name: planName,
              segment,
            },
          }))
        : catalogFetch(input, init),
    );
    renderWithQuery(<TenantBillingPage />);

    const picker = await screen.findByLabelText("Add-on");
    expect(within(picker).queryByRole("option", { name: /IP workspace/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId("ip-workspace-addon")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add ip workspace/i })).not.toBeInTheDocument();
    expect(screen.queryByText("₹9,999 + GST")).not.toBeInTheDocument();
  });

  it("shows a billing access message for non-admin users", async () => {
    capabilityMock.mockReturnValue(false);
    renderWithQuery(<TenantBillingPage />);

    expect(await screen.findByText("Billing access required")).toBeInTheDocument();
  });

  it("announces a structured loader without rendering false invoice or ledger empties", () => {
    fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));

    renderWithQuery(<TenantBillingPage />);

    const loading = screen.getByTestId("billing-page-loading");
    expect(loading).toHaveAttribute("role", "status");
    expect(loading).toHaveAttribute("aria-live", "polite");
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(
      within(loading).getByText("Loading plan, usage, invoices, and credits."),
    ).toHaveClass("sr-only");
    expect(loading.querySelectorAll(".animate-pulse").length).toBeGreaterThan(8);
    expect(screen.queryByText("No SaaS invoices yet.")).not.toBeInTheDocument();
    expect(screen.queryByText("No credit activity yet.")).not.toBeInTheDocument();
  });

  it("shows retryable invoice and ledger errors without rendering success empties", async () => {
    const successfulFetch = fetchMock.getMockImplementation();
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (
        url.includes("/api/billing/invoices") ||
        url.includes("/api/billing/credit-ledger")
      ) {
        return Promise.reject(new Error("Billing history unavailable"));
      }
      return successfulFetch?.(input, init);
    });

    renderWithQuery(<TenantBillingPage />);

    expect(await screen.findByText("Could not load invoices")).toBeVisible();
    expect(screen.getByText("Could not load credit activity")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Try again" })).toHaveLength(2);
    expect(screen.queryByText("No SaaS invoices yet.")).not.toBeInTheDocument();
    expect(screen.queryByText("No credit activity yet.")).not.toBeInTheDocument();
  });

  it("Bug-005 sweep: each subscription invoice can be viewed before it is downloaded", async () => {
    const user = userEvent.setup();
    renderWithQuery(<TenantBillingPage />);
    const view = await screen.findByTestId("saas-invoice-view-inv-1");
    expect(view).toHaveAccessibleName(/^View invoice /);
    const downloadsBefore = fetchMock.mock.calls.filter(([input]) => String(input).includes("/download")).length;
    await user.click(view);
    expect(screen.getByRole("dialog")).toHaveAttribute("data-source", "/api/billing/invoices/inv-1/download");
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("/download")).length).toBe(downloadsBefore);
  });

  it("BUG-091 omits the Public pricing button while keeping Usage report navigation", async () => {
    renderWithQuery(<TenantBillingPage />);
    expect(await screen.findByRole("link", { name: /Usage report/i })).toHaveAttribute(
      "href",
      "/app/admin/billing/usage",
    );
    expect(screen.queryByRole("link", { name: /Public pricing/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Public pricing/i)).not.toBeInTheDocument();
  });

  it("supports Pine Labs prepaid wallet + 18% GST top-up, UPI AutoPay mandate, GSTR-2B export, and GST profile save", async () => {
    const user = userEvent.setup();
    renderWithQuery(<TenantBillingPage />);

    const breakdown = await screen.findByTestId("wallet-gst-breakdown");
    expect(breakdown).toHaveTextContent("₹1,000");
    expect(breakdown).toHaveTextContent("₹180");
    expect(breakdown).toHaveTextContent("₹1,180");

    await user.click(screen.getByTestId("wallet-preset-2500"));
    expect(screen.getByTestId("wallet-gst-breakdown")).toHaveTextContent("₹2,950");

    await user.click(screen.getByTestId("wallet-load-submit"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes("/api/billing/wallet/topup") &&
            init?.method === "POST" &&
            String(init?.body ?? "").includes("250000"),
        ),
      ).toBe(true),
    );

    await user.click(screen.getByTestId("subscribe-upi-mandate-button"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes("/api/billing/subscriptions/mandate") &&
            init?.method === "POST",
        ),
      ).toBe(true),
    );

    const taxCard = screen.getByTestId("tax-filing-summary-card");
    expect(taxCard).toHaveTextContent("Orchestrum Technologies LLP");
    expect(taxCard).toHaveTextContent("09AANCM5923C1ZD");

    await user.click(screen.getByTestId("tax-summary-export-csv"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/api/billing/tax-summary/export"),
        ),
      ).toBe(true),
    );

    await user.click(screen.getByTestId("save-billing-profile-button"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes("/api/billing/account") && init?.method === "PATCH",
        ),
      ).toBe(true),
    );
  });

  it("handles active/paused UPI AutoPay mandate controls, pending invoice Pay Now & Email Link, receipt download, and checkout sync", async () => {
    const user = userEvent.setup();
    const baseFetch = fetchMock.getMockImplementation()!;
    let mandateState: "active" | "paused" = "active";

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/billing/current")) {
        return Promise.resolve(
          jsonResponse({
            ...currentBilling,
            subscription: {
              ...currentBilling.subscription,
              mandate_status: mandateState,
            },
          }),
        );
      }
      if (url.includes("/api/billing/subscriptions/mandate/pause")) {
        mandateState = "paused";
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      if (url.includes("/api/billing/subscriptions/mandate/resume")) {
        mandateState = "active";
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      if (url.includes("/api/billing/subscriptions/mandate/sync")) {
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      if (url.includes("/api/billing/subscriptions/mandate/cancel")) {
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      if (url.includes("/api/billing/invoices") && !url.includes("/download") && !url.includes("/receipt") && !url.includes("/pay-link") && !url.includes("/resend")) {
        return Promise.resolve(
          jsonResponse({
            invoices: [
              {
                id: "inv-pending",
                invoice_number: "CASEOPS/26-27/0002",
                invoice_type: "subscription",
                receipt_number: null,
                amount_minor: 100000,
                tax_amount_minor: 18000,
                total_amount_minor: 118000,
                amount_received_minor: 0,
                currency: "INR",
                status: "issued",
                issued_on: "2026-12-27",
                due_on: "2027-01-03",
                paid_on: null,
              },
              {
                id: "inv-paid",
                invoice_number: "CASEOPS/26-27/0001",
                invoice_type: "wallet_topup",
                receipt_number: "RCPT-2627-0001",
                amount_minor: 100000,
                tax_amount_minor: 18000,
                total_amount_minor: 118000,
                amount_received_minor: 118000,
                currency: "INR",
                status: "paid",
                issued_on: "2026-12-26",
                due_on: "2026-12-26",
                paid_on: "2026-12-26",
              },
            ],
          }),
        );
      }
      if (url.includes("/api/billing/invoices/inv-pending/pay-link")) {
        return Promise.resolve(
          jsonResponse({
            invoice_id: "inv-pending",
            invoice_number: "CASEOPS/26-27/0002",
            payment_link_url: null,
            amount_due_minor: 118000,
            provider_disabled: false,
            emailed: true,
          }),
        );
      }
      if (url.includes("/api/billing/invoices/inv-pending/resend")) {
        return Promise.resolve(
          jsonResponse({
            invoice_id: "inv-pending",
            invoice_number: "CASEOPS/26-27/0002",
            emailed: true,
            kind: "invoice_payment_link",
          }),
        );
      }
      if (url.includes("/api/billing/invoices/inv-paid/receipt")) {
        return Promise.resolve(
          new Response("%PDF-1.4\n", {
            status: 200,
            headers: {
              "content-type": "application/pdf",
              "content-disposition": 'attachment; filename="caseops-receipt.pdf"',
            },
          }),
        );
      }
      if (url.includes("/api/billing/checkout/chk-1/sync")) {
        return Promise.resolve(
          jsonResponse({
            id: "chk-1",
            checkout_type: "new_subscription",
            status: "paid",
            amount_minor: 199900,
            tax_amount_minor: 0,
            total_amount_minor: 199900,
            currency: "INR",
            provider: "pine_labs_plural",
            provider_checkout_url: null,
            provider_order_id: "pl-1",
            provider_disabled: false,
            next_action: "none",
            created_at: "2026-12-27T00:00:00Z",
            expires_at: "2026-12-27T01:00:00Z",
          }),
        );
      }
      if (url.includes("/api/billing/subscription/cancel")) {
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      return baseFetch(input, init);
    });

    renderWithQuery(<TenantBillingPage />);

    expect(await screen.findByTestId("upi-mandate-status-badge")).toHaveTextContent(
      "UPI AutoPay: Active",
    );

    await user.click(screen.getByRole("button", { name: /Pause UPI mandate/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Resume UPI mandate/i })).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: /Resume UPI mandate/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Pause UPI mandate/i })).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: /Sync mandate/i }));
    await user.click(screen.getByRole("button", { name: /Cancel mandate/i }));
    await user.click(screen.getByRole("button", { name: /Cancel at period end/i }));

    // Pending invoice Pay Now & Email Link + Paid invoice Receipt PDF
    await user.click(screen.getByTestId("saas-invoice-pay-inv-pending"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/api/billing/invoices/inv-pending/pay-link"),
        ),
      ).toBe(true),
    );

    await user.click(screen.getByTestId("saas-invoice-resend-inv-pending"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/api/billing/invoices/inv-pending/resend"),
        ),
      ).toBe(true),
    );

    await user.click(screen.getByTestId("saas-invoice-receipt-inv-paid"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/api/billing/invoices/inv-paid/receipt"),
        ),
      ).toBe(true),
    );

    // Export buttons + checkout sync
    await user.click(screen.getByRole("button", { name: /Payment export/i }));
    await user.click(screen.getByRole("button", { name: /Credit ledger export/i }));
    await user.selectOptions(screen.getByLabelText("Interval"), "year");
    await user.type(screen.getByLabelText(/Coupon code/i), "promo20");
    await user.click(screen.getByRole("button", { name: /Start checkout/i }));
    await user.click(await screen.findByRole("button", { name: /Sync backend status/i }));
    expect(
      await screen.findByText(/Payment verified by backend/i),
    ).toBeInTheDocument();
  });

  it("auto-syncs a pending checkout from return URL once and passes coupon code to UPI AutoPay mandate", async () => {
    const user = userEvent.setup();
    searchParamsMock.mockReturnValue(new URLSearchParams("checkout_session=chk-return-1"));
    const baseFetch = fetchMock.getMockImplementation()!;
    let syncCalls = 0;

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/billing/checkout/chk-return-1/sync") && init?.method === "POST") {
        syncCalls += 1;
        return Promise.resolve(
          jsonResponse({
            id: "chk-return-1",
            checkout_type: "new_subscription",
            status: "paid",
            amount_minor: 100000,
            tax_amount_minor: 18050,
            total_amount_minor: 118050,
            currency: "INR",
            provider: "pine_labs_plural",
            provider_checkout_url: null,
            provider_order_id: "pl-return-1",
            provider_disabled: false,
            next_action: "none",
            created_at: "2026-12-27T00:00:00Z",
            expires_at: "2026-12-27T01:00:00Z",
          }),
        );
      }
      if (url.includes("/api/billing/checkout/chk-return-1")) {
        return Promise.resolve(
          jsonResponse({
            id: "chk-return-1",
            checkout_type: "new_subscription",
            status: "pending",
            amount_minor: 100000,
            tax_amount_minor: 18050,
            total_amount_minor: 118050,
            currency: "INR",
            provider: "pine_labs_plural",
            provider_checkout_url: null,
            provider_order_id: "pl-return-1",
            provider_disabled: false,
            next_action: "redirect",
            created_at: "2026-12-27T00:00:00Z",
            expires_at: "2026-12-27T01:00:00Z",
          }),
        );
      }
      return baseFetch(input, init);
    });

    renderWithQuery(<TenantBillingPage />);

    expect(await screen.findByText(/Payment verified by backend/i)).toBeInTheDocument();
    expect(screen.getByText(/₹1,180\.5/)).toBeInTheDocument();
    expect(syncCalls).toBe(1);

    // Coupon code passes through to UPI AutoPay mandate
    await user.type(screen.getByLabelText(/Coupon code/i), "upi15");
    await user.click(screen.getByTestId("subscribe-upi-mandate-button"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes("/api/billing/subscriptions/mandate") &&
            init?.method === "POST" &&
            String(init?.body ?? "").includes('"coupon_code":"UPI15"'),
        ),
      ).toBe(true),
    );
  });

  it("supports Pay with Wallet when balance covers remaining due, disables with tooltip when insufficient, guards non-admin exports, and retries downloads via MFA step-up", async () => {
    const user = userEvent.setup();
    const baseFetch = fetchMock.getMockImplementation()!;
    let statementAttempts = 0;

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/billing/current")) {
        return Promise.resolve(
          jsonResponse({
            ...currentBilling,
            billing_account: {
              ...currentBilling.billing_account,
              wallet_balance_minor: 150000,
            },
          }),
        );
      }
      if (
        url.includes("/api/billing/invoices") &&
        !url.includes("/download") &&
        !url.includes("/receipt") &&
        !url.includes("/pay-link") &&
        !url.includes("/pay-with-wallet") &&
        !url.includes("/resend")
      ) {
        return Promise.resolve(
          jsonResponse({
            invoices: [
              {
                id: "inv-payable-ok",
                invoice_number: "CASEOPS/26-27/0010",
                invoice_type: "manual",
                receipt_number: null,
                amount_minor: 100000,
                tax_amount_minor: 18050,
                total_amount_minor: 118050,
                amount_received_minor: 0,
                currency: "INR",
                status: "issued",
                issued_on: "2026-12-27",
                due_on: "2027-01-03",
                paid_on: null,
              },
              {
                id: "inv-payable-high",
                invoice_number: "CASEOPS/26-27/0011",
                invoice_type: "manual",
                receipt_number: null,
                amount_minor: 500000,
                tax_amount_minor: 90000,
                total_amount_minor: 590000,
                amount_received_minor: 0,
                currency: "INR",
                status: "issued",
                issued_on: "2026-12-27",
                due_on: "2027-01-03",
                paid_on: null,
              },
            ],
          }),
        );
      }
      if (url.includes("/api/billing/statement") && !url.includes("format=pdf")) {
        statementAttempts += 1;
        if (statementAttempts === 1) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                detail: "Complete MFA step-up to continue. Purpose: billing_export.",
                type: "mfa_step_up_required",
              }),
              { status: 403, headers: { "content-type": "application/problem+json" } },
            ),
          );
        }
      }
      return baseFetch(input, init);
    });

    renderWithQuery(<TenantBillingPage />);

    const okBtn = await screen.findByTestId("saas-invoice-pay-wallet-inv-payable-ok");
    const highBtn = screen.getByTestId("saas-invoice-pay-wallet-inv-payable-high");
    expect(okBtn).toBeEnabled();
    expect(highBtn).toBeDisabled();
    expect(highBtn).toHaveAttribute("title", expect.stringMatching(/lower than remaining due/i));
    expect(screen.getByText("₹1,180.5")).toBeInTheDocument();
    expect(screen.getByText(/incl\. ₹180\.5 GST/)).toBeInTheDocument();

    await user.click(okBtn);
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes("/api/billing/invoices/inv-payable-ok/pay-with-wallet") &&
            init?.method === "POST",
        ),
      ).toBe(true),
    );

    // MFA step-up retry on Statement CSV
    await user.click(screen.getByRole("button", { name: /^Statement CSV$/i }));
    await screen.findByTestId("billing-step-up-modal");
    await user.type(screen.getByTestId("billing-step-up-code-input"), "123456");
    await user.click(screen.getByTestId("billing-step-up-submit"));
    await waitFor(() => expect(statementAttempts).toBe(2));
  });

  it("disables download, export, and cancellation actions when !canAdmin", async () => {
    capabilityMock.mockReturnValue(false);
    renderWithQuery(<TenantBillingPage />);

    expect(await screen.findByText("Billing access required")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Cancel at period end/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Statement CSV$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Statement PDF$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Payment export/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Credit ledger export/i })).toBeDisabled();
    expect(await screen.findByRole("button", { name: /^Invoice$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^JSON$/i })).toBeDisabled();
  });

  it("deep-links ?pay_invoice to a 1-click payment banner with keyboard focus and row highlight", async () => {
    const user = userEvent.setup();
    const baseFetch = fetchMock.getMockImplementation()!;
    searchParamsMock.mockReturnValue(new URLSearchParams("pay_invoice=inv-direct-1"));
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/billing/current")) {
        return Promise.resolve(
          jsonResponse({
            ...currentBilling,
            billing_account: {
              ...currentBilling.billing_account,
              wallet_balance_minor: 500000,
            },
          }),
        );
      }
      if (
        url.endsWith("/api/billing/invoices") &&
        (!init?.method || init.method === "GET")
      ) {
        return Promise.resolve(
          jsonResponse({
            invoices: [
              {
                id: "inv-direct-1",
                invoice_number: "CO-INV-2027-001",
                invoice_type: "manual",
                receipt_number: null,
                amount_minor: 100000,
                tax_amount_minor: 18000,
                total_amount_minor: 118000,
                amount_received_minor: 0,
                currency: "INR",
                status: "issued",
                issued_on: "2027-01-01",
                due_on: "2027-01-05",
                paid_on: null,
              },
            ],
          }),
        );
      }
      return baseFetch(input, init);
    });

    renderWithQuery(<TenantBillingPage />);

    const banner = await screen.findByTestId("direct-pay-invoice-banner");
    expect(banner).toHaveTextContent("Pending invoice ready to pay: CO-INV-2027-001");
    expect(banner).toHaveTextContent("₹1,180");
    await waitFor(() => expect(banner).toHaveFocus());

    const table = screen.getByTestId("saas-invoices-table");
    expect(table.querySelector('tr[data-highlighted-invoice="true"]')).not.toBeNull();

    await user.click(screen.getByTestId("direct-pay-invoice-wallet"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes("/api/billing/invoices/inv-direct-1/pay-with-wallet") &&
            init?.method === "POST",
        ),
      ).toBe(true),
    );

    await user.click(screen.getByTestId("direct-pay-invoice-online"));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) =>
            String(input).includes("/api/billing/invoices/inv-direct-1/pay-link") &&
            init?.method === "POST",
        ),
      ).toBe(true),
    );
  });

  it("deep-links ?pay_invoice on an already paid invoice to receipt download, and transfers focus for ?action=topup and ?section=mandate", async () => {
    searchParamsMock.mockReturnValue(new URLSearchParams("pay_invoice=inv-1"));
    const { unmount } = renderWithQuery(<TenantBillingPage />);

    const paidBanner = await screen.findByTestId("direct-pay-invoice-paid-banner");
    expect(paidBanner).toHaveTextContent("Invoice settled:");
    expect(screen.getByTestId("direct-pay-invoice-receipt")).toBeInTheDocument();
    await waitFor(() => expect(paidBanner).toHaveFocus());
    unmount();

    searchParamsMock.mockReturnValue(new URLSearchParams("action=topup"));
    const topupView = renderWithQuery(<TenantBillingPage />);
    const topupInput = await screen.findByLabelText(/Wallet credit amount/i);
    await waitFor(() => expect(topupInput).toHaveFocus());
    topupView.unmount();

    searchParamsMock.mockReturnValue(new URLSearchParams("section=mandate"));
    renderWithQuery(<TenantBillingPage />);
    await screen.findByText(/Current plan & UPI AutoPay/i);
    await waitFor(() => expect(document.getElementById("mandate")).toHaveFocus());
  });
});
