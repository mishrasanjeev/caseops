import { defaultScheduler, notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock } = vi.hoisted(() => ({ capabilityMock: vi.fn() }));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));

import TenantIntegrationsPage from "@/app/app/admin/integrations/page";
import { mockBillingFetch, tenantIntegrationHealth } from "@/test/billing-fixtures";

function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("TenantIntegrationsPage", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    capabilityMock.mockReturnValue(true);
    fetchMock.mockReset();
    mockBillingFetch(fetchMock);
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("blocks non-admin callers before fetching integrations", () => {
    capabilityMock.mockReturnValue(false);
    renderWithQuery(<TenantIntegrationsPage />);

    expect(screen.getByText("Workspace admin required")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sequences initial connector reads instead of cold-starting a request burst", async () => {
    expect(vi.isFakeTimers()).toBe(false);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const notifications: Array<() => void> = [];
    notifyManager.setScheduler((callback) => {
      expect(notifications.length).toBeLessThan(8);
      notifications.push(callback);
    });
    let view: ReturnType<typeof render> | undefined;
    try {
      view = render(<QueryClientProvider client={client}><TenantIntegrationsPage /></QueryClientProvider>);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]?.[0]).toEqual(
        expect.stringContaining("/api/admin/integrations"),
      );
      const phases = [
        ["admin", "integrations"],
        ["admin", "integrations", "health"],
        ["admin", "google-workspace-configuration"],
        ["drive", "google", "status"],
      ];
      for (const [index, queryKey] of phases.entries()) {
        const query = client.getQueryCache().find({ queryKey, exact: true });
        expect(query?.promise).toBeDefined();
        await act(async () => { await query!.promise; });
        expect(client.getQueryState(queryKey)?.status).toBe("success");
        expect(fetchMock).toHaveBeenCalledTimes(index + 1);
        expect(notifications.length).toBeGreaterThan(0);
        if (index < 3) {
          expect(screen.queryByTestId("google-workspace-configuration")).not.toBeInTheDocument();
        }
        console.info("ADMIN_QUERY_DELIVERY_CONTROL", {
          phase: index, cacheStatus: client.getQueryState(queryKey)?.status,
          queuedNotifications: notifications.length, requestCount: fetchMock.mock.calls.length,
        });
        // A settled cache entry does not yet deliver the next query's enablement.
        await act(async () => { notifications.splice(0).forEach((callback) => callback()); });
      }
      expect(notifications).toHaveLength(0);
      await screen.findByTestId("google-workspace-configuration");
      await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(4));
      const firstFourPaths = fetchMock.mock.calls.slice(0, 4).map(([url]) =>
        new URL(String(url)).pathname,
      );
      expect(firstFourPaths).toEqual([
        "/api/admin/integrations",
        "/api/admin/integrations/health",
        "/api/admin/google-workspace-configuration",
        "/api/drive/google/status",
      ]);
    } finally {
      try { view?.unmount(); } finally {
        try { client.clear(); } finally {
          notifications.length = 0;
          notifyManager.setScheduler(defaultScheduler);
        }
      }
    }
    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });

  it("renders tenant-safe connector readiness without internal labels", async () => {
    renderWithQuery(<TenantIntegrationsPage />);

    expect(
      await screen.findByTestId("google-workspace-configuration"),
    ).toBeInTheDocument();
    expect(screen.getByText("Google Workspace configuration")).toBeInTheDocument();
    const configuration = within(screen.getByTestId("google-workspace-configuration"));
    expect(configuration.getByText("openid", { exact: true })).toBeInTheDocument();
    expect(configuration.getByText("email", { exact: true })).toBeInTheDocument();
    expect(
      screen.getByText("Tenant-owned OAuth setup for Calendar, Gmail, and Drive."),
    ).toBeInTheDocument();
    expect(screen.getByTestId("google-workspace-machine-controls")).toHaveTextContent(
      "provider-delivery-retry/v1",
    );
    expect(
      screen.queryByRole("checkbox", { name: /webhook runbook|redaction rules/i }),
    ).not.toBeInTheDocument();
    expect(await screen.findByTestId("google-workspace-setup")).toBeInTheDocument();
    expect(screen.getByText("Google Workspace")).toBeInTheDocument();
    expect(screen.getByTestId("google-workspace-google_calendar")).toHaveTextContent(
      "Calendar",
    );
    expect(screen.getByTestId("google-workspace-gmail")).toHaveTextContent("Gmail");
    expect(screen.getByTestId("google-workspace-google_drive")).toHaveTextContent(
      "Drive",
    );
    fireEvent.click(screen.getByTestId("google-drive-list-files"));
    expect(await screen.findByText("Signed vakalatnama.pdf")).toBeInTheDocument();
    expect(await screen.findByText("Pine Labs Plural")).toBeInTheDocument();
    expect(screen.getByText("SendGrid")).toBeInTheDocument();
    expect(screen.queryByText(/gross profit/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/gross margin/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/internal cost/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/payment MDR/i)).not.toBeInTheDocument();
  });

  it("separates configured state from provider outcomes and local refresh time", async () => {
    const defaultImplementation = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/api/admin/integrations/health")) {
        return new Response(JSON.stringify({
          ...tenantIntegrationHealth,
          health: [{
            ...tenantIntegrationHealth.health[0],
            provider: "configured-only-provider",
            configured_state: "configured",
            connected_state: "configured",
            last_attempted_at: "2026-09-18T10:00:00Z",
            last_success_at: "2026-09-18T09:00:00Z",
            last_failure_at: "2026-09-18T10:00:00Z",
            last_checked_at: "2026-09-19T11:00:00Z",
          }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return defaultImplementation!(input, init);
    });

    renderWithQuery(<TenantIntegrationsPage />);

    expect(await screen.findByText("Configuration is not a confirmed provider connection.")).toBeInTheDocument();
    expect(screen.getByText(/provider attempt/)).toBeInTheDocument();
    expect(screen.getByText(/last success/)).toBeInTheDocument();
    expect(screen.getByText(/last failure/)).toBeInTheDocument();
    expect(screen.getByText(/local refresh/)).toBeInTheDocument();
  });

  it("saves and tests tenant Google Workspace configuration from the UI", async () => {
    renderWithQuery(<TenantIntegrationsPage />);

    const clientId = await screen.findByTestId("google-workspace-client-id");
    fireEvent.change(clientId, { target: { value: "new-google-client" } });
    fireEvent.change(screen.getByTestId("google-workspace-client-secret"), {
      target: { value: "new-google-secret" },
    });
    fireEvent.change(screen.getByTestId("google-calendar-redirect-uri"), {
      target: { value: "https://tenant.example/calendar/callback" },
    });
    fireEvent.change(screen.getByTestId("gmail-redirect-uri"), {
      target: { value: "https://tenant.example/gmail/callback" },
    });
    fireEvent.change(screen.getByTestId("google-drive-redirect-uri"), {
      target: { value: "https://tenant.example/drive/callback" },
    });
    fireEvent.click(screen.getByTestId("google-workspace-save"));

    await screen.findByText("Google Workspace");
    await waitFor(() => {
      const saveCall = fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url).includes("/api/admin/google-workspace-configuration") &&
          init?.method === "PATCH",
      );
      expect(saveCall).toBeTruthy();
      const body = JSON.parse(String(saveCall?.[1]?.body));
      expect(body).toEqual(
        expect.objectContaining({
          client_id: "new-google-client",
          client_secret: "new-google-secret",
          calendar_redirect_uri: "https://tenant.example/calendar/callback",
          gmail_redirect_uri: "https://tenant.example/gmail/callback",
          drive_redirect_uri: "https://tenant.example/drive/callback",
        }),
      );
      expect(body).not.toHaveProperty("webhook_runbook_approved");
      expect(body).not.toHaveProperty("redaction_rules_approved");
    });

    fireEvent.click(screen.getByTestId("google-workspace-test"));
    expect(await screen.findByTestId("google-workspace-test-results")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/admin/google-workspace-configuration/test"),
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  it("renders the shared integration connectors cross-navigation bar with Integrations active", async () => {
    renderWithQuery(<TenantIntegrationsPage />);

    const nav = await screen.findByTestId("admin-integrations-subnav");
    expect(within(nav).getByRole("link", { name: "Integrations" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getByRole("link", { name: "Microsoft 365" })).toHaveAttribute(
      "href",
      "/app/admin/microsoft365",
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

