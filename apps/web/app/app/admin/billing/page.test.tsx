import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock } = vi.hoisted(() => ({ capabilityMock: vi.fn() }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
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
  toast: { success: vi.fn(), error: vi.fn() },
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
});
