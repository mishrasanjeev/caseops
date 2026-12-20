import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchAccountSecurityMock, redirectMock } = vi.hoisted(() => ({
  fetchAccountSecurityMock: vi.fn(),
  redirectMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: redirectMock,
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => ({ get: () => null }),
}));

vi.mock("@/lib/api/endpoints", () => ({
  completeMfaStepUp: vi.fn(),
  disableMfa: vi.fn(),
  fetchAccountSecurity: fetchAccountSecurityMock,
  regenerateMfaRecoveryCodes: vi.fn(),
  startMfaEnrollment: vi.fn(),
  verifyMfaEnrollment: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import AppAccountSecurityPage from "@/app/app/account/security/page";

function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("AppAccountSecurityPage", () => {
  beforeEach(() => {
    fetchAccountSecurityMock.mockReset();
    redirectMock.mockReset();
    fetchAccountSecurityMock.mockResolvedValue({
      mfa_status: "not_enrolled",
      mfa_required: false,
      mfa_enforced_at: null,
      grace_period_ends_at: null,
      recent_step_up_expires_at: null,
      recovery_codes_remaining: 0,
      platform_admin_required: false,
      tenant_admin_required: false,
      all_users_required: false,
    });
  });

  it("renders AccountSecurityWorkspace directly inside the /app shell without redirecting", async () => {
    renderWithQuery(<AppAccountSecurityPage />);

    expect(redirectMock).not.toHaveBeenCalled();
    expect(await screen.findByTestId("account-security-in-app")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Security" })).toBeInTheDocument();
    expect(await screen.findByTestId("mfa-enroll-card")).toBeInTheDocument();
    expect(screen.queryByTestId("mfa-step-up-card")).not.toBeInTheDocument();
  });
});
