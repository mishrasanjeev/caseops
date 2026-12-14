import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  sendWorkspaceOtpMock,
  verifyWorkspaceOtpMock,
  startTrialWorkspaceMock,
  storeSessionMock,
  toastSuccess,
  toastError,
  routerReplace,
} = vi.hoisted(() => ({
  sendWorkspaceOtpMock: vi.fn(),
  verifyWorkspaceOtpMock: vi.fn(),
  startTrialWorkspaceMock: vi.fn(),
  storeSessionMock: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  routerReplace: vi.fn(),
}));

vi.mock("@/lib/api/auth", () => ({
  sendWorkspaceOtp: sendWorkspaceOtpMock,
  verifyWorkspaceOtp: verifyWorkspaceOtpMock,
  startTrialWorkspace: startTrialWorkspaceMock,
}));

vi.mock("@/lib/session", () => ({
  storeSession: storeSessionMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace, push: vi.fn(), refresh: vi.fn() }),
}));

import { NewWorkspaceForm } from "@/app/sign-in/NewWorkspaceForm";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const sampleSession = {
  access_token: "t",
  token_type: "bearer",
  user: {
    id: "u1",
    full_name: "Priya Sharma",
    email: "priya@aster.in",
    is_active: true,
    created_at: "",
  },
  company: {
    id: "c1",
    name: "Aster Legal",
    slug: "aster-legal",
    company_type: "law_firm",
    tenant_key: "k",
    is_active: true,
    created_at: "",
  },
  membership: { id: "m1", role: "owner", is_active: true, created_at: "" },
};

describe("NewWorkspaceForm", { timeout: 15_000 }, () => {
  beforeEach(() => {
    sendWorkspaceOtpMock.mockReset();
    verifyWorkspaceOtpMock.mockReset();
    startTrialWorkspaceMock.mockReset();
    storeSessionMock.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
    routerReplace.mockReset();
    sendWorkspaceOtpMock.mockResolvedValue({
      challenge_id: "otp-challenge-1",
      email: "priya@aster.in",
      expires_in_seconds: 600,
      resend_after_seconds: 45,
      delivered: true,
    });
    verifyWorkspaceOtpMock.mockResolvedValue({
      challenge_id: "otp-challenge-1",
      verified: true,
      verified_at: "2026-12-10T10:00:00Z",
    });
    startTrialWorkspaceMock.mockResolvedValue({
      session: sampleSession,
      trialEnd: "2026-12-24T00:00:00Z",
    });
  });

  it("rejects a weak password and does not call the API", async () => {
    const user = userEvent.setup();
    render(withClient(<NewWorkspaceForm />));

    await user.type(screen.getByLabelText(/Firm \/ organisation name/i), "Aster Legal");
    await user.type(screen.getByLabelText(/Workspace address/i), "aster-legal");
    await user.type(screen.getByLabelText(/Your full name/i), "Priya Sharma");
    await user.type(screen.getByLabelText(/Your work email/i), "priya@aster.in");
    await user.type(screen.getByLabelText(/^Password$/i), "weakpass");
    await user.click(screen.getByTestId("new-workspace-submit"));

    expect(await screen.findByText(/At least 12 characters/i)).toBeInTheDocument();
    expect(sendWorkspaceOtpMock).not.toHaveBeenCalled();
    expect(startTrialWorkspaceMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid slug regex", async () => {
    const user = userEvent.setup();
    render(withClient(<NewWorkspaceForm />));

    await user.type(screen.getByLabelText(/Firm \/ organisation name/i), "Aster Legal");
    await user.type(screen.getByLabelText(/Workspace address/i), "Aster Legal!");
    await user.type(screen.getByLabelText(/Your full name/i), "Priya Sharma");
    await user.type(screen.getByLabelText(/Your work email/i), "priya@aster.in");
    await user.type(screen.getByLabelText(/^Password$/i), "StrongPass!234");
    await user.click(screen.getByTestId("new-workspace-submit"));

    expect(
      await screen.findByText(/Lowercase letters, digits, and hyphens only/i),
    ).toBeInTheDocument();
    expect(sendWorkspaceOtpMock).not.toHaveBeenCalled();
    expect(startTrialWorkspaceMock).not.toHaveBeenCalled();
  });

  it("BUG-107 sends email OTP, verifies 6-digit code, creates workspace, and routes on success", async () => {
    const user = userEvent.setup();
    render(withClient(<NewWorkspaceForm />));

    await user.type(screen.getByLabelText(/Firm \/ organisation name/i), "Aster Legal");
    await user.type(screen.getByLabelText(/Workspace address/i), "aster-legal");
    await user.type(screen.getByLabelText(/Your full name/i), "Priya Sharma");
    await user.type(screen.getByLabelText(/Your work email/i), "priya@aster.in");
    await user.type(screen.getByLabelText(/^Password$/i), "StrongPass!234");
    await user.click(screen.getByTestId("new-workspace-submit"));

    await waitFor(() => expect(sendWorkspaceOtpMock).toHaveBeenCalledTimes(1));
    expect(startTrialWorkspaceMock).not.toHaveBeenCalled();

    expect(await screen.findByTestId("workspace-otp-step")).toBeInTheDocument();
    expect(screen.getByText("Verify your work email")).toBeInTheDocument();
    expect(screen.getByText("priya@aster.in")).toBeInTheDocument();
    expect(screen.getByTestId("workspace-otp-resend")).toBeDisabled();

    await user.type(screen.getByTestId("workspace-otp-input"), "654321");
    await user.click(screen.getByTestId("workspace-otp-verify"));

    await waitFor(() =>
      expect(verifyWorkspaceOtpMock).toHaveBeenCalledWith({
        challengeId: "otp-challenge-1",
        email: "priya@aster.in",
        otpCode: "654321",
      }),
    );
    await waitFor(() =>
      expect(startTrialWorkspaceMock).toHaveBeenCalledWith({
        companyName: "Aster Legal",
        companySlug: "aster-legal",
        companyType: "law_firm",
        ownerFullName: "Priya Sharma",
        ownerEmail: "priya@aster.in",
        ownerPassword: "StrongPass!234",
        otpChallengeId: "otp-challenge-1",
      }),
    );
    await waitFor(() => expect(storeSessionMock).toHaveBeenCalledWith(sampleSession));
    expect(toastSuccess).toHaveBeenCalled();
    expect(routerReplace).toHaveBeenCalledWith("/app");
  });

  it("BUG-107 preserves entered details on Back / Edit and surfaces OTP errors", async () => {
    const user = userEvent.setup();
    const { ApiError } = await import("@/lib/api/config");
    verifyWorkspaceOtpMock.mockRejectedValueOnce(
      new ApiError(400, "Invalid verification code. 4 attempts remaining.", null),
    );
    sendWorkspaceOtpMock.mockResolvedValueOnce({
      challenge_id: "otp-challenge-1",
      email: "priya@aster.in",
      expires_in_seconds: 600,
      resend_after_seconds: 0,
      delivered: true,
    });

    render(withClient(<NewWorkspaceForm />));
    await user.type(screen.getByLabelText(/Firm \/ organisation name/i), "Aster Legal");
    await user.type(screen.getByLabelText(/Workspace address/i), "aster-legal");
    await user.type(screen.getByLabelText(/Your full name/i), "Priya Sharma");
    await user.type(screen.getByLabelText(/Your work email/i), "priya@aster.in");
    await user.type(screen.getByLabelText(/^Password$/i), "StrongPass!234");
    await user.click(screen.getByTestId("new-workspace-submit"));

    await screen.findByTestId("workspace-otp-step");
    await user.type(screen.getByTestId("workspace-otp-input"), "111111");
    await user.click(screen.getByTestId("workspace-otp-verify"));

    expect(
      await screen.findByText(/Invalid verification code. 4 attempts remaining./i),
    ).toBeInTheDocument();
    expect(startTrialWorkspaceMock).not.toHaveBeenCalled();

    // Resend works when cooldown is 0
    await user.click(screen.getByTestId("workspace-otp-resend"));
    await waitFor(() => expect(sendWorkspaceOtpMock).toHaveBeenCalledTimes(2));

    // Back / Edit preserves details
    await user.click(screen.getByTestId("workspace-otp-back"));
    expect(screen.getByLabelText(/Firm \/ organisation name/i)).toHaveValue("Aster Legal");
    expect(screen.getByLabelText(/Workspace address/i)).toHaveValue("aster-legal");
    expect(screen.getByLabelText(/Your work email/i)).toHaveValue("priya@aster.in");
  });

  it("surfaces an API error on Step 1 as a toast", async () => {
    const user = userEvent.setup();
    const { ApiError } = await import("@/lib/api/config");
    sendWorkspaceOtpMock.mockRejectedValue(
      new ApiError(409, "A workspace with this address already exists. Choose another.", null),
    );

    render(withClient(<NewWorkspaceForm />));
    await user.type(screen.getByLabelText(/Firm \/ organisation name/i), "Aster Legal");
    await user.type(screen.getByLabelText(/Workspace address/i), "aster-legal");
    await user.type(screen.getByLabelText(/Your full name/i), "Priya Sharma");
    await user.type(screen.getByLabelText(/Your work email/i), "priya@aster.in");
    await user.type(screen.getByLabelText(/^Password$/i), "StrongPass!234");
    await user.click(screen.getByTestId("new-workspace-submit"));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "A workspace with this address already exists. Choose another.",
      ),
    );
    expect(
      await screen.findByText("A workspace with this address already exists. Choose another."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Workspace address/i)).toHaveAttribute("aria-invalid", "true");
    expect(storeSessionMock).not.toHaveBeenCalled();
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it("UDAY-04 rejects numeric/symbol-only firm names, invalid full names, invalid emails, and whitespace passwords", async () => {
    const user = userEvent.setup({ delay: null });
    render(withClient(<NewWorkspaceForm />));

    const firmInput = screen.getByLabelText(/Firm \/ organisation name/i);
    const slugInput = screen.getByLabelText(/Workspace address/i);
    const nameInput = screen.getByLabelText(/Your full name/i);
    const emailInput = screen.getByLabelText(/Your work email/i);
    const passInput = screen.getByLabelText(/^Password$/i);

    await user.type(firmInput, "12345");
    await user.type(slugInput, "aster-legal");
    await user.type(nameInput, "12345");
    await user.type(emailInput, "not-an-email");
    await user.type(passInput, "StrongPass123 ");
    await user.click(screen.getByTestId("new-workspace-submit"));

    expect(
      await screen.findByText(/Firm \/ organisation name must contain letters/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Full name must contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/Enter a valid work email/i)).toBeInTheDocument();
    expect(screen.getByText(/Password must not contain spaces/i)).toBeInTheDocument();
    expect(sendWorkspaceOtpMock).not.toHaveBeenCalled();

    // Symbol-only firm name and garbage characters/digits in full name are also rejected
    await user.clear(firmInput);
    await user.type(firmInput, "@#$%");
    await user.clear(nameInput);
    await user.type(nameInput, "Priya@123");
    await user.click(screen.getByTestId("new-workspace-submit"));

    expect(
      await screen.findByText(/Firm \/ organisation name must contain letters/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Full name may only contain letters, spaces, periods, hyphens, and apostrophes/i),
    ).toBeInTheDocument();
    expect(sendWorkspaceOtpMock).not.toHaveBeenCalled();

    // Correcting fields clears inline errors immediately (mode: onTouched)
    await user.clear(firmInput);
    await user.type(firmInput, "Aster Legal LLP");
    await waitFor(() =>
      expect(screen.queryByText(/Firm \/ organisation name must contain letters/i)).toBeNull(),
    );
  });

  it.each([
    ["Bad_Slug", /Workspace address must contain lowercase letters, digits, and hyphens only/i],
    ["-foo", /Workspace address cannot start or end with a hyphen/i],
    ["foo-", /Workspace address cannot start or end with a hyphen/i],
    ["foo--bar", /Workspace address cannot start or end with a hyphen/i],
    ["foo bar", /Workspace address must contain lowercase letters, digits, and hyphens only \(no spaces\)/i],
  ])("UDAY-04 rejects invalid workspace address %s with Workspace address wording", async (badSlug, expectedPattern) => {
    const user = userEvent.setup({ delay: null });
    render(withClient(<NewWorkspaceForm />));

    await user.type(screen.getByLabelText(/Firm \/ organisation name/i), "Aster Legal");
    await user.type(screen.getByLabelText(/Workspace address/i), badSlug);
    await user.type(screen.getByLabelText(/Your full name/i), "Priya Sharma");
    await user.type(screen.getByLabelText(/Your work email/i), "priya@aster.in");
    await user.type(screen.getByLabelText(/^Password$/i), "StrongPass!234");
    await user.click(screen.getByTestId("new-workspace-submit"));

    expect(await screen.findByText(expectedPattern)).toBeInTheDocument();
    expect(screen.queryByText(/Team slug/i)).toBeNull();
    expect(sendWorkspaceOtpMock).not.toHaveBeenCalled();
  });

  it("UDAY-04 maps 409 email conflict to an inline ownerEmail error alongside toast", async () => {
    const user = userEvent.setup({ delay: null });
    const { ApiError } = await import("@/lib/api/config");
    sendWorkspaceOtpMock.mockRejectedValue(
      new ApiError(409, "An account with this work email already exists.", {
        field: "owner_email",
      }),
    );

    render(withClient(<NewWorkspaceForm />));
    await user.type(screen.getByLabelText(/Firm \/ organisation name/i), "Aster Legal");
    await user.type(screen.getByLabelText(/Workspace address/i), "aster-legal");
    await user.type(screen.getByLabelText(/Your full name/i), "Priya Sharma");
    await user.type(screen.getByLabelText(/Your work email/i), "priya@aster.in");
    await user.type(screen.getByLabelText(/^Password$/i), "StrongPass!234");
    await user.click(screen.getByTestId("new-workspace-submit"));

    expect(
      await screen.findByText("An account with this work email already exists."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Your work email/i)).toHaveAttribute("aria-invalid", "true");
    expect(toastError).toHaveBeenCalledWith("An account with this work email already exists.");
  });
});
