import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock, toastSuccessMock, toastErrorMock, toastWarningMock } = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastWarningMock: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
    warning: toastWarningMock,
  },
}));

import PlatformProviderEventsPage from "@/app/app/platform-admin/provider-events/page";
import { jsonResponse, mockBillingFetch, providerEvents } from "@/test/billing-fixtures";

function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("PlatformProviderEventsPage", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    capabilityMock.mockReturnValue(true);
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
    toastWarningMock.mockReset();
    fetchMock.mockReset();
    mockBillingFetch(fetchMock);
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("filters by query and processing_status, renders Retries & Error columns, and handles processed/ignored/failed reprocess outcomes", async () => {
    const user = userEvent.setup();
    const baseFetch = fetchMock.getMockImplementation()!;
    let reprocessCount = 0;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/platform-admin/provider-events/evt-1/reprocess")) {
        reprocessCount += 1;
        if (reprocessCount === 1) {
          return Promise.resolve(
            jsonResponse({ id: "evt-1", status: "processed", retry_count: 1, error: null }),
          );
        }
        if (reprocessCount === 2) {
          return Promise.resolve(
            jsonResponse({
              id: "evt-1",
              status: "ignored",
              retry_count: 2,
              error: "No matching SaaS payment order found.",
            }),
          );
        }
        return Promise.resolve(
          jsonResponse({
            id: "evt-1",
            status: "failed",
            retry_count: 3,
            error: "Gateway timeout",
          }),
        );
      }
      if (url.includes("/api/platform-admin/provider-events")) {
        return Promise.resolve(
          jsonResponse({
            events: [
              {
                ...providerEvents.events[0],
                retry_count: 2,
                error_message: "Transient webhook timeout",
              },
            ],
          }),
        );
      }
      return baseFetch(input, init);
    });

    renderWithQuery(<PlatformProviderEventsPage />);

    expect(await screen.findByText("ORDER_PROCESSED")).toBeInTheDocument();
    expect(screen.getByText("Transient webhook timeout")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Processing status"), "failed");
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("processing_status=failed"),
        ),
      ).toBe(true),
    );

    await user.type(screen.getByLabelText("Search"), "order-1");
    await user.click(screen.getByRole("button", { name: /^Search$/i }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes("/api/platform-admin/provider-events?q=order-1&processing_status=failed"),
        ),
      ).toBe(true),
    );

    // 1st reprocess -> processed
    await user.click(screen.getByRole("button", { name: /reprocess/i }));
    await waitFor(() =>
      expect(toastSuccessMock).toHaveBeenCalledWith("Provider event reprocessed successfully."),
    );

    // 2nd reprocess -> ignored
    await user.click(screen.getByRole("button", { name: /reprocess/i }));
    await waitFor(() =>
      expect(toastWarningMock).toHaveBeenCalledWith(
        "Reprocess ignored: No matching SaaS payment order found.",
      ),
    );

    // 3rd reprocess -> failed
    await user.click(screen.getByRole("button", { name: /reprocess/i }));
    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith("Reprocess failed: Gateway timeout"),
    );
  });

  it("denies non-founder users before loading provider events", () => {
    capabilityMock.mockReturnValue(false);
    renderWithQuery(<PlatformProviderEventsPage />);

    expect(screen.getByText("Access denied")).toBeInTheDocument();
  });
});
