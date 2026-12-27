import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  startPasswordResetMock,
  fetchPasswordResetOptionsMock,
  checkPasswordResetStatusMock,
  completePasswordResetChallengeMock,
  storeSessionMock,
  routerReplaceMock,
  searchParamsGetMock,
  toastSuccess,
  toastError,
} = vi.hoisted(() => ({
  startPasswordResetMock: vi.fn(),
  fetchPasswordResetOptionsMock: vi.fn(),
  checkPasswordResetStatusMock: vi.fn(),
  completePasswordResetChallengeMock: vi.fn(),
  storeSessionMock: vi.fn(),
  routerReplaceMock: vi.fn(),
  searchParamsGetMock: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/auth", () => ({
  startPasswordReset: startPasswordResetMock,
  fetchPasswordResetOptions: fetchPasswordResetOptionsMock,
  checkPasswordResetStatus: checkPasswordResetStatusMock,
  completePasswordResetChallenge: completePasswordResetChallengeMock,
}));

vi.mock("@/lib/session", () => ({
  storeSession: storeSessionMock,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplaceMock }),
  useSearchParams: () => ({ get: searchParamsGetMock }),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

import { ForgotPasswordForm } from "@/app/account/forgot-password/ForgotPasswordForm";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("ForgotPasswordPage", () => {
  beforeEach(() => {
    startPasswordResetMock.mockReset();
    fetchPasswordResetOptionsMock.mockReset().mockResolvedValue({
      email_enabled: true,
      whatsapp_enabled: true,
      whatsapp_mode: "inbound_whatsapp",
    });
    checkPasswordResetStatusMock.mockReset();
    completePasswordResetChallengeMock.mockReset();
    storeSessionMock.mockReset();
    routerReplaceMock.mockReset();
    searchParamsGetMock.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
    searchParamsGetMock.mockReturnValue(null);
  });

  it("renders Email and WhatsApp tabs with email first and optional workspace address", () => {
    render(withClient(<ForgotPasswordForm />));

    expect(
      screen.getByRole("heading", { level: 1, name: /Reset your password/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("reset-method-email")).toBeInTheDocument();
    expect(screen.getByTestId("reset-method-whatsapp")).toBeInTheDocument();
    expect(screen.getByLabelText("Work email")).toBeInTheDocument();
    expect(screen.getByLabelText("Workspace address")).toBeInTheDocument();
    expect(screen.queryByText(/slug/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Send reset code & link/i }),
    ).toBeInTheDocument();
    const signInLinks = screen.getAllByRole("link", { name: /Back to sign in/i });
    expect(signInLinks).toHaveLength(2);
    expect(signInLinks[0]).toHaveAttribute("href", "/sign-in");
    expect(signInLinks[1]).toHaveAttribute("href", "/sign-in");
  });

  it("validates bad optional workspace address and email before calling the API", async () => {
    const user = userEvent.setup();
    render(withClient(<ForgotPasswordForm />));

    await user.type(screen.getByLabelText("Workspace address"), "Bad Slug");
    await user.type(screen.getByLabelText("Work email"), "not-an-email");
    await user.click(screen.getByRole("button", { name: /Send reset code & link/i }));

    expect(
      await screen.findByText(/Lowercase letters, digits, and hyphens only/i),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Enter a valid work email/i)).toBeInTheDocument();
    expect(startPasswordResetMock).not.toHaveBeenCalled();
  });

  it("submits email reset without requiring workspace address and completes via 6-digit code", async () => {
    const user = userEvent.setup();
    startPasswordResetMock.mockResolvedValue({
      delivered: true,
      channel: "email",
      verification_mode: "outbound_code",
      challenge_id: "chg-email-1",
      poll_key: "poll-email-one",
      debug_token: "local-debug-placeholder",
    });
    completePasswordResetChallengeMock.mockResolvedValue({
      access_token: "tok",
      token_type: "bearer",
      user: { full_name: "Arjun Rao" },
    });

    render(withClient(<ForgotPasswordForm />));
    await user.type(screen.getByLabelText("Work email"), "lawyer@aster.example");
    await user.click(screen.getByRole("button", { name: /Send reset code & link/i }));

    await waitFor(() => expect(startPasswordResetMock).toHaveBeenCalledTimes(1));
    expect(startPasswordResetMock).toHaveBeenCalledWith({
      channel: "email",
      email: "lawyer@aster.example",
    });
    expect(screen.queryByText("local-debug-placeholder")).not.toBeInTheDocument();

    await user.type(await screen.findByTestId("forgot-password-code"), "654321");
    await user.type(screen.getByTestId("forgot-password-new-password"), "StrongPass!2026");
    await user.type(screen.getByTestId("forgot-password-confirm-password"), "StrongPass!2026");
    await user.click(screen.getByTestId("forgot-password-complete-submit"));

    await waitFor(() => expect(completePasswordResetChallengeMock).toHaveBeenCalledTimes(1));
    expect(completePasswordResetChallengeMock).toHaveBeenCalledWith({
      challengeId: "chg-email-1",
      pollKey: "poll-email-one",
      password: "StrongPass!2026",
      code: "654321",
    });
    expect(storeSessionMock).toHaveBeenCalledTimes(1);
    expect(routerReplaceMock).toHaveBeenCalledWith("/app");
  });

  it("supports WhatsApp 1-tap inbound reset and unlocks password entry once verified", async () => {
    const user = userEvent.setup();
    startPasswordResetMock.mockResolvedValue({
      delivered: true,
      channel: "whatsapp",
      verification_mode: "inbound_whatsapp",
      challenge_id: "chg-wa-1",
      poll_key: "poll-wa-one",
      whatsapp_code: "741852",
      whatsapp_url: "https://wa.me/911140001234?text=RESET%20741852",
      whatsapp_display_number: "+911140001234",
    });
    checkPasswordResetStatusMock.mockResolvedValueOnce({ status: "verified" });
    completePasswordResetChallengeMock.mockResolvedValue({
      access_token: "tok-wa",
      token_type: "bearer",
      user: { full_name: "Priya Sharma" },
    });

    render(withClient(<ForgotPasswordForm />));
    await user.click(screen.getByTestId("reset-method-whatsapp"));
    await user.type(screen.getByTestId("forgot-password-whatsapp-phone"), "98123 45678");
    await user.click(screen.getByTestId("forgot-password-whatsapp-submit"));

    await waitFor(() =>
      expect(startPasswordResetMock).toHaveBeenCalledWith({
        channel: "whatsapp",
        phoneNumber: "98123 45678",
      }),
    );

    const newPwd = await screen.findByTestId("forgot-password-new-password");
    expect(screen.queryByTestId("forgot-password-code")).not.toBeInTheDocument();
    await user.type(newPwd, "WhatsAppReset!2026");
    await user.type(screen.getByTestId("forgot-password-confirm-password"), "WhatsAppReset!2026");
    await user.click(screen.getByTestId("forgot-password-complete-submit"));

    await waitFor(() =>
      expect(completePasswordResetChallengeMock).toHaveBeenCalledWith({
        challengeId: "chg-wa-1",
        pollKey: "poll-wa-one",
        password: "WhatsAppReset!2026",
      }),
    );
    expect(routerReplaceMock).toHaveBeenCalledWith("/app");
  });

  it("handles API errors with a generic message on Email", async () => {
    const user = userEvent.setup();
    const { ApiError } = await import("@/lib/api/config");
    startPasswordResetMock.mockRejectedValue(
      new ApiError(503, "sendgrid provider unavailable", null),
    );

    render(withClient(<ForgotPasswordForm />));
    await user.type(screen.getByLabelText("Workspace address"), "aster-legal");
    await user.type(screen.getByLabelText("Work email"), "lawyer@aster.example");
    await user.click(screen.getByRole("button", { name: /Send reset code & link/i }));

    expect(
      await screen.findByText(/We could not start your password reset\. Please try again\./i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/sendgrid provider unavailable/i)).not.toBeInTheDocument();
  });

  it("prefills safe query params", () => {
    searchParamsGetMock.mockImplementation((key: string) => {
      if (key === "company_slug") return "Aster-Legal";
      if (key === "email") return "Lawyer@Aster.Example";
      return null;
    });

    render(withClient(<ForgotPasswordForm />));

    expect(screen.getByLabelText("Workspace address")).toHaveValue("aster-legal");
    expect(screen.getByLabelText("Work email")).toHaveValue("lawyer@aster.example");
  });
});
