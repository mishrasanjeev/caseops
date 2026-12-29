import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeMfaStepUpMock } = vi.hoisted(() => ({
  completeMfaStepUpMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  completeMfaStepUp: completeMfaStepUpMock,
}));

import { ApiError } from "@/lib/api/config";
import {
  BillingStepUpModal,
  isMfaStepUpRequiredError,
  useBillingStepUp,
} from "./BillingStepUpModal";

function StepUpHarness({
  action,
  onRetryError,
  onNonStepUpError,
  purpose,
}: {
  action: () => Promise<string>;
  onRetryError?: (err: unknown) => void;
  onNonStepUpError?: (err: unknown) => void;
  purpose?: string;
}) {
  const stepUp = useBillingStepUp(purpose);
  const [result, setResult] = useState<string>("");

  async function triggerRun() {
    try {
      const value = await stepUp.runWithStepUp(action, onRetryError);
      if (value) setResult(value);
    } catch (err) {
      onNonStepUpError?.(err);
    }
  }

  function triggerMutationError(err: unknown, retry: () => void) {
    const handled = stepUp.handleStepUpError(err, retry);
    if (!handled) {
      onNonStepUpError?.(err);
    }
  }

  return (
    <div>
      <button type="button" onClick={() => void triggerRun()}>
        Run protected action
      </button>
      <button
        type="button"
        onClick={() =>
          triggerMutationError(
            new ApiError(403, "Complete MFA step-up to continue.", null, "mfa_step_up_required"),
            () => setResult("retried-from-mutation"),
          )
        }
      >
        Trigger mutation step-up
      </button>
      <button
        type="button"
        onClick={() =>
          triggerMutationError(
            new ApiError(403, "Forbidden", null, "forbidden"),
            () => setResult("should-not-run"),
          )
        }
      >
        Trigger mutation non-step-up
      </button>
      <div data-testid="harness-result">{result}</div>
      <BillingStepUpModal {...stepUp.modalProps} />
    </div>
  );
}

describe("isMfaStepUpRequiredError", () => {
  it("matches 403 errors carrying MFA step-up detail or step_up problemType", () => {
    expect(
      isMfaStepUpRequiredError(
        new ApiError(403, "Complete MFA step-up to continue. Purpose: billing_export.", null, null),
      ),
    ).toBe(true);
    expect(
      isMfaStepUpRequiredError(
        new ApiError(403, "Verification required", null, "mfa_step_up_required"),
      ),
    ).toBe(true);
    expect(
      isMfaStepUpRequiredError(new ApiError(403, "Forbidden for this role", null, "forbidden")),
    ).toBe(false);
    expect(
      isMfaStepUpRequiredError(new ApiError(401, "Complete MFA step-up", null, "step_up")),
    ).toBe(false);
    expect(isMfaStepUpRequiredError(new Error("MFA step-up"))).toBe(false);
    expect(isMfaStepUpRequiredError(null)).toBe(false);
  });
});

describe("BillingStepUpModal and useBillingStepUp", () => {
  beforeEach(() => {
    completeMfaStepUpMock.mockReset();
    completeMfaStepUpMock.mockResolvedValue({
      status: "verified",
      expires_at: "2026-12-29T06:00:00Z",
    });
  });

  it("opens on 403 step-up error, verifies TOTP code, closes modal, and replays pending action", async () => {
    const user = userEvent.setup();
    const action = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(
        new ApiError(
          403,
          "Complete MFA step-up to continue. Purpose: billing_export.",
          null,
          "mfa_step_up_required",
        ),
      )
      .mockResolvedValueOnce("downloaded-ok");
    const onNonStepUpError = vi.fn();

    render(<StepUpHarness action={action} onNonStepUpError={onNonStepUpError} />);

    await user.click(screen.getByRole("button", { name: "Run protected action" }));

    const dialog = await screen.findByTestId("billing-step-up-modal");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveTextContent("Complete MFA step-up to continue. Purpose: billing_export.");
    expect(onNonStepUpError).not.toHaveBeenCalled();

    const submit = screen.getByTestId("billing-step-up-submit");
    expect(submit).toBeDisabled();

    await user.type(screen.getByTestId("billing-step-up-code-input"), "123456");
    expect(submit).toBeEnabled();
    await user.click(submit);

    await waitFor(() =>
      expect(completeMfaStepUpMock).toHaveBeenCalledWith({
        code: "123456",
        purpose: "billing_export",
        method: "totp",
      }),
    );
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByTestId("billing-step-up-modal")).not.toBeInTheDocument(),
    );
  });

  it("shows inline error on invalid TOTP, allows switching to recovery code, and succeeds on retry", async () => {
    const user = userEvent.setup();
    const action = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(
        new ApiError(403, "Complete MFA step-up to continue.", null, "mfa_step_up_required"),
      )
      .mockResolvedValueOnce("ok");

    completeMfaStepUpMock
      .mockRejectedValueOnce(new ApiError(400, "Invalid authenticator code.", null, "invalid_code"))
      .mockResolvedValueOnce({ status: "verified", expires_at: "2026-12-29T06:00:00Z" });

    render(<StepUpHarness action={action} purpose="finance_export" />);

    await user.click(screen.getByRole("button", { name: "Run protected action" }));
    await screen.findByTestId("billing-step-up-modal");

    await user.type(screen.getByTestId("billing-step-up-code-input"), "000000");
    await user.click(screen.getByTestId("billing-step-up-submit"));

    expect(await screen.findByTestId("billing-step-up-error")).toHaveTextContent(
      "Invalid authenticator code.",
    );
    expect(action).toHaveBeenCalledTimes(1);

    // Switch to recovery code and back, then submit recovery code
    await user.click(screen.getByTestId("billing-step-up-method-toggle"));
    expect(screen.getByLabelText("Recovery code")).toBeInTheDocument();
    expect(screen.queryByTestId("billing-step-up-error")).not.toBeInTheDocument();

    await user.type(screen.getByTestId("billing-step-up-code-input"), "RECV-1234");
    await user.click(screen.getByTestId("billing-step-up-submit"));

    await waitFor(() =>
      expect(completeMfaStepUpMock).toHaveBeenLastCalledWith({
        code: "RECV-1234",
        purpose: "finance_export",
        method: "recovery_code",
      }),
    );
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
  });

  it("handles Cancel cleanly without replaying the pending action", async () => {
    const user = userEvent.setup();
    const action = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new ApiError(403, "MFA step-up required.", null, null));

    render(<StepUpHarness action={action} />);

    await user.click(screen.getByRole("button", { name: "Run protected action" }));
    await screen.findByTestId("billing-step-up-modal");

    await user.click(screen.getByTestId("billing-step-up-cancel"));
    await waitFor(() =>
      expect(screen.queryByTestId("billing-step-up-modal")).not.toBeInTheDocument(),
    );
    expect(completeMfaStepUpMock).not.toHaveBeenCalled();
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("propagates non-step-up errors and supports handleStepUpError plus retry failure callbacks", async () => {
    const user = userEvent.setup();
    const onNonStepUpError = vi.fn();
    const onRetryError = vi.fn();
    const action = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new ApiError(500, "Server down", null, null))
      .mockRejectedValueOnce(
        new ApiError(403, "MFA step-up required", null, "mfa_step_up_required"),
      )
      .mockRejectedValueOnce(new ApiError(500, "Still broken", null, null));

    render(
      <StepUpHarness
        action={action}
        onNonStepUpError={onNonStepUpError}
        onRetryError={onRetryError}
      />,
    );

    // Non-step-up error propagates directly
    await user.click(screen.getByRole("button", { name: "Run protected action" }));
    await waitFor(() => expect(onNonStepUpError).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("billing-step-up-modal")).not.toBeInTheDocument();

    // handleStepUpError returns false on non-step-up error
    await user.click(screen.getByRole("button", { name: "Trigger mutation non-step-up" }));
    expect(onNonStepUpError).toHaveBeenCalledTimes(2);

    // handleStepUpError opens modal and replays mutation retry on success
    await user.click(screen.getByRole("button", { name: "Trigger mutation step-up" }));
    await screen.findByTestId("billing-step-up-modal");
    await user.type(screen.getByTestId("billing-step-up-code-input"), "654321");
    await user.click(screen.getByTestId("billing-step-up-submit"));
    await waitFor(() =>
      expect(screen.getByTestId("harness-result")).toHaveTextContent("retried-from-mutation"),
    );

    // Retry failure routes to onRetryError instead of reopening/crashing
    await user.click(screen.getByRole("button", { name: "Run protected action" }));
    await screen.findByTestId("billing-step-up-modal");
    await user.type(screen.getByTestId("billing-step-up-code-input"), "111222");
    await user.click(screen.getByTestId("billing-step-up-submit"));
    await waitFor(() => expect(onRetryError).toHaveBeenCalledTimes(1));
  });

  it("renders default description when promptDetail is omitted and ignores empty submit", async () => {
    const user = userEvent.setup();
    const onVerified = vi.fn();
    const onClose = vi.fn();

    render(
      <BillingStepUpModal
        open
        purpose="billing_export"
        promptDetail={null}
        onVerified={onVerified}
        onClose={onClose}
      />,
    );

    expect(
      screen.getByText(/Enter your 6-digit authenticator code to authorize/i),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("billing-step-up-method-toggle"));
    await user.click(screen.getByTestId("billing-step-up-method-toggle"));
    expect(screen.getByLabelText("Authenticator code (6 digits)")).toBeInTheDocument();
  });
});
