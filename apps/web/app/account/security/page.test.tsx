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

import AccountSecurityPage from "@/app/account/security/page";

function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("AccountSecurityPage", () => {
  let mfaStatus: "not_enrolled" | "pending" | "enrolled" | "disabled";

  beforeEach(() => {
    mfaStatus = "not_enrolled";
    completeMfaStepUpMock.mockReset();
    disableMfaMock.mockReset();
    fetchAccountSecurityMock.mockReset();
    regenerateMfaRecoveryCodesMock.mockReset();
    startMfaEnrollmentMock.mockReset();
    verifyMfaEnrollmentMock.mockReset();
    routerReplaceMock.mockReset();
    searchParamsGetMock.mockReset();
    searchParamsGetMock.mockImplementation((key: string) =>
      key === "next" ? "/app/matters" : null,
    );
    fetchAccountSecurityMock.mockImplementation(async () => ({
      mfa_status: mfaStatus,
      mfa_required: true,
      mfa_enforced_at: "2026-06-16T00:00:00Z",
      grace_period_ends_at: "2026-06-16T00:00:00Z",
      recent_step_up_expires_at: null,
      recovery_codes_remaining: mfaStatus === "enrolled" ? 2 : 0,
      platform_admin_required: true,
      tenant_admin_required: false,
      all_users_required: false,
    }));
    startMfaEnrollmentMock.mockResolvedValue({
      enrollment_id: "enroll-1",
      secret: "JBSWY3DPEHPK3PXP",
      otpauth_url: "otpauth://totp/CaseOps:owner@example.com",
      qr_svg: "<svg></svg>",
      status: "pending",
    });
    verifyMfaEnrollmentMock.mockImplementation(async () => {
      mfaStatus = "enrolled";
      return {
        status: "enrolled",
        recovery_codes: ["caseops-111111", "caseops-222222"],
      };
    });
    completeMfaStepUpMock.mockResolvedValue({
      status: "verified",
      expires_at: "2026-06-09T00:15:00Z",
    });
    regenerateMfaRecoveryCodesMock.mockResolvedValue({
      recovery_codes: ["caseops-333333"],
    });
    disableMfaMock.mockImplementation(async () => {
      mfaStatus = "disabled";
    });
  });

  it("progressively enrolls MFA, reveals active step-up/recovery/disable controls, and confirms disable", async () => {
    const user = userEvent.setup();
    renderWithQuery(<AccountSecurityPage />);

    expect(await screen.findByText("MFA status")).toBeInTheDocument();
    expect(await screen.findByText("Not enrolled")).toBeInTheDocument();
    expect(screen.queryByText("not_enrolled")).not.toBeInTheDocument();
    expect(screen.getByTestId("mfa-enroll-card")).toBeInTheDocument();
    expect(screen.queryByTestId("mfa-step-up-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mfa-disable-card")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /start enrollment/i }));
    expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /totp enrollment qr code/i })).toHaveAttribute(
      "src",
      expect.stringMatching(/^data:image\/svg\+xml;charset=utf-8,/),
    );
    await user.type(screen.getByLabelText("MFA verification code"), "123456");
    await user.click(screen.getByRole("button", { name: /verify enrollment/i }));
    expect(await screen.findByText("caseops-111111")).toBeInTheDocument();
    expect(screen.queryByTestId("mfa-enroll-card")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /continue to workspace/i }));
    expect(routerReplaceMock).toHaveBeenCalledWith("/app/matters");

    await user.type(screen.getByLabelText("Step-up code"), "654321");
    await user.click(screen.getByRole("button", { name: /verify step-up/i }));
    expect(completeMfaStepUpMock.mock.calls[0][0]).toEqual({
      code: "654321",
      purpose: "step_up",
    });

    await user.click(screen.getByRole("button", { name: /regenerate recovery codes/i }));
    expect(await screen.findByText("caseops-333333")).toBeInTheDocument();

    await user.type(screen.getByLabelText("MFA disable code"), "123456");
    await user.click(screen.getByRole("button", { name: /disable mfa/i }));
    const dialog = await screen.findByTestId("mfa-disable-confirm-dialog");
    await user.click(within(dialog).getByTestId("mfa-disable-confirm-dialog-confirm"));

    await waitFor(() =>
      expect(disableMfaMock.mock.calls[0][0]).toEqual({
        code: "123456",
        reason: "User requested MFA reset",
      }),
    );
  });
});
