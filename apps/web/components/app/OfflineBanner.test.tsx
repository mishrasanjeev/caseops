import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { OfflineBanner } from "@/components/app/OfflineBanner";
import { NetworkError } from "@/lib/api/config";

describe("OfflineBanner", () => {
  const originalOnLine = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");

  function setOnLine(value: boolean) {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => value,
    });
  }

  beforeEach(() => {
    setOnLine(true);
  });

  afterEach(() => {
    if (originalOnLine) {
      Object.defineProperty(navigator, "onLine", originalOnLine);
    } else {
      setOnLine(true);
    }
  });

  it("renders nothing when online and queries are healthy, then toggles on offline/online events", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <OfflineBanner />
      </QueryClientProvider>,
    );

    expect(screen.queryByTestId("offline-banner")).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByTestId("offline-banner")).toHaveTextContent(
      /You're offline\. Changes won't save until your connection comes back\./,
    );

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(screen.queryByTestId("offline-banner")).not.toBeInTheDocument();
  });

  it("shows offline immediately when navigator.onLine starts false", () => {
    setOnLine(false);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <OfflineBanner />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("offline-banner")).toHaveTextContent(/You're offline/);
  });

  it("shows API-unreachable banner on NetworkError and hides it once a fresh query succeeds", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <OfflineBanner />
      </QueryClientProvider>,
    );

    // Non-network error does not show the banner
    await act(async () => {
      await client
        .fetchQuery({
          queryKey: ["non-network"],
          queryFn: async () => {
            throw new Error("Validation failed");
          },
        })
        .catch(() => undefined);
    });
    expect(screen.queryByTestId("offline-banner")).not.toBeInTheDocument();

    // NetworkError flips banner on
    await act(async () => {
      await client
        .fetchQuery({
          queryKey: ["network-fail"],
          queryFn: async () => {
            throw new NetworkError("API down", new Error("ECONNREFUSED"));
          },
        })
        .catch(() => undefined);
    });
    expect(screen.getByTestId("offline-banner")).toHaveTextContent(
      /Workspace API is unreachable\. Retrying…/,
    );

    // A fresh successful query suppresses the banner
    await act(async () => {
      await client.fetchQuery({
        queryKey: ["healthy-ping"],
        queryFn: async () => ({ ok: true }),
      });
    });
    expect(screen.queryByTestId("offline-banner")).not.toBeInTheDocument();
  });
});
