import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchM365Mock } = vi.hoisted(() => ({
  fetchM365Mock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchMicrosoft365TenantConfiguration: fetchM365Mock,
  testMicrosoft365TenantConfiguration: vi.fn(),
  updateMicrosoft365TenantConfiguration: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import Microsoft365AdminPage from "./page";

describe("Microsoft365AdminPage", () => {
  beforeEach(() => {
    fetchM365Mock.mockReset();
    fetchM365Mock.mockReturnValue(new Promise(() => undefined));
  });

  it("exports the Microsoft 365 tenant setup page and renders the integration connectors cross-nav", () => {
    expect(Microsoft365AdminPage).toBeTypeOf("function");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <Microsoft365AdminPage />
      </QueryClientProvider>,
    );

    const nav = screen.getByTestId("admin-integrations-subnav");
    expect(within(nav).getByRole("link", { name: "Integrations" })).toHaveAttribute(
      "href",
      "/app/admin/integrations",
    );
    expect(within(nav).getByRole("link", { name: "Microsoft 365" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getByRole("link", { name: "Outlook Calendar Sync" })).toHaveAttribute(
      "href",
      "/app/admin/outlook",
    );
    expect(within(nav).getByRole("link", { name: "DMS & Word Add-in" })).toHaveAttribute(
      "href",
      "/app/admin/enterprise-connectors",
    );
  });
});
