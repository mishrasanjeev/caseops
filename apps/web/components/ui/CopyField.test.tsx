import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toastSuccessMock, toastErrorMock } = vi.hoisted(() => ({
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
}));

import { CopyField } from "./CopyField";

describe("CopyField", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: originalClipboard,
    });
  });

  it("copies value to clipboard, shows transient Copied state, selects on focus, and renders description", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(
      <CopyField
        id="alias-address"
        label="Inbound alias"
        value="matter-12@inbound.caseops.ai"
        description="Forward court emails here."
      />,
    );

    const input = screen.getByTestId("alias-address-value") as HTMLInputElement;
    expect(input).toHaveAttribute("aria-describedby", "alias-address-description");
    expect(screen.getByText("Forward court emails here.")).toBeInTheDocument();

    const selectSpy = vi.spyOn(input, "select");
    fireEvent.focus(input);
    expect(selectSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByTestId("alias-address-copy"));
    });

    expect(writeText).toHaveBeenCalledWith("matter-12@inbound.caseops.ai");
    expect(toastSuccessMock).toHaveBeenCalledWith("Inbound alias copied");
    expect(screen.getByTestId("alias-address-copy")).toHaveTextContent("Copied");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId("alias-address-copy")).toHaveTextContent("Copy");
  });

  it("falls back to selecting input and showing error toast when clipboard write fails", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Permission denied"));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(<CopyField id="scim-url" label="SCIM endpoint" value="https://api.caseops.ai/scim" />);

    const input = screen.getByTestId("scim-url-value") as HTMLInputElement;
    expect(input).not.toHaveAttribute("aria-describedby");
    const selectSpy = vi.spyOn(input, "select");

    await act(async () => {
      fireEvent.click(screen.getByTestId("scim-url-copy"));
    });

    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(toastErrorMock).toHaveBeenCalledWith(
      "Copy is blocked in this browser. The address is selected; press Ctrl+C.",
    );
  });
});
