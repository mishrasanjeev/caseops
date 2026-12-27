import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchNotificationPreferencesMock = vi.fn();
const updateUserNotificationPreferencesMock = vi.fn();

vi.mock("@/lib/api/endpoints", () => ({
  fetchNotificationPreferences: (...args: unknown[]) => fetchNotificationPreferencesMock(...args),
  updateUserNotificationPreferences: (...args: unknown[]) =>
    updateUserNotificationPreferencesMock(...args),
}));

vi.mock("@/components/app/PhoneChannelPreferences", () => ({
  PhoneChannelPreferences: () => <div data-testid="phone-prefs-stub" />,
}));

vi.mock("@/components/app/HubViews", () => ({
  SettingsViews: () => <div data-testid="settings-views-stub" />,
}));

import NotificationPreferencesPage from "./page";

describe("NotificationPreferencesPage", () => {
  beforeEach(() => {
    fetchNotificationPreferencesMock.mockReset();
    updateUserNotificationPreferencesMock.mockReset();
  });

  it("renders channels, categories, and status badges in proper sentence case", async () => {
    fetchNotificationPreferencesMock.mockResolvedValue({
      provider_configured: { in_app: true, email: false },
      user: {
        channels: {
          in_app: { enabled: true, external_delivery_enabled: false },
          email: { enabled: true, external_delivery_enabled: false },
        },
        event_categories: {
          hearing_updates: true,
          tracked_case_changes: true,
          compliance_deadlines: true,
          billing_credit_warnings: true,
          connector_failures: true,
          document_processing_failures: true,
          provider_operation_failures: false,
        },
      },
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <NotificationPreferencesPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Hearing updates")).toBeInTheDocument();
    expect(screen.getByText("Tracked case changes")).toBeInTheDocument();
    expect(screen.getByText("Compliance deadlines")).toBeInTheDocument();
    expect(screen.getByText("Billing credit warnings")).toBeInTheDocument();
    expect(screen.getByText("Connector failures")).toBeInTheDocument();
    expect(screen.getByText("Document processing failures")).toBeInTheDocument();
    expect(screen.getByText("Provider operation failures")).toBeInTheDocument();

    expect(screen.getAllByText("In-app").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Email")).toBeInTheDocument();
    expect(screen.getByText("Configured")).toBeInTheDocument();
    expect(screen.getByText("Disabled")).toBeInTheDocument();
    expect(screen.getByText("External blocked")).toBeInTheDocument();
    expect(screen.getAllByText("On")).toHaveLength(6);
    expect(screen.getByText("Off")).toBeInTheDocument();

    expect(screen.queryByText("hearing updates")).not.toBeInTheDocument();
    expect(screen.queryByText("on")).not.toBeInTheDocument();
    expect(screen.queryByText("off")).not.toBeInTheDocument();
    expect(screen.queryByText("in app")).not.toBeInTheDocument();
  });
});
