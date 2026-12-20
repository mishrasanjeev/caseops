import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  completeMfaStepUpMock,
  disableMfaMock,
  fetchAccountSecurityMock,
  regenerateMfaRecoveryCodesMock,
  startMfaEnrollmentMock,
  verifyMfaEnrollmentMock,
  routerReplaceMock,
  searchParamsGetMock,
} = vi.hoisted(() => ({
  completeMfaStepUpMock: vi.fn(),
  disableMfaMock: vi.fn(),
  fetchAccountSecurityMock: vi.fn(),
  regenerateMfaRecoveryCodesMock: vi.fn(),
  startMfaEnrollmentMock: vi.fn(),
  verifyMfaEnrollmentMock: vi.fn(),
  routerReplaceMock: vi.fn(),
  searchParamsGetMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplaceMock }),
  useSearchParams: () => ({ get: searchParamsGetMock }),
}));

vi.mock("@/lib/api/endpoints", () => ({
  completeMfaStepUp: completeMfaStepUpMock,
  disableMfa: disableMfaMock,
  fetchAccountSecurity: fetchAccountSecurityMock,
  regenerateMfaRecoveryCodes: regenerateMfaRecoveryCodesMock,
  startMfaEnrollment: startMfaEnrollmentMock,
  verifyMfaEnrollment: verifyMfaEnrollmentMock,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { AccountSecurityWorkspace } from "./AccountSecurityWorkspace";

function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const BASE_STATUS = {
  mfa_status: "not_enrolled" as const,
  mfa_required: true,
  mfa_enforced_at: "2026-06-16T00:00:00Z",
  grace_period_ends_at: "2026-06-16T00:00:00Z",
  recent_step_up_expires_at: null,
  recovery_codes_remaining: 0,
  platform_admin_required: true,
  tenant_admin_required: false,
  all_users_required: false,
};

describe("AccountSecurityWorkspace", () => {
  beforeEach(() => {
    completeMfaStepUpMock.mockReset();
    disableMfaMock.mockReset();
    fetchAccountSecurityMock.mockReset();
    regenerateMfaRecoveryCodesMock.mockReset();
    startMfaEnrollmentMock.mockReset();
    verifyMfaEnrollmentMock.mockReset();
    routerReplaceMock.mockReset();
    searchParamsGetMock.mockReset();
    searchParamsGetMock.mockReturnValue(null);
    startMfaEnrollmentMock.mockResolvedValue({
      enrollment_id: "enroll-1",
      secret: "JBSWY3DPEHPK3PXP",
      otpauth_url: "otpauth://totp/CaseOps:owner@example.com",
      qr_svg: "<svg></svg>",
      status: "pending",
    });
    verifyMfaEnrollmentMock.mockResolvedValue({
      status: "enrolled",
      recovery_codes: ["caseops-111111", "caseops-222222"],
    });
    completeMfaStepUpMock.mockResolvedValue({
      status: "verified",
      expires_at: "2026-06-09T00:15:00Z",
    });
    regenerateMfaRecoveryCodesMock.mockResolvedValue({
      recovery_codes: ["caseops-333333"],
    });
    disableMfaMock.mockResolvedValue(undefined);
  });

  it("hides step-up, recovery regeneration, and disable cards when MFA is not enrolled", async () => {
    fetchAccountSecurityMock.mockResolvedValue(BASE_STATUS);
    renderWithQuery(<AccountSecurityWorkspace inAppShell />);

    expect(await screen.findByTestId("mfa-enroll-card")).toBeInTheDocument();
    expect(screen.getByTestId("account-security-in-app")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /back to workspace/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId("mfa-step-up-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mfa-recovery-codes-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mfa-disable-card")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("MFA verification code")).not.toBeInTheDocument();
  });

  it("shows the verification input and Verify enrollment button immediately when mfa_status is pending", async () => {
    fetchAccountSecurityMock.mockResolvedValue({ ...BASE_STATUS, mfa_status: "pending" });
    renderWithQuery(<AccountSecurityWorkspace />);

    expect(await screen.findByTestId("mfa-enroll-card")).toBeInTheDocument();
    expect(screen.getByLabelText("MFA verification code")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /verify enrollment/i })).toBeInTheDocument();
    expect(screen.queryByTestId("mfa-step-up-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mfa-disable-card")).not.toBeInTheDocument();
  });

  it("reveals active MFA management cards and requires ConfirmDialog confirmation before disabling MFA", async () => {
    let currentStatus: "enrolled" | "disabled" = "enrolled";
    fetchAccountSecurityMock.mockImplementation(async () => ({
      ...BASE_STATUS,
      mfa_status: currentStatus,
      recovery_codes_remaining: currentStatus === "enrolled" ? 5 : 0,
    }));
    disableMfaMock.mockImplementation(async () => {
      currentStatus = "disabled";
    });

    const user = userEvent.setup();
    renderWithQuery(<AccountSecurityWorkspace inAppShell />);

    expect(await screen.findByTestId("mfa-step-up-card")).toBeInTheDocument();
    expect(screen.getByTestId("mfa-recovery-codes-card")).toBeInTheDocument();
    expect(screen.getByTestId("mfa-disable-card")).toBeInTheDocument();
    expect(screen.queryByTestId("mfa-enroll-card")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("MFA disable code"), "123456");
    await user.click(screen.getByRole("button", { name: /disable mfa/i }));

    // ConfirmDialog opens and does not invoke disableMfa until confirmed.
    const dialog = await screen.findByTestId("mfa-disable-confirm-dialog");
    expect(disableMfaMock).not.toHaveBeenCalled();

    await user.click(within(dialog).getByTestId("mfa-disable-confirm-dialog-cancel"));
    await waitFor(() =>
      expect(screen.queryByTestId("mfa-disable-confirm-dialog")).not.toBeInTheDocument(),
    );
    expect(disableMfaMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /disable mfa/i }));
    const confirmDialog = await screen.findByTestId("mfa-disable-confirm-dialog");
    await user.click(within(confirmDialog).getByTestId("mfa-disable-confirm-dialog-confirm"));

    await waitFor(() => expect(disableMfaMock).toHaveBeenCalledTimes(1));
    expect(disableMfaMock.mock.calls[0][0]).toEqual({
      code: "123456",
      reason: "User requested MFA reset",
    });
    expect(await screen.findByTestId("mfa-enroll-card")).toBeInTheDocument();
    expect(screen.queryByTestId("mfa-disable-card")).not.toBeInTheDocument();
  });
});
