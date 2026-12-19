import { useQueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/use-session", () => ({
  SessionProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="session-provider">{children}</div>
  ),
}));

vi.mock("sonner", () => ({
  Toaster: ({ theme, position }: { theme?: string; position?: string }) => (
    <div data-testid="sonner-toaster" data-theme={theme} data-position={position} />
  ),
}));

import { AppProviders } from "@/lib/providers";

function Probe() {
  const client = useQueryClient();
  const opts = client.getDefaultOptions();
  return (
    <div
      data-testid="query-probe"
      data-stale={String(opts.queries?.staleTime)}
      data-retry={String(opts.queries?.retry)}
      data-mutation-retry={String(opts.mutations?.retry)}
    />
  );
}

describe("AppProviders", () => {
  it("provides QueryClient defaults, product surface marker, SessionProvider, and light Toaster", () => {
    const { container } = render(
      <AppProviders>
        <Probe />
      </AppProviders>,
    );

    expect(container.querySelector("[data-product-surface]")).toHaveAttribute("hidden");
    expect(screen.getByTestId("session-provider")).toBeInTheDocument();
    expect(screen.getByTestId("query-probe")).toHaveAttribute("data-stale", "30000");
    expect(screen.getByTestId("query-probe")).toHaveAttribute("data-retry", "1");
    expect(screen.getByTestId("query-probe")).toHaveAttribute("data-mutation-retry", "0");
    expect(screen.getByTestId("sonner-toaster")).toHaveAttribute("data-theme", "light");
    expect(screen.getByTestId("sonner-toaster")).toHaveAttribute("data-position", "top-right");
  });
});
